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
      seriesTotals: estimate.series.map((point) => point.totalCfuPerG),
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
      // Acidification is driven by the population, so the band edges ferment
      // more slowly than 42 C and need not reach 4.6 inside 12 hr. What the
      // gate promises is that figures are reported at all.
      expect(inside.finalPh).toBeLessThan(6.4);
      expect(inside.finalTotal).toBeGreaterThan(inside.initialTotal);
      expect(inside.seriesLength).toBeGreaterThan(0);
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
      incubationHours: 24,
      storageDays: 0
    };
    const at37 = await run(page, { ...shared, temperatureC: 37 });
    const at42 = await run(page, { ...shared, temperatureC: 42 });

    // 42 C acidifies faster.
    expect(at42.timeToPh46Hr).toBeLessThan(at37.timeToPh46Hr);
    // And 37 C finishes with more cells, read at each batch's own end of
    // fermentation, which is what Li measured. Comparing at a fixed hour
    // compares a finished batch with an unfinished one.
    const countAtOwnEnd = (result) => {
      const end = result.seriesTimes.findIndex((timeHr) => timeHr >= result.timeToPh46Hr);
      return result.seriesTotals[end < 0 ? result.seriesTotals.length - 1 : end];
    };
    expect(countAtOwnEnd(at37)).toBeGreaterThan(countAtOwnEnd(at42));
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

