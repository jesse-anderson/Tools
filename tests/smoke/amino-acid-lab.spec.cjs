// Engine tests for Amino Acid Lab via window.AminoAcidLab.
// Page: tools/amino-acid-lab.html
//
// Independent anchor: Mathai JK, Liu Y, Stein HH (2017), Br J Nutr 117:490-499,
// Tables 1, 4, and 5 (8 foods x 3 FAO FNP 92 (2013) Table 5 patterns). MPC is
// included in the fixture for limiting-AA checks only because the paper's own
// tables do not reproduce its published adult/child SAA DIAAS figures.
const { test, expect } = require('@playwright/test');

const HARNESS_PATH = '/__amino-acid-engine-harness__';

async function loadEngine(page, baseURL) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.route(`${baseURL}${HARNESS_PATH}`, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!DOCTYPE html><html><head><meta charset="utf-8"><script type="module" src="/js/amino_acid_lab/amino-acid-engine.js"></script></head><body></body></html>',
    });
  });

  await page.goto(`${baseURL}${HARNESS_PATH}`);
  await expect.poll(() => page.evaluate(() => typeof window.AminoAcidLab), { timeout: 10000 })
    .toBe('object');
  expect(errors).toEqual([]);
}

// Mathai JK, Liu Y, Stein HH (2017) Tables 1, 4, and 5.
// aaPercent and cpPercent are g per 100 g as-fed; sidPercent and sttdPercent are %.
const MATHAI_FOODS = {
  WPI: {
    cpPercent: 85.23,
    aaPercent: { His: 1.71, Ile: 5.95, Leu: 9.91, Lys: 8.64, Met: 1.94, Cys: 2.14, Phe: 2.85, Tyr: 2.60, Thr: 6.58, Trp: 1.83, Val: 5.29 },
    sidPercent: { His: 100, Ile: 98, Leu: 99, Lys: 98, Met: 98, Cys: 98, Phe: 98, Tyr: 99, Thr: 94, Trp: 100, Val: 97 },
    sidCpPercent: 101,
    sttdPercent: 96,
  },
  WPC: {
    cpPercent: 78.01,
    aaPercent: { His: 1.72, Ile: 4.94, Leu: 9.27, Lys: 7.83, Met: 1.77, Cys: 1.91, Phe: 2.87, Tyr: 2.55, Thr: 5.39, Trp: 1.57, Val: 4.83 },
    sidPercent: { His: 97, Ile: 97, Leu: 98, Lys: 96, Met: 97, Cys: 95, Phe: 96, Tyr: 96, Thr: 91, Trp: 98, Val: 95 },
    sidCpPercent: 98,
    sttdPercent: 97,
  },
  MPC: {
    cpPercent: 67.93,
    aaPercent: { His: 2.04, Ile: 3.61, Leu: 6.91, Lys: 5.50, Met: 1.83, Cys: 0.46, Phe: 3.42, Tyr: 3.42, Thr: 3.02, Trp: 1.01, Val: 4.43 },
    sidPercent: { His: 99, Ile: 93, Leu: 98, Lys: 96, Met: 97, Cys: 85, Phe: 97, Tyr: 98, Thr: 93, Trp: 97, Val: 94 },
    sidCpPercent: 92,
    sttdPercent: 97,
  },
  SMP: {
    cpPercent: 34.65,
    aaPercent: { His: 1.07, Ile: 1.80, Leu: 3.47, Lys: 2.90, Met: 0.83, Cys: 0.26, Phe: 1.70, Tyr: 1.61, Thr: 1.50, Trp: 0.54, Val: 2.27 },
    sidPercent: { His: 94, Ile: 89, Leu: 94, Lys: 95, Met: 96, Cys: 73, Phe: 94, Tyr: 95, Thr: 82, Trp: 91, Val: 90 },
    sidCpPercent: 90,
    sttdPercent: 96,
  },
  PPC: {
    cpPercent: 54.46,
    aaPercent: { His: 1.43, Ile: 2.31, Leu: 4.04, Lys: 4.11, Met: 0.49, Cys: 0.63, Phe: 2.70, Tyr: 1.79, Thr: 1.95, Trp: 0.48, Val: 2.61 },
    sidPercent: { His: 95, Ile: 91, Leu: 92, Lys: 96, Met: 90, Cys: 75, Phe: 92, Tyr: 93, Thr: 88, Trp: 87, Val: 89 },
    sidCpPercent: 95,
    sttdPercent: 94,
  },
  SPI: {
    cpPercent: 92.66,
    aaPercent: { His: 2.41, Ile: 4.38, Leu: 7.38, Lys: 5.69, Met: 1.18, Cys: 1.06, Phe: 4.86, Tyr: 3.31, Thr: 3.35, Trp: 1.30, Val: 4.42 },
    sidPercent: { His: 97, Ile: 95, Leu: 95, Lys: 97, Met: 96, Cys: 91, Phe: 96, Tyr: 96, Thr: 92, Trp: 96, Val: 94 },
    sidCpPercent: 94,
    sttdPercent: 96,
  },
  SoyaFlour: {
    cpPercent: 52.29,
    aaPercent: { His: 1.43, Ile: 2.35, Leu: 4.00, Lys: 3.30, Met: 0.73, Cys: 0.72, Phe: 2.60, Tyr: 1.82, Thr: 2.00, Trp: 0.79, Val: 2.53 },
    sidPercent: { His: 92, Ile: 92, Leu: 91, Lys: 93, Met: 93, Cys: 81, Phe: 92, Tyr: 93, Thr: 87, Trp: 92, Val: 91 },
    sidCpPercent: 92,
    sttdPercent: 90,
  },
  Wheat: {
    cpPercent: 11.67,
    aaPercent: { His: 0.30, Ile: 0.39, Leu: 0.78, Lys: 0.39, Met: 0.21, Cys: 0.25, Phe: 0.52, Tyr: 0.24, Thr: 0.34, Trp: 0.12, Val: 0.52 },
    sidPercent: { His: 85, Ile: 86, Leu: 86, Lys: 77, Met: 88, Cys: 86, Phe: 87, Tyr: 90, Thr: 80, Trp: 74, Val: 83 },
    sidCpPercent: 91,
    sttdPercent: 86,
  },
};

