// Day-aggregation verification for Amino Acid Lab via window.AminoAcidDay.
// Page: tools/amino-acid-lab.html
//
// Reads USDA SR Legacy foods, portions, and other-compound tables directly
// from data/amino_acid_lab/*.csv in Node, loads amino-acid-day.js and
// amino-acid-engine.js through a routed same-origin harness, and checks the
// golden gelatin + egg day, null-vs-zero coverage rules, unit conversions,
// SAA/AAA pair rules, and otherCompounds source separation.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(REPO_ROOT, 'data', 'amino_acid_lab');
const HARNESS_PATH = '/__amino-acid-day-harness__';

const AMINO_ACIDS = [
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
];

// Independent goldens from NEON_TASK.md for 30 g gelatin (169599) + 150 g whole raw egg (171287).
const GOLDEN_AMINO = {
  tryptophan:    { totalG: 0.250500, mgPerGProtein: 5.6267 },
  threonine:     { totalG: 1.276500, mgPerGProtein: 28.6725 },
  isoleucine:    { totalG: 1.353900, mgPerGProtein: 30.4111 },
  leucine:       { totalG: 2.365200, mgPerGProtein: 53.1267 },
  lysine:        { totalG: 2.406000, mgPerGProtein: 54.0431 },
  methionine:    { totalG: 0.751800, mgPerGProtein: 16.8868 },
  cystine:       { totalG: 0.408000, mgPerGProtein: 9.1644 },
  phenylalanine: { totalG: 1.541100, mgPerGProtein: 34.6159 },
  tyrosine:      { totalG: 0.839400, mgPerGProtein: 18.8544 },
  valine:        { totalG: 1.911300, mgPerGProtein: 42.9313 },
  histidine:     { totalG: 0.662100, mgPerGProtein: 14.8720 },
};

const GOLDEN_PAIRS = {
  SAA: { totalG: 1.159800, mgPerGProtein: 26.0512 },
  AAA: { totalG: 2.380500, mgPerGProtein: 53.4704 },
};

