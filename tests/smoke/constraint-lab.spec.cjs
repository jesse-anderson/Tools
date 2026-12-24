// Constraint Lab page smoke, conformance, accessibility, theme, mobile, and trace player specs.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly } = require('./helpers.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const WASM_DIR = path.join(ROOT, 'js', 'constraint_lab', 'WASM');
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

test('WASM artifact matches build.json SHA-256 and carries proprietary terms', () => {
  const bytes = fs.readFileSync(path.join(WASM_DIR, 'constraint_engine_bg.wasm'));
  const build = JSON.parse(fs.readFileSync(path.join(WASM_DIR, 'build.json'), 'utf8'));
  expect(crypto.createHash('sha256').update(bytes).digest('hex')).toBe(build.sha256);

  const license = fs.readFileSync(path.join(WASM_DIR, 'LICENSE.txt'), 'utf8');
  expect(license).toContain("Not covered by this repository's GPL-3.0");
});

test('orientation map, keyboard tab switching, glossary, guide, licenses, and scope notice', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // Problem-type map has 6 rows (including Scheduling) and clicking a row switches mode.
  const mapRows = page.locator('#problemMapBody tr.cl-map-row');
  await expect(mapRows).toHaveCount(6);

  await page.locator('#problemMapBody tr[data-map-mode="sat"]').click();
  await expect(page.locator('#tab-sat')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#cpSatBridgePanel')).toBeVisible();

  // Keyboard ArrowRight on tab moves to Coloring mode.
  await page.locator('#tab-sat').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tab-coloring')).toHaveAttribute('aria-selected', 'true');

  // Step-by-step algorithm guide has one fold per mode.
  const guide = page.locator('#algoStepGuide');
  await guide.locator('summary.cl-step-guide-summary').click();
  await expect(guide).toHaveAttribute('open', '');
  for (const id of ['guide-cp', 'guide-sat', 'guide-coloring', 'guide-lpmip', 'guide-flows']) {
    await expect(page.locator(`#${id}`)).toBeVisible();
  }

  // Glossary contains all 14 required terms and filters live.
  const glossary = page.locator('#glossaryPanel');
  await glossary.locator('summary.cl-step-guide-summary').click();
  const requiredTerms = [
    'Variable', 'Domain', 'Constraint', 'Propagation', 'Fixpoint',
    'Literal', 'Clause', 'CNF', 'Relaxation', 'Feasible',
    'Optimal', 'Bound', 'Dual', 'Certificate'
  ];
  for (const term of requiredTerms) {
    await expect(page.locator('#glossaryList dt', { hasText: new RegExp(`^${term}$`) })).toHaveCount(1);
  }
  await page.locator('#glossaryFilter').fill('fixpoint');
  await expect(page.locator('#glossaryList .cl-glossary-item')).toHaveCount(1);
  await page.locator('#glossaryFilter').fill('');

  // Scope notice is low-consequence p.disclaimer with no .disclaimer-card.
  const note = page.locator('p.disclaimer');
  await expect(note).toHaveCount(1);
  await expect(note).toBeVisible();
  await expect(note).toContainText('teaching solver');
  await expect(note).toContainText('used at your own risk');
  await expect(note.locator('a[href="../tools.html#siteDisclaimer"]')).toHaveText(/site-wide notice/i);
  await expect(page.locator('.disclaimer-card')).toHaveCount(0);

  // OR-Tools status refresher and CamelCase/snake_case API note are visible.
  await expect(page.locator('.cl-status-refresher')).toContainText('OPTIMAL');
  await expect(page.locator('.cl-status-refresher')).toContainText('UNKNOWN');
  await expect(page.locator('#exportApiNote')).toContainText('NewIntVar');
  await expect(page.locator('#exportApiNote')).toContainText('new_int_var');

  // CP fold accurately distinguishes Regin domain consistency from linear bounds tightening.
  await page.locator('#guide-cp summary').click();
  await expect(page.locator('#guide-cp')).toContainText('tighten lower and upper bounds');

  // Licenses dialog opens and displays engine build metadata.
  await page.locator('#viewLicensesBtn').click();
  await expect(page.locator('#licensesDialog')).toBeVisible();
  await expect(page.locator('#engineBuildMeta')).toContainText('0.1.0');
  await page.locator('#closeLicensesBtn').click();
  await expect(page.locator('#licensesDialog')).not.toBeVisible();
});

