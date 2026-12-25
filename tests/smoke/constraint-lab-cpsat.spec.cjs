// Constraint Lab CP-SAT (Lazy Clause Generation) lesson specs:
// table counts, independent raw-trace replay for both solvers, semantic equivalence
// of learned rule sentences, visibly lit rule reuse, traceBudget cutoff, OR-Tools
// export, keyboard navigation, WCAG AA contrast in both themes, and 390 px mobile.
const { test, expect } = require('@playwright/test');
const { expectContrastAA, expectPageToLoadCleanly, measureContrast } = require('./helpers.cjs');

const PAGE = '/tools/constraint-lab.html';
const CLOCK_BASE = 8;

async function openCpSatTab(page, baseURL) {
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
}

// Independent raw-trace domain replayers (never call lesson-cpsat.js replayers).
function cloneDomains(m) {
  const out = new Map();
  for (const [k, s] of m.entries()) out.set(k, new Set(s));
  return out;
}

function initDomainsFromModel(model) {
  const m = new Map();
  for (const v of model.variables) {
    const s = new Set();
    for (let d = v.min; d <= v.max; d++) s.add(d);
    m.set(v.name, s);
  }
  return m;
}

function applyRawPruned(domains, payload) {
  if (Array.isArray(payload?.pruned)) {
    for (const [vn, vals] of payload.pruned) {
      const dom = domains.get(vn);
      if (!dom) continue;
      for (const v of vals) dom.delete(v);
    }
  }
  if (Array.isArray(payload?.prunedRanges)) {
    for (const [vn, ranges] of payload.prunedRanges) {
      const dom = domains.get(vn);
      if (!dom) continue;
      for (const [lo, hi] of ranges) {
        for (let v = lo; v <= hi; v++) dom.delete(v);
      }
    }
  }
}

function independentReplayLcg(model, rawSteps) {
  const init = initDomainsFromModel(model);
  const snaps = new Map([[0, cloneDomains(init)]]);
  let cur = cloneDomains(init);
  let curLvl = 0;
  const out = [];
  for (const s of rawSteps) {
    const p = s.payload || {};
    const lvl = typeof p.decisionLevel === 'number' ? p.decisionLevel : curLvl;
    if (s.kind === 'decide') {
      snaps.set(lvl - 1, cloneDomains(cur));
      applyRawPruned(cur, p);
      curLvl = lvl;
      snaps.set(lvl, cloneDomains(cur));
    } else if (s.kind === 'propagate') {
      applyRawPruned(cur, p);
      curLvl = lvl;
      snaps.set(lvl, cloneDomains(cur));
    } else if (s.kind === 'backjump') {
      const target = p.backjumpLevel ?? lvl;
      cur = cloneDomains(snaps.get(target) || init);
      curLvl = target;
      for (const k of [...snaps.keys()]) {
        if (k > target) snaps.delete(k);
      }
    } else if (s.kind === 'conflict') {
      applyRawPruned(cur, p);
    }
    out.push(cloneDomains(cur));
  }
  return { init, afterRaw: out };
}

function independentReplayCp(model, rawSteps) {
  const init = initDomainsFromModel(model);
  const stack = [{ depth: 0, domains: cloneDomains(init) }];
  let cur = cloneDomains(init);
  const out = [];
  for (const s of rawSteps) {
    const p = s.payload || {};
    const depth = typeof p.depth === 'number' ? p.depth : stack[stack.length - 1].depth;
    if (s.kind === 'branch') {
      while (stack.length > 1 && stack[stack.length - 1].depth > depth) stack.pop();
      const base = cloneDomains(stack[stack.length - 1].domains);
      if (p.variable !== undefined && p.value !== undefined) {
        base.set(p.variable, new Set([p.value]));
      }
      cur = base;
      stack.push({ depth: depth + 1, domains: cloneDomains(cur) });
    } else if (s.kind === 'propagate') {
      applyRawPruned(cur, p);
      stack[stack.length - 1].domains = cloneDomains(cur);
    } else if (s.kind === 'conflict') {
      applyRawPruned(cur, p);
    }
    out.push(cloneDomains(cur));
  }
  return { init, afterRaw: out };
}

// Independent English rule evaluator (parses rendered DOM sentences without touching app code).
function evalClauseDirect(clause, assign) {
  return clause.some((lit) => (lit.op === 'ge' ? assign[lit.var] >= lit.value : assign[lit.var] <= lit.value));
}

