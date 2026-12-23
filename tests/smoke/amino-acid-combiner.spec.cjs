// Combiner and simplex tests for Amino Acid Lab via window.AminoAcidLab
// and the page fold on tools/amino-acid-lab.html.
//
// Proves the dense two-phase simplex solver against hand-solved problems
// (standard, equality, degenerate/cycling, infeasible, unbounded), cross-checks
// every combiner mode against brute-force grid search over real USDA foods
// from js/amino_acid_lab/foods/*.js, verifies Mode 1 independently with
// aggregate() + scoreProtein(), checks Hard Rule 1 null refusals and locked
// foods, and exercises the page fold end to end.
const { test, expect } = require('@playwright/test');
const { attachDiagnostics } = require('./helpers.cjs');

const PAGE_URL = '/tools/amino-acid-lab.html';
const HARNESS_PATH = '/__amino-acid-combiner-harness__';

const AMINO_ACID_TERMS = [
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
  'sulfur amino acids',
  'aromatic amino acids',
];

function assertNoRepeatedAminoAcid(reason) {
  if (!reason) return;
  for (const term of AMINO_ACID_TERMS) {
    const matches = reason.match(new RegExp(`\\b${term}\\b`, 'gi')) || [];
    expect(matches.length, `repeated "${term}" in: ${reason}`).toBeLessThanOrEqual(1);
  }
}

async function loadCombinerHarness(page, baseURL) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.route(`${baseURL}${HARNESS_PATH}`, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html><head><meta charset="utf-8">
        <script type="module" src="/js/amino_acid_lab/amino-acid-engine.js"></script>
        <script type="module" src="/js/amino_acid_lab/amino-acid-day.js"></script>
        <script type="module" src="/js/amino_acid_lab/amino-acid-foods.js"></script>
        <script type="module" src="/js/amino_acid_lab/amino-acid-combiner.js"></script>
      </head><body></body></html>`,
    });
  });

  await page.goto(`${baseURL}${HARNESS_PATH}`);
  await expect.poll(() => page.evaluate(() => (
    typeof window.AminoAcidLab === 'object'
    && typeof window.AminoAcidLab.optimize === 'function'
    && typeof window.AminoAcidLab.solveSimplex === 'function'
    && typeof window.AminoAcidDay === 'object'
    && typeof window.AminoAcidFoods === 'object'
  )), { timeout: 10000 }).toBe(true);
  expect(errors).toEqual([]);
}

async function openCleanPage(page, baseURL) {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI || e.sourceFile || 'inline'}`);
    });
  });
  const diagnostics = attachDiagnostics(page, baseURL);
  const response = await page.goto(PAGE_URL, { waitUntil: 'load' });
  expect(response).not.toBeNull();
  expect(response.ok()).toBeTruthy();
  await expect.poll(() => page.evaluate(() => (
    typeof window.AminoAcidLabPage === 'object'
    && typeof window.AminoAcidLab === 'object'
    && typeof window.AminoAcidLab.optimize === 'function'
  )), { timeout: 10000 }).toBe(true);
  return diagnostics;
}

