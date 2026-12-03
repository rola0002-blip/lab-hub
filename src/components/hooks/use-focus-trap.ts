'use client'
import { useEffect, type RefObject } from 'react'

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])'

export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, initial?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!active || !ref.current) return
    const node = ref.current
    const prev = document.activeElement as HTMLElement | null
    // Initial focus, in priority order: an element that already claimed it
    // (React applies autoFocus during commit, BEFORE this effect — a composer
    // modal's title field keeps focus), else the caller's preferred element
    // (Modal passes its tabIndex -1 heading so the dialog opens with its name
    // announced), else the first focusable descendant, else the container.
    if (!node.contains(document.activeElement)) {
      const first = initial?.current ?? node.querySelector<HTMLElement>(FOCUSABLE)
      ;(first ?? node).focus()
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Tab') return
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
      if (!items.length) return
      const firstEl = items[0], lastEl = items[items.length - 1]
      const focused = document.activeElement as HTMLElement | null
      if (e.shiftKey && focused === firstEl) { e.preventDefault(); lastEl.focus(); return }
      if (!e.shiftKey && focused === lastEl) { e.preventDefault(); firstEl.focus(); return }
      // The focus can sit on a descendant that is NOT in the tab order: the heading
      // that takes the initial focus, or a status line that took it from a control
      // that went away (tabIndex -1). The browser then moves to the next tabbable
      // element in DOCUMENT order — outside the trap when nothing tabbable follows
      // (Tab) or precedes (Shift+Tab) that element. Wrap at those two ends too.
      // (A descendant of the focused element counts as following it.)
      if (!focused || !node.contains(focused) || items.includes(focused)) return
      const follows = (el: HTMLElement) => (focused.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      if (!e.shiftKey && !items.some(follows)) { e.preventDefault(); firstEl.focus() }
      else if (e.shiftKey && items.every(follows)) { e.preventDefault(); lastEl.focus() }
    }
    node.addEventListener('keydown', onKey)
    // Restore only to a node still in the document: a row-scoped trigger can
    // unmount while the trap is active (chat's optimistic temp is replaced by
    // the server message); focusing a detached node is a silent no-op, so the
    // guard just makes that explicit — focus then stays where the browser put
    // it (body), never a dead reference.
    return () => { node.removeEventListener('keydown', onKey); if (prev?.isConnected) prev.focus() }
  }, [ref, active, initial])
}