function parseEnglishAtom(text, nameToId) {
  let m;
  if ((m = /^the day cannot finish before (\d+):00$/i.exec(text))) {
    return { var: 'finish', op: 'ge', value: Number(m[1]) - CLOCK_BASE };
  }
  if ((m = /^the day (?:must )?finish(?:es)? at (\d+):00 or (later|earlier)$/i.exec(text))) {
    return { var: 'finish', op: m[2].toLowerCase() === 'later' ? 'ge' : 'le', value: Number(m[1]) - CLOCK_BASE };
  }
  if ((m = /^(.+?) (?:must )?(start|finish)(?:s|es)? at (\d+):00 or (later|earlier)$/i.exec(text))) {
    const id = nameToId.get(m[1].trim().toLowerCase());
    if (!id) throw new Error(`Unknown job name in sentence: "${m[1]}"`);
    const prefix = m[2].toLowerCase() === 'start' ? 'start_' : 'end_';
    return { var: prefix + id, op: m[4].toLowerCase() === 'later' ? 'ge' : 'le', value: Number(m[3]) - CLOCK_BASE };
  }
  throw new Error(`Unrecognized English bound atom: "${text}"`);
}

function evalEnglishRuleSentence(sentence, nameToId, assign) {
  const clean = sentence.trim().replace(/\.$/, '');
  const ifMatch = /^If (.+), (.+)$/.exec(clean);
  if (ifMatch) {
    const condLits = ifMatch[1].split(' and ').map((part) => parseEnglishAtom(part.trim(), nameToId));
    const consLit = parseEnglishAtom(ifMatch[2].trim(), nameToId);
    const condHolds = condLits.every((lit) => (lit.op === 'ge' ? assign[lit.var] >= lit.value : assign[lit.var] <= lit.value));
    const consHolds = consLit.op === 'ge' ? assign[consLit.var] >= consLit.value : assign[consLit.var] <= consLit.value;
    return !condHolds || consHolds;
  }
  const lit = parseEnglishAtom(clean, nameToId);
  return lit.op === 'ge' ? assign[lit.var] >= lit.value : assign[lit.var] <= lit.value;
}

async function readDomDomains(page) {
  return page.evaluate(() => {
    const map = {};
    for (const el of document.querySelectorAll('#visualStage [data-var][data-offset][data-state]')) {
      const st = el.dataset.state;
      const vn = el.dataset.var;
      if (!map[vn]) map[vn] = [];
      if (st === 'open' || st === 'chosen') {
        map[vn].push(Number(el.dataset.offset));
      }
    }
    for (const vn of Object.keys(map)) map[vn].sort((a, b) => a - b);
    return map;
  });
}

test('SAT bridge opens CP-SAT tab and preset counts match reference table and honesty counterexample', async ({ page, baseURL }) => {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab && window.ConstraintLab.ready)),
    { timeout: 20_000 }
  ).toBe(true);

  // Launch CP-SAT from the upgraded SAT bridge panel.
  await page.locator('#tab-sat').click();
  await expect(page.locator('#btnOpenCpSatFromSat')).toBeVisible();
  await page.locator('#btnOpenCpSatFromSat').click();
  await expect(page.locator('#tab-cpsat')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key),
    { timeout: 20_000 }
  ).toBe('three_jobs');

  // Three jobs, one oven: exact counts from task table.
  await expect(page.locator('[data-metric="cp-nodes"]')).toHaveText('10');
  await expect(page.locator('[data-metric="cp-backtracks"]')).toHaveText('6');
  await expect(page.locator('[data-metric="cp-steps"]')).toHaveText('32');
  await expect(page.locator('[data-metric="lcg-conflicts"]')).toHaveText('2');
  await expect(page.locator('[data-metric="lcg-rules"]')).toHaveText('1');
  await expect(page.locator('[data-metric="lcg-reuses"]')).toHaveText('1');
  await expect(page.locator('[data-metric="lcg-steps"]')).toHaveText('28');
  const obj1 = await page.evaluate(() => window.ConstraintLab.getState().cpsatBundle.lcgResult.solution.objective);
  expect(obj1).toBe(5);

  // Five jobs, two ovens: exact counts from task table.
  await page.locator('#cpsatLessonPicker [data-cpsat-preset="five_jobs"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key),
    { timeout: 20_000 }
  ).toBe('five_jobs');

  await expect(page.locator('[data-metric="cp-nodes"]')).toHaveText('152');
  await expect(page.locator('[data-metric="cp-backtracks"]')).toHaveText('114');
  await expect(page.locator('[data-metric="cp-steps"]')).toHaveText('415');
  await expect(page.locator('[data-metric="lcg-conflicts"]')).toHaveText('6');
  await expect(page.locator('[data-metric="lcg-rules"]')).toHaveText('5');
  await expect(page.locator('[data-metric="lcg-reuses"]')).toHaveText('1');
  await expect(page.locator('[data-metric="lcg-steps"]')).toHaveText('86');
  const obj2 = await page.evaluate(() => window.ConstraintLab.getState().cpsatBundle.lcgResult.solution.objective);
  expect(obj2).toBe(9);

  // Ordered chain: honest counterexample where learning does not pay off.
  await page.locator('#cpsatLessonPicker [data-cpsat-preset="ordered_chain"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key),
    { timeout: 20_000 }
  ).toBe('ordered_chain');

  await expect(page.locator('[data-metric="cp-nodes"]')).toHaveText('1');
  await expect(page.locator('[data-metric="cp-backtracks"]')).toHaveText('0');
  await expect(page.locator('[data-metric="lcg-rules"]')).toHaveText('0');
  await expect(page.locator('[data-metric="lcg-reuses"]')).toHaveText('0');
  await expect(page.locator('#cpsatComparisonTakeaway')).toContainText('no rule was used again');
});

