import test from 'node:test'
import assert from 'node:assert/strict'
import { veiligPad, tokenUitFragment, moment } from './api.ts'
import { naarBytes, naarTekst } from './webauthn.ts'

test('na het inloggen alleen terug naar een pad binnen deze site', () => {
  assert.equal(veiligPad('/baarn/partij/vvd/kansen?v=GR2026'), '/baarn/partij/vvd/kansen?v=GR2026')
  assert.equal(veiligPad('/'), '/')
  for (const kwaad of ['//kwaad.voorbeeld.org', '/\\kwaad.voorbeeld.org', 'https://kwaad.voorbeeld.org', 'javascript:alert(1)',
    '/pad met spatie', '/a\\b', '', null, undefined, 42, '/login?terug=/x', '/api/logout']) {
    assert.equal(veiligPad(kwaad), '/account', String(kwaad))
  }
  assert.equal(veiligPad(undefined, '/'), '/')
})

test('het token komt uit het fragment van een eenmalige link', () => {
  const token = 'a'.repeat(43)
  assert.deepEqual(tokenUitFragment(`#uitnodiging=${token}`), { doel: 'uitnodiging', token })
  assert.deepEqual(tokenUitFragment(`#reset=${token}`), { doel: 'reset', token })
  for (const geen of ['', '#', '#iets=abc', `#uitnodiging=${'a'.repeat(5)}`, `#reset=${token}&x=1`, `#reset=${token}<script>`]) {
    assert.equal(tokenUitFragment(geen), null, geen)
  }
})

test('een tijdstip uit de api wordt een leesbare datum', () => {
  assert.equal(moment('2026-12-03 09:41:07'), '3-12-2026 09:41')
  assert.equal(moment(null), 'nooit')
  assert.equal(moment('onbekend'), 'onbekend')
})

test('base64url gaat heen en terug, ook zonder opvulling', () => {
  for (const hex of ['', '00', 'ff', 'fbff', '00010203fffefd', 'deadbeef00']) {
    const bytes = Uint8Array.from(Buffer.from(hex, 'hex'))
    const tekst = naarTekst(bytes.buffer) ?? ''
    assert.equal(tekst, Buffer.from(hex, 'hex').toString('base64url'))
    assert.equal(Buffer.from(naarBytes(tekst)).toString('hex'), hex)
  }
  assert.equal(naarTekst(null), undefined)
})
