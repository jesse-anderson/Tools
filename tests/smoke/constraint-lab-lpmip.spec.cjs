// Constraint Lab LP and MIP teaching lesson specs: simplex pivot replay exactness,
// feasible region vertex path, MIP branch-and-bound closure reasons, cut-off traces,
// folds closed, WCAG AA contrast in both themes, and 390 px layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/constraint-lab.html';

async function openLpMipReady(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab && window.ConstraintLab.ready)),
    { timeout: 20_000 }
  ).toBe(true);
  await page.locator('#tab-lpmip').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 20_000 }
  ).toBe('lp');
}

test('LP & MIP tab opens on Wyndor LP lesson with folds closed, vertex path, and honest Bland-rule pivot narration', async ({ page, baseURL }) => {
  await openLpMipReady(page, baseURL);

  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }
  await expect(page.locator('#lessonHeading')).toContainText('Simplex');
  await expect(page.locator('#traceStepMeta')).toContainText('Step 1 /');
  await expect(page.locator('#traceStepKind')).toHaveText('Start');

  // Optimal duals must NOT appear at Step 1 before the trace reaches the optimal step.
  await expect(page.locator('#visualStage .cl-lp-dual-summary')).toHaveCount(0);
  await expect(page.locator('#visualStage .cl-lp-current-vertex')).toHaveAttribute('data-vertex', '0,0');

  // Pivot #1: x enters via Bland's rule (+3 while y is +5), plant_1 (s_0) leaves with ratio 4, objective = 12 at (4, 0).
  await page.locator('#btnJumpForced').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Pivot');
  const p1 = await page.locator('#traceCaptionText').textContent();
  expect(p1).toContain('x is the first variable with a positive reduced cost (+3 per unit');
  expect(p1).toContain('plant_1');
  expect(p1).toContain('ratio 4');
  expect(p1).toContain('s_0 leaves');
  expect(p1).toContain('12');
  await expect(page.locator('#visualStage .cl-lp-current-vertex')).toHaveAttribute('data-vertex', '4,0');

  // Pivot #2: y enters (+5, fastest), plant_3 (s_2) leaves with ratio 3, objective = 27 at (4, 3).
  await page.locator('#btnJumpForced').click();
  const p2 = await page.locator('#traceCaptionText').textContent();
  expect(p2).toContain('y improves the objective fastest (+5 per unit)');
  expect(p2).toContain('plant_3');
  expect(p2).toContain('ratio 3');
  expect(p2).toContain('27');
  await expect(page.locator('#visualStage .cl-lp-current-vertex')).toHaveAttribute('data-vertex', '4,3');

  // Step to Optimal: duals appear only now.
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  await expect(page.locator('#visualStage .cl-lp-current-vertex')).toHaveAttribute('data-vertex', '2,6');
  await expect(page.locator('#visualStage .cl-lp-dual-summary')).toContainText('plant_2: 1.5');
});

