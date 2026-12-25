// Constraint Lab CP-SAT "Your own ovens" specs: valid custom jobs with before rules,
// impossible entries (longer than window, circular before rules, 6-job cap), infeasible
// schedule, non-destructive editing & stale-lesson notice, OR-Tools export, keyboard
// entry, WCAG AA contrast in both themes, and 390 px mobile layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/constraint-lab.html';

async function openCustomOvens(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab && window.ConstraintLab.ready)),
    { timeout: 20_000 }
  ).toBe(true);
  await page.locator('#tab-cpsat').click();
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab.getState().cpsatBundle)),
    { timeout: 20_000 }
  ).toBe(true);
  await page.locator('#cpsatLessonPicker [data-cpsat-preset="custom"]').click();
  await expect(page.locator('#customOvensPanel')).toBeVisible();
  await expect(page.locator('#customOvensEditorBody')).toBeVisible();
}

test('valid custom jobs with a before rule solve on both solvers and export to OR-Tools', async ({ page, baseURL }) => {
  await openCustomOvens(page, baseURL);

  // Customize the 3 default jobs: Sourdough (2h, 8:00-14:00, Oven A),
  // Focaccia (2h, 8:00-14:00, Oven A), Tart (3h, 9:00-14:00, Oven B), Sourdough before Tart.
  const rows = page.locator('#customOvensJobList .cl-cpsat-editor-row');
  await expect(rows).toHaveCount(3);

  await rows.nth(0).locator('input[type="text"]').fill('Sourdough');
  await rows.nth(0).locator('input[type="number"]').fill('2');
  await rows.nth(0).locator('select').nth(0).selectOption('0'); // 8:00
  await rows.nth(0).locator('select').nth(1).selectOption('6'); // 14:00
  await rows.nth(0).locator('select').nth(2).selectOption('Oven A');

  await rows.nth(1).locator('input[type="text"]').fill('Focaccia');
  await rows.nth(1).locator('input[type="number"]').fill('2');
  await rows.nth(1).locator('select').nth(0).selectOption('0'); // 8:00
  await rows.nth(1).locator('select').nth(1).selectOption('6'); // 14:00
  await rows.nth(1).locator('select').nth(2).selectOption('Oven A');

  await rows.nth(2).locator('input[type="text"]').fill('Tart');
  await rows.nth(2).locator('input[type="number"]').fill('3');
  await rows.nth(2).locator('select').nth(0).selectOption('1'); // 9:00
  await rows.nth(2).locator('select').nth(1).selectOption('6'); // 14:00
  await rows.nth(2).locator('select').nth(2).selectOption('Oven B');

  // Add "Sourdough must finish before Tart starts".
  const firstVal = await page.locator('#customOvensPrecBefore option').nth(0).getAttribute('value');
  const thirdVal = await page.locator('#customOvensPrecAfter option').nth(2).getAttribute('value');
  await page.locator('#customOvensPrecBefore').selectOption(firstVal);
  await page.locator('#customOvensPrecAfter').selectOption(thirdVal);
  await page.locator('#customOvensAddPrecBtn').click();
  await expect(page.locator('#customOvensPrecList')).toContainText('Sourdough must finish before Tart starts');

  await page.locator('#customOvensSolveBtn').click();
  await expect(page.locator('#cpsatCustomNotice')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#cpsatCustomNotice')).toContainText('Earliest finish: 13:00');

  // Verify the solution satisfies every constraint independently (outside the engine).
  const sol = await page.evaluate(() => {
    const b = window.ConstraintLab.getState().cpsatBundle;
    return {
      cpObj: b.cpResult.solution.objective,
      lcgObj: b.lcgResult.solution.objective,
      a: b.lcgResult.solution.assignment
    };
  });
  expect(sol.cpObj).toBe(5);
  expect(sol.lcgObj).toBe(5);
  expect(sol.a.end_sourdough).toBe(sol.a.start_sourdough + 2);
  expect(sol.a.end_focaccia).toBe(sol.a.start_focaccia + 2);
  expect(sol.a.end_tart).toBe(sol.a.start_tart + 3);
  // Precedence: Sourdough finishes before Tart starts.
  expect(sol.a.end_sourdough).toBeLessThanOrEqual(sol.a.start_tart);
  // NoOverlap on Oven A: Sourdough and Focaccia do not overlap.
  expect(sol.a.end_sourdough <= sol.a.start_focaccia || sol.a.end_focaccia <= sol.a.start_sourdough).toBe(true);

  // Check OR-Tools export carries custom job names, NewIntervalVar, and AddNoOverlap.
  await page.locator('#foldOrTools > summary').click();
  await expect(page.locator('#exportCode')).toContainText('NewIntervalVar');
  await expect(page.locator('#exportCode')).toContainText('AddNoOverlap');
  await expect(page.locator('#exportCode')).toContainText('sourdough');
  await expect(page.locator('#exportCode')).toContainText('focaccia');
  await expect(page.locator('#exportCode')).toContainText('tart');
});

test('impossible entries (longer than window, circular before rules, 6-job cap) show clear errors and block solve', async ({ page, baseURL }) => {
  await openCustomOvens(page, baseURL);

  const row0 = page.locator('#customOvensJobList .cl-cpsat-editor-row').nth(0);
  // Job longer than its window: Bread has window 9:00-13:00 (4 h); set length to 5 h.
  await row0.locator('input[type="number"]').fill('5');
  await expect(page.locator('#customOvensErrors')).toBeVisible();
  await expect(page.locator('#customOvensErrors')).toContainText('longer than its 4 h window');
  await expect(page.locator('#customOvensSolveBtn')).toBeDisabled();

  // Fix duration back to 3 h -> errors clear.
  await row0.locator('input[type="number"]').fill('3');
  await expect(page.locator('#customOvensErrors')).toBeHidden();
  await expect(page.locator('#customOvensSolveBtn')).toBeEnabled();

  // Create a circle of "before" rules: Bread -> Cookies -> Bread.
  const id0 = await page.locator('#customOvensPrecBefore option').nth(0).getAttribute('value');
  const id1 = await page.locator('#customOvensPrecBefore option').nth(1).getAttribute('value');
  await page.locator('#customOvensPrecBefore').selectOption(id0);
  await page.locator('#customOvensPrecAfter').selectOption(id1);
  await page.locator('#customOvensAddPrecBtn').click();

  await page.locator('#customOvensPrecBefore').selectOption(id1);
  await page.locator('#customOvensPrecAfter').selectOption(id0);
  await page.locator('#customOvensAddPrecBtn').click();

  await expect(page.locator('#customOvensErrors')).toBeVisible();
  await expect(page.locator('#customOvensErrors')).toContainText('Circular "before" rule');
  await expect(page.locator('#customOvensErrors')).toContainText('Bread -> Cookies -> Bread');
  await expect(page.locator('#customOvensSolveBtn')).toBeDisabled();

  // Remove the cycle, then test the 6-job size limit.
  await page.locator('#customOvensPrecList button').first().click();
  await expect(page.locator('#customOvensErrors')).toBeHidden();

  while (await page.locator('#customOvensJobList .cl-cpsat-editor-row').count() < 6) {
    await page.locator('#customOvensAddJobBtn').click();
  }
  await expect(page.locator('#customOvensJobList .cl-cpsat-editor-row')).toHaveCount(6);
  await expect(page.locator('#customOvensAddJobBtn')).toBeDisabled();
  await expect(page.locator('#customOvensAddJobBtn')).toContainText('6 max');
});

test('schedule without a solution ends by saying so, and editing after solve marks lesson as older without losing edits', async ({ page, baseURL }) => {
  await openCustomOvens(page, baseURL);

  // Load Overbooked template (two 3h jobs on Oven A in 8:00-13:00 = 5h).
  await page.locator('#customOvensStartFrom [data-load-template="overbooked"]').click();
  await page.locator('#customOvensSolveBtn').click();

  await expect(page.locator('#cpsatCustomNotice')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#cpsatCustomNotice')).toContainText('No valid schedule');
  await expect(page.locator('#cpsatComparisonTakeaway')).toContainText('No schedule can fit these jobs');

  // Step to end and confirm infeasible terminal step.
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('No solution');
  await expect(page.locator('#traceCaptionText')).toContainText('Proved no schedule can fit');

  // Reopen editor and change Roast's done-by to 14:00 (offset 6) -> notice must say lesson is older.
  await page.locator('#customOvensToggleBtn').click();
  await expect(page.locator('#customOvensEditorBody')).toBeVisible();
  const roastDone = page.locator('#customOvensJobList .cl-cpsat-editor-row').nth(1).locator('select').nth(1);
  await roastDone.selectOption('6');
  await expect(page.locator('#cpsatCustomNotice')).toContainText('Jobs changed');
  await expect(page.locator('#cpsatCustomNotice')).toContainText('still for the schedule you solved last');

  // Trigger a solve, immediately reopen editor and edit Bread's name while solving:
  // finishing solve must NOT close the reopened editor or overwrite Bread's edited name.
  await page.locator('#customOvensSolveBtn').click();
  await page.locator('#customOvensToggleBtn').click();
  const breadName = page.locator('#customOvensJobList .cl-cpsat-editor-row').nth(0).locator('input[type="text"]');
  await breadName.fill('Rye Loaf');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.lcgResult?.status),
    { timeout: 20_000 }
  ).toBe('OPTIMAL');
  await expect(page.locator('#customOvensEditorBody')).toBeVisible();
  await expect(breadName).toHaveValue('Rye Loaf');
  await expect(page.locator('#cpsatCustomNotice')).toContainText('Jobs changed');
});

