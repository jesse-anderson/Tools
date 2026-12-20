// Pure day-aggregation layer for Amino Acid Lab.
//
// No DOM, no network, no imports. Turns a day's list of foods and amounts into
// totals and basis conversions while preserving the distinction between null
// (no USDA data) and 0 (measured absence), and carries other compounds by
// source without merging sources or mixing them into protein totals.

export const AMINO_ACIDS = Object.freeze([
    'tryptophan',
    'threonine',
    'isoleucine',
    'leucine',
    'lysine',
    'methionine',
    'cystine',
    'phenylalanine',
    'tyrosine',
    'valine',
    'histidine',
    'arginine',
    'alanine',
    'aspartic_acid',
    'glutamic_acid',
    'glycine',
    'proline',
    'serine',
    'hydroxyproline',
]);

export const SCORED_AMINO_ACIDS = Object.freeze(AMINO_ACIDS.slice(0, 11));
export const SCALAR_NUTRIENTS = Object.freeze(['protein', 'water', 'energy']);
export const AMOUNT_UNITS = Object.freeze(['g', 'oz', 'lb', 'portion']);
export const BODY_WEIGHT_UNITS = Object.freeze(['kg', 'lb']);

// Exact mass definitions (not measurements). LB_TO_KG matches amino-acid-engine.js.
export const OZ_TO_G = 28.349523125;
export const LB_TO_G = 453.59237;
export const LB_TO_KG = 0.45359237;

// Maps USDA full lowercase names to the 3-letter keys used by amino-acid-engine.js.
export const ENGINE_AMINO_KEYS = Object.freeze({
    histidine: 'His',
    isoleucine: 'Ile',
    leucine: 'Leu',
    lysine: 'Lys',
    methionine: 'Met',
    cystine: 'Cys',
    phenylalanine: 'Phe',
    tyrosine: 'Tyr',
    threonine: 'Thr',
    tryptophan: 'Trp',
    valine: 'Val',
});

// ---------------------------------------------------------------------------
// Named error types for invalid amounts, units, and portion indices.
// ---------------------------------------------------------------------------

export class UnknownUnitError extends RangeError {
    constructor(unit, expected = AMOUNT_UNITS) {
        super(`Unknown unit: "${unit}". Expected one of ${expected.join(', ')}.`);
        this.name = 'UnknownUnitError';
        this.code = 'UNKNOWN_UNIT';
        this.unit = unit;
    }
}

export class InvalidAmountError extends RangeError {
    constructor(amount, message) {
        super(message || `Amount must be a non-negative finite number (got ${amount}).`);
        this.name = 'InvalidAmountError';
        this.code = 'INVALID_AMOUNT';
        this.amount = amount;
    }
}

export class InvalidPortionIndexError extends RangeError {
    constructor(portionIndex, message) {
        super(message || `Invalid portion index: ${portionIndex}.`);
        this.name = 'InvalidPortionIndexError';
        this.code = 'INVALID_PORTION_INDEX';
        this.portionIndex = portionIndex;
    }
}

function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
}

// ---------------------------------------------------------------------------
// Amount and body-weight normalization.
// ---------------------------------------------------------------------------

// Converts an entry amount in g, oz, lb, or portion to grams.
export function normalizeAmount(food, amount, unit, portionIndex) {
    if (!isFiniteNumber(amount) || amount < 0) {
        throw new InvalidAmountError(amount);
    }
    if (typeof unit !== 'string' || !AMOUNT_UNITS.includes(unit)) {
        throw new UnknownUnitError(unit, AMOUNT_UNITS);
    }
    if (unit === 'g') {
        return amount;
    }
    if (unit === 'oz') {
        return amount * OZ_TO_G;
    }
    if (unit === 'lb') {
        return amount * LB_TO_G;
    }

    if (!food || typeof food !== 'object' || !Array.isArray(food.portions)) {
        throw new InvalidPortionIndexError(portionIndex, 'Food has no portions array.');
    }
    if (!Number.isInteger(portionIndex) || portionIndex < 0 || portionIndex >= food.portions.length) {
        throw new InvalidPortionIndexError(
            portionIndex,
            `Portion index ${portionIndex} out of range for food with ${food.portions.length} portions.`
        );
    }
    const portion = food.portions[portionIndex];
    if (!portion || typeof portion !== 'object' || !isFiniteNumber(portion.grams) || portion.grams <= 0) {
        throw new InvalidPortionIndexError(
            portionIndex,
            `Portion at index ${portionIndex} does not have a positive finite gram weight.`
        );
    }
    return amount * portion.grams;
}

