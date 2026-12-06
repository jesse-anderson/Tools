// Fits the population-driven acidification constants and writes
// js/yogurt_cfu_estimator/yogurt-acid-fit.js.
//
// The model is Luedeking-Piret acid production per species through a milk
// buffering curve; see js/yogurt_cfu_estimator/yogurt-acid-model.js. This
// script drives the tool's own incubation loop with trial constants, so what
// is fitted and what ships cannot diverge.
//
// Calibration targets are the published and digitized incubation pH curves in
// yogurt-fit-data.js. Where a study states its inoculum the fixture uses it:
//
//   Dan et al. 2023 (PMC10004190, methods): S. thermophilus 5e6 CFU/mL in all
//     combinations, with L. bulgaricus at the stated Lb:St ratio.
//   Linares et al. 2016 (PMC5118970, methods): 1e6 cells of each, 1:1.
//
// Ge et al. 2024 is paywalled and Popovic et al. 2020 states 3% v/v of a grown
// culture rather than a count, so both use the tool's standard inoculum and
// are marked inferred. Run with --report to print per-dataset residuals
// without writing the file.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const toolDir = path.join(here, "..", "js", "yogurt_cfu_estimator");
const OUT = path.join(toolDir, "yogurt-acid-fit.js");

const importTool = (name) => import(pathToFileURL(path.join(toolDir, name)).href);
const model = await importTool("yogurt-model.js");
const presets = await importTool("yogurt-presets.js");
const fitData = await importTool("yogurt-fit-data.js");

const CFU_PER_ML_TO_PER_G = 1 / 1.03;
const MILK_G = 1000;

// Stated or inferred inoculum per calibration dataset, CFU/mL of milk.
const INOCULUM = {
    "dan-a1": { st: 5e6, lb: 5e6, stated: true },
    "dan-a2": { st: 5e6, lb: 5e5, stated: true },
    "dan-a3": { st: 5e6, lb: 5e4, stated: true },
    "dan-a4": { st: 5e6, lb: 5e3, stated: true },
    "dan-a5": { st: 5e6, lb: 2.5e3, stated: true },
    "linares-st-coculture": { st: 1e6, lb: 1e6, stated: true },
    "linares-ch1-coculture": { st: 1e6, lb: 1e6, stated: true },
    "ge-19to1-st-plus-lb": { st: 5e6 * (19 / 20), lb: 5e6 * (1 / 20), stated: false }
};

// Dan and Ge sampled only the fermentation itself. Linares followed the same
// cups to 96 hours at 42 C, and those late points are the only data here that
// pin a terminal pH, so they are kept: without them the acid floor is
// unidentifiable and the model walks pH down to the bottom of the scale.
const MAX_FIT_HOUR = 12;
const LONG_RUN_DATASETS = new Set(["linares-st-coculture", "linares-ch1-coculture"]);
const MAX_LONG_RUN_HOUR = 96;

function fixtureFor(dataset) {
    const inoculum = INOCULUM[dataset.id];
    if (!inoculum) return null;
    const stPerG = inoculum.st * CFU_PER_ML_TO_PER_G;
    const lbPerG = inoculum.lb * CFU_PER_ML_TO_PER_G;
    const limit = LONG_RUN_DATASETS.has(dataset.id) ? MAX_LONG_RUN_HOUR : MAX_FIT_HOUR;
    const points = dataset.points.filter((point) => point.timeHr <= limit);
    if (points.length < 3) return null;
    const initialPh = points[0].ph;
    const durationHr = Math.max(...points.map((point) => point.timeHr));
    return { dataset, inoculum, stPerG, lbPerG, points, initialPh, durationHr };
}

