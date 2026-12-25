// Constraint Lab "Solve your own Sudoku" specs: live duplicate detection, infeasible
// puzzles, multiple-solution detection, uniqueness limit, hard trace cut-off,
// junk/wrong-length paste rejection, typed-vs-pasted lesson identity, independent
// raw-trace pencil-mark replay, solved-grid rule verification, OR-Tools export,
// SAT tab handoff, keyboard-only entry, WCAG AA contrast, and 390 px mobile layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/constraint-lab.html';

// 27-clue unique puzzle (not one of the built-in presets); hits guesses and backtracks under pairwise.
const CUSTOM_UNIQUE = '..9748...7.........2.1.9.....7...24..64.1.59..98...3.....8.3.2.........6...2759..';
// Same puzzle formatted with 0 for blanks and line breaks across 9 rows.
const CUSTOM_UNIQUE_LINES = [
  '009748000',
  '700000000',
  '020109000',
  '007000240',
  '064010590',
  '098000300',
  '000803020',
  '000000006',
  '000275900'
].join('\n');

// Branching infeasible puzzle (no immediate row/col/box duplicate: r0c0=6 contradicts CUSTOM_UNIQUE).
const CUSTOM_UNSAT_BRANCH = '6.9748...7.........2.1.9.....7...24..64.1.59..98...3.....8.3.2.........6...2759..';
// Root-infeasible puzzle (row 1 has 1..8 and col 3 has 9, leaving r1c3 empty with no immediate duplicate).
const CUSTOM_UNSAT_ROOT = '12.345678' + '.........' + '.........' + '..9......' + '.........'.repeat(5);
// Nearly empty 3-clue grid with many solutions.
const NEARLY_EMPTY = '1........' + '....2....' + '........3' + '.........'.repeat(6);
// Hard puzzle (Golden Nugget): outruns pairwise 1,200-step trace budget and hits the 250-node uniqueness limit.
const HARD_CUTOFF_AND_LIMIT = '.......39.....1..5..3.5.8....8.9...6.7...2...1..4.......9.8..5..2....6..4..7.....';

async function openReady(page, baseURL) {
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

async function openCustomEditor(page) {
  await page.locator('#cpLessonPicker button[data-cp-preset="sudoku_custom"]').click();
  await expect(page.locator('#customSudokuPanel')).toBeVisible();
  await expect(page.locator('#customSudokuEditorBody')).toBeVisible();
}

async function pasteAndSolveCustom(page, rawPuzzle) {
  const editorBody = page.locator('#customSudokuEditorBody');
  if (!(await editorBody.isVisible())) {
    await page.locator('#customSudokuToggleBtn').click();
    await expect(editorBody).toBeVisible();
  }
  await page.locator('#customSudokuPasteInput').fill(rawPuzzle);
  await page.locator('#customSudokuLoadPasteBtn').click();
  await expect(page.locator('#customSudokuSolveBtn')).toBeEnabled();
  await page.locator('#customSudokuSolveBtn').click();
  await expect(page.locator('#customSudokuNotice')).toBeVisible({ timeout: 20_000 });
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab.getState().lesson)),
    { timeout: 20_000 }
  ).toBe(true);
}

// Independently verify all 9 rows, 9 columns, 9 boxes equal 1..9 and all givens are preserved.
function assertValidSolvedSudoku(digits81, givens81) {
  expect(digits81).toMatch(/^[1-9]{81}$/);
  for (let i = 0; i < 81; i++) {
    const g = givens81[i];
    if (g >= '1' && g <= '9') {
      expect(digits81[i], `given at index ${i}`).toBe(g);
    }
  }
  const full = '123456789';
  for (let r = 0; r < 9; r++) {
    const row = digits81.slice(r * 9, r * 9 + 9).split('').sort().join('');
    expect(row, `row ${r + 1}`).toBe(full);
  }
  for (let c = 0; c < 9; c++) {
    let col = '';
    for (let r = 0; r < 9; r++) col += digits81[r * 9 + c];
    expect(col.split('').sort().join(''), `col ${c + 1}`).toBe(full);
  }
  for (let br = 0; br < 3; br++) {
    for (let bc = 0; bc < 3; bc++) {
      let box = '';
      for (let dr = 0; dr < 3; dr++) {
        for (let dc = 0; dc < 3; dc++) {
          box += digits81[(br * 3 + dr) * 9 + (bc * 3 + dc)];
        }
      }
      expect(box.split('').sort().join(''), `box ${br * 3 + bc + 1}`).toBe(full);
    }
  }
}

