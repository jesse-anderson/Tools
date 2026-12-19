// Pure scoring engine for Amino Acid Lab.
//
// No DOM, no network, no imports. Implements scoring patterns and amino acid
// requirements from WHO TRS 935 (2007) Table 36 and FAO Food and Nutrition
// Paper 92 (2013) Tables 3 and 5, DIAAS and PDCAAS scoring, worst-case source
// bands, and dry-matter / fresh-raw / cooked basis conversions.

export const SCORED_AMINO_ACIDS = Object.freeze([
    'His', 'Ile', 'Leu', 'Lys', 'SAA', 'AAA', 'Thr', 'Trp', 'Val',
]);

export const INDIVIDUAL_AMINO_ACIDS = Object.freeze([
    'His', 'Ile', 'Leu', 'Lys', 'Met', 'Cys', 'Phe', 'Tyr', 'Thr', 'Trp', 'Val',
]);

export const REQUIREMENT_AGE_GROUPS = Object.freeze([
    '0.5y', '1-2y', '3-10y', '11-14y', '15-18y', '>18y',
]);

export const BASES = Object.freeze(['dryMatter', 'freshRaw', 'cooked']);

export const DEFAULT_PATTERN_KEY = 'fao2013.adult3plus';
export const LB_TO_KG = 0.45359237;
export const TIE_EPSILON = 1e-12;
export const BAND_MID_MAX_WIDTH_RATIO = 3;
export const BAND_LABEL = 'range from the sources used';

// WHO TRS 935 (2007) section 8.1 adult sulfur amino acid split. Met + Cys sums
// to 14.5 mg/kg/d, which the report rounds to 15 mg/kg/d for the recommended SAA.
export const ADULT_SULFUR_SPLIT = Object.freeze({
    source: 'WHO TRS 935 (2007), section 8.1',
    ageGroup: '>18y',
    unit: 'mg/kg/day',
    Met: 10.4,
    Cys: 4.1,
    sumUnrounded: 14.5,
    recommendedSAA: 15,
});

function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
}

function freezeValues(vals) {
    return Object.freeze({ ...vals });
}

function makePattern({ key, report, source, ageGroup, values, supersededBy = null, correctionNote = null }) {
    return Object.freeze({
        key,
        report,
        source,
        ageGroup,
        unit: 'mg/g protein',
        values: freezeValues(values),
        supersededBy,
        correctionNote,
    });
}

function makeRequirement({ key, report, source, ageGroup, values, supersededBy = null, correctionNote = null }) {
    return Object.freeze({
        key,
        report,
        source,
        ageGroup,
        unit: 'mg/kg/day',
        values: freezeValues(values),
        supersededBy,
        correctionNote,
    });
}

// ---------------------------------------------------------------------------
// Scoring patterns (mg/g protein).
//
// FAO Food and Nutrition Paper 92 (2013) Table 5 gives the three recommended
// DIAAS patterns. Its default adult pattern (fao2013.adult3plus) comes from the
// 3-10y row rather than the >18y row; scoring an adult against >18y produces a
// wrongly high score.
//
// WHO TRS 935 (2007) Table 36 contains calculation errors in child rows that
// FAO FNP 92 (2013) Table 3 amends. Both tables are carried so callers can view
// superseded figures, while scoring resolves superseded WHO keys to FAO Table 3.
// ---------------------------------------------------------------------------

