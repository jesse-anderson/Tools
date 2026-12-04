// Seeded band over the per-paper fits. Draws are spread evenly over every
// pairing of a washout paper with a loading paper, so each pairing has exactly
// equal weight. A draw samples the half-life, refits the loading paper's slope
// at it, and keeps both papers as tags so each edge can name them.

import { createSeededRandom } from '../supplement_common/seeded-random.js';
import {
    buildSchedule, unitCurve, fitSlope, kdFromHalfLife, sampleHalfLife, responseFactor,
    responseCv, percentileSorted, carnosineGrams, triangular, maintenanceDose
} from './beta-alanine-engine.js';

// Rounded up to a whole number of draws per pairing.
export const DEFAULT_DRAWS = 2000;
export const DEFAULT_SEED = 20261114;
// An edge is the draws within this share of all draws either side of its percentile.
export const EDGE_WINDOW = 0.025;
// Papers making up less than this share of an edge are not named.
export const NAME_SHARE_MIN = 0.2;

/** Fit points grouped by paper, role fit only. */
export function loadingPapers(observations) {
    const byPaper = new Map();
    for (const o of observations) {
        if (o.role !== 'fit') continue;
        if (!byPaper.has(o.sourceId)) byPaper.set(o.sourceId, []);
        byPaper.get(o.sourceId).push({ schedule: o.schedule, day: o.day, rise: o.rise });
    }
    return [...byPaper.entries()].map(([sourceId, points]) => ({ sourceId, points }));
}

// Rezende 2020's protocol, where the 6.6 response SD was measured.
export const RESPONSE_PROTOCOL = Object.freeze({ doseGPerDay: 6.4, days: 28 });
const cvCache = new WeakMap();

/**
 * The paper-only band's mean and SD on Rezende's protocol at day 28, and the
 * person factor CV that tops that spread up to Rezende's 6.6. Cached per data set.
 */
export function personCv(loading, washouts, key = loading) {
    let byWashouts = cvCache.get(key);
    if (!byWashouts) cvCache.set(key, (byWashouts = new WeakMap()));
    if (byWashouts.has(washouts)) return byWashouts.get(washouts);
    const day = RESPONSE_PROTOCOL.days;
    const b = runBand({ phases: [RESPONSE_PROTOCOL], washoutDays: 0, loadingPapers: loading, washouts, seed: DEFAULT_SEED });
    let sum = 0;
    for (let i = 0; i < b.draws; i++) sum += drawValue(b, i, day);
    const mean = sum / b.draws;
    let ss = 0;
    for (let i = 0; i < b.draws; i++) ss += (drawValue(b, i, day) - mean) ** 2;
    const sd = Math.sqrt(ss / (b.draws - 1));
    const result = { mean, sd, cv: responseCv(mean, sd) };
    byWashouts.set(washouts, result);
    return result;
}

/**
 * Run the band. options: phases, washoutDays, observations, washouts,
 * draws, seed, individual (bool), responseCv (overrides the computed one), muscle { centerKg, uncertainty }, wetToDry,
 * target (mmol/kg dm rise for days-to-target), normalVariation (mmol/kg dm),
 * percentiles (default true; false skips the per-day band, for summary-only use).
 */
export function runBand(options) {
    const loading = options.loadingPapers || loadingPapers(options.observations);
    const washouts = options.washouts;
    const pairs = [];
    for (const w of washouts) for (const l of loading) pairs.push([w, l]);
    const perPair = Math.ceil(Math.max(50, Math.floor(options.draws || DEFAULT_DRAWS)) / pairs.length);
    const draws = perPair * pairs.length;
    // One stream per layer, so switching a layer on or off leaves the others' draws alone.
    const seed = options.seed ?? DEFAULT_SEED;
    const rngHalfLife = createSeededRandom(seed);
    const rngFactor = createSeededRandom((seed ^ 0x9e3779b9) >>> 0);
    const rngMuscle = createSeededRandom((seed ^ 0x85ebca6b) >>> 0);
    const { schedule, supplementDays, stopDay: lastDose } = buildSchedule(options.phases);
    const lastDay = Math.max(1, Math.round(supplementDays + Math.max(0, options.washoutDays || 0)));
    const cv = options.individual ? (options.responseCv ?? personCv(loading, washouts, options.loadingPapers || options.observations).cv) : 0;
    const values = new Float64Array(draws * (lastDay + 1));
    const tags = [];
    // The last dose, so a rest at the end of the protocol counts as washout.
    const stopDay = Math.round(lastDose);

    for (let i = 0; i < draws; i++) {
        const [w, l] = pairs[i % pairs.length];
        const halfLife = sampleHalfLife(w, rngHalfLife);
        const kd = kdFromHalfLife(halfLife);
        const slope = fitSlope(l.points, kd);
        const factor = cv > 0 ? responseFactor(cv, rngFactor) : 1;
        const muscleKg = options.muscle
            ? triangular(rngMuscle, options.muscle.centerKg * (1 - options.muscle.uncertainty), options.muscle.centerKg, options.muscle.centerKg * (1 + options.muscle.uncertainty))
            : 0;
        const curve = unitCurve(schedule, kd, lastDay);
        const scale = slope * factor;
        const row = i * (lastDay + 1);
        for (let d = 0; d <= lastDay; d++) values[row + d] = curve[d] * scale;
        tags.push({ washout: w.sourceId, loading: l.sourceId, halfLife, slope, factor, muscleKg });
    }

    const p10 = new Float64Array(lastDay + 1);
    const p50 = new Float64Array(lastDay + 1);
    const p90 = new Float64Array(lastDay + 1);
    const column = new Float64Array(draws);
    // The per-day band is most of the cost; the summary reads the draws themselves.
    for (let d = 0; d <= (options.percentiles === false ? -1 : lastDay); d++) {
        for (let i = 0; i < draws; i++) column[i] = values[i * (lastDay + 1) + d];
        const sorted = Float64Array.from(column).sort();
        p10[d] = percentileSorted(sorted, 0.1);
        p50[d] = percentileSorted(sorted, 0.5);
        p90[d] = percentileSorted(sorted, 0.9);
    }

    // The dose of the last dosing segment, which sets where the curve would level off.
    const finalDose = schedule.length ? schedule[schedule.length - 1][2] : 0;
    const band = { draws, lastDay, stopDay, supplementDays, finalDose, values, tags, p10, p50, p90, individual: Boolean(options.individual), responseCv: cv };
    band.summary = summarize(band, options);
    return band;
}

