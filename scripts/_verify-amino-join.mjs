// Independent check of the table-driven join in amino-acid-day.js.
//
// Shares no code with the module or with its spec. It re-derives, from the
// CSVs, which (food, compound row) pairs ought to join, then compares that
// against what the module actually reports, for all 4,856 foods against all
// 132 compound rows. The original bug was invisible to goldens and to spot
// checks and surfaced only from enumeration, so enumeration is the check.
//
//   node scripts/_verify-amino-join.mjs
//
// Run from the repo root of the worktree holding the layer. Needs
// package.json with {"type":"module"} in scripts/, or rename to .mjs (it is).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = path.join(ROOT, 'data', 'amino_acid_lab');

// Minimal RFC4180 reader, written here rather than imported.
function readCsv(file) {
    const text = fs.readFileSync(path.join(DATA, file), 'utf8');
    const rows = [];
    let field = '';
    let row = [];
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
        const c = text[i];
        if (quoted) {
            if (c === '"') {
                if (text[i + 1] === '"') { field += '"'; i += 1; } else { quoted = false; }
            } else { field += c; }
            continue;
        }
        if (c === '"') { quoted = true; continue; }
        if (c === ',') { row.push(field); field = ''; continue; }
        if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; continue; }
        if (c === '\r') { continue; }
        field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    const header = rows.shift();
    return rows
        .filter((r) => r.length === header.length)
        .map((r) => Object.fromEntries(header.map((h, j) => [h, r[j]])));
}

const foods = readCsv('foods.csv');
const tissue = readCsv('tissue_classes.csv');
const joinRows = readCsv('other_compound_join.csv');
const compoundRows = readCsv('other_compounds.csv');

const fails = [];
const note = (m) => fails.push(m);

// What this check believes the join is. Written from the design's seven
// conditions, not read off the module.
const norm = (v) => String(v ?? '').trim().toLowerCase();
const joinKey = (r) => [norm(r.source_key), norm(r.food), norm(r.detail), norm(r.state)].join('\u0000');

const joinByKey = new Map(joinRows.map((r) => [joinKey(r), r]));
const tissueById = new Map(tissue.map((r) => [Number(r.fdc_id), r]));

function expectJoin(tRec, cRow) {
    if (!tRec) return null;
    const jRec = joinByKey.get(joinKey(cRow));
    if (!jRec) return null;
    if (norm(jRec.joins_to) !== 'sr_muscle') return null;
    const gate = norm(tRec.muscle_measured);
    if (gate !== 'yes' && gate !== 'basis_differs') return null;
    if (!norm(tRec.taxon) || norm(tRec.taxon) !== norm(jRec.taxon)) return null;
    const anyCut = norm(jRec.muscle_cut) === 'any';
    if (!anyCut && (!norm(tRec.muscle_cut) || norm(tRec.muscle_cut) !== norm(jRec.muscle_cut))) return null;
    const st = norm(tRec.state);
    if (!st || st === 'unstated' || st !== norm(jRec.sr_state)) return null;
    return {
        basis: gate === 'yes' ? 'measured' : 'basis_differs',
        basisNote: gate === 'yes' ? '' : String(tRec.note ?? ''),
        cutWasAny: anyCut,
    };
}

// Structural checks that do not need the module.
if (tissue.length !== foods.length) {
    note(`tissue_classes rows ${tissue.length} != foods ${foods.length}`);
}
for (let i = 0; i < Math.min(tissue.length, foods.length); i += 1) {
    if (tissue[i].fdc_id !== foods[i].fdc_id) {
        note(`row ${i}: fdc_id ${tissue[i].fdc_id} != foods ${foods[i].fdc_id}`);
        break;
    }
}

// Enumerate. Count what should join and check the invariants hold of it.
let pairs = 0;
let joinedPairs = 0;
const joinedFoods = new Set();
const closedGateJoins = [];
for (const tRec of tissue) {
    for (const cRow of compoundRows) {
        pairs += 1;
        const got = expectJoin(tRec, cRow);
        if (!got) continue;
        joinedPairs += 1;
        joinedFoods.add(tRec.fdc_id);
        if (norm(tRec.muscle_measured) === 'no') {
            closedGateJoins.push(`${tRec.fdc_id} ${tRec.description}`);
        }
    }
}
if (closedGateJoins.length) {
    note(`${closedGateJoins.length} closed-gate joins, e.g. ${closedGateJoins[0]}`);
}

// The audit foods, by id, must join to nothing.
const AUDIT = [168605, 168606, 170193, 169451, 168626, 168627, 169452, 169453,
    169454, 170597, 170194, 170195, 170196, 168628, 168629, 168630,
    172529, 172530, 174351, 174352, 174353, 174356, 174357, 172534,
    172535, 174358, 174368, 174369];
for (const id of AUDIT) {
    const tRec = tissueById.get(id);
    if (!tRec) { note(`audit food ${id} is not in tissue_classes.csv`); continue; }
    const hits = compoundRows.filter((cRow) => expectJoin(tRec, cRow));
    if (hits.length) {
        note(`audit food ${id} (${tRec.description}) joins ${hits.length} rows`);
    }
}

