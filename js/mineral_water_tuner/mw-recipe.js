// Recipe arithmetic around the equilibrium engine: units, starting water,
// ion summary, daily load, taste flags, concentrates and the two inverse
// solvers. Pure; no DOM access.

import { speciate } from './mw-engine.js';
import { MASTERS, SPECIES, logKAt, waterDensity } from './mw-thermo.js';
import { findIngredient, formulaWeight } from './mw-catalog.js';
import { DAILY, TASTE, SOUR_CITRIC_MG_L, PH_RANGE, ANTACID_NA_MEQ, OTC_K_WARNING_MG } from './mw-limits.js';

export const ATM_CO2_PPM = 427;
export const CO2_L_PER_MOL = 22.414;
const CACO3 = 100.0869;
const HCO3_GFW = 61.0168;

export const WATER_UNITS = [
    { id: 'L', label: 'liters', liters: 1 },
    { id: 'mL', label: 'mL', liters: 1e-3 },
    { id: 'gal', label: 'US gallons', liters: 3.785411784 },
    { id: 'quart', label: 'US quarts', liters: 3.785411784 / 4 },
    { id: 'cup', label: 'US cups', liters: 3.785411784 / 16 },
    { id: 'floz', label: 'US fl oz', liters: 3.785411784 / 128 },
];

export const DOSE_UNITS = [
    { id: 'mg', label: 'mg', grams: 1e-3 },
    { id: 'g', label: 'g', grams: 1 },
    { id: 'tsp', label: 'tsp (level)', tsp: 1 },
    { id: 'tbsp', label: 'tbsp (level)', tsp: 3 },
];

// The smallest spoon most kitchens have.
export const SMALLEST_SPOON_TSP = 1 / 8;

// CRC Handbook 91st ed., g of anhydrous salt per 100 g water at 20 C,
// computed from the table's mass percent; lactate and gluconate from the
// sources named in the SOW. Ingredients without an entry do not dissolve
// enough to be made into a concentrate.
export const SOLUBILITY_G_PER_100G = {
    nahco3: { g: 9.57, anhydrous: 'NaHCO3' },
    khco3: { g: 33.2, anhydrous: 'KHCO3' },
    na2co3: { g: 21.8, anhydrous: 'Na2CO3' },
    k2co3: { g: 109.6, anhydrous: 'K2CO3' },
    nacl: { g: 35.9, anhydrous: 'NaCl' },
    kcl: { g: 34.0, anhydrous: 'KCl' },
    cacl2: { g: 72.8, anhydrous: 'CaCl2' },
    mgcl2: { g: 55.3, anhydrous: 'MgCl2' },
    mgso4: { g: 33.5, anhydrous: 'MgSO4' },
    caso4: { g: 0.20, anhydrous: 'CaSO4' },
    calac: { g: 6.5, anhydrous: null },
    cagluc: { g: 3.3, anhydrous: null },
};

export function findUnit(list, id) {
    const u = list.find((x) => x.id === id);
    if (!u) throw new Error(`Unknown unit: ${id}`);
    return u;
}

export function gramsOf(ingredientId, amount, unitId) {
    const ing = findIngredient(ingredientId);
    const u = findUnit(DOSE_UNITS, unitId);
    if (!(amount >= 0)) throw new RangeError('Amounts must be zero or more.');
    if (u.grams) return amount * u.grams;
    if (!ing.tspGrams) throw new RangeError(`${ing.name} has no sourced spoon weight. Weigh it in g or mg.`);
    return amount * u.tsp * ing.tspGrams;
}

// Water mass for a volume at a temperature, kg.
export function waterKg(liters, tempC) {
    return liters * waterDensity(tempC);
}

// pK values of carbonic acid at a temperature, from the same constants the
// engine uses, for turning a tap report's alkalinity and pH into total carbon.
function carbonateK(tempC) {
    const tk = tempC + 273.15;
    const hco3 = SPECIES.find((s) => s.name === 'HCO3-');
    const co2 = SPECIES.find((s) => s.name === 'CO2');
    const pK2 = logKAt(hco3, tk);
    const pK1 = logKAt(co2, tk) - pK2;
    return { pK1, pK2 };
}

// Total carbon at which the engine gives the reported pH at the temperature
// the pH was read. The ideal-equilibria estimate starts Newton on log C.
const carbonCache = new Map();
function carbonForPH(t, guess, pH, tempC) {
    const key = JSON.stringify([t, pH, tempC]);
    if (carbonCache.has(key)) return carbonCache.get(key);
    const c = fitCarbon(t, guess, pH, tempC);
    if (carbonCache.size > 50) carbonCache.clear();
    carbonCache.set(key, c);
    return c;
}

