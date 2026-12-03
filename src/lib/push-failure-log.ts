// Rate limit for the push failure log. A broken push setup fails EVERY push, so
// the first failure of each kind is logged at once and then at most one line per
// kind per hour, with the number of failures that line stands for. State lives on
// globalThis (one map across the Next.js server bundles), like push-squelch.ts.
const g = globalThis as unknown as { labhubPushFailureLog?: Map<string, { at: number; suppressed: number }> }
g.labhubPushFailureLog ??= new Map()

export const FAILURE_LOG_WINDOW_MS = 3_600_000
// A kind is service x status x reason, and the reason is REMOTE text: the number
// of kinds is not ours to bound. The map is capped; the kind that was logged
// longest ago makes room.
export const FAILURE_LOG_MAX_KINDS = 100

// The reason joins the kind only when it is one bare token (BadJwtToken,
// ECONNRESET). Free text can change with every request (a request id in an HTML
// error page) and would make each failure a new kind, logged at once every time.
const TOKEN = /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/
export function failureKind(f: { service: string; statusCode: number | null; reason: string | null }): string {
  return `${f.service}:${f.statusCode ?? 'none'}:${f.reason && TOKEN.test(f.reason) ? f.reason : ''}`
}

// Returns the number of failures swallowed since the last logged line of this
// kind when THIS failure is to be logged; null when it stays silent.
export function noteFailure(key: string, now: number = Date.now()): number | null {
  const map = g.labhubPushFailureLog!
  const prev = map.get(key)
  if (prev && now - prev.at < FAILURE_LOG_WINDOW_MS) {
    prev.suppressed++
    return null
  }
  // Delete before set: a kind that is logged again moves to the end, so the first
  // key is always the kind that was logged longest ago.
  map.delete(key)
  while (map.size >= FAILURE_LOG_MAX_KINDS) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
  map.set(key, { at: now, suppressed: 0 })
  return prev?.suppressed ?? 0
}

export function _resetFailureLogForTests(): void {
  g.labhubPushFailureLog!.clear()
}
