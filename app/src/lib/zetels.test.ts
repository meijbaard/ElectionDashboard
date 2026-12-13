import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { marges, stelselVoor, verdeel } from './zetels.ts'

interface Geval {
  naam: string
  zetels: number
  stemmen: number[]
  verwacht: number[]
  stelsel?: 'gemiddelden' | 'overschotten'
  kandidaten?: number[]
  combinaties?: number[][]
  loting?: boolean
}

// Dezelfde gevallen als de pijplijn: de twee rekenkernen mogen niet uit elkaar lopen.
const gevallen: Geval[] = JSON.parse(
  readFileSync(new URL('../../../pijplijn/toetsgevallen/zetels.json', import.meta.url), 'utf8'),
).gevallen

for (const geval of gevallen) {
  // Lijstencombinaties bestaan sinds 2017 niet meer; de simulator kent ze niet.
  if (geval.combinaties) continue
  test(geval.naam, () => {
    const uit = verdeel(geval.stemmen, geval.zetels, geval.stelsel, geval.kandidaten)
    assert.deepEqual(uit.zetels, geval.verwacht)
    assert.equal(uit.zetels.reduce((a, b) => a + b, 0), geval.zetels)
    assert.equal(uit.loting, geval.loting ?? false)
  })
}

test('het stelsel volgt uit het aantal zetels', () => {
  assert.equal(stelselVoor(17), 'overschotten')
  assert.equal(stelselVoor(19), 'gemiddelden')
})

test('marges: precies dat aantal stemmen erbij levert de zetel op, één minder niet', () => {
  const stemmen = [2231, 3000, 766, 1040, 615, 366]
  const zetels = 17
  const basis = verdeel(stemmen, zetels).zetels
  marges(stemmen, zetels).forEach((m, i) => {
    if (m.totVolgendeZetel) {
      const ruim = [...stemmen]
      const krap = [...stemmen]
      ruim[i] += m.totVolgendeZetel
      krap[i] += m.totVolgendeZetel - 1
      assert.equal(verdeel(ruim, zetels).zetels[i], basis[i] + 1)
      assert.equal(verdeel(krap, zetels).zetels[i], basis[i])
    }
    if (m.margeLaatsteZetel) {
      const minder = [...stemmen]
      const net = [...stemmen]
      minder[i] -= m.margeLaatsteZetel
      net[i] -= m.margeLaatsteZetel - 1
      assert.equal(verdeel(minder, zetels).zetels[i], basis[i] - 1)
      assert.equal(verdeel(net, zetels).zetels[i], basis[i])
    }
  })
})

test('lege invoer geeft geen zetels en geen fout', () => {
  assert.deepEqual(verdeel([], 5).zetels, [])
  assert.deepEqual(verdeel([0, 0], 5).zetels, [0, 0])
})
