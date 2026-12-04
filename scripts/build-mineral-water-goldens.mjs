// Runs PHREEQC on the Mineral Water Tuner reference recipes and writes
// data/mineral_water_tuner/goldens.json. Needs the PHREEQC executable and the
// phreeqc.dat from the release named in js/mineral_water_tuner/mw-thermo.js.
//
//   node scripts/build-mineral-water-goldens.mjs <phreeqc.exe> <phreeqc.dat> [--compare]

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { phreeqcDeck } from '../js/mineral_water_tuner/mw-deck.js';
import { molesFrom } from '../js/mineral_water_tuner/mw-catalog.js';
import { speciate } from '../js/mineral_water_tuner/mw-engine.js';
import { PHREEQC_RELEASE, PHREEQC_DAT_SHA256 } from '../js/mineral_water_tuner/mw-thermo.js';

const [exe, dat, flag] = process.argv.slice(2);
if (!exe || !dat) {
    console.error('usage: node scripts/build-mineral-water-goldens.mjs <phreeqc.exe> <phreeqc.dat> [--compare]');
    process.exit(2);
}
const datHash = createHash('sha256').update(readFileSync(dat)).digest('hex');
if (datHash !== PHREEQC_DAT_SHA256) {
    console.error(`phreeqc.dat hash ${datHash} is not the pinned ${PHREEQC_DAT_SHA256}`);
    process.exit(1);
}

const LOGP_AIR = Math.log10(427e-6);
const mg = (id, mgPerKg) => ({ id, grams: mgPerKg / 1000 });

// Recipes are mg of ingredient per kg of water.
const RECIPES = [
    { id: 'pure', label: 'Pure water', items: [] },
    { id: 'nahco3-50', label: 'Baking soda 50 mg', items: [mg('nahco3', 50)] },
    { id: 'nahco3-500', label: 'Baking soda 500 mg', items: [mg('nahco3', 500)] },
    { id: 'khco3-100', label: 'Potassium bicarbonate 100 mg', items: [mg('khco3', 100)] },
    { id: 'na2co3-50', label: 'Sodium carbonate 50 mg', items: [mg('na2co3', 50)] },
    { id: 'k2co3-50', label: 'Potassium carbonate 50 mg', items: [mg('k2co3', 50)] },
    { id: 'caoh2-50', label: 'Pickling lime 50 mg', items: [mg('caoh2', 50)] },
    { id: 'mgoh2-20', label: 'Magnesium hydroxide 20 mg', items: [mg('mgoh2', 20)] },
    { id: 'citric-100', label: 'Citric acid 100 mg', items: [mg('citric', 100)] },
    { id: 'citric-25-nahco3-84', label: 'Citric acid 25 mg with baking soda 84 mg', items: [mg('citric', 25), mg('nahco3', 84)] },
    { id: 'kcit-200', label: 'Potassium citrate 200 mg', items: [mg('kcit', 200)] },
    { id: 'cacit', label: 'Calcium chloride 300 mg with citric acid 100 mg and baking soda 300 mg',
        items: [mg('cacl2', 300), mg('citric', 100), mg('nahco3', 300)] },
    { id: 'coffee', label: 'Coffee-style: Epsom 120 mg, baking soda 70 mg, calcium chloride 80 mg',
        items: [mg('mgso4', 120), mg('nahco3', 70), mg('cacl2', 80)] },
    { id: 'electrolyte', label: 'Electrolyte drink: salt 2550 mg, potassium bicarbonate 2100 mg',
        items: [mg('nacl', 2550), mg('khco3', 2100)] },
    { id: 'hard-sparkling', label: 'Hard: calcium chloride 1200 mg, Epsom 1000 mg, baking soda 2400 mg',
        items: [mg('cacl2', 1200), mg('mgso4', 1000), mg('nahco3', 2400)] },
    { id: 'gluconate', label: 'Calcium gluconate 1000 mg, potassium gluconate 300 mg, Mg chloride 200 mg',
        items: [mg('cagluc', 1000), mg('kgluc', 300), mg('mgcl2', 200)] },
    { id: 'gypsum', label: 'Gypsum 200 mg, potassium chloride 100 mg', items: [mg('caso4', 200), mg('kcl', 100)] },
];

