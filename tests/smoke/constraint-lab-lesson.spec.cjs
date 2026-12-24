// Constraint Lab CP Sudoku teaching lesson specs: trace exactness, pencil marks,
// plain-English sentences, backtrack restoration, folds, external demo notice,
// WCAG AA contrast in both themes, and 390 px mobile layout.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ANCHORS = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'data', 'constraint_lab', 'anchors.json'), 'utf8')
);
const PAGE = '/tools/constraint-lab.html';

async function openLessonReady(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab && window.ConstraintLab.ready)),
    { timeout: 20_000 }
  ).toBe(true);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab.getState().lesson)),
    { timeout: 20_000 }
  ).toBe(true);
}

test('opens lesson-first on Starter 9x9 with folds closed, pairwise default, and exact pencil marks', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  // All reference and setup folds start closed.
  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }

  // Default preset is Starter 9x9 using pairwise AllDifferent, positioned at Step 1 (Start).
  const initial = await page.evaluate(() => ({
    preset: document.getElementById('cpPresetSelect').value,
    allDiff: document.getElementById('cpAllDiffMode').value,
    index: window.ConstraintLab.player.index,
    stepCount: window.ConstraintLab.getState().lesson.steps.length,
    rawCount: window.ConstraintLab.getState().result.trace.steps.length
  }));
  expect(initial.preset).toBe('sudoku_guided');
  expect(initial.allDiff).toBe('pairwise');
  expect(initial.index).toBe(0);
  expect(initial.stepCount).toBeGreaterThanOrEqual(60);
  expect(initial.stepCount).toBeLessThanOrEqual(100);

  // Start step renders 28 clue values and 53 empty cells with full 1..9 pencil marks.
  await expect(page.locator('#visualStage .cl-sudoku-cell.is-given')).toHaveCount(28);
  await expect(page.locator('#visualStage .cl-sudoku-cell .cl-pm-grid')).toHaveCount(53);
  await expect(page.locator('#visualStage .cl-sudoku-cell[data-cell="r0c0"]')).toHaveAttribute('data-candidates', '1,2,3,4,5,6,7,8,9');
  await expect(page.locator('#traceStepKind')).toHaveText('Start');

  // Step forward to Row 1 deduction: sentence names Row 1 with no raw coordinates,
  // cause cells are highlighted, and every cell's DOM candidates match the trace.
  await page.locator('#btnStepFwd').click();
  await expect(page.locator('#traceStepMeta')).toContainText('Step 2 /');
  const row1Caption = await page.locator('#traceCaptionText').textContent();
  expect(row1Caption).toMatch(/Row 1/i);
  expect(row1Caption).not.toMatch(/\br\d+c\d+\b|constraint #/i);
  expect(await page.locator('#visualStage .cl-sudoku-cell.is-cause').count()).toBeGreaterThan(0);

  const row1DomMatches = await page.evaluate(() => {
    const step = window.ConstraintLab.getState().lesson.steps[1];
    const cells = document.querySelectorAll('#visualStage .cl-sudoku-cell');
    const diffs = [];
    for (const cell of cells) {
      const name = cell.getAttribute('data-cell');
      const expected = [...step.domains.get(name)].sort((a, b) => a - b).join(',');
      const actual = cell.getAttribute('data-candidates');
      if (actual !== expected) diffs.push({ name, actual, expected });
    }
    return { count: cells.length, diffs };
  });
  expect(row1DomMatches.count).toBe(81);
  expect(row1DomMatches.diffs).toEqual([]);

  // Jump to next forced cell advances from Row 1 to the first forced cell step, then to the second.
  await page.locator('#btnJumpForced').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Forced');
  const firstForcedStep = await page.evaluate(() => ({
    index: window.ConstraintLab.player.index,
    caption: document.getElementById('traceCaptionText').textContent
  }));
  expect(firstForcedStep.caption).toContain('Column 5 already has 1, 2, 6, 7, 8, and 9');
  expect(firstForcedStep.caption).toContain('3 and 4 were already ruled out');
  expect(firstForcedStep.caption).toContain('row 5, column 5 must be 5');

  await page.locator('#btnJumpForced').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Forced');
  const secondForcedIdx = await page.evaluate(() => window.ConstraintLab.player.index);
  expect(secondForcedIdx).toBeGreaterThan(firstForcedStep.index);

  // Jump to guess: caption explains stuck state and names row 1, column 7.
  await page.locator('#btnJumpGuess').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Guess');
  const guessCaption = await page.locator('#traceCaptionText').textContent();
  expect(guessCaption).toMatch(/Stuck/i);
  expect(guessCaption).toMatch(/row 1, column 7/i);
  await expect(page.locator('#visualStage .cl-sudoku-cell[data-cell="r0c6"]')).toHaveClass(/is-guess/);
  await expect(page.locator('#visualStage .cl-sudoku-cell[data-cell="r0c6"]')).toHaveAttribute('data-candidates', '5');

  // Jump to conflict: board shows exact state just before failing propagation,
  // highlights emptied cell in box 1, and shows no partial '?' placeholders.
  await page.locator('#btnJumpConflict').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Dead end');
  const conflictCaption = await page.locator('#traceCaptionText').textContent();
  expect(conflictCaption).toContain('box 1');
  expect(conflictCaption).not.toMatch(/\br\d+c\d+\b|constraint #/i);
  await expect(page.locator('#visualStage .cl-sudoku-cell.is-conflict')).toHaveCount(1);
  await expect(page.locator('#visualStage .cl-sudoku-cell[data-cell="r2c1"]')).toHaveAttribute('data-conflict-empty', 'true');
  await expect(page.locator('#visualStage .cl-sudoku-untraced')).toHaveCount(0);

  // Jump to undo (backtrack): restores candidates in previously pruned cells.
  await page.locator('#btnJumpBacktrack').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Undo');
  const undoCaption = await page.locator('#traceCaptionText').textContent();
  expect(undoCaption).toContain('Undo back to row 1, column 7');
  expect(await page.locator('#visualStage .cl-sudoku-cell.is-restored').count()).toBeGreaterThan(0);

  const undoDomMatches = await page.evaluate(() => {
    const idx = window.ConstraintLab.player.index;
    const step = window.ConstraintLab.getState().lesson.steps[idx];
    const r0c6 = document.querySelector('#visualStage .cl-sudoku-cell[data-cell="r0c6"]').getAttribute('data-candidates');
    const r2c1 = document.querySelector('#visualStage .cl-sudoku-cell[data-cell="r2c1"]').getAttribute('data-candidates');
    return {
      r0c6,
      r2c1,
      expectedR0c6: [...step.domains.get('r0c6')].sort((a, b) => a - b).join(','),
      expectedR2c1: [...step.domains.get('r2c1')].sort((a, b) => a - b).join(',')
    };
  });
  expect(undoDomMatches.r0c6).toBe('5,9');
  expect(undoDomMatches.r0c6).toBe(undoDomMatches.expectedR0c6);
  expect(undoDomMatches.r2c1).toBe(undoDomMatches.expectedR2c1);

  // Step back from undo returns cleanly to the dead end step and its exact DOM candidates.
  await page.locator('#btnStepBack').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Dead end');
  await expect(page.locator('#traceCaptionText')).toHaveText(conflictCaption);
  await expect(page.locator('#visualStage .cl-sudoku-cell[data-cell="r0c6"]')).toHaveAttribute('data-candidates', '5');

  // Jump to end solves to the exact Wikipedia anchor solution (unique solution of Starter 9x9).
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  const finalDigits = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage .cl-sudoku-cell .cl-sudoku-val'))
      .map((el) => el.textContent.trim())
      .join('')
  );
  expect(finalDigits).toBe(ANCHORS.sudoku[0].solution);
});

