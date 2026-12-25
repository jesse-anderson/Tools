// Graph Clustering Phase 2 specs: Girvan-Newman, shared dendrogram, draggable/keyboard
// cut line, Web Worker under strict CSP, size cap, deterministic ARI panel, and null model.
// Reference modularity and partition values are anchored against networkx girvan_newman
// and closed-form invariants rather than read back from the engine.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, expectContrastAA } = require('./helpers.cjs');

const PAGE = '/tools/graph-clustering.html';

// Reference values from networkx girvan_newman on Zachary's Karate Club (gamma = 1.0).
const KARATE_NX_Q_BY_K = {
  2: 0.359961,
  3: 0.348784,
  4: 0.363248,
  5: 0.401298,
  6: 0.392505,
  7: 0.376233,
  8: 0.358317,
  9: 0.341716
};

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

test('Girvan-Newman runs in Web Worker under strict CSP and matches networkx Karate reference', async ({ page, baseURL }) => {
  const runtimeErrors = [];
  page.on('pageerror', (err) => runtimeErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(msg.text());
  });

  await openReady(page, baseURL);

  // Switch to Girvan-Newman through the live UI button (runs in Web Worker).
  await page.click('#algoGirvanNewman');
  await waitForIdle(page);

  expect(runtimeErrors).toEqual([]);

  const result = await page.evaluate(() => {
    const api = window.GraphClustering;
    const st = api.getState();
    const karate = st.graph;
    const direct = api.engine.girvanNewman(karate.n, karate.edges, 1.0);
    const splits = st.trace.frames.filter((f) => f.phase === 'split');
    const qByK = {};
    for (const f of splits) {
      qByK[f.num_communities] = f.modularity;
    }

    // First split (k = 2): removed edge count, cluster sizes, and differences vs bundled split.
    const firstSplit = splits[0];
    const sizesMap = new Map();
    for (const c of firstSplit.membership) {
      sizesMap.set(c, (sizesMap.get(c) || 0) + 1);
    }
    const firstSizes = [...sizesMap.values()].sort((a, b) => a - b);
    const c0 = firstSplit.membership[0];
    const diffNodes = [];
    for (let i = 0; i < karate.n; i++) {
      const side = firstSplit.membership[i] === c0 ? 0 : 1;
      if (side !== api.SAMPLES.KARATE_PUBLISHED_SPLIT[i]) diffNodes.push(i);
    }
    const firstAri = api.engine.adjustedRandIndex(
      api.SAMPLES.KARATE_PUBLISHED_SPLIT,
      new Uint32Array(firstSplit.membership)
    );

    return {
      algorithm: st.algorithm,
      splitCount: splits.length,
      bestK: st.directCommunities,
      bestQ: st.directQ,
      connected: st.connected,
      matchesDirect: st.directMembership.every((v, i) => v === direct[i]),
      qByK,
      firstRemovedCount: firstSplit.removed_edges.length,
      firstSizes,
      diffNodes,
      firstAri,
      stability: st.stability,
      nullModel: st.nullModel
    };
  });

  expect(result.algorithm).toBe('girvan_newman');
  expect(result.splitCount).toBe(33);
  expect(result.bestK).toBe(5);
  expect(result.bestQ).toBeCloseTo(0.401298, 6);
  expect(result.connected).toBe(true);
  expect(result.matchesDirect).toBe(true);

  for (const [kStr, expectedQ] of Object.entries(KARATE_NX_Q_BY_K)) {
    expect(result.qByK[Number(kStr)]).toBeCloseTo(expectedQ, 5);
  }

  expect(result.firstRemovedCount).toBe(11);
  expect(result.firstSizes).toEqual([15, 19]);
  expect(result.diffNodes).toEqual([2, 8]);
  expect(result.firstAri).toBeCloseTo(0.771725, 5);

  // ARI panel reports determinism instead of running a meaningless seed sweep.
  expect(result.stability.deterministic).toBe(true);
  await expect(page.locator('#ariDeterministicNote')).toBeVisible();
  await expect(page.locator('#ariDeterministicNote')).toContainText('1.0 by construction');
  await expect(page.locator('#ariSweepBody')).toBeHidden();
  await expect(page.locator('#seedInput')).toBeDisabled();

  // Null model runs budgeted draws in worker and renders factual readout.
  expect(result.nullModel.numDraws).toBe(8);
  expect(result.nullModel.realQ).toBeCloseTo(0.401298, 6);
  expect(result.nullModel.nullQMean).toBeGreaterThanOrEqual(result.nullModel.nullQMin - 1e-12);
  expect(result.nullModel.nullQMean).toBeLessThanOrEqual(result.nullModel.nullQMax + 1e-12);
  await expect(page.locator('#nullDrawsMeta')).toHaveText('8 rewired draws');
  await expect(page.locator('#nullVerdict')).toContainText('degree-matched null draws');
});