test('custom ovens keyboard entry, editor alignment, WCAG AA contrast in both themes, and 390 px mobile layout', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openCustomOvens(page, baseURL);

  // Verify editor controls share equal height and top-aligned labels at desktop width.
  const alignIssues = await page.evaluate(() => {
    const issues = [];
    const row = document.querySelector('#customOvensJobList .cl-cpsat-editor-row');
    const controls = [...row.querySelectorAll('input, select, button.cl-cpsat-remove-btn')];
    const heights = controls.map((el) => el.getBoundingClientRect().height);
    const tops = controls.map((el) => el.getBoundingClientRect().top);
    for (let i = 1; i < controls.length; i++) {
      if (Math.abs(heights[i] - heights[0]) > 2) {
        issues.push(`control ${i} height ${heights[i].toFixed(1)} != ${heights[0].toFixed(1)}`);
      }
      if (Math.abs(tops[i] - tops[0]) > 2) {
        issues.push(`control ${i} top ${tops[i].toFixed(1)} != ${tops[0].toFixed(1)}`);
      }
    }
    const labels = [...row.querySelectorAll('.cl-cpsat-field-lbl:not(.cl-cpsat-field-lbl-spacer)')];
    const lblTops = labels.map((el) => el.getBoundingClientRect().top);
    for (let i = 1; i < lblTops.length; i++) {
      if (Math.abs(lblTops[i] - lblTops[0]) > 2) {
        issues.push(`label ${i} top ${lblTops[i].toFixed(1)} != ${lblTops[0].toFixed(1)}`);
      }
    }
    return issues;
  });
  expect(alignIssues).toEqual([]);

  // Keyboard-only: focus first job name, type a new name, tab to hours, change value, then trigger validation alert.
  const firstRow = page.locator('#customOvensJobList .cl-cpsat-editor-row').nth(0);
  const nameIn = firstRow.locator('input[type="text"]');
  await nameIn.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Brioche');
  await expect(nameIn).toHaveValue('Brioche');

  await page.keyboard.press('Tab');
  await expect(firstRow.locator('input[type="number"]')).toBeFocused();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('6');
  await expect(page.locator('#customOvensErrors')).toBeVisible();

  // Measure WCAG AA contrast in both themes with error box and job inputs visible.
  const editorSelectors = [
    '.cl-custom-summary-text',
    '.cl-cpsat-limit-note',
    '.cl-cpsat-field-lbl',
    '.cl-cpsat-in-name',
    '.cl-cpsat-in-num',
    '.cl-cpsat-errors',
    '.cl-cpsat-error-list li',
    '.cl-cpsat-prec-empty',
    '#customOvensAddJobBtn',
    '#customOvensSolveBtn'
  ].join(', ');

  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, editorSelectors, theme);
    expect(measured.length).toBeGreaterThan(8);
    for (const m of measured) {
      expect(
        m.pass,
        `custom ovens ${theme}: "${m.text}" (${m.cls}) ratio ${m.ratio}:1 < ${m.need}:1`
      ).toBe(true);
    }
  }

  // Fix duration to 3, solve, and verify mobile 390 px overflow with editor closed and open.
  await firstRow.locator('input[type="number"]').fill('3');
  await page.locator('#customOvensSolveBtn').click();
  await expect(page.locator('#cpsatCustomNotice')).toContainText('Earliest finish', { timeout: 20_000 });

  await page.setViewportSize({ width: 390, height: 844 });
  for (const openEditor of [false, true]) {
    const isVis = await page.locator('#customOvensEditorBody').isVisible();
    if (isVis !== openEditor) {
      await page.locator('#customOvensToggleBtn').click();
    }
    for (const theme of ['light', 'dark']) {
      await page.locator(`button[data-theme-toggle="${theme}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `390px editor=${openEditor} ${theme} overflow`).toBeLessThanOrEqual(2);
    }
  }
});
