import { describe, it, expect, beforeEach, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { resetDb, makeUser } from '../factories'
import { saveSubscription, deleteSubscription, sendPush, attemptPush } from '@/lib/push'
import { _resetFailureLogForTests } from '@/lib/push-failure-log'

const SUB = { endpoint: 'https://push.example/ep1', keys: { p256dh: 'k1', auth: 'a1' } }

describe('web push', () => {
  beforeEach(async () => {
    await resetDb()
    _resetFailureLogForTests()
  })

  it('upserts by endpoint and moves a re-registered endpoint to the new user', async () => {
    const a = await makeUser()
    const b = await makeUser()
    await saveSubscription(a.id, SUB)
    await saveSubscription(a.id, SUB) // idempotent
    expect(await prisma.pushSubscription.count()).toBe(1)
    await saveSubscription(b.id, SUB) // browser re-registered under another account
    const row = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: SUB.endpoint } })
    expect(row.userId).toBe(b.id)
  })

  it('sendPush fans out to all subscriptions and prunes dead endpoints (410)', async () => {
    const u = await makeUser()
    await saveSubscription(u.id, SUB)
    await saveSubscription(u.id, { endpoint: 'https://push.example/ep2', keys: { p256dh: 'k2', auth: 'a2' } })
    // Reject by endpoint identity, not call order: findMany returns the two
    // subscriptions unordered, so a positional mock would prune whichever ran
    // first. Keying the 410 to SUB.endpoint makes the assertion deterministic.
    const sender = vi.fn(async (endpoint: string) => {
      if (endpoint === SUB.endpoint) throw Object.assign(new Error('gone'), { statusCode: 410 })
    })
    const outcomes = await sendPush(u.id, { title: 't', body: 'b', url: '/chat/x' }, sender)
    expect(sender).toHaveBeenCalledTimes(2)
    expect(await prisma.pushSubscription.count()).toBe(1) // the 410 endpoint (ep1) pruned
    expect((await prisma.pushSubscription.findFirstOrThrow()).endpoint).toBe('https://push.example/ep2')
    expect(outcomes).toHaveLength(2)
    expect(outcomes.find((o) => o.endpoint === SUB.endpoint)).toMatchObject({ result: 'gone', statusCode: 410 })
    expect(outcomes.find((o) => o.endpoint === 'https://push.example/ep2')).toMatchObject({ result: 'sent', statusCode: null })
  })

  const APPLE = { endpoint: 'https://web.push.apple.com/tok-apple', keys: { p256dh: 'ka', auth: 'aa' } }
  const GOOGLE = { endpoint: 'https://fcm.googleapis.com/fcm/send/tok-google', keys: { p256dh: 'kg', auth: 'ag' } }
  const MOZ = { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/tok-moz', keys: { p256dh: 'km', auth: 'am' } }
  // Never a network call: the injected sender stands in for every push service.
  const rejectingSender = () => vi.fn(async (endpoint: string) => {
    if (endpoint === APPLE.endpoint) throw Object.assign(new Error('forbidden'), { statusCode: 403, body: '{"reason":"BadJwtToken"}' })
    if (endpoint === MOZ.endpoint) throw new Error('Socket timeout')
  })

  it('reports one outcome per device, keeps a rejected subscription and logs it without the endpoint', async () => {
    const u = await makeUser()
    for (const s of [APPLE, GOOGLE, MOZ]) await saveSubscription(u.id, s)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const outcomes = await sendPush(u.id, { title: 't', body: 'b', url: '/chat/x' }, rejectingSender())
      const by = (service: string) => outcomes.find((o) => o.service === service)
      expect(outcomes).toHaveLength(3)
      expect(by('apple')).toMatchObject({ endpoint: APPLE.endpoint, result: 'rejected', statusCode: 403, reason: 'BadJwtToken' })
      expect(by('google')).toMatchObject({ endpoint: GOOGLE.endpoint, result: 'sent' })
      expect(by('mozilla')).toMatchObject({ endpoint: MOZ.endpoint, result: 'unavailable', statusCode: null, reason: 'Socket timeout' })
      expect(await prisma.pushSubscription.count()).toBe(3) // only 404/410 prunes
      const lines = err.mock.calls.map((c) => c.map(String).join(' '))
      expect(lines.some((l) => l.includes('service=apple') && l.includes('status=403') && l.includes('BadJwtToken'))).toBe(true)
      expect(lines.some((l) => l.includes('service=mozilla') && l.includes('Socket timeout'))).toBe(true)
      for (const l of lines) {
        expect(l).not.toContain('tok-apple')
        expect(l).not.toContain('tok-moz')
        expect(l).not.toContain('tok-google')
      }
    } finally {
      err.mockRestore()
    }
  })

  it('logs a repeated failure once per kind', async () => {
    const u = await makeUser()
    await saveSubscription(u.id, APPLE)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const sender = rejectingSender()
      await sendPush(u.id, { title: 't', body: 'b', url: '/' }, sender)
      await sendPush(u.id, { title: 't', body: 'b', url: '/' }, sender)
      expect(sender).toHaveBeenCalledTimes(2)
      expect(err.mock.calls.filter((c) => c.map(String).join(' ').includes('service=apple'))).toHaveLength(1)
    } finally {
      err.mockRestore()
    }
  })

  it('sends to every device at the same time: a silent push service does not hold up the others', async () => {
    const u = await makeUser()
    for (const s of [APPLE, GOOGLE, MOZ]) await saveSubscription(u.id, s)
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let started = 0
    // Every send waits until ALL three have started. One-by-one sends would wait
    // forever on the first device: the race below turns that into a clear failure.
    const sender = vi.fn(async () => {
      if (++started === 3) release()
      await gate
    })
    const outcomes = await Promise.race([
      sendPush(u.id, { title: 't', body: 'b', url: '/' }, sender),
      new Promise<'held up'>((r) => setTimeout(() => r('held up'), 3_000)),
    ])
    expect(started, 'a device waited for another device').toBe(3)
    if (outcomes === 'held up') throw new Error('the sends did not finish')
    expect(sender).toHaveBeenCalledTimes(3)
    expect(outcomes.map((o) => o.result)).toEqual(['sent', 'sent', 'sent'])
  })

  it('a varying free-text reason is ONE kind in the log; a reason token is its own kind', async () => {
    const u = await makeUser()
    await saveSubscription(u.id, GOOGLE)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      let n = 0
      const sender = vi.fn(async () => {
        throw Object.assign(new Error('unavailable'), { statusCode: 503, body: `<html>Service Unavailable. Request id ${++n}</html>` })
      })
      for (let i = 0; i < 3; i++) await sendPush(u.id, { title: 't', body: 'b', url: '/' }, sender)
      expect(sender).toHaveBeenCalledTimes(3)
      expect(err.mock.calls.filter((c) => String(c[0]).includes('service=google'))).toHaveLength(1)
    } finally {
      err.mockRestore()
    }
  })

  it('attemptPush and sendPush agree on a user without a device: an empty list, not null', async () => {
    const u = await makeUser()
    const sender = vi.fn(async () => {})
    expect(await attemptPush(u.id, { title: 't', body: 'b', url: '/' }, sender)).toEqual([])
    expect(await sendPush(u.id, { title: 't', body: 'b', url: '/' }, sender)).toEqual([])
    expect(sender).not.toHaveBeenCalled()
  })

  // The integration run carries no VAPID_* (vitest does not load .env); a shell that
  // exports them would make this a real send, so the test steps aside then.
  it.skipIf(!!process.env.VAPID_PUBLIC_KEY)('returns no outcome when push is disabled and no sender is injected', async () => {
    const u = await makeUser()
    await saveSubscription(u.id, SUB)
    expect(await sendPush(u.id, { title: 't', body: 'b', url: '/' })).toEqual([])
    expect(await prisma.pushSubscription.count()).toBe(1)
  })

  it('deleteSubscription removes only the owner’s row', async () => {
    const a = await makeUser()
    const b = await makeUser()
    await saveSubscription(a.id, SUB)
    await deleteSubscription(b.id, SUB.endpoint) // not b's
    expect(await prisma.pushSubscription.count()).toBe(1)
    await deleteSubscription(a.id, SUB.endpoint)
    expect(await prisma.pushSubscription.count()).toBe(0)
  })
})