test('dendrogram cuts match every split frame, have no crossings, support keyboard cuts, and handle disconnected graphs', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  await page.click('#algoGirvanNewman');
  await waitForIdle(page);

  await expect(page.locator('#dendrogramPanel')).toBeVisible();
  await expect(page.locator('#metricK')).toHaveText('5');
  await expect(page.locator('#metricQ')).toHaveText('0.4013');
  await expect(page.locator('#resetBestCutBtn')).toBeDisabled();

  // Verify every cut level (k = 1..34) matches the corresponding init/split frame and no branches cross.
  const treeCheck = await page.evaluate(() => {
    const api = window.GraphClustering;
    const st = api.getState();
    const tree = st.dendrogram;
    const layout = api.layoutDendrogramTree(tree);
    const refFrames = [
      st.trace.frames.find((f) => f.phase === 'init'),
      ...st.trace.frames.filter((f) => f.phase === 'split')
    ];

    let crossings = 0;
    let heightViolations = 0;
    function walk(node) {
      if (node.isLeaf) return;
      const kids = layout.orderedChildren.get(node);
      const ng = layout.nodeGeom.get(node);
      let prevMax = -1;
      for (const c of kids) {
        const cg = layout.nodeGeom.get(c);
        if (cg.spanMin <= prevMax) crossings++;
        if (ng.height <= cg.height) heightViolations++;
        prevMax = cg.spanMax;
        walk(c);
      }
    }
    let rootPrevMax = -1;
    for (const r of layout.roots) {
      const rg = layout.nodeGeom.get(r);
      if (rg.spanMin <= rootPrevMax) crossings++;
      rootPrevMax = rg.spanMax;
      walk(r);
    }

    let allExact = true;
    let mismatch = null;
    for (let i = 0; i < tree.levels.length; i++) {
      const cut = api.cutDendrogramAtLevel(layout, i);
      const refMem = new Uint32Array(refFrames[i].membership);
      const ari = api.engine.adjustedRandIndex(cut.membership, refMem);
      if (Math.abs(ari - 1.0) > 1e-9 || cut.k !== refFrames[i].num_communities) {
        allExact = false;
        mismatch = { level: i, cutK: cut.k, refK: refFrames[i].num_communities, ari };
        break;
      }
    }

    return {
      levelCount: tree.levels.length,
      bestLevelIndex: tree.bestLevelIndex,
      defaultCutK: st.dendrogramCut.k,
      defaultCutQ: st.dendrogramCut.modularity,
      leafCount: layout.leafOrder.length,
      uniqueLeaves: new Set(layout.leafOrder).size,
      crossings,
      heightViolations,
      allExact,
      mismatch
    };
  });

  expect(treeCheck.levelCount).toBe(34);
  expect(treeCheck.bestLevelIndex).toBe(4);
  expect(treeCheck.defaultCutK).toBe(5);
  expect(treeCheck.defaultCutQ).toBeCloseTo(0.401298, 6);
  expect(treeCheck.leafCount).toBe(34);
  expect(treeCheck.uniqueLeaves).toBe(34);
  expect(treeCheck.crossings).toBe(0);
  expect(treeCheck.heightViolations).toBe(0);
  expect(treeCheck.allExact).toBe(true);

  // Move the cut line by keyboard: focus canvas, ArrowUp x3 from k=5 (level 4) to k=2 (level 1).
  const dendroCanvas = page.locator('#dendrogramCanvas');
  await dendroCanvas.focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');

  await expect(dendroCanvas).toHaveAttribute('aria-valuenow', '1');
  await expect(page.locator('#metricK')).toHaveText('2');
  await expect(page.locator('#metricQ')).toHaveText('0.3600');
  await expect(page.locator('#metricPlantedAri')).toContainText('0.7717');
  await expect(page.locator('#dendroCutMeta')).toContainText('best Q = 0.4013 at k = 5');
  await expect(page.locator('#resetBestCutBtn')).toBeEnabled();

  // ArrowDown once -> k=3, Q=0.3488; Home -> k=1, Q=0.0000; End -> k=34, Q=-0.0498; B -> best Q (k=5).
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#metricK')).toHaveText('3');
  await expect(page.locator('#metricQ')).toHaveText('0.3488');

  await page.keyboard.press('Home');
  await expect(page.locator('#metricK')).toHaveText('1');
  await expect(page.locator('#metricQ')).toHaveText('0.0000');

  await page.keyboard.press('End');
  await expect(page.locator('#metricK')).toHaveText('34');
  await expect(page.locator('#metricQ')).toHaveText('-0.0498');

  await page.keyboard.press('b');
  await expect(page.locator('#metricK')).toHaveText('5');
  await expect(page.locator('#metricQ')).toHaveText('0.4013');
  await expect(page.locator('#resetBestCutBtn')).toBeDisabled();

  // Drag the cut line downward by pointer and verify k increases and reset button restores best Q.
  const box = await dendroCanvas.boundingBox();
  expect(box).not.toBeNull();
  const dragX = box.x + box.width * 0.35;
  await page.mouse.move(dragX, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(dragX, box.y + box.height * 0.72, { steps: 6 });
  await page.mouse.up();

  const draggedK = Number(await page.locator('#metricK').textContent());
  expect(draggedK).toBeGreaterThan(10);
  await expect(page.locator('#resetBestCutBtn')).toBeEnabled();
  await page.click('#resetBestCutBtn');
  await expect(page.locator('#metricK')).toHaveText('5');
  await expect(page.locator('#metricQ')).toHaveText('0.4013');

  // Multi-component disconnected graph: 2 triangles + 1 edge (3 initial components).
  const disconnectedEdges = [
    'A,B', 'B,C', 'C,A',
    'D,E', 'E,F', 'F,D',
    'G,H'
  ].join('\n');

  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', disconnectedEdges);
  await page.click('#applyCustomBtn');
  await waitForIdle(page);

  const forestCheck = await page.evaluate(() => {
    const api = window.GraphClustering;
    const st = api.getState();
    const tree = st.dendrogram;
    const layout = api.layoutDendrogramTree(tree);
    const refFrames = [
      st.trace.frames.find((f) => f.phase === 'init'),
      ...st.trace.frames.filter((f) => f.phase === 'split')
    ];
    const allMatch = tree.levels.every((_, i) => {
      const cut = api.cutDendrogramAtLevel(layout, i);
      const ari = api.engine.adjustedRandIndex(cut.membership, new Uint32Array(refFrames[i].membership));
      return Math.abs(ari - 1.0) < 1e-9 && cut.k === refFrames[i].num_communities;
    });
    return {
      roots: tree.roots.length,
      bestLevelIndex: tree.bestLevelIndex,
      bestK: st.dendrogramCut.k,
      levelKs: tree.levels.map((l) => l.k),
      allMatch
    };
  });

  expect(forestCheck.roots).toBe(3);
  expect(forestCheck.bestLevelIndex).toBe(0);
  expect(forestCheck.bestK).toBe(3);
  expect(forestCheck.levelKs).toEqual([3, 4, 5, 6, 7, 8]);
  expect(forestCheck.allMatch).toBe(true);
});

