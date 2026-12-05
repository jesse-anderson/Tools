// Human equivalent dose by body surface area. Pure: no DOM.
//
// Every constant here is traced to an entry in SOURCES below, and each SOURCES
// entry names what it backs. The archived files live in
// data/hed_calculator/sources/ and are local only (gitignored), so
// data/hed_calculator/README.md carries the same list in the repository.

export const SOURCES = Object.freeze([
    {
        id: 'fda2005',
        citation: 'FDA, Guidance for Industry: Estimating the Maximum Safe Starting Dose in Initial Clinical Trials for Therapeutics in Adult Healthy Volunteers, July 2005.',
        url: 'https://www.fda.gov/media/72309/download',
        file: 'fda_2005_mrsd_guidance.pdf',
        backs: [
            'The 15 species rows: reference weight, working weight range, body surface area and km (Tables 1 and 3).',
            'The 0.33 exponent, and the formula for weights outside a working range (Table 3 footnote b).',
            'The 60 kg human the HED is defined for ("Assumes 60 kg human", Tables 1 and 3).',
            'The default safety factor of 10.',
            'km = 100/K x W^0.33, and the rat km of 5.2 at 100 g against 7.0 at 250 g (Appendix C section B).',
            'The worked examples this tool is tested against: 75 mg/kg in a 250 g rat, 15 mg/kg in a dog, and 25 mg/kg in 4.0 kg rabbits.',
            'The human weights the guidance tested, 50 to 80 kg (Tables 4 and 5).'
        ]
    },
    {
        id: 'elmeliegy2021',
        citation: 'Elmeliegy M, Udata C, Liao K, Yin D. Considerations on the Calculation of the Human Equivalent Dose from Toxicology Studies for Biologic Anticancer Agents. Clin Pharmacokinet. 2021;60(5):563-567.',
        doi: '10.1007/s40262-021-00987-2',
        url: 'https://doi.org/10.1007/s40262-021-00987-2',
        file: 'elmeliegy_2021_hed_biologics.pdf',
        backs: [
            'The "weight entered" convention: the same equation with the human weight as a variable rather than fixed at 60 kg.',
            'Its recommendation to "consider the average body weight of the target patient population in the first-in-patient study rather than assuming standard body weights".',
            'That the human weight matters less than the exponent or the animal weight ("of less impact than the scaling exponent and the monkey body weight").',
            'Its Table 1 conversion factors, which this tool is tested against.',
            'That the FDA guidance is written for adult healthy volunteers rather than for patients with advanced disease.'
        ]
    },
    {
        id: 'nair2016',
        citation: 'Nair AB, Jacob S. A simple practice guide for dose conversion between animals and human. J Basic Clin Pharm. 2016;7(2):27-31.',
        doi: '10.4103/0976-0105.177703',
        url: 'https://doi.org/10.4103/0976-0105.177703',
        file: 'nair_jacob_2016_dose_conversion.pdf',
        backs: [
            'km as average body weight divided by body surface area: 60 / 1.62 = 37 for the human.',
            'Its worked example, 18 mg/kg in a 150 g rat giving 2.5 mg/kg and 150 mg in total, which this tool is tested against.',
            'The warning not to use allometric scaling to turn an adult dose into a dose for a child.'
        ]
    },
    {
        id: 'freireich1966',
        citation: 'Freireich EJ, Gehan EA, Rall DP, Schmidt LH, Skipper HE. Quantitative comparison of toxicity of anticancer agents in mouse, rat, hamster, dog, monkey, and man. Cancer Chemother Rep. 1966;50(4):219-244.',
        pubmed: '4957125',
        url: 'https://pubmed.ncbi.nlm.nih.gov/4957125/',
        file: null,
        notArchived: 'Not open access, and not available from the publisher without a subscription. Every figure this tool takes from it is quoted in the FDA 2005 guidance, which is archived, so nothing here rests on the original alone.',
        backs: [
            'The origin of km = 100/K x W^0.33 and of the species K values, as cited by the FDA guidance.',
            'The adult human reference row, 60 kg at 1.6 m2 giving km 37.'
        ]
    }
]);

export function findSource(id) {
    return SOURCES.find((s) => s.id === id) || null;
}

