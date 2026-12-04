// Beta-Alanine Lab engine. Pure, no imports, no DOM.
// Model (Spelnikov and Harris 2019), rise above baseline R in mmol/kg dry muscle:
//   dR/dt = slope * D(t) - kd * R
// D is the daily dose in g/day. Between dose changes the solution is exact:
//   R(t) = D*s/kd + (R0 - D*s/kd) * exp(-kd * dt)

export const CARNOSINE_G_PER_MOL = 226.23;
export const BETA_ALANINE_G_PER_MOL = 89.09;
export const MAX_PHASES = 4;

// Studied range of the fitted loading data, g/day and days.
export const FITTED_DOSE_MIN = 1.6;
export const FITTED_DOSE_MAX = 6.4;
export const LONGEST_STUDY_DAYS = 168;
export const HIGHEST_STUDIED_DOSE = 12;

// A study counts as comparable when its dose is within this factor of the protocol's.
export const COMPARABLE_DOSE_FACTOR = 1.5;

export function kdFromHalfLife(days) {
    return Math.LN2 / days;
}

/**
 * Phases [{ doseGPerDay, days }] in order, to a schedule of [start, end, dose]
 * segments in days. Zero-dose phases leave a gap, which the model treats as washout.
 * supplementDays is the protocol's length; stopDay is the end of the last dose,
 * earlier when the protocol ends in a rest.
 */
export function buildSchedule(phases) {
    const schedule = [];
    let t = 0;
    for (const phase of phases) {
        const days = Math.max(0, Number(phase.days) || 0);
        const dose = Math.max(0, Number(phase.doseGPerDay) || 0);
        if (days > 0 && dose > 0) schedule.push([t, t + days, dose]);
        t += days;
    }
    return { schedule, supplementDays: t, stopDay: schedule.length ? schedule[schedule.length - 1][1] : t };
}

/** Rise at `day` for slope 1. Matches unit_rise in scripts/build-beta-alanine-fits.py. */
export function unitRise(schedule, day, kd) {
    let r = 0;
    let t = 0;
    for (const [a, b, dose] of schedule) {
        if (a > t) {
            const end = Math.min(a, day);
            r *= Math.exp(-kd * (end - t));
            t = end;
        }
        if (t >= day) return r;
        const end = Math.min(b, day);
        const eq = dose / kd;
        r = eq + (r - eq) * Math.exp(-kd * (end - Math.max(a, t)));
        t = end;
        if (t >= day) return r;
    }
    return r * Math.exp(-kd * (day - t));
}

/** Rise for slope 1 on every whole day 0..lastDay, stepped exactly. */
export function unitCurve(schedule, kd, lastDay) {
    const out = new Float64Array(lastDay + 1);
    const decayDay = Math.exp(-kd);
    let r = 0;
    for (let day = 1; day <= lastDay; day++) {
        const dose = doseOnInterval(schedule, day - 1);
        if (dose === null) {
            // A segment boundary falls inside this day; fall back to the general solver.
            r = unitRise(schedule, day, kd);
        } else if (dose > 0) {
            const eq = dose / kd;
            r = eq + (r - eq) * decayDay;
        } else {
            r *= decayDay;
        }
        out[day] = r;
    }
    return out;
}

// Dose in effect for the whole of [t, t + 1], 0 for none, null if it changes inside.
function doseOnInterval(schedule, t) {
    for (const [a, b, dose] of schedule) {
        if (t >= a && t + 1 <= b) return dose;
        if (t < b && t + 1 > a) return null;
    }
    return 0;
}

/** Least-squares slope for a fixed kd; closed form because R is linear in the slope. */
export function fitSlope(points, kd) {
    let num = 0;
    let den = 0;
    for (const p of points) {
        const g = unitRise(p.schedule, p.day, kd);
        num += p.rise * g;
        den += g * g;
    }
    return den > 0 ? num / den : 0;
}

/** Sorted array, linear interpolation between ranks. */
export function percentileSorted(sorted, p) {
    if (!sorted.length) return NaN;
    const index = (sorted.length - 1) * p;
    const low = Math.floor(index);
    const high = Math.ceil(index);
    if (low === high) return sorted[low];
    return sorted[low] + (sorted[high] - sorted[low]) * (index - low);
}

