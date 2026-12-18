// Nicotine Patch PK Lab (tools/nicotine-patch-lab.html): engine verification
// through window.NicotinePatchLab, plus DOM and scope-notice checks. Strict CSP,
// so readiness polling uses expect.poll rather than waitForFunction.
const { test, expect } = require('@playwright/test');
const { expectContrastAA } = require('./helpers.cjs');

const PAGE = '/tools/nicotine-patch-lab.html';

async function openTool(page) {
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await expect
    .poll(() => page.evaluate(() => Boolean(window.NicotinePatchLab && window.NicotinePatchLab.ready)))
    .toBe(true);
}

function expectWithinPct(actual, expected, pct = 0.5) {
  const relErr = Math.abs(actual - expected) / Math.abs(expected);
  expect(
    relErr,
    `expected ${actual} within ${pct}% of ${expected} (relErr=${(relErr * 100).toFixed(4)}%)`
  ).toBeLessThanOrEqual(pct / 100);
}

test.describe('Nicotine Patch PK Lab engine', () => {
  test('1. Higuchi root-time release for 7 mg patch worn 4 h', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const api = window.NicotinePatchLab;
      const released = api.releasedMg(7, 4);
      const dose = api.bioavailableDoseMg(7, 4);
      const inputRate = dose / 4;
      const nominalFraction = released / 7;
      return { released, dose, inputRate, nominalFraction };
    });

    expectWithinPct(out.released, 2.8577, 0.5);
    expectWithinPct(out.dose, 2.1947, 0.5);
    expectWithinPct(out.inputRate, 0.5487, 0.5);
    expectWithinPct(out.nominalFraction, 0.4082, 0.5);
    expect(out.nominalFraction).toBeGreaterThan(0.4);
  });

  test('2. Weibull absorption reaches within 1e-4 of full dose by 24 h', async ({ page }) => {
    await openTool(page);
    const absorbedFraction24 = await page.evaluate(() => {
      const api = window.NicotinePatchLab;
      const res = api.simulate({
        patchMg: 7,
        wearHours: 4,
        weightKg: 76,
        clearanceMultiplier: 0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const pt24 = res.points.find((p) => Math.abs(p.timeHours - 24) < 1e-6);
      return pt24.plasmaMg / res.metrics.doseMg;
    });

    expect(Math.abs(1 - absorbedFraction24)).toBeLessThan(1e-4);
  });

  test('3. Mass balance holds to within 1e-6 mg at every step with zero clearance', async ({ page }) => {
    await openTool(page);
    const errors = await page.evaluate(() => {
      const api = window.NicotinePatchLab;
      const checkWear = (wearHours) => {
        const res = api.simulate({
          patchMg: 7,
          wearHours,
          weightKg: 76,
          clearanceMultiplier: 0,
          applyHour: 7,
          bedtimeHour: 22
        });
        let maxErr = 0;
        let minDepot = Infinity;
        for (const p of res.points) {
          const cumInput = res.metrics.doseMg * (Math.min(p.timeHours, wearHours) / wearHours);
          const err = Math.abs((p.depotMg + p.plasmaMg) - cumInput);
          if (err > maxErr) maxErr = err;
          if (p.depotMg < minDepot) minDepot = p.depotMg;
        }
        return { maxErr, minDepot };
      };
      return {
        wear4: checkWear(4),
        wear12: checkWear(12)
      };
    });

    expect(errors.wear4.maxErr).toBeLessThan(1e-6);
    expect(errors.wear4.minDepot).toBeGreaterThanOrEqual(0);
    expect(errors.wear12.maxErr).toBeLessThan(1e-6);
    expect(errors.wear12.minDepot).toBeGreaterThanOrEqual(0);
  });

  test('4. Zero wear duration yields zero concentration at every point', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const res = window.NicotinePatchLab.simulate({
        patchMg: 21,
        wearHours: 0,
        weightKg: 76,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      });
      return {
        maxConc: Math.max(...res.points.map((p) => p.concNgPerMl)),
        minConc: Math.min(...res.points.map((p) => p.concNgPerMl)),
        peak: res.metrics.peakNgPerMl,
        depotAtRemoval: res.metrics.depotAtRemovalMg
      };
    });

    expect(out.maxConc).toBe(0);
    expect(out.minConc).toBe(0);
    expect(out.peak).toBe(0);
    expect(out.depotAtRemoval).toBe(0);
  });

  test('5. Golden case: 7 mg, 4 h, 76 kg, Typical clearance', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const res = window.NicotinePatchLab.simulate({
        patchMg: 7,
        wearHours: 4,
        weightKg: 76,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const pt15 = res.points.find((p) => Math.abs(p.timeHours - 15) < 1e-6);
      const nearLoq = window.NicotinePatchLab.simulate({
        patchMg: 7,
        wearHours: 4,
        weightKg: 201.5446,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      }).metrics;
      return {
        peak: res.metrics.peakNgPerMl,
        timeToPeak: res.metrics.timeToPeakHours,
        depotAtRemoval: res.metrics.depotAtRemovalMg,
        conc15: pt15.concNgPerMl,
        bedtime: res.metrics.bedtimeNgPerMl,
        hoursToBelowLoq: res.metrics.hoursToBelowLoq,
        nearLoqHours: nearLoq.hoursToBelowLoq,
        nearLoqPeakTime: nearLoq.timeToPeakHours
      };
    });

    expectWithinPct(out.peak, 4.196, 0.5);
    expectWithinPct(out.timeToPeak, 3.17, 0.5);
    expectWithinPct(out.depotAtRemoval, 0.7180, 0.5);
    expectWithinPct(out.conc15, 0.0214, 0.5);
    expectWithinPct(out.bedtime, 0.0214, 0.5);
    expect(out.hoursToBelowLoq).toBeGreaterThan(out.timeToPeak);
    if (out.nearLoqHours !== null) {
      expect(out.nearLoqHours).toBeGreaterThanOrEqual(out.nearLoqPeakTime);
    }
  });

  test('6. Flip-flop: unabsorbed skin depot continues delivering after 4 h removal', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const api = window.NicotinePatchLab;
      const res = api.simulate({
        patchMg: 7,
        wearHours: 4,
        weightKg: 76,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const dose = res.metrics.doseMg;
      const rateAt4 = api.weibullRate(4, dose);
      const rateAt6 = api.weibullRate(6, dose);
      return {
        depotAtRemoval: res.metrics.depotAtRemovalMg,
        unabsorbedFraction: res.metrics.depotAtRemovalMg / dose,
        timeToPeak: res.metrics.timeToPeakHours,
        rateAt4,
        rateAt6
      };
    });

    expectWithinPct(out.depotAtRemoval, 0.7180, 0.5);
    expectWithinPct(out.unabsorbedFraction, 0.327, 0.5);
    expect(out.timeToPeak).toBeLessThan(4);
    expectWithinPct(out.rateAt4, 0.307, 0.5);
    expectWithinPct(out.rateAt6, 0.146, 0.5);
    expect(out.rateAt6).toBeGreaterThan(0);
  });

  test('7. Midnight wrap in hoursBetweenClockTimes', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const fn = window.NicotinePatchLab.hoursBetweenClockTimes;
      return {
        morningToPastMidnight: fn(8, 1),
        nightToMorning: fn(22, 7),
        equalTimes: fn(7, 7)
      };
    });

    expect(out.morningToPastMidnight).toBe(17);
    expect(out.nightToMorning).toBe(9);
    expect(out.equalTimes).toBe(24);
  });

  test('8. Monotonicity in body weight and clearance multiplier', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const api = window.NicotinePatchLab;
      const run = (weightKg, clearanceMultiplier) =>
        api.simulate({
          patchMg: 7,
          wearHours: 4,
          weightKg,
          clearanceMultiplier,
          applyHour: 7,
          bedtimeHour: 22
        }).metrics;

      return {
        w55: run(55, 1.0),
        w76: run(76, 1.0),
        w110: run(110, 1.0),
        clSlow: run(76, 0.613),
        clTypical: run(76, 1.000),
        clFast: run(76, 1.631)
      };
    });

    expect(out.w55.peakNgPerMl).toBeGreaterThan(out.w76.peakNgPerMl);
    expect(out.w76.peakNgPerMl).toBeGreaterThan(out.w110.peakNgPerMl);

    expect(out.clSlow.peakNgPerMl).toBeGreaterThan(out.clTypical.peakNgPerMl);
    expect(out.clTypical.peakNgPerMl).toBeGreaterThan(out.clFast.peakNgPerMl);

    expect(out.clSlow.bedtimeNgPerMl).toBeGreaterThan(out.clTypical.bedtimeNgPerMl);
    expect(out.clTypical.bedtimeNgPerMl).toBeGreaterThan(out.clFast.bedtimeNgPerMl);
  });

  test('latestRemovalHours bisects within 0.01 h and returns null for boundary cases', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const api = window.NicotinePatchLab;
      const base = {
        patchMg: 21,
        wearHours: 4,
        weightKg: 76,
        clearanceMultiplier: 1.0,
        applyHour: 14,
        bedtimeHour: 22
      };
      const solved = api.latestRemovalHours(base, 2.5);
      const concAtSolved = api.simulate({ ...base, wearHours: solved }).metrics.bedtimeNgPerMl;
      const concJustAbove = api.simulate({ ...base, wearHours: solved + 0.01 }).metrics.bedtimeNgPerMl;
      const alreadyMet = api.latestRemovalHours({ ...base, patchMg: 7, applyHour: 7, bedtimeHour: 22 }, 2.5);
      const impossible = api.latestRemovalHours(base, -1);
      return { solved, concAtSolved, concJustAbove, alreadyMet, impossible };
    });

    expect(out.solved).toBeGreaterThan(0);
    expect(out.solved).toBeLessThan(16);
    expect(out.concAtSolved).toBeLessThanOrEqual(2.5);
    expect(out.concJustAbove).toBeGreaterThan(2.5);
    expect(out.alreadyMet).toBeNull();
    expect(out.impossible).toBeNull();
  });
});