test('independent raw-trace replay matches DOM domains on every step for both LCG and Plain CP', async ({ page, baseURL }) => {
  await openCpSatTab(page, baseURL);

  const bundleData = await page.evaluate(() => {
    const b = window.ConstraintLab.getState().cpsatBundle;
    return {
      model: b.model,
      lcgRawSteps: b.lcgResult.trace.steps,
      cpRawSteps: b.cpResult.trace.steps,
      lcgLessonMeta: b.lcgLesson.steps.map((s) => ({ kind: s.kind, rawIndex: s.rawIndex })),
      cpLessonMeta: b.cpLesson.steps.map((s) => ({ kind: s.kind, rawIndex: s.rawIndex })),
      lcgExactIssues: b.lcgLesson.exactnessIssues.length,
      cpExactIssues: b.cpLesson.exactnessIssues.length
    };
  });

  expect(bundleData.lcgExactIssues).toBe(0);
  expect(bundleData.cpExactIssues).toBe(0);

  const lcgReplay = independentReplayLcg(bundleData.model, bundleData.lcgRawSteps);
  const cpReplay = independentReplayCp(bundleData.model, bundleData.cpRawSteps);

  // Check EVERY step of LCG against DOM.
  for (let i = 0; i < bundleData.lcgLessonMeta.length; i++) {
    const meta = bundleData.lcgLessonMeta[i];
    if (meta.kind === 'solution' && meta.rawIndex === null) continue;
    await page.evaluate((idx) => window.ConstraintLab.player.seek(idx), i);
    const domDoms = await readDomDomains(page);
    const expectedMap = meta.rawIndex === null ? lcgReplay.init : lcgReplay.afterRaw[meta.rawIndex];
    for (const [vn, domArr] of Object.entries(domDoms)) {
      const exp = [...(expectedMap.get(vn) || [])].sort((a, b) => a - b);
      expect(domArr, `LCG step ${i} (raw ${meta.rawIndex}) var ${vn}`).toEqual(exp);
    }
  }

  // Switch to Plain CP and check EVERY step against DOM.
  await page.locator('#cpsatCardCp').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().cpsatActiveSolver),
    { timeout: 10_000 }
  ).toBe('cp');

  for (let i = 0; i < bundleData.cpLessonMeta.length; i++) {
    const meta = bundleData.cpLessonMeta[i];
    if (meta.kind === 'solution' && meta.rawIndex === null) continue;
    await page.evaluate((idx) => window.ConstraintLab.player.seek(idx), i);
    const domDoms = await readDomDomains(page);
    const expectedMap = meta.rawIndex === null ? cpReplay.init : cpReplay.afterRaw[meta.rawIndex];
    for (const [vn, domArr] of Object.entries(domDoms)) {
      const exp = [...(expectedMap.get(vn) || [])].sort((a, b) => a - b);
      expect(domArr, `CP step ${i} (raw ${meta.rawIndex}) var ${vn}`).toEqual(exp);
    }
  }
});

