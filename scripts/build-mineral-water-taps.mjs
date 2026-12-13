// Builds js/mineral_water_tuner/mw-taps.js, the city water presets, from the
// transcribed reports in data/mineral_water_tuner/chicago_compchem.csv. Checks
// every row's file, site and qualifier, and the archived PDFs' SHA-256 when
// they are on this machine (they are not committed). The presets are a
// starting water only; the full record is at water.jesse-anderson.net.
//
//   node scripts/build-mineral-water-taps.mjs          write mw-taps.js
//   node scripts/build-mineral-water-taps.mjs --check  fail if it is stale

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data', 'mineral_water_tuner');
const OUT = join(ROOT, 'js', 'mineral_water_tuner', 'mw-taps.js');

const CHICAGO_PAGE = 'https://www.chicago.gov/city/en/depts/water/supp_info/water_quality_resultsandreports/comprehensive_chemicalanalysis.html';
const FILES = {
    'chicago_compchem_2025.pdf': { title: 'City of Chicago, Comprehensive Chemical Analysis, 2025 Q1 to Q4', url: CHICAGO_PAGE, sha256: 'f7c87fe85264fb0622fc5fe5cdecd9fbec777ad8eedf80b1c9a135c034cb6454' },
    'oakpark_2026_wqr.pdf': { title: 'Village of Oak Park, Annual Water Quality Report (2025 testing)', url: 'https://oak-park.us/Services-Parking/Water-Sewer-Service/Water-Quality-Reports', sha256: '2e1a4ae5ed8c6f4da1d8d82b25ca0158660ec9d9b7aabe13dc298129804dd116' },
};
const OAK_PARK_SOURCE = { file: 'oakpark_2026_wqr.pdf', pages: [2] };

const SITES = {
    S3: 'South plant, distribution samples (South)',
    J6: 'Jardine plant, distribution samples (Central)',
    J7: 'Jardine plant, distribution samples (North)',
};

const HEADER = 'year,quarter,file,page,site,sample_date,temp_c,ph,alk_caco3,cl,so4,ca,mg,k,na';

const PRESET_YEAR = 2025;
const PRESETS = [
    { id: 'chicago-jardine', name: 'Chicago, Jardine plant (north and central city)', sites: ['J6', 'J7'],
        note: 'Mean of the Central and North distribution samples, four quarters of 2025.' },
    { id: 'chicago-south', name: 'Chicago, South plant (south side)', sites: ['S3'],
        note: 'Mean of the South distribution samples, four quarters of 2025.' },
    { id: 'oak-park', name: 'Oak Park, Illinois (Chicago Jardine water)', sites: ['J6', 'J7'], oakPark: true,
        note: 'Oak Park buys treated water from the Jardine plant and adds a little chlorine, so its minerals are the Jardine 2025 means.' },
];

function readCsv(name) {
    const lines = readFileSync(join(DATA, name), 'utf8').trim().split(/\r?\n/);
    if (lines[0] !== HEADER) throw new Error(`${name}: header changed`);
    const keys = HEADER.split(',');
    return lines.slice(1).map((line, i) => {
        const cells = line.split(',');
        if (cells.length !== keys.length) throw new Error(`${name} row ${i + 2}: ${cells.length} cells, expected ${keys.length}`);
        return Object.fromEntries(keys.map((k, j) => [k, cells[j]]));
    });
}

// A cell is a number, or a qualifier copied from the sheet.
const QUALIFIER = /^(<\d+(\.\d+)?|O\/S|R|ND)$/;
function cell(v, where) {
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    if (QUALIFIER.test(v)) return v;
    throw new Error(`${where}: cannot read "${v}"`);
}

function checkRow(r, where) {
    if (!FILES[r.file]) throw new Error(`${where}: unknown file ${r.file}`);
    if (!SITES[r.site]) throw new Error(`${where}: unknown site ${r.site}`);
    if (!/^[1-4]$/.test(r.quarter)) throw new Error(`${where}: bad quarter`);
    if (!/^\d+$/.test(r.page)) throw new Error(`${where}: bad page`);
}

