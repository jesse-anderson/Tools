// Constraint Lab Graph Coloring teaching lesson specs: trace replay exactness,
// neighbor color lists, exact-k narration, cut-off trace behavior, folds, contrast, and 390 px layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/constraint-lab.html';

async function openColoringReady(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab && window.ConstraintLab.ready)),
    { timeout: 20_000 }
  ).toBe(true);
  await page.locator('#tab-coloring').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 20_000 }
  ).toBe('coloring');
}

test('Coloring tab opens on Grotzsch DSATUR lesson with folds closed, ringed node, and neighbor colors', async ({ page, baseURL }) => {
  await openColoringReady(page, baseURL);

  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }
  await expect(page.locator('#lessonHeading')).toContainText('DSATUR');
  await expect(page.locator('#traceStepMeta')).toContainText('Step 1 /');
  await expect(page.locator('#traceStepKind')).toHaveText('Start');

  // Step to the 4th color (red on v9, touching 3 different colors already).
  await page.locator('#btnJumpForced').click();
  await page.locator('#btnJumpForced').click();
  await page.locator('#btnJumpForced').click();
  await page.locator('#btnJumpForced').click();
  const v9Caption = await page.locator('#traceCaptionText').textContent();
  expect(v9Caption).toContain('Node v9 touches 3 different colors already');
  expect(v9Caption).toContain('blue');
  expect(v9Caption).toContain('amber');
  expect(v9Caption).toContain('green');
  expect(v9Caption).toContain('Smallest color not used by a neighbor: red');

  // Active node v9 is ringed in SVG and its neighbors are listed in the sidebar.
  await expect(page.locator('#visualStage g.cl-col-node.is-active[data-node="9"]')).toHaveCount(1);
  expect(await page.locator('#visualStage .cl-col-neighbor-row').count()).toBeGreaterThanOrEqual(3);

  // Switch via top picker to Grotzsch CP exact-k and verify k=3 failure narration.
  await page.locator('#coloringLessonPicker button[data-col-graph="grotzsch"][data-col-method="cp"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.method),
    { timeout: 15_000 }
  ).toBe('cp');

  // Step through k=1, k=2, k=3 (failed) and k=4 (valid).
  await page.locator('#btnStepFwd').click();
  expect(await page.locator('#traceCaptionText').textContent()).toContain('Try k = 1');
  await page.locator('#btnStepFwd').click();
  await page.locator('#btnStepFwd').click();
  const k3Text = await page.locator('#traceCaptionText').textContent();
  expect(k3Text).toContain('Try k = 3');
  expect(k3Text).toContain('failed');
  expect(k3Text).toContain('46 search nodes');

  await page.locator('#btnJumpGuess').click();
  const k4Text = await page.locator('#traceCaptionText').textContent();
  expect(k4Text).toContain('Try k = 4');
  expect(k4Text).toContain('found a valid 4-coloring');
});

test('Coloring lesson replay matches trace across all graphs and methods', async ({ page, baseURL }) => {
  await openColoringReady(page, baseURL);

  const report = await page.evaluate(async () => {
    const { engine, buildColoringLesson, loadAnchors } = window.ConstraintLab;
    const anchors = await loadAnchors();
    const out = [];

    for (const g of anchors.graphs) {
      const model = { name: g.name, numNodes: g.nodes, edges: g.edges };
      const methods = g.nodes > 20 ? ['greedy', 'dsatur', 'sat'] : ['greedy', 'dsatur', 'cp', 'sat'];
      for (const m of methods) {
        const greedyOrder = g.greedyInterleavedOrder || Array.from({ length: g.nodes }, (_, i) => i);
        const opt = m === 'greedy'
          ? { method: { type: 'greedy', order: greedyOrder }, traceBudget: 200 }
          : (m === 'dsatur' ? { method: { type: 'dsatur' }, traceBudget: 200 } : { method: { type: m, minimize: true }, traceBudget: 200 });
        const res = await engine.solveColoring(model, opt);
        const lesson = buildColoringLesson(model, res, { method: m, greedyOrder, triangles: g.triangles });
        const finalStep = lesson.steps.at(-1);
        out.push({
          name: `${g.name}-${m}`,
          steps: lesson.steps.length,
          exactnessIssues: lesson.exactnessIssues,
          lastKind: finalStep?.kind,
          coloredAtEnd: (finalStep?.colorsSoFar || []).filter((c) => c !== null).length,
          expectedNodes: g.nodes
        });
      }
    }
    return out;
  });

  for (const r of report) {
    expect(r.steps, `${r.name} steps`).toBeGreaterThan(2);
    expect(r.exactnessIssues, `${r.name} exactnessIssues`).toEqual([]);
    expect(r.lastKind, `${r.name} lastKind`).toBe('solution');
    expect(r.coloredAtEnd, `${r.name} coloredAtEnd`).toBe(r.expectedNodes);
  }
});