export const SCORING_PATTERNS = Object.freeze({
    // FAO Food and Nutrition Paper 92 (2013), Table 5.
    'fao2013.infant': makePattern({
        key: 'fao2013.infant',
        report: 'fao2013',
        source: 'FAO Food and Nutrition Paper 92 (2013), Table 5',
        ageGroup: 'infant',
        values: { His: 21, Ile: 55, Leu: 96, Lys: 69, SAA: 33, AAA: 94, Thr: 44, Trp: 17, Val: 55 },
    }),
    'fao2013.child': makePattern({
        key: 'fao2013.child',
        report: 'fao2013',
        source: 'FAO Food and Nutrition Paper 92 (2013), Table 5',
        ageGroup: 'child',
        values: { His: 20, Ile: 32, Leu: 66, Lys: 57, SAA: 27, AAA: 52, Thr: 31, Trp: 8.5, Val: 43 },
    }),
    // Default pattern: derived from the 3-10y row, not the >18y row. Scoring an
    // adult against >18y gives a wrongly high score.
    'fao2013.adult3plus': makePattern({
        key: 'fao2013.adult3plus',
        report: 'fao2013',
        source: 'FAO Food and Nutrition Paper 92 (2013), Table 5',
        ageGroup: 'adult3plus',
        values: { His: 16, Ile: 30, Leu: 61, Lys: 48, SAA: 23, AAA: 41, Thr: 25, Trp: 6.6, Val: 40 },
    }),

    // WHO TRS 935 (2007), Table 36.
    'who2007.0.5y': makePattern({
        key: 'who2007.0.5y',
        report: 'who2007',
        source: 'WHO TRS 935 (2007), Table 36',
        ageGroup: '0.5y',
        values: { His: 20, Ile: 32, Leu: 66, Lys: 57, SAA: 28, AAA: 52, Thr: 31, Trp: 8.5, Val: 43 },
        supersededBy: 'fao2013.t3.0.5y',
        correctionNote: 'FAO Food and Nutrition Paper 92 (2013) Table 3 footnote 5 corrects the 0.5y SAA scoring pattern from 28 to 27 mg/g protein.',
    }),
    'who2007.1-2y': makePattern({
        key: 'who2007.1-2y',
        report: 'who2007',
        source: 'WHO TRS 935 (2007), Table 36',
        ageGroup: '1-2y',
        values: { His: 18, Ile: 31, Leu: 63, Lys: 52, SAA: 26, AAA: 46, Thr: 27, Trp: 7.4, Val: 42 },
        supersededBy: 'fao2013.t3.1-2y',
        correctionNote: 'FAO Food and Nutrition Paper 92 (2013) Table 3 footnote 5 corrects the 1-2y SAA scoring pattern from 26 to 25 mg/g protein (Table 3 also amends Trp from 7.4 to 7 and Val from 42 to 41 mg/g protein).',
    }),
    'who2007.3-10y': makePattern({
        key: 'who2007.3-10y',
        report: 'who2007',
        source: 'WHO TRS 935 (2007), Table 36',
        ageGroup: '3-10y',
        values: { His: 16, Ile: 31, Leu: 61, Lys: 48, SAA: 24, AAA: 41, Thr: 25, Trp: 6.6, Val: 40 },
        supersededBy: 'fao2013.t3.3-10y',
        correctionNote: 'FAO Food and Nutrition Paper 92 (2013) Table 3 footnote 5 corrects the 3-10y SAA scoring pattern from 24 to 23 mg/g protein (Table 3 also amends Ile from 31 to 30 mg/g protein).',
    }),
    'who2007.11-14y': makePattern({
        key: 'who2007.11-14y',
        report: 'who2007',
        source: 'WHO TRS 935 (2007), Table 36',
        ageGroup: '11-14y',
        values: { His: 16, Ile: 30, Leu: 60, Lys: 48, SAA: 23, AAA: 41, Thr: 25, Trp: 6.5, Val: 40 },
        supersededBy: 'fao2013.t3.11-14y',
        correctionNote: null,
    }),
    'who2007.15-18y': makePattern({
        key: 'who2007.15-18y',
        report: 'who2007',
        source: 'WHO TRS 935 (2007), Table 36',
        ageGroup: '15-18y',
        values: { His: 16, Ile: 30, Leu: 60, Lys: 47, SAA: 23, AAA: 40, Thr: 24, Trp: 6.3, Val: 40 },
    }),
    'who2007.>18y': makePattern({
        key: 'who2007.>18y',
        report: 'who2007',
        source: 'WHO TRS 935 (2007), Table 36',
        ageGroup: '>18y',
        values: { His: 15, Ile: 30, Leu: 59, Lys: 45, SAA: 22, AAA: 38, Thr: 23, Trp: 6.0, Val: 39 },
    }),

    // FAO Food and Nutrition Paper 92 (2013), Table 3 (amended WHO Table 36).
    'fao2013.t3.0.5y': makePattern({
        key: 'fao2013.t3.0.5y',
        report: 'fao2013',
        source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
        ageGroup: '0.5y',
        values: { His: 20, Ile: 32, Leu: 66, Lys: 57, SAA: 27, AAA: 52, Thr: 31, Trp: 8.5, Val: 43 },
    }),
    'fao2013.t3.1-2y': makePattern({
        key: 'fao2013.t3.1-2y',
        report: 'fao2013',
        source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
        ageGroup: '1-2y',
        values: { His: 18, Ile: 31, Leu: 63, Lys: 52, SAA: 25, AAA: 46, Thr: 27, Trp: 7, Val: 41 },
    }),
    'fao2013.t3.3-10y': makePattern({
        key: 'fao2013.t3.3-10y',
        report: 'fao2013',
        source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
        ageGroup: '3-10y',
        values: { His: 16, Ile: 30, Leu: 61, Lys: 48, SAA: 23, AAA: 41, Thr: 25, Trp: 6.6, Val: 40 },
    }),
    'fao2013.t3.11-14y': makePattern({
        key: 'fao2013.t3.11-14y',
        report: 'fao2013',
        source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
        ageGroup: '11-14y',
        values: { His: 16, Ile: 30, Leu: 61, Lys: 48, SAA: 23, AAA: 41, Thr: 25, Trp: 6.6, Val: 40 },
    }),
    'fao2013.t3.15-18y': makePattern({
        key: 'fao2013.t3.15-18y',
        report: 'fao2013',
        source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
        ageGroup: '15-18y',
        values: { His: 16, Ile: 30, Leu: 60, Lys: 47, SAA: 23, AAA: 40, Thr: 24, Trp: 6.3, Val: 40 },
    }),
    'fao2013.t3.>18y': makePattern({
        key: 'fao2013.t3.>18y',
        report: 'fao2013',
        source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
        ageGroup: '>18y',
        values: { His: 15, Ile: 30, Leu: 59, Lys: 45, SAA: 22, AAA: 38, Thr: 23, Trp: 6.0, Val: 39 },
    }),
});

// ---------------------------------------------------------------------------
// Amino acid requirements (mg/kg body weight per day).
//
// WHO TRS 935 (2007) Table 36 and FAO Food and Nutrition Paper 92 (2013)
// Table 3. Adult rows (>18y) are identical; younger rows amended by FAO carry
// supersededBy, and 3-10y carries the footnote 5 correctionNote.
// ---------------------------------------------------------------------------

