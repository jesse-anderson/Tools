// Nicotine Patch PK Lab (tools/nicotine-patch-lab.html): multi-study engine
// verification through window.NicotinePatchLab (Linakis 2017, Olsson Gisleskog
// 2021, and parent-metabolite cotinine), plus DOM and scope-notice checks.
// Strict CSP, so readiness polling uses expect.poll rather than waitForFunction.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { expectContrastAA } = require('./helpers.cjs');

const PAGE = '/tools/nicotine-patch-lab.html';
const DATA_DIR = path.resolve(__dirname, '..', '..', 'data', 'nicotine_patch_lab');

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

test.describe('Nicotine Patch PK Lab provenance data', () => {
  test('literature.json and CSV provenance files are valid and cross-referenced', () => {
    const lit = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'literature.json'), 'utf8'));
    const ids = new Set(lit.papers.map((p) => p.id));
    expect(ids.size).toBe(lit.papers.length);
    expect(ids.has('olsson_gisleskog_2021')).toBe(true);
    expect(ids.has('linakis_2017')).toBe(true);
    expect(ids.has('benowitz_jacob_1994')).toBe(true);
    expect(ids.has('hukkanen_2005')).toBe(true);

    const paramRows = fs.readFileSync(path.join(DATA_DIR, 'parameters.csv'), 'utf8').trim().split(/\r?\n/).slice(1);
    expect(paramRows.length).toBeGreaterThan(25);
    for (const row of paramRows) {
      const sourceId = row.split(',')[0];
      expect(ids.has(sourceId), `parameters.csv references unknown source ${sourceId}`).toBe(true);
    }

    const benchRows = fs.readFileSync(path.join(DATA_DIR, 'benchmarks.csv'), 'utf8').trim().split(/\r?\n/).slice(1);
    for (const row of benchRows) {
      const sourceId = row.split(',')[0];
      expect(ids.has(sourceId), `benchmarks.csv references unknown source ${sourceId}`).toBe(true);
    }
  });
});

test.describe('Nicotine Patch PK Lab engine (Linakis 2017)', () => {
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
      return {
        peak: res.metrics.peakNgPerMl,
        timeToPeak: res.metrics.timeToPeakHours,
        depotAtRemoval: res.metrics.depotAtRemovalMg,
        conc15: pt15.concNgPerMl,
        bedtime: res.metrics.bedtimeNgPerMl
      };
    });

    expectWithinPct(out.peak, 4.196, 0.5);
    expectWithinPct(out.timeToPeak, 3.17, 0.5);
    expectWithinPct(out.depotAtRemoval, 0.7180, 0.5);
    expectWithinPct(out.conc15, 0.0214, 0.5);
    expectWithinPct(out.bedtime, 0.0214, 0.5);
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

