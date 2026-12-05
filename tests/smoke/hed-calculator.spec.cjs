// Human Equivalent Dose scope disclaimer. Highest clinical stakes in the repo:
// it scales an animal no-effect dose to a human figure, so the card sits above
// the calculator rather than in the sidebar.
const { test, expect } = require('@playwright/test');
const { expectContrastAA } = require('./helpers.cjs');

// --- scope disclaimer --------------------------------------------------------
// See the file header.

test('hed-calculator scope disclaimer sits above the tool and reads while collapsed', async ({ page }) => {
  await page.goto('/tools/hed-calculator.html', { waitUntil: 'domcontentloaded' });

  const card = page.locator('#scopeDisclaimer');
  await expect(card).toBeVisible();
  expect(await card.evaluate((el) => el.tagName)).toBe('DETAILS');
  expect(await card.evaluate((el) => el.open)).toBe(false);

  const summary = card.locator('summary');
  await expect(summary).toContainText('Never a dose for a person');
  expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(44);

  // In the first viewport, and spanning the layout rather than sitting in one
  // column of it. Several of these tools use a CSS grid as their layout root,
  // where a card without grid-column: 1 / -1 becomes a sidebar.
  const cardBox = await card.boundingBox();
  expect(cardBox.y).toBeLessThan(900);
  const layoutBox = await page.locator('main').boundingBox();
  expect(cardBox.width).toBeGreaterThan(layoutBox.width * 0.9);

  await summary.focus();
  await page.keyboard.press('Enter');
  expect(await card.evaluate((el) => el.open)).toBe(true);
});

test('hed-calculator disclaimer names its specific omissions', async ({ page }) => {
  await page.goto('/tools/hed-calculator.html', { waitUntil: 'domcontentloaded' });
  await page.locator('#scopeDisclaimer').evaluate((el) => { el.open = true; });
  const body = page.locator('#scopeDisclaimer .disclaimer-body');

  for (const phrase of ['Anything pharmacokinetic', 'Species metabolism', 'Route and formulation', 'biologics', 'TGN1412', 'GLP toxicology package', 'biohacking']) {
    await expect(body).toContainText(phrase);
  }
});

test('hed-calculator disclaimer carries the five legal elements', async ({ page }) => {
  await page.goto('/tools/hed-calculator.html', { waitUntil: 'domcontentloaded' });
  await page.locator('#scopeDisclaimer').evaluate((el) => { el.open = true; });
  const footer = page.locator('#scopeDisclaimer .disclaimer-footer');

  await expect(footer).toContainText('No warranty');
  await expect(footer).toContainText('accepts no liability');
  await expect(footer).toContainText('You assume all risk');
  await expect(footer).toContainText('this page is wrong');
  await expect(footer).toContainText('Independent verification required');
});

test('hed-calculator carries a second touchpoint beside the output', async ({ page }) => {
  await page.goto('/tools/hed-calculator.html', { waitUntil: 'domcontentloaded' });
  const touchpoint = page.locator('p.disclaimer');
  await expect(touchpoint).toHaveCount(1);
  await expect(touchpoint).toContainText('Preclinical arithmetic, never a dose');
  await expect(touchpoint).toBeVisible();
});

test('hed-calculator disclaimer text clears WCAG AA in both themes', async ({ page }) => {
  await page.goto('/tools/hed-calculator.html', { waitUntil: 'domcontentloaded' });
  await expectContrastAA(
    page,
    '#scopeDisclaimer .disclaimer-title, #scopeDisclaimer .disclaimer-lead, ' +
      '#scopeDisclaimer .disclaimer-note, #scopeDisclaimer .disclaimer-section h3, ' +
      '#scopeDisclaimer .disclaimer-footer'
  );
});

test('hed-calculator disclaimer keeps the clauses the old block carried', async ({ page }) => {
  await page.goto('/tools/hed-calculator.html', { waitUntil: 'domcontentloaded' });
  await page.locator('#scopeDisclaimer').evaluate((el) => { el.open = true; });
  const footer = page.locator('#scopeDisclaimer .disclaimer-footer');

  // Enumerated damages plus the "even if advised" tail, which the pre-rebuild
  // oral-multidose block had and the first version of this card lost.
  await expect(footer).toContainText('Consequential damages excluded');
  await expect(footer).toContainText('even if advised of the possibility');
  await expect(footer).toContainText('strict liability or tort including negligence');

  // Indemnity, which the pre-rebuild toxicology block had and which had
  // disappeared from every page in the repo.
  await expect(footer).toContainText('indemnify and hold');

  // Medical tools additionally disclaim any professional relationship.
  await expect(footer).toContainText('does not create a');
  await expect(footer).toContainText('nothing on it is medical, clinical, toxicological or professional advice');
});

// --- the arithmetic, against the FDA 2005 guidance ---------------------------
// Every expected figure below is printed in the guidance: Tables 1, 3 and 4,
// section B of Appendix C ("Basis for Using mg/kg Conversions") and the worked
// examples of Appendices C and D. The PDF is archived, local only, under
// data/hed_calculator/sources/.