/** Value of one draw on one day. */
export function drawValue(band, i, day) {
    return band.values[i * (band.lastDay + 1) + day];
}

function summarize(band, options) {
    const { draws, stopDay, lastDay } = band;
    const target = options.target > 0 ? options.target : null;
    const normal = options.normalVariation > 0 ? options.normalVariation : 0;
    const atStop = [];
    const toTarget = [];
    const toNormal = [];
    const grams = [];
    const maintain = [];
    const levelOff = [];
    let neverTarget = 0;
    let neverNormal = 0;
    for (let i = 0; i < draws; i++) {
        const stopValue = drawValue(band, i, stopDay);
        atStop.push(stopValue);
        const tag = band.tags[i];
        maintain.push(maintenanceDose(stopValue, tag.slope * tag.factor, kdFromHalfLife(tag.halfLife)));
        // Steady state of the last dose taken for good: slope x D / kd.
        if (band.finalDose > 0) levelOff.push((tag.slope * tag.factor * band.finalDose) / kdFromHalfLife(tag.halfLife));
        if (target !== null) {
            let hit = -1;
            for (let d = 0; d <= stopDay; d++) if (drawValue(band, i, d) >= target) { hit = d; break; }
            if (hit >= 0) toTarget.push(hit); else { toTarget.push(Infinity); neverTarget++; }
        }
        let back = -1;
        for (let d = stopDay; d <= lastDay; d++) if (drawValue(band, i, d) < normal) { back = d - stopDay; break; }
        if (back >= 0) toNormal.push(back); else { toNormal.push(Infinity); neverNormal++; }
        if (options.muscle && options.wetToDry) grams.push(carnosineGrams(stopValue, band.tags[i].muscleKg, options.wetToDry));
    }
    const range = (arr) => {
        if (!arr.length) return null;
        const s = Float64Array.from(arr).sort();
        return { p10: percentileSorted(s, 0.1), p50: percentileSorted(s, 0.5), p90: percentileSorted(s, 0.9) };
    };
    // Every draw ranks, a miss after any day, so a percentile among the misses is null, not an early day.
    const reachRange = (arr) => {
        const s = Float64Array.from(arr).sort();
        const at = (p) => { const v = percentileSorted(s, p); return Number.isFinite(v) ? v : null; };
        return { p10: at(0.1), p50: at(0.5), p90: at(0.9) };
    };
    return {
        riseAtStop: range(atStop),
        daysToTarget: target !== null ? reachRange(toTarget) : null,
        targetReachedShare: target !== null ? (draws - neverTarget) / draws : null,
        daysToNormal: reachRange(toNormal),
        normalReachedShare: (draws - neverNormal) / draws,
        gramsGainAtStop: range(grams),
        maintenanceAtStop: range(maintain),
        levelOff: range(levelOff)
    };
}

function rangeOf(arr) {
    const s = Float64Array.from(arr).sort();
    return { p10: percentileSorted(s, 0.1), p50: percentileSorted(s, 0.5), p90: percentileSorted(s, 0.9) };
}

/** Daily dose that holds each draw's rise on `day`, as a 10th / middle / 90th range. */
export function maintenanceAt(band, day) {
    const d = Math.max(0, Math.min(band.lastDay, Math.round(day)));
    const out = [];
    for (let i = 0; i < band.draws; i++) {
        const tag = band.tags[i];
        out.push(maintenanceDose(drawValue(band, i, d), tag.slope * tag.factor, kdFromHalfLife(tag.halfLife)));
    }
    return rangeOf(out);
}

/**
 * Share of each draw's rise on `fromDay` still there on `toDay`. Slope and the
 * person factor cancel, so the spread comes from the washout studies alone.
 */