const MATHAI_DIAAS_CASES = [
  // fao2013.infant
  { pattern: 'fao2013.infant', food: 'WPI',       recomputed:  66.99, printed:  67, limiting: 'AAA' },
  { pattern: 'fao2013.infant', food: 'WPC',       recomputed:  70.96, printed:  71, limiting: 'AAA' },
  { pattern: 'fao2013.infant', food: 'SMP',       recomputed:  80.68, printed:  81, limiting: 'Thr' },
  { pattern: 'fao2013.infant', food: 'PPC',       recomputed:  45.11, printed:  45, limiting: 'Trp' },
  { pattern: 'fao2013.infant', food: 'SPI',       recomputed:  68.59, printed:  68, limiting: 'SAA' },
  { pattern: 'fao2013.infant', food: 'SoyaFlour', recomputed:  72.51, printed:  73, limiting: 'Leu' },
  { pattern: 'fao2013.infant', food: 'Wheat',     recomputed:  37.29, printed:  37, limiting: 'Lys' },
  // fao2013.child
  { pattern: 'fao2013.child',  food: 'WPI',       recomputed: 100.32, printed: 100, limiting: 'His' },
  { pattern: 'fao2013.child',  food: 'WPC',       recomputed: 106.94, printed: 107, limiting: 'His' },
  { pattern: 'fao2013.child',  food: 'SMP',       recomputed: 105.46, printed: 105, limiting: 'SAA' },
  { pattern: 'fao2013.child',  food: 'PPC',       recomputed:  62.13, printed:  62, limiting: 'SAA' },
  { pattern: 'fao2013.child',  food: 'SPI',       recomputed:  83.83, printed:  84, limiting: 'SAA' },
  { pattern: 'fao2013.child',  food: 'SoyaFlour', recomputed:  89.39, printed:  89, limiting: 'SAA' },
  { pattern: 'fao2013.child',  food: 'Wheat',     recomputed:  45.14, printed:  45, limiting: 'Lys' },
  // fao2013.adult3plus
  { pattern: 'fao2013.adult3plus', food: 'WPI',       recomputed: 125.40, printed: 125, limiting: 'His' },
  { pattern: 'fao2013.adult3plus', food: 'WPC',       recomputed: 133.67, printed: 133, limiting: 'His' },
  { pattern: 'fao2013.adult3plus', food: 'SMP',       recomputed: 123.80, printed: 123, limiting: 'SAA' },
  { pattern: 'fao2013.adult3plus', food: 'PPC',       recomputed:  72.93, printed:  73, limiting: 'SAA' },
  { pattern: 'fao2013.adult3plus', food: 'SPI',       recomputed:  98.41, printed:  98, limiting: 'SAA' },
  { pattern: 'fao2013.adult3plus', food: 'SoyaFlour', recomputed: 104.94, printed: 105, limiting: 'SAA' },
  { pattern: 'fao2013.adult3plus', food: 'Wheat',     recomputed:  53.61, printed:  54, limiting: 'Lys' },
];

