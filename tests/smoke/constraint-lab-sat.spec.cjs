// Constraint Lab SAT teaching lesson specs: trace replay exactness, clause statuses,
// plain-English sentences, cut-off trace behavior, closed folds, contrast, and 390 px layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/constraint-lab.html';

async function openSatReady(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab && window.ConstraintLab.ready)),
    { timeout: 20_000 }
  ).toBe(true);
  await page.locator('#tab-sat').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 20_000 }
  ).toBe('sat');
}

test('SAT tab opens on lesson with folds closed, exact clause statuses, and plain-English sentences', async ({ page, baseURL }) => {
  await openSatReady(page, baseURL);

  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }
  await expect(page.locator('#lessonHeading')).toContainText('SAT');
  await expect(page.locator('#traceStepMeta')).toContainText('Step 1 /');
  await expect(page.locator('#traceStepKind')).toHaveText('Start');

  // PHP(4,3) starts with 22 open clauses and 0 satisfied/unit/conflicting.
  await expect(page.locator('#visualStage .cl-sat-clause-row')).toHaveCount(22);
  await expect(page.locator('#visualStage [data-sat-count="open"]')).toContainText('22');

  // Step forward to first guess: names p_0_0 = false (level 1).
  await page.locator('#btnStepFwd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Guess');
  const guessText = await page.locator('#traceCaptionText').textContent();
  expect(guessText).toContain('Guess p_0_0 = false (level 1)');

  // Jump to next forced literal: names the exact unit clause and forced literal.
  await page.locator('#btnJumpForced').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Forced');
  const forcedText = await page.locator('#traceCaptionText').textContent();
  expect(forcedText).toContain('Clause 1');
  expect(forcedText).toContain('p_0_2');
  expect(forcedText).toContain('must be true');

  // Jump to conflict: names the conflicting clause and marks it conflicting in the DOM.
  await page.locator('#btnJumpConflict').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Dead end');
  const conflictText = await page.locator('#traceCaptionText').textContent();
  expect(conflictText).toMatch(/Clause \d+ .* is now false at level \d+: conflict/);
  expect(await page.locator('#visualStage .cl-sat-clause-row.is-conflicting').count()).toBeGreaterThanOrEqual(1);
  await expect(page.locator('#visualStage svg text', { hasText: /^CONFLICT$/ })).toBeVisible();

  // Jump to learn & backjump: names the learned clause and backjump level.
  await page.locator('#btnJumpBacktrack').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Learn & jump');
  const learnText = await page.locator('#traceCaptionText').textContent();
  expect(learnText).toMatch(/Learned clause \d+ .* jump back to level \d+/);
});

