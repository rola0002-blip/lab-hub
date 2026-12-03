import { test, expect } from '@playwright/test'
import { wipe, runWizard, signIn, ADMIN, waitForHydration, db, createMemberViaInvite, acceptInvite, seedSystem } from './helpers'
import { COLOSSUS_BOT_ID } from '@/features/bot/ids'

test.beforeEach(async ({ page }) => {
  await wipe()
  // wipe() empties the org, so every test re-runs the first-run wizard
  await runWizard(page)
  await signIn(page, ADMIN.email, ADMIN.password)
  await waitForHydration(page)
})

test('activity heartbeat fires on load', async ({ page }) => {
  // The Bell mounts on every app page and useActivity sends immediately.
  const pinged = page.waitForRequest((r) => r.url().includes('/api/activity') && r.method() === 'POST', { timeout: 15_000 })
  await page.goto('/chat')
  await pinged
})

test('bell tray offers notification setup; wizard opens and closes', async ({ page }) => {
  // Headless Chromium reports Notification.permission 'denied' or 'default'
  // with no subscription — either way the tray must offer setup.
  await page.goto('/chat')
  await page.getByRole('button', { name: 'Notifications' }).click()
  await page.getByRole('button', { name: 'Set up notifications' }).click()
  await expect(page.getByRole('dialog', { name: 'Get notified' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Get notified' })).not.toBeVisible()
})

test('push test endpoint reports that push is not configured (e2e has no VAPID keys)', async ({ page }) => {
  await page.goto('/chat')
  const { status, body } = await page.evaluate(() =>
    fetch('/api/push/test', { method: 'POST' }).then(async (r) => ({ status: r.status, body: (await r.json()) as unknown })))
  expect(status).toBe(200)
  // playwright.config.ts blanks VAPID_* for the e2e server: push is disabled, so
  // the server can never call a real push service from a spec.
  expect(body).toEqual({ ok: true, enabled: false, devices: 0, sent: 0, thisDevice: null, failures: [] })
})

test('setup row stays visible without scrolling when the list overflows', async ({ page }) => {
  // Seed BEFORE first visit so even a mount-time fetch sees the rows.
  const me = await db.user.findFirstOrThrow({ where: { email: ADMIN.email } })
  await db.notification.createMany({
    data: Array.from({ length: 12 }, (_, i) => ({
      userId: me.id, type: 'issue_assigned', payload: { message: `overflow row ${i}` },
    })),
  })
  await page.setViewportSize({ width: 1280, height: 500 }) // 70vh tray = 350px < 12 rows
  await page.goto('/chat')
  await page.getByRole('button', { name: 'Notifications' }).click()
  const setup = page.getByRole('button', { name: 'Set up notifications' })
  await expect(setup).toBeVisible()
  const box = await setup.boundingBox()
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height).toBeLessThanOrEqual(500)
  // The list really is populated AND scrolls in its own region — not an empty-tray fluke.
  await expect(page.getByText('overflow row 11')).toBeVisible()
})

// Wave 23: the wizard's test reports what the push service answered and repairs
// a dead registration. Every push endpoint below is intercepted by page.route —
// and push is disabled for the e2e server (playwright.config.ts) — so no spec
// can reach a real push service.
const W23_EP = 'https://fcm.googleapis.com/fcm/send/e2e-w23'

// A device whose push is ON: granted permission + a service-worker registration
// that holds a subscription. Headless Chromium has no push service, so the
// registration is a fake; window.__push records what the page did to it.
async function fakeSubscribedDevice(page: import('@playwright/test').Page) {
  await page.addInitScript((ep) => {
    class FakeNotification {
      static permission = 'granted'
      static requestPermission() { return Promise.resolve('granted') }
      onclick: (() => void) | null = null
      close() {}
    }
    const w = window as unknown as { Notification: unknown; __push: { subscribed: boolean; endpoint: string; unsubscribes: number; subscribes: number } }
    w.Notification = FakeNotification
    const state = { subscribed: true, endpoint: ep, unsubscribes: 0, subscribes: 0 }
    w.__push = state
    const sub = () => ({
      toJSON: () => ({ endpoint: state.endpoint, keys: { p256dh: 'k', auth: 'a' } }),
      unsubscribe: () => { state.subscribed = false; state.unsubscribes++; return Promise.resolve(true) },
    })
    const reg = {
      showNotification: () => Promise.resolve(),
      pushManager: {
        getSubscription: () => Promise.resolve(state.subscribed ? sub() : null),
        subscribe: () => {
          state.subscribed = true
          state.subscribes++
          state.endpoint = `${ep}-renewed-${state.subscribes}`
          return Promise.resolve(sub())
        },
      },
    }
    // The launch heal compares this marker with the live endpoint: equal ⇒ no call.
    localStorage.setItem('labhub.push-endpoint', ep)
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { ready: Promise.resolve(reg), register: () => Promise.resolve(reg), getRegistration: () => Promise.resolve(reg) },
      configurable: true,
    })
  }, W23_EP)
}