// Seltzer: CO2 volumes at 0 C and 1 atm per volume of water, 22.414 L/mol.
const SELTZER = [
    { id: 'seltzer-3', label: 'Seltzer, 3 volumes CO2', totals: { C: 3 / 22.414 } },
    { id: 'seltzer-3-nahco3-200', label: 'Seltzer 3 volumes with baking soda 200 mg',
        totals: { ...molesFrom([mg('nahco3', 200)]), C: 3 / 22.414 + molesFrom([mg('nahco3', 200)]).C } },
];

function runDeck(deck) {
    const dir = mkdtempSync(join(tmpdir(), 'mwt-'));
    writeFileSync(join(dir, 'in.pqi'), deck);
    execFileSync(exe, ['in.pqi', 'out.pqo', dat], { cwd: dir, stdio: 'ignore' });
    const rows = readFileSync(join(dir, 'mwt_selected.tsv'), 'utf8').trim().split(/\r?\n/)
        .map((l) => l.split('\t').map((c) => c.trim()));
    const head = rows[0];
    const last = rows[rows.length - 1].map(Number);
    return Object.fromEntries(head.map((h, i) => [h, last[i]]));
}

const cases = [];
const temps = [25, 5, 40];
for (const r of RECIPES) {
    const totals = molesFrom(r.items);
    for (const tempC of r.id === 'nahco3-50' || r.id === 'coffee' ? temps : [25]) {
        for (const mode of ['sealed', 'open']) {
            cases.push({ id: `${r.id}-${mode}-${tempC}`, label: r.label, items: r.items, totals, tempC, mode,
                logP: mode === 'open' ? LOGP_AIR : null });
        }
    }
}
for (const s of SELTZER) {
    for (const tempC of [25, 5]) {
        cases.push({ id: `${s.id}-sealed-${tempC}`, label: s.label, items: [], totals: s.totals, tempC, mode: 'sealed', logP: null });
    }
}

const out = [];
let worst = 0;
for (const c of cases) {
    const deck = phreeqcDeck({ totals: c.totals, tempC: c.tempC, mode: c.mode, logP: c.logP, title: c.label });
    const p = runDeck(deck);
    const species = {};
    for (const [k, v] of Object.entries(p)) if (k.startsWith('m_')) species[k.slice(2)] = v;
    const si = {};
    for (const [k, v] of Object.entries(p)) if (k.startsWith('si_')) si[k.slice(3)] = v > -900 ? v : null;
    const g = {
        id: c.id, label: c.label, items: c.items, tempC: c.tempC, mode: c.mode, logP: c.logP,
        totals: c.totals,
        phreeqc: { pH: p.pH, mu: p.mu, alk: p.Alk, laH2O: p['la_H2O'], si, species },
    };
    out.push(g);
    if (flag === '--compare') {
        const totalsForEngine = { ...c.totals };
        const r = speciate(totalsForEngine, { tempC: c.tempC, co2: c.mode === 'open' ? { logP: c.logP } : null });
        const d = r.pH - p.pH;
        worst = Math.max(worst, Math.abs(d));
        let worstSp = ['', 0];
        for (const [name, v] of Object.entries(species)) {
            const e = r.molality[name] ?? 0;
            if (v > 1e-9) {
                const rel = Math.abs(e - v) / v;
                if (rel > worstSp[1]) worstSp = [name, rel];
            }
        }
        console.log(`${c.id.padEnd(36)} PHREEQC ${p.pH.toFixed(4)}  engine ${r.pH.toFixed(4)}  dpH ${d.toExponential(2)}  `
            + `dmu ${((r.ionicStrength - p.mu) / (p.mu || 1)).toExponential(1)}  worst species ${worstSp[0]} ${worstSp[1].toExponential(1)}`);
    }
}
if (flag === '--compare') console.log(`worst |dpH| ${worst.toExponential(3)}`);

const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(join(here, '..', 'data', 'mineral_water_tuner', 'goldens.json'), JSON.stringify({
    phreeqcRelease: PHREEQC_RELEASE,
    phreeqcDatSha256: PHREEQC_DAT_SHA256,
    atmosphericLogP: LOGP_AIR,
    note: 'Generated by scripts/build-mineral-water-goldens.mjs. Do not edit by hand.',
    cases: out,
}, null, 1) + '\n');
console.log(`wrote ${out.length} cases`);
