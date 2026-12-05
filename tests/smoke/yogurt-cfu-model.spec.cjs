// Yogurt CFU estimator: the model. Written against the November 2026 audit in
// docs/yogurt_cfu_estimator_fixes.md, so each describe below names the finding
// it holds closed. The disclaimer tests live in yogurt-cfu-estimator.spec.cjs.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly } = require('./helpers.cjs');

const PAGE = '/tools/yogurt-cfu-estimator.html';

// The engine is on window.YogurtEstimator. There is no CSP on this page, so a
// function can be passed to evaluate directly.
async function openModel(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect
    .poll(() => page.evaluate(() => typeof window.YogurtEstimator?.runYogurtEstimate), { timeout: 10000 })
    .toBe('function');
}

function run(page, overrides) {
  return page.evaluate((over) => {
    const api = window.YogurtEstimator;
    const estimate = api.runYogurtEstimate({ ...api.DEFAULT_EXAMPLE, ...over });
    return {
      finalPh: estimate.finalPh,
      finalTotal: estimate.finalTotal,
      finalTotalLog10: estimate.finalTotalLog10,
      initialTotal: estimate.initialTotal,
      initialTotalLog10: estimate.initialTotalLog10,
      timeToPh46Hr: estimate.timeToPh46Hr,
      timeToPh46BandHr: estimate.timeToPh46BandHr,
      temperatureSupport: estimate.temperatureSupport,
      incubationHours: estimate.incubationHours,
      requestedIncubationHours: estimate.requestedIncubationHours,
      seriesLength: estimate.series.length,
      seriesTimes: estimate.series.map((point) => point.timeHr),
      lastHeadroomPct: estimate.series.at(-1)?.substrateRemainingPct ?? null,
      storageLogDelta: estimate.storageLogDelta,
      species: estimate.speciesResults.map((item) => ({
        key: item.key,
        initialCfuPerG: item.initialCfuPerG,
        finalCfuPerG: item.finalCfuPerG,
        finalLog10: Number.isFinite(item.finalLog10) ? item.finalLog10 : String(item.finalLog10)
      })),
      warnings: estimate.warnings
    };
  }, overrides || {});
}

const CFU_PER_G_TO_PER_ML = 1.03;

test.describe('the supported temperature band, audit 1.1', () => {
  // The finding the whole pass exists for: the page printed "reaches pH 4.6 in
  // 10.47 h" for milk at 4 C, the same figure as at 20 C, because every
  // temperature term was clamped. pH 4.6 is the number people read as the
  // safety line, so this was the one output that was unsafe in the direction
  // that matters.
  test('refuses every modeled figure below the band, where it used to acidify cold milk', async ({ page, baseURL }) => {
    await openModel(page, baseURL);

    for (const temperatureC of [4, 20, 25, 30, 34.9]) {
      const result = await run(page, { temperatureC, incubationHours: 12 });
      expect(result.temperatureSupport.supported, `${temperatureC} C must not be supported`).toBe(false);
      expect(result.timeToPh46Hr, `${temperatureC} C must report no time to pH 4.6`).toBeNull();
      expect(result.finalPh).toBeNull();
      expect(result.finalTotal).toBeNull();
      expect(result.seriesLength).toBe(0);
      expect(result.warnings.join(' ')).toContain('No figures are reported');
    }
  });

  test('refuses every modeled figure above the band, so no count is printed as 10 to the minus 234', async ({ page, baseURL }) => {
    await openModel(page, baseURL);

    for (const temperatureC of [47.1, 55, 60, 72] ) {
      const result = await run(page, { temperatureC, incubationHours: 12 });
      expect(result.temperatureSupport.supported).toBe(false);
      expect(result.finalTotal).toBeNull();
      expect(result.species.every((item) => item.finalCfuPerG === null)).toBe(true);
    }
  });

  test('reports figures at both edges and keeps the batch arithmetic outside', async ({ page, baseURL }) => {
    await openModel(page, baseURL);

    for (const temperatureC of [35, 42, 47]) {
      const inside = await run(page, { temperatureC, incubationHours: 12 });
      expect(inside.temperatureSupport.supported, `${temperatureC} C is an edge of the fitted band`).toBe(true);
      expect(inside.finalPh).toBeGreaterThan(3);
      expect(inside.timeToPh46Hr).toBeGreaterThan(0);
    }

    // The inoculum is mass balance, not a fit, so it survives the gate.
    const outside = await run(page, { temperatureC: 20 });
    const atTemperature = await run(page, { temperatureC: 42 });
    expect(outside.initialTotal).toBeCloseTo(atTemperature.initialTotal, 6);
  });

  test('the band is read from the species records, not written twice', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const band = await page.evaluate(() => window.YogurtEstimator.SUPPORTED_TEMPERATURE_C);
    expect(band).toEqual({ minC: 35, maxC: 47, fittedAtC: 42 });
  });
});