// Converts body weight in kg or lb to kg once, using the exact LB_TO_KG factor.
export function normalizeBodyWeightKg(bodyWeight, unit = 'kg') {
    if (!isFiniteNumber(bodyWeight) || bodyWeight <= 0) {
        throw new InvalidAmountError(
            bodyWeight,
            `Body weight must be a positive finite number (got ${bodyWeight}).`
        );
    }
    if (unit === 'kg') {
        return bodyWeight;
    }
    if (unit === 'lb') {
        return bodyWeight * LB_TO_KG;
    }
    throw new UnknownUnitError(unit, BODY_WEIGHT_UNITS);
}

// ---------------------------------------------------------------------------
// Day aggregation.
// ---------------------------------------------------------------------------

function validateNutrientValue(value, label) {
    if (value === null || value === undefined) {
        return null;
    }
    if (!isFiniteNumber(value) || value < 0) {
        throw new RangeError(`Food value for ${label} must be a non-negative finite number or null.`);
    }
    return value;
}

function makeAccumulator() {
    return { sum: 0, covered: 0, missing: 0, hasValue: false };
}

function pushAccumulator(acc, per100g, grams) {
    if (per100g === null) {
        acc.missing += grams;
        return null;
    }
    const contribution = per100g * (grams / 100);
    acc.sum += contribution;
    acc.covered += grams;
    acc.hasValue = true;
    return contribution;
}

function finalizeAccumulator(acc) {
    return {
        total: acc.hasValue ? acc.sum : null,
        covered: acc.covered,
        missing: acc.missing,
    };
}

// Sums a day's foods into per-food contributions, day totals, and coverage.
// Null values are tracked in missing grams and never coerced to zero; a total
// is null when no food in the list had a value for that nutrient.
export function aggregate(dayList) {
    if (!Array.isArray(dayList)) {
        throw new TypeError('dayList must be an array of { food, amount, unit } entries.');
    }

    const scalarAcc = {
        protein: makeAccumulator(),
        water: makeAccumulator(),
        energy: makeAccumulator(),
    };
    const aminoAcc = {};
    for (const aa of AMINO_ACIDS) {
        aminoAcc[aa] = makeAccumulator();
    }

    let totalGrams = 0;
    const foods = [];

    for (let i = 0; i < dayList.length; i += 1) {
        const entry = dayList[i];
        if (!entry || typeof entry !== 'object') {
            throw new TypeError(`dayList[${i}] must be an object.`);
        }
        const { food, amount, unit, portionIndex } = entry;
        if (!food || typeof food !== 'object' || !food.amino || typeof food.amino !== 'object') {
            throw new TypeError(`dayList[${i}].food must be a food object with an amino map.`);
        }

        const grams = normalizeAmount(food, amount, unit, portionIndex);
        totalGrams += grams;

        const proteinVal = validateNutrientValue(food.protein, 'protein');
        const waterVal = validateNutrientValue(food.water, 'water');
        const energyVal = validateNutrientValue(food.energy, 'energy');

        const proteinContrib = pushAccumulator(scalarAcc.protein, proteinVal, grams);
        const waterContrib = pushAccumulator(scalarAcc.water, waterVal, grams);
        const energyContrib = pushAccumulator(scalarAcc.energy, energyVal, grams);

        const foodAmino = {};
        for (const aa of AMINO_ACIDS) {
            const val = validateNutrientValue(food.amino[aa], aa);
            foodAmino[aa] = pushAccumulator(aminoAcc[aa], val, grams);
        }

        foods.push({
            index: i,
            fdcId: food.fdcId !== undefined ? food.fdcId : null,
            description: food.description !== undefined ? food.description : '',
            amount,
            unit,
            portionIndex: unit === 'portion' ? portionIndex : null,
            grams,
            protein: proteinContrib,
            water: waterContrib,
            energy: energyContrib,
            amino: foodAmino,
            shares: {},
        });
    }

    const protein = finalizeAccumulator(scalarAcc.protein);
    const water = finalizeAccumulator(scalarAcc.water);
    const energy = finalizeAccumulator(scalarAcc.energy);

    const amino = {};
    for (const aa of AMINO_ACIDS) {
        amino[aa] = finalizeAccumulator(aminoAcc[aa]);
    }

    for (const item of foods) {
        for (const aa of AMINO_ACIDS) {
            const contrib = item.amino[aa];
            const dayTotal = amino[aa].total;
            if (contrib === null || dayTotal === null || dayTotal === 0) {
                item.shares[aa] = null;
            } else {
                item.shares[aa] = contrib / dayTotal;
            }
        }
    }

    return {
        totalGrams,
        totalProtein: protein.total,
        totalWater: water.total,
        totalEnergy: energy.total,
        protein,
        water,
        energy,
        amino,
        foods,
    };
}

