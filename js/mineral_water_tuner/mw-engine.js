// Aqueous equilibrium solver written to reproduce PHREEQC with phreeqc.dat for
// the elements this tool uses. Totals are mol per kg of water. No DOM access.

import {
    MASTERS, COMPONENTS, MASTER_GAMMA, SPECIES, PHASES, CO2_GAS,
    logKAt, debyeHuckel,
} from './mw-thermo.js';

const LN10 = Math.LN10;

// log10 activity coefficient, following PHREEQC's model.cpp gamma switch.
function logGamma(z, gamma, A, B, I) {
    const s = Math.sqrt(I);
    if (z === 0) return (gamma ? gamma.b : 0.1) * I;
    if (!gamma) return -A * z * z * (s / (1 + s) - 0.3 * I);
    return -A * z * z * s / (1 + gamma.a * B * s) + gamma.b * I;
}

// Species table at a temperature: total log K from masters, built once.
function speciesAt(tk) {
    const byName = {};
    const out = [];
    for (const sp of SPECIES) {
        let lk = logKAt(sp, tk);
        for (const [base, n] of sp.via || []) lk += n * byName[base].lk;
        const row = { ...sp, lk, h: sp.h || 0, w: sp.w || 0 };
        byName[sp.name] = row;
        out.push(row);
    }
    return out;
}

function solveLinear(M, v) {
    const n = v.length;
    const a = M.map((row, i) => [...row, v[i]]);
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
        if (Math.abs(a[p][c]) < 1e-300) throw new Error('Singular Jacobian');
        [a[c], a[p]] = [a[p], a[c]];
        for (let r = 0; r < n; r++) {
            if (r === c) continue;
            const f = a[r][c] / a[c][c];
            for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k];
        }
    }
    return a.map((row, i) => row[n] / row[i]);
}

/**
 * Solve speciation.
 * totals: { Na, K, Ca, Mg, Cl, SO4, C, Cit } in mol/kgw (missing = 0).
 * options: { tempC = 25, co2: null | { logP } }. With co2 set, C is not
 * conserved: the solution is held at that CO2 partial pressure (atm).
 */