test('learned rule sentences are semantically equivalent to their clauses and reuse step lights the exact rule', async ({ page, baseURL }) => {
  await openCpSatTab(page, baseURL);

  for (const presetKey of ['three_jobs', 'five_jobs']) {
    await page.locator(`#cpsatLessonPicker [data-cpsat-preset="${presetKey}"]`).click();
    await expect.poll(
      () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key),
      { timeout: 20_000 }
    ).toBe(presetKey);

    // Jump to conflict/learn step and verify conflict resolution trace leads with words and folds derivation.
    await page.locator('#btnJumpConflict').click();
    await expect(page.locator('#cpsatResolutionCard')).toBeVisible();
    await expect(page.locator('#cpsatResolutionCard .cl-cpsat-res-intro')).toContainText('What collided:');
    const derivFold = page.locator('#cpsatResolutionCard details.cl-cpsat-derivation-fold');
    if (await derivFold.count() > 0) {
      await expect(derivFold).not.toHaveAttribute('open', '');
      await derivFold.locator('summary').click();
      await expect(derivFold).toHaveAttribute('open', '');
      await expect(derivFold).toContainText('Tracing back means');
    }

    // Takeaway must never compare raw trace step counts across solvers.
    await expect(page.locator('#cpsatComparisonTakeaway')).not.toContainText('trace steps vs');

    // Jump to rule-reuse step and verify exact rule is marked and lit.
    await page.locator('#btnJumpRuleReuse').click();
    await expect(page.locator('#traceCaptionText')).toContainText('without trying');
    await expect(page.locator('#traceCaptionText')).not.toContainText('No re-search needed');
    const reuseCheck = await page.evaluate(() => {
      const b = window.ConstraintLab.getState().cpsatBundle;
      const stepIdx = window.ConstraintLab.player.index;
      const step = b.lcgLesson.steps[stepIdx];
      const rawStep = b.lcgResult.trace.steps[step.rawIndex];
      return {
        rawKind: rawStep.kind,
        rawReasonSource: rawStep.payload?.reasonSource,
        stepRuleId: step.activeRuleId,
        isRuleReuse: step.isRuleReuse
      };
    });

    expect(reuseCheck.rawKind).toBe('propagate');
    expect(reuseCheck.rawReasonSource.kind).toBe('learnedRule');
    expect(reuseCheck.isRuleReuse).toBe(true);
    expect(reuseCheck.stepRuleId).toBe(reuseCheck.rawReasonSource.ruleId);

    const expectedRuleId = String(reuseCheck.rawReasonSource.ruleId);
    await expect(page.locator('#cpsatReasonBar')).toHaveAttribute('data-rule-reuse', 'true');
    await expect(page.locator('#cpsatReasonBar')).toHaveAttribute('data-active-rule-id', expectedRuleId);

    const litCard = page.locator(`#cpsatRulesShelf .cl-cpsat-rule-card[data-rule-id="${expectedRuleId}"]`);
    await expect(litCard).toHaveAttribute('data-rule-state', 'reused');
    await expect(litCard).toContainText('REUSED NOW!');
    await expect(page.locator('#traceStepKind')).toHaveText('Rule reused');

    // Step to end so all learned rules are visible on the shelf, then test semantic equivalence of EVERY rule.
    await page.locator('#btnStepEnd').click();
    const { rulesFromEngine, renderedRules, jobs } = await page.evaluate(() => {
      const b = window.ConstraintLab.getState().cpsatBundle;
      const cards = [...document.querySelectorAll('#cpsatRulesShelf .cl-cpsat-rule-card')].map((c) => ({
        id: Number(c.dataset.ruleId),
        sentence: c.querySelector('.cl-cpsat-rule-sentence').textContent.trim()
      }));
      return {
        rulesFromEngine: b.lcgResult.learnedRules,
        renderedRules: cards,
        jobs: b.geom.jobs
      };
    });

    expect(renderedRules.length).toBe(rulesFromEngine.length);
    const nameToId = new Map(jobs.map((j) => [j.name.toLowerCase(), j.id]));

    for (const engRule of rulesFromEngine) {
      const domRule = renderedRules.find((r) => r.id === engRule.id);
      expect(domRule, `Rule #${engRule.id} missing in DOM`).toBeTruthy();

      const vars = [...new Set(engRule.clause.map((l) => l.var))];
      const checkGrid = (idx, assign) => {
        if (idx === vars.length) {
          const cVal = evalClauseDirect(engRule.clause, assign);
          const sVal = evalEnglishRuleSentence(domRule.sentence, nameToId, assign);
          expect(sVal, `${presetKey} rule #${engRule.id} "${domRule.sentence}" at ${JSON.stringify(assign)}`).toBe(cVal);
          return;
        }
        for (let v = -1; v <= 11; v++) {
          assign[vars[idx]] = v;
          checkGrid(idx + 1, assign);
        }
      };
      checkGrid(0, {});
    }
  }
});

