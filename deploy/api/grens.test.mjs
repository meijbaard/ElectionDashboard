// De grens tussen gemeenten en partijen, statisch bewaakt.
//
// Een koppeling zegt wie bij welke gemeente en partij hoort. Deze toets leest
// de broncode en keurt af:
//  1. SQL op de tabel `koppelingen` buiten koppelinglib.mjs (en de migraties);
//  2. een query in koppelinglib.mjs die niet op gemeente_id filtert, tenzij hij
//     het merk `eigen:` draagt (de koppelingen van één account) of een INSERT
//     is die de gemeente als kolom meegeeft.
// Zo kan een nieuwe route de grens niet per ongeluk omzeilen: wie de tabel wil
// lezen, moet langs de functies die het filter al hebben.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

const MAP = new URL('./', import.meta.url);
const RAAKT = /\b(?:FROM|JOIN|INTO|UPDATE)\s+koppelingen\b/i;

async function bronbestanden() {
  const uit = [];
  for (const naam of await readdir(MAP)) {
    if (/\.mjs$/.test(naam) && !/\.test\.mjs$/.test(naam)) uit.push(naam);
  }
  for (const naam of await readdir(new URL('scripts/', MAP))) {
    if (/\.mjs$/.test(naam)) uit.push(`scripts/${naam}`);
  }
  return uit;
}

/** De SQL-teksten in een bronbestand: alles tussen backticks of aanhalingstekens
 *  waarin een SQL-werkwoord de tabel noemt. */
export function sqlMetKoppelingen(bron) {
  const teksten = [...bron.matchAll(/`([^`]*)`|'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)]
    .map((m) => m[1] ?? m[2] ?? m[3]);
  return teksten.filter((t) => RAAKT.test(t));
}

/** Waarom deze query de grens niet bewaakt, of null als hij dat wel doet. */
export function bezwaar(sql) {
  if (/eigen:/.test(sql)) return null;
  if (/^\s*INSERT\s+INTO\s+koppelingen\s*\(([^)]*)\)/i.test(sql)) {
    return /\bgemeente_id\b/.test(sql.match(/\(([^)]*)\)/)[1]) ? null : 'INSERT zonder de kolom gemeente_id';
  }
  return /\bgemeente_id\s*=\s*\?/.test(sql) ? null : 'geen filter op gemeente_id';
}

test('alleen koppelinglib.mjs noemt de tabel koppelingen in SQL', async () => {
  const overtreders = [];
  for (const naam of await bronbestanden()) {
    if (naam === 'koppelinglib.mjs') continue;
    const bron = await readFile(new URL(naam, MAP), 'utf8');
    if (sqlMetKoppelingen(bron).length) overtreders.push(naam);
  }
  assert.deepEqual(overtreders, [], 'SQL op koppelingen hoort in koppelinglib.mjs, waar het gemeentefilter wordt bewaakt');
});

test('elke query in koppelinglib.mjs filtert op gemeente, of zegt waarom niet', async () => {
  const queries = sqlMetKoppelingen(await readFile(new URL('koppelinglib.mjs', MAP), 'utf8'));
  assert.ok(queries.length >= 5, `verwacht de queries te vinden, vond er ${queries.length}`);
  const fouten = queries.map((sql) => [bezwaar(sql), sql.trim().slice(0, 60)]).filter(([b]) => b);
  assert.deepEqual(fouten, []);
  // Het merk `eigen:` is een uitzondering en hoort zeldzaam te blijven.
  assert.equal(queries.filter((sql) => /eigen:/.test(sql)).length, 1, 'een nieuwe uitzondering vraagt een bewuste keuze');
});

test('de scan herkent een query zonder filter', () => {
  assert.equal(bezwaar('SELECT * FROM koppelingen WHERE gebruiker_id = ?'), 'geen filter op gemeente_id');
  assert.equal(bezwaar('DELETE FROM koppelingen WHERE id = ?'), 'geen filter op gemeente_id');
  assert.equal(bezwaar('UPDATE koppelingen SET rol = ? WHERE id = ?'), 'geen filter op gemeente_id');
  assert.equal(bezwaar('SELECT k.id FROM koppelingen k JOIN gemeenten g ON g.id = k.gemeente_id'), 'geen filter op gemeente_id',
    'een join op de gemeente is geen filter');
  assert.equal(bezwaar('INSERT INTO koppelingen (gebruiker_id, rol) VALUES (?, ?)'), 'INSERT zonder de kolom gemeente_id');
  assert.equal(bezwaar('DELETE FROM koppelingen WHERE gemeente_id = ? AND id = ?'), null);
  assert.equal(bezwaar('INSERT INTO koppelingen (gebruiker_id, gemeente_id, rol) VALUES (?, ?, ?)'), null);
  assert.deepEqual(sqlMetKoppelingen("const a = 'SELECT 1 FROM koppelingen'; const b = `UPDATE gebruikers SET naam = ?`;"),
    ['SELECT 1 FROM koppelingen']);
  assert.deepEqual(sqlMetKoppelingen('// de koppelingen van een account\nconst x = `SELECT 1`;'), [], 'het woord in commentaar is geen query');
});

test('de migraties maken de tabel met de gemeente als verplichte kolom', async () => {
  const bron = await readFile(new URL('migrations/001_basis.mjs', MAP), 'utf8');
  assert.match(bron, /CREATE TABLE koppelingen[\s\S]*?gemeente_id\s+INT UNSIGNED NOT NULL/);
  assert.match(bron, /UNIQUE KEY uniek \(gebruiker_id, gemeente_id, partij\)/);
});