test.describe('dense two-phase simplex solver (hand-solved problems)', () => {
  test('solves standard, equality, degenerate/cycling, infeasible, and unbounded LPs', async ({ page, baseURL }) => {
    await loadCombinerHarness(page, baseURL);

    const results = await page.evaluate(() => {
      const { solveSimplex } = window.AminoAcidLab;

      // 1. Standard 2D LP: max 3x1 + 5x2 s.t. x1 <= 4, 2x2 <= 12, 3x1 + 2x2 <= 18.
      // Hand optimum: x = [2, 6], objective = 36.
      const standard = solveSimplex({
        sense: 'max',
        c: [3, 5],
        constraints: [
          { coeffs: [1, 0], op: '<=', rhs: 4, name: 'x1 cap' },
          { coeffs: [0, 2], op: '<=', rhs: 12, name: 'x2 cap' },
          { coeffs: [3, 2], op: '<=', rhs: 18, name: 'mixed cap' },
        ],
      });

      // 2. Equality constraint mixed with inequalities:
      // min 2x1 + 3x2 + 4x3 s.t. x1 + x2 + x3 = 10, x1 + 2x2 >= 8, x1 <= 6.
      // Hand optimum: x = [6, 4, 0], objective = 24.
      const equality = solveSimplex({
        sense: 'min',
        c: [2, 3, 4],
        constraints: [
          { coeffs: [1, 1, 1], op: '=', rhs: 10, name: 'total sum' },
          { coeffs: [1, 2, 0], op: '>=', rhs: 8, name: 'lower mix' },
          { coeffs: [1, 0, 0], op: '<=', rhs: 6, name: 'x1 limit' },
        ],
      });

      // 3. Redundant equality constraints with non-zero lower bounds:
      // min 2x1 + 3x2 s.t. x1 + x2 = 10, 2x1 + 2x2 = 20, x1 >= 3, x2 >= 2.
      // Hand optimum: x = [8, 2], objective = 22.
      const redundantEq = solveSimplex({
        sense: 'min',
        c: [2, 3],
        constraints: [
          { coeffs: [1, 1], op: '=', rhs: 10, name: 'sum1' },
          { coeffs: [2, 2], op: '=', rhs: 20, name: 'sum2' },
        ],
        bounds: [{ min: 3, max: Infinity }, { min: 2, max: Infinity }],
      });

      // 4. Degenerate cycling LP (Beale 1955):
      // max 0.75x1 - 20x2 + 0.5x3 - 6x4
      // s.t. 0.25x1 - 8x2 - x3 + 9x4 <= 0
      //      0.5x1 - 12x2 - 0.5x3 + 3x4 <= 0
      //      x3 <= 1, x >= 0.
      // Hand optimum (proven by dual y = [0, 1.5, 1.25]): x = [1, 0, 1, 0], obj = 1.25.
      const beale = solveSimplex({
        sense: 'max',
        c: [0.75, -20, 0.5, -6],
        constraints: [
          { coeffs: [0.25, -8, -1, 9], op: '<=', rhs: 0, name: 'beale1' },
          { coeffs: [0.5, -12, -0.5, 3], op: '<=', rhs: 0, name: 'beale2' },
          { coeffs: [0, 0, 1, 0], op: '<=', rhs: 1, name: 'beale3' },
        ],
      });

      // 5. Degenerate vertex (three constraints intersect at (2, 2)):
      // max x1 + 2x2 s.t. x1 + x2 <= 4, x1 <= 2, x2 <= 2, 2x1 + x2 <= 6.
      // Hand optimum: x = [2, 2], objective = 6.
      const degenVertex = solveSimplex({
        sense: 'max',
        c: [1, 2],
        constraints: [
          { coeffs: [1, 1], op: '<=', rhs: 4, name: 'diag' },
          { coeffs: [1, 0], op: '<=', rhs: 2, name: 'x1' },
          { coeffs: [0, 1], op: '<=', rhs: 2, name: 'x2' },
          { coeffs: [2, 1], op: '<=', rhs: 6, name: 'steep' },
        ],
      });

      // 6. Infeasible LP: x1 + x2 <= 4 and x1 + x2 >= 6.
      const infeasible = solveSimplex({
        sense: 'min',
        c: [1, 1],
        constraints: [
          { coeffs: [1, 1], op: '<=', rhs: 4, name: 'upper cap' },
          { coeffs: [1, 1], op: '>=', rhs: 6, name: 'minimum floor' },
        ],
      });

      // 7. Unbounded LP: max x1 + 2x2 s.t. -x1 + x2 <= 2, x1, x2 >= 0.
      const unbounded = solveSimplex({
        sense: 'max',
        c: [1, 2],
        constraints: [
          { coeffs: [-1, 1], op: '<=', rhs: 2, name: 'slope' },
        ],
        varNames: ['food A', 'food B'],
      });

      return { standard, equality, redundantEq, beale, degenVertex, infeasible, unbounded };
    });

    expect(results.standard.status).toBe('optimal');
    expect(results.standard.objective).toBeCloseTo(36, 9);
    expect(results.standard.x[0]).toBeCloseTo(2, 9);
    expect(results.standard.x[1]).toBeCloseTo(6, 9);

    expect(results.equality.status).toBe('optimal');
    expect(results.equality.objective).toBeCloseTo(24, 9);
    expect(results.equality.x[0]).toBeCloseTo(6, 9);
    expect(results.equality.x[1]).toBeCloseTo(4, 9);
    expect(results.equality.x[2]).toBeCloseTo(0, 9);

    expect(results.redundantEq.status).toBe('optimal');
    expect(results.redundantEq.objective).toBeCloseTo(22, 9);
    expect(results.redundantEq.x[0]).toBeCloseTo(8, 9);
    expect(results.redundantEq.x[1]).toBeCloseTo(2, 9);

    expect(results.beale.status).toBe('optimal');
    expect(results.beale.objective).toBeCloseTo(1.25, 9);
    expect(results.beale.x[0]).toBeCloseTo(1, 9);
    expect(results.beale.x[1]).toBeCloseTo(0, 9);
    expect(results.beale.x[2]).toBeCloseTo(1, 9);
    expect(results.beale.x[3]).toBeCloseTo(0, 9);

    expect(results.degenVertex.status).toBe('optimal');
    expect(results.degenVertex.objective).toBeCloseTo(6, 9);
    expect(results.degenVertex.x[0]).toBeCloseTo(2, 9);
    expect(results.degenVertex.x[1]).toBeCloseTo(2, 9);

    expect(results.infeasible.status).toBe('infeasible');
    expect(results.infeasible.feasible).toBe(false);
    expect(results.infeasible.failedConstraints).toContain('minimum floor');
    expect(results.infeasible.reason).toContain('minimum floor');

    expect(results.unbounded.status).toBe('unbounded');
    expect(results.unbounded.reason).toMatch(/unbounded/i);
    expect(results.unbounded.reason).toContain('food A');
  });
});

