import { describe, it, expect, vi } from 'vitest'
import {
  pushService, classifyPushError, summarizePushTest, pushTestMessage, pushTestWithRepair,
  type PushOutcome, type PushTestResponse, type DeviceOutcome,
} from './push-report'

const APPLE = 'https://web.push.apple.com/tok-apple'
const GOOGLE = 'https://fcm.googleapis.com/fcm/send/tok-google'

describe('pushService', () => {
  it('names the push service from the endpoint host', () => {
    expect(pushService('https://web.push.apple.com/abc')).toBe('apple')
    expect(pushService('https://fcm.googleapis.com/fcm/send/x')).toBe('google')
    expect(pushService('https://android.googleapis.com/gcm/send/x')).toBe('google')
    expect(pushService('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe('mozilla')
    expect(pushService('https://wns2-sg2p.notify.windows.com/w/?token=x')).toBe('microsoft')
  })

  it('anything else — including a look-alike host and a non-URL — is other', () => {
    expect(pushService('https://push.example/x')).toBe('other')
    expect(pushService('not a url')).toBe('other')
    expect(pushService('https://evilpush.apple.com.example.org/x')).toBe('other')
    expect(pushService('https://notpush.apple.com/x')).toBe('other')
  })
})

describe('classifyPushError', () => {
  it('404 and 410 → gone', () => {
    expect(classifyPushError({ statusCode: 410 })).toEqual({ result: 'gone', statusCode: 410, reason: null })
    expect(classifyPushError({ statusCode: 404 })).toEqual({ result: 'gone', statusCode: 404, reason: null })
  })

  it('Apple 403 BadJwtToken → rejected with the reason', () => {
    expect(classifyPushError({ statusCode: 403, body: '{"reason":"BadJwtToken"}' })).toEqual({ result: 'rejected', statusCode: 403, reason: 'BadJwtToken' })
  })

  it('a Mozilla-shaped 400 → the `error` field', () => {
    const body = '{"code":400,"errno":103,"error":"Bad Request","message":"x"}'
    expect(classifyPushError({ statusCode: 400, body })).toEqual({ result: 'rejected', statusCode: 400, reason: 'Bad Request' })
  })

  it('a nested error.message is read', () => {
    expect(classifyPushError({ statusCode: 403, body: '{"error":{"message":"deep"}}' }).reason).toBe('deep')
  })

  it('an HTML body is reduced to plain short text', () => {
    const c = classifyPushError({ statusCode: 401, body: '<html><body><h1>Unauthorized</h1><script>x</script></body></html>' })
    expect(c.result).toBe('rejected')
    expect(c.statusCode).toBe(401)
    expect(c.reason).not.toMatch(/[<>]/)
    expect(c.reason).toContain('Unauthorized')
    expect(c.reason!.length).toBeLessThanOrEqual(80)
  })

  it('a long body is cut to 80 characters; an empty body gives no reason', () => {
    expect(classifyPushError({ statusCode: 400, body: 'a'.repeat(300) }).reason).toHaveLength(80)
    expect(classifyPushError({ statusCode: 400, body: '' })).toEqual({ result: 'rejected', statusCode: 400, reason: null })
    expect(classifyPushError({ statusCode: 400, body: '{"reason":"<>"}' }).reason).toBeNull()
  })

  it('a URL in an error text is dropped: it can be a push endpoint (a capability URL)', () => {
    expect(classifyPushError({ message: 'connect ECONNREFUSED https://fcm.googleapis.com/fcm/send/SECRETTOKEN' }).reason).toBe('connect ECONNREFUSED')
    const c = classifyPushError({
      statusCode: 400,
      body: 'A valid endpoint should be specified as such: https://fcm.googleapis.com/wp/dHIoDxE7:APA91bH or fcm.googleapis.com/fcm/send/SECRETTOKEN',
    })
    expect(c.reason).toBe('A valid endpoint should be specified as such: or')
    expect(classifyPushError({ statusCode: 403, body: '{"reason":"see https://web.push.apple.com/SECRETTOKEN"}' }).reason).toBe('see')
    // A reason that is ONLY a URL leaves nothing.
    expect(classifyPushError({ statusCode: 400, body: 'https://web.push.apple.com/SECRETTOKEN' }).reason).toBeNull()
    // Percent-encoded and backslash forms hold no slash, and are dropped too.
    expect(classifyPushError({ statusCode: 400, body: 'bad token https%3A%2F%2Fweb.push.apple.com%2FSECRETTOKEN' }).reason).toBe('bad token')
    expect(classifyPushError({ message: 'refused https:\\\\host\\SECRETTOKEN now' }).reason).toBe('refused now')
  })

  it('408, 429 and 5xx → unavailable', () => {
    expect(classifyPushError({ statusCode: 408 }).result).toBe('unavailable')
    expect(classifyPushError({ statusCode: 429 }).result).toBe('unavailable')
    expect(classifyPushError({ statusCode: 503, body: 'Service Unavailable' })).toEqual({ result: 'unavailable', statusCode: 503, reason: 'Service Unavailable' })
  })

  it('no HTTP answer → unavailable with the error code or message', () => {
    expect(classifyPushError(new Error('Socket timeout'))).toEqual({ result: 'unavailable', statusCode: null, reason: 'Socket timeout' })
    expect(classifyPushError({ code: 'ENOTFOUND' })).toEqual({ result: 'unavailable', statusCode: null, reason: 'ENOTFOUND' })
    expect(classifyPushError(Object.assign(new Error('getaddrinfo ENOTFOUND x'), { code: 'ENOTFOUND' })).reason).toBe('ENOTFOUND')
  })

  it('a non-object throw → unavailable with no reason', () => {
    for (const e of [null, 'x', undefined, 42]) {
      expect(classifyPushError(e)).toEqual({ result: 'unavailable', statusCode: null, reason: null })
    }
  })
})

const out = (endpoint: string, over: Partial<PushOutcome> = {}): PushOutcome => ({
  endpoint, service: pushService(endpoint), result: 'sent', statusCode: null, reason: null, ...over,
})

describe('summarizePushTest', () => {
  const outcomes = [
    out(APPLE, { result: 'rejected', statusCode: 403, reason: 'BadJwtToken' }),
    out(GOOGLE),
    out('https://updates.push.services.mozilla.com/wpush/v2/tok-moz', { result: 'unavailable', reason: 'Socket timeout' }),
  ]

  it('picks this device’s outcome and counts the account', () => {
    const r = summarizePushTest({ enabled: true, outcomes, endpoint: APPLE })
    expect(r).toEqual({
      ok: true, enabled: true, devices: 3, sent: 1,
      thisDevice: { result: 'rejected', service: 'apple', statusCode: 403, reason: 'BadJwtToken' },
      failures: [
        { service: 'apple', result: 'rejected', statusCode: 403, reason: 'BadJwtToken' },
        { service: 'mozilla', result: 'unavailable', statusCode: null, reason: 'Socket timeout' },
      ],
    })
  })

  it('an endpoint the outcomes do not hold → not_registered with the service of that endpoint', () => {
    const r = summarizePushTest({ enabled: true, outcomes: [out(GOOGLE)], endpoint: 'https://web.push.apple.com/other' })
    expect(r.thisDevice).toEqual({ result: 'not_registered', service: 'apple', statusCode: null, reason: null })
    expect(r.devices).toBe(1)
    expect(r.sent).toBe(1)
    expect(r.failures).toEqual([])
  })

  it('no endpoint → thisDevice null', () => {
    expect(summarizePushTest({ enabled: true, outcomes, endpoint: null }).thisDevice).toBeNull()
    expect(summarizePushTest({ enabled: false, outcomes: [], endpoint: null })).toEqual({
      ok: true, enabled: false, devices: 0, sent: 0, thisDevice: null, failures: [],
    })
  })

  it('never carries an endpoint', () => {
    const s = JSON.stringify(summarizePushTest({ enabled: true, outcomes, endpoint: APPLE }))
    expect(s).not.toContain('tok-apple')
    expect(s).not.toContain('tok-google')
    expect(s).not.toContain('tok-moz')
    expect(s).not.toContain('endpoint')
  })
})

const resp = (over: Partial<PushTestResponse> = {}): PushTestResponse => ({
  ok: true, enabled: true, devices: 1, sent: 1, thisDevice: null, failures: [], ...over,
})
const dev = (over: Partial<DeviceOutcome> = {}): DeviceOutcome => ({ result: 'sent', service: 'apple', statusCode: null, reason: null, ...over })

describe('pushTestMessage', () => {
  it('disabled', () => {
    expect(pushTestMessage(resp({ enabled: false }))).toEqual({ tone: 'error', text: 'Push is not set up on this server. Tell your admin.' })
  })

  it('this device sent → ok, with a hint and the reset offer', () => {
    const m = pushTestMessage(resp({ thisDevice: dev() }))
    expect(m.tone).toBe('ok')
    expect(m.text).toBe('Sent to this device. It arrives in a few seconds.')
    expect(m.hint).toMatch(/Nothing arrived\?/)
    expect(m.canReset).toBe(true)
  })

  it('rejected for the JWT → a server setup problem, the exact text, and NO reset offer', () => {
    expect(pushTestMessage(resp({ sent: 0, thisDevice: dev({ result: 'rejected', statusCode: 403, reason: 'BadJwtToken' }) }))).toEqual({
      tone: 'error', text: 'Apple rejected the notification (403 BadJwtToken). This is a server setup problem. Tell your admin.',
    })
    for (const reason of ['ExpiredJwtToken', 'invalid JWT provided']) {
      const m = pushTestMessage(resp({ sent: 0, thisDevice: dev({ result: 'rejected', service: 'google', statusCode: 403, reason }) }))
      expect(m.text).toBe(`Google rejected the notification (403 ${reason}). This is a server setup problem. Tell your admin.`)
      expect(m.canReset).toBeUndefined()
    }
  })

  it('any other rejection of THIS device → the reset offer (a registration made for another server key)', () => {
    expect(pushTestMessage(resp({ sent: 0, thisDevice: dev({ result: 'rejected', statusCode: 400, reason: 'VapidPkHashMismatch' }) }))).toEqual({
      tone: 'error',
      text: 'Apple rejected the notification (400 VapidPkHashMismatch). A reset of notifications on this device can correct this. If it does not, tell your admin.',
      canReset: true,
    })
  })

  it('rejected with neither status nor reason → no parentheses', () => {
    expect(pushTestMessage(resp({ thisDevice: dev({ result: 'rejected', service: 'other' }) })).text).toBe(
      'The push service rejected the notification. A reset of notifications on this device can correct this. If it does not, tell your admin.',
    )
  })

  it('rejected with only a status or only a reason', () => {
    expect(pushTestMessage(resp({ thisDevice: dev({ result: 'rejected', service: 'google', statusCode: 400 }) })).text).toBe(
      'Google rejected the notification (400). A reset of notifications on this device can correct this. If it does not, tell your admin.',
    )
    expect(pushTestMessage(resp({ thisDevice: dev({ result: 'rejected', service: 'microsoft', reason: 'x' }) })).text).toBe(
      'Microsoft rejected the notification (x). A reset of notifications on this device can correct this. If it does not, tell your admin.',
    )
  })

  it('unavailable → warn, try again', () => {
    expect(pushTestMessage(resp({ thisDevice: dev({ result: 'unavailable', service: 'mozilla', reason: 'Socket timeout' }) }))).toEqual({
      tone: 'warn', text: 'Mozilla did not accept the notification (Socket timeout). Try again in a minute.',
    })
  })

  it('gone and not_registered → the expired-registration line', () => {
    for (const result of ['gone', 'not_registered'] as const) {
      const m = pushTestMessage(resp({ thisDevice: dev({ result }) }))
      expect(m.tone).toBe('error')
      expect(m.text).toMatch(/^The registration of this device expired/)
    }
  })

  it('no thisDevice: 0 devices', () => {
    expect(pushTestMessage(resp({ devices: 0, sent: 0 }))).toEqual({
      tone: 'warn', text: 'No device is registered for your account. Enable notifications on this device first.',
    })
  })

  it('no thisDevice: sent counts, singular and plural', () => {
    const one = pushTestMessage(resp({ devices: 1, sent: 1 }))
    expect(one.text).toBe('Sent to 1 of your 1 registered device.')
    expect(one.tone).toBe('ok')
    expect(one.hint).toBeDefined()
    expect(one.canReset).toBeUndefined()
    expect(pushTestMessage(resp({ devices: 2, sent: 1 })).text).toBe('Sent to 1 of your 2 registered devices.')
  })

  it('no thisDevice: only failures → the first failure', () => {
    expect(pushTestMessage(resp({
      devices: 1, sent: 0, failures: [{ service: 'apple', result: 'rejected', statusCode: 403, reason: 'BadJwtToken' }],
    })).text).toBe('Apple rejected the notification (403 BadJwtToken). This is a server setup problem. Tell your admin.')
  })

  it('no thisDevice: a rejection of ANOTHER device never offers a reset of this one', () => {
    expect(pushTestMessage(resp({
      devices: 1, sent: 0, failures: [{ service: 'google', result: 'rejected', statusCode: 403, reason: null }],
    }))).toEqual({ tone: 'error', text: 'Google rejected the notification (403). Tell your admin.' })
  })

  it('no thisDevice: devices but neither sent nor failures', () => {
    expect(pushTestMessage(resp({ devices: 1, sent: 0, failures: [] }))).toEqual({ tone: 'error', text: 'The test was not sent. Try again.' })
  })
})

describe('pushTestWithRepair', () => {
  const r = (result: DeviceOutcome['result'] | null, over: Partial<PushTestResponse> = {}): PushTestResponse =>
    resp({ thisDevice: result === null ? null : dev({ result }), ...over })

  function deps(tests: Array<PushTestResponse | null>, opts: { resubscribe?: boolean; reset?: boolean; endpoints?: string[] } = {}) {
    const endpoints = opts.endpoints ?? ['ep-1']
    let e = 0
    let t = 0
    return {
      endpoint: vi.fn(async () => endpoints[Math.min(e++, endpoints.length - 1)]),
      test: vi.fn(async () => tests[Math.min(t++, tests.length - 1)]),
      resubscribe: vi.fn(async () => opts.resubscribe ?? false),
      reset: vi.fn(async () => opts.reset ?? false),
    }
  }

  it('(1) sent at once → one test, no repair', async () => {
    const d = deps([r('sent')])
    expect((await pushTestWithRepair(d))?.thisDevice?.result).toBe('sent')
    expect(d.test).toHaveBeenCalledTimes(1)
    expect(d.resubscribe).not.toHaveBeenCalled()
    expect(d.reset).not.toHaveBeenCalled()
  })

  it('(2) not_registered → resubscribe → second test; no reset', async () => {
    const d = deps([r('not_registered'), r('sent')], { resubscribe: true })
    expect((await pushTestWithRepair(d))?.thisDevice?.result).toBe('sent')
    expect(d.test).toHaveBeenCalledTimes(2)
    expect(d.reset).not.toHaveBeenCalled()
  })

  it('(3) not_registered → resubscribe fails → reset → second test; never a second reset', async () => {
    const d = deps([r('not_registered'), r('gone')], { resubscribe: false, reset: true })
    expect((await pushTestWithRepair(d))?.thisDevice?.result).toBe('gone')
    expect(d.resubscribe).toHaveBeenCalledTimes(1)
    expect(d.reset).toHaveBeenCalledTimes(1)
    expect(d.test).toHaveBeenCalledTimes(2)
  })

  it('(4) not_registered → resubscribe and reset both fail → the first response, one test', async () => {
    const first = r('not_registered')
    const d = deps([first, r('sent')], { resubscribe: false, reset: false })
    expect(await pushTestWithRepair(d)).toBe(first)
    expect(d.test).toHaveBeenCalledTimes(1)
  })

  it('(5) gone → reset → second test with the NEW endpoint', async () => {
    const d = deps([r('gone'), r('sent')], { reset: true, endpoints: ['ep-old', 'ep-new'] })
    expect((await pushTestWithRepair(d))?.thisDevice?.result).toBe('sent')
    expect(d.reset).toHaveBeenCalledTimes(1)
    expect(d.endpoint).toHaveBeenCalledTimes(2)
    expect(d.test.mock.calls).toEqual([['ep-old'], ['ep-new']])
  })

  it('(6) gone → reset fails → one test', async () => {
    const d = deps([r('gone'), r('sent')], { reset: false })
    expect((await pushTestWithRepair(d))?.thisDevice?.result).toBe('gone')
    expect(d.test).toHaveBeenCalledTimes(1)
  })

  it('(7) not_registered → resubscribe → gone → reset → third test', async () => {
    const d = deps([r('not_registered'), r('gone'), r('sent')], { resubscribe: true, reset: true })
    expect((await pushTestWithRepair(d))?.thisDevice?.result).toBe('sent')
    expect(d.resubscribe).toHaveBeenCalledTimes(1)
    expect(d.reset).toHaveBeenCalledTimes(1)
    expect(d.test).toHaveBeenCalledTimes(3)
  })

  it('(8) push disabled → no repair', async () => {
    const d = deps([r('not_registered', { enabled: false })], { resubscribe: true, reset: true })
    await pushTestWithRepair(d)
    expect(d.test).toHaveBeenCalledTimes(1)
    expect(d.resubscribe).not.toHaveBeenCalled()
    expect(d.reset).not.toHaveBeenCalled()
    const g = deps([r('gone', { enabled: false })], { reset: true })
    await pushTestWithRepair(g)
    expect(g.reset).not.toHaveBeenCalled()
  })

  it('(9) the request fails → null, no repair', async () => {
    const d = deps([null], { resubscribe: true, reset: true })
    expect(await pushTestWithRepair(d)).toBeNull()
    expect(d.test).toHaveBeenCalledTimes(1)
    expect(d.resubscribe).not.toHaveBeenCalled()
    expect(d.reset).not.toHaveBeenCalled()
  })

  it('(10) thisDevice null → no repair', async () => {
    const d = deps([r(null)], { resubscribe: true, reset: true })
    expect((await pushTestWithRepair(d))?.thisDevice).toBeNull()
    expect(d.test).toHaveBeenCalledTimes(1)
    expect(d.resubscribe).not.toHaveBeenCalled()
    expect(d.reset).not.toHaveBeenCalled()
  })
})
