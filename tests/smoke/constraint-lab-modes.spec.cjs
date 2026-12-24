// Constraint Lab mode-by-mode accuracy specs anchored outside the engine to
// data/constraint_lab/anchors.json and the verbatim SATLIB .cnf files.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly } = require('./helpers.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, 'data', 'constraint_lab');
const ANCHORS = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'anchors.json'), 'utf8'));
const UF20_RAW = fs.readFileSync(path.join(DATA_DIR, 'uf20-01.cnf'), 'utf8');
const UUF50_RAW = fs.readFileSync(path.join(DATA_DIR, 'uuf50-01.cnf'), 'utf8');
const PAGE = '/tools/constraint-lab.html';

async function openReady(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab && window.ConstraintLab.ready)),
    { timeout: 20_000 }
  ).toBe(true);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab.getState().result)),
    { timeout: 20_000 }
  ).toBe(true);
}

test('CP mode: N-Queens counts, Wikipedia Sudoku DOM solution, Inkala Regin vs Pairwise, and Worker Assignment', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // Setup controls, brute-force note, and counters now live inside the "Under the hood" fold.
  await page.locator('#foldUnderHood > summary').click();

  // Brute force note shows exact 8-Queens figures.
  await expect(page.locator('#cpBruteForceNote')).toContainText('16,777,216');
  await expect(page.locator('#cpBruteForceNote')).toContainText('92');

  // N-Queens counts 1..8 match OEIS A000170 anchors.
  const counts = await page.evaluate(async () => {
    const out = {};
    for (let n = 1; n <= 8; n++) {
      const built = await window.ConstraintLab.engine.buildNQueensCp(n);
      const res = await window.ConstraintLab.engine.solveCp(built.json, {
        findAllSolutions: true,
        maxSolutions: 1000,
        traceBudget: 0
      });
      out[String(n)] = res.solution?.solutionCount ?? 0;
    }
    return out;
  });
  for (let n = 1; n <= 8; n++) {
    expect(counts[String(n)]).toBe(ANCHORS.nQueensSolutionCounts[String(n)]);
  }

  // Wikipedia Sudoku: jump to final lesson step and verify all 81 cells match the external anchor solution.
  await page.locator('#cpPresetSelect').selectOption('sudoku_wiki');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().model?.name),
    { timeout: 15_000 }
  ).toContain('Sudoku');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.solution?.assignment?.r0c0),
    { timeout: 15_000 }
  ).toBe(5);
  await page.locator('#btnStepEnd').click();
  await expect.poll(
    () => page.locator('#visualStage .cl-sudoku-cell .cl-sudoku-val').count(),
    { timeout: 15_000 }
  ).toBe(81);

  const renderedDigits = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage .cl-sudoku-cell .cl-sudoku-val'))
      .map((el) => el.textContent.trim())
      .join('')
  );
  expect(renderedDigits).toBe(ANCHORS.sudoku[0].solution);
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');

  // Inkala 2012 comparison: Global Regin explores far fewer nodes than Pairwise.
  await page.locator('#cpPresetSelect').selectOption('sudoku_inkala');
  await page.locator('#cpCompareAllDiffBtn').click();
  await expect(page.locator('#secondaryPanel')).toBeVisible();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().secondaryData?.rows?.length ?? 0),
    { timeout: 20_000 }
  ).toBe(2);

  const comp = await page.evaluate(() => window.ConstraintLab.getState().secondaryData.rows.map((r) => ({
    label: r.label,
    nodes: r.stats.nodes,
    reginPrunings: r.stats.reginPrunings
  })));
  expect(comp[0].nodes).toBeLessThan(comp[1].nodes);
  expect(comp[0].reginPrunings).toBeGreaterThan(0);
  await expect(page.locator('#secondaryContent')).toContainText(String(comp[0].nodes));
  await expect(page.locator('#secondaryContent')).toContainText(String(comp[1].nodes));
  await expect(page.locator('#secondaryContent')).toContainText('fewest nodes');
  await expect(page.locator('#secondaryContent')).toContainText('not fastest wall time');

  // Worker Assignment optimization reaches OPTIMAL objective 13 (jump to final lesson step for end counters).
  await page.locator('#cpPresetSelect').selectOption('worker_assignment');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.solution?.objective),
    { timeout: 10_000 }
  ).toBe(13);
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#solveStatusBadge')).toHaveText('OPTIMAL');
  await expect(page.locator('#liveCounters')).toContainText('13');
});