test.describe('brute-force grid search verification on real USDA foods', () => {
  test('matches brute-force grid search across all 3 modes on a 2-food list (rice + lentils)', async ({ page, baseURL }) => {
    await loadCombinerHarness(page, baseURL);

    const check = await page.evaluate(async () => {
      const { optimize, scoreProtein, requirements, DEFAULT_PATTERN_KEY, SCORED_AMINO_ACIDS } = window.AminoAcidLab;
      const { aggregate, perGramProtein, toScoringProfile } = window.AminoAcidDay;
      const { loadGroup, rowToFood } = window.AminoAcidFoods;

      const grains = await loadGroup('cereal-grains-and-pasta');
      const legumes = await loadGroup('legumes-and-legume-products');
      const rice = rowToFood(grains.find((r) => r[0] === 168878));
      const lentils = rowToFood(legumes.find((r) => r[0] === 172421));

      // --- Mode 1: Best score at fixed protein ---
      const day2 = [
        { food: rice, amount: 250, unit: 'g' },
        { food: lentils, amount: 150, unit: 'g' },
      ];
      const m1 = optimize({ mode: 'bestScore', dayList: day2, patternKey: DEFAULT_PATTERN_KEY });
      const P = m1.targetProteinG;
      const p1 = rice.protein / 100;
      const p2 = lentils.protein / 100;
      const maxX1 = P / p1;
      const step1 = 1; // 1 g grid step
      let gridBestScore = -Infinity;
      for (let x1 = 0; x1 <= maxX1 + 1e-9; x1 += step1) {
        const clampedX1 = Math.min(x1, maxX1);
        const x2 = (P - clampedX1 * p1) / p2;
        if (x2 < -1e-9) continue;
        const tot = aggregate([
          { food: rice, amount: clampedX1, unit: 'g' },
          { food: lentils, amount: Math.max(0, x2), unit: 'g' },
        ]);
        const sc = scoreProtein(toScoringProfile(perGramProtein(tot)), DEFAULT_PATTERN_KEY);
        if (sc.score > gridBestScore) gridBestScore = sc.score;
      }

      // Independent recomputation of Mode 1 returned amounts via aggregate + scoreProtein.
      const m1DayOut = m1.amounts.map((a, idx) => ({ food: day2[idx].food, amount: a.suggestedGrams, unit: 'g' }));
      const m1Agg = aggregate(m1DayOut);
      const m1Scored = scoreProtein(toScoringProfile(perGramProtein(m1Agg)), DEFAULT_PATTERN_KEY);

      // --- Mode 2: Least energy to meet daily requirements ---
      const bounds2 = [{ min: 0, max: 700 }, { min: 0, max: 700 }];
      const m2 = optimize({
        mode: 'leastEnergy',
        dayList: day2,
        bounds: bounds2,
        bodyWeightKg: 70,
        ageGroup: '>18y',
      });
      const req = requirements(70, '>18y', 'fao2013').mgPerDay;
      const aaMg = (f) => ({
        His: f.amino.histidine * 10,
        Ile: f.amino.isoleucine * 10,
        Leu: f.amino.leucine * 10,
        Lys: f.amino.lysine * 10,
        SAA: (f.amino.methionine + f.amino.cystine) * 10,
        AAA: (f.amino.phenylalanine + f.amino.tyrosine) * 10,
        Thr: f.amino.threonine * 10,
        Trp: f.amino.tryptophan * 10,
        Val: f.amino.valine * 10,
      });
      const a1 = aaMg(rice);
      const a2 = aaMg(lentils);
      const e1 = rice.energy / 100;
      const e2 = lentils.energy / 100;
      const step2 = 5; // 5 g grid step
      let gridBestEnergy = Infinity;
      for (let x1 = 0; x1 <= 700; x1 += step2) {
        for (let x2 = 0; x2 <= 700; x2 += step2) {
          let ok = true;
          for (const aa of SCORED_AMINO_ACIDS) {
            if (x1 * a1[aa] + x2 * a2[aa] < req[aa] - 1e-9) {
              ok = false;
              break;
            }
          }
          if (ok) {
            const energy = x1 * e1 + x2 * e2;
            if (energy < gridBestEnergy) gridBestEnergy = energy;
          }
        }
      }
      const mode2GridBound = step2 * (e1 + e2);

      // --- Mode 3: Fix the limiting one on a rice-heavy day (low Lys) ---
      const riceHeavy = [
        { food: rice, amount: 300, unit: 'g' },
        { food: lentils, amount: 20, unit: 'g' },
      ];
      const m3 = optimize({ mode: 'fixLimiting', dayList: riceHeavy, patternKey: DEFAULT_PATTERN_KEY });
      const step3 = 0.5;
      const gridMode3 = {};
      for (let idx = 0; idx < riceHeavy.length; idx += 1) {
        let minGridDelta = null;
        for (let d = 0; d <= 500; d += step3) {
          const testList = riceHeavy.map((entry, j) => ({
            food: entry.food,
            amount: j === idx ? entry.amount + d : entry.amount,
            unit: 'g',
          }));
          const sc = scoreProtein(toScoringProfile(perGramProtein(aggregate(testList))), DEFAULT_PATTERN_KEY);
          if (sc.score >= 1 - 1e-9) {
            minGridDelta = d;
            break;
          }
        }
        gridMode3[riceHeavy[idx].food.fdcId] = minGridDelta;
      }

      return {
        m1,
        gridBestScore,
        m1AggProtein: m1Agg.totalProtein,
        m1Scored,
        m2,
        gridBestEnergy,
        mode2GridBound,
        m3,
        step3,
        gridMode3,
      };
    });

    // Mode 1 grid check and independent aggregate + scoreProtein check.
    expect(check.m1.status).toBe('optimal');
    expect(check.gridBestScore).toBeLessThanOrEqual(check.m1.score + 1e-9);
    expect(check.m1.score - check.gridBestScore).toBeLessThan(0.01);
    expect(check.m1AggProtein).toBeCloseTo(check.m1.targetProteinG, 6);
    expect(check.m1Scored.score).toBeCloseTo(check.m1.score, 6);
    for (const ratio of Object.values(check.m1Scored.ratios)) {
      expect(ratio).toBeGreaterThanOrEqual(check.m1.score - 1e-6);
    }

    // Mode 2 grid check: grid energy is never lower than simplex, and within step * sum(e_i).
    expect(check.m2.status).toBe('optimal');
    expect(check.gridBestEnergy).toBeGreaterThanOrEqual(check.m2.totalEnergyKcal - 1e-9);
    expect(check.gridBestEnergy - check.m2.totalEnergyKcal).toBeLessThanOrEqual(check.mode2GridBound + 1e-6);

    // Mode 3 grid check: lentils can fix within one 0.5 g step; rice cannot fix at all.
    expect(check.m3.status).toBe('optimal');
    const lentilsCand = check.m3.candidates.find((c) => c.fdcId === 172421);
    const riceCand = check.m3.candidates.find((c) => c.fdcId === 168878);
    expect(lentilsCand.canFix).toBe(true);
    expect(check.gridMode3[172421]).not.toBeNull();
    expect(check.gridMode3[172421]).toBeGreaterThanOrEqual(lentilsCand.extraGrams - 1e-9);
    expect(check.gridMode3[172421] - lentilsCand.extraGrams).toBeLessThanOrEqual(check.step3 + 1e-9);
    expect(riceCand.canFix).toBe(false);
    expect(check.gridMode3[168878]).toBeNull();
    expect(riceCand.reason).toContain('lysine');
    assertNoRepeatedAminoAcid(riceCand.reason);
  });

  test('matches brute-force grid search across all 3 modes on a 3-food list (wheat flour + black beans + sunflower seeds)', async ({ page, baseURL }) => {
    await loadCombinerHarness(page, baseURL);

    const check = await page.evaluate(async () => {
      const { optimize, scoreProtein, requirements, DEFAULT_PATTERN_KEY, SCORED_AMINO_ACIDS } = window.AminoAcidLab;
      const { aggregate, perGramProtein, toScoringProfile } = window.AminoAcidDay;
      const { loadGroup, rowToFood } = window.AminoAcidFoods;

      const grains = await loadGroup('cereal-grains-and-pasta');
      const legumes = await loadGroup('legumes-and-legume-products');
      const nuts = await loadGroup('nut-and-seed-products');
      const wheat = rowToFood(grains.find((r) => r[0] === 168893));
      const beans = rowToFood(legumes.find((r) => r[0] === 173735));
      const seeds = rowToFood(nuts.find((r) => r[0] === 170562));

      const foods = [wheat, beans, seeds];
      const aaMg = (f) => ({
        His: f.amino.histidine * 10,
        Ile: f.amino.isoleucine * 10,
        Leu: f.amino.leucine * 10,
        Lys: f.amino.lysine * 10,
        SAA: (f.amino.methionine + f.amino.cystine) * 10,
        AAA: (f.amino.phenylalanine + f.amino.tyrosine) * 10,
        Thr: f.amino.threonine * 10,
        Trp: f.amino.tryptophan * 10,
        Val: f.amino.valine * 10,
      });
      const A = foods.map(aaMg);
      const Pvec = foods.map((f) => f.protein / 100);
      const Evec = foods.map((f) => f.energy / 100);

      // --- Mode 1: Best score at fixed protein ---
      const day3 = [
        { food: wheat, amount: 100, unit: 'g' },
        { food: beans, amount: 100, unit: 'g' },
        { food: seeds, amount: 50, unit: 'g' },
      ];
      const m1 = optimize({ mode: 'bestScore', dayList: day3, patternKey: DEFAULT_PATTERN_KEY });
      const P = m1.targetProteinG;
      const step1 = 3; // 3 g 2D grid, x3 solved from protein equality
      const pat = window.AminoAcidLab.SCORING_PATTERNS[DEFAULT_PATTERN_KEY].values;
      let gridBestScore = -Infinity;
      for (let x1 = 0; x1 * Pvec[0] <= P + 1e-9; x1 += step1) {
        for (let x2 = 0; x1 * Pvec[0] + x2 * Pvec[1] <= P + 1e-9; x2 += step1) {
          const x3 = (P - x1 * Pvec[0] - x2 * Pvec[1]) / Pvec[2];
          if (x3 < -1e-9) continue;
          const x3c = Math.max(0, x3);
          let minR = Infinity;
          for (const aa of SCORED_AMINO_ACIDS) {
            const totalAa = x1 * A[0][aa] + x2 * A[1][aa] + x3c * A[2][aa];
            const r = totalAa / (pat[aa] * P);
            if (r < minR) minR = r;
          }
          if (minR > gridBestScore) gridBestScore = minR;
        }
      }

      // Independent recomputation of Mode 1 returned amounts via aggregate + scoreProtein.
      const m1Agg = aggregate(m1.amounts.map((a, idx) => ({ food: foods[idx], amount: a.suggestedGrams, unit: 'g' })));
      const m1Scored = scoreProtein(toScoringProfile(perGramProtein(m1Agg)), DEFAULT_PATTERN_KEY);

      // --- Mode 2: Least energy to meet requirements ---
      const maxBox = 550;
      const bounds3 = [{ min: 0, max: maxBox }, { min: 0, max: maxBox }, { min: 0, max: maxBox }];
      const m2 = optimize({
        mode: 'leastEnergy',
        dayList: day3,
        bounds: bounds3,
        bodyWeightKg: 70,
        ageGroup: '>18y',
      });
      const req = requirements(70, '>18y', 'fao2013').mgPerDay;
      const step2 = 10;
      let gridBestEnergy = Infinity;
      for (let x1 = 0; x1 <= maxBox; x1 += step2) {
        for (let x2 = 0; x2 <= maxBox; x2 += step2) {
          for (let x3 = 0; x3 <= maxBox; x3 += step2) {
            const energy = x1 * Evec[0] + x2 * Evec[1] + x3 * Evec[2];
            if (energy >= gridBestEnergy) continue;
            let ok = true;
            for (const aa of SCORED_AMINO_ACIDS) {
              if (x1 * A[0][aa] + x2 * A[1][aa] + x3 * A[2][aa] < req[aa] - 1e-9) {
                ok = false;
                break;
              }
            }
            if (ok) gridBestEnergy = energy;
          }
        }
      }
      const mode2GridBound = step2 * (Evec[0] + Evec[1] + Evec[2]);

      // --- Mode 3: Fix the limiting one on a wheat-heavy 3-food day ---
      const wheatHeavy = [
        { food: wheat, amount: 200, unit: 'g' },
        { food: beans, amount: 20, unit: 'g' },
        { food: seeds, amount: 20, unit: 'g' },
      ];
      const m3 = optimize({ mode: 'fixLimiting', dayList: wheatHeavy, patternKey: DEFAULT_PATTERN_KEY });
      const step3 = 1;
      const gridMode3 = {};
      for (let idx = 0; idx < wheatHeavy.length; idx += 1) {
        let minGridDelta = null;
        for (let d = 0; d <= 1500; d += step3) {
          const testList = wheatHeavy.map((entry, j) => ({
            food: entry.food,
            amount: j === idx ? entry.amount + d : entry.amount,
            unit: 'g',
          }));
          const sc = scoreProtein(toScoringProfile(perGramProtein(aggregate(testList))), DEFAULT_PATTERN_KEY);
          if (sc.score >= 1 - 1e-9) {
            minGridDelta = d;
            break;
          }
        }
        gridMode3[wheatHeavy[idx].food.fdcId] = minGridDelta;
      }

      return {
        m1,
        gridBestScore,
        m1AggProtein: m1Agg.totalProtein,
        m1Scored,
        m2,
        gridBestEnergy,
        mode2GridBound,
        m3,
        step3,
        gridMode3,
      };
    });

    // Mode 1: simplex >= grid and within tight grid step; independent aggregate + scoreProtein match.
    expect(check.m1.status).toBe('optimal');
    expect(check.gridBestScore).toBeLessThanOrEqual(check.m1.score + 1e-9);
    expect(check.m1.score - check.gridBestScore).toBeLessThan(0.015);
    expect(check.m1AggProtein).toBeCloseTo(check.m1.targetProteinG, 6);
    expect(check.m1Scored.score).toBeCloseTo(check.m1.score, 6);
    for (const ratio of Object.values(check.m1Scored.ratios)) {
      expect(ratio).toBeGreaterThanOrEqual(check.m1.score - 1e-6);
    }

    // Mode 2: grid energy >= simplex energy and within step * sum(e_i).
    expect(check.m2.status).toBe('optimal');
    expect(check.gridBestEnergy).toBeGreaterThanOrEqual(check.m2.totalEnergyKcal - 1e-9);
    expect(check.gridBestEnergy - check.m2.totalEnergyKcal).toBeLessThanOrEqual(check.mode2GridBound + 1e-6);

    // Mode 3: black beans can fix within one 1 g grid step; wheat flour and sunflower seeds cannot.
    expect(check.m3.status).toBe('optimal');
    expect(check.m3.candidates[0].fdcId).toBe(173735);
    expect(check.m3.candidates[0].canFix).toBe(true);
    expect(check.gridMode3[173735]).not.toBeNull();
    expect(check.gridMode3[173735]).toBeGreaterThanOrEqual(check.m3.candidates[0].extraGrams - 1e-9);
    expect(check.gridMode3[173735] - check.m3.candidates[0].extraGrams).toBeLessThanOrEqual(check.step3 + 1e-9);

    for (const cand of check.m3.candidates.slice(1)) {
      expect(cand.canFix).toBe(false);
      expect(check.gridMode3[cand.fdcId]).toBeNull();
      expect(cand.reason).toContain('lysine');
      assertNoRepeatedAminoAcid(cand.reason);
    }
  });
});

