import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// public/sw.js is a classic script for the ServiceWorkerGlobalScope. Run the REAL
// file against a minimal fake scope and drive its listeners.
function loadWorker() {
  const listeners: Record<string, (e: unknown) => void> = {}
  const showNotification = vi.fn(async (..._args: unknown[]) => undefined)
  const skipWaiting = vi.fn(async () => undefined)
  const cache = { add: vi.fn(async (..._args: unknown[]) => undefined), match: vi.fn(async () => undefined) }
  const clients = { claim: vi.fn(async () => undefined), matchAll: vi.fn(async () => []), openWindow: vi.fn(async () => null) }
  const self = {
    addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn },
    registration: { showNotification, pushManager: {} },
    skipWaiting,
    clients,
  }
  const ctx = vm.createContext({
    self, clients,
    caches: { open: vi.fn(async () => cache), keys: vi.fn(async () => []), delete: vi.fn(async () => true) },
    fetch: vi.fn(), atob, Response: { error: () => null }, console,
  })
  vm.runInContext(readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8'), ctx)
  return { listeners, showNotification, skipWaiting, cache }
}

async function dispatch(listener: (e: unknown) => void, event: Record<string, unknown>) {
  let pending: Promise<unknown> = Promise.resolve()
  listener({ ...event, waitUntil: (p: Promise<unknown>) => { pending = p } })
  await pending
}

const pushOf = (payload: unknown) => ({ data: { json: () => payload } })
const FALLBACK = ['LabHub', { body: '', data: { url: '/' } }] as const

describe('sw.js push handler', () => {
  it('a tagged push sets the tag and renotify (Chromium re-alerts on same-tag replacement)', async () => {
    const w = loadWorker()
    await dispatch(w.listeners.push, pushOf({ title: '#general', body: 'Ann: hi', url: '/chat/c1?msg=m1', tag: 'c1' }))
    expect(w.showNotification).toHaveBeenCalledTimes(1)
    expect(w.showNotification).toHaveBeenCalledWith('#general', {
      body: 'Ann: hi', data: { url: '/chat/c1?msg=m1' }, tag: 'c1', renotify: true,
    })
  })

  it('an untagged push carries neither tag nor renotify', async () => {
    const w = loadWorker()
    await dispatch(w.listeners.push, pushOf({ title: 'Booking', body: 'Starts soon', url: '/bookings' }))
    expect(w.showNotification).toHaveBeenCalledTimes(1)
    const [title, options] = w.showNotification.mock.calls[0] as [string, Record<string, unknown>]
    expect(title).toBe('Booking')
    expect(Object.keys(options).sort()).toEqual(['body', 'data'])
    expect(options).toEqual({ body: 'Starts soon', data: { url: '/bookings' } })
  })

  it('a payload that is not JSON still shows the fallback notification', async () => {
    const w = loadWorker()
    await dispatch(w.listeners.push, { data: { json: () => { throw new SyntaxError('Unexpected token') } } })
    expect(w.showNotification).toHaveBeenCalledTimes(1)
    expect(w.showNotification).toHaveBeenCalledWith(...FALLBACK)
  })

  it('a push without data shows the fallback notification', async () => {
    const w = loadWorker()
    await dispatch(w.listeners.push, { data: null })
    expect(w.showNotification).toHaveBeenCalledTimes(1)
    expect(w.showNotification).toHaveBeenCalledWith(...FALLBACK)
  })

  it('a non-object JSON payload shows the fallback notification', async () => {
    const w = loadWorker()
    await dispatch(w.listeners.push, pushOf('x'))
    expect(w.showNotification).toHaveBeenCalledTimes(1)
    expect(w.showNotification).toHaveBeenCalledWith(...FALLBACK)
  })

  it('fields of the wrong type fall back one by one; a JSON null and an array show the fallback', async () => {
    const w = loadWorker()
    await dispatch(w.listeners.push, pushOf({ title: 5, body: {}, url: 7, tag: 5 }))
    expect(w.showNotification).toHaveBeenLastCalledWith(...FALLBACK)
    await dispatch(w.listeners.push, pushOf(null))
    expect(w.showNotification).toHaveBeenLastCalledWith(...FALLBACK)
    await dispatch(w.listeners.push, pushOf(['a', 'b']))
    expect(w.showNotification).toHaveBeenLastCalledWith(...FALLBACK)
    expect(w.showNotification).toHaveBeenCalledTimes(3)
    for (const call of w.showNotification.mock.calls) {
      expect(Object.keys(call[1] as Record<string, unknown>).sort()).toEqual(['body', 'data'])
    }
  })

  it('an empty tag sets neither tag nor renotify (renotify needs a non-empty tag)', async () => {
    const w = loadWorker()
    await dispatch(w.listeners.push, pushOf({ title: 'LabHub', body: 'b', url: '/', tag: '' }))
    const [, options] = w.showNotification.mock.calls[0] as [string, Record<string, unknown>]
    expect(Object.keys(options).sort()).toEqual(['body', 'data'])
  })
})

describe('sw.js install handler', () => {
  it('precaches the offline page, then takes over at once (skipWaiting)', async () => {
    const w = loadWorker()
    await dispatch(w.listeners.install, {})
    expect(w.cache.add).toHaveBeenCalledWith('/offline.html')
    expect(w.skipWaiting).toHaveBeenCalledTimes(1)
    expect(w.cache.add.mock.invocationCallOrder[0]).toBeLessThan(w.skipWaiting.mock.invocationCallOrder[0])
  })
})