// Build the growth configuration the tool would use for this fixture, by
// running its own estimate once and borrowing the pieces. The starter is
// entered as grams of a concentrate so the per-gram inoculum comes out exact.
function seriesFor(fixture, acidFit) {
    const totalPerG = fixture.stPerG + fixture.lbPerG;
    const raw = {
        ...presets.DEFAULT_EXAMPLE,
        milkAmount: MILK_G,
        milkUnit: "g",
        starterAmount: 1,
        starterUnit: "g",
        starterMode: "manualSpecies",
        // 1 g of starter into 1000 g of milk, so CFU/g of starter is the
        // per-gram inoculum times the batch mass.
        starterCfuSt: String(fixture.stPerG * (MILK_G + 1)),
        starterCfuLb: String(fixture.lbPerG * (MILK_G + 1)),
        substrateMode: "standardMilk",
        incubationHours: fixture.durationHr,
        storageDays: 0,
        temperatureC: 42
    };
    const parts = model.buildFixtureParts(raw);
    return model.buildTimeSeries({
        durationHr: fixture.durationHr,
        temperatureC: 42,
        batchMassG: parts.batchMassG,
        starterG: parts.starterG,
        starterCfuBySpecies: parts.starterCfuBySpecies,
        speciesConfig: parts.speciesConfig,
        substrateConfig: parts.substrateConfig,
        phConfig: { ...parts.phConfig, initialPh: fixture.initialPh },
        acidFit
    });
}

function interpolatePh(series, timeHr) {
    if (series.length === 0) return null;
    if (timeHr <= series[0].timeHr) return series[0].modeledPh;
    for (let index = 1; index < series.length; index += 1) {
        if (series[index].timeHr >= timeHr) {
            const a = series[index - 1];
            const b = series[index];
            const span = b.timeHr - a.timeHr;
            if (span <= 0) return b.modeledPh;
            const f = (timeHr - a.timeHr) / span;
            return a.modeledPh + (b.modeledPh - a.modeledPh) * f;
        }
    }
    return series[series.length - 1].modeledPh;
}

const fixtures = fitData.INCUBATION_VALIDATION_DATASETS.map(fixtureFor).filter(Boolean);
if (fixtures.length === 0) throw new Error("no calibration fixtures resolved");

// The buffering peak is not fitted. Milk titrated with acid shows a buffering
// maximum at about pH 5.1, from colloidal calcium phosphate solubilizing out
// of the micelle, with casein's own maximum at 4.6 to 5.2 overlapping it. Only
// the height, width and baseline are fitted, and the width is held inside the
// pH 4.5 to 5.7 window where casein's buffer action is reported to act.
const BUFFERING_PEAK_PH = 5.1;
const BUFFERING_WIDTH_RANGE = [0.2, 0.7];

// Per-cell acidification peaks at 42 C, which Li et al. 2023 identify as the
// optimum for faster acidification. The width is NOT fitted: every calibration
// curve here is at 42 C, so the data cannot see it. It is set so that the
// whole supported 35 to 47 C band ferments in a plausible time while Li's
// reported ordering still holds with margin, and the page's two Li checks test
// that ordering at each batch's own end of fermentation.
const ACID_TEMPERATURE = { optimumC: 42, sigmaC: 5.5, floor: 0.02 };

function acidFitFrom(vector) {
    const [stAlpha, stBeta, lbAlpha, lbBeta, baseline, peak, peakWidthPh, floorPh, softSpanPh, inhibitionExponent] = vector;
    const peakPh = BUFFERING_PEAK_PH;
    return {
        generatedBy: "fit",
        cellUnitCfuPerG: 1e8,
        species: { st: { alpha: stAlpha, beta: stBeta }, lb: { alpha: lbAlpha, beta: lbBeta } },
        buffering: { baseline, peak, peakPh, peakWidthPh },
        inhibition: { floorPh, softStartPh: floorPh + softSpanPh, exponent: inhibitionExponent },
        temperature: { ...ACID_TEMPERATURE }
    };
}