test('pairwise traces with conflicts keep every step exact against engine domainSizes and align backtrack ranges', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  // Replay three pairwise traces that hit conflicts (including inputOrder and Inkala where
  // the engine narrows extra cells before a wipeout) and verify every single cell count.
  const report = await page.evaluate(async () => {
    const cases = [
      { name: 'guided-firstFail', kind: 'guided', order: 'firstFail' },
      { name: 'guided-inputOrder', kind: 'guided', order: 'inputOrder' },
      { name: 'inkala-firstFail', kind: 'inkala', order: 'firstFail' }
    ];

    const guidedModel = window.ConstraintLab.getState().model;
    const inkalaBuilt = await window.ConstraintLab.engine.buildInkala2012SudokuCp();
    const out = [];

    for (const tc of cases) {
      const model = tc.kind === 'guided' ? guidedModel : inkalaBuilt.model;
      const res = await window.ConstraintLab.engine.solveCp(model, {
        allDifferentMode: 'pairwise',
        varOrdering: tc.order,
        valOrdering: 'minValue',
        traceBudget: 400
      });
      const lesson = window.ConstraintLab.buildSudokuLesson(model, res);
      const rawSteps = res.trace.steps;
      const initSizes = Object.fromEntries(model.variables.map((v) => [v.name, v.max - v.min + 1]));

      let conflictsChecked = 0;
      let backtracksChecked = 0;
      let cellChecks = 0;
      const mismatches = [];
      const badBacktracks = [];
      const badSentences = [];

      for (let i = 0; i < lesson.steps.length; i++) {
        const st = lesson.steps[i];
        if (/\br\d+c\d+\b|constraint #|marked with \?/i.test(st.sentence)) {
          badSentences.push({ i, sentence: st.sentence });
        }

        if (st.kind === 'backtrack') {
          backtracksChecked += 1;
          const next = lesson.steps[i + 1];
          if (next && next.kind === 'guess' && !(st.rawRange[1] < next.rawRange[0])) {
            badBacktracks.push({ i, rawRange: st.rawRange, nextRawRange: next.rawRange });
          }
        }

        let expectedSizes;
        if (st.kind === 'conflict') {
          conflictsChecked += 1;
          const prevRawIdx = st.rawRange[0] - 1;
          expectedSizes = prevRawIdx >= 0 ? rawSteps[prevRawIdx].payload.domainSizes : initSizes;
          const prevLesson = lesson.steps[i - 1];
          for (const [vn, dom] of st.domains.entries()) {
            if (dom.size !== prevLesson.domains.get(vn).size) {
              mismatches.push({ i, kind: 'conflict_vs_prev_lesson', vn, got: dom.size, exp: prevLesson.domains.get(vn).size });
            }
          }
        } else if (st.rawRange[1] === -1) {
          expectedSizes = initSizes;
        } else {
          expectedSizes = rawSteps[st.rawRange[1]].payload.domainSizes;
        }

        for (const [vn, dom] of st.domains.entries()) {
          cellChecks += 1;
          if (dom.size !== expectedSizes[vn]) {
            mismatches.push({ i, kind: st.kind, rawRange: st.rawRange, vn, got: dom.size, exp: expectedSizes[vn] });
          }
        }
      }

      out.push({
        name: tc.name,
        conflictsChecked,
        backtracksChecked,
        cellChecks,
        exactnessIssues: lesson.exactnessIssues.length,
        mismatches,
        badBacktracks,
        badSentences
      });
    }
    return out;
  });

  for (const r of report) {
    expect(r.conflictsChecked, `${r.name} should hit at least one conflict`).toBeGreaterThan(0);
    expect(r.backtracksChecked, `${r.name} should backtrack at least once`).toBeGreaterThan(0);
    expect(r.cellChecks).toBeGreaterThan(2000);
    expect(r.exactnessIssues, `${r.name} exactnessIssues`).toBe(0);
    expect(r.mismatches, `${r.name} candidate count mismatches`).toEqual([]);
    expect(r.badBacktracks, `${r.name} backtrack rawRange must precede next branch`).toEqual([]);
    expect(r.badSentences, `${r.name} sentences must stay plain English`).toEqual([]);
  }
});