export const REQUIREMENTS = Object.freeze({
    who2007: Object.freeze({
        '0.5y': makeRequirement({
            key: 'who2007.0.5y',
            report: 'who2007',
            source: 'WHO TRS 935 (2007), Table 36',
            ageGroup: '0.5y',
            values: { His: 22, Ile: 36, Leu: 73, Lys: 64, SAA: 31, AAA: 59, Thr: 34, Trp: 9.5, Val: 49 },
            supersededBy: 'fao2013.t3.0.5y',
            correctionNote: null,
        }),
        '1-2y': makeRequirement({
            key: 'who2007.1-2y',
            report: 'who2007',
            source: 'WHO TRS 935 (2007), Table 36',
            ageGroup: '1-2y',
            values: { His: 15, Ile: 27, Leu: 54, Lys: 45, SAA: 22, AAA: 40, Thr: 23, Trp: 6.4, Val: 36 },
            supersededBy: 'fao2013.t3.1-2y',
            correctionNote: null,
        }),
        '3-10y': makeRequirement({
            key: 'who2007.3-10y',
            report: 'who2007',
            source: 'WHO TRS 935 (2007), Table 36',
            ageGroup: '3-10y',
            values: { His: 12, Ile: 23, Leu: 44, Lys: 35, SAA: 18, AAA: 30, Thr: 18, Trp: 4.8, Val: 29 },
            supersededBy: 'fao2013.t3.3-10y',
            correctionNote: 'FAO Food and Nutrition Paper 92 (2013) Table 3 footnote 5 corrects the 3-10y SAA requirement from 18 to 17 mg/kg/d (Table 3 also amends Ile from 23 to 22 mg/kg/d).',
        }),
        '11-14y': makeRequirement({
            key: 'who2007.11-14y',
            report: 'who2007',
            source: 'WHO TRS 935 (2007), Table 36',
            ageGroup: '11-14y',
            values: { His: 12, Ile: 22, Leu: 44, Lys: 35, SAA: 17, AAA: 30, Thr: 18, Trp: 4.8, Val: 29 },
        }),
        '15-18y': makeRequirement({
            key: 'who2007.15-18y',
            report: 'who2007',
            source: 'WHO TRS 935 (2007), Table 36',
            ageGroup: '15-18y',
            values: { His: 11, Ile: 21, Leu: 42, Lys: 33, SAA: 16, AAA: 28, Thr: 17, Trp: 4.5, Val: 28 },
            supersededBy: 'fao2013.t3.15-18y',
            correctionNote: null,
        }),
        '>18y': makeRequirement({
            key: 'who2007.>18y',
            report: 'who2007',
            source: 'WHO TRS 935 (2007), Table 36',
            ageGroup: '>18y',
            values: { His: 10, Ile: 20, Leu: 39, Lys: 30, SAA: 15, AAA: 25, Thr: 15, Trp: 4.0, Val: 26 },
        }),
    }),
    fao2013: Object.freeze({
        '0.5y': makeRequirement({
            key: 'fao2013.t3.0.5y',
            report: 'fao2013',
            source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
            ageGroup: '0.5y',
            values: { His: 22, Ile: 36, Leu: 73, Lys: 63, SAA: 31, AAA: 59, Thr: 35, Trp: 9.5, Val: 48 },
        }),
        '1-2y': makeRequirement({
            key: 'fao2013.t3.1-2y',
            report: 'fao2013',
            source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
            ageGroup: '1-2y',
            values: { His: 15, Ile: 27, Leu: 54, Lys: 44, SAA: 22, AAA: 40, Thr: 24, Trp: 6, Val: 36 },
        }),
        '3-10y': makeRequirement({
            key: 'fao2013.t3.3-10y',
            report: 'fao2013',
            source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
            ageGroup: '3-10y',
            values: { His: 12, Ile: 22, Leu: 44, Lys: 35, SAA: 17, AAA: 30, Thr: 18, Trp: 4.8, Val: 29 },
        }),
        '11-14y': makeRequirement({
            key: 'fao2013.t3.11-14y',
            report: 'fao2013',
            source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
            ageGroup: '11-14y',
            values: { His: 12, Ile: 22, Leu: 44, Lys: 35, SAA: 17, AAA: 30, Thr: 18, Trp: 4.8, Val: 29 },
        }),
        '15-18y': makeRequirement({
            key: 'fao2013.t3.15-18y',
            report: 'fao2013',
            source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
            ageGroup: '15-18y',
            values: { His: 11, Ile: 21, Leu: 42, Lys: 33, SAA: 16, AAA: 28, Thr: 17, Trp: 4.4, Val: 28 },
        }),
        '>18y': makeRequirement({
            key: 'fao2013.t3.>18y',
            report: 'fao2013',
            source: 'FAO Food and Nutrition Paper 92 (2013), Table 3',
            ageGroup: '>18y',
            values: { His: 10, Ile: 20, Leu: 39, Lys: 30, SAA: 15, AAA: 25, Thr: 15, Trp: 4.0, Val: 26 },
        }),
    }),
});

export function lbToKg(pounds) {
    if (!isFiniteNumber(pounds) || pounds < 0) {
        throw new RangeError('Body weight in pounds must be a non-negative finite number.');
    }
    return pounds * LB_TO_KG;
}

// Daily amino acid requirements (mg/day) for a body weight in kg. Superseded
// WHO 2007 child rows resolve to FAO FNP 92 (2013) Table 3 and return a flag.
export function requirements(bodyWeightKg, ageGroup, report = 'fao2013') {
    if (!isFiniteNumber(bodyWeightKg) || bodyWeightKg <= 0) {
        throw new RangeError('Body weight in kg must be a positive finite number.');
    }
    const table = REQUIREMENTS[report];
    if (!table) {
        throw new RangeError(`Unknown requirements report: "${report}". Expected "fao2013" or "who2007".`);
    }
    const requested = table[ageGroup];
    if (!requested) {
        throw new RangeError(`Unknown requirement age group: "${ageGroup}".`);
    }

    const superseded = requested.supersededBy !== null;
    const resolved = superseded ? REQUIREMENTS.fao2013[ageGroup] : requested;

    const mgPerDay = {};
    for (const aa of SCORED_AMINO_ACIDS) {
        mgPerDay[aa] = resolved.values[aa] * bodyWeightKg;
    }

    const sulfurSplit = ageGroup === '>18y'
        ? {
            Met: ADULT_SULFUR_SPLIT.Met * bodyWeightKg,
            Cys: ADULT_SULFUR_SPLIT.Cys * bodyWeightKg,
            sumUnrounded: ADULT_SULFUR_SPLIT.sumUnrounded * bodyWeightKg,
            recommendedSAA: ADULT_SULFUR_SPLIT.recommendedSAA * bodyWeightKg,
        }
        : null;

    return {
        bodyWeightKg,
        ageGroup,
        requestedReport: report,
        resolvedReport: resolved.report,
        unit: 'mg/day',
        mgPerDay,
        perKg: { ...resolved.values },
        superseded,
        supersededBy: requested.supersededBy,
        correctionNote: requested.correctionNote,
        sulfurSplit,
    };
}