test('SAT mode: verbatim SATLIB uf20/uuf50 with % trailer, PHP implication graph, CDCL vs DPLL, and AMO anchors', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  expect(UF20_RAW).toContain('\n%\n');
  expect(UUF50_RAW).toContain('\n%\n');

  await page.locator('#tab-sat').click();
  await expect(page.locator('#cpSatBridgePanel')).toBeVisible();
  await page.locator('#foldUnderHood > summary').click();

  // Pigeonhole PHP(4,3) UNSAT with verified RUP proof and implication graph on conflict step.
  await page.locator('#satPresetSelect').selectOption('php43');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.certificate?.kind),
    { timeout: 15_000 }
  ).toBe('sat_rup_unsat_proof');
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');
  await expect(page.locator('#certSummary')).toContainText('sat_rup_unsat_proof');

  // Jump to conflict from lesson Step 1 and verify implication graph SVG renders CONFLICT node.
  await page.locator('#visualStage button', { hasText: /Jump to Conflict/i }).click();
  await expect(page.locator('#visualStage svg text', { hasText: /^CONFLICT$/ })).toBeVisible();

  // SATLIB uf20-01.cnf (SAT)
  await page.locator('#satPresetSelect').selectOption('satlib_uf20');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.status),
    { timeout: 15_000 }
  ).toBe('OPTIMAL');
  await expect(page.locator('#certSummary')).toContainText('sat_model');
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');

  // SATLIB uuf50-01.cnf (UNSAT) and CDCL vs DPLL comparison
  await page.locator('#satPresetSelect').selectOption('satlib_uuf50');
  await page.locator('#satCompareAlgoBtn').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().secondaryData?.kind),
    { timeout: 20_000 }
  ).toBe('cdcl_dpll');
  await expect(page.locator('#certSummary')).toContainText('sat_rup_unsat_proof');
  const cdclVsDpll = await page.evaluate(() => window.ConstraintLab.getState().secondaryData.rows.map((r) => ({
    status: r.status,
    conflicts: r.stats.conflicts,
    learned: r.stats.learnedClauses
  })));
  expect(cdclVsDpll[0].status).toBe('INFEASIBLE');
  expect(cdclVsDpll[1].status).toBe('INFEASIBLE');
  expect(cdclVsDpll[0].conflicts).toBeLessThan(cdclVsDpll[1].conflicts);
  expect(cdclVsDpll[0].learned).toBeGreaterThan(0);
  await expect(page.locator('#secondaryContent')).toContainText('fewest conflicts');
  await expect(page.locator('#secondaryContent')).toContainText('not fastest wall time');

  // AMO encodings benchmark matches anchors.json for n=8 and n=100.
  await page.locator('#satCompareAmoBtn').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().secondaryData?.kind),
    { timeout: 20_000 }
  ).toBe('amo');
  const amo = ANCHORS.atMostOneEncodings;
  const sec = page.locator('#secondaryContent');
  await expect(sec).toContainText(`${amo.pairwise.n8[0]} / ${amo.pairwise.n8[1]}`);
  await expect(sec).toContainText(`${amo.pairwise.n100[0]} / ${amo.pairwise.n100[1]}`);
  await expect(sec).toContainText(`${amo.sequentialCounter.n8[0]} / ${amo.sequentialCounter.n8[1]}`);
  await expect(sec).toContainText(`${amo.sequentialCounter.n100[0]} / ${amo.sequentialCounter.n100[1]}`);
  await expect(sec).toContainText(`${amo.bitwise.n8[0]} / ${amo.bitwise.n8[1]}`);
  await expect(sec).toContainText(`${amo.bitwise.n100[0]} / ${amo.bitwise.n100[1]}`);

  // DIMACS export is available alongside OR-Tools Python inside the OR-Tools fold.
  await page.locator('#foldOrTools > summary').click();
  await page.locator('#exportFormatTabs button', { hasText: 'DIMACS CNF' }).click();
  await expect(page.locator('#exportCode')).toContainText('p cnf');
});