function scoreOf(vector) {
    const [stAlpha, stBeta, lbAlpha, lbBeta, baseline, peak, peakWidthPh, floorPh, softSpanPh, inhibitionExponent] = vector;
    if (stAlpha < 0 || stBeta < 0 || lbAlpha < 0 || lbBeta < 0) return Infinity;
    if (baseline <= 0.002 || peak <= 0) return Infinity;
    if (peakWidthPh < BUFFERING_WIDTH_RANGE[0] || peakWidthPh > BUFFERING_WIDTH_RANGE[1]) return Infinity;
    if (floorPh < 3.3 || floorPh > 4.3) return Infinity;
    if (softSpanPh < 0.2 || softSpanPh > 2.0) return Infinity;
    if (inhibitionExponent < 0.3 || inhibitionExponent > 4) return Infinity;
    const acidFit = acidFitFrom(vector);
    let sum = 0;
    let count = 0;
    for (const fixture of fixtures) {
        let series;
        try {
            series = seriesFor(fixture, acidFit);
        } catch {
            return Infinity;
        }
        for (const point of fixture.points) {
            const predicted = interpolatePh(series, point.timeHr);
            if (!Number.isFinite(predicted)) return Infinity;
            sum += (predicted - point.ph) ** 2;
            count += 1;
        }
    }
    return count === 0 ? Infinity : sum / count;
}

function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const random = mulberry32(20261205);
const RANGES = [
    [0.05, 14],   // st alpha, acid units per 1e8 cells formed
    [0.0, 6],     // st beta, acid units per 1e8 cells per hour
    [0.05, 14],   // lb alpha
    [0.0, 6],     // lb beta
    [0.005, 0.35], // buffering baseline
    [0.05, 3.0],   // buffering peak height at pH 5.1
    BUFFERING_WIDTH_RANGE,
    [3.4, 4.2],    // acid production floor pH
    [0.3, 1.8],    // span from the floor to where inhibition starts
    [0.4, 3.0]     // inhibition exponent
];

let best = null;
// Fixed so the fit is reproducible and --check can verify the file on disk.
// The RNG is seeded, so this count plus that seed determine the result.
const SEARCH = Number(process.env.YOGURT_FIT_SEARCH || 4000);
for (let trial = 0; trial < SEARCH; trial += 1) {
    const vector = RANGES.map(([lo, hi]) => lo + random() * (hi - lo));
    const score = scoreOf(vector);
    if (score < (best?.score ?? Infinity)) best = { score, vector };
}
if (!best) throw new Error("random search found nothing finite");
process.stderr.write(`random search rmse ${Math.sqrt(best.score).toFixed(4)}\n`);

// Coordinate descent with shrinking steps.
let current = best.vector.slice();
let currentScore = best.score;
let steps = RANGES.map(([lo, hi]) => (hi - lo) / 12);
for (let round = 0; round < 400; round += 1) {
    let improved = false;
    for (let index = 0; index < current.length; index += 1) {
        for (const sign of [1, -1]) {
            const trial = current.slice();
            trial[index] += sign * steps[index];
            const score = scoreOf(trial);
            if (score < currentScore) {
                current = trial;
                currentScore = score;
                improved = true;
            }
        }
    }
    if (!improved) {
        steps = steps.map((step) => step * 0.55);
        if (Math.max(...steps) < 1e-7) break;
    }
}

const rmse = Math.sqrt(currentScore);
const fitted = acidFitFrom(current);
let pointCount = 0;
const perDataset = fixtures.map((fixture) => {
    const series = seriesFor(fixture, fitted);
    let sum = 0;
    let maxAbs = 0;
    for (const point of fixture.points) {
        const predicted = interpolatePh(series, point.timeHr);
        const error = predicted - point.ph;
        sum += error * error;
        maxAbs = Math.max(maxAbs, Math.abs(error));
        pointCount += 1;
    }
    return {
        id: fixture.dataset.id,
        source: fixture.dataset.source,
        stated: fixture.inoculum.stated,
        rmse: Math.sqrt(sum / fixture.points.length),
        maxAbsoluteError: maxAbs,
        pointCount: fixture.points.length
    };
});

