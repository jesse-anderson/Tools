// Pure pharmacokinetic engine for the Nicotine Patch PK Lab.
// Parameters come from Linakis MW et al., Br J Clin Pharmacol 2017;83:2709-2717
// (DOI 10.1111/bcp.13393), Table 2 and Methods. No DOM access and no imports.

export const WEIBULL_ALPHA = 3.72; // h, Weibull scale
export const WEIBULL_BETA = 1.53; // Weibull shape
export const V2_REF_L = 104; // L, apparent nicotine volume at the reference weight
export const WEIGHT_EXPONENT = 1.42; // exponent on (weight / reference weight), applied to V2 only
export const CL2_REF_L_PER_H = 90.4; // L/h, apparent nicotine clearance
export const REFERENCE_WEIGHT_KG = 76.0; // kg, population mean weight of the source study
export const BIOAVAILABILITY = 0.768; // transdermal bioavailability used by the source
export const HIGUCHI_REFERENCE_H = 24; // h, the patch's nominal wear period
export const ASSAY_LOQ_NG_PER_ML = 2.5; // ng/mL, lower limit of the source study's nicotine assay

// Multipliers on CL2 spanning one between-subject SD from 52 %CV: exp(+-sqrt(ln(1 + 0.52^2))).
export const CLEARANCE_MULTIPLIERS = Object.freeze({
    slower: 0.613,
    typical: 1.000,
    faster: 1.631
});

export const STEP_HOURS = 0.05; // h, fixed RK4 grid step
export const SIM_DURATION_HOURS = 36; // h, simulation horizon
export const MAX_WEAR_HOURS = 16; // h, upper bound of wear duration search range
export const BISECTION_TOLERANCE_HOURS = 0.01; // h, convergence tolerance for latestRemovalHours

const GRID_EPS = 1e-9;

// Higuchi root-time release over the nominal wear period, in mg.
export function releasedMg(patchMg, hours) {
    const p = Number(patchMg);
    const h = Number(hours);
    if (!(p > 0) || !(h > 0)) return 0;
    return p * Math.sqrt(h / HIGUCHI_REFERENCE_H);
}

// Bioavailable dose entering the skin depot for a given wear duration, in mg.
export function bioavailableDoseMg(patchMg, hours) {
    return releasedMg(patchMg, hours) * BIOAVAILABILITY;
}

// Weibull absorption rate out of the skin depot at time t since application, in mg/h.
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

// Build the fixed 0.05 h time grid over 0 to 36 h with an exact node at wearHours.
function buildTimeGrid(wearHours) {
    const times = [0];
    const stepCount = Math.round(SIM_DURATION_HOURS / STEP_HOURS);
    for (let i = 1; i <= stepCount; i++) {
        const t = Number((i * STEP_HOURS).toFixed(10));
        const prev = times[times.length - 1];
        if (wearHours > prev + GRID_EPS && wearHours < t - GRID_EPS) {
            times.push(wearHours);
        }
        times.push(t);
    }

    if (wearHours >= 0 && wearHours <= SIM_DURATION_HOURS) {
        const hasRemovalNode = times.some((t) => Math.abs(t - wearHours) <= GRID_EPS);
        if (!hasRemovalNode) {
            throw new Error(`Solver grid missed exact removal node at ${wearHours} h`);
        }
    }

    return times;
}

// Interpolate plasma concentration at any target time on the solved grid.
function concentrationAtTime(points, targetTime) {
    if (targetTime <= 0) return points[0].concNgPerMl;
    const last = points[points.length - 1];
    if (targetTime >= last.timeHours) return last.concNgPerMl;

    for (let i = 1; i < points.length; i++) {
        const curr = points[i];
        if (curr.timeHours >= targetTime - GRID_EPS) {
            if (Math.abs(curr.timeHours - targetTime) <= GRID_EPS) {
                return curr.concNgPerMl;
            }
            const prev = points[i - 1];
            const frac = (targetTime - prev.timeHours) / (curr.timeHours - prev.timeHours);
            return prev.concNgPerMl + frac * (curr.concNgPerMl - prev.concNgPerMl);
        }
    }
    return last.concNgPerMl;
}