test.describe('acidification is driven by the population, audit 1.3', () => {
  // The finding this closes: the pH curve was a published backbone with a
  // small inoculum correction, so across eight orders of magnitude of starter
  // strength the time to pH 4.6 moved 24 minutes. Acid is now produced by the
  // modeled cells (Luedeking-Piret) and pH comes from that acid through milk's
  // buffering curve.
  test('the time to pH 4.6 spans hours across the starter range, not minutes', async ({ page, baseURL }) => {
    await openModel(page, baseURL);

    const times = [];
    for (const starterCfuTotal of ['1E4', '1E6', '1E8', '1E10']) {
      const result = await run(page, {
        starterMode: 'manualTotal', starterCfuTotal, incubationHours: 48, storageDays: 0
      });
      expect(result.timeToPh46Hr, `${starterCfuTotal} never reached pH 4.6`).toBeGreaterThan(0);
      times.push(result.timeToPh46Hr);
    }

    // Strictly faster with more starter, and a span of many hours.
    for (let index = 1; index < times.length; index += 1) {
      expect(times[index], `times were ${times.join(', ')}`).toBeLessThan(times[index - 1]);
    }
    expect(times[0] - times[times.length - 1]).toBeGreaterThan(8);
  });

  test('reproduces the Linares 2016 curve at that study stated inoculum', async ({ page, baseURL }) => {
    await openModel(page, baseURL);

    // Linares inoculated 1e6 cells of each at 1:1 in milk at pH 6.5625. These
    // are the digitized points from yogurt-fit-data.js. This is the strongest
    // external check on the acid model: nothing here was tuned per point.
    const perG = 1e6 / 1.03;
    const batchMassG = 1000 + 1;
    const observed = [
      [2.031603, 6.366307], [2.995486, 6.089329], [3.990971, 5.380096],
      [5.018059, 4.960432], [5.966141, 4.649880], [6.945825, 4.498801],
      [7.988715, 4.406475], [8.984200, 4.322542]
    ];

    const predicted = await page.evaluate((args) => {
      const api = window.YogurtEstimator;
      const estimate = api.runYogurtEstimate({
        ...api.DEFAULT_EXAMPLE,
        milkAmount: 1000, milkUnit: 'g',
        starterAmount: 1, starterUnit: 'g',
        starterMode: 'manualSpecies',
        starterCfuSt: String(args.perG * args.batchMassG),
        starterCfuLb: String(args.perG * args.batchMassG),
        milkInitialPh: 6.5625,
        temperatureC: 42, substrateMode: 'standardMilk',
        incubationHours: 12, storageDays: 0
      });
      return args.times.map((timeHr) => {
        const point = estimate.series.find((item) => item.timeHr >= timeHr) ?? estimate.series.at(-1);
        return point.modeledPh;
      });
    }, { perG, batchMassG, times: observed.map(([timeHr]) => timeHr) });

    let worst = 0;
    observed.forEach(([timeHr, ph], index) => {
      const error = Math.abs(predicted[index] - ph);
      worst = Math.max(worst, error);
      expect(error, `${timeHr} hr: model ${predicted[index].toFixed(3)} vs measured ${ph.toFixed(3)}`).toBeLessThan(0.2);
    });
    expect(worst).toBeLessThan(0.2);
  });

  test('settles near the measured terminal pH instead of walking to the floor', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const long = await run(page, { incubationHours: 72, storageDays: 0 });
    // Linares measured 3.74 at 72 hr and 3.80 at 48 hr; the model must land in
    // that neighborhood, not at the bottom of the pH scale.
    expect(long.finalPh).toBeGreaterThan(3.55);
    expect(long.finalPh).toBeLessThan(4.1);
  });

  test('no cells means no acid', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const none = await run(page, {
      starterMode: 'manualSpecies', starterCfuSt: '0', starterCfuLb: '0',
      incubationHours: 24, storageDays: 0
    });
    expect(none.finalTotal).toBe(0);
    expect(none.finalPh).toBeCloseTo(none.series ? 6.65 : 6.65, 2);
    expect(none.timeToPh46Hr).toBeNull();
  });

  test('the starting milk pH moves the curve it starts from', async ({ page, baseURL }) => {
    await openModel(page, baseURL);

    // Milk runs about 6.5 to 6.8 and the published curves start anywhere from
    // 6.37 to 6.66, so the acid model has to begin where the milk begins.
    // A mutation that read a fixed 6.65 instead survived every other test.
    const curves = await page.evaluate(() => {
      const api = window.YogurtEstimator;
      return [6.2, 6.65].map((milkInitialPh) => {
        const estimate = api.runYogurtEstimate({
          ...api.DEFAULT_EXAMPLE, milkInitialPh, incubationHours: 12, storageDays: 0
        });
        return {
          milkInitialPh,
          initialPh: estimate.initialPh,
          at2: estimate.series.find((point) => point.timeHr >= 2).modeledPh,
          at4: estimate.series.find((point) => point.timeHr >= 4).modeledPh
        };
      });
    });

    const [low, standard] = curves;
    // The reported starting pH is the one entered.
    expect(low.initialPh).toBeCloseTo(6.2, 6);
    expect(standard.initialPh).toBeCloseTo(6.65, 6);
    // And the early curve really sits lower, by something close to the offset.
    expect(low.at2).toBeLessThan(standard.at2 - 0.3);
    expect(low.at4).toBeLessThan(standard.at4);
  });

  test('milk buffering peaks where the titration curve does, not where a fit put it', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const buffering = await page.evaluate(() => {
      const api = window.YogurtEstimator;
      const coefficients = api.ACID_FIT.buffering;
      return {
        peakPh: coefficients.peakPh,
        atPeak: api.bufferingCapacity(coefficients.peakPh, coefficients),
        at65: api.bufferingCapacity(6.5, coefficients),
        at42: api.bufferingCapacity(4.2, coefficients)
      };
    });

    // The peak position is taken from the literature and is not fitted.
    expect(buffering.peakPh).toBe(5.1);
    // Milk is markedly more buffered at the peak than at either side of it.
    expect(buffering.atPeak).toBeGreaterThan(buffering.at65 * 1.2);
    expect(buffering.atPeak).toBeGreaterThan(buffering.at42 * 1.2);
  });

  test('per-cell acidification peaks at 42 C, which is what reconciles Li both ways', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const factors = await page.evaluate(() => {
      const api = window.YogurtEstimator;
      const temperature = api.ACID_FIT.temperature;
      return [35, 37, 40, 42, 45, 47].map((temperatureC) => ({
        temperatureC,
        factor: api.acidTemperatureFactor(temperatureC, temperature)
      }));
    });

    const at42 = factors.find((item) => item.temperatureC === 42).factor;
    expect(at42).toBeCloseTo(1, 6);
    for (const item of factors) {
      if (item.temperatureC !== 42) expect(item.factor).toBeLessThan(at42);
    }
    // Steep enough that 37 C acidifies more slowly despite holding more cells.
    expect(factors.find((item) => item.temperatureC === 37).factor).toBeLessThan(0.75);
  });

  test('acid production stops at the floor rather than slowing for ever', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const inhibition = await page.evaluate(() => {
      const api = window.YogurtEstimator;
      const coefficients = api.ACID_FIT.inhibition;
      return {
        floorPh: coefficients.floorPh,
        atFloor: api.acidInhibition(coefficients.floorPh, coefficients),
        belowFloor: api.acidInhibition(coefficients.floorPh - 0.2, coefficients),
        aboveSoftStart: api.acidInhibition(coefficients.softStartPh + 0.5, coefficients)
      };
    });

    expect(inhibition.atFloor).toBe(0);
    expect(inhibition.belowFloor).toBe(0);
    expect(inhibition.aboveSoftStart).toBe(1);
  });

  test('the fitted constants on disk are the ones the script produces', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const fit = await page.evaluate(() => window.YogurtEstimator.ACID_FIT.fit);
    // Guards against someone editing the generated file by hand: the pooled
    // residual and its point count are what the fit script reported.
    expect(fit.rmse).toBeLessThan(0.25);
    expect(fit.pointCount).toBeGreaterThanOrEqual(56);
    expect(fit.datasetCount).toBeGreaterThanOrEqual(3);
    // Every calibration dataset records whether its inoculum was stated.
    for (const row of fit.perDataset) {
      expect(typeof row.inoculumStated).toBe('boolean');
      expect(row.rmse).toBeLessThan(0.6);
    }
  });
});

