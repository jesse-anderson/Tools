// Constraint Lab Oven Scheduling lesson specs: independent raw-trace replay exactness,
// clock-time narration, one-row oven timeline blocks vs domainSizes, Overbooked INFEASIBLE end step,
// cut-off trace protection, DIMACS variable-name export, closed folds, WCAG AA contrast, and 390 px layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/constraint-lab.html';

async function openOvenReady(page, baseURL) {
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

test('Oven Scheduling opens with folds closed, steps through jumps, and final timeline obeys every bakery rule', async ({ page, baseURL }) => {
  await openOvenReady(page, baseURL);

  // Scheduling map row mentions Oven scheduling next to Nurse rostering.
  const schedRow = page.locator('#problemMapBody tr[data-map-preset="nurse_scheduling"]');
  await expect(schedRow).toContainText('Oven scheduling');

  // Open Oven Scheduling from the CP lesson picker directly next to Nurse Scheduling.
  await page.locator('#cpLessonPicker button[data-cp-preset="oven_scheduling"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('oven');

  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }
  await expect(page.locator('#lessonHeading')).toContainText('Oven');
  await expect(page.locator('#cpDemoNote')).toBeHidden();
  await expect(page.locator('#ovenPresetBar')).toBeVisible();
  await expect(page.locator('#traceStepKind')).toHaveText('Start');
  await expect(page.locator('#visualStage [data-oven-metric="placed"]')).toHaveText('0 / 4');
  await expect(page.locator('#visualStage .cl-oven-solid-block')).toHaveCount(0);
  await expect(page.locator('#visualStage .cl-oven-opt-block[data-state="open"]')).toHaveCount(18);

  // Step forward to Bread 8:00 guess, precedence narrowing, dead end, undo, forced job, and solved.
  await page.locator('#btnJumpGuess').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Guess');
  await expect(page.locator('#traceCaptionText')).toContainText('Bread at 8:00');
  await expect(page.locator('#visualStage .cl-oven-solid-block[data-oven-solid="bread"]')).toHaveCount(1);

  await page.locator('#btnStepFwd').click();
  await page.locator('#btnStepFwd').click();
  const precText = await page.locator('#traceCaptionText').textContent();
  expect(precText).toContain('Bread runs 8:00 to 10:00');
  expect(precText).toContain('Pie cannot start at 8:00');

  await page.locator('#btnJumpConflict').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Dead end');
  await expect(page.locator('#traceCaptionText')).toContainText('Cookies has no start hour left');

  await page.locator('#btnJumpBacktrack').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Undo');

  await page.locator('#btnJumpForced').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Forced');
  await expect(page.locator('#traceCaptionText')).toContainText('Cookies');

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  await expect(page.locator('#visualStage [data-oven-metric="placed"]')).toHaveText('4 / 4');
  await expect(page.locator('#visualStage [data-oven-metric="hours"]')).toHaveText('6 / 6 h');

  // Independently verify the rendered solid timeline blocks obey durations, non-overlap, precedence, and deadline.
  const placed = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#visualStage .cl-oven-solid-block')).map((el) => ({
      job: el.getAttribute('data-oven-solid'),
      start: Number(el.getAttribute('data-start-hour')),
      end: Number(el.getAttribute('data-end-hour'))
    }))
  );
  expect(placed).toHaveLength(4);
  const byJob = new Map(placed.map((p) => [p.job, p]));
  expect(byJob.get('bread').end - byJob.get('bread').start).toBe(2);
  expect(byJob.get('cookies').end - byJob.get('cookies').start).toBe(1);
  expect(byJob.get('pie').end - byJob.get('pie').start).toBe(2);
  expect(byJob.get('cake').end - byJob.get('cake').start).toBe(1);
  expect(byJob.get('cookies').end).toBeLessThanOrEqual(10);
  expect(byJob.get('pie').start).toBeGreaterThanOrEqual(byJob.get('bread').end);
  const occupied = new Set();
  for (const p of placed) {
    expect(p.start).toBeGreaterThanOrEqual(8);
    expect(p.end).toBeLessThanOrEqual(14);
    for (let h = p.start; h < p.end; h++) {
      expect(occupied.has(h), `hour ${h} double-booked`).toBe(false);
      occupied.add(h);
    }
  }
  expect(occupied.size).toBe(6);

  // Switch to Overbooked morning preset -> INFEASIBLE, ending at the exact step where Pie runs out.
  await page.locator('#ovenPresetBar button[data-oven-preset="overbooked"]').click();
  await expect.poll(
    () => page.evaluate(() => ({
      scenario: window.ConstraintLab.getState().lesson?.scenarioKey,
      status: window.ConstraintLab.getState().status
    })),
    { timeout: 15_000 }
  ).toEqual({ scenario: 'overbooked', status: 'INFEASIBLE' });

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('No solution');
  const infeasText = await page.locator('#traceCaptionText').textContent();
  expect(infeasText).toContain('Pie has no start hour left');
  await expect(page.locator('#visualStage .cl-oven-job-row[data-oven-job-row="pie"]')).toHaveClass(/is-conflict/);
});

