// Independent check of the Amino Acid Lab day aggregation layer. Computes the
// day totals from the CSVs with its own arithmetic and compares against
// amino-acid-day.js. Shares no code with the module or with its spec.
//
//   node scripts/_verify-amino-day.mjs <repo-root>

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.argv[2];
if (!root) { console.error('usage: node scripts/_verify-amino-day.mjs <repo-root>'); process.exit(2); }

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
const foodsCsv = table(path.join(dataDir, 'foods.csv'));
const byId = new Map(foodsCsv.map(r => [r.fdc_id, r]));

const dayUrl = pathToFileURL(path.join(root, 'js', 'amino_acid_lab', 'amino-acid-day.js')).href;
const day = await import(dayUrl);
const foodsUrl = pathToFileURL(path.join(root, 'js', 'amino_acid_lab', 'amino-acid-foods.js')).href;
const idx = await import(foodsUrl);

const fail = [];
const note = (m) => fail.push(m);
const near = (a, b, tol = 1e-6) => a !== null && b !== null && Math.abs(a - b) <= tol;
const cell = (s) => (s === '' ? null : Number(s));

// Build the food objects the way the caller would, from the group modules.
async function findFood(fdcId) {
    for (const g of idx.FOOD_GROUPS) {
        const mod = await idx.loadGroup(g.slug);
        const rows = mod.ROWS ?? mod;
        for (const r of rows) if (String(r[0]) === String(fdcId)) return idx.rowToFood(r);
    }
    return null;
}

const SPEC = [{ id: '169599', grams: 30 }, { id: '171287', grams: 150 }];
const dayList = [];
for (const s of SPEC) {
    const f = await findFood(s.id);
    if (!f) { note(`food ${s.id} not found in any group module`); continue; }
    dayList.push({ food: f, amount: s.grams, unit: 'g' });
}

// My own arithmetic, straight from the CSV.
let wantProtein = 0, wantEnergy = 0, wantGrams = 0;
const wantTotal = {}, wantCovered = {}, wantMissing = {};
for (const a of AMINO) { wantTotal[a] = null; wantCovered[a] = 0; wantMissing[a] = 0; }
for (const s of SPEC) {
    const r = byId.get(s.id);
    if (!r) { note(`food ${s.id} not in foods.csv`); continue; }
    const f = s.grams / 100;
    wantGrams += s.grams;
    wantProtein += Number(r.protein_g) * f;
    wantEnergy += Number(r.energy_kcal) * f;
    for (const a of AMINO) {
        const v = cell(r[`${a}_g`]);
        if (v === null) { wantMissing[a] += s.grams; }
        else {
            wantTotal[a] = (wantTotal[a] ?? 0) + v * f;
            wantCovered[a] += s.grams;
        }
    }
}

const got = day.aggregate(dayList);
const pick = (o, ...names) => { for (const n of names) if (o && o[n] !== undefined) return o[n]; return undefined; };

const gTotals = pick(got, 'totals', 'day', 'total') ?? got;
const gAmino = pick(gTotals, 'amino') ?? gTotals;
const gGrams = pick(got, 'grams', 'totalGrams', 'foodGrams') ?? pick(gTotals, 'grams', 'totalGrams');
const gProtein = pick(gTotals, 'protein')?.total ?? pick(gTotals, 'protein');
const gEnergy = pick(gTotals, 'energy')?.total ?? pick(gTotals, 'energy');

if (!near(Number(gGrams), wantGrams, 1e-9)) note(`day grams: got ${gGrams} want ${wantGrams}`);
if (!near(Number(gProtein), wantProtein, 1e-6)) note(`protein: got ${gProtein} want ${wantProtein.toFixed(6)}`);
if (!near(Number(gEnergy), wantEnergy, 1e-6)) note(`energy: got ${gEnergy} want ${wantEnergy.toFixed(6)}`);

let checked = 0;
for (const a of AMINO) {
    const entry = gAmino?.[a];
    if (entry === undefined) { note(`no entry for ${a}`); continue; }
    const t = (entry && typeof entry === 'object') ? entry.total : entry;
    const c = (entry && typeof entry === 'object') ? pick(entry, 'covered', 'coveredGrams') : undefined;
    const m = (entry && typeof entry === 'object') ? pick(entry, 'missing', 'missingGrams') : undefined;
    if (wantTotal[a] === null) {
        if (t !== null) note(`${a} total: got ${t}, expected null (no food had a value)`);
    } else if (!near(Number(t), wantTotal[a], 1e-9)) {
        note(`${a} total: got ${t} want ${wantTotal[a]}`);
    }
    if (c !== undefined && Number(c) !== wantCovered[a]) note(`${a} covered: got ${c} want ${wantCovered[a]}`);
    if (m !== undefined && Number(m) !== wantMissing[a]) note(`${a} missing: got ${m} want ${wantMissing[a]}`);
    checked++;
}

// The two cases the task exists for.
const trp = gAmino?.tryptophan;
const trpCov = (trp && typeof trp === 'object') ? pick(trp, 'covered', 'coveredGrams') : undefined;
if (trpCov !== undefined && Number(trpCov) !== 180) {
    note(`tryptophan coverage should be the full 180 g (gelatin has a measured 0), got ${trpCov}`);
}
const hyp = gAmino?.hydroxyproline;
const hypTotal = (hyp && typeof hyp === 'object') ? hyp.total : hyp;
if (hypTotal !== null) note(`hydroxyproline total should be null, got ${hypTotal}`);
const hypCov = (hyp && typeof hyp === 'object') ? pick(hyp, 'covered', 'coveredGrams') : undefined;
if (hypCov !== undefined && Number(hypCov) !== 0) note(`hydroxyproline coverage should be 0, got ${hypCov}`);

// normalizeAmount against the definitions.
if (typeof day.normalizeAmount === 'function') {
    const f = dayList[0]?.food;
    if (f) {
        const oz = day.normalizeAmount(f, 1, 'oz');
        const lb = day.normalizeAmount(f, 1, 'lb');
        if (!near(oz, 28.349523125, 1e-9)) note(`1 oz: got ${oz} want 28.349523125`);
        if (!near(lb, 453.59237, 1e-9)) note(`1 lb: got ${lb} want 453.59237`);
        if (!near(day.normalizeAmount(f, 250, 'g'), 250, 1e-12)) note('250 g did not come back as 250');
        for (const bad of [['x', 'nope'], [-5, 'g']]) {
            let threw = false;
            try { day.normalizeAmount(f, bad[0], bad[1]); } catch { threw = true; }
            if (!threw) note(`normalizeAmount(${JSON.stringify(bad)}) did not throw`);
        }
    }
} else note('normalizeAmount is not exported');

console.log(`amino acids checked   ${checked}`);
console.log(`day grams             ${gGrams}`);
console.log(`protein               ${gProtein}`);
console.log(`energy                ${gEnergy}`);
console.log(`tryptophan total      ${(gAmino?.tryptophan?.total)}`);
console.log(`tryptophan covered    ${trpCov}`);
console.log(`hydroxyproline total  ${hypTotal}`);
console.log(`exports               ${Object.keys(day).sort().join(' ')}`);
console.log(fail.length ? `\nFAILURES (${fail.length}):` : '\nno failures');
for (const f of fail.slice(0, 40)) console.log('  ' + f);
process.exit(fail.length ? 1 : 0);
