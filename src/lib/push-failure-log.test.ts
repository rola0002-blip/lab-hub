import { describe, it, expect, beforeEach } from 'vitest'
import { noteFailure, failureKind, _resetFailureLogForTests, FAILURE_LOG_WINDOW_MS, FAILURE_LOG_MAX_KINDS } from './push-failure-log'

describe('noteFailure', () => {
  beforeEach(() => _resetFailureLogForTests())

  it('logs the first failure of a kind at once with nothing suppressed', () => {
    expect(noteFailure('apple:403:BadJwtToken', 1_000)).toBe(0)
  })

  it('stays silent inside the window, then reports the suppressed count and restarts at 0', () => {
    const t0 = 1_000
    expect(noteFailure('k', t0)).toBe(0)
    expect(noteFailure('k', t0 + 1)).toBeNull()
    expect(noteFailure('k', t0 + FAILURE_LOG_WINDOW_MS - 1)).toBeNull()
    expect(noteFailure('k', t0 + FAILURE_LOG_WINDOW_MS)).toBe(2)
    expect(noteFailure('k', t0 + FAILURE_LOG_WINDOW_MS + 1)).toBeNull()
    expect(noteFailure('k', t0 + 2 * FAILURE_LOG_WINDOW_MS)).toBe(1)
    expect(noteFailure('k', t0 + 3 * FAILURE_LOG_WINDOW_MS)).toBe(0) // counter restarted
  })

  it('keys do not affect each other', () => {
    expect(noteFailure('a', 1_000)).toBe(0)
    expect(noteFailure('b', 1_001)).toBe(0)
    expect(noteFailure('a', 1_002)).toBeNull()
    expect(noteFailure('b', 1_003)).toBeNull()
  })

  it('the window is one hour', () => {
    expect(FAILURE_LOG_WINDOW_MS).toBe(3_600_000)
  })

  it('_resetFailureLogForTests clears every kind', () => {
    expect(noteFailure('k', 1_000)).toBe(0)
    _resetFailureLogForTests()
    expect(noteFailure('k', 1_001)).toBe(0)
  })

  it('holds at most FAILURE_LOG_MAX_KINDS kinds: the kind logged longest ago makes room', () => {
    for (let i = 0; i < FAILURE_LOG_MAX_KINDS; i++) expect(noteFailure(`k${i}`, 1_000 + i)).toBe(0)
    expect(noteFailure('k0', 2_000)).toBeNull() // still held: silent inside its window
    expect(noteFailure('new', 2_001)).toBe(0) // evicts k0, the kind logged longest ago
    expect(noteFailure('k0', 2_002)).toBe(0) // forgotten, so it is logged again (and evicts k1)
    expect(noteFailure('k2', 2_003)).toBeNull() // every other kind is still held
    expect(noteFailure(`k${FAILURE_LOG_MAX_KINDS - 1}`, 2_004)).toBeNull()
  })

  it('a kind that is logged again after its window moves to the end of the queue', () => {
    expect(noteFailure('old', 1_000)).toBe(0)
    for (let i = 0; i < FAILURE_LOG_MAX_KINDS - 1; i++) expect(noteFailure(`k${i}`, 1_001)).toBe(0)
    expect(noteFailure('old', 1_000 + FAILURE_LOG_WINDOW_MS)).toBe(0) // logged again: now the newest
    expect(noteFailure('new', 1_001 + FAILURE_LOG_WINDOW_MS)).toBe(0) // evicts k0, not 'old'
    expect(noteFailure('old', 1_002 + FAILURE_LOG_WINDOW_MS)).toBeNull()
  })
})

describe('failureKind', () => {
  it('a bare-token reason is part of the kind', () => {
    expect(failureKind({ service: 'apple', statusCode: 403, reason: 'BadJwtToken' })).toBe('apple:403:BadJwtToken')
    expect(failureKind({ service: 'mozilla', statusCode: null, reason: 'ECONNRESET' })).toBe('mozilla:none:ECONNRESET')
  })

  it('free text, an over-long token and no reason are NOT part of the kind', () => {
    const base = { service: 'google', statusCode: 503 }
    expect(failureKind({ ...base, reason: 'Service Unavailable request id 8f3a91' })).toBe('google:503:')
    expect(failureKind({ ...base, reason: 'Service Unavailable request id 77b2c0' })).toBe('google:503:')
    expect(failureKind({ ...base, reason: 'x'.repeat(41) })).toBe('google:503:')
    expect(failureKind({ ...base, reason: '8f3a91' })).toBe('google:503:') // a bare number or id is not a reason name
    expect(failureKind({ ...base, reason: null })).toBe('google:503:')
  })
})
