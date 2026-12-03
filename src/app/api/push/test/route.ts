import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSessionUser } from '@/lib/session'
import { attemptPush, pushEnabled } from '@/lib/push'
import { summarizePushTest } from '@/lib/push-report'

const testBody = z.object({ endpoint: z.string().url().max(2048).optional() })

// Test ping for the "Get notified" wizard: sends one real web push to the CALLER's
// own subscriptions (never anyone else's) and reports what each push service
// answered. The optional `endpoint` is the caller's own device: it only selects
// which outcome is "this device" — it is never fetched and never returned.
// A missing body (a tab loaded before v0.36.2) or a forged one degrades to "no
// endpoint"; the answer is still 200. 503 = the server could not even ATTEMPT the
// push (a malformed VAPID key, the device list unreadable): the wizard then
// reports a failed test and repairs nothing. Answering "this device is not
// registered" there would make it reset a registration that is good.
export async function POST(req: Request) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const parsed = testBody.safeParse(await req.json().catch(() => null))
  const endpoint = parsed.success ? (parsed.data.endpoint ?? null) : null
  const outcomes = await attemptPush(user.id, {
    title: 'LabHub test notification',
    body: 'Notifications are working — you can dismiss this.',
    url: '/chat',
    tag: 'test',
  })
  if (outcomes === null) return NextResponse.json({ error: 'push_unavailable' }, { status: 503 })
  return NextResponse.json(summarizePushTest({ enabled: pushEnabled(), outcomes, endpoint }))
}
