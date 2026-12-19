// Graph Clustering Phase 3 specs: agglomerative clustering (closed-neighborhood
// Jaccard/cosine with average/single/complete linkage) and Walktrap (Pons-Latapy
// without added self-loops), shared dendrogram merge adapter, log10 clamped axis,
// disconnected forests, resolution limit, tie-breaking, and strict-CSP worker runs.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly } = require('./helpers.cjs');

const PAGE = '/tools/graph-clustering.html';

async function openReady(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.GraphClustering && window.GraphClustering.ready)),
    { timeout: 15_000 }
  ).toBe(true);
}

async function waitForIdle(page, timeout = 25_000) {
  await expect.poll(
    () => page.evaluate(() => {
      const st = window.GraphClustering.getState();
      return !st.busy && Boolean(st.trace);
    }),
    { timeout }
  ).toBe(true);
}

test('agglomerative and walktrap match independent Karate and badly-connected references', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const res = await page.evaluate(() => {
    const { engine, SAMPLES } = window.GraphClustering;
    const karate = SAMPLES.karate();
    const bc = SAMPLES.badly_connected();
    const countK = (arr) => new Set(arr).size;

    const runAgg = (g, metric, linkage) => {
      const mem = engine.agglomerative(g.n, g.edges, metric, linkage, 1.0, 0);
      const q = engine.modularity(g.n, g.edges, mem, 1.0);
      const conn = engine.allCommunitiesConnected(g.n, g.edges, mem);
      const tr = engine.agglomerativeTrace(g.n, g.edges, metric, linkage, 1.0, 0, 1, 0);
      const heights = tr.dendrogram.map((m) => m.distance);
      return {
        k: countK(mem),
        q,
        conn,
        firstH: heights[0],
        lastH: heights[heights.length - 1],
        merges: tr.dendrogram.length
      };
    };

    const runWt = (g, steps) => {
      const mem = engine.walktrap(g.n, g.edges, steps, 1.0);
      const q = engine.modularity(g.n, g.edges, mem, 1.0);
      const conn = engine.allCommunitiesConnected(g.n, g.edges, mem);
      const tr = engine.walktrapTrace(g.n, g.edges, steps, 1.0, 1, 0);
      return {
        k: countK(mem),
        q,
        conn,
        firstCost: tr.dendrogram[0].distance,
        lastCost: tr.dendrogram[tr.dendrogram.length - 1].distance,
        merges: tr.dendrogram.length
      };
    };

    return {
      karateJacAvg: runAgg(karate, 0, 0),
      karateJacSgl: runAgg(karate, 0, 1),
      karateJacCmp: runAgg(karate, 0, 2),
      karateCosAvg: runAgg(karate, 1, 0),
      karateCosCmp: runAgg(karate, 1, 2),
      karateWt2: runWt(karate, 2),
      karateWt3: runWt(karate, 3),
      karateWt4: runWt(karate, 4),
      karateWt5: runWt(karate, 5),
      bcWt: [2, 3, 4, 5].map((t) => runWt(bc, t))
    };
  });

  // Karate agglomerative (anchored against scipy / independent closed-neighborhood linkage).
  expect(res.karateJacAvg.k).toBe(4);
  expect(res.karateJacAvg.q).toBeCloseTo(0.402038, 6);
  expect(res.karateJacAvg.firstH).toBeCloseTo(2 / 7, 6);
  expect(res.karateJacAvg.lastH).toBeCloseTo(0.955028, 6);
  expect(res.karateJacAvg.merges).toBe(33);

  expect(res.karateJacSgl.k).toBe(7);
  expect(res.karateJacSgl.q).toBeCloseTo(0.287475, 6);
  expect(res.karateJacSgl.conn).toBe(false);
  expect(res.karateJacSgl.lastH).toBeCloseTo(13 / 17, 6);

  expect(res.karateCosAvg.k).toBe(4);
  expect(res.karateCosAvg.q).toBeCloseTo(0.402038, 6);
  expect(res.karateCosAvg.firstH).toBeCloseTo(1 - 5 / Math.sqrt(35), 6);
  expect(res.karateCosAvg.lastH).toBeCloseTo(0.917519, 6);

  // Complete linkage best Q (do not anchor heights to scipy because of exact tie at 0.711325).
  expect(res.karateJacCmp.k).toBe(4);
  expect(res.karateJacCmp.q).toBeCloseTo(0.411160, 6);
  expect(res.karateCosCmp.k).toBe(4);
  expect(res.karateCosCmp.q).toBeCloseTo(0.411160, 6);

  // Karate Walktrap (anchored against independent Pons-Latapy without added self-loops).
  expect(res.karateWt2.k).toBe(3);
  expect(res.karateWt2.q).toBeCloseTo(0.374425, 6);
  expect(res.karateWt2.firstCost).toBeCloseTo(3.376969e-5, 9);
  expect(res.karateWt2.lastCost).toBeCloseTo(3.802182e-3, 7);

  expect(res.karateWt3.k).toBe(4);
  expect(res.karateWt3.q).toBeCloseTo(0.406969, 6);

  expect(res.karateWt4.k).toBe(3);
  expect(res.karateWt4.q).toBeCloseTo(0.374425, 6);
  expect(res.karateWt4.firstCost).toBeCloseTo(2.928943e-6, 10);
  expect(res.karateWt4.lastCost).toBeCloseTo(2.012823e-3, 7);

  expect(res.karateWt5.k).toBe(4);
  expect(res.karateWt5.q).toBeCloseTo(0.349030, 6);

  // Badly-connected bridge demo: Walktrap t = 2..5 finds 3 connected communities, Q = 0.655894.
  for (const run of res.bcWt) {
    expect(run.k).toBe(3);
    expect(run.q).toBeCloseTo(0.655894, 6);
    expect(run.conn).toBe(true);
  }
});