test('SAT lesson replay matches raw trace across CDCL, DPLL, 4-Queens, uf20, and Sudoku CNF', async ({ page, baseURL }) => {
  await openSatReady(page, baseURL);

  const report = await page.evaluate(async () => {
    const { engine, buildSatLesson, loadAnchors, loadSatlibFile } = window.ConstraintLab;
    const anchors = await loadAnchors();

    function parseDimacs(text) {
      const clauses = [];
      let numVars = 0;
      let cur = [];
      for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('c')) continue;
        if (line.startsWith('%')) break;
        if (line.startsWith('p')) { numVars = Number(line.split(/\s+/)[2]) || 0; continue; }
        for (const t of line.split(/\s+/)) {
          const v = Number(t);
          if (!Number.isInteger(v)) continue;
          if (v === 0) { if (cur.length) { clauses.push(cur); cur = []; } }
          else cur.push(v);
        }
      }
      if (cur.length) clauses.push(cur);
      return { name: 'DIMACS', numVars, clauses };
    }

    const cases = [];
    const php = (await engine.compilePigeonholeSat(4, 3, 'pairwise')).cnf;
    cases.push({ name: 'php43-cdcl', cnf: php, algo: 'cdcl', res: await engine.solveSat(php, { algorithm: 'cdcl', traceBudget: 400 }) });
    cases.push({ name: 'php43-dpll', cnf: php, algo: 'dpll', res: await engine.solveSat(php, { algorithm: 'dpll', traceBudget: 400 }) });

    const nq4 = (await engine.compileNQueensSat(4, 'pairwise')).cnf;
    cases.push({ name: 'nq4-cdcl', cnf: nq4, algo: 'cdcl', res: await engine.solveSat(nq4, { algorithm: 'cdcl', traceBudget: 400 }) });

    const uf20Raw = await loadSatlibFile('uf20-01.cnf');
    const uf20 = parseDimacs(uf20Raw);
    cases.push({ name: 'uf20-cdcl', cnf: uf20, algo: 'cdcl', res: await engine.solveDimacs(uf20Raw, { algorithm: 'cdcl', traceBudget: 400 }) });

    const sud = (await engine.compileSudokuSat(anchors.sudoku[0].givens, 'pairwise')).cnf;
    cases.push({ name: 'sudoku-cdcl', cnf: sud, algo: 'cdcl', res: await engine.solveSat(sud, { algorithm: 'cdcl', traceBudget: 800 }) });

    return cases.map((c) => {
      const lesson = buildSatLesson(c.cnf, c.res, { algorithm: c.algo });
      let clauseTotalMismatches = 0;
      for (const st of lesson.steps) {
        const sum = st.clauseCounts.satisfied + st.clauseCounts.open + st.clauseCounts.unit + st.clauseCounts.conflicting;
        if (sum !== st.clauseCount) clauseTotalMismatches += 1;
      }
      return {
        name: c.name,
        steps: lesson.steps.length,
        exactnessIssues: lesson.exactnessIssues,
        clauseTotalMismatches,
        lastKind: lesson.steps.at(-1)?.kind
      };
    });
  });

  for (const r of report) {
    expect(r.steps, `${r.name} steps`).toBeGreaterThan(2);
    expect(r.exactnessIssues, `${r.name} exactnessIssues`).toEqual([]);
    expect(r.clauseTotalMismatches, `${r.name} clause totals`).toBe(0);
  }
  expect(report.find((r) => r.name === 'nq4-cdcl').lastKind).toBe('solution');
  expect(report.find((r) => r.name === 'uf20-cdcl').lastKind).toBe('solution');
});

test('SAT cut-off trace with small traceBudget never reveals final solution early', async ({ page, baseURL }) => {
  await openSatReady(page, baseURL);

  const check = await page.evaluate(async () => {
    const { engine, buildSatLesson } = window.ConstraintLab;
    const nq4 = (await engine.compileNQueensSat(4, 'pairwise')).cnf;
    const res = await engine.solveSat(nq4, { algorithm: 'cdcl', traceBudget: 8 });
    const lesson = buildSatLesson(nq4, res, { algorithm: 'cdcl' });
    const anySolutionStep = lesson.steps.some((s) => s.kind === 'solution' || s.isSolution);
    const maxSatisfied = Math.max(...lesson.steps.map((s) => s.clauseCounts.satisfied));
    return {
      status: res.status,
      truncated: res.trace.truncated,
      totalClauses: nq4.clauses.length,
      anySolutionStep,
      maxSatisfied,
      lastKind: lesson.steps.at(-1)?.kind,
      lastSentence: lesson.steps.at(-1)?.sentence
    };
  });

  expect(check.status).toBe('OPTIMAL');
  expect(check.truncated).toBe(true);
  expect(check.anySolutionStep).toBe(false);
  expect(check.maxSatisfied).toBeLessThan(check.totalClauses);
  expect(check.lastKind).toBe('truncated');
  expect(check.lastSentence).toContain('Trace budget reached');
});

test('SAT lesson passes WCAG AA contrast in both themes and has no overflow at 390 px', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSatReady(page, baseURL);

  // Move to a conflict step so satisfied, open, unit, and conflicting elements are all visible.
  await page.locator('#btnJumpConflict').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Dead end');

  const selectors = [
    '#traceCaptionText',
    '#traceStepKind',
    '#visualStage .cl-sat-pill',
    '#visualStage .cl-sat-clause-badge',
    '#visualStage .cl-sat-lit',
    '#visualStage .cl-lit-chip'
  ].join(', ');

  for (const theme of ['light', 'dark']) {
    const measured = await measureContrast(page, selectors, theme);
    expect(measured.length).toBeGreaterThan(10);
    for (const m of measured) {
      expect(
        m.pass,
        `SAT ${theme} theme: "${m.text}" (${m.cls}) measures ${m.ratio}:1, needs ${m.need}:1`
      ).toBe(true);
    }

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${theme} 390px overflow`).toBeLessThanOrEqual(2);
  }
});
