import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contrast, grootteschaal, hexNaarRgb, leesbaarOp, meng, middengrens, rgbNaarHex, tekstOp, verschilschaal } from './kleur.ts'

test('hex heen en terug', () => {
  assert.deepEqual(hexNaarRgb('#fff'), [255, 255, 255])
  assert.equal(rgbNaarHex(hexNaarRgb('#3987e5')), '#3987e5')
  assert.equal(meng('#000000', '#ffffff', 0.5), '#808080')
})

test('tekst op een donkere partijkleur is wit, op een lichte donker', () => {
  assert.equal(tekstOp('#0B2545'), '#ffffff')
  assert.equal(tekstOp('#FDB913'), '#15171c')
})

test('grootteschaal: vijf klassen met ronde grenzen, meer is donkerder', () => {
  const schaal = grootteschaal([0.04, 0.12, 0.23], '#ffffff', '#000000')
  assert.equal(schaal.klassen.length, 5)
  assert.equal(schaal.klassen[0].tot, 0.05)
  assert.equal(schaal.kleur(0.01), schaal.klassen[0].kleur)
  assert.equal(schaal.kleur(0.23), schaal.klassen[4].kleur)
  assert.equal(schaal.kleur(9), schaal.klassen[4].kleur)
})

test('verschilschaal: nul is de middenkleur, plus en min zijn elkaars spiegelbeeld', () => {
  const schaal = verschilschaal([-8, 3, 6], '#0000ff', '#888888', '#ff0000')
  assert.equal(schaal.kleur(0), '#888888')
  assert.equal(schaal.kleur(8), '#ff0000')
  assert.equal(schaal.kleur(-8), '#0000ff')
  assert.equal(schaal.klassen.length, 5)
})

test('middengrens: zo ver loopt het grijs, en dat is niet altijd \'ongeveer gelijk\'', () => {
  // Uiterste 8 geeft een stap van 5: grijs tot 2,5 punt van nul, aan beide kanten.
  const schaal = verschilschaal([-8, 3, 6], '#0000ff', '#888888', '#ff0000')
  const grens = middengrens(schaal)
  assert.equal(grens, 2.5)
  for (const w of [2.49, -2.49, 0]) assert.equal(schaal.kleur(w), '#888888')
  for (const w of [2.5, -2.51]) assert.notEqual(schaal.kleur(w), '#888888')
  // Grotere uitschieters maken het grijs breder: bij 15 punt is het al 5 punt.
  assert.equal(middengrens(verschilschaal([15, -2], '#0000ff', '#888888', '#ff0000')), 5)
})

test('een partijkleur blijft leesbaar als dunne lijn', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21)
  // Genoeg contrast: de kleur blijft zoals ze is.
  assert.equal(leesbaarOp('#fdb913', '#22252d'), '#fdb913')
  // Donkerblauw op een donker vlak en geel op wit schuiven op, tot de drempel gehaald is.
  for (const [kleur, vlak] of [['#0a3d91', '#22252d'], ['#4b0082', '#22252d'], ['#ffe600', '#ffffff']]) {
    const uit = leesbaarOp(kleur, vlak)
    assert.notEqual(uit, kleur)
    assert.ok(contrast(uit, vlak) >= 3, `${kleur} op ${vlak} werd ${uit}`)
  }
})