test('independent Oven trace replay matches engine domainSizes, DOM blocks, and DIMACS export', async ({ page, baseURL }) => {
  await openOvenReady(page, baseURL);

  await page.locator('#cpLessonPicker button[data-cp-preset="oven_scheduling"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('oven');

  const report = await page.evaluate(async () => {
    const { engine, buildOvenSchedulingCp, buildOvenLesson, exportOvenDimacs } = window.ConstraintLab;

    // Independent raw-trace replayer written inside the spec without importing lesson-oven.js.
    function independentReplay(model, rawSteps) {
      const clone = (m) => new Map([...m.entries()].map(([k, s]) => [k, new Set(s)]));
      const init = new Map();
      for (const v of model.variables) {
        const s = new Set();
        for (let d = v.min; d <= v.max; d++) s.add(d);
        init.set(v.name, s);
      }
      const stack = [{ depth: 0, dom: clone(init) }];
      let cur = { depth: 0, dom: clone(init) };
      const byRaw = new Map();
      byRaw.set(-1, clone(init));
      const rawMismatches = [];

      for (let i = 0; i < rawSteps.length; i++) {
        const st = rawSteps[i];
        const p = st.payload || {};
        const depth = typeof p.depth === 'number' ? p.depth : cur.depth;
        if (st.kind === 'branch') {
          while (stack.length > 1 && stack[stack.length - 1].depth > depth) stack.pop();
          const base = stack[stack.length - 1];
          const next = clone(base.dom);
          next.set(p.variable, new Set([p.value]));
          cur = { depth: depth + 1, dom: next };
          stack.push({ depth: depth + 1, dom: clone(next) });
        } else if (st.kind === 'propagate') {
          for (const [vn, vals] of p.pruned || []) {
            const d = cur.dom.get(vn);
            if (d) for (const val of vals) d.delete(val);
          }
          stack[stack.length - 1].dom = clone(cur.dom);
        }
        byRaw.set(i, clone(cur.dom));
        if (st.kind !== 'conflict' && p.domainSizes) {
          for (const [vn, exp] of Object.entries(p.domainSizes)) {
            const got = cur.dom.get(vn)?.size;
            if (got !== exp) rawMismatches.push({ rawIndex: i, vn, got, exp });
          }
        }
      }
      return { byRaw, rawMismatches };
    }

    const out = [];
    for (const key of ['bakery', 'overbooked']) {
      const built = buildOvenSchedulingCp(key);
      const res = await engine.solveCp(built.json, {
        varOrdering: 'firstFail',
        valOrdering: 'maxValue',
        traceBudget: 1200
      });
      const lesson = buildOvenLesson(built.model, res, { scenarioKey: key });
      const { byRaw, rawMismatches } = independentReplay(built.model, res.trace.steps);

      const stepMismatches = [];
      const badSentences = [];
      for (let i = 0; i < lesson.steps.length; i++) {
        const st = lesson.steps[i];
        if (/\bstart_[a-z0-9_]+\b|constraint #/i.test(st.sentence)) {
          badSentences.push({ i, sentence: st.sentence });
        }
        const rawIdx = st.rawRange[1];
        const expDom = byRaw.get(rawIdx);
        if (!expDom) {
          stepMismatches.push({ i, err: `missing rawIdx ${rawIdx}` });
          continue;
        }
        for (const [vn, expSet] of expDom.entries()) {
          const gotSet = st.domains.get(vn);
          const a = [...expSet].sort().join(',');
          const b = gotSet ? [...gotSet].sort().join(',') : 'missing';
          if (a !== b) stepMismatches.push({ i, vn, got: b, exp: a });
        }
      }

      const dimacs = exportOvenDimacs(built.model, built.preset);
      const satRes = await engine.solveDimacs(dimacs, { algorithm: 'cdcl', traceBudget: 200 });

      out.push({
        key,
        cpStatus: res.status,
        satStatus: satRes.status,
        truncated: res.trace.truncated,
        lessonSteps: lesson.steps.length,
        exactnessIssues: lesson.exactnessIssues,
        rawMismatches,
        stepMismatches,
        badSentences,
        hasNamedVarComments: /^c var 1 Bread@8:00$/m.test(dimacs)
      });
    }
    return out;
  });

  for (const r of report) {
    expect(r.truncated, `${r.key} truncated`).toBe(false);
    expect(r.exactnessIssues, `${r.key} exactnessIssues`).toEqual([]);
    expect(r.rawMismatches, `${r.key} rawMismatches`).toEqual([]);
    expect(r.stepMismatches, `${r.key} stepMismatches`).toEqual([]);
    expect(r.badSentences, `${r.key} plain-English sentences`).toEqual([]);
    expect(r.satStatus, `${r.key} DIMACS round-trip status`).toBe(r.cpStatus);
    expect(r.hasNamedVarComments, `${r.key} DIMACS c var comments`).toBe(true);
  }

  // Step through every Bakery day lesson step in the live DOM and compare open/chosen/eliminated blocks to domainSizes.
  const domErrors = await page.evaluate(() => {
    const { player } = window.ConstraintLab;
    const lesson = window.ConstraintLab.getState().lesson;
    const errs = [];
    for (let i = 0; i < lesson.steps.length; i++) {
      player.seek(i);
      const st = lesson.steps[i];
      const openEls = document.querySelectorAll('#visualStage .cl-oven-opt-block[data-state="open"]');
      const chosenEls = document.querySelectorAll('#visualStage .cl-oven-opt-block[data-state="chosen"]');
      const solidEls = document.querySelectorAll('#visualStage .cl-oven-solid-block');
      let expOpen = 0;
      let expChosen = 0;
      for (const dom of st.domains.values()) {
        if (dom.size === 2) expOpen += 1;
        else if (dom.size === 1 && dom.has(1)) expChosen += 1;
      }
      if (openEls.length !== expOpen || chosenEls.length !== expChosen || solidEls.length !== expChosen) {
        errs.push({ i, got: [openEls.length, chosenEls.length, solidEls.length], exp: [expOpen, expChosen, expChosen] });
      }
    }
    return errs;
  });
  expect(domErrors).toEqual([]);
});

test('cut-off Oven Scheduling trace never shows final schedule early', async ({ page, baseURL }) => {
  await openOvenReady(page, baseURL);

  const check = await page.evaluate(async () => {
    const { engine, buildOvenSchedulingCp, buildOvenLesson } = window.ConstraintLab;
    const built = buildOvenSchedulingCp('bakery');
    const res = await engine.solveCp(built.json, {
      varOrdering: 'firstFail',
      valOrdering: 'maxValue',
      traceBudget: 5
    });
    const lesson = buildOvenLesson(built.model, res, { scenarioKey: 'bakery' });
    return {
      truncated: res.trace.truncated,
      anySolution: lesson.steps.some((s) => s.isSolution),
      maxPlaced: Math.max(...lesson.steps.map((s) => s.placedCount ?? 0)),
      lastKind: lesson.steps.at(-1)?.kind
    };
  });

  expect(check.truncated).toBe(true);
  expect(check.anySolution).toBe(false);
  expect(check.maxPlaced).toBeLessThan(4);
  expect(check.lastKind).toBe('truncated');
});

test('Oven Scheduling passes WCAG AA contrast in both themes and has no overflow at 390 px', async ({ page, baseURL }) => {
  await openOvenReady(page, baseURL);

  await page.locator('#cpLessonPicker button[data-cp-preset="oven_scheduling"]').click();
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind)).toBe('oven');

  const selectors = [
    '.cl-h2', '.cl-lead', '.cl-meta', '.cl-pick-btn', '.cl-btn',
    '.cl-step-kind', '.cl-caption-text', '.cl-bound-label', '.cl-bound-val',
    '.cl-oven-job-name', '.cl-oven-job-meta', '.cl-oven-hour-head',
    '.cl-oven-solid-name', '.cl-oven-solid-time', '.cl-oven-opt-block',
    '.cl-oven-conflict-tag', '.cl-legend-item'
  ].join(', ');

  // Measure contrast on a narrowing step (solid + open + pruned blocks all visible) and final solved step.
  await page.locator('#btnStepFwd').click();
  await page.locator('#btnStepFwd').click();
  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, selectors, theme);
    expect(measured.length).toBeGreaterThan(20);
    for (const m of measured) {
      expect(m.pass, `Oven narrow ${theme}: "${m.text}" (${m.cls}) ${m.ratio}:1 < ${m.need}:1`).toBe(true);
    }
  }

  await page.locator('#btnStepEnd').click();
  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, selectors, theme);
    expect(measured.length).toBeGreaterThan(20);
    for (const m of measured) {
      expect(m.pass, `Oven solved ${theme}: "${m.text}" (${m.cls}) ${m.ratio}:1 < ${m.need}:1`).toBe(true);
    }
  }

  // Measure contrast on Overbooked infeasible end step.
  await page.locator('#ovenPresetBar button[data-oven-preset="overbooked"]').click();
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().status)).toBe('INFEASIBLE');
  await page.locator('#btnStepEnd').click();
  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, selectors, theme);
    expect(measured.length).toBeGreaterThan(15);
    for (const m of measured) {
      expect(m.pass, `Oven overbooked ${theme}: "${m.text}" (${m.cls}) ${m.ratio}:1 < ${m.need}:1`).toBe(true);
    }
  }

  // 390 px mobile viewport check across both presets in both themes.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const preset of ['bakery', 'overbooked']) {
    await page.locator(`#ovenPresetBar button[data-oven-preset="${preset}"]`).click();
    await expect.poll(
      () => page.evaluate((p) => window.ConstraintLab.getState().lesson?.scenarioKey === p, preset),
      { timeout: 15_000 }
    ).toBe(true);

    for (const theme of ['light', 'dark']) {
      await page.locator(`button[data-theme-toggle="${theme}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `Oven 390px overflow (${preset}, ${theme})`).toBeLessThanOrEqual(2);
    }
  }
});