test.describe('engine handle and surface', () => {
  test('exposes the pure API and fixed amino acid order on window.AminoAcidLab', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const shape = await page.evaluate(() => {
      const A = window.AminoAcidLab;
      return {
        aminoAcids: A.SCORED_AMINO_ACIDS,
        defaultPattern: A.DEFAULT_PATTERN_KEY,
        bandLabel: A.BAND_LABEL,
        sulfurSplit: A.ADULT_SULFUR_SPLIT,
        fns: [
          typeof A.scoreProtein,
          typeof A.scoreProteinBand,
          typeof A.diaas,
          typeof A.pdcaas,
          typeof A.requirements,
          typeof A.lbToKg,
          typeof A.band,
          typeof A.bandFromPoint,
          typeof A.mulBand,
          typeof A.addBand,
          typeof A.scaleBand,
          typeof A.widthRatio,
          typeof A.envelope,
          typeof A.convertBasis,
          typeof A.MissingBasisFactorError,
        ],
      };
    });

    expect(shape.aminoAcids).toEqual(['His', 'Ile', 'Leu', 'Lys', 'SAA', 'AAA', 'Thr', 'Trp', 'Val']);
    expect(shape.defaultPattern).toBe('fao2013.adult3plus');
    expect(shape.bandLabel).toBe('range from the sources used');
    expect(shape.sulfurSplit.Met).toBe(10.4);
    expect(shape.sulfurSplit.Cys).toBe(4.1);
    expect(shape.sulfurSplit.sumUnrounded).toBe(14.5);
    expect(shape.sulfurSplit.recommendedSAA).toBe(15);
    expect(shape.fns.every((t) => t === 'function')).toBe(true);
  });
});

