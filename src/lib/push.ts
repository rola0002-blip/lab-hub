import 'server-only'
import webpush from 'web-push'
import { prisma } from './db'
import { env } from './env'
import { resolveVapidSubject } from './push-subject'
import { classifyPushError, pushService, type PushOutcome, type PushService } from './push-report'
import { failureKind, noteFailure } from './push-failure-log'

export function pushEnabled(): boolean {
  return !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY)
}

export type PushSender = (endpoint: string, p256dh: string, auth: string, payload: string) => Promise<void>

// Apple: "To attempt to deliver the notification immediately, specify `high`."
// The library default is `normal`. Every LabHub push is a user-visible alert.
export const PUSH_URGENCY = 'high' as const
// web-push sets NO socket timeout. A push service that accepts the connection and
// then stays silent (measured against Apple on 2026-12-03: more than 90 s) would
// hold the socket open without limit.
export const PUSH_TIMEOUT_MS = 10_000

let configured = false
let warnedSubject = false
function defaultSender(): PushSender | null {
  if (!pushEnabled()) return null
  if (!configured) {
    // The subject is resolved, never hard-coded: see push-subject.ts for the outage
    // a hard-coded 'mailto:admin@labhub.local' caused.
    const s = resolveVapidSubject(env)
    if (!s.appleSafe && !warnedSubject) {
      warnedSubject = true
      console.warn(`web push: the VAPID subject ${s.subject} (source: ${s.source}) is not a public address. Apple's push service rejects it (403 BadJwtToken), so iPhones and iPads get no push. Set APP_URL to the public https URL or set VAPID_SUBJECT.`)
    }
    // Throws on a malformed key. `configured` then stays false and attemptPush
    // answers null — a server fault, never "this user has no device".
    webpush.setVapidDetails(s.subject, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY)
    configured = true
  }
  return (endpoint, p256dh, auth, payload) =>
    webpush
      .sendNotification({ endpoint, keys: { p256dh, auth } }, payload, { urgency: PUSH_URGENCY, timeout: PUSH_TIMEOUT_MS })
      .then(() => undefined)
}

export async function saveSubscription(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<void> {
  await prisma.pushSubscription.upsert({
    where: { endpoint: sub.endpoint },
    update: { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    create: { userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
  })
}

export async function deleteSubscription(userId: string, endpoint: string): Promise<void> {
  await prisma.pushSubscription.deleteMany({ where: { endpoint, userId } })
}

// A rejected or unanswered push is logged — rate-limited per kind — with the
// service, status and reason. NEVER the endpoint: it is a capability URL.
function logFailure(o: { service: PushService; result: string; statusCode: number | null; reason: string | null }): void {
  const suppressed = noteFailure(failureKind(o))
  if (suppressed === null) return
  console.error(
    `web push ${o.result}: service=${o.service} status=${o.statusCode ?? 'none'} reason=${o.reason ?? 'none'}` +
      (suppressed > 0 ? ` (+${suppressed} more in the last hour)` : ''),
  )
}

// One device. Never rejects: 404/410 prunes the row (result `gone`); every other
// failure keeps the row and is logged.
async function sendOne(send: PushSender, s: { id: string; endpoint: string; p256dh: string; auth: string }, json: string): Promise<PushOutcome> {
  const service = pushService(s.endpoint)
  try {
    await send(s.endpoint, s.p256dh, s.auth, json)
    return { endpoint: s.endpoint, service, result: 'sent', statusCode: null, reason: null }
  } catch (e) {
    const c = classifyPushError(e)
    if (c.result === 'gone') await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {})
    else logFailure({ service, ...c })
    return { endpoint: s.endpoint, service, ...c }
  }
}

type PushPayload = { title: string; body: string; url: string; tag?: string }

// Sends one push to every device of the user and reports what each push service
// answered, one outcome per device. The devices are sent to AT THE SAME TIME: a
// push service that stays silent until the timeout must not hold up the others.
// Returns null when the push could not be ATTEMPTED — the sender could not be
// built (a malformed VAPID key) or the device list could not be read. That is a
// server fault; [] means "push is off, or this user has no device". Never throws.
export async function attemptPush(userId: string, payload: PushPayload, sender?: PushSender): Promise<PushOutcome[] | null> {
  try {
    const send = sender ?? defaultSender()
    if (!send) return [] // push disabled and no injected sender
    const subs = await prisma.pushSubscription.findMany({ where: { userId } })
    const json = JSON.stringify(payload)
    return await Promise.all(subs.map((s) => sendOne(send, s, json)))
  } catch (e) {
    // Rate-limited like every push failure: a malformed key fails EVERY push.
    const suppressed = noteFailure('attempt')
    if (suppressed !== null) {
      console.error(`web push could not be attempted${suppressed > 0 ? ` (+${suppressed} more in the last hour)` : ''}:`, e)
    }
    return null
  }
}

// attemptPush for the callers that only fire a push (chat fan-out, notify()): a
// push that could not be attempted is an empty result. Never throws.
export async function sendPush(userId: string, payload: PushPayload, sender?: PushSender): Promise<PushOutcome[]> {
  return (await attemptPush(userId, payload, sender)) ?? []
}