test('30-clique ring shows resolution limit (293/330) for agglomerative average and walktrap, and tie chaining for single/complete', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const ringCheck = await page.evaluate(() => {
    const { engine, SAMPLES } = window.GraphClustering;
    const ring = SAMPLES.ring_cliques();
    const countK = (arr) => new Set(arr).size;

    const evalAgg = (metric, linkage, gamma) => {
      const mem = engine.agglomerative(ring.n, ring.edges, metric, linkage, gamma, 0);
      return {
        k: countK(mem),
        q: engine.modularity(ring.n, ring.edges, mem, gamma),
        ari30: engine.adjustedRandIndex(ring.planted, mem)
      };
    };

    const evalWt = (steps, gamma) => {
      const mem = engine.walktrap(ring.n, ring.edges, steps, gamma);
      return {
        k: countK(mem),
        q: engine.modularity(ring.n, ring.edges, mem, gamma),
        ari30: engine.adjustedRandIndex(ring.planted, mem)
      };
    };

    return {
      aggJacAvg1: evalAgg(0, 0, 1.0),
      aggCosAvg1: evalAgg(1, 0, 1.0),
      aggJacSgl1: evalAgg(0, 1, 1.0),
      aggJacCmp1: evalAgg(0, 2, 1.0),
      aggCosSgl1: evalAgg(1, 1, 1.0),
      aggCosCmp1: evalAgg(1, 2, 1.0),
      aggJacAvg137: evalAgg(0, 0, 1.37),
      wt2: evalWt(2, 1.0),
      wt3: evalWt(3, 1.0),
      wt4: evalWt(4, 1.0),
      wt5: evalWt(5, 1.0),
      wt4_137: evalWt(4, 1.37)
    };
  });

  const expectedQ30 = 289 / 330;
  const expectedQ15 = 293 / 330;

  // Agglomerative average picks the 15 adjacent clique pairs (Q = 293/330).
  expect(ringCheck.aggJacAvg1.k).toBe(15);
  expect(ringCheck.aggJacAvg1.q).toBeCloseTo(expectedQ15, 6);
  expect(ringCheck.aggCosAvg1.k).toBe(15);
  expect(ringCheck.aggCosAvg1.q).toBeCloseTo(expectedQ15, 6);

  // Single and complete linkage chain the 30 cliques into k = 29, Q = 0.876566 through tie order.
  for (const r of [ringCheck.aggJacSgl1, ringCheck.aggJacCmp1, ringCheck.aggCosSgl1, ringCheck.aggCosCmp1]) {
    expect(r.k).toBe(29);
    expect(r.q).toBeCloseTo(0.876566, 6);
  }

  // Walktrap t = 2 and 5 match pairwise k = 15, Q = 293/330; t = 3 and 4 exceed 289/330 (ties).
  expect(ringCheck.wt2.k).toBe(15);
  expect(ringCheck.wt2.q).toBeCloseTo(expectedQ15, 6);
  expect(ringCheck.wt5.k).toBe(15);
  expect(ringCheck.wt5.q).toBeCloseTo(expectedQ15, 6);
  expect(ringCheck.wt3.q).toBeGreaterThan(expectedQ30);
  expect(ringCheck.wt4.q).toBeGreaterThan(expectedQ30);

  // Above gamma = 660/484 (~1.3636), both recover all 30 cliques exactly.
  expect(ringCheck.aggJacAvg137.k).toBe(30);
  expect(ringCheck.aggJacAvg137.ari30).toBeCloseTo(1.0, 6);
  expect(ringCheck.wt4_137.k).toBe(30);
  expect(ringCheck.wt4_137.ari30).toBeCloseTo(1.0, 6);
});