test('traceBudget cutoff reports truncation and never reveals the final schedule early, and OR-Tools export uses intervals', async ({ page, baseURL }) => {
  await openCpSatTab(page, baseURL);

  // Check OR-Tools export on three_jobs first.
  await page.locator('#foldOrTools > summary').click();
  await expect(page.locator('#exportCode')).toContainText('from ortools.sat.python import cp_model');
  await expect(page.locator('#exportCode')).toContainText('NewIntervalVar');
  await expect(page.locator('#exportCode')).toContainText('AddNoOverlap');
  await expect(page.locator('#exportCode')).toContainText('model.Minimize(finish)');

  // Run five_jobs with a strict 12-step traceBudget cutoff.
  await page.locator('#cpsatLessonPicker [data-cpsat-preset="five_jobs"]').click();
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key),
    { timeout: 20_000 }
  ).toBe('five_jobs');

  await page.locator('#foldUnderHood > summary').click();
  await page.locator('#cpsatTraceBudgetSelect').selectOption('12');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.lcgResult?.trace?.truncated),
    { timeout: 20_000 }
  ).toBe(true);

  await page.locator('#btnStepEnd').click();
  await expect(page.locator('#traceStepKind')).toHaveText('Trace limit');
  await expect(page.locator('#traceCaptionText')).toContainText('Trace cut off at step 12 of 86');
  await expect(page.locator('#traceCaptionText')).toContainText('does not jump ahead to the final schedule');

  // Verify the DOM domains on the cut-off step match raw step 11 (NOT the final solution).
  const { model, rawSteps, placedAtEnd } = await page.evaluate(() => {
    const b = window.ConstraintLab.getState().cpsatBundle;
    const placed = document.querySelectorAll('#visualStage .cl-cpsat-solid-bar').length;
    return { model: b.model, rawSteps: b.lcgResult.trace.steps, placedAtEnd: placed };
  });
  expect(rawSteps.length).toBe(12);
  expect(placedAtEnd).toBeLessThan(5);
  const replayed = independentReplayLcg(model, rawSteps).afterRaw[11];
  const domDoms = await readDomDomains(page);
  for (const [vn, arr] of Object.entries(domDoms)) {
    const exp = [...(replayed.get(vn) || [])].sort((a, b) => a - b);
    expect(arr, `Cutoff end var ${vn}`).toEqual(exp);
  }
});

test('keyboard navigation, WCAG AA contrast in both themes, and 390 px mobile layout without overflow', async ({ page, baseURL }) => {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.ConstraintLab && window.ConstraintLab.ready)),
    { timeout: 20_000 }
  ).toBe(true);

  // Keyboard ArrowRight from tab-flows reaches tab-cpsat.
  await page.locator('#tab-flows').click();
  await page.locator('#tab-flows').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tab-cpsat')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(
    () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key),
    { timeout: 20_000 }
  ).toBe('three_jobs');

  // Switch solver via keyboard Space on Plain CP card, then back to Learning.
  await page.locator('#cpsatCardCp').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#cpsatCardCp')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#cpsatCardLcg').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#cpsatCardLcg')).toHaveAttribute('aria-pressed', 'true');

  // Jump to conflict step and reuse step and verify WCAG AA contrast in both themes.
  const stageSelectors = [
    '.cl-cpsat-card-title',
    '.cl-cpsat-card-tag',
    '.cl-cpsat-metric-val',
    '.cl-cpsat-metric-lbl',
    '.cl-cpsat-takeaway',
    '.cl-cpsat-units-note',
    '.cl-cpsat-scope-note',
    '.cl-cpsat-reason-badge',
    '.cl-cpsat-reason-detail',
    '.cl-cpsat-rule-num',
    '.cl-cpsat-rule-state',
    '.cl-cpsat-rule-sentence',
    '.cl-cpsat-rule-sym',
    '.cl-cpsat-res-intro',
    '.cl-cpsat-res-result',
    '.cl-cpsat-bar-name',
    '.cl-cpsat-opt-pill',
    '.cl-cpsat-job-name',
    '.cl-cpsat-job-meta'
  ].join(', ');

  for (const jumpBtn of ['#btnJumpConflict', '#btnJumpRuleReuse']) {
    await page.locator(jumpBtn).click();
    for (const theme of ['dark', 'light']) {
      const measured = await measureContrast(page, stageSelectors, theme);
      expect(measured.length).toBeGreaterThan(15);
      for (const m of measured) {
        expect(
          m.pass,
          `${jumpBtn} ${theme}: "${m.text}" (${m.cls}) ratio ${m.ratio}:1 < ${m.need}:1`
        ).toBe(true);
      }
    }
  }

  // 390 px mobile viewport: zero horizontal page overflow in both themes.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.locator(`button[data-theme-toggle="${theme}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `390px ${theme} overflow`).toBeLessThanOrEqual(2);
  }
});