// Integrate the two-compartment depot and plasma ODEs with fixed-step RK4.
function solveTrajectory(params) {
    const patchMg = Number(params.patchMg);
    const wearHours = Math.max(0, Number(params.wearHours));
    const weightKg = Number(params.weightKg);
    const clearanceMultiplier = Number(params.clearanceMultiplier);
    const applyHour = Number(params.applyHour ?? 0);
    const bedtimeHour = Number(params.bedtimeHour ?? 0);

    const v2 = V2_REF_L * Math.pow(weightKg / REFERENCE_WEIGHT_KG, WEIGHT_EXPONENT);
    const cl2 = CL2_REF_L_PER_H * clearanceMultiplier;
    const k = cl2 / v2;

    const released = releasedMg(patchMg, wearHours);
    const doseMg = released * BIOAVAILABILITY;
    const inputRateOn = wearHours > 0 ? doseMg / wearHours : 0;

    const times = buildTimeGrid(wearHours);
    const points = new Array(times.length);

    let depot = 0;
    let plasma = 0;
    let depotAtRemovalMg = 0;

    points[0] = {
        timeHours: 0,
        clockHour: ((applyHour % 24) + 24) % 24,
        depotMg: 0,
        plasmaMg: 0,
        concNgPerMl: 0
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
            const deriv = (t, d, p) => {
                let absorbed = weibullRate(t, doseMg);
                const maxAbsorbed = d <= 0 ? inputRate : inputRate + d / dt;
                if (absorbed > maxAbsorbed) absorbed = maxAbsorbed;
                return [inputRate - absorbed, absorbed - k * p];
            };

            const k1 = deriv(t0, depot, plasma);
            const k2 = deriv(t0 + dt * 0.5, depot + dt * 0.5 * k1[0], plasma + dt * 0.5 * k1[1]);
            const k3 = deriv(t0 + dt * 0.5, depot + dt * 0.5 * k2[0], plasma + dt * 0.5 * k2[1]);
            const k4 = deriv(t1, depot + dt * k3[0], plasma + dt * k3[1]);

            let nextDepot = depot + (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
            let nextPlasma = plasma + (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);

            if (nextDepot < 0) {
                const clampedRate = inputRate + depot / dt;
                const pk1 = clampedRate - k * plasma;
                const pk2 = clampedRate - k * (plasma + dt * 0.5 * pk1);
                const pk3 = clampedRate - k * (plasma + dt * 0.5 * pk2);
                const pk4 = clampedRate - k * (plasma + dt * pk3);
                nextDepot = 0;
                nextPlasma = Math.max(0, plasma + (dt / 6) * (pk1 + 2 * pk2 + 2 * pk3 + pk4));
            }

            depot = nextDepot;
            plasma = nextPlasma;
        }

        const concNgPerMl = (plasma / v2) * 1000;
        if (wearHours > 0 && Math.abs(t1 - wearHours) <= GRID_EPS) {
            depotAtRemovalMg = depot;
        }

        points[i + 1] = {
            timeHours: t1,
            clockHour: (((applyHour + t1) % 24) + 24) % 24,
            depotMg: depot,
            plasmaMg: plasma,
            concNgPerMl
        };
    }

    // Refine peak concentration and time with three-point parabolic interpolation on uniform steps.
    let peakIdx = 0;
    for (let i = 1; i < points.length; i++) {
        if (points[i].concNgPerMl > points[peakIdx].concNgPerMl) {
            peakIdx = i;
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
    const bedtimeNgPerMl = concentrationAtTime(points, bedtimeOffsetHours);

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
            latestRemovalClockHour: null
        }
    };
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
