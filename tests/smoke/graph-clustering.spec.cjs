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

test('ring of 30 K5 cliques matches closed-form modularity and demonstrates the resolution limit at gamma = 1', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const ringCheck = await page.evaluate(() => {
    const { engine, SAMPLES } = window.GraphClustering;
    const ring = SAMPLES.ring_cliques();
    const count = (m) => new Set(m).size;

    // Closed-form reference partitions: 30 separate K5 cliques and 15 adjacent clique pairs.
    const cliques30 = ring.planted;
    const pairs15 = new Uint32Array(ring.n);
    for (let i = 0; i < ring.n; i++) {
      pairs15[i] = Math.floor(cliques30[i] / 2);
    }

    const q30 = engine.modularity(ring.n, ring.edges, cliques30, 1.0);
    const q15 = engine.modularity(ring.n, ring.edges, pairs15, 1.0);

    const sweep = (algo, gamma) => {
      const ks = [];
      const qs = [];
      const aris = [];
      for (let s = 1; s <= 20; s++) {
        const mem = engine.runAlgorithm(algo, ring.n, ring.edges, s, gamma);
        ks.push(count(mem));
        qs.push(engine.modularity(ring.n, ring.edges, mem, gamma));
        aris.push(engine.adjustedRandIndex(cliques30, mem));
      }
      return { ks, qs, aris };
    };

    return {
      n: ring.n,
      edges: ring.edges.length / 2,
      recommended: ring.recommended,
      q30,
      q15,
      louvain1: sweep('louvain', 1.0),
      leiden1: sweep('leiden', 1.0),
      louvain136: sweep('louvain', 1.36),
      leiden136: sweep('leiden', 1.36),
      louvain137: sweep('louvain', 1.37),
      leiden137: sweep('leiden', 1.37)
    };
  });

  // Closed-form exact values for 30 K5 cliques (n = 150, m = 330, clique degree d = 22).
  const expectedQ30 = 289 / 330;
  const expectedQ15 = 293 / 330;

  expect(ringCheck.n).toBe(150);
  expect(ringCheck.edges).toBe(330);
  expect(ringCheck.recommended.resolution).toBe(1.0);
  expect(Math.abs(ringCheck.q30 - expectedQ30)).toBeLessThan(1e-9);
  expect(Math.abs(ringCheck.q15 - expectedQ15)).toBeLessThan(1e-9);

  // At gamma = 1.0 (below threshold 660/484 = 15/11), both merge cliques on every seed 1..20.
  for (const run of [ringCheck.louvain1, ringCheck.leiden1]) {
    expect(run.ks.every((k) => k < 30)).toBe(true);
    expect(run.qs.every((q) => q > expectedQ30)).toBe(true);
  }

  // At gamma = 1.36 (just below 660/484), both still merge cliques on every seed 1..20.
  expect(ringCheck.louvain136.ks.every((k) => k < 30)).toBe(true);
  expect(ringCheck.leiden136.ks.every((k) => k < 30)).toBe(true);

  // At gamma = 1.37 (just above 660/484), both recover all 30 cliques with ARI 1.0 on every seed 1..20.
  for (const run of [ringCheck.louvain137, ringCheck.leiden137]) {
    expect(run.ks.every((k) => k === 30)).toBe(true);
    expect(run.aris.every((ari) => Math.abs(ari - 1.0) < 1e-9)).toBe(true);
  }
});