test('timeline cells do not overlap, fit their text, align under clock hours, and legend swatches are visible at 1280, 800, and 390 px', async ({ page, baseURL }) => {
  await openCpSatTab(page, baseURL);

  // Measure every visible timeline row at the current viewport:
  // 1) adjacent cells in each row never overlap horizontally;
  // 2) each pill's text fits inside its box (no horizontal clip/overflow);
  // 3) each job start cell and Day finish cell aligns horizontally with its hour column in the clock row;
  // 4) every legend swatch has visible width and height.
  async function assertTimelineGeometry(label) {
    const report = await page.evaluate(() => {
      const issues = [];
      const headBoxes = new Map();
      for (const h of document.querySelectorAll('#visualStage .cl-cpsat-hour-head[data-hour-head]')) {
        const r = h.getBoundingClientRect();
        headBoxes.set(h.dataset.hourHead, { left: r.left, right: r.right, width: r.width });
      }

      // Check clock row cells do not overlap and fit their text.
      const heads = [...document.querySelectorAll('#visualStage .cl-cpsat-hour-head')];
      for (let i = 0; i < heads.length; i++) {
        const cur = heads[i].getBoundingClientRect();
        if (cur.width < 28) issues.push(`clock head ${i} too narrow: ${cur.width.toFixed(1)}px`);
        if (heads[i].scrollWidth > heads[i].clientWidth + 2) {
          issues.push(`clock head "${heads[i].textContent}" overflows (${heads[i].scrollWidth} > ${heads[i].clientWidth})`);
        }
        if (i > 0) {
          const prev = heads[i - 1].getBoundingClientRect();
          if (cur.left < prev.right - 1) {
            issues.push(`clock head ${i} overlaps prev (${cur.left.toFixed(1)} < ${prev.right.toFixed(1)})`);
          }
        }
      }

      // Check each job row and Day finish row.
      const rows = [
        ...document.querySelectorAll('#visualStage .cl-cpsat-job-row'),
        ...document.querySelectorAll('#visualStage .cl-cpsat-finish-row')
      ];
      for (const row of rows) {
        const rowName = row.dataset.cpsatJobRow || 'finish';
        const cells = [...row.querySelectorAll('.cl-cpsat-grid > .cl-cpsat-opt-cell')];
        for (let i = 0; i < cells.length; i++) {
          const cell = cells[i];
          const r = cell.getBoundingClientRect();
          if (i > 0) {
            const prev = cells[i - 1].getBoundingClientRect();
            if (r.left < prev.right - 1) {
              issues.push(`row ${rowName} cell ${i} overlaps prev (${r.left.toFixed(1)} < ${prev.right.toFixed(1)})`);
            }
          }
          const pill = cell.querySelector('.cl-cpsat-opt-pill');
          if (pill) {
            const pr = pill.getBoundingClientRect();
            if (pr.width < 32) {
              issues.push(`row ${rowName} pill "${pill.textContent}" too narrow (${pr.width.toFixed(1)}px)`);
            }
            if (pill.scrollWidth > pill.clientWidth + 2) {
              issues.push(`row ${rowName} pill "${pill.textContent}" clips text (${pill.scrollWidth} > ${pill.clientWidth})`);
            }
            const off = pill.dataset.offset;
            const head = headBoxes.get(off);
            if (!head) {
              issues.push(`row ${rowName} offset ${off} has no matching clock hour head`);
            } else if (Math.abs(r.left - head.left) > 3 || Math.abs(r.right - head.right) > 3) {
              issues.push(`row ${rowName} offset ${off} misaligned with clock head (cell ${r.left.toFixed(1)}..${r.right.toFixed(1)} vs head ${head.left.toFixed(1)}..${head.right.toFixed(1)})`);
            }
          }
        }
      }

      // When solid bars are placed, verify each bar's right edge lines up with its end-hour Day finish cell.
      const finishCellsByOffset = new Map();
      for (const cell of document.querySelectorAll('#visualStage .cl-cpsat-finish-row .cl-cpsat-opt-cell')) {
        const inner = cell.querySelector('[data-offset]') || cell;
        const off = inner.dataset.offset;
        if (off !== undefined) finishCellsByOffset.set(off, cell.getBoundingClientRect());
      }
      for (const bar of document.querySelectorAll('#visualStage .cl-cpsat-solid-bar')) {
        const endOff = bar.dataset.endOffset;
        const finBox = finishCellsByOffset.get(endOff);
        if (finBox) {
          const br = bar.getBoundingClientRect();
          // Bar ends at the right edge of column (endOff - 1), separated by the 4 px grid gap from column endOff.
          if (Math.abs(br.right - (finBox.left - 4)) > 4) {
            issues.push(`solid bar ${bar.dataset.cpsatSolid} end ${endOff} right=${br.right.toFixed(1)} does not line up with Day finish col left=${finBox.left.toFixed(1)}`);
          }
        }
      }

      // Check legend swatches are visible.
      const swatches = [...document.querySelectorAll('#visualStage [data-legend-swatch]')];
      if (swatches.length < 4) {
        issues.push(`expected >= 4 legend swatches, found ${swatches.length}`);
      }
      for (const sw of swatches) {
        const sr = sw.getBoundingClientRect();
        if (sr.width < 8 || sr.height < 8) {
          issues.push(`legend swatch too small (${sr.width.toFixed(1)}x${sr.height.toFixed(1)})`);
        }
      }

      return issues;
    });
    expect(report, `${label} geometry issues`).toEqual([]);
  }

  async function expectWholeDayVisible(label) {
    const over = await page.locator('#visualStage .cl-cpsat-timeline').evaluate((el) => {
      let box = el.parentElement;
      while (box && !/auto|scroll|hidden/.test(getComputedStyle(box).overflowX)) box = box.parentElement;
      return el.getBoundingClientRect().right - (box ?? document.documentElement).getBoundingClientRect().right;
    });
    expect(over, `${label}: hours past the visible edge`).toBeLessThanOrEqual(1);
  }

  for (const width of [1280, 800, 390]) {
    await page.setViewportSize({ width, height: 900 });

    // 3-job example (check both initial state and final solved bars)
    await page.locator('#cpsatLessonPicker [data-cpsat-preset="three_jobs"]').click();
    await expect.poll(
      () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key),
      { timeout: 20_000 }
    ).toBe('three_jobs');
    await assertTimelineGeometry(`three_jobs start @ ${width}px`);
    await page.locator('#btnStepEnd').click();
    await assertTimelineGeometry(`three_jobs solved @ ${width}px`);
    if (width === 1280) await expectWholeDayVisible('three_jobs');

    // 5-job example
    await page.locator('#cpsatLessonPicker [data-cpsat-preset="five_jobs"]').click();
    await expect.poll(
      () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key),
      { timeout: 20_000 }
    ).toBe('five_jobs');
    await assertTimelineGeometry(`five_jobs @ ${width}px`);
    await page.locator('#btnStepEnd').click();
    await assertTimelineGeometry(`five_jobs solved @ ${width}px`);
    if (width === 1280) await expectWholeDayVisible('five_jobs');

    // 6-job full-day schedule from 8:00 to 22:00 (offsets 0..14)
    await page.locator('#cpsatLessonPicker [data-cpsat-preset="custom"]').click();
    await page.evaluate(() => {
      const ctrl = window.ConstraintLab.getCustomOvens();
      ctrl.loadSpec({
        label: 'Full-day 6-job schedule',
        jobs: [
          { id: 'bread', name: 'Bread', duration: 3, earliest: 0, doneBy: 14, oven: 'Oven A' },
          { id: 'cookies', name: 'Cookies', duration: 2, earliest: 0, doneBy: 14, oven: 'Oven A' },
          { id: 'pie', name: 'Pie', duration: 2, earliest: 1, doneBy: 14, oven: 'Oven B' },
          { id: 'cake', name: 'Cake', duration: 3, earliest: 2, doneBy: 14, oven: 'Oven B' },
          { id: 'roast', name: 'Roast', duration: 4, earliest: 3, doneBy: 14, oven: 'Oven C' },
          { id: 'tart', name: 'Tart', duration: 2, earliest: 4, doneBy: 14, oven: 'Oven C' }
        ],
        precedences: []
      }, { openEditor: false, clearSolved: true });
    });
    await page.evaluate(() => window.ConstraintLab.solveCpSatMode());
    await expect.poll(
      () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.geom?.horizonMax),
      { timeout: 20_000 }
    ).toBe(14);
    await assertTimelineGeometry(`6-job 8:00-22:00 @ ${width}px`);
  }
});