test.describe('Olsson Gisleskog 2021 (1-16 h) and cotinine models', () => {
  test('Olsson Gisleskog 2021 sustains plasma on long wear, drains depot completely, and conserves mass', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const api = window.NicotinePatchLab;
      const w4 = api.simulate({
        modelId: 'olsson2021_nicorette',
        patchMg: 7,
        wearHours: 4,
        weightKg: 76,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const w15 = api.simulate({
        modelId: 'olsson2021_nicorette',
        patchMg: 7,
        wearHours: 15,
        weightKg: 76,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const inv21 = api.simulate({
        modelId: 'olsson2021_invisipatch',
        patchMg: 21,
        wearHours: 16,
        weightKg: 70,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const nic21 = api.simulate({
        modelId: 'olsson2021_nicorette',
        patchMg: 21,
        wearHours: 16,
        weightKg: 70,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const zeroCl = api.simulate({
        modelId: 'olsson2021_nicorette',
        patchMg: 14,
        wearHours: 16,
        weightKg: 70,
        clearanceMultiplier: 0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const overWear = api.simulate({
        modelId: 'olsson2021_nicorette',
        patchMg: 14,
        wearHours: 20,
        weightKg: 70,
        clearanceMultiplier: 0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const nominalBio = 14 * api.OG_BIOAVAILABILITY;
      const foNorm = 1 - Math.exp(-api.OG_K_REL * api.OG_T_FO_END_H);
      const foPool0 = (nominalBio * api.OG_FR1_NICORETTE) / foNorm;
      const zoRate = (nominalBio * (1 - api.OG_FR1_NICORETTE)) / (api.OG_NOMINAL_WEAR_H - api.OG_T_ZO_START_H);
      let maxStepMassErr = 0;
      for (const p of zeroCl.points) {
        const foT = Math.min(p.timeHours, 16, api.OG_T_FO_END_H);
        const zoT = Math.max(0, Math.min(p.timeHours, 16) - api.OG_T_ZO_START_H);
        const cumRel = foPool0 * (1 - Math.exp(-api.OG_K_REL * foT)) + zoRate * zoT;
        const err = Math.abs((p.depotMg + p.plasmaMg) - cumRel);
        if (err > maxStepMassErr) maxStepMassErr = err;
      }
      return {
        c15At4h: w4.metrics.bedtimeNgPerMl,
        c15At15h: w15.metrics.bedtimeNgPerMl,
        endDepot15h: w15.points[w15.points.length - 1].depotMg,
        latestClock7mg: w15.metrics.latestRemovalClockHour,
        invPeak: inv21.metrics.peakNgPerMl,
        nicPeak: nic21.metrics.peakNgPerMl,
        invBedtime: inv21.metrics.bedtimeNgPerMl,
        nicBedtime: nic21.metrics.bedtimeNgPerMl,
        massErr: maxStepMassErr,
        expectedBio14: nominalBio,
        actualDose14: zeroCl.metrics.doseMg,
        overWearDose14: overWear.metrics.doseMg
      };
    });

    expect(out.c15At15h).toBeGreaterThan(3.0);
    expect(out.c15At15h).toBeGreaterThan(out.c15At4h * 8);
    expect(out.endDepot15h).toBeLessThan(1e-4);
    expect(out.latestClock7mg).not.toBeNull();
    // Both patches deliver F x nominal over a full 16 h wear, so their peaks match
    // closely; what differs is the shape, held by the release-window test below.
    expectWithinPct(out.invPeak, out.nicPeak, 2);
    expect(out.invBedtime).toBeLessThan(out.nicBedtime);
    expect(out.massErr).toBeLessThan(1e-6);
    expectWithinPct(out.actualDose14, out.expectedBio14, 0.01);
    expectWithinPct(out.overWearDose14, out.expectedBio14, 0.01);
  });

  test('each 16 h patch uses its own first-order release window from Table 6', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const api = window.NicotinePatchLab;
      const run = (modelId) => api.simulate({
        modelId,
        patchMg: 21,
        wearHours: 16,
        weightKg: 70,
        clearanceMultiplier: 1.0,
        applyHour: 8,
        bedtimeHour: 23
      });
      const nic = run('olsson2021_nicorette');
      const inv = run('olsson2021_invisipatch');
      const at = (r, t) => r.points.find((p) => Math.abs(p.timeHours - t) < 1e-9).concNgPerMl;
      return {
        nicLag: api.OG_LAG1_NICORETTE_H,
        invLag: api.OG_LAG1_INVISIPATCH_H,
        nicEnd: api.OG_T_FO_END_NICORETTE_H,
        invEnd: api.OG_T_FO_END_INVISIPATCH_H,
        invBeforeLag: at(inv, 0.5),
        nicBeforeLag: at(nic, 0.5),
        invAfterLag: at(inv, 1.5),
        nicDose: nic.metrics.doseMg,
        invDose: inv.metrics.doseMg,
        expectedDose: 21 * api.OG_BIOAVAILABILITY
      };
    });

    // Table 6 gives Invisipatch a 0.53 h lag and a first-order process lasting to
    // 15 h; Nicorette has no lag and ends at 7.1 h. Reusing one window for both
    // overstated the Invisipatch peak by about 26%.
    expect(out.nicLag).toBe(0);
    expect(out.invLag).toBeCloseTo(0.53, 10);
    expect(out.nicEnd).toBeCloseTo(7.1, 10);
    expect(out.invEnd).toBeCloseTo(15.0, 10);

    // Nothing is released from Invisipatch before its lag, while Nicorette is already going.
    expect(out.invBeforeLag).toBe(0);
    expect(out.nicBeforeLag).toBeGreaterThan(0);
    expect(out.invAfterLag).toBeGreaterThan(0);

    // Both still deliver exactly F x nominal over a full 16 h wear.
    expectWithinPct(out.nicDose, out.expectedDose, 0.01);
    expectWithinPct(out.invDose, out.expectedDose, 0.01);
  });

  test('parent-metabolite cotinine curve peaks above nicotine and persists past nicotine washout', async ({ page }) => {
    await openTool(page);
    const out = await page.evaluate(() => {
      const api = window.NicotinePatchLab;
      const og = api.simulate({
        modelId: 'olsson2021_nicorette',
        patchMg: 14,
        wearHours: 15,
        weightKg: 70,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      });
      const lin = api.simulate({
        modelId: 'linakis2017',
        patchMg: 7,
        wearHours: 4,
        weightKg: 76,
        clearanceMultiplier: 1.0,
        applyHour: 7,
        bedtimeHour: 22
      });
      return {
        ogNicPeak: og.metrics.peakNgPerMl,
        ogCotPeak: og.metrics.cotininePeakNgPerMl,
        ogCotEnd: og.points[og.points.length - 1].cotinineNgPerMl,
        ogNicEnd: og.points[og.points.length - 1].concNgPerMl,
        linNicPeak: lin.metrics.peakNgPerMl,
        linCotPeak: lin.metrics.cotininePeakNgPerMl
      };
    });

    expect(out.ogCotPeak).toBeGreaterThan(out.ogNicPeak * 5);
    expect(out.ogCotEnd).toBeGreaterThan(out.ogNicEnd * 10);
    expect(out.linCotPeak).toBeGreaterThan(out.linNicPeak * 3);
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

  test('model switcher, enabled cotinine overlay, clearance label, and Linakis >8 h warning work', async ({ page }) => {
    await openTool(page);

    await expect(page.locator('#dermalTransferRate')).toHaveCount(0);
    await expect(page.locator('#clearanceLabel')).toHaveText('Nicotine clearance');
    await expect(page.locator('#clearanceLevel .seg-btn')).toHaveText(['Slower', 'Typical', 'Faster']);

    // Default Olsson Gisleskog 2021 handles 15 h wear cleanly without stranding depot mass.
    await page.locator('#wearDuration').fill('15');
    await page.locator('#wearDuration').dispatchEvent('input');
    await expect(page.locator('#wearExtrapolationWarning')).toBeHidden();
    await expect(page.locator('#metricLatestRemoval')).toHaveText(/^\d{2}:\d{2}$/);
    const bedtime15Og = Number(await page.locator('#metricBedtimePlasma').innerText());
    expect(bedtime15Og).toBeGreaterThan(3.0);

    await page.locator('#longWearExplain').evaluate((el) => { el.open = true; });
    await expect(page.locator('#depotBalanceNote')).toContainText('0.0% unabsorbed');

    // Switching to Linakis 2017 at 15 h wear shows the >8 h extrapolation warning and depot stranding.
    await page.locator('#pkModel').selectOption('linakis2017');
    await expect(page.locator('#wearExtrapolationWarning')).toBeVisible();
    await expect(page.locator('#depotBalanceNote')).toContainText(/2\.0[0-9] mg/);
    await expect(page.locator('#depotBalanceNote')).toContainText(/4[5-9]\.\d% unabsorbed/);

    // Cotinine checkbox is enabled and reveals the right-axis legend item when checked.
    await page.locator('#advancedControls').evaluate((el) => { el.open = true; });
    await expect(page.locator('#showCotinine')).toBeEnabled();
    await expect(page.locator('#legendCotinine')).toBeHidden();
    await page.locator('#showCotinine').check();
    await expect(page.locator('#legendCotinine')).toBeVisible();

    // Sources fold cites all primary DOIs.
    await page.locator('#sourcesFold').evaluate((el) => { el.open = true; });
    const sourcesText = await page.locator('#sourcesFold').innerText();
    expect(sourcesText).toContain('10.1007/s40262-020-00960-5');
    expect(sourcesText).toContain('10.1111/bcp.13393');
    expect(sourcesText).toContain('10.1038/clpt.1994.169');
    expect(sourcesText).toContain('10.1124/pr.57.1.3');
  });

  test('disclaimer, controls, folds, and cards clear WCAG AA in both themes', async ({ page }) => {
    await openTool(page);
    await page.locator('#pkModel').selectOption('linakis2017');
    await page.locator('#wearDuration').fill('15');
    await page.locator('#wearDuration').dispatchEvent('input');
    await page.evaluate(() => {
      document.querySelectorAll('details').forEach((d) => { d.open = true; });
    });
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
        '#scopeDisclaimer .disclaimer-footer, p.disclaimer, p.disclaimer a, ' +
        '#pkModel, #modelSourceNote, #clearanceNote, #wearExtrapolationWarning, ' +
        '.summary-label, .summary-value, .summary-unit, .explain-live, .source-list li'
    );
  });
});