test.describe('null refusal, infeasibility wording, and locked foods', () => {
  test('refuses null scored amino acids, protein, or energy without filling or dropping, and keeps non-scored nulls and measured 0', async ({ page, baseURL }) => {
    await loadCombinerHarness(page, baseURL);

    const out = await page.evaluate(async () => {
      const { optimize, DEFAULT_PATTERN_KEY } = window.AminoAcidLab;
      const { loadGroup, rowToFood } = window.AminoAcidFoods;

      const poultry = await loadGroup('poultry-products');
      const legumes = await loadGroup('legumes-and-legume-products');
      const sweets = await loadGroup('sweets');
      const chicken = rowToFood(poultry.find((r) => r[0] === 171077)); // hydroxyproline is null
      const lentils = rowToFood(legumes.find((r) => r[0] === 172421));
      const gelatin = rowToFood(sweets.find((r) => r[0] === 169599)); // tryptophan is measured 0

      // Clone with null lysine.
      const nullLysFood = {
        ...lentils,
        description: 'Mystery Bean With Missing Lysine',
        amino: { ...lentils.amino, lysine: null },
      };
      const dayNullLys = [
        { food: chicken, amount: 100, unit: 'g' },
        { food: nullLysFood, amount: 100, unit: 'g' },
      ];
      const nullLysM1 = optimize({ mode: 'bestScore', dayList: dayNullLys, patternKey: DEFAULT_PATTERN_KEY });
      const nullLysM2 = optimize({ mode: 'leastEnergy', dayList: dayNullLys, bodyWeightKg: 70, ageGroup: '>18y' });
      const nullLysM3 = optimize({ mode: 'fixLimiting', dayList: dayNullLys, patternKey: DEFAULT_PATTERN_KEY });

      // Clone with null protein (energy present): Modes 1 & 3 refuse, Mode 2 still works.
      const nullProtFood = { ...lentils, description: 'Proteinless Record', protein: null };
      const dayNullProt = [
        { food: chicken, amount: 100, unit: 'g' },
        { food: nullProtFood, amount: 100, unit: 'g' },
      ];
      const nullProtM1 = optimize({ mode: 'bestScore', dayList: dayNullProt, patternKey: DEFAULT_PATTERN_KEY });
      const nullProtM2 = optimize({ mode: 'leastEnergy', dayList: dayNullProt, bodyWeightKg: 70, ageGroup: '>18y' });
      const nullProtM3 = optimize({ mode: 'fixLimiting', dayList: dayNullProt, patternKey: DEFAULT_PATTERN_KEY });

      // Clone with null energy (protein present): Mode 2 refuses, Mode 1 still works.
      const nullEnergyFood = { ...lentils, description: 'No-Energy Legume', energy: null };
      const dayNullEnergy = [
        { food: chicken, amount: 100, unit: 'g' },
        { food: nullEnergyFood, amount: 100, unit: 'g' },
      ];
      const nullEnergyM1 = optimize({ mode: 'bestScore', dayList: dayNullEnergy, patternKey: DEFAULT_PATTERN_KEY });
      const nullEnergyM2 = optimize({ mode: 'leastEnergy', dayList: dayNullEnergy, bodyWeightKg: 70, ageGroup: '>18y' });

      // Non-scored null (chicken hydroxyproline === null) must NOT refuse.
      const chickenNullHyp = chicken.amino.hydroxyproline;
      const chickenOk = optimize({
        mode: 'bestScore',
        dayList: [{ food: chicken, amount: 150, unit: 'g' }],
        patternKey: DEFAULT_PATTERN_KEY,
      });

      // Measured 0 (gelatin tryptophan === 0) must NOT refuse as missing_data;
      // Mode 2 is infeasible and names tryptophan.
      const gelatinTrp = gelatin.amino.tryptophan;
      const gelatinM2 = optimize({
        mode: 'leastEnergy',
        dayList: [{ food: gelatin, amount: 50, unit: 'g' }],
        bodyWeightKg: 70,
        ageGroup: '>18y',
      });

      // Mode 2 infeasible due to tight max bounds names the failing amino acid.
      const tightBoundsM2 = optimize({
        mode: 'leastEnergy',
        dayList: [{ food: lentils, amount: 50, unit: 'g' }],
        bounds: [{ min: 0, max: 100 }],
        bodyWeightKg: 70,
        ageGroup: '>18y',
      });

      return {
        nullLysM1, nullLysM2, nullLysM3,
        nullProtM1, nullProtM2, nullProtM3,
        nullEnergyM1, nullEnergyM2,
        chickenNullHyp, chickenOk,
        gelatinTrp, gelatinM2,
        tightBoundsM2,
      };
    });

    for (const res of [out.nullLysM1, out.nullLysM2, out.nullLysM3]) {
      expect(res.status).toBe('missing_data');
      expect(res.feasible).toBe(false);
      expect(res.reason).toContain('Mystery Bean With Missing Lysine');
      expect(res.reason).toContain('lysine');
    }

    expect(out.nullProtM1.status).toBe('missing_data');
    expect(out.nullProtM1.reason).toContain('Proteinless Record');
    expect(out.nullProtM1.reason).toContain('protein');
    expect(out.nullProtM3.status).toBe('missing_data');
    expect(out.nullProtM3.reason).toContain('Proteinless Record');
    expect(out.nullProtM2.status).toBe('optimal');

    expect(out.nullEnergyM2.status).toBe('missing_data');
    expect(out.nullEnergyM2.reason).toContain('No-Energy Legume');
    expect(out.nullEnergyM2.reason).toContain('energy');
    expect(out.nullEnergyM1.status).toBe('optimal');
    expect(out.nullEnergyM1.totals.totalEnergy).toBeNull();

    expect(out.chickenNullHyp).toBeNull();
    expect(out.chickenOk.status).toBe('optimal');

    expect(out.gelatinTrp).toBe(0);
    expect(out.gelatinM2.status).toBe('infeasible');
    expect(out.gelatinM2.reason).toContain('tryptophan');

    expect(out.tightBoundsM2.status).toBe('infeasible');
    expect(out.tightBoundsM2.reason).toContain('lysine');
  });

  test('keeps locked foods fixed at their exact amounts in all three modes', async ({ page, baseURL }) => {
    await loadCombinerHarness(page, baseURL);

    const out = await page.evaluate(async () => {
      const { optimize, scoreProtein, DEFAULT_PATTERN_KEY } = window.AminoAcidLab;
      const { aggregate, perGramProtein, toScoringProfile } = window.AminoAcidDay;
      const { loadGroup, rowToFood } = window.AminoAcidFoods;

      const grains = await loadGroup('cereal-grains-and-pasta');
      const legumes = await loadGroup('legumes-and-legume-products');
      const dairy = await loadGroup('dairy-and-egg-products');
      const rice = rowToFood(grains.find((r) => r[0] === 168878));
      const lentils = rowToFood(legumes.find((r) => r[0] === 172421));
      const egg = rowToFood(dairy.find((r) => r[0] === 171287));

      // 300 g rice + 5 g lentils + 5 g egg has raw score < 100% (limiting Lys).
      const day = [
        { food: rice, amount: 300, unit: 'g' },
        { food: lentils, amount: 5, unit: 'g' },
        { food: egg, amount: 5, unit: 'g' },
      ];
      // Lock rice at 300 g in Modes 1 and 2 so lentils and egg actively rebalance around it.
      const boundsLockRice = [
        { locked: true },
        { locked: false, min: 0, max: Infinity },
        { locked: false, min: 0, max: Infinity },
      ];
      // Lock lentils at 5 g in Mode 3 so locked lentils is refused while unlocked egg fixes Lys.
      const boundsLockLentils = [
        { locked: false, min: 0, max: Infinity },
        { locked: true },
        { locked: false, min: 0, max: Infinity },
      ];

      const m1 = optimize({ mode: 'bestScore', dayList: day, bounds: boundsLockRice, patternKey: DEFAULT_PATTERN_KEY });
      const m1Agg = aggregate(m1.amounts.map((a, idx) => ({ food: day[idx].food, amount: a.suggestedGrams, unit: 'g' })));
      const m1Scored = scoreProtein(toScoringProfile(perGramProtein(m1Agg)), DEFAULT_PATTERN_KEY);

      const m2 = optimize({ mode: 'leastEnergy', dayList: day, bounds: boundsLockRice, bodyWeightKg: 70, ageGroup: '>18y' });
      const m3 = optimize({ mode: 'fixLimiting', dayList: day, bounds: boundsLockLentils, patternKey: DEFAULT_PATTERN_KEY });

      return { m1, m1AggProt: m1Agg.totalProtein, m1Scored, m2, m3 };
    });

    expect(out.m1.status).toBe('optimal');
    expect(out.m1.amounts[0].suggestedGrams).toBe(300);
    expect(out.m1.amounts[0].locked).toBe(true);
    expect(out.m1.score).toBeGreaterThan(out.m1.currentScore);
    expect(out.m1AggProt).toBeCloseTo(out.m1.targetProteinG, 6);
    expect(out.m1Scored.score).toBeCloseTo(out.m1.score, 6);

    expect(out.m2.status).toBe('optimal');
    expect(out.m2.amounts[0].suggestedGrams).toBe(300);
    expect(out.m2.amounts[0].locked).toBe(true);
    expect(out.m2.amounts[1].suggestedGrams + out.m2.amounts[2].suggestedGrams).toBeGreaterThan(10);

    expect(out.m3.status).toBe('optimal');
    expect(out.m3.alreadyComplete).toBe(false);
    const lockedLentils = out.m3.candidates.find((c) => c.fdcId === 172421);
    const unlockedEgg = out.m3.candidates.find((c) => c.fdcId === 171287);
    expect(lockedLentils.canFix).toBe(false);
    expect(lockedLentils.reason).toMatch(/locked/i);
    expect(unlockedEgg.canFix).toBe(true);
    expect(unlockedEgg.extraGrams).toBeGreaterThan(0);
  });

  test('states fix-limiting reasons concisely without repeating any amino acid name', async ({ page, baseURL }) => {
    await loadCombinerHarness(page, baseURL);

    const out = await page.evaluate(async () => {
      const { optimize, DEFAULT_PATTERN_KEY } = window.AminoAcidLab;
      const { loadGroup, rowToFood } = window.AminoAcidFoods;

      const sweets = await loadGroup('sweets');
      const legumes = await loadGroup('legumes-and-legume-products');
      const grains = await loadGroup('cereal-grains-and-pasta');
      const native = await loadGroup('american-indian-alaska-native-foods');
      const baked = await loadGroup('baked-products');
      const baby = await loadGroup('baby-foods');

      const gelatin = rowToFood(sweets.find((r) => r[0] === 169599));
      const lentils = rowToFood(legumes.find((r) => r[0] === 172421));
      const rice = rowToFood(grains.find((r) => r[0] === 168878));
      const corn = rowToFood(native.find((r) => r[0] === 167653));
      const bread = rowToFood(baked.find((r) => r[0] === 172687));
      const carrots = rowToFood(baby.find((r) => r[0] === 173507));

      return {
        // 1 blocking AA (rice: Lys)
        oneAa: optimize({
          mode: 'fixLimiting',
          dayList: [{ food: rice, amount: 300, unit: 'g' }, { food: lentils, amount: 20, unit: 'g' }],
          patternKey: DEFAULT_PATTERN_KEY,
        }),
        // 2 blocking AAs (corn: Lys, Trp)
        twoAa: optimize({
          mode: 'fixLimiting',
          dayList: [{ food: corn, amount: 100, unit: 'g' }],
          patternKey: DEFAULT_PATTERN_KEY,
        }),
        // 3 blocking AAs (gelatin on 5 g gelatin + 100 g lentils: Leu, SAA, Trp)
        threeAa: optimize({
          mode: 'fixLimiting',
          dayList: [{ food: gelatin, amount: 5, unit: 'g' }, { food: lentils, amount: 100, unit: 'g' }],
          patternKey: DEFAULT_PATTERN_KEY,
        }),
        // 4 short AAs, 5 at or below pattern (carrots babyfood)
        fiveBelow: optimize({
          mode: 'fixLimiting',
          dayList: [{ food: carrots, amount: 100, unit: 'g' }],
          patternKey: DEFAULT_PATTERN_KEY,
        }),
        // 8 of 9 below pattern (toasted wheat bread: all except Trp)
        eightBelow: optimize({
          mode: 'fixLimiting',
          dayList: [{ food: bread, amount: 100, unit: 'g' }],
          patternKey: DEFAULT_PATTERN_KEY,
        }),
        // All 9 below pattern (gelatin alone)
        allNine: optimize({
          mode: 'fixLimiting',
          dayList: [{ food: gelatin, amount: 50, unit: 'g' }],
          patternKey: DEFAULT_PATTERN_KEY,
        }),
        // 8 short AAs in day while gelatin itself is below all 9
        ricePlusGelatin: optimize({
          mode: 'fixLimiting',
          dayList: [{ food: rice, amount: 300, unit: 'g' }, { food: gelatin, amount: 20, unit: 'g' }],
          patternKey: DEFAULT_PATTERN_KEY,
        }),
      };
    });

    for (const res of Object.values(out)) {
      assertNoRepeatedAminoAcid(res.reason);
      for (const cand of res.candidates) {
        assertNoRepeatedAminoAcid(cand.reason);
      }
    }

    const riceCand = out.oneAa.candidates.find((c) => c.fdcId === 168878);
    expect(riceCand.reason).toBe('Cannot: this food is at or below the pattern for lysine.');

    expect(out.twoAa.candidates[0].reason).toBe(
      'Cannot: this food is at or below the pattern for lysine and tryptophan.'
    );

    const gelatin3 = out.threeAa.candidates.find((c) => c.fdcId === 169599);
    expect(gelatin3.reason).toBe(
      'Cannot: this food is at or below the pattern for leucine, sulfur amino acids (methionine + cystine), and tryptophan.'
    );

    expect(out.fiveBelow.candidates[0].reason).toContain('5 of 9 scored amino acids');
    expect(out.fiveBelow.reason).toContain('4 of 9 scored amino acids');

    expect(out.eightBelow.candidates[0].reason).toBe(
      'Cannot: this food is at or below the pattern for 8 of 9 scored amino acids (all except tryptophan).'
    );
    expect(out.eightBelow.reason).toContain('8 of 9 scored amino acids (all except tryptophan)');

    expect(out.allNine.candidates[0].reason).toBe(
      'Cannot: this food is at or below the pattern for all 9 scored amino acids.'
    );
    expect(out.allNine.reason).toContain('all 9 scored amino acids');

    const gelatinWithRice = out.ricePlusGelatin.candidates.find((c) => c.fdcId === 169599);
    expect(gelatinWithRice.reason).toBe(
      'Cannot: this food is at or below the pattern for all 9 scored amino acids.'
    );
  });
});

