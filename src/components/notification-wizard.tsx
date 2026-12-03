'use client'
import { useEffect, useRef, useState } from 'react'
import { BellPlus, Check, RotateCcw, Send } from 'lucide-react'
import { Modal } from './ui/modal'
import { useNotificationStatus } from './hooks/use-notification-state'
import { subscribeToPush, currentPushEndpoint, resetPushSubscription } from '@/lib/push-subscribe'
import { pushTestMessage, pushTestWithRepair, type PushTestMessage, type PushTestResponse } from '@/lib/push-report'

const TEST_FAILED: PushTestMessage = { tone: 'error', text: 'The test was not sent. Check your connection and try again. If the problem stays, tell your admin.' }
// A failed manual reset can leave this device with no registration. A test at
// that point would report the account's OTHER devices, so the wizard stops here.
const RESET_FAILED: PushTestMessage = { tone: 'error', text: 'LabHub could not reset notifications on this device. Enable notifications again. If the problem stays, close LabHub and open it again.' }

// The server never claims success for a rejected push: it answers what each push
// service said (src/lib/push-report.ts). null = the request failed: this device is
// offline, or the server answered an error (503: it could not attempt the push).
async function postTest(endpoint: string | null): Promise<PushTestResponse | null> {
  try {
    const r = await fetch('/api/push/test', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    })
    return r.ok ? ((await r.json()) as PushTestResponse) : null
  } catch {
    return null
  }
}