/** Standard normal from two uniforms (Box-Muller). */
export function normalDraw(rng) {
    let u = rng();
    while (u <= 1e-12) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

// Log-scale SD that makes low to high a 95% interval.
function halfLifeSigma(washout) {
    return (Math.log(washout.high) - Math.log(washout.low)) / (2 * 1.959964);
}

/**
 * One half-life draw from a washout paper. lognormal treats low and high as a
 * 95% interval; uniform spans them; fixed returns the central value.
 */
export function sampleHalfLife(washout, rng) {
    if (washout.sampling === 'lognormal') {
        return Math.exp(Math.log(washout.central) + halfLifeSigma(washout) * normalDraw(rng));
    }
    if (washout.sampling === 'uniform') return washout.low + (washout.high - washout.low) * rng();
    return washout.central;
}

/**
 * The 95% range a lognormal half-life is actually drawn from: centered on the
 * paper's point estimate, so it differs from the stated interval when that is
 * not symmetric in log terms. Null for other sampling.
 */
export function sampledHalfLifeRange(washout) {
    if (washout.sampling !== 'lognormal') return null;
    const sigma = halfLifeSigma(washout);
    return { low: washout.central * Math.exp(-1.959964 * sigma), high: washout.central * Math.exp(1.959964 * sigma) };
}

/** Lognormal factor with mean 1 and the given coefficient of variation. */
export function responseFactor(cv, rng) {
    const s2 = Math.log(1 + cv * cv);
    return Math.exp(-s2 / 2 + Math.sqrt(s2) * normalDraw(rng));
}

// Rezende 2020: response SD 6.6 mmol/kg dm between people within one lab's
// individual data, net of normal variation (claims response_sd, rezende_individual_n).
export const RESPONSE_SD = 6.6;

/**
 * CV of a mean-1 factor F that adds the person-to-person SD on top of the
 * spread between papers. Var(F X) = sd^2 + cv^2 (sd^2 + mean^2) for independent
 * F and X, so cv^2 (sd^2 + mean^2) = individualSd^2.
 */
export function responseCv(paperMean, paperSd, individualSd = RESPONSE_SD) {
    const scale = Math.sqrt(paperSd * paperSd + paperMean * paperMean);
    return individualSd > 0 && scale > 0 ? individualSd / scale : 0;
}

/** Grams of carnosine in a muscle mass (wet kg) at a dry-muscle concentration. */
export function carnosineGrams(mmolPerKgDry, muscleWetKg, wetToDry) {
    return (mmolPerKgDry * (muscleWetKg / wetToDry) * CARNOSINE_G_PER_MOL) / 1000;
}

export function triangular(rng, min, mode, max) {
    if (max <= min) return mode;
    const u = rng();
    const c = (mode - min) / (max - min);
    if (u < c) return min + Math.sqrt(u * (max - min) * (mode - min));
    return max - Math.sqrt((1 - u) * (max - min) * (max - mode));
}

// Fixed plain serving tested in over 50 people (Harris 2006, claim tingle_800mg).
export const FIXED_TESTED_GRAMS = 0.8;

// Largest sustained-release servings tested: 5 g three times a day
// (Maestre-Hernandez 2023) and a single 8 g dose (de Salazar 2021).
export const SR_MILD_GRAMS = 5;
export const SR_LARGEST_GRAMS = 8;

/**
 * Tingling band for one serving. Plain bands are per kg (Harris 2006);
 * sustained release by grams per serving (Decombaz 2012, Church 2017,
 * Maestre-Hernandez 2023, de Salazar 2021).
 */

export function tinglingBand({ gramsPerServing, bodyMassKg, form }) {
    const grams = Math.max(0, Number(gramsPerServing) || 0);
    const mgPerKg = bodyMassKg > 0 ? (grams * 1000) / bodyMassKg : NaN;
    if (grams === 0) return { level: 'none', label: 'No dose', mgPerKg, sourceIds: [] };
    if (form === 'sustained') {
        if (grams <= 1.6) {
            return { level: 'sr-placebo', label: 'Not different from placebo at this size', mgPerKg,
                reason: 'A single 1.6 g sustained-release dose gave symptoms not different from placebo.', sourceIds: ['decombaz2012'] };
        }
        if (grams <= 4) {
            return { level: 'sr-tested', label: 'No difference between groups at up to 4 g', mgPerKg,
                reason: 'Three 4 g sustained-release servings a day for 14 days showed no difference in paresthesia between groups.', sourceIds: ['church2017'] };
        }
        if (grams <= SR_MILD_GRAMS) {
            return { level: 'sr-mild', label: 'Likely, usually mild', mgPerKg,
                reason: 'Three 5 g sustained-release servings a day for 30 days: 9 of 10 people tingled, all but one under 3 out of 10.', sourceIds: ['maestrehernandez2023'] };
        }
        if (grams <= SR_LARGEST_GRAMS) {
            return { level: 'sr-likely', label: 'Likely', mgPerKg,
                reason: 'A single 8 g sustained-release dose: most of 12 people tingled, averaging 3 to 5 out of 10 at the peak depending on the product.', sourceIds: ['desalazar2021'] };
        }
        return { level: 'untested', label: 'Above any sustained-release serving tested', mgPerKg,
            reason: `The largest sustained-release serving studied was ${SR_LARGEST_GRAMS} g.`, sourceIds: ['desalazar2021'] };
    }
    // Plain bands are per kg, so without a body mass there is no band to give.
    if (!Number.isFinite(mgPerKg)) {
        return { level: 'unknown', label: 'Needs body mass', mgPerKg,
            reason: 'Plain-serving bands are set per kg of body mass.', sourceIds: ['harris2006'] };
    }
    // The fixed 800 mg result covers that serving, not larger ones under 10 mg/kg.
    if (mgPerKg < 10 && Math.abs(grams - FIXED_TESTED_GRAMS) < 1e-9) {
        return { level: 'possible', label: 'Possible, usually mild', mgPerKg,
            reason: 'Under the 10 mg/kg tested per kg, but at a fixed 800 mg about 1 in 4 of over 50 people had mild symptoms.', sourceIds: ['harris2006'] };
    }
    if (mgPerKg < 10 && grams > FIXED_TESTED_GRAMS) {
        return { level: 'untested', label: 'Untested at this serving size', mgPerKg,
            reason: 'Under the 10 mg/kg tested per kg, but larger than the fixed 800 mg serving tested, where about 1 in 4 of over 50 people had mild symptoms. No study tested this size.', sourceIds: ['harris2006'] };
    }
    if (mgPerKg < 10) {
        return { level: 'below-tested', label: 'Below the smallest dose tested', mgPerKg,
            reason: 'The smallest doses tested were 10 mg/kg and a fixed 800 mg, so this is untested rather than shown to be free of tingling.', sourceIds: ['harris2006'] };
    }
    if (mgPerKg < 20) {
        return { level: 'possible', label: 'Possible, usually mild', mgPerKg,
            reason: 'At 10 mg/kg, 2 of 4 people had mild symptoms; at a fixed 800 mg, about 1 in 4.', sourceIds: ['harris2006'] };
    }
    if (mgPerKg < 40) {
        return { level: 'likely', label: 'Likely', mgPerKg,
            reason: 'At 20 mg/kg symptoms were evident, though less intense than at 40 mg/kg.', sourceIds: ['harris2006'] };
    }
    return { level: 'strong', label: 'Likely and unpleasant', mgPerKg,
        reason: 'At 40 mg/kg, flushing symptoms came on quickly and were unpleasant.', sourceIds: ['harris2006'] };
}

/**
 * Daily dose that holds a rise steady: intake slope * D equals loss kd * R.
 * Since R is slope times the unit curve, this is kd times the unit curve, so
 * it depends on the washout rate and the schedule, not on the loading paper.
 */
export function maintenanceDose(rise, slope, kd) {
    return slope > 0 && rise > 0 ? (kd * rise) / slope : 0;
}

/**
 * Carnosine made and lost per day at a steady level, mmol/day: at steady state
 * synthesis equals first-order loss, kd x level x dry muscle.
 */
export function steadyTurnover(levelMmolPerKgDry, dryMuscleKg, kd) {
    return levelMmolPerKgDry > 0 && dryMuscleKg > 0 ? kd * levelMmolPerKgDry * dryMuscleKg : 0;
}

/** Solubility in g per 100 g water, linear between measured temperatures; null outside them. */
export function solubilityAt(tempC, table) {
    const t = Number(tempC);
    if (!Number.isFinite(t) || !table.length) return null;
    for (let i = 0; i < table.length; i++) {
        const a = table[i];
        if (t === a.tempC) return a.gPer100gWater;
        const b = table[i + 1];
        if (b && t > a.tempC && t < b.tempC) {
            return a.gPer100gWater + ((t - a.tempC) / (b.tempC - a.tempC)) * (b.gPer100gWater - a.gPer100gWater);
        }
    }
    return null;
}

/** Least water, in grams, that dissolves a serving at this temperature; null outside the measured range. */
export function waterForGrams(grams, tempC, table) {
    const s = solubilityAt(tempC, table);
    return s && grams > 0 ? (grams * 100) / s : null;
}

// Plain servings at or above this many mg/kg are where Harris 2006 called symptoms evident.
export const TINGLING_LIKELY_MG_PER_KG = 20;
export const SR_PLACEBO_GRAMS = 1.6;
// The servings field's limit.
export const MAX_SERVINGS = 24;

// Fewest servings putting each strictly under 20 mg/kg (exactly 20 is in the likely band).
function fewestServingsUnderLikely(dose, bodyMassKg) {
    return Math.floor((dose * 1000) / (TINGLING_LIKELY_MG_PER_KG * bodyMassKg)) + 1;
}

/**
 * For a plain phase in the likely or strong band: the fewest servings that put
 * each under 20 mg/kg, and the sustained-release servings of 1.6 g or less
 * (Decombaz 2012) for the same daily dose. Null when no change is needed.
 */
export function lowerTinglingSplit({ doseGPerDay, servings, form, bodyMassKg }) {
    const dose = Number(doseGPerDay) || 0;
    if (form === 'sustained' || dose <= 0 || !(bodyMassKg > 0)) return null;
    const perKg = (dose * 1000) / Math.max(1, servings) / bodyMassKg;
    if (perKg < TINGLING_LIKELY_MG_PER_KG) return null;
    const n = fewestServingsUnderLikely(dose, bodyMassKg);
    return {
        servings: n,
        gramsPerServing: dose / n,
        mgPerKg: (dose * 1000) / n / bodyMassKg,
        srServings: Math.ceil(dose / SR_PLACEBO_GRAMS - 1e-9)
    };
}

/** Plain servings a day that keep each one under the likely band, within the field's limit. */
export function servingsUnderLikely(doseGPerDay, bodyMassKg) {
    const dose = Number(doseGPerDay) || 0;
    if (dose <= 0 || !(bodyMassKg > 0)) return 1;
    return Math.min(MAX_SERVINGS, fewestServingsUnderLikely(dose, bodyMassKg));
}

/** A goal dose is given only when its middle figure is inside the fitted doses. */
export function goalDoseUsable(result) {
    return Boolean(result) && result.p50 >= FITTED_DOSE_MIN && result.p50 <= FITTED_DOSE_MAX;
}

/** Flags for a protocol that leaves what the fitted studies covered. */
export function studiedRangeFlags(phases) {
    const flags = [];
    // Longest unbroken run of dosing; a rest phase starts a new one.
    let run = 0;
    let longestRun = 0;
    for (const p of phases) {
        const dose = Number(p.doseGPerDay) || 0;
        const days = Number(p.days) || 0;
        if (dose > 0) run += days;
        else if (days > 0) run = 0;
        longestRun = Math.max(longestRun, run);
        if (dose > HIGHEST_STUDIED_DOSE) {
            flags.push({ id: 'dose-above-any', text: `${fmt(dose)} g/day is above any dose studied (12 g/day, Church 2017).`, sourceIds: ['church2017'] });
        } else if (dose > FITTED_DOSE_MAX) {
            flags.push({ id: 'dose-above-fit', text: `${fmt(dose)} g/day is above the 6.4 g/day the fitted studies used. At 12 g/day the synthesis rate was less than double 6 g/day's, so the curve may run high.`, sourceIds: ['spelnikov2019', 'church2017'] });
        } else if (dose > 0 && dose < FITTED_DOSE_MIN) {
            flags.push({ id: 'dose-below-fit', text: `${fmt(dose)} g/day is below the 1.6 g/day lowest fitted dose. Stegen 2014 tested 0.4 to 1.2 g/day as maintenance, by a method the fits do not use.`, sourceIds: ['stellingwerff2012', 'stegen2014'] });
        }
    }
    if (longestRun > LONGEST_STUDY_DAYS) {
        flags.push({ id: 'duration', text: `${Math.round(longestRun / 7)} weeks of dosing without a break is longer than the longest study (24 weeks, Saunders 2017).`, sourceIds: ['saunders2017'] });
    }
    const seen = new Set();
    return flags.filter((f) => (seen.has(f.id) ? false : seen.add(f.id)));
}

// Exactly the factor counts as comparable, whatever floating point makes of the product.
export function comparableDose(a, b) {
    const f = COMPARABLE_DOSE_FACTOR * (1 + 1e-9);
    return a > 0 && b > 0 && a <= b * f && b <= a * f;
}

/**
 * Schedule segments to runs: back-to-back segments each comparable to the one
 * before join a run. `before` is the dose of the run directly before, 0 after a
 * rest or at the start; `dose` is the run's largest and `low` its smallest.
 */
export function doseRuns(schedule) {
    const runs = [];
    let lastDose = 0;
    for (const [a, b, dose] of schedule) {
        const run = runs[runs.length - 1];
        if (run && run.end === a && comparableDose(dose, lastDose)) {
            run.end = b;
            run.dose = Math.max(run.dose, dose);
            run.low = Math.min(run.low, dose);
        } else {
            runs.push({ start: a, end: b, dose, low: dose, before: run && run.end === a ? run.dose : 0 });
        }
        lastDose = dose;
    }
    return runs;
}

/**
 * How far the protocol is covered by measured data. Each run of comparable
 * doses is covered from its own start by observations made in a run whose
 * smallest and largest doses are each comparable to its own, after the same
 * kind of run (none, or a comparable dose). A rest, inside the protocol or
 * after it, is covered up to the longest washout follow-up from the last dose.
 * Days from the protocol start.
 */
export function evidenceHorizon(phases, observations, washouts) {
    const { schedule, supplementDays, stopDay } = buildSchedule(phases);
    const runs = doseRuns(schedule).map((run) => {
        const studies = [];
        for (const o of observations) {
            const own = doseRuns(o.schedule).find((r) => r.start < o.day && o.day <= r.end);
            const sameBefore = run.before === 0 ? own?.before === 0 : comparableDose(run.before, own?.before);
            if (!own || !comparableDose(run.dose, own.dose) || !comparableDose(run.low, own.low) || !sameBefore) continue;
            const days = o.day - own.start;
            const existing = studies.find((s) => s.sourceId === o.sourceId);
            if (existing) existing.days = Math.max(existing.days, days);
            else studies.push({ sourceId: o.sourceId, days, dose: own.dose });
        }
        studies.sort((a, b) => b.days - a.days);
        const coveredUntil = Math.min(run.end, run.start + (studies.length ? studies[0].days : 0));
        return { ...run, studies, coveredUntil };
    });
    const followups = washouts.filter((w) => w.observedDays > 0).map((w) => ({ sourceId: w.sourceId, days: w.observedDays }));
    followups.sort((a, b) => b.days - a.days);
    const washoutDays = followups.length ? followups[0].days : 0;
    const loadingGaps = runs.filter((x) => x.coveredUntil < x.end).map((r) => [r.coveredUntil, r.end]);
    // A break between runs longer than any washout follow-up.
    const restGaps = [];
    for (let i = 1; i < runs.length; i++) {
        const from = runs[i - 1].end + washoutDays;
        if (from < runs[i].start) restGaps.push([from, runs[i].start]);
    }
    const uncovered = [];
    for (const [a, b] of [...loadingGaps, ...restGaps].sort((x, y) => x[0] - y[0])) {
        const prev = uncovered[uncovered.length - 1];
        if (prev && prev[1] === a) prev[1] = b;
        else uncovered.push([a, b]);
    }
    return {
        dose: runs.length ? Math.max(...runs.map((r) => r.dose)) : 0,
        supplementDays,
        stopDay,
        runs,
        uncovered,
        restGaps,
        // Day the first unmeasured stretch of dosing starts, or the end of dosing.
        loadingCoveredUntil: loadingGaps.length ? loadingGaps[0][0] : stopDay,
        loadingStudies: runs.length ? runs[0].studies : [],
        washoutCoveredUntil: stopDay + washoutDays,
        washoutStudies: followups
    };
}

/** Which studies hold up the curve on a given day, for the hover. */
export function studiesCoveringDay(horizon, day) {
    const run = horizon.runs.find((r) => r.start <= day && day <= r.end);
    if (run) {
        const covering = run.studies.filter((s) => run.start + s.days >= day).map((s) => s.sourceId);
        return { phase: 'loading', covered: covering.length > 0, sourceIds: covering.length ? covering : run.studies.slice(0, 1).map((s) => s.sourceId) };
    }
    // A rest, inside the protocol or after it: a washout since the last dose, or nothing taken yet.
    const prior = horizon.runs.filter((r) => r.end < day).pop();
    if (!prior) return { phase: 'none', covered: true, sourceIds: [] };
    return washoutCover(horizon, day - prior.end);
}

function washoutCover(horizon, since) {
    const covering = horizon.washoutStudies.filter((s) => s.days >= since).map((s) => s.sourceId);
    return { phase: 'washout', covered: covering.length > 0, sourceIds: covering.length ? covering : horizon.washoutStudies.slice(0, 1).map((s) => s.sourceId) };
}

/** USD per gram range for a price tier's rows. */
export function tierPerGram(rows) {
    const perGram = rows.filter((r) => r.grams > 0 && r.priceUsd > 0).map((r) => r.priceUsd / r.grams);
    if (!perGram.length) return null;
    return { low: Math.min(...perGram), high: Math.max(...perGram) };
}

/** Cost of each phase and the total, at one USD per gram figure. */
export function protocolCost(phases, usdPerGram) {
    const perPhase = phases.map((p) => {
        const dose = Math.max(0, Number(p.doseGPerDay) || 0);
        const days = Math.max(0, Number(p.days) || 0);
        return { perWeek: dose * 7 * usdPerGram, total: dose * days * usdPerGram, grams: dose * days };
    });
    return { perPhase, total: perPhase.reduce((s, p) => s + p.total, 0), grams: perPhase.reduce((s, p) => s + p.grams, 0) };
}

export function totalGrams(phases) {
    return phases.reduce((s, p) => s + Math.max(0, Number(p.doseGPerDay) || 0) * Math.max(0, Number(p.days) || 0), 0);
}

/**
 * The shape of a plan. 'load-hold' when a dosing phase is lower than the
 * highest dose before it: the phases before that step are loading, the rest
 * holding, and loadEndDay is where loading stops. 'steady' otherwise, a ramp up
 * included. Phases with no dose get no role.
 */
export function planShape(phases) {
    const roles = phases.map(() => null);
    const dosing = [];
    let t = 0;
    phases.forEach((p, i) => {
        const days = Math.max(0, Number(p.days) || 0);
        const dose = Math.max(0, Number(p.doseGPerDay) || 0);
        if (days > 0 && dose > 0) dosing.push({ index: i, start: t, end: t + days, dose });
        t += days;
    });
    if (!dosing.length) return { shape: 'none', roles, loadEndDay: null, loadDose: 0, holdDose: 0 };
    let highest = dosing[0].dose;
    let step = -1;
    for (let k = 1; k < dosing.length; k++) {
        if (dosing[k].dose < highest - 1e-9) { step = k; break; }
        highest = Math.max(highest, dosing[k].dose);
    }
    const last = dosing[dosing.length - 1];
    if (step < 0) {
        for (const d of dosing) roles[d.index] = 'dosing';
        return { shape: 'steady', roles, loadEndDay: null, loadDose: highest, holdDose: last.dose };
    }
    dosing.forEach((d, k) => { roles[d.index] = k < step ? 'loading' : 'holding'; });
    return { shape: 'load-hold', roles, loadEndDay: dosing[step - 1].end, loadDose: highest, holdDose: last.dose };
}

/**
 * The highest group-average rise any study measured, with the dose it took and
 * the same arm's first and last measurements, for the default target.
 */
export function highestMeasured(observations) {
    let top = null;
    for (const o of observations) if (!top || o.rise > top.rise) top = o;
    if (!top) return null;
    const arm = observations.filter((o) => o.sourceId === top.sourceId && o.arm === top.arm).sort((a, b) => a.day - b.day);
    return { ...top, dose: Math.max(...top.schedule.map((s) => s[2])), first: arm[0], last: arm[arm.length - 1] };
}

/**
 * The earliest group mean at or above a rise, among arms given one steady dose
 * from day 0. Measurements are sparse, so this is when a study first saw it,
 * not when it happened. Ties on day go to the lower dose. Null if none did.
 */
export function earliestMeasuredAtOrAbove(observations, rise) {
    const steady = observations.filter((o) => o.schedule.length === 1 && o.schedule[0][0] === 0 && o.rise >= rise);
    steady.sort((x, y) => x.day - y.day || x.schedule[0][2] - y.schedule[0][2]);
    return steady.length ? { ...steady[0], dose: steady[0].schedule[0][2] } : null;
}

function fmt(value) {
    return Number(value.toFixed(2)).toString();
}