// ---------------------------------------------------------------------------
// Pattern resolution and protein scoring.
// ---------------------------------------------------------------------------

// Resolves a pattern key, record, or custom amino acid map. Any superseded WHO
// 2007 entry resolves to its FAO FNP 92 (2013) Table 3 replacement with flags.
export function resolvePattern(patternOrKey = DEFAULT_PATTERN_KEY) {
    if (typeof patternOrKey === 'string') {
        const requested = SCORING_PATTERNS[patternOrKey];
        if (!requested) {
            throw new RangeError(`Unknown scoring pattern: "${patternOrKey}".`);
        }
        if (requested.supersededBy) {
            const corrected = SCORING_PATTERNS[requested.supersededBy];
            return {
                requestedPattern: requested.key,
                patternKey: corrected.key,
                values: corrected.values,
                superseded: true,
                supersededBy: requested.supersededBy,
                correctionNote: requested.correctionNote,
            };
        }
        return {
            requestedPattern: requested.key,
            patternKey: requested.key,
            values: requested.values,
            superseded: false,
            supersededBy: null,
            correctionNote: null,
        };
    }

    if (patternOrKey && typeof patternOrKey === 'object') {
        if (patternOrKey.values && typeof patternOrKey.values === 'object') {
            if (patternOrKey.supersededBy) {
                const corrected = SCORING_PATTERNS[patternOrKey.supersededBy];
                if (!corrected) {
                    throw new RangeError(`Unknown superseding pattern: "${patternOrKey.supersededBy}".`);
                }
                return {
                    requestedPattern: patternOrKey.key || null,
                    patternKey: corrected.key,
                    values: corrected.values,
                    superseded: true,
                    supersededBy: patternOrKey.supersededBy,
                    correctionNote: patternOrKey.correctionNote || null,
                };
            }
            return {
                requestedPattern: patternOrKey.key || 'custom',
                patternKey: patternOrKey.key || 'custom',
                values: validatePatternValues(patternOrKey.values),
                superseded: false,
                supersededBy: null,
                correctionNote: null,
            };
        }
        return {
            requestedPattern: 'custom',
            patternKey: 'custom',
            values: validatePatternValues(patternOrKey),
            superseded: false,
            supersededBy: null,
            correctionNote: null,
        };
    }

    throw new TypeError('Pattern must be a pattern key, pattern record, or amino acid map.');
}

function validatePatternValues(values) {
    const out = {};
    for (const aa of SCORED_AMINO_ACIDS) {
        const v = values[aa];
        if (!isFiniteNumber(v) || v <= 0) {
            throw new RangeError(`Pattern value for ${aa} must be a positive finite number.`);
        }
        out[aa] = v;
    }
    return out;
}

// Normalizes an mg/g protein map to the nine scored amino acids, pairing
// Met+Cys into SAA and Phe+Tyr into AAA when paired keys are absent.
function normalizeScoredProfile(aaPerGProtein) {
    if (!aaPerGProtein || typeof aaPerGProtein !== 'object') {
        throw new TypeError('Amino acid profile must be an object.');
    }
    const out = {};
    for (const aa of SCORED_AMINO_ACIDS) {
        if (aa === 'SAA') {
            if (isFiniteNumber(aaPerGProtein.SAA) && aaPerGProtein.SAA >= 0) {
                out.SAA = aaPerGProtein.SAA;
            } else if (isFiniteNumber(aaPerGProtein.Met) && aaPerGProtein.Met >= 0 &&
                       isFiniteNumber(aaPerGProtein.Cys) && aaPerGProtein.Cys >= 0) {
                out.SAA = aaPerGProtein.Met + aaPerGProtein.Cys;
            } else {
                throw new RangeError('Profile must supply non-negative SAA or both Met and Cys.');
            }
        } else if (aa === 'AAA') {
            if (isFiniteNumber(aaPerGProtein.AAA) && aaPerGProtein.AAA >= 0) {
                out.AAA = aaPerGProtein.AAA;
            } else if (isFiniteNumber(aaPerGProtein.Phe) && aaPerGProtein.Phe >= 0 &&
                       isFiniteNumber(aaPerGProtein.Tyr) && aaPerGProtein.Tyr >= 0) {
                out.AAA = aaPerGProtein.Phe + aaPerGProtein.Tyr;
            } else {
                throw new RangeError('Profile must supply non-negative AAA or both Phe and Tyr.');
            }
        } else {
            const v = aaPerGProtein[aa];
            if (!isFiniteNumber(v) || v < 0) {
                throw new RangeError(`Profile value for ${aa} must be a non-negative finite number.`);
            }
            out[aa] = v;
        }
    }
    return out;
}

// Scores an amino acid profile (mg/g protein) against a reference pattern.
// Score is returned as a fraction; ties within 1e-12 pick the earliest amino
// acid in SCORED_AMINO_ACIDS and list all tied acids in tied.
export function scoreProtein(aaPerGProtein, pattern = DEFAULT_PATTERN_KEY) {
    const profile = normalizeScoredProfile(aaPerGProtein);
    const resolved = resolvePattern(pattern);

    const ratios = {};
    let minRatio = Infinity;
    for (const aa of SCORED_AMINO_ACIDS) {
        const r = profile[aa] / resolved.values[aa];
        ratios[aa] = r;
        if (r < minRatio) minRatio = r;
    }

    const matches = [];
    for (const aa of SCORED_AMINO_ACIDS) {
        if (Math.abs(ratios[aa] - minRatio) <= TIE_EPSILON) {
            matches.push(aa);
        }
    }

    const limiting = matches[0];
    const tied = matches.length > 1 ? matches : [];

    return {
        ratios,
        score: minRatio,
        limiting,
        tied,
        patternKey: resolved.patternKey,
        requestedPattern: resolved.requestedPattern,
        superseded: resolved.superseded,
        supersededBy: resolved.supersededBy,
        correctionNote: resolved.correctionNote,
    };
}