test('Coloring mode: Crown greedy=6 vs DSATUR/CP/SAT=2, Grotzsch=4, Petersen=3', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await page.locator('#tab-coloring').click();
  await page.locator('#foldUnderHood > summary').click();

  // Crown 6+6 with interleaved greedy order.
  await page.locator('#colPresetSelect').selectOption('crown');
  await page.locator('#colMethodSelect').selectOption('greedy');
  await page.locator('#colGreedyOrderSelect').selectOption('interleaved');
  await page.locator('#colRunAllBtn').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().secondaryData?.length ?? 0),
    { timeout: 15_000 }
  ).toBe(4);

  const crownAnchor = ANCHORS.graphs.find((g) => g.name.includes('crown'));
  const crownRows = await page.evaluate(() => window.ConstraintLab.getState().secondaryData.map((r) => ({
    key: r.methodKey,
    status: r.status,
    colors: r.numColors
  })));
  expect(crownRows.find((r) => r.key === 'greedy').colors).toBe(crownAnchor.greedyInterleavedColors);
  expect(crownRows.find((r) => r.key === 'greedy').status).toBe('FEASIBLE');
  expect(crownRows.find((r) => r.key === 'dsatur').colors).toBe(crownAnchor.dsaturColors);
  expect(crownRows.find((r) => r.key === 'cp').colors).toBe(crownAnchor.chromaticNumber);
  expect(crownRows.find((r) => r.key === 'cp').status).toBe('OPTIMAL');
  expect(crownRows.find((r) => r.key === 'sat').colors).toBe(crownAnchor.chromaticNumber);
  await expect(page.locator('#secondaryContent')).toContainText('upper bound');
  await expect(page.locator('#secondaryContent')).toContainText('proved optimal');
  await expect(page.locator('#secondaryContent')).toContainText('not fastest solve time');

  // Grotzsch (0 triangles, chromatic number 4).
  const grotzschAnchor = ANCHORS.graphs.find((g) => g.name.includes('Grotzsch'));
  await page.locator('#colPresetSelect').selectOption('grotzsch');
  await page.locator('#colMethodSelect').selectOption('cp');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.solution?.numColors),
    { timeout: 15_000 }
  ).toBe(grotzschAnchor.chromaticNumber);
  await expect(page.locator('#solveStatusBadge')).toHaveText('OPTIMAL');
  await expect(page.locator('#visualStage')).toContainText('0 triangles');

  // Petersen (chromatic number 3).
  const petAnchor = ANCHORS.graphs.find((g) => g.name === 'Petersen');
  await page.locator('#colPresetSelect').selectOption('petersen');
  await page.locator('#colMethodSelect').selectOption('sat');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.solution?.numColors),
    { timeout: 15_000 }
  ).toBe(petAnchor.chromaticNumber);
  await expect(page.locator('#solveStatusBadge')).toHaveText('OPTIMAL');
});

test('LP & MIP mode: Wyndor 36 with duals [0, 1.5, 1], Knapsack 26.5 vs 23 vs 25, and INFEASIBLE_OR_UNBOUNDED', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await page.locator('#tab-lpmip').click();
  await page.locator('#foldUnderHood > summary').click();

  // Wyndor LP
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.solution?.objective),
    { timeout: 15_000 }
  ).toBeCloseTo(ANCHORS.lp.optimum, 6);

  const wyndorSol = await page.evaluate(() => window.ConstraintLab.getState().result.solution);
  expect(wyndorSol.x[0]).toBeCloseTo(ANCHORS.lp.x[0], 6);
  expect(wyndorSol.x[1]).toBeCloseTo(ANCHORS.lp.x[1], 6);
  expect(wyndorSol.duals[0]).toBeCloseTo(ANCHORS.lp.duals[0], 6);
  expect(wyndorSol.duals[1]).toBeCloseTo(ANCHORS.lp.duals[1], 6);
  expect(wyndorSol.duals[2]).toBeCloseTo(ANCHORS.lp.duals[2], 6);

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#visualStage svg polygon')).toHaveCount(1);
  await expect(page.locator('#visualStage')).toContainText('plant_2: 1.5');
  await expect(page.locator('#visualStage')).toContainText('plant_3: 1');
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');
  await expect(page.locator('#certChecksList')).toContainText('strong_duality');

  // MathOpt export tab works inside the OR-Tools fold.
  await page.locator('#foldOrTools > summary').click();
  await page.locator('#exportFormatTabs button', { hasText: 'OR-Tools MathOpt' }).click();
  await expect(page.locator('#exportCode')).toContainText('from ortools.math_opt.python import mathopt');

  // Knapsack LP (26.5) vs Round-Down (23) vs MIP (25)
  await page.locator('#lpPresetSelect').selectOption('knapsack_mip');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().secondaryData?.mipRes?.solution?.objective),
    { timeout: 15_000 }
  ).toBeCloseTo(ANCHORS.knapsack.integerOptimum, 6);

  const knapCheck = await page.evaluate(() => {
    const s = window.ConstraintLab.getState().secondaryData;
    return {
      lpOpt: s.lpRes.solution.objective,
      roundDown: s.roundDownValue,
      mipOpt: s.mipRes.solution.objective
    };
  });
  expect(knapCheck.lpOpt).toBeCloseTo(ANCHORS.knapsack.lpRelaxationOptimum, 6);
  expect(knapCheck.roundDown).toBe(ANCHORS.knapsack.roundDownLpValue);
  expect(knapCheck.mipOpt).toBeCloseTo(ANCHORS.knapsack.integerOptimum, 6);
  await expect(page.locator('#secondaryContent')).toContainText('26.5');
  await expect(page.locator('#secondaryContent')).toContainText('23');
  await expect(page.locator('#secondaryContent')).toContainText('25');

  // INFEASIBLE_OR_UNBOUNDED MIP reported honestly
  await page.locator('#lpPresetSelect').selectOption('mip_iou');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.status),
    { timeout: 15_000 }
  ).toBe('INFEASIBLE_OR_UNBOUNDED');
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#solveStatusBadge')).toHaveText('INFEASIBLE_OR_UNBOUNDED');
  await expect(page.locator('#visualStage')).toContainText('INFEASIBLE_OR_UNBOUNDED');
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');
});