// Secant on log C; pH falls as carbon rises, so a slope that is not negative
// means the step left the useful range and the last point is kept.
function fitCarbon(t, guess, pH, tempC) {
    const miss = (lc) => speciate({ ...t, C: 10 ** lc }, { tempC }).pH - pH;
    let x0 = Math.log10(guess);
    let f0 = miss(x0);
    let x1 = x0 + 0.01;
    for (let i = 0; i < 40 && Math.abs(f0) >= 1e-9; i++) {
        const f1 = miss(x1);
        const slope = (f1 - f0) / (x1 - x0);
        [x0, f0] = [x1, f1];
        if (Math.abs(f1) < 1e-9 || !(slope < 0)) break;
        x1 = x1 - Math.max(-0.5, Math.min(0.5, f1 / slope));
    }
    return 10 ** x0;
}

/**
 * Starting water as mol per kg of water. kind 'pure' or 'tap'. A tap report
 * gives mg/L of Ca, Mg, Na, K, Cl, SO4, alkalinity as CaCO3, pH and the
 * temperature the pH was read at (pHTempC, default tempC). Any charge
 * imbalance is closed with Na or Cl and reported; then total carbon is set
 * so the engine reproduces the reported pH at pHTempC.
 */
export function startingTotals(start, tempC) {
    if (!start || start.kind === 'pure') return { totals: {}, adjust: null };
    const rho = waterDensity(tempC);
    const t = {};
    for (const c of ['Ca', 'Mg', 'Na', 'K', 'Cl', 'SO4']) {
        const v = Number(start.mgL?.[c] ?? 0);
        if (!(v >= 0)) throw new RangeError(`Starting ${c} must be zero or more.`);
        if (v > 0) t[c] = v / 1000 / MASTERS[c].gfw / rho;
    }
    const alkEq = Number(start.alkCaCO3 ?? 0) / 1000 / (CACO3 / 2) / rho;
    if (!(alkEq >= 0)) throw new RangeError('Alkalinity must be zero or more.');
    const pH = Number(start.pH ?? 7.5);
    const pHTempC = Number(start.pHTempC ?? tempC);
    if (alkEq > 0) {
        if (!(pH >= 4 && pH <= 11)) throw new RangeError('Starting pH must be 4 to 11.');
        if (!(pHTempC >= 0 && pHTempC <= 50)) throw new RangeError('The pH reading temperature must be 0 to 50 C.');
        const { pK1, pK2 } = carbonateK(pHTempC);
        const h = 10 ** -pH;
        const k1 = 10 ** -pK1;
        const k2 = 10 ** -pK2;
        const a1 = h * k1 / (h * h + h * k1 + k1 * k2);
        const a2 = k1 * k2 / (h * h + h * k1 + k1 * k2);
        t.C = alkEq / (a1 + 2 * a2);
    }
    const plus = (t.Ca || 0) * 2 + (t.Mg || 0) * 2 + (t.Na || 0) + (t.K || 0);
    const minus = (t.Cl || 0) + (t.SO4 || 0) * 2 + alkEq;
    const gap = plus - minus;
    let adjust = null;
    if (Math.abs(gap) > 1e-12) {
        const ion = gap > 0 ? 'Cl' : 'Na';
        t[ion] = (t[ion] || 0) + Math.abs(gap);
        adjust = { ion, meqPerKg: Math.abs(gap) * 1000, percent: plus + minus > 0 ? (100 * Math.abs(gap)) / ((plus + minus) / 2) : 0 };
    }
    if (t.C > 0) t.C = carbonForPH(t, t.C, pH, pHTempC);
    return { totals: t, adjust };
}

/**
 * Build component totals (mol/kgw) for a recipe.
 * recipe: { liters, tempC, start, items: [{ id, grams }], co2Volumes }
 */