test('phone viewport (390x844) shows every problem-type map column inside the viewport in both themes', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReady(page, baseURL);

  for (const theme of ['light', 'dark']) {
    await page.locator(`button[data-theme-toggle="${theme}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  }

  // No visible element inside the problem-type map extends past the 390px viewport.
  const mapBounds = await page.evaluate(() => {
    const table = document.querySelector('table.cl-map-table');
    const nodes = [table, ...table.querySelectorAll('tbody, tbody tr, tbody td')];
    return nodes.map((el) => {
      const r = el.getBoundingClientRect();
      return { tag: el.tagName, left: r.left, right: r.right, width: r.width };
    });
  });
  for (const b of mapBounds) {
    expect(b.left, `${b.tag} left clipped`).toBeGreaterThanOrEqual(-1);
    expect(b.right, `${b.tag} extends past 390px viewport`).toBeLessThanOrEqual(391);
    expect(b.width).toBeGreaterThan(0);
  }

  // Every row's fourth column ("What the Solver Returns") is visible and within the viewport.
  const fourthCells = page.locator('#problemMapBody tr.cl-map-row td:nth-child(4)');
  await expect(fourthCells).toHaveCount(6);
  for (let i = 0; i < 6; i++) {
    const cell = fourthCells.nth(i);
    await expect(cell).toBeVisible();
    const box = await cell.boundingBox();
    expect(box).not.toBeNull();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(391);
    expect((await cell.textContent()).trim().length).toBeGreaterThan(15);
  }
});

test('step player controls scrub, step, play, and update caption and counters', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // Setup controls and guided exercises now live inside the "Under the hood" fold.
  await page.locator('#foldUnderHood > summary').click();
  await page.locator('#cpPresetSelect').selectOption('nqueens');
  await page.locator('#cpNQueensN').fill('4');
  await page.locator('#cpNQueensN').dispatchEvent('change');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().model?.name),
    { timeout: 10_000 }
  ).toBe('4-Queens (CP)');

  // N-Queens lesson starts at Step 1; step forward, step back, play/pause, then jump end and start.
  await expect(page.locator('#traceStepMeta')).toContainText('Step 1 /');
  const firstCaption = await page.locator('#traceCaptionText').textContent();
  expect(firstCaption.length).toBeGreaterThan(10);

  await page.locator('#btnStepFwd').click();
  await expect(page.locator('#traceStepMeta')).toContainText('Step 2 /');
  const secondCaption = await page.locator('#traceCaptionText').textContent();
  expect(secondCaption).not.toBe(firstCaption);

  await page.locator('#btnStepBack').click();
  await expect(page.locator('#traceStepMeta')).toContainText('Step 1 /');

  // Play briefly then pause.
  await page.locator('#btnPlayPause').click();
  await expect(page.locator('#btnPlayPause')).toHaveText('Pause');
  await page.locator('#btnPlayPause').click();
  await expect(page.locator('#btnPlayPause')).toHaveText('Play');

  // Jump to end restores final status and verified certificate, then jump back to start.
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#certBadge')).toHaveText('VERIFIED');
  await expect(page.locator('#exportCode')).toContainText('from ortools.sat.python import cp_model');
  await page.locator('#btnStepStart').click();
  await expect(page.locator('#traceStepMeta')).toContainText('Step 1 /');

  // Guided exercise button executes the Inkala Regin vs Pairwise comparison.
  await page.locator('#exerciseList button[data-exercise-id="cp-inkala-regin"]').click();
  await expect(page.locator('#secondaryPanel')).toBeVisible();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().secondaryData?.rows?.length ?? 0),
    { timeout: 20_000 }
  ).toBe(2);
});
