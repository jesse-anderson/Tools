// Constraint Lab Nurse Scheduling lesson specs: independent raw-trace replay exactness,
// plain-English nurse/day/shift narration, rule verification on final rosters, sick-call toggle,
// cut-off trace protection, closed folds, WCAG AA contrast in both themes, and 390 px layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/constraint-lab.html';

async function openNurseReady(page, baseURL) {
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

test('Scheduling map row opens Nurse Scheduling with folds closed and Basic roster satisfies all rules', async ({ page, baseURL }) => {
  await openNurseReady(page, baseURL);

  // Click the Scheduling row in the problem-type map.
  const schedRow = page.locator('#problemMapBody tr[data-map-preset="nurse_scheduling"]');
  await expect(schedRow).toHaveCount(1);
  await expect(schedRow).toContainText('Scheduling');
  await schedRow.click();

  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind),
    { timeout: 15_000 }
  ).toBe('nurse');

  // All refresher and setup folds stay closed.
  for (const id of ['foldUnderHood', 'foldOrTools', 'algoStepGuide', 'glossaryPanel']) {
    await expect(page.locator(`#${id}`)).not.toHaveAttribute('open', '');
  }

  await expect(page.locator('#lessonHeading')).toContainText('Schedules Nurses');
  await expect(page.locator('#cpDemoNote')).toBeHidden();
  await expect(page.locator('#nursePresetBar')).toBeVisible();
  await expect(page.locator('#traceStepKind')).toHaveText('Start');
  await expect(page.locator('#visualStage [data-nurse-metric="covered"]')).toHaveText('0 / 9');

  // Step through jump buttons: forced shift, guess, dead end, undo, then final solved roster.
  await page.locator('#btnJumpForced').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Forced');

  await page.locator('#btnJumpGuess').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Guess');

  await page.locator('#btnJumpConflict').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Dead end');

  await page.locator('#btnJumpBacktrack').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Undo');

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  await expect(page.locator('#visualStage [data-nurse-metric="covered"]')).toHaveText('9 / 9');

  // Verify rendered Basic roster satisfies every rule independently.
  const basicRoster = await page.evaluate(() => {
    const chips = Array.from(document.querySelectorAll('#visualStage .cl-nurse-chip'));
    return chips.filter((c) => c.getAttribute('data-state') === 'chosen').map((c) => ({
      nurse: c.getAttribute('data-nurse'),
      day: c.getAttribute('data-day'),
      shift: c.getAttribute('data-shift')
    }));
  });

  expect(basicRoster).toHaveLength(9);
  const bySlot = new Map();
  const byNurseDay = new Map();
  const byNurse = new Map();
  for (const r of basicRoster) {
    const slotKey = `${r.day}:${r.shift}`;
    bySlot.set(slotKey, (bySlot.get(slotKey) || 0) + 1);
    const ndKey = `${r.nurse}:${r.day}`;
    byNurseDay.set(ndKey, (byNurseDay.get(ndKey) || 0) + 1);
    byNurse.set(r.nurse, (byNurse.get(r.nurse) || 0) + 1);
  }
  expect(bySlot.size).toBe(9);
  for (const cnt of bySlot.values()) expect(cnt).toBe(1);
  for (const cnt of byNurseDay.values()) expect(cnt).toBeLessThanOrEqual(1);
  for (const nurse of ['ana', 'ben', 'chen', 'dana']) {
    const cnt = byNurse.get(nurse) || 0;
    expect(cnt).toBeGreaterThanOrEqual(2);
    expect(cnt).toBeLessThanOrEqual(3);
  }
});

