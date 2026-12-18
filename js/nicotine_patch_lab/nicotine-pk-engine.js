// Pure multi-study pharmacokinetic engine for the Nicotine Patch PK Lab.
// Supports Olsson Gisleskog et al. (2021, Clin Pharmacokinet 60:541-561, PMC8016787)
// for 1-16 h wear and Linakis et al. (2017, Br J Clin Pharmacol 83:2709-2717) for 4 h
// matrix-patch wear, plus parent-metabolite cotinine kinetics (Linakis 2017 Table 2;
// Benowitz & Jacob 1994; Hukkanen et al. 2005). No DOM access and no imports.

// --- Linakis et al. (2017) Table 2 & Methods constants ---
export const WEIBULL_ALPHA = 3.72; // h, Weibull scale
export const WEIBULL_BETA = 1.53; // Weibull shape
export const V2_REF_L = 104; // L, apparent nicotine volume at the reference weight
export const WEIGHT_EXPONENT = 1.42; // exponent on (weight / reference weight), applied to V2 only
export const CL2_REF_L_PER_H = 90.4; // L/h, apparent nicotine clearance
export const REFERENCE_WEIGHT_KG = 76.0; // kg, population mean weight of the source study
export const BIOAVAILABILITY = 0.768; // transdermal bioavailability used by the source
export const HIGUCHI_REFERENCE_H = 24; // h, the patch's nominal wear period
export const ASSAY_LOQ_NG_PER_ML = 2.5; // ng/mL, lower limit of the source study's nicotine assay
export const LINAKIS_COT_V3_L = 112; // L, apparent cotinine volume (V_cot / fm, Linakis 2017 Table 2)
export const LINAKIS_COT_CL3_L_PER_H = 4.07; // L/h, apparent cotinine clearance (CL_cot / fm, Linakis 2017 Table 2)

// Multipliers on Linakis CL2 spanning one between-subject SD from 52 %CV: exp(+-sqrt(ln(1 + 0.52^2))).
export const CLEARANCE_MULTIPLIERS = Object.freeze({
    slower: 0.613,
    typical: 1.000,
    faster: 1.631
});

// --- Olsson Gisleskog et al. (2021) PMC8016787 Tables 3 & 6 constants ---
export const OG_CL_REF_L_PER_H = 67.4; // L/h, systemic nicotine clearance at 70 kg (Table 3)
export const OG_V1_REF_L = 117; // L, central volume at 70 kg (Table 3)
export const OG_Q2_REF_L_PER_H = 38.6; // L/h, intercompartmental clearance 2 at 70 kg (Table 3)
export const OG_V2_REF_L = 130; // L, peripheral volume 2 at 70 kg (Table 3)
export const OG_Q3_REF_L_PER_H = 216; // L/h, intercompartmental clearance 3 at 70 kg (Table 3)
export const OG_V3_REF_L = 53.4; // L, peripheral volume 3 at 70 kg (Table 3)
export const OG_REFERENCE_WEIGHT_KG = 70.0; // kg, allometric reference weight
export const OG_ALLOMETRIC_FLOW_EXP = 0.75; // allometric exponent on CL, Q2, Q3
export const OG_ALLOMETRIC_VOL_EXP = 1.0; // allometric exponent on V1, V2, V3
export const OG_BIOAVAILABILITY = 0.758; // absolute transdermal bioavailability (75.8%, Table 6)
export const OG_FR1_NICORETTE = 0.400; // first-order release fraction for Nicorette 16 h patch (Table 6)
export const OG_FR1_INVISIPATCH = 0.719; // first-order release fraction for Nicorette Invisipatch 16 h (Table 6)
export const OG_K_REL = 0.15; // 1/h, first-order patch release rate constant (Table 6 reports 0.146)
// Table 6 estimates the first-order release duration as Frdur1, a fraction of the shortest
// 16 h application. The two patches differ: Nicorette runs 0 to 7.1 h with no lag, while
// Invisipatch starts after a 0.53 h lag and runs until 15 h (Sect. 3.5).
export const OG_LAG1_NICORETTE_H = 0; // h, no first-order lag for the Nicorette patch
export const OG_LAG1_INVISIPATCH_H = 0.53; // h, first-order release lag for Invisipatch (Table 6 Lag time1)
export const OG_FRDUR1_NICORETTE = 0.445; // fraction of 16 h, Nicorette first-order duration (Table 6)
export const OG_FRDUR1_INVISIPATCH = 0.962; // fraction of 16 h, Invisipatch first-order duration (Table 6)
export const OG_T_FO_END_NICORETTE_H = 7.1; // h, end of Nicorette first-order release (Frdur1 x 16 h)
export const OG_T_FO_END_INVISIPATCH_H = 15.0; // h, end of Invisipatch first-order release (Sect. 3.5)
export const OG_T_FO_END_H = OG_T_FO_END_NICORETTE_H; // retained name, Nicorette window
export const OG_T_ZO_START_H = 4.1; // h, start of zero-order patch release pathway (Table 6)
export const OG_NOMINAL_WEAR_H = 16.0; // h, standard wear duration of the 16 h patches
export const OG_K_TR = 3.6; // 1/h, skin transit rate constant across 3 transit compartments (MTT = 1.11 h)