test('every propagate step names exactly one group, names every changed cell, and skips no-op repeats', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  const audit = await page.evaluate(async () => {
    const extractGroups = (sentence) => {
      const withoutCells = sentence.replace(/\brow \d+,\s*col(?:umn)? \d+\b/gi, '');
      const matches = withoutCells.match(/\b(?:row|column|box)\s+\d+\b/gi) || [];
      return [...new Set(matches.map((m) => m.toLowerCase()))];
    };
    const cellLabel = (vn) => {
      const m = /^r(\d+)c(\d+)$/.exec(vn);
      return m ? `row ${Number(m[1]) + 1}, column ${Number(m[2]) + 1}` : vn;
    };

    const guidedModel = window.ConstraintLab.getState().model;
    const inkalaBuilt = await window.ConstraintLab.engine.buildInkala2012SudokuCp();
    const cases = [
      { name: 'guided-pairwise', model: guidedModel, mode: 'pairwise' },
      { name: 'guided-regin', model: guidedModel, mode: 'globalRegin' },
      { name: 'inkala-pairwise', model: inkalaBuilt.model, mode: 'pairwise' },
      { name: 'inkala-regin', model: inkalaBuilt.model, mode: 'globalRegin' }
    ];

    const results = [];
    for (const tc of cases) {
      const res = await window.ConstraintLab.engine.solveCp(tc.model, {
        allDifferentMode: tc.mode,
        varOrdering: 'firstFail',
        valOrdering: 'minValue',
        traceBudget: 400
      });
      const lesson = window.ConstraintLab.buildSudokuLesson(tc.model, res);
      let propagateCount = 0;
      const groupViolations = [];
      const missingCells = [];
      const bundledPhrases = [];
      const missingRegions = [];
      const missingEarlierAck = [];

      for (let i = 0; i < lesson.steps.length; i++) {
        const st = lesson.steps[i];
        if (st.kind !== 'narrow' && st.kind !== 'forced') continue;
        propagateCount += 1;

        const groups = extractGroups(st.sentence);
        if (groups.length !== 1 || (st.regionLabel && groups[0] !== st.regionLabel)) {
          groupViolations.push({ i, groups, regionLabel: st.regionLabel, sentence: st.sentence });
        }
        if (/plus \d+ more|and \d+ more|other groups|\b(?:rows|columns|boxes)\s+\d+/i.test(st.sentence)) {
          bundledPhrases.push({ i, sentence: st.sentence });
        }
        for (const vn of st.prunedByCell.keys()) {
          const name = cellLabel(vn);
          if (!st.sentence.includes(name)) {
            missingCells.push({ i, cell: name, sentence: st.sentence });
          }
        }
        if (!st.regionCells || st.regionCells.length === 0) {
          missingRegions.push(i);
        }
        if (st.kind === 'forced') {
          const prev = lesson.steps[i - 1];
          const fixedSet = new Set();
          for (const vn of st.regionCells) {
            const d = prev.domains.get(vn);
            if (d && d.size === 1) fixedSet.add([...d][0]);
          }
          const needsAck = st.newlyForced.some((nf) => {
            const prunedNow = st.prunedByCell.get(nf.cell) || [];
            for (let d = 1; d <= lesson.geom.gridSize; d++) {
              if (d !== nf.value && !fixedSet.has(d) && !prunedNow.includes(d)) return true;
            }
            return false;
          });
          if (needsAck && !st.sentence.includes('already ruled out')) {
            missingEarlierAck.push({ i, sentence: st.sentence });
          }
        }
      }

      results.push({
        name: tc.name,
        propagateCount,
        groupViolations,
        missingCells,
        bundledPhrases,
        missingRegions,
        missingEarlierAck
      });
    }

    // Verify duplicate and empty-pruned propagate events are skipped in the lesson.
    const guidedRes = window.ConstraintLab.getState().result;
    const baseLen = window.ConstraintLab.buildSudokuLesson(guidedModel, guidedRes).steps.length;
    const dupSteps = guidedRes.trace.steps.map((s) => ({ ...s, payload: { ...s.payload } }));
    dupSteps.splice(1, 0, JSON.parse(JSON.stringify(dupSteps[0])));
    dupSteps.splice(3, 0, { ...JSON.parse(JSON.stringify(dupSteps[2])), payload: { ...dupSteps[2].payload, pruned: [] } });
    const withNoOpsLen = window.ConstraintLab.buildSudokuLesson(guidedModel, {
      ...guidedRes,
      trace: { ...guidedRes.trace, steps: dupSteps }
    }).steps.length;

    return { results, baseLen, withNoOpsLen };
  });

  for (const r of audit.results) {
    expect(r.propagateCount, `${r.name} propagateCount`).toBeGreaterThan(20);
    expect(r.groupViolations, `${r.name} single-group violations`).toEqual([]);
    expect(r.missingCells, `${r.name} unnamed changed cells`).toEqual([]);
    expect(r.bundledPhrases, `${r.name} bundled phrases`).toEqual([]);
    expect(r.missingRegions, `${r.name} missing region highlight`).toEqual([]);
    expect(r.missingEarlierAck, `${r.name} missing earlier-eliminated wording`).toEqual([]);
  }
  expect(audit.withNoOpsLen).toBe(audit.baseLen);
});

test('Mini 4x4 warm-up, folded raw trace log, Regin callout, and external demo link notice work', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  // External link to Explainable CP-SAT Sudoku demo intercepts clicks with the site notice dialog.
  const demoLink = page.locator('#cpDemoNote a[data-external]');
  await expect(demoLink).toHaveAttribute('href', 'https://sudoku-cp-sat.jesse-anderson.net/');
  await demoLink.click();
  const notice = page.locator('#externalNotice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Leaving Tools Hub for Explainable CP-SAT: Sudoku');
  await expect(notice).toContainText('Back button');
  await notice.locator('button', { hasText: 'Stay here' }).click();
  await expect(notice).not.toBeVisible();

  // Open Under the hood: raw trace log lists engine events and clicking one jumps the player.
  await page.locator('#foldUnderHood > summary').click();
  await expect(page.locator('#rawTraceList .cl-raw-item')).toHaveCount(85);
  await page.locator('#rawTraceList .cl-raw-item[data-raw-index="70"]').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Dead end');

  // Regin comparison button inside Under the hood runs pairwise vs Regin on Starter 9x9.
  await page.locator('#cpReginCompareQuickBtn').click();
  await expect(page.locator('#secondaryPanel')).toBeVisible();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().secondaryData?.rows?.length ?? 0),
    { timeout: 15_000 }
  ).toBe(2);
  const starterComp = await page.evaluate(() => window.ConstraintLab.getState().secondaryData.rows.map((r) => r.stats.nodes));
  expect(starterComp[0]).toBe(1);
  expect(starterComp[1]).toBe(3);

  // Switch via top puzzle picker to Mini 4x4 warm-up.
  await page.locator('#cpLessonPicker button[data-cp-preset="sudoku_4x4"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().model?.name),
    { timeout: 15_000 }
  ).toBe('Mini 4x4 Sudoku');
  await expect(page.locator('#visualStage .cl-sudoku-cell')).toHaveCount(16);
  await expect(page.locator('#visualStage .cl-sudoku-cell.is-given')).toHaveCount(4);
  await expect(page.locator('#visualStage .cl-sudoku-cell[data-cell="r0c0"]')).toHaveAttribute('data-candidates', '1,2,3,4');

  // Jump to end and verify independently that every row, column, and 2x2 box has {1, 2, 3, 4}.
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  const grid4 = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage .cl-sudoku-cell .cl-sudoku-val'))
      .map((el) => Number(el.textContent.trim()))
  );
  expect(grid4).toHaveLength(16);
  for (let i = 0; i < 4; i++) {
    const row = grid4.slice(i * 4, i * 4 + 4).sort((a, b) => a - b);
    const col = [0, 1, 2, 3].map((r) => grid4[r * 4 + i]).sort((a, b) => a - b);
    expect(row).toEqual([1, 2, 3, 4]);
    expect(col).toEqual([1, 2, 3, 4]);
  }
  for (let br = 0; br < 2; br++) {
    for (let bc = 0; bc < 2; bc++) {
      const box = [
        grid4[(br * 2) * 4 + (bc * 2)],
        grid4[(br * 2) * 4 + (bc * 2 + 1)],
        grid4[(br * 2 + 1) * 4 + (bc * 2)],
        grid4[(br * 2 + 1) * 4 + (bc * 2 + 1)]
      ].sort((a, b) => a - b);
      expect(box).toEqual([1, 2, 3, 4]);
    }
  }
});