test('independent raw-trace replay matches engine domainSizes and lesson cell domains on every preset', async ({ page, baseURL }) => {
  await openNurseReady(page, baseURL);

  const report = await page.evaluate(async () => {
    const { engine, buildNurseSchedulingCp, buildNurseLesson } = window.ConstraintLab;

    const DAY_WORDS = {
      day1: 'Day 1', day2: 'Day 2', day3: 'Day 3',
      mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday',
      thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday'
    };
    const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
    const parseWork = (vn) => {
      const m4 = /^work_([a-z0-9]+)_([a-z0-9]+)_([a-z0-9]+)_([a-z0-9]+)$/.exec(vn);
      if (m4) return { nurse: m4[1], dept: m4[2], day: m4[3], shift: m4[4] };
      const m3 = /^work_([a-z0-9]+)_([a-z0-9]+)_([a-z0-9]+)$/.exec(vn);
      if (m3) return { nurse: m3[1], dept: null, day: m3[2], shift: m3[3] };
      return null;
    };

    // Independent trace replayer built from raw engine steps alone.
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
      const byRawIndex = new Map();
      byRawIndex.set(-1, clone(init));
      const rawDomainMismatches = [];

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
        } else if (st.kind === 'propagate' || st.kind === 'prune') {
          if (Array.isArray(p.pruned)) {
            for (const [vn, vals] of p.pruned) {
              const d = cur.dom.get(vn);
              if (d) for (const val of vals) d.delete(val);
            }
          }
          if (Array.isArray(p.prunedRanges)) {
            for (const [vn, ranges] of p.prunedRanges) {
              const d = cur.dom.get(vn);
              if (d) for (const [lo, hi] of ranges) for (let v = lo; v <= hi; v++) d.delete(v);
            }
          }
          if (st.kind === 'propagate') stack[stack.length - 1].dom = clone(cur.dom);
        }
        byRawIndex.set(i, clone(cur.dom));
        if (st.kind !== 'conflict' && p.domainSizes) {
          for (const [vn, expected] of Object.entries(p.domainSizes)) {
            const actual = cur.dom.get(vn)?.size;
            if (actual !== expected) {
              rawDomainMismatches.push({ rawIndex: i, vn, actual, expected });
            }
          }
        }
      }
      return { byRawIndex, rawDomainMismatches };
    }

    const cases = [
      { key: 'basic', opts: {}, valOrdering: 'minValue' },
      { key: 'requests', opts: {}, valOrdering: 'maxValue' },
      { key: 'float', opts: {}, valOrdering: 'minValue' },
      { key: 'sick_call', opts: { floatAvailable: true }, valOrdering: 'minValue' },
      { key: 'sick_call', opts: { floatAvailable: false }, valOrdering: 'minValue' }
    ];

    const results = [];
    for (const c of cases) {
      const built = buildNurseSchedulingCp(c.key, c.opts);
      const res = await engine.solveCp(built.json, {
        varOrdering: 'firstFail',
        valOrdering: c.valOrdering,
        traceBudget: 1200
      });
      const lesson = buildNurseLesson(built.model, res, {
        scenarioKey: c.key,
        floatAvailable: Boolean(c.opts.floatAvailable)
      });
      const replay = independentReplay(built.model, res.trace.steps);

      const lessonCellMismatches = [];
      const badSentences = [];
      const namingMismatches = [];

      for (let i = 0; i < lesson.steps.length; i++) {
        const st = lesson.steps[i];
        if (/\bwork_[a-z0-9_]+\b|constraint #/i.test(st.sentence)) {
          badSentences.push({ i, sentence: st.sentence });
        }

        // Compare every cell's open shifts in the lesson step against the independent replay.
        const rawIdx = st.rawRange[1];
        const expectedDomMap = replay.byRawIndex.get(rawIdx);
        if (!expectedDomMap) {
          lessonCellMismatches.push({ i, reason: `missing rawIdx ${rawIdx}` });
        } else {
          for (const [vn, expSet] of expectedDomMap.entries()) {
            const gotSet = st.domains.get(vn);
            const expSorted = [...expSet].sort().join(',');
            const gotSorted = gotSet ? [...gotSet].sort().join(',') : 'missing';
            if (expSorted !== gotSorted) {
              lessonCellMismatches.push({ i, vn, got: gotSorted, exp: expSorted });
            }
          }
        }

        // Verify branch steps name the exact nurse, day, and shift (and dept if present).
        if (st.kind === 'guess' && st.branchVar) {
          const p = parseWork(st.branchVar);
          if (p) {
            const hasNurse = st.sentence.includes(cap(p.nurse));
            const hasDay = st.sentence.includes(DAY_WORDS[p.day]);
            const hasShift = st.sentence.toLowerCase().includes(p.shift);
            const hasDept = !p.dept || st.sentence.includes(p.dept.toUpperCase());
            if (!hasNurse || !hasDay || !hasShift || !hasDept) {
              namingMismatches.push({ i, kind: st.kind, varName: st.branchVar, sentence: st.sentence });
            }
          }
        }
        // Verify single-variable forced/narrow steps name the right nurse, day, and shift.
        if ((st.kind === 'forced' || st.kind === 'narrow') && st.newlyForced.length === 1 && st.prunedByVar.size === 1) {
          const p = parseWork(st.newlyForced[0].varName);
          if (p) {
            const hasNurse = st.sentence.includes(cap(p.nurse));
            const hasDay = st.sentence.includes(DAY_WORDS[p.day]);
            const hasShift = st.sentence.toLowerCase().includes(p.shift);
            if (!hasNurse || !hasDay || !hasShift) {
              namingMismatches.push({ i, kind: st.kind, varName: st.newlyForced[0].varName, sentence: st.sentence });
            }
          }
        }
      }

      results.push({
        label: `${c.key}:${c.opts.floatAvailable ?? 'default'}`,
        status: res.status,
        objective: res.solution?.objective ?? null,
        rawSteps: res.trace.totalSteps,
        lessonSteps: lesson.steps.length,
        truncated: res.trace.truncated,
        rawDomainMismatches: replay.rawDomainMismatches,
        lessonCellMismatches,
        badSentences,
        namingMismatches,
        exactnessIssues: lesson.exactnessIssues
      });
    }
    return results;
  });

  for (const r of report) {
    expect(r.truncated, `${r.label} truncated`).toBe(false);
    expect(r.lessonSteps, `${r.label} lesson steps under 600`).toBeLessThanOrEqual(600);
    expect(r.rawDomainMismatches, `${r.label} raw replay vs engine domainSizes`).toEqual([]);
    expect(r.lessonCellMismatches, `${r.label} lesson cells vs independent replay`).toEqual([]);
    expect(r.badSentences, `${r.label} plain-English sentences`).toEqual([]);
    expect(r.namingMismatches, `${r.label} nurse/day/shift naming`).toEqual([]);
    expect(r.exactnessIssues, `${r.label} exactnessIssues`).toEqual([]);
  }
});