// Multipliers on Olsson Gisleskog CL spanning one between-subject SD from 27.0 %CV: exp(+-sqrt(ln(1 + 0.27^2))).
export const OG_CLEARANCE_MULTIPLIERS = Object.freeze({
    slower: 0.767,
    typical: 1.000,
    faster: 1.304
});

// --- Cotinine disposition constants (Benowitz & Jacob 1994; Hukkanen et al. 2005) ---
export const MW_NICOTINE = 162.23; // g/mol, molecular weight of nicotine (C10H14N2)
export const MW_COTININE = 176.22; // g/mol, molecular weight of cotinine (C10H12N2O)
export const COTININE_MW_RATIO = MW_COTININE / MW_NICOTINE; // mass conversion factor from nicotine to cotinine
export const BENOWITZ_FM_COTININE = 0.72; // mean fractional conversion of nicotine to cotinine (Benowitz & Jacob 1994)
export const HUKKANEN_CL_COT_REF_L_PER_H = 2.70; // L/h, cotinine systemic clearance (45 mL/min at 70 kg, Hukkanen 2005)
export const HUKKANEN_V_COT_L_PER_KG = 0.8; // L/kg, cotinine volume of distribution (Hukkanen 2005)

// Per-patch first-order release windows. The two 16 h patches do not share one:
// Invisipatch releases more of its dose this way (72% vs 40%) but spreads it over
// 0.53 to 15 h rather than 0 to 7.1 h, which is why it absorbs slightly later.
export const OG_RELEASE_NICORETTE = Object.freeze({
    fr1: OG_FR1_NICORETTE,
    foLagHours: OG_LAG1_NICORETTE_H,
    foEndHours: OG_T_FO_END_NICORETTE_H
});
export const OG_RELEASE_INVISIPATCH = Object.freeze({
    fr1: OG_FR1_INVISIPATCH,
    foLagHours: OG_LAG1_INVISIPATCH_H,
    foEndHours: OG_T_FO_END_INVISIPATCH_H
});

export const STEP_HOURS = 0.05; // h, fixed RK4 grid step
export const SIM_DURATION_HOURS = 36; // h, simulation horizon
export const MAX_WEAR_HOURS = 16; // h, upper bound of wear duration search range
export const BISECTION_TOLERANCE_HOURS = 0.01; // h, convergence tolerance for latestRemovalHours

export const MODELS = Object.freeze({
    olsson2021_nicorette: Object.freeze({
        id: 'olsson2021_nicorette',
        shortName: 'Olsson Gisleskog 2021',
        label: 'Olsson Gisleskog 2021: 16 h Nicorette patch',
        citation: 'Olsson Gisleskog et al., Clin Pharmacokinet 2021 (PMC8016787), Tables 3 & 6 (Fr1 = 40.0%)',
        fittedWearHours: 16,
        extrapolationWarnHours: null,
        clearanceCvPct: 27,
        clearanceMultipliers: OG_CLEARANCE_MULTIPLIERS
    }),
    olsson2021_invisipatch: Object.freeze({
        id: 'olsson2021_invisipatch',
        shortName: 'Olsson Gisleskog 2021',
        label: 'Olsson Gisleskog 2021: 16 h Invisipatch',
        citation: 'Olsson Gisleskog et al., Clin Pharmacokinet 2021 (PMC8016787), Tables 3 & 6 (Fr1 = 71.9%)',
        fittedWearHours: 16,
        extrapolationWarnHours: null,
        clearanceCvPct: 27,
        clearanceMultipliers: OG_CLEARANCE_MULTIPLIERS
    }),
    linakis2017: Object.freeze({
        id: 'linakis2017',
        shortName: 'Linakis 2017',
        label: 'Linakis 2017: 4 h matrix patch',
        citation: 'Linakis et al., Br J Clin Pharmacol 2017 (10.1111/bcp.13393), Table 2 (4 h wear)',
        fittedWearHours: 4,
        extrapolationWarnHours: 8,
        clearanceCvPct: 52,
        clearanceMultipliers: CLEARANCE_MULTIPLIERS
    })
});