test.describe('the plateau belongs to the milk, audit 1.2', () => {
  // The temperature factor multiplied the growth amplitude, so the population
  // stopped a fixed fraction of the way from wherever it started to the
  // ceiling and stayed there however long it ran. A carrying capacity is a
  // property of the milk, not of the inoculum.
  test('every inoculum reaches the same plateau given enough time', async ({ page, baseURL }) => {
    await openModel(page, baseURL);

    const plateaus = [];
    for (const starterCfuTotal of ['1E4', '1E6', '1E8', '1E10']) {
      const result = await run(page, { starterMode: 'manualTotal', starterCfuTotal, incubationHours: 72, storageDays: 0 });
      plateaus.push(result.finalTotalLog10);
    }

    const spread = Math.max(...plateaus) - Math.min(...plateaus);
    expect(spread, `plateaus were ${plateaus.join(', ')} log10`).toBeLessThan(0.01);
  });

  test('a weak starter takes longer to get there rather than stopping short', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const weakAt8 = await run(page, { starterMode: 'manualTotal', starterCfuTotal: '1E4', incubationHours: 8, storageDays: 0 });
    const weakAt72 = await run(page, { starterMode: 'manualTotal', starterCfuTotal: '1E4', incubationHours: 72, storageDays: 0 });
    const strongAt8 = await run(page, { starterMode: 'manualTotal', starterCfuTotal: '1E8', incubationHours: 8, storageDays: 0 });

    // Behind at 8 hours, caught up by 72.
    expect(weakAt8.finalTotalLog10).toBeLessThan(strongAt8.finalTotalLog10 - 1);
    expect(weakAt72.finalTotalLog10).toBeCloseTo(strongAt8.finalTotalLog10, 0);
    expect(weakAt72.finalTotalLog10).toBeGreaterThan(weakAt8.finalTotalLog10 + 1);
  });
});

test.describe('the published endpoint anchors the penalty is pinned to', () => {
  // The magnitude of the plateau penalty is not independently sourced, so
  // these three published windows are what hold it. If someone retunes
  // viabilityCeilingPenaltyLogAtReference, this is what fails.
  test('42 C endpoint stays inside the Kneifel 1993 species windows and above the Dan 2023 floor', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const result = await run(page, {
      starterMode: 'manualTotal',
      starterCfuTotal: '1E8',
      splitStPercent: 50,
      splitLbPercent: 50,
      incubationHours: 8,
      temperatureC: 42,
      storageDays: 0
    });

    const st = result.species.find((item) => item.key === 'st').finalCfuPerG * CFU_PER_G_TO_PER_ML;
    const lb = result.species.find((item) => item.key === 'lb').finalCfuPerG * CFU_PER_G_TO_PER_ML;
    const total = result.finalTotal * CFU_PER_G_TO_PER_ML;

    expect(st).toBeGreaterThanOrEqual(3.5e7);
    expect(st).toBeLessThanOrEqual(1.2e9);
    expect(lb).toBeGreaterThanOrEqual(5.5e7);
    expect(lb).toBeLessThanOrEqual(6.5e8);
    expect(total).toBeGreaterThanOrEqual(5.59e7);
  });

  test('the Li 2023 direction holds: more cells at 37 C, faster acid at 42 C', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const shared = {
      starterMode: 'manualTotal',
      starterCfuTotal: '1E8',
      splitStPercent: 66.7,
      splitLbPercent: 33.3,
      incubationHours: 8,
      storageDays: 0
    };
    const at37 = await run(page, { ...shared, temperatureC: 37 });
    const at42 = await run(page, { ...shared, temperatureC: 42 });

    expect(at37.finalTotal).toBeGreaterThan(at42.finalTotal);
    expect(at42.timeToPh46Hr).toBeLessThan(at37.timeToPh46Hr);
  });
});