test('independent Coloring trace replay checks colorsSoFar, neighbor separation, and node/color naming on Petersen and Grotzsch', async ({ page, baseURL }) => {
  await openColoringReady(page, baseURL);

  const report = await page.evaluate(async () => {
    const { engine, buildColoringLesson, loadAnchors } = window.ConstraintLab;
    const anchors = await loadAnchors();

    const PALETTE_NAMES = ['blue', 'amber', 'green', 'red', 'purple', 'teal', 'pink', 'indigo'];
    const nameOfColor = (idx) => (idx < PALETTE_NAMES.length ? PALETTE_NAMES[idx] : `color ${idx + 1}`);

    function replayColoring(model, rawSteps) {
      const adj = Array.from({ length: model.numNodes }, () => []);
      for (const [u, v] of model.edges) {
        adj[u].push(v);
        adj[v].push(u);
      }
      let colors = new Array(model.numNodes).fill(null);
      const byRaw = new Map();
      byRaw.set(-1, [...colors]);
      const replayErrors = [];

      for (let i = 0; i < rawSteps.length; i++) {
        const st = rawSteps[i];
        const p = st.payload || {};
        if (st.kind === 'assign_color') {
          const u = p.node;
          const c = p.color;
          if (colors[u] !== null) {
            replayErrors.push({ rawIndex: i, err: 'recolored_node', u });
          }
          for (const nb of adj[u]) {
            if (colors[nb] === c) {
              replayErrors.push({ rawIndex: i, err: 'neighbor_same_color', u, nb, c });
            }
          }
          colors[u] = c;
          if (Array.isArray(p.colorsSoFar)) {
            if (p.colorsSoFar.length !== colors.length || p.colorsSoFar.some((v, idx) => v !== colors[idx])) {
              replayErrors.push({ rawIndex: i, err: 'colorsSoFar_mismatch', got: p.colorsSoFar, exp: [...colors] });
            }
          }
        } else if (st.kind === 'try_k' || st.kind === 'solution') {
          if (Array.isArray(p.colorsSoFar)) {
            colors = [...p.colorsSoFar];
            for (const [u, v] of model.edges) {
              if (colors[u] !== null && colors[u] !== undefined && colors[u] === colors[v]) {
                replayErrors.push({ rawIndex: i, err: 'edge_conflict', u, v, c: colors[u] });
              }
            }
          }
          if (st.kind === 'solution' && colors.some((c) => c === null || c === undefined)) {
            replayErrors.push({ rawIndex: i, err: 'uncolored_in_solution' });
          }
        }
        byRaw.set(i, [...colors]);
      }
      return { byRaw, replayErrors };
    }

    const targets = anchors.graphs.filter((g) => /petersen|grotzsch/i.test(g.name));
    const out = [];

    for (const g of targets) {
      const model = { name: g.name, numNodes: g.nodes, edges: g.edges };
      for (const m of ['greedy', 'dsatur', 'cp', 'sat']) {
        const greedyOrder = g.greedyInterleavedOrder || Array.from({ length: g.nodes }, (_, i) => i);
        const opt = m === 'greedy'
          ? { method: { type: 'greedy', order: greedyOrder }, traceBudget: 200 }
          : (m === 'dsatur' ? { method: { type: 'dsatur' }, traceBudget: 200 } : { method: { type: m, minimize: true }, traceBudget: 200 });
        const res = await engine.solveColoring(model, opt);
        const lesson = buildColoringLesson(model, res, { method: m, greedyOrder, triangles: g.triangles });
        const rawSteps = res.trace.steps;
        const { byRaw, replayErrors } = replayColoring(model, rawSteps);

        const colorArrayMismatches = [];
        const sentenceMismatches = [];

        for (let i = 0; i < lesson.steps.length; i++) {
          const st = lesson.steps[i];
          const rawIdx = st.rawRange[1];
          const expColors = byRaw.get(rawIdx);
          if (!expColors || !Array.isArray(st.colorsSoFar) || st.colorsSoFar.length !== expColors.length
            || st.colorsSoFar.some((v, idx) => v !== expColors[idx])) {
            colorArrayMismatches.push({ i, rawIdx, got: st.colorsSoFar, exp: expColors });
          }

          if (rawIdx >= 0 && rawSteps[rawIdx] && st.rawKind === rawSteps[rawIdx].kind) {
            const rp = rawSteps[rawIdx].payload || {};
            if (st.rawKind === 'assign_color') {
              const nodeTok = `v${rp.node}`;
              const colorTok = nameOfColor(rp.color);
              if (!st.sentence.includes(nodeTok) || !st.sentence.toLowerCase().includes(colorTok)) {
                sentenceMismatches.push({ i, nodeTok, colorTok, sentence: st.sentence });
              }
            } else if (st.rawKind === 'try_k') {
              const kTok = `k = ${rp.candidateK}`;
              if (!st.sentence.includes(kTok)) {
                sentenceMismatches.push({ i, kTok, sentence: st.sentence });
              }
            }
          }
        }

        out.push({
          name: `${g.name}-${m}`,
          steps: lesson.steps.length,
          replayErrors,
          colorArrayMismatches,
          sentenceMismatches
        });
      }
    }
    return out;
  });

  expect(report).toHaveLength(8);
  for (const r of report) {
    expect(r.steps, `${r.name} steps`).toBeGreaterThan(2);
    expect(r.replayErrors, `${r.name} replayErrors`).toEqual([]);
    expect(r.colorArrayMismatches, `${r.name} colorArrayMismatches`).toEqual([]);
    expect(r.sentenceMismatches, `${r.name} sentenceMismatches`).toEqual([]);
  }
});

