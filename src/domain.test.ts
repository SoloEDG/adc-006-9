import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createInitialState, invariantReport, runRound, setPageSize } from './domain'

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