// ---------------------------------------------------------------------------
// Sulfur (Met + Cys) and aromatic (Phe + Tyr) pairs.
// ---------------------------------------------------------------------------

function extractAminoValue(source, key) {
    if (!source || typeof source !== 'object') {
        throw new TypeError('totals must be an object.');
    }
    const container = source.amino && typeof source.amino === 'object' ? source.amino : source;
    const raw = container[key];
    if (raw === null || raw === undefined) {
        return null;
    }
    if (typeof raw === 'object' && 'total' in raw) {
        return raw.total === null || raw.total === undefined ? null : raw.total;
    }
    if (!isFiniteNumber(raw)) {
        throw new RangeError(`Amino acid value for ${key} must be a finite number or null.`);
    }
    return raw;
}

function pairCoverage(totals, firstKey, secondKey) {
    if (!totals || !Array.isArray(totals.foods)) {
        return null;
    }
    let covered = 0;
    let missing = 0;
    for (const item of totals.foods) {
        const a = item.amino ? item.amino[firstKey] : null;
        const b = item.amino ? item.amino[secondKey] : null;
        if (a !== null && a !== undefined && b !== null && b !== undefined) {
            covered += item.grams;
        } else {
            missing += item.grams;
        }
    }
    return { covered, missing };
}

// Computes SAA (methionine + cystine) and AAA (phenylalanine + tyrosine).
// Returns null for a pair whenever either member is null.
export function sulfurAndAromatic(totals) {
    const met = extractAminoValue(totals, 'methionine');
    const cys = extractAminoValue(totals, 'cystine');
    const phe = extractAminoValue(totals, 'phenylalanine');
    const tyr = extractAminoValue(totals, 'tyrosine');

    const SAA = met === null || cys === null ? null : met + cys;
    const AAA = phe === null || tyr === null ? null : phe + tyr;

    const coverage = Array.isArray(totals.foods)
        ? {
            SAA: pairCoverage(totals, 'methionine', 'cystine'),
            AAA: pairCoverage(totals, 'phenylalanine', 'tyrosine'),
        }
        : null;

    return { SAA, AAA, coverage };
}

// ---------------------------------------------------------------------------
// Basis conversions: per g protein, per kg/lb body weight, per 1000 kcal,
// and per 100 g food weight.
// ---------------------------------------------------------------------------

function requireAggregateTotals(totals) {
    if (!totals || typeof totals !== 'object' || !totals.amino || typeof totals.amino !== 'object') {
        throw new TypeError('Expected a totals object returned by aggregate().');
    }
    return totals;
}