test.describe('content security policy', () => {
  test('the page runs under a strict policy with no violations', async ({ page, baseURL }) => {
    const violations = [];
    page.on('console', (message) => {
      const text = message.text();
      if (/content security policy|refused to (apply|load|execute)/i.test(text)) violations.push(text);
    });

    await openModel(page, baseURL);
    // Exercise the paths that write markup, including the species chips whose
    // colors used to be inline style attributes.
    await page.fill('#temperatureC', '37');
    await page.dispatchEvent('#temperatureC', 'change');
    await page.fill('#temperatureC', '42');
    await page.dispatchEvent('#temperatureC', 'change');
    await page.fill('#storageDays', '14');
    await page.dispatchEvent('#storageDays', 'change');
    await expect.poll(() => page.locator('#speciesTableBody tr').count()).toBeGreaterThan(0);

    expect(violations, violations.join(' | ')).toHaveLength(0);
  });

  test('the policy allows no inline script or style', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const policy = await page.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content');
    expect(policy).toContain("script-src 'self'");
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain('unsafe-eval');

    // And the page carries nothing that would need them.
    const inline = await page.evaluate(() => ({
      handlers: document.querySelectorAll('[onclick],[oninput],[onchange],[onsubmit]').length,
      styleBlocks: document.querySelectorAll('style').length,
      styleAttributes: document.querySelectorAll('[style]').length
    }));
    expect(inline.handlers).toBe(0);
    expect(inline.styleBlocks).toBe(0);
  });

  test('the species chips still get their color', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const chips = page.locator('#speciesTableBody .species-chip');
    await expect(chips).toHaveCount(2);
    for (let index = 0; index < 2; index += 1) {
      const color = await chips.nth(index).evaluate((el) => el.style.getPropertyValue('--chip-color'));
      expect(color.trim()).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

test.describe('the published data the model is fitted to', () => {
  // December 2026 digitization audit. Three of the four source papers are open
  // access, so the digitized curves could be checked against the numbers their
  // own text states. What could be verified is pinned here; what could not is
  // recorded in js/yogurt_cfu_estimator/CLAUDE.md.
  test('the Dan curves are a 2-hour grid and are not used to claim a fermentation time', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const grids = await page.evaluate(() => {
      const datasets = window.YogurtEstimator.INCUBATION_VALIDATION_DATASETS;
      return datasets
        .filter((dataset) => dataset.id.startsWith('dan-'))
        .map((dataset) => ({
          id: dataset.id,
          times: dataset.points.map((point) => point.timeHr),
          lastPh: dataset.points[dataset.points.length - 1].ph
        }));
    });

    expect(grids).toHaveLength(5);
    for (const grid of grids) {
      // Sampled every 2 hr to 8 hr, so a time read off one is good to about
      // an hour. Dan's own Table 1 fermentation times run 0.55 to 0.97 hr
      // earlier than these curves imply for four of the five samples.
      expect(grid.times).toEqual([0, 2, 4, 6, 8]);
      // Four of the five curves end above pH 4.5 even though the paper says
      // fermentation ran until pH reached about 4.5, so reading an endpoint
      // off them means extrapolating past the data.
      expect(grid.lastPh).toBeGreaterThan(4.4);
    }
  });

  test('the Ge storage curve matches the band its abstract states', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const stored = await page.evaluate(() => {
      const dataset = window.YogurtEstimator.STORAGE_DATASETS.find((item) => item.id === 'ge-storage-19to1');
      return dataset.points.map((point) => ({ day: point.storageDay, ph: point.ph }));
    });

    // Ge et al. report the 19:1 ratio "remaining between 4.2 and 4.4 after a
    // 50-d storage". The day-50 point must honor that.
    const day50 = stored.find((point) => point.day === 50);
    expect(day50.ph).toBeGreaterThanOrEqual(4.2);
    expect(day50.ph).toBeLessThanOrEqual(4.4);
    // Day 10 sits 0.021 above the band, which is digitization slack rather
    // than a disagreement with the paper; this pins how far it may drift.
    for (const point of stored.filter((item) => item.day > 0)) {
      expect(point.ph).toBeGreaterThanOrEqual(4.15);
      expect(point.ph).toBeLessThanOrEqual(4.45);
    }
  });

  test('every incubation curve declines, apart from one flat digitized tail', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const rises = await page.evaluate(() => {
      const datasets = window.YogurtEstimator.INCUBATION_VALIDATION_DATASETS;
      const found = [];
      for (const dataset of datasets) {
        for (let index = 1; index < dataset.points.length; index += 1) {
          const delta = dataset.points[index].ph - dataset.points[index - 1].ph;
          if (delta > 1e-9) found.push({ id: dataset.id, timeHr: dataset.points[index].timeHr, delta });
        }
      }
      return found;
    });

    // The only rise is the Linares ST tail between 72 and 96 hr, by 0.0044 pH,
    // which is a flat tail read off a figure rather than milk de-acidifying.
    expect(rises).toHaveLength(1);
    expect(rises[0].id).toBe('linares-st-coculture');
    expect(rises[0].timeHr).toBe(96);
    expect(rises[0].delta).toBeLessThan(0.01);
  });

  test('the texture proxy is reported as a heuristic, because its anchors are unverified', async ({ page, baseURL }) => {
    await openModel(page, baseURL);
    const row = page.locator('#literatureChecksBody tr', { hasText: 'texture' });
    await expect(row).toHaveCount(1);
    // Ramchandran and Shah 2009 measure firmness, spontaneous whey separation
    // and yield stress, which is what the proxy reports, but the abstract
    // gives no values and the paper is not archived here, so the bands the
    // check uses could not be verified. It must never read as a pass.
    await expect(row).toContainText('Heuristic anchor');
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
    // The page default reaches 4.6 at about 8 hr of its 10, but the curve
    // shifted down by the fit error does not get there inside the window, so
    // the card says so instead of printing a single confident time.
    await expect(meta).toContainText('Reached pH 4.6');
    await expect(meta).toContainText('may not reach 4.6 in the time entered');

    // Given a longer incubation both ends of the range are reported.
    await page.fill('#incubationHours', '24');
    await page.dispatchEvent('#incubationHours', 'change');
    await expect(meta).toContainText('across the');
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
