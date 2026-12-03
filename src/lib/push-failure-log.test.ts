import { describe, it, expect, beforeEach } from 'vitest'
import { noteFailure, _resetFailureLogForTests, FAILURE_LOG_WINDOW_MS } from './push-failure-log'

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
})