// RFC-4180 CSV parser handling quoted fields, doubled quotes, and CRLF or LF.
function parseCsv(text) {
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (inQuotes) {
    throw new Error('Unterminated quoted CSV field');
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function readCsvObjects(filename) {
  const raw = fs.readFileSync(path.join(DATA_DIR, filename), 'utf8');
  const parsed = parseCsv(raw);
  const headers = parsed[0];
  return parsed.slice(1).map((cells) => {
    const obj = {};
    for (let i = 0; i < headers.length; i += 1) {
      obj[headers[i]] = cells[i];
    }
    return obj;
  });
}

function parseNumberOrNull(raw) {
  if (raw === '' || raw === undefined || raw === null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Expected finite number in CSV, got ${JSON.stringify(raw)}`);
  }
  return n;
}

let cachedFoodsById = null;
let cachedOtherCompoundRows = null;
let cachedTissueClasses = null;
let cachedJoinRows = null;

function loadCsvFixtures() {
  if (!cachedFoodsById) {
    const foodRows = readCsvObjects('foods.csv');
    const portionRows = readCsvObjects('portions.csv');
    const portionsById = new Map();
    for (const p of portionRows) {
      const id = Number(p.fdc_id);
      if (!portionsById.has(id)) {
        portionsById.set(id, []);
      }
      portionsById.get(id).push({
        amount: parseNumberOrNull(p.amount),
        measure: p.measure,
        grams: parseNumberOrNull(p.gram_weight),
      });
    }

    cachedFoodsById = new Map();
    for (const r of foodRows) {
      const fdcId = Number(r.fdc_id);
      const amino = {};
      const derivation = {};
      for (const aa of AMINO_ACIDS) {
        amino[aa] = parseNumberOrNull(r[`${aa}_g`]);
        const d = r[`${aa}_derivation`];
        derivation[aa] = d === '' ? null : d;
      }
      cachedFoodsById.set(fdcId, {
        fdcId,
        description: r.description,
        protein: parseNumberOrNull(r.protein_g),
        water: parseNumberOrNull(r.water_g),
        energy: parseNumberOrNull(r.energy_kcal),
        nitrogenFactor: parseNumberOrNull(r.nitrogen_factor),
        amino,
        derivation,
        portions: portionsById.get(fdcId) || [],
      });
    }
  }
  if (!cachedOtherCompoundRows) {
    cachedOtherCompoundRows = readCsvObjects('other_compounds.csv');
  }
  if (!cachedTissueClasses) {
    cachedTissueClasses = readCsvObjects('tissue_classes.csv');
  }
  if (!cachedJoinRows) {
    cachedJoinRows = readCsvObjects('other_compound_join.csv');
  }
  return {
    foodsById: cachedFoodsById,
    otherCompoundRows: cachedOtherCompoundRows,
    tissueClasses: cachedTissueClasses,
    joinRows: cachedJoinRows,
  };
}

function getFood(fdcId) {
  const { foodsById } = loadCsvFixtures();
  const food = foodsById.get(fdcId);
  if (!food) {
    throw new Error(`Food fdcId ${fdcId} not found in foods.csv`);
  }
  return food;
}

async function loadHarness(page, baseURL) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.route(`${baseURL}${HARNESS_PATH}`, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: [
        '<!DOCTYPE html><html><head><meta charset="utf-8">',
        '<script type="module" src="/js/amino_acid_lab/amino-acid-day.js"></script>',
        '<script type="module" src="/js/amino_acid_lab/amino-acid-engine.js"></script>',
        '</head><body></body></html>',
      ].join(''),
    });
  });

  await page.goto(`${baseURL}${HARNESS_PATH}`);
  await expect.poll(() => page.evaluate(() => typeof window.AminoAcidDay), { timeout: 10000 })
    .toBe('object');
  await expect.poll(() => page.evaluate(() => typeof window.AminoAcidLab), { timeout: 10000 })
    .toBe('object');
  expect(errors).toEqual([]);
}

test.describe('Amino Acid Lab day aggregation layer', () => {
  test('reproduces the full gelatin + egg golden table from CSVs and scores against FAO adult pattern', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);

    const gelatin = getFood(169599);
    const egg = getFood(171287);

    const result = await page.evaluate(({ gelatinFood, eggFood }) => {
      const D = window.AminoAcidDay;
      const E = window.AminoAcidLab;
      const dayList = [
        { food: gelatinFood, amount: 30, unit: 'g' },
        { food: eggFood, amount: 150, unit: 'g' },
      ];
      const totals = D.aggregate(dayList);
      const perProt = D.perGramProtein(totals);
      const pairsG = D.sulfurAndAromatic(totals);
      const pairsMg = D.sulfurAndAromatic(perProt);
      const profile = D.toScoringProfile(perProt);

      const defaultPattern = E.SCORING_PATTERNS[E.DEFAULT_PATTERN_KEY];
      const scoreFao = E.scoreProtein(profile, E.DEFAULT_PATTERN_KEY);
      const scoreWhoAdult = E.scoreProtein(profile, 'who2007.>18y');

      return {
        lbToKgMatch: D.LB_TO_KG === E.LB_TO_KG,
        totals,
        perProt,
        pairsG,
        pairsMg,
        defaultPatternKey: E.DEFAULT_PATTERN_KEY,
        defaultPatternTrp: defaultPattern.values.Trp,
        defaultPatternLeu: defaultPattern.values.Leu,
        scoreFao,
        scoreWhoAdult,
      };
    }, { gelatinFood: gelatin, eggFood: egg });

    expect(result.lbToKgMatch).toBe(true);

    // Day totals: food weight, protein, energy.
    expect(result.totals.totalGrams).toBeCloseTo(180, 10);
    expect(result.totals.totalProtein).toBeCloseTo(44.52, 10);
    expect(result.totals.protein.total).toBeCloseTo(44.52, 10);
    expect(result.totals.protein.covered).toBe(180);
    expect(result.totals.protein.missing).toBe(0);
    expect(result.totals.totalEnergy).toBeCloseTo(315.0, 10);
    expect(result.totals.energy.total).toBeCloseTo(315.0, 10);
    expect(result.totals.energy.covered).toBe(180);
    expect(result.totals.energy.missing).toBe(0);

    // All 11 individual scored amino acids match the golden table.
    for (const [aa, golden] of Object.entries(GOLDEN_AMINO)) {
      expect(result.totals.amino[aa].total, `${aa} total g`).toBeCloseTo(golden.totalG, 6);
      expect(result.totals.amino[aa].covered, `${aa} covered g`).toBe(180);
      expect(result.totals.amino[aa].missing, `${aa} missing g`).toBe(0);
      expect(result.perProt.amino[aa], `${aa} mg/g protein`).toBeCloseTo(golden.mgPerGProtein, 4);
    }

    // SAA and AAA pairs match in both total g and mg/g protein.
    for (const [pair, golden] of Object.entries(GOLDEN_PAIRS)) {
      expect(result.pairsG[pair], `${pair} total g`).toBeCloseTo(golden.totalG, 6);
      expect(result.pairsMg[pair], `${pair} mg/g protein`).toBeCloseTo(golden.mgPerGProtein, 4);
      expect(result.perProt[pair], `perProt.${pair}`).toBeCloseTo(golden.mgPerGProtein, 4);
    }

    // Per-food shares sum to 1 for every positive amino acid.
    for (const aa of Object.keys(GOLDEN_AMINO)) {
      const shareSum = result.totals.foods.reduce((acc, f) => acc + f.shares[aa], 0);
      expect(shareSum, `${aa} share sum`).toBeCloseTo(1, 10);
    }

    // Scoring against FAO FNP 92 Table 5 adult3plus pattern (read from SCORING_PATTERNS).
    expect(result.defaultPatternKey).toBe('fao2013.adult3plus');
    expect(result.defaultPatternTrp).toBe(6.6);
    expect(result.defaultPatternLeu).toBe(61);
    expect(result.scoreFao.limiting).toBe('Trp');
    expect(result.scoreFao.score * 100).toBeCloseTo(85.25, 2);
    expect(result.scoreFao.ratios.Leu * 100).toBeCloseTo(87.09, 2);

    // WHO >18y pattern gives a strictly higher score and is not interchangeable.
    expect(result.scoreWhoAdult.score).toBeGreaterThan(result.scoreFao.score);
  });

  test('reports tryptophan full coverage with zero gelatin contribution, and null hydroxyproline at zero coverage', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);

    const gelatin = getFood(169599);
    const egg = getFood(171287);

    const out = await page.evaluate(({ gelatinFood, eggFood }) => {
      const D = window.AminoAcidDay;
      const totals = D.aggregate([
        { food: gelatinFood, amount: 30, unit: 'g' },
        { food: eggFood, amount: 150, unit: 'g' },
      ]);
      const perProt = D.perGramProtein(totals);
      return { totals, perProt };
    }, { gelatinFood: gelatin, eggFood: egg });

    // Tryptophan: full 180 g coverage, 0 g contribution and 0 share from gelatin, 100% share from egg.
    expect(out.totals.amino.tryptophan.covered).toBe(180);
    expect(out.totals.amino.tryptophan.missing).toBe(0);
    expect(out.totals.amino.tryptophan.total).toBeCloseTo(0.2505, 6);
    expect(out.totals.foods[0].fdcId).toBe(169599);
    expect(out.totals.foods[0].amino.tryptophan).toBe(0);
    expect(out.totals.foods[0].shares.tryptophan).toBe(0);
    expect(out.totals.foods[1].fdcId).toBe(171287);
    expect(out.totals.foods[1].amino.tryptophan).toBeCloseTo(0.2505, 6);
    expect(out.totals.foods[1].shares.tryptophan).toBe(1);

    // Hydroxyproline: null on both foods -> null total at 0 of 180 g covered, never 0.
    expect(out.totals.amino.hydroxyproline.total).toBeNull();
    expect(out.totals.amino.hydroxyproline.covered).toBe(0);
    expect(out.totals.amino.hydroxyproline.missing).toBe(180);
    expect(out.totals.foods[0].amino.hydroxyproline).toBeNull();
    expect(out.totals.foods[0].shares.hydroxyproline).toBeNull();
    expect(out.totals.foods[1].amino.hydroxyproline).toBeNull();
    expect(out.totals.foods[1].shares.hydroxyproline).toBeNull();
    expect(out.perProt.amino.hydroxyproline).toBeNull();
  });

  test('does not drag a day total to null when another food has a value, and reports missing grams accurately', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);

    // Beef chuck 168653 has measured hydroxyproline (0.1 g/100g); egg 171287 has null hydroxyproline.
    const beefChuck = getFood(168653);
    const egg = getFood(171287);
    expect(beefChuck.amino.hydroxyproline).toBeGreaterThan(0);
    expect(egg.amino.hydroxyproline).toBeNull();

    const out = await page.evaluate(({ beefFood, eggFood }) => {
      const D = window.AminoAcidDay;
      return D.aggregate([
        { food: beefFood, amount: 200, unit: 'g' },
        { food: eggFood, amount: 150, unit: 'g' },
      ]);
    }, { beefFood: beefChuck, eggFood: egg });

    const expectedHyp = beefChuck.amino.hydroxyproline * 2;
    expect(out.totalGrams).toBe(350);
    expect(out.amino.hydroxyproline.total).toBeCloseTo(expectedHyp, 10);
    expect(out.amino.hydroxyproline.covered).toBe(200);
    expect(out.amino.hydroxyproline.missing).toBe(150);
    expect(out.foods[0].amino.hydroxyproline).toBeCloseTo(expectedHyp, 10);
    expect(out.foods[0].shares.hydroxyproline).toBe(1);
    expect(out.foods[1].amino.hydroxyproline).toBeNull();
    expect(out.foods[1].shares.hydroxyproline).toBeNull();
  });

  test('normalizes amounts across all four units and throws named errors on bad inputs', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);

    const egg = getFood(171287);
    const noPortionsFood = getFood(167638);
    expect(egg.portions.length).toBeGreaterThan(0);
    expect(noPortionsFood.portions).toEqual([]);

    const out = await page.evaluate(({ eggFood, emptyPortionsFood }) => {
      const D = window.AminoAcidDay;
      const valid = {
        g: D.normalizeAmount(eggFood, 150, 'g'),
        zero: D.normalizeAmount(eggFood, 0, 'g'),
        oz: D.normalizeAmount(eggFood, 2, 'oz'),
        lb: D.normalizeAmount(eggFood, 1, 'lb'),
        portion: D.normalizeAmount(eggFood, 3, 'portion', 0),
        portionSecond: D.normalizeAmount(eggFood, 1.5, 'portion', 1),
      };

      const badCases = [
        ['unknown unit', () => D.normalizeAmount(eggFood, 100, 'kg')],
        ['empty unit', () => D.normalizeAmount(eggFood, 100, '')],
        ['negative amount', () => D.normalizeAmount(eggFood, -5, 'g')],
        ['NaN amount', () => D.normalizeAmount(eggFood, NaN, 'g')],
        ['Infinity amount', () => D.normalizeAmount(eggFood, Infinity, 'oz')],
        ['string amount', () => D.normalizeAmount(eggFood, '100', 'g')],
        ['portion index out of bounds', () => D.normalizeAmount(eggFood, 1, 'portion', 99)],
        ['negative portion index', () => D.normalizeAmount(eggFood, 1, 'portion', -1)],
        ['non-integer portion index', () => D.normalizeAmount(eggFood, 1, 'portion', 0.5)],
        ['missing portion index', () => D.normalizeAmount(eggFood, 1, 'portion')],
        ['food without portions', () => D.normalizeAmount(emptyPortionsFood, 1, 'portion', 0)],
      ];

      const errors = badCases.map(([label, fn]) => {
        try {
          const val = fn();
          return { label, threw: false, val };
        } catch (err) {
          return {
            label,
            threw: true,
            name: err.name,
            isRangeError: err instanceof RangeError,
          };
        }
      });

      return { valid, errors };
    }, { eggFood: egg, emptyPortionsFood: noPortionsFood });

    expect(out.valid.g).toBe(150);
    expect(out.valid.zero).toBe(0);
    expect(out.valid.oz).toBeCloseTo(2 * 28.349523125, 12);
    expect(out.valid.lb).toBeCloseTo(453.59237, 12);
    expect(out.valid.portion).toBeCloseTo(3 * egg.portions[0].grams, 12);
    expect(out.valid.portionSecond).toBeCloseTo(1.5 * egg.portions[1].grams, 12);

    const expectedNames = {
      'unknown unit': 'UnknownUnitError',
      'empty unit': 'UnknownUnitError',
      'negative amount': 'InvalidAmountError',
      'NaN amount': 'InvalidAmountError',
      'Infinity amount': 'InvalidAmountError',
      'string amount': 'InvalidAmountError',
      'portion index out of bounds': 'InvalidPortionIndexError',
      'negative portion index': 'InvalidPortionIndexError',
      'non-integer portion index': 'InvalidPortionIndexError',
      'missing portion index': 'InvalidPortionIndexError',
      'food without portions': 'InvalidPortionIndexError',
    };

    for (const item of out.errors) {
      expect(item.threw, item.label).toBe(true);
      expect(item.isRangeError, item.label).toBe(true);
      expect(item.name, item.label).toBe(expectedNames[item.label]);
    }
  });

  test('round-trips body-weight, energy, and per-100g-food bases and handles zero-denominator days cleanly', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);

    const gelatin = getFood(169599);
    const egg = getFood(171287);
    const water = getFood(173233);

    const out = await page.evaluate(({ gelatinFood, eggFood, waterFood }) => {
      const D = window.AminoAcidDay;
      const totals = D.aggregate([
        { food: gelatinFood, amount: 30, unit: 'g' },
        { food: eggFood, amount: 3, unit: 'portion', portionIndex: 0 },
      ]);

      const weightKg = 70;
      const weightLb = weightKg / D.LB_TO_KG;

      const bwFromKg = D.perBodyWeight(totals, weightKg, 'kg');
      const bwFromLb = D.perBodyWeight(totals, weightLb, 'lb');
      const perKcal = D.per1000Kcal(totals);

      const singleEggTotals = D.aggregate([{ food: eggFood, amount: 150, unit: 'g' }]);
      const singleEggPer100g = D.per100gFood(singleEggTotals);

      const waterTotals = D.aggregate([{ food: waterFood, amount: 250, unit: 'g' }]);
      const waterPerProt = D.perGramProtein(waterTotals);
      const waterPerKcal = D.per1000Kcal(waterTotals);

      const emptyTotals = D.aggregate([]);
      const emptyPer100g = D.per100gFood(emptyTotals);

      return {
        lbToKg: D.LB_TO_KG,
        totals,
        bwFromKg,
        bwFromLb,
        perKcal,
        singleEggPer100g,
        waterPerProt,
        waterPerKcal,
        emptyTotals,
        emptyPer100g,
      };
    }, { gelatinFood: gelatin, eggFood: egg, waterFood: water });

    // per kg * bodyWeightKg returns per-day figure (mg/day for amino acids, g/day for protein).
    for (const aa of AMINO_ACIDS) {
      const dayG = out.totals.amino[aa].total;
      if (dayG === null) {
        expect(out.bwFromKg.perKg.amino[aa]).toBeNull();
        expect(out.bwFromKg.perLb.amino[aa]).toBeNull();
        expect(out.perKcal.amino[aa]).toBeNull();
      } else {
        expect(out.bwFromKg.perKg.amino[aa] * 70, `${aa} perKg round-trip`).toBeCloseTo(dayG * 1000, 9);
        expect(out.bwFromKg.perLb.amino[aa], `${aa} perLb vs perKg`).toBeCloseTo(
          out.bwFromKg.perKg.amino[aa] * 0.45359237,
          9
        );
        expect(out.bwFromLb.perKg.amino[aa], `${aa} lb input matches kg input`).toBeCloseTo(
          out.bwFromKg.perKg.amino[aa],
          9
        );
        expect(out.bwFromLb.perLb.amino[aa], `${aa} perLb from lb input`).toBeCloseTo(
          out.bwFromKg.perLb.amino[aa],
          9
        );
        expect(out.perKcal.amino[aa] * (out.totals.totalEnergy / 1000), `${aa} per1000Kcal round-trip`)
          .toBeCloseTo(dayG, 9);
      }
    }

    // SAA and AAA round-trips on body weight and 1000 kcal bases.
    expect(out.bwFromKg.perKg.SAA * 70).toBeCloseTo(GOLDEN_PAIRS.SAA.totalG * 1000, 6);
    expect(out.bwFromKg.perLb.SAA).toBeCloseTo(out.bwFromKg.perKg.SAA * 0.45359237, 9);
    expect(out.bwFromKg.perKg.AAA * 70).toBeCloseTo(GOLDEN_PAIRS.AAA.totalG * 1000, 6);
    expect(out.bwFromKg.perLb.AAA).toBeCloseTo(out.bwFromKg.perKg.AAA * 0.45359237, 9);

    // Single-food per100gFood reproduces exact USDA per-100g values, preserving null hydroxyproline.
    expect(out.singleEggPer100g.protein).toBeCloseTo(egg.protein, 10);
    expect(out.singleEggPer100g.energy).toBeCloseTo(egg.energy, 10);
    expect(out.singleEggPer100g.amino.tryptophan).toBeCloseTo(egg.amino.tryptophan, 10);
    expect(out.singleEggPer100g.amino.hydroxyproline).toBeNull();

    // Zero-protein and zero-energy days produce null rather than NaN or Infinity.
    expect(out.waterPerProt.amino.tryptophan).toBeNull();
    expect(out.waterPerProt.SAA).toBeNull();
    expect(out.waterPerKcal.amino.tryptophan).toBeNull();
    expect(out.waterPerKcal.protein).toBeNull();

    // Empty day has null totals and zero coverage.
    expect(out.emptyTotals.totalGrams).toBe(0);
    expect(out.emptyTotals.totalProtein).toBeNull();
    expect(out.emptyTotals.amino.leucine).toEqual({ total: null, covered: 0, missing: 0 });
    expect(out.emptyPer100g.protein).toBeNull();
    expect(out.emptyPer100g.amino.leucine).toBeNull();
  });

  test('returns null for SAA or AAA whenever either member of the pair is null', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);

    const egg = getFood(171287);
    const gelatin = getFood(169599);

    const out = await page.evaluate(({ eggFood, gelatinFood }) => {
      const D = window.AminoAcidDay;

      const noCys = { ...eggFood, amino: { ...eggFood.amino, cystine: null } };
      const noMet = { ...eggFood, amino: { ...eggFood.amino, methionine: null } };
      const noTyr = { ...eggFood, amino: { ...eggFood.amino, tyrosine: null } };
      const noPhe = { ...eggFood, amino: { ...eggFood.amino, phenylalanine: null } };

      const tNoCys = D.aggregate([{ food: noCys, amount: 100, unit: 'g' }]);
      const tNoMet = D.aggregate([{ food: noMet, amount: 100, unit: 'g' }]);
      const tNoTyr = D.aggregate([{ food: noTyr, amount: 100, unit: 'g' }]);
      const tNoPhe = D.aggregate([{ food: noPhe, amount: 100, unit: 'g' }]);
      // Gelatin has measured 0 cystine and positive methionine: SAA must NOT be null.
      const tGelatinOnly = D.aggregate([{ food: gelatinFood, amount: 30, unit: 'g' }]);

      return {
        noCysPairs: D.sulfurAndAromatic(tNoCys),
        noCysPerProt: D.perGramProtein(tNoCys),
        noMetPairs: D.sulfurAndAromatic(tNoMet),
        noTyrPairs: D.sulfurAndAromatic(tNoTyr),
        noPhePairs: D.sulfurAndAromatic(tNoPhe),
        gelatinPairs: D.sulfurAndAromatic(tGelatinOnly),
      };
    }, { eggFood: egg, gelatinFood: gelatin });

    expect(out.noCysPairs.SAA).toBeNull();
    expect(out.noCysPairs.AAA).toBeCloseTo(egg.amino.phenylalanine + egg.amino.tyrosine, 10);
    expect(out.noCysPerProt.SAA).toBeNull();
    expect(out.noCysPerProt.amino.methionine).toBeGreaterThan(0);
    expect(out.noCysPerProt.amino.cystine).toBeNull();

    expect(out.noMetPairs.SAA).toBeNull();
    expect(out.noMetPairs.AAA).toBeCloseTo(egg.amino.phenylalanine + egg.amino.tyrosine, 10);

    expect(out.noTyrPairs.AAA).toBeNull();
    expect(out.noTyrPairs.SAA).toBeCloseTo(egg.amino.methionine + egg.amino.cystine, 10);

    expect(out.noPhePairs.AAA).toBeNull();
    expect(out.noPhePairs.SAA).toBeCloseTo(egg.amino.methionine + egg.amino.cystine, 10);

    // Measured 0 cystine is still a valid value, so gelatin SAA equals its methionine contribution.
    expect(out.gelatinPairs.SAA).toBeCloseTo(gelatin.amino.methionine * 0.3, 10);
    expect(out.gelatinPairs.coverage.SAA).toEqual({ covered: 30, missing: 0 });
  });

  test('keeps otherCompounds separate by source, never mixes into protein totals, and preserves basis and measured_absence', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);

    const { otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();
    const beefChuck = getFood(168653);
    const egg = getFood(171287);
    const cheddar = getFood(170899);
    const sweetCorn = getFood(169998);
    const rawLamb = getFood(172491);

    const out = await page.evaluate(({ rows, tcRows, jRows, beefFood, eggFood, cheddarFood, cornFood, lambFood }) => {
      const D = window.AminoAcidDay;
      const joinOpts = { tissueClasses: tcRows, joinRows: jRows };

      // Day 1: 100 g raw beef chuck + 150 g whole raw egg.
      // Beef chuck joins via tissue_classes + other_compound_join to both wu2020 (mg/g dry)
      // and laidlaw1990 (mg/100g fresh) for taurine; egg has gate no.
      const day1 = [
        { food: beefFood, amount: 100, unit: 'g' },
        { food: eggFood, amount: 150, unit: 'g' },
      ];
      const day1Totals = D.aggregate(day1);
      const day1Other = D.otherCompounds(day1, rows, joinOpts);

      // Day 2: measured zero (Wu raw corn) + below-detection (Laidlaw cheddar) + no data (egg).
      // Corn and cheddar are explicit_only in other_compound_join.csv, so the caller names them.
      const day2 = [
        { food: cornFood, amount: 80, unit: 'g', otherCompound: { food: 'Corn', state: 'raw' } },
        { food: cheddarFood, amount: 40, unit: 'g', otherCompound: { food: 'Cheese', detail: 'cheddar' } },
        { food: eggFood, amount: 100, unit: 'g' },
      ];
      const day2Other = D.otherCompounds(day2, rows, joinOpts);

      // Day 3: explicit match for Purchas lamb muscle + joined Wu beef chuck (two sources for carnosine/creatine).
      const day3 = [
        { food: beefFood, amount: 100, unit: 'g' },
        {
          food: lambFood,
          amount: 120,
          unit: 'g',
          otherCompound: { food: 'Lamb', detail: 'longissimus lumborum', state: 'raw' },
        },
        { food: eggFood, amount: 50, unit: 'g' },
      ];
      const day3Other = D.otherCompounds(day3, rows, joinOpts);

      // Day 4: Laidlaw mg/100ml dairy row must not be converted assuming 1 g = 1 ml,
      // and ambiguous multi-row matches inside one source must not be summed or averaged.
      const day4Dairy = [
        {
          food: eggFood,
          amount: 200,
          unit: 'g',
          otherCompound: { food: 'Milk', detail: 'whole 3.5% fat', state: 'raw' },
        },
      ];
      const day4DairyOther = D.otherCompounds(day4Dairy, rows);

      const day4AmbiguousLamb = D.otherCompounds(
        [{ food: lambFood, amount: 100, unit: 'g' }],
        rows,
        { matchRow: (_entry, row) => row.sourceKey === 'purchas2004' && row.food === 'Lamb' }
      );

      // Invalid body-weight inputs throw named errors.
      const bwErrors = [
        ['zero weight', () => D.perKgBodyWeight(day1Totals, 0, 'kg')],
        ['negative weight', () => D.perLbBodyWeight(day1Totals, -150, 'lb')],
        ['unknown weight unit', () => D.perBodyWeight(day1Totals, 70, 'stone')],
      ].map(([label, fn]) => {
        try {
          fn();
          return { label, threw: false, name: null };
        } catch (err) {
          return { label, threw: true, name: err.name };
        }
      });

      return { day1Totals, day1Other, day2Other, day3Other, day4DairyOther, day4AmbiguousLamb, bwErrors };
    }, {
      rows: otherCompoundRows,
      tcRows: tissueClasses,
      jRows: joinRows,
      beefFood: beefChuck,
      eggFood: egg,
      cheddarFood: cheddar,
      cornFood: sweetCorn,
      lambFood: rawLamb,
    });

    // Day 1 protein total comes strictly from foods.csv, never from other_compounds.csv crude_protein or non-protein nitrogen.
    const expectedDay1Protein = beefChuck.protein * 1.0 + egg.protein * 1.5;
    expect(out.day1Totals.totalProtein).toBeCloseTo(expectedDay1Protein, 10);

    // Taurine has both wu2020 and laidlaw1990 kept completely separate, with both bases visible.
    const taurine1 = out.day1Other.compounds.taurine;
    expect(Object.keys(taurine1.sources).sort()).toEqual(['laidlaw1990', 'wu2020']);
    expect(taurine1.bases.slice().sort()).toEqual(['dry', 'fresh']);
    expect(taurine1.coveredGrams).toBe(100);
    expect(taurine1.missingGrams).toBe(150);
    expect(taurine1.extrapolatedGrams).toBe(100);
    expect(taurine1.basisDiffersGrams).toBe(0);
    expect(taurine1.matchedFoods).toHaveLength(1);
    expect(taurine1.matchedFoods[0].fdcId).toBe(168653);

    // Wu dry-weight row is emitted on its dry basis without moisture conversion.
    const wuTaurine = taurine1.sources.wu2020;
    expect(wuTaurine.bases).toEqual(['dry']);
    expect(wuTaurine.units).toEqual(['mg/g']);
    expect(wuTaurine.entries[0].value).toBe(2.34);
    expect(wuTaurine.entries[0].basis).toBe('dry');
    expect(wuTaurine.entries[0].dayAmountMg).toBeNull();
    expect(wuTaurine.entries[0].conversionNeeded).toBe('moisture');
    expect(wuTaurine.entries[0].extrapolatedFrom).toEqual({
      sourceKey: 'wu2020',
      sourceFood: 'Beef chuck',
      sourceDetail: 'cut',
      sourceState: 'raw',
      matchedOn: { taxon: 'beef', muscleCut: 'chuck', state: 'raw' },
      cutWasAny: false,
      basis: 'measured',
      basisNote: '',
    });
    expect(wuTaurine.freshTotalMg).toBeNull();

    // Laidlaw fresh-weight row scales cleanly to 43 mg for 100 g beef.
    const laidlawTaurine = taurine1.sources.laidlaw1990;
    expect(laidlawTaurine.bases).toEqual(['fresh']);
    expect(laidlawTaurine.units).toEqual(['mg/100g']);
    expect(laidlawTaurine.entries[0].value).toBe(43);
    expect(laidlawTaurine.entries[0].dayAmountMg).toBeCloseTo(43, 10);
    expect(laidlawTaurine.entries[0].extrapolatedFrom).toEqual({
      sourceKey: 'laidlaw1990',
      sourceFood: 'Beef',
      sourceDetail: '',
      sourceState: 'raw',
      matchedOn: { taxon: 'beef', muscleCut: 'chuck', state: 'raw' },
      cutWasAny: true,
      basis: 'measured',
      basisNote: '',
    });
    expect(laidlawTaurine.freshTotalMg).toBeCloseTo(43, 10);

    // Day 2: measured_zero (corn, 80 g), below_detection (cheddar, 40 g), and no figure (egg, 100 g).
    const taurine2 = out.day2Other.compounds.taurine;
    expect(taurine2.coveredGrams).toBe(120);
    expect(taurine2.missingGrams).toBe(100);
    expect(taurine2.extrapolatedGrams).toBe(0);
    expect(taurine2.basisDiffersGrams).toBe(0);
    expect(taurine2.hasMeasuredAbsence).toBe(true);

    const cornEntry = taurine2.sources.wu2020.entries[0];
    expect(cornEntry.value).toBe(0);
    expect(cornEntry.measuredAbsence).toBe(true);
    expect(cornEntry.finding).toBe('measured_zero');
    expect(cornEntry.basis).toBe('dry');
    expect(cornEntry.dayAmountMg).toBeNull();
    expect(cornEntry.extrapolatedFrom).toBeNull();

    const cheddarEntry = taurine2.sources.laidlaw1990.entries[0];
    expect(cheddarEntry.value).toBeNull();
    expect(cheddarEntry.measuredAbsence).toBe(true);
    expect(cheddarEntry.finding).toBe('below_detection');
    expect(cheddarEntry.note).toBe('not detected');
    expect(cheddarEntry.dayAmountMg).toBeNull();
    expect(cheddarEntry.extrapolatedFrom).toBeNull();
    expect(taurine2.sources.laidlaw1990.freshTotalMg).toBeNull();

    // Day 3: carnosine keeps wu2020 (joined, dry) and purchas2004 (explicit, fresh) separate; egg (50 g) has no figure.
    const carnosine3 = out.day3Other.compounds.carnosine;
    expect(Object.keys(carnosine3.sources).sort()).toEqual(['purchas2004', 'wu2020']);
    expect(carnosine3.bases.slice().sort()).toEqual(['dry', 'fresh']);
    expect(carnosine3.coveredGrams).toBe(220);
    expect(carnosine3.missingGrams).toBe(50);
    expect(carnosine3.extrapolatedGrams).toBe(100);
    expect(carnosine3.basisDiffersGrams).toBe(0);
    expect(carnosine3.sources.wu2020.entries[0].value).toBe(15.2);
    expect(carnosine3.sources.wu2020.entries[0].extrapolatedFrom).not.toBeNull();
    expect(carnosine3.sources.wu2020.freshTotalMg).toBeNull();
    expect(carnosine3.sources.purchas2004.entries[0].value).toBe(458);
    expect(carnosine3.sources.purchas2004.entries[0].extrapolatedFrom).toBeNull();
    expect(carnosine3.sources.purchas2004.freshTotalMg).toBeCloseTo(458 * 1.2, 10);

    // Day 4 dairy: mg/100ml row reports conversionNeeded: 'density' and does not invent a mass total.
    const dairyTaurine = out.day4DairyOther.compounds.taurine.sources.laidlaw1990;
    expect(dairyTaurine.units).toEqual(['mg/100ml']);
    expect(dairyTaurine.entries[0].value).toBe(2.4);
    expect(dairyTaurine.entries[0].dayAmountMg).toBeNull();
    expect(dairyTaurine.entries[0].conversionNeeded).toBe('density');
    expect(dairyTaurine.entries[0].extrapolatedFrom).toBeNull();
    expect(dairyTaurine.freshTotalMg).toBeNull();

    // Ambiguous multi-row match within one source emits all 6 muscle rows without summing or averaging.
    const ambigTaurine = out.day4AmbiguousLamb.compounds.taurine.sources.purchas2004;
    expect(ambigTaurine.entries).toHaveLength(6);
    expect(ambigTaurine.ambiguousMatches).toBe(true);
    expect(ambigTaurine.freshTotalMg).toBeNull();
    for (const entry of ambigTaurine.entries) {
      expect(entry.extrapolatedFrom).toBeNull();
    }

    // Bad body-weight arguments throw named errors.
    expect(out.bwErrors).toEqual([
      { label: 'zero weight', threw: true, name: 'InvalidAmountError' },
      { label: 'negative weight', threw: true, name: 'InvalidAmountError' },
      { label: 'unknown weight unit', threw: true, name: 'UnknownUnitError' },
    ]);
  });
});

// All 28 SR entries covering the unmeasured beef and veal tissues flagged in the audit.
const AUDIT_EXCLUDED_FDC_IDS = [
  168605, 168606, 170193,
  169451, 168626, 168627,
  169452, 169453,
  169454, 170597,
  170194, 170195,
  170196,
  168628, 168629,
  168630,
  172529, 172530,
  174351, 174352, 174353,
  174356, 174357,
  172534, 172535, 174358,
  174368, 174369,
];

test.describe('otherCompounds table-driven join rules', () => {
  test.describe('audit foods join to nothing', () => {
    for (const fdcId of AUDIT_EXCLUDED_FDC_IDS) {
      const food = getFood(fdcId);
      test(`audit food ${fdcId} (${food.description}) joins to nothing`, async ({ page, baseURL }) => {
        await loadHarness(page, baseURL);
        const { otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();

        const res = await page.evaluate(({ targetFood, rows, tcRows, jRows }) => {
          return window.AminoAcidDay.otherCompounds(
            [{ food: targetFood, amount: 100, unit: 'g' }],
            rows,
            { tissueClasses: tcRows, joinRows: jRows }
          );
        }, { targetFood: food, rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

        const matchedCompounds = Object.values(res.compounds).filter((c) => c.matchedFoods.length > 0);
        expect(matchedCompounds, `unexpected join for ${fdcId} ${food.description}`).toEqual([]);
        for (const c of Object.values(res.compounds)) {
          expect(c.coveredGrams).toBe(0);
          expect(c.extrapolatedGrams).toBe(0);
          expect(c.basisDiffersGrams).toBe(0);
          expect(c.missingGrams).toBe(100);
        }
      });
    }
  });

  test('enumerates all 4,856 foods against all 132 compound rows and obeys every join gate and key', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);
    const { foodsById, otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();

    expect(tissueClasses).toHaveLength(4856);
    expect(otherCompoundRows).toHaveLength(132);
    expect(joinRows).toHaveLength(52);

    const minimalFoods = tissueClasses.map((t) => {
      const f = foodsById.get(Number(t.fdc_id));
      return { fdcId: f.fdcId, description: f.description };
    });

    const summary = await page.evaluate(({ foods, rows, tcRows, jRows }) => {
      const dayList = foods.map((food) => ({ food, amount: 100, unit: 'g' }));
      const res = window.AminoAcidDay.otherCompounds(dayList, rows, {
        tissueClasses: tcRows,
        joinRows: jRows,
      });

      const matches = [];
      for (const comp of Object.values(res.compounds)) {
        for (const src of Object.values(comp.sources)) {
          for (const entry of src.entries) {
            matches.push({
              compound: comp.compound,
              fdcId: entry.fdcId,
              sourceKey: src.sourceKey,
              rowFood: entry.rowFood,
              rowDetail: entry.rowDetail,
              rowState: entry.rowState,
              value: entry.value,
              measuredAbsence: entry.measuredAbsence,
              extrapolatedFrom: entry.extrapolatedFrom,
            });
          }
        }
      }
      return { totalMatches: matches.length, matches };
    }, { foods: minimalFoods, rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

    const tissueById = new Map(tissueClasses.map((t) => [Number(t.fdc_id), t]));
    const joinByKey = new Map(
      joinRows.map((j) => [
        `${j.source_key}|${j.food}|${j.detail}|${j.state}`.toLowerCase(),
        j,
      ])
    );

    expect(summary.totalMatches).toBeGreaterThan(0);

    const violations = [];
    let closedGateMatches = 0;
    for (const m of summary.matches) {
      const t = tissueById.get(m.fdcId);
      const j = joinByKey.get(`${m.sourceKey}|${m.rowFood}|${m.rowDetail}|${m.rowState}`.toLowerCase());
      if (!t || !j) {
        violations.push(`missing lookup for ${m.fdcId} / ${m.sourceKey}`);
        continue;
      }
      if (t.muscle_measured === 'no') {
        closedGateMatches += 1;
        violations.push(`closed gate matched: ${m.fdcId} (${t.description})`);
      }
      if (t.muscle_measured !== 'yes' && t.muscle_measured !== 'basis_differs') {
        violations.push(`invalid gate ${t.muscle_measured} for ${m.fdcId}`);
      }
      if (j.joins_to !== 'sr_muscle') {
        violations.push(`non-sr_muscle join ${j.joins_to} for ${m.fdcId}`);
      }
      if (t.taxon !== j.taxon) {
        violations.push(`taxon mismatch ${t.taxon} vs ${j.taxon} for ${m.fdcId}`);
      }
      if (j.muscle_cut !== 'any' && t.muscle_cut !== j.muscle_cut) {
        violations.push(`cut mismatch ${t.muscle_cut} vs ${j.muscle_cut} for ${m.fdcId}`);
      }
      if (t.state === 'unstated' || t.state !== j.sr_state) {
        violations.push(`state mismatch ${t.state} vs ${j.sr_state} for ${m.fdcId}`);
      }
      const ex = m.extrapolatedFrom;
      if (!ex) {
        violations.push(`missing extrapolatedFrom for ${m.fdcId}`);
      } else {
        const expectedBasis = t.muscle_measured === 'yes' ? 'measured' : 'basis_differs';
        const expectedNote = t.muscle_measured === 'yes' ? '' : t.note;
        if (
          ex.sourceKey !== m.sourceKey ||
          ex.sourceFood !== m.rowFood ||
          ex.sourceDetail !== m.rowDetail ||
          ex.sourceState !== m.rowState ||
          ex.matchedOn.taxon !== t.taxon ||
          ex.matchedOn.muscleCut !== t.muscle_cut ||
          ex.matchedOn.state !== t.state ||
          ex.cutWasAny !== (j.muscle_cut === 'any') ||
          ex.basis !== expectedBasis ||
          ex.basisNote !== expectedNote
        ) {
          violations.push(`extrapolatedFrom mismatch for ${m.fdcId}`);
        }
      }
      if (violations.length >= 20) break;
    }

    expect(closedGateMatches).toBe(0);
    expect(violations).toEqual([]);

    // The checks above all pass if the module joins nothing, so they hold
    // only against over-matching, which is the bug that happened. This holds
    // the other way: every food the tables say should join does join, and the
    // expected set is derived here rather than written down, so it follows the
    // CSVs.
    const matchedIds = new Set(summary.matches.map((m) => m.fdcId));
    const srMuscleJoins = joinRows.filter((j) => j.joins_to === 'sr_muscle');
    const shouldMatch = [];
    for (const t of tissueClasses) {
      if (t.muscle_measured === 'no') continue;
      if (!t.state || t.state === 'unstated') continue;
      const hit = srMuscleJoins.some((j) => (
        t.taxon === j.taxon
        && (j.muscle_cut === 'any' || t.muscle_cut === j.muscle_cut)
        && t.state === j.sr_state
      ));
      if (hit) shouldMatch.push(Number(t.fdc_id));
    }
    expect(shouldMatch.length).toBeGreaterThan(1000);
    const missed = shouldMatch.filter((id) => !matchedIds.has(id));
    expect(missed).toEqual([]);
    expect(matchedIds.size).toBe(shouldMatch.length);
  });

  test('known-good beef loin raw lean-only joins to wu2020 Beef loin with basis measured and cutWasAny false', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);
    const { otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();
    const beefLoinLean = getFood(168619);

    const res = await page.evaluate(({ food, rows, tcRows, jRows }) => {
      return window.AminoAcidDay.otherCompounds(
        [{ food, amount: 150, unit: 'g' }],
        rows,
        { tissueClasses: tcRows, joinRows: jRows }
      );
    }, { food: beefLoinLean, rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

    const carnosine = res.compounds.carnosine;
    expect(carnosine.coveredGrams).toBe(150);
    expect(carnosine.missingGrams).toBe(0);
    expect(carnosine.extrapolatedGrams).toBe(150);
    expect(carnosine.basisDiffersGrams).toBe(0);

    const wuEntry = carnosine.sources.wu2020.entries[0];
    expect(wuEntry.value).toBe(24.2);
    expect(wuEntry.unit).toBe('mg/g');
    expect(wuEntry.basis).toBe('dry');
    expect(wuEntry.extrapolatedFrom).toEqual({
      sourceKey: 'wu2020',
      sourceFood: 'Beef loin',
      sourceDetail: 'cut',
      sourceState: 'raw',
      matchedOn: { taxon: 'beef', muscleCut: 'loin', state: 'raw' },
      cutWasAny: false,
      basis: 'measured',
      basisNote: '',
    });
  });

  test('basis_differs beef loin separable lean and fat joins to wu2020 Beef loin and carries tissue note verbatim', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);
    const { otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();
    const beefLoinFat = getFood(168715);
    const tissueRow = tissueClasses.find((t) => Number(t.fdc_id) === 168715);
    expect(tissueRow.muscle_measured).toBe('basis_differs');
    expect(tissueRow.note.length).toBeGreaterThan(0);

    const res = await page.evaluate(({ food, rows, tcRows, jRows }) => {
      return window.AminoAcidDay.otherCompounds(
        [{ food, amount: 120, unit: 'g' }],
        rows,
        { tissueClasses: tcRows, joinRows: jRows }
      );
    }, { food: beefLoinFat, rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

    const carnosine = res.compounds.carnosine;
    expect(carnosine.coveredGrams).toBe(120);
    expect(carnosine.extrapolatedGrams).toBe(120);
    expect(carnosine.basisDiffersGrams).toBe(120);

    const wuEntry = carnosine.sources.wu2020.entries[0];
    expect(wuEntry.value).toBe(24.2);
    expect(wuEntry.extrapolatedFrom).toEqual({
      sourceKey: 'wu2020',
      sourceFood: 'Beef loin',
      sourceDetail: 'cut',
      sourceState: 'raw',
      matchedOn: { taxon: 'beef', muscleCut: 'loin', state: 'raw' },
      cutWasAny: false,
      basis: 'basis_differs',
      basisNote: tissueRow.note,
    });
  });

  test('any muscle_cut in Laidlaw bare Beef raw joins across beef cuts only and never to other species or closed-gate beef', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);
    const { foodsById, otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();
    const minimalFoods = tissueClasses.map((t) => {
      const f = foodsById.get(Number(t.fdc_id));
      return { fdcId: f.fdcId, description: f.description };
    });

    const laidlawBeefRawEntries = await page.evaluate(({ foods, rows, tcRows, jRows }) => {
      const dayList = foods.map((food) => ({ food, amount: 100, unit: 'g' }));
      const res = window.AminoAcidDay.otherCompounds(dayList, rows, {
        tissueClasses: tcRows,
        joinRows: jRows,
      });
      return res.compounds.taurine.sources.laidlaw1990.entries
        .filter((e) => e.rowFood === 'Beef' && e.rowDetail === '' && e.rowState === 'raw')
        .map((e) => ({ fdcId: e.fdcId, extrapolatedFrom: e.extrapolatedFrom }));
    }, { foods: minimalFoods, rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

    const tissueById = new Map(tissueClasses.map((t) => [Number(t.fdc_id), t]));
    const matchedCuts = new Set();
    const matchedTaxa = new Set();

    expect(laidlawBeefRawEntries.length).toBeGreaterThan(50);
    for (const entry of laidlawBeefRawEntries) {
      const t = tissueById.get(entry.fdcId);
      matchedCuts.add(t.muscle_cut);
      matchedTaxa.add(t.taxon);
      expect(t.taxon).toBe('beef');
      expect(['yes', 'basis_differs']).toContain(t.muscle_measured);
      expect(t.state).toBe('raw');
      expect(entry.extrapolatedFrom.cutWasAny).toBe(true);
    }

    expect([...matchedTaxa]).toEqual(['beef']);
    expect(matchedCuts.size).toBeGreaterThanOrEqual(5);
    expect(matchedCuts.has('chuck')).toBe(true);
    expect(matchedCuts.has('loin')).toBe(true);
    expect(matchedCuts.has('round')).toBe(true);
    expect(matchedCuts.has('rib')).toBe(true);
    expect(matchedCuts.has('brisket')).toBe(true);
  });

  test('a tongue food has tissue_class skeletal_muscle and still does not join because its gate is no', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);
    const { otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();

    const beefTongue = getFood(170196);
    const vealTongue = getFood(174368);
    const beefTongueRow = tissueClasses.find((t) => Number(t.fdc_id) === 170196);
    const vealTongueRow = tissueClasses.find((t) => Number(t.fdc_id) === 174368);

    expect(beefTongueRow.tissue_class).toBe('skeletal_muscle');
    expect(beefTongueRow.muscle_measured).toBe('no');
    expect(vealTongueRow.tissue_class).toBe('skeletal_muscle');
    expect(vealTongueRow.muscle_measured).toBe('no');

    const res = await page.evaluate(({ foods, rows, tcRows, jRows }) => {
      return window.AminoAcidDay.otherCompounds(
        foods.map((food) => ({ food, amount: 100, unit: 'g' })),
        rows,
        { tissueClasses: tcRows, joinRows: jRows }
      );
    }, { foods: [beefTongue, vealTongue], rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

    for (const comp of Object.values(res.compounds)) {
      expect(comp.matchedFoods).toEqual([]);
      expect(comp.coveredGrams).toBe(0);
      expect(comp.missingGrams).toBe(200);
    }
  });

  test('state is honored so cooked beef loin does not join to Wu raw beef rows', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);
    const { otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();
    const cookedBeefLoin = getFood(168618);
    const tissueRow = tissueClasses.find((t) => Number(t.fdc_id) === 168618);
    expect(tissueRow.taxon).toBe('beef');
    expect(tissueRow.muscle_cut).toBe('loin');
    expect(tissueRow.state).toBe('cooked');
    expect(tissueRow.muscle_measured).toBe('yes');

    const res = await page.evaluate(({ food, rows, tcRows, jRows }) => {
      return window.AminoAcidDay.otherCompounds(
        [{ food, amount: 100, unit: 'g' }],
        rows,
        { tissueClasses: tcRows, joinRows: jRows }
      );
    }, { food: cookedBeefLoin, rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

    // None of Wu's raw beef chuck/loin/round rows join to cooked beef loin.
    for (const comp of Object.values(res.compounds)) {
      expect(comp.sources.wu2020).toBeUndefined();
    }

    // Laidlaw's broiled Beef row (sr_state: cooked) does join for taurine.
    const taurineLaidlaw = res.compounds.taurine.sources.laidlaw1990;
    expect(taurineLaidlaw.entries).toHaveLength(1);
    expect(taurineLaidlaw.entries[0].rowState).toBe('broiled');
    expect(taurineLaidlaw.entries[0].value).toBe(38);
    expect(taurineLaidlaw.entries[0].extrapolatedFrom.matchedOn).toEqual({
      taxon: 'beef',
      muscleCut: 'loin',
      state: 'cooked',
    });
  });

  test('an unstated state never joins, confirmed on fdc_id 171102', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);
    const { otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();

    const openUnstated = tissueClasses.filter(
      (t) => (t.muscle_measured === 'yes' || t.muscle_measured === 'basis_differs') && t.state === 'unstated'
    );
    expect(openUnstated).toHaveLength(1);
    expect(Number(openUnstated[0].fdc_id)).toBe(171102);
    expect(openUnstated[0].description).toBe('Turkey, diced, light and dark meat, seasoned');

    const turkeyDiced = getFood(171102);
    const res = await page.evaluate(({ food, rows, tcRows, jRows }) => {
      return window.AminoAcidDay.otherCompounds(
        [{ food, amount: 100, unit: 'g' }],
        rows,
        { tissueClasses: tcRows, joinRows: jRows }
      );
    }, { food: turkeyDiced, rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

    for (const comp of Object.values(res.compounds)) {
      expect(comp.matchedFoods).toEqual([]);
      expect(comp.coveredGrams).toBe(0);
      expect(comp.extrapolatedGrams).toBe(0);
      expect(comp.basisDiffersGrams).toBe(0);
      expect(comp.missingGrams).toBe(100);
    }
  });

  test('without tissueClasses and joinRows nothing joins automatically while explicit specs still match', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);
    const { otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();
    const beefLoinLean = getFood(168619);
    const cheddar = getFood(170899);

    const out = await page.evaluate(({ beefFood, cheddarFood, rows, tcRows, jRows }) => {
      const D = window.AminoAcidDay;
      const autoOnlyDay = [{ food: beefFood, amount: 100, unit: 'g' }];
      const mixedDay = [
        { food: beefFood, amount: 100, unit: 'g' },
        { food: cheddarFood, amount: 40, unit: 'g', otherCompound: { food: 'Cheese', detail: 'cheddar' } },
      ];

      return {
        autoNoOpts: D.otherCompounds(autoOnlyDay, rows),
        autoOnlyTissue: D.otherCompounds(autoOnlyDay, rows, { tissueClasses: tcRows }),
        autoOnlyJoin: D.otherCompounds(autoOnlyDay, rows, { joinRows: jRows }),
        mixedNoOpts: D.otherCompounds(mixedDay, rows),
      };
    }, { beefFood: beefLoinLean, cheddarFood: cheddar, rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

    for (const res of [out.autoNoOpts, out.autoOnlyTissue, out.autoOnlyJoin]) {
      for (const comp of Object.values(res.compounds)) {
        expect(comp.matchedFoods).toEqual([]);
        expect(comp.coveredGrams).toBe(0);
        expect(comp.missingGrams).toBe(100);
      }
    }

    // In mixedNoOpts, beef joins to nothing while explicit cheddar still matches Laidlaw taurine.
    const taurine = out.mixedNoOpts.compounds.taurine;
    expect(taurine.matchedFoods).toHaveLength(1);
    expect(taurine.matchedFoods[0].fdcId).toBe(170899);
    expect(taurine.coveredGrams).toBe(40);
    expect(taurine.missingGrams).toBe(100);
    expect(taurine.extrapolatedGrams).toBe(0);
    expect(taurine.sources.laidlaw1990.entries[0].value).toBeNull();
    expect(taurine.sources.laidlaw1990.entries[0].finding).toBe('below_detection');
    expect(taurine.sources.laidlaw1990.entries[0].extrapolatedFrom).toBeNull();
  });

  test('nothing reads food.description when joining', async ({ page, baseURL }) => {
    await loadHarness(page, baseURL);
    const { otherCompoundRows, tissueClasses, joinRows } = loadCsvFixtures();
    const beefLoinLean = getFood(168619);
    const beefLiver = getFood(169451);

    const out = await page.evaluate(({ loinFood, liverFood, rows, tcRows, jRows }) => {
      const D = window.AminoAcidDay;
      const opts = { tissueClasses: tcRows, joinRows: jRows };

      const stripDescriptions = (res) => {
        const clone = JSON.parse(JSON.stringify(res));
        for (const comp of Object.values(clone.compounds)) {
          for (const mf of comp.matchedFoods) mf.description = '<ignored>';
          for (const src of Object.values(comp.sources)) {
            for (const e of src.entries) e.description = '<ignored>';
          }
        }
        return clone;
      };

      const realLoin = D.otherCompounds([{ food: loinFood, amount: 100, unit: 'g' }], rows, opts);
      const maskedLoin = D.otherCompounds(
        [{ food: { ...loinFood, description: 'xxxxxxxx' }, amount: 100, unit: 'g' }],
        rows,
        opts
      );
      // Giving a closed-gate organ food a beef loin description must still join to nothing.
      const spoofedLiver = D.otherCompounds(
        [{ food: { ...liverFood, description: loinFood.description }, amount: 100, unit: 'g' }],
        rows,
        opts
      );
      // Unknown fdcId must not throw and must join to nothing regardless of description.
      const unknownFood = D.otherCompounds(
        [{ food: { ...loinFood, fdcId: 999999999 }, amount: 100, unit: 'g' }],
        rows,
        opts
      );

      return {
        realLoinStripped: stripDescriptions(realLoin),
        maskedLoinStripped: stripDescriptions(maskedLoin),
        maskedCopiedDescription: maskedLoin.compounds.taurine.matchedFoods[0].description,
        spoofedLiverMatched: Object.values(spoofedLiver.compounds).filter((c) => c.matchedFoods.length > 0),
        unknownFoodMatched: Object.values(unknownFood.compounds).filter((c) => c.matchedFoods.length > 0),
      };
    }, { loinFood: beefLoinLean, liverFood: beefLiver, rows: otherCompoundRows, tcRows: tissueClasses, jRows: joinRows });

    expect(out.maskedLoinStripped).toEqual(out.realLoinStripped);
    expect(out.maskedCopiedDescription).toBe('xxxxxxxx');
    expect(out.spoofedLiverMatched).toEqual([]);
    expect(out.unknownFoodMatched).toEqual([]);
  });
});