test('Week with requests maximizes 20 requests to proved optimum 17 with bound cuts and all rules satisfied', async ({ page, baseURL }) => {
  await openNurseReady(page, baseURL);

  await page.locator('#cpLessonPicker button[data-cp-preset="nurse_scheduling"]').click();
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind)).toBe('nurse');

  await page.locator('#nursePresetBar button[data-nurse-preset="requests"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().lesson?.scenarioKey),
    { timeout: 15_000 }
  ).toBe('requests');

  // Jump to first incumbent, then request bound, then final proved optimal roster.
  await page.locator('#btnJumpIncumbent').click();
  await expect(page.locator('#traceStepKind')).toHaveText('New best');
  await expect(page.locator('#traceCaptionText')).toContainText('Found a roster meeting 15 of 20 requests');
  await expect(page.locator('#traceCaptionText')).toContainText('cannot beat 15');

  await page.locator('#btnJumpBound').click();
  const boundKind = await page.locator('#traceStepKind').textContent();
  expect(['Cost bound', 'Bound cut']).toContain(boundKind);
  await expect(page.locator('#traceCaptionText')).toContainText('request bound');

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  await expect(page.locator('#traceCaptionText')).toContainText('Proved optimal');
  await expect(page.locator('#traceCaptionText')).toContainText('17 of 20 requests');
  await expect(page.locator('#visualStage [data-nurse-metric="covered"]')).toHaveText('21 / 21');
  await expect(page.locator('#visualStage [data-nurse-metric="requests"]')).toHaveText('17 / 20');

  // Independently verify all 7-day rules and that 17 is mathematically optimal (20 requests - 3 conflict pairs = 17).
  const check = await page.evaluate(() => {
    const chips = Array.from(document.querySelectorAll('#visualStage .cl-nurse-chip'));
    const chosen = chips.filter((c) => c.getAttribute('data-state') === 'chosen').map((c) => ({
      nurse: c.getAttribute('data-nurse'),
      day: c.getAttribute('data-day'),
      shift: c.getAttribute('data-shift'),
      requested: c.getAttribute('data-requested') === 'true'
    }));
    return { chosen, reqs: window.ConstraintLab.NURSE_WEEK_REQUESTS };
  });

  expect(check.chosen).toHaveLength(21);
  const bySlot = new Map();
  const byNurseDay = new Map();
  const byNurse = new Map();
  let met = 0;
  for (const r of check.chosen) {
    bySlot.set(`${r.day}:${r.shift}`, (bySlot.get(`${r.day}:${r.shift}`) || 0) + 1);
    byNurseDay.set(`${r.nurse}:${r.day}`, (byNurseDay.get(`${r.nurse}:${r.day}`) || 0) + 1);
    byNurse.set(r.nurse, (byNurse.get(r.nurse) || 0) + 1);
    if (r.requested) met += 1;
  }
  expect(bySlot.size).toBe(21);
  for (const cnt of bySlot.values()) expect(cnt).toBe(1);
  for (const cnt of byNurseDay.values()) expect(cnt).toBeLessThanOrEqual(1);
  for (const nurse of ['ana', 'ben', 'chen', 'dana', 'eli']) {
    const cnt = byNurse.get(nurse) || 0;
    expect(cnt).toBeGreaterThanOrEqual(4);
    expect(cnt).toBeLessThanOrEqual(5);
  }
  // Independent upper bound: count distinct (day, shift) slots requested across the 20 requests.
  const distinctReqSlots = new Set(check.reqs.map(([, d, s]) => `${d}:${s}`)).size;
  expect(distinctReqSlots).toBe(17);
  expect(met).toBe(17);
});

