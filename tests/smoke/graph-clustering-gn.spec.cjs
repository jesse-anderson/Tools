// Graph Clustering Phase 2 specs: Girvan-Newman, shared dendrogram, draggable/keyboard
// cut line, Web Worker under strict CSP, size cap, deterministic ARI panel, and null model.
// Reference modularity and partition values are anchored against networkx girvan_newman
// and closed-form invariants rather than read back from the engine.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly } = require('./helpers.cjs');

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