test('CP lesson clears WCAG AA contrast in both themes and fits 390 px with no overflow', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  const contrastSelectors = [
    '.cl-h2', '.cl-lead', '.cl-meta', '.cl-pick-btn', '.cl-tab',
    '.cl-btn', '.cl-btn-primary', '.cl-step-kind', '.cl-caption-text',
    '.cl-axis-lbl', '.cl-sudoku-val', '.cl-pm-digit.is-possible',
    '.cl-pm-digit.is-removed', '.cl-pm-digit.is-restored',
    '.cl-guess-tag', '.cl-conflict-tag', '.cl-legend-item',
    '.cl-demo-link-note', '.cl-ext-link', '.cl-step-guide-summary',
    '.cl-regin-copy', '.cl-raw-num', '.cl-raw-kind', '.cl-raw-note',
    '.cl-status-pill'
  ].join(', ');

  // Measure contrast on a propagation step, conflict step, and backtrack step in both themes.
  const probeSteps = await page.evaluate(() => {
    const steps = window.ConstraintLab.getState().lesson.steps;
    return [
      steps.findIndex((s) => s.kind === 'narrow'),
      steps.findIndex((s) => s.kind === 'conflict'),
      steps.findIndex((s) => s.kind === 'backtrack')
    ].filter((i) => i >= 0);
  });
  expect(probeSteps.length).toBe(3);

  for (const idx of probeSteps) {
    await page.evaluate((i) => window.ConstraintLab.player.seek(i), idx);
    for (const theme of ['dark', 'light']) {
      const measured = await measureContrast(page, contrastSelectors, theme);
      expect(measured.length).toBeGreaterThan(20);
      for (const m of measured) {
        expect(
          m.pass,
          `step ${idx} ${theme} theme: "${m.text}" (${m.cls}) measures ${m.ratio}:1, needs ${m.need}:1`
        ).toBe(true);
      }
    }
  }

  // Mobile 390 px check: no horizontal overflow in either theme (folds closed and open),
  // and the 9x9 Sudoku grid fits inside 390 px.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const openFolds of [false, true]) {
    await page.evaluate((open) => {
      for (const d of document.querySelectorAll('details')) d.open = open;
    }, openFolds);
    for (const theme of ['light', 'dark']) {
      await page.locator(`button[data-theme-toggle="${theme}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `390px overflow (theme=${theme}, foldsOpen=${openFolds})`).toBeLessThanOrEqual(2);
    }
  }

  const gridBox = await page.locator('#visualStage .cl-sudoku-grid').boundingBox();
  expect(gridBox).not.toBeNull();
  expect(gridBox.x).toBeGreaterThanOrEqual(0);
  expect(gridBox.x + gridBox.width).toBeLessThanOrEqual(391);
});

test('cut-off traces never show finalAssignment early, and Inkala finishes under Regin while pairwise cuts off honestly', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  // Small traceBudget check across N-Queens, Worker Assignment, and Sudoku:
  // no recorded step or terminal trace-limit step may substitute finalAssignment.
  const cutoffAudit = await page.evaluate(async () => {
    const nqBuilt = await window.ConstraintLab.engine.buildNQueensCp(8);
    const nqCut = await window.ConstraintLab.engine.solveCp(nqBuilt.json, {
      allDifferentMode: 'pairwise',
      varOrdering: 'firstFail',
      valOrdering: 'minValue',
      traceBudget: 25
    });
    const nqDisplay = window.ConstraintLab.buildCpTraceForPlayer(nqCut);
    const nqFinalSteps = [];
    for (let i = 0; i < nqDisplay.steps.length; i++) {
      const st = window.ConstraintLab.reconstructCpState(
        nqBuilt.model,
        nqDisplay.steps,
        i,
        nqCut.solution?.assignment || null,
        nqCut.solution?.objective ?? null
      );
      if (st.finalAssignment !== null) nqFinalSteps.push(i);
    }

    const nqLessonCut = window.ConstraintLab.buildNQueensLesson(nqBuilt.model, nqCut);
    const nqLessonMatchesFinal = nqLessonCut.steps.some((st) => {
      for (let r = 0; r < 8; r++) {
        const d = st.domains.get(`q_${r}`);
        if (!d || d.size !== 1 || !d.has(nqCut.solution.assignment[`q_${r}`])) return false;
      }
      return true;
    });

    const waBuilt = await window.ConstraintLab.engine.buildWorkerAssignmentCp();
    const waCut = await window.ConstraintLab.engine.solveCp(waBuilt.json, {
      allDifferentMode: 'pairwise',
      varOrdering: 'firstFail',
      valOrdering: 'minValue',
      traceBudget: 20
    });
    const waDisplay = window.ConstraintLab.buildCpTraceForPlayer(waCut);
    const waFinalSteps = [];
    for (let i = 0; i < waDisplay.steps.length; i++) {
      const st = window.ConstraintLab.reconstructCpState(
        waBuilt.model,
        waDisplay.steps,
        i,
        waCut.solution?.assignment || null,
        waCut.solution?.objective ?? null
      );
      if (st.finalAssignment !== null) waFinalSteps.push(i);
    }
    const waLessonCut = window.ConstraintLab.buildWorkerLesson(waBuilt.model, waCut);
    const waLessonMatchesFinal = waLessonCut.steps.some((st) =>
      Object.entries(waCut.solution.assignment).every(([vn, val]) => {
        const d = st.domains.get(vn);
        return d && d.size === 1 && d.has(val);
      })
    );

    // Full Worker Assignment trace: earlier incumbents (26, 22, 20, 14) must not show optimal 13.
    const waFull = await window.ConstraintLab.engine.solveCp(waBuilt.json, {
      allDifferentMode: 'pairwise',
      varOrdering: 'firstFail',
      valOrdering: 'minValue',
      traceBudget: 1200
    });
    const waEarlyFinalOnIncumbent = [];
    let waOptimalHit = false;
    for (let i = 0; i < waFull.trace.steps.length; i++) {
      const raw = waFull.trace.steps[i];
      const st = window.ConstraintLab.reconstructCpState(
        waBuilt.model,
        waFull.trace.steps,
        i,
        waFull.solution?.assignment || null,
        waFull.solution?.objective ?? null
      );
      if (raw.kind === 'incumbent' && raw.payload.value !== waFull.solution.objective && st.finalAssignment !== null) {
        waEarlyFinalOnIncumbent.push({ i, value: raw.payload.value });
      }
      if (raw.kind === 'incumbent' && raw.payload.value === waFull.solution.objective && st.finalAssignment !== null) {
        waOptimalHit = true;
      }
    }

    return {
      nqTruncated: nqCut.trace.truncated,
      nqLastKind: nqDisplay.steps[nqDisplay.steps.length - 1]?.kind,
      nqLastNote: nqDisplay.steps[nqDisplay.steps.length - 1]?.note,
      nqFinalSteps,
      nqLessonLastKind: nqLessonCut.steps[nqLessonCut.steps.length - 1]?.kind,
      nqLessonLastSentence: nqLessonCut.steps[nqLessonCut.steps.length - 1]?.sentence,
      nqLessonMatchesFinal,
      waTruncated: waCut.trace.truncated,
      waLastKind: waDisplay.steps[waDisplay.steps.length - 1]?.kind,
      waLastNote: waDisplay.steps[waDisplay.steps.length - 1]?.note,
      waFinalSteps,
      waLessonLastKind: waLessonCut.steps[waLessonCut.steps.length - 1]?.kind,
      waLessonLastSentence: waLessonCut.steps[waLessonCut.steps.length - 1]?.sentence,
      waLessonMatchesFinal,
      waEarlyFinalOnIncumbent,
      waOptimalHit
    };
  });

  expect(cutoffAudit.nqTruncated).toBe(true);
  expect(cutoffAudit.nqLastKind).toBe('truncated');
  expect(cutoffAudit.nqLastNote).toContain('Trace budget reached');
  expect(cutoffAudit.nqFinalSteps).toEqual([]);
  expect(cutoffAudit.nqLessonLastKind).toBe('truncated');
  expect(cutoffAudit.nqLessonLastSentence).toContain('Trace budget reached');
  expect(cutoffAudit.nqLessonMatchesFinal).toBe(false);

  expect(cutoffAudit.waTruncated).toBe(true);
  expect(cutoffAudit.waLastKind).toBe('truncated');
  expect(cutoffAudit.waLastNote).toContain('Trace budget reached');
  expect(cutoffAudit.waFinalSteps).toEqual([]);
  expect(cutoffAudit.waLessonLastKind).toBe('truncated');
  expect(cutoffAudit.waLessonLastSentence).toContain('Trace budget reached');
  expect(cutoffAudit.waLessonMatchesFinal).toBe(false);
  expect(cutoffAudit.waEarlyFinalOnIncumbent).toEqual([]);
  expect(cutoffAudit.waOptimalHit).toBe(true);

  // Live UI verification of a cut-off N-Queens trace (8-Queens Find All hits 150-step budget):
  // jumping to end lands on Trace limit and never shows the final solution assignment.
  await page.locator('#foldUnderHood > summary').click();
  await page.locator('#cpPresetSelect').selectOption('nqueens');
  await page.locator('#cpNQueensN').fill('8');
  await page.locator('#cpNQueensN').dispatchEvent('change');
  await page.locator('#cpFindAll').check();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().result?.trace?.truncated ?? false),
    { timeout: 15_000 }
  ).toBe(true);
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Trace limit');
  await expect(page.locator('#traceCaptionText')).toContainText('Trace budget reached');
  const cutoffMatchesFinal = await page.evaluate(() => {
    const finalSol = window.ConstraintLab.getState().result.solution.assignment;
    const domQueens = Array.from(document.querySelectorAll('#visualStage .cl-nq-cell[data-queen-row]'));
    if (domQueens.length !== 8) return false;
    return domQueens.every((el) => Number(el.getAttribute('data-queen-col')) === finalSol[`q_${el.getAttribute('data-queen-row')}`]);
  });
  expect(cutoffMatchesFinal).toBe(false);
  await page.locator('#cpFindAll').uncheck();

  // Inkala 2012 under pairwise stays honestly cut off at Trace budget reached.
  await page.locator('#cpAllDiffMode').selectOption('pairwise');
  await page.locator('#cpLessonPicker button[data-cp-preset="sudoku_inkala"]').click();
  await expect.poll(
    () => page.evaluate(() => ({
      name: window.ConstraintLab.getState().model?.name,
      truncated: window.ConstraintLab.getState().result?.trace?.truncated
    })),
    { timeout: 20_000 }
  ).toEqual({ name: '9x9 Sudoku - Inkala 2012 (CP)', truncated: true });

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Trace limit');
  await expect(page.locator('#traceCaptionText')).toContainText('Trace budget reached');
  const pairwiseFilled = await page.locator('#visualStage .cl-sudoku-cell .cl-sudoku-val').count();
  expect(pairwiseFilled).toBeLessThan(81);

  // Switching Inkala 2012 to Regin's rule finishes the full trace without truncation.
  await page.locator('#cpAllDiffMode').selectOption('globalRegin');
  await expect.poll(
    () => page.evaluate(() => ({
      truncated: window.ConstraintLab.getState().result?.trace?.truncated,
      lastKind: window.ConstraintLab.getState().lesson?.steps?.at(-1)?.kind
    })),
    { timeout: 20_000 }
  ).toEqual({ truncated: false, lastKind: 'solution' });

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  const inkalaAudit = await page.evaluate(async () => {
    const givens = await window.ConstraintLab.engine.inkala2012SudokuGivens();
    const digits = Array.from(document.querySelectorAll('#visualStage .cl-sudoku-cell .cl-sudoku-val'))
      .map((el) => Number(el.textContent.trim()));
    return { givens, digits };
  });
  expect(inkalaAudit.digits).toHaveLength(81);
  for (let i = 0; i < 81; i++) {
    const ch = inkalaAudit.givens[i];
    if (ch >= '1' && ch <= '9') {
      expect(inkalaAudit.digits[i]).toBe(Number(ch));
    }
  }
  for (let i = 0; i < 9; i++) {
    const row = inkalaAudit.digits.slice(i * 9, i * 9 + 9).sort((a, b) => a - b);
    const col = Array.from({ length: 9 }, (_, r) => inkalaAudit.digits[r * 9 + i]).sort((a, b) => a - b);
    expect(row).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(col).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  }
  for (let br = 0; br < 3; br++) {
    for (let bc = 0; bc < 3; bc++) {
      const box = [];
      for (let dr = 0; dr < 3; dr++) {
        for (let dc = 0; dc < 3; dc++) {
          box.push(inkalaAudit.digits[(br * 3 + dr) * 9 + (bc * 3 + dc)]);
        }
      }
      expect(box.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    }
  }
});

test('N-Queens lesson matches engine domainSizes at every step, shades exact attacks, and solves cleanly', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  // Folds stay closed when switching to N-Queens via the top puzzle picker.
  await page.locator('#cpLessonPicker button[data-cp-preset="nqueens"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('nqueens');
  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }
  await expect(page.locator('#lessonHeading')).toContainText('N-Queens');
  await expect(page.locator('#cpDemoNote')).toBeHidden();

  // Audit exactness across N=4, 6, 8 in both pairwise and globalRegin modes.
  const audit = await page.evaluate(async () => {
    const out = [];
    for (const n of [4, 6, 8]) {
      const built = await window.ConstraintLab.engine.buildNQueensCp(n);
      const initSizes = Object.fromEntries(built.model.variables.map((v) => [v.name, v.max - v.min + 1]));
      for (const mode of ['pairwise', 'globalRegin']) {
        const res = await window.ConstraintLab.engine.solveCp(built.json, {
          allDifferentMode: mode,
          varOrdering: 'firstFail',
          valOrdering: 'minValue',
          traceBudget: 1200
        });
        const lesson = window.ConstraintLab.buildNQueensLesson(built.model, res);
        const rawSteps = res.trace.steps;
        const mismatches = [];
        const badSentences = [];

        for (let i = 0; i < lesson.steps.length; i++) {
          const st = lesson.steps[i];
          if (/\bq_\d+\b|diag_pos|diag_neg|constraint #/i.test(st.sentence)) {
            badSentences.push({ i, sentence: st.sentence });
          }
          let exp;
          if (st.kind === 'conflict' && !st.hasPrunedOnConflict) {
            const prev = st.rawRange[0] - 1;
            exp = prev >= 0 ? rawSteps[prev].payload.domainSizes : initSizes;
          } else if (st.rawRange[1] === -1) {
            exp = initSizes;
          } else {
            exp = rawSteps[st.rawRange[1]].payload.domainSizes;
          }
          for (let r = 0; r < n; r++) {
            const got = st.domains.get(`q_${r}`).size;
            if (got !== exp[`q_${r}`]) {
              mismatches.push({ i, r, got, exp: exp[`q_${r}`] });
            }
          }
        }
        out.push({
          name: `N=${n}-${mode}`,
          steps: lesson.steps.length,
          exactnessIssues: lesson.exactnessIssues.length,
          mismatches,
          badSentences
        });
      }
    }
    return out;
  });

  for (const r of audit) {
    expect(r.steps, `${r.name} steps`).toBeGreaterThan(10);
    expect(r.exactnessIssues, `${r.name} exactnessIssues`).toBe(0);
    expect(r.mismatches, `${r.name} domainSize mismatches`).toEqual([]);
    expect(r.badSentences, `${r.name} plain-English check`).toEqual([]);
  }

  // Verify default 6-Queens final solution independently (6 non-attacking queens on distinct rows, cols, diagonals).
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  const q6 = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage .cl-nq-cell[data-queen-row]')).map((el) => ({
      r: Number(el.getAttribute('data-queen-row')),
      c: Number(el.getAttribute('data-queen-col'))
    }))
  );
  expect(q6).toHaveLength(6);
  expect(new Set(q6.map((q) => q.r)).size).toBe(6);
  expect(new Set(q6.map((q) => q.c)).size).toBe(6);
  expect(new Set(q6.map((q) => q.r + q.c)).size).toBe(6);
  expect(new Set(q6.map((q) => q.r - q.c)).size).toBe(6);

  // Switch to 4-Queens and walk through row, column, diagonal shading, dead end, undo, and solution.
  await page.locator('#foldUnderHood > summary').click();
  await page.locator('#cpNQueensN').fill('4');
  await page.locator('#cpNQueensN').dispatchEvent('change');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.nQueensGeom?.n),
    { timeout: 10_000 }
  ).toBe(4);

  await expect(page.locator('#traceStepKind')).toHaveText('Start');
  await expect(page.locator('#visualStage .cl-nq-cell[data-state="open"]')).toHaveCount(16);

  // Step 2: place queen in row 1, column 1 -> row 1 other squares shaded as row-attacked.
  await page.locator('#btnStepFwd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Guess');
  await expect(page.locator('#traceCaptionText')).toContainText('row 1, column 1');
  await expect(page.locator('#visualStage .cl-nq-cell[data-queen-row="0"][data-queen-col="0"]')).toHaveCount(1);
  await expect(page.locator('#visualStage .cl-nq-cell[data-row="1"][data-attack-reason="row"]')).toHaveCount(3);

  // Step 3: column 1 attacked by queen in row 1, column 1.
  await page.locator('#btnStepFwd').click();
  await expect(page.locator('#traceCaptionText')).toContainText('The queen in row 1, column 1 attacks column 1');
  await expect(page.locator('#visualStage .cl-nq-cell[data-col="1"][data-attack-reason="col"]')).toHaveCount(3);

  // Step 4: down-right diagonal attacked by queen in row 1, column 1 -> row 2 cannot use column 2.
  await page.locator('#btnStepFwd').click();
  await expect(page.locator('#traceCaptionText')).toContainText('The queen in row 1, column 1 attacks this down-right diagonal');
  await expect(page.locator('#traceCaptionText')).toContainText('row 2 cannot use column 2');
  await expect(page.locator('#visualStage .cl-nq-cell[data-row="2"][data-col="2"]')).toHaveAttribute('data-attack-reason', 'diag_neg');

  // Verify DOM in-domain counts per row match both Open badges and engine domainSizes.
  const domRowCheck = await page.evaluate(() => {
    const idx = window.ConstraintLab.player.index;
    const step = window.ConstraintLab.getState().lesson.steps[idx];
    const diffs = [];
    for (let r = 0; r < 4; r++) {
      const domInDom = document.querySelectorAll(`#visualStage .cl-nq-cell[data-row="${r + 1}"][data-in-domain="true"]`).length;
      const badge = Number(document.querySelector(`#visualStage .cl-nq-row-count[data-row-open="${r + 1}"]`).getAttribute('data-open-count'));
      const exp = step.domains.get(`q_${r}`).size;
      if (domInDom !== exp || badge !== exp) diffs.push({ r, domInDom, badge, exp });
    }
    return diffs;
  });
  expect(domRowCheck).toEqual([]);

  // Jump buttons work: forced queen, dead end, undo, and final solution.
  await page.locator('#btnJumpForced').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Forced');

  await page.locator('#btnJumpConflict').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Dead end');
  await expect(page.locator('#traceCaptionText')).toContainText('row 3 has no safe square left');

  await page.locator('#btnJumpBacktrack').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Undo');
  await expect(page.locator('#traceCaptionText')).toContainText('Undo the queen in row 2, column 3');
  expect(await page.locator('#visualStage .cl-nq-cell.is-restored').count()).toBeGreaterThan(0);

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  const q4 = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage .cl-nq-cell[data-queen-row]')).map((el) => ({
      r: Number(el.getAttribute('data-queen-row')),
      c: Number(el.getAttribute('data-queen-col'))
    }))
  );
  expect(q4).toHaveLength(4);
  expect(new Set(q4.map((q) => q.r)).size).toBe(4);
  expect(new Set(q4.map((q) => q.c)).size).toBe(4);
  expect(new Set(q4.map((q) => q.r + q.c)).size).toBe(4);
  expect(new Set(q4.map((q) => q.r - q.c)).size).toBe(4);
});

