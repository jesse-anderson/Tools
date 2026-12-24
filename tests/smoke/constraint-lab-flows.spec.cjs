// Constraint Lab Flows & Cuts teaching lesson specs: augmenting path and min-cut replay exactness,
// saturated-arc markings, min-cost flow narration, cut-off traces, closed folds, contrast, and 390 px layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/constraint-lab.html';

async function openFlowsReady(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab && window.ConstraintLab.ready)),
    { timeout: 20_000 }
  ).toBe(true);
  await page.locator('#tab-flows').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 20_000 }
  ).toBe('flows');
}

test('Flows tab opens on CLRS Max Flow lesson with folds closed, bottleneck narration, saturated arcs, and min cut', async ({ page, baseURL }) => {
  await openFlowsReady(page, baseURL);

  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }
  await expect(page.locator('#lessonHeading')).toContainText('Max Flow');
  await expect(page.locator('#traceStepMeta')).toContainText('Step 1 /');
  await expect(page.locator('#traceStepKind')).toHaveText('Start');
  await expect(page.locator('#visualStage [data-flow-metric="totalFlow"]')).toHaveText('0');
  await expect(page.locator('#visualStage path[data-cut="true"]')).toHaveCount(0);

  // Step 2 (first augmenting path): s, v1, v3, t carries 12, tightest arc v1 to v3, now saturated.
  await page.locator('#btnJumpForced').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Push flow');
  const aug1 = await page.locator('#traceCaptionText').textContent();
  expect(aug1).toContain('Path s, v1, v3, t can carry 12 more');
  expect(aug1).toContain('arc v1 to v3 is the tightest');
  expect(aug1).toContain('Total flow is now 12');
  await expect(page.locator('#visualStage [data-flow-metric="totalFlow"]')).toHaveText('12');
  await expect(page.locator('#visualStage path[data-arc="v1->v3"][data-saturated="true"]')).toHaveCount(1);

  // Jump to min cut: 23 is maximum, cut leaves {s, v1, v2, v4}, 3 cut arcs drawn.
  await page.locator('#btnJumpGuess').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Min cut');
  const cutText = await page.locator('#traceCaptionText').textContent();
  expect(cutText).toContain('No path from s to t is left in the residual network, so 23 is the maximum');
  expect(cutText).toContain('{s, v1, v2, v4}');
  await expect(page.locator('#visualStage path[data-cut="true"]')).toHaveCount(3);

  // Switch via top picker to Min-Cost Flow and verify cheapest path narration.
  await page.locator('#flowsLessonPicker button[data-flow-preset="min_cost_flow"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.presetKey),
    { timeout: 15_000 }
  ).toBe('min_cost_flow');
  await page.locator('#btnJumpForced').click();
  const mcf1 = await page.locator('#traceCaptionText').textContent();
  expect(mcf1).toContain('n0, n2, n3');
  expect(mcf1).toContain('unit cost 5');
  expect(mcf1).toContain('Total cost is now 25');
});