test.describe('Mathai 2017 DIAAS independent anchor', () => {
  test('reproduces all 21 non-MPC DIAAS values within 0.05 and matches limiting amino acids', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const results = await page.evaluate(({ foods, cases }) => {
      const A = window.AminoAcidLab;
      return cases.map((c) => {
        const res = A.diaas(foods[c.food], c.pattern);
        return { ...c, gotDiaas: res.diaas, gotLimiting: res.limiting };
      });
    }, { foods: MATHAI_FOODS, cases: MATHAI_DIAAS_CASES });

    for (const r of results) {
      expect(r.gotLimiting, `${r.pattern} ${r.food} limiting`).toBe(r.limiting);
      expect(Math.abs(r.gotDiaas - r.recomputed), `${r.pattern} ${r.food} vs recomputed ${r.recomputed}`).toBeLessThan(0.05);
    }
  });

  test('lands all 21 non-MPC DIAAS values within 1.5 points of Mathai 2017 printed figures', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const results = await page.evaluate(({ foods, cases }) => {
      const A = window.AminoAcidLab;
      return cases.map((c) => {
        const res = A.diaas(foods[c.food], c.pattern);
        return { ...c, gotDiaas: res.diaas };
      });
    }, { foods: MATHAI_FOODS, cases: MATHAI_DIAAS_CASES });

    for (const r of results) {
      expect(Math.abs(r.gotDiaas - r.printed), `${r.pattern} ${r.food} vs printed ${r.printed}`).toBeLessThanOrEqual(1.5);
    }
  });

  test('MPC matches limiting amino acids across all three patterns without fudge factors', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate((mpc) => {
      const A = window.AminoAcidLab;
      return {
        infant: A.diaas(mpc, 'fao2013.infant'),
        child: A.diaas(mpc, 'fao2013.child'),
        adult: A.diaas(mpc, 'fao2013.adult3plus'),
      };
    }, MATHAI_FOODS.MPC);

    expect(out.infant.limiting).toBe('Trp');
    expect(out.child.limiting).toBe('SAA');
    expect(out.adult.limiting).toBe('SAA');
  });

  test('wheat DIAAS matches explicit hand calculation', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const res = await page.evaluate((wheat) => {
      return window.AminoAcidLab.diaas(wheat, 'fao2013.adult3plus');
    }, MATHAI_FOODS.Wheat);

    // 0.39 g Lys/100g * 77% SID / 11.67 g CP/100g * 1000 = 25.7326... mg/g protein.
    const expectedDigestibleLys = (0.39 * 0.77 / 11.67) * 1000;
    const expectedRatio = expectedDigestibleLys / 48;
    const expectedDiaas = expectedRatio * 100;

    expect(res.digestibleAA.Lys).toBeCloseTo(25.733, 3);
    expect(res.digestibleAA.Lys).toBeCloseTo(expectedDigestibleLys, 10);
    expect(res.score).toBeCloseTo(0.5361, 4);
    expect(res.score).toBeCloseTo(expectedRatio, 10);
    expect(res.diaas).toBeCloseTo(53.61, 2);
    expect(res.diaas).toBeCloseTo(expectedDiaas, 10);
    expect(res.limiting).toBe('Lys');
  });

  test('applies SID to Met and Cys separately before summing into SAA', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const mpc = MATHAI_FOODS.MPC;
    const res = await page.evaluate((food) => {
      return window.AminoAcidLab.diaas(food, 'fao2013.adult3plus');
    }, mpc);

    const expectedSeparate = (mpc.aaPercent.Met * mpc.sidPercent.Met + mpc.aaPercent.Cys * mpc.sidPercent.Cys) / 100 / mpc.cpPercent * 1000;
    const wrongSumFirstMeanSid = (mpc.aaPercent.Met + mpc.aaPercent.Cys) * ((mpc.sidPercent.Met + mpc.sidPercent.Cys) / 2) / 100 / mpc.cpPercent * 1000;

    expect(res.digestibleAA.SAA).toBeCloseTo(expectedSeparate, 10);
    expect(Math.abs(res.digestibleAA.SAA - wrongSumFirstMeanSid)).toBeGreaterThan(1.0);
    expect(res.diaas).toBeCloseTo((expectedSeparate / 23) * 100, 10);
    expect(Math.abs(res.diaas - (wrongSumFirstMeanSid / 23) * 100)).toBeGreaterThan(4.0);
  });

  test('does not clamp SID values above 100 and does not truncate DIAAS above 100', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate((wpi) => {
      const A = window.AminoAcidLab;
      const wpiAdult = A.diaas(wpi, 'fao2013.adult3plus');
      const elevated = {
        ...wpi,
        sidPercent: { ...wpi.sidPercent, His: 101 },
      };
      const wpi101 = A.diaas(elevated, 'fao2013.adult3plus');
      return { wpiAdult: wpiAdult.diaas, wpi101: wpi101.diaas };
    }, MATHAI_FOODS.WPI);

    expect(out.wpiAdult).toBeGreaterThan(125);
    expect(out.wpi101).toBeCloseTo(out.wpiAdult * (101 / 100), 10);
  });

  test('returns null when any per-amino-acid SID value is missing', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const results = await page.evaluate((wheat) => {
      const A = window.AminoAcidLab;
      const dropLys = { ...wheat, sidPercent: { ...wheat.sidPercent, Lys: undefined } };
      const dropCys = { ...wheat, sidPercent: { ...wheat.sidPercent, Cys: null } };
      const dropTyr = { ...wheat, sidPercent: { ...wheat.sidPercent, Tyr: undefined } };
      const noSid = { cpPercent: wheat.cpPercent, aaPercent: wheat.aaPercent, sidPercent: null };
      return {
        dropLys: A.diaas(dropLys, 'fao2013.adult3plus'),
        dropCys: A.diaas(dropCys, 'fao2013.adult3plus'),
        dropTyr: A.diaas(dropTyr, 'fao2013.adult3plus'),
        noSid: A.diaas(noSid, 'fao2013.adult3plus'),
      };
    }, MATHAI_FOODS.Wheat);

    expect(results.dropLys).toBeNull();
    expect(results.dropCys).toBeNull();
    expect(results.dropTyr).toBeNull();
    expect(results.noSid).toBeNull();
  });
});

