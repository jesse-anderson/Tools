// Graph Clustering Phase 5 specs: step-by-step algorithm walkthrough fold,
// verbatim copy verification across all eight sections, "How does this work?"
// link behavior (click and keyboard), theme contrast, and 768 px layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/graph-clustering.html';

const SECTIONS = [
  {
    id: 'guide-modularity',
    heading: 'Modularity, the score',
    expectedSteps: 0,
    sentences: [
      'Q = sum over communities c of [ L_c / m  -  gamma * (D_c / 2m)^2 ]',
      'Putting every node in one community gives exactly 0 (at gamma 1).',
      'Raising gamma raises the penalty, so the best partition has smaller communities.'
    ]
  },
  {
    id: 'guide-louvain',
    heading: 'Louvain (Blondel et al. 2008)',
    expectedSteps: 5,
    sentences: [
      "Each super-node's degree equals the total degree of its members, so Q is unchanged by this step.",
      'Louvain can leave a community internally disconnected: a node that held a community together can move out in a later pass, and nothing goes back to check.'
    ]
  },
  {
    id: 'guide-leiden',
    heading: 'Leiden (Traag, Waltman and van Eck 2019)',
    expectedSteps: 5,
    sentences: [
      'When several qualify, pick one at random, with the chance growing exponentially with its gain in Q (randomness set by theta = 0.05).',
      'What it does not buy: Leiden optimizes the same Q, so it has the same resolution limit.'
    ]
  },
  {
    id: 'guide-girvan-newman',
    heading: 'Girvan-Newman (Girvan and Newman 2002; Newman and Girvan 2004)',
    expectedSteps: 5,
    sentences: [
      'Remove the edge with the highest betweenness. If several tie, remove the first in edge order.',
      'Its communities are always connected, because they are connected pieces.'
    ]
  },
  {
    id: 'guide-agglomerative',
    heading: 'Agglomerative clustering on shared neighbors',
    expectedSteps: 5,
    sentences: [
      'For every pair of nodes, compare their closed neighborhoods, meaning the node itself plus its neighbors.',
      'The merges form the dendrogram. The tool cuts it where Q is highest, and you can move the cut.',
      'Ties matter here: on the 30-clique ring every pair of neighboring cliques is exactly as close as every other, and the tie order alone decides whether they merge in pairs or in a chain.'
    ]
  },
  {
    id: 'guide-walktrap',
    heading: 'Walktrap (Pons and Latapy 2005)',
    expectedSteps: 5,
    sentences: [
      'This engine does not add a self-loop at every node, which the original program and igraph do, so its numbers differ from theirs.',
      'Merge the adjacent pair whose merge adds the least to the spread of profiles within communities: (1/n) * (|C1| * |C2| / (|C1| + |C2|)) times the squared distance between their profiles.',
      'The merges form the dendrogram. The tool cuts it where Q is highest, and you can move the cut.'
    ]
  },
  {
    id: 'guide-label-propagation',
    heading: 'Label propagation (Raghavan, Albert and Kumara 2007)',
    expectedSteps: 4,
    sentences: [
      'Each node takes the label that is most common among its neighbors.',
      "Stop when every node holds a label that is among its neighbors' most common labels (Raghavan's rule), or after 100 sweeps, in which case the tool says the run did not settle.",
      'On the karate club, over 50 seeds, Q ranges from 0.13 to 0.42, and the least similar pair of runs agrees no better than chance (ARI -0.06).'
    ]
  },
  {
    id: 'guide-spectral',
    heading: 'Spectral clustering (Ng, Jordan and Weiss 2001)',
    expectedSteps: 5,
    sentences: [
      "Build the normalized adjacency matrix S = D^(-1/2) A D^(-1/2): each edge's entry divided by the square roots of its two endpoints' degrees.",
      'Finding the eigenvectors takes time that grows with the cube of the node count, which is why the tool offers spectral only on graphs of up to 200 nodes.',
      "The Line view places each node at its value in the second eigenvector divided by the square root of its degree. Cutting that line at 0 splits the graph in two. The slider tries every other place to cut the line and scores each one with the normalized cut: for each side, the links cut divided by the sum of that side's degrees, added together. A low score means few links cut and neither side tiny.",
      'Watch the rounds shows where the line comes from. Every node moves halfway to the average of its neighbors, over and over, while the line is kept balanced at 0 and stretched back to full width. Differences inside a tight group die out quickly and the difference between the two loosely joined sides dies out last, so that is the pattern left on the line.'
    ]
  }
];

const METHOD_LINKS = [
  { key: 'louvain', btn: '#algoLouvain', sectionId: 'guide-louvain' },
  { key: 'leiden', btn: '#algoLeiden', sectionId: 'guide-leiden' },
  { key: 'girvan_newman', btn: '#algoGirvanNewman', sectionId: 'guide-girvan-newman' },
  { key: 'agglomerative', btn: '#algoAgglomerative', sectionId: 'guide-agglomerative' },
  { key: 'walktrap', btn: '#algoWalktrap', sectionId: 'guide-walktrap' },
  { key: 'label_propagation', btn: '#algoLabelPropagation', sectionId: 'guide-label-propagation' },
  { key: 'spectral', btn: '#algoSpectral', sectionId: 'guide-spectral' }
];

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