export function recipeTotals(recipe) {
    const tempC = recipe.tempC ?? 20;
    if (!(recipe.liters > 0)) throw new RangeError('Water amount must be more than zero.');
    const kg = waterKg(recipe.liters, tempC);
    const { totals, adjust } = startingTotals(recipe.start, tempC);
    const t = { ...totals };
    const added = {};
    for (const { id, grams } of recipe.items || []) {
        if (!(grams >= 0)) throw new RangeError('Amounts must be zero or more.');
        const ing = findIngredient(id);
        const mol = grams / ing.fw / kg;
        for (const [c, n] of Object.entries(ing.adds)) {
            t[c] = (t[c] || 0) + n * mol;
            added[c] = (added[c] || 0) + n * mol;
        }
    }
    const co2 = Number(recipe.co2Volumes || 0);
    if (!(co2 >= 0)) throw new RangeError('Carbonation must be zero or more volumes.');
    if (co2 > 0) t.C = (t.C || 0) + co2 / CO2_L_PER_MOL * recipe.liters / kg;
    return { totals: t, added, adjust, kg, tempC };
}

// Mass of gluconate, lactate and similar anions, mg per liter of water.
function organicAnionMgL(items, liters) {
    let mg = 0;
    for (const { id, grams } of items) {
        const ing = findIngredient(id);
        if (ing.adds.An) mg += (grams / ing.fw) * ing.adds.An * ing.anionGfw * 1000;
    }
    return mg / liters;
}

const ION_GFW = { Ca: MASTERS.Ca.gfw, Mg: MASTERS.Mg.gfw, Na: MASTERS.Na.gfw, K: MASTERS.K.gfw, Cl: MASTERS.Cl.gfw, SO4: MASTERS.SO4.gfw };

// Everything the page shows for a recipe.
export function evaluate(recipe) {
    const { totals, added, adjust, kg, tempC } = recipeTotals(recipe);
    const rho = waterDensity(tempC);
    const sealed = speciate(totals, { tempC });
    const open = speciate(totals, { tempC, co2: { logP: Math.log10(ATM_CO2_PPM * 1e-6) } });
    const mgL = {};
    for (const [c, gfw] of Object.entries(ION_GFW)) mgL[c] = (totals[c] || 0) * gfw * 1000 * rho;
    const addedMgL = {};
    for (const [c, gfw] of Object.entries(ION_GFW)) addedMgL[c] = (added[c] || 0) * gfw * 1000 * rho;
    const citricMgL = (totals.Cit || 0) * 192.124 * 1000 * rho;
    const alkSealed = sealed.alkalinity * (CACO3 / 2) * 1000 * rho;
    const alkOpen = open.alkalinity * (CACO3 / 2) * 1000 * rho;
    const hardness = ((totals.Ca || 0) + (totals.Mg || 0)) * CACO3 * 1000 * rho;
    const bicarbonate = Math.max(0, open.molality['HCO3-'] || 0) * HCO3_GFW * 1000 * rho;
    const tds = Object.values(mgL).reduce((a, b) => a + b, 0) + bicarbonate
        + citricMgL * (189.102 / 192.124) + organicAnionMgL(recipe.items || [], recipe.liters);
    return { items: recipe.items || [], liters: recipe.liters, totals, added, adjust, kg, tempC, sealed, open, mgL, addedMgL, citricMgL,
        alkalinityCaCO3: { sealed: alkSealed, open: alkOpen }, hardnessCaCO3: hardness, bicarbonateMgL: bicarbonate, tdsMgL: tds };
}

/**
 * Daily intake of each mineral from drinking `litersPerDay` of the water.
 * Magnesium's upper limit counts only magnesium from added salts.
 */
export function dailyLoad(result, litersPerDay) {
    if (!(litersPerDay >= 0)) throw new RangeError('Daily intake must be zero or more.');
    const rows = [];
    for (const [ion, ref] of Object.entries(DAILY)) {
        const mg = result.mgL[ion] * litersPerDay;
        const addedMg = result.addedMgL[ion] * litersPerDay;
        rows.push({ ion, mg, addedMg, dvPercent: (100 * mg) / ref.dv, dv: ref.dv,
            overUl: ref.ul ? addedMg > ref.ul : false, ul: ref.ul ?? null, note: ref.note ?? null, src: ref.src });
    }
    const naMeq = (result.mgL.Na * litersPerDay) / MASTERS.Na.gfw;
    return {
        rows,
        sodiumMeq: naMeq,
        antacid: { under60: ANTACID_NA_MEQ.under60, from60: ANTACID_NA_MEQ.from60, over60: naMeq > ANTACID_NA_MEQ.from60, overUnder60: naMeq > ANTACID_NA_MEQ.under60 },
        potassiumOverOtc: result.addedMgL.K * litersPerDay > OTC_K_WARNING_MG.mg,
    };
}

