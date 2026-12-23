// Pure whole-day amino acid combiner and dense two-phase simplex solver.
//
// No DOM, no fetch, no third-party dependencies. Uses patterns and requirements
// from amino-acid-engine.js and amount normalization from amino-acid-day.js,
// and attaches optimize and solver helpers onto window.AminoAcidLab.

import {
    SCORED_AMINO_ACIDS,
    DEFAULT_PATTERN_KEY,
    resolvePattern,
    requirements,
} from './amino-acid-engine.js';

import {
    normalizeAmount,
    normalizeBodyWeightKg,
} from './amino-acid-day.js';

// Named solver tolerances for dense floating-point simplex arithmetic.
export const SOLVER_TOLERANCES = Object.freeze({
    pivot: 1e-10,          // Minimum absolute pivot entry accepted for elimination.
    feasibility: 1e-9,     // Maximum constraint violation or Phase I residual treated as zero.
    reducedCost: 1e-9,     // Negative reduced-cost threshold to enter a variable.
    ratioTie: 1e-11,       // Relative tie band in the ratio test for Bland's leaving rule.
    maxIterations: 5000,   // Safety cap on simplex pivots per phase.
});

export const COMBINER_MODES = Object.freeze(['bestScore', 'leastEnergy', 'fixLimiting']);

export const COMBINER_DEFAULT_BOUNDS = Object.freeze({
    locked: false,
    min: 0,
    max: Infinity,
});

// Mapping from the 9 engine scored amino acids to USDA per-100g food.amino keys.
const SCORED_COMPONENTS = Object.freeze({
    His: Object.freeze(['histidine']),
    Ile: Object.freeze(['isoleucine']),
    Leu: Object.freeze(['leucine']),
    Lys: Object.freeze(['lysine']),
    SAA: Object.freeze(['methionine', 'cystine']),
    AAA: Object.freeze(['phenylalanine', 'tyrosine']),
    Thr: Object.freeze(['threonine']),
    Trp: Object.freeze(['tryptophan']),
    Val: Object.freeze(['valine']),
});

const SCORED_INDIVIDUAL_KEYS = Object.freeze([
    'histidine',
    'isoleucine',
    'leucine',
    'lysine',
    'methionine',
    'cystine',
    'phenylalanine',
    'tyrosine',
    'threonine',
    'tryptophan',
    'valine',
]);

const SCORED_READABLE_NAMES = Object.freeze({
    His: 'histidine',
    Ile: 'isoleucine',
    Leu: 'leucine',
    Lys: 'lysine',
    SAA: 'sulfur amino acids (methionine + cystine)',
    AAA: 'aromatic amino acids (phenylalanine + tyrosine)',
    Thr: 'threonine',
    Trp: 'tryptophan',
    Val: 'valine',
});

const NUTRIENT_READABLE_NAMES = Object.freeze({
    protein: 'protein',
    energy: 'energy',
    histidine: 'histidine',
    isoleucine: 'isoleucine',
    leucine: 'leucine',
    lysine: 'lysine',
    methionine: 'methionine',
    cystine: 'cystine',
    phenylalanine: 'phenylalanine',
    tyrosine: 'tyrosine',
    threonine: 'threonine',
    tryptophan: 'tryptophan',
    valine: 'valine',
});

function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
}

function foodLabel(food, index) {
    if (food && typeof food.description === 'string' && food.description.trim() !== '') {
        return food.description.trim();
    }
    return `Food ${index + 1}`;
}