test('a device with push on can reopen the wizard; the test reports what the push service answered', async ({ page }) => {
  const calls: (string | null)[] = []
  // Installed BEFORE the navigation: a route added mid-page severs SSE (v0.27.1).
  await page.route('**/api/push/test', async (route) => {
    calls.push((route.request().postDataJSON() as { endpoint?: string } | null)?.endpoint ?? null)
    await route.fulfill({
      json: {
        ok: true, enabled: true, devices: 1, sent: 0,
        thisDevice: { result: 'rejected', service: 'apple', statusCode: 403, reason: 'BadJwtToken' },
        failures: [{ service: 'apple', result: 'rejected', statusCode: 403, reason: 'BadJwtToken' }],
      },
    })
  })
  await fakeSubscribedDevice(page)
  await page.goto('/chat')
  await waitForHydration(page)

  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  const row = page.getByRole('button', { name: /Send a test notification/ })
  await expect(row).toBeVisible()
  await expect(page.getByRole('button', { name: 'Set up notifications' })).toHaveCount(0)
  await row.click()

  const dialog = page.getByRole('dialog', { name: 'Get notified' })
  await expect(dialog.getByText('Push is enabled on this device.')).toBeVisible()
  const testButton = dialog.getByRole('button', { name: 'Send test notification' })
  // The dialog opens with the focus on its heading, which is not in the tab
  // order. Shift+Tab from there wraps to the last control: the focus never
  // leaves the dialog (use-focus-trap, shared by every modal).
  await expect(dialog.getByRole('heading', { name: 'Get notified' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(testButton).toBeFocused()
  await testButton.click()
  const rejected = dialog.getByText(
    'Apple rejected the notification (403 BadJwtToken). This is a server setup problem. Tell your admin.',
    { exact: true },
  )
  await expect(rejected).toBeVisible()
  // The pressed button is disabled during the test and loses the focus: the
  // result line takes it (a keyboard user is never left on <body>). Measured in
  // Chromium: the focus is on <body> already when the page sends the test
  // request, so this does not depend on how fast the mocked answer comes.
  await expect(rejected).toBeFocused()
  // The result line is the last element of the dialog and is not in the tab
  // order either: Tab from it wraps to the first control.
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(testButton).toBeFocused()
  await expect(dialog.getByText('Sent!')).toHaveCount(0)
  expect(calls).toEqual([W23_EP])
  await expect(dialog.getByRole('button', { name: /Still nothing\?/ })).toHaveCount(0)
})

test('a dead registration is renewed by one press; a manual reset stays available once', async ({ page }) => {
  const calls: (string | null)[] = []
  const posted: string[] = []
  const deleted: string[] = []
  // All intercepts BEFORE the navigation (v0.27.1: a mid-page route severs SSE).
  await page.route('**/api/push/vapid', (route) => route.fulfill({ json: { publicKey: 'AAAA' } }))
  await page.route('**/api/push/subscription', async (route) => {
    const req = route.request()
    const ep = (req.postDataJSON() as { endpoint: string }).endpoint
    if (req.method() === 'DELETE') {
      deleted.push(ep)
      await route.fulfill({ status: 200, json: { ok: true } })
    } else {
      posted.push(ep)
      await route.fulfill({ status: 201, json: { ok: true } })
    }
  })
  await page.route('**/api/push/test', async (route) => {
    const ep = (route.request().postDataJSON() as { endpoint?: string } | null)?.endpoint ?? null
    calls.push(ep)
    await route.fulfill({
      json: ep === W23_EP
        ? {
            ok: true, enabled: true, devices: 1, sent: 0,
            thisDevice: { result: 'gone', service: 'google', statusCode: 410, reason: null },
            failures: [{ service: 'google', result: 'gone', statusCode: 410, reason: null }],
          }
        : {
            ok: true, enabled: true, devices: 1, sent: 1,
            thisDevice: { result: 'sent', service: 'google', statusCode: null, reason: null },
            failures: [],
          },
    })
  })
  await fakeSubscribedDevice(page)
  await page.goto('/chat')
  await waitForHydration(page)

  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  await page.getByRole('button', { name: /Send a test notification/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Get notified' })
  await expect(dialog.getByText('Push is enabled on this device.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Send test notification' }).click()

  const sentLine = dialog.getByText('Sent to this device. It arrives in a few seconds.', { exact: true })
  await expect(sentLine).toBeVisible()
  expect(calls).toEqual([W23_EP, W23_EP + '-renewed-1'])
  expect(posted).toEqual([W23_EP + '-renewed-1'])
  expect(deleted).toEqual([W23_EP])
  expect(await page.evaluate(() => (window as unknown as { __push: { unsubscribes: number } }).__push.unsubscribes)).toBe(1)

  const reset = dialog.getByRole('button', { name: 'Still nothing? Reset notifications on this device' })
  await reset.click()
  await expect.poll(() => calls.length).toBe(3)
  expect(calls[2]).toBe(W23_EP + '-renewed-2')
  expect(await page.evaluate(() => (window as unknown as { __push: { unsubscribes: number } }).__push.unsubscribes)).toBe(2)
  await expect(sentLine).toBeVisible()
  // The SECOND result is on screen (it carries canReset again): the reset offer
  // must not come back. Checked here, not while the request is in flight — the
  // button is also absent then, whatever the once-only rule does.
  await expect(dialog.getByRole('button', { name: /Still nothing\?/ })).toHaveCount(0)
  // The button that held the focus is gone: the focus is on the result line.
  await expect(sentLine).toBeFocused()
})

test('a manual reset that fails says so and sends no second test', async ({ page }) => {
  const calls: (string | null)[] = []
  const deleted: string[] = []
  // All intercepts BEFORE the navigation (v0.27.1: a mid-page route severs SSE).
  // No public key: a new registration cannot be made, so the reset fails.
  await page.route('**/api/push/vapid', (route) => route.fulfill({ json: { publicKey: '' } }))
  await page.route('**/api/push/subscription', async (route) => {
    const req = route.request()
    if (req.method() === 'DELETE') deleted.push((req.postDataJSON() as { endpoint: string }).endpoint)
    await route.fulfill({ status: 200, json: { ok: true } })
  })
  await page.route('**/api/push/test', async (route) => {
    calls.push((route.request().postDataJSON() as { endpoint?: string } | null)?.endpoint ?? null)
    await route.fulfill({
      json: {
        ok: true, enabled: true, devices: 1, sent: 1,
        thisDevice: { result: 'sent', service: 'google', statusCode: null, reason: null },
        failures: [],
      },
    })
  })
  await fakeSubscribedDevice(page)
  await page.goto('/chat')
  await waitForHydration(page)

  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  await page.getByRole('button', { name: /Send a test notification/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Get notified' })
  await dialog.getByRole('button', { name: 'Send test notification' }).click()
  await expect(dialog.getByText('Sent to this device. It arrives in a few seconds.', { exact: true })).toBeVisible()

  await dialog.getByRole('button', { name: 'Still nothing? Reset notifications on this device' }).click()
  const failed = dialog.getByText(
    'LabHub could not reset notifications on this device. Enable notifications again. If the problem stays, close LabHub and open it again.',
    { exact: true },
  )
  await expect(failed).toBeVisible()
  await expect(failed).toBeFocused()
  // No second test: with no registration on this device it would report the
  // account's OTHER devices.
  expect(calls).toEqual([W23_EP])
  expect(deleted).toEqual([W23_EP])
  await expect(dialog.getByText(/^Sent to/)).toHaveCount(0)
  // This device has no registration now, so the wizard offers to enable it again.
  await expect(dialog.getByRole('button', { name: 'Enable notifications' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /Still nothing\?/ })).toHaveCount(0)
})

// Task 8 (v0.32.0): every qualifying message alerts — the 3 s burst throttle
// is gone. Headless Chromium can't hear WebAudio and Notification.permission
// is denied, so the chime is observed through a fake AudioContext counting
// oscillator starts (playChime schedules exactly 2 taps per chime): two
// messages sent under 3 s apart must BOTH chime (4 taps). Under the old
// PingThrottle the second was swallowed at 2 taps — this spec is its
// regression pin.
test('every message chimes: a 2-message burst under 3 s sounds twice (no throttle)', async ({ page, browser }) => {
  test.setTimeout(120_000)
  const me = await db.user.findFirstOrThrow({ where: { email: ADMIN.email } })

  // Bob joins via invite in his own context (unique client IP — the
  // messaging.spec rate-limit-bucket pattern).
  const token = await createMemberViaInvite(page, 'chimebob@lab.test', 'member')
  const bobCtx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '10.20.31.7' } })
  const bob = await bobCtx.newPage()
  await acceptInvite(bob, token, 'Chime Bob', 'MemberPass!1234')
  const bobUser = await db.user.findFirstOrThrow({ where: { email: 'chimebob@lab.test' } })

  // Seed the channel + both memberships directly (no UI churn): both pages
  // load AFTER this, so each one's fresh SSE subscription snapshot covers it.
  const conv = await db.conversation.create({
    data: { type: 'CHANNEL', name: 'burst-chime', createdById: me.id },
  })
  await db.conversationMember.createMany({
    data: [
      { conversationId: conv.id, userId: me.id },
      { conversationId: conv.id, userId: bobUser.id },
    ],
  })

  // Viewer (admin): fake AudioContext counts chime taps; sounds on for this
  // device. Both armed before the dashboard load so the Bell reads them at
  // mount (addInitScript applies to this and later navigations only).
  await page.addInitScript(() => {
    localStorage.setItem('sounds', '1')
    const w = window as unknown as { __chimeTaps: number; AudioContext: unknown }
    w.__chimeTaps = 0
    class FakeParam {
      setValueAtTime() {}
      exponentialRampToValueAtTime() {}
    }
    class FakeOsc {
      type = ''
      frequency = new FakeParam()
      connect() {}
      start() { w.__chimeTaps += 1 }
      stop() {}
    }
    class FakeGain {
      gain = new FakeParam()
      connect() {}
    }
    class FakeFilter {
      type = ''
      frequency = { value: 0 }
      connect() {}
    }
    class FakeAudioContext {
      state = 'running'
      currentTime = 0
      get destination() { return {} }
      resume() { return Promise.resolve() }
      createOscillator() { return new FakeOsc() }
      createGain() { return new FakeGain() }
      createBiquadFilter() { return new FakeFilter() }
    }
    w.AudioContext = FakeAudioContext
  })
  // The conversation rail only exists on /chat pages, so gate the store's
  // readiness on the conversations fetch itself: resolve only when the
  // response actually carries the seeded channel (the SSE msg handler needs
  // it loaded before Bob's messages land).
  const convLoaded = page.waitForResponse(async (r) => {
    if (!r.url().includes('/api/chat/conversations')) return false
    const d = (await r.json()) as { conversations?: { id: string }[] }
    return d.conversations?.some((c) => c.id === conv.id) ?? false
  }, { timeout: 30_000 })
  await page.goto('/dashboard')
  await waitForHydration(page)
  await convLoaded

  await bob.goto('/chat/' + conv.id)
  await expect(bob.getByRole('heading', { name: '#burst-chime' })).toBeVisible()
  const box = bob.getByPlaceholder('Write a message…')
  await box.fill('burst one')
  await box.press('Enter')
  await bob.waitForTimeout(500) // well inside the old 3 s throttle window
  await box.fill('burst two')
  await box.press('Enter')

  // 2 taps per chime × 2 chimes; under the throttle the count sticks at 2.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __chimeTaps?: number }).__chimeTaps ?? 0), { timeout: 20_000 })
    .toBe(4)

  await bobCtx.close()
})

// Task 9 (v0.32.0): the browser OS-popup arm. Headless Chromium can't render
// real OS popups, so Notification is faked via addInitScript (permission
// 'granted', every construction recorded — constructions, because the tag's
// replace-not-stack semantics are asserted by UNIQUE tags, not by absence).
// Covers: exactly-once per message (the 30 s poll never pops), the ≤100-char
// preview slice, silent:true (the chime is the sound), tag=cid replacement,
// click → focus + /chat/<cid> navigation, silence while the conversation is
// open and focused, and silence in a muted conversation — with a liveness
// re-check (one more unmuted popup) proving SSE still flowed through the
// quiet gap rather than the connection having died.
test('OS popups: once per message, same-tag replacement, silent when focused or muted', async ({ page, browser }) => {
  test.setTimeout(120_000)
  const me = await db.user.findFirstOrThrow({ where: { email: ADMIN.email } })

  // Bob joins via invite in his own context (unique rate-limit bucket).
  const token = await createMemberViaInvite(page, 'popupbob@lab.test', 'member')
  const bobCtx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '10.20.31.9' } })
  const bob = await bobCtx.newPage()
  await acceptInvite(bob, token, 'Popup Bob', 'MemberPass!1234')
  const bobUser = await db.user.findFirstOrThrow({ where: { email: 'popupbob@lab.test' } })

  // Three seeded channels: the popup target, one the VIEWER muted, and a
  // third unmuted one for the post-muted liveness re-check (by then the
  // viewer is INSIDE the popup target via the click navigation, where
  // open-and-focused suppression would rightly eat its messages).
  const conv = await db.conversation.create({ data: { type: 'CHANNEL', name: 'popup-chan', createdById: me.id } })
  const mutedConv = await db.conversation.create({ data: { type: 'CHANNEL', name: 'popup-muted', createdById: me.id } })
  const liveConv = await db.conversation.create({ data: { type: 'CHANNEL', name: 'popup-live', createdById: me.id } })
  await db.conversationMember.createMany({
    data: [
      { conversationId: conv.id, userId: me.id },
      { conversationId: conv.id, userId: bobUser.id },
      { conversationId: mutedConv.id, userId: me.id, muted: true },
      { conversationId: mutedConv.id, userId: bobUser.id },
      { conversationId: liveConv.id, userId: me.id },
      { conversationId: liveConv.id, userId: bobUser.id },
    ],
  })

  // Viewer: fake Notification grants permission and records constructions;
  // instances are kept so the test can invoke each popup's onclick (the
  // funnel assigns it after construction, so it is read at click time).
  await page.addInitScript(() => {
    const w = window as unknown as {
      __notifs: { title: string; body: string; tag: string; silent?: boolean }[]
      __notifInstances: { onclick: (() => void) | null }[]
      Notification: unknown
    }
    w.__notifs = []
    w.__notifInstances = []
    class FakeNotification {
      static permission = 'granted'
      static requestPermission() { return Promise.resolve('granted') }
      onclick: (() => void) | null = null
      close() {}
      constructor(title: string, opts: NotificationOptions) {
        w.__notifs.push({ title, body: opts.body ?? '', tag: opts.tag ?? '', silent: opts.silent ?? undefined })
        w.__notifInstances.push(this)
      }
    }
    w.Notification = FakeNotification
  })

  // Gate the store's readiness on BOTH seeded channels being loaded (the
  // SSE msg handler needs the conversation in the store before messages land).
  const convLoaded = page.waitForResponse(async (r) => {
    if (!r.url().includes('/api/chat/conversations')) return false
    const d = (await r.json()) as { conversations?: { id: string }[] }
    const ids = d.conversations?.map((c) => c.id) ?? []
    return ids.includes(conv.id) && ids.includes(mutedConv.id) && ids.includes(liveConv.id)
  }, { timeout: 30_000 })
  await page.goto('/dashboard')
  await waitForHydration(page)
  await convLoaded

  await bob.goto('/chat/' + conv.id)
  await expect(bob.getByRole('heading', { name: '#popup-chan' })).toBeVisible()
  const box = bob.getByPlaceholder('Write a message…')
  await box.fill('popup one')
  await box.press('Enter')
  await bob.waitForTimeout(500)
  await box.fill('popup two')
  await box.press('Enter')

  // Exactly once per message: 2 constructions, never 3+ (a double-fire would
  // show up here; the 30 s poll path never pops by design).
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __notifs?: unknown[] }).__notifs?.length ?? 0), { timeout: 20_000 })
    .toBe(2)
  const notifs = await page.evaluate(() => (window as unknown as { __notifs: { title: string; body: string; tag: string; silent?: boolean }[] }).__notifs)
  for (const n of notifs) {
    expect(n.title).toBe('#popup-chan')
    expect(n.tag).toBe(conv.id) // tag=cid: the second message REPLACES, never stacks
    expect(n.silent).toBe(true) // the chime is the sound — no double audio
    expect(n.body.length).toBeLessThanOrEqual(100) // preview slice
    expect(n.body.startsWith('Popup Bob: ')).toBe(true)
  }
  expect(new Set(notifs.map((n) => n.tag)).size).toBe(1) // same conversation → one live popup

  // Click: focus the tab and navigate to the conversation.
  await page.evaluate(() => (window as unknown as { __notifInstances: { onclick: (() => void) | null }[] }).__notifInstances[1].onclick?.())
  await page.waitForURL('**/chat/' + conv.id)

  // Open AND focused → no popup. Headless pages must actually hold focus for
  // this half, so assert the precondition instead of silently passing on a
  // focus-less tab (where suppression would wrongly look like success).
  await page.bringToFront()
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true)
  await box.fill('while you read')
  await box.press('Enter')
  // The message arriving in the viewer's own log proves the SSE event was
  // delivered — the bell funnel saw it too and chose silence.
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('while you read')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(500) // any popup construction would land well inside this
  expect(await page.evaluate(() => (window as unknown as { __notifs: unknown[] }).__notifs.length)).toBe(2)

  // Muted conversation → no popup, with a liveness re-check after the gap.
  await bob.goto('/chat/' + mutedConv.id)
  await expect(bob.getByRole('heading', { name: '#popup-muted' })).toBeVisible()
  const mbox = bob.getByPlaceholder('Write a message…')
  await mbox.fill('muted hello')
  await mbox.press('Enter')
  await page.waitForTimeout(1_500) // SSE delivery is ~instant locally; only then assert quiet
  expect(await page.evaluate(() => (window as unknown as { __notifs: unknown[] }).__notifs.length)).toBe(2)
  // Liveness re-check in the third unmuted channel (the viewer never opened
  // it): one more popup proves SSE flowed through the muted quiet gap.
  await bob.goto('/chat/' + liveConv.id)
  await expect(bob.getByRole('heading', { name: '#popup-live' })).toBeVisible()
  const lbox = bob.getByPlaceholder('Write a message…')
  await lbox.fill('still alive')
  await lbox.press('Enter')
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __notifs?: unknown[] }).__notifs?.length ?? 0), { timeout: 20_000 })
    .toBe(3)

  await bobCtx.close()
})