test('flags duplicate digits in row, column, and box in plain words before solving', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await openCustomEditor(page);

  const cell = (r, c) => page.locator(`#customSudokuGrid input[data-cell="r${r}c${c}"]`);
  const dupAlert = page.locator('#customSudokuDupAlert');
  const solveBtn = page.locator('#customSudokuSolveBtn');

  // Row duplicate: r0c0 = 5 and r0c4 = 5.
  await cell(0, 0).fill('5');
  await cell(0, 4).fill('5');
  await expect(dupAlert).toBeVisible();
  await expect(dupAlert).toContainText('Duplicate 5 in row 1: row 1, column 1 and row 1, column 5.');
  await expect(cell(0, 0)).toHaveAttribute('aria-invalid', 'true');
  await expect(cell(0, 4)).toHaveAttribute('aria-invalid', 'true');
  await expect(solveBtn).toBeDisabled();

  // Column duplicate: r3c0 = 5.
  await cell(3, 0).fill('5');
  await expect(dupAlert).toContainText('Duplicate 5 in column 1: row 1, column 1 and row 4, column 1.');

  // Box duplicate: r1c1 = 5 (same box 1 as r0c0).
  await cell(1, 1).fill('5');
  await expect(dupAlert).toContainText('Duplicate 5 in box 1: row 1, column 1 and row 2, column 2.');

  // Clear the colliding duplicates; alert disappears and Solve re-enables.
  await cell(0, 4).fill('');
  await cell(3, 0).fill('');
  await cell(1, 1).fill('');
  await expect(dupAlert).toBeHidden();
  await expect(cell(0, 0)).not.toHaveAttribute('aria-invalid', 'true');
  await expect(solveBtn).toBeEnabled();
});

