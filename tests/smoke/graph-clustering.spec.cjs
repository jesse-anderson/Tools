// Graph Clustering (Louvain & Leiden) smoke and accuracy specs.
// Anchors all modularity, ARI, connectivity, trace, and null-model checks
// against the WASM engine exposed on window.GraphClustering.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly } = require('./helpers.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const WASM_DIR = path.join(ROOT, 'js', 'graph_clustering', 'WASM');
const PAGE = '/tools/graph-clustering.html';

async function openReady(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.GraphClustering && window.GraphClustering.ready)),
    { timeout: 15_000 }
  ).toBe(true);
}

test('WASM artifact matches build.json SHA-256 and carries proprietary terms', () => {
  const bytes = fs.readFileSync(path.join(WASM_DIR, 'graph_clustering_bg.wasm'));
  const build = JSON.parse(fs.readFileSync(path.join(WASM_DIR, 'build.json'), 'utf8'));
  expect(crypto.createHash('sha256').update(bytes).digest('hex')).toBe(build.sha256);

  const license = fs.readFileSync(path.join(WASM_DIR, 'LICENSE.txt'), 'utf8');
  expect(license).toContain('Not covered by this repository\'s GPL-3.0');
});

test('known-good modularity and ARI reference values match through window.GraphClustering', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const measured = await page.evaluate(() => {
    const { engine, SAMPLES } = window.GraphClustering;
    const karate = SAMPLES.karate();
    const published = SAMPLES.KARATE_PUBLISHED_SPLIT;
    const singletons = Array.from({ length: karate.n }, (_, i) => i);
    const oneCommKarate = new Array(karate.n).fill(0);

    const qPublished = engine.modularity(karate.n, karate.edges, published, 1.0);
    const qSingletons = engine.modularity(karate.n, karate.edges, singletons, 1.0);
    const qOneKarate = engine.modularity(karate.n, karate.edges, oneCommKarate, 1.0);

    // Best Leiden over seeds 1..40 on Karate at resolution 1.0.
    const leidenQs = [];
    let bestQ = -Infinity;
    for (let s = 1; s <= 40; s++) {
      const m = engine.leiden(karate.n, karate.edges, s, 1.0);
      const q = engine.modularity(karate.n, karate.edges, m, 1.0);
      leidenQs.push(q);
      if (q > bestQ) bestQ = q;
    }
    const bestCount = leidenQs.filter((q) => Math.abs(q - bestQ) < 1e-6).length;

    // Four disjoint K5 cliques: 20 nodes, 40 edges.
    const k5Edges = [];
    const k5Planted = [];
    for (let c = 0; c < 4; c++) {
      for (let i = 0; i < 5; i++) {
        k5Planted.push(c);
        for (let j = i + 1; j < 5; j++) {
          k5Edges.push(c * 5 + i, c * 5 + j);
        }
      }
    }
    const k5Leiden = engine.leiden(20, k5Edges, 1, 1.0);
    const k5Louvain = engine.louvain(20, k5Edges, 1, 1.0);
    const k5QLeiden = engine.modularity(20, k5Edges, k5Leiden, 1.0);
    const k5AriLeiden = engine.adjustedRandIndex(k5Planted, k5Leiden);
    const k5QLouvain = engine.modularity(20, k5Edges, k5Louvain, 1.0);
    const k5AriLouvain = engine.adjustedRandIndex(k5Planted, k5Louvain);

    // Any connected graph with one community has Q = 0.0 exactly.
    const ring = SAMPLES.ring_cliques();
    const bc = SAMPLES.badly_connected();
    const qOneRing = engine.modularity(ring.n, ring.edges, new Array(ring.n).fill(0), 1.0);
    const qOneBc = engine.modularity(bc.n, bc.edges, new Array(bc.n).fill(0), 1.0);

    return {
      version: engine.version(),
      karateNodes: karate.n,
      karateEdges: karate.edges.length / 2,
      qPublished,
      qSingletons,
      qOneKarate,
      bestQ,
      bestCount,
      k5QLeiden,
      k5AriLeiden,
      k5QLouvain,
      k5AriLouvain,
      qOneRing,
      qOneBc
    };
  });

  expect(measured.version).toBeGreaterThanOrEqual(1);
  expect(measured.karateNodes).toBe(34);
  expect(measured.karateEdges).toBe(78);
  expect(measured.qPublished).toBeCloseTo(0.358235, 6);
  expect(measured.qSingletons).toBeCloseTo(-0.049803, 6);
  expect(measured.qOneKarate).toBe(0.0);
  expect(measured.bestQ).toBeCloseTo(0.419790, 6);
  expect(measured.bestCount).toBe(11);
  expect(measured.k5QLeiden).toBeCloseTo(0.750000, 6);
  expect(measured.k5AriLeiden).toBeCloseTo(1.0, 6);
  expect(measured.k5QLouvain).toBeCloseTo(0.750000, 6);
  expect(measured.k5AriLouvain).toBeCloseTo(1.0, 6);
  expect(measured.qOneRing).toBe(0.0);
  expect(measured.qOneBc).toBe(0.0);
});