function formatList(items) {
    if (items.length <= 1) return items[0] || '';
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

// ---------------------------------------------------------------------------
// Dense two-phase simplex solver with Bland's anti-cycling rule.
// ---------------------------------------------------------------------------

function pivotTableau(T, R, basis, pivotRow, pivotCol, numCols) {
    const m = T.length;
    const pivVal = T[pivotRow][pivotCol];
    const pRow = T[pivotRow];
    for (let j = 0; j <= numCols; j += 1) {
        pRow[j] /= pivVal;
    }
    pRow[pivotCol] = 1;

    for (let i = 0; i < m; i += 1) {
        if (i === pivotRow) continue;
        const row = T[i];
        const factor = row[pivotCol];
        if (factor === 0) continue;
        for (let j = 0; j <= numCols; j += 1) {
            row[j] -= factor * pRow[j];
        }
        row[pivotCol] = 0;
        if (row[numCols] < 0 && row[numCols] > -SOLVER_TOLERANCES.feasibility * 1e-2) {
            row[numCols] = 0;
        }
    }

    const rFactor = R[pivotCol];
    if (rFactor !== 0) {
        for (let j = 0; j <= numCols; j += 1) {
            R[j] -= rFactor * pRow[j];
        }
        R[pivotCol] = 0;
    }

    basis[pivotRow] = pivotCol;
}

// Runs minimization simplex on tableau T with reduced-cost row R using Bland's
// rule (smallest entering index, smallest basic index on ratio ties) so
// degenerate tableaux cannot cycle.
function runSimplexPhase(T, R, basis, numCols) {
    const m = T.length;
    const { pivot: pivTol, reducedCost: rcTol, ratioTie, feasibility, maxIterations } = SOLVER_TOLERANCES;
    let iterations = 0;

    while (iterations < maxIterations) {
        let enterCol = -1;
        for (let j = 0; j < numCols; j += 1) {
            if (R[j] < -rcTol) {
                enterCol = j;
                break;
            }
        }
        if (enterCol === -1) {
            return { status: 'optimal', iterations, unboundedCol: -1 };
        }

        let leaveRow = -1;
        let minRatio = Infinity;
        for (let i = 0; i < m; i += 1) {
            const a = T[i][enterCol];
            if (a <= pivTol) continue;
            const rhs = T[i][numCols] < 0 && T[i][numCols] >= -feasibility ? 0 : T[i][numCols];
            const ratio = rhs / a;
            const tieBand = ratioTie * (1 + Math.abs(minRatio === Infinity ? ratio : minRatio));
            if (leaveRow === -1 || ratio < minRatio - tieBand) {
                minRatio = ratio;
                leaveRow = i;
            } else if (Math.abs(ratio - minRatio) <= tieBand && basis[i] < basis[leaveRow]) {
                leaveRow = i;
            }
        }

        if (leaveRow === -1) {
            return { status: 'unbounded', iterations, unboundedCol: enterCol };
        }

        pivotTableau(T, R, basis, leaveRow, enterCol, numCols);
        iterations += 1;
    }

    return { status: 'iteration_limit', iterations, unboundedCol: -1 };
}

function checkConstraintSatisfied(lhs, op, rhs, tol) {
    if (op === '<=') return lhs <= rhs + tol;
    if (op === '>=') return lhs >= rhs - tol;
    if (op === '=') return Math.abs(lhs - rhs) <= tol;
    throw new RangeError(`Unknown constraint operator: "${op}". Expected "<=", ">=", or "=".`);
}

// Solves a dense linear program:
//   sense ('max' | 'min') c^T x
//   subject to constraints[k]: coeffs . x (<= | >= | =) rhs
//   and per-variable bounds[i]: { min, max } (defaults 0 <= x_i < Infinity).
export function solveSimplex(problem) {
    if (!problem || typeof problem !== 'object') {
        throw new TypeError('solveSimplex() expects a problem object.');
    }
    const sense = problem.sense === undefined ? 'max' : problem.sense;
    if (sense !== 'max' && sense !== 'min') {
        throw new RangeError(`Unknown sense "${sense}". Expected "max" or "min".`);
    }
    const c = problem.c;
    if (!Array.isArray(c)) {
        throw new TypeError('problem.c must be an array of objective coefficients.');
    }
    const n = c.length;
    for (let i = 0; i < n; i += 1) {
        if (!isFiniteNumber(c[i])) {
            throw new RangeError(`Objective coefficient c[${i}] must be a finite number.`);
        }
    }

    const rawConstraints = Array.isArray(problem.constraints) ? problem.constraints : [];
    const rawBounds = Array.isArray(problem.bounds) ? problem.bounds : [];
    const varNames = Array.isArray(problem.varNames) ? problem.varNames : [];
    const { feasibility: feasTol, pivot: pivTol, reducedCost: rcTol } = SOLVER_TOLERANCES;

    const lb = new Array(n);
    const ub = new Array(n);
    const freeToOrig = [];
    const origToFree = new Array(n).fill(-1);
    const fixedValues = new Array(n).fill(null);

    for (let i = 0; i < n; i += 1) {
        const b = rawBounds[i] || {};
        const minVal = b.min === undefined || b.min === null ? 0 : b.min;
        const maxVal = b.max === undefined || b.max === null ? Infinity : b.max;
        if (!isFiniteNumber(minVal)) {
            throw new RangeError(`Lower bound for variable ${i} must be a finite number.`);
        }
        if (maxVal !== Infinity && !isFiniteNumber(maxVal)) {
            throw new RangeError(`Upper bound for variable ${i} must be a finite number or Infinity.`);
        }
        if (minVal > maxVal + feasTol) {
            const label = varNames[i] || `x[${i}]`;
            return {
                status: 'infeasible',
                feasible: false,
                x: null,
                objective: null,
                iterations: 0,
                failedConstraints: [`bounds for ${label}`],
                reason: `${label} cannot satisfy its bounds (minimum ${minVal} exceeds maximum ${maxVal}).`,
            };
        }
        lb[i] = minVal;
        ub[i] = maxVal < minVal ? minVal : maxVal;

        if (ub[i] - lb[i] <= feasTol) {
            fixedValues[i] = lb[i];
        } else {
            origToFree[i] = freeToOrig.length;
            freeToOrig.push(i);
        }
    }

    const nFree = freeToOrig.length;

    // Shift x_i = lb[i] + y_i (y_i >= 0) for free variables and substitute fixed ones.
    let objConst = 0;
    for (let i = 0; i < n; i += 1) {
        objConst += c[i] * lb[i];
    }

    const cFreeMin = new Array(nFree);
    const sign = sense === 'max' ? -1 : 1;
    for (let f = 0; f < nFree; f += 1) {
        cFreeMin[f] = sign * c[freeToOrig[f]];
    }

    const shiftedConstraints = [];
    for (let k = 0; k < rawConstraints.length; k += 1) {
        const con = rawConstraints[k];
        if (!con || typeof con !== 'object' || !Array.isArray(con.coeffs) || con.coeffs.length !== n) {
            throw new TypeError(`Constraint ${k} must have a coeffs array of length ${n}.`);
        }
        if (con.op !== '<=' && con.op !== '>=' && con.op !== '=') {
            throw new RangeError(`Constraint ${k} has invalid operator "${con.op}".`);
        }
        if (!isFiniteNumber(con.rhs)) {
            throw new RangeError(`Constraint ${k} rhs must be a finite number.`);
        }

        let rhsShift = con.rhs;
        const coeffsFree = new Array(nFree).fill(0);
        let maxAbs = 0;
        for (let i = 0; i < n; i += 1) {
            const a = con.coeffs[i];
            if (!isFiniteNumber(a)) {
                throw new RangeError(`Constraint ${k} coefficient [${i}] must be a finite number.`);
            }
            rhsShift -= a * lb[i];
            const fIdx = origToFree[i];
            if (fIdx !== -1) {
                coeffsFree[fIdx] = a;
                if (Math.abs(a) > maxAbs) maxAbs = Math.abs(a);
            }
        }

        const name = con.name || `constraint ${k + 1}`;
        if (maxAbs <= pivTol) {
            if (!checkConstraintSatisfied(0, con.op, rhsShift, feasTol)) {
                return {
                    status: 'infeasible',
                    feasible: false,
                    x: null,
                    objective: null,
                    iterations: 0,
                    failedConstraints: [name],
                    reason: `${name} cannot be met with these bounds.`,
                };
            }
            continue;
        }

        shiftedConstraints.push({ coeffs: coeffsFree, op: con.op, rhs: rhsShift, name });
    }

    // Add finite upper-bound constraints y_f <= ub - lb.
    for (let f = 0; f < nFree; f += 1) {
        const orig = freeToOrig[f];
        if (ub[orig] < Infinity) {
            const coeffsFree = new Array(nFree).fill(0);
            coeffsFree[f] = 1;
            const label = varNames[orig] || `x[${orig}]`;
            shiftedConstraints.push({
                coeffs: coeffsFree,
                op: '<=',
                rhs: ub[orig] - lb[orig],
                name: `${label} upper bound`,
            });
        }
    }

    // All variables locked or no free variables remaining.
    if (nFree === 0) {
        const x = lb.slice();
        return {
            status: 'optimal',
            feasible: true,
            x,
            objective: objConst,
            iterations: 0,
            failedConstraints: [],
            reason: null,
        };
    }

    // No constraints left on free variables: minimize cFreeMin . y over y >= 0.
    if (shiftedConstraints.length === 0) {
        for (let f = 0; f < nFree; f += 1) {
            if (cFreeMin[f] < -rcTol) {
                const label = varNames[freeToOrig[f]] || `x[${freeToOrig[f]}]`;
                return {
                    status: 'unbounded',
                    feasible: true,
                    x: null,
                    objective: sense === 'max' ? Infinity : -Infinity,
                    iterations: 0,
                    unboundedVariable: label,
                    failedConstraints: [],
                    reason: `Objective is unbounded because ${label} can increase without limit.`,
                };
            }
        }
        return {
            status: 'optimal',
            feasible: true,
            x: lb.slice(),
            objective: objConst,
            iterations: 0,
            failedConstraints: [],
            reason: null,
        };
    }

    // Standardize each constraint so RHS >= 0 and count slack/surplus and artificial columns.
    const m = shiftedConstraints.length;
    const stdRows = [];
    let numSlack = 0;
    let numArt = 0;
    for (let i = 0; i < m; i += 1) {
        const sc = shiftedConstraints[i];
        let coeffs = sc.coeffs.slice();
        let op = sc.op;
        let rhs = sc.rhs;
        if (rhs < 0) {
            for (let f = 0; f < nFree; f += 1) coeffs[f] = -coeffs[f];
            rhs = -rhs;
            if (op === '<=') op = '>=';
            else if (op === '>=') op = '<=';
        }
        const rowInfo = { coeffs, op, rhs, name: sc.name, slackCol: -1, artCol: -1 };
        if (op === '<=' || op === '>=') {
            rowInfo.slackCol = numSlack;
            numSlack += 1;
        }
        if (op === '>=' || op === '=') {
            rowInfo.artCol = numArt;
            numArt += 1;
        }
        stdRows.push(rowInfo);
    }

    const slackStart = nFree;
    const artStart = nFree + numSlack;
    const totalCols = artStart + numArt;
    const artColToName = new Map();
    const slackColToName = new Map();

    const T = new Array(m);
    const basis = new Array(m);
    for (let i = 0; i < m; i += 1) {
        const info = stdRows[i];
        const row = new Array(totalCols + 1).fill(0);
        for (let f = 0; f < nFree; f += 1) {
            row[f] = info.coeffs[f];
        }
        if (info.op === '<=') {
            const sCol = slackStart + info.slackCol;
            row[sCol] = 1;
            basis[i] = sCol;
            slackColToName.set(sCol, info.name);
        } else if (info.op === '>=') {
            const sCol = slackStart + info.slackCol;
            const aCol = artStart + info.artCol;
            row[sCol] = -1;
            row[aCol] = 1;
            basis[i] = aCol;
            slackColToName.set(sCol, info.name);
            artColToName.set(aCol, info.name);
        } else {
            const aCol = artStart + info.artCol;
            row[aCol] = 1;
            basis[i] = aCol;
            artColToName.set(aCol, info.name);
        }
        row[totalCols] = info.rhs;
        T[i] = row;
    }

    let totalIterations = 0;

    // Phase I: minimize sum of artificial variables to find a basic feasible solution.
    if (numArt > 0) {
        const R1 = new Array(totalCols + 1).fill(0);
        for (let j = artStart; j < totalCols; j += 1) {
            R1[j] = 1;
        }
        for (let i = 0; i < m; i += 1) {
            if (basis[i] >= artStart) {
                const row = T[i];
                for (let j = 0; j <= totalCols; j += 1) {
                    R1[j] -= row[j];
                }
            }
        }

        const p1 = runSimplexPhase(T, R1, basis, totalCols);
        totalIterations += p1.iterations;

        const wOpt = -R1[totalCols];
        if (p1.status !== 'optimal' || wOpt > feasTol) {
            const violated = [];
            const seen = new Set();
            for (let i = 0; i < m; i += 1) {
                if (basis[i] >= artStart && T[i][totalCols] > feasTol) {
                    const cname = artColToName.get(basis[i]);
                    if (cname && !seen.has(cname)) {
                        seen.add(cname);
                        violated.push(cname);
                    }
                }
            }
            // Also include any constraints active in the Phase I dual infeasibility ray.
            for (const [aCol, cname] of artColToName.entries()) {
                if (Math.abs(1 - R1[aCol]) > rcTol && !seen.has(cname)) {
                    seen.add(cname);
                    violated.push(cname);
                }
            }
            for (const [sCol, cname] of slackColToName.entries()) {
                if (Math.abs(R1[sCol]) > rcTol && !seen.has(cname)) {
                    seen.add(cname);
                    violated.push(cname);
                }
            }
            const listStr = violated.length > 0 ? formatList(violated) : 'the constraints';
            return {
                status: 'infeasible',
                feasible: false,
                x: null,
                objective: null,
                iterations: totalIterations,
                failedConstraints: violated,
                reason: `${listStr} cannot be satisfied simultaneously with these bounds.`,
            };
        }

        // Drive out any zero-valued artificial variables remaining in the basis.
        const activeRows = [];
        const activeBasis = [];
        for (let i = 0; i < m; i += 1) {
            if (basis[i] >= artStart) {
                let bestCol = -1;
                let bestAbs = pivTol;
                for (let j = 0; j < artStart; j += 1) {
                    const a = Math.abs(T[i][j]);
                    if (a > bestAbs) {
                        bestAbs = a;
                        bestCol = j;
                    }
                }
                if (bestCol !== -1) {
                    pivotTableau(T, R1, basis, i, bestCol, totalCols);
                    activeRows.push(T[i]);
                    activeBasis.push(basis[i]);
                }
                // If no non-artificial column has a nonzero coefficient, the row is redundant (0 = 0).
            } else {
                activeRows.push(T[i]);
                activeBasis.push(basis[i]);
            }
        }

        // Strip artificial columns before Phase II.
        T.length = 0;
        basis.length = 0;
        for (let i = 0; i < activeRows.length; i += 1) {
            const trimmed = activeRows[i].slice(0, artStart);
            trimmed.push(activeRows[i][totalCols]);
            T.push(trimmed);
            basis.push(activeBasis[i]);
        }
    }

    // Phase II: optimize the actual objective over the decision + slack/surplus columns.
    const colsP2 = artStart;
    const R2 = new Array(colsP2 + 1).fill(0);
    for (let f = 0; f < nFree; f += 1) {
        R2[f] = cFreeMin[f];
    }
    for (let i = 0; i < T.length; i += 1) {
        const bCol = basis[i];
        const coeff = R2[bCol];
        if (coeff !== 0) {
            const row = T[i];
            for (let j = 0; j <= colsP2; j += 1) {
                R2[j] -= coeff * row[j];
            }
            R2[bCol] = 0;
        }
    }

    const p2 = runSimplexPhase(T, R2, basis, colsP2);
    totalIterations += p2.iterations;

    if (p2.status === 'unbounded') {
        const col = p2.unboundedCol;
        const label = col >= 0 && col < nFree
            ? (varNames[freeToOrig[col]] || `x[${freeToOrig[col]}]`)
            : 'a slack variable';
        return {
            status: 'unbounded',
            feasible: true,
            x: null,
            objective: sense === 'max' ? Infinity : -Infinity,
            iterations: totalIterations,
            unboundedVariable: label,
            failedConstraints: [],
            reason: `Objective is unbounded because ${label} can increase without violating any constraint.`,
        };
    }

    if (p2.status !== 'optimal') {
        return {
            status: 'iteration_limit',
            feasible: false,
            x: null,
            objective: null,
            iterations: totalIterations,
            failedConstraints: [],
            reason: `Simplex reached the iteration limit (${SOLVER_TOLERANCES.maxIterations}) without converging.`,
        };
    }

    // Reconstruct original decision vector x = lb + y and recompute objective directly.
    const y = new Array(nFree).fill(0);
    for (let i = 0; i < T.length; i += 1) {
        const bCol = basis[i];
        if (bCol < nFree) {
            const val = T[i][colsP2];
            y[bCol] = val < 0 && val >= -feasTol ? 0 : val;
        }
    }

    const x = lb.slice();
    for (let f = 0; f < nFree; f += 1) {
        const orig = freeToOrig[f];
        let val = lb[orig] + y[f];
        if (val < lb[orig]) val = lb[orig];
        if (val > ub[orig]) val = ub[orig];
        x[orig] = val;
    }

    let objective = 0;
    for (let i = 0; i < n; i += 1) {
        objective += c[i] * x[i];
    }

    return {
        status: 'optimal',
        feasible: true,
        x,
        objective,
        iterations: totalIterations,
        failedConstraints: [],
        reason: null,
    };
}

// ---------------------------------------------------------------------------
// Input validation, null checks (Hard Rule 1), and coefficient extraction.
// ---------------------------------------------------------------------------

// Checks every food in dayList for null/missing values required by the mode.
// Never fills or drops a food; returns an array of missing-field records.
export function checkMissingNutrients(dayList, mode) {
    const needsProtein = mode === 'bestScore' || mode === 'fixLimiting';
    const needsEnergy = mode === 'leastEnergy';
    const missing = [];

    for (let i = 0; i < dayList.length; i += 1) {
        const entry = dayList[i];
        const food = entry && entry.food;
        if (!food || typeof food !== 'object' || !food.amino || typeof food.amino !== 'object') {
            throw new TypeError(`dayList[${i}].food must be a food object with an amino map.`);
        }
        const fields = [];
        if (needsProtein && (food.protein === null || food.protein === undefined)) {
            fields.push('protein');
        }
        if (needsEnergy && (food.energy === null || food.energy === undefined)) {
            fields.push('energy');
        }
        for (const aa of SCORED_INDIVIDUAL_KEYS) {
            const v = food.amino[aa];
            if (v === null || v === undefined) {
                fields.push(aa);
            }
        }
        if (fields.length > 0) {
            missing.push({
                index: i,
                fdcId: food.fdcId !== undefined ? food.fdcId : null,
                description: foodLabel(food, i),
                fields,
            });
        }
    }
    return missing;
}

function buildMissingDataResponse(mode, missing) {
    const parts = missing.map((m) => {
        const names = m.fields.map((f) => NUTRIENT_READABLE_NAMES[f] || f);
        return `"${m.description}" has no data (null) for ${formatList(names)}`;
    });
    return {
        mode,
        status: 'missing_data',
        feasible: false,
        missing,
        failedConstraints: missing.map((m) => `${m.description} (${m.fields.join(', ')})`),
        reason: `Cannot optimize: ${parts.join('; ')}. The optimizer never fills missing values or drops foods silently.`,
    };
}

// Extracts per-gram coefficients from food modules (protein g/g, energy kcal/g,
// and scored amino acids in mg/g food = 10 * g/100g).
function prepareFoods(dayList, rawBounds) {
    const items = [];
    const boundsInput = Array.isArray(rawBounds) ? rawBounds : [];

    for (let i = 0; i < dayList.length; i += 1) {
        const entry = dayList[i];
        if (!entry || typeof entry !== 'object') {
            throw new TypeError(`dayList[${i}] must be an object.`);
        }
        const { food, amount, unit, portionIndex } = entry;
        const currentGrams = normalizeAmount(food, amount, unit, portionIndex);

        const b = boundsInput[i] || {};
        const locked = Boolean(b.locked);
        let minGrams = locked ? currentGrams : (b.min === undefined || b.min === null ? COMBINER_DEFAULT_BOUNDS.min : b.min);
        let maxGrams = locked ? currentGrams : (b.max === undefined || b.max === null ? COMBINER_DEFAULT_BOUNDS.max : b.max);

        if (!isFiniteNumber(minGrams) || minGrams < 0) {
            return {
                error: {
                    status: 'infeasible',
                    feasible: false,
                    failedConstraints: [`bounds for ${foodLabel(food, i)}`],
                    reason: `${foodLabel(food, i)} has an invalid minimum bound (${minGrams}); minimum must be a non-negative finite number.`,
                },
            };
        }
        if (maxGrams !== Infinity && (!isFiniteNumber(maxGrams) || maxGrams < 0)) {
            return {
                error: {
                    status: 'infeasible',
                    feasible: false,
                    failedConstraints: [`bounds for ${foodLabel(food, i)}`],
                    reason: `${foodLabel(food, i)} has an invalid maximum bound (${maxGrams}); maximum must be a non-negative finite number or unbounded.`,
                },
            };
        }
        if (minGrams > maxGrams + SOLVER_TOLERANCES.feasibility) {
            return {
                error: {
                    status: 'infeasible',
                    feasible: false,
                    failedConstraints: [`bounds for ${foodLabel(food, i)}`],
                    reason: `${foodLabel(food, i)} cannot satisfy its bounds: minimum (${minGrams} g) exceeds maximum (${maxGrams} g).`,
                },
            };
        }
        if (maxGrams < minGrams) {
            maxGrams = minGrams;
        }

        // Convert per-100g USDA figures to per-1g coefficients:
        // protein g/g, energy kcal/g, scored amino acids mg/g (= g/100g * 1000 / 100).
        const proteinPerG = food.protein === null || food.protein === undefined ? null : food.protein / 100;
        const energyPerG = food.energy === null || food.energy === undefined ? null : food.energy / 100;
        const aaMgPerG = {};
        for (const aa of SCORED_AMINO_ACIDS) {
            const parts = SCORED_COMPONENTS[aa];
            let sum = 0;
            let hasNull = false;
            for (const key of parts) {
                const v = food.amino[key];
                if (v === null || v === undefined) {
                    hasNull = true;
                } else {
                    if (!isFiniteNumber(v) || v < 0) {
                        throw new RangeError(`Food "${foodLabel(food, i)}" has invalid ${key} value: ${v}.`);
                    }
                    sum += v * 10;
                }
            }
            aaMgPerG[aa] = hasNull ? null : sum;
        }

        if (proteinPerG !== null && (!isFiniteNumber(proteinPerG) || proteinPerG < 0)) {
            throw new RangeError(`Food "${foodLabel(food, i)}" has invalid protein value: ${food.protein}.`);
        }
        if (energyPerG !== null && (!isFiniteNumber(energyPerG) || energyPerG < 0)) {
            throw new RangeError(`Food "${foodLabel(food, i)}" has invalid energy value: ${food.energy}.`);
        }

        items.push({
            index: i,
            fdcId: food.fdcId !== undefined ? food.fdcId : null,
            description: foodLabel(food, i),
            food,
            currentGrams,
            locked,
            minGrams,
            maxGrams,
            proteinPerG,
            energyPerG,
            aaMgPerG,
        });
    }

    return { items, error: null };
}

function summarizeDayAtAmounts(items, gramsList) {
    let totalGrams = 0;
    let totalProtein = 0;
    let proteinMissing = false;
    let totalEnergy = 0;
    let energyMissing = false;
    const aminoMg = {};
    for (const aa of SCORED_AMINO_ACIDS) aminoMg[aa] = 0;

    for (let i = 0; i < items.length; i += 1) {
        const g = gramsList[i];
        const it = items[i];
        totalGrams += g;
        if (it.proteinPerG === null) proteinMissing = true;
        else totalProtein += g * it.proteinPerG;
        if (it.energyPerG === null) energyMissing = true;
        else totalEnergy += g * it.energyPerG;
        for (const aa of SCORED_AMINO_ACIDS) {
            aminoMg[aa] += g * it.aaMgPerG[aa];
        }
    }

    return {
        totalGrams,
        totalProtein: proteinMissing ? null : totalProtein,
        totalEnergy: energyMissing ? null : totalEnergy,
        aminoMg,
    };
}

function computeRatiosAndLimiting(aminoMg, proteinG, patternValues) {
    const ratios = {};
    let minRatio = Infinity;
    for (const aa of SCORED_AMINO_ACIDS) {
        const r = aminoMg[aa] / (patternValues[aa] * proteinG);
        ratios[aa] = r;
        if (r < minRatio) minRatio = r;
    }
    const tied = [];
    for (const aa of SCORED_AMINO_ACIDS) {
        if (Math.abs(ratios[aa] - minRatio) <= SOLVER_TOLERANCES.feasibility) {
            tied.push(aa);
        }
    }
    return {
        score: minRatio,
        limiting: tied[0],
        tied: tied.length > 1 ? tied : [],
        ratios,
    };
}

function buildAmountRows(items, suggestedGrams) {
    return items.map((it, i) => ({
        index: it.index,
        fdcId: it.fdcId,
        description: it.description,
        locked: it.locked,
        minGrams: it.minGrams,
        maxGrams: it.maxGrams,
        currentGrams: it.currentGrams,
        suggestedGrams: suggestedGrams[i],
        deltaGrams: suggestedGrams[i] - it.currentGrams,
    }));
}

// ---------------------------------------------------------------------------
// Mode 1: Best score at fixed protein.
// ---------------------------------------------------------------------------

function solveBestScore(items, options) {
    const resolved = resolvePattern(options.pattern !== undefined ? options.pattern : (options.patternKey || DEFAULT_PATTERN_KEY));
    const patternValues = resolved.values;

    const currentTotals = summarizeDayAtAmounts(items, items.map((it) => it.currentGrams));
    const targetProteinG = (options.targetProteinG !== undefined && options.targetProteinG !== null)
        ? options.targetProteinG
        : currentTotals.totalProtein;

    if (!isFiniteNumber(targetProteinG) || targetProteinG <= 0) {
        return {
            mode: 'bestScore',
            status: 'infeasible',
            feasible: false,
            patternKey: resolved.patternKey,
            requestedPattern: resolved.requestedPattern,
            superseded: resolved.superseded,
            failedConstraints: ['total protein'],
            reason: 'Total protein is 0 g; add a positive amount of protein food so a fixed-protein score can be optimized.',
        };
    }

    // Check protein equality feasibility directly against food bounds for clear diagnostics.
    let minProt = 0;
    let maxProt = 0;
    for (const it of items) {
        minProt += it.minGrams * it.proteinPerG;
        if (it.proteinPerG > 0) {
            maxProt = it.maxGrams === Infinity ? Infinity : maxProt + it.maxGrams * it.proteinPerG;
        }
    }

    if (targetProteinG < minProt - SOLVER_TOLERANCES.feasibility) {
        return {
            mode: 'bestScore',
            status: 'infeasible',
            feasible: false,
            targetProteinG,
            patternKey: resolved.patternKey,
            requestedPattern: resolved.requestedPattern,
            superseded: resolved.superseded,
            failedConstraints: ['total protein'],
            reason: `Total protein cannot stay at ${targetProteinG.toFixed(2)} g with these bounds: locked and minimum food amounts already supply ${minProt.toFixed(2)} g of protein.`,
        };
    }

    if (targetProteinG > maxProt + SOLVER_TOLERANCES.feasibility) {
        return {
            mode: 'bestScore',
            status: 'infeasible',
            feasible: false,
            targetProteinG,
            patternKey: resolved.patternKey,
            requestedPattern: resolved.requestedPattern,
            superseded: resolved.superseded,
            failedConstraints: ['total protein'],
            reason: `Total protein cannot reach ${targetProteinG.toFixed(2)} g with these bounds: maximum food amounts can supply at most ${maxProt.toFixed(2)} g of protein.`,
        };
    }

    // Decision vector: [x_0, ..., x_{k-1}, t], maximizing t.
    // Normalize each constraint row by r_j * P (and protein row by P) for O(1) conditioning.
    const k = items.length;
    const c = new Array(k + 1).fill(0);
    c[k] = 1;

    const bounds = items.map((it) => ({ min: it.minGrams, max: it.maxGrams }));
    bounds.push({ min: 0, max: Infinity });

    const varNames = items.map((it) => it.description);
    varNames.push('amino acid score t');

    const constraints = [];

    // Protein equality: sum_i (p_i / P) * x_i = 1.
    const protCoeffs = new Array(k + 1).fill(0);
    for (let i = 0; i < k; i += 1) {
        protCoeffs[i] = items[i].proteinPerG / targetProteinG;
    }
    constraints.push({
        coeffs: protCoeffs,
        op: '=',
        rhs: 1,
        name: 'total protein',
    });

    // Scored amino acid inequalities: sum_i (a_ij / (r_j * P)) * x_i - t >= 0.
    for (const aa of SCORED_AMINO_ACIDS) {
        const denom = patternValues[aa] * targetProteinG;
        const coeffs = new Array(k + 1).fill(0);
        for (let i = 0; i < k; i += 1) {
            coeffs[i] = items[i].aaMgPerG[aa] / denom;
        }
        coeffs[k] = -1;
        constraints.push({
            coeffs,
            op: '>=',
            rhs: 0,
            name: SCORED_READABLE_NAMES[aa],
        });
    }

    const sol = solveSimplex({
        sense: 'max',
        c,
        constraints,
        bounds,
        varNames,
    });

    if (sol.status !== 'optimal') {
        const reason = sol.status === 'unbounded'
            ? `Amino acid score is unbounded because a zero-protein food supplies amino acids without an upper bound.`
            : sol.reason;
        return {
            mode: 'bestScore',
            status: sol.status,
            feasible: false,
            targetProteinG,
            patternKey: resolved.patternKey,
            requestedPattern: resolved.requestedPattern,
            superseded: resolved.superseded,
            failedConstraints: sol.failedConstraints,
            reason,
        };
    }

    const suggestedGrams = sol.x.slice(0, k);
    const suggestedTotals = summarizeDayAtAmounts(items, suggestedGrams);
    const currentScoreInfo = currentTotals.totalProtein > 0
        ? computeRatiosAndLimiting(currentTotals.aminoMg, currentTotals.totalProtein, patternValues)
        : null;
    const suggestedScoreInfo = computeRatiosAndLimiting(suggestedTotals.aminoMg, targetProteinG, patternValues);

    let note = null;
    if (suggestedScoreInfo.score < 1 - SOLVER_TOLERANCES.feasibility) {
        const limName = SCORED_READABLE_NAMES[suggestedScoreInfo.limiting] || suggestedScoreInfo.limiting;
        note = `${limName} cannot reach 100% of the pattern with these foods and bounds (best achievable score: ${(suggestedScoreInfo.score * 100).toFixed(2)}%).`;
    }

    return {
        mode: 'bestScore',
        status: 'optimal',
        feasible: true,
        patternKey: resolved.patternKey,
        requestedPattern: resolved.requestedPattern,
        superseded: resolved.superseded,
        targetProteinG,
        score: sol.objective,
        limiting: suggestedScoreInfo.limiting,
        tied: suggestedScoreInfo.tied,
        ratios: suggestedScoreInfo.ratios,
        currentScore: currentScoreInfo ? currentScoreInfo.score : null,
        currentLimiting: currentScoreInfo ? currentScoreInfo.limiting : null,
        totals: suggestedTotals,
        currentTotals,
        amounts: buildAmountRows(items, suggestedGrams),
        iterations: sol.iterations,
        note,
        reason: null,
    };
}

// ---------------------------------------------------------------------------
// Mode 2: Meet daily requirements with the least energy.
// ---------------------------------------------------------------------------

function solveLeastEnergy(items, options) {
    const bodyWeightKg = isFiniteNumber(options.bodyWeightKg)
        ? options.bodyWeightKg
        : normalizeBodyWeightKg(options.bodyWeight, options.bodyWeightUnit || 'kg');
    const ageGroup = options.ageGroup || '>18y';
    const report = options.report || 'fao2013';
    const req = requirements(bodyWeightKg, ageGroup, report);

    // Check every amino acid requirement directly against the maximum achievable
    // intake under the current bounds so infeasible cases name the exact AA(s).
    const unmeetable = [];
    for (const aa of SCORED_AMINO_ACIDS) {
        const needed = req.mgPerDay[aa];
        let maxPossible = 0;
        for (const it of items) {
            if (it.aaMgPerG[aa] > 0) {
                if (it.maxGrams === Infinity) {
                    maxPossible = Infinity;
                    break;
                }
                maxPossible += it.maxGrams * it.aaMgPerG[aa];
            }
        }
        if (maxPossible < needed - SOLVER_TOLERANCES.feasibility) {
            unmeetable.push({
                aa,
                label: SCORED_READABLE_NAMES[aa],
                requiredMg: needed,
                maxPossibleMg: maxPossible,
            });
        }
    }

    if (unmeetable.length > 0) {
        const details = unmeetable.map((u) => {
            if (u.maxPossibleMg <= SOLVER_TOLERANCES.feasibility) {
                return `${u.label} cannot reach the daily requirement (${u.requiredMg.toFixed(1)} mg) because no food in the list supplies it within these bounds`;
            }
            return `${u.label} cannot reach the daily requirement (${u.requiredMg.toFixed(1)} mg) with these bounds (maximum possible: ${u.maxPossibleMg.toFixed(1)} mg)`;
        });
        return {
            mode: 'leastEnergy',
            status: 'infeasible',
            feasible: false,
            bodyWeightKg,
            ageGroup,
            requirements: req,
            failedConstraints: unmeetable.map((u) => u.label),
            unmeetable,
            reason: `${details.join('; ')}.`,
        };
    }

    const k = items.length;
    const c = items.map((it) => it.energyPerG);
    const bounds = items.map((it) => ({ min: it.minGrams, max: it.maxGrams }));
    const varNames = items.map((it) => it.description);

    // Normalize each requirement row by requirement_j > 0: sum_i (a_ij / req_j) x_i >= 1.
    const constraints = SCORED_AMINO_ACIDS.map((aa) => {
        const needed = req.mgPerDay[aa];
        return {
            coeffs: items.map((it) => it.aaMgPerG[aa] / needed),
            op: '>=',
            rhs: 1,
            name: `${SCORED_READABLE_NAMES[aa]} daily requirement`,
        };
    });

    const sol = solveSimplex({
        sense: 'min',
        c,
        constraints,
        bounds,
        varNames,
    });

    if (sol.status !== 'optimal') {
        return {
            mode: 'leastEnergy',
            status: sol.status,
            feasible: false,
            bodyWeightKg,
            ageGroup,
            requirements: req,
            failedConstraints: sol.failedConstraints,
            reason: sol.reason,
        };
    }

    const suggestedGrams = sol.x;
    const currentTotals = summarizeDayAtAmounts(items, items.map((it) => it.currentGrams));
    const suggestedTotals = summarizeDayAtAmounts(items, suggestedGrams);

    const requirementStatus = {};
    for (const aa of SCORED_AMINO_ACIDS) {
        const intakeMg = suggestedTotals.aminoMg[aa];
        const requiredMg = req.mgPerDay[aa];
        requirementStatus[aa] = {
            intakeMg,
            requiredMg,
            ratio: intakeMg / requiredMg,
            met: intakeMg >= requiredMg - SOLVER_TOLERANCES.feasibility,
        };
    }

    return {
        mode: 'leastEnergy',
        status: 'optimal',
        feasible: true,
        bodyWeightKg,
        ageGroup,
        requirements: req,
        totalEnergyKcal: sol.objective,
        currentEnergyKcal: currentTotals.totalEnergy,
        totals: suggestedTotals,
        currentTotals,
        requirementStatus,
        amounts: buildAmountRows(items, suggestedGrams),
        iterations: sol.iterations,
        reason: null,
    };
}

// ---------------------------------------------------------------------------
// Mode 3: Fix the limiting one (fewest extra grams of one food alone).
// ---------------------------------------------------------------------------

// Formats a short, non-repeating summary of scored amino acids against the
// 9-acid pattern, naming them directly when 3 or fewer and summarizing when long.
function formatScoredSetSummary(aaKeys, total = SCORED_AMINO_ACIDS.length) {
    if (aaKeys.length <= 3) {
        return formatList(aaKeys.map((aa) => SCORED_READABLE_NAMES[aa]));
    }
    if (aaKeys.length === total) {
        return `all ${total} scored amino acids`;
    }
    const others = SCORED_AMINO_ACIDS.filter((aa) => !aaKeys.includes(aa));
    if (others.length <= 3) {
        const exceptNames = others.map((aa) => SCORED_READABLE_NAMES[aa]);
        return `${aaKeys.length} of ${total} scored amino acids (all except ${formatList(exceptNames)})`;
    }
    const names = aaKeys.map((aa) => SCORED_READABLE_NAMES[aa]);
    return `${aaKeys.length} of ${total} scored amino acids (${formatList(names)})`;
}

// Explains why adding a food cannot reach 100% when it is at or below the
// pattern for one or more currently short amino acids.
function formatBlockedReason(blockedBy, belowPattern) {
    const summary = blockedBy.length <= 3
        ? formatScoredSetSummary(blockedBy)
        : formatScoredSetSummary(belowPattern);
    return `Cannot: this food is at or below the pattern for ${summary}.`;
}

function evaluateSingleFoodFix(items, foodIdx, currentTotals, patternValues) {
    const it = items[foodIdx];
    const P0 = currentTotals.totalProtein;
    const tol = SOLVER_TOLERANCES.feasibility;

    const deficit = {};
    const surplus = {};
    const blockedBy = [];
    const belowPattern = [];
    let low = 0;
    let lowBy = null;
    let high = Infinity;
    let highBy = null;

    for (const aa of SCORED_AMINO_ACIDS) {
        const d = patternValues[aa] * P0 - currentTotals.aminoMg[aa];
        const s = it.aaMgPerG[aa] - patternValues[aa] * it.proteinPerG;
        deficit[aa] = d;
        surplus[aa] = s;

        if (s > tol) {
            if (d > tol) {
                const need = d / s;
                if (need > low) {
                    low = need;
                    lowBy = aa;
                }
            }
        } else if (s < -tol) {
            belowPattern.push(aa);
            if (d > tol) {
                blockedBy.push(aa);
            } else {
                const cap = d / s;
                if (cap < high) {
                    high = cap;
                    highBy = aa;
                }
            }
        } else {
            belowPattern.push(aa);
            if (d > tol) {
                blockedBy.push(aa);
            }
        }
    }

    const base = {
        index: it.index,
        fdcId: it.fdcId,
        description: it.description,
        locked: it.locked,
        currentGrams: it.currentGrams,
        maxGrams: it.maxGrams,
    };

    if (it.locked) {
        return {
            ...base,
            canFix: false,
            extraGrams: null,
            suggestedGrams: it.currentGrams,
            requiredExtraGrams: null,
            resultingScore: null,
            resultingProteinG: null,
            resultingEnergyKcal: null,
            reason: 'Locked at its current amount.',
        };
    }

    if (it.maxGrams < it.currentGrams - tol) {
        return {
            ...base,
            canFix: false,
            extraGrams: null,
            suggestedGrams: it.currentGrams,
            requiredExtraGrams: null,
            resultingScore: null,
            resultingProteinG: null,
            resultingEnergyKcal: null,
            reason: `Current amount (${it.currentGrams.toFixed(1)} g) already exceeds the maximum bound (${it.maxGrams.toFixed(1)} g).`,
        };
    }

    const maxExtra = it.maxGrams === Infinity ? Infinity : Math.max(0, it.maxGrams - it.currentGrams);

    // Solve the exact 1-variable LP via solveSimplex:
    // minimize delta subject to delta * (a_ij - r_j * p_i) >= r_j * P0 - A0_j, 0 <= delta <= maxExtra.
    const constraints = SCORED_AMINO_ACIDS.map((aa) => ({
        coeffs: [surplus[aa]],
        op: '>=',
        rhs: deficit[aa],
        name: SCORED_READABLE_NAMES[aa],
    }));
    const lpSol = solveSimplex({
        sense: 'min',
        c: [1],
        constraints,
        bounds: [{ min: 0, max: maxExtra }],
        varNames: [`extra grams of ${it.description}`],
    });

    if (lpSol.status !== 'optimal') {
        let reason;
        let requiredExtraGrams = null;
        if (blockedBy.length > 0) {
            reason = formatBlockedReason(blockedBy, belowPattern);
        } else if (low > high + tol) {
            const lowName = SCORED_READABLE_NAMES[lowBy] || lowBy;
            const highName = SCORED_READABLE_NAMES[highBy] || highBy;
            reason = `Bringing ${lowName} to 100% would take ${low.toFixed(1)} g extra, which drops ${highName} below the pattern (limit ${high.toFixed(1)} g).`;
        } else if (low > maxExtra + tol) {
            requiredExtraGrams = low;
            reason = `Would need ${low.toFixed(1)} g extra (total ${(it.currentGrams + low).toFixed(1)} g), exceeding the maximum bound of ${it.maxGrams.toFixed(1)} g.`;
        } else {
            reason = lpSol.reason || 'Cannot bring all scored amino acids to 100% of the pattern.';
        }
        return {
            ...base,
            canFix: false,
            extraGrams: null,
            suggestedGrams: it.currentGrams,
            requiredExtraGrams,
            resultingScore: null,
            resultingProteinG: null,
            resultingEnergyKcal: null,
            reason,
        };
    }

    const extraGrams = lpSol.x[0];
    const newAmounts = items.map((item, idx) => (idx === foodIdx ? item.currentGrams + extraGrams : item.currentGrams));
    const newTotals = summarizeDayAtAmounts(items, newAmounts);
    const newScore = computeRatiosAndLimiting(newTotals.aminoMg, newTotals.totalProtein, patternValues);

    return {
        ...base,
        canFix: true,
        extraGrams,
        suggestedGrams: it.currentGrams + extraGrams,
        requiredExtraGrams: extraGrams,
        resultingScore: newScore.score,
        resultingLimiting: newScore.limiting,
        resultingProteinG: newTotals.totalProtein,
        resultingEnergyKcal: newTotals.totalEnergy,
        amounts: buildAmountRows(items, newAmounts),
        reason: null,
    };
}

function solveFixLimiting(items, options) {
    const resolved = resolvePattern(options.pattern !== undefined ? options.pattern : (options.patternKey || DEFAULT_PATTERN_KEY));
    const patternValues = resolved.values;

    const currentGrams = items.map((it) => it.currentGrams);
    const currentTotals = summarizeDayAtAmounts(items, currentGrams);

    if (currentTotals.totalProtein <= 0) {
        return {
            mode: 'fixLimiting',
            status: 'infeasible',
            feasible: false,
            patternKey: resolved.patternKey,
            requestedPattern: resolved.requestedPattern,
            superseded: resolved.superseded,
            failedConstraints: ['total protein'],
            candidates: [],
            reason: 'Current day protein is 0 g; add a positive amount of protein food before fixing a limiting amino acid.',
        };
    }

    const currentScoreInfo = computeRatiosAndLimiting(currentTotals.aminoMg, currentTotals.totalProtein, patternValues);

    if (currentScoreInfo.score >= 1 - SOLVER_TOLERANCES.feasibility) {
        const candidates = items.map((it) => ({
            index: it.index,
            fdcId: it.fdcId,
            description: it.description,
            locked: it.locked,
            currentGrams: it.currentGrams,
            maxGrams: it.maxGrams,
            canFix: true,
            extraGrams: 0,
            suggestedGrams: it.currentGrams,
            requiredExtraGrams: 0,
            resultingScore: currentScoreInfo.score,
            resultingLimiting: currentScoreInfo.limiting,
            resultingProteinG: currentTotals.totalProtein,
            resultingEnergyKcal: currentTotals.totalEnergy,
            amounts: buildAmountRows(items, currentGrams),
            reason: 'Day already reaches 100% of the pattern (0 extra g needed).',
        }));

        return {
            mode: 'fixLimiting',
            status: 'optimal',
            feasible: true,
            alreadyComplete: true,
            patternKey: resolved.patternKey,
            requestedPattern: resolved.requestedPattern,
            superseded: resolved.superseded,
            currentScore: currentScoreInfo.score,
            currentLimiting: currentScoreInfo.limiting,
            currentRatios: currentScoreInfo.ratios,
            currentTotals,
            candidates,
            best: candidates[0],
            amounts: buildAmountRows(items, currentGrams),
            reason: null,
        };
    }

    const evaluated = items.map((_, i) => evaluateSingleFoodFix(items, i, currentTotals, patternValues));
    const feasibleCandidates = evaluated
        .filter((c) => c.canFix)
        .sort((a, b) => (a.extraGrams !== b.extraGrams ? a.extraGrams - b.extraGrams : a.index - b.index));
    const infeasibleCandidates = evaluated.filter((c) => !c.canFix);
    const ranked = [...feasibleCandidates, ...infeasibleCandidates];

    if (feasibleCandidates.length === 0) {
        const shortKeys = SCORED_AMINO_ACIDS
            .filter((aa) => currentScoreInfo.ratios[aa] < 1 - SOLVER_TOLERANCES.feasibility);
        const shortAas = shortKeys.map((aa) => SCORED_READABLE_NAMES[aa]);
        return {
            mode: 'fixLimiting',
            status: 'infeasible',
            feasible: false,
            alreadyComplete: false,
            patternKey: resolved.patternKey,
            requestedPattern: resolved.requestedPattern,
            superseded: resolved.superseded,
            currentScore: currentScoreInfo.score,
            currentLimiting: currentScoreInfo.limiting,
            currentRatios: currentScoreInfo.ratios,
            currentTotals,
            candidates: ranked,
            best: null,
            failedConstraints: shortAas,
            reason: `No single food in the list can bring ${formatScoredSetSummary(shortKeys)} to 100% of the pattern with these bounds.`,
        };
    }

    const best = feasibleCandidates[0];
    return {
        mode: 'fixLimiting',
        status: 'optimal',
        feasible: true,
        alreadyComplete: false,
        patternKey: resolved.patternKey,
        requestedPattern: resolved.requestedPattern,
        superseded: resolved.superseded,
        currentScore: currentScoreInfo.score,
        currentLimiting: currentScoreInfo.limiting,
        currentRatios: currentScoreInfo.ratios,
        currentTotals,
        candidates: ranked,
        best,
        amounts: best.amounts,
        reason: null,
    };
}

// ---------------------------------------------------------------------------
// Public entry point.
// ---------------------------------------------------------------------------

// Optimizes a day's food list in one of three modes: 'bestScore', 'leastEnergy',
// or 'fixLimiting'. Never mutates dayList and never fills null nutrient values.
export function optimize(options) {
    if (!options || typeof options !== 'object') {
        throw new TypeError('optimize() expects an options object.');
    }
    const { mode, dayList, bounds } = options;
    if (!COMBINER_MODES.includes(mode)) {
        throw new RangeError(`Unknown combiner mode "${mode}". Expected one of: ${COMBINER_MODES.join(', ')}.`);
    }
    if (!Array.isArray(dayList)) {
        throw new TypeError('options.dayList must be an array of { food, amount, unit } entries.');
    }
    if (dayList.length === 0) {
        return {
            mode,
            status: 'empty',
            feasible: false,
            failedConstraints: [],
            reason: 'Add at least one food to the day list before running the combiner.',
        };
    }

    // Hard Rule 1: refuse if any food has null for a nutrient this mode depends on.
    const missing = checkMissingNutrients(dayList, mode);
    if (missing.length > 0) {
        return buildMissingDataResponse(mode, missing);
    }

    const prepared = prepareFoods(dayList, bounds);
    if (prepared.error) {
        return { mode, ...prepared.error };
    }

    if (mode === 'bestScore') {
        return solveBestScore(prepared.items, options);
    }
    if (mode === 'leastEnergy') {
        return solveLeastEnergy(prepared.items, options);
    }
    return solveFixLimiting(prepared.items, options);
}

const combinerApi = {
    optimize,
    solveSimplex,
    checkMissingNutrients,
    COMBINER_MODES,
    COMBINER_DEFAULT_BOUNDS,
    SOLVER_TOLERANCES,
};

if (typeof window !== 'undefined') {
    window.AminoAcidLab = window.AminoAcidLab || {};
    Object.assign(window.AminoAcidLab, combinerApi);
}

export default combinerApi;