test('merge dendrogram adapter gives exact k and Q at every cut, handles capped frames, clamps walktrap costs, and builds disconnected forests', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const check = await page.evaluate(() => {
    const api = window.GraphClustering;
    const karate = api.SAMPLES.karate();

    function inspectAllCuts(g, trace, opts) {
      const tree = api.buildMergeDendrogram(trace, { ...opts, leafLabels: g.labels });
      const layout = api.layoutDendrogramTree(tree);

      let crossings = 0;
      let heightInversions = 0;
      function walk(node) {
        if (node.isLeaf) return;
        const kids = layout.orderedChildren.get(node);
        const ng = layout.nodeGeom.get(node);
        let prevMax = -1;
        for (const c of kids) {
          const cg = layout.nodeGeom.get(c);
          if (cg.spanMin <= prevMax) crossings++;
          if (ng.height < cg.height - 1e-12) heightInversions++;
          prevMax = cg.spanMax;
          walk(c);
        }
      }
      let rPrev = -1;
      for (const r of layout.roots) {
        const rg = layout.nodeGeom.get(r);
        if (rg.spanMin <= rPrev) crossings++;
        rPrev = rg.spanMax;
        walk(r);
      }

      let allCutsExact = true;
      let firstMismatch = null;
      for (let i = 0; i < tree.levels.length; i++) {
        const cut = api.cutDendrogramAtLevel(layout, i);
        const qEngine = api.engine.modularity(g.n, g.edges, cut.membership, 1.0);
        if (cut.k !== tree.levels[i].k || Math.abs(qEngine - tree.levels[i].modularity) > 1e-9) {
          allCutsExact = false;
          firstMismatch = { i, cutK: cut.k, lvlK: tree.levels[i].k, qEngine, lvlQ: tree.levels[i].modularity };
          break;
        }
      }

      const bestCut = api.cutDendrogramAtLevel(layout, tree.bestLevelIndex);
      const bestAri = api.engine.adjustedRandIndex(bestCut.membership, new Uint32Array(trace.membership));

      return {
        roots: tree.roots.length,
        levelCount: tree.levels.length,
        bestLevelIndex: tree.bestLevelIndex,
        bestK: bestCut.k,
        bestQ: bestCut.modularity,
        bestAri,
        clampedCount: tree.clampedCount,
        heightScale: tree.heightScale,
        axisLabel: tree.heightAxis.label,
        crossings,
        heightInversions,
        allCutsExact,
        firstMismatch
      };
    }

    // 1. Complete Karate traces for agglomerative and walktrap.
    const aggTr = api.engine.agglomerativeTrace(karate.n, karate.edges, 0, 0, 1.0, 0, 1, 0);
    const wtTr = api.engine.walktrapTrace(karate.n, karate.edges, 4, 1.0, 1, 0);

    // 2. Frame-capped traces (max_frames = 10) must still yield complete 34-level dendrograms.
    const aggCap = api.engine.agglomerativeTrace(karate.n, karate.edges, 0, 0, 1.0, 0, 1, 10);
    const wtCap = api.engine.walktrapTrace(karate.n, karate.edges, 4, 1.0, 1, 10);

    // 3. Disconnected graph: two triangles + one isolated node (n = 7).
    const disconn = {
      n: 7,
      edges: new Uint32Array([0, 1, 1, 2, 2, 0, 3, 4, 4, 5, 5, 3]),
      labels: ['0', '1', '2', '3', '4', '5', '6']
    };
    const aggDis = api.engine.agglomerativeTrace(disconn.n, disconn.edges, 0, 0, 1.0, 0, 1, 0);
    const wtDis = api.engine.walktrapTrace(disconn.n, disconn.edges, 4, 1.0, 1, 0);

    return {
      aggKarate: inspectAllCuts(karate, aggTr, { algorithm: 'agglomerative', metricName: 'Jaccard' }),
      wtKarate: inspectAllCuts(karate, wtTr, { algorithm: 'walktrap' }),
      aggCapFrames: aggCap.frames.length,
      aggCapTree: inspectAllCuts(karate, aggCap, { algorithm: 'agglomerative', metricName: 'Jaccard' }),
      wtCapFrames: wtCap.frames.length,
      wtCapTree: inspectAllCuts(karate, wtCap, { algorithm: 'walktrap' }),
      aggDisMerges: aggDis.dendrogram.length,
      aggDisTree: inspectAllCuts(disconn, aggDis, { algorithm: 'agglomerative', metricName: 'Jaccard' }),
      wtDisMerges: wtDis.dendrogram.length,
      wtDisTree: inspectAllCuts(disconn, wtDis, { algorithm: 'walktrap' })
    };
  });

  // Agglomerative Karate.
  expect(check.aggKarate.roots).toBe(1);
  expect(check.aggKarate.levelCount).toBe(34);
  expect(check.aggKarate.bestK).toBe(4);
  expect(check.aggKarate.bestQ).toBeCloseTo(0.402038, 6);
  expect(check.aggKarate.bestAri).toBeCloseTo(1.0, 6);
  expect(check.aggKarate.clampedCount).toBe(0);
  expect(check.aggKarate.heightScale).toBe('linear');
  expect(check.aggKarate.crossings).toBe(0);
  expect(check.aggKarate.heightInversions).toBe(0);
  expect(check.aggKarate.allCutsExact).toBe(true);

  // Walktrap Karate (t = 4): non-monotone costs clamped, log10 scale labeled.
  expect(check.wtKarate.roots).toBe(1);
  expect(check.wtKarate.levelCount).toBe(34);
  expect(check.wtKarate.bestK).toBe(3);
  expect(check.wtKarate.bestQ).toBeCloseTo(0.374425, 6);
  expect(check.wtKarate.bestAri).toBeCloseTo(1.0, 6);
  expect(check.wtKarate.clampedCount).toBeGreaterThan(0);
  expect(check.wtKarate.heightScale).toBe('log10');
  expect(check.wtKarate.axisLabel).toContain('log10');
  expect(check.wtKarate.axisLabel).toContain('clamped');
  expect(check.wtKarate.crossings).toBe(0);
  expect(check.wtKarate.heightInversions).toBe(0);
  expect(check.wtKarate.allCutsExact).toBe(true);

  // Capped frames (10) still produce complete 34-level trees from trace.dendrogram.
  expect(check.aggCapFrames).toBe(10);
  expect(check.aggCapTree.levelCount).toBe(34);
  expect(check.aggCapTree.allCutsExact).toBe(true);
  expect(check.wtCapFrames).toBe(10);
  expect(check.wtCapTree.levelCount).toBe(34);
  expect(check.wtCapTree.allCutsExact).toBe(true);

  // Disconnected graph: agglomerative yields 6 merges (1 root); walktrap yields 4 merges (3 roots).
  expect(check.aggDisMerges).toBe(6);
  expect(check.aggDisTree.roots).toBe(1);
  expect(check.aggDisTree.levelCount).toBe(7);
  expect(check.aggDisTree.allCutsExact).toBe(true);

  expect(check.wtDisMerges).toBe(4);
  expect(check.wtDisTree.roots).toBe(3);
  expect(check.wtDisTree.levelCount).toBe(5);
  expect(check.wtDisTree.bestK).toBe(3);
  expect(check.wtDisTree.bestQ).toBeCloseTo(0.5, 6);
  expect(check.wtDisTree.allCutsExact).toBe(true);
});

