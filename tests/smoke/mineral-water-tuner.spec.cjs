// Mineral Water Tuner (tools/mineral-water-tuner.html): the engine against
// PHREEQC 3.9.0 goldens through window.MineralWater, then the page.
// Strict CSP, so waits use expect.poll. Reference values are PHREEQC's or
// worked out here from atomic weights, not taken from the engine.

const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, readDownloadText } = require('./helpers.cjs');

const PAGE = '/tools/mineral-water-tuner.html';
const AW = { H: 1.008, C: 12.011, O: 15.999, Na: 22.98977, Mg: 24.305, S: 32.06, Cl: 35.45, K: 39.0983, Ca: 40.078 };

async function openTool(page) {
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => Boolean(window.MineralWater))).toBe(true);
}

test.describe('engine against PHREEQC', () => {
  test('every golden case: pH, ionic strength, alkalinity, species and saturation', async ({ page, request }) => {
    await openTool(page);
    const goldens = await (await request.get('/data/mineral_water_tuner/goldens.json')).json();
    expect(goldens.cases.length).toBeGreaterThanOrEqual(40);
    const pinned = await page.evaluate(() => ({ rel: window.MineralWater.Thermo.PHREEQC_RELEASE, sha: window.MineralWater.Thermo.PHREEQC_DAT_SHA256 }));
    expect(goldens.phreeqcRelease).toBe(pinned.rel);
    expect(goldens.phreeqcDatSha256).toBe(pinned.sha);
    const results = await page.evaluate((cases) => cases.map((c) => {
      const r = window.MineralWater.Engine.speciate(c.totals, { tempC: c.tempC, co2: c.mode === 'open' ? { logP: c.logP } : null });
      return { pH: r.pH, mu: r.ionicStrength, alk: r.alkalinity, si: r.saturationIndex, m: r.molality, residual: r.residual };
    }), goldens.cases);
    goldens.cases.forEach((c, i) => {
      const r = results[i];
      const p = c.phreeqc;
      expect(Math.abs(r.pH - p.pH), `${c.id} pH`).toBeLessThan(2e-4);
      expect(Math.abs(r.mu - p.mu) / p.mu, `${c.id} ionic strength`).toBeLessThan(5e-4);
      if (Math.abs(p.alk) > 1e-6) expect(Math.abs(r.alk - p.alk) / Math.abs(p.alk), `${c.id} alkalinity`).toBeLessThan(5e-3);
      for (const [name, v] of Object.entries(p.species)) {
        if (v > 1e-7) expect(Math.abs((r.m[name] ?? 0) - v) / v, `${c.id} ${name}`).toBeLessThan(2e-3);
      }
      for (const [name, v] of Object.entries(p.si)) {
        if (v !== null && name in r.si && r.si[name] !== null) expect(Math.abs(r.si[name] - v), `${c.id} SI ${name}`).toBeLessThan(0.01);
      }
      expect(r.residual).toBeLessThan(1e-9);
    });
  });

  test('the bicarbonate plateau and acid cancellation, as PHREEQC found them', async ({ request }) => {
    const g = await (await request.get('/data/mineral_water_tuner/goldens.json')).json();
    const pH = (id) => g.cases.find((c) => c.id === id).phreeqc.pH;
    expect(Math.abs(pH('nahco3-50-sealed-25') - pH('nahco3-500-sealed-25'))).toBeLessThan(0.02);
    expect(pH('nahco3-500-open-25') - pH('nahco3-50-open-25')).toBeGreaterThan(0.9);
    expect(Math.abs(pH('citric-25-nahco3-84-open-25') - pH('nahco3-50-open-25'))).toBeLessThan(0.05);
    expect(pH('seltzer-3-sealed-25')).toBeGreaterThan(3.5);
    expect(pH('seltzer-3-sealed-25')).toBeLessThan(3.7);
  });
});

