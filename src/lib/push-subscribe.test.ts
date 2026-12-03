import { describe, it, expect, vi, afterEach } from 'vitest'
import { subscribeToPush, currentPushEndpoint, resetPushSubscription, healPushSubscription } from './push-subscribe'
import { healPlan, PUSH_ENDPOINT_KEY } from './push-heal'

// Browser-only code, run in node against fakes of navigator.serviceWorker, fetch,
// localStorage and Notification. No request leaves the process.
const OLD = 'https://fcm.googleapis.com/fcm/send/old-token'
const NEW = 'https://fcm.googleapis.com/fcm/send/new-token'

type Call = { url: string; method: string; body: { endpoint?: string } | null }

function browser(opts: {
  subscribed?: boolean // default true: the device holds the OLD subscription
  marker?: string | null // default OLD
  registration?: boolean // default true
  unsubscribe?: () => Promise<boolean>
  subscribe?: () => Promise<unknown>
  publicKey?: string // '' = push is off on the server
  post?: number // status of POST /api/push/subscription
  del?: 'throw'
} = {}) {
  const store = new Map<string, string>()
  const marker = opts.marker === undefined ? OLD : opts.marker
  if (marker !== null) store.set(PUSH_ENDPOINT_KEY, marker)
  const state = { endpoint: opts.subscribed === false ? null : (OLD as string | null), subscribes: 0, unsubscribes: 0 }
  const sub = (endpoint: string) => ({
    toJSON: () => ({ endpoint, keys: { p256dh: 'k', auth: 'a' } }),
    unsubscribe: async () => {
      state.unsubscribes++
      if (opts.unsubscribe) return opts.unsubscribe()
      state.endpoint = null
      return true
    },
  })
  const reg = {
    pushManager: {
      getSubscription: async () => (state.endpoint ? sub(state.endpoint) : null),
      subscribe: async () => {
        state.subscribes++
        if (opts.subscribe) return opts.subscribe()
        state.endpoint = NEW
        return sub(NEW)
      },
    },
  }
  const calls: Call[] = []
  const fetchFake = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET'
    calls.push({ url, method, body: init?.body ? (JSON.parse(init.body) as { endpoint?: string }) : null })
    if (url === '/api/push/vapid') return { ok: true, status: 200, json: async () => ({ publicKey: opts.publicKey ?? 'AAAA' }) }
    if (method === 'DELETE') {
      if (opts.del === 'throw') throw new Error('offline')
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    }
    const status = opts.post ?? 201
    return { ok: status < 400, status, json: async () => ({ ok: true }) }
  })
  vi.stubGlobal('fetch', fetchFake)
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  })
  vi.stubGlobal('navigator', {
    serviceWorker: {
      register: async () => reg,
      ready: Promise.resolve(reg),
      getRegistration: async () => (opts.registration === false ? undefined : reg),
    },
  })
  vi.stubGlobal('Notification', { permission: 'granted' })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const of = (method: string, url: string) => calls.filter((c) => c.method === method && c.url === url)
  return { state, calls, of, warn, marker: () => store.get(PUSH_ENDPOINT_KEY) ?? null }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('subscribeToPush', () => {
  it('subscribes, stores the endpoint on the server, writes the marker and answers true', async () => {
    const b = browser({ subscribed: false, marker: null })
    expect(await subscribeToPush()).toBe(true)
    expect(b.of('POST', '/api/push/subscription').map((c) => c.body)).toEqual([{ endpoint: NEW, keys: { p256dh: 'k', auth: 'a' } }])
    expect(b.marker()).toBe(NEW)
  })

  it('answers false — and writes no marker — when the server refuses the POST; the log holds no endpoint', async () => {
    const b = browser({ subscribed: false, marker: null, post: 500 })
    expect(await subscribeToPush()).toBe(false)
    expect(b.marker()).toBeNull()
    const lines = b.warn.mock.calls.map((c) => c.map(String).join(' '))
    expect(lines).toEqual(['Push subscription was not stored: HTTP 500'])
    expect(lines.join(' ')).not.toContain('new-token')
  })

  it('answers false without a subscribe when push is off on the server (no public key)', async () => {
    const b = browser({ subscribed: false, marker: null, publicKey: '' })
    expect(await subscribeToPush()).toBe(false)
    expect(b.state.subscribes).toBe(0)
    expect(b.of('POST', '/api/push/subscription')).toHaveLength(0)
  })

  it('answers false when the browser refuses the subscription', async () => {
    const b = browser({ subscribed: false, marker: null, subscribe: async () => { throw new Error('denied') } })
    expect(await subscribeToPush()).toBe(false)
    expect(b.marker()).toBeNull()
  })
})