// Installed-PWA popouts (iOS 16.4+/Android): those platforms throw on the
// page-context Notification constructor, so the funnel must route through
// registration.showNotification. Standalone mode + the SW registration are
// faked via addInitScript; the constructor is ALSO faked so the spec can
// prove it was never used. Covers: SW popouts once per message, ≤100-char
// slice, silent:true, tag=cid, data.url deep link, zero constructor calls,
// and silence while the conversation is open and focused.
test('standalone PWA: popouts render via the service worker, never the constructor', async ({ page, browser }) => {
  test.setTimeout(120_000)
  const me = await db.user.findFirstOrThrow({ where: { email: ADMIN.email } })

  const token = await createMemberViaInvite(page, 'swbob@lab.test', 'member')
  const bobCtx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '10.20.31.10' } })
  const bob = await bobCtx.newPage()
  await acceptInvite(bob, token, 'SW Bob', 'MemberPass!1234')
  const bobUser = await db.user.findFirstOrThrow({ where: { email: 'swbob@lab.test' } })

  const conv = await db.conversation.create({ data: { type: 'CHANNEL', name: 'sw-chan', createdById: me.id } })
  await db.conversationMember.createMany({
    data: [
      { conversationId: conv.id, userId: me.id },
      { conversationId: conv.id, userId: bobUser.id },
    ],
  })

  // Viewer: standalone display-mode, a stubbed SW registration (with enough
  // surface for SwRegister/heal to no-op), a recording showNotification, and
  // a recording constructor that must stay at zero calls.
  await page.addInitScript(() => {
    const w = window as unknown as {
      __swNotifs: { title: string; body: string; tag: string; silent?: boolean; data?: { url?: string } }[]
      __ctorNotifs: unknown[]
      Notification: unknown
    }
    // The recordings must survive the viewer's later full-page navigation
    // into the conversation (init scripts re-run per document and would
    // otherwise reset both arrays mid-spec); sessionStorage is per-tab and
    // persists across same-origin navigations.
    w.__swNotifs = JSON.parse(sessionStorage.getItem('e2e.swNotifs') ?? '[]')
    w.__ctorNotifs = JSON.parse(sessionStorage.getItem('e2e.ctorNotifs') ?? '[]')
    class FakeNotification {
      static permission = 'granted'
      static requestPermission() { return Promise.resolve('granted') }
      onclick: (() => void) | null = null
      close() {}
      constructor(title: string, opts: NotificationOptions) {
        w.__ctorNotifs.push({ title, opts })
        sessionStorage.setItem('e2e.ctorNotifs', JSON.stringify(w.__ctorNotifs))
      }
    }
    w.Notification = FakeNotification
    Object.defineProperty(window, 'matchMedia', {
      value: (q: string) => ({
        matches: q === '(display-mode: standalone)', media: q, onchange: null,
        addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
        dispatchEvent() { return false },
      }),
    })
    const sw = {
      showNotification: (title: string, opts: NotificationOptions) => {
        w.__swNotifs.push({ title, body: opts.body ?? '', tag: opts.tag ?? '', silent: opts.silent ?? undefined, data: opts.data as { url?: string } | undefined })
        sessionStorage.setItem('e2e.swNotifs', JSON.stringify(w.__swNotifs))
      },
      // SwRegister calls register(); the launch heal (if present) reads
      // pushManager — a stable stored endpoint keeps it a silent no-op.
      register: () => Promise.resolve(sw),
      pushManager: { getSubscription: () => Promise.resolve({ toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-stable', keys: { p256dh: 'k', auth: 'a' } }) }) },
    }
    localStorage.setItem('labhub.push-endpoint', 'https://fcm.googleapis.com/fcm/send/e2e-stable')
    // `register` must sit on the container too: SwRegister calls
    // navigator.serviceWorker.register('/sw.js') whenever 'serviceWorker' in
    // navigator holds (which this fake needs, for the funnel's gate) — a
    // missing register() throws synchronously and crashes hydration.
    Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve(sw), register: () => Promise.resolve(sw) }, configurable: true })
  })

  const convLoaded = page.waitForResponse(async (r) => {
    if (!r.url().includes('/api/chat/conversations')) return false
    const d = (await r.json()) as { conversations?: { id: string }[] }
    return (d.conversations?.map((c) => c.id) ?? []).includes(conv.id)
  }, { timeout: 30_000 })
  await page.goto('/dashboard')
  await waitForHydration(page)
  await convLoaded

  await bob.goto('/chat/' + conv.id)
  await expect(bob.getByRole('heading', { name: '#sw-chan' })).toBeVisible()
  const box = bob.getByPlaceholder('Write a message…')
  await box.fill('sw one')
  await box.press('Enter')
  await bob.waitForTimeout(500)
  await box.fill('sw two')
  await box.press('Enter')

  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __swNotifs?: unknown[] }).__swNotifs?.length ?? 0), { timeout: 20_000 })
    .toBe(2)
  const swNotifs = await page.evaluate(() => (window as unknown as { __swNotifs: { title: string; body: string; tag: string; silent?: boolean; data?: { url?: string } }[] }).__swNotifs)
  for (const n of swNotifs) {
    expect(n.title).toBe('#sw-chan')
    expect(n.tag).toBe(conv.id) // tag=cid: same-conversation replacement
    expect(n.silent).toBe(true) // the chime is the sound — no double audio
    expect(n.body.length).toBeLessThanOrEqual(100)
    expect(n.body.startsWith('SW Bob: ')).toBe(true)
    expect(n.data?.url).toBe('/chat/' + conv.id) // notificationclick deep link
  }
  // The constructor arm must never fire in standalone mode.
  expect(await page.evaluate(() => (window as unknown as { __ctorNotifs: unknown[] }).__ctorNotifs.length)).toBe(0)

  // Open AND focused → no popout. The viewer must first ENTER the
  // conversation (the Task 9 spec got there via the popup's onclick nav):
  // from /dashboard there is no Messages log and openCid is null, so nothing
  // would suppress — the phase below would prove nothing.
  await page.goto('/chat/' + conv.id)
  await waitForHydration(page)
  await expect(page.getByRole('heading', { name: '#sw-chan' })).toBeVisible()
  // Assert the focus precondition first: a focus-less tab would make
  // suppression look like success for nothing.
  await page.bringToFront()
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true)
  await box.fill('while you read')
  await box.press('Enter')
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('while you read')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => (window as unknown as { __swNotifs: unknown[] }).__swNotifs.length)).toBe(2)

  await bobCtx.close()
})