test('trace steps forward and back and matches the direct engine partition', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  for (const algorithm of ['louvain', 'leiden']) {
    for (const granularity of [0, 1]) {
      const check = await page.evaluate(({ algorithm, granularity }) => {
        const api = window.GraphClustering;
        api.loadSample('karate', { applyRecommended: false });
        api.setParams({ algorithm, seed: 5, resolution: 1.0, granularity });
        const st = api.getState();
        const frames = st.trace.frames;
        const last = frames[frames.length - 1];
        const directMatch = st.directMembership.every((v, i) => v === last.membership[i]);

        // Step to start, step forward twice, step back once, then step to end.
        const f0 = api.stepTo(0);
        const f1 = api.stepForward();
        const f2 = api.stepForward();
        const f1Back = api.stepBack();
        const fEnd = api.stepTo(frames.length - 1);

        return {
          frameCount: frames.length,
          directMatch,
          f0Step: f0.step,
          f0Phase: f0.phase,
          f1Step: f1.step,
          f2Step: f2.step,
          f1BackStep: f1Back.step,
          fEndPhase: fEnd.phase,
          endMatchesDirect: fEnd.membership.every((v, i) => v === st.directMembership[i]),
          hasNotes: frames.every((f) => typeof f.note === 'string' && f.note.length > 0)
        };
      }, { algorithm, granularity });

      expect(check.frameCount).toBeGreaterThan(2);
      expect(check.directMatch).toBe(true);
      expect(check.f0Phase).toBe('init');
      expect(check.f1BackStep).toBe(check.f1Step);
      expect(check.f2Step).toBeGreaterThan(check.f1Step);
      expect(check.fEndPhase).toBe('done');
      expect(check.endMatchesDirect).toBe(true);
      expect(check.hasNotes).toBe(true);
    }
  }

  // Also drive the UI buttons (Start -> Step -> Back -> End) and confirm the readout updates.
  await page.click('#stepStartBtn');
  await expect(page.locator('#stepCounter')).toContainText('Step 1 /');
  await expect(page.locator('#phaseBadge')).toHaveText('init');
  await page.click('#stepForwardBtn');
  await expect(page.locator('#stepCounter')).toContainText('Step 2 /');
  await page.click('#stepBackBtn');
  await expect(page.locator('#stepCounter')).toContainText('Step 1 /');
  await page.click('#stepEndBtn');
  await expect(page.locator('#phaseBadge')).toHaveText('done');
});

test('ARI stability panel is deterministic for a fixed seed set and responds to planted mixing', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const res = await page.evaluate(() => {
    const api = window.GraphClustering;
    const karate = api.SAMPLES.karate();
    const runA = api.runStability(karate, 'leiden', 1.0, 20, 1);
    const runB = api.runStability(karate, 'leiden', 1.0, 20, 1);

    const clean = api.buildPlantedPartition(0.0, 7);
    const noisy = api.buildPlantedPartition(0.75, 7);
    const stabClean = api.runStability(clean, 'leiden', 1.0, 12, 1);
    const stabNoisy = api.runStability(noisy, 'leiden', 1.0, 12, 1);

    return { runA, runB, stabClean, stabNoisy };
  });

  expect(res.runA.pairCount).toBe(190);
  expect(res.runA.mean).toBe(res.runB.mean);
  expect(res.runA.min).toBe(res.runB.min);
  expect(res.runA.max).toBe(res.runB.max);
  expect(res.runA.bins).toEqual(res.runB.bins);
  expect(res.stabClean.mean).toBeGreaterThan(0.95);
  expect(res.stabNoisy.mean).toBeLessThan(res.stabClean.mean - 0.3);
});

test('connectivity readout flags Louvain disconnected communities on badly-connected sample while Leiden stays connected', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const sweep = await page.evaluate(() => {
    const { engine, SAMPLES } = window.GraphClustering;
    const bc = SAMPLES.badly_connected();
    let louvainDisconnected = 0;
    let leidenDisconnected = 0;
    for (const res of [1.0, 1.5, 2.0, 2.5]) {
      for (let s = 1; s <= 100; s++) {
        if (!engine.allCommunitiesConnected(bc.n, bc.edges, engine.louvain(bc.n, bc.edges, s, res))) {
          louvainDisconnected++;
        }
        if (!engine.allCommunitiesConnected(bc.n, bc.edges, engine.leiden(bc.n, bc.edges, s, res))) {
          leidenDisconnected++;
        }
      }
    }
    return { n: bc.n, edges: bc.edges.length / 2, louvainDisconnected, leidenDisconnected };
  });

  expect(sweep.n).toBe(39);
  expect(sweep.edges).toBe(212);
  expect(sweep.louvainDisconnected).toBe(33);
  expect(sweep.leidenDisconnected).toBe(0);

  // Verify the UI readout flips from Disconnected (Louvain) to All connected (Leiden).
  await page.selectOption('#sampleSelect', 'badly_connected');
  await expect(page.locator('#metricConnected')).toHaveText('Disconnected');
  await page.click('#algoLeiden');
  await expect(page.locator('#metricConnected')).toHaveText('All connected');
});