test('live UI drives agglomerative and walktrap in Web Worker with dendrogram cuts, deterministic ARI, null model, and accurate teaching copy', async ({ page, baseURL }) => {
  const runtimeErrors = [];
  page.on('pageerror', (err) => runtimeErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(msg.text());
  });

  await openReady(page, baseURL);

  // 1. Switch to Agglomerative via UI button.
  await page.click('#algoAgglomerative');
  await waitForIdle(page);

  await expect(page.locator('#agglomerativeControls')).toBeVisible();
  await expect(page.locator('#walktrapControls')).toBeHidden();
  await expect(page.locator('#dendrogramPanel')).toBeVisible();
  await expect(page.locator('#seedInput')).toBeDisabled();
  await expect(page.locator('#ariDeterministicNote')).toBeVisible();
  await expect(page.locator('#ariSweepBody')).toBeHidden();
  await expect(page.locator('#metricK')).toHaveText('4');
  await expect(page.locator('#metricQ')).toHaveText('0.4020');
  await expect(page.locator('#nullDrawsMeta')).toHaveText('8 rewired draws');

  // Switch linkage to Single (1): Karate becomes k = 7, Q = 0.2875, Disconnected (agglomerative message).
  await page.selectOption('#aggLinkageSelect', '1');
  await waitForIdle(page);
  await expect(page.locator('#metricK')).toHaveText('7');
  await expect(page.locator('#metricQ')).toHaveText('0.2875');
  await expect(page.locator('#metricConnected')).toHaveText('Disconnected');
  await expect(page.locator('#connectivityDetail')).toContainText('Agglomerative');

  // 2. Switch to Walktrap via UI button (default t = 4 on Karate -> k = 3, Q = 0.3744, clamped note).
  await page.click('#algoWalktrap');
  await waitForIdle(page);

  await expect(page.locator('#walktrapControls')).toBeVisible();
  await expect(page.locator('#agglomerativeControls')).toBeHidden();
  await expect(page.locator('#dendrogramPanel')).toBeVisible();
  await expect(page.locator('#seedInput')).toBeDisabled();
  await expect(page.locator('#ariDeterministicNote')).toBeVisible();
  await expect(page.locator('#metricK')).toHaveText('3');
  await expect(page.locator('#metricQ')).toHaveText('0.3744');
  await expect(page.locator('#metricConnected')).toHaveText('All connected');
  await expect(page.locator('#dendroReadout')).toContainText('clamped');
  await expect(page.locator('#nullDrawsMeta')).toHaveText('8 rewired draws');

  // Move dendrogram cut line by keyboard (ArrowDown -> k=4, Home -> k=1, End -> k=34, B -> k=3).
  const dendroCanvas = page.locator('#dendrogramCanvas');
  await dendroCanvas.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#metricK')).toHaveText('4');
  await expect(page.locator('#resetBestCutBtn')).toBeEnabled();

  await page.keyboard.press('Home');
  await expect(page.locator('#metricK')).toHaveText('1');
  await expect(page.locator('#metricQ')).toHaveText('0.0000');

  await page.keyboard.press('End');
  await expect(page.locator('#metricK')).toHaveText('34');
  await expect(page.locator('#metricQ')).toHaveText('-0.0498');

  await page.keyboard.press('b');
  await expect(page.locator('#metricK')).toHaveText('3');
  await expect(page.locator('#metricQ')).toHaveText('0.3744');
  await expect(page.locator('#resetBestCutBtn')).toBeDisabled();

  // Change Walktrap steps to t = 3 via public API / control -> k = 4, Q = 0.4070.
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'walktrap', steps: 3 });
  });
  await waitForIdle(page);
  await expect(page.locator('#walktrapStepsValue')).toHaveText('t = 3');
  await expect(page.locator('#metricK')).toHaveText('4');
  await expect(page.locator('#metricQ')).toHaveText('0.4070');

  // 3. Teaching copy checks for both new cards.
  const aggCard = page.locator('.gc-guide-card', { hasText: 'Agglomerative Clustering' });
  await expect(aggCard).toHaveCount(1);
  await expect(aggCard).toContainText('closed neighborhoods');
  await expect(aggCard).toContainText('Jaccard');
  await expect(aggCard).toContainText('cosine');
  await expect(aggCard).toContainText('smallest cluster index');
  await expect(aggCard).toContainText('29-community');

  const wtCard = page.locator('.gc-guide-card', { hasText: 'Walktrap: Random-Walk' });
  await expect(wtCard).toHaveCount(1);
  await expect(wtCard).toContainText('Pons and Latapy 2005');
  await expect(wtCard).toContainText('Ward');
  await expect(wtCard).toContainText('does not add a self-loop');
  await expect(wtCard).toContainText('igraph');
  await expect(wtCard).not.toContainText('0.3532');

  // 4. Theme toggle and 768px responsive layout hold cleanly with zero runtime errors.
  await page.click('[data-theme-toggle="light"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.click('[data-theme-toggle="dark"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.setViewportSize({ width: 768, height: 900 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
  expect(runtimeErrors).toEqual([]);
});