test('multi-draw degree-preserving null model reports draws and range, and custom edge list loads cleanly', async ({ page, baseURL }) => {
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
      numDraws: nm.numDraws,
      nullQMean: nm.nullQMean,
      nullQMin: nm.nullQMin,
      nullQMax: nm.nullQMax,
      parsedOk: parsed.ok,
      parsedNodes: parsed.graph.n,
      parsedEdges: parsed.graph.edges.length / 2,
      warnings: parsed.warnings
    };
  });

  expect(check.degreesMatch).toBe(true);
  expect(check.numDraws).toBeGreaterThanOrEqual(5);
  expect(check.nullQMean).toBeGreaterThanOrEqual(check.nullQMin - 1e-12);
  expect(check.nullQMean).toBeLessThanOrEqual(check.nullQMax + 1e-12);
  expect(check.realQ).toBeGreaterThan(check.nullQMean);
  expect(check.parsedOk).toBe(true);
  expect(check.parsedNodes).toBe(5);
  expect(check.parsedEdges).toBe(6);
  expect(check.warnings.skippedSelfLoops).toBe(1);
  expect(check.warnings.skippedDuplicates).toBe(1);

  // Verify the rendered null-model readout reports the draw count and a range enclosing the mean.
  const drawsText = await page.locator('#nullDrawsMeta').textContent();
  const rangeText = await page.locator('#nullRange').textContent();
  const meanText = await page.locator('#nullRewiredQ').textContent();
  const verdictText = await page.locator('#nullVerdict').textContent();
  const drawMatch = drawsText.match(/(\d+)\s+rewired\s+draw/);
  const rangeMatch = rangeText.match(/(-?\d+\.\d+)\s+to\s+(-?\d+\.\d+)/);
  expect(drawMatch).not.toBeNull();
  expect(Number(drawMatch[1])).toBeGreaterThanOrEqual(2);
  expect(rangeMatch).not.toBeNull();
  const lo = Number(rangeMatch[1]);
  const hi = Number(rangeMatch[2]);
  const mean = Number(meanText);
  expect(mean).toBeGreaterThanOrEqual(lo - 1e-4);
  expect(mean).toBeLessThanOrEqual(hi + 1e-4);
  expect(verdictText).not.toContain('Degree heterogeneity alone');

  // Drive the live readout into the "above every draw by a small margin" cases on Karate
  // (res = 1.5 gives delta ~ +0.071, res = 2.2 gives delta ~ +0.019, both above all 10 draws).
  for (const resolution of [1.5, 2.2]) {
    const nm = await page.evaluate((res) => {
      window.GraphClustering.setParams({ algorithm: 'leiden', resolution: res, seed: 1 });
      return window.GraphClustering.getState().nullModel;
    }, resolution);
    expect(nm.realQ).toBeGreaterThan(nm.nullQMax);

    const text = await page.locator('#nullVerdict').textContent();
    expect(text).not.toMatch(/chance/i);
    expect(text).not.toMatch(/\bwithin\b/i);
    expect(text).toMatch(/above all \d+ degree-matched null draws/i);
    expect(text).toContain('vs null mean');
  }

  // Drive the live readout into a "within the range" case on Karate (res = 2.5) and
  // also verify the formatter for the "below all draws" case.
  const withinNm = await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'leiden', resolution: 2.5, seed: 1 });
    return window.GraphClustering.getState().nullModel;
  });
  expect(withinNm.realQ).toBeGreaterThanOrEqual(withinNm.nullQMin);
  expect(withinNm.realQ).toBeLessThanOrEqual(withinNm.nullQMax);
  await expect(page.locator('#nullVerdict')).toContainText('falls within the 10 degree-matched null draws');

  const belowText = await page.evaluate(() => window.GraphClustering.formatNullVerdict({
    numDraws: 10,
    realQ: 0.1200,
    nullQMin: 0.1800,
    nullQMax: 0.2200,
    nullQMean: 0.2000,
    deltaQ: -0.0800
  }));
  expect(belowText).toContain('below all 10 degree-matched null draws');
  expect(belowText).toContain('-0.0800 vs null mean');
});