test.describe('PDCAAS and scoreProtein', () => {
  test('truncates PDCAAS at 1.0 while returning untruncated values for comparison', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate((foods) => {
      const A = window.AminoAcidLab;
      const run = (f) => A.pdcaas({
        cpPercent: f.cpPercent,
        aaPercent: f.aaPercent,
        proteinDigestibilityPercent: f.sttdPercent,
      }, 'fao2013.adult3plus');
      return {
        mpc: run(foods.MPC),
        wpc: run(foods.WPC),
        wheat: run(foods.Wheat),
      };
    }, MATHAI_FOODS);

    expect(out.mpc.pdcaas).toBe(1.0);
    expect(out.mpc.truncated).toBe(true);
    expect(out.mpc.untruncated).toBeCloseTo(1.4217, 4);
    expect(out.mpc.limiting).toBe('SAA');

    expect(out.wpc.pdcaas).toBe(1.0);
    expect(out.wpc.truncated).toBe(true);
    expect(out.wpc.untruncated).toBeCloseTo(1.3367, 4);
    expect(out.wpc.limiting).toBe('His');

    expect(out.wheat.truncated).toBe(false);
    expect(out.wheat.pdcaas).toBeCloseTo(out.wheat.untruncated, 12);
    expect(out.wheat.untruncated).toBeCloseTo(0.5988, 4);
    expect(out.wheat.limiting).toBe('Lys');
  });

  test('scoreProtein breaks ties within 1e-12 by fixed order and lists all tied amino acids', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate(() => {
      const A = window.AminoAcidLab;
      const p = A.SCORING_PATTERNS['fao2013.adult3plus'].values;
      // Lys and Val both set to 0.5x pattern, with Val 5e-13 lower to test epsilon window.
      const tiedProfile = {
        His: p.His * 1.2,
        Ile: p.Ile * 1.2,
        Leu: p.Leu * 1.2,
        Lys: p.Lys * 0.5,
        SAA: p.SAA * 1.2,
        AAA: p.AAA * 1.2,
        Thr: p.Thr * 1.2,
        Trp: p.Trp * 1.2,
        Val: p.Val * (0.5 - 5e-13),
      };
      const noTieProfile = { ...tiedProfile, Val: p.Val * 1.2 };
      // Individual Met/Cys and Phe/Tyr inputs are summed into SAA and AAA and never scored separately.
      const splitInputs = {
        His: p.His, Ile: p.Ile, Leu: p.Leu, Lys: p.Lys * 0.8,
        Met: p.SAA * 0.6, Cys: p.SAA * 0.6,
        Phe: p.AAA * 0.6, Tyr: p.AAA * 0.6,
        Thr: p.Thr, Trp: p.Trp, Val: p.Val,
      };
      return {
        tied: A.scoreProtein(tiedProfile, 'fao2013.adult3plus'),
        noTie: A.scoreProtein(noTieProfile, 'fao2013.adult3plus'),
        split: A.scoreProtein(splitInputs, 'fao2013.adult3plus'),
      };
    });

    expect(out.tied.limiting).toBe('Lys');
    expect(out.tied.tied).toEqual(['Lys', 'Val']);
    expect(out.tied.score).toBeCloseTo(0.5, 11);

    expect(out.noTie.limiting).toBe('Lys');
    expect(out.noTie.tied).toEqual([]);

    expect(Object.keys(out.split.ratios)).toEqual(['His', 'Ile', 'Leu', 'Lys', 'SAA', 'AAA', 'Thr', 'Trp', 'Val']);
    expect(out.split.ratios.SAA).toBeCloseTo(1.2, 12);
    expect(out.split.ratios.AAA).toBeCloseTo(1.2, 12);
    expect(out.split.limiting).toBe('Lys');
  });
});