test('Girvan-Newman shows resolution limit on 30xK5 ring and stays connected on badly-connected demo', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // 1. Ring of 30 K5 cliques at gamma = 1.0 (resolution limit: k = 16, Q = 0.887071 > 289/330).
  await page.selectOption('#sampleSelect', 'ring_cliques');
  await page.click('#algoGirvanNewman');
  await waitForIdle(page, 30_000);

  const ring1 = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return {
      k: st.directCommunities,
      q: st.directQ,
      connected: st.connected,
      nullDraws: st.nullModel.numDraws
    };
  });
  expect(ring1.k).toBe(16);
  expect(ring1.q).toBeCloseTo(0.887071, 5);
  expect(ring1.q).toBeGreaterThan(289 / 330);
  expect(ring1.connected).toBe(true);
  expect(ring1.nullDraws).toBe(3);

  // 2. Ring of 30 K5 cliques at gamma = 1.37 -> k = 30, ARI = 1.0 against the 30 cliques.
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'girvan_newman', resolution: 1.37 });
  });
  await waitForIdle(page, 30_000);

  const ring137 = await page.evaluate(() => {
    const api = window.GraphClustering;
    const st = api.getState();
    const ari = api.engine.adjustedRandIndex(st.graph.planted, new Uint32Array(st.directMembership));
    return { k: st.directCommunities, ari };
  });
  expect(ring137.k).toBe(30);
  expect(ring137.ari).toBeCloseTo(1.0, 6);

  // 3. Badly-connected bridge demo at gamma = 1.0 -> k = 3, Q = 0.655894, all connected.
  await page.selectOption('#sampleSelect', 'badly_connected');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'girvan_newman', resolution: 1.0 });
  });
  await waitForIdle(page, 20_000);

  const bc = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return { k: st.directCommunities, q: st.directQ, connected: st.connected };
  });
  expect(bc.k).toBe(3);
  expect(bc.q).toBeCloseTo(0.655894, 5);
  expect(bc.connected).toBe(true);
  await expect(page.locator('#metricConnected')).toHaveText('All connected');
});