describe('currentPushEndpoint', () => {
  it('is the live endpoint of this device', async () => {
    browser()
    expect(await currentPushEndpoint()).toBe(OLD)
  })

  it('is null without a subscription, without a registration, and without service workers', async () => {
    browser({ subscribed: false })
    expect(await currentPushEndpoint()).toBeNull()
    browser({ registration: false })
    expect(await currentPushEndpoint()).toBeNull()
    vi.stubGlobal('navigator', {})
    expect(await currentPushEndpoint()).toBeNull()
  })
})

describe('resetPushSubscription', () => {
  it('unsubscribes, deletes the old server row, then stores a NEW endpoint and moves the marker', async () => {
    const b = browser()
    expect(await resetPushSubscription()).toBe(true)
    expect(b.state.unsubscribes).toBe(1)
    expect(b.state.endpoint).toBe(NEW)
    const subscription = b.calls.filter((c) => c.url === '/api/push/subscription')
    expect(subscription.map((c) => [c.method, c.body?.endpoint])).toEqual([['DELETE', OLD], ['POST', NEW]])
    expect(b.marker()).toBe(NEW)
  })

  it('answers false and changes NOTHING when the browser keeps the subscription (unsubscribe → false)', async () => {
    const b = browser({ unsubscribe: async () => false })
    expect(await resetPushSubscription()).toBe(false)
    expect(b.state.endpoint).toBe(OLD)
    expect(b.state.subscribes).toBe(0)
    expect(b.calls).toEqual([]) // no DELETE of a row that is still in use, no POST
    expect(b.marker()).toBe(OLD)
  })

  it('answers false when unsubscribe throws; nothing is deleted', async () => {
    const b = browser({ unsubscribe: async () => { throw new Error('boom') } })
    expect(await resetPushSubscription()).toBe(false)
    expect(b.calls).toEqual([])
    expect(b.marker()).toBe(OLD)
  })

  it('keeps the marker when the new subscription cannot be made, so the next launch subscribes again', async () => {
    const b = browser({ subscribe: async () => { throw new Error('push service unreachable') } })
    expect(await resetPushSubscription()).toBe(false)
    expect(b.state.endpoint).toBeNull()
    expect(b.marker()).toBe(OLD)
    expect(healPlan({ permissionGranted: true, storedEndpoint: b.marker(), currentEndpoint: await currentPushEndpoint() })).toBe('resubscribe')
  })

  it('keeps the marker when the server refuses the new endpoint, so the next launch posts it again', async () => {
    const b = browser({ post: 503 })
    expect(await resetPushSubscription()).toBe(false)
    expect(b.state.endpoint).toBe(NEW)
    expect(b.marker()).toBe(OLD)
    expect(healPlan({ permissionGranted: true, storedEndpoint: b.marker(), currentEndpoint: await currentPushEndpoint() })).toBe('repost')
  })

  it('a failed DELETE of the old row does not stop the reset', async () => {
    const b = browser({ del: 'throw' })
    expect(await resetPushSubscription()).toBe(true)
    expect(b.marker()).toBe(NEW)
  })

  it('without a subscription it only subscribes', async () => {
    const b = browser({ subscribed: false, marker: null })
    expect(await resetPushSubscription()).toBe(true)
    expect(b.state.unsubscribes).toBe(0)
    expect(b.of('DELETE', '/api/push/subscription')).toHaveLength(0)
    expect(b.marker()).toBe(NEW)
  })
})

describe('healPushSubscription', () => {
  it('does nothing when the marker equals the live endpoint', async () => {
    const b = browser()
    await healPushSubscription()
    expect(b.calls).toEqual([])
  })

  it('posts a live endpoint that the marker does not match, then moves the marker', async () => {
    const b = browser({ marker: 'https://fcm.googleapis.com/fcm/send/rotated-away' })
    await healPushSubscription()
    expect(b.of('POST', '/api/push/subscription').map((c) => c.body?.endpoint)).toEqual([OLD])
    expect(b.marker()).toBe(OLD)
  })

  it('subscribes again when the marker proves an opt-in and the subscription is gone', async () => {
    const b = browser({ subscribed: false })
    await healPushSubscription()
    expect(b.state.subscribes).toBe(1)
    expect(b.marker()).toBe(NEW)
  })

  it('never subscribes without the permission, and never without a marker', async () => {
    const b = browser({ subscribed: false, marker: null })
    await healPushSubscription()
    expect(b.state.subscribes).toBe(0)
    const c = browser({ subscribed: false }) // a marker, but the permission is not granted
    vi.stubGlobal('Notification', { permission: 'default' })
    await healPushSubscription()
    expect(c.state.subscribes).toBe(0)
  })
})
