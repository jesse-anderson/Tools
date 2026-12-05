// Builds js/mineral_water_tuner/mw-taps.js, the city water presets, from the
// transcribed reports in data/mineral_water_tuner/*.csv. Checks every row's
// file, site and qualifier, and the archived PDFs' SHA-256 when they are on
// this machine (they are not committed).
//
//   node scripts/build-mineral-water-taps.mjs          write mw-taps.js
//   node scripts/build-mineral-water-taps.mjs --check  fail if it is stale

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seasonTable } from '../js/mineral_water_tuner/mw-seasons.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data', 'mineral_water_tuner');
const OUT = join(ROOT, 'js', 'mineral_water_tuner', 'mw-taps.js');

const CHICAGO_PAGE = 'https://www.chicago.gov/city/en/depts/water/supp_info/water_quality_resultsandreports/comprehensive_chemicalanalysis.html';
const FILES = {
    'chicago_compchem_2021.pdf': { title: 'City of Chicago, Comprehensive Chemical Analysis, 2021 Q1 to Q4', url: CHICAGO_PAGE, sha256: '31361b3c5746013c07fe5a6256fcf1f6cf0c4bfcceea73815c97eab21d2d74eb' },
    'chicago_compchem_2022.pdf': { title: 'City of Chicago, Comprehensive Chemical Analysis, 2022 Q1 to Q4', url: CHICAGO_PAGE, sha256: '4ea6bf6e73e8600f8046758051ecfc4d2bcb5935d0b623d771c1a013dac286f2' },
    'chicago_compchem_2023.pdf': { title: 'City of Chicago, Comprehensive Chemical Analysis, 2023 Q1 to Q4', url: CHICAGO_PAGE, sha256: '328ccf7391f3bc466131bd16af65085c8d82e5187937182684583229073e2737' },
    'chicago_compchem_2024.pdf': { title: 'City of Chicago, Comprehensive Chemical Analysis, 2024 Q1 to Q4', url: CHICAGO_PAGE, sha256: 'ff33e9b82dfcff95f1d79367724db810a91fcfc88185926713d853fe535e8a4d' },
    'chicago_compchem_2025.pdf': { title: 'City of Chicago, Comprehensive Chemical Analysis, 2025 Q1 to Q4', url: CHICAGO_PAGE, sha256: 'f7c87fe85264fb0622fc5fe5cdecd9fbec777ad8eedf80b1c9a135c034cb6454' },
    'chicago_compchem_2026_q1q2.pdf': { title: 'City of Chicago, Comprehensive Chemical Analysis, 2026 Q1 and Q2', url: CHICAGO_PAGE, sha256: '73e55503c32130e32a0e35a612a097345bcbd63e6e7502a3a9e54e59c82c5587' },
    'oakpark_2026_wqr.pdf': { title: 'Village of Oak Park, Annual Water Quality Report (2025 testing)', url: 'https://oak-park.us/Services-Parking/Water-Sewer-Service/Water-Quality-Reports', sha256: '2e1a4ae5ed8c6f4da1d8d82b25ca0158660ec9d9b7aabe13dc298129804dd116' },
};

const SITES = {
    S3: 'South plant, distribution samples (South)',
    J6: 'Jardine plant, distribution samples (Central)',
    J7: 'Jardine plant, distribution samples (North)',
};

const MAJOR_HEADER = 'year,quarter,file,page,site,sample_date,temp_c,ph,free_cl2,lsi,alk_caco3,cond_us,cl,f,so4,hardness_caco3,ca,mg,k,na,tds,toc,no3_n,ortho_po4,total_po4';
const TRACE_HEADER = 'year,quarter,file,page,site,al_ug,ba_ug,b_ug,cr_ug,cu_ug,fe_ug,pb_ug,li_ug,mn_ug,mo_ug,ni_ug,si_ug,sr_ug,zn_ug';
const VILLAGE_HEADER = 'key,name,unit,level,range,limit,basis,sampled_by,year,file,page';