const GRID_EPS = 1e-9;

// Higuchi root-time release over the nominal 24 h wear period (Linakis 2017), in mg.
export function releasedMg(patchMg, hours) {
    const p = Number(patchMg);
    const h = Number(hours);
    if (!(p > 0) || !(h > 0)) return 0;
    return p * Math.sqrt(h / HIGUCHI_REFERENCE_H);
}

// Bioavailable dose entering the skin depot for a given wear duration (Linakis 2017), in mg.
export function bioavailableDoseMg(patchMg, hours) {
    return releasedMg(patchMg, hours) * BIOAVAILABILITY;
}

// Weibull absorption rate out of the skin depot at time t since application (Linakis 2017), in mg/h.
export function weibullRate(timeHours, doseMg) {
    // At t = 0, (t / alpha)^(beta - 1) is 0 for beta > 1; define explicitly.
    if (!(timeHours > 0) || !(doseMg > 0)) return 0;
    const scaled = timeHours / WEIBULL_ALPHA;
    return doseMg * (WEIBULL_BETA / WEIBULL_ALPHA) * Math.pow(scaled, WEIBULL_BETA - 1) * Math.exp(-Math.pow(scaled, WEIBULL_BETA));
}

// Elapsed hours between two 24-hour clock times, wrapping midnight; equal times return 24.
export function hoursBetweenClockTimes(fromHour, toHour) {
    const diff = (((Number(toHour) - Number(fromHour)) % 24) + 24) % 24;
    return diff === 0 ? 24 : diff;
}

// Build the fixed 0.05 h time grid over 0 to 36 h with exact nodes at required event times.
function buildTimeGrid(eventTimes) {
    const sortedEvents = eventTimes
        .filter((t) => Number.isFinite(t) && t > GRID_EPS && t < SIM_DURATION_HOURS - GRID_EPS)
        .sort((a, b) => a - b);

    const times = [0];
    const stepCount = Math.round(SIM_DURATION_HOURS / STEP_HOURS);
    let evIdx = 0;

    for (let i = 1; i <= stepCount; i++) {
        const t = Number((i * STEP_HOURS).toFixed(10));
        while (evIdx < sortedEvents.length && sortedEvents[evIdx] < t - GRID_EPS) {
            const ev = sortedEvents[evIdx];
            if (ev > times[times.length - 1] + GRID_EPS) {
                times.push(ev);
            }
            evIdx++;
        }
        times.push(t);
    }

    for (const ev of eventTimes) {
        if (ev >= 0 && ev <= SIM_DURATION_HOURS) {
            const hasNode = times.some((t) => Math.abs(t - ev) <= GRID_EPS);
            if (!hasNode) {
                throw new Error(`Solver grid missed exact event node at ${ev} h`);
            }
        }
    }

    return times;
}

// Linearly interpolate any numeric series property at a target time on the solved grid.
function valueAtTime(points, targetTime, field) {
    if (targetTime <= 0) return points[0][field];
    const last = points[points.length - 1];
    if (targetTime >= last.timeHours) return last[field];

    for (let i = 1; i < points.length; i++) {
        const curr = points[i];
        if (curr.timeHours >= targetTime - GRID_EPS) {
            if (Math.abs(curr.timeHours - targetTime) <= GRID_EPS) {
                return curr[field];
            }
            const prev = points[i - 1];
            const frac = (targetTime - prev.timeHours) / (curr.timeHours - prev.timeHours);
            return prev[field] + frac * (curr[field] - prev[field]);
        }
    }
    return last[field];
}