// ---------------------------------------------------------------------------
// DIAAS and PDCAAS.
//
// In DIAAS, standardized ileal digestibility (SID) is applied to Met and Cys
// individually before summing into SAA, and to Phe and Tyr before summing into
// AAA. Missing any per-amino-acid SID returns null rather than estimating.
// ---------------------------------------------------------------------------

function isValidSid(v) {
    return isFiniteNumber(v) && v >= 0;
}

export function diaas(input, pattern = DEFAULT_PATTERN_KEY) {
    if (!input || typeof input !== 'object') {
        throw new TypeError('diaas() input must be an object with cpPercent, aaPercent, and sidPercent.');
    }
    const { cpPercent, aaPercent, sidPercent } = input;
    if (!isFiniteNumber(cpPercent) || cpPercent <= 0) {
        throw new RangeError('cpPercent must be a positive finite number.');
    }
    if (!aaPercent || typeof aaPercent !== 'object') {
        throw new TypeError('aaPercent must be an object.');
    }
    if (!sidPercent || typeof sidPercent !== 'object') {
        return null;
    }

    const digestibleAA = {};
    for (const aa of SCORED_AMINO_ACIDS) {
        if (aa === 'SAA') {
            const hasMetCys = isFiniteNumber(aaPercent.Met) && isFiniteNumber(aaPercent.Cys);
            if (hasMetCys) {
                if (aaPercent.Met < 0 || aaPercent.Cys < 0) {
                    throw new RangeError('aaPercent.Met and aaPercent.Cys must be non-negative.');
                }
                if (!isValidSid(sidPercent.Met) || !isValidSid(sidPercent.Cys)) {
                    return null;
                }
                digestibleAA.SAA = (aaPercent.Met * sidPercent.Met + aaPercent.Cys * sidPercent.Cys) / 100 / cpPercent * 1000;
            } else if (isFiniteNumber(aaPercent.SAA) && aaPercent.SAA >= 0) {
                if (!isValidSid(sidPercent.SAA)) {
                    return null;
                }
                digestibleAA.SAA = aaPercent.SAA * sidPercent.SAA / 100 / cpPercent * 1000;
            } else {
                throw new RangeError('aaPercent must supply non-negative Met and Cys, or SAA.');
            }
        } else if (aa === 'AAA') {
            const hasPheTyr = isFiniteNumber(aaPercent.Phe) && isFiniteNumber(aaPercent.Tyr);
            if (hasPheTyr) {
                if (aaPercent.Phe < 0 || aaPercent.Tyr < 0) {
                    throw new RangeError('aaPercent.Phe and aaPercent.Tyr must be non-negative.');
                }
                if (!isValidSid(sidPercent.Phe) || !isValidSid(sidPercent.Tyr)) {
                    return null;
                }
                digestibleAA.AAA = (aaPercent.Phe * sidPercent.Phe + aaPercent.Tyr * sidPercent.Tyr) / 100 / cpPercent * 1000;
            } else if (isFiniteNumber(aaPercent.AAA) && aaPercent.AAA >= 0) {
                if (!isValidSid(sidPercent.AAA)) {
                    return null;
                }
                digestibleAA.AAA = aaPercent.AAA * sidPercent.AAA / 100 / cpPercent * 1000;
            } else {
                throw new RangeError('aaPercent must supply non-negative Phe and Tyr, or AAA.');
            }
        } else {
            const v = aaPercent[aa];
            if (!isFiniteNumber(v) || v < 0) {
                throw new RangeError(`aaPercent.${aa} must be a non-negative finite number.`);
            }
            if (!isValidSid(sidPercent[aa])) {
                return null;
            }
            digestibleAA[aa] = v * sidPercent[aa] / 100 / cpPercent * 1000;
        }
    }

    const scored = scoreProtein(digestibleAA, pattern);
    const ratiosPercent = {};
    for (const aa of SCORED_AMINO_ACIDS) {
        ratiosPercent[aa] = scored.ratios[aa] * 100;
    }

    return {
        diaas: scored.score * 100,
        score: scored.score,
        limiting: scored.limiting,
        tied: scored.tied,
        ratios: scored.ratios,
        ratiosPercent,
        digestibleAA,
        patternKey: scored.patternKey,
        requestedPattern: scored.requestedPattern,
        superseded: scored.superseded,
        supersededBy: scored.supersededBy,
        correctionNote: scored.correctionNote,
    };
}

// Converts g/100g as-fed amino acid content and crude protein into mg/g protein.
function aaPercentToMgPerGProtein(aaPercent, cpPercent) {
    if (!isFiniteNumber(cpPercent) || cpPercent <= 0) {
        throw new RangeError('cpPercent must be a positive finite number.');
    }
    const out = {};
    for (const key of INDIVIDUAL_AMINO_ACIDS) {
        if (isFiniteNumber(aaPercent[key])) {
            if (aaPercent[key] < 0) {
                throw new RangeError(`aaPercent.${key} must be non-negative.`);
            }
            out[key] = aaPercent[key] / cpPercent * 1000;
        }
    }
    if (isFiniteNumber(aaPercent.SAA)) {
        if (aaPercent.SAA < 0) throw new RangeError('aaPercent.SAA must be non-negative.');
        out.SAA = aaPercent.SAA / cpPercent * 1000;
    }
    if (isFiniteNumber(aaPercent.AAA)) {
        if (aaPercent.AAA < 0) throw new RangeError('aaPercent.AAA must be non-negative.');
        out.AAA = aaPercent.AAA / cpPercent * 1000;
    }
    return out;
}