test.describe('WHO 2007 vs FAO 2013 erratum and adult pattern trap', () => {
  test('flags the four footnote 5 erratum entries and leaves >18y identical without flags', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const data = await page.evaluate(() => {
      const A = window.AminoAcidLab;
      return {
        p: A.SCORING_PATTERNS,
        r: A.REQUIREMENTS,
        aas: A.SCORED_AMINO_ACIDS,
      };
    });

    // Scoring pattern SAA values and flags.
    expect(data.p['who2007.0.5y'].values.SAA).toBe(28);
    expect(data.p['who2007.1-2y'].values.SAA).toBe(26);
    expect(data.p['who2007.3-10y'].values.SAA).toBe(24);
    expect(data.p['fao2013.t3.0.5y'].values.SAA).toBe(27);
    expect(data.p['fao2013.t3.1-2y'].values.SAA).toBe(25);
    expect(data.p['fao2013.t3.3-10y'].values.SAA).toBe(23);

    for (const [whoKey, faoKey] of [
      ['who2007.0.5y', 'fao2013.t3.0.5y'],
      ['who2007.1-2y', 'fao2013.t3.1-2y'],
      ['who2007.3-10y', 'fao2013.t3.3-10y'],
    ]) {
      expect(data.p[whoKey].supersededBy).toBe(faoKey);
      expect(typeof data.p[whoKey].correctionNote).toBe('string');
      expect(data.p[whoKey].correctionNote.length).toBeGreaterThan(0);
    }

    // WHO 11-14y is amended by FAO Table 3 (Leu 60->61, Trp 6.5->6.6) so supersededBy is set.
    expect(data.p['who2007.11-14y'].supersededBy).toBe('fao2013.t3.11-14y');
    expect(data.p['who2007.11-14y'].correctionNote).toBeNull();

    // Requirement 3-10y SAA erratum.
    expect(data.r.who2007['3-10y'].values.SAA).toBe(18);
    expect(data.r.fao2013['3-10y'].values.SAA).toBe(17);
    expect(data.r.who2007['3-10y'].supersededBy).toBe('fao2013.t3.3-10y');
    expect(typeof data.r.who2007['3-10y'].correctionNote).toBe('string');
    expect(data.r.who2007['3-10y'].correctionNote.length).toBeGreaterThan(0);

    // Adult >18y rows are identical across all nine amino acids and unflagged.
    for (const aa of data.aas) {
      expect(data.p['who2007.>18y'].values[aa]).toBe(data.p['fao2013.t3.>18y'].values[aa]);
      expect(data.r.who2007['>18y'].values[aa]).toBe(data.r.fao2013['>18y'].values[aa]);
    }
    expect(data.p['who2007.>18y'].supersededBy).toBeNull();
    expect(data.p['who2007.>18y'].correctionNote).toBeNull();
    expect(data.r.who2007['>18y'].supersededBy).toBeNull();
    expect(data.r.who2007['>18y'].correctionNote).toBeNull();
  });

  test('scoring against a superseded WHO pattern returns FAO-corrected values plus flags', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate((spi) => {
      const A = window.AminoAcidLab;
      const fromWho = A.diaas(spi, 'who2007.3-10y');
      const fromFao = A.diaas(spi, 'fao2013.t3.3-10y');
      const fromWhoObj = A.diaas(spi, A.SCORING_PATTERNS['who2007.0.5y']);
      const fromFao05 = A.diaas(spi, 'fao2013.t3.0.5y');
      return { fromWho, fromFao, fromWhoObj, fromFao05 };
    }, MATHAI_FOODS.SPI);

    // SPI is SAA-limited, so scoring against wrong SAA 24 vs corrected 23 gives a different score.
    expect(out.fromWho.superseded).toBe(true);
    expect(out.fromWho.requestedPattern).toBe('who2007.3-10y');
    expect(out.fromWho.patternKey).toBe('fao2013.t3.3-10y');
    expect(out.fromWho.supersededBy).toBe('fao2013.t3.3-10y');
    expect(out.fromWho.correctionNote).toContain('24');
    expect(out.fromWho.diaas).toBeCloseTo(out.fromFao.diaas, 12);

    expect(out.fromWhoObj.superseded).toBe(true);
    expect(out.fromWhoObj.patternKey).toBe('fao2013.t3.0.5y');
    expect(out.fromWhoObj.diaas).toBeCloseTo(out.fromFao05.diaas, 12);
  });

  test('adult pattern trap: adult3plus has Lys 48 vs >18y Lys 45, so wheat scores lower against adult3plus', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate((wheat) => {
      const A = window.AminoAcidLab;
      return {
        adult3plusLys: A.SCORING_PATTERNS['fao2013.adult3plus'].values.Lys,
        gt18Lys: A.SCORING_PATTERNS['fao2013.t3.>18y'].values.Lys,
        wheatAdult3plus: A.diaas(wheat, 'fao2013.adult3plus').diaas,
        wheatGt18: A.diaas(wheat, 'fao2013.t3.>18y').diaas,
      };
    }, MATHAI_FOODS.Wheat);

    expect(out.adult3plusLys).toBe(48);
    expect(out.gt18Lys).toBe(45);
    expect(out.wheatAdult3plus).toBeLessThan(out.wheatGt18);
    expect(out.wheatAdult3plus / out.wheatGt18).toBeCloseTo(45 / 48, 12);
  });
});

test.describe('daily amino acid requirements', () => {
  test('computes 70 kg adult WHO >18y requirements and exact pound conversion', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate(() => {
      const A = window.AminoAcidLab;
      return {
        adult70: A.requirements(70, '>18y', 'who2007'),
        child25Who: A.requirements(25, '3-10y', 'who2007'),
        kg154: A.lbToKg(154),
      };
    });

    expect(out.adult70.superseded).toBe(false);
    expect(out.adult70.mgPerDay.Lys).toBe(2100);
    expect(out.adult70.mgPerDay.Trp).toBe(280);
    expect(out.adult70.mgPerDay.SAA).toBe(1050); // 15 * 70, kept at report's rounded 15 rather than 14.5
    expect(out.adult70.sulfurSplit.Met).toBeCloseTo(728, 10);
    expect(out.adult70.sulfurSplit.Cys).toBeCloseTo(287, 10);
    expect(out.adult70.sulfurSplit.sumUnrounded).toBeCloseTo(1015, 10);
    expect(out.adult70.sulfurSplit.recommendedSAA).toBe(1050);

    // Superseded WHO 3-10y child requirement redirects to FAO 17 mg/kg/d with flag.
    expect(out.child25Who.superseded).toBe(true);
    expect(out.child25Who.resolvedReport).toBe('fao2013');
    expect(out.child25Who.mgPerDay.SAA).toBe(425);
    expect(out.child25Who.correctionNote).toContain('18');

    expect(Number(out.kg154.toFixed(2))).toBe(69.85);
  });
});