test.describe('page combiner fold', () => {
  test('runs all three modes beside the day list and leaves the list unchanged until Copy is pressed', async ({ page, baseURL }) => {
    const diagnostics = await openCleanPage(page, baseURL);

    // Combiner fold starts closed.
    const fold = page.locator('#combinerFold');
    await expect(fold).not.toHaveAttribute('open', '');

    // Load a preset 2-food list (300 g white rice + 20 g lentils: below 100% score, limiting Lys).
    const presetJson = JSON.stringify({
      schema: 'amino-acid-lab-day-v1',
      settings: {
        bodyWeight: 70,
        bodyWeightUnit: 'kg',
        ageGroup: '>18y',
        patternKey: 'fao2013.adult3plus',
      },
      dayList: [
        { fdcId: 168878, amount: 300, unit: 'g', portionIndex: null },
        { fdcId: 172421, amount: 20, unit: 'g', portionIndex: null },
      ],
    });
    await page.evaluate((text) => window.AminoAcidLabPage.importDayJson(text), presetJson);
    await expect(page.locator('.day-entry')).toHaveCount(2);

    const snapshotBefore = await page.evaluate(() => window.AminoAcidLabPage.getState().dayList);

    // Open the combiner fold and verify scope wording and default bounds statement.
    await fold.locator('> summary').click();
    await expect(fold).toHaveAttribute('open', '');
    await expect(page.locator('#combinerScopeNote')).toContainText('Complementary proteins do not need to be eaten in the same meal');
    await expect(page.locator('#combinerScopeNote')).toContainText('whole day');
    await expect(page.locator('#combinerBoundsNote')).toContainText('0 g minimum');

    // On desktop width, the suggestions pane renders beside (to the right of) the bounds pane.
    await page.setViewportSize({ width: 1280, height: 900 });
    const layoutBoxes = await page.evaluate(() => {
      const left = document.querySelector('.combiner-bounds-pane').getBoundingClientRect();
      const right = document.querySelector('.combiner-results-pane').getBoundingClientRect();
      return { leftRight: left.right, rightLeft: right.left, topDiff: Math.abs(left.top - right.top) };
    });
    expect(layoutBoxes.rightLeft).toBeGreaterThanOrEqual(layoutBoxes.leftRight - 1);
    expect(layoutBoxes.topDiff).toBeLessThan(10);

    // Mode 1: Best score at fixed protein.
    await page.selectOption('#combinerModeSelect', 'bestScore');
    await page.click('#runCombinerBtn');
    await expect(page.locator('#combinerResultsContent .combiner-table tbody tr')).toHaveCount(2);
    await expect(page.locator('#combinerResultsContent')).toContainText('Fixed protein:');
    await expect(page.locator('#copySuggestionBtn')).toBeVisible();
    expect(await page.evaluate(() => window.AminoAcidLabPage.getState().dayList)).toEqual(snapshotBefore);
    await expect(page.locator('.day-entry[data-fdc-id="168878"] input[data-role="amount"]')).toHaveValue('300');
    await expect(page.locator('.day-entry[data-fdc-id="172421"] input[data-role="amount"]')).toHaveValue('20');

    // Mode 2: Meet daily requirements with least energy.
    await page.selectOption('#combinerModeSelect', 'leastEnergy');
    await page.click('#runCombinerBtn');
    await expect(page.locator('#combinerResultsContent .combiner-table tbody tr')).toHaveCount(2);
    await expect(page.locator('#combinerResultsContent')).toContainText('Minimum energy:');
    await expect(page.locator('#copySuggestionBtn')).toBeVisible();
    expect(await page.evaluate(() => window.AminoAcidLabPage.getState().dayList)).toEqual(snapshotBefore);

    // Mode 3: Fix the limiting amino acid (one food).
    await page.selectOption('#combinerModeSelect', 'fixLimiting');
    await page.click('#runCombinerBtn');
    const rankedRows = page.locator('#combinerResultsContent .combiner-table tbody tr');
    await expect(rankedRows).toHaveCount(2);
    await expect(rankedRows.nth(0)).toHaveAttribute('data-fdc-id', '172421');
    await expect(rankedRows.nth(0)).toHaveAttribute('data-can-fix', 'true');
    await expect(rankedRows.nth(1)).toHaveAttribute('data-fdc-id', '168878');
    await expect(rankedRows.nth(1)).toHaveAttribute('data-can-fix', 'false');
    await expect(rankedRows.nth(1)).toContainText('lysine');
    // Still completely unchanged before pressing Copy.
    expect(await page.evaluate(() => window.AminoAcidLabPage.getState().dayList)).toEqual(snapshotBefore);

    // Press Copy on Mode 3: only lentils updates; rice stays at 300 g; score reaches >= 100%.
    await page.click('#copySuggestionBtn');
    const afterMode3Copy = await page.evaluate(() => window.AminoAcidLabPage.getState().dayList);
    expect(afterMode3Copy[0].amount).toBe(300);
    expect(afterMode3Copy[1].amount).toBeGreaterThan(48);
    expect(afterMode3Copy[1].amount).toBeLessThan(50);
    await expect(page.locator('.summary-card[data-card="score"] .summary-card-sub')).toContainText('No limiting amino acid');

    // Lock rice at 300 g, run Mode 2, press Copy, verify rice stays 300 g and all requirements are Met.
    await page.locator('.combiner-bound-row[data-fdc-id="168878"] input[data-role="lock"]').check();
    await page.selectOption('#combinerModeSelect', 'leastEnergy');
    await page.click('#runCombinerBtn');
    await expect(page.locator('#copySuggestionBtn')).toBeEnabled();
    await page.click('#copySuggestionBtn');

    const afterMode2Copy = await page.evaluate(() => window.AminoAcidLabPage.getState().dayList);
    expect(afterMode2Copy[0].amount).toBe(300);
    expect(afterMode2Copy[1].amount).toBeGreaterThan(200);
    const reqStatuses = await page.locator('#requirementsTable tbody .req-status-cell').allInnerTexts();
    expect(reqStatuses).toHaveLength(9);
    for (const s of reqStatuses) {
      expect(s).toBe('Met');
    }

    expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(diagnostics.consoleErrors).toEqual([]);
    expect(diagnostics.failedRequests).toEqual([]);
  });
});