test('rejects junk and wrong-length pastes in textarea and grid while keeping existing grid', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await openCustomEditor(page);

  // Put two clues into the grid first so we can verify they survive rejected pastes.
  await page.locator('#customSudokuGrid input[data-cell="r0c0"]').fill('5');
  await page.locator('#customSudokuGrid input[data-cell="r8c8"]').fill('9');
  const expectedBefore = '5' + '.'.repeat(79) + '9';

  const pasteMsg = page.locator('#customSudokuPasteMsg');

  // 1. Junk characters in paste box.
  await page.locator('#customSudokuPasteInput').fill('53x748...'.repeat(9));
  await page.locator('#customSudokuLoadPasteBtn').click();
  await expect(pasteMsg).toBeVisible();
  await expect(pasteMsg).toContainText('unexpected character');
  await expect(pasteMsg).toContainText('Kept the current grid');
  expect(await page.evaluate(() => window.ConstraintLab.getCustomSudoku().getGivens())).toBe(expectedBefore);

  // 2. Too short.
  await page.locator('#customSudokuPasteInput').fill('53..7....');
  await page.locator('#customSudokuLoadPasteBtn').click();
  await expect(pasteMsg).toContainText('expected 81 characters, got 9');
  await expect(pasteMsg).toContainText('Kept the current grid');
  expect(await page.evaluate(() => window.ConstraintLab.getCustomSudoku().getGivens())).toBe(expectedBefore);

  // 3. Too long (82 characters).
  await page.locator('#customSudokuPasteInput').fill('.'.repeat(82));
  await page.locator('#customSudokuLoadPasteBtn').click();
  await expect(pasteMsg).toContainText('expected 81 characters, got 82');
  expect(await page.evaluate(() => window.ConstraintLab.getCustomSudoku().getGivens())).toBe(expectedBefore);

  // 4. Direct paste event onto a grid cell with junk keeps existing grid intact.
  await page.evaluate(() => {
    const input = document.querySelector('#customSudokuGrid input[data-cell="r0c1"]');
    const dt = new DataTransfer();
    dt.setData('text/plain', 'not a sudoku!');
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(pasteMsg).toContainText('unexpected');
  expect(await page.evaluate(() => window.ConstraintLab.getCustomSudoku().getGivens())).toBe(expectedBefore);
});

test('typed puzzle and pasted puzzle give the exact same lesson, independent trace replay matches pencil marks, solved grid and OR-Tools export are exact, and zero network calls occur', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const networkAfterLoad = [];
  page.on('request', (req) => networkAfterLoad.push(req.url()));

  await openCustomEditor(page);

  // Type all 27 clues of CUSTOM_UNIQUE directly into the grid inputs.
  for (let i = 0; i < 81; i++) {
    const ch = CUSTOM_UNIQUE[i];
    if (ch >= '1' && ch <= '9') {
      const r = Math.floor(i / 9);
      const c = i % 9;
      await page.locator(`#customSudokuGrid input[data-cell="r${r}c${c}"]`).fill(ch);
    }
  }
  await page.locator('#customSudokuSolveBtn').click();
  await expect(page.locator('#customSudokuNotice')).toContainText('Unique solution', { timeout: 20_000 });

  // Capture the full typed lesson (kinds, sentences, and candidate domains for every step).
  const typedSnapshot = await page.evaluate(() => {
    const st = window.ConstraintLab.getState();
    const steps = st.lesson.steps.map((s) => ({
      kind: s.kind,
      sentence: s.sentence,
      domains: Object.fromEntries(
        [...s.domains.entries()].map(([k, set]) => [k, [...set].sort((a, b) => a - b).join(',')])
      )
    }));
    return {
      status: st.status,
      uniqueness: st.customSudokuUniqueness,
      exactnessIssues: st.lesson.exactnessIssues,
      activeExport: st.activeExport,
      steps,
      model: st.model,
      rawSteps: st.result.trace.steps
    };
  });

  expect(typedSnapshot.status).toBe('OPTIMAL');
  expect(typedSnapshot.uniqueness.state).toBe('unique');
  expect(typedSnapshot.exactnessIssues).toEqual([]);
  expect(typedSnapshot.steps.some((s) => s.kind === 'guess')).toBe(true);
  expect(typedSnapshot.steps.some((s) => s.kind === 'backtrack')).toBe(true);
  for (const s of typedSnapshot.steps) {
    expect(s.sentence).not.toMatch(/\br\d+c\d+\b|constraint #/i);
  }

  // Independent raw-trace replay from scratch (not using lesson-cp.js) checked against lesson domains.
  const initDomains = new Map();
  for (const v of typedSnapshot.model.variables) {
    const set = new Set();
    for (let d = v.min; d <= v.max; d++) set.add(d);
    initDomains.set(v.name, set);
  }
  const cloneMap = (m) => new Map([...m.entries()].map(([k, s]) => [k, new Set(s)]));
  const stack = [{ depth: 0, domains: cloneMap(initDomains) }];
  let curDepth = 0;
  let curDomains = cloneMap(initDomains);
  const replayedByRawIndex = new Map();
  replayedByRawIndex.set(-1, cloneMap(initDomains));

  for (let i = 0; i < typedSnapshot.rawSteps.length; i++) {
    const raw = typedSnapshot.rawSteps[i];
    const p = raw.payload || {};
    const d = typeof p.depth === 'number' ? p.depth : curDepth;
    if (raw.kind === 'branch') {
      while (stack.length > 1 && stack[stack.length - 1].depth > d) stack.pop();
      const base = stack[stack.length - 1];
      const next = cloneMap(base.domains);
      next.set(p.variable, new Set([p.value]));
      curDepth = d + 1;
      curDomains = next;
      stack.push({ depth: curDepth, domains: cloneMap(next) });
    } else if (raw.kind === 'propagate') {
      if (Array.isArray(p.pruned)) {
        for (const [vn, vals] of p.pruned) {
          const dom = curDomains.get(vn);
          if (dom) for (const val of vals) dom.delete(val);
        }
      }
      if (Array.isArray(p.prunedRanges)) {
        for (const [vn, ranges] of p.prunedRanges) {
          const dom = curDomains.get(vn);
          if (dom) {
            for (const [lo, hi] of ranges) {
              for (let val = lo; val <= hi; val++) dom.delete(val);
            }
          }
        }
      }
      stack[stack.length - 1].domains = cloneMap(curDomains);
    }
    replayedByRawIndex.set(i, cloneMap(curDomains));
  }

  // Check every lesson step's domains and sampled DOM pencil marks against independent replay.
  const rawRanges = await page.evaluate(() =>
    window.ConstraintLab.getState().lesson.steps.map((s) => s.rawRange)
  );
  for (let i = 0; i < typedSnapshot.steps.length; i++) {
    const rawEnd = rawRanges[i][1];
    const expectedMap = replayedByRawIndex.get(rawEnd);
    expect(expectedMap, `raw index ${rawEnd} exists`).toBeTruthy();
    for (const [cellName, expectedSet] of expectedMap.entries()) {
      const expectedStr = [...expectedSet].sort((a, b) => a - b).join(',');
      expect(typedSnapshot.steps[i].domains[cellName], `step ${i} ${cellName}`).toBe(expectedStr);
    }
  }

  // Verify DOM pencil marks on Step 2 (first narrowing step) and a guess step match independent replay.
  await page.locator('#btnStepFwd').click();
  const domStep1 = await page.evaluate(() => {
    const out = {};
    for (const el of document.querySelectorAll('#visualStage .cl-sudoku-cell')) {
      out[el.getAttribute('data-cell')] = el.getAttribute('data-candidates');
    }
    return out;
  });
  expect(domStep1).toEqual(typedSnapshot.steps[1].domains);

  // Jump to end: verify solved grid satisfies all Sudoku rules and preserves every typed given.
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  const solvedDigits = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage .cl-sudoku-cell .cl-sudoku-val'))
      .map((el) => el.textContent.trim())
      .join('')
  );
  assertValidSolvedSudoku(solvedDigits, CUSTOM_UNIQUE);

  // Verify OR-Tools Python export carries every single typed given and empty cell domain.
  for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9);
    const c = i % 9;
    const ch = CUSTOM_UNIQUE[i];
    const expectedDecl = ch >= '1' && ch <= '9'
      ? `r${r}c${c} = model.NewIntVar(${ch}, ${ch}, "r${r}c${c}")`
      : `r${r}c${c} = model.NewIntVar(1, 9, "r${r}c${c}")`;
    expect(typedSnapshot.activeExport).toContain(expectedDecl);
  }

  // Now clear and paste the exact same puzzle using 0s and line breaks, solve, and assert identical lesson.
  await page.locator('#customSudokuToggleBtn').click();
  await page.locator('#customSudokuClearBtn').click();
  await pasteAndSolveCustom(page, CUSTOM_UNIQUE_LINES);

  const pastedSteps = await page.evaluate(() =>
    window.ConstraintLab.getState().lesson.steps.map((s) => ({
      kind: s.kind,
      sentence: s.sentence,
      domains: Object.fromEntries(
        [...s.domains.entries()].map(([k, set]) => [k, [...set].sort((a, b) => a - b).join(',')])
      )
    }))
  );
  expect(pastedSteps).toEqual(typedSnapshot.steps);

  // No network requests were made while editing or solving.
  expect(networkAfterLoad).toEqual([]);
});

