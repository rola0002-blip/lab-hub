// Web Push outcome vocabulary shared by the server (src/lib/push.ts, the test
// route) and the notification wizard. Pure and client-safe: no `server-only`, no
// I/O. An endpoint is a capability URL for one device: nothing here formats one
// for a client or for a log.
export type PushService = 'apple' | 'google' | 'mozilla' | 'microsoft' | 'other'

// sent: the push service accepted the push. gone: 404/410 — the endpoint is dead
// (the row is pruned). rejected: any other 4xx — OUR request is wrong (the
// 2026 BadJwtToken outage was this class). unavailable: 408, 429, 5xx, or no
// HTTP answer at all (DNS, TLS, the request timeout).
export type PushResult = 'sent' | 'gone' | 'rejected' | 'unavailable'
export type PushOutcome = { endpoint: string; service: PushService; result: PushResult; statusCode: number | null; reason: string | null }
export type PushFailure = Omit<PushOutcome, 'endpoint'>
export type DeviceOutcome = { result: PushResult | 'not_registered'; service: PushService; statusCode: number | null; reason: string | null }
// The body of POST /api/push/test. It never carries an endpoint.
export type PushTestResponse = { ok: true; enabled: boolean; devices: number; sent: number; thisDevice: DeviceOutcome | null; failures: PushFailure[] }

const SERVICE_LABEL: Record<PushService, string> = {
  apple: 'Apple', google: 'Google', mozilla: 'Mozilla', microsoft: 'Microsoft', other: 'The push service',
}

export function pushService(endpoint: string): PushService {
  let h: string
  try {
    h = new URL(endpoint).hostname.toLowerCase()
  } catch {
    return 'other'
  }
  const is = (s: string) => h === s || h.endsWith(`.${s}`)
  if (is('push.apple.com')) return 'apple'
  if (is('googleapis.com')) return 'google'
  if (is('push.services.mozilla.com')) return 'mozilla'
  if (is('notify.windows.com')) return 'microsoft'
  return 'other'
}

