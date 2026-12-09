export type Decision = 'accepted' | 'rejected' | 'bonus'

export type TokenEvent = {
  id: number
  round: number
  position: number
  text: string
  source: 'draft' | 'verifier'
  decision: Decision
  pageId: string
}

export type CachePage = {
  id: string
  slots: Array<TokenEvent | null>
  used: number
  refs: number
  state: 'active' | 'free'
}

export type Stage = 'draft' | 'verify' | 'cache'

export type StageLatency = {
  /** Simulated cost per proposed draft token. */
  draftMs: number
  /** Simulated cost per token scored by the verifier, including the bonus token. */
  verifyMs: number
  /** Simulated cost per cache slot operation (token write or rollback). */
  cacheMs: number
}

export type StageTimings = {
  /** Simulated time spent generating this round's draft proposal. */
  draftMs: number
  /** Simulated time spent verifying the proposal and emitting the bonus token. */
  verifyMs: number
  /** Simulated time spent on cache writes and rollback. */
  cacheMs: number
}

export const DEFAULT_STAGE_LATENCY: StageLatency = { draftMs: 0.5, verifyMs: 2, cacheMs: 0.25 }

export type RoundRecord = {
  id: number
  proposed: number
  accepted: number
  rejected: number
  committed: number
  rolledBack: number
  stages: StageTimings
  /** Total simulated round time; always equals the sum of `stages`. */
  elapsedMs: number
  cacheBytes: number
}

export type LabState = {
  draftLength: number
  pageSize: number
  latency: StageLatency
  tokens: TokenEvent[]
  pages: CachePage[]
  records: RoundRecord[]
  nextEventId: number
  nextPageId: number
}

export const PAGE_BYTES = 4096
const ACCEPTANCE_PATTERN = [true, true, false, true, true, true, true, false, true, true, true, false]
const DRAFT_WORDS = ['the', 'model', 'cache', 'keeps', 'state', 'aligned', 'while', 'tokens', 'move', 'forward', 'through', 'pages']
const TARGET_WORDS = ['the', 'model', 'runtime', 'keeps', 'context', 'aligned', 'while', 'buffer', 'move', 'ahead', 'through', 'sequence']

export function createInitialState(draftLength = 4, pageSize = 4, latency: StageLatency = DEFAULT_STAGE_LATENCY): LabState {
  return { draftLength, pageSize, latency: { ...latency }, tokens: [], pages: [], records: [], nextEventId: 1, nextPageId: 1 }
}

function tokenWord(position: number, accepted: boolean): string {
  const words = accepted ? DRAFT_WORDS : TARGET_WORDS
  return words[position % words.length]
}

function hasDraftPage(pages: CachePage[], pageSize: number): CachePage | undefined {
  return pages.find((page) => page.state === 'active' && page.used < pageSize)
}

function acquirePage(state: LabState): CachePage {
  const freePage = state.pages.find((page) => page.state === 'free')
  if (freePage) {
    freePage.slots = Array.from({ length: state.pageSize }, () => null)
    freePage.used = 0
    freePage.refs = 1
    freePage.state = 'active'
    return freePage
  }
  const page: CachePage = {
    id: 'P' + String(state.nextPageId).padStart(2, '0'),
    slots: Array.from({ length: state.pageSize }, () => null),
    used: 0,
    refs: 1,
    state: 'active',
  }
  state.nextPageId += 1
  state.pages.push(page)
  return page
}

function appendToken(state: LabState, token: Omit<TokenEvent, 'id' | 'pageId'>): TokenEvent {
  const page = hasDraftPage(state.pages, state.pageSize) ?? acquirePage(state)
  const event = { ...token, id: state.nextEventId, pageId: page.id }
  state.nextEventId += 1
  page.slots[page.used] = event
  page.used += 1
  state.tokens.push(event)
  return event
}

function truncateCache(state: LabState, length: number): number {
  const rolledBack = state.tokens.splice(length)
  const activePages = state.pages.filter((page) => page.state === 'active')
  for (const page of activePages) {
    page.slots = Array.from({ length: state.pageSize }, () => null)
    page.used = 0
  }
  for (const token of state.tokens) {
    const page = state.pages.find((item) => item.id === token.pageId)
    if (!page) continue
    const slot = page.slots.findIndex((item) => item === null)
    page.slots[slot] = token
    page.used = Math.max(page.used, slot + 1)
  }
  for (const page of state.pages) {
    if (page.state === 'active' && page.used === 0) {
      page.refs = 0
      page.state = 'free'
    }
  }
  return rolledBack.length
}