test('Flows lesson replay matches trace across Max Flow, Bipartite Matching, Min-Cost Flow, and Assignment', async ({ page, baseURL }) => {
  await openFlowsReady(page, baseURL);

  const report = await page.evaluate(async () => {
    const { engine, buildFlowsLesson, loadAnchors } = window.ConstraintLab;
    const anchors = await loadAnchors();
    const out = [];

    const mf = anchors.maxFlow;
    const mfModel = { name: mf.name, source: mf.source, sink: mf.sink, arcs: mf.edges.map(([from, to, capacity]) => ({ from, to, capacity })) };
    const mfRes = await engine.solveMaxFlow(mfModel, { traceBudget: 100 });
    out.push({ name: 'maxflow_clrs', lesson: buildFlowsLesson(mfModel, mfRes, { presetKey: 'maxflow_clrs' }) });

    const bm = anchors.bipartiteMatching;
    const bmModel = { name: 'Bipartite Matching (5x5)', left: bm.left, right: bm.right, edges: bm.edges };
    const bmRes = await engine.solveBipartiteMatching(bmModel, { traceBudget: 100 });
    out.push({ name: 'bipartite', lesson: buildFlowsLesson(bmModel, bmRes, { presetKey: 'bipartite' }) });

    const mcfBuilt = await engine.buildMinCostFlowPreset();
    const mcfRes = await engine.solveMinCostFlow(mcfBuilt.json, { traceBudget: 100 });
    out.push({ name: 'min_cost_flow', lesson: buildFlowsLesson(mcfBuilt.model, mcfRes, { presetKey: 'min_cost_flow' }) });

    const lsaBuilt = await engine.buildLinearSumAssignmentPreset();
    const lsaRes = await engine.solveLinearSumAssignment(lsaBuilt.json, { traceBudget: 100 });
    out.push({ name: 'linear_assignment', lesson: buildFlowsLesson(lsaBuilt.model, lsaRes, { presetKey: 'linear_assignment' }) });

    return out.map((o) => ({
      name: o.name,
      steps: o.lesson.steps.length,
      exactnessIssues: o.lesson.exactnessIssues,
      lastKind: o.lesson.steps.at(-1)?.kind
    }));
  });

  for (const r of report) {
    expect(r.steps, `${r.name} steps`).toBeGreaterThanOrEqual(4);
    expect(r.exactnessIssues, `${r.name} exactnessIssues`).toEqual([]);
  }
  expect(report.find((r) => r.name === 'maxflow_clrs').lastKind).toBe('min_cut');
  expect(report.find((r) => r.name === 'bipartite').lastKind).toBe('min_cut');
  expect(report.find((r) => r.name === 'min_cost_flow').lastKind).toBe('solution');
  expect(report.find((r) => r.name === 'linear_assignment').lastKind).toBe('solution');
});

test('Flows cut-off trace with small traceBudget never reveals final max flow or min cut early', async ({ page, baseURL }) => {
  await openFlowsReady(page, baseURL);

  const check = await page.evaluate(async () => {
    const { engine, buildFlowsLesson, loadAnchors } = window.ConstraintLab;
    const anchors = await loadAnchors();
    const mf = anchors.maxFlow;
    const mfModel = { name: mf.name, source: mf.source, sink: mf.sink, arcs: mf.edges.map(([from, to, capacity]) => ({ from, to, capacity })) };
    const mfRes = await engine.solveMaxFlow(mfModel, { traceBudget: 2 });
    const mfLesson = buildFlowsLesson(mfModel, mfRes, { presetKey: 'maxflow_clrs' });

    const mcfBuilt = await engine.buildMinCostFlowPreset();
    const mcfRes = await engine.solveMinCostFlow(mcfBuilt.json, { traceBudget: 2 });
    const mcfLesson = buildFlowsLesson(mcfBuilt.model, mcfRes, { presetKey: 'min_cost_flow' });

    return {
      mfTrunc: mfRes.trace.truncated,
      mfAnyCut: mfLesson.steps.some((s) => s.isMinCut || s.isSolution),
      mfMaxFlowShown: Math.max(...mfLesson.steps.map((s) => s.totalFlow ?? 0)),
      mfLastKind: mfLesson.steps.at(-1)?.kind,
      mcfTrunc: mcfRes.trace.truncated,
      mcfAnySol: mcfLesson.steps.some((s) => s.isSolution),
      mcfLastKind: mcfLesson.steps.at(-1)?.kind
    };
  });

  expect(check.mfTrunc).toBe(true);
  expect(check.mfAnyCut).toBe(false);
  expect(check.mfMaxFlowShown).toBeLessThan(23);
  expect(check.mfLastKind).toBe('truncated');

  expect(check.mcfTrunc).toBe(true);
  expect(check.mcfAnySol).toBe(false);
  expect(check.mcfLastKind).toBe('truncated');
});

test('Flows lesson passes WCAG AA contrast in both themes and has no overflow at 390 px', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFlowsReady(page, baseURL);

  await page.locator('#btnJumpGuess').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Min cut');

  const selectors = [
    '#traceCaptionText',
    '#traceStepKind',
    '#visualStage .cl-bound-label',
    '#visualStage .cl-bound-val',
    '#visualStage .cl-status-pill'
  ].join(', ');

  for (const theme of ['light', 'dark']) {
    const measured = await measureContrast(page, selectors, theme);
    expect(measured.length).toBeGreaterThan(6);
    for (const m of measured) {
      expect(m.pass, `Flows ${theme}: "${m.text}" (${m.cls}) ${m.ratio}:1 < ${m.need}:1`).toBe(true);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `Flows ${theme} 390px overflow`).toBeLessThanOrEqual(2);
  }
});