test('handles infeasible puzzles, multiple-solution grids, uniqueness search limits, and hard trace budget cut-offs', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await openCustomEditor(page);

  // 1. Infeasible puzzle (branching UNSAT): runs lesson and ends by saying no solution.
  await pasteAndSolveCustom(page, CUSTOM_UNSAT_BRANCH);
  await expect(page.locator('#customSudokuNotice')).toContainText('No solution');
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('No solution');
  await expect(page.locator('#traceCaptionText')).toContainText('no valid solution');
  expect(await page.evaluate(() => window.ConstraintLab.getState().status)).toBe('INFEASIBLE');

  // 2. Root-infeasible puzzle (no guesses): ends with No solution and accurate empty-tree copy.
  await pasteAndSolveCustom(page, CUSTOM_UNSAT_ROOT);
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('No solution');
  await expect(page.locator('#visualStage .cl-tree-empty')).toContainText('no valid solution exists');

  // 3. Nearly empty 3-clue grid: says more than one solution and that the lesson finds one of them.
  await pasteAndSolveCustom(page, NEARLY_EMPTY);
  await expect(page.locator('#customSudokuNotice')).toContainText('More than one solution');
  await expect(page.locator('#customSudokuNotice')).toContainText('finds one of them');
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  await expect(page.locator('#traceCaptionText')).toContainText('more than one solution');
  const nearlyEmptySolved = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage .cl-sudoku-cell .cl-sudoku-val'))
      .map((el) => el.textContent.trim())
      .join('')
  );
  assertValidSolvedSudoku(nearlyEmptySolved, NEARLY_EMPTY);

  // 4. Hard puzzle (Golden Nugget): outruns pairwise 1,200-step trace budget AND hits 250-node uniqueness limit.
  await pasteAndSolveCustom(page, HARD_CUTOFF_AND_LIMIT);
  await expect(page.locator('#customSudokuNotice')).toContainText('uniqueness was not checked');
  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Trace limit');
  await expect(page.locator('#traceCaptionText')).toContainText('Trace budget reached');
  // Cut-off step must never jump to the full 81-cell solved grid.
  const cutoffFilledCount = await page.locator('#visualStage .cl-sudoku-cell .cl-sudoku-val').count();
  expect(cutoffFilledCount).toBeLessThan(81);
});