test('a rule condition that pins one time reads as that time', async ({ page, baseURL }) => {
  await openCpSatTab(page, baseURL);
  const { pinned, open } = await page.evaluate(() => {
    const { formatLearnedRuleSentence, getState } = window.ConstraintLab;
    const { geom } = getState().cpsatBundle;
    const [a, b] = geom.jobs;
    const then = { var: `start_${b.id}`, op: 'ge', value: 4 };
    const early = { var: `start_${a.id}`, op: 'ge', value: 3 };
    return {
      pinned: formatLearnedRuleSentence([then, early, { var: `start_${a.id}`, op: 'le', value: 1 }], geom),
      open: formatLearnedRuleSentence([then, early, { var: `start_${a.id}`, op: 'le', value: 0 }], geom)
    };
  });
  expect(pinned).toBe('If Bread starts at 10:00, Cookies must start at 12:00 or later.');
  expect(open).toBe('If Bread starts at 10:00 or earlier and Bread starts at 9:00 or later, Cookies must start at 12:00 or later.');
});

test('a learned rule is shown as a SAT clause with the true state of each part', async ({ page, baseURL }) => {
  await openCpSatTab(page, baseURL);
  const note = page.locator('#cpsatWhySat');
  await expect(note).toHaveCount(0);

  for (const presetKey of ['three_jobs', 'five_jobs']) {
    await page.locator(`#cpsatLessonPicker [data-cpsat-preset="${presetKey}"]`).click();
    await expect.poll(
      () => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key),
      { timeout: 20_000 }
    ).toBe(presetKey);

    // Every step where a rule is learned or fires, against the raw trace rather than the page's own fields.
    const targets = await page.evaluate(() => {
      const b = window.ConstraintLab.getState().cpsatBundle;
      return b.lcgLesson.steps.flatMap((st, i) => {
        const raw = b.lcgResult.trace.steps[st.rawIndex];
        const learned = raw?.kind === 'conflict' && raw.payload.learnedClause;
        const fired = raw?.kind === 'propagate' && raw.payload.reasonSource?.kind === 'learnedRule';
        return learned || fired ? [{ i, learned: Boolean(learned), size: (learned || raw.payload.reasonClause).length }] : [];
      });
    });
    expect(targets.some((t) => t.learned) && targets.some((t) => !t.learned)).toBe(true);

    for (const { i, learned, size } of targets) {
      await page.evaluate((idx) => {
        const scrub = document.querySelector('#traceScrubber');
        scrub.value = String(idx);
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
      }, i);
      const states = await note.locator('.cl-cpsat-clause-part').evaluateAll((els) => els.map((e) => e.dataset.state));
      expect(states.length, `${presetKey} step ${i}`).toBe(size);
      const trueCount = states.filter((x) => x === 'true').length;
      expect([trueCount, states.includes('open')], `${presetKey} step ${i}`).toEqual([learned ? 0 : 1, false]);
      await expect(note).toContainText(learned ? 'has to back up' : (size > 1 ? 'unit propagation' : 'only one part'));
    }
  }

  // Shown for the first rule of the small example in full, in both themes and on a phone.
  await page.locator('#cpsatLessonPicker [data-cpsat-preset="three_jobs"]').click();
  await expect.poll(() => page.evaluate(() => window.ConstraintLab.getState().cpsatBundle?.spec?.key)).toBe('three_jobs');
  await page.locator('#btnJumpConflict').click();
  await expect(note.locator('.cl-cpsat-clause-part')).toHaveText([
    /the day finishes at 13:00 or later\s*False/,
    /Bread starts at 10:00 or later\s*False/
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const sel of ['p', '.cl-cpsat-clause-text', '.cl-cpsat-clause-or', '.cl-cpsat-clause-state', '.cl-cpsat-clause-lazy']) {
    await expectContrastAA(page, `#cpsatWhySat ${sel}`);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