// Table 3. Human and child carry "---" for the working weight range: the HED is
// defined for a 60 kg human, and the child km is "provided for reference only".
// [fda2005]
export const SPECIES = Object.freeze([
    { id: 'human', name: 'Human', weight: 60, km: 37, range: null, bsa: 1.62 },
    { id: 'child', name: 'Child', weight: 20, km: 25, range: null, bsa: 0.80 },
    { id: 'mouse', name: 'Mouse', weight: 0.02, km: 3, range: [0.011, 0.034], bsa: 0.007 },
    { id: 'hamster', name: 'Hamster', weight: 0.08, km: 5, range: [0.047, 0.157], bsa: 0.016 },
    { id: 'rat', name: 'Rat', weight: 0.15, km: 6, range: [0.080, 0.270], bsa: 0.025 },
    { id: 'ferret', name: 'Ferret', weight: 0.3, km: 7, range: [0.160, 0.540], bsa: 0.043 },
    { id: 'guinea', name: 'Guinea pig', weight: 0.4, km: 8, range: [0.208, 0.700], bsa: 0.05 },
    { id: 'rabbit', name: 'Rabbit', weight: 1.8, km: 12, range: [0.9, 3.0], bsa: 0.15 },
    { id: 'dog', name: 'Dog', weight: 10, km: 20, range: [5, 17], bsa: 0.50 },
    { id: 'monkey', name: 'Monkey', weight: 3, km: 12, range: [1.4, 4.9], bsa: 0.25 },
    { id: 'marmoset', name: 'Marmoset', weight: 0.35, km: 6, range: [0.140, 0.720], bsa: 0.06 },
    { id: 'squirrel', name: 'Squirrel monkey', weight: 0.6, km: 7, range: [0.290, 0.970], bsa: 0.09 },
    { id: 'baboon', name: 'Baboon', weight: 12, km: 20, range: [7, 23], bsa: 0.60 },
    { id: 'micropig', name: 'Micro-pig', weight: 20, km: 27, range: [10, 33], bsa: 0.74 },
    { id: 'minipig', name: 'Mini-pig', weight: 40, km: 35, range: [25, 64], bsa: 1.14 }
]);

// Surface area grows with about the 0.67 power of weight, so a dose per kg
// carries the remaining 0.33. Elmeliegy et al. write the same exponent as
// 1 - 0.67. The guidance writes 0.33, and so does this page, so its results
// match the guidance; geometry would give 1/3 and the difference is under 2%
// from rat to human. [fda2005, elmeliegy2021 eq. 1]
export const BSA_EXPONENT = 0.67;
export const EXPONENT = 0.33;
export const SAFETY_FACTOR = 10;

// The weight the guidance defines the HED for, and the human weights it checked
// its standard factors against in Tables 4 and 5. The tested span is shown to
// the reader and changes no arithmetic: the guidance sets no working weight
// range for people, and no other source read here sets one either. [fda2005]
export const GUIDANCE_HUMAN_WEIGHT = 60;
export const GUIDANCE_TESTED_HUMAN_RANGE = Object.freeze([50, 80]);

// Which human weight the scaling uses. The two agree exactly at 60 kg and
// diverge smoothly away from it, so neither introduces a step.
export const HUMAN_CONVENTIONS = Object.freeze({
    guidance: {
        id: 'guidance',
        label: 'FDA guidance: a 60 kg human',
        short: '60 kg reference human',
        note: 'The HED is per kg of the guidance\'s 60 kg human, so it does not change with the weight entered; that weight only multiplies the HED into a total. This is the basis a regulatory submission uses.',
        source: 'fda2005'
    },
    entered: {
        id: 'entered',
        label: 'The weight entered',
        short: 'weight as entered',
        note: 'The human weight entered goes into the scaling, so the HED per kg falls as the person gets heavier. Elmeliegy et al. (2021) use the equation this way and recommend the average weight of the target population rather than a standard weight. This departs from the guidance, whose tables all assume 60 kg.',
        source: 'elmeliegy2021'
    }
});

export const UNITS = Object.freeze({
    mg_kg: { label: 'mg/kg', perKg: true, toMg: 1 },
    ug_kg: { label: 'µg/kg', perKg: true, toMg: 1e-3 },
    g_kg: { label: 'g/kg', perKg: true, toMg: 1e3 },
    mmol_kg: { label: 'mmol/kg', perKg: true, molar: true, toMg: 1 },
    umol_kg: { label: 'µmol/kg', perKg: true, molar: true, toMg: 1e-3 },
    mg_abs: { label: 'mg (total)', perKg: false, toMg: 1 },
    ug_abs: { label: 'µg (total)', perKg: false, toMg: 1e-3 }
});

export function findSpecies(id) {
    return SPECIES.find((s) => s.id === id) || null;
}

// Human and child: the two rows the guidance gives a reference weight without a
// working range. The convention decides what their entered weight does.
export function isReferenceWeightSpecies(species) {
    return species.range === null;
}

// True for a reference-weight species, and for an animal inside its own range.
export function inWorkingRange(species, weightKg) {
    if (isReferenceWeightSpecies(species)) return true;
    return weightKg >= species.range[0] && weightKg <= species.range[1];
}

// km at a given weight, km_ref * (W / W_ref)^0.33. This is the guidance's
// km = 100/K * W^0.33 with K set so it returns the table km at the reference
// weight: for the rat it gives 5.2 at 100 g and 7.0 at 250 g, as the guidance
// states. [fda2005 Appendix C section B]
export function scaledKm(species, weightKg) {
    return species.km * Math.pow(weightKg / species.weight, EXPONENT);
}