function readTotalScalar(totals, key) {
    const entry = totals[key];
    if (entry && typeof entry === 'object' && 'total' in entry) {
        return entry.total;
    }
    const fallbackKey = `total${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    return totals[fallbackKey] !== undefined ? totals[fallbackKey] : null;
}

function scaleAminoTotals(totals, multiplier) {
    const amino = {};
    for (const aa of AMINO_ACIDS) {
        const val = extractAminoValue(totals, aa);
        amino[aa] = (val === null || multiplier === null) ? null : val * multiplier;
    }
    const pairs = sulfurAndAromatic(amino);
    return { amino, SAA: pairs.SAA, AAA: pairs.AAA };
}

// Scoring basis: mg of each amino acid (plus SAA and AAA) per g of summed protein.
export function perGramProtein(totals) {
    requireAggregateTotals(totals);
    const proteinGrams = readTotalScalar(totals, 'protein');
    const multiplier = (isFiniteNumber(proteinGrams) && proteinGrams > 0)
        ? 1000 / proteinGrams
        : null;
    const { amino, SAA, AAA } = scaleAminoTotals(totals, multiplier);
    return {
        unit: 'mg/g protein',
        proteinGrams,
        amino,
        SAA,
        AAA,
    };
}

// Maps a perGramProtein() result or aggregate() totals to the 3-letter keys
// expected by amino-acid-engine.js scoreProtein(). Leaves null values as null.
export function toScoringProfile(input) {
    if (!input || typeof input !== 'object') {
        throw new TypeError('toScoringProfile() expects a perGramProtein() or aggregate() object.');
    }
    const mgBasis = input.unit === 'mg/g protein' ? input : perGramProtein(input);
    const profile = {};
    for (const [fullName, shortKey] of Object.entries(ENGINE_AMINO_KEYS)) {
        profile[shortKey] = mgBasis.amino[fullName];
    }
    profile.SAA = mgBasis.SAA;
    profile.AAA = mgBasis.AAA;
    return profile;
}

// Daily intake per kg of body weight (amino acids in mg/kg/day; macros in g or kcal/kg/day).
export function perKgBodyWeight(totals, bodyWeight, unit = 'kg') {
    requireAggregateTotals(totals);
    const bodyWeightKg = normalizeBodyWeightKg(bodyWeight, unit);
    const { amino, SAA, AAA } = scaleAminoTotals(totals, 1000 / bodyWeightKg);

    const proteinTotal = readTotalScalar(totals, 'protein');
    const waterTotal = readTotalScalar(totals, 'water');
    const energyTotal = readTotalScalar(totals, 'energy');

    return {
        unit: 'mg/kg/day',
        units: Object.freeze({
            amino: 'mg/kg/day',
            protein: 'g/kg/day',
            water: 'g/kg/day',
            energy: 'kcal/kg/day',
        }),
        bodyWeightKg,
        amino,
        SAA,
        AAA,
        protein: proteinTotal === null ? null : proteinTotal / bodyWeightKg,
        water: waterTotal === null ? null : waterTotal / bodyWeightKg,
        energy: energyTotal === null ? null : energyTotal / bodyWeightKg,
    };
}

// Daily intake per lb of body weight (amino acids in mg/lb/day; macros in g or kcal/lb/day).
// Derived through LB_TO_KG after converting body weight once so perLb = perKg * LB_TO_KG.
export function perLbBodyWeight(totals, bodyWeight, unit = 'kg') {
    requireAggregateTotals(totals);
    const bodyWeightKg = normalizeBodyWeightKg(bodyWeight, unit);
    const bodyWeightLb = bodyWeightKg / LB_TO_KG;
    const { amino, SAA, AAA } = scaleAminoTotals(totals, (1000 / bodyWeightKg) * LB_TO_KG);

    const proteinTotal = readTotalScalar(totals, 'protein');
    const waterTotal = readTotalScalar(totals, 'water');
    const energyTotal = readTotalScalar(totals, 'energy');

    return {
        unit: 'mg/lb/day',
        units: Object.freeze({
            amino: 'mg/lb/day',
            protein: 'g/lb/day',
            water: 'g/lb/day',
            energy: 'kcal/lb/day',
        }),
        bodyWeightKg,
        bodyWeightLb,
        amino,
        SAA,
        AAA,
        protein: proteinTotal === null ? null : (proteinTotal / bodyWeightKg) * LB_TO_KG,
        water: waterTotal === null ? null : (waterTotal / bodyWeightKg) * LB_TO_KG,
        energy: energyTotal === null ? null : (energyTotal / bodyWeightKg) * LB_TO_KG,
    };
}

// Converts body weight once and returns both per-kg and per-lb views.
export function perBodyWeight(totals, bodyWeight, unit = 'kg') {
    const bodyWeightKg = normalizeBodyWeightKg(bodyWeight, unit);
    const perKg = perKgBodyWeight(totals, bodyWeightKg, 'kg');
    const perLb = perLbBodyWeight(totals, bodyWeightKg, 'kg');
    return {
        bodyWeightKg,
        bodyWeightLb: perLb.bodyWeightLb,
        perKg,
        perLb,
    };
}

// Nutrient density per 1000 kcal of the day's summed energy (g per 1000 kcal).
export function per1000Kcal(totals) {
    requireAggregateTotals(totals);
    const energyKcal = readTotalScalar(totals, 'energy');
    const multiplier = (isFiniteNumber(energyKcal) && energyKcal > 0)
        ? 1000 / energyKcal
        : null;
    const { amino, SAA, AAA } = scaleAminoTotals(totals, multiplier);

    const proteinTotal = readTotalScalar(totals, 'protein');
    const waterTotal = readTotalScalar(totals, 'water');

    return {
        unit: 'g/1000 kcal',
        units: Object.freeze({
            amino: 'g/1000 kcal',
            protein: 'g/1000 kcal',
            water: 'g/1000 kcal',
        }),
        energyKcal,
        amino,
        SAA,
        AAA,
        protein: (proteinTotal === null || multiplier === null) ? null : proteinTotal * multiplier,
        water: (waterTotal === null || multiplier === null) ? null : waterTotal * multiplier,
    };
}

// Composition per 100 g of the day's total food weight (g or kcal per 100 g food).
export function per100gFood(totals) {
    requireAggregateTotals(totals);
    const totalGrams = totals.totalGrams;
    const multiplier = (isFiniteNumber(totalGrams) && totalGrams > 0)
        ? 100 / totalGrams
        : null;
    const { amino, SAA, AAA } = scaleAminoTotals(totals, multiplier);

    const proteinTotal = readTotalScalar(totals, 'protein');
    const waterTotal = readTotalScalar(totals, 'water');
    const energyTotal = readTotalScalar(totals, 'energy');

    return {
        unit: 'g/100 g food',
        units: Object.freeze({
            amino: 'g/100 g food',
            protein: 'g/100 g food',
            water: 'g/100 g food',
            energy: 'kcal/100 g food',
        }),
        totalGrams,
        amino,
        SAA,
        AAA,
        protein: (proteinTotal === null || multiplier === null) ? null : proteinTotal * multiplier,
        water: (waterTotal === null || multiplier === null) ? null : waterTotal * multiplier,
        energy: (energyTotal === null || multiplier === null) ? null : energyTotal * multiplier,
    };
}

// ---------------------------------------------------------------------------
// Other non-protein compounds (taurine, creatine, carnosine, etc.).
//
// Grouped by compound and then by source. Sources are never merged or averaged,
// dry-weight rows (Wu 2020) are never converted to fresh basis, and mg/100ml
// rows (Laidlaw dairy) are never converted using an assumed density. Automatic
// joining uses caller-supplied tissue_classes and other_compound_join tables
// and never reads a food's description.
// ---------------------------------------------------------------------------

function parseOptionalNumber(raw, label) {
    if (raw === '' || raw === null || raw === undefined) {
        return null;
    }
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n) || n < 0) {
        throw new RangeError(`Expected non-negative finite number or blank for ${label} (got ${raw}).`);
    }
    return n;
}

function parseMeasuredAbsence(raw) {
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'string') {
        const lower = raw.trim().toLowerCase();
        if (lower === 'true') return true;
        if (lower === 'false' || lower === '') return false;
    }
    return false;
}

function normalizeCompoundRow(raw) {
    if (!raw || typeof raw !== 'object') {
        throw new TypeError('Each other_compounds row must be an object.');
    }
    const sourceKey = String(raw.source_key !== undefined ? raw.source_key : (raw.sourceKey || '')).trim();
    const compound = String(raw.compound || '').trim();
    if (!sourceKey || !compound) {
        throw new RangeError('Each other_compounds row requires non-empty source_key and compound.');
    }
    const value = parseOptionalNumber(raw.value, `${sourceKey}/${compound}.value`);
    const measuredAbsence = parseMeasuredAbsence(
        raw.measured_absence !== undefined ? raw.measured_absence : raw.measuredAbsence
    );
    const unit = String(raw.unit || '').trim();
    const basis = String(raw.basis || '').trim();

    let finding = 'no_value';
    if (measuredAbsence && value === 0) {
        finding = 'measured_zero';
    } else if (measuredAbsence && value === null) {
        finding = 'below_detection';
    } else if (value !== null) {
        finding = 'measured';
    }

    return {
        sourceKey,
        food: String(raw.food || '').trim(),
        detail: String(raw.detail || '').trim(),
        state: String(raw.state || '').trim(),
        compound,
        value,
        unit,
        basis,
        n: parseOptionalNumber(raw.n, `${sourceKey}/${compound}.n`),
        spreadType: raw.spread_type ? String(raw.spread_type).trim() : (raw.spreadType || null),
        spread: parseOptionalNumber(raw.spread, `${sourceKey}/${compound}.spread`),
        measuredAbsence,
        finding,
        note: String(raw.note || '').trim(),
    };
}

function matchExplicitSpec(spec, row) {
    if (typeof spec === 'string') {
        return row.food.toLowerCase() === spec.trim().toLowerCase();
    }
    if (!spec || typeof spec !== 'object') {
        return false;
    }
    if (spec.source_key !== undefined && row.sourceKey.toLowerCase() !== String(spec.source_key).trim().toLowerCase()) {
        return false;
    }
    if (spec.sourceKey !== undefined && row.sourceKey.toLowerCase() !== String(spec.sourceKey).trim().toLowerCase()) {
        return false;
    }
    if (spec.food !== undefined && row.food.toLowerCase() !== String(spec.food).trim().toLowerCase()) {
        return false;
    }
    if (spec.detail !== undefined && row.detail.toLowerCase() !== String(spec.detail).trim().toLowerCase()) {
        return false;
    }
    if (spec.state !== undefined && row.state.toLowerCase() !== String(spec.state).trim().toLowerCase()) {
        return false;
    }
    return true;
}

function makeJoinKey(sourceKey, food, detail, state) {
    return [
        String(sourceKey || '').trim().toLowerCase(),
        String(food || '').trim().toLowerCase(),
        String(detail || '').trim().toLowerCase(),
        String(state || '').trim().toLowerCase(),
    ].join('\0');
}

function buildTissueMap(tissueClasses) {
    const map = new Map();
    for (const raw of tissueClasses) {
        if (!raw || typeof raw !== 'object') {
            throw new TypeError('Each tissueClasses row must be an object.');
        }
        const rawId = raw.fdc_id !== undefined ? raw.fdc_id : raw.fdcId;
        if ((typeof rawId !== 'number' && typeof rawId !== 'string') || rawId === '') continue;
        const fdcId = Number(rawId);
        if (!Number.isFinite(fdcId)) continue;
        map.set(fdcId, {
            fdcId,
            taxon: String(raw.taxon || '').trim().toLowerCase(),
            muscleCut: String(raw.muscle_cut !== undefined ? raw.muscle_cut : (raw.muscleCut || '')).trim().toLowerCase(),
            state: String(raw.state || '').trim().toLowerCase(),
            muscleMeasured: String(
                raw.muscle_measured !== undefined ? raw.muscle_measured : (raw.muscleMeasured || '')
            ).trim().toLowerCase(),
            note: raw.note !== undefined && raw.note !== null ? String(raw.note) : '',
        });
    }
    return map;
}

function buildJoinMap(joinRows) {
    const map = new Map();
    for (const raw of joinRows) {
        if (!raw || typeof raw !== 'object') {
            throw new TypeError('Each joinRows entry must be an object.');
        }
        const sourceKey = raw.source_key !== undefined ? raw.source_key : raw.sourceKey;
        const key = makeJoinKey(sourceKey, raw.food, raw.detail, raw.state);
        map.set(key, {
            taxon: String(raw.taxon || '').trim().toLowerCase(),
            muscleCut: String(raw.muscle_cut !== undefined ? raw.muscle_cut : (raw.muscleCut || '')).trim().toLowerCase(),
            srState: String(raw.sr_state !== undefined ? raw.sr_state : (raw.srState || '')).trim().toLowerCase(),
            joinsTo: String(raw.joins_to !== undefined ? raw.joins_to : (raw.joinsTo || '')).trim().toLowerCase(),
        });
    }
    return map;
}

// Applies the seven-condition join from tissue_classes.csv and other_compound_join.csv.
// Returns the extrapolation metadata when all seven hold, or null otherwise.
function matchTableJoin(tissueRec, joinRec, row) {
    if (!tissueRec || !joinRec) return null;
    if (joinRec.joinsTo !== 'sr_muscle') return null;
    if (tissueRec.muscleMeasured !== 'yes' && tissueRec.muscleMeasured !== 'basis_differs') {
        return null;
    }
    if (!tissueRec.taxon || tissueRec.taxon !== joinRec.taxon) return null;
    const cutWasAny = joinRec.muscleCut === 'any';
    if (!cutWasAny && (!tissueRec.muscleCut || tissueRec.muscleCut !== joinRec.muscleCut)) {
        return null;
    }
    if (!tissueRec.state || tissueRec.state === 'unstated' || tissueRec.state !== joinRec.srState) {
        return null;
    }
    const isMeasured = tissueRec.muscleMeasured === 'yes';
    return {
        sourceKey: row.sourceKey,
        sourceFood: row.food,
        sourceDetail: row.detail,
        sourceState: row.state,
        matchedOn: {
            taxon: tissueRec.taxon,
            muscleCut: tissueRec.muscleCut,
            state: tissueRec.state,
        },
        cutWasAny,
        basis: isMeasured ? 'measured' : 'basis_differs',
        basisNote: isMeasured ? '' : tissueRec.note,
    };
}

function matchEntryToRow(entry, tissueRec, row, joinRec, customMatcher, hasJoinTables) {
    if (customMatcher) {
        return customMatcher(entry, row)
            ? { matched: true, extrapolatedFrom: null }
            : { matched: false, extrapolatedFrom: null };
    }
    if (entry.otherCompound !== undefined && entry.otherCompound !== null) {
        const specs = Array.isArray(entry.otherCompound) ? entry.otherCompound : [entry.otherCompound];
        return specs.some((spec) => matchExplicitSpec(spec, row))
            ? { matched: true, extrapolatedFrom: null }
            : { matched: false, extrapolatedFrom: null };
    }
    if (!hasJoinTables) {
        return { matched: false, extrapolatedFrom: null };
    }
    const extrapolatedFrom = matchTableJoin(tissueRec, joinRec, row);
    return extrapolatedFrom
        ? { matched: true, extrapolatedFrom }
        : { matched: false, extrapolatedFrom: null };
}

// Reports non-protein compounds for a day grouped by compound and then by source.
// Automatic joining requires both options.tissueClasses and options.joinRows; if
// either is absent, no automatic join happens and only explicit entry.otherCompound
// specs (or options.matchRow) match. Never reads food.description to decide a match.
export function otherCompounds(dayList, rows, options = null) {
    if (!Array.isArray(dayList)) {
        throw new TypeError('dayList must be an array.');
    }
    if (!Array.isArray(rows)) {
        throw new TypeError('rows must be an array of other_compounds row objects.');
    }
    const customMatcher = options && typeof options.matchRow === 'function' ? options.matchRow : null;

    if (options && options.tissueClasses !== undefined && options.tissueClasses !== null && !Array.isArray(options.tissueClasses)) {
        throw new TypeError('options.tissueClasses must be an array when provided.');
    }
    if (options && options.joinRows !== undefined && options.joinRows !== null && !Array.isArray(options.joinRows)) {
        throw new TypeError('options.joinRows must be an array when provided.');
    }

    const hasJoinTables = Boolean(
        options && Array.isArray(options.tissueClasses) && Array.isArray(options.joinRows)
    );
    const tissueByFdcId = hasJoinTables ? buildTissueMap(options.tissueClasses) : null;
    const joinByKey = hasJoinTables ? buildJoinMap(options.joinRows) : null;

    const normalizedEntries = dayList.map((entry, index) => {
        if (!entry || typeof entry !== 'object' || !entry.food || typeof entry.food !== 'object') {
            throw new TypeError(`dayList[${index}] must be an object with a food property.`);
        }
        const grams = normalizeAmount(entry.food, entry.amount, entry.unit, entry.portionIndex);
        const fdcId = entry.food.fdcId !== undefined ? entry.food.fdcId : null;
        const numericFdcId = ((typeof fdcId === 'number' || typeof fdcId === 'string') && fdcId !== '' && Number.isFinite(Number(fdcId)))
            ? Number(fdcId)
            : null;
        const tissueRec = (tissueByFdcId && numericFdcId !== null)
            ? (tissueByFdcId.get(numericFdcId) || null)
            : null;
        return {
            index,
            entry,
            fdcId,
            tissueRec,
            description: entry.food.description !== undefined ? entry.food.description : '',
            grams,
        };
    });

    const totalGrams = normalizedEntries.reduce((acc, item) => acc + item.grams, 0);
    const normalizedRows = rows.map(normalizeCompoundRow);

    const rowsByCompound = new Map();
    for (const row of normalizedRows) {
        const joinRec = joinByKey
            ? (joinByKey.get(makeJoinKey(row.sourceKey, row.food, row.detail, row.state)) || null)
            : null;
        if (!rowsByCompound.has(row.compound)) {
            rowsByCompound.set(row.compound, []);
        }
        rowsByCompound.get(row.compound).push({ row, joinRec });
    }

    const compounds = {};

    for (const [compoundName, compoundRows] of rowsByCompound.entries()) {
        const sourceMap = new Map();
        const matchedFoodMap = new Map();
        const foodMatchFlags = new Map();
        const compoundBases = new Set();
        let compoundHasMeasuredAbsence = false;

        for (const item of normalizedEntries) {
            for (const { row, joinRec } of compoundRows) {
                if (row.finding === 'no_value') continue;
                const match = matchEntryToRow(
                    item.entry,
                    item.tissueRec,
                    row,
                    joinRec,
                    customMatcher,
                    hasJoinTables
                );
                if (!match.matched) continue;

                let dayAmountMg = null;
                let conversionNeeded = null;
                if (row.basis === 'dry') {
                    conversionNeeded = 'moisture';
                } else if (row.unit === 'mg/100ml') {
                    conversionNeeded = 'density';
                } else if (row.basis === 'fresh' && row.unit === 'mg/100g' && row.value !== null) {
                    dayAmountMg = row.value * (item.grams / 100);
                }

                if (!sourceMap.has(row.sourceKey)) {
                    sourceMap.set(row.sourceKey, {
                        sourceKey: row.sourceKey,
                        basesSet: new Set(),
                        unitsSet: new Set(),
                        entries: [],
                        entryCountsByFoodIndex: new Map(),
                        hasMeasuredAbsence: false,
                    });
                }
                const src = sourceMap.get(row.sourceKey);
                src.basesSet.add(row.basis);
                src.unitsSet.add(row.unit);
                if (row.measuredAbsence) {
                    src.hasMeasuredAbsence = true;
                    compoundHasMeasuredAbsence = true;
                }
                src.entryCountsByFoodIndex.set(
                    item.index,
                    (src.entryCountsByFoodIndex.get(item.index) || 0) + 1
                );

                src.entries.push({
                    index: item.index,
                    fdcId: item.fdcId,
                    description: item.description,
                    grams: item.grams,
                    rowFood: row.food,
                    rowDetail: row.detail,
                    rowState: row.state,
                    value: row.value,
                    unit: row.unit,
                    basis: row.basis,
                    measuredAbsence: row.measuredAbsence,
                    finding: row.finding,
                    n: row.n,
                    spreadType: row.spreadType,
                    spread: row.spread,
                    note: row.note,
                    dayAmountMg,
                    conversionNeeded,
                    extrapolatedFrom: match.extrapolatedFrom,
                });

                compoundBases.add(row.basis);

                if (!foodMatchFlags.has(item.index)) {
                    foodMatchFlags.set(item.index, {
                        hasExplicit: false,
                        hasJoined: false,
                        hasBasisDiffers: false,
                    });
                }
                const flags = foodMatchFlags.get(item.index);
                if (match.extrapolatedFrom === null) {
                    flags.hasExplicit = true;
                } else {
                    flags.hasJoined = true;
                    if (match.extrapolatedFrom.basis === 'basis_differs') {
                        flags.hasBasisDiffers = true;
                    }
                }

                if (!matchedFoodMap.has(item.index)) {
                    matchedFoodMap.set(item.index, {
                        index: item.index,
                        fdcId: item.fdcId,
                        description: item.description,
                        grams: item.grams,
                        sources: [],
                    });
                }
                const mf = matchedFoodMap.get(item.index);
                if (!mf.sources.includes(row.sourceKey)) {
                    mf.sources.push(row.sourceKey);
                }
            }
        }

        const sources = {};
        for (const [sourceKey, src] of sourceMap.entries()) {
            let sourceCovered = 0;
            let sourceMissing = 0;
            for (const item of normalizedEntries) {
                if (src.entryCountsByFoodIndex.has(item.index)) {
                    sourceCovered += item.grams;
                } else {
                    sourceMissing += item.grams;
                }
            }

            let ambiguousMatches = false;
            for (const count of src.entryCountsByFoodIndex.values()) {
                if (count > 1) {
                    ambiguousMatches = true;
                    break;
                }
            }

            let freshTotalMg = null;
            if (!ambiguousMatches) {
                let sumMg = 0;
                let hasFreshValue = false;
                for (const match of src.entries) {
                    if (match.dayAmountMg !== null) {
                        sumMg += match.dayAmountMg;
                        hasFreshValue = true;
                    }
                }
                if (hasFreshValue) {
                    freshTotalMg = sumMg;
                }
            }

            sources[sourceKey] = {
                sourceKey,
                bases: [...src.basesSet],
                units: [...src.unitsSet],
                entries: src.entries,
                coveredGrams: sourceCovered,
                missingGrams: sourceMissing,
                hasMeasuredAbsence: src.hasMeasuredAbsence,
                ambiguousMatches,
                freshTotalMg,
            };
        }

        let coveredGrams = 0;
        let missingGrams = 0;
        let extrapolatedGrams = 0;
        let basisDiffersGrams = 0;
        for (const item of normalizedEntries) {
            const flags = foodMatchFlags.get(item.index);
            if (flags) {
                coveredGrams += item.grams;
                if (flags.hasJoined && !flags.hasExplicit) {
                    extrapolatedGrams += item.grams;
                }
                if (flags.hasBasisDiffers) {
                    basisDiffersGrams += item.grams;
                }
            } else {
                missingGrams += item.grams;
            }
        }

        compounds[compoundName] = {
            compound: compoundName,
            matchedFoods: [...matchedFoodMap.values()],
            sources,
            bases: [...compoundBases],
            coveredGrams,
            missingGrams,
            extrapolatedGrams,
            basisDiffersGrams,
            hasMeasuredAbsence: compoundHasMeasuredAbsence,
        };
    }

    return {
        totalGrams,
        compounds,
    };
}

const AminoAcidDay = Object.freeze({
    AMINO_ACIDS,
    SCORED_AMINO_ACIDS,
    SCALAR_NUTRIENTS,
    AMOUNT_UNITS,
    BODY_WEIGHT_UNITS,
    OZ_TO_G,
    LB_TO_G,
    LB_TO_KG,
    ENGINE_AMINO_KEYS,
    UnknownUnitError,
    InvalidAmountError,
    InvalidPortionIndexError,
    normalizeAmount,
    normalizeBodyWeightKg,
    aggregate,
    sulfurAndAromatic,
    perGramProtein,
    toScoringProfile,
    perKgBodyWeight,
    perLbBodyWeight,
    perBodyWeight,
    per1000Kcal,
    per100gFood,
    otherCompounds,
});

if (typeof window !== 'undefined') {
    window.AminoAcidDay = AminoAcidDay;
}

export default AminoAcidDay;