test('graphs over the 500-edge cap disable Girvan-Newman with an explicit explanation instead of hiding it', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // Start on Girvan-Newman on Karate so we also test fallback when loading an oversized graph.
  await page.click('#algoGirvanNewman');
  await waitForIdle(page);
  await expect(page.locator('#dendrogramPanel')).toBeVisible();

  // 48 K5 cliques in a ring: 240 nodes, 528 edges (above the 500-edge cap).
  const edgeLines = [];
  for (let c = 0; c < 48; c++) {
    const base = c * 5;
    for (let i = 0; i < 5; i++) {
      for (let j = i + 1; j < 5; j++) {
        edgeLines.push(`${base + i},${base + j}`);
      }
    }
    edgeLines.push(`${base + 1},${((c + 1) % 48) * 5}`);
  }

  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', edgeLines.join('\n'));
  await page.click('#applyCustomBtn');

  const gnBtn = page.locator('#algoGirvanNewman');
  await expect(gnBtn).toBeVisible();
  await expect(gnBtn).toBeDisabled();
  await expect(page.locator('#gnCapNotice')).toBeVisible();
  await expect(page.locator('#gnCapNotice')).toContainText('500 edges');
  await expect(page.locator('#gnCapNotice')).toContainText('528');
  await expect(page.locator('#gnCapNotice')).toContainText('square of the edge count');
  await expect(page.locator('#dendrogramPanel')).toBeHidden();

  const stateAfterCap = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return { algorithm: st.algorithm, gnAllowed: st.gnAllowed };
  });
  expect(stateAfterCap.algorithm).toBe('leiden');
  expect(stateAfterCap.gnAllowed).toBe(false);

  // Returning to Karate re-enables Girvan-Newman and clears the cap notice.
  await page.selectOption('#sampleSelect', 'karate');
  await expect(gnBtn).toBeEnabled();
  await expect(page.locator('#gnCapNotice')).toBeHidden();
});

