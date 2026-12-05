// Quarterly city figures as starting water, and how far temperature alone
// moves their pH. Pure; no DOM access.

import { startingTotals } from './mw-recipe.js';
import { speciate } from './mw-engine.js';

const IONS = ['Ca', 'Mg', 'Na', 'K', 'Cl', 'SO4'];
export const SEASON_TEMPS = { cold: 5, warm: 22, room: 20 };

function mean(values) {
    const nums = values.filter((v) => typeof v === 'number');
    return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}

/**
 * One water per quarter: the mean of the preset's sampling sites. An ion no
 * site measured (out of service, or below the reporting limit) is listed in
 * missing and left null. quarters is TAP_QUARTERS, passed in so the
 * generator that writes mw-taps.js can use this module too.
 */
export function quarterWaters(preset, quarters) {
    const groups = new Map();
    for (const q of quarters) {
        if (!preset.sites.includes(q.site)) continue;
        const key = `${q.year}-${q.quarter}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(q);
    }
    return [...groups.values()].map((rows) => {
        const mgL = {};
        const missing = [];
        for (const ion of IONS) {
            mgL[ion] = mean(rows.map((r) => r.mgL[ion]));
            if (mgL[ion] === null) missing.push(ion);
        }
        return {
            year: rows[0].year, quarter: rows[0].quarter, dates: rows.map((r) => r.date),
            tempC: mean(rows.map((r) => r.tempC)), pH: mean(rows.map((r) => r.pH)), alkCaCO3: mean(rows.map((r) => r.alk)),
            mgL, missing, file: rows[0].file, page: rows[0].page,
        };
    }).sort((a, b) => b.year - a.year || b.quarter - a.quarter);
}

// A quarter as a tap start, with missing ions taken from the preset's means.
export function asStart(water, preset) {
    const mgL = {};
    for (const ion of IONS) mgL[ion] = water.mgL[ion] ?? preset.mgL[ion];
    return { kind: 'tap', mgL, alkCaCO3: water.alkCaCO3, pH: water.pH, pHTempC: water.tempC };
}

// Sealed pH of the same water (same mol/kg) at other temperatures.
export function pHAt(water, preset, temps) {
    const { totals } = startingTotals(asStart(water, preset), water.tempC);
    return temps.map((t) => speciate(totals, { tempC: t }).pH);
}

/**
 * Every quarter with its measured pH, the pH held at room temperature, and
 * the change from cold to warm water; plus means by quarter of the year.
 */
export function seasonTable(preset, quarters) {
    const { cold, warm, room } = SEASON_TEMPS;
    const rows = quarterWaters(preset, quarters).map((w) => {
        const [atRoom, atCold, atWarm] = pHAt(w, preset, [room, cold, warm]);
        return { ...w, atRoom, atCold, atWarm };
    });
    const span = (k) => [Math.min(...rows.map((r) => r[k])), Math.max(...rows.map((r) => r[k]))];
    const byQuarter = [1, 2, 3, 4].map((quarter) => {
        const q = rows.filter((r) => r.quarter === quarter);
        return { quarter, n: q.length, tempC: mean(q.map((r) => r.tempC)), pH: mean(q.map((r) => r.pH)), atRoom: mean(q.map((r) => r.atRoom)) };
    });
    return {
        rows, byQuarter,
        measured: span('pH'), held: span('atRoom'),
        coldToWarm: mean(rows.map((r) => r.atWarm - r.atCold)),
    };
}