test('step-by-step fold and eight nested folds are closed on load and show verbatim copy when opened', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const outer = page.locator('details#algoStepGuide');
  await expect(outer).toHaveCount(1);
  await expect(outer).toBeVisible();
  await expect(outer).not.toHaveAttribute('open', /.*/);

  // Confirm the fold uses no disclaimer class and leaves the short notice untouched.
  const outerClass = await outer.getAttribute('class');
  expect(outerClass || '').not.toMatch(/disclaimer/i);
  await expect(page.locator('.disclaimer-card')).toHaveCount(0);
  await expect(page.locator('p.disclaimer')).toHaveCount(1);
  await expect(page.locator('p.disclaimer')).toBeVisible();

  const outerSummary = outer.locator(':scope > summary');
  await expect(outerSummary).toHaveCount(1);
  await expect(outerSummary).toHaveText('How each algorithm works, step by step');

  // Content inside a closed <details> must not be visible on load.
  await expect(outer.locator('.gc-step-intro')).toBeHidden();
  const nestedDetails = outer.locator('details.gc-step-section');
  await expect(nestedDetails).toHaveCount(8);
  for (let i = 0; i < SECTIONS.length; i++) {
    await expect(nestedDetails.nth(i)).toBeHidden();
  }

  // Open the outer fold and verify intro text and nested section order + closed state.
  await outerSummary.click();
  await expect(outer).toHaveAttribute('open', '');
  await expect(outer.locator('.gc-step-intro')).toBeVisible();
  await expect(outer.locator('.gc-step-intro')).toHaveText(
    'Every method below either improves a score for the whole partition, or groups nodes by a distance computed from the graph. The score most of them use is modularity.'
  );

  for (let i = 0; i < SECTIONS.length; i++) {
    const spec = SECTIONS[i];
    const section = nestedDetails.nth(i);
    await expect(section).toHaveAttribute('id', spec.id);
    await expect(section).toBeVisible();
    await expect(section).not.toHaveAttribute('open', /.*/);

    const summary = section.locator(':scope > summary');
    await expect(summary).toHaveCount(1);
    await expect(summary).toHaveText(spec.heading);

    const body = section.locator('.gc-step-section-body');
    await expect(body).toBeHidden();

    // Open this nested fold and check its visible verbatim sentences and step structure.
    await summary.click();
    await expect(section).toHaveAttribute('open', '');
    await expect(body).toBeVisible();

    if (spec.expectedSteps > 0) {
      await expect(body.locator('ol > li')).toHaveCount(spec.expectedSteps);
    } else {
      await expect(body.locator('.gc-step-formula')).toBeVisible();
    }

    const visibleText = await body.innerText();
    for (const sentence of spec.sentences) {
      expect(visibleText, `Missing verbatim text in ${spec.id}`).toContain(sentence);
    }
  }

  // Confirm superseded round-1 phrases do not appear anywhere in the fold.
  const fullFoldText = await outer.innerText();
  for (const stale of ['counting edge weights', 'number of clusters you choose', 'as little as ARI 0.18']) {
    expect(fullFoldText, `Stale phrase still present: ${stale}`).not.toContain(stale);
  }
});

test('"How does this work?" link opens the outer fold and selected method fold via click and keyboard', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await waitForIdle(page);

  const link = page.locator('#algoHowToLink');
  const outer = page.locator('details#algoStepGuide');

  for (let i = 0; i < METHOD_LINKS.length; i++) {
    const item = METHOD_LINKS[i];

    // Collapse all folds and return to top before testing each method.
    await page.evaluate(() => {
      const guide = document.getElementById('algoStepGuide');
      if (guide) {
        guide.open = false;
        guide.querySelectorAll('details').forEach((d) => { d.open = false; });
      }
      window.scrollTo(0, 0);
    });

    await page.click(item.btn);
    await waitForIdle(page);

    await expect(link).toBeVisible();
    await expect(link).toHaveText('How does this work?');
    await expect(link).toHaveAttribute('href', `#${item.sectionId}`);

    const section = page.locator(`details#${item.sectionId}`);
    const body = section.locator('.gc-step-section-body');
    await expect(body).toBeHidden();

    // Alternate between keyboard Enter and pointer click across the seven methods.
    if (i % 2 === 0) {
      await link.focus();
      await link.press('Enter');
    } else {
      await link.click();
    }

    await expect(outer).toHaveAttribute('open', '');
    await expect(section).toHaveAttribute('open', '');
    await expect(body).toBeVisible();

    await expect.poll(
      () => page.evaluate(() => window.scrollY),
      { timeout: 5_000 }
    ).toBeGreaterThan(0);
  }
});

