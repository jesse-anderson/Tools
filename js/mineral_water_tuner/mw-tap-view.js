// City water reports on the page: the preset picker, the "Water expanded"
// fold and the seasons fold. Data comes from the generated mw-taps.js.

import { $, fmt, el, table, fillSelect } from './mw-dom.js';
import { TAP_PRESETS, TAP_SEASONS, TAP_FILES } from './mw-taps.js';
import { SEASON_TEMPS } from './mw-seasons.js';

const FIELDS = { Ca: 'tapCa', Mg: 'tapMg', Na: 'tapNa', K: 'tapK', Cl: 'tapCl', SO4: 'tapSO4' };
const ION_NAME = { Ca: 'calcium', Mg: 'magnesium', Na: 'sodium', K: 'potassium', Cl: 'chloride', SO4: 'sulfate' };
const MONTHS = { 1: 'Jan to Mar', 2: 'Apr to Jun', 3: 'Jul to Sep', 4: 'Oct to Dec' };
const PO4_GFW = 94.971;

const unit = (u) => u.replace('ug/L', 'µg/L').replace('uS/cm', 'µS/cm').replace(/^C$/, '°C');
const value = (v) => (typeof v === 'number' ? fmt(v, 3) : v ?? 'n/a');
const ph = (v) => (Number.isFinite(v) ? v.toFixed(2) : 'n/a');

function sourceLine(src) {
    const f = TAP_FILES[src.file];
    const pages = src.pages.length > 1 ? `pages ${src.pages.join(', ')}` : `page ${src.pages[0]}`;
    return el('li', {}, el('a', { href: f.url, rel: 'noopener', target: '_blank', text: f.title }), `, ${pages}. Archived copy SHA-256 ${f.sha256.slice(0, 12)}...`);
}

function expandedRows(list) {
    return list.map((e) => [
        e.unit ? `${e.name}, ${unit(e.unit)}` : e.name,
        e.mean === null ? (e.below ? `below in ${e.below} of ${e.n}` : 'n/a') : e.name === 'pH' ? ph(e.mean) : value(e.mean),
        e.name === 'pH' ? `${ph(e.min)} to ${ph(e.max)}` : `${value(e.min)} to ${value(e.max)}`,
        e.below && e.mean !== null ? `${e.n}, ${e.below} below` : String(e.n),
        e.limit || 'none set',
    ]);
}

function expandedView(p) {
    const head = ['Constituent', 'Mean', 'Range', 'Samples', 'Limit on the sheet'];
    const used = p.expanded.filter((e) => e.modeled === true);
    const notUsed = p.expanded.filter((e) => e.modeled === false);
    const context = p.expanded.filter((e) => e.modeled === null);
    const po4 = notUsed.find((e) => e.name.startsWith('Orthophosphate'));
    const out = [
        el('p', { text: `${p.note} ${p.samples} samples. Means are given only where every sample was above the reporting limit.` }),
        el('h3', { text: 'Used in the calculation' }),
        table(head, expandedRows(used), 'Constituents used in the calculation'),
        el('h3', { text: 'Not in the calculation' }),
        el('p', { text: `The engine has no data for these, so they are left out. The largest, orthophosphate${po4?.mean ? `, carries at most ${fmt((2 * po4.mean) / PO4_GFW, 2)} meq/L of charge` : ''}; the charge balance step covers it with chloride. Copper and lead here are the city's mains, not your plumbing.` }),
        table(head, expandedRows(notUsed), 'Constituents not used in the calculation'),
        el('h3', { text: 'Reported for context' }),
        table(head, expandedRows(context), 'Other reported figures'),
    ];
    if (p.village.length) {
        const village = table(['Item', 'Level', 'Range', 'Basis', 'Limit', 'Year'],
            p.village.map((v) => [v.unit ? `${v.name}, ${unit(v.unit)}` : v.name, v.level, v.range ? v.range.replace('-', ' to ') : 'n/a', `${v.basis} (${v.by})`, v.limit || 'none set', String(v.year)]),
            'Results from the village report');
        village.classList.add('wrap');
        out.push(el('h3', { text: 'Tested by the village' }), village);
    }
    const srcs = [...p.expanded.map((e) => e.src), ...p.village.map((v) => v.src)];
    const seen = new Set();
    const uniq = srcs.filter((s) => { const k = `${s.file}|${s.pages}`; if (seen.has(k)) return false; seen.add(k); return true; });
    out.push(el('h3', { text: 'From' }), el('ul', {}, ...uniq.map(sourceLine)));
    return out;
}