test.describe('Nicotine Patch PK Lab page', () => {
  test('9. Cards populate with numbers, 2.5 ng/mL is labeled assay limit, and forbidden strings are absent', async ({ page }) => {
    await openTool(page);

    for (const id of ['#metricBedtimePlasma', '#metricPeakPlasma', '#metricSkinDepot', '#metricLatestRemoval']) {
      const text = (await page.locator(id).innerText()).trim();
      expect(text, `${id} kept placeholder`).not.toBe('—');
      expect(text, `${id} should display a number`).toMatch(/\d/);
    }

    await expect(page.locator('#legendAssayLoq')).toContainText('2.5 ng/mL');
    await expect(page.locator('#legendAssayLoq')).toContainText(/assay limit/i);

    // Forbidden strings must appear nowhere on the page (including inside collapsed details).
    const fullText = await page.evaluate(() => document.body.textContent || '');
    expect(fullText).not.toContain('0.5 ng/mL');
    expect(fullText).not.toContain('0.1 ng/mL');
    expect(fullText.toLowerCase()).not.toContain('sleep');
  });

  test('controls reflect source-backed scope: no kd slider, disabled cotinine, clearance label, and >8 h warning', async ({ page }) => {
    await openTool(page);

    await expect(page.locator('#dermalTransferRate')).toHaveCount(0);
    await expect(page.locator('#showCotinine')).toBeDisabled();

    await expect(page.locator('#clearanceLabel')).toHaveText('Nicotine clearance');
    await expect(page.locator('#clearanceLevel .seg-btn')).toHaveText(['Slower', 'Typical', 'Faster']);

    // Extrapolation warning and long-wear explainability fold reflect depot stranding above 8 h.
    await expect(page.locator('#wearExtrapolationWarning')).toBeHidden();
    await expect(page.locator('#depotBalanceNote')).toContainText('0.0% unabsorbed');
    await page.locator('#wearDuration').fill('15');
    await page.locator('#wearDuration').dispatchEvent('input');
    await expect(page.locator('#wearExtrapolationWarning')).toBeVisible();
    await page.locator('#longWearExplain').evaluate((el) => { el.open = true; });
    await expect(page.locator('#depotBalanceNote')).toContainText(/2\.0[0-9] mg/);
    await expect(page.locator('#depotBalanceNote')).toContainText(/4[5-9]\.\d% unabsorbed/);

    // Switching to 21 mg with 14:00 -> 22:00 bedtime yields a concrete clock time in card 4.
    await page.locator('#patchStrength .seg-btn[data-value="21"]').click();
    await page.locator('#applyTime').fill('14:00');
    await page.locator('#bedtime').fill('22:00');
    await expect(page.locator('#hoursToBedtime')).toHaveText('8 h');
    await expect(page.locator('#metricLatestRemoval')).toHaveText(/^\d{2}:\d{2}$/);
  });

  test('disclaimer carries all required legal clauses and clears WCAG AA in both themes', async ({ page }) => {
    await openTool(page);
    await page.locator('#scopeDisclaimer').evaluate((el) => { el.open = true; });
    const footer = page.locator('#scopeDisclaimer .disclaimer-footer');
    for (const phrase of [
      'No warranty',
      'accepts no liability',
      'You assume all risk',
      'No professional relationship',
      'Independent verification required',
      'Consequential damages excluded',
      'even if advised of the possibility',
      'indemnify and hold',
      'Severability'
    ]) {
      await expect(footer).toContainText(phrase);
    }
    await expectContrastAA(
      page,
      '#scopeDisclaimer .disclaimer-title, #scopeDisclaimer .disclaimer-lead, ' +
        '#scopeDisclaimer .disclaimer-note, #scopeDisclaimer .disclaimer-section h3, ' +
        '#scopeDisclaimer .disclaimer-footer, p.disclaimer, p.disclaimer a'
    );
  });
});