test('Float nurse shows Dana under both ICU and ER, and Sick call toggle switches INFEASIBLE to feasible', async ({ page, baseURL }) => {
  await openNurseReady(page, baseURL);

  await page.locator('#cpLessonPicker button[data-cp-preset="nurse_scheduling"]').click();
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind)).toBe('nurse');

  // Preset 3: Float nurse across ICU and ER.
  await page.locator('#nursePresetBar button[data-nurse-preset="float"]').click();
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().lesson?.scenarioKey)).toBe('float');

  await expect(page.locator('#visualStage [data-dept-section="icu"] tr[data-nurse-row="dana"]')).toHaveCount(1);
  await expect(page.locator('#visualStage [data-dept-section="er"] tr[data-nurse-row="dana"]')).toHaveCount(1);

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  await expect(page.locator('#visualStage [data-nurse-metric="covered"]')).toHaveText('12 / 12');

  const floatCheck = await page.evaluate(() => {
    const chips = Array.from(document.querySelectorAll('#visualStage .cl-nurse-chip'));
    return chips.filter((c) => c.getAttribute('data-state') === 'chosen').map((c) => ({
      dept: c.getAttribute('data-dept'),
      nurse: c.getAttribute('data-nurse'),
      day: c.getAttribute('data-day'),
      shift: c.getAttribute('data-shift')
    }));
  });
  expect(floatCheck).toHaveLength(12);
  const slotMap = new Map();
  const nurseDayMap = new Map();
  let danaEr = 0;
  for (const r of floatCheck) {
    slotMap.set(`${r.dept}:${r.day}:${r.shift}`, (slotMap.get(`${r.dept}:${r.day}:${r.shift}`) || 0) + 1);
    nurseDayMap.set(`${r.nurse}:${r.day}`, (nurseDayMap.get(`${r.nurse}:${r.day}`) || 0) + 1);
    if (r.nurse === 'dana' && r.dept === 'er') danaEr += 1;
  }
  expect(slotMap.size).toBe(12);
  for (const cnt of slotMap.values()) expect(cnt).toBe(1);
  for (const cnt of nurseDayMap.values()) expect(cnt).toBeLessThanOrEqual(1);
  expect(danaEr).toBeLessThanOrEqual(2);

  // Preset 4: Sick call (default float toggle OFF -> INFEASIBLE).
  await page.locator('#nursePresetBar button[data-nurse-preset="sick_call"]').click();
  await expect.poll(
    () => page.evaluate(() => ({
      key: window.ConstraintLab.getState().lesson?.scenarioKey,
      status: window.ConstraintLab.getState().status
    })),
    { timeout: 15_000 }
  ).toEqual({ key: 'sick_call', status: 'INFEASIBLE' });

  await expect(page.locator('#nurseFloatToggleWrap')).toBeVisible();
  await expect(page.locator('#nurseFloatAvail')).not.toBeChecked();

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('No solution');
  const infeasCaption = await page.locator('#traceCaptionText').textContent();
  expect(infeasCaption).toContain('ICU night on Day 1 has nobody left');
  expect(infeasCaption).toContain('Ana is already on the day shift');
  expect(infeasCaption).toContain('Raj is out');
  await expect(page.locator('#visualStage .cl-cov-chip[data-cov-dept="icu"][data-cov-day="day1"][data-cov-shift="night"]')).toHaveAttribute('data-covered', '0');

  // Turn Float nurse available ON -> solvable with Dana covering ICU.
  await page.locator('#nurseFloatAvail').check();
  await expect.poll(
    () => page.evaluate(() => ({
      status: window.ConstraintLab.getState().status,
      floatAvail: window.ConstraintLab.getState().lesson?.floatAvailable
    })),
    { timeout: 15_000 }
  ).toEqual({ status: 'OPTIMAL', floatAvail: true });

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Solved');
  await expect(page.locator('#visualStage [data-nurse-metric="covered"]')).toHaveText('12 / 12');

  const rescued = await page.evaluate(() => {
    const chips = Array.from(document.querySelectorAll('#visualStage .cl-nurse-chip'));
    return chips.filter((c) => c.getAttribute('data-state') === 'chosen').map((c) => ({
      dept: c.getAttribute('data-dept'),
      nurse: c.getAttribute('data-nurse'),
      day: c.getAttribute('data-day'),
      shift: c.getAttribute('data-shift')
    }));
  });
  expect(rescued).toHaveLength(12);
  expect(rescued.filter((r) => r.nurse === 'raj')).toHaveLength(0);
  expect(rescued.filter((r) => r.nurse === 'dana' && r.dept === 'icu')).toHaveLength(3);
  expect(rescued.filter((r) => r.nurse === 'ana' && r.dept === 'icu')).toHaveLength(3);
});