// mg/L of one ion contributed by one ingredient in the recipe.
function ionFromSalt(result, saltId, ion) {
    const ing = findIngredient(saltId);
    const n = ing.adds[ion] || 0;
    let grams = 0;
    for (const it of result.items) if (it.id === saltId) grams += it.grams;
    return (grams / ing.fw) * n * ION_GFW[ion] * 1000 / result.liters;
}

// Taste notes: which sourced levels the water passes.
export function tasteFlags(result) {
    const value = { ...result.mgL, TDS: result.tdsMgL };
    const flags = [];
    for (const t of TASTE) {
        const v = t.salt ? ionFromSalt(result, t.salt, t.ion) : value[t.ion];
        if (v > 0 && v >= t.mgL) flags.push({ ...t, value: v });
    }
    if (result.citricMgL >= SOUR_CITRIC_MG_L.detect && result.open.pH < 6) {
        flags.push({ ion: 'citric', level: 'notice', value: result.citricMgL, mgL: SOUR_CITRIC_MG_L.detect,
            when: 'citric acid not neutralized by bicarbonate, tastes sour', src: SOUR_CITRIC_MG_L.src });
    }
    if (result.open.pH > PH_RANGE.high || result.sealed.pH > PH_RANGE.high) {
        flags.push({ ion: 'pH', level: 'notice', value: Math.max(result.open.pH, result.sealed.pH), mgL: PH_RANGE.high,
            when: 'above pH 8.5: soda-like, slippery', src: PH_RANGE.src });
    }
    return flags;
}

/**
 * Dose of one ingredient (grams for the recipe's water) that brings the water
 * to targetPH in the chosen CO2 mode. Returns { status, grams } where status
 * is 'ok', 'unreachable' or 'already'.
 */
export function doseForPH(recipe, ingredientId, targetPH, mode = 'open') {
    if (!(targetPH >= 3 && targetPH <= 12)) throw new RangeError('Target pH must be 3 to 12.');
    const ing = findIngredient(ingredientId);
    const raises = ing.role !== 'acid';
    const pick = (r) => (mode === 'open' ? r.open.pH : r.sealed.pH);
    const phAt = (grams) => pick(evaluate({ ...recipe, items: [...(recipe.items || []), { id: ingredientId, grams }] }));
    const base = phAt(0);
    if (raises ? base >= targetPH : base <= targetPH) return { status: 'already', grams: 0, basePH: base };
    // Search up to 20 g per liter of water.
    let lo = -6;
    let hi = Math.log10(20 * recipe.liters);
    const far = phAt(10 ** hi);
    if (raises ? far < targetPH : far > targetPH) return { status: 'unreachable', grams: null, basePH: base, limitPH: far };
    for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        const p = phAt(10 ** mid);
        if (raises ? p < targetPH : p > targetPH) lo = mid; else hi = mid;
    }
    const grams = 10 ** hi;
    return { status: 'ok', grams, basePH: base, reachedPH: phAt(grams) };
}

// Equivalents of each target quantity per mole of ingredient.
const MATCH_KEYS = ['Ca', 'Mg', 'Na', 'K', 'Cl', 'SO4', 'alk'];
function equivalents(ing) {
    const a = ing.adds;
    const alk = ing.id === 'kcit' ? 0 : (a.C ? (a.Na || 0) + (a.K || 0) + 2 * (a.Ca || 0) + 2 * (a.Mg || 0) : 0)
        + (ing.id === 'caoh2' || ing.id === 'mgoh2' ? 2 : 0);
    return { Ca: 2 * (a.Ca || 0), Mg: 2 * (a.Mg || 0), Na: a.Na || 0, K: a.K || 0, Cl: a.Cl || 0, SO4: 2 * (a.SO4 || 0), alk };
}

