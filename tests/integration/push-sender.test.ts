import { describe, it, expect, vi, beforeEach } from 'vitest'

// The real sender, with web-push and the env mocked: no request leaves the process.
const wp = vi.hoisted(() => ({
  setVapidDetails: vi.fn(),
  sendNotification: vi.fn(async () => ({ statusCode: 201 })),
}))
vi.mock('web-push', () => ({ default: wp }))
const mockEnv = vi.hoisted(() => ({
  env: { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', APP_URL: 'https://labhub.example.org', VAPID_SUBJECT: undefined as string | undefined },
}))
vi.mock('@/lib/env', () => mockEnv)

import { prisma } from '@/lib/db'
import { resetDb, makeUser } from '../factories'

const SUB = { endpoint: 'https://web.push.apple.com/tok', keys: { p256dh: 'k', auth: 'a' } }

describe('the production push sender', () => {
  beforeEach(async () => {
    await resetDb()
    wp.setVapidDetails.mockClear()
    wp.sendNotification.mockClear()
    vi.resetModules() // push.ts latches `configured` per module instance
  })

  it('signs with the public APP_URL origin — never the .local placeholder — and sends high urgency with a timeout', async () => {
    mockEnv.env.APP_URL = 'https://labhub.example.org'
    mockEnv.env.VAPID_SUBJECT = undefined
    const { sendPush, saveSubscription, PUSH_TIMEOUT_MS } = await import('@/lib/push')
    const u = await makeUser()
    await saveSubscription(u.id, SUB)
    const outcomes = await sendPush(u.id, { title: 't', body: 'b', url: '/' })
    expect(wp.setVapidDetails).toHaveBeenCalledWith('https://labhub.example.org', 'pub', 'priv')
    expect(wp.sendNotification).toHaveBeenCalledWith(
      { endpoint: SUB.endpoint, keys: SUB.keys },
      JSON.stringify({ title: 't', body: 'b', url: '/' }),
      { urgency: 'high', timeout: PUSH_TIMEOUT_MS },
    )
    expect(PUSH_TIMEOUT_MS).toBe(10_000)
    expect(outcomes).toEqual([{ endpoint: SUB.endpoint, service: 'apple', result: 'sent', statusCode: null, reason: null }])
    expect(await prisma.pushSubscription.count()).toBe(1)
  })

  it('an explicit VAPID_SUBJECT wins', async () => {
    mockEnv.env.VAPID_SUBJECT = 'mailto:ops@lab.example.org'
    const { sendPush, saveSubscription } = await import('@/lib/push')
    const u = await makeUser()
    await saveSubscription(u.id, SUB)
    await sendPush(u.id, { title: 't', body: 'b', url: '/' })
    expect(wp.setVapidDetails).toHaveBeenCalledWith('mailto:ops@lab.example.org', 'pub', 'priv')
  })

  it('warns once when the subject is not Apple-safe (a local APP_URL) and still sends', async () => {
    mockEnv.env.APP_URL = 'http://localhost:3000'
    mockEnv.env.VAPID_SUBJECT = undefined
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { sendPush, saveSubscription } = await import('@/lib/push')
    const u = await makeUser()
    await saveSubscription(u.id, SUB)
    await sendPush(u.id, { title: 't', body: 'b', url: '/' })
    await sendPush(u.id, { title: 't', body: 'b', url: '/' })
    expect(wp.setVapidDetails).toHaveBeenCalledTimes(1)
    expect(wp.setVapidDetails).toHaveBeenCalledWith('mailto:admin@labhub.local', 'pub', 'priv')
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('BadJwtToken'))).toHaveLength(1)
    expect(wp.sendNotification).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('a malformed VAPID key: the push cannot be attempted — attemptPush answers null, sendPush [], one log line', async () => {
    mockEnv.env.APP_URL = 'http://localhost:3000'
    mockEnv.env.VAPID_SUBJECT = undefined
    // web-push validates the keys here and throws on a malformed one.
    wp.setVapidDetails.mockImplementation(() => { throw new Error('Vapid public key should be 65 bytes long when decoded.') })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { attemptPush, sendPush, saveSubscription } = await import('@/lib/push')
      const { _resetFailureLogForTests } = await import('@/lib/push-failure-log')
      _resetFailureLogForTests() // the log state lives on globalThis and survives resetModules
      const u = await makeUser()
      await saveSubscription(u.id, SUB)
      // null — a server fault. [] would read as "this user has no device", and the
      // wizard would then reset a registration that is good.
      expect(await attemptPush(u.id, { title: 't', body: 'b', url: '/' })).toBeNull()
      expect(await sendPush(u.id, { title: 't', body: 'b', url: '/' })).toEqual([])
      expect(await sendPush(u.id, { title: 't', body: 'b', url: '/' })).toEqual([])
      expect(wp.sendNotification).not.toHaveBeenCalled()
      expect(await prisma.pushSubscription.count()).toBe(1) // nothing is pruned
      // Every send retries the setup, but the log and the subject warning stay at one line each.
      expect(wp.setVapidDetails).toHaveBeenCalledTimes(3)
      expect(err.mock.calls.filter((c) => String(c[0]).includes('could not be attempted'))).toHaveLength(1)
      expect(warn.mock.calls.filter((c) => String(c[0]).includes('BadJwtToken'))).toHaveLength(1)
    } finally {
      err.mockRestore()
      warn.mockRestore()
      wp.setVapidDetails.mockReset()
    }
  })
})
