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

test('independent Flows trace replay verifies residual paths, bottleneck/flowPushed, totals, and drawn min cut', async ({ page, baseURL }) => {
  await openFlowsReady(page, baseURL);

  const report = await page.evaluate(async () => {
    const { engine, buildFlowsLesson, loadAnchors } = window.ConstraintLab;
    const anchors = await loadAnchors();

    function replayFlow(model, res, presetKey) {
      const lesson = buildFlowsLesson(model, res, { presetKey });
      const rawSteps = res.trace.steps;
      const isMaxFlow = res.mode === 'flow' || res.mode === 'bipartite_matching';
      const sourceNode = res.mode === 'bipartite_matching' ? '__source' : (model.source || 's');
      const sinkNode = res.mode === 'bipartite_matching' ? '__sink' : (model.sink || 't');

      const arcs = new Map();
      const errors = [];
      let totalFlow = 0;
      let totalCost = 0;
      let remExcess = null;
      let replayedCutArcs = [];
      let replayedReach = [];

      for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        if (s.kind === 'init') {
          for (const a of p.arcFlows || []) {
            arcs.set(`${a.from}->${a.to}`, {
              from: a.from,
              to: a.to,
              capacity: a.capacity,
              flow: a.flow ?? 0,
              unitCost: a.unitCost ?? 0
            });
            if ((a.flow ?? 0) !== 0) errors.push({ rawIndex: i, err: 'nonzero_init_flow', arc: a });
          }
          totalFlow = p.totalFlow ?? 0;
          totalCost = p.totalCost ?? 0;
          remExcess = p.remainingExcess ?? null;
          continue;
        }

        if (s.kind === 'augment') {
          const path = p.augmentingPath || [];
          const amount = isMaxFlow ? p.bottleneck : p.flowPushed;
          if (!(amount > 0) || path.length < 2) {
            errors.push({ rawIndex: i, err: 'invalid_augment', amount, path });
            continue;
          }

          const traceArcMap = new Map((p.arcFlows || []).map((a) => [`${a.from}->${a.to}`, a.flow]));
          let minEdgeCap = Infinity;
          let computedUnitCost = 0;

          for (let k = 0; k < path.length - 1; k++) {
            const u = path[k];
            const v = path[k + 1];
            const fwd = arcs.get(`${u}->${v}`);
            const rev = arcs.get(`${v}->${u}`);
            const fwdCap = fwd ? (fwd.capacity - fwd.flow) : 0;
            const revCap = rev ? rev.flow : 0;

            // Choose forward or reverse edge according to the residual graph before this step.
            const fwdMatchesDelta = fwd && traceArcMap.get(`${u}->${v}`) === fwd.flow + amount;
            const revMatchesDelta = rev && traceArcMap.get(`${v}->${u}`) === rev.flow - amount;

            if (fwd && fwdCap >= amount && (fwdMatchesDelta || !revMatchesDelta)) {
              if (fwdCap < minEdgeCap) minEdgeCap = fwdCap;
              fwd.flow += amount;
              computedUnitCost += fwd.unitCost;
            } else if (rev && revCap >= amount) {
              if (revCap < minEdgeCap) minEdgeCap = revCap;
              rev.flow -= amount;
              computedUnitCost -= rev.unitCost;
            } else {
              errors.push({ rawIndex: i, err: 'hop_not_in_residual', u, v, fwdCap, revCap, amount });
            }
          }

          // Confirm replayed arc flows match the trace arcFlows snapshot exactly.
          for (const a of p.arcFlows || []) {
            const cur = arcs.get(`${a.from}->${a.to}`);
            if (!cur || cur.flow !== a.flow) {
              errors.push({ rawIndex: i, err: 'arc_flow_mismatch', key: `${a.from}->${a.to}`, replayed: cur?.flow, trace: a.flow });
            }
          }

          if (isMaxFlow) {
            if (minEdgeCap !== amount) {
              errors.push({ rawIndex: i, err: 'bottleneck_mismatch', minEdgeCap, amount });
            }
            totalFlow += amount;
            if (totalFlow !== p.totalFlow) {
              errors.push({ rawIndex: i, err: 'total_flow_mismatch', replayed: totalFlow, trace: p.totalFlow });
            }
          } else {
            if (amount > minEdgeCap) {
              errors.push({ rawIndex: i, err: 'pushed_exceeds_residual', amount, minEdgeCap });
            }
            if (Math.abs(computedUnitCost - (p.pathUnitCost ?? 0)) > 1e-6) {
              errors.push({ rawIndex: i, err: 'unit_cost_mismatch', computedUnitCost, trace: p.pathUnitCost });
            }
            totalCost += amount * computedUnitCost;
            remExcess -= amount;
            if (Math.abs(totalCost - (p.totalCost ?? 0)) > 1e-6) {
              errors.push({ rawIndex: i, err: 'total_cost_mismatch', replayed: totalCost, trace: p.totalCost });
            }
            if (remExcess !== p.remainingExcess) {
              errors.push({ rawIndex: i, err: 'excess_mismatch', replayed: remExcess, trace: p.remainingExcess });
            }
          }

          const lessonStep = lesson.steps.find((st) => st.rawRange[1] === i);
          if (!lessonStep) {
            errors.push({ rawIndex: i, err: 'missing_lesson_step' });
          } else if (lessonStep.bottleneck !== amount) {
            errors.push({ rawIndex: i, err: 'lesson_amount_mismatch', got: lessonStep.bottleneck, exp: amount });
          } else if (isMaxFlow && lessonStep.totalFlow !== totalFlow) {
            errors.push({ rawIndex: i, err: 'lesson_total_flow_mismatch', got: lessonStep.totalFlow, exp: totalFlow });
          } else if (!isMaxFlow && Math.abs((lessonStep.totalCost ?? 0) - totalCost) > 1e-6) {
            errors.push({ rawIndex: i, err: 'lesson_total_cost_mismatch', got: lessonStep.totalCost, exp: totalCost });
          }
          continue;
        }

        if (s.kind === 'min_cut') {
          // Independent BFS on the replayed residual network from sourceNode.
          const reach = new Set([sourceNode]);
          const q = [sourceNode];
          while (q.length > 0) {
            const u = q.shift();
            for (const a of arcs.values()) {
              if (a.from === u && a.capacity - a.flow > 0 && !reach.has(a.to)) {
                reach.add(a.to);
                q.push(a.to);
              }
              if (a.to === u && a.flow > 0 && !reach.has(a.from)) {
                reach.add(a.from);
                q.push(a.from);
              }
            }
          }
          if (reach.has(sinkNode)) {
            errors.push({ rawIndex: i, err: 'sink_still_reachable' });
          }
          replayedReach = [...reach].sort();
          const traceReach = [...(p.reachableFromSource || [])].sort();
          if (replayedReach.join(',') !== traceReach.join(',')) {
            errors.push({ rawIndex: i, err: 'reachable_mismatch', replayedReach, traceReach });
          }
          const cutArcs = [...arcs.values()].filter((a) => reach.has(a.from) && !reach.has(a.to));
          replayedCutArcs = cutArcs.map((a) => `${a.from}->${a.to}`).sort();
          const cutCap = cutArcs.reduce((sum, a) => sum + a.capacity, 0);
          if (cutCap !== totalFlow) {
            errors.push({ rawIndex: i, err: 'cut_cap_vs_flow', cutCap, totalFlow });
          }
          const lessonStep = lesson.steps.find((st) => st.rawRange[1] === i);
          const lessonReach = [...(lessonStep?.sourceSide || [])].sort();
          const lessonCutArcs = (lessonStep?.cutArcs || []).map((a) => `${a.from}->${a.to}`).sort();
          if (lessonReach.join(',') !== replayedReach.join(',')) {
            errors.push({ rawIndex: i, err: 'lesson_reach_mismatch', lessonReach, replayedReach });
          }
          if (lessonCutArcs.join(',') !== replayedCutArcs.join(',')) {
            errors.push({ rawIndex: i, err: 'lesson_cut_arcs_mismatch', lessonCutArcs, replayedCutArcs });
          }
        }
      }

      return { presetKey, steps: lesson.steps.length, errors, replayedReach, replayedCutArcs };
    }

    const mf = anchors.maxFlow;
    const mfModel = { name: mf.name, source: mf.source, sink: mf.sink, arcs: mf.edges.map(([from, to, capacity]) => ({ from, to, capacity })) };
    const mfRes = await engine.solveMaxFlow(mfModel, { traceBudget: 100 });

    const bm = anchors.bipartiteMatching;
    const bmModel = { name: 'Bipartite Matching (5x5)', left: bm.left, right: bm.right, edges: bm.edges };
    const bmRes = await engine.solveBipartiteMatching(bmModel, { traceBudget: 100 });

    const mcfBuilt = await engine.buildMinCostFlowPreset();
    const mcfRes = await engine.solveMinCostFlow(mcfBuilt.json, { traceBudget: 100 });

    const lsaBuilt = await engine.buildLinearSumAssignmentPreset();
    const lsaRes = await engine.solveLinearSumAssignment(lsaBuilt.json, { traceBudget: 100 });

    return [
      replayFlow(mfModel, mfRes, 'maxflow_clrs'),
      replayFlow(bmModel, bmRes, 'bipartite'),
      replayFlow(mcfBuilt.model, mcfRes, 'min_cost_flow'),
      replayFlow(lsaBuilt.model, lsaRes, 'linear_assignment')
    ];
  });

  for (const r of report) {
    expect(r.steps, `${r.presetKey} steps`).toBeGreaterThanOrEqual(4);
    expect(r.errors, `${r.presetKey} replay errors`).toEqual([]);
  }

  // Verify the drawn SVG cut arcs on the CLRS Min Cut step equal the independently replayed cut.
  await page.locator('#btnJumpGuess').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Min cut');
  const drawnCut = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage path[data-cut="true"]'))
      .map((el) => el.getAttribute('data-arc'))
      .sort()
  );
  expect(drawnCut).toEqual(report.find((r) => r.presetKey === 'maxflow_clrs').replayedCutArcs);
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