test('Worker Assignment lesson matches engine domainSizes, narrates bound tightening, and proves optimal cost 13', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  // Switch via top puzzle picker while folds stay closed.
  await page.locator('#cpLessonPicker button[data-cp-preset="worker_assignment"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('worker');
  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }
  await expect(page.locator('#lessonHeading')).toContainText('Worker Assignment');
  await expect(page.locator('#cpDemoNote')).toBeHidden();

  // Audit exactness across both minValue and maxValue traces.
  const audit = await page.evaluate(async () => {
    const built = await window.ConstraintLab.engine.buildWorkerAssignmentCp();
    const initSizes = Object.fromEntries(built.model.variables.map((v) => [v.name, v.max - v.min + 1]));
    const out = [];
    for (const valOrder of ['minValue', 'maxValue']) {
      const res = await window.ConstraintLab.engine.solveCp(built.json, {
        allDifferentMode: 'pairwise',
        varOrdering: 'firstFail',
        valOrdering: valOrder,
        traceBudget: 1200
      });
      const lesson = window.ConstraintLab.buildWorkerLesson(built.model, res);
      const rawSteps = res.trace.steps;
      const mismatches = [];
      const badSentences = [];
      let boundSteps = 0;
      let incumbentSteps = 0;

      for (let i = 0; i < lesson.steps.length; i++) {
        const st = lesson.steps[i];
        if (/\bassign_[a-z]+_[a-z]+\b|constraint #/i.test(st.sentence)) {
          badSentences.push({ i, sentence: st.sentence });
        }
        if (st.kind === 'bound') boundSteps += 1;
        if (st.kind === 'incumbent') incumbentSteps += 1;

        let exp;
        if (st.kind === 'conflict') {
          const prev = st.rawRange[0] - 1;
          exp = prev >= 0 ? rawSteps[prev].payload.domainSizes : initSizes;
        } else if (st.rawRange[1] === -1) {
          exp = initSizes;
        } else {
          exp = rawSteps[st.rawRange[1]].payload.domainSizes;
        }
        for (const [vn, dom] of st.domains.entries()) {
          if (dom.size !== exp[vn]) {
            mismatches.push({ i, vn, got: dom.size, exp: exp[vn] });
          }
        }
      }
      out.push({
        valOrder,
        steps: lesson.steps.length,
        boundSteps,
        incumbentSteps,
        exactnessIssues: lesson.exactnessIssues.length,
        mismatches,
        badSentences
      });
    }
    return out;
  });

  for (const r of audit) {
    expect(r.steps, `${r.valOrder} steps`).toBeGreaterThan(30);
    expect(r.boundSteps, `${r.valOrder} cost-bound steps`).toBeGreaterThan(0);
    expect(r.incumbentSteps, `${r.valOrder} incumbent steps`).toBeGreaterThanOrEqual(2);
    expect(r.exactnessIssues, `${r.valOrder} exactnessIssues`).toBe(0);
    expect(r.mismatches, `${r.valOrder} domainSize mismatches`).toEqual([]);
    expect(r.badSentences, `${r.valOrder} plain-English check`).toEqual([]);
  }

  // Live UI walkthrough: start -> first incumbent -> bound cut -> dead end -> undo -> proved optimal.
  await expect(page.locator('#traceStepKind')).toHaveText('Start');
  await expect(page.locator('#visualStage .cl-wm-cell[data-state="open"]')).toHaveCount(16);
  await expect(page.locator('#visualStage [data-incumbent-cost]')).toHaveText('None yet');

  await page.locator('#btnJumpIncumbent').click();
  await expect(page.locator('#traceStepKind')).toHaveText('New best');
  await expect(page.locator('#traceCaptionText')).toContainText('Found a plan costing 26');
  await expect(page.locator('#traceCaptionText')).toContainText('cannot beat 26');
  await expect(page.locator('#visualStage [data-incumbent-cost]')).toHaveText('26');
  await expect(page.locator('#visualStage [data-cutoff-text]')).toHaveText('<= 25');

  await page.locator('#btnJumpBound').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Cost bound');
  await expect(page.locator('#traceCaptionText')).toContainText('Dave');
  await expect(page.locator('#traceCaptionText')).toContainText('Testing');
  await expect(page.locator('#visualStage .cl-wm-cell[data-var="assign_dave_testing"]')).toHaveAttribute('data-state', 'crossed');
  await expect(page.locator('#visualStage .cl-wm-cell[data-var="assign_dave_testing"]')).toHaveAttribute('data-cross-reason', 'bound');

  await page.locator('#btnJumpConflict').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Dead end');
  await expect(page.locator('#traceCaptionText')).toContainText('Dave');

  await page.locator('#btnJumpBacktrack').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Undo');

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  await expect(page.locator('#traceCaptionText')).toContainText('Proved optimal');
  await expect(page.locator('#traceCaptionText')).toContainText('13');
  await expect(page.locator('#visualStage [data-chosen-cost]')).toHaveText('13');

  // Independently verify rendered DOM assignment against all 24 permutations + implication rule.
  const matrixCheck = await page.evaluate(() => {
    const cells = Array.from(document.querySelectorAll('#visualStage .cl-wm-cell'));
    const chosen = cells.filter((c) => c.getAttribute('data-state') === 'chosen').map((c) => ({
      worker: c.getAttribute('data-worker'),
      task: c.getAttribute('data-task'),
      cost: Number(c.getAttribute('data-cost'))
    }));
    const costTable = {};
    for (const c of cells) {
      costTable[`${c.getAttribute('data-worker')}:${c.getAttribute('data-task')}`] = Number(c.getAttribute('data-cost'));
    }
    return { chosen, costTable };
  });

  expect(matrixCheck.chosen).toHaveLength(4);
  expect(new Set(matrixCheck.chosen.map((x) => x.worker)).size).toBe(4);
  expect(new Set(matrixCheck.chosen.map((x) => x.task)).size).toBe(4);
  const aliceChoice = matrixCheck.chosen.find((x) => x.worker === 'alice');
  const daveChoice = matrixCheck.chosen.find((x) => x.worker === 'dave');
  if (aliceChoice.task === 'backend') expect(daveChoice.task).toBe('docs');
  const renderedSum = matrixCheck.chosen.reduce((acc, x) => acc + x.cost, 0);

  // Brute-force all 4! = 24 permutations independently to confirm 13 is the exact optimum.
  const workers = ['alice', 'bob', 'carol', 'dave'];
  const tasks = ['design', 'backend', 'testing', 'docs'];
  let bestBrute = Infinity;
  const permute = (arr, k = 0) => {
    if (k === arr.length) {
      const impHolds = arr[0] !== 'backend' || arr[3] === 'docs';
      if (impHolds) {
        const sum = workers.reduce((acc, w, idx) => acc + matrixCheck.costTable[`${w}:${arr[idx]}`], 0);
        if (sum < bestBrute) bestBrute = sum;
      }
      return;
    }
    for (let i = k; i < arr.length; i++) {
      [arr[k], arr[i]] = [arr[i], arr[k]];
      permute(arr, k + 1);
      [arr[k], arr[i]] = [arr[i], arr[k]];
    }
  };
  permute([...tasks]);
  expect(renderedSum).toBe(bestBrute);
  expect(renderedSum).toBe(13);
});

