// The VAPID `sub` claim: the contact URI that every web push is signed with
// (RFC 8292 §2.1 — a `mailto:` address or an `https:` URL). Pure; no I/O.
//
// Apple's Web Push service validates it and answers `403 BadJwtToken` for a
// name that is not public. Measured against web.push.apple.com on 2026-12-03
// (random device token, throwaway keys):
//   rejected  mailto:admin@labhub.local · https://labhub.local ·
//             mailto:admin@labhub.invalid · https://localhost
//   accepted  mailto:audit@example.org · https://example.org · https://example.org:8443
// Google (FCM) and Mozilla accept all of them. LabHub hard-coded
// mailto:admin@labhub.local from 2026-07-09 until v0.36.1, so no iPhone or iPad
// received a push in that time. Never hard-code a subject again.
export const FALLBACK_VAPID_SUBJECT = 'mailto:admin@labhub.local'

// Names that are never public: the RFC 6761 / 6762 special-use names, RFC 8375
// (home.arpa), ICANN's reserved .internal, and common private-network suffixes.
// Apple does not publish its rule; .local, .invalid and localhost are measured.
const NON_PUBLIC_SUFFIXES = ['localhost', 'local', 'invalid', 'test', 'example', 'internal', 'lan', 'home', 'corp', 'home.arpa']

export function isPublicHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.$/, '')
  if (!h.includes('.')) return false // a single label: localhost, a machine name
  if (h.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return false // an IP literal
  return !NON_PUBLIC_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`))
}

// A URI scheme is case-insensitive (RFC 3986 §3.1): MAILTO: and HTTPS: are valid.
const MAILTO = /^mailto:/i

export function isValidVapidSubject(subject: string): boolean {
  if (/\s/.test(subject)) return false // Apple also rejects "mailto: a@b.c"
  if (MAILTO.test(subject)) return /^mailto:[^@<>?]+@[^@<>?]+$/i.test(subject)
  try {
    const u = new URL(subject)
    // No credentials: the subject is signed into every push, and every push service reads it.
    return u.protocol === 'https:' && u.hostname.length > 0 && !u.username && !u.password
  } catch {
    return false
  }
}

function hostOf(subject: string): string {
  if (MAILTO.test(subject)) return subject.slice(subject.lastIndexOf('@') + 1)
  try {
    return new URL(subject).hostname
  } catch {
    return ''
  }
}

export type VapidSubject = {
  subject: string
  source: 'VAPID_SUBJECT' | 'APP_URL' | 'fallback'
  // false: Apple's push service is expected to answer 403 BadJwtToken.
  appleSafe: boolean
}

// Order: an explicit valid VAPID_SUBJECT → the origin of a public https APP_URL →
// the old placeholder (dev and plain-HTTP installs, where iOS push cannot work anyway).
export function resolveVapidSubject(input: { VAPID_SUBJECT?: string; APP_URL: string }): VapidSubject {
  // The scheme is sent in lower case: how Apple treats "MAILTO:" is not measured.
  const explicit = input.VAPID_SUBJECT?.trim().replace(/^(mailto|https):/i, (m) => m.toLowerCase())
  if (explicit && isValidVapidSubject(explicit)) {
    return { subject: explicit, source: 'VAPID_SUBJECT', appleSafe: isPublicHost(hostOf(explicit)) }
  }
  try {
    const u = new URL(input.APP_URL)
    if (u.protocol === 'https:' && isPublicHost(u.hostname)) return { subject: u.origin, source: 'APP_URL', appleSafe: true }
  } catch {
    /* an unparsable APP_URL falls through to the fallback */
  }
  return { subject: FALLBACK_VAPID_SUBJECT, source: 'fallback', appleSafe: false }
}
