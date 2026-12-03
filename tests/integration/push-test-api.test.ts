import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getSessionUser } from '@/lib/session'

vi.mock('@/lib/session', () => ({
  getSessionUser: vi.fn(async () => ({ id: 'u-test', name: 'U', email: 'u@t.local', role: 'member' as const })),
}))
vi.mock('@/lib/push', () => ({
  attemptPush: vi.fn(async () => []),
  pushEnabled: vi.fn(() => true),
}))

import { attemptPush, pushEnabled } from '@/lib/push'
import { POST } from '@/app/api/push/test/route'

const EP = 'https://web.push.apple.com/this-device-token'
const post = (body?: unknown) =>
  POST(new Request('http://localhost/api/push/test', {
    method: 'POST',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }),
  }))

describe('POST /api/push/test', () => {
  beforeEach(() => {
    vi.mocked(getSessionUser).mockReset()
    vi.mocked(getSessionUser).mockResolvedValue({ id: 'u-test', name: 'U', email: 'u@t.local', role: 'member' })
    vi.mocked(attemptPush).mockReset()
    vi.mocked(attemptPush).mockResolvedValue([])
    vi.mocked(pushEnabled).mockReturnValue(true)
  })

  it('pushes to the caller only and reports what the push service answered for this device', async () => {
    vi.mocked(attemptPush).mockResolvedValueOnce([
      { endpoint: EP, service: 'apple', result: 'rejected', statusCode: 403, reason: 'BadJwtToken' },
      { endpoint: 'https://fcm.googleapis.com/fcm/send/other', service: 'google', result: 'sent', statusCode: null, reason: null },
    ])
    const res = await post({ endpoint: EP })
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j).toEqual({
      ok: true, enabled: true, devices: 2, sent: 1,
      thisDevice: { result: 'rejected', service: 'apple', statusCode: 403, reason: 'BadJwtToken' },
      failures: [{ service: 'apple', result: 'rejected', statusCode: 403, reason: 'BadJwtToken' }],
    })
    expect(JSON.stringify(j)).not.toContain('this-device-token') // no endpoint leaves the server
    expect(attemptPush).toHaveBeenCalledTimes(1)
    expect(attemptPush).toHaveBeenCalledWith('u-test', expect.objectContaining({ tag: 'test' }))
  })

  it('an endpoint the server has no row for is not_registered', async () => {
    const j = await (await post({ endpoint: EP })).json()
    expect(j).toMatchObject({ devices: 0, sent: 0, thisDevice: { result: 'not_registered', service: 'apple' } })
  })

  it('no body (a tab loaded before this release) and a forged body degrade to thisDevice null', async () => {
    for (const body of [undefined, 'not json', { endpoint: 42 }, { endpoint: 'not a url' }, [1, 2]]) {
      const res = await post(body)
      expect(res.status).toBe(200)
      expect((await res.json()).thisDevice).toBeNull()
    }
  })

  it('reports enabled:false when the server has no VAPID keys', async () => {
    vi.mocked(pushEnabled).mockReturnValue(false)
    expect(await (await post({ endpoint: EP })).json()).toMatchObject({ ok: true, enabled: false, devices: 0, sent: 0 })
  })

  it('answers 503 when the server could not ATTEMPT the push — never "not registered"', async () => {
    // attemptPush null: a malformed VAPID key, or the device list could not be read.
    vi.mocked(attemptPush).mockResolvedValueOnce(null)
    const res = await post({ endpoint: EP })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'push_unavailable' })
  })

  it('rejects anonymous callers', async () => {
    vi.mocked(getSessionUser).mockResolvedValueOnce(null)
    const res = await post({ endpoint: EP })
    expect(res.status).toBe(401)
    expect(attemptPush).not.toHaveBeenCalled()
  })
})