// Every joined food's gate is open, its taxon equal, its state equal.
for (const tRec of tissue) {
    for (const cRow of compoundRows) {
        const got = expectJoin(tRec, cRow);
        if (!got) continue;
        const jRec = joinByKey.get(joinKey(cRow));
        if (norm(tRec.taxon) !== norm(jRec.taxon)) note(`taxon mismatch on ${tRec.fdc_id}`);
        if (norm(tRec.state) !== norm(jRec.sr_state)) note(`state mismatch on ${tRec.fdc_id}`);
        if (!got.cutWasAny && norm(tRec.muscle_cut) !== norm(jRec.muscle_cut)) {
            note(`cut mismatch on ${tRec.fdc_id}`);
        }
        const gate = norm(tRec.muscle_measured);
        if (got.basis === 'measured' && gate !== 'yes') note(`basis measured but gate ${gate} on ${tRec.fdc_id}`);
        if (got.basis === 'basis_differs' && gate !== 'basis_differs') note(`basis differs but gate ${gate} on ${tRec.fdc_id}`);
        if (got.basis === 'basis_differs' && !got.basisNote) note(`basis_differs with empty note on ${tRec.fdc_id}`);
    }
}

console.log(`pairs ${pairs}  joined ${joinedPairs}  foods with a join ${joinedFoods.size}`);
console.log(`gate open ${tissue.filter((r) => norm(r.muscle_measured) !== 'no').length}`);
if (fails.length) {
    console.log(`\n${fails.length} problems:`);
    for (const f of fails.slice(0, 40)) console.log('  ' + f);
    process.exit(1);
}
console.log('no problems');

// ---------------------------------------------------------------------------
// Phase 2: drive the real module and compare it against the expectation above,
// pair by pair. Phase 1 only proves my reading of the rules is self-consistent;
// this is what proves the module implements them.
// ---------------------------------------------------------------------------

const mod = await import('../js/amino_acid_lab/amino-acid-day.js');
const { otherCompounds } = mod;

const phase2 = [];
let modJoined = 0;
const modFoods = new Set();

for (const tRec of tissue) {
    const id = Number(tRec.fdc_id);
    const food = { fdcId: id, description: tRec.description, portions: [] };
    const out = otherCompounds(
        [{ food, amount: 100, unit: 'g' }],
        compoundRows,
        { tissueClasses: tissue, joinRows }
    );
    // Collect what the module matched, keyed the same way phase 1 keys rows.
    const gotKeys = new Map();
    for (const compound of Object.values(out.compounds)) {
        for (const src of Object.values(compound.sources)) {
            for (const e of src.entries) {
                const k = [norm(src.sourceKey), norm(e.rowFood), norm(e.rowDetail), norm(e.rowState)].join('\u0000');
                if (!gotKeys.has(k)) gotKeys.set(k, e.extrapolatedFrom);
            }
        }
    }
    modJoined += gotKeys.size;
    if (gotKeys.size) modFoods.add(tRec.fdc_id);

    const wantKeys = new Map();
    for (const cRow of compoundRows) {
        const w = expectJoin(tRec, cRow);
        if (w) wantKeys.set(joinKey(cRow), w);
    }

    for (const k of wantKeys.keys()) {
        if (!gotKeys.has(k)) phase2.push(`${id} expected a join the module did not make: ${k.replace(/\0/g, '/')}`);
    }
    for (const [k, ex] of gotKeys.entries()) {
        const w = wantKeys.get(k);
        if (!w) { phase2.push(`${id} module joined what should not join: ${k.replace(/\0/g, '/')}`); continue; }
        if (!ex) { phase2.push(`${id} joined with no extrapolatedFrom: ${k.replace(/\0/g, '/')}`); continue; }
        if (ex.basis !== w.basis) phase2.push(`${id} basis ${ex.basis} != ${w.basis}`);
        if (ex.basisNote !== w.basisNote) phase2.push(`${id} basisNote differs: "${ex.basisNote}" != "${w.basisNote}"`);
        if (ex.cutWasAny !== w.cutWasAny) phase2.push(`${id} cutWasAny ${ex.cutWasAny} != ${w.cutWasAny}`);
        if (norm(ex.matchedOn.taxon) !== norm(tRec.taxon)) phase2.push(`${id} matchedOn.taxon wrong`);
        if (norm(ex.matchedOn.state) !== norm(tRec.state)) phase2.push(`${id} matchedOn.state wrong`);
    }
}

console.log(`\nphase 2: module joined ${modJoined} pairs across ${modFoods.size} foods`);
if (phase2.length) {
    console.log(`${phase2.length} disagreements with the module:`);
    for (const f of phase2.slice(0, 40)) console.log('  ' + f);
    process.exit(1);
}
console.log('module agrees with the expectation on every pair');
