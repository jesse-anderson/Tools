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

test('independent SAT trace replay verifies assignment, clause counts, and sentence naming across PHP and N-Queens', async ({ page, baseURL }) => {
  await openSatReady(page, baseURL);

  const report = await page.evaluate(async () => {
    const { engine, buildSatLesson } = window.ConstraintLab;

    // Independent clause evaluator written in the spec without importing lesson-sat.js.
    function evalClause(lits, assign) {
      let openCount = 0;
      let lastOpen = null;
      for (const lit of lits) {
        const v = Math.abs(lit);
        if (!assign.has(v)) {
          openCount += 1;
          lastOpen = lit;
        } else if (assign.get(v) === (lit > 0)) {
          return { status: 'satisfied', unitLit: null };
        }
      }
      if (openCount === 0) return { status: 'conflicting', unitLit: null };
      if (openCount === 1) return { status: 'unit', unitLit: lastOpen };
      return { status: 'open', unitLit: null };
    }

    function countClauses(clauses, assign) {
      const c = { satisfied: 0, open: 0, unit: 0, conflicting: 0 };
      for (const cl of clauses) c[evalClause(cl, assign).status] += 1;
      return c;
    }

    function mapFromTrail(trailByLevel) {
      const m = new Map();
      for (const lvl of trailByLevel || []) {
        for (const a of lvl.assignments || []) {
          m.set(Math.abs(a.lit), a.lit > 0);
        }
      }
      return m;
    }

    function varLabel(cnf, lit) {
      const idx = Math.abs(lit) - 1;
      if (Array.isArray(cnf.varNames) && idx >= 0 && cnf.varNames[idx]) return String(cnf.varNames[idx]);
      return `x${Math.abs(lit)}`;
    }

    function replaySat(cnf, rawSteps, algo) {
      const clauses = cnf.clauses.map((cl) => [...cl]);
      let assign = new Map();
      if (algo === 'cdcl') {
        for (const cl of clauses) {
          if (cl.length === 1) {
            const v = Math.abs(cl[0]);
            if (!assign.has(v)) assign.set(v, cl[0] > 0);
          }
        }
      }

      const byRaw = new Map();
      byRaw.set(-1, {
        counts: countClauses(clauses, assign),
        clauseCount: clauses.length,
        assign: new Map(assign)
      });
      const replayErrors = [];

      for (let i = 0; i < rawSteps.length; i++) {
        const st = rawSteps[i];
        const p = st.payload || {};
        if (st.kind === 'branch') {
          if (Array.isArray(p.trailByLevel)) {
            assign = mapFromTrail(p.trailByLevel);
          } else if (p.lit !== undefined) {
            assign.set(Math.abs(p.lit), p.lit > 0);
          }
        } else if (st.kind === 'propagate') {
          const cl = clauses[p.reasonClause];
          if (!cl) {
            replayErrors.push({ rawIndex: i, err: 'missing_reason_clause', rc: p.reasonClause });
          } else {
            const ev = evalClause(cl, assign);
            if (ev.status !== 'unit' || ev.unitLit !== p.lit) {
              replayErrors.push({ rawIndex: i, err: 'propagate_not_unit', rc: p.reasonClause, ev, lit: p.lit });
            }
          }
          assign.set(Math.abs(p.lit), p.lit > 0);
        } else if (st.kind === 'conflict') {
          if (Array.isArray(p.trailByLevel)) {
            assign = mapFromTrail(p.trailByLevel);
          }
          const cl = clauses[p.reasonClause] || p.implicationGraph?.conflictClause;
          if (!cl || evalClause(cl, assign).status !== 'conflicting') {
            replayErrors.push({ rawIndex: i, err: 'conflict_not_false', rc: p.reasonClause });
          }
        } else if (st.kind === 'learned_clause') {
          clauses.push([...(p.learnedClause || [])]);
          if (Array.isArray(p.trailByLevel)) {
            assign = mapFromTrail(p.trailByLevel);
          }
        } else if (st.kind === 'solution') {
          if (Array.isArray(p.trailByLevel)) {
            assign = mapFromTrail(p.trailByLevel);
          }
          const c = countClauses(clauses, assign);
          if (c.satisfied !== clauses.length) {
            replayErrors.push({ rawIndex: i, err: 'solution_not_all_satisfied', c });
          }
        }
        byRaw.set(i, {
          counts: countClauses(clauses, assign),
          clauseCount: clauses.length,
          assign: new Map(assign)
        });
      }
      return { byRaw, replayErrors };
    }

    const models = [
      { label: 'php43', cnf: (await engine.compilePigeonholeSat(4, 3, 'pairwise')).cnf },
      { label: 'php54', cnf: (await engine.compilePigeonholeSat(5, 4, 'pairwise')).cnf },
      { label: 'nq4', cnf: (await engine.compileNQueensSat(4, 'pairwise')).cnf },
      { label: 'nq6', cnf: (await engine.compileNQueensSat(6, 'pairwise')).cnf }
    ];

    const out = [];
    for (const m of models) {
      for (const algo of ['cdcl', 'dpll']) {
        const res = await engine.solveSat(m.cnf, { algorithm: algo, traceBudget: 400 });
        const lesson = buildSatLesson(m.cnf, res, { algorithm: algo });
        const rawSteps = res.trace.steps;
        const { byRaw, replayErrors } = replaySat(m.cnf, rawSteps, algo);

        const countMismatches = [];
        const assignMismatches = [];
        const sentenceMismatches = [];

        for (let i = 0; i < lesson.steps.length; i++) {
          const st = lesson.steps[i];
          const rawIdx = st.rawRange[1];
          const exp = byRaw.get(rawIdx);
          if (!exp) {
            countMismatches.push({ i, rawIdx, err: 'missing_snapshot' });
            continue;
          }
          if (
            st.clauseCount !== exp.clauseCount
            || st.clauseCounts.satisfied !== exp.counts.satisfied
            || st.clauseCounts.open !== exp.counts.open
            || st.clauseCounts.unit !== exp.counts.unit
            || st.clauseCounts.conflicting !== exp.counts.conflicting
          ) {
            countMismatches.push({ i, got: st.clauseCounts, exp: exp.counts, gotN: st.clauseCount, expN: exp.clauseCount });
          }
          if (st.assignMap.size !== exp.assign.size) {
            assignMismatches.push({ i, gotSize: st.assignMap.size, expSize: exp.assign.size });
          } else {
            for (const [k, v] of exp.assign.entries()) {
              if (st.assignMap.get(k) !== v) {
                assignMismatches.push({ i, k, got: st.assignMap.get(k), exp: v });
              }
            }
          }

          if (rawIdx >= 0 && rawSteps[rawIdx] && st.rawKind === rawSteps[rawIdx].kind) {
            const rp = rawSteps[rawIdx].payload || {};
            if (st.rawKind === 'branch') {
              const name = rp.varName || varLabel(m.cnf, rp.lit);
              const val = rp.lit > 0 ? 'true' : 'false';
              if (!st.sentence.includes(name) || !st.sentence.includes(val)) {
                sentenceMismatches.push({ i, kind: 'branch', name, val, sentence: st.sentence });
              }
            } else if (st.rawKind === 'propagate') {
              const name = rp.varName || varLabel(m.cnf, rp.lit);
              const val = rp.lit > 0 ? 'true' : 'false';
              const cLabel = `Clause ${rp.reasonClause + 1}`;
              if (!st.sentence.includes(name) || !st.sentence.includes(val) || !st.sentence.includes(cLabel)) {
                sentenceMismatches.push({ i, kind: 'propagate', name, val, cLabel, sentence: st.sentence });
              }
            } else if (st.rawKind === 'conflict') {
              const cLabel = `Clause ${(rp.reasonClause ?? 0) + 1}`;
              if (!st.sentence.includes(cLabel)) {
                sentenceMismatches.push({ i, kind: 'conflict', cLabel, sentence: st.sentence });
              }
            } else if (st.rawKind === 'learned_clause') {
              const cLabel = `clause ${exp.clauseCount}`;
              const hasClause = st.sentence.toLowerCase().includes(cLabel);
              const hasLit = rp.lit === undefined || st.sentence.includes(rp.varName || varLabel(m.cnf, rp.lit));
              if (!hasClause || !hasLit) {
                sentenceMismatches.push({ i, kind: 'learned_clause', cLabel, lit: rp.lit, sentence: st.sentence });
              }
            }
          }
        }

        out.push({
          name: `${m.label}-${algo}`,
          steps: lesson.steps.length,
          replayErrors,
          countMismatches,
          assignMismatches,
          sentenceMismatches
        });
      }
    }
    return out;
  });

  expect(report).toHaveLength(8);
  for (const r of report) {
    expect(r.steps, `${r.name} steps`).toBeGreaterThan(2);
    expect(r.replayErrors, `${r.name} replayErrors`).toEqual([]);
    expect(r.countMismatches, `${r.name} countMismatches`).toEqual([]);
    expect(r.assignMismatches, `${r.name} assignMismatches`).toEqual([]);
    expect(r.sentenceMismatches, `${r.name} sentenceMismatches`).toEqual([]);
  }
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

test('loaded .cnf files read variable names from accepted comments, list ignored duplicates/out-of-range, and replay cleanly', async ({ page, baseURL }) => {
  await openSatReady(page, baseURL);

  const sampleNamedCnf = [
    'c Small bakery schedule CNF for comment-name parsing',
    'c horn? no',
    'c 1 too many tokens here',
    'c var 1 bad!name',
    'c var 1 Bread@8:00',
    'c 2 Cookies_9:00',
    'c var 3 Pie-10.5',
    'c 4 Cake:11.0@oven_1',
    'c 1 Bread_duplicate_idx',
    'c var 5 Bread@8:00',
    'c var 0 Zero_idx',
    'c -2 Neg_idx',
    'c 9 Out_of_range',
    'p cnf 5 6',
    '1 2 0',
    '-1 -2 0',
    '-1 3 0',
    '-2 4 0',
    '3 4 5 0',
    '-3 -4 5 0',
    '%',
    'c 5 IgnoredAfterTrailer'
  ].join('\n');

  // Open Under the Hood, switch to Custom DIMACS, and upload the sample .cnf file.
  await page.locator('#foldUnderHood > summary').click();
  await page.locator('#satPresetSelect').selectOption('custom_dimacs');
  await page.locator('#satDimacsFile').setInputFiles({
    name: 'bakery-named.cnf',
    mimeType: 'text/plain',
    buffer: Buffer.from(sampleNamedCnf, 'utf8')
  });

  await expect.poll(
    () => page.evaluate(() => ({
      name: window.ConstraintLab.getState().lesson?.varNames?.[0] ?? null,
      status: window.ConstraintLab.getState().status
    })),
    { timeout: 15_000 }
  ).toEqual({ name: 'Bread@8:00', status: 'OPTIMAL' });

  // File summary and ignored-comment notes list only duplicates and out-of-range indices.
  await expect(page.locator('#satDimacsFileSummary')).toBeVisible();
  await expect(page.locator('#satDimacsFileSummary')).toContainText('bakery-named.cnf');
  await expect(page.locator('#satDimacsFileSummary')).toContainText('5 variables (4 named, 1 using x<n>)');

  for (const noteId of ['#satDimacsNameNote', '#modelSummaryNote']) {
    const note = page.locator(noteId);
    await expect(note).toBeVisible();
    const items = note.locator('li');
    await expect(items).toHaveCount(5);
    const txt = await note.textContent();
    expect(txt).toContain('Bread_duplicate_idx');
    expect(txt).toContain('duplicate name "Bread@8:00"');
    expect(txt).toContain('Zero_idx');
    expect(txt).toContain('Neg_idx');
    expect(txt).toContain('Out_of_range');
    expect(txt).not.toContain('horn?');
    expect(txt).not.toContain('bad!name');
    expect(txt).not.toContain('too many tokens');
    expect(txt).not.toContain('IgnoredAfterTrailer');
  }

  // Lesson captions, clause list, and assignment trail use the parsed names and x5 for the unnamed var.
  const clauseListText = await page.locator('#visualStage .cl-sat-clause-list').textContent();
  expect(clauseListText).toContain('Bread@8:00');
  expect(clauseListText).toContain('Cookies_9:00');
  expect(clauseListText).toContain('Pie-10.5');
  expect(clauseListText).toContain('Cake:11.0@oven_1');
  expect(clauseListText).toContain('x5');
  expect(clauseListText).not.toMatch(/\bx[1-4]\b/);

  await page.locator('#btnStepFwd').click();
  const step1Caption = await page.locator('#traceCaptionText').textContent();
  expect(step1Caption).toContain('Bread@8:00');
  expect(step1Caption).not.toMatch(/\bx1\b/);

  await page.locator('#btnStepEnd').click();
  const trailText = await page.locator('#visualStage .cl-trail-levels').textContent();
  expect(trailText).toContain('Bread@8:00');
  expect(trailText).toContain('Cookies_9:00');
  expect(trailText).not.toMatch(/[+-]x[1-4]\b/);

  // Independently replay both the uploaded named CNF and Oven DIMACS round-trip (no lesson-sat.js imports).
  const roundTrip = await page.evaluate(async (sampleText) => {
    const {
      engine,
      summarizeDimacs,
      buildSatLesson,
      buildOvenSchedulingCp,
      exportOvenDimacs
    } = window.ConstraintLab;

    function evalCl(lits, assign) {
      let open = 0;
      for (const lit of lits) {
        const v = Math.abs(lit);
        if (!assign.has(v)) open += 1;
        else if (assign.get(v) === (lit > 0)) return 'satisfied';
      }
      if (open === 0) return 'conflicting';
      return open === 1 ? 'unit' : 'open';
    }

    function replayCounts(clauses, rawSteps) {
      const all = clauses.map((c) => [...c]);
      let assign = new Map();
      for (const cl of all) {
        if (cl.length === 1 && !assign.has(Math.abs(cl[0]))) assign.set(Math.abs(cl[0]), cl[0] > 0);
      }
      const snap = () => {
        const c = { satisfied: 0, open: 0, unit: 0, conflicting: 0 };
        for (const cl of all) c[evalCl(cl, assign)] += 1;
        return { counts: c, n: all.length };
      };
      const byRaw = new Map([[-1, snap()]]);
      for (let i = 0; i < rawSteps.length; i++) {
        const st = rawSteps[i];
        const p = st.payload || {};
        if (Array.isArray(p.trailByLevel)) {
          assign = new Map();
          for (const lvl of p.trailByLevel) {
            for (const a of lvl.assignments || []) assign.set(Math.abs(a.lit), a.lit > 0);
          }
        } else if (st.kind === 'branch' || st.kind === 'propagate') {
          assign.set(Math.abs(p.lit), p.lit > 0);
        }
        if (st.kind === 'learned_clause') all.push([...(p.learnedClause || [])]);
        byRaw.set(i, snap());
      }
      return byRaw;
    }

    function checkReplay(parsed, res, lesson) {
      const byRaw = replayCounts(parsed.clauses, res.trace.steps);
      let mismatches = 0;
      for (const st of lesson.steps) {
        const exp = byRaw.get(st.rawRange[1]);
        if (!exp || st.clauseCount !== exp.n
          || st.clauseCounts.satisfied !== exp.counts.satisfied
          || st.clauseCounts.open !== exp.counts.open
          || st.clauseCounts.unit !== exp.counts.unit
          || st.clauseCounts.conflicting !== exp.counts.conflicting) {
          mismatches += 1;
        }
      }
      return mismatches;
    }

    const sampleParsed = summarizeDimacs(sampleText);
    const sampleRes = await engine.solveDimacs(sampleText, { algorithm: 'cdcl', traceBudget: 400 });
    const sampleLesson = buildSatLesson(
      { name: 'bakery-named.cnf', numVars: sampleParsed.numVars, clauses: sampleParsed.clauses, varNames: sampleParsed.varNames },
      sampleRes,
      { algorithm: 'cdcl' }
    );

    const oven = buildOvenSchedulingCp('bakery');
    const ovenDimacs = exportOvenDimacs(oven.model, oven.preset);
    const parsed = summarizeDimacs(ovenDimacs);
    const res = await engine.solveDimacs(ovenDimacs, { algorithm: 'cdcl', traceBudget: 400 });
    const lesson = buildSatLesson(
      { name: 'Oven DIMACS', numVars: parsed.numVars, clauses: parsed.clauses, varNames: parsed.varNames },
      res,
      { algorithm: 'cdcl' }
    );
    const sentences = lesson.steps.map((s) => s.sentence).join('\n');
    return {
      sampleReplayMismatches: checkReplay(sampleParsed, sampleRes, sampleLesson),
      ovenReplayMismatches: checkReplay(parsed, res, lesson),
      status: res.status,
      numVars: parsed.numVars,
      namedVarCount: parsed.namedVarCount,
      ignoredCount: parsed.ignoredNameLines.length,
      exactnessIssues: lesson.exactnessIssues,
      hasBread: sentences.includes('Bread@8:00'),
      hasRawX1: /\bx1\b/.test(sentences)
    };
  }, sampleNamedCnf);

  expect(roundTrip.sampleReplayMismatches).toBe(0);
  expect(roundTrip.ovenReplayMismatches).toBe(0);
  expect(roundTrip.status).toBe('OPTIMAL');
  expect(roundTrip.namedVarCount).toBe(roundTrip.numVars);
  expect(roundTrip.ignoredCount).toBe(0);
  expect(roundTrip.exactnessIssues).toEqual([]);
  expect(roundTrip.hasBread).toBe(true);
  expect(roundTrip.hasRawX1).toBe(false);

  // Contrast in both themes and 390 px overflow check with file summary and ignored-comment note visible.
  const noteSelectors = '#satDimacsFileSummary, #satDimacsNameNote, #satDimacsNameNote li, #modelSummaryNote';
  for (const theme of ['light', 'dark']) {
    const measured = await measureContrast(page, noteSelectors, theme);
    expect(measured.length).toBeGreaterThan(4);
    for (const m of measured) {
      expect(m.pass, `DIMACS note ${theme}: "${m.text}" (${m.cls}) ${m.ratio}:1 < ${m.need}:1`).toBe(true);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.locator(`button[data-theme-toggle="${theme}"]`).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `DIMACS note 390px overflow (${theme})`).toBeLessThanOrEqual(2);
  }
});

test('Mini 4x4 Sudoku SAT preset uses r1c2=3 names, links to the same CP puzzle, replays cleanly, and passes contrast/390px', async ({ page, baseURL }) => {
  await openSatReady(page, baseURL);

  await page.locator('#satLessonPicker button[data-sat-preset="sudoku_4x4"]').click();
  await expect.poll(
    () => page.evaluate(() => ({
      heading: document.getElementById('lessonHeading')?.textContent ?? '',
      firstVar: window.ConstraintLab.getState().lesson?.varNames?.[0] ?? null,
      status: window.ConstraintLab.getState().status
    })),
    { timeout: 15_000 }
  ).toEqual({
    heading: 'How a SAT Solver Solves 4x4 Sudoku',
    firstVar: 'r1c1=1',
    status: 'OPTIMAL'
  });

  // Folds remain closed.
  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }

  // Intro states it is the same puzzle as the CP tab and shows the cell-name convention.
  await expect(page.locator('#lessonLead')).toContainText('same 4x4 Sudoku puzzle');
  await expect(page.locator('#lessonLead')).toContainText('r1c2=3');
  await expect(page.locator('#satToCpSudoku4x4Link')).toBeVisible();

  // Step through a forced literal and end state: cell names appear, never raw x<n>.
  await page.locator('#btnStepFwd').click();
  const cap = await page.locator('#traceCaptionText').textContent();
  expect(cap).toMatch(/r[1-4]c[1-4]=[1-4]/);
  expect(cap).not.toMatch(/\bx\d+\b/);

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');

  // Independent replay for both CDCL and DPLL confirms exact counts and the exact same 4x4 solution as CP.
  const replay = await page.evaluate(async () => {
    const { engine, buildMini4x4SudokuSat, buildSatLesson, MINI_4X4_GIVENS, MINI_4X4_SOLUTION } = window.ConstraintLab;
    const { cnf } = buildMini4x4SudokuSat(MINI_4X4_GIVENS, 'pairwise');

    function evalCl(lits, assign) {
      let open = 0;
      for (const lit of lits) {
        const v = Math.abs(lit);
        if (!assign.has(v)) open += 1;
        else if (assign.get(v) === (lit > 0)) return 'satisfied';
      }
      if (open === 0) return 'conflicting';
      return open === 1 ? 'unit' : 'open';
    }

    const results = [];
    for (const algo of ['cdcl', 'dpll']) {
      const res = await engine.solveSat(cnf, { algorithm: algo, traceBudget: 400 });
      const lesson = buildSatLesson(cnf, res, { algorithm: algo });
      const all = cnf.clauses.map((c) => [...c]);
      let assign = new Map();
      if (algo === 'cdcl') {
        for (const cl of all) {
          if (cl.length === 1 && !assign.has(Math.abs(cl[0]))) assign.set(Math.abs(cl[0]), cl[0] > 0);
        }
      }
      const snap = () => {
        const c = { satisfied: 0, open: 0, unit: 0, conflicting: 0 };
        for (const cl of all) c[evalCl(cl, assign)] += 1;
        return { counts: c, n: all.length };
      };
      const byRaw = new Map([[-1, snap()]]);
      for (let i = 0; i < res.trace.steps.length; i++) {
        const st = res.trace.steps[i];
        const p = st.payload || {};
        if (Array.isArray(p.trailByLevel)) {
          assign = new Map();
          for (const lvl of p.trailByLevel) {
            for (const a of lvl.assignments || []) assign.set(Math.abs(a.lit), a.lit > 0);
          }
        } else if (st.kind === 'branch' || st.kind === 'propagate') {
          assign.set(Math.abs(p.lit), p.lit > 0);
        }
        if (st.kind === 'learned_clause') all.push([...(p.learnedClause || [])]);
        byRaw.set(i, snap());
      }
      let mismatches = 0;
      for (const st of lesson.steps) {
        const exp = byRaw.get(st.rawRange[1]);
        if (!exp || st.clauseCount !== exp.n
          || st.clauseCounts.satisfied !== exp.counts.satisfied
          || st.clauseCounts.open !== exp.counts.open
          || st.clauseCounts.unit !== exp.counts.unit
          || st.clauseCounts.conflicting !== exp.counts.conflicting) {
          mismatches += 1;
        }
      }
      const grid = Array(16).fill('.');
      for (const [k, v] of Object.entries(res.solution?.namedAssignment || {})) {
        const m = /^r(\d)c(\d)=(\d)$/.exec(k);
        if (m && v === true) grid[(Number(m[1]) - 1) * 4 + (Number(m[2]) - 1)] = m[3];
      }
      results.push({
        algo,
        status: res.status,
        truncated: res.trace.truncated,
        steps: lesson.steps.length,
        mismatches,
        exactnessIssues: lesson.exactnessIssues,
        decoded: grid.join(''),
        expected: MINI_4X4_SOLUTION
      });
    }
    return results;
  });

  for (const r of replay) {
    expect(r.status, `${r.algo} status`).toBe('OPTIMAL');
    expect(r.truncated, `${r.algo} truncated`).toBe(false);
    expect(r.mismatches, `${r.algo} replay mismatches`).toBe(0);
    expect(r.exactnessIssues, `${r.algo} exactnessIssues`).toEqual([]);
    expect(r.decoded, `${r.algo} decoded 4x4 grid`).toBe(r.expected);
  }

  // Contrast check in both themes (including the CP cross-link in #lessonLead) and 390 px layout check.
  const selectors = '#lessonHeading, #lessonLead, #satToCpSudoku4x4Link, #traceCaptionText, #visualStage .cl-sat-pill, #visualStage .cl-lit-chip';
  for (const theme of ['light', 'dark']) {
    const measured = await measureContrast(page, selectors, theme);
    expect(measured.length).toBeGreaterThan(8);
    for (const m of measured) {
      expect(m.pass, `SAT 4x4 ${theme}: "${m.text}" (${m.cls}) ${m.ratio}:1 < ${m.need}:1`).toBe(true);
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.locator(`button[data-theme-toggle="${theme}"]`).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `SAT 4x4 390px overflow (${theme})`).toBeLessThanOrEqual(2);
  }

  // Clicking the intro link jumps directly to the same Mini 4x4 Sudoku puzzle in the CP tab.
  await page.locator('#satToCpSudoku4x4Link').click();
  await expect.poll(
    () => page.evaluate(() => ({
      mode: window.ConstraintLab.getState().mode,
      cpPreset: document.getElementById('cpPresetSelect')?.value,
      lessonKind: window.ConstraintLab.getState().lesson?.lessonKind
    })),
    { timeout: 15_000 }
  ).toEqual({
    mode: 'cp',
    cpPreset: 'sudoku_4x4',
    lessonKind: 'sudoku'
  });
});