// Constituents the engine does not model, with the limit printed beside each
// on the city's sheet (* secondary standard, ** action level).
const UNMODELED = [
    ['free_cl2', 'Free chlorine', 'mg/L', ''],
    ['f', 'Fluoride', 'mg/L', 'MCL 4'],
    ['no3_n', 'Nitrate, as N', 'mg/L', 'MCL 10'],
    ['ortho_po4', 'Orthophosphate, as PO4', 'mg/L', ''],
    ['total_po4', 'Total phosphate, as PO4', 'mg/L', ''],
    ['toc', 'Total organic carbon', 'mg/L', ''],
];
const CONTEXT = [
    ['temp_c', 'Water temperature at sampling', 'C', ''],
    ['cond_us', 'Conductivity at 25 C', 'uS/cm', ''],
    ['tds', 'Dissolved solids, measured', 'mg/L', 'secondary 500'],
    ['hardness_caco3', 'Hardness, measured, as CaCO3', 'mg/L', ''],
    ['lsi', 'Langelier saturation index, as reported', '', ''],
];
const TRACE = [
    ['si_ug', 'Silicon (silica is 2.14 times this)', 'ug/L', ''],
    ['sr_ug', 'Strontium', 'ug/L', ''],
    ['al_ug', 'Aluminum', 'ug/L', 'secondary 50 to 200'],
    ['b_ug', 'Boron', 'ug/L', ''],
    ['ba_ug', 'Barium', 'ug/L', 'MCL 2000'],
    ['zn_ug', 'Zinc', 'ug/L', 'secondary 5000'],
    ['fe_ug', 'Iron', 'ug/L', 'secondary 300'],
    ['cu_ug', 'Copper, in the mains', 'ug/L', 'action level 1300'],
    ['li_ug', 'Lithium', 'ug/L', ''],
    ['pb_ug', 'Lead, in the mains', 'ug/L', 'action level 15'],
    ['mn_ug', 'Manganese', 'ug/L', 'secondary 50'],
    ['mo_ug', 'Molybdenum', 'ug/L', ''],
    ['ni_ug', 'Nickel', 'ug/L', ''],
    ['cr_ug', 'Chromium', 'ug/L', 'MCL 100'],
];

const PRESET_YEAR = 2025;
const PRESETS = [
    { id: 'chicago-jardine', name: 'Chicago, Jardine plant (north and central city)', sites: ['J6', 'J7'], village: false,
        note: 'Mean of the Central and North distribution samples, four quarters of 2025.' },
    { id: 'chicago-south', name: 'Chicago, South plant (south side)', sites: ['S3'], village: false,
        note: 'Mean of the South distribution samples, four quarters of 2025.' },
    { id: 'oak-park', name: 'Oak Park, Illinois (Chicago Jardine water)', sites: ['J6', 'J7'], village: true,
        note: 'Oak Park buys treated water from the Jardine plant and adds a little chlorine (report page 2). Minerals are the Jardine figures; the village’s own tests are listed separately.' },
];

function readCsv(name, header) {
    const lines = readFileSync(join(DATA, name), 'utf8').trim().split(/\r?\n/);
    if (lines[0] !== header) throw new Error(`${name}: header changed`);
    const keys = header.split(',');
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
    if (r.site && !SITES[r.site]) throw new Error(`${where}: unknown site ${r.site}`);
    if (r.quarter && !/^[1-4]$/.test(r.quarter)) throw new Error(`${where}: bad quarter`);
    if (!/^\d+$/.test(r.page)) throw new Error(`${where}: bad page`);
}

const sig = (v, n = 3) => Number(v.toPrecision(n));

// Mean only when every sample has a result above the reporting limit; with
// any below it, a mean of the detected ones would overstate the water. R and
// O/S are no result and are left out of n.
function summary(values, digits = 3) {
    const kept = values.filter((v) => v !== 'R' && v !== 'O/S');
    const nums = kept.filter((v) => typeof v === 'number');
    const below = kept.filter((v) => typeof v === 'string');
    const out = { n: kept.length, below: below.length, mean: null, min: below[0] ?? null, max: below[0] ?? null };
    if (!nums.length) return out;
    out.max = Math.max(...nums);
    if (!below.length) {
        out.min = Math.min(...nums);
        out.mean = sig(nums.reduce((a, b) => a + b, 0) / nums.length, digits);
    }
    return out;
}

