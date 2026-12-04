// Daily reference amounts and taste levels, each with its source. Figures are
// copied from the sources named in docs/SOW/MINERAL_WATER_TUNER_SOW.md.

export const SOURCES = {
    fdaDv: 'FDA Daily Value reference, 21 CFR 101.9(c)',
    nasem2019: 'NASEM 2019, Dietary Reference Intakes for Sodium and Potassium (doi 10.17226/25353)',
    iomMg: 'IOM 1997 tolerable upper intake, via NIH Office of Dietary Supplements',
    otcAntacid: 'FDA OTC antacid monograph M001 (formerly 21 CFR 331.11)',
    otcK: '21 CFR 201.72',
    whoNa: 'WHO 2003, Sodium in Drinking-water (WHO/SDE/WSH/03.04/15)',
    whoCl: 'WHO Guidelines for Drinking-water Quality, acceptability chapter',
    whoGdwq: 'WHO Guidelines for Drinking-water Quality, acceptability chapter (sodium)',
    whoSO4: 'WHO, Sulfate in Drinking-water background document',
    epa143: 'EPA secondary drinking water standards, 40 CFR 143',
    schiffman1995: 'Schiffman et al. 1995, Brain Res Bull 37:623 (doi 10.1016/0361-9230(95)00054-i)',
    cormick2022: 'Cormick et al. 2022, Gates Open Res 5:151 (doi 10.12688/gatesopenres.13361.2)',
    dietrich2013: 'Dietrich and Gallagher 2013, JAWWA (doi 10.5942/jawwa.2013.105.0049)',
    honig2020: 'Honig et al. 2020, Foods 9:1875 (doi 10.3390/foods9121875)',
    hoehl2014: 'Hoehl et al. 2014, Ernaehrungs Umschau 61:130 (doi 10.4455/eu.2014.023)',
};

// mg per day. dv: FDA Daily Value.
export const DAILY = {
    Na: { dv: 2300, src: 'fdaDv', note: 'NASEM 2019 also sets 2,300 mg as the level to reduce intake below.' },
    K: { dv: 4700, src: 'fdaDv', note: 'NASEM 2019 adequate intake: 3,400 mg men, 2,600 mg women.' },
    Ca: { dv: 1300, src: 'fdaDv' },
    Mg: { dv: 420, src: 'fdaDv', ul: 350, ulSrc: 'iomMg',
        note: 'The 350 mg limit applies to magnesium from supplements and added salts, not food.' },
    Cl: { dv: 2300, src: 'fdaDv' },
};

// Sodium ceiling for sodium bicarbonate as an antacid: mEq of sodium per day.
export const ANTACID_NA_MEQ = { under60: 200, from60: 100, src: 'otcAntacid' };
export const OTC_K_WARNING_MG = { mg: 975, src: 'otcK' };

// Taste flags, mg/L of the named ion. level: 'notice' means many people can
// tell the water apart; 'object' means people dislike it. A flag with a salt
// is measured for that salt only and is compared with the ion that salt adds;
// one without a salt is compared with the whole water.
// Schiffman 1995 gives molarity of the salt: KCl 2.42 mM is 94.6 mg/L K,
// K2CO3 2.86 mM is 223.6 mg/L K, K citrate 0.300 mM is 35.2 mg/L K.
export const TASTE = [
    { ion: 'Na', mgL: 200, level: 'notice', when: 'average taste threshold for sodium', src: 'whoGdwq' },
    { ion: 'Na', salt: 'na2co3', mgL: 20, level: 'notice', when: 'as sodium carbonate', src: 'whoNa' },
    { ion: 'Na', salt: 'nacl', mgL: 150, level: 'notice', when: 'as sodium chloride', src: 'whoNa' },
    { ion: 'Na', salt: 'nahco3', mgL: 420, level: 'notice', when: 'as sodium bicarbonate', src: 'whoNa' },
    { ion: 'K', salt: 'kcl', mgL: 94.6, level: 'notice', when: 'as potassium chloride', src: 'schiffman1995' },
    { ion: 'K', salt: 'k2co3', mgL: 223.6, level: 'notice', when: 'as potassium carbonate', src: 'schiffman1995' },
    { ion: 'K', salt: 'kcit', mgL: 35.2, level: 'notice', when: 'as potassium citrate', src: 'schiffman1995' },
    { ion: 'Ca', salt: 'cacl2', mgL: 291, level: 'notice', when: 'as calcium chloride', src: 'cormick2022' },
    { ion: 'Ca', salt: 'calac', mgL: 676, level: 'notice', when: 'as calcium lactate', src: 'cormick2022' },
    { ion: 'Ca', salt: 'cagluc', mgL: 587, level: 'notice', when: 'as calcium gluconate, 25% of tasters', src: 'cormick2022' },
    { ion: 'Mg', mgL: 10, level: 'notice', when: 'many people, bitter', src: 'dietrich2013' },
    { ion: 'Mg', salt: 'mgcl2', mgL: 47, level: 'object', when: 'as magnesium chloride', src: 'honig2020' },
    { ion: 'Cl', mgL: 200, level: 'notice', when: 'salty, with sodium or calcium', src: 'whoCl' },
    { ion: 'Cl', mgL: 250, level: 'object', when: 'EPA secondary standard', src: 'epa143' },
    { ion: 'SO4', mgL: 250, level: 'object', when: 'EPA secondary standard', src: 'epa143' },
    { ion: 'TDS', mgL: 500, level: 'object', when: 'EPA secondary standard', src: 'epa143' },
];

// Citric acid sourness in deionized water, as citric acid mg/L (Hoehl 2014,
// ISO/5 and ISO/10 series, converted at 192.12 g/mol).
export const SOUR_CITRIC_MG_L = { detect: 12, recognize: 15, src: 'hoehl2014' };

// EPA 40 CFR 143 pH range; above it the water reads as soda-like and slippery.
export const PH_RANGE = { low: 6.5, high: 8.5, src: 'epa143' };