test('Coloring cut-off trace with small traceBudget never reveals final coloring early', async ({ page, baseURL }) => {
  await openColoringReady(page, baseURL);

  const check = await page.evaluate(async () => {
    const { engine, buildColoringLesson, loadAnchors } = window.ConstraintLab;
    const anchors = await loadAnchors();
    const g = anchors.graphs.find((x) => x.name.toLowerCase().includes('grotzsch'));
    const model = { name: g.name, numNodes: g.nodes, edges: g.edges };
    const res = await engine.solveColoring(model, { method: { type: 'dsatur' }, traceBudget: 4 });
    const lesson = buildColoringLesson(model, res, { method: 'dsatur', triangles: g.triangles });
    const maxColored = Math.max(...lesson.steps.map((s) => (s.colorsSoFar || []).filter((c) => c !== null).length));
    return {
      truncated: res.trace.truncated,
      maxColored,
      totalNodes: g.nodes,
      anySolutionStep: lesson.steps.some((s) => s.kind === 'solution' || s.isSolution),
      lastKind: lesson.steps.at(-1)?.kind
    };
  });

  expect(check.truncated).toBe(true);
  expect(check.maxColored).toBeLessThan(check.totalNodes);
  expect(check.anySolutionStep).toBe(false);
  expect(check.lastKind).toBe('truncated');
});

test('Coloring lesson passes WCAG AA contrast in both themes and has no overflow at 390 px', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openColoringReady(page, baseURL);

  // Advance to v9 step so blue, amber, green, and red chips are all rendered.
  for (let k = 0; k < 4; k++) await page.locator('#btnJumpForced').click();

  const selectors = [
    '#traceCaptionText',
    '#traceStepKind',
    '#visualStage .cl-col-chip',
    '#visualStage .cl-col-decision-line',
    '#visualStage .cl-col-nb-name'
  ].join(', ');

  for (const theme of ['light', 'dark']) {
    const measured = await measureContrast(page, selectors, theme);
    expect(measured.length).toBeGreaterThan(6);
    for (const m of measured) {
      expect(
        m.pass,
        `Coloring ${theme} theme: "${m.text}" (${m.cls}) measures ${m.ratio}:1, needs ${m.need}:1`
      ).toBe(true);
    }

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${theme} 390px overflow`).toBeLessThanOrEqual(2);
  }
});