// Weight over the reference surface area, which holds surface area fixed as
// weight changes. Shown only to compare against scaledKm.
export function linearKm(species, weightKg) {
    return weightKg / species.bsa;
}

// The km a conversion uses. An animal always takes its table km, and the
// working-range check reports how far that is being stretched. A
// reference-weight species takes the table km under the guidance convention,
// and a weight-scaled km under the entered convention.
export function effectiveKm(species, weightKg, convention = 'guidance') {
    if (!isReferenceWeightSpecies(species)) return species.km;
    return convention === 'entered' ? scaledKm(species, weightKg) : species.km;
}

// The weight the out-of-range formula uses.
export function effectiveWeight(species, weightKg, convention = 'guidance') {
    if (!isReferenceWeightSpecies(species)) return weightKg;
    return convention === 'entered' ? weightKg : species.weight;
}

function fail(field, message) {
    return { ok: false, error: { field, message } };
}

function positive(value) {
    return Number.isFinite(value) && value > 0;
}

/**
 * Convert a dose. Inputs: sourceId, targetId, sourceWeightKg, targetWeightKg,
 * dose, unit, mw (molar units), safety, forceStandard, humanWeight
 * ('guidance' or 'entered'), and sourceKm / targetKm when the user enters their
 * own. Returns { ok: false, error } or the result, with the method used and,
 * where the guidance offers a second method, the figure that one would give.
 */
export function convert(input) {
    const source = findSpecies(input.sourceId);
    const target = findSpecies(input.targetId);
    if (!source) return fail('srcSpecies', 'Choose a source species.');
    if (!target) return fail('tgtSpecies', 'Choose a target species.');
    const unit = UNITS[input.unit];
    if (!unit) return fail('doseUnit', 'Choose a dose unit.');
    const convention = input.humanWeight === 'entered' ? 'entered' : 'guidance';

    const { sourceWeightKg: ws, targetWeightKg: wt, dose, mw } = input;
    if (!positive(ws)) return fail('srcWeight', 'Source weight must be greater than 0 kg.');
    if (!positive(wt)) return fail('tgtWeight', 'Target weight must be greater than 0 kg.');
    if (!Number.isFinite(dose) || dose < 0) return fail('inputDose', 'Dose must be 0 or more.');
    if (unit.molar && !positive(mw)) return fail('mw', 'Molecular weight must be greater than 0 g/mol for a molar dose.');

    const manual = input.sourceKm != null || input.targetKm != null;
    if (input.sourceKm != null && !positive(input.sourceKm)) return fail('srcKm', 'Source km must be greater than 0.');
    if (input.targetKm != null && !positive(input.targetKm)) return fail('tgtKm', 'Target km must be greater than 0.');
    const kmS = input.sourceKm != null ? input.sourceKm : effectiveKm(source, ws, convention);
    const kmT = input.targetKm != null ? input.targetKm : effectiveKm(target, wt, convention);

    let mgKg = dose * unit.toMg * (unit.molar ? mw : 1);
    if (!unit.perKg) mgKg /= ws;

    const sourceInRange = inWorkingRange(source, ws);
    const targetInRange = inWorkingRange(target, wt);
    const deviation = !sourceInRange || !targetInRange;

    const tableFactor = kmS / kmT;
    const fwS = effectiveWeight(source, ws, convention);
    const fwT = effectiveWeight(target, wt, convention);
    const formulaFactor = Math.pow(fwS / fwT, EXPONENT);

    let method;
    let factor;
    if (manual) {
        method = 'manual';
        factor = tableFactor;
    } else if (deviation && !input.forceStandard) {
        method = 'formula';
        factor = formulaFactor;
    } else {
        method = deviation ? 'forced' : 'table';
        factor = tableFactor;
    }

    const divisor = input.safety ? SAFETY_FACTOR : 1;
    const perKg = (mgKg * factor) / divisor;
    let alternative = null;
    if (method === 'formula') alternative = { method: 'table', perKg: (mgKg * tableFactor) / divisor };
    if (method === 'forced') alternative = { method: 'formula', perKg: (mgKg * formulaFactor) / divisor };

    // Information only: where the guidance stopped checking its own factors.
    const [testedLow, testedHigh] = GUIDANCE_TESTED_HUMAN_RANGE;
    const outsideTested = target.id === 'human' && (wt < testedLow || wt > testedHigh);

    return {
        ok: true,
        source,
        target,
        convention,
        method,
        mgKg,
        factor,
        kmSource: kmS,
        kmTarget: kmT,
        formulaWeights: [fwS, fwT],
        sourceInRange,
        targetInRange,
        outsideTestedHumanRange: outsideTested,
        safety: Boolean(input.safety),
        perKg,
        total: perKg * wt,
        alternative
    };
}

// Significant figures with grouping, so a microgram-scale dose never prints as 0.
export function formatSig(value, sig = 4) {
    if (!Number.isFinite(value)) return '-';
    if (value === 0) return '0';
    return value.toLocaleString('en-US', { maximumSignificantDigits: sig });
}