export function runRound(previous: LabState): LabState {
  const state: LabState = {
    ...previous,
    tokens: previous.tokens.slice(),
    pages: previous.pages.map((page) => ({ ...page, slots: page.slots.slice() })),
    records: previous.records.slice(),
  }
  const start = state.tokens.length
  const round = state.records.length + 1
  let accepted = 0
  let rejected = 0
  let rolledBack = 0

  let firstMismatch = -1
  for (let offset = 0; offset < state.draftLength; offset += 1) {
    const position = start + offset
    const matches = ACCEPTANCE_PATTERN[position % ACCEPTANCE_PATTERN.length]
    appendToken(state, {
      round,
      position,
      text: tokenWord(position, true),
      source: 'draft',
      decision: matches ? 'accepted' : 'rejected',
    })
    if (firstMismatch < 0 && matches) accepted += 1
    else if (firstMismatch < 0) firstMismatch = offset
  }

  if (firstMismatch >= 0) {
    rejected = 1
    rolledBack = truncateCache(state, start + accepted)
    appendToken(state, {
      round,
      position: start + accepted,
      text: tokenWord(start + accepted, false),
      source: 'verifier',
      decision: 'bonus',
    })
  } else {
    appendToken(state, {
      round,
      position: state.tokens.length,
      text: tokenWord(state.tokens.length, false),
      source: 'verifier',
      decision: 'bonus',
    })
  }

  // Stage timing is a deterministic latency model: each stage's simulated cost
  // scales with its own workload only, so latency settings never influence
  // acceptance decisions or the other stages' numbers.
  const verified = state.draftLength + 1 // every proposal is scored and the verifier emits one bonus token
  const cacheOps = state.draftLength + 1 + rolledBack // slot writes for draft + bonus tokens, plus evictions
  const stages: StageTimings = {
    draftMs: state.latency.draftMs * state.draftLength,
    verifyMs: state.latency.verifyMs * verified,
    cacheMs: state.latency.cacheMs * cacheOps,
  }
  state.records.push({
    id: round,
    proposed: state.draftLength,
    accepted,
    rejected,
    committed: state.tokens.length - start,
    rolledBack,
    stages,
    elapsedMs: stages.draftMs + stages.verifyMs + stages.cacheMs,
    cacheBytes: state.pages.filter((page) => page.state === 'active').length * PAGE_BYTES,
  })
  return state
}

export function setDraftLength(state: LabState, value: number): LabState {
  return { ...state, draftLength: Math.min(8, Math.max(1, Math.round(value))) }
}

export function setPageSize(state: LabState, value: number): LabState {
  const pageSize = Math.min(16, Math.max(2, Math.round(value)))
  const next = createInitialState(state.draftLength, pageSize, state.latency)
  next.nextPageId = state.nextPageId
  return next
}

export function setStageLatency(state: LabState, stage: Stage, value: number): LabState {
  const clamped = Math.min(10, Math.max(0, value))
  const latency: StageLatency = { ...state.latency }
  if (stage === 'draft') latency.draftMs = clamped
  else if (stage === 'verify') latency.verifyMs = clamped
  else latency.cacheMs = clamped
  return { ...state, latency }
}

export function invariantReport(state: LabState): string[] {
  const errors: string[] = []
  const positions = state.tokens.map((token) => token.position)
  if (positions.some((position, index) => position !== index)) errors.push('Token position differs from committed index')
  for (const page of state.pages) {
    const filled = page.slots.filter(Boolean).length
    if (page.state === 'active' && filled !== page.used) errors.push(page.id + ' used count differs from its slots')
    if (page.state === 'free' && (filled !== 0 || page.refs !== 0)) errors.push(page.id + ' free page retains a slot or reference')
  }
  const activeIds = new Set(state.pages.filter((page) => page.state === 'active').map((page) => page.id))
  if (state.tokens.some((token) => !activeIds.has(token.pageId))) errors.push('Committed token points at an inactive page')
  return errors
}

export function benchmark(draftLength: number, rounds = 20, latency: StageLatency = DEFAULT_STAGE_LATENCY): RoundRecord[] {
  let state = createInitialState(draftLength, 4, latency)
  for (let index = 0; index < rounds; index += 1) state = runRound(state)
  return state.records
}

export type BenchmarkSummary = {
  rounds: number
  committed: number
  accepted: number
  rejected: number
  rolledBack: number
  /** Total simulated time per stage across all rounds. */
  stages: StageTimings
  /** Sum of every round's stage times; cross-checks against per-round `elapsedMs`. */
  totalMs: number
  /** Committed tokens per second, derived from the same stage totals. */
  throughput: number
  peakCacheBytes: number
}

export function summarize(records: RoundRecord[]): BenchmarkSummary {
  const stages: StageTimings = { draftMs: 0, verifyMs: 0, cacheMs: 0 }
  let committed = 0
  let accepted = 0
  let rejected = 0
  let rolledBack = 0
  let peakCacheBytes = 0
  for (const record of records) {
    stages.draftMs += record.stages.draftMs
    stages.verifyMs += record.stages.verifyMs
    stages.cacheMs += record.stages.cacheMs
    committed += record.committed
    accepted += record.accepted
    rejected += record.rejected
    rolledBack += record.rolledBack
    peakCacheBytes = Math.max(peakCacheBytes, record.cacheBytes)
  }
  const totalMs = stages.draftMs + stages.verifyMs + stages.cacheMs
  return {
    rounds: records.length,
    committed,
    accepted,
    rejected,
    rolledBack,
    stages,
    totalMs,
    throughput: totalMs > 0 ? (committed / totalMs) * 1000 : 0,
    peakCacheBytes,
  }
}

/**
 * Real wall-clock cost of running the instrumented simulation, measured over a
 * 200-round baseline by default. Compare `perRoundMs` with simulated stage
 * times to confirm recording overhead does not swamp stage differences.
 */
export function instrumentationOverhead(rounds = 200, draftLength = 4, latency: StageLatency = DEFAULT_STAGE_LATENCY) {
  const startedAt = performance.now()
  benchmark(draftLength, rounds, latency)
  const totalMs = performance.now() - startedAt
  return { rounds, totalMs, perRoundMs: rounds > 0 ? totalMs / rounds : 0 }
}