// A push service's error body is remote text (JSON from Apple and Mozilla, HTML
// or plain text from Google). Keep one short plain piece of it — it reaches the
// log and the wizard. Every word that holds a slash, a backslash or a percent
// sign is dropped first: a URL in an error text — plain or percent-encoded — can
// be a push endpoint, and an endpoint is a capability URL.
function clean(text: string | null): string | null {
  if (!text) return null
  const s = text
    .replace(/<[^>]*>/g, ' ')
    .replace(/\S*[/\\%]\S*/g, ' ')
    .replace(/[^A-Za-z0-9 _.:,'()-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return s || null
}

function reasonOf(body: unknown): string | null {
  if (typeof body !== 'string' || body.length === 0) return null
  try {
    const j = JSON.parse(body) as Record<string, unknown> | null
    if (j && typeof j === 'object') {
      const nested = j.error && typeof j.error === 'object' ? (j.error as Record<string, unknown>).message : undefined
      const pick = [j.reason, j.error, j.message, nested].find((v) => typeof v === 'string')
      if (typeof pick === 'string') return clean(pick)
    }
  } catch {
    /* not JSON */
  }
  return clean(body)
}

export function classifyPushError(e: unknown): { result: Exclude<PushResult, 'sent'>; statusCode: number | null; reason: string | null } {
  const err = (typeof e === 'object' && e !== null ? e : {}) as { statusCode?: unknown; body?: unknown; code?: unknown; message?: unknown }
  const statusCode = typeof err.statusCode === 'number' ? err.statusCode : null
  if (statusCode === null) {
    const raw = typeof err.code === 'string' ? err.code : typeof err.message === 'string' ? err.message : null
    return { result: 'unavailable', statusCode: null, reason: clean(raw) }
  }
  const reason = reasonOf(err.body)
  if (statusCode === 404 || statusCode === 410) return { result: 'gone', statusCode, reason }
  if (statusCode === 408 || statusCode === 429 || statusCode >= 500) return { result: 'unavailable', statusCode, reason }
  return { result: 'rejected', statusCode, reason }
}

// `endpoint` is the caller's own device (from the request body). It is only
// compared with the caller's outcomes — never fetched, never returned.
export function summarizePushTest(input: { enabled: boolean; outcomes: PushOutcome[]; endpoint: string | null }): PushTestResponse {
  const { enabled, outcomes, endpoint } = input
  const mine = endpoint ? outcomes.find((o) => o.endpoint === endpoint) : undefined
  const thisDevice: DeviceOutcome | null = !endpoint
    ? null
    : mine
      ? { result: mine.result, service: mine.service, statusCode: mine.statusCode, reason: mine.reason }
      : { result: 'not_registered', service: pushService(endpoint), statusCode: null, reason: null }
  return {
    ok: true,
    enabled,
    devices: outcomes.length,
    sent: outcomes.filter((o) => o.result === 'sent').length,
    thisDevice,
    failures: outcomes
      .filter((o) => o.result !== 'sent')
      .map((o) => ({ service: o.service, result: o.result, statusCode: o.statusCode, reason: o.reason })),
  }
}

export type PushTestMessage = { tone: 'ok' | 'warn' | 'error'; text: string; hint?: string; canReset?: boolean }

const ARRIVAL_HINT = 'Nothing arrived? Allow notifications for LabHub in the settings of this device, and turn off Focus or Do Not Disturb.'
const EXPIRED = 'The registration of this device expired and LabHub could not renew it. Close LabHub, open it again, and enable notifications.'

function detail(f: { statusCode: number | null; reason: string | null }): string {
  const parts = [f.statusCode === null ? '' : String(f.statusCode), f.reason ?? ''].filter(Boolean)
  return parts.length ? ` (${parts.join(' ')})` : ''
}

// A rejection that names the JWT (Apple's measured `403 BadJwtToken`) is about
// the SERVER's identity: no device can cure it. Another rejection can come from a
// registration that was made for a different server key: a registration is bound
// to one VAPID public key, and a push service rejects a push signed with another
// (RFC 8292 §4). A new registration cures that, so the device's own result
// offers the manual reset. Which status and reason each push service sends for
// it is not measured here, so the rule is "every rejection that does not name
// the JWT".
const SENDER_FAULT = /jwt/i

// `own`: the failure belongs to THIS device (the wizard posted its endpoint).
function failureMessage(
  f: { result: PushResult | 'not_registered'; service: PushService; statusCode: number | null; reason: string | null },
  own: boolean,
): PushTestMessage {
  const who = SERVICE_LABEL[f.service]
  if (f.result === 'rejected') {
    const head = `${who} rejected the notification${detail(f)}.`
    if (SENDER_FAULT.test(f.reason ?? '')) return { tone: 'error', text: `${head} This is a server setup problem. Tell your admin.` }
    if (!own) return { tone: 'error', text: `${head} Tell your admin.` }
    // The text must stay true AFTER the one manual reset, when the wizard hides the button.
    return { tone: 'error', text: `${head} A reset of notifications on this device can correct this. If it does not, tell your admin.`, canReset: true }
  }
  if (f.result === 'gone' || f.result === 'not_registered') return { tone: 'error', text: EXPIRED }
  return { tone: 'warn', text: `${who} did not accept the notification${detail(f)}. Try again in a minute.` }
}

// The one line the wizard shows after a test. It states what the push service
// answered — never "Sent!" for a push that was rejected.
export function pushTestMessage(r: PushTestResponse): PushTestMessage {
  if (!r.enabled) return { tone: 'error', text: 'Push is not set up on this server. Tell your admin.' }
  const d = r.thisDevice
  if (d) {
    if (d.result === 'sent') return { tone: 'ok', text: 'Sent to this device. It arrives in a few seconds.', hint: ARRIVAL_HINT, canReset: true }
    return failureMessage(d, true)
  }
  // The page could not read this device's subscription: report the account result.
  if (r.devices === 0) return { tone: 'warn', text: 'No device is registered for your account. Enable notifications on this device first.' }
  if (r.sent > 0) return { tone: 'ok', text: `Sent to ${r.sent} of your ${r.devices} registered ${r.devices === 1 ? 'device' : 'devices'}.`, hint: ARRIVAL_HINT }
  return r.failures[0] ? failureMessage(r.failures[0], false) : { tone: 'error', text: 'The test was not sent. Try again.' }
}

export type PushTestDeps = {
  endpoint: () => Promise<string | null> // this device's live endpoint
  test: (endpoint: string | null) => Promise<PushTestResponse | null> // null: the request failed
  resubscribe: () => Promise<boolean> // re-post the live subscription
  reset: () => Promise<boolean> // unsubscribe + subscribe anew (a new endpoint)
}

// One press of "Send test notification": test; repair a registration the server
// does not know (not_registered) or that the push service reports dead (gone);
// test again. At most one reset per press. A request that failed (null — offline,
// or the server answered 503 because it could not attempt the push) repairs
// nothing.
export async function pushTestWithRepair(deps: PushTestDeps): Promise<PushTestResponse | null> {
  let res = await deps.test(await deps.endpoint())
  let didReset = false
  if (res?.enabled && res.thisDevice?.result === 'not_registered') {
    // Re-post first. A subscription minted for another server key cannot be
    // re-posted, so fall back to a new one.
    let ok = await deps.resubscribe()
    if (!ok) {
      ok = await deps.reset()
      didReset = true
    }
    if (ok) res = await deps.test(await deps.endpoint())
  }
  if (res?.enabled && res.thisDevice?.result === 'gone' && !didReset) {
    if (await deps.reset()) res = await deps.test(await deps.endpoint())
  }
  return res
}