// W20-C: a bell ROW pops out exactly once, and its paired LabHub Bot DM never
// adds a second popup. Training requests are the probe: createTrainingRequest
// writes a training_request row for every admin (XPS/AFM have no managers, so
// the admins are the W21-A fallback deciders) AND a suppressed bot DM. The
// second request runs AFTER the admin's chat store knows the bot DM (reload +
// conversations gate) — before W20-C that DM's msg event raised a second popup
// titled "LabHub Bot".
test('bell rows pop out once; the paired bot DM stays silent', async ({ page, browser }) => {
  test.setTimeout(120_000)
  await seedSystem()
  const me = await db.user.findFirstOrThrow({ where: { email: ADMIN.email } })
  const xps = await db.equipment.create({ data: { name: 'XPS', certificationRequired: true, approvalPolicy: 'NONE' } })
  const afm = await db.equipment.create({ data: { name: 'AFM', certificationRequired: true, approvalPolicy: 'NONE' } })

  const token = await createMemberViaInvite(page, 'rowbob@lab.test', 'member')
  const bobCtx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '10.20.31.11' } })
  const bob = await bobCtx.newPage()
  await acceptInvite(bob, token, 'Row Bob', 'MemberPass!1234')

  await page.addInitScript(() => {
    const w = window as unknown as {
      __notifs: { title: string; body: string; tag: string; silent?: boolean }[]
      __notifInstances: { onclick: (() => void) | null }[]
      Notification: unknown
    }
    w.__notifs = []
    w.__notifInstances = []
    class FakeNotification {
      static permission = 'granted'
      static requestPermission() { return Promise.resolve('granted') }
      onclick: (() => void) | null = null
      close() {}
      constructor(title: string, opts: NotificationOptions) {
        w.__notifs.push({ title, body: opts.body ?? '', tag: opts.tag ?? '', silent: opts.silent ?? undefined })
        w.__notifInstances.push(this)
      }
    }
    w.Notification = FakeNotification
  })
  const notifs = () => page.evaluate(() => (window as unknown as { __notifs: { title: string; body: string; tag: string; silent?: boolean }[] }).__notifs)
  await page.goto('/dashboard')
  await waitForHydration(page)

  const requestTraining = async (eqId: string, name: string) => {
    await bob.goto(`/booking/${eqId}`)
    await waitForHydration(bob)
    await bob.getByRole('main').getByRole('button', { name: 'Request training' }).click()
    const ask = bob.getByRole('dialog', { name: `Request training — ${name}` })
    await ask.getByRole('button', { name: 'Send request' }).click()
    await expect(bob.getByText('Training request sent.')).toBeVisible()
  }

  // ── First request: the row pops out (title/body/tag/silent) ──────────────────
  await requestTraining(xps.id, 'XPS')
  await expect.poll(async () => (await notifs()).length, { timeout: 20_000 }).toBe(1)
  const [first] = await notifs()
  expect(first.title).toBe('Training request')
  expect(first.body).toContain('Row Bob requested training on XPS')
  expect(first.tag).toBe('notif:training_request')
  expect(first.silent).toBe(true)

  // ── Make the admin's chat store know the bot DM, then request again ─────────
  const botDm = await db.conversation.findFirstOrThrow({
    where: { type: 'DM', AND: [{ members: { some: { userId: me.id } } }, { members: { some: { userId: COLOSSUS_BOT_ID } } }] },
  })
  const convLoaded = page.waitForResponse(async (r) => {
    if (!r.url().includes('/api/chat/conversations')) return false
    const d = (await r.json()) as { conversations?: { id: string }[] }
    return (d.conversations ?? []).some((c) => c.id === botDm.id)
  }, { timeout: 30_000 })
  await page.reload()
  await waitForHydration(page)
  await convLoaded

  await requestTraining(afm.id, 'AFM')
  await expect.poll(async () => (await notifs()).length, { timeout: 20_000 }).toBe(1)
  await page.waitForTimeout(1_500) // quiet gap: a bot-DM popup would land here
  const after = await notifs()
  expect(after).toHaveLength(1)
  expect(after[0].body).toContain('AFM')
  expect(after.some((n) => n.title === 'LabHub Bot')).toBe(false)

  // ── Clicking the popup lands on the row's target ────────────────────────────
  await page.evaluate(() => (window as unknown as { __notifInstances: { onclick: (() => void) | null }[] }).__notifInstances[0].onclick?.())
  await page.waitForURL('**/certifications')

  await bobCtx.close()
})