test('Girvan-Newman teaching copy is accurate, theme switch redraws dendrogram, and 768px layout stays clean', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const gnCard = page.locator('.gc-guide-card', { hasText: 'Girvan-Newman' });
  await expect(gnCard).toHaveCount(1);
  await expect(gnCard).toContainText('Girvan and Newman 2002');
  await expect(gnCard).toContainText('Newman and Girvan 2004');
  await expect(gnCard).toContainText('betweenness');
  await expect(gnCard).toContainText('connected by construction');
  await expect(gnCard).toContainText('resolution limit');
  await expect(gnCard).toContainText('500 edges');
  await expect(gnCard).toContainText('nodes 2 and 8');
  await expect(page.locator('body')).not.toContainText('misclassifies only node 3');
  await expect(page.locator('body')).not.toContainText('only one node');

  await page.click('#algoGirvanNewman');
  await waitForIdle(page);

  await page.click('[data-theme-toggle="light"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.click('[data-theme-toggle="dark"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.setViewportSize({ width: 768, height: 900 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

// Plain Brandes (2001) unweighted undirected edge betweenness, independent of WASM and UI.
function plainBrandesEdgeBetweenness(n, edgePairs) {
  const adj = Array.from({ length: n }, () => []);
  const scores = new Map();
  const keyOf = (u, v) => `${Math.min(u, v)}:${Math.max(u, v)}`;
  for (const [u, v] of edgePairs) {
    adj[u].push(v);
    adj[v].push(u);
    scores.set(keyOf(u, v), 0);
  }

  for (let s = 0; s < n; s++) {
    const stack = [];
    const pred = Array.from({ length: n }, () => []);
    const sigma = new Float64Array(n);
    const dist = new Int32Array(n).fill(-1);
    sigma[s] = 1;
    dist[s] = 0;
    const queue = [s];
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head];
      stack.push(v);
      for (const w of adj[v]) {
        if (dist[w] < 0) {
          queue.push(w);
          dist[w] = dist[v] + 1;
        }
        if (dist[w] === dist[v] + 1) {
          sigma[w] += sigma[v];
          pred[w].push(v);
        }
      }
    }
    const delta = new Float64Array(n);
    while (stack.length > 0) {
      const w = stack.pop();
      for (const v of pred[w]) {
        const contrib = (sigma[v] / sigma[w]) * (1 + delta[w]);
        const k = keyOf(v, w);
        scores.set(k, scores.get(k) + contrib);
        delta[v] += contrib;
      }
    }
  }
  for (const [k, val] of scores.entries()) {
    scores.set(k, val / 2);
  }
  return scores;
}

test('Girvan-Newman betweenness table matches independent Brandes, reports cycle ties and none on tie-free graphs, marks coarse steps, and clears AA contrast at 390 px', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // 1. Cycle C6 (6 edges, all tied at 4.5 on step 1; step 2 is path P6 with unique max 9.0 at (3, 4)).
  const c6Pairs = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0]];
  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', c6Pairs.map(([u, v]) => `${u},${v}`).join('\n'));
  await page.click('#applyCustomBtn');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'girvan_newman', granularity: 1 });
  });
  await waitForIdle(page);

  // Step 1: all 6 edges tied at 4.50, engine removes first in edge order (0, 1).
  await page.evaluate(() => { window.GraphClustering.stepTo(1); });
  await expect(page.locator('#gnTieNotice')).toBeVisible();
  await expect(page.locator('#gnTieNotice')).toContainText('6 edges tied');
  await expect(page.locator('#gnTieNotice')).toContainText('first in edge order');
  await expect(page.locator('#gnCoarseNotice')).toBeHidden();

  await expect(page.locator('#gnBetweennessFold')).toHaveAttribute('open', '');
  await expect(page.locator('#frameNote')).toContainText(await page.evaluate(() => { const l = window.GraphClustering.getState().graph?.labels ?? ['0', '1']; return `edge ${l[0]} - ${l[1]}`; }));

  const step1Brandes = plainBrandesEdgeBetweenness(6, c6Pairs);
  const step1Ui = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#gnBetweennessBody tr')).map((tr) => ({
      u: Number(tr.dataset.u),
      v: Number(tr.dataset.v),
      score: Number(tr.dataset.score),
      removed: tr.dataset.removed === 'true',
      tied: tr.dataset.tied === 'true',
      text: tr.innerText
    }));
    const render = window.GraphClustering.getState().graphRender;
    // Check pairwise overlap of placed edge labels.
    let overlaps = 0;
    const labels = render?.placedEdgeLabels || [];
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i], b = labels[j];
        if (!(a.x2 <= b.x1 || a.x1 >= b.x2 || a.y2 <= b.y1 || a.y1 >= b.y2)) overlaps++;
      }
    }
    return { rows, scoredCount: render?.scoredEdges?.length || 0, labelCount: labels.length, overlaps, removedLabels: labels.filter((l) => l.removed).length };
  });

  expect(step1Ui.rows.length).toBe(6);
  expect(step1Ui.scoredCount).toBe(6);
  expect(step1Ui.labelCount).toBeGreaterThan(0);
  expect(step1Ui.overlaps).toBe(0);
  expect(step1Ui.removedLabels).toBe(1);
  expect(step1Ui.rows[0].removed).toBe(true);
  expect(step1Ui.rows[0].u).toBe(0);
  expect(step1Ui.rows[0].v).toBe(1);
  expect(step1Ui.rows.filter((r) => r.removed).length).toBe(1);
  for (const r of step1Ui.rows) {
    const key = `${Math.min(r.u, r.v)}:${Math.max(r.u, r.v)}`;
    expect(r.score).toBeCloseTo(step1Brandes.get(key), 6);
    expect(r.tied).toBe(true);
  }

  // Step 2: after (0, 1) is gone, remaining 5 edges form P6 with unique max 9.0 on (3, 4), no tie.
  await page.evaluate(() => { window.GraphClustering.stepTo(2); });
  await expect(page.locator('#gnTieNotice')).toBeHidden();
  await expect(page.locator('#gnCoarseNotice')).toBeHidden();

  const p6Pairs = c6Pairs.filter(([u, v]) => !(u === 0 && v === 1));
  const step2Brandes = plainBrandesEdgeBetweenness(6, p6Pairs);
  const step2Ui = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#gnBetweennessBody tr')).map((tr) => ({
      u: Number(tr.dataset.u),
      v: Number(tr.dataset.v),
      score: Number(tr.dataset.score),
      removed: tr.dataset.removed === 'true',
      tied: tr.dataset.tied === 'true'
    }));
    const render = window.GraphClustering.getState().graphRender;
    return { rows, scoredEdges: render?.scoredEdges || [] };
  });

  expect(step2Ui.rows.length).toBe(5);
  expect(step2Ui.rows[0]).toMatchObject({ u: 3, v: 4, removed: true, tied: false });
  for (let i = 0; i < step2Ui.rows.length; i++) {
    const r = step2Ui.rows[i];
    const key = `${Math.min(r.u, r.v)}:${Math.max(r.u, r.v)}`;
    expect(r.score).toBeCloseTo(step2Brandes.get(key), 6);
    if (i > 0) expect(r.score).toBeLessThanOrEqual(step2Ui.rows[i - 1].score + 1e-9);
  }
  const widthOf = (u, v) => step2Ui.scoredEdges.find((e) => e.u === u && e.v === v)?.width;
  expect(widthOf(3, 4)).toBeGreaterThan(widthOf(2, 3));
  expect(widthOf(2, 3)).toBeGreaterThan(widthOf(1, 2));

  // Coarse step on C6: step 1 covers 2 removals and says scores are those behind the last removal.
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'girvan_newman', granularity: 0 });
  });
  await waitForIdle(page);
  await page.evaluate(() => { window.GraphClustering.stepTo(1); });
  await expect(page.locator('#gnCoarseNotice')).toBeVisible();
  await expect(page.locator('#gnCoarseNotice')).toContainText('2 edge removals');
  await expect(page.locator('#gnCoarseNotice')).toContainText('last removal');
  await expect(page.locator('#gnTieNotice')).toBeHidden();

  const coarseRows = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#gnBetweennessBody tr')).map((tr) => ({
      u: Number(tr.dataset.u),
      v: Number(tr.dataset.v),
      score: Number(tr.dataset.score),
      removed: tr.dataset.removed === 'true'
    }))
  );
  expect(coarseRows.length).toBe(5);
  expect(coarseRows[0]).toMatchObject({ u: 3, v: 4, removed: true });
  for (const r of coarseRows) {
    const key = `${Math.min(r.u, r.v)}:${Math.max(r.u, r.v)}`;
    expect(r.score).toBeCloseTo(step2Brandes.get(key), 6);
  }

  // Contrast check in both themes with coarse notice + open table, and tie notice on fine step 1.
  await expectContrastAA(page, '#gnCoarseNotice, #gnBetweennessSummary, #gnBetweennessMeta, #gnBetweennessTable th, #gnBetweennessTable td, .gc-edge-badge');

  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'girvan_newman', granularity: 1 });
  });
  await waitForIdle(page);
  await page.evaluate(() => { window.GraphClustering.stepTo(1); });
  await expectContrastAA(page, '#gnTieNotice, #gnBetweennessTable td, .gc-edge-badge');

  // 390 px responsive layout check with tie notice and open betweenness table.
  await page.setViewportSize({ width: 390, height: 844 });
  const layout390 = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const fold = document.getElementById('gnBetweennessFold').getBoundingClientRect();
    const tie = document.getElementById('gnTieNotice').getBoundingClientRect();
    return {
      overflow,
      clientWidth: document.documentElement.clientWidth,
      foldFits: fold.right <= document.documentElement.clientWidth + 1,
      tieFits: tie.right <= document.documentElement.clientWidth + 1
    };
  });
  expect(layout390.overflow).toBeLessThanOrEqual(1);
  expect(layout390.foldFits).toBe(true);
  expect(layout390.tieFits).toBe(true);

  // 2. Tie-free graph: K4 (0..3) + leaf 0-7 bridged via unique cut-edge 3-4 to K3 (4..6).
  await page.setViewportSize({ width: 1280, height: 900 });
  const bridgePairs = [
    [0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3],
    [0, 7],
    [3, 4],
    [4, 5], [4, 6], [5, 6]
  ];
  await page.fill('#edgeListInput', bridgePairs.map(([u, v]) => `${u},${v}`).join('\n'));
  await page.click('#applyCustomBtn');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'girvan_newman', granularity: 1 });
  });
  await waitForIdle(page);

  await page.evaluate(() => { window.GraphClustering.stepTo(1); });
  await expect(page.locator('#gnTieNotice')).toBeHidden();
  await expect(page.locator('#gnCoarseNotice')).toBeHidden();

  // Map custom node labels ("0".."7") to internal IDs assigned by parseEdgeList in appearance order.
  const bridgeCheck = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    const labels = st.graph.labels;
    const rows = Array.from(document.querySelectorAll('#gnBetweennessBody tr')).map((tr) => ({
      lu: Number(labels[Number(tr.dataset.u)]),
      lv: Number(labels[Number(tr.dataset.v)]),
      score: Number(tr.dataset.score),
      removed: tr.dataset.removed === 'true',
      tied: tr.dataset.tied === 'true'
    }));
    return rows;
  });
  const bridgeBrandes = plainBrandesEdgeBetweenness(8, bridgePairs);
  expect(bridgeCheck.length).toBe(bridgePairs.length);
  expect(bridgeCheck[0].removed).toBe(true);
  expect(bridgeCheck[0].tied).toBe(false);
  expect([Math.min(bridgeCheck[0].lu, bridgeCheck[0].lv), Math.max(bridgeCheck[0].lu, bridgeCheck[0].lv)]).toEqual([3, 4]);
  expect(bridgeCheck[0].score).toBeCloseTo(15.0, 6);
  for (const r of bridgeCheck) {
    const key = `${Math.min(r.lu, r.lv)}:${Math.max(r.lu, r.lv)}`;
    expect(r.score).toBeCloseTo(bridgeBrandes.get(key), 6);
    expect(r.tied).toBe(false);
  }
});