test('step-by-step fold clears WCAG AA contrast in both themes and holds layout at 768 px', async ({ page, baseURL }) => {
  const runtimeErrors = [];
  page.on('pageerror', (err) => runtimeErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(msg.text());
  });

  await openReady(page, baseURL);
  await waitForIdle(page);

  // Open the outer fold plus sections with formulas and numbered steps.
  await page.locator('#algoStepGuide > summary').click();
  await page.locator('#guide-modularity > summary').click();
  await page.locator('#guide-walktrap > summary').click();
  await page.locator('#guide-spectral > summary').click();

  const contrastSelector = [
    '#algoHowToLink',
    '.gc-step-guide-summary',
    '.gc-step-intro',
    '.gc-step-section-summary',
    '#guide-modularity .gc-step-section-body p',
    '#guide-walktrap .gc-step-section-body li',
    '#guide-spectral .gc-step-section-body li'
  ].join(',');

  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, contrastSelector, theme);
    expect(measured.length).toBeGreaterThan(0);
    for (const m of measured) {
      expect(
        m.pass,
        `${theme} theme: "${m.text}" (${m.cls}) measures ${m.ratio}:1, needs ${m.need}:1`
      ).toBe(true);
    }
  }

  // Verify 768 px responsive layout with the fold and formula sections expanded.
  await page.setViewportSize({ width: 768, height: 900 });
  const layout = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const guide = document.getElementById('algoStepGuide');
    const guideRect = guide.getBoundingClientRect();
    const link = document.getElementById('algoHowToLink');
    const linkRect = link.getBoundingClientRect();
    const formula = document.querySelector('.gc-step-formula');
    const formulaClipped = formula ? formula.scrollWidth > formula.clientWidth + 1 : false;
    return {
      overflow,
      guideFits: guideRect.right <= document.documentElement.clientWidth + 1,
      linkVisible: linkRect.width > 0 && linkRect.height > 0,
      linkClipped: link.scrollWidth > link.clientWidth + 1,
      formulaClipped
    };
  });

  expect(layout.overflow).toBeLessThanOrEqual(1);
  expect(layout.guideFits).toBe(true);
  expect(layout.linkVisible).toBe(true);
  expect(layout.linkClipped).toBe(false);
  expect(layout.formulaClipped).toBe(false);
  expect(runtimeErrors).toEqual([]);
});

test('guide copy and live spectral phase descriptions match the two spectral views and smallest-Laplacian wording', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // Open the step-by-step fold and spectral section so full page copy is visible.
  await page.locator('#algoStepGuide > summary').click();
  await page.locator('#guide-spectral > summary').click();

  const bodyText = await page.locator('body').innerText();
  expect(bodyText.toLowerCase()).not.toContain('top k laplacian');
  expect(bodyText.toLowerCase()).not.toContain('top k normalized laplacian');
  expect(bodyText).not.toContain('k-means centroids projected onto eigenvectors 2 and 3');
  expect(bodyText).not.toContain('The picture of the embedding uses the second and third eigenvectors');

  const spectralCard = page.locator('.gc-guide-card', { hasText: 'Spectral Clustering' });
  await expect(spectralCard).toContainText('smallest eigenvalues of the normalized Laplacian');
  await expect(spectralCard).toContainText('average position');

  const spectralSection = page.locator('#guide-spectral');
  await expect(spectralSection).toContainText('smallest eigenvalues of the normalized Laplacian');
  await expect(spectralSection).toContainText('unit circle at k = 2');
  await expect(spectralSection).toContainText('average position');

  // Step through live spectral embed and iterate phases and check phase descriptions and inertia wording.
  await page.click('#algoSpectral');
  await waitForIdle(page);

  const phaseTexts = await page.evaluate(() => {
    const api = window.GraphClustering;
    const frames = api.getState().trace.frames;
    const embedIdx = frames.findIndex((f) => f.phase === 'embed');
    const iterIdx = frames.findIndex((f) => f.phase === 'iterate');

    api.stepTo(embedIdx);
    const embedExplain = document.getElementById('phaseExplain').textContent;

    api.stepTo(iterIdx);
    const iterExplain = document.getElementById('phaseExplain').textContent;
    const iterMetric = document.getElementById('frameMetric').textContent;
    const iterNote = document.getElementById('frameNote').textContent;

    api.setSpectralView('eigen');
    const eigenNote = document.getElementById('embeddingViewNote').textContent;
    const eigenReadout = document.getElementById('embeddingReadout').textContent;

    return { embedExplain, iterExplain, iterMetric, iterNote, eigenNote, eigenReadout };
  });

  expect(phaseTexts.embedExplain.toLowerCase()).not.toContain('top k');
  expect(phaseTexts.embedExplain).toContain('smallest-eigenvalue normalized Laplacian');
  expect(phaseTexts.embedExplain).toContain('D^(-1/2) A D^(-1/2)');
  expect(phaseTexts.iterExplain).toContain('before the move');
  expect(phaseTexts.iterMetric).toContain('before centroid move');
  expect(phaseTexts.iterNote).toContain('before move');
  expect(phaseTexts.eigenNote).toContain('k-means did not use this picture');
  expect(phaseTexts.eigenNote).toContain('average');
  expect(phaseTexts.eigenReadout).toContain('average');
  expect(phaseTexts.eigenReadout).not.toContain('centroids');
});