test('MIP Knapsack lesson narrates branching, incumbent, bound cuts, and infeasible cuts accurately', async ({ page, baseURL }) => {
  await openLpMipReady(page, baseURL);

  await page.locator('#lpmipLessonPicker button[data-lp-preset="knapsack_mip"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('mip');
  await expect(page.locator('#traceStepKind')).toHaveText('Start');
  await expect(page.locator('#visualStage [data-mip-metric="incumbent"]')).toHaveText('None yet');

  // Step 1: root branches on fractional x_2.
  await page.locator('#btnStepFwd').click();
  const rootText = await page.locator('#traceCaptionText').textContent();
  expect(rootText).toContain('Node #0 (root)');
  expect(rootText).toContain('26.5');
  expect(rootText).toContain('x_2 <= 0');
  expect(rootText).toContain('x_2 >= 1');

  // Jump to incumbent: Node #5 sets incumbent 25.
  await page.locator('#btnJumpIncumbent').click();
  await expect(page.locator('#traceStepKind')).toHaveText('New best');
  const incText = await page.locator('#traceCaptionText').textContent();
  expect(incText).toContain('Node #5');
  expect(incText).toContain('25');
  await expect(page.locator('#visualStage [data-mip-metric="incumbent"]')).toHaveText('25');

  // Jump to first cut branch (bound cut) and next cut branch (infeasible cut).
  await page.locator('#btnJumpBound').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Bound cut');
  const cutBound = await page.locator('#traceCaptionText').textContent();
  expect(cutBound).toContain('LP bound 24.8');
  expect(cutBound).toContain('cannot beat the 25');
  expect(cutBound).toContain('cut');

  await page.locator('#btnJumpBound').click();
  const cutInf = await page.locator('#traceCaptionText').textContent();
  expect(cutInf).toContain('Node #8');
  expect(cutInf).toContain('infeasible LP relaxation');
  await expect(page.locator('#visualStage g[data-mip-node="8"][data-mip-state="pruned_infeasible"]')).toHaveCount(1);
});

test('LP and MIP lesson replay matches raw trace across all presets and larger 5-variable LP', async ({ page, baseURL }) => {
  await openLpMipReady(page, baseURL);

  const report = await page.evaluate(async () => {
    const { engine, buildLpMipLesson, loadAnchors } = window.ConstraintLab;
    const anchors = await loadAnchors();
    const out = [];

    const wyndor = (await engine.buildWyndorLp()).model;
    const wyRes = await engine.solveLp(wyndor, { maxPivots: 100, traceBudget: 200 });
    out.push({ name: 'wyndor-lp', lesson: buildLpMipLesson(wyndor, wyRes) });

    const knap = anchors.knapsack;
    const knapLp = (await engine.buildKnapsackMip(knap.values, knap.weights, knap.capacity, false)).model;
    const knapLpRes = await engine.solveLp(knapLp, { maxPivots: 100, traceBudget: 200 });
    out.push({ name: 'knapsack-5var-lp', lesson: buildLpMipLesson(knapLp, knapLpRes) });

    const knapMip = (await engine.buildKnapsackMip(knap.values, knap.weights, knap.capacity, true)).model;
    const knapMipRes = await engine.solveMip(knapMip, { maxNodes: 200, traceBudget: 200 });
    out.push({ name: 'knapsack-mip', lesson: buildLpMipLesson(knapMip, knapMipRes) });

    const infLp = {
      name: 'Infeasible LP',
      variables: [{ name: 'x', lb: 0, ub: null, integer: false }],
      constraints: [
        { name: 'upper_cap', terms: [['x', 1]], lb: null, ub: 1 },
        { name: 'lower_req', terms: [['x', 1]], lb: 3, ub: null }
      ],
      objective: { sense: 'maximize', terms: [['x', 1]], constant: 0 }
    };
    const infRes = await engine.solveLp(infLp, { maxPivots: 100, traceBudget: 200 });
    out.push({ name: 'infeasible-lp', lesson: buildLpMipLesson(infLp, infRes) });

    const unbLp = {
      name: 'Unbounded LP',
      variables: [
        { name: 'x', lb: 0, ub: null, integer: false },
        { name: 'y', lb: 0, ub: null, integer: false }
      ],
      constraints: [{ name: 'min_diff', terms: [['x', 1], ['y', -1]], lb: 0, ub: null }],
      objective: { sense: 'maximize', terms: [['x', 1], ['y', 1]], constant: 0 }
    };
    const unbRes = await engine.solveLp(unbLp, { maxPivots: 100, traceBudget: 200 });
    out.push({ name: 'unbounded-lp', lesson: buildLpMipLesson(unbLp, unbRes) });

    return out.map((o) => ({
      name: o.name,
      steps: o.lesson.steps.length,
      exactnessIssues: o.lesson.exactnessIssues,
      lastKind: o.lesson.steps.at(-1)?.kind
    }));
  });

  for (const r of report) {
    expect(r.steps, `${r.name} steps`).toBeGreaterThanOrEqual(2);
    expect(r.exactnessIssues, `${r.name} exactnessIssues`).toEqual([]);
  }
  expect(report.find((r) => r.name === 'wyndor-lp').lastKind).toBe('solution');
  expect(report.find((r) => r.name === 'knapsack-5var-lp').lastKind).toBe('solution');
  expect(report.find((r) => r.name === 'knapsack-mip').lastKind).toBe('solution');
  expect(report.find((r) => r.name === 'infeasible-lp').lastKind).toBe('infeasible');
  expect(report.find((r) => r.name === 'unbounded-lp').lastKind).toBe('unbounded');
});

test('LP and MIP cut-off traces with small traceBudget never reveal final answers early', async ({ page, baseURL }) => {
  await openLpMipReady(page, baseURL);

  const check = await page.evaluate(async () => {
    const { engine, buildLpMipLesson, loadAnchors } = window.ConstraintLab;
    const anchors = await loadAnchors();
    const wyndor = (await engine.buildWyndorLp()).model;
    const lpRes = await engine.solveLp(wyndor, { maxPivots: 100, traceBudget: 2 });
    const lpLesson = buildLpMipLesson(wyndor, lpRes);

    const knap = anchors.knapsack;
    const knapMip = (await engine.buildKnapsackMip(knap.values, knap.weights, knap.capacity, true)).model;
    const mipRes = await engine.solveMip(knapMip, { maxNodes: 200, traceBudget: 3 });
    const mipLesson = buildLpMipLesson(knapMip, mipRes);

    return {
      lpTrunc: lpRes.trace.truncated,
      lpAnySol: lpLesson.steps.some((s) => s.kind === 'solution' || s.isSolution),
      lpLastKind: lpLesson.steps.at(-1)?.kind,
      lpMaxObj: Math.max(...lpLesson.steps.map((s) => s.tableau?.objectiveValue ?? 0)),
      mipTrunc: mipRes.trace.truncated,
      mipAnySol: mipLesson.steps.some((s) => s.kind === 'solution' || s.isSolution),
      mipLastKind: mipLesson.steps.at(-1)?.kind,
      mipAnyIncumbent: mipLesson.steps.some((s) => s.incumbentObjective !== null && s.incumbentObjective !== undefined)
    };
  });

  expect(check.lpTrunc).toBe(true);
  expect(check.lpAnySol).toBe(false);
  expect(check.lpLastKind).toBe('truncated');
  expect(check.lpMaxObj).toBeLessThan(36);

  expect(check.mipTrunc).toBe(true);
  expect(check.mipAnySol).toBe(false);
  expect(check.mipLastKind).toBe('truncated');
  expect(check.mipAnyIncumbent).toBe(false);
});

test('LP and MIP lessons pass WCAG AA contrast in both themes and have no overflow at 390 px', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLpMipReady(page, baseURL);

  // Check LP pivot step
  await page.locator('#btnJumpForced').click();
  const lpSelectors = [
    '#traceCaptionText',
    '#traceStepKind',
    '#visualStage .cl-bound-label',
    '#visualStage .cl-bound-val',
    '#visualStage .cl-tableau-table th',
    '#visualStage .cl-tableau-table td'
  ].join(', ');

  for (const theme of ['light', 'dark']) {
    const measured = await measureContrast(page, lpSelectors, theme);
    expect(measured.length).toBeGreaterThan(10);
    for (const m of measured) {
      expect(m.pass, `LP ${theme}: "${m.text}" (${m.cls}) ${m.ratio}:1 < ${m.need}:1`).toBe(true);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `LP ${theme} 390px overflow`).toBeLessThanOrEqual(2);
  }

  // Check MIP bound-cut step
  await page.locator('#lpmipLessonPicker button[data-lp-preset="knapsack_mip"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('mip');
  await page.locator('#btnJumpBound').click();

  const mipSelectors = [
    '#traceCaptionText',
    '#traceStepKind',
    '#visualStage .cl-bound-label',
    '#visualStage .cl-bound-val'
  ].join(', ');

  for (const theme of ['light', 'dark']) {
    const measured = await measureContrast(page, mipSelectors, theme);
    expect(measured.length).toBeGreaterThan(4);
    for (const m of measured) {
      expect(m.pass, `MIP ${theme}: "${m.text}" (${m.cls}) ${m.ratio}:1 < ${m.need}:1`).toBe(true);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `MIP ${theme} 390px overflow`).toBeLessThanOrEqual(2);
  }
});
