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

export type RoundRecord = {
  id: number
  proposed: number
  accepted: number
  rejected: number
  committed: number
  rolledBack: number
  elapsedMs: number
  cacheBytes: number
}

export type LabState = {
  draftLength: number
  pageSize: number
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

export function createInitialState(draftLength = 4, pageSize = 4): LabState {
  return { draftLength, pageSize, tokens: [], pages: [], records: [], nextEventId: 1, nextPageId: 1 }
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
  const startedAt = performance.now()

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

  state.records.push({
    id: round,
    proposed: state.draftLength,
    accepted,
    rejected,
    committed: state.tokens.length - start,
    rolledBack,
    elapsedMs: Math.max(Number.EPSILON, performance.now() - startedAt),
    cacheBytes: state.pages.filter((page) => page.state === 'active').length * PAGE_BYTES,
  })
  return state
}

export function setDraftLength(state: LabState, value: number): LabState {
  return { ...state, draftLength: Math.min(8, Math.max(1, Math.round(value))) }
}

export function setPageSize(state: LabState, value: number): LabState {
  const pageSize = Math.min(16, Math.max(2, Math.round(value)))
  const next = createInitialState(state.draftLength, pageSize)
  next.nextPageId = state.nextPageId
  return next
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

export function benchmark(draftLength: number, rounds = 20): RoundRecord[] {
  let state = createInitialState(draftLength)
  for (let index = 0; index < rounds; index += 1) state = runRound(state)
  return state.records
}