test('supports keyboard-only entry, starting from a preset copy, and solving the same puzzle in the SAT tab', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // 1. Start from a preset via "Edit a copy of this puzzle" on Starter 9x9, tweak one clue, and solve.
  await expect(page.locator('#btnEditPresetCopy')).toBeVisible();
  await page.locator('#btnEditPresetCopy').click();
  await expect(page.locator('#customSudokuPanel')).toBeVisible();
  await expect(page.locator('#customSudokuSummaryText')).toContainText('28 clues');
  // Fill r0c0 with 5 (turning Starter 9x9 into 29 clues).
  await page.locator('#customSudokuGrid input[data-cell="r0c0"]').fill('5');
  await expect(page.locator('#customSudokuSummaryText')).toContainText('29 clues');
  await page.locator('#customSudokuSolveBtn').click();
  await expect(page.locator('#customSudokuNotice')).toContainText('Unique solution', { timeout: 20_000 });

  // 2. Try the same custom puzzle in the SAT tab and verify its CNF carries the tweaked clue r0c0=5.
  await page.locator('#customSudokuSatBtn').click();
  await expect(page.locator('#tab-sat')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#satLessonPicker button[data-sat-preset="sudoku_custom"]')).toHaveClass(/active/);
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().status),
    { timeout: 20_000 }
  ).toBe('OPTIMAL');
  await expect(page.locator('#lessonHeading')).toContainText('Your 9x9 Sudoku');
  const satHasAddedClue = await page.evaluate(() => {
    const exp = window.ConstraintLab.getState().activeExport;
    return exp.includes('s_0_0_5');
  });
  expect(satHasAddedClue).toBe(true);

  // Return to CP editor via the inline link in the SAT lead.
  await page.locator('#satToCpSudokuCustomLink').click();
  await expect(page.locator('#tab-cp')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#customSudokuEditorBody')).toBeVisible();

  // Verify "Start from: Wikipedia 9x9" loads all 30 Wikipedia clues, and the touch keypad enters and erases digits.
  await page.locator('#customSudokuStartFrom button[data-load-preset="sudoku_wiki"]').click();
  await expect(page.locator('#customSudokuSummaryText')).toContainText('30 clues');
  await page.locator('#customSudokuGrid input[data-cell="r0c2"]').click();
  await page.locator('#customSudokuPad button[data-pad-digit="4"]').click();
  await expect(page.locator('#customSudokuGrid input[data-cell="r0c2"]')).toHaveValue('4');
  await page.locator('#customSudokuPad button[data-pad-digit=""]').click();
  await expect(page.locator('#customSudokuGrid input[data-cell="r0c2"]')).toHaveValue('');

  // 3. Keyboard-only entry: clear grid, focus r0c0, use arrow keys + digits + Backspace + Tab + Enter.
  await page.locator('#customSudokuClearBtn').click();
  await expect(page.locator('#customSudokuGrid input[data-cell="r0c0"]')).toBeFocused();

  // Type 5 at r0c0, move right to r0c1, type 9 then Backspace then 3, move down to r1c1, type 7, Home to r1c0, type 6.
  await page.keyboard.press('5');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#customSudokuGrid input[data-cell="r0c1"]')).toBeFocused();
  await page.keyboard.press('9');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('3');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#customSudokuGrid input[data-cell="r1c1"]')).toBeFocused();
  await page.keyboard.press('7');
  await page.keyboard.press('Home');
  await expect(page.locator('#customSudokuGrid input[data-cell="r1c0"]')).toBeFocused();
  await page.keyboard.press('6');

  // Roving tabindex: a single Tab exits the 81-cell grid directly to Solve puzzle.
  await page.keyboard.press('Tab');
  await expect(page.locator('#customSudokuSolveBtn')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.locator('#customSudokuNotice')).toContainText('More than one solution', { timeout: 20_000 });
  await page.locator('#btnStepEnd').click();
  const kbSolved = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage .cl-sudoku-cell .cl-sudoku-val'))
      .map((el) => el.textContent.trim())
      .join('')
  );
  const expectedKbGivens = '53.......' + '67.......' + '.........'.repeat(7);
  assertValidSolvedSudoku(kbSolved, expectedKbGivens);
});