test.describe('worst-case source bands', () => {
  test('mulBand, addBand, scaleBand, widthRatio mid-dropping, envelope, and validation', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate(() => {
      const A = window.AminoAcidLab;
      const attempt = (fn) => {
        try { fn(); return { threw: false }; } catch (e) { return { threw: true, name: e.name, message: e.message }; }
      };

      const b1 = A.band(2, 3, 4);
      const b2 = A.band(1, 1.2, 1.4);
      const prodKeep = A.mulBand(b1, b2);     // low 2, high 5.6, ratio 2.8 <= 3 -> keeps mid
      const prodDrop = A.mulBand(b1, A.band(1, 1.5, 2)); // low 2, high 8, ratio 4 > 3 -> drops mid
      const wideDirect = A.band(1, 2, 3.5);   // ratio 3.5 > 3 -> drops mid
      const exactEdge = A.band(1, 2, 3);      // ratio 3.0 -> keeps mid
      const zeroRatio = A.widthRatio(A.band(0, null, 5));
      const sum = A.addBand(A.band(1, 2, 3), A.band(4, 5, 6));
      const scaled = A.scaleBand(A.band(2, 3, 4), 2.5);
      const pt = A.bandFromPoint(7);
      const env = A.envelope([
        { sourceKey: 'wu2020', value: 12 },
        { sourceKey: 'mathai2017', value: A.band(15, 18, 22) },
      ]);

      // Score a band profile where SAA has widthRatio > 3 (mid is null) so edges still score.
      const p = A.SCORING_PATTERNS['fao2013.adult3plus'].values;
      const bandProfile = {
        His: A.bandFromPoint(p.His * 1.2),
        Ile: A.bandFromPoint(p.Ile * 1.2),
        Leu: A.bandFromPoint(p.Leu * 1.2),
        Lys: A.bandFromPoint(p.Lys * 1.2),
        SAA: A.band(p.SAA * 0.4, p.SAA * 0.9, p.SAA * 1.6), // ratio 4 > 3 -> mid null
        AAA: A.bandFromPoint(p.AAA * 1.2),
        Thr: A.bandFromPoint(p.Thr * 1.2),
        Trp: A.bandFromPoint(p.Trp * 1.2),
        Val: A.bandFromPoint(p.Val * 1.2),
      };
      const bandScored = A.scoreProteinBand(bandProfile, 'fao2013.adult3plus');

      return {
        prodKeep,
        prodDrop,
        wideDirect,
        exactEdge,
        zeroRatio,
        sum,
        scaled,
        pt,
        env,
        bandScored,
        badMid: attempt(() => A.band(2, 1, 3)),
        badOrder: attempt(() => A.band(4, 3, 2)),
        badScale: attempt(() => A.scaleBand(b1, 0)),
      };
    });

    expect(out.prodKeep.low).toBeCloseTo(2, 12);
    expect(out.prodKeep.mid).toBeCloseTo(3.6, 12);
    expect(out.prodKeep.high).toBeCloseTo(5.6, 12);
    expect(out.prodKeep.label).toBe('range from the sources used');

    expect(out.prodDrop.low).toBe(2);
    expect(out.prodDrop.high).toBe(8);
    expect(out.prodDrop.mid).toBeNull();

    expect(out.wideDirect.mid).toBeNull();
    expect(out.exactEdge.mid).toBe(2);
    expect(out.zeroRatio).toBe(Infinity);

    expect(out.sum).toMatchObject({ low: 5, mid: 7, high: 9 });
    expect(out.scaled).toMatchObject({ low: 5, mid: 7.5, high: 10 });
    expect(out.pt).toMatchObject({ low: 7, mid: 7, high: 7 });

    expect(out.env).toEqual({
      low: 12,
      high: 22,
      lowSource: 'wu2020',
      highSource: 'mathai2017',
      mid: null,
      sources: ['wu2020', 'mathai2017'],
      label: 'range from the sources used',
    });

    expect(out.bandScored.mid).toBeNull();
    expect(out.bandScored.score.mid).toBeNull();
    expect(out.bandScored.low.score).toBeCloseTo(0.4, 12);
    expect(out.bandScored.low.limiting).toBe('SAA');
    expect(out.bandScored.high.score).toBeCloseTo(1.2, 12);

    expect(out.badMid.threw).toBe(true);
    expect(out.badOrder.threw).toBe(true);
    expect(out.badScale.threw).toBe(true);
  });
});