// "Get notified" setup surface (2026-09 notifications design): walks a
// member to fully-enabled phone push — install / permission / subscribe —
// and closes the loop with a REAL test ping whose result is what the push
// service answered (wave 23: never "Sent!" for a rejected push). State-aware:
// insecure deploys warn, iOS-in-Safari routes to Add-to-Home-Screen first,
// denied permission guides to OS settings. Renders through the shared Modal
// (focus trap, restore, Escape, overlay-dismiss) instead of a hand-rolled overlay.
export function NotificationWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { status, refresh } = useNotificationStatus()
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<PushTestMessage | null>(null)
  const [didReset, setDidReset] = useState(false)
  const resultRef = useRef<HTMLParagraphElement>(null)
  const focusResult = useRef(false)
  const [error, setError] = useState(false)
  // Task 9 browser-popups step: Notification.permission is read-only, so the
  // grant from requestPermission() would never re-render — mirror it in state.
  const [popupPerm, setPopupPerm] = useState<NotificationPermission | 'unsupported' | null>(null)

  // Deliberate reset on the OPEN TRANSITION only (deps [open], never onClose):
  // Bell re-renders on every 30 s poll / SSE event, and an effect keyed on
  // onClose's identity would re-run mid-visit and wipe the test result.
  // Each wizard visit starts clean (no test result, no stale error).
  useEffect(() => {
    if (!open) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTestResult(null)
    setDidReset(false)
    setError(false)
    focusResult.current = false // a test that was running when the wizard closed
    setPopupPerm(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported')
  }, [open])

  // A pressed button can lose the focus during a test. The reset button unmounts
  // as it is pressed. The test button is disabled while the test runs: in
  // Chromium the focus is then on <body> (measured: already when the page sends
  // the test request). So when the result arrives and the focus is on nothing,
  // hand it to the result line — never leave a keyboard user on <body>. When the
  // focus is anywhere else (a browser that keeps it on the disabled button, or
  // an element the user moved to), it stays there.
  useEffect(() => {
    if (!testResult || !focusResult.current) return
    focusResult.current = false
    const active = document.activeElement
    if (!active || active === document.body) resultRef.current?.focus()
  }, [testResult])

  if (!open) return null

  async function enable() {
    setBusy(true)
    setError(false)
    try {
      const perm = 'Notification' in window ? await Notification.requestPermission() : 'denied'
      // Failure either way: permission not granted, or the subscribe/POST leg
      // failing (subscribeToPush returns false) — surface it under the button.
      setError(perm === 'granted' ? !(await subscribeToPush()) : true)
    } finally {
      setBusy(false)
      refresh()
    }
  }

  // Task 9: the plain Notification API needs no VAPID keys or service worker
  // — this step stands alone. The grant doubles as the funnel's gate, and the
  // sample popup shows exactly what alerts will look like.
  async function enablePopups() {
    setBusy(true)
    try {
      const perm = await Notification.requestPermission()
      setPopupPerm(perm)
      if (perm === 'granted') {
        try {
          const t = new Notification('LabHub', { body: 'This is how popups will look', silent: true })
          t.onclick = () => window.focus()
        } catch { /* best-effort sample — the grant itself is the win */ }
      }
    } finally {
      setBusy(false)
      refresh()
    }
  }

  // One press: test, repair a registration the server lost or the push service
  // reports dead, test again (pushTestWithRepair) — then show what the push
  // service really answered. forceReset is the "Still nothing?" escape hatch.
  async function sendTest(forceReset = false) {
    focusResult.current = true
    setBusy(true)
    setTesting(true)
    setTestResult(null)
    try {
      if (forceReset && !(await resetPushSubscription())) {
        setTestResult(RESET_FAILED)
        return
      }
      const res = await pushTestWithRepair({
        endpoint: currentPushEndpoint, test: postTest, resubscribe: subscribeToPush, reset: resetPushSubscription,
      })
      setTestResult(res ? pushTestMessage(res) : TEST_FAILED)
    } catch {
      setTestResult(TEST_FAILED) // every step swallows its own errors: this is the backstop
    } finally {
      setTesting(false)
      setBusy(false)
      refresh()
    }
  }

  // Task 9 "Browser popups" step, shared by the pre-push (ready/denied) and
  // post-push (done) panels: the plain Notification API needs no VAPID keys,
  // service worker, or phone — it stands alone. Rendered only where the
  // wizard is already actionable; the shell status never reaches it.
  const popupsStep = popupPerm !== null && popupPerm !== 'unsupported' && (
    <div className="mt-4 border-t border-border pt-3">
      <p className="text-sm font-medium text-default">Browser popups</p>
      <p className="mt-1 text-xs text-muted">
        {popupPerm === 'granted'
          ? 'On — new messages and notifications pop up on this browser even when the tab is in the background.'
          : 'A small popup on this browser for new messages and notifications — no phone setup needed.'}
      </p>
      {popupPerm === 'granted' ? (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-subtle">
          <Check size={14} className="text-accent" aria-hidden /> Browser popups are enabled.
        </p>
      ) : popupPerm === 'denied' ? (
        <p className="mt-1 text-xs text-subtle">Popup permission is blocked for this site — re-enable it in your browser or OS site settings.</p>
      ) : (
        <button type="button" onClick={() => void enablePopups()} disabled={busy}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium text-default hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] disabled:opacity-50">
          <BellPlus size={16} aria-hidden /> Enable browser popups
        </button>
      )}
    </div>
  )

  return (
    <Modal title="Get notified" onClose={onClose}>
      <div aria-live="polite">
        {status === null && <p className="mt-3 text-sm text-subtle">Checking this device…</p>}

        {status === 'shell' && (
          <p className="mt-3 text-sm text-muted">You are in the desktop app — notifications and sounds are built in. Open LabHub on your phone to enable mobile push.</p>
        )}
        {status === 'insecure' && (
          <p className="mt-3 text-sm text-muted">Push notifications need HTTPS. Ask your admin to enable the HTTPS tunnel, then open this bell again.</p>
        )}
        {status === 'unsupported' && (
          <p className="mt-3 text-sm text-muted">This browser cannot receive web push. On iPhone/iPad use Safari; on Android use Chrome.</p>
        )}
        {status === 'ios-install' && (
          <div className="mt-3 text-sm text-muted">
            <p>iPhone/iPad push works from the home-screen app:</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
              <li>Tap <span className="text-default">Share</span> in Safari&apos;s toolbar.</li>
              <li>Tap <span className="text-default">Add to Home Screen</span>.</li>
              <li>Open LabHub from the home screen, then finish here.</li>
            </ol>
          </div>
        )}
        {status === 'denied' && (
          <p className="mt-3 text-sm text-muted">Notification permission is blocked for this site. Re-enable it in your browser or OS site settings, then open this bell again.</p>
        )}
        {(status === 'ready' || status === 'denied') && popupsStep}
        {(status === 'ready' || status === 'denied') && (
          <button type="button" onClick={() => void enable()} disabled={busy}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-accent-on hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] disabled:opacity-50">
            <BellPlus size={16} aria-hidden /> Enable notifications
          </button>
        )}
        {status === 'done' && (
          <div className="mt-3">
            <p className="flex items-center gap-2 text-sm text-muted">
              <Check size={16} className="text-accent" aria-hidden /> Push is enabled on this device.
            </p>
            {popupsStep}
            <button type="button" onClick={() => void sendTest()} disabled={busy}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium text-default hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] disabled:opacity-50">
              <Send size={16} aria-hidden /> Send test notification
            </button>
          </div>
        )}
        {/* A test takes up to 10 s for each push service that does not answer. */}
        {testing && <p className="mt-2 text-xs text-subtle">Sending the test…</p>}
        {testResult && (
          <p ref={resultRef} tabIndex={-1}
            className={`mt-2 rounded text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] ${testResult.tone === 'ok' ? 'text-muted' : testResult.tone === 'warn' ? 'text-default' : 'text-[var(--text-danger)]'}`}>
            {testResult.text}
          </p>
        )}
        {testResult?.hint && <p className="mt-1 text-xs text-subtle">{testResult.hint}</p>}
        {testResult?.canReset && !didReset && (
          <button type="button" onClick={() => { setDidReset(true); void sendTest(true) }} disabled={busy}
            className="mt-2 flex min-h-8 items-center gap-1.5 rounded px-1 text-xs font-medium text-[var(--text-accent)] hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] disabled:opacity-50">
            <RotateCcw size={14} aria-hidden /> Still nothing? Reset notifications on this device
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-[var(--text-danger)]">Couldn&apos;t enable notifications — check the permission prompt and try again.</p>}
    </Modal>
  )
}