test('cut-off Nurse Scheduling trace with small traceBudget never shows final roster early', async ({ page, baseURL }) => {
  await openNurseReady(page, baseURL);

  const check = await page.evaluate(async () => {
    const { engine, buildNurseSchedulingCp, buildNurseLesson } = window.ConstraintLab;
    const out = [];
    for (const [key, valOrdering] of [['basic', 'minValue'], ['requests', 'maxValue'], ['float', 'minValue']]) {
      const built = buildNurseSchedulingCp(key, {});
      const res = await engine.solveCp(built.json, {
        varOrdering: 'firstFail',
        valOrdering,
        traceBudget: 6
      });
      const lesson = buildNurseLesson(built.model, res, { scenarioKey: key });
      const totalSlots = lesson.nurseGeom.totalSlots;
      out.push({
        key,
        truncated: res.trace.truncated,
        anySolution: lesson.steps.some((s) => s.isSolution),
        maxCovered: Math.max(...lesson.steps.map((s) => s.coveredSlots ?? 0)),
        totalSlots,
        lastKind: lesson.steps.at(-1)?.kind
      });
    }
    return out;
  });

  for (const r of check) {
    expect(r.truncated, `${r.key} truncated`).toBe(true);
    expect(r.anySolution, `${r.key} never claims solution early`).toBe(false);
    expect(r.maxCovered, `${r.key} never shows full roster early`).toBeLessThan(r.totalSlots);
    expect(r.lastKind, `${r.key} ends on truncated step`).toBe('truncated');
  }
});

test('Nurse Scheduling passes WCAG AA contrast in both themes and has no overflow at 390 px', async ({ page, baseURL }) => {
  await openNurseReady(page, baseURL);

  await page.locator('#cpLessonPicker button[data-cp-preset="nurse_scheduling"]').click();
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().lesson?.lessonKind)).toBe('nurse');

  const selectors = [
    '.cl-h2', '.cl-lead', '.cl-meta', '.cl-pick-btn', '.cl-btn',
    '.cl-step-kind', '.cl-caption-text', '.cl-bound-label', '.cl-bound-val',
    '.cl-nurse-subbar-label', '.cl-nurse-name', '.cl-nurse-role-tag',
    '.cl-nurse-chip', '.cl-nurse-total-cell', '.cl-cov-chip',
    '.cl-legend-item'
  ].join(', ');

  // Measure contrast on Week with requests (incumbent + bound step) and Sick call OFF (infeasible step).
  await page.locator('#nursePresetBar button[data-nurse-preset="requests"]').click();
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().lesson?.scenarioKey)).toBe('requests');
  await page.locator('#btnJumpIncumbent').click();

  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, selectors, theme);
    expect(measured.length).toBeGreaterThan(25);
    for (const m of measured) {
      expect(
        m.pass,
        `Nurse requests ${theme}: "${m.text}" (${m.cls}) measures ${m.ratio}:1, needs ${m.need}:1`
      ).toBe(true);
    }
  }

  await page.locator('#nursePresetBar button[data-nurse-preset="sick_call"]').click();
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().status)).toBe('INFEASIBLE');
  await page.locator('#btnStepEnd').click();

  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, selectors, theme);
    expect(measured.length).toBeGreaterThan(20);
    for (const m of measured) {
      expect(
        m.pass,
        `Nurse sick_call ${theme}: "${m.text}" (${m.cls}) measures ${m.ratio}:1, needs ${m.need}:1`
      ).toBe(true);
    }
  }

  // 390 px mobile viewport check across all four Nurse Scheduling presets in both themes.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const preset of ['basic', 'requests', 'float', 'sick_call']) {
    await page.locator(`#nursePresetBar button[data-nurse-preset="${preset}"]`).click();
    await expect.poll(
      () => page.evaluate((p) => window.ConstraintLab.getState().lesson?.scenarioKey === p, preset),
      { timeout: 15_000 }
    ).toBe(true);

    for (const theme of ['light', 'dark']) {
      await page.locator(`button[data-theme-toggle="${theme}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `Nurse 390px overflow (${preset}, ${theme})`).toBeLessThanOrEqual(2);
    }
  }
});
