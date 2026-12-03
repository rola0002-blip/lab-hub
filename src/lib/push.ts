import 'server-only'
import webpush from 'web-push'
import { prisma } from './db'
import { env } from './env'
import { resolveVapidSubject } from './push-subject'
import { classifyPushError, pushService, type PushOutcome, type PushService } from './push-report'
import { noteFailure } from './push-failure-log'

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
function defaultSender(): PushSender | null {
  if (!pushEnabled()) return null
  if (!configured) {
    // The subject is resolved, never hard-coded: see push-subject.ts for the outage
    // a hard-coded 'mailto:admin@labhub.local' caused.
    const s = resolveVapidSubject(env)
    if (!s.appleSafe) {
      console.warn(`web push: the VAPID subject ${s.subject} (source: ${s.source}) is not a public address. Apple's push service rejects it (403 BadJwtToken), so iPhones and iPads get no push. Set APP_URL to the public https URL or set VAPID_SUBJECT.`)
    }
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
  const suppressed = noteFailure(`${o.service}:${o.statusCode ?? 'none'}:${o.reason ?? ''}`)
  if (suppressed === null) return
  console.error(
    `web push ${o.result}: service=${o.service} status=${o.statusCode ?? 'none'} reason=${o.reason ?? 'none'}` +
      (suppressed > 0 ? ` (+${suppressed} more in the last hour)` : ''),
  )
}

// Sends one push to every device of the user and reports what each push service
// answered. 404/410 prunes the row (result `gone`); every other failure keeps the
// row and is logged. Never throws.
export async function sendPush(
  userId: string,
  payload: { title: string; body: string; url: string; tag?: string },
  sender?: PushSender,
): Promise<PushOutcome[]> {
  const outcomes: PushOutcome[] = []
  try {
    const send = sender ?? defaultSender()
    if (!send) return outcomes // push disabled and no injected sender
    const subs = await prisma.pushSubscription.findMany({ where: { userId } })
    const json = JSON.stringify(payload)
    for (const s of subs) {
      const service = pushService(s.endpoint)
      try {
        await send(s.endpoint, s.p256dh, s.auth, json)
        outcomes.push({ endpoint: s.endpoint, service, result: 'sent', statusCode: null, reason: null })
      } catch (e) {
        const c = classifyPushError(e)
        outcomes.push({ endpoint: s.endpoint, service, ...c })
        if (c.result === 'gone') await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {})
        else logFailure({ service, ...c })
      }
    }
  } catch (e) {
    console.error('sendPush failed', e) // push must never break the caller
  }
  return outcomes
}