test.describe('basis conversion', () => {
  test('throws named MissingBasisFactorError distinguishable from bad argument errors', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate(() => {
      const A = window.AminoAcidLab;
      const capture = (fn) => {
        try {
          fn();
          return { threw: false };
        } catch (e) {
          return {
            threw: true,
            name: e.name,
            code: e.code || null,
            factor: e.factor || null,
            isMissingFactor: e instanceof A.MissingBasisFactorError,
            isRangeError: e instanceof RangeError,
          };
        }
      };

      return {
        missingMoisture: capture(() => A.convertBasis(10, 'dryMatter', 'freshRaw', {})),
        missingFactorsObj: capture(() => A.convertBasis(10, 'dryMatter', 'freshRaw')),
        missingRetention: capture(() => A.convertBasis(100, 'freshRaw', 'cooked', { yieldFraction: 0.75 })),
        badBasis: capture(() => A.convertBasis(10, 'dryMatter', 'freezeDried', { moisturePercent: 75 })),
        badMoisture: capture(() => A.convertBasis(10, 'dryMatter', 'freshRaw', { moisturePercent: 100 })),
        negativeVal: capture(() => A.convertBasis(-5, 'freshRaw', 'cooked', { yieldFraction: 0.75, retention: 0.9 })),
      };
    });

    expect(out.missingMoisture).toMatchObject({
      threw: true,
      name: 'MissingBasisFactorError',
      code: 'MISSING_BASIS_FACTOR',
      factor: 'moisturePercent',
      isMissingFactor: true,
      isRangeError: false,
    });
    expect(out.missingFactorsObj.isMissingFactor).toBe(true);
    expect(out.missingRetention).toMatchObject({
      isMissingFactor: true,
      factor: 'retention',
    });

    expect(out.badBasis.isMissingFactor).toBe(false);
    expect(out.badBasis.isRangeError).toBe(true);
    expect(out.badMoisture.isMissingFactor).toBe(false);
    expect(out.badMoisture.isRangeError).toBe(true);
    expect(out.negativeVal.isMissingFactor).toBe(false);
    expect(out.negativeVal.isRangeError).toBe(true);
  });

  test('round trips freshRaw to cooked and dryMatter conversions accurately', async ({ page, baseURL }) => {
    await loadEngine(page, baseURL);
    const out = await page.evaluate(() => {
      const A = window.AminoAcidLab;
      const origFresh = 125.5;
      const cookFactors = { yieldFraction: 0.75, retention: 0.9 };
      const cooked = A.convertBasis(origFresh, 'freshRaw', 'cooked', cookFactors);
      const backFresh = A.convertBasis(cooked, 'cooked', 'freshRaw', cookFactors);

      const origDM = 8.4; // mg per g DM
      const dmFactors = { moisturePercent: 75 };
      const freshFromDM = A.convertBasis(origDM, 'dryMatter', 'freshRaw', dmFactors);
      const backDM = A.convertBasis(freshFromDM, 'freshRaw', 'dryMatter', dmFactors);

      const bandCooked = A.convertBasis(
        A.band(100, 110, 120),
        'freshRaw',
        'cooked',
        { yieldFraction: A.band(0.7, 0.75, 0.8), retention: A.band(0.85, 0.9, 0.95) }
      );

      return { origFresh, cooked, backFresh, origDM, freshFromDM, backDM, bandCooked };
    });

    expect(out.cooked).toBeCloseTo(out.origFresh * 0.9 / 0.75, 12);
    expect(Math.abs(out.backFresh - out.origFresh)).toBeLessThan(1e-9);

    expect(out.freshFromDM).toBeCloseTo(8.4 * 25, 12);
    expect(Math.abs(out.backDM - out.origDM)).toBeLessThan(1e-9);

    // Worst-case band: low = 100 * 0.85 / 0.8, high = 120 * 0.95 / 0.7
    expect(out.bandCooked.low).toBeCloseTo(100 * 0.85 / 0.8, 10);
    expect(out.bandCooked.high).toBeCloseTo(120 * 0.95 / 0.7, 10);
    expect(out.bandCooked.mid).toBeCloseTo(110 * 0.9 / 0.75, 10);
  });
});