// Extract peak, LOQ crossing, and bedtime metrics from a solved point array.
function summarizeTrajectory(points, applyHour, bedtimeHour, released, doseMg, depotAtRemovalMg) {
    let peakIdx = 0;
    let cotininePeakNgPerMl = 0;
    for (let i = 0; i < points.length; i++) {
        if (points[i].concNgPerMl > points[peakIdx].concNgPerMl) {
            peakIdx = i;
        }
        if (points[i].cotinineNgPerMl > cotininePeakNgPerMl) {
            cotininePeakNgPerMl = points[i].cotinineNgPerMl;
        }
    }

    let peakNgPerMl = points[peakIdx].concNgPerMl;
    let timeToPeakHours = points[peakIdx].timeHours;
    if (peakIdx > 0 && peakIdx < points.length - 1) {
        const a = points[peakIdx - 1];
        const b = points[peakIdx];
        const c = points[peakIdx + 1];
        const dtLeft = b.timeHours - a.timeHours;
        const dtRight = c.timeHours - b.timeHours;
        if (Math.abs(dtLeft - dtRight) <= GRID_EPS) {
            const denom = a.concNgPerMl - 2 * b.concNgPerMl + c.concNgPerMl;
            if (denom < 0) {
                const delta = (0.5 * (a.concNgPerMl - c.concNgPerMl)) / denom;
                timeToPeakHours = b.timeHours + delta * dtLeft;
                peakNgPerMl = b.concNgPerMl - 0.25 * (a.concNgPerMl - c.concNgPerMl) * delta;
            }
        }
    }

    const bedtimeOffsetHours = hoursBetweenClockTimes(applyHour, bedtimeHour);
    const bedtimeNgPerMl = valueAtTime(points, bedtimeOffsetHours, 'concNgPerMl');
    const cotinineBedtimeNgPerMl = valueAtTime(points, bedtimeOffsetHours, 'cotinineNgPerMl');

    let hoursToBelowLoq = null;
    if (points[peakIdx].concNgPerMl > ASSAY_LOQ_NG_PER_ML) {
        for (let i = peakIdx + 1; i < points.length; i++) {
            const curr = points[i];
            if (curr.concNgPerMl <= ASSAY_LOQ_NG_PER_ML) {
                const prev = points[i - 1];
                const span = prev.concNgPerMl - curr.concNgPerMl;
                if (span > 0) {
                    const frac = (prev.concNgPerMl - ASSAY_LOQ_NG_PER_ML) / span;
                    hoursToBelowLoq = prev.timeHours + frac * (curr.timeHours - prev.timeHours);
                } else {
                    hoursToBelowLoq = curr.timeHours;
                }
                break;
            }
        }
    }

    return {
        points,
        bedtimeOffsetHours,
        metrics: {
            peakNgPerMl,
            timeToPeakHours,
            releasedMg: released,
            doseMg,
            depotAtRemovalMg,
            bedtimeNgPerMl,
            hoursToBelowLoq,
            latestRemovalClockHour: null,
            cotininePeakNgPerMl,
            cotinineBedtimeNgPerMl
        }
    };
}