// Mean only when every sample has a result above the reporting limit; a mean
// of the detected ones would overstate the water.
function mean(values, where) {
    if (values.some((v) => typeof v !== 'number')) throw new Error(`${where}: a sample is not a plain number, so there is no mean`);
    return Number((values.reduce((a, b) => a + b, 0) / values.length).toPrecision(3));
}

function build() {
    const rows = readCsv('chicago_compchem.csv');
    rows.forEach((r, i) => checkRow(r, `chicago_compchem.csv row ${i + 2}`));
    const seen = new Set();
    for (const r of rows) {
        const k = `${r.year}-${r.quarter}-${r.site}`;
        if (seen.has(k)) throw new Error(`duplicate row ${k}`);
        seen.add(k);
    }
    const quarters = rows.map((r, i) => {
        const v = (k) => cell(r[k], `chicago_compchem.csv row ${i + 2} ${k}`);
        return {
            year: Number(r.year), site: r.site, file: r.file, page: Number(r.page),
            tempC: v('temp_c'), pH: v('ph'), alk: v('alk_caco3'),
            mgL: { Ca: v('ca'), Mg: v('mg'), Na: v('na'), K: v('k'), Cl: v('cl'), SO4: v('so4') },
        };
    });

    const presets = PRESETS.map((p) => {
        const qs = quarters.filter((q) => q.year === PRESET_YEAR && p.sites.includes(q.site));
        if (qs.length !== 4 * p.sites.length) throw new Error(`${p.id}: expected ${4 * p.sites.length} rows for ${PRESET_YEAR}`);
        const m = (get, what) => mean(qs.map(get), `${p.id} ${what}`);
        const src = [{ file: qs[0].file, pages: [...new Set(qs.map((q) => q.page))].sort((a, b) => a - b) }];
        if (p.oakPark) src.push(OAK_PARK_SOURCE);
        return {
            id: p.id, name: p.name, note: p.note, year: PRESET_YEAR, samples: qs.length,
            mgL: Object.fromEntries(['Ca', 'Mg', 'Na', 'K', 'Cl', 'SO4'].map((k) => [k, m((q) => q.mgL[k], k)])),
            alkCaCO3: m((q) => q.alk, 'alkalinity'), pH: m((q) => q.pH, 'pH'), pHTempC: m((q) => q.tempC, 'temperature'),
            src,
        };
    });

    return [
        '// GENERATED by scripts/build-mineral-water-taps.mjs from data/mineral_water_tuner/chicago_compchem.csv.',
        '// Do not edit; change the CSV and rerun the script.',
        '',
        `export const TAP_FILES = ${JSON.stringify(FILES, null, 4)};`,
        '',
        `export const TAP_PRESETS = [\n${presets.map((p) => `    ${JSON.stringify(p)},`).join('\n')}\n];`,
        '',
    ].join('\n');
}

function checkArchive() {
    let missing = 0;
    for (const [name, f] of Object.entries(FILES)) {
        const path = join(DATA, 'sources', name);
        if (!existsSync(path)) { missing++; continue; }
        const h = createHash('sha256').update(readFileSync(path)).digest('hex');
        if (h !== f.sha256) throw new Error(`${name}: SHA-256 ${h} is not the recorded ${f.sha256}`);
    }
    return missing;
}

const text = build();
const missing = checkArchive();
if (process.argv.includes('--check')) {
    const current = existsSync(OUT) ? readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
    if (current !== text) {
        console.error('mw-taps.js is stale: run node scripts/build-mineral-water-taps.mjs');
        process.exit(1);
    }
    console.log(`mw-taps.js is current${missing ? ` (${missing} archived PDFs not on this machine, hashes not checked)` : ''}`);
} else {
    writeFileSync(OUT, text);
    console.log(`wrote ${OUT}${missing ? `; ${missing} archived PDFs not on this machine` : ''}`);
}
