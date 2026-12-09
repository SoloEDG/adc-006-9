import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  benchmark,
  createInitialState,
  DEFAULT_STAGE_LATENCY,
  instrumentationOverhead,
  invariantReport,
  runRound,
  setPageSize,
  setStageLatency,
  summarize,
  type RoundRecord,
  type StageLatency,
} from './domain'

function stripTiming(record: RoundRecord) {
  const { stages, elapsedMs, ...decisions } = record
  return decisions
}

describe('speculative decode state', () => {
  it('keeps token positions and page references valid across a rejection', () => {
    let state = createInitialState(4, 2)
    state = runRound(state)
    assert.equal(state.records[0].rejected, 1)
    assert.equal(state.records[0].rolledBack, 2)
    assert.deepEqual(state.tokens.map((token) => token.position), [0, 1, 2])
    assert.deepEqual(invariantReport(state), [])
  })

  it('reuses an empty page after a rejected tail is rolled back', () => {
    let state = createInitialState(8, 2)
    state = runRound(state)
    const pageCount = state.pages.length
    const released = state.pages.filter((page) => page.state === 'free').map((page) => page.id)
    assert.ok(released.length > 0)
    state = runRound(state)
    assert.ok(state.pages.length > pageCount)
    assert.ok(state.pages.length < pageCount + 4)
    assert.ok(released.some((id) => state.pages.find((page) => page.id === id)?.state === 'active'))
    assert.deepEqual(invariantReport(state), [])
  })

  it('starts a clean cache when page capacity changes', () => {
    let state = runRound(createInitialState(4, 4))
    state = setPageSize(state, 8)
    assert.equal(state.tokens.length, 0)
    assert.equal(state.pageSize, 8)
  })
})

describe('stage timing', () => {
  it('records per-stage times with an exact per-round total', () => {
    let state = createInitialState(4, 4)
    state = runRound(state)
    const record = state.records[0]
    assert.ok(record.stages.draftMs > 0)
    assert.ok(record.stages.verifyMs > 0)
    assert.ok(record.stages.cacheMs > 0)
    assert.equal(record.stages.draftMs, DEFAULT_STAGE_LATENCY.draftMs * record.proposed)
    assert.equal(record.stages.verifyMs, DEFAULT_STAGE_LATENCY.verifyMs * (record.proposed + 1))
    assert.equal(record.stages.cacheMs, DEFAULT_STAGE_LATENCY.cacheMs * (record.proposed + 1 + record.rolledBack))
    assert.equal(record.elapsedMs, record.stages.draftMs + record.stages.verifyMs + record.stages.cacheMs)
  })

  it('keeps tokens, pages and acceptance decisions identical when latency changes', () => {
    const run = (latency: StageLatency) => {
      let state = createInitialState(5, 2, latency)
      for (let index = 0; index < 12; index += 1) state = runRound(state)
      return state
    }
    const base = run(DEFAULT_STAGE_LATENCY)
    const changed = run({ draftMs: 0, verifyMs: 7.5, cacheMs: 3 })
    assert.deepEqual(changed.tokens, base.tokens)
    assert.deepEqual(changed.pages, base.pages)
    assert.deepEqual(changed.records.map(stripTiming), base.records.map(stripTiming))
  })

  it('reflects a verify-only latency change exactly in the verify stage', () => {
    const latency = { ...DEFAULT_STAGE_LATENCY, verifyMs: DEFAULT_STAGE_LATENCY.verifyMs + 1.5 }
    const base = benchmark(4, 20)
    const changed = benchmark(4, 20, latency)
    assert.equal(changed.length, base.length)
    for (let index = 0; index < base.length; index += 1) {
      const a = base[index]
      const b = changed[index]
      assert.deepEqual(stripTiming(b), stripTiming(a))
      assert.equal(b.stages.draftMs, a.stages.draftMs)
      assert.equal(b.stages.cacheMs, a.stages.cacheMs)
      assert.equal(b.stages.verifyMs - a.stages.verifyMs, 1.5 * (a.proposed + 1))
      assert.equal(b.elapsedMs - a.elapsedMs, b.stages.verifyMs - a.stages.verifyMs)
    }
  })

  it('reflects a cache-only latency change exactly in the cache stage', () => {
    const latency = { ...DEFAULT_STAGE_LATENCY, cacheMs: DEFAULT_STAGE_LATENCY.cacheMs + 0.5 }
    const base = benchmark(6, 20)
    const changed = benchmark(6, 20, latency)
    assert.ok(base.some((record) => record.rolledBack > 0))
    for (let index = 0; index < base.length; index += 1) {
      const a = base[index]
      const b = changed[index]
      assert.deepEqual(stripTiming(b), stripTiming(a))
      assert.equal(b.stages.draftMs, a.stages.draftMs)
      assert.equal(b.stages.verifyMs, a.stages.verifyMs)
      assert.equal(b.stages.cacheMs - a.stages.cacheMs, 0.5 * (a.proposed + 1 + a.rolledBack))
      assert.equal(b.elapsedMs - a.elapsedMs, b.stages.cacheMs - a.stages.cacheMs)
    }
  })

  it('applies latency changes through state without resetting progress', () => {
    let state = createInitialState(4, 4)
    state = runRound(state)
    state = setStageLatency(state, 'verify', 5)
    state = runRound(state)
    assert.equal(state.records.length, 2)
    assert.equal(state.records[0].stages.verifyMs, DEFAULT_STAGE_LATENCY.verifyMs * (state.records[0].proposed + 1))
    assert.equal(state.records[1].stages.verifyMs, 5 * (state.records[1].proposed + 1))
    assert.equal(state.records[1].stages.draftMs, state.records[0].stages.draftMs)
  })

  it('cross-checks throughput against stage totals for every draft length', () => {
    for (const length of [2, 4, 6, 8]) {
      const records = benchmark(length, 20)
      const summary = summarize(records)
      const elapsedSum = records.reduce((total, record) => total + record.elapsedMs, 0)
      assert.equal(summary.rounds, 20)
      assert.equal(summary.committed, records.reduce((total, record) => total + record.committed, 0))
      assert.equal(summary.totalMs, summary.stages.draftMs + summary.stages.verifyMs + summary.stages.cacheMs)
      assert.equal(summary.totalMs, elapsedSum)
      assert.equal(summary.throughput, (summary.committed / summary.totalMs) * 1000)
    }
  })

  it('keeps instrumentation overhead measurable against the 200-round baseline', () => {
    const overhead = instrumentationOverhead(200)
    assert.equal(overhead.rounds, 200)
    assert.ok(Number.isFinite(overhead.totalMs) && overhead.totalMs >= 0)
    assert.ok(Number.isFinite(overhead.perRoundMs) && overhead.perRoundMs >= 0)
    const summary = summarize(benchmark(4, 200))
    const smallestStagePerRound = Math.min(summary.stages.draftMs, summary.stages.verifyMs, summary.stages.cacheMs) / summary.rounds
    assert.ok(
      overhead.perRoundMs < smallestStagePerRound,
      `instrumentation overhead ${overhead.perRoundMs} ms/round swamps the smallest stage ${smallestStagePerRound} ms/round`,
    )
  })
})
