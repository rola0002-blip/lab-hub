import { describe, it, expect } from 'vitest'
import { FALLBACK_VAPID_SUBJECT, isPublicHost, isValidVapidSubject, resolveVapidSubject } from './push-subject'

const FALLBACK = { subject: FALLBACK_VAPID_SUBJECT, source: 'fallback', appleSafe: false }

describe('resolveVapidSubject', () => {
  it('a public https APP_URL → its origin, Apple-safe', () => {
    expect(resolveVapidSubject({ APP_URL: 'https://labhub.example.org' })).toEqual({
      subject: 'https://labhub.example.org', source: 'APP_URL', appleSafe: true,
    })
  })

  it('drops a path and a trailing slash (origin only) and keeps a port', () => {
    expect(resolveVapidSubject({ APP_URL: 'https://labhub.example.org/' }).subject).toBe('https://labhub.example.org')
    expect(resolveVapidSubject({ APP_URL: 'https://labhub.example.org/chat/x?y=1' }).subject).toBe('https://labhub.example.org')
    expect(resolveVapidSubject({ APP_URL: 'https://labhub.example.org:8443/a' })).toEqual({
      subject: 'https://labhub.example.org:8443', source: 'APP_URL', appleSafe: true,
    })
  })

  it('a local, plain-http, IP-literal or unparsable APP_URL → the fallback, not Apple-safe', () => {
    for (const APP_URL of [
      'http://localhost:3000', 'http://192.168.1.20', 'https://labhub.local', 'https://localhost',
      'https://10.0.0.5', 'https://[::1]:3000', 'not a url', 'http://labhub.example.org',
    ]) {
      expect(resolveVapidSubject({ APP_URL }), APP_URL).toEqual(FALLBACK)
    }
  })

  it('the fallback is the historical placeholder', () => {
    expect(FALLBACK_VAPID_SUBJECT).toBe('mailto:admin@labhub.local')
  })

  it('an explicit valid VAPID_SUBJECT wins over APP_URL and is trimmed', () => {
    expect(resolveVapidSubject({ VAPID_SUBJECT: 'mailto:ops@lab.example.org', APP_URL: 'https://labhub.example.org' })).toEqual({
      subject: 'mailto:ops@lab.example.org', source: 'VAPID_SUBJECT', appleSafe: true,
    })
    expect(resolveVapidSubject({ VAPID_SUBJECT: '  https://contact.example.org/push  ', APP_URL: 'http://localhost:3000' })).toEqual({
      subject: 'https://contact.example.org/push', source: 'VAPID_SUBJECT', appleSafe: true,
    })
  })

  it('an explicit subject on a non-public name is honoured but flagged not Apple-safe', () => {
    expect(resolveVapidSubject({ VAPID_SUBJECT: 'mailto:admin@labhub.local', APP_URL: 'https://labhub.example.org' })).toEqual({
      subject: 'mailto:admin@labhub.local', source: 'VAPID_SUBJECT', appleSafe: false,
    })
    expect(resolveVapidSubject({ VAPID_SUBJECT: 'https://localhost', APP_URL: 'https://labhub.example.org' })).toEqual({
      subject: 'https://localhost', source: 'VAPID_SUBJECT', appleSafe: false,
    })
  })

  it('a blank or invalid VAPID_SUBJECT is ignored (falls to APP_URL)', () => {
    for (const VAPID_SUBJECT of ['', '   ', 'admin@x.org', 'http://x.org', 'mailto: a@b.org', 'mailto:<a@b.org>']) {
      expect(resolveVapidSubject({ VAPID_SUBJECT, APP_URL: 'https://labhub.example.org' }), VAPID_SUBJECT).toEqual({
        subject: 'https://labhub.example.org', source: 'APP_URL', appleSafe: true,
      })
    }
    expect(resolveVapidSubject({ VAPID_SUBJECT: 'admin@x.org', APP_URL: 'http://localhost:3000' })).toEqual(FALLBACK)
  })

  it('an upper-case scheme is valid and is sent in lower case (only the scheme changes)', () => {
    expect(resolveVapidSubject({ VAPID_SUBJECT: 'MAILTO:Ops@Lab.Example.org', APP_URL: 'http://localhost:3000' })).toEqual({
      subject: 'mailto:Ops@Lab.Example.org', source: 'VAPID_SUBJECT', appleSafe: true,
    })
    expect(resolveVapidSubject({ VAPID_SUBJECT: 'HTTPS://Contact.Example.org/Push', APP_URL: 'http://localhost:3000' })).toEqual({
      subject: 'https://Contact.Example.org/Push', source: 'VAPID_SUBJECT', appleSafe: true,
    })
  })

  it('an https subject with credentials is ignored: the subject is readable by every push service', () => {
    expect(resolveVapidSubject({ VAPID_SUBJECT: 'https://user:pw@contact.example.org', APP_URL: 'https://labhub.example.org' })).toEqual({
      subject: 'https://labhub.example.org', source: 'APP_URL', appleSafe: true,
    })
  })
})

describe('isPublicHost', () => {
  it('true for public names (case-insensitive, trailing dot allowed)', () => {
    for (const h of ['labhub.taylabs.org', 'example.org', 'EXAMPLE.ORG.', ' lab.example.org ']) expect(isPublicHost(h), h).toBe(true)
  })

  it('false for single labels, special-use suffixes and IP literals', () => {
    for (const h of [
      'localhost', 'nas', 'labhub.local', 'x.invalid', 'x.test', 'x.example', 'x.internal', 'x.lan',
      'x.home', 'x.corp', 'x.home.arpa', 'home.arpa', 'a.localhost', '127.0.0.1', '[::1]', '',
    ]) expect(isPublicHost(h), h).toBe(false)
  })
})

describe('isValidVapidSubject', () => {
  it('accepts a mailto: address and an https: URL', () => {
    for (const s of [
      'mailto:ops@lab.example.org', 'mailto:admin@labhub.local', 'https://example.org', 'https://example.org:8443/x',
      'MAILTO:ops@lab.example.org', 'Mailto:ops@lab.example.org', 'HTTPS://example.org',
    ]) {
      expect(isValidVapidSubject(s), s).toBe(true)
    }
  })

  it('rejects whitespace, bare addresses, http:, bracketed or query mailto:, and non-URLs', () => {
    for (const s of [
      '', 'admin@x.org', 'http://x.org', 'mailto: a@b.org', 'mailto:<a@b.org>', 'mailto:a@b.org?subject=x',
      'mailto:ab.org', 'mailto:a@b@c.org', 'https://x.org ', 'not a url', 'ftp://x.org',
      'https://user:pw@x.org', 'https://user@x.org/p', 'MAILTO:ab.org',
    ]) expect(isValidVapidSubject(s), s).toBe(false)
  })
})