test.describe('recipe arithmetic', () => {
  test.beforeEach(async ({ page }) => { await openTool(page); });

  test('formula weights and mass fractions from atomic weights', async ({ page }) => {
    const fw = await page.evaluate(() => Object.fromEntries(window.MineralWater.Catalog.INGREDIENTS.map((i) => [i.id, i.fw])));
    const w = (counts) => Object.entries(counts).reduce((s, [el, n]) => s + AW[el] * n, 0);
    expect(fw.nahco3).toBeCloseTo(w({ Na: 1, H: 1, C: 1, O: 3 }), 9);
    expect(fw.mgso4).toBeCloseTo(w({ Mg: 1, S: 1, O: 11, H: 14 }), 9);
    expect(fw.cagluc).toBeCloseTo(w({ Ca: 1, C: 12, H: 24, O: 15 }), 9);
    expect(fw.kcit).toBeCloseTo(w({ K: 3, C: 6, H: 7, O: 8 }), 9);
    expect(AW.Na / fw.nahco3).toBeCloseTo(0.2737, 4);
    expect(AW.K / fw.khco3).toBeCloseTo(0.3905, 4);
  });

  test('50 mg/L baking soda: 13.68 mg/L sodium and 29.8 mg/L alkalinity as CaCO3', async ({ page }) => {
    const out = await page.evaluate(() => {
      const res = window.MineralWater.Recipe.evaluate({ liters: 1, tempC: 25, start: { kind: 'pure' }, items: [{ id: 'nahco3', grams: 0.05 }] });
      return { na: res.mgL.Na, alk: res.alkalinityCaCO3.open, sealed: res.sealed.pH, molal: res.totals.Na };
    });
    // Per kg of water: 1 L of pure water at 25 C weighs 0.997047 kg (Wagner and Pruss).
    expect(out.molal / (0.05 / 84.00687 / 0.997047)).toBeCloseTo(1, 4);
    // 50 mg x 22.98977 / 84.007, scaled by water density at 25 C (0.99705).
    expect(out.na).toBeCloseTo(50 * 22.98977 / 84.00687, 2);
    expect(out.alk).toBeCloseTo(29.8, 0);
    expect(out.sealed).toBeCloseTo(8.25, 1);
  });

  test('dose for a target pH round trips, and the sealed bicarbonate ceiling is reported', async ({ page }) => {
    const out = await page.evaluate(() => {
      const R = window.MineralWater.Recipe;
      const base = { liters: 2, tempC: 20, start: { kind: 'pure' }, items: [] };
      const up = R.doseForPH(base, 'nahco3', 8.0, 'open');
      const check = R.evaluate({ ...base, items: [{ id: 'nahco3', grams: up.grams }] }).open.pH;
      const ceiling = R.doseForPH(base, 'nahco3', 9.0, 'sealed');
      const down = R.doseForPH({ ...base, items: [{ id: 'nahco3', grams: 0.4 }] }, 'citric', 6.5, 'sealed');
      return { up, check, ceiling, down };
    });
    expect(out.up.status).toBe('ok');
    expect(out.check).toBeCloseTo(8.0, 4);
    expect(out.ceiling.status).toBe('unreachable');
    expect(out.ceiling.limitPH).toBeLessThan(8.5);
    expect(out.down.status).toBe('ok');
    expect(out.down.reachedPH).toBeCloseTo(6.5, 4);
  });

  test('profile match recovers a recipe it can reproduce exactly', async ({ page }) => {
    const out = await page.evaluate(() => {
      const R = window.MineralWater.Recipe;
      const base = { liters: 1, tempC: 25, start: { kind: 'pure' }, items: [] };
      const made = [{ id: 'cacl2', grams: 0.08 }, { id: 'mgso4', grams: 0.12 }, { id: 'nahco3', grams: 0.07 }];
      const r = R.evaluate({ ...base, items: made });
      const target = { mgL: r.mgL, alkCaCO3: r.alkalinityCaCO3.open };
      return R.matchProfile(base, target, ['cacl2', 'mgso4', 'nahco3', 'kcl']).items;
    });
    const g = Object.fromEntries(out.map((x) => [x.id, x.grams]));
    expect(g.cacl2).toBeCloseTo(0.08, 3);
    expect(g.mgso4).toBeCloseTo(0.12, 3);
    expect(g.nahco3).toBeCloseTo(0.07, 3);
    expect(g.kcl).toBeLessThan(1e-4);
  });

  test('profile match uses alkalinity to choose bicarbonate over citrate', async ({ page }) => {
    const out = await page.evaluate(() => {
      const R = window.MineralWater.Recipe;
      const base = { liters: 1, tempC: 25, start: { kind: 'pure' }, items: [] };
      const r = R.evaluate({ ...base, items: [{ id: 'khco3', grams: 0.1 }] });
      return R.matchProfile(base, { mgL: r.mgL, alkCaCO3: r.alkalinityCaCO3.open }, ['kcit', 'khco3']).items;
    });
    const g = Object.fromEntries(out.map((x) => [x.id, x.grams]));
    expect(g.khco3).toBeCloseTo(0.1, 3);
    expect(g.kcit).toBeLessThan(1e-4);
  });

  test('tap report: carbon from alkalinity and pH, imbalance closed and reported', async ({ page }) => {
    const out = await page.evaluate(() => window.MineralWater.Recipe.startingTotals(
      { kind: 'tap', mgL: { Ca: 40, Mg: 10, Na: 20, K: 2, Cl: 30, SO4: 20 }, alkCaCO3: 120, pH: 7.8 }, 25));
    expect(out.adjust).not.toBeNull();
    expect(out.totals.C).toBeGreaterThan(120 / 1000 / 50.04 * 0.98);
    const r = await page.evaluate((t) => window.MineralWater.Engine.speciate(t, { tempC: 25 }).pH, out.totals);
    expect(r).toBeGreaterThan(7.6);
    expect(r).toBeLessThan(8.0);
  });

  test('concentrate checks solubility and keeps calcium apart from bicarbonate', async ({ page }) => {
    const out = await page.evaluate(() => {
      const R = window.MineralWater.Recipe;
      return {
        tooMuch: R.concentrate([{ id: 'nahco3', grams: 1 }], 1, 100, 1),
        mixed: R.concentrate([{ id: 'nahco3', grams: 0.05 }, { id: 'cacl2', grams: 0.05 }], 1, 500, 5),
      };
    });
    // 100 mL bottle, 1 mL per liter: 100 g of baking soda against a 9.57 g limit.
    expect(out.tooMuch.rows[0].grams).toBeCloseTo(100, 6);
    expect(out.tooMuch.rows[0].limitGrams).toBeCloseTo(9.57, 2);
    expect(out.tooMuch.allDissolve).toBe(false);
    expect(out.mixed.calciumWithCarbonate).toBe(true);
    // Epsom salt: 33.5 g anhydrous MgSO4 per 100 g water is 33.5 x 246.47 / 120.37 g of heptahydrate.
    const epsom = await page.evaluate(() => window.MineralWater.Recipe.concentrate([{ id: 'mgso4', grams: 1 }], 1, 100, 1).rows[0]);
    expect(epsom.limitGrams).toBeCloseTo(33.5 * 246.466 / 120.363, 0);
  });

  test('daily load and limits', async ({ page }) => {
    const out = await page.evaluate(() => {
      const R = window.MineralWater.Recipe;
      const r = R.evaluate({ liters: 1, tempC: 25, start: { kind: 'pure' }, items: [{ id: 'mgso4', grams: 2 }, { id: 'kcl', grams: 1 }] });
      return R.dailyLoad(r, 2);
    });
    const mg = out.rows.find((x) => x.ion === 'Mg');
    expect(mg.addedMg).toBeGreaterThan(350);
    expect(mg.overUl).toBe(true);
    expect(out.potassiumOverOtc).toBe(true);
  });

  test('taste levels apply to the salt they were measured for', async ({ page }) => {
    const out = await page.evaluate(() => {
      const R = window.MineralWater.Recipe;
      const f = (items) => R.tasteFlags(R.evaluate({ liters: 1, tempC: 20, start: { kind: 'pure' }, items }))
        .map((x) => `${x.ion}/${x.salt || ''}`);
      return {
        bicarb: f([{ id: 'nahco3', grams: 0.084 }]),
        sodaAsh: f([{ id: 'na2co3', grams: 0.06 }]),
        kcl: f([{ id: 'kcl', grams: 0.2 }]),
        khco3: f([{ id: 'khco3', grams: 0.2 }]),
      };
    });
    // 23 mg/L sodium from baking soda is far under its 420 mg/L level.
    expect(out.bicarb).toEqual([]);
    expect(out.sodaAsh).toContain('Na/na2co3');
    // 0.2 g KCl is 104.9 mg/L K, past Schiffman's 2.42 mM (94.6 mg/L K).
    expect(out.kcl).toContain('K/kcl');
    // No measured level for potassium bicarbonate, so no potassium flag.
    expect(out.khco3.some((x) => x.startsWith('K/'))).toBe(false);
  });

  test('generic profiles name no brand and are charge balanced', async ({ page }) => {
    const profiles = await page.evaluate(() => window.MineralWater.PROFILES);
    const brands = /evian|fiji|mountain|valley|gerolsteiner|pellegrino|perrier|topo|voss|panna/i;
    for (const p of profiles) {
      expect(JSON.stringify(p)).not.toMatch(brands);
      const eq = { Ca: 20.039, Mg: 12.1525, Na: 22.98977, K: 39.0983, Cl: 35.45, SO4: 48.0313 };
      const plus = ['Ca', 'Mg', 'Na', 'K'].reduce((s, k) => s + p.mgL[k] / eq[k], 0);
      const minus = ['Cl', 'SO4'].reduce((s, k) => s + p.mgL[k] / eq[k], 0) + p.alkCaCO3 / 50.04345;
      expect(Math.abs(plus - minus) / plus).toBeLessThan(0.01);
    }
  });
});

