// Independent check of the generated Amino Acid Lab food modules against the
// vendored CSVs. Deliberately shares no code with the generator or with the
// tool's spec: it parses the CSV itself and reads the modules through their own
// exports, so agreeing with it means something.
//
//   node verify-amino-data.mjs <repo-root>

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.argv[2];
if (!root) { console.error('usage: node verify-amino-data.mjs <repo-root>'); process.exit(2); }

// Minimal RFC 4180 parser: quoted fields, doubled quotes, CR or CRLF.
function parseCsv(text) {
    const rows = [];
    let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) {
            if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
            else field += c;
        } else if (c === '"') q = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
        else if (c === '\r') { /* skip */ }
        else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
}

function table(file) {
    const rows = parseCsv(readFileSync(file, 'utf8'));
    const head = rows[0];
    return rows.slice(1).filter(r => r.length > 1)
        .map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const AMINO = ['tryptophan', 'threonine', 'isoleucine', 'leucine', 'lysine',
    'methionine', 'cystine', 'phenylalanine', 'tyrosine', 'valine', 'histidine',
    'arginine', 'alanine', 'aspartic_acid', 'glutamic_acid', 'glycine',
    'proline', 'serine', 'hydroxyproline'];

const dataDir = path.join(root, 'data', 'amino_acid_lab');
const foods = table(path.join(dataDir, 'foods.csv'));
const portions = table(path.join(dataDir, 'portions.csv'));
const codes = table(path.join(dataDir, 'derivation_codes.csv'));

const indexUrl = pathToFileURL(path.join(root, 'js', 'amino_acid_lab', 'amino-acid-foods.js')).href;
const idx = await import(indexUrl);

const fail = [];
const note = (m) => fail.push(m);
const cell = (s) => (s === '' ? null : Number(s));

// 1. group totals
const groupTotal = idx.FOOD_GROUPS.reduce((a, g) => a + g.count, 0);
if (groupTotal !== foods.length) note(`group counts sum to ${groupTotal}, csv has ${foods.length}`);
if (idx.TOTAL_FOODS !== foods.length) note(`TOTAL_FOODS=${idx.TOTAL_FOODS}, csv has ${foods.length}`);

// 2. every food, every value, straight from the csv
const byId = new Map();
for (const g of idx.FOOD_GROUPS) {
    const mod = await idx.loadGroup(g.slug);
    const rows = mod.ROWS ?? mod.default?.ROWS ?? mod;
    if (!Array.isArray(rows)) { note(`group ${g.slug} did not yield an array`); continue; }
    if (rows.length !== g.count) note(`group ${g.slug}: ${rows.length} rows, count says ${g.count}`);
    for (const r of rows) {
        const food = idx.rowToFood(r);
        if (byId.has(food.fdcId)) note(`fdc_id ${food.fdcId} appears twice`);
        byId.set(String(food.fdcId), food);
    }
}
if (byId.size !== foods.length) note(`${byId.size} distinct foods loaded, csv has ${foods.length}`);

let checked = 0, zeros = 0, nulls = 0;
for (const row of foods) {
    const got = byId.get(row.fdc_id);
    if (!got) { note(`fdc_id ${row.fdc_id} missing from the modules`); continue; }
    if (got.description !== row.description) note(`${row.fdc_id} description differs`);
    const scalars = [['protein', 'protein_g'], ['water', 'water_g'],
                     ['energy', 'energy_kcal'], ['nitrogenFactor', 'nitrogen_factor']];
    for (const [k, col] of scalars) {
        const want = cell(row[col]);
        if (got[k] !== want) note(`${row.fdc_id} ${k}: got ${got[k]} want ${want}`);
        checked++;
    }
    for (const a of AMINO) {
        const want = cell(row[`${a}_g`]);
        const have = got.amino?.[a];
        if (have !== want) note(`${row.fdc_id} ${a}: got ${have} want ${want}`);
        if (want === 0) zeros++;
        if (want === null) nulls++;
        if (typeof have === 'string' || Number.isNaN(have)) note(`${row.fdc_id} ${a} is ${typeof have} ${have}`);
        checked++;
        const wantCode = row[`${a}_derivation`] === '' ? null : row[`${a}_derivation`];
        const haveCode = got.derivation?.[a];
        if (haveCode !== wantCode) note(`${row.fdc_id} ${a} derivation: got ${haveCode} want ${wantCode}`);
    }
}

// 3. portions, including the header shape itself
const portionHeader = parseCsv(readFileSync(path.join(dataDir, 'portions.csv'), 'utf8'))[0];
const wantHeader = ['fdc_id', 'amount', 'measure', 'gram_weight'];
if (JSON.stringify(portionHeader) !== JSON.stringify(wantHeader)) {
    note(`portions.csv header is ${JSON.stringify(portionHeader)}, expected ${JSON.stringify(wantHeader)}`);
}
const wantPortions = new Map();
for (const p of portions) {
    if (!wantPortions.has(p.fdc_id)) wantPortions.set(p.fdc_id, []);
    wantPortions.get(p.fdc_id).push(p);
}
let portionsChecked = 0;
for (const [id, want] of wantPortions) {
    const got = byId.get(id)?.portions;
    if (!got) { note(`portions for ${id} missing`); continue; }
    if (got.length !== want.length) { note(`${id}: ${got.length} portions, csv has ${want.length}`); continue; }
    for (let i = 0; i < want.length; i++) {
        if (got[i].grams !== Number(want[i].gram_weight)) {
            note(`${id} portion ${i} grams: got ${got[i].grams} want ${want[i].gram_weight}`);
        }
        if (got[i].measure !== want[i].measure) {
            note(`${id} portion ${i} measure: got ${JSON.stringify(got[i].measure)} want ${JSON.stringify(want[i].measure)}`);
        }
        if (Number(want[i].amount) !== got[i].amount) {
            note(`${id} portion ${i} amount: got ${got[i].amount} want ${want[i].amount}`);
        }
        const keys = Object.keys(got[i]).sort().join(',');
        if (keys !== 'amount,grams,measure') note(`${id} portion ${i} keys are ${keys}`);
        portionsChecked++;
    }
}

// 4. derivation legend covers every code in use
const legend = new Set(codes.map(c => c.code));
const used = new Set();
for (const f of byId.values()) for (const a of AMINO) if (f.derivation?.[a]) used.add(f.derivation[a]);
for (const u of used) if (!legend.has(u)) note(`derivation code ${u} is not in DERIVATION_CODES`);
for (const u of used) if (!(u in idx.DERIVATION_CODES)) note(`derivation code ${u} missing from the export`);

// 5. the facts the data layer turns on
const hypNull = foods.filter(r => r.hydroxyproline_g === '').length;
if (hypNull !== 3462) note(`hydroxyproline blanks: ${hypNull}, expected 3462`);
const trueZero = foods.filter(r => r.tryptophan_g === '0' && Number(r.protein_g) > 1).length;
if (trueZero < 1) note('no food with a stored zero tryptophan and protein above 1 g');

console.log(`foods compared      ${foods.length}`);
console.log(`scalar+amino values ${checked}`);
console.log(`portion weights     ${portionsChecked}`);
console.log(`stored zeros seen   ${zeros}`);
console.log(`nulls seen          ${nulls}`);
console.log(`derivation codes    ${used.size} used, ${legend.size} in legend`);
console.log(`hydroxyproline null ${hypNull}`);
console.log(`true-zero Trp foods ${trueZero}`);
console.log(fail.length ? `\nFAILURES (${fail.length}):` : '\nno failures');
for (const f of fail.slice(0, 40)) console.log('  ' + f);
if (fail.length > 40) console.log(`  ... and ${fail.length - 40} more`);
process.exit(fail.length ? 1 : 0);