// Wave 22 (v0.36.1): the badge counts EVERY unread row but the tray loads only the
// newest 20. Opening the tray must read every row up to the newest loaded one —
// the old ids-of-the-20 POST left older unread rows behind, and they re-badged
// the bell on every refresh.
// The unread count that a FRESH page load gets from the server. Asked directly
// after the reload. A page.waitForResponse registered BEFORE page.reload() can
// resolve with a bell load of the OLD document (a second `read` event re-runs the
// bell's load()); the reload then discards that response body and .json() throws
// "No resource with given identifier found" — seen in the full-suite run of wave 23.
async function unreadAfterReload(page: import('@playwright/test').Page): Promise<number> {
  await page.reload()
  await waitForHydration(page)
  return page.evaluate(() =>
    fetch('/api/notifications').then((r) => r.json()).then((d: { unread: number }) => d.unread))
}

test('opening the tray reads rows older than the 20 it shows; a reload keeps the badge clear', async ({ page }) => {
  const me = await db.user.findFirstOrThrow({ where: { email: ADMIN.email } })
  const now = Date.now()
  await db.notification.createMany({
    data: [
      // The 5 OLDEST rows are unread — buried below the tray's 20-row window.
      ...Array.from({ length: 5 }, (_, i) => ({
        userId: me.id, type: 'issue_assigned', payload: { message: `buried ${i}` },
        createdAt: new Date(now - 3_600_000 + i * 1_000),
      })),
      // The 20 NEWER rows (the whole visible window) are already read.
      ...Array.from({ length: 20 }, (_, i) => ({
        userId: me.id, type: 'issue_assigned', payload: { message: `visible ${i}` },
        createdAt: new Date(now - 1_800_000 + i * 1_000), readAt: new Date(now - 60_000),
      })),
    ],
  })
  const bell = page.getByRole('button', { name: 'Notifications' })
  await page.goto('/chat')
  await waitForHydration(page)
  await expect(bell.getByText('5', { exact: true })).toBeVisible()

  await bell.click()
  await expect(bell.getByText('5', { exact: true })).toHaveCount(0)
  await expect.poll(() => db.notification.count({ where: { userId: me.id, readAt: null } })).toBe(0)

  expect(await unreadAfterReload(page)).toBe(0)
  await expect(bell.getByText('5', { exact: true })).toHaveCount(0)
})