function seasonsView(p, onUse) {
    const s = TAP_SEASONS[p.id];
    const { cold, warm, room } = SEASON_TEMPS;
    const first = s.rows[s.rows.length - 1];
    const last = s.rows[0];
    const out = [
        el('p', { text: `${s.rows.length} quarterly samples, ${first.year} Q${first.quarter} to ${last.year} Q${last.quarter}. "pH at ${room} °C" is the same sealed water with its carbon fixed, warmed or cooled to ${room} °C, so temperature is taken out and what is left is the water itself.` }),
        el('ul', {},
            el('li', { text: `Measured pH ran ${ph(s.measured[0])} to ${ph(s.measured[1])}.` }),
            el('li', { text: `Warming the same sealed water from ${cold} to ${warm} °C changes its pH by ${s.coldToWarm.toFixed(2)} (mean over the quarters).` }),
            el('li', { text: `Held at ${room} °C the quarters still run ${ph(s.held[0])} to ${ph(s.held[1])}. That spread is the lake and the treatment plant, not the season's temperature.` })),
        el('h3', { text: 'A typical year' }),
        table(['Quarter', 'Water, °C', 'pH measured', `pH at ${room} °C`, 'Quarters averaged'],
            s.byQuarter.map((q) => [`Q${q.quarter}, ${MONTHS[q.quarter]}`, fmt(q.tempC, 3), ph(q.pH), ph(q.atRoom), String(q.n)]),
            'Mean by quarter of the year'),
        el('p', { class: 'hint', text: `The sheets list the water temperature but not the temperature the pH was read at; the tool assumes the listed one. The 2024 sheets mark the plant samples as field pH, which suggests these distribution samples were read in the lab. If a winter sample had warmed to ${room} °C first, the same water at ${cold} °C would be about ${(s.rows.reduce((a, r) => a + r.atCold - r.atRoom, 0) / s.rows.length).toFixed(2)} pH higher than its reading.` }),
        el('h3', { text: 'Every quarter' }),
    ];
    const rows = s.rows.map((r) => {
        const use = el('button', { type: 'button', class: 'tool-btn small', 'data-use': `${r.year}-${r.quarter}`, text: 'Use' });
        use.setAttribute('aria-label', `Use ${r.year} Q${r.quarter} as the starting water`);
        use.addEventListener('click', () => onUse(r));
        return [`${r.year} Q${r.quarter}`, r.dates[0], fmt(r.tempC, 3), ph(r.pH), ph(r.atRoom), fmt(r.alkCaCO3, 3), use];
    });
    out.push(table(['Quarter', 'Sampled', 'Water, °C', 'pH measured', `pH at ${room} °C`, 'Alkalinity, mg/L as CaCO3', 'Starting water'], rows, 'Every quarterly sample'));
    out.push(el('ul', {}, ...[...new Set(s.rows.map((r) => r.file))].map((file) => sourceLine({ file, pages: [...new Set(s.rows.filter((r) => r.file === file).map((r) => r.page))].sort((a, b) => a - b) }))));
    return out;
}

function setFields(mgL, alk, pHv, pHTemp) {
    for (const [ion, id] of Object.entries(FIELDS)) $(id).value = String(Number(mgL[ion].toPrecision(3)));
    $('tapAlk').value = String(Number(alk.toPrecision(3)));
    $('tapPH').value = String(Number(pHv.toFixed(2)));
    $('tapPHTemp').value = String(Number(pHTemp.toFixed(1)));
}

export function initTapView(onChange) {
    fillSelect($('tapPreset'), [{ value: '', label: 'None, I will type my own' },
        ...TAP_PRESETS.map((p) => ({ value: p.id, label: `${p.name}, ${p.year}` }))], '');
    const note = $('tapPresetNote');
    const show = (p) => {
        $('tapExpanded').hidden = !p;
        $('tapSeasons').hidden = !p;
        if (!p) {
            note.textContent = '';
            $('tapExpandedBody').replaceChildren();
            $('tapSeasonsBody').replaceChildren();
            return;
        }
        $('tapExpandedBody').replaceChildren(...expandedView(p));
        $('tapSeasonsBody').replaceChildren(...seasonsView(p, (r) => {
            const mgL = {};
            for (const ion of Object.keys(FIELDS)) mgL[ion] = r.mgL[ion] ?? p.mgL[ion];
            setFields(mgL, r.alkCaCO3, r.pH, r.tempC);
            const gaps = r.missing.map((ion) => ION_NAME[ion]);
            note.textContent = `Filled from ${r.year} Q${r.quarter}, sampled ${r.dates[0]}.${gaps.length ? ` No ${gaps.join(' or ')} result that quarter; the ${p.year} mean is used.` : ''} Edit any field.`;
            onChange();
        }));
    };
    $('tapPreset').addEventListener('change', () => {
        const p = TAP_PRESETS.find((x) => x.id === $('tapPreset').value);
        if (p) {
            setFields(p.mgL, p.alkCaCO3, p.pH, p.pHTempC);
            note.textContent = `Filled with ${p.year} means. pH is read at the mean water temperature of the samples. Edit any field.`;
        }
        show(p);
        onChange();
    });
}