test('Flows & Cuts mode: CLRS max flow 23 and min cut, Bipartite Matching 4, Min-Cost Flow 150, Assignment 265', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await page.locator('#tab-flows').click();
  await page.locator('#foldUnderHood > summary').click();

  // CLRS Max Flow = 23, Min Cut = 23, source side = {s, v1, v2, v4}
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.solution?.maxFlow),
    { timeout: 15_000 }
  ).toBe(ANCHORS.maxFlow.maxFlow);

  const flowSol = await page.evaluate(() => window.ConstraintLab.getState().result.solution);
  expect(flowSol.minCutCapacity).toBe(ANCHORS.maxFlow.minCut);
  expect([...flowSol.sourceSide].sort()).toEqual([...ANCHORS.maxFlow.sourceSide].sort());
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#liveCounters')).toContainText('23');
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');

  // Verify S-side/T-side labels do not collide with any flow arc path.
  const labelCollisions = await page.evaluate(() => {
    const svg = document.querySelector('#visualStage svg');
    const labels = [...svg.querySelectorAll('text.cl-flow-node-anno')];
    const paths = [...svg.querySelectorAll('path[fill="none"]')];
    const hits = [];
    for (const lbl of labels) {
      const box = lbl.getBBox();
      for (const p of paths) {
        const len = p.getTotalLength();
        for (let s = 0; s <= 40; s++) {
          const pt = p.getPointAtLength((len * s) / 40);
          if (pt.x >= box.x - 1 && pt.x <= box.x + box.width + 1 && pt.y >= box.y - 1 && pt.y <= box.y + box.height + 1) {
            hits.push({ text: lbl.textContent, x: pt.x, y: pt.y });
            break;
          }
        }
      }
    }
    return { labelCount: labels.length, hits };
  });
  expect(labelCollisions.labelCount).toBe(6);
  expect(labelCollisions.hits).toEqual([]);

  // Toggle Residual Graph view
  await page.locator('#flowViewResidualBtn').click();
  await expect(page.locator('#visualStage')).toContainText('Residual Graph');
  await page.locator('#flowViewOriginalBtn').click();

  // Bipartite Matching = 4, Min Vertex Cover = 4
  await page.locator('#flowPresetSelect').selectOption('bipartite');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.solution?.matchingSize),
    { timeout: 15_000 }
  ).toBe(ANCHORS.bipartiteMatching.maximumMatching);
  const bmSol = await page.evaluate(() => window.ConstraintLab.getState().result.solution);
  expect(bmSol.minimumVertexCover.length).toBe(ANCHORS.bipartiteMatching.minimumVertexCover);
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');

  // Min-Cost Flow preset = 150
  await page.locator('#flowPresetSelect').selectOption('min_cost_flow');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.solution?.optimalCost),
    { timeout: 15_000 }
  ).toBe(150);
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');
  await expect(page.locator('#exportCode')).toContainText('min_cost_flow');

  // Linear Sum Assignment preset = 265
  await page.locator('#flowPresetSelect').selectOption('linear_assignment');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.solution?.optimalCost),
    { timeout: 15_000 }
  ).toBe(265);
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');
  await expect(page.locator('#visualStage')).toContainText('Assignment Cost Matrix');
});