// Lawson and Hanson nonnegative least squares, min |Ax - b| with x >= 0.
export function nnls(A, b, maxIter = 500) {
    const n = A[0].length;
    const x = new Array(n).fill(0);
    const P = new Set();
    const grad = () => {
        const r = b.map((bi, i) => bi - A[i].reduce((s, aij, j) => s + aij * x[j], 0));
        return Array.from({ length: n }, (_, j) => A.reduce((s, row, i) => s + row[j] * r[i], 0));
    };
    const lsq = (cols) => {
        const k = cols.length;
        const M = Array.from({ length: k }, (_, p) => Array.from({ length: k }, (_, q) => A.reduce((s, row) => s + row[cols[p]] * row[cols[q]], 0)));
        const v = cols.map((c) => A.reduce((s, row, i) => s + row[c] * b[i], 0));
        for (let c = 0; c < k; c++) {
            let p = c;
            for (let r = c + 1; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
            [M[c], M[p]] = [M[p], M[c]];
            [v[c], v[p]] = [v[p], v[c]];
            if (Math.abs(M[c][c]) < 1e-18) continue;
            for (let r = 0; r < k; r++) {
                if (r === c) continue;
                const f = M[r][c] / M[c][c];
                for (let q = c; q < k; q++) M[r][q] -= f * M[c][q];
                v[r] -= f * v[c];
            }
        }
        return v.map((vi, i) => (Math.abs(M[i][i]) < 1e-18 ? 0 : vi / M[i][i]));
    };
    for (let it = 0; it < maxIter; it++) {
        const w = grad();
        let jBest = -1;
        for (let j = 0; j < n; j++) if (!P.has(j) && w[j] > 1e-12 && (jBest < 0 || w[j] > w[jBest])) jBest = j;
        if (jBest < 0) break;
        P.add(jBest);
        for (;;) {
            const cols = [...P];
            const z = lsq(cols);
            if (z.every((v) => v > 0)) { cols.forEach((c, i) => { x[c] = z[i]; }); break; }
            let alpha = Infinity;
            cols.forEach((c, i) => { if (z[i] <= 0) alpha = Math.min(alpha, x[c] / (x[c] - z[i])); });
            cols.forEach((c, i) => { x[c] += alpha * (z[i] - x[c]); });
            for (const c of cols) if (x[c] <= 1e-15) { x[c] = 0; P.delete(c); }
        }
    }
    return x;
}

/**
 * Grams of each chosen ingredient (for the recipe's water, on top of its
 * starting water) that best match a target profile in milliequivalents.
 * target: { mgL: {Ca, Mg, Na, K, Cl, SO4}, alkCaCO3 }.
 */
export function matchProfile(recipe, target, ingredientIds) {
    if (!ingredientIds.length) throw new RangeError('Choose at least one ingredient.');
    const base = evaluate({ ...recipe, items: [] });
    const want = {};
    for (const k of ['Ca', 'Mg', 'Na', 'K', 'Cl', 'SO4']) {
        const eqW = MASTERS[k].gfw / Math.abs(MASTERS[k].z);
        want[k] = Math.max(0, ((target.mgL[k] || 0) - base.mgL[k]) / eqW);
    }
    want.alk = Math.max(0, ((target.alkCaCO3 || 0) - base.alkalinityCaCO3.open) / (CACO3 / 2));
    const ings = ingredientIds.map(findIngredient);
    const A = MATCH_KEYS.map((k) => ings.map((ing) => equivalents(ing)[k]));
    const bvec = MATCH_KEYS.map((k) => want[k]);
    const mmolPerL = nnls(A, bvec);
    const items = ings.map((ing, j) => ({ id: ing.id, grams: (mmolPerL[j] / 1000) * ing.fw * recipe.liters }));
    const residual = {};
    MATCH_KEYS.forEach((k, i) => {
        const got = A[i].reduce((s, a, j) => s + a * mmolPerL[j], 0);
        residual[k] = got - bvec[i];
    });
    return { items, residualMeqPerL: residual };
}

/**
 * Concentrate: dissolve the recipe's salts in a bottle so a small dose per
 * liter gives the same water. Checks each salt against its solubility and
 * warns when calcium and bicarbonate share a bottle.
 */
export function concentrate(items, liters, bottleMl, doseMlPerLiter) {
    if (!(bottleMl > 0) || !(doseMlPerLiter > 0)) throw new RangeError('Bottle size and dose must be more than zero.');
    const factor = bottleMl / (doseMlPerLiter * liters);
    const rows = items.filter((it) => it.grams > 0).map((it) => {
        const ing = findIngredient(it.id);
        const grams = it.grams * factor;
        const sol = SOLUBILITY_G_PER_100G[it.id];
        let limit = null;
        if (sol) {
            // Limits are for the anhydrous salt; a hydrate carries its water along.
            const anhydrousFraction = sol.anhydrous ? formulaWeight(sol.anhydrous) / ing.fw : 1;
            limit = (sol.g / 100) * bottleMl / anhydrousFraction;
        }
        return { id: it.id, name: ing.name, grams, limitGrams: limit, dissolves: limit !== null && grams <= limit };
    });
    const has = (pred) => rows.some((r) => pred(findIngredient(r.id)));
    const calciumWithCarbonate = has((i) => i.adds.Ca) && has((i) => i.adds.C);
    return { rows, factor, calciumWithCarbonate, allDissolve: rows.every((r) => r.dissolves) };
}