export function speciate(totals, options = {}) {
    const tempC = options.tempC ?? 25;
    if (!(tempC >= 0 && tempC <= 50)) throw new RangeError('Temperature must be 0 to 50 C.');
    const tk = tempC + 273.15;
    const { A, B } = debyeHuckel(tempC);
    const table = speciesAt(tk);
    const openCO2 = options.co2 && Number.isFinite(options.co2.logP);
    const tot = {};
    for (const c of COMPONENTS) {
        const v = totals[c] ?? 0;
        if (!(v >= 0) || !Number.isFinite(v)) throw new RangeError(`Total ${c} must be a number of at least 0.`);
        tot[c] = v;
    }
    const co2Row = table.find((s) => s.name === 'CO2');
    const logKgas = logKAt(CO2_GAS, tk);

    // Unknowns: log activity of each present master, then log a(H+).
    const present = COMPONENTS.filter((c) => tot[c] > 0 && !(c === 'C' && openCO2));
    const hasC = openCO2 || tot.C > 0;
    const idx = Object.fromEntries(present.map((c, i) => [c, i]));
    const nH = present.length;
    const x = present.map((c) => Math.log10(tot[c]));
    x.push(-7);

    let I = 0;
    let lw = 0;
    let lgMaster = {};
    let lgSpecies = [];

    function masterLa(c, xv) {
        if (c === 'C' && openCO2) {
            // CO2(aq) activity from p(CO2); CO3-2 from the CO2 formation reaction.
            const laCO2 = logKgas + options.co2.logP;
            return laCO2 + lw - co2Row.lk - 2 * xv[nH];
        }
        return idx[c] === undefined ? -Infinity : xv[idx[c]];
    }

    // Molalities of every species for a trial x, with fixed gammas.
    function distribute(xv) {
        const laH = xv[nH];
        const la = {};
        for (const c of COMPONENTS) la[c] = c === 'C' && !hasC ? -Infinity : masterLa(c, xv);
        const m = {};
        for (const c of COMPONENTS) {
            m[MASTERS[c].species] = Number.isFinite(la[c]) ? 10 ** (la[c] - lgMaster[c]) : 0;
        }
        m['H+'] = 10 ** (laH - lgMaster.H);
        for (let i = 0; i < table.length; i++) {
            const sp = table[i];
            let lg = sp.lk + sp.h * laH + sp.w * lw;
            let ok = true;
            for (const [c, n] of Object.entries(sp.comp)) {
                if (!Number.isFinite(la[c])) { ok = false; break; }
                lg += n * la[c];
            }
            m[sp.name] = ok ? 10 ** (lg - lgSpecies[i]) : 0;
        }
        return { m, la, laH };
    }

    function residuals(xv) {
        const { m } = distribute(xv);
        const r = [];
        for (const c of present) {
            let s = m[MASTERS[c].species];
            for (const sp of table) if (sp.comp[c]) s += sp.comp[c] * m[sp.name];
            r.push(Math.log10(s / tot[c]));
        }
        // Charge balance as log(positive / negative), which never flattens out.
        let pos = m['H+'];
        let neg = 0;
        const add = (z, v) => { if (z > 0) pos += z * v; else neg -= z * v; };
        for (const c of COMPONENTS) add(MASTERS[c].z, m[MASTERS[c].species]);
        for (const sp of table) add(sp.z, m[sp.name]);
        r.push(Math.log10(pos / neg));
        return { r, m };
    }

    const zMap = { 'H+': 1 };
    for (const c of COMPONENTS) zMap[MASTERS[c].species] = MASTERS[c].z;
    for (const sp of table) zMap[sp.name] = sp.z;

    // Ionic strength, and the solute sum for a(H2O) = 1 - 0.017 sum(m).
    function updateActivityTerms(m) {
        let mu = 0;
        let sum = 0;
        for (const [name, v] of Object.entries(m)) {
            mu += 0.5 * zMap[name] * zMap[name] * v;
            sum += v;
        }
        return { mu, sum };
    }

    function setGammas() {
        lgMaster = { H: logGamma(1, MASTER_GAMMA['H+'], A, B, I) };
        for (const c of COMPONENTS) lgMaster[c] = logGamma(MASTERS[c].z, MASTER_GAMMA[MASTERS[c].species], A, B, I);
        lgSpecies = table.map((sp) => logGamma(sp.z, sp.gamma, A, B, I));
    }

    let iterations = 0;
    let last;
    for (let outer = 0; outer < 200; outer++) {
        setGammas();
        for (let it = 0; it < 100; it++) {
            iterations++;
            last = residuals(x);
            const norm = Math.max(...last.r.map(Math.abs));
            if (norm < 1e-13) break;
            const J = [];
            const h = 1e-7;
            const cols = [];
            for (let j = 0; j < x.length; j++) {
                const xs = x.slice();
                xs[j] += h;
                cols.push(residuals(xs).r.map((v, i) => (v - last.r[i]) / h));
            }
            for (let i = 0; i < x.length; i++) J.push(cols.map((col) => col[i]));
            let dx = solveLinear(J, last.r.map((v) => -v));
            const big = Math.max(...dx.map(Math.abs));
            if (big > 1) dx = dx.map((v) => v / big);
            let step = 1;
            for (let tries = 0; tries < 30; tries++) {
                const trial = x.map((v, i) => v + step * dx[i]);
                const nn = Math.max(...residuals(trial).r.map(Math.abs));
                if (nn < norm || tries === 29) { for (let i = 0; i < x.length; i++) x[i] = trial[i]; break; }
                step /= 2;
            }
        }
        last = residuals(x);
        const { mu, sum } = updateActivityTerms(last.m);
        const newLw = Math.log10(1 - 0.017 * sum);
        const done = Math.abs(mu - I) < 1e-14 * Math.max(1, mu) && Math.abs(newLw - lw) < 1e-14;
        I = mu;
        lw = newLw;
        if (done && outer > 0) break;
    }
    setGammas();
    const { m, la, laH } = distribute(x);
    const finalRes = residuals(x).r;

    const logGammas = { 'H+': lgMaster.H };
    for (const c of COMPONENTS) logGammas[MASTERS[c].species] = lgMaster[c];
    table.forEach((sp, i) => { logGammas[sp.name] = lgSpecies[i]; });

    // Alkalinity: each species' alkalinity from its masters, H+ is -1.
    let alk = -m['H+'];
    for (const c of COMPONENTS) alk += MASTERS[c].alk * m[MASTERS[c].species];
    for (const sp of table) {
        let a = -sp.h;
        for (const [c, n] of Object.entries(sp.comp)) a += n * MASTERS[c].alk;
        alk += a * m[sp.name];
    }

    const totalOut = {};
    for (const c of COMPONENTS) {
        let s = m[MASTERS[c].species];
        for (const sp of table) if (sp.comp[c]) s += sp.comp[c] * m[sp.name];
        totalOut[c] = s;
    }

    const si = {};
    for (const ph of PHASES) {
        let iap = (ph.h || 0) * laH + (ph.w || 0) * lw;
        let ok = true;
        for (const [c, n] of Object.entries(ph.comp)) {
            if (!Number.isFinite(la[c])) { ok = false; break; }
            iap += n * la[c];
        }
        si[ph.name] = ok ? iap - logKAt(ph, tk) : null;
    }
    const laCO2 = Math.log10(m.CO2 || 0) + logGammas.CO2;
    const logPCO2 = m.CO2 > 0 ? laCO2 - logKgas : null;

    return {
        pH: -laH,
        ionicStrength: I,
        logActivityWater: lw,
        A, B,
        molality: m,
        logGamma: logGammas,
        totals: totalOut,
        alkalinity: alk,
        saturationIndex: si,
        logPCO2,
        iterations,
        residual: Math.max(...finalRes.map(Math.abs)),
        tempC,
    };
}