test('large graph defaults to coarse trace and flags capped fine traces instead of showing them as complete', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // Build a 240-node ring of 48 K5 cliques so fine Leiden trace exceeds the 400-frame cap.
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

  // Graphs over 200 nodes default to coarse granularity and show a complete trace.
  const coarseState = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return {
      n: st.graph.n,
      granularity: st.granularity,
      traceTruncated: st.traceTruncated,
      frameCount: st.frameCount
    };
  });
  expect(coarseState.n).toBe(240);
  expect(coarseState.granularity).toBe(0);
  expect(coarseState.traceTruncated).toBe(false);
  await expect(page.locator('#traceCapNotice')).toBeHidden();

  // Switching to fine triggers the 400-frame cap and surfaces an explicit truncation warning.
  await page.selectOption('#granularitySelect', '1');
  const fineState = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return {
      frameCount: st.frameCount,
      traceTruncated: st.traceTruncated,
      lastPhase: st.trace.frames[st.trace.frames.length - 1].phase
    };
  });
  expect(fineState.frameCount).toBe(400);
  expect(fineState.traceTruncated).toBe(true);
  expect(fineState.lastPhase).toBe('done');
  await expect(page.locator('#traceCapNotice')).toBeVisible();
  await expect(page.locator('#traceCapNotice')).toContainText('capped at 400 frames');
  await expect(page.locator('#stepCounter')).toContainText('(capped)');

  // Switching back to coarse clears the cap notice.
  await page.selectOption('#granularitySelect', '0');
  await expect(page.locator('#traceCapNotice')).toBeHidden();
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

  // Accurate teaching copy: Leiden does not fix the resolution limit, anchored to 30xK5 closed forms.
  const resLimitCard = page.locator('.gc-guide-card', { hasText: 'Resolution Limit: Leiden Does Not Fix It' });
  await expect(resLimitCard).toHaveCount(1);
  await expect(resLimitCard).toContainText('Leiden does not fix the resolution limit');
  await expect(resLimitCard).toContainText('Fortunato');
  await expect(resLimitCard).toContainText('289/330');
  await expect(resLimitCard).toContainText('293/330');
  await expect(resLimitCard).not.toContainText('0.08');
  await expect(resLimitCard).not.toContainText('0.1875');
  await expect(page.locator('body')).not.toContainText('choosing arbitrarily');
  await expect(page.locator('body')).not.toContainText('Degree heterogeneity alone');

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

test('step notes name nodes by the labels on the drawing, for every method', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  const result = await page.evaluate(async () => {
    const api = window.GraphClustering;
    const seen = {};
    const wrong = [];
    const walk = async (method, params) => {
      await api.setParams({ algorithm: method, granularity: 1, ...params });
      const { graph, frameCount } = api.getState();
      for (let i = 0; i < frameCount; i++) {
        api.stepTo(i);
        const frame = api.getState().trace.frames[i];
        const shown = document.getElementById('frameNote').textContent;
        const names = frame.focus_nodes.map((n) => graph.labels[n]);
        let want = null;
        if (/^(split|remove_edge)$/.test(frame.phase)) {
          const [u, v] = frame.removed_edges.at(-1);
          want = `edge ${graph.labels[u]} - ${graph.labels[v]} [`;
        } else if (/\bnode \d/.test(frame.note)) want = `node ${names[0]}`;
        if (!want) continue;
        const key = `${method} ${frame.phase}`;
        seen[key] = (seen[key] ?? 0) + 1;
        if (!`${shown} `.includes(want.endsWith('[') ? want : `${want} `)) wrong.push([key, frame.note, shown, want]);
      }
    };
    api.loadSample('karate', { applyRecommended: false });
    await walk('louvain', { seed: 1 });
    await walk('leiden', { seed: 1 });
    await walk('spectral', { seed: 1, k: 4 });
    await walk('label_propagation', { seed: 1 });
    return { seen, wrong, labels: api.getState().graph.labels.slice(0, 3) };
  });
  expect(result.labels).toEqual(['1', '2', '3']);
  expect(result.wrong).toEqual([]);
  expect(Object.keys(result.seen).sort()).toEqual(['leiden move', 'leiden refine_merge', 'louvain move', 'spectral init_centroid']);

  // Girvan-Newman runs in the worker, so wait for its trace.
  await page.click('#algoGirvanNewman');
  await expect.poll(() => page.evaluate(() => window.GraphClustering.getState().trace?.algorithm)).toBe('girvan_newman');
  const notes = await page.evaluate(() => {
    const api = window.GraphClustering;
    const { graph, trace } = api.getState();
    return trace.frames.flatMap((f, i) => {
      if (!/^(split|remove_edge)$/.test(f.phase)) return [];
      api.stepTo(i);
      const [u, v] = f.removed_edges.at(-1);
      return [[document.getElementById('frameNote').textContent.includes(`edge ${graph.labels[u]} - ${graph.labels[v]} [`), i]];
    });
  });
  expect(notes.length).toBeGreaterThan(70);
  expect(notes.filter(([ok]) => !ok)).toEqual([]);
});