// PDCAAS applies one whole-protein digestibility (STTD of CP in Mathai 2017) to
// the amino acid score and truncates the result at 1.0 (100%) by definition.
export function pdcaas(input, pattern = DEFAULT_PATTERN_KEY) {
    if (!input || typeof input !== 'object') {
        throw new TypeError('pdcaas() input must be an object.');
    }

    const hasFrac = input.proteinDigestibility !== undefined && input.proteinDigestibility !== null;
    const hasPct = input.proteinDigestibilityPercent !== undefined && input.proteinDigestibilityPercent !== null;
    if (hasFrac && hasPct) {
        throw new RangeError('Supply either proteinDigestibility or proteinDigestibilityPercent, not both.');
    }
    if (!hasFrac && !hasPct) {
        throw new RangeError('pdcaas() requires proteinDigestibility (fraction) or proteinDigestibilityPercent.');
    }

    const digest = hasFrac ? input.proteinDigestibility : input.proteinDigestibilityPercent / 100;
    if (!isFiniteNumber(digest) || digest < 0) {
        throw new RangeError('Protein digestibility must be a non-negative finite number.');
    }

    const profile = input.aaPerGProtein
        ? input.aaPerGProtein
        : aaPercentToMgPerGProtein(input.aaPercent, input.cpPercent);

    const scored = scoreProtein(profile, pattern);
    const untruncated = scored.score * digest;
    const truncatedValue = Math.min(1.0, untruncated);

    return {
        pdcaas: truncatedValue,
        pdcaasPercent: truncatedValue * 100,
        untruncated,
        untruncatedPercent: untruncated * 100,
        truncated: untruncated > 1.0,
        aminoAcidScore: scored.score,
        proteinDigestibility: digest,
        limiting: scored.limiting,
        tied: scored.tied,
        ratios: scored.ratios,
        patternKey: scored.patternKey,
        requestedPattern: scored.requestedPattern,
        superseded: scored.superseded,
        supersededBy: scored.supersededBy,
        correctionNote: scored.correctionNote,
    };
}

// ---------------------------------------------------------------------------
// Worst-case source bands.
//
// Bands are envelopes over published values, not statistical distributions.
// Average a conversion factor a source itself published as a sample mean; never
// average measured findings from different sources that disagree.
// ---------------------------------------------------------------------------

function isBandObject(x) {
    return x !== null && typeof x === 'object' && 'low' in x && 'high' in x;
}

function validateBand(a) {
    if (!isBandObject(a)) {
        throw new TypeError('Expected a band object with low and high.');
    }
    if (!isFiniteNumber(a.low) || !isFiniteNumber(a.high) || a.low < 0 || a.high < 0) {
        throw new RangeError('Band bounds low and high must be non-negative finite numbers.');
    }
    if (a.low > a.high) {
        throw new RangeError(`Band requires low <= high (got ${a.low} > ${a.high}).`);
    }
    if (a.mid !== null && a.mid !== undefined) {
        if (!isFiniteNumber(a.mid)) {
            throw new RangeError('Band mid must be a finite number or null.');
        }
        if (a.mid < a.low || a.mid > a.high) {
            throw new RangeError(`Band requires low <= mid <= high (got ${a.low}, ${a.mid}, ${a.high}).`);
        }
    }
    return a;
}

export function widthRatio(a) {
    validateBand(a);
    if (a.low === 0) return Infinity;
    return a.high / a.low;
}

// Creates a worst-case envelope { low, mid, high }. Drops mid to null whenever
// widthRatio exceeds 3 so a wide spread does not imply false precision.
export function band(low, mid, high) {
    if (!isFiniteNumber(low) || !isFiniteNumber(high) || low < 0 || high < 0) {
        throw new RangeError('Band bounds low and high must be non-negative finite numbers.');
    }
    if (low > high) {
        throw new RangeError(`Band requires low <= high (got ${low} > ${high}).`);
    }
    let resolvedMid = null;
    if (mid !== null && mid !== undefined) {
        if (!isFiniteNumber(mid)) {
            throw new RangeError('Band mid must be a finite number or null.');
        }
        if (mid < low || mid > high) {
            throw new RangeError(`Band requires low <= mid <= high (got ${low}, ${mid}, ${high}).`);
        }
        resolvedMid = mid;
    }
    if (high > BAND_MID_MAX_WIDTH_RATIO * low) {
        resolvedMid = null;
    }
    return { low, mid: resolvedMid, high, label: BAND_LABEL };
}

export function bandFromPoint(v) {
    if (!isFiniteNumber(v) || v < 0) {
        throw new RangeError('Point value must be a non-negative finite number.');
    }
    return { low: v, mid: v, high: v, label: BAND_LABEL };
}

export function mulBand(a, b) {
    validateBand(a);
    validateBand(b);
    const low = a.low * b.low;
    const high = a.high * b.high;
    const mid = (a.mid !== null && a.mid !== undefined && b.mid !== null && b.mid !== undefined)
        ? a.mid * b.mid
        : null;
    return band(low, mid, high);
}

export function addBand(a, b) {
    validateBand(a);
    validateBand(b);
    const low = a.low + b.low;
    const high = a.high + b.high;
    const mid = (a.mid !== null && a.mid !== undefined && b.mid !== null && b.mid !== undefined)
        ? a.mid + b.mid
        : null;
    return band(low, mid, high);
}