test.describe('page', () => {
  test('loads cleanly and shows the default baking soda water', async ({ page, baseURL }) => {
    await expectPageToLoadCleanly(page, baseURL, PAGE);
    await expect(page.locator('#result .ph-card')).toHaveCount(2);
    await expect(page.locator('#result .ph-card .value').first()).toHaveText(/^8\.\d+$/);
    await expect(page.locator('#result')).toContainText('Sodium');
  });

  test('examples, rows and the carbonated labels', async ({ page }) => {
    await openTool(page);
    await page.click('[data-example="coffee"]');
    await expect(page.locator('#itemList fieldset')).toHaveCount(3);
    await page.click('[data-example="sparkling"]');
    await expect(page.locator('#result')).toContainText('carbonated and sealed');
    await page.click('#addItem');
    await expect(page.locator('#itemList fieldset')).toHaveCount(4);
    await page.locator('#itemList [data-remove="3"]').click();
    await expect(page.locator('#itemList fieldset')).toHaveCount(3);
  });

  test('potassium warning, tap fields and a weigh-only salt', async ({ page }) => {
    await openTool(page);
    await page.click('[data-example="electrolyte"]');
    await expect(page.locator('#result')).toContainText('hyperkalemia');
    await page.selectOption('#startKind', 'tap');
    await expect(page.locator('#tapFields')).toBeVisible();
    const unitOptions = await page.locator('#unit1 option').allTextContents();
    expect(unitOptions.some((t) => t.includes('tsp'))).toBe(false);
  });

  test('target pH adds a row; the PHREEQC file holds the recipe', async ({ page }) => {
    await openTool(page);
    await page.fill('#phTarget', '8.5');
    await expect(page.locator('#phResult')).toContainText('mg');
    await page.locator('#phResult button').click();
    await expect(page.locator('#itemList fieldset')).toHaveCount(2);
    await page.locator('#workings > summary').click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#workingsBody button', { hasText: 'sealed' }).click(),
    ]);
    const text = await readDownloadText(download);
    expect(text).toContain('SOLUTION 1');
    expect(text).toMatch(/\n {4}Na \d/);
    expect(text).toContain('PHREEQC 3.9.0-17591');
  });

  test('profile match and concentrate render', async ({ page }) => {
    await openTool(page);
    await page.selectOption('#profileSelect', 'calcium-spring');
    await expect(page.locator('#matchResult')).toContainText('mg');
    await expect(page.locator('#concResult')).toContainText('Label it');
  });

  test('disclaimer link and 375 px width', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openTool(page);
    await expect(page.locator('#resultHeading').locator('xpath=ancestor::section').locator('p.disclaimer a')).toHaveAttribute('href', '#scopeDisclaimer');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
