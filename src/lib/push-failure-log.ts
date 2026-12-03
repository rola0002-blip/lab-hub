// Rate limit for the push failure log. A broken push setup fails EVERY push, so
// the first failure of each kind is logged at once and then at most one line per
// kind per hour, with the number of failures that line stands for. State lives on
// globalThis (one map across the Next.js server bundles), like push-squelch.ts.
// The key space is small: service x status x reason.
const g = globalThis as unknown as { labhubPushFailureLog?: Map<string, { at: number; suppressed: number }> }
g.labhubPushFailureLog ??= new Map()

export const FAILURE_LOG_WINDOW_MS = 3_600_000

// Returns the number of failures swallowed since the last logged line of this
// kind when THIS failure is to be logged; null when it stays silent.
export function noteFailure(key: string, now: number = Date.now()): number | null {
  const map = g.labhubPushFailureLog!
  const prev = map.get(key)
  if (prev && now - prev.at < FAILURE_LOG_WINDOW_MS) {
    prev.suppressed++
    return null
  }
  map.set(key, { at: now, suppressed: 0 })
  return prev?.suppressed ?? 0
}

export function _resetFailureLogForTests(): void {
  g.labhubPushFailureLog!.clear()
}