test.describe('the time to pH 4.6 carries the fit error, audit 1.4', () => {
  test('is reported as a range, and says so when the slower curve misses', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const result = await run(page, { incubationHours: 8, storageDays: 0 });
    const band = result.timeToPh46BandHr;

    expect(band.rmse).toBeCloseTo(0.28, 2);
    expect(band.early).toBeLessThan(result.timeToPh46Hr);
    expect(band.likely).toBeCloseTo(result.timeToPh46Hr, 6);
    // The default batch prints 5.68 h, but the curve shifted down by the RMSE
    // does not reach 4.6 inside the 8 h entered. That was the audit's point.
    expect(band.late).toBeNull();

    const longer = await run(page, { incubationHours: 24, storageDays: 0 });
    expect(longer.timeToPh46BandHr.late).toBeGreaterThan(longer.timeToPh46Hr);
  });
});

test.describe('inputs that used to pass through quietly', () => {
  test('incubation past 72 hours is clamped and said so, audit 1.5', async ({ page, baseURL }) => {
    await openModel(page, baseURL);

    const at72 = await run(page, { incubationHours: 72 });
    expect(at72.incubationHours).toBe(72);
    expect(at72.warnings.join(' ')).not.toContain('clamped to 72');

    for (const incubationHours of [100, 200]) {
      const result = await run(page, { incubationHours });
      expect(result.incubationHours).toBe(72);
      expect(result.requestedIncubationHours).toBe(incubationHours);
      expect(result.seriesTimes.at(-1)).toBe(72);
      expect(result.warnings.join(' ')).toContain('clamped to 72 hr');
    }
  });

  test('a species entered as zero stays at zero and claims no substrate, audit 2.5', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const result = await run(page, {
      starterMode: 'manualSpecies',
      starterCfuSt: '1E8',
      starterCfuLb: '0',
      storageDays: 0
    });

    const lb = result.species.find((item) => item.key === 'lb');
    expect(lb.initialCfuPerG).toBe(0);
    // It used to read 1 CFU/g from the first step on, because log10(0) was 0.
    expect(lb.finalCfuPerG).toBe(0);
    expect(lb.finalLog10).toBe('-Infinity');
    // Its whole amplitude used to inflate the shared headroom to 79.5%.
    expect(result.lastHeadroomPct).toBeLessThan(40);
  });

  test('a large starter share warns that its acid is unmodeled, audit 2.3', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const normal = await run(page, {});
    expect(normal.warnings.join(' ')).not.toContain('% of the batch by mass');

    const heavy = await run(page, { starterAmount: 32, starterUnit: 'oz_wt' });
    const text = heavy.warnings.join(' ');
    expect(text).toContain('% of the batch by mass');
    expect(text).toContain('fresh-milk value');
  });

  test('an unknown unit throws instead of silently meaning fluid ounces', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const errors = await page.evaluate(() => {
      const api = window.YogurtEstimator;
      const attempt = (over) => {
        try {
          api.runYogurtEstimate({ ...api.DEFAULT_EXAMPLE, ...over });
          return null;
        } catch (error) {
          return error.message;
        }
      };
      return {
        milk: attempt({ milkUnit: 'bogus' }),
        starter: attempt({ starterUnit: 'bogus' })
      };
    });

    expect(errors.milk).toContain('Unknown milk unit');
    expect(errors.starter).toContain('Unknown starter unit');
  });

  test('the series is built from the duration entered, not padded to four steps', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const halfHour = await run(page, { incubationHours: 0.5 });
    // It used to give 0, 0.25, 0.5, 0.5, 0.5.
    expect(halfHour.seriesTimes).toEqual([0, 0.25, 0.5]);

    const zero = await run(page, { incubationHours: 0 });
    expect(zero.seriesTimes).toEqual([0]);
  });

  test('refrigerated storage never adds cells', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    // A 2 hour incubation then 14 days cold used to gain 0.02 log.
    for (const incubationHours of [2, 4, 8]) {
      const result = await run(page, { incubationHours, storageDays: 14 });
      expect(result.storageLogDelta, `${incubationHours} hr then 14 d`).toBeLessThanOrEqual(0);
    }
  });
});