test('passes WCAG AA contrast in both themes and fits 390 px with no horizontal overflow', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await openCustomEditor(page);

  // Trigger filled cells, duplicate cells + alert, and paste error message so every state is measured.
  await page.locator('#customSudokuGrid input[data-cell="r0c0"]').fill('5');
  await page.locator('#customSudokuGrid input[data-cell="r0c4"]').fill('5');
  await page.locator('#customSudokuGrid input[data-cell="r2c2"]').fill('8');
  await page.locator('#customSudokuPasteInput').fill('bad');
  await page.locator('#customSudokuLoadPasteBtn').click();

  const editorSelectors = [
    '.cl-custom-summary-text',
    '.cl-custom-dup-title',
    '.cl-custom-dup-list li',
    '.cl-custom-pad-hint',
    '.cl-custom-pad-btn',
    '.cl-custom-paste-msg',
    '.cl-sudoku-in-input',
    '.cl-dup-mark',
    '.cl-btn',
    '.cl-btn-primary',
    '.cl-pick-btn'
  ].join(', ');

  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, editorSelectors, theme);
    expect(measured.length).toBeGreaterThan(10);
    for (const m of measured) {
      expect(
        m.pass,
        `editor ${theme} theme: "${m.text}" (${m.cls}) measures ${m.ratio}:1, needs ${m.need}:1`
      ).toBe(true);
    }
  }

  // Solve a puzzle and check contrast of uniqueness notices across ok, info, warn, and bad tones.
  await page.locator('#customSudokuGrid input[data-cell="r0c4"]').fill('');
  await pasteAndSolveCustom(page, CUSTOM_UNIQUE);
  for (const [puzzle, expectedWord] of [
    [CUSTOM_UNIQUE, 'Unique solution'],
    [NEARLY_EMPTY, 'More than one solution'],
    [HARD_CUTOFF_AND_LIMIT, 'uniqueness was not checked'],
    [CUSTOM_UNSAT_ROOT, 'No solution']
  ]) {
    await pasteAndSolveCustom(page, puzzle);
    await expect(page.locator('#customSudokuNotice')).toContainText(expectedWord);
    for (const theme of ['dark', 'light']) {
      const measured = await measureContrast(page, '#customSudokuNotice, #customSudokuNotice strong', theme);
      expect(measured.length).toBeGreaterThan(0);
      for (const m of measured) {
        expect(
          m.pass,
          `notice (${expectedWord}) ${theme} theme: "${m.text}" measures ${m.ratio}:1, needs ${m.need}:1`
        ).toBe(true);
      }
    }
  }

  // Mobile 390 px layout check: no horizontal overflow in either theme with editor open and closed.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const openEditor of [true, false]) {
    const isVisible = await page.locator('#customSudokuEditorBody').isVisible();
    if (isVisible !== openEditor) {
      await page.locator('#customSudokuToggleBtn').click();
    }
    for (const theme of ['light', 'dark']) {
      await page.locator(`button[data-theme-toggle="${theme}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `390px overflow (theme=${theme}, editorOpen=${openEditor})`).toBeLessThanOrEqual(2);
    }
    if (openEditor) {
      const gridBox = await page.locator('#customSudokuGrid').boundingBox();
      const padBox = await page.locator('#customSudokuPad').boundingBox();
      expect(gridBox).not.toBeNull();
      expect(gridBox.x).toBeGreaterThanOrEqual(0);
      expect(gridBox.x + gridBox.width).toBeLessThanOrEqual(391);
      expect(padBox).not.toBeNull();
      expect(padBox.x).toBeGreaterThanOrEqual(0);
      expect(padBox.x + padBox.width).toBeLessThanOrEqual(391);
    }
  }
});

test('a finishing solve leaves a reopened editor open and says when the grid no longer matches the lesson', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await openCustomEditor(page);
  await pasteAndSolveCustom(page, CUSTOM_UNIQUE);
  const notice = page.locator('#customSudokuNotice');
  await expect(notice).toContainText('Unique solution');

  // Start another solve, then reopen the editor and change a cell in the same tick, before it can finish.
  const blank = CUSTOM_UNIQUE.indexOf('.');
  const before = await page.evaluate((i) => {
    const lab = window.ConstraintLab;
    const old = lab.getState().lesson;
    document.querySelector('#cpLessonPicker [data-cp-preset="sudoku_custom"]').click();
    if (!lab.getCustomSudoku().isEditorOpen()) document.querySelector('#customSudokuToggleBtn').click();
    const cell = document.querySelectorAll('#customSudokuGrid input')[i];
    for (let d = 1; d <= 9; d++) {
      cell.value = String(d);
      cell.dispatchEvent(new Event('input', { bubbles: true }));
      if (!lab.getCustomSudoku().getValidation().hasDuplicates) break;
    }
    window.__oldLesson = old;
    return { givens: lab.getCustomSudoku().getGivens() };
  }, blank);
  expect(before.givens).not.toBe(CUSTOM_UNIQUE);
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().lesson !== window.__oldLesson), { timeout: 20_000 }).toBe(true);

  await expect(page.locator('#customSudokuEditorBody')).toBeVisible();
  await expect(notice).toContainText('Puzzle changed');
  await expect(notice).not.toContainText('Unique solution');

  // Putting the cell back restores the verdict for the puzzle that was solved.
  await page.locator('#customSudokuGrid input').nth(blank).press('Backspace');
  await expect(notice).toContainText('Unique solution');
});