process.stderr.write(`refined pooled rmse ${rmse.toFixed(4)} pH over ${pointCount} points\n`);
for (const row of perDataset) {
    process.stderr.write(
        `  ${row.id.padEnd(24)} rmse ${row.rmse.toFixed(3)}  max ${row.maxAbsoluteError.toFixed(3)}  n=${row.pointCount}${row.stated ? "" : "  (inoculum inferred)"}\n`
    );
}

if (process.argv.includes("--report")) {
    process.stderr.write("--report given, file not written\n");
    process.exit(0);
}

const datasetCount = new Set(perDataset.map((row) => row.source)).size;
const body = `// GENERATED by scripts/build-yogurt-acid-fit.mjs. Do not edit by hand.
//
// Population-driven acidification constants. alpha is acid units per
// ${fitted.cellUnitCfuPerG.toExponential(0)} cells formed, beta is acid units per
// ${fitted.cellUnitCfuPerG.toExponential(0)} cells per hour, both per species. One acid unit is one
// pH unit of buffering capacity as defined by the buffering block, so the
// numbers are only meaningful together.
//
// The buffering peak is held at pH ${BUFFERING_PEAK_PH}, which is where milk titrated with
// acid shows its buffering maximum (colloidal calcium phosphate solubilizing,
// with casein's own maximum overlapping it). Its height, width and the
// baseline are fitted; the peak position is not.
//
// Fitted against the incubation pH curves in yogurt-fit-data.js, using each
// study's stated inoculum where it gives one. Pooled RMSE
// ${rmse.toFixed(3)} pH over ${pointCount} points from ${datasetCount} sources.
export const ACID_FIT = Object.freeze({
    generatedBy: "scripts/build-yogurt-acid-fit.mjs",
    cellUnitCfuPerG: ${fitted.cellUnitCfuPerG},
    species: Object.freeze({
        st: Object.freeze({ alpha: ${fitted.species.st.alpha}, beta: ${fitted.species.st.beta} }),
        lb: Object.freeze({ alpha: ${fitted.species.lb.alpha}, beta: ${fitted.species.lb.beta} })
    }),
    buffering: Object.freeze({
        baseline: ${fitted.buffering.baseline},
        peak: ${fitted.buffering.peak},
        peakPh: ${fitted.buffering.peakPh},
        peakWidthPh: ${fitted.buffering.peakWidthPh}
    }),
    inhibition: Object.freeze({
        floorPh: ${fitted.inhibition.floorPh},
        softStartPh: ${fitted.inhibition.softStartPh},
        exponent: ${fitted.inhibition.exponent}
    }),
    temperature: Object.freeze({
        optimumC: ${fitted.temperature.optimumC},
        sigmaC: ${fitted.temperature.sigmaC},
        floor: ${fitted.temperature.floor}
    }),
    fit: Object.freeze({
        rmse: ${rmse},
        pointCount: ${pointCount},
        datasetCount: ${datasetCount},
        perDataset: Object.freeze([
${perDataset.map((row) => `            Object.freeze({ id: ${JSON.stringify(row.id)}, source: ${JSON.stringify(row.source)}, inoculumStated: ${row.stated}, rmse: ${row.rmse}, maxAbsoluteError: ${row.maxAbsoluteError}, pointCount: ${row.pointCount} })`).join(",\n")}
        ])
    })
});
`;

const existing = (() => {
    try { return readFileSync(OUT, "utf8"); } catch { return null; }
})();
if (process.argv.includes("--check")) {
    if (existing !== body) {
        process.stderr.write("yogurt-acid-fit.js is stale; run scripts/build-yogurt-acid-fit.mjs\n");
        process.exit(1);
    }
    process.stderr.write("yogurt-acid-fit.js is current\n");
    process.exit(0);
}
writeFileSync(OUT, body);
process.stderr.write(`wrote ${OUT}\n`);