test.describe('the uncertainty band, audit 2.6', () => {
  test('does not collapse when a starter field is left blank', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const bands = await page.evaluate(() => {
      const api = window.YogurtEstimator;
      const build = (starterCfuTotal) => {
        const band = api.buildUncertaintyBands({ ...api.DEFAULT_EXAMPLE, starterCfuTotal, storageDays: 0 });
        return { initial: band.initialTotal, final: band.finalTotal };
      };
      return { filled: build('1E8'), blank: build('') };
    });

    // The blank field falls back to the preset inside the model, so the band
    // must be the same as the filled one. It used to be a single point,
    // because the scenarios were scaling the empty string.
    expect(bands.blank.initial.low).toBeCloseTo(bands.filled.initial.low, 6);
    expect(bands.blank.initial.high).toBeCloseTo(bands.filled.initial.high, 6);
    expect(bands.blank.initial.high / bands.blank.initial.low).toBeGreaterThan(3);
    expect(bands.blank.final.high).toBeGreaterThan(bands.blank.final.low * 1.5);
  });
});

test.describe('the page', () => {
  test('shows the gate notice instead of figures outside the band', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const notice = page.locator('#temperatureGateNotice');
    await expect(notice).toBeHidden();

    await page.fill('#temperatureC', '20');
    await page.dispatchEvent('#temperatureC', 'change');

    await expect(notice).toBeVisible();
    await expect(notice).toContainText('No figures are reported');
    await expect(notice).toContainText('35 and 47 C');
    await expect(page.locator('#finalPhValue')).toHaveText('--');
    await expect(page.locator('#finalTotalValue')).toHaveText('--');
    await expect(page.locator('#finalPhMeta')).toHaveText('--');
    // The inoculum is arithmetic and stays.
    await expect(page.locator('#initialTotalValue')).toContainText('CFU/g');

    await page.fill('#temperatureC', '42');
    await page.dispatchEvent('#temperatureC', 'change');
    await expect(notice).toBeHidden();
    await expect(page.locator('#finalPhValue')).not.toHaveText('--');
  });

  test('reports the time to pH 4.6 as a range beside the final pH', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const meta = page.locator('#finalPhMeta');
    await expect(meta).toContainText('Reached pH 4.6');
    await expect(meta).toContainText('may not reach 4.6 in the time entered');
  });

  test('says the acidification curve is not produced by the modeled population, audit 1.3', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const panel = page.locator('details.driver-panel', { hasText: 'pH / Acidification Proxy' }).first();
    await panel.evaluate((el) => { el.open = true; });

    await expect(panel).toContainText('not produced by the modeled population');
    await expect(panel).toContainText('Growth responds to pH, but pH does not respond to growth');
    await expect(panel).toContainText('24 minutes');
  });

  test('names the headroom trace for what it is, audit 2.1', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const panel = page.locator('details.driver-panel', { hasText: 'Growth Headroom / Driver Proxy' }).first();
    await panel.evaluate((el) => { el.open = true; });

    await expect(panel).toContainText('unused growth headroom');
    await expect(panel).toContainText('not a quantity of lactose');
    // The honest statement of what these layers cannot do.
    await expect(panel).toContainText('never where the plateau is');
  });

  test('states the supported band beside the temperature input', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    await expect(page.locator('#temperatureC')).toHaveAttribute('min', '35');
    await expect(page.locator('#temperatureC')).toHaveAttribute('max', '47');
    await expect(page.locator('section.control-panel')).toContainText('35 and 47 °C');
    await expect(page.locator('section.control-panel')).toContainText('clamped to 72 hr');
  });

  test('the temperature band gate is a literature check on the page', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const row = page.locator('#literatureChecksBody tr', { hasText: 'Supported temperature band gate' });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Band enforced');
  });
});