async function openTool(page) {
  await page.goto('/tools/hed-calculator.html', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}

// Runs fn(engine, arg) in the page, sent as source text because of the CSP.
function engine(page, fn, arg) {
  return page.evaluate(([src, a]) => {
    const f = new Function('return ' + src)();
    return f(window.HedCalculator, a);
  }, [fn.toString(), arg]);
}

const TABLE_3 = [
  // id, reference kg, working range, BSA m2, km, divide by, multiply by
  ['mouse', 0.02, [0.011, 0.034], 0.007, 3, 12.3, 0.081],
  ['hamster', 0.08, [0.047, 0.157], 0.016, 5, 7.4, 0.135],
  ['rat', 0.15, [0.080, 0.270], 0.025, 6, 6.2, 0.162],
  ['ferret', 0.3, [0.160, 0.540], 0.043, 7, 5.3, 0.189],
  ['guinea', 0.4, [0.208, 0.700], 0.05, 8, 4.6, 0.216],
  ['rabbit', 1.8, [0.9, 3.0], 0.15, 12, 3.1, 0.324],
  ['dog', 10, [5, 17], 0.50, 20, 1.8, 0.541],
  ['monkey', 3, [1.4, 4.9], 0.25, 12, 3.1, 0.324],
  ['marmoset', 0.35, [0.140, 0.720], 0.06, 6, 6.2, 0.162],
  ['squirrel', 0.6, [0.290, 0.970], 0.09, 7, 5.3, 0.189],
  ['baboon', 12, [7, 23], 0.60, 20, 1.8, 0.541],
  ['micropig', 20, [10, 33], 0.74, 27, 1.4, 0.730],
  ['minipig', 40, [25, 64], 1.14, 35, 1.1, 0.946]
];

test.describe('hed-calculator engine against the guidance', () => {
  test('species table matches Table 3, and human and child have no working range', async ({ page }) => {
    await openTool(page);
    const species = await engine(page, (E) => E.SPECIES);
    const byId = Object.fromEntries(species.map((s) => [s.id, s]));
    for (const [id, weight, range, bsa, km] of TABLE_3) {
      expect(byId[id], id).toMatchObject({ weight, range, bsa, km });
    }
    expect(byId.human).toMatchObject({ weight: 60, km: 37, bsa: 1.62, range: null });
    expect(byId.child).toMatchObject({ weight: 20, km: 25, bsa: 0.80, range: null });
  });

  test('standard conversions reproduce the divide and multiply columns of Table 3', async ({ page }) => {
    await openTool(page);
    const rows = await engine(page, (E, ids) => ids.map((id) => {
      const r = E.convert({ sourceId: id, targetId: 'human', sourceWeightKg: E.findSpecies(id).weight, targetWeightKg: 60, dose: 1, unit: 'mg_kg' });
      return [id, r.method, r.perKg];
    }), TABLE_3.map((r) => r[0]));
    for (const [id, method, perKg] of rows) {
      const [, , , , , divide, multiply] = TABLE_3.find((r) => r[0] === id);
      expect(method, id).toBe('table');
      expect(Number(perKg.toFixed(3)), `${id} multiply`).toBe(multiply);
      expect(Number((1 / perKg).toFixed(1)), `${id} divide`).toBe(divide);
    }
  });

  test('worked examples: 75 mg/kg rat, 15 mg/kg dog, rat km at 100 g and 250 g', async ({ page }) => {
    await openTool(page);
    const r = await engine(page, (E) => {
      const rat = E.findSpecies('rat');
      const std = E.convert({ sourceId: 'rat', targetId: 'human', sourceWeightKg: 0.25, targetWeightKg: 60, dose: 75, unit: 'mg_kg' });
      const exact = E.convert({ sourceId: 'rat', targetId: 'human', sourceWeightKg: 0.25, targetWeightKg: 60, dose: 75, unit: 'mg_kg', sourceKm: 7 });
      const dog = E.convert({ sourceId: 'dog', targetId: 'human', sourceWeightKg: 10, targetWeightKg: 60, dose: 15, unit: 'mg_kg' });
      return { std: std.perKg, exact: exact.perKg, dog: dog.perKg, km100: E.scaledKm(rat, 0.1), km250: E.scaledKm(rat, 0.25), kmRef: E.scaledKm(rat, 0.15) };
    });
    // Appendix C section B: "HED = 75 x (7/37) = 14", "HED = 75 x (6/37) = 12".
    expect(Math.round(r.std)).toBe(12);
    expect(Math.round(r.exact)).toBe(14);
    // Appendix D example 2: 15 mg/kg x 20 = 300 mg/m2, / 37 = 8 mg/kg.
    expect(Math.round(r.dog)).toBe(8);
    // "the km value in rats varies from 5.2 for a 100 g rat to 7.0 for a 250 g rat".
    expect(r.km100).toBeCloseTo(5.2, 1);
    expect(r.km250).toBeCloseTo(7.0, 0);
    expect(Math.abs(r.km250 - 7.0)).toBeLessThan(0.15);
    expect(r.kmRef).toBe(6);
  });

  test('out-of-range rabbit: the guidance formula gives 10 mg/kg, the standard factor 8.1', async ({ page }) => {
    await openTool(page);
    const r = await engine(page, (E) => [
      E.convert({ sourceId: 'rabbit', targetId: 'human', sourceWeightKg: 4.0, targetWeightKg: 60, dose: 25, unit: 'mg_kg' }),
      E.convert({ sourceId: 'rabbit', targetId: 'human', sourceWeightKg: 4.0, targetWeightKg: 60, dose: 25, unit: 'mg_kg', forceStandard: true })
    ]);
    const [formula, forced] = r;
    expect(formula.method).toBe('formula');
    expect(formula.sourceInRange).toBe(false);
    expect(formula.formulaWeights).toEqual([4, 60]);
    expect(Math.round(formula.perKg)).toBe(10);
    expect(formula.alternative.method).toBe('table');
    expect(Number(formula.alternative.perKg.toFixed(1))).toBe(8.1);
    expect(forced.method).toBe('forced');
    expect(Number(forced.perKg.toFixed(1))).toBe(8.1);
    expect(forced.alternative.perKg).toBeCloseTo(formula.perKg, 10);
  });

  test('the exponent is the guidance 0.33: Table 4 conversion factors', async ({ page }) => {
    await openTool(page);
    // Table 4 columns C and D, (W_animal / W_human)^0.33 at 50 and 80 kg humans.
    // Three printed values follow from neither 0.33 nor 1/3 and are left out:
    // mouse 0.018/80 (0.060, formula 0.0625), rat 0.400/50 (0.213, formula 0.2032)
    // and monkey 1.5/80 (0.319, where the same ratio for rabbit is printed 0.269).
    const cases = [[0.033, 50, 0.089], [0.090, 80, 0.106], [1.5, 80, 0.269], [3.0, 50, 0.395],
      [4.0, 50, 0.435], [6.5, 80, 0.437], [13.0, 50, 0.641]];
    const exponent = await engine(page, (E) => E.EXPONENT);
    expect(exponent).toBe(0.33);
    for (const [wa, wh, cf] of cases) {
      expect(Number(Math.pow(wa / wh, exponent).toFixed(3)), `${wa}/${wh}`).toBe(cf);
    }
  });

  test('the human weight sets only the total, so no step at any weight', async ({ page }) => {
    await openTool(page);
    const weights = [30, 40, 60, 80, 80.1, 100, 150];
    const rows = await engine(page, (E, ws) => ws.map((w) => {
      const r = E.convert({ sourceId: 'rat', targetId: 'human', sourceWeightKg: 0.15, targetWeightKg: w, dose: 1, unit: 'mg_kg' });
      const out = E.convert({ sourceId: 'rabbit', targetId: 'human', sourceWeightKg: 4, targetWeightKg: w, dose: 25, unit: 'mg_kg' });
      return { method: r.method, perKg: r.perKg, total: r.total, outPerKg: out.perKg, outWeights: out.formulaWeights };
    }), weights);
    rows.forEach((r, i) => {
      expect(r.method).toBe('table');
      expect(r.perKg).toBeCloseTo(6 / 37, 12);
      expect(r.total).toBeCloseTo((6 / 37) * weights[i], 10);
      // Out of range, the formula still uses the guidance's 60 kg human.
      expect(r.outWeights).toEqual([4, 60]);
      expect(Math.round(r.outPerKg)).toBe(10);
    });
    for (let i = 1; i < rows.length; i++) expect(rows[i].total).toBeGreaterThan(rows[i - 1].total);
  });

  test('units, the safety factor and the child reference', async ({ page }) => {
    await openTool(page);
    const r = await engine(page, (E) => {
      const go = (extra) => E.convert({ sourceId: 'rat', targetId: 'human', sourceWeightKg: 0.2, targetWeightKg: 70, dose: 2, unit: 'mg_kg', ...extra });
      return {
        mg: go({}).mgKg, ug: go({ unit: 'ug_kg' }).mgKg, g: go({ unit: 'g_kg' }).mgKg,
        mmol: go({ unit: 'mmol_kg', mw: 180 }).mgKg, umol: go({ unit: 'umol_kg', mw: 180 }).mgKg,
        mgAbs: go({ unit: 'mg_abs' }).mgKg, ugAbs: go({ unit: 'ug_abs' }).mgKg,
        plain: go({}).perKg, safe: go({ safety: true }).perKg, safeTotal: go({ safety: true }).total,
        child: E.convert({ sourceId: 'rat', targetId: 'child', sourceWeightKg: 0.15, targetWeightKg: 25, dose: 1, unit: 'mg_kg' })
      };
    });
    expect(r.mg).toBe(2);
    expect(r.ug).toBeCloseTo(0.002, 12);
    expect(r.g).toBe(2000);
    expect(r.mmol).toBe(360);
    expect(r.umol).toBeCloseTo(0.36, 12);
    expect(r.mgAbs).toBeCloseTo(10, 12);
    expect(r.ugAbs).toBeCloseTo(0.01, 12);
    expect(r.safe).toBeCloseTo(r.plain / 10, 12);
    expect(r.safeTotal).toBeCloseTo((r.plain / 10) * 70, 10);
    expect(r.child.method).toBe('table');
    expect(r.child.perKg).toBeCloseTo(6 / 25, 12);
    expect(r.child.total).toBeCloseTo((6 / 25) * 25, 12);
  });

  test('refuses negative, zero and missing inputs, naming the field', async ({ page }) => {
    await openTool(page);
    const fields = await engine(page, (E) => {
      const base = { sourceId: 'rat', targetId: 'human', sourceWeightKg: 0.15, targetWeightKg: 60, dose: 1, unit: 'mg_kg' };
      const f = (extra) => { const r = E.convert({ ...base, ...extra }); return r.ok ? 'ok' : r.error.field; };
      return [f({ dose: -1 }), f({ dose: NaN }), f({ sourceWeightKg: 0 }), f({ sourceWeightKg: -0.2 }),
        f({ targetWeightKg: 0 }), f({ sourceKm: 0 }), f({ targetKm: NaN }), f({ unit: 'mmol_kg' }),
        f({ unit: 'mmol_kg', mw: 0 }), f({ unit: 'mmol_kg', mw: -5 }), f({ dose: 0 }), f({ unit: 'nope' })];
    });
    expect(fields).toEqual(['inputDose', 'inputDose', 'srcWeight', 'srcWeight', 'tgtWeight', 'srcKm', 'tgtKm',
      'mw', 'mw', 'mw', 'ok', 'doseUnit']);
  });

  test('scaled km meets the table at the reference weight; the linear km is fixed-area', async ({ page }) => {
    await openTool(page);
    const r = await engine(page, (E) => E.SPECIES.map((s) => [E.scaledKm(s, s.weight), s.km])
      .concat([[E.linearKm(E.findSpecies('rat'), 0.3), 12], [E.linearKm(E.findSpecies('rat'), 0.1), 4]]));
    for (const [got, want] of r) expect(got).toBeCloseTo(want, 10);
  });

  test('significant figures keep microgram doses visible', async ({ page }) => {
    await openTool(page);
    const out = await engine(page, (E) => [E.formatSig(0.00081081, 4), E.formatSig(1234567, 4), E.formatSig(0, 4),
      E.formatSig(8.108108, 4), E.formatSig(NaN, 4)]);
    expect(out).toEqual(['0.0008108', '1,235,000', '0', '8.108', '-']);
  });
});

test.describe('hed-calculator human-weight conventions', () => {
  test('the two conventions agree at 60 kg and diverge smoothly, with no step', async ({ page }) => {
    await openTool(page);
    const rows = await engine(page, (E, ws) => ws.map((w) => {
      const go = (hw) => E.convert({ sourceId: 'rat', targetId: 'human', sourceWeightKg: 0.15,
        targetWeightKg: w, dose: 1, unit: 'mg_kg', humanWeight: hw });
      return { w, guidance: go('guidance').perKg, entered: go('entered').perKg };
    }), [40, 59.9, 60, 60.1, 70, 80, 80.1, 100]);

    // The guidance convention never moves off 6/37.
    for (const r of rows) expect(r.guidance).toBeCloseTo(6 / 37, 12);
    // They meet exactly at the guidance's own reference weight.
    const at60 = rows.find((r) => r.w === 60);
    expect(at60.entered).toBeCloseTo(at60.guidance, 12);
    // Entered falls monotonically with weight: heavier person, lower dose per kg.
    const entered = rows.map((r) => r.entered);
    for (let i = 1; i < entered.length; i++) expect(entered[i]).toBeLessThan(entered[i - 1]);
    // And it is continuous across 80 kg, where the old page jumped 22%.
    const a = rows.find((r) => r.w === 80).entered;
    const b = rows.find((r) => r.w === 80.1).entered;
    expect(Math.abs(b - a) / a).toBeLessThan(0.001);
  });

  test('Elmeliegy Table 1 conversion factors, which vary the human weight', async ({ page }) => {
    await openTool(page);
    // Their eq. 1 is (Wa / Wh)^(1 - EXP); EXP 0.67 gives the guidance's 0.33.
    const cases = [[0.67, 2, 60, 0.325], [0.81, 5, 70, 0.606], [0.81, 2, 70, 0.509],
      [0.81, 2, 60, 0.524], [0.75, 5, 70, 0.517], [0.9, 5, 70, 0.768]];
    for (const [exp, wa, wh, want] of cases) {
      expect(Number(Math.pow(wa / wh, 1 - exp).toFixed(3)), `EXP ${exp} ${wa}kg ${wh}kg`).toBe(want);
    }
    // End to end. A 2 kg monkey is inside its working range (1.4 to 4.9 kg), so
    // the engine takes the km route, 12/37 = 0.324. Elmeliegy's 0.325 is the
    // formula route. The two nearly coincide here, which is a coincidence of
    // this species rather than a rule, so the test pins both.
    const got = await engine(page, (E) => {
      const c = E.convert({ sourceId: 'monkey', targetId: 'human', sourceWeightKg: 2,
        targetWeightKg: 60, dose: 50, unit: 'mg_kg', humanWeight: 'entered' });
      return { method: c.method, factor: c.factor, perKg: c.perKg,
        formula: Math.pow(2 / 60, E.EXPONENT) };
    });
    expect(got.method).toBe('table');
    expect(Number(got.factor.toFixed(3))).toBe(0.324);
    expect(Number(got.formula.toFixed(3))).toBe(0.325);
    expect(Math.round(got.perKg)).toBe(16);
  });

  test("Nair and Jacob's worked example: 18 mg/kg in a 150 g rat", async ({ page }) => {
    await openTool(page);
    // Their eq. 1: HED = 18 x (0.15 / 60)^0.33 = 2.5 mg/kg, 150 mg for a 60 kg human.
    const r = await engine(page, (E) => E.convert({ sourceId: 'rat', targetId: 'human',
      sourceWeightKg: 0.15, targetWeightKg: 60, dose: 18, unit: 'mg_kg', forceStandard: true,
      sourceKm: 6, targetKm: 37 }));
    const formula = await engine(page, (E) => 18 * Math.pow(0.15 / 60, E.EXPONENT));
    expect(Number(formula.toFixed(1))).toBe(2.5);
    expect(Number((formula * 60).toFixed(0))).toBe(150);
    // The km route gives 2.92, which is the same 25%-ish spread the guidance's
    // own rabbit example shows between its two methods.
    expect(Number(r.perKg.toFixed(2))).toBe(2.92);
  });

  test('the convention only touches human and child, and an animal pair is unaffected', async ({ page }) => {
    await openTool(page);
    const r = await engine(page, (E) => {
      const go = (s, t, hw) => E.convert({ sourceId: s, targetId: t, sourceWeightKg: E.findSpecies(s).weight,
        targetWeightKg: E.findSpecies(t).weight, dose: 10, unit: 'mg_kg', humanWeight: hw }).perKg;
      return {
        ratDogG: go('rat', 'dog', 'guidance'), ratDogE: go('rat', 'dog', 'entered'),
        childG: go('rat', 'child', 'guidance'), childE: go('rat', 'child', 'entered'),
        refs: E.SPECIES.filter((s) => E.isReferenceWeightSpecies(s)).map((s) => s.id)
      };
    });
    expect(r.ratDogE).toBeCloseTo(r.ratDogG, 12);
    // At its own reference weight the child also matches.
    expect(r.childE).toBeCloseTo(r.childG, 12);
    expect(r.refs).toEqual(['human', 'child']);
  });

  test('an unknown convention falls back to the guidance, so a typo cannot change a dose', async ({ page }) => {
    await openTool(page);
    const r = await engine(page, (E) => ['guidance', 'entered', 'nonsense', undefined, null, '']
      .map((hw) => { const c = E.convert({ sourceId: 'rat', targetId: 'human', sourceWeightKg: 0.15,
        targetWeightKg: 100, dose: 1, unit: 'mg_kg', humanWeight: hw }); return [c.convention, c.perKg]; }));
    const [guidance, entered, ...rest] = r;
    expect(guidance[0]).toBe('guidance');
    expect(entered[0]).toBe('entered');
    expect(entered[1]).toBeLessThan(guidance[1]);
    for (const [name, perKg] of rest) {
      expect(name).toBe('guidance');
      expect(perKg).toBeCloseTo(guidance[1], 12);
    }
  });

  test('the guidance-tested human span is reported but changes nothing', async ({ page }) => {
    await openTool(page);
    const r = await engine(page, (E) => {
      const go = (w, t) => E.convert({ sourceId: 'rat', targetId: t || 'human', sourceWeightKg: 0.15,
        targetWeightKg: w, dose: 1, unit: 'mg_kg' });
      return { span: E.GUIDANCE_TESTED_HUMAN_RANGE, ref: E.GUIDANCE_HUMAN_WEIGHT,
        at45: go(45).outsideTestedHumanRange, at50: go(50).outsideTestedHumanRange,
        at80: go(80).outsideTestedHumanRange, at81: go(81).outsideTestedHumanRange,
        child: go(20, 'child').outsideTestedHumanRange,
        perKg45: go(45).perKg, perKg100: go(100).perKg };
    });
    expect(r.span).toEqual([50, 80]);
    expect(r.ref).toBe(60);
    expect([r.at45, r.at50, r.at80, r.at81]).toEqual([true, false, false, true]);
    // The flag is about adult humans, not the child row.
    expect(r.child).toBe(false);
    // And it is a note only: the figure is unchanged.
    expect(r.perKg45).toBeCloseTo(r.perKg100, 12);
  });
});

test.describe('hed-calculator sources', () => {
  test('every source carries a citation, a link and what it backs', async ({ page }) => {
    await openTool(page);
    const sources = await engine(page, (E) => E.SOURCES);
    expect(sources.length).toBeGreaterThanOrEqual(4);
    const ids = sources.map((s) => s.id);
    expect(ids).toContain('fda2005');
    expect(ids).toContain('elmeliegy2021');
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of sources) {
      expect(s.citation.length, s.id).toBeGreaterThan(40);
      expect(s.url, s.id).toMatch(/^https:\/\//);
      expect(s.backs.length, s.id).toBeGreaterThan(0);
      // A source is either archived or says why not. Never silently absent.
      if (!s.file) expect(s.notArchived, s.id).toBeTruthy();
    }
  });

  test('each convention names a source that exists', async ({ page }) => {
    await openTool(page);
    const r = await engine(page, (E) => Object.values(E.HUMAN_CONVENTIONS)
      .map((c) => [c.id, c.source, Boolean(E.findSource(c.source)), c.note.length]));
    expect(r.length).toBe(2);
    for (const [id, source, exists, noteLen] of r) {
      expect(exists, `${id} cites ${source}`).toBe(true);
      expect(noteLen, id).toBeGreaterThan(40);
    }
  });

  test('the page renders the registry, archived state included', async ({ page }) => {
    await openTool(page);
    await page.locator('#sourcesFold').evaluate((el) => { el.open = true; });
    const entries = page.locator('#sourceList .source-entry');
    const count = await engine(page, (E) => E.SOURCES.length);
    await expect(entries).toHaveCount(count);
    await expect(entries.first()).toContainText('Estimating the Maximum Safe Starting Dose');
    await expect(entries.first()).toContainText('fda_2005_mrsd_guidance.pdf');
    // Freireich is not archived, and the page says so rather than implying it is.
    const freireich = entries.filter({ hasText: 'Freireich' });
    await expect(freireich).toContainText('Not archived');
    await expect(freireich).toContainText('quoted in the FDA 2005 guidance');
    // Links are real and open safely.
    const links = page.locator('#sourceList a');
    expect(await links.count()).toBeGreaterThanOrEqual(count);
    for (const a of await links.all()) {
      expect(await a.getAttribute('href')).toMatch(/^https:\/\//);
      expect(await a.getAttribute('rel')).toContain('noopener');
    }
  });
});

test.describe('hed-calculator page', () => {
  test('default rat to human: 50 mg/kg gives 8.108 mg/kg and the ledger shows it', async ({ page }) => {
    await openTool(page);
    await page.fill('#inputDose', '50');
    await expect(page.locator('#resHED')).toHaveText('8.108');
    await expect(page.locator('#resTotal')).toHaveText('486.5');
    await expect(page.locator('#resHEDLabel')).toHaveText('Human equivalent dose (HED)');
    await expect(page.locator('#ledgerText')).toContainText('50 × (6 / 37) = 8.108 mg/kg');
    await expect(page.locator('#methodAlert')).toBeHidden();
    await expect(page.locator('#forceStdWrapper')).toBeHidden();

    await page.check('#safetyFactor');
    await expect(page.locator('#resHED')).toHaveText('0.8108');
    await expect(page.locator('#resHEDLabel')).toContainText('MRSD');
    await expect(page.locator('#ledgerText')).toContainText('/ 10 = 0.8108 mg/kg');
  });

  test('a microgram dose is not printed as zero', async ({ page }) => {
    await openTool(page);
    await page.selectOption('#doseUnit', 'ug_kg');
    await page.fill('#inputDose', '5');
    await expect(page.locator('#resNorm')).toHaveText('0.005');
    await expect(page.locator('#resHED')).toHaveText('0.0008108');
    await expect(page.locator('#ledgerText')).toContainText('5 µg/kg = 0.005 mg/kg');
  });

  test('a heavier person changes the total, not the HED', async ({ page }) => {
    await openTool(page);
    await page.fill('#inputDose', '1');
    await expect(page.locator('#methodAlert')).toBeHidden();

    // 70 kg: inside the span the guidance tested, so still no notice at all.
    await page.fill('#tgtWeight', '70');
    await expect(page.locator('#resHED')).toHaveText('0.1622');
    await expect(page.locator('#resTotal')).toHaveText('11.35');
    await expect(page.locator('#methodAlert')).toBeHidden();
    await expect(page.locator('#tgtWeightNote')).toContainText('sets only the total');

    // 100 kg: the per-kg figure is unchanged, and the page says where the
    // guidance's own checking stopped rather than switching method.
    await page.fill('#tgtWeight', '100');
    await expect(page.locator('#resHED')).toHaveText('0.1622');
    await expect(page.locator('#resTotal')).toHaveText('16.22');
    const alert = page.locator('#methodAlert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('checked human weights of 50 to 80 kg');
    await expect(alert).toContainText('sets no working range for people');
  });

  test('the convention selector is visible, defaults to the guidance, and changes the figure', async ({ page }) => {
    await openTool(page);
    await page.fill('#inputDose', '1');
    await page.fill('#tgtWeight', '100');
    const select = page.locator('#humanWeight');
    await expect(select).toBeVisible();
    await expect(select).toHaveValue('guidance');
    await expect(page.locator('#conventionNote')).toContainText('does not change with the weight entered');
    await expect(page.locator('#resHED')).toHaveText('0.1622');
    await expect(page.locator('#tgtKm')).toHaveValue('37');

    await select.selectOption('entered');
    await expect(page.locator('#conventionNote')).toContainText('departs from the guidance');
    // km 37 x (100/60)^0.33 = 43.79, and the dose per kg falls to match.
    await expect(page.locator('#tgtKm')).toHaveValue('43.79');
    await expect(page.locator('#resHED')).toHaveText('0.137');
    await expect(page.locator('#resTotal')).toHaveText('13.7');
    await expect(page.locator('#ledgerText')).toContainText('(6 / 43.79)');
    await expect(page.locator('#methodAlert')).toContainText('departs from the guidance');
    await expect(page.locator('#tgtWeightNote')).toContainText('changes the dose per kg');

    // Back at 60 kg the two conventions agree, so the km returns to 37.
    await page.fill('#tgtWeight', '60');
    await expect(page.locator('#tgtKm')).toHaveValue('37');
    await expect(page.locator('#resHED')).toHaveText('0.1622');

    // An animal pair makes the setting inert, and the page says so.
    await page.selectOption('#tgtSpecies', 'dog');
    await expect(page.locator('#conventionNote')).toContainText('changes nothing for the species chosen');
  });

  test('an out-of-range animal shows both of the guidance methods', async ({ page }) => {
    await openTool(page);
    await page.selectOption('#srcSpecies', 'rabbit');
    await page.fill('#srcWeight', '4');
    await page.fill('#inputDose', '25');
    const alert = page.locator('#methodAlert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('outside the rabbit working range (0.9 to 3 kg)');
    await expect(alert).toContainText('standard km factor would give 8.108 mg/kg');
    await expect(page.locator('#resHED')).toHaveText('10.23');
    await expect(page.locator('#ledgerText')).toContainText('(4 / 60)^0.33');

    await expect(page.locator('#forceStdWrapper')).toBeVisible();
    await page.check('#forceStd');
    await expect(page.locator('#resHED')).toHaveText('8.108');
    await expect(alert).toContainText("guidance's formula for this weight would give 10.23 mg/kg");
  });

  test('a bad input names the field and clears the old calculation', async ({ page }) => {
    await openTool(page);
    await page.fill('#inputDose', '50');
    await expect(page.locator('#resHED')).toHaveText('8.108');

    await page.fill('#inputDose', '-3');
    await expect(page.locator('#formError')).toBeVisible();
    await expect(page.locator('#formError')).toContainText('Dose must be 0 or more');
    await expect(page.locator('#inputDose')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#resHED')).toHaveText('-');
    await expect(page.locator('#ledgerText')).not.toContainText('8.108');

    await page.fill('#inputDose', '50');
    await page.selectOption('#doseUnit', 'mmol_kg');
    await expect(page.locator('#mwGroup')).toBeVisible();
    await expect(page.locator('#formError')).toContainText('Molecular weight');
    await expect(page.locator('#mw')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#ledgerText')).not.toContainText('×');

    await page.fill('#mw', '0');
    await expect(page.locator('#formError')).toContainText('Molecular weight');
    await page.fill('#mw', '180');
    await expect(page.locator('#formError')).toBeHidden();
    await expect(page.locator('#resNorm')).toHaveText('9,000');
  });

  test('changing species with km unlocked loads that species, and the scaled km reproduces the 250 g rat', async ({ page }) => {
    await openTool(page);
    await page.fill('#inputDose', '75');
    await page.click('#srcLock');
    await expect(page.locator('#srcLock')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#methodAlert')).toContainText('Your own km is in use');

    await page.fill('#srcWeight', '0.25');
    await page.click('#srcCalcBtn');
    await expect(page.locator('#srcKm')).toHaveValue('7.102');
    await expect(page.locator('#resHED')).toHaveText('14.4');

    await page.fill('#srcKm', '9');
    await page.selectOption('#srcSpecies', 'dog');
    await expect(page.locator('#srcWeight')).toHaveValue('10');
    await expect(page.locator('#srcKm')).toHaveValue('20');
    await expect(page.locator('#srcLock')).toHaveAttribute('aria-pressed', 'true');

    await page.fill('#srcKm', '0');
    await expect(page.locator('#formError')).toContainText('Source km');

    await page.click('#srcLock');
    await expect(page.locator('#srcKm')).toHaveValue('20');
    await expect(page.locator('#formError')).toBeHidden();
    await expect(page.locator('#methodAlert')).toBeHidden();
  });

  test('methodology folds are native details and the linear-km text matches its arithmetic', async ({ page }) => {
    await openTool(page);
    for (const id of ['#eduFold', '#kmCalcFold']) {
      expect(await page.locator(id).evaluate((el) => el.tagName)).toBe('DETAILS');
      await page.locator(`${id} > summary`).focus();
      await page.keyboard.press('Enter');
      expect(await page.locator(id).evaluate((el) => el.open)).toBe(true);
    }
    await expect(page.locator('#eduRefTable tr').first()).toContainText('---');
    await expect(page.locator('#kmCalcFold')).toContainText('too high above the reference weight and too low below it');

    await page.selectOption('#calcSpecies', 'rat');
    await page.fill('#calcWeight', '0.3');
    await page.check('#calcAck');
    await page.click('#doCalcBtn');
    await expect(page.locator('#calcValPower')).toHaveText('7.54');
    await expect(page.locator('#calcValLinear')).toHaveText('12');
  });

  test('the child row warns it is reference only, on either side', async ({ page }) => {
    await openTool(page);
    const note = page.locator('#childNote');
    await expect(note).toBeHidden();

    // As the target.
    await page.selectOption('#tgtSpecies', 'child');
    await expect(note).toBeVisible();
    await expect(note).toContainText('Do not use this figure to dose a child');
    await expect(note).toContainText('provided for reference only since healthy children will rarely be volunteers');
    await expect(note).toContainText('do not apply allometric scaling to convert adult doses to children');
    await expect(note).toContainText('Pediatric dose selection is its own discipline');

    // The figure is still produced, so the warning is the only thing standing
    // between a reader and it. It must not depend on a dose being entered.
    await page.fill('#inputDose', '50');
    await expect(page.locator('#resHED')).toHaveText('12');
    await expect(note).toBeVisible();

    // And as the source, where the old page said nothing at all.
    await page.selectOption('#tgtSpecies', 'human');
    await expect(note).toBeHidden();
    await page.selectOption('#srcSpecies', 'child');
    await expect(note).toBeVisible();

    await page.selectOption('#srcSpecies', 'rat');
    await expect(note).toBeHidden();

    // The methodology fold carries the same point for a reader who prints it.
    await page.locator('#eduFold').evaluate((el) => { el.open = true; });
    await expect(page.locator('#eduFold')).toContainText('Nothing this page produces is usable for dosing a child');
  });

  test('the methodology and sources print open, and a reader-opened fold stays open', async ({ page }) => {
    await openTool(page);
    const state = () => page.evaluate(() => Object.fromEntries(
      ['eduFold', 'kmCalcFold', 'sourcesFold', 'scopeDisclaimer']
        .map((id) => [id, document.getElementById(id).open])));

    const before = await state();
    expect(before).toEqual({ eduFold: false, kmCalcFold: false, sourcesFold: false, scopeDisclaimer: false });

    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    const during = await state();
    for (const id of ['eduFold', 'kmCalcFold', 'sourcesFold']) expect(during[id], id).toBe(true);
    // The disclaimer prints from its own summary rather than being forced open.
    expect(during.scopeDisclaimer).toBe(false);

    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    expect(await state()).toEqual(before);

    // A fold the reader opened is not closed by printing.
    await page.locator('#sourcesFold > summary').click();
    await page.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); window.dispatchEvent(new Event('afterprint')); });
    await expect(page.locator('#sourcesFold')).toHaveAttribute('open', '');
    await expect(page.locator('#eduFold')).not.toHaveAttribute('open', '');
  });

  test('strict CSP and no inline handlers or styles', async ({ page }) => {
    await openTool(page);
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    const inline = await page.evaluate(() => [...document.querySelectorAll('*')].filter((el) =>
      el.hasAttribute('style') && el.closest('svg') === null || [...el.attributes].some((a) => a.name.startsWith('on'))).length);
    expect(inline).toBe(0);
  });

  test('calculator text clears WCAG AA in both themes', async ({ page }) => {
    await openTool(page);
    await page.selectOption('#srcSpecies', 'rabbit');
    await page.fill('#srcWeight', '4');
    await page.fill('#inputDose', '25');
    await page.click('#srcLock');
    await page.click('#srcLock');
    await page.locator('#kmCalcFold').evaluate((el) => { el.open = true; });
    await page.locator('#sourcesFold').evaluate((el) => { el.open = true; });
    await expectContrastAA(page, '#alertText p, .field-note, .res-label, .res-value, .res-sub, .ledger-title, ' +
      '.ledger-row, .safety-text, .ack-text, .sidebar-notes p, .precision-bar label, ' +
      '.source-citation, .source-state, .source-backs li, .source-footnote');

    // The child warning is the only thing standing between a reader and a
    // figure they must not use, so it is measured too.
    await page.selectOption('#tgtSpecies', 'child');
    await expectContrastAA(page, '#childNote strong, #childNote p');
    await page.fill('#inputDose', '-1');
    await expectContrastAA(page, '#formError');
  });
});