// Integrate Linakis et al. (2017) Higuchi + Weibull nicotine and apparent cotinine ODEs.
function solveLinakisTrajectory(params) {
    const patchMg = Number(params.patchMg);
    const wearHours = Math.max(0, Number(params.wearHours));
    const weightKg = Number(params.weightKg);
    const clearanceMultiplier = Number(params.clearanceMultiplier);
    const applyHour = Number(params.applyHour ?? 0);
    const bedtimeHour = Number(params.bedtimeHour ?? 0);

    const v2 = V2_REF_L * Math.pow(weightKg / REFERENCE_WEIGHT_KG, WEIGHT_EXPONENT);
    const cl2 = CL2_REF_L_PER_H * clearanceMultiplier;
    const k = cl2 / v2;
    const kCot = LINAKIS_COT_CL3_L_PER_H / LINAKIS_COT_V3_L;

    const released = releasedMg(patchMg, wearHours);
    const doseMg = released * BIOAVAILABILITY;
    const inputRateOn = wearHours > 0 ? doseMg / wearHours : 0;

    const times = buildTimeGrid([wearHours]);
    const points = new Array(times.length);

    let depot = 0;
    let plasma = 0;
    let cotApp = 0; // apparent cotinine mass (A_cot / fm), matching Linakis Table 2 V3 and CL3
    let depotAtRemovalMg = 0;

    points[0] = {
        timeHours: 0,
        clockHour: ((applyHour % 24) + 24) % 24,
        depotMg: 0,
        plasmaMg: 0,
        concNgPerMl: 0,
        cotinineNgPerMl: 0
    };

    for (let i = 0; i < times.length - 1; i++) {
        const t0 = times[i];
        const t1 = times[i + 1];
        const dt = t1 - t0;
        const inputRate = t0 + dt * 0.5 < wearHours ? inputRateOn : 0;

        if (doseMg > 0) {
            // Implementation decision (not published): Weibull absorption ignores depot contents
            // and can exceed available mass, so clamp it to step input plus depot and prevent
            // negative depot values while conserving mass.
            const deriv = (t, d, p, cot) => {
                let absorbed = weibullRate(t, doseMg);
                const maxAbsorbed = d <= 0 ? inputRate : inputRate + d / dt;
                if (absorbed > maxAbsorbed) absorbed = maxAbsorbed;
                const dDepot = inputRate - absorbed;
                const dPlasma = absorbed - k * p;
                const dCot = COTININE_MW_RATIO * k * p - kCot * cot;
                return [dDepot, dPlasma, dCot];
            };

            const k1 = deriv(t0, depot, plasma, cotApp);
            const k2 = deriv(t0 + dt * 0.5, depot + dt * 0.5 * k1[0], plasma + dt * 0.5 * k1[1], cotApp + dt * 0.5 * k1[2]);
            const k3 = deriv(t0 + dt * 0.5, depot + dt * 0.5 * k2[0], plasma + dt * 0.5 * k2[1], cotApp + dt * 0.5 * k2[2]);
            const k4 = deriv(t1, depot + dt * k3[0], plasma + dt * k3[1], cotApp + dt * k3[2]);

            let nextDepot = depot + (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
            let nextPlasma = plasma + (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
            let nextCot = cotApp + (dt / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);

            if (nextDepot < 0) {
                const clampedRate = inputRate + depot / dt;
                const stepPC = (p, cot) => [clampedRate - k * p, COTININE_MW_RATIO * k * p - kCot * cot];
                const pc1 = stepPC(plasma, cotApp);
                const pc2 = stepPC(plasma + dt * 0.5 * pc1[0], cotApp + dt * 0.5 * pc1[1]);
                const pc3 = stepPC(plasma + dt * 0.5 * pc2[0], cotApp + dt * 0.5 * pc2[1]);
                const pc4 = stepPC(plasma + dt * pc3[0], cotApp + dt * pc3[1]);
                nextDepot = 0;
                nextPlasma = Math.max(0, plasma + (dt / 6) * (pc1[0] + 2 * pc2[0] + 2 * pc3[0] + pc4[0]));
                nextCot = Math.max(0, cotApp + (dt / 6) * (pc1[1] + 2 * pc2[1] + 2 * pc3[1] + pc4[1]));
            }

            depot = nextDepot;
            plasma = nextPlasma;
            cotApp = Math.max(0, nextCot);
        }

        const concNgPerMl = (plasma / v2) * 1000;
        const cotinineNgPerMl = (cotApp / LINAKIS_COT_V3_L) * 1000;
        if (wearHours > 0 && Math.abs(t1 - wearHours) <= GRID_EPS) {
            depotAtRemovalMg = depot;
        }

        points[i + 1] = {
            timeHours: t1,
            clockHour: (((applyHour + t1) % 24) + 24) % 24,
            depotMg: depot,
            plasmaMg: plasma,
            concNgPerMl,
            cotinineNgPerMl
        };
    }

    return summarizeTrajectory(points, applyHour, bedtimeHour, released, doseMg, depotAtRemovalMg);
}

// Integrate Olsson Gisleskog et al. (2021) parallel release + 3 skin transit compartments +
// 3-compartment systemic nicotine + Benowitz/Hukkanen cotinine compartment.
function solveOlssonTrajectory(params, release) {
    const fr1 = release.fr1;
    const foLag = release.foLagHours;
    const foEnd = release.foEndHours;
    const patchMg = Math.max(0, Number(params.patchMg));
    const wearHours = Math.max(0, Number(params.wearHours));
    const weightKg = Number(params.weightKg);
    const clearanceMultiplier = Number(params.clearanceMultiplier);
    const applyHour = Number(params.applyHour ?? 0);
    const bedtimeHour = Number(params.bedtimeHour ?? 0);

    const wf = weightKg / OG_REFERENCE_WEIGHT_KG;
    const flowScale = Math.pow(wf, OG_ALLOMETRIC_FLOW_EXP);
    const volScale = Math.pow(wf, OG_ALLOMETRIC_VOL_EXP);

    const cl = OG_CL_REF_L_PER_H * flowScale * clearanceMultiplier;
    const q2 = OG_Q2_REF_L_PER_H * flowScale;
    const q3 = OG_Q3_REF_L_PER_H * flowScale;
    const v1 = OG_V1_REF_L * volScale;
    const v2 = OG_V2_REF_L * volScale;
    const v3 = OG_V3_REF_L * volScale;

    const k10 = cl / v1;
    const k12 = q2 / v1;
    const k21 = q2 / v2;
    const k13 = q3 / v1;
    const k31 = q3 / v3;

    const clCot = HUKKANEN_CL_COT_REF_L_PER_H * flowScale;
    const vCot = HUKKANEN_V_COT_L_PER_KG * weightKg;
    const kCot = clCot / vCot;

    // Implementation decision: normalize the truncated first-order pool over its own
    // [lag, end] window and cap zero-order release at 16 h, so a full 16 h wear of either
    // patch delivers exactly F * patchMg.
    const nominalBio = patchMg * OG_BIOAVAILABILITY;
    const foWindow = Math.max(0, foEnd - foLag);
    const foDuration = Math.max(0, Math.min(wearHours, foEnd) - foLag);
    const foNorm = foWindow > 0 ? 1 - Math.exp(-OG_K_REL * foWindow) : 1;
    const foPool0 = wearHours > 0 ? (nominalBio * fr1) / foNorm : 0;
    const foDeliveredBio = foPool0 * (1 - Math.exp(-OG_K_REL * foDuration));

    const zoRate = (nominalBio * (1 - fr1)) / (OG_NOMINAL_WEAR_H - OG_T_ZO_START_H);
    const zoEnd = Math.min(wearHours, OG_NOMINAL_WEAR_H);
    const zoDuration = Math.max(0, zoEnd - OG_T_ZO_START_H);
    const zoDeliveredBio = zoRate * zoDuration;

    const doseMg = foDeliveredBio + zoDeliveredBio;
    const released = OG_BIOAVAILABILITY > 0 ? doseMg / OG_BIOAVAILABILITY : 0;

    const events = [wearHours];
    if (wearHours > OG_T_ZO_START_H) events.push(OG_T_ZO_START_H);
    if (foLag > 0 && wearHours > foLag) events.push(foLag);
    if (wearHours > foEnd) events.push(foEnd);
    if (wearHours > OG_NOMINAL_WEAR_H) events.push(OG_NOMINAL_WEAR_H);
    const times = buildTimeGrid(events);
    const points = new Array(times.length);

    // State: patch first-order pool, skin depot (tr0) + 3 transit compartments (tr1..tr3,
    // 4 transfers at Ktr = 3.6 /h, MTT = 1.11 h), 3-compartment systemic nicotine, cotinine.
    let aFo = foPool0;
    let tr0 = 0;
    let tr1 = 0;
    let tr2 = 0;
    let tr3 = 0;
    let a1 = 0;
    let a2 = 0;
    let a3 = 0;
    let aCot = 0;
    let depotAtRemovalMg = 0;

    const k1Sum = k10 + k12 + k13;
    const cotFormRate = BENOWITZ_FM_COTININE * COTININE_MW_RATIO * k10;

    points[0] = {
        timeHours: 0,
        clockHour: ((applyHour % 24) + 24) % 24,
        depotMg: 0,
        plasmaMg: 0,
        concNgPerMl: 0,
        cotinineNgPerMl: 0
    };

    for (let i = 0; i < times.length - 1; i++) {
        const t0 = times[i];
        const t1 = times[i + 1];
        const dt = t1 - t0;
        const mid = t0 + dt * 0.5;
        const foOn = wearHours > 0 && mid >= foLag && mid < Math.min(wearHours, foEnd);
        const zoOn = wearHours > 0 && mid >= OG_T_ZO_START_H && mid < zoEnd;

        if (patchMg > 0 && wearHours > 0) {
            const halfDt = dt * 0.5;
            const rZo = zoOn ? zoRate : 0;

            const rFo1 = foOn ? OG_K_REL * aFo : 0;
            const k1Fo = -rFo1;
            const k1T0 = (rFo1 + rZo) - OG_K_TR * tr0;
            const k1T1 = OG_K_TR * (tr0 - tr1);
            const k1T2 = OG_K_TR * (tr1 - tr2);
            const k1T3 = OG_K_TR * (tr2 - tr3);
            const k1A1 = OG_K_TR * tr3 - k1Sum * a1 + k21 * a2 + k31 * a3;
            const k1A2 = k12 * a1 - k21 * a2;
            const k1A3 = k13 * a1 - k31 * a3;
            const k1Cot = cotFormRate * a1 - kCot * aCot;

            const s2Fo = aFo + halfDt * k1Fo;
            const s2T0 = tr0 + halfDt * k1T0;
            const s2T1 = tr1 + halfDt * k1T1;
            const s2T2 = tr2 + halfDt * k1T2;
            const s2T3 = tr3 + halfDt * k1T3;
            const s2A1 = a1 + halfDt * k1A1;
            const s2A2 = a2 + halfDt * k1A2;
            const s2A3 = a3 + halfDt * k1A3;
            const s2Cot = aCot + halfDt * k1Cot;

            const rFo2 = foOn ? OG_K_REL * s2Fo : 0;
            const k2Fo = -rFo2;
            const k2T0 = (rFo2 + rZo) - OG_K_TR * s2T0;
            const k2T1 = OG_K_TR * (s2T0 - s2T1);
            const k2T2 = OG_K_TR * (s2T1 - s2T2);
            const k2T3 = OG_K_TR * (s2T2 - s2T3);
            const k2A1 = OG_K_TR * s2T3 - k1Sum * s2A1 + k21 * s2A2 + k31 * s2A3;
            const k2A2 = k12 * s2A1 - k21 * s2A2;
            const k2A3 = k13 * s2A1 - k31 * s2A3;
            const k2Cot = cotFormRate * s2A1 - kCot * s2Cot;

            const s3Fo = aFo + halfDt * k2Fo;
            const s3T0 = tr0 + halfDt * k2T0;
            const s3T1 = tr1 + halfDt * k2T1;
            const s3T2 = tr2 + halfDt * k2T2;
            const s3T3 = tr3 + halfDt * k2T3;
            const s3A1 = a1 + halfDt * k2A1;
            const s3A2 = a2 + halfDt * k2A2;
            const s3A3 = a3 + halfDt * k2A3;
            const s3Cot = aCot + halfDt * k2Cot;

            const rFo3 = foOn ? OG_K_REL * s3Fo : 0;
            const k3Fo = -rFo3;
            const k3T0 = (rFo3 + rZo) - OG_K_TR * s3T0;
            const k3T1 = OG_K_TR * (s3T0 - s3T1);
            const k3T2 = OG_K_TR * (s3T1 - s3T2);
            const k3T3 = OG_K_TR * (s3T2 - s3T3);
            const k3A1 = OG_K_TR * s3T3 - k1Sum * s3A1 + k21 * s3A2 + k31 * s3A3;
            const k3A2 = k12 * s3A1 - k21 * s3A2;
            const k3A3 = k13 * s3A1 - k31 * s3A3;
            const k3Cot = cotFormRate * s3A1 - kCot * s3Cot;

            const s4Fo = aFo + dt * k3Fo;
            const s4T0 = tr0 + dt * k3T0;
            const s4T1 = tr1 + dt * k3T1;
            const s4T2 = tr2 + dt * k3T2;
            const s4T3 = tr3 + dt * k3T3;
            const s4A1 = a1 + dt * k3A1;
            const s4A2 = a2 + dt * k3A2;
            const s4A3 = a3 + dt * k3A3;
            const s4Cot = aCot + dt * k3Cot;

            const rFo4 = foOn ? OG_K_REL * s4Fo : 0;
            const k4Fo = -rFo4;
            const k4T0 = (rFo4 + rZo) - OG_K_TR * s4T0;
            const k4T1 = OG_K_TR * (s4T0 - s4T1);
            const k4T2 = OG_K_TR * (s4T1 - s4T2);
            const k4T3 = OG_K_TR * (s4T2 - s4T3);
            const k4A1 = OG_K_TR * s4T3 - k1Sum * s4A1 + k21 * s4A2 + k31 * s4A3;
            const k4A2 = k12 * s4A1 - k21 * s4A2;
            const k4A3 = k13 * s4A1 - k31 * s4A3;
            const k4Cot = cotFormRate * s4A1 - kCot * s4Cot;

            const sixth = dt / 6;
            aFo = Math.max(0, aFo + sixth * (k1Fo + 2 * k2Fo + 2 * k3Fo + k4Fo));
            tr0 = Math.max(0, tr0 + sixth * (k1T0 + 2 * k2T0 + 2 * k3T0 + k4T0));
            tr1 = Math.max(0, tr1 + sixth * (k1T1 + 2 * k2T1 + 2 * k3T1 + k4T1));
            tr2 = Math.max(0, tr2 + sixth * (k1T2 + 2 * k2T2 + 2 * k3T2 + k4T2));
            tr3 = Math.max(0, tr3 + sixth * (k1T3 + 2 * k2T3 + 2 * k3T3 + k4T3));
            a1 = Math.max(0, a1 + sixth * (k1A1 + 2 * k2A1 + 2 * k3A1 + k4A1));
            a2 = Math.max(0, a2 + sixth * (k1A2 + 2 * k2A2 + 2 * k3A2 + k4A2));
            a3 = Math.max(0, a3 + sixth * (k1A3 + 2 * k2A3 + 2 * k3A3 + k4A3));
            aCot = Math.max(0, aCot + sixth * (k1Cot + 2 * k2Cot + 2 * k3Cot + k4Cot));
        }

        const skinDepot = tr0 + tr1 + tr2 + tr3;
        const systemicNicotine = a1 + a2 + a3;
        const concNgPerMl = (a1 / v1) * 1000;
        const cotinineNgPerMl = (aCot / vCot) * 1000;

        if (wearHours > 0 && Math.abs(t1 - wearHours) <= GRID_EPS) {
            depotAtRemovalMg = skinDepot;
        }

        points[i + 1] = {
            timeHours: t1,
            clockHour: (((applyHour + t1) % 24) + 24) % 24,
            depotMg: skinDepot,
            plasmaMg: systemicNicotine,
            concNgPerMl,
            cotinineNgPerMl
        };
    }

    return summarizeTrajectory(points, applyHour, bedtimeHour, released, doseMg, depotAtRemovalMg);
}

// Dispatch to the selected published model; defaults to linakis2017 when modelId is omitted.
function solveTrajectory(params) {
    const modelId = params.modelId || 'linakis2017';
    if (modelId === 'olsson2021_nicorette') {
        return solveOlssonTrajectory(params, OG_RELEASE_NICORETTE);
    }
    if (modelId === 'olsson2021_invisipatch') {
        return solveOlssonTrajectory(params, OG_RELEASE_INVISIPATCH);
    }
    return solveLinakisTrajectory(params);
}

// Bisect wear duration over 0 to 16 h for the longest wear whose bedtime level meets targetNgPerMl.
export function latestRemovalHours(params, targetNgPerMl) {
    const target = Number(targetNgPerMl);
    const bedtimeConc = (wearH) => solveTrajectory({ ...params, wearHours: wearH }).metrics.bedtimeNgPerMl;

    if (bedtimeConc(0) > target) return null;
    if (bedtimeConc(MAX_WEAR_HOURS) <= target) return null;

    let lo = 0;
    let hi = MAX_WEAR_HOURS;
    while (hi - lo > BISECTION_TOLERANCE_HOURS) {
        const mid = (lo + hi) * 0.5;
        if (bedtimeConc(mid) <= target) {
            lo = mid;
        } else {
            hi = mid;
        }
    }

    return lo;
}

// Run the full model and populate all summary metrics including latest removal clock hour.
export function simulate(params) {
    const result = solveTrajectory(params);
    const latestHours = latestRemovalHours(params, ASSAY_LOQ_NG_PER_ML);
    const applyHour = Number(params.applyHour ?? 0);
    result.metrics.latestRemovalClockHour = latestHours === null
        ? null
        : (((applyHour + latestHours) % 24) + 24) % 24;

    return {
        points: result.points,
        metrics: result.metrics
    };
}