export function scaleBand(a, k) {
    validateBand(a);
    if (!isFiniteNumber(k) || k <= 0) {
        throw new RangeError('scaleBand() requires a positive finite multiplier k > 0.');
    }
    const low = a.low * k;
    const high = a.high * k;
    const mid = (a.mid !== null && a.mid !== undefined) ? a.mid * k : null;
    return band(low, mid, high);
}

// Combines findings from multiple sources into one worst-case envelope without
// averaging them, keeping the sourceKey at each edge and setting mid to null.
export function envelope(valuesWithSources) {
    if (!Array.isArray(valuesWithSources) || valuesWithSources.length === 0) {
        throw new RangeError('envelope() requires a non-empty array of sourced values.');
    }

    let low = Infinity;
    let high = -Infinity;
    let lowSource = null;
    let highSource = null;
    const sources = [];
    const seen = new Set();

    for (const item of valuesWithSources) {
        if (!item || typeof item !== 'object' || typeof item.sourceKey !== 'string' || item.sourceKey.length === 0) {
            throw new TypeError('Each envelope entry must include a non-empty string sourceKey.');
        }

        let itemLow;
        let itemHigh;
        if (item.value !== undefined) {
            if (isFiniteNumber(item.value)) {
                if (item.value < 0) throw new RangeError('Envelope values must be non-negative.');
                itemLow = item.value;
                itemHigh = item.value;
            } else {
                const b = validateBand(item.value);
                itemLow = b.low;
                itemHigh = b.high;
            }
        } else {
            const b = validateBand(item);
            itemLow = b.low;
            itemHigh = b.high;
        }

        if (itemLow < low) {
            low = itemLow;
            lowSource = item.sourceKey;
        }
        if (itemHigh > high) {
            high = itemHigh;
            highSource = item.sourceKey;
        }
        if (!seen.has(item.sourceKey)) {
            seen.add(item.sourceKey);
            sources.push(item.sourceKey);
        }
    }

    return {
        low,
        high,
        lowSource,
        highSource,
        mid: null,
        sources,
        label: BAND_LABEL,
    };
}

// Scores a band-valued amino acid profile at the low and high edges, and at mid
// only when every amino acid carries a mid value and the resulting score spread
// does not exceed BAND_MID_MAX_WIDTH_RATIO.
export function scoreProteinBand(aaBandsPerGProtein, pattern = DEFAULT_PATTERN_KEY) {
    if (!aaBandsPerGProtein || typeof aaBandsPerGProtein !== 'object') {
        throw new TypeError('Amino acid band profile must be an object.');
    }
    const toBand = (v) => (isFiniteNumber(v) ? bandFromPoint(v) : validateBand(v));
    const lowMap = {};
    const midMap = {};
    const highMap = {};
    let hasAllMids = true;

    for (const aa of SCORED_AMINO_ACIDS) {
        let b;
        if (aa === 'SAA' && aaBandsPerGProtein.SAA === undefined &&
            aaBandsPerGProtein.Met !== undefined && aaBandsPerGProtein.Cys !== undefined) {
            b = addBand(toBand(aaBandsPerGProtein.Met), toBand(aaBandsPerGProtein.Cys));
        } else if (aa === 'AAA' && aaBandsPerGProtein.AAA === undefined &&
                   aaBandsPerGProtein.Phe !== undefined && aaBandsPerGProtein.Tyr !== undefined) {
            b = addBand(toBand(aaBandsPerGProtein.Phe), toBand(aaBandsPerGProtein.Tyr));
        } else {
            b = toBand(aaBandsPerGProtein[aa]);
        }
        lowMap[aa] = b.low;
        highMap[aa] = b.high;
        if (b.mid === null || b.mid === undefined) {
            hasAllMids = false;
        } else {
            midMap[aa] = b.mid;
        }
    }

    const lowResult = scoreProtein(lowMap, pattern);
    const highResult = scoreProtein(highMap, pattern);
    const rawMid = hasAllMids ? scoreProtein(midMap, pattern) : null;
    const scoreBand = band(lowResult.score, rawMid ? rawMid.score : null, highResult.score);
    const midResult = scoreBand.mid !== null ? rawMid : null;

    return {
        score: scoreBand,
        low: lowResult,
        mid: midResult,
        high: highResult,
        patternKey: lowResult.patternKey,
        requestedPattern: lowResult.requestedPattern,
        superseded: lowResult.superseded,
        supersededBy: lowResult.supersededBy,
        correctionNote: lowResult.correctionNote,
    };
}

// ---------------------------------------------------------------------------
// Basis conversion: dryMatter, freshRaw, cooked.
//
// dryMatter values are per g dry matter (as in Wu G (2020) Table 1), while
// freshRaw and cooked values are per 100 g food. No default moisture, yield,
// or retention factor exists; missing factors throw MissingBasisFactorError.
// ---------------------------------------------------------------------------

export class MissingBasisFactorError extends Error {
    constructor(factor, from, to) {
        super(`Cannot convert basis from "${from}" to "${to}": missing required factor "${factor}".`);
        this.name = 'MissingBasisFactorError';
        this.code = 'MISSING_BASIS_FACTOR';
        this.factor = factor;
        this.from = from;
        this.to = to;
    }
}

function requireFactor(factors, name, from, to) {
    if (!factors || typeof factors !== 'object' || factors[name] === undefined || factors[name] === null) {
        throw new MissingBasisFactorError(name, from, to);
    }
    return factors[name];
}

function invertPositiveBand(b, name) {
    if (b.low <= 0) {
        throw new RangeError(`${name} must be strictly positive (got low=${b.low}).`);
    }
    const low = 1 / b.high;
    const high = 1 / b.low;
    const mid = (b.mid !== null && b.mid !== undefined) ? 1 / b.mid : null;
    return band(low, mid, high);
}