function build() {
    const major = readCsv('chicago_compchem.csv', MAJOR_HEADER);
    const trace = readCsv('chicago_compchem_trace.csv', TRACE_HEADER);
    const village = readCsv('oakpark_wqr.csv', VILLAGE_HEADER);
    major.forEach((r, i) => checkRow(r, `chicago_compchem.csv row ${i + 2}`));
    trace.forEach((r, i) => checkRow(r, `chicago_compchem_trace.csv row ${i + 2}`));
    village.forEach((r, i) => checkRow(r, `oakpark_wqr.csv row ${i + 2}`));
    const seen = new Set();
    for (const r of major) {
        const k = `${r.year}-${r.quarter}-${r.site}`;
        if (seen.has(k)) throw new Error(`duplicate row ${k}`);
        seen.add(k);
    }

    const quarters = major.map((r, i) => {
        const w = `chicago_compchem.csv row ${i + 2}`;
        const v = (k) => cell(r[k], `${w} ${k}`);
        return {
            year: Number(r.year), quarter: Number(r.quarter), site: r.site, date: r.sample_date, file: r.file, page: Number(r.page),
            tempC: v('temp_c'), pH: v('ph'), alk: v('alk_caco3'),
            mgL: { Ca: v('ca'), Mg: v('mg'), Na: v('na'), K: v('k'), Cl: v('cl'), SO4: v('so4') },
            other: Object.fromEntries([...UNMODELED, ...CONTEXT].map(([k]) => [k, v(k)])),
        };
    });
    const traceRows = trace.map((r, i) => ({
        year: Number(r.year), quarter: Number(r.quarter), site: r.site, file: r.file, page: Number(r.page),
        values: Object.fromEntries(TRACE.map(([k]) => [k, cell(r[k], `chicago_compchem_trace.csv row ${i + 2} ${k}`)])),
    }));

    const presets = PRESETS.map((p) => {
        const rows = quarters.filter((q) => q.year === PRESET_YEAR && p.sites.includes(q.site));
        const trows = traceRows.filter((q) => q.year === PRESET_YEAR && p.sites.includes(q.site));
        if (rows.length !== 4 * p.sites.length) throw new Error(`${p.id}: expected ${4 * p.sites.length} rows for ${PRESET_YEAR}`);
        if (trows.length !== 4 * p.sites.length) throw new Error(`${p.id}: expected ${4 * p.sites.length} trace rows for ${PRESET_YEAR}`);
        const mean = (get, digits) => summary(rows.map(get), digits).mean;
        const files = [...new Set(rows.map((q) => q.file))];
        const pages = (rs) => [...new Set(rs.map((q) => q.page))].sort((a, b) => a - b);
        const majorSrc = { file: files[0], pages: pages(rows) };
        const traceSrc = { file: [...new Set(trows.map((q) => q.file))][0], pages: pages(trows) };
        const row = (list, getRows, src, modeled) => list.map(([k, name, unit, limit]) => ({
            name, unit, limit, modeled, src, ...summary(getRows(k)),
        }));
        const expanded = [
            ...row([['Ca', 'Calcium', 'mg/L', ''], ['Mg', 'Magnesium', 'mg/L', ''], ['Na', 'Sodium', 'mg/L', ''], ['K', 'Potassium', 'mg/L', ''],
                ['Cl', 'Chloride', 'mg/L', 'secondary 250'], ['SO4', 'Sulfate', 'mg/L', 'secondary 250']], (k) => rows.map((q) => q.mgL[k]), majorSrc, true),
            ...row([['alk', 'Alkalinity, as CaCO3', 'mg/L', ''], ['pH', 'pH', '', 'secondary 6.5 to 8.5']], (k) => rows.map((q) => q[k]), majorSrc, true),
            ...row(UNMODELED, (k) => rows.map((q) => q.other[k]), majorSrc, false),
            ...row(TRACE, (k) => trows.map((q) => q.values[k]), traceSrc, false),
            ...row(CONTEXT, (k) => rows.map((q) => q.other[k]), majorSrc, null),
        ];
        return {
            id: p.id, name: p.name, note: p.note, sites: p.sites, year: PRESET_YEAR, samples: rows.length,
            mgL: Object.fromEntries(['Ca', 'Mg', 'Na', 'K', 'Cl', 'SO4'].map((k) => [k, mean((q) => q.mgL[k])])),
            alkCaCO3: mean((q) => q.alk), pH: mean((q) => q.pH, 3), pHTempC: mean((q) => q.tempC, 3),
            expanded,
            village: p.village ? village.map((v) => ({ key: v.key, name: v.name, unit: v.unit, level: v.level, range: v.range,
                limit: v.limit, basis: v.basis, by: v.sampled_by, year: Number(v.year), src: { file: v.file, pages: [Number(v.page)] } })) : [],
        };
    });

    // Season tables run the engine; stored to 4 decimals so the page need not.
    const round = (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(4)) : v);
    const seasons = Object.fromEntries(presets.map((p) => [p.id, seasonTable(p, quarters)]));

    const body = [
        '// GENERATED by scripts/build-mineral-water-taps.mjs from data/mineral_water_tuner/*.csv.',
        '// Do not edit; change the CSV and rerun the script.',
        '',
        `export const TAP_FILES = ${JSON.stringify(FILES, null, 4)};`,
        '',
        `export const TAP_SITES = ${JSON.stringify(SITES, null, 4)};`,
        '',
        `export const TAP_QUARTERS = [\n${quarters.map((q) => `    ${JSON.stringify(q)},`).join('\n')}\n];`,
        '',
        `export const TAP_PRESETS = [\n${presets.map((p) => `    ${JSON.stringify(p)},`).join('\n')}\n];`,
        '',
        '// Computed by mw-seasons.js seasonTable(preset, TAP_QUARTERS).',
        `export const TAP_SEASONS = {\n${Object.entries(seasons).map(([id, s]) => `    ${JSON.stringify(id)}: ${JSON.stringify(s, round)},`).join('\n')}\n};`,
        '',
    ].join('\n');
    return body;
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