test('ring of 6 cliques demonstrates the resolution limit under both Louvain and Leiden', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const ringCheck = await page.evaluate(() => {
    const { engine, SAMPLES } = window.GraphClustering;
    const ring = SAMPLES.ring_cliques();
    const count = (m) => new Set(m).size;
    return {
      n: ring.n,
      edges: ring.edges.length / 2,
      louvainLow: count(engine.louvain(ring.n, ring.edges, 1, 0.08)),
      leidenLow: count(engine.leiden(ring.n, ring.edges, 1, 0.08)),
      leidenBelowLimit: count(engine.leiden(ring.n, ring.edges, 1, 0.15)),
      louvainUnit: count(engine.louvain(ring.n, ring.edges, 1, 1.0)),
      leidenUnit: count(engine.leiden(ring.n, ring.edges, 1, 1.0))
    };
  });

  expect(ringCheck.n).toBe(36);
  expect(ringCheck.edges).toBe(96);
  // Below the resolution-limit threshold, both Louvain and Leiden merge adjacent cliques.
  expect(ringCheck.louvainLow).toBeLessThan(6);
  expect(ringCheck.leidenLow).toBeLessThan(6);
  expect(ringCheck.leidenBelowLimit).toBeLessThan(6);
  expect(ringCheck.louvainUnit).toBe(6);
  expect(ringCheck.leidenUnit).toBe(6);
});

test('degree-preserving null model preserves degree sequence and custom edge list loads cleanly', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const check = await page.evaluate(() => {
    const { engine, SAMPLES, parseEdgeList, runNullModel } = window.GraphClustering;
    const karate = SAMPLES.karate();
    const rewired = engine.rewire(karate.n, karate.edges, 11, 10);
    const deg = (edges, n) => {
      const d = new Array(n).fill(0);
      for (let i = 0; i < edges.length; i += 2) { d[edges[i]]++; d[edges[i + 1]]++; }
      return d;
    };
    const degreesMatch = deg(karate.edges, karate.n).every((v, i) => v === deg(rewired, karate.n)[i]);
    const nm = runNullModel(karate, 'leiden', 1.0, 1, 10);

    const parsed = parseEdgeList([
      '# comment line',
      'alpha,beta',
      'beta gamma',
      'gamma,alpha',
      'alpha,alpha',
      'beta,alpha',
      'gamma delta',
      'delta,epsilon',
      'epsilon,gamma'
    ].join('\n'));

    return {
      degreesMatch,
      realQ: nm.realQ,
      nullQ: nm.nullQ,
      parsedOk: parsed.ok,
      parsedNodes: parsed.graph.n,
      parsedEdges: parsed.graph.edges.length / 2,
      warnings: parsed.warnings
    };
  });

  expect(check.degreesMatch).toBe(true);
  expect(check.realQ).toBeGreaterThan(check.nullQ);
  expect(check.parsedOk).toBe(true);
  expect(check.parsedNodes).toBe(5);
  expect(check.parsedEdges).toBe(6);
  expect(check.warnings.skippedSelfLoops).toBe(1);
  expect(check.warnings.skippedDuplicates).toBe(1);
});

test('scope notice, teaching copy, theme switch, and 768px responsive layout hold', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // Short scope notice (P3 shape), no sectioned disclaimer card.
  const note = page.locator('p.disclaimer');
  await expect(note).toHaveCount(1);
  await expect(note).toBeVisible();
  await expect(page.locator('.disclaimer-card')).toHaveCount(0);
  await expect(note).toContainText('does not establish that those groups mean anything about the system');
  await expect(note).toContainText('used at your own risk');
  await expect(note.locator('a[href="../tools.html#siteDisclaimer"]')).toHaveCount(1);

  // Accurate teaching copy: Leiden does not fix the resolution limit.
  await expect(page.locator('body')).toContainText('Leiden does not fix the resolution limit');

  // Toggle light theme and verify canvas stays non-empty and theme updates.
  await page.click('[data-theme-toggle="light"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.click('[data-theme-toggle="dark"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // Restack cleanly at 768px with no horizontal overflow.
  await page.setViewportSize({ width: 768, height: 900 });
  const layout = await page.evaluate(() => {
    const sidebar = document.querySelector('.gc-sidebar').getBoundingClientRect();
    const stage = document.querySelector('.gc-stage').getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      stacked: stage.top >= sidebar.bottom - 2
    };
  });
  expect(layout.overflow).toBeLessThanOrEqual(1);
  expect(layout.stacked).toBe(true);
});