// The page's one event stream (use-events.ts) is open. An event that the server
// emits before the stream of a page is subscribed is LOST: nothing replays it, and
// the bell then waits for its 30 s poll. Measured in wave 23 — with /api/events
// held for 8 s, the server read the bell row after 1 s and the badge stayed at "1"
// until the poll. So a test that makes the server emit an event for a page it has
// just loaded waits for the stream first. This narrows the window; it does not
// close it: `open` can come one query before the server-side subscribe. On a page
// with no useEvents consumer the wait never resolves (the test then fails at its
// timeout; it never passes wrongly).
async function waitForEventStream(page: import('@playwright/test').Page) {
  await page.waitForFunction(() =>
    (globalThis as unknown as { __labhubEventRegistry?: { es: EventSource } }).__labhubEventRegistry?.es.readyState === 1)
}

// Wave 22: reading a DM in chat reads its bell row — the tray is never opened.
test('reading a DM in chat clears its bell without opening the tray', async ({ page, browser }) => {
  test.setTimeout(120_000)
  const me = await db.user.findFirstOrThrow({ where: { email: ADMIN.email } })
  const token = await createMemberViaInvite(page, 'belldm@lab.test', 'member')
  const bobCtx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '10.20.31.22' } })
  const bob = await bobCtx.newPage()
  await acceptInvite(bob, token, 'Dm Bob', 'MemberPass!1234')

  const bell = page.getByRole('button', { name: 'Notifications' })
  await page.goto('/dashboard')
  await waitForHydration(page)
  await waitForEventStream(page) // the `notif` event of Bob's message must reach this page

  // Bob starts a DM to the admin ("Roland") through the UI and sends one message.
  await bob.goto('/chat')
  await waitForHydration(bob)
  await bob.getByRole('button', { name: 'New direct message' }).click()
  await bob.getByRole('button', { name: 'Roland' }).click()
  await bob.getByRole('button', { name: 'Start' }).click()
  await bob.waitForURL(/\/chat\/[^/]+$/)
  const box = bob.getByPlaceholder('Write a message…')
  await box.fill('bell dm hello')
  await box.press('Enter')

  // The admin's bell (live notif event) badges the DM on the dashboard.
  await expect(bell.getByText('1', { exact: true })).toBeVisible({ timeout: 20_000 })

  // Still badged on the chat home (nothing read yet), then open the DM from the rail
  // — a client-side navigation, so the same Bell must drop its badge on its own.
  await page.goto('/chat')
  await waitForHydration(page)
  await waitForEventStream(page) // the `read` event of the next step must reach this page
  await expect(bell.getByText('1', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: /Dm Bob/ }).click()
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('bell dm hello')).toBeVisible()
  await expect(bell.getByText('1', { exact: true })).toHaveCount(0, { timeout: 15_000 })
  await expect.poll(() => db.notification.count({ where: { userId: me.id, readAt: null } })).toBe(0)

  expect(await unreadAfterReload(page)).toBe(0)
  await expect(bell.getByText('1', { exact: true })).toHaveCount(0)

  await bobCtx.close()
})