test('N-Queens and Worker Assignment lessons pass WCAG AA contrast in both themes and fit 390 px', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  const nqSelectors = [
    '.cl-h2', '.cl-lead', '.cl-meta', '.cl-pick-btn', '.cl-btn',
    '.cl-step-kind', '.cl-caption-text', '.cl-axis-lbl',
    '.cl-nq-queen', '.cl-nq-open-mark', '.cl-nq-attack-mark',
    '.cl-nq-row-count', '.cl-legend-item'
  ].join(', ');

  await page.locator('#cpLessonPicker button[data-cp-preset="nqueens"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('nqueens');

  const nqProbes = await page.evaluate(() => {
    const steps = window.ConstraintLab.getState().lesson.steps;
    return [
      steps.findIndex((s) => s.kind === 'narrow'),
      steps.findIndex((s) => s.kind === 'forced'),
      steps.findIndex((s) => s.kind === 'conflict'),
      steps.findIndex((s) => s.kind === 'backtrack')
    ].filter((i) => i >= 0);
  });
  expect(nqProbes.length).toBe(4);

  for (const idx of nqProbes) {
    await page.evaluate((i) => window.ConstraintLab.player.seek(i), idx);
    for (const theme of ['dark', 'light']) {
      const measured = await measureContrast(page, nqSelectors, theme);
      expect(measured.length).toBeGreaterThan(20);
      for (const m of measured) {
        expect(
          m.pass,
          `N-Queens step ${idx} ${theme}: "${m.text}" (${m.cls}) measures ${m.ratio}:1, needs ${m.need}:1`
        ).toBe(true);
      }
    }
  }

  const waSelectors = [
    '.cl-h2', '.cl-lead', '.cl-meta', '.cl-pick-btn', '.cl-btn',
    '.cl-step-kind', '.cl-caption-text', '.cl-bound-label', '.cl-bound-val',
    '.cl-worker-rule-note', '.cl-worker-matrix th', '.cl-wm-cost', '.cl-wm-tag',
    '.cl-legend-item'
  ].join(', ');

  await page.locator('#cpLessonPicker button[data-cp-preset="worker_assignment"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('worker');

  const waProbes = await page.evaluate(() => {
    const steps = window.ConstraintLab.getState().lesson.steps;
    return [
      steps.findIndex((s) => s.kind === 'incumbent'),
      steps.findIndex((s) => s.kind === 'bound'),
      steps.findIndex((s) => s.kind === 'conflict'),
      steps.findIndex((s) => s.kind === 'backtrack')
    ].filter((i) => i >= 0);
  });
  expect(waProbes.length).toBe(4);

  for (const idx of waProbes) {
    await page.evaluate((i) => window.ConstraintLab.player.seek(i), idx);
    for (const theme of ['dark', 'light']) {
      const measured = await measureContrast(page, waSelectors, theme);
      expect(measured.length).toBeGreaterThan(20);
      for (const m of measured) {
        expect(
          m.pass,
          `Worker step ${idx} ${theme}: "${m.text}" (${m.cls}) measures ${m.ratio}:1, needs ${m.need}:1`
        ).toBe(true);
      }
    }
  }

  // 390 px mobile layout check for both Worker Assignment and 8-Queens in both themes.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const preset of ['worker_assignment', 'nqueens']) {
    await page.locator(`#cpLessonPicker button[data-cp-preset="${preset}"]`).click();
    await expect.poll(
      () => page.evaluate((p) => window.ConstraintLab.getState().lesson?.lessonKind === (p === 'nqueens' ? 'nqueens' : 'worker'), preset),
      { timeout: 15_000 }
    ).toBe(true);

    for (const theme of ['light', 'dark']) {
      await page.locator(`button[data-theme-toggle="${theme}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `390px overflow (${preset}, ${theme})`).toBeLessThanOrEqual(2);
    }

    const boxSel = preset === 'nqueens' ? '#visualStage .cl-nq-grid' : '#visualStage .cl-worker-matrix';
    const box = await page.locator(boxSel).boundingBox();
    expect(box).not.toBeNull();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(391);
  }
});

test('N-Queens size control appears directly under CP picker with folds closed and mirrors fold slider', async ({ page, baseURL }) => {
  await openLessonReady(page, baseURL);

  // Hidden on Sudoku, visible when N-Queens is clicked, folds stay closed.
  await expect(page.locator('#nqueensSizeBar')).toBeHidden();
  await page.locator('#cpLessonPicker button[data-cp-preset="nqueens"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('nqueens');

  await expect(page.locator('#foldUnderHood')).not.toHaveAttribute('open', '');
  await expect(page.locator('#nqueensSizeBar')).toBeVisible();
  await expect(page.locator('#nqueensSizeVal')).toHaveText('N = 6');
  await expect(page.locator('#nqueensSizeBar button[data-nq-size="6"]')).toHaveAttribute('aria-pressed', 'true');

  // Click quick button 8 -> updates board, top slider, and mirrored fold slider.
  await page.locator('#nqueensSizeBar button[data-nq-size="8"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.nQueensGeom?.n),
    { timeout: 15_000 }
  ).toBe(8);
  await expect(page.locator('#nqueensSizeVal')).toHaveText('N = 8');
  await expect(page.locator('#nqueensSizeRange')).toHaveValue('8');
  await expect(page.locator('#cpNQueensN')).toHaveValue('8');
  await expect(page.locator('#cpNQueensNVal')).toHaveText('N = 8');

  // Drag top slider to 5 -> updates board, quick button, and mirrored fold slider.
  await page.locator('#nqueensSizeRange').fill('5');
  await page.locator('#nqueensSizeRange').dispatchEvent('change');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.nQueensGeom?.n),
    { timeout: 15_000 }
  ).toBe(5);
  await expect(page.locator('#nqueensSizeBar button[data-nq-size="5"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#cpNQueensN')).toHaveValue('5');

  // Measure contrast on the size bar in both themes and verify no overflow at 390 px.
  const barSelectors = '#nqueensSizeBar .cl-nurse-subbar-label, #nqueensSizeBar .cl-pick-btn, #nqueensSizeVal';
  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, barSelectors, theme);
    expect(measured.length).toBeGreaterThanOrEqual(6);
    for (const m of measured) {
      expect(m.pass, `N-Queens size bar ${theme}: "${m.text}" ${m.ratio}:1 < ${m.need}:1`).toBe(true);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.locator(`button[data-theme-toggle="${theme}"]`).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `N-Queens size bar 390px overflow (${theme})`).toBeLessThanOrEqual(2);
  }

  // Switching to Sudoku or another tab hides the size bar.
  await page.locator('#cpLessonPicker button[data-cp-preset="sudoku_guided"]').click();
  await expect(page.locator('#nqueensSizeBar')).toBeHidden();
});