function validateMoistureBand(raw) {
    const b = isBandObject(raw) ? validateBand(raw) : bandFromPoint(raw);
    if (b.low < 0 || b.high >= 100) {
        throw new RangeError('moisturePercent must be in [0, 100).');
    }
    return b;
}

function validateYieldBand(raw) {
    const b = isBandObject(raw) ? validateBand(raw) : bandFromPoint(raw);
    if (b.low <= 0) {
        throw new RangeError('yieldFraction must be strictly positive.');
    }
    return b;
}

function validateRetentionBand(raw, requirePositive) {
    const b = isBandObject(raw) ? validateBand(raw) : bandFromPoint(raw);
    if (b.high > 1 || (requirePositive ? b.low <= 0 : b.low < 0)) {
        throw new RangeError(requirePositive ? 'retention must be in (0, 1].' : 'retention must be in [0, 1].');
    }
    return b;
}

function dryFraction100Band(moistureBand) {
    const low = 100 - moistureBand.high;
    const high = 100 - moistureBand.low;
    const mid = (moistureBand.mid !== null && moistureBand.mid !== undefined)
        ? 100 - moistureBand.mid
        : null;
    return band(low, mid, high);
}

// Converts a scalar or band value between dryMatter (per g DM), freshRaw
// (per 100 g), and cooked (per 100 g). Raw-to-cooked keeps yieldFraction and
// retention separate because water loss and compound loss act in opposite ways.
export function convertBasis(value, from, to, factors = null) {
    if (!BASES.includes(from)) {
        throw new RangeError(`Unknown source basis: "${from}".`);
    }
    if (!BASES.includes(to)) {
        throw new RangeError(`Unknown target basis: "${to}".`);
    }

    const valueIsBand = isBandObject(value);
    if (valueIsBand) {
        validateBand(value);
    } else if (!isFiniteNumber(value) || value < 0) {
        throw new RangeError('Basis conversion value must be a non-negative finite number or band.');
    }

    if (from === to) {
        return valueIsBand ? band(value.low, value.mid, value.high) : value;
    }

    const needsMoisture = from === 'dryMatter' || to === 'dryMatter';
    const needsCooking = from === 'cooked' || to === 'cooked';

    let moistureRaw = null;
    let yieldRaw = null;
    let retentionRaw = null;

    if (needsMoisture) {
        moistureRaw = requireFactor(factors, 'moisturePercent', from, to);
    }
    if (needsCooking) {
        yieldRaw = requireFactor(factors, 'yieldFraction', from, to);
        retentionRaw = requireFactor(factors, 'retention', from, to);
    }

    const anyBand = valueIsBand || isBandObject(moistureRaw) || isBandObject(yieldRaw) || isBandObject(retentionRaw);

    if (!anyBand) {
        if (needsMoisture && (!isFiniteNumber(moistureRaw) || moistureRaw < 0 || moistureRaw >= 100)) {
            throw new RangeError('moisturePercent must be a finite number in [0, 100).');
        }
        if (needsCooking) {
            if (!isFiniteNumber(yieldRaw) || yieldRaw <= 0) {
                throw new RangeError('yieldFraction must be a positive finite number.');
            }
            const invertCooking = from === 'cooked';
            if (!isFiniteNumber(retentionRaw) || retentionRaw > 1 || (invertCooking ? retentionRaw <= 0 : retentionRaw < 0)) {
                throw new RangeError(invertCooking ? 'retention must be in (0, 1].' : 'retention must be in [0, 1].');
            }
        }

        let current = value;
        if (from === 'dryMatter') {
            current = current * (100 - moistureRaw);
        } else if (from === 'cooked') {
            current = current * yieldRaw / retentionRaw;
        }

        if (to === 'dryMatter') {
            current = current / (100 - moistureRaw);
        } else if (to === 'cooked') {
            current = current * retentionRaw / yieldRaw;
        }
        return current;
    }

    let current = valueIsBand ? band(value.low, value.mid, value.high) : bandFromPoint(value);
    const moistureBand = needsMoisture ? validateMoistureBand(moistureRaw) : null;
    const yieldBand = needsCooking ? validateYieldBand(yieldRaw) : null;
    const retentionBand = needsCooking ? validateRetentionBand(retentionRaw, from === 'cooked') : null;

    if (from === 'dryMatter') {
        current = mulBand(current, dryFraction100Band(moistureBand));
    } else if (from === 'cooked') {
        current = mulBand(mulBand(current, yieldBand), invertPositiveBand(retentionBand, 'retention'));
    }

    if (to === 'dryMatter') {
        current = mulBand(current, invertPositiveBand(dryFraction100Band(moistureBand), '100 - moisturePercent'));
    } else if (to === 'cooked') {
        current = mulBand(mulBand(current, retentionBand), invertPositiveBand(yieldBand, 'yieldFraction'));
    }
    return current;
}

// Pure engine surface, exposed on window.AminoAcidLab for specs and browser use.
const AminoAcidLab = {
    SCORED_AMINO_ACIDS,
    INDIVIDUAL_AMINO_ACIDS,
    REQUIREMENT_AGE_GROUPS,
    BASES,
    DEFAULT_PATTERN_KEY,
    LB_TO_KG,
    TIE_EPSILON,
    BAND_MID_MAX_WIDTH_RATIO,
    BAND_LABEL,
    ADULT_SULFUR_SPLIT,
    SCORING_PATTERNS,
    REQUIREMENTS,
    MissingBasisFactorError,
    lbToKg,
    requirements,
    resolvePattern,
    scoreProtein,
    scoreProteinBand,
    diaas,
    pdcaas,
    band,
    bandFromPoint,
    mulBand,
    addBand,
    scaleBand,
    widthRatio,
    envelope,
    convertBasis,
};

if (typeof window !== 'undefined') {
    window.AminoAcidLab = AminoAcidLab;
}

export default AminoAcidLab;