export function retainedShare(band, fromDay, toDay) {
    const a = Math.max(0, Math.min(band.lastDay, Math.round(fromDay)));
    const b = Math.max(0, Math.min(band.lastDay, Math.round(toDay)));
    const out = [];
    for (let i = 0; i < band.draws; i++) {
        const from = drawValue(band, i, a);
        if (from > 0) out.push(drawValue(band, i, b) / from);
    }
    return out.length ? rangeOf(out) : null;
}

/**
 * What makes an edge on a day: the draws ranked within EDGE_WINDOW of the
 * percentile, as shares by washout paper and by loading paper.
 */
export function attributeEdge(band, day, percentile) {
    const d = Math.max(0, Math.min(band.lastDay, Math.round(day)));
    const order = Array.from({ length: band.draws }, (_, i) => i)
        .sort((a, b) => drawValue(band, a, d) - drawValue(band, b, d));
    const from = Math.max(0, Math.floor((percentile - EDGE_WINDOW) * (band.draws - 1)));
    const to = Math.min(band.draws - 1, Math.ceil((percentile + EDGE_WINDOW) * (band.draws - 1)));
    const picked = order.slice(from, to + 1);
    const share = (key) => {
        const counts = new Map();
        for (const i of picked) counts.set(band.tags[i][key], (counts.get(band.tags[i][key]) || 0) + 1);
        return [...counts.entries()]
            .map(([sourceId, n]) => ({ sourceId, share: n / picked.length }))
            .sort((a, b) => b.share - a.share);
    };
    const washout = share('washout');
    const loading = share('loading');
    let factor = null;
    if (band.individual) {
        const f = picked.map((i) => band.tags[i].factor).sort((a, b) => a - b);
        factor = f[Math.floor(f.length / 2)];
    }
    return {
        day: d,
        percentile,
        count: picked.length,
        washout,
        loading,
        named: {
            washout: washout.filter((s) => s.share >= NAME_SHARE_MIN),
            loading: loading.filter((s) => s.share >= NAME_SHARE_MIN)
        },
        medianResponseFactor: factor
    };
}

/** Median curve of the draws using one paper (either role), for the legend lines. */
export function paperMedian(band, key, sourceId) {
    const members = [];
    for (let i = 0; i < band.draws; i++) if (band.tags[i][key] === sourceId) members.push(i);
    if (!members.length) return null;
    const out = new Float64Array(band.lastDay + 1);
    const column = new Float64Array(members.length);
    for (let d = 0; d <= band.lastDay; d++) {
        members.forEach((i, k) => { column[k] = drawValue(band, i, d) / band.tags[i].factor; });
        out[d] = percentileSorted(Float64Array.from(column).sort(), 0.5);
    }
    return out;
}

/**
 * Daily dose, taken every day from day 0, that gives a rise of `goal` by day
 * `days`. The rise is proportional to dose, so each draw's dose is the goal over
 * its rise at 1 g/day. The 10th percentile of dose matches the 90th of rise.
 */
export function doseForGoal({ goal, days, observations, loadingPapers: loading, washouts, seed, individual }) {
    const d = Math.max(1, Math.round(days));
    if (!(goal > 0)) return null;
    const band = runBand({ phases: [{ doseGPerDay: 1, days: d }], washoutDays: 0, observations, loadingPapers: loading, washouts, seed, individual });
    const doses = new Float64Array(band.draws);
    for (let i = 0; i < band.draws; i++) doses[i] = goal / drawValue(band, i, d);
    doses.sort();
    return { days: d, p10: percentileSorted(doses, 0.1), p50: percentileSorted(doses, 0.5), p90: percentileSorted(doses, 0.9) };
}

// The steady doses compared in the routes panel: the three studied steady doses.
export const ROUTE_DOSES = Object.freeze([1.6, 3.2, 6.4]);
// How far the routes panel looks, a year of daily dosing.
export const ROUTE_HORIZON_DAYS = 364;

/**
 * Steady daily doses taken from day 0 until a target rise: days to reach it per
 * draw (null among the misses, as in the summary), and the dose that then holds
 * the target, kd x target / (slope x factor) per draw. Unlike the hold at a
 * reached level, this depends on the slope: a strong responder needs less.
 */
export function routesToTarget({ target, doses = ROUTE_DOSES, horizonDays = ROUTE_HORIZON_DAYS, loadingPapers: loading, washouts, seed, individual }) {
    if (!(target > 0)) return null;
    const routes = doses.map((dose) => {
        const band = runBand({ phases: [{ doseGPerDay: dose, days: horizonDays }], washoutDays: 0, loadingPapers: loading, washouts, seed, individual, target, percentiles: false });
        return { dose, days: band.summary.daysToTarget, share: band.summary.targetReachedShare, levelOff: band.summary.levelOff, band };
    });
    const tags = routes[0].band.tags;
    const hold = tags.map((t) => maintenanceDose(target, t.slope * t.factor, kdFromHalfLife(t.halfLife)));
    for (const r of routes) delete r.band;
    return { target, horizonDays, routes, hold: rangeOf(hold) };
}
