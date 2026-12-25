// Builds exact, plain-English CP-SAT (Lazy Clause Generation) and Plain CP
// lessons for oven scheduling from raw WASM engine traces.

import { createLessonTimeline, extractPrunedEntries, formatList } from './lesson.js';

export const CPSAT_CLOCK_BASE = 8;
export const CPSAT_DEFAULT_TRACE_BUDGET = 600;
export const CPSAT_CUSTOM_MAX_NODES = 20000;
export const CPSAT_CUSTOM_MAX_CONFLICTS = 2000;

export const JOB_COLOR_KEYS = ['ok', 'info', 'purple', 'warn', 'teal', 'rose'];

export const CPSAT_PRESETS = {
    three_jobs: {
        key: 'three_jobs',
        label: 'Three jobs, one oven',
        shortLabel: '3 jobs, 1 oven (learn & reuse)',
        lead: 'Watch one small oven schedule solved twice: by plain guess-and-undo CP and by a CP-SAT learning solver. See a dead end traced back into a new rule, and watch that same rule fire again later to skip work.',
        honestyNote: 'This example was chosen because a learned rule pays off in it. Learning does not always help: try "Ordered chain" to see a schedule where plain propagation wins with no rules reused.',
        clockBase: CPSAT_CLOCK_BASE,
        jobs: [
            { id: 'bread', name: 'Bread', duration: 3, earliest: 1, doneBy: 5, oven: 'Oven A', colorKey: 'ok' },
            { id: 'cookies', name: 'Cookies', duration: 1, earliest: 0, doneBy: 5, oven: 'Oven A', colorKey: 'info' },
            { id: 'pie', name: 'Pie', duration: 1, earliest: 0, doneBy: 5, oven: 'Oven A', colorKey: 'purple' }
        ],
        precedences: []
    },
    five_jobs: {
        key: 'five_jobs',
        label: 'Five jobs, two ovens',
        shortLabel: '5 jobs, 2 ovens (big payoff)',
        lead: 'Two ovens and five jobs let plain CP wander through 152 nodes and 114 undos. Watch the learning solver cut that to 6 conflicts, 5 learned rules (one reused later), and 3 multi-level jump-backs.',
        honestyNote: 'This two-oven example was chosen because learning and multi-level jump-backs pay off sharply here. For a schedule where learning adds no payoff, try "Ordered chain".',
        clockBase: CPSAT_CLOCK_BASE,
        jobs: [
            { id: 'cookies', name: 'Cookies', duration: 1, earliest: 2, doneBy: 7, oven: 'Oven A', colorKey: 'info' },
            { id: 'bread', name: 'Bread', duration: 3, earliest: 0, doneBy: 8, oven: 'Oven A', colorKey: 'ok' },
            { id: 'cake', name: 'Cake', duration: 3, earliest: 1, doneBy: 9, oven: 'Oven B', colorKey: 'purple' },
            { id: 'roast', name: 'Roast', duration: 3, earliest: 1, doneBy: 8, oven: 'Oven B', colorKey: 'warn' },
            { id: 'pie', name: 'Pie', duration: 3, earliest: 0, doneBy: 8, oven: 'Oven B', colorKey: 'teal' }
        ],
        precedences: []
    },
    ordered_chain: {
        key: 'ordered_chain',
        label: 'Ordered chain (no learning payoff)',
        shortLabel: 'Ordered chain (no payoff)',
        lead: 'Three back-to-back jobs with fixed "before" rules (Dough -> Bread -> Pie) on one oven. Plain propagation locks in the only valid schedule without a single guess or undo, so clause learning has nothing to reuse.',
        honestyNote: 'Learning does not pay off on every schedule. Here plain CP finishes in 1 node and 0 undos, while the learning solver learns 0 rules and reuses 0 rules.',
        clockBase: CPSAT_CLOCK_BASE,
        jobs: [
            { id: 'dough', name: 'Dough', duration: 2, earliest: 0, doneBy: 6, oven: 'Oven A', colorKey: 'ok' },
            { id: 'bread', name: 'Bread', duration: 2, earliest: 0, doneBy: 6, oven: 'Oven A', colorKey: 'info' },
            { id: 'pie', name: 'Pie', duration: 2, earliest: 0, doneBy: 6, oven: 'Oven A', colorKey: 'purple' }
        ],
        precedences: [
            { before: 'dough', after: 'bread' },
            { before: 'bread', after: 'pie' }
        ]
    }
};

export function formatClockOffset(offset, clockBase = CPSAT_CLOCK_BASE) {
    return `${clockBase + Number(offset)}:00`;
}

export function formatClockSpan(startOffset, duration, clockBase = CPSAT_CLOCK_BASE) {
    return `${clockBase + Number(startOffset)}:00 to ${clockBase + Number(startOffset) + Number(duration)}:00`;
}

// Sanitize a user-entered job name into a unique valid identifier for engine variables.
export function slugifyJobName(name, usedIds) {
    let base = String(name || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
    if (!base) base = 'job';
    if (/^[0-9]/.test(base)) base = `job_${base}`;
    let id = base;
    let suffix = 2;
    while (usedIds.has(id)) {
        id = `${base}_${suffix}`;
        suffix += 1;
    }
    usedIds.add(id);
    return id;
}

// Build the CP/LCG JSON model in canonical variable order:
// each job's start then end in listed order, then finish; no-overlaps before finish rules.
export function buildCpSatScheduleModel(spec) {
    const clockBase = spec?.clockBase ?? CPSAT_CLOCK_BASE;
    const rawJobs = Array.isArray(spec?.jobs) ? spec.jobs : [];
    const usedIds = new Set();
    const idMap = new Map();

    const jobs = rawJobs.map((j, idx) => {
        const cleanId = j.id && /^[a-z][a-z0-9_]*$/.test(j.id) && !usedIds.has(j.id)
            ? (usedIds.add(j.id), j.id)
            : slugifyJobName(j.name || `job_${idx + 1}`, usedIds);
        if (j.id) idMap.set(j.id, cleanId);
        return {
            id: cleanId,
            name: String(j.name || cleanId).trim(),
            duration: Number(j.duration),
            earliest: Number(j.earliest),
            doneBy: Number(j.doneBy),
            oven: String(j.oven || 'Oven A').trim() || 'Oven A',
            colorKey: j.colorKey || JOB_COLOR_KEYS[idx % JOB_COLOR_KEYS.length]
        };
    });

    const jobById = new Map(jobs.map((j) => [j.id, j]));
    const precedences = (spec?.precedences || [])
        .map((p) => ({
            before: idMap.get(p.before) || p.before,
            after: idMap.get(p.after) || p.after
        }))
        .filter((p) => jobById.has(p.before) && jobById.has(p.after) && p.before !== p.after);

    const variables = [];
    const intervals = [];
    const ovenOrder = [];
    const ovenJobs = new Map();

    for (const j of jobs) {
        variables.push({ name: `start_${j.id}`, min: j.earliest, max: j.doneBy - j.duration, isBool: false });
        variables.push({ name: `end_${j.id}`, min: j.earliest + j.duration, max: j.doneBy, isBool: false });
        intervals.push({ name: j.id, start: `start_${j.id}`, duration: j.duration, end: `end_${j.id}` });
        if (!ovenJobs.has(j.oven)) {
            ovenOrder.push(j.oven);
            ovenJobs.set(j.oven, []);
        }
        ovenJobs.get(j.oven).push(j.id);
    }

    const horizonMax = jobs.length > 0 ? Math.max(...jobs.map((j) => j.doneBy)) : 5;
    const horizonMin = jobs.length > 0 ? Math.min(0, ...jobs.map((j) => j.earliest)) : 0;
    variables.push({ name: 'finish', min: 0, max: horizonMax, isBool: false });

    const constraints = [];
    const constraintMeta = [];

    for (const ovenName of ovenOrder) {
        const ids = ovenJobs.get(ovenName);
        if (ids.length > 1) {
            constraints.push({ type: 'noOverlap', intervals: ids });
            constraintMeta.push({ kind: 'noOverlap', oven: ovenName, jobIds: ids });
        }
    }
    for (const p of precedences) {
        constraints.push({
            type: 'linear',
            terms: [{ var: `end_${p.before}`, coeff: 1 }, { var: `start_${p.after}`, coeff: -1 }],
            ub: 0
        });
        constraintMeta.push({ kind: 'precedence', before: p.before, after: p.after });
    }
    for (const j of jobs) {
        constraints.push({
            type: 'linear',
            terms: [{ var: `end_${j.id}`, coeff: 1 }, { var: 'finish', coeff: -1 }],
            ub: 0
        });
        constraintMeta.push({ kind: 'finishBound', jobId: j.id });
    }

    const model = {
        name: spec?.label || 'Oven Schedule (CP-SAT)',
        variables,
        intervals,
        constraints,
        objective: {
            sense: 'minimize',
            terms: [{ var: 'finish', coeff: 1 }],
            constant: 0
        }
    };

    const hours = [];
    for (let h = horizonMin; h < horizonMax; h++) hours.push(h);

    const geom = {
        key: spec?.key || 'custom',
        label: spec?.label || 'Oven Schedule',
        isCustom: Boolean(spec?.isCustom),
        honestyNote: spec?.honestyNote || '',
        clockBase,
        horizonMin,
        horizonMax,
        hours,
        jobs,
        jobById,
        ovens: ovenOrder.map((ovenName) => ({
            name: ovenName,
            jobs: ovenJobs.get(ovenName).map((id) => jobById.get(id))
        })),
        precedences,
        constraintMeta
    };

    return { model, json: JSON.stringify(model), geom };
}

function cloneDomainMap(m) {
    const out = new Map();
    for (const [k, s] of m.entries()) out.set(k, new Set(s));
    return out;
}

export function buildInitialDomains(model) {
    const domains = new Map();
    for (const v of model?.variables || []) {
        const s = new Set();
        for (let d = v.min; d <= v.max; d++) s.add(d);
        domains.set(v.name, s);
    }
    return domains;
}

// Negate an integer bound literal exactly: !(x >= v) <=> (x <= v - 1), !(x <= v) <=> (x >= v + 1).
export function negateBoundLiteral(lit) {
    if (!lit) return null;
    if (lit.op === 'ge') return { var: lit.var, op: 'le', value: lit.value - 1 };
    if (lit.op === 'le') return { var: lit.var, op: 'ge', value: lit.value + 1 };
    return { ...lit };
}

function parseScheduleVarName(varName, geom) {
    if (varName === 'finish') return { kind: 'finish' };
    if (varName.startsWith('start_')) {
        const id = varName.slice(6);
        const job = geom?.jobById?.get(id);
        return { kind: 'start', jobId: id, jobName: job?.name || id };
    }
    if (varName.startsWith('end_')) {
        const id = varName.slice(4);
        const job = geom?.jobById?.get(id);
        return { kind: 'end', jobId: id, jobName: job?.name || id };
    }
    return { kind: 'other', varName };
}

// Turn one integer bound literal into exact plain English (never changing its truth set).
// mode: 'condition' ("Bread starts at 9:00 or earlier") or 'requirement' ("Bread must start at 10:00 or later").
export function formatBoundLiteral(lit, geom, mode = 'condition') {
    if (!lit) return '';
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;
    const t = formatClockOffset(lit.value, clockBase);
    const info = parseScheduleVarName(lit.var, geom);
    const isGe = lit.op === 'ge';

    if (info.kind === 'finish') {
        if (mode === 'requirement') {
            return isGe
                ? `the day cannot finish before ${t}`
                : `the day must finish at ${t} or earlier`;
        }
        return isGe
            ? `the day finishes at ${t} or later`
            : `the day finishes at ${t} or earlier`;
    }

    if (info.kind === 'start') {
        if (mode === 'requirement') {
            return isGe
                ? `${info.jobName} must start at ${t} or later`
                : `${info.jobName} must start at ${t} or earlier`;
        }
        return isGe
            ? `${info.jobName} starts at ${t} or later`
            : `${info.jobName} starts at ${t} or earlier`;
    }

    if (info.kind === 'end') {
        if (mode === 'requirement') {
            return isGe
                ? `${info.jobName} must finish at ${t} or later`
                : `${info.jobName} must finish at ${t} or earlier`;
        }
        return isGe
            ? `${info.jobName} finishes at ${t} or later`
            : `${info.jobName} finishes at ${t} or earlier`;
    }

    const opWord = isGe ? 'at least' : 'at most';
    return mode === 'requirement'
        ? `${lit.var} must be ${opWord} ${lit.value}`
        : `${lit.var} is ${opWord} ${lit.value}`;
}

function capitalizeSentence(s) {
    if (!s) return '';
    return s[0].toUpperCase() + s.slice(1);
}

// "at 9:00 or earlier" together with "at 9:00 or later" reads as "at 9:00".
function describeConditions(lits, geom) {
    const isPair = (a, b) => a.var === b.var && a.value === b.value && a.op !== b.op
        && ['ge', 'le'].includes(a.op) && ['ge', 'le'].includes(b.op);
    const out = [];
    lits.forEach((lit, i) => {
        if (lits.slice(0, i).some((prev) => isPair(prev, lit))) return;
        const text = formatBoundLiteral(lit, geom, 'condition');
        out.push(lits.slice(i + 1).some((next) => isPair(lit, next)) ? text.replace(/ or (?:earlier|later)$/, '') : text);
    });
    return out;
}

// Translate a disjunction of bound literals [L0, L1, ...] into a logically equivalent English sentence:
// [L0] -> "L0 (requirement)."
// [L0, L1, ...] -> "If !L1 and !L2 ..., L0 (requirement)."
export function formatLearnedRuleSentence(clause, geom) {
    if (!Array.isArray(clause) || clause.length === 0) {
        return 'No schedule can satisfy these rules.';
    }
    if (clause.length === 1) {
        return `${capitalizeSentence(formatBoundLiteral(clause[0], geom, 'requirement'))}.`;
    }
    const consequent = formatBoundLiteral(clause[0], geom, 'requirement');
    const conditions = describeConditions(clause.slice(1).map(negateBoundLiteral), geom);
    return `If ${conditions.join(' and ')}, ${consequent}.`;
}

// Format a compact symbolic view of a bound clause using clock times.
export function formatClauseSymbols(clause, geom) {
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;
    if (!Array.isArray(clause) || clause.length === 0) return 'false';
    return clause.map((lit) => {
        const sym = lit.op === 'ge' ? '>=' : '<=';
        const info = parseScheduleVarName(lit.var, geom);
        const t = formatClockOffset(lit.value, clockBase);
        if (info.kind === 'finish') return `finish ${sym} ${t}`;
        if (info.kind === 'start') return `start(${info.jobName}) ${sym} ${t}`;
        if (info.kind === 'end') return `end(${info.jobName}) ${sym} ${t}`;
        return `${lit.var} ${sym} ${lit.value}`;
    }).join(' OR ');
}

// Each part of a rule is a yes/no statement. Read its state off the times still open.
export function describeRuleAsClause(clause, domains, geom, mode) {
    const parts = (clause || []).map((lit) => {
        const values = [...(domains.get(lit.var) || [])];
        const fits = values.filter((v) => (lit.op === 'ge' ? v >= lit.value : v <= lit.value)).length;
        return {
            text: formatBoundLiteral(lit, geom, 'condition'),
            state: fits === 0 ? 'false' : (fits === values.length ? 'true' : 'open')
        };
    });
    let verdict = '';
    if (mode === 'learned') {
        verdict = parts.length === 1
            ? 'Right now its only part is false, so these guesses break the rule and the solver has to back up.'
            : 'Right now every part is false, so these guesses break the rule and the solver has to back up.';
    } else if (parts.length === 1) {
        verdict = 'This rule has only one part, so that part must be true in any schedule still worth finding.';
    } else {
        verdict = 'Every other part was already false, so the last one had to be true. SAT calls this unit propagation.';
    }
    return { parts, verdict };
}

// Describe the exact reason source from an engine trace payload.
export function describeReasonSource(reasonSource, geom) {
    if (!reasonSource) return 'Solver rule';
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;

    if (reasonSource.kind === 'learnedRule') {
        return `Learned Rule #${Number(reasonSource.ruleId) + 1}`;
    }
    if (reasonSource.kind === 'intervalLink') {
        const job = geom?.jobById?.get(reasonSource.interval);
        const name = job?.name || reasonSource.interval;
        const dur = job?.duration;
        return dur ? `${name} length (${dur} h)` : `${name} interval`;
    }
    if (reasonSource.kind === 'objectiveCutoff') {
        const t = formatClockOffset(reasonSource.cutoff, clockBase);
        return `Best-finish target (finish by ${t})`;
    }
    if (reasonSource.kind === 'constraint') {
        const meta = geom?.constraintMeta?.[reasonSource.constraintIndex];
        if (meta?.kind === 'noOverlap') {
            return `No overlap on ${meta.oven}`;
        }
        if (meta?.kind === 'precedence') {
            const a = geom?.jobById?.get(meta.before)?.name || meta.before;
            const b = geom?.jobById?.get(meta.after)?.name || meta.after;
            return `Order rule: ${a} before ${b}`;
        }
        if (meta?.kind === 'finishBound') {
            const name = geom?.jobById?.get(meta.jobId)?.name || meta.jobId;
            return `Day finish rule (${name})`;
        }
        return `${reasonSource.constraintKind || 'Constraint'} #${reasonSource.constraintIndex}`;
    }
    return String(reasonSource.kind || 'Rule');
}

function describeCpConstraint(payload, geom) {
    if (payload?.constraintIndex !== undefined) {
        const meta = geom?.constraintMeta?.[payload.constraintIndex];
        if (meta?.kind === 'noOverlap') return `No overlap on ${meta.oven}`;
        if (meta?.kind === 'precedence') {
            const a = geom?.jobById?.get(meta.before)?.name || meta.before;
            const b = geom?.jobById?.get(meta.after)?.name || meta.after;
            return `Order rule: ${a} before ${b}`;
        }
        if (meta?.kind === 'finishBound') {
            const name = geom?.jobById?.get(meta.jobId)?.name || meta.jobId;
            return `Day finish rule (${name})`;
        }
    }
    if (payload?.constraintKind === 'intervalLink' || payload?.constraintKind === 'Interval') {
        const vn = payload.variable || (Array.isArray(payload.pruned) && payload.pruned[0]?.[0]) || '';
        const info = parseScheduleVarName(vn, geom);
        if (info.jobName) {
            const dur = geom?.jobById?.get(info.jobId)?.duration;
            return dur ? `${info.jobName} length (${dur} h)` : `${info.jobName} interval`;
        }
        return 'Job length rule';
    }
    if (payload?.constraintKind === 'objectiveBound' || (typeof payload?.incumbentObjective === 'number' && payload?.variable === 'finish')) {
        const cutoff = typeof payload?.incumbentObjective === 'number' ? payload.incumbentObjective - 1 : null;
        return cutoff !== null
            ? `Best-finish target (by ${formatClockOffset(cutoff, geom?.clockBase)})`
            : 'Best-finish target';
    }
    return 'Schedule rule';
}

function formatHours(n) {
    return n === 1 ? '1 hour' : `${n} hours`;
}

// Describe one variable's bound or exact single value (only when domains proves size 1).
function describeFactState(lit, domains, geom, mode = 'forced') {
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;
    const info = parseScheduleVarName(lit.var, geom);
    const dom = domains?.get(lit.var);
    const single = dom && dom.size === 1 ? [...dom][0] : null;
    const t = formatClockOffset(single !== null ? single : lit.value, clockBase);
    const isGe = lit.op === 'ge';

    if (info.kind === 'finish') {
        if (single !== null) {
            return mode === 'forced' ? `the day must finish at ${t}` : `the day finishes at ${t}`;
        }
        if (mode === 'forced') {
            return isGe ? `the day cannot finish before ${t}` : `the day must finish by ${t}`;
        }
        return isGe ? `the day finishes at ${t} or later` : `the day finishes by ${t}`;
    }

    if (info.kind === 'start') {
        if (single !== null) {
            return mode === 'forced' ? `${info.jobName} must start at ${t}` : `${info.jobName} starts at ${t}`;
        }
        if (mode === 'forced') {
            return isGe ? `${info.jobName} cannot start before ${t}` : `${info.jobName} must start by ${t}`;
        }
        return isGe ? `${info.jobName} starts at ${t} or later` : `${info.jobName} starts by ${t}`;
    }

    if (info.kind === 'end') {
        if (single !== null) {
            return mode === 'forced' ? `${info.jobName} finishes at ${t}` : `${info.jobName} finishes at ${t}`;
        }
        if (mode === 'forced') {
            return isGe ? `${info.jobName} cannot finish before ${t}` : `${info.jobName} must be done by ${t}`;
        }
        return isGe ? `${info.jobName} finishes at ${t} or later` : `${info.jobName} is done by ${t}`;
    }

    return formatBoundLiteral(lit, geom, mode === 'forced' ? 'requirement' : 'condition');
}

// Combine antecedents on the same variable into compact, spoken phrases.
function formatGroupedAntecedents(lits, domains, geom) {
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;
    const byVar = new Map();
    const order = [];
    for (const lit of lits || []) {
        if (!byVar.has(lit.var)) {
            byVar.set(lit.var, { lo: null, hi: null });
            order.push(lit.var);
        }
        const b = byVar.get(lit.var);
        if (lit.op === 'ge') b.lo = b.lo === null ? lit.value : Math.max(b.lo, lit.value);
        if (lit.op === 'le') b.hi = b.hi === null ? lit.value : Math.min(b.hi, lit.value);
    }

    const phrases = [];
    for (const vn of order) {
        const { lo, hi } = byVar.get(vn);
        const info = parseScheduleVarName(vn, geom);
        const dom = domains?.get(vn);
        const single = dom && dom.size === 1 ? [...dom][0] : null;
        const subject = info.kind === 'finish' ? 'the day' : (info.jobName || vn);
        const verb = info.kind === 'start' ? 'starts' : 'finishes';

        if (single !== null || (lo !== null && hi !== null && lo === hi)) {
            const v = single !== null ? single : lo;
            phrases.push(`${subject} ${verb} at ${formatClockOffset(v, clockBase)}`);
        } else if (lo !== null && hi !== null) {
            phrases.push(`${subject} ${verb} between ${formatClockOffset(lo, clockBase)} and ${formatClockOffset(hi, clockBase)}`);
        } else if (lo !== null) {
            phrases.push(`${subject} ${verb} at ${formatClockOffset(lo, clockBase)} or later`);
        } else if (hi !== null) {
            phrases.push(info.kind === 'end'
                ? `${subject} is done by ${formatClockOffset(hi, clockBase)}`
                : `${subject} ${verb} by ${formatClockOffset(hi, clockBase)}`);
        }
    }
    return phrases;
}

function formatPrunedItems(prunedByVar, geom) {
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;
    const parts = [];
    let count = 0;
    for (const [vn, vals] of prunedByVar.entries()) {
        if (!vals || vals.length === 0) continue;
        const sorted = [...vals].sort((a, b) => a - b);
        count += sorted.length;
        const times = sorted.map((v) => formatClockOffset(v, clockBase));
        const info = parseScheduleVarName(vn, geom);
        if (info.kind === 'start') {
            parts.push(`${info.jobName} at ${formatList(times, 'or')}`);
        } else if (info.kind === 'end') {
            parts.push(`${info.jobName} ending at ${formatList(times, 'or')}`);
        } else if (info.kind === 'finish') {
            parts.push(`finishing the day at ${formatList(times, 'or')}`);
        } else {
            parts.push(`${vn} = ${formatList(sorted, 'or')}`);
        }
    }
    return { text: formatList(parts), count };
}

function buildLcgPropagateSentence(frame, geom, { isRuleReuse, activeRuleMode, ruleMeta }) {
    const p = frame.payload || {};
    const rs = p.reasonSource || null;
    const fact = p.fact || null;
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;
    const antPhrases = formatGroupedAntecedents(p.antecedents || [], frame.domainsBefore, geom);
    const antText = formatList(antPhrases);
    const forcedText = fact ? describeFactState(fact, frame.domains, geom, 'forced') : '';
    const prunedInfo = formatPrunedItems(frame.prunedByVar, geom);

    if (isRuleReuse) {
        const ruleNum = ruleMeta?.number ?? ((rs?.ruleId ?? 0) + 1);
        const lead = antText
            ? `Learned Rule #${ruleNum} fires again: since ${antText}, ${forcedText}.`
            : `Learned Rule #${ruleNum} fires again: ${forcedText}.`;
        if (prunedInfo.text) {
            const pron = prunedInfo.count === 1 ? 'it' : 'them';
            return `${lead} That rules out ${prunedInfo.text} without trying ${pron} again.`;
        }
        return lead;
    }

    if (activeRuleMode === 'asserting') {
        const ruleNum = ruleMeta?.number ?? ((rs?.ruleId ?? 0) + 1);
        return antText
            ? `New Learned Rule #${ruleNum} takes effect: because ${antText}, ${forcedText}.`
            : `New Learned Rule #${ruleNum} takes effect: ${forcedText}.`;
    }

    if (rs?.kind === 'intervalLink' && fact) {
        const job = geom?.jobById?.get(rs.interval);
        const name = job?.name || rs.interval;
        const dur = job?.duration ?? 1;
        const durWord = formatHours(dur);
        const info = parseScheduleVarName(fact.var, geom);
        const dom = frame.domains.get(fact.var);
        const single = dom && dom.size === 1 ? [...dom][0] : null;
        const t = formatClockOffset(single !== null ? single : fact.value, clockBase);

        if (info.kind === 'end') {
            const startOff = fact.value - dur;
            const startDom = frame.domainsBefore.get(`start_${job?.id || rs.interval}`);
            const startSingle = startDom && startDom.size === 1 ? [...startDom][0] : null;
            const startClock = formatClockOffset(startSingle !== null ? startSingle : startOff, clockBase);
            if (fact.op === 'le') {
                const startPhrase = startSingle !== null ? `starts at ${startClock}` : `starts by ${startClock}`;
                const endPhrase = single !== null ? `it finishes at ${t}` : `it is done by ${t}`;
                return `${name} takes ${durWord} and ${startPhrase}, so ${endPhrase}.`;
            }
            const startPhrase = startSingle !== null ? `starts at ${startClock}` : `starts at ${startClock} or later`;
            const endPhrase = single !== null ? `it finishes at ${t}` : `it cannot finish before ${t}`;
            return `${name} takes ${durWord} and ${startPhrase}, so ${endPhrase}.`;
        }
        if (info.kind === 'start') {
            const endOff = fact.value + dur;
            const endClock = formatClockOffset(endOff, clockBase);
            if (fact.op === 'le') {
                const startPhrase = single !== null ? `it must start at ${t}` : `it must start by ${t}`;
                return `${name} takes ${durWord} and must be done by ${endClock}, so ${startPhrase}.`;
            }
            const startPhrase = single !== null ? `it must start at ${t}` : `it cannot start before ${t}`;
            return `${name} takes ${durWord} and cannot finish before ${endClock}, so ${startPhrase}.`;
        }
    }

    if (rs?.kind === 'objectiveCutoff' && fact) {
        const incClock = p.incumbentObjective !== undefined && p.incumbentObjective !== null
            ? formatClockOffset(p.incumbentObjective, clockBase)
            : null;
        const targetClock = formatClockOffset(fact.value, clockBase);
        const dom = frame.domains.get('finish');
        const finishPhrase = dom && dom.size === 1
            ? `the day must finish at ${targetClock}`
            : `the day must finish by ${targetClock}`;
        return incClock
            ? `To beat the ${incClock} schedule, ${finishPhrase}.`
            : `Best-finish target: ${finishPhrase}.`;
    }

    if (rs?.kind === 'constraint' && fact) {
        const meta = geom?.constraintMeta?.[rs.constraintIndex];
        if (meta?.kind === 'finishBound') {
            const jobName = geom?.jobById?.get(meta.jobId)?.name || meta.jobId;
            if (fact.var === 'finish') {
                const endDom = frame.domainsBefore.get(`end_${meta.jobId}`);
                const t = formatClockOffset(fact.value, clockBase);
                const cause = endDom && endDom.size === 1
                    ? `${jobName} finishes at ${t}`
                    : `${jobName} cannot finish before ${t}`;
                return `${cause}, so ${forcedText}.`;
            }
            const t = formatClockOffset(fact.value, clockBase);
            const finDom = frame.domainsBefore.get('finish');
            const cause = finDom && finDom.size === 1
                ? `the day must finish at ${t}`
                : `the day must finish by ${t}`;
            return `Because ${cause}, ${forcedText}.`;
        }

        if (meta?.kind === 'precedence') {
            const beforeName = geom?.jobById?.get(meta.before)?.name || meta.before;
            const afterName = geom?.jobById?.get(meta.after)?.name || meta.after;
            return `${beforeName} must finish before ${afterName} starts, so ${forcedText}.`;
        }

        if (meta?.kind === 'noOverlap') {
            const afterMatch = /'([^']+)' \(duration \d+\) cannot run after '([^']+)'/.exec(frame.note || '');
            if (afterMatch) {
                const firstJob = geom?.jobById?.get(afterMatch[1])?.name || afterMatch[1];
                const secondJob = geom?.jobById?.get(afterMatch[2])?.name || afterMatch[2];
                const onlySelf = (p.antecedents || []).every((a) => a.var === fact.var);
                if (onlySelf && antText) {
                    return `On ${meta.oven}, ${antText}, so ${firstJob} cannot run after ${secondJob} and ${forcedText}.`;
                }
            }
            return antText
                ? `On ${meta.oven}, ${antText}, so ${forcedText} to avoid overlap.`
                : `On ${meta.oven}, ${forcedText} to avoid overlap.`;
        }
    }

    return antText
        ? `${describeReasonSource(rs, geom)}: because ${antText}, ${forcedText}.`
        : `${describeReasonSource(rs, geom)}: ${capitalizeSentence(forcedText)}.`;
}

// Describe what collided at an LCG conflict step directly from its antecedents / reasonClause.
function describeLcgCollision(frame, geom) {
    const p = frame.payload || {};
    const rs = p.reasonSource || null;
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;
    const rawAnts = Array.isArray(p.antecedents) && p.antecedents.length > 0
        ? p.antecedents
        : (p.reasonClause || []).map(negateBoundLiteral).filter(Boolean);

    if (rs?.kind === 'intervalLink') {
        const job = geom?.jobById?.get(rs.interval);
        const name = job?.name || rs.interval;
        const durWord = formatHours(job?.duration ?? 1);
        const startAnt = rawAnts.find((a) => a.var === `start_${rs.interval}`);
        const endAnt = rawAnts.find((a) => a.var === `end_${rs.interval}`);
        if (startAnt && endAnt) {
            if (startAnt.op === 'ge' && endAnt.op === 'le') {
                return `${name} cannot start before ${formatClockOffset(startAnt.value, clockBase)}, takes ${durWord}, and must be done by ${formatClockOffset(endAnt.value, clockBase)}.`;
            }
            if (startAnt.op === 'le' && endAnt.op === 'ge') {
                return `${name} must start by ${formatClockOffset(startAnt.value, clockBase)}, takes ${durWord}, and cannot finish before ${formatClockOffset(endAnt.value, clockBase)}.`;
            }
        }
        const phrases = formatGroupedAntecedents(rawAnts, frame.domainsBefore, geom);
        if (phrases.length > 0) {
            return `${capitalizeSentence(formatList(phrases))}, which does not fit ${name}'s ${durWord} length.`;
        }
        return `${name} (${durWord}) has no valid start and finish pair left.`;
    }

    if (rs?.kind === 'objectiveCutoff') {
        const cutClock = formatClockOffset(rs.cutoff, clockBase);
        const finAnt = rawAnts.find((a) => a.var === 'finish' && a.op === 'ge');
        if (finAnt) {
            return `The day cannot finish before ${formatClockOffset(finAnt.value, clockBase)}, which misses the ${cutClock} target.`;
        }
        return `No remaining schedule can finish by the ${cutClock} target.`;
    }

    if (rs?.kind === 'constraint') {
        const meta = geom?.constraintMeta?.[rs.constraintIndex];
        if (meta?.kind === 'noOverlap') {
            const phrases = formatGroupedAntecedents(rawAnts, frame.domainsBefore, geom);
            if (phrases.length >= 2) {
                return `${capitalizeSentence(formatList(phrases))}, so they overlap on ${meta.oven}.`;
            }
            if (phrases.length === 1) {
                return `${capitalizeSentence(phrases[0])}, leaving no non-overlapping slot on ${meta.oven}.`;
            }
            const jobNames = (meta.jobIds || []).map((id) => {
                const j = geom?.jobById?.get(id);
                return j ? `${j.name} (${formatHours(j.duration)})` : id;
            });
            return `${formatList(jobNames)} cannot all fit on ${meta.oven} without overlapping.`;
        }
        if (meta?.kind === 'precedence') {
            const a = geom?.jobById?.get(meta.before)?.name || meta.before;
            const b = geom?.jobById?.get(meta.after)?.name || meta.after;
            const phrases = formatGroupedAntecedents(rawAnts, frame.domainsBefore, geom);
            return phrases.length > 0
                ? `${capitalizeSentence(formatList(phrases))}, so ${a} cannot finish before ${b} starts.`
                : `${a} cannot finish before ${b} starts in the remaining window.`;
        }
        if (meta?.kind === 'finishBound') {
            const name = geom?.jobById?.get(meta.jobId)?.name || meta.jobId;
            const phrases = formatGroupedAntecedents(rawAnts, frame.domainsBefore, geom);
            return phrases.length > 0
                ? `${capitalizeSentence(formatList(phrases))}, so ${name} runs past the day finish.`
                : `${name} cannot finish before the day ends.`;
        }
    }

    const phrases = formatGroupedAntecedents(rawAnts, frame.domainsBefore, geom);
    return phrases.length > 0
        ? `${capitalizeSentence(formatList(phrases))}, which cannot all hold together.`
        : `${describeReasonSource(rs, geom)} hit a contradiction.`;
}

function buildCpPropagateSentence(frame, geom) {
    const p = frame.payload || {};
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;
    const prunedInfo = formatPrunedItems(frame.prunedByVar, geom);
    const singleVar = p.variable && frame.domains.get(p.variable)?.size === 1 ? p.variable : null;
    const singleVal = singleVar ? [...frame.domains.get(singleVar)][0] : null;

    const describeFixed = () => {
        if (!singleVar) return null;
        const info = parseScheduleVarName(singleVar, geom);
        const t = formatClockOffset(singleVal, clockBase);
        if (info.kind === 'start') return `${info.jobName} must start at ${t}`;
        if (info.kind === 'end') return `${info.jobName} finishes at ${t}`;
        if (info.kind === 'finish') return `the day must finish at ${t}`;
        return `${singleVar} = ${singleVal}`;
    };

    if (p.constraintIndex !== undefined) {
        const meta = geom?.constraintMeta?.[p.constraintIndex];
        if (meta?.kind === 'noOverlap') {
            const fixed = describeFixed();
            if (fixed && frame.prunedByVar.size === 1) {
                return `On ${meta.oven}, avoiding overlap means ${fixed} (rules out ${prunedInfo.text}).`;
            }
            return `On ${meta.oven}, avoiding overlap rules out ${prunedInfo.text || 'impossible times'}.`;
        }
        if (meta?.kind === 'precedence') {
            const a = geom?.jobById?.get(meta.before)?.name || meta.before;
            const b = geom?.jobById?.get(meta.after)?.name || meta.after;
            return `${a} must finish before ${b} starts, ruling out ${prunedInfo.text || 'impossible times'}.`;
        }
        if (meta?.kind === 'finishBound') {
            const name = geom?.jobById?.get(meta.jobId)?.name || meta.jobId;
            if (p.variable === 'finish') {
                return `The day cannot end before ${name} finishes, ruling out ${prunedInfo.text || 'earlier finishes'}.`;
            }
            return `To keep ${name} within the day finish, rule out ${prunedInfo.text || 'later end times'}.`;
        }
    }

    if (p.constraintKind === 'intervalLink' || p.constraintKind === 'Interval') {
        const vn = p.variable || [...frame.prunedByVar.keys()][0] || '';
        const info = parseScheduleVarName(vn, geom);
        const job = info.jobId ? geom?.jobById?.get(info.jobId) : null;
        if (job) {
            const fixed = describeFixed();
            if (fixed && frame.prunedByVar.size === 1) {
                return `${job.name} takes ${formatHours(job.duration)}, so ${fixed}.`;
            }
            return `${job.name} takes ${formatHours(job.duration)}, ruling out ${prunedInfo.text || 'impossible times'}.`;
        }
    }

    if (p.constraintKind === 'objectiveBound' || (typeof p.incumbentObjective === 'number' && p.variable === 'finish')) {
        const bestClock = formatClockOffset(p.incumbentObjective, clockBase);
        return `To beat the ${bestClock} schedule, rule out ${prunedInfo.text || `finishing at ${bestClock}`}.`;
    }

    return `${describeCpConstraint(p, geom)} rules out ${prunedInfo.text || 'impossible times'}.`;
}

function buildCpConflictSentence(frame, geom) {
    const p = frame.payload || {};
    const emptiedJobs = [];
    for (const [vn, dom] of frame.domains.entries()) {
        if (dom.size === 0) {
            const info = parseScheduleVarName(vn, geom);
            if (info.jobName && !emptiedJobs.includes(info.jobName)) emptiedJobs.push(info.jobName);
        }
    }

    if (p.constraintIndex !== undefined) {
        const meta = geom?.constraintMeta?.[p.constraintIndex];
        if (meta?.kind === 'noOverlap') {
            const who = emptiedJobs.length > 0 ? formatList(emptiedJobs) : 'A job';
            return `Dead end on ${meta.oven}: ${who} has no start time left that avoids overlapping the other jobs. Plain CP undoes the last guess without saving a rule.`;
        }
        if (meta?.kind === 'precedence') {
            const a = geom?.jobById?.get(meta.before)?.name || meta.before;
            const b = geom?.jobById?.get(meta.after)?.name || meta.after;
            return `Dead end: ${a} cannot finish before ${b} starts in the remaining window. Plain CP undoes the last guess without saving a rule.`;
        }
    }

    if (p.constraintKind === 'intervalLink' || p.constraintKind === 'Interval' || emptiedJobs.length > 0) {
        const who = emptiedJobs[0];
        const job = geom.jobs.find((j) => j.name === who);
        if (job) {
            return `Dead end: ${job.name} has no slot left that fits its ${job.duration}-hour length. Plain CP undoes the last guess without saving a rule.`;
        }
    }

    return `Dead end on ${describeCpConstraint(p, geom)}. Plain CP undoes the last guess without saving a rule.`;
}

function formatPrunedSummary(prunedByVar, geom) {
    const clockBase = geom?.clockBase ?? CPSAT_CLOCK_BASE;
    const parts = [];
    for (const [vn, vals] of prunedByVar.entries()) {
        if (!vals || vals.length === 0) continue;
        const sorted = [...vals].sort((a, b) => a - b);
        const times = sorted.map((v) => formatClockOffset(v, clockBase));
        const info = parseScheduleVarName(vn, geom);
        if (info.kind === 'start') {
            parts.push(`${info.jobName} start at ${formatList(times, 'or')}`);
        } else if (info.kind === 'end') {
            parts.push(`${info.jobName} end at ${formatList(times, 'or')}`);
        } else if (info.kind === 'finish') {
            parts.push(`day finish at ${formatList(times, 'or')}`);
        } else {
            parts.push(`${vn} = ${formatList(sorted, 'or')}`);
        }
    }
    return formatList(parts);
}

function summarizeDomains(domains, geom) {
    let placedCount = 0;
    for (const job of geom.jobs) {
        const dom = domains.get(`start_${job.id}`);
        if (dom && dom.size === 1) placedCount += 1;
    }
    const finDom = domains.get('finish');
    const finVals = finDom ? [...finDom].sort((a, b) => a - b) : [];
    return {
        placedCount,
        finishMin: finVals.length > 0 ? finVals[0] : null,
        finishMax: finVals.length > 0 ? finVals[finVals.length - 1] : null
    };
}

// Independently replay a raw LCG trace into exact domain snapshots per step.
export function replayLcgScheduleTrace(model, rawSteps) {
    const initDomains = buildInitialDomains(model);
    const levelSnaps = new Map();
    levelSnaps.set(0, cloneDomainMap(initDomains));

    let cur = cloneDomainMap(initDomains);
    let curLevel = 0;
    const frames = [];
    const exactnessIssues = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const lvl = typeof p.decisionLevel === 'number' ? p.decisionLevel : curLevel;
        const domainsBefore = cloneDomainMap(cur);
        const prunedByVar = new Map();
        let restoredVars = [];

        if (s.kind === 'decide') {
            levelSnaps.set(lvl - 1, cloneDomainMap(cur));
            const entries = extractPrunedEntries(p);
            for (const [vn, vals] of entries.entries()) {
                const dom = cur.get(vn);
                if (!dom) continue;
                const removed = [];
                for (const v of vals) {
                    if (dom.delete(v)) removed.push(v);
                }
                if (removed.length > 0) prunedByVar.set(vn, removed);
            }
            curLevel = lvl;
            levelSnaps.set(lvl, cloneDomainMap(cur));
        } else if (s.kind === 'propagate') {
            const entries = extractPrunedEntries(p);
            for (const [vn, vals] of entries.entries()) {
                const dom = cur.get(vn);
                if (!dom) continue;
                const removed = [];
                for (const v of vals) {
                    if (dom.delete(v)) removed.push(v);
                }
                if (removed.length > 0) prunedByVar.set(vn, removed);
            }
            curLevel = lvl;
            levelSnaps.set(lvl, cloneDomainMap(cur));
        } else if (s.kind === 'backjump') {
            const target = p.backjumpLevel ?? lvl;
            const restored = cloneDomainMap(levelSnaps.get(target) || initDomains);
            for (const [vn, rDom] of restored.entries()) {
                const prevDom = cur.get(vn);
                if (rDom.size > (prevDom?.size ?? 0)) restoredVars.push(vn);
            }
            cur = restored;
            curLevel = target;
            for (const k of [...levelSnaps.keys()]) {
                if (k > target) levelSnaps.delete(k);
            }
        } else if (s.kind === 'conflict') {
            const entries = extractPrunedEntries(p);
            for (const [vn, vals] of entries.entries()) {
                const dom = cur.get(vn);
                if (!dom) continue;
                const removed = [];
                for (const v of vals) {
                    if (dom.delete(v)) removed.push(v);
                }
                if (removed.length > 0) prunedByVar.set(vn, removed);
            }
        }

        const domains = cloneDomainMap(cur);
        if (p.domainSizes) {
            for (const [vn, expected] of Object.entries(p.domainSizes)) {
                const actual = domains.get(vn)?.size;
                if (actual !== expected) {
                    exactnessIssues.push({ rawIndex: i, kind: s.kind, varName: vn, expected, actual });
                }
            }
        }

        frames.push({
            rawIndex: i,
            kind: s.kind,
            note: s.note || '',
            decisionLevel: curLevel,
            payload: p,
            domainsBefore,
            domains,
            prunedByVar,
            restoredVars
        });
    }

    return { initDomains, frames, exactnessIssues };
}

// Independently replay a raw Plain CP trace into exact domain snapshots per step.
export function replayCpScheduleTrace(model, rawSteps) {
    const initDomains = buildInitialDomains(model);
    const stack = [{ depth: 0, domains: cloneDomainMap(initDomains), branchVar: null, branchVal: null }];
    let cur = cloneDomainMap(initDomains);
    let curDepth = 0;
    const frames = [];
    const exactnessIssues = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const depth = typeof p.depth === 'number' ? p.depth : curDepth;
        const domainsBefore = cloneDomainMap(cur);
        const prunedByVar = new Map();
        let undoInfo = null;

        if (s.kind === 'branch') {
            let poppedCount = 0;
            if (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                while (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                    stack.pop();
                    poppedCount += 1;
                }
                const restored = stack[stack.length - 1].domains;
                const restoredVars = [];
                for (const [vn, rDom] of restored.entries()) {
                    const prevDom = domainsBefore.get(vn);
                    if (rDom.size > (prevDom?.size ?? 0)) restoredVars.push(vn);
                }
                undoInfo = { targetDepth: depth, poppedCount, restoredVars };
            }
            const base = cloneDomainMap(stack[stack.length - 1].domains);
            if (p.variable !== undefined && p.value !== undefined) {
                const oldDom = base.get(p.variable);
                if (oldDom) {
                    const removed = [...oldDom].filter((v) => v !== p.value);
                    if (removed.length > 0) prunedByVar.set(p.variable, removed);
                }
                base.set(p.variable, new Set([p.value]));
            }
            cur = base;
            curDepth = depth + 1;
            stack.push({ depth: curDepth, domains: cloneDomainMap(cur), branchVar: p.variable, branchVal: p.value });
        } else if (s.kind === 'propagate') {
            const entries = extractPrunedEntries(p);
            for (const [vn, vals] of entries.entries()) {
                const dom = cur.get(vn);
                if (!dom) continue;
                const removed = [];
                for (const v of vals) {
                    if (dom.delete(v)) removed.push(v);
                }
                if (removed.length > 0) prunedByVar.set(vn, removed);
            }
            stack[stack.length - 1].domains = cloneDomainMap(cur);
        } else if (s.kind === 'conflict') {
            const entries = extractPrunedEntries(p);
            for (const [vn, vals] of entries.entries()) {
                const dom = cur.get(vn);
                if (!dom) continue;
                const removed = [];
                for (const v of vals) {
                    if (dom.delete(v)) removed.push(v);
                }
                if (removed.length > 0) prunedByVar.set(vn, removed);
            }
        }

        const domains = cloneDomainMap(cur);
        if (p.domainSizes) {
            for (const [vn, expected] of Object.entries(p.domainSizes)) {
                const actual = domains.get(vn)?.size;
                if (actual !== expected) {
                    exactnessIssues.push({ rawIndex: i, kind: s.kind, varName: vn, expected, actual });
                }
            }
        }

        frames.push({
            rawIndex: i,
            kind: s.kind,
            note: s.note || '',
            depth: curDepth,
            branchDepth: depth,
            payload: p,
            domainsBefore,
            domains,
            prunedByVar,
            undoInfo
        });
    }

    return { initDomains, frames, exactnessIssues };
}

function buildSolutionDomains(model, assignment) {
    const out = new Map();
    for (const v of model?.variables || []) {
        if (assignment && assignment[v.name] !== undefined) {
            out.set(v.name, new Set([assignment[v.name]]));
        } else {
            const s = new Set();
            for (let d = v.min; d <= v.max; d++) s.add(d);
            out.set(v.name, s);
        }
    }
    return out;
}

// Build the full step-by-step teaching lesson for the CP-SAT learning solver (LCG).
export function buildCpSatLcgLesson(model, result, geom) {
    const rawSteps = result?.trace?.steps || [];
    const { initDomains, frames, exactnessIssues } = replayLcgScheduleTrace(model, rawSteps);
    const clockBase = geom.clockBase ?? CPSAT_CLOCK_BASE;
    const steps = [];
    const rawToLessonIndex = new Map();

    // Pre-index learned rules and track when each rule is learned, asserted, and reused.
    const rulesById = new Map();
    for (const r of result?.learnedRules || []) {
        rulesById.set(r.id, {
            id: r.id,
            number: r.id + 1,
            clause: r.clause,
            sentence: formatLearnedRuleSentence(r.clause, geom),
            symbols: formatClauseSymbols(r.clause, geom),
            learnedAtConflict: r.learnedAtConflict,
            backjumpLevel: r.backjumpLevel,
            totalReuses: r.firings ?? 0
        });
    }

    const learnedOrder = [];
    const ruleAsserted = new Set();
    const ruleReuseCountSoFar = new Map();
    const ruleLearnedLessonIdx = new Map();
    const ruleFirstReuseLessonIdx = new Map();

    const snapshotRules = () => learnedOrder.map((rid) => {
        const meta = rulesById.get(rid);
        return {
            ...meta,
            reusesSoFar: ruleReuseCountSoFar.get(rid) || 0
        };
    });

    const startSummary = summarizeDomains(initDomains, geom);
    steps.push({
        kind: 'start',
        solverKind: 'lcg',
        rawIndex: null,
        rawRange: [-1, -1],
        decisionLevel: 0,
        domains: cloneDomainMap(initDomains),
        prunedByVar: new Map(),
        restoredVars: [],
        learnedRules: [],
        activeRuleId: null,
        activeRuleMode: null,
        isRuleReuse: false,
        reasonLabel: 'Initial schedule windows',
        reasonDetail: '',
        resolutionTrace: null,
        incumbentObjective: null,
        objectiveCutoff: null,
        sentence: `Start with ${geom.jobs.length} ${geom.jobs.length === 1 ? 'job' : 'jobs'} across ${geom.ovens.length} ${geom.ovens.length === 1 ? 'oven' : 'ovens'} (${formatClockOffset(geom.horizonMin, clockBase)} to ${formatClockOffset(geom.horizonMax, clockBase)}). Step forward to watch rules remove start times, trace dead ends into new rules, and reuse them later.`,
        ...startSummary
    });

    for (const frame of frames) {
        const p = frame.payload || {};
        const lessonIdx = steps.length;
        rawToLessonIndex.set(frame.rawIndex, lessonIdx);
        const domSummary = summarizeDomains(frame.domains, geom);
        const incObj = p.incumbentObjective ?? null;
        const objCut = p.objectiveCutoff ?? null;

        if (frame.kind === 'propagate') {
            const rs = p.reasonSource || null;
            const antPhrases = formatGroupedAntecedents(p.antecedents || [], frame.domainsBefore, geom);
            const reasonLabel = describeReasonSource(rs, geom);

            let activeRuleId = null;
            let activeRuleMode = null;
            let isRuleReuse = false;
            let stepKind = 'narrow';

            if (rs?.kind === 'learnedRule') {
                const rid = rs.ruleId;
                activeRuleId = rid;
                if (!ruleAsserted.has(rid)) {
                    ruleAsserted.add(rid);
                    activeRuleMode = 'asserting';
                    stepKind = 'forced';
                } else {
                    isRuleReuse = true;
                    activeRuleMode = 'reused';
                    stepKind = 'rule_reuse';
                    ruleReuseCountSoFar.set(rid, (ruleReuseCountSoFar.get(rid) || 0) + 1);
                    if (!ruleFirstReuseLessonIdx.has(rid)) {
                        ruleFirstReuseLessonIdx.set(rid, lessonIdx);
                    }
                }
            } else if (p.fact && frame.domains.get(p.fact.var)?.size === 1) {
                stepKind = 'forced';
            }

            const ruleMeta = activeRuleId !== null ? rulesById.get(activeRuleId) : null;
            const sentence = buildLcgPropagateSentence(frame, geom, { isRuleReuse, activeRuleMode, ruleMeta });

            steps.push({
                kind: stepKind,
                solverKind: 'lcg',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.decisionLevel,
                domains: frame.domains,
                prunedByVar: frame.prunedByVar,
                restoredVars: [],
                fact: p.fact || null,
                antecedents: p.antecedents || [],
                reasonSource: rs,
                reasonLabel,
                reasonDetail: antPhrases.length > 0 ? `Because ${formatList(antPhrases)}` : 'From initial job windows',
                learnedRules: snapshotRules(),
                activeRuleId,
                activeRuleMode,
                isRuleReuse,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: objCut,
                sentence,
                ...domSummary
            });
        } else if (frame.kind === 'decide') {
            const factPhrase = p.fact ? describeFactState(p.fact, frame.domains, geom, 'condition') : frame.note;
            const prunedInfo = formatPrunedItems(frame.prunedByVar, geom);
            steps.push({
                kind: 'guess',
                solverKind: 'lcg',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.decisionLevel,
                domains: frame.domains,
                prunedByVar: frame.prunedByVar,
                restoredVars: [],
                fact: p.fact || null,
                antecedents: [],
                reasonSource: null,
                reasonLabel: `Guess at level ${frame.decisionLevel}`,
                reasonDetail: prunedInfo.text ? `Sets aside ${prunedInfo.text}` : '',
                learnedRules: snapshotRules(),
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: objCut,
                sentence: `Guess (level ${frame.decisionLevel}): ${factPhrase}.`,
                ...domSummary
            });
        } else if (frame.kind === 'conflict') {
            const rs = p.reasonSource || null;
            const reasonLabel = describeReasonSource(rs, geom);
            const collisionSummary = describeLcgCollision(frame, geom);
            const hasLearned = typeof p.learnedRuleId === 'number' && Array.isArray(p.learnedClause);

            let activeRuleId = null;
            let activeRuleMode = null;
            let resolutionTrace = null;
            let sentence = '';

            if (hasLearned) {
                const rid = p.learnedRuleId;
                if (!rulesById.has(rid)) {
                    rulesById.set(rid, {
                        id: rid,
                        number: rid + 1,
                        clause: p.learnedClause,
                        sentence: formatLearnedRuleSentence(p.learnedClause, geom),
                        symbols: formatClauseSymbols(p.learnedClause, geom),
                        learnedAtConflict: learnedOrder.length + 1,
                        backjumpLevel: p.backjumpLevel ?? 0,
                        totalReuses: 0
                    });
                }
                if (!learnedOrder.includes(rid)) {
                    learnedOrder.push(rid);
                    ruleLearnedLessonIdx.set(rid, lessonIdx);
                }
                activeRuleId = rid;
                activeRuleMode = 'learned';
                const ruleMeta = rulesById.get(rid);
                const skipped = Math.max(0, (p.decisionLevel ?? 0) - (p.backjumpLevel ?? 0) - 1);

                resolutionTrace = {
                    conflictSource: reasonLabel,
                    collisionSummary,
                    conflictClauseSentence: formatLearnedRuleSentence(p.reasonClause || [], geom),
                    conflictClauseSymbols: formatClauseSymbols(p.reasonClause || [], geom),
                    steps: (p.resolutionSteps || []).map((rsStep, idx) => ({
                        stepNum: idx + 1,
                        pivotText: formatBoundLiteral(rsStep.trailFact || rsStep.pivot, geom, 'condition'),
                        sourceLabel: describeReasonSource(rsStep.reasonSource, geom),
                        resolventSymbols: formatClauseSymbols(rsStep.resolvent || [], geom),
                        resolventSentence: formatLearnedRuleSentence(rsStep.resolvent || [], geom)
                    })),
                    learnedRuleId: rid,
                    learnedRuleNumber: ruleMeta.number,
                    learnedSentence: ruleMeta.sentence,
                    learnedSymbols: ruleMeta.symbols,
                    fromLevel: p.decisionLevel ?? 0,
                    backjumpLevel: p.backjumpLevel ?? 0,
                    levelsSkipped: skipped
                };

                sentence = `Dead end: ${collisionSummary} Tracing back yields Learned Rule #${ruleMeta.number}: "${ruleMeta.sentence}"`;
            } else if (frame.decisionLevel === 0 && incObj !== null) {
                const cutClock = formatClockOffset(objCut ?? (incObj - 1), clockBase);
                const bestClock = formatClockOffset(incObj, clockBase);
                sentence = `Dead end: ${collisionSummary} No schedule can finish by ${cutClock}, proving ${bestClock} is the earliest possible finish.`;
            } else if (frame.decisionLevel === 0) {
                sentence = `Dead end: ${collisionSummary} No valid schedule exists for these jobs.`;
            } else {
                sentence = `Dead end at level ${frame.decisionLevel}: ${collisionSummary}`;
            }

            steps.push({
                kind: 'conflict',
                solverKind: 'lcg',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.decisionLevel,
                domains: frame.domains,
                prunedByVar: frame.prunedByVar,
                restoredVars: [],
                fact: null,
                antecedents: p.antecedents || [],
                reasonSource: rs,
                reasonLabel,
                reasonDetail: hasLearned
                    ? `Learned Rule #${activeRuleId + 1}; jump back to level ${p.backjumpLevel ?? 0}`
                    : 'No earlier guess to undo',
                learnedRules: snapshotRules(),
                activeRuleId,
                activeRuleMode,
                isRuleReuse: false,
                resolutionTrace,
                incumbentObjective: incObj,
                objectiveCutoff: objCut,
                sentence,
                ...domSummary
            });
        } else if (frame.kind === 'backjump') {
            const fromLvl = p.fromLevel ?? frame.decisionLevel;
            const toLvl = p.backjumpLevel ?? frame.decisionLevel;
            const skipped = Math.max(0, fromLvl - toLvl - 1);
            const skipText = skipped > 0
                ? ` (skipping ${skipped} intermediate ${skipped === 1 ? 'level' : 'levels'})`
                : '';
            const purpose = objCut !== null && toLvl === 0 && frame.note.includes('cutoff')
                ? ` to search for a finish by ${formatClockOffset(objCut, clockBase)}`
                : '';
            steps.push({
                kind: 'backjump',
                solverKind: 'lcg',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: toLvl,
                domains: frame.domains,
                prunedByVar: new Map(),
                restoredVars: frame.restoredVars,
                fact: null,
                antecedents: [],
                reasonSource: null,
                reasonLabel: skipped > 0 ? `Jump back (${skipped} skipped)` : 'Jump back',
                reasonDetail: `Level ${fromLvl} -> level ${toLvl}`,
                learnedRules: snapshotRules(),
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                backjumpInfo: { fromLevel: fromLvl, toLevel: toLvl, skipped },
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: objCut,
                sentence: `Jump back from level ${fromLvl} to level ${toLvl}${skipText}${purpose}.`,
                ...domSummary
            });
        } else if (frame.kind === 'incumbent') {
            const bestClock = formatClockOffset(incObj, clockBase);
            const cutClock = formatClockOffset(objCut, clockBase);
            steps.push({
                kind: 'incumbent',
                solverKind: 'lcg',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.decisionLevel,
                domains: frame.domains,
                prunedByVar: new Map(),
                restoredVars: [],
                fact: null,
                antecedents: [],
                reasonSource: null,
                reasonLabel: `Best finish so far: ${bestClock}`,
                reasonDetail: `Next target: finish by ${cutClock}`,
                learnedRules: snapshotRules(),
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: objCut,
                sentence: `Found a complete schedule finishing at ${bestClock}. Now tighten the target to ${cutClock} or earlier to see if a faster schedule exists.`,
                ...domSummary
            });
        } else if (frame.kind === 'solution') {
            steps.push({
                kind: 'solution',
                solverKind: 'lcg',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.decisionLevel,
                domains: frame.domains,
                prunedByVar: new Map(),
                restoredVars: [],
                fact: null,
                antecedents: [],
                reasonSource: null,
                reasonLabel: 'Schedule found',
                reasonDetail: 'All jobs placed',
                learnedRules: snapshotRules(),
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: objCut,
                sentence: 'Found a valid schedule with all jobs placed.',
                ...domSummary
            });
        }
    }

    const lastRecorded = steps[steps.length - 1];
    const isTruncated = Boolean(result?.trace?.truncated);

    if (isTruncated) {
        const rec = result.trace.recordedSteps ?? rawSteps.length;
        const tot = result.trace.totalSteps ?? rec;
        const bud = result.trace.budget ?? rec;
        steps.push({
            kind: 'truncated',
            solverKind: 'lcg',
            rawIndex: null,
            rawRange: [-1, -1],
            decisionLevel: lastRecorded.decisionLevel,
            domains: cloneDomainMap(lastRecorded.domains),
            prunedByVar: new Map(),
            restoredVars: [],
            reasonLabel: 'Trace cut off',
            reasonDetail: `Recorded ${rec} of ${tot} engine steps (budget ${bud})`,
            learnedRules: snapshotRules(),
            activeRuleId: null,
            activeRuleMode: null,
            isRuleReuse: false,
            resolutionTrace: null,
            incumbentObjective: lastRecorded.incumbentObjective,
            objectiveCutoff: lastRecorded.objectiveCutoff,
            isTruncatedEnd: true,
            sentence: `Trace cut off at step ${rec} of ${tot} (trace budget ${bud}). The timeline stops at step ${rec} and does not jump ahead to the final schedule.`,
            ...summarizeDomains(lastRecorded.domains, geom)
        });
    } else if (result?.status === 'INFEASIBLE') {
        steps.push({
            kind: 'infeasible',
            solverKind: 'lcg',
            rawIndex: null,
            rawRange: [-1, -1],
            decisionLevel: 0,
            domains: cloneDomainMap(lastRecorded.domains),
            prunedByVar: new Map(),
            restoredVars: [],
            reasonLabel: 'No valid schedule',
            reasonDetail: 'Proved infeasible',
            learnedRules: snapshotRules(),
            activeRuleId: null,
            activeRuleMode: null,
            isRuleReuse: false,
            resolutionTrace: null,
            incumbentObjective: null,
            objectiveCutoff: null,
            isInfeasible: true,
            sentence: 'Proved no schedule can fit all jobs within these ovens, windows, and order rules.',
            ...summarizeDomains(lastRecorded.domains, geom)
        });
    } else if (result?.status === 'UNKNOWN') {
        steps.push({
            kind: 'truncated',
            solverKind: 'lcg',
            rawIndex: null,
            rawRange: [-1, -1],
            decisionLevel: lastRecorded.decisionLevel,
            domains: cloneDomainMap(lastRecorded.domains),
            prunedByVar: new Map(),
            restoredVars: [],
            reasonLabel: 'Search limit reached',
            reasonDetail: 'Solver stopped before proving optimality',
            learnedRules: snapshotRules(),
            activeRuleId: null,
            activeRuleMode: null,
            isRuleReuse: false,
            resolutionTrace: null,
            incumbentObjective: lastRecorded.incumbentObjective,
            objectiveCutoff: lastRecorded.objectiveCutoff,
            sentence: 'Reached the teaching solver conflict limit before finishing the search.',
            ...summarizeDomains(lastRecorded.domains, geom)
        });
    } else if ((result?.status === 'OPTIMAL' || result?.status === 'FEASIBLE') && result?.solution?.assignment) {
        const lastIsSol = lastRecorded.kind === 'solution';
        if (!lastIsSol) {
            const solDomains = buildSolutionDomains(model, result.solution.assignment);
            const bestObj = result.solution.objective;
            const finText = bestObj !== null && bestObj !== undefined
                ? ` finishing at ${formatClockOffset(bestObj, clockBase)}`
                : '';
            const reuseCount = result.stats?.learnedRuleReuses ?? 0;
            const learnedCount = result.stats?.learnedRules ?? 0;
            const reuseSummary = reuseCount > 0
                ? ` Learned ${learnedCount} ${learnedCount === 1 ? 'rule' : 'rules'} and used ${reuseCount === 1 ? (learnedCount === 1 ? 'it again once' : 'one again once') : `learned rules again ${reuseCount} times`}.`
                : (learnedCount > 0
                    ? ` Learned ${learnedCount} ${learnedCount === 1 ? 'rule' : 'rules'}, with no later reuse.`
                    : ' No rules were learned.');
            steps.push({
                kind: 'solution',
                solverKind: 'lcg',
                rawIndex: null,
                rawRange: [-1, -1],
                decisionLevel: 0,
                domains: solDomains,
                prunedByVar: new Map(),
                restoredVars: [],
                reasonLabel: result.status === 'OPTIMAL' ? 'Optimal schedule proved' : 'Valid schedule found',
                reasonDetail: bestObj !== undefined && bestObj !== null ? `Earliest finish: ${formatClockOffset(bestObj, clockBase)}` : '',
                learnedRules: snapshotRules(),
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: bestObj ?? null,
                objectiveCutoff: null,
                isSolutionSummary: true,
                sentence: `${result.status === 'OPTIMAL' ? 'Proved earliest schedule' : 'Found valid schedule'}${finText}.${reuseSummary}`,
                ...summarizeDomains(solDomains, geom)
            });
        }
    }

    const timeline = createLessonTimeline({
        steps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result?.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'cpsat';
    timeline.solverKind = 'lcg';
    timeline.geom = geom;
    timeline.ruleLearnedLessonIdx = ruleLearnedLessonIdx;
    timeline.ruleFirstReuseLessonIdx = ruleFirstReuseLessonIdx;
    return timeline;
}

// Build the matching step-by-step teaching lesson for Plain CP on the same schedule.
export function buildCpSatPlainCpLesson(model, result, geom) {
    const rawSteps = result?.trace?.steps || [];
    const { initDomains, frames, exactnessIssues } = replayCpScheduleTrace(model, rawSteps);
    const clockBase = geom.clockBase ?? CPSAT_CLOCK_BASE;
    const steps = [];
    const rawToLessonIndex = new Map();

    const startSummary = summarizeDomains(initDomains, geom);
    steps.push({
        kind: 'start',
        solverKind: 'cp',
        rawIndex: null,
        rawRange: [-1, -1],
        decisionLevel: 0,
        domains: cloneDomainMap(initDomains),
        prunedByVar: new Map(),
        restoredVars: [],
        learnedRules: [],
        activeRuleId: null,
        activeRuleMode: null,
        isRuleReuse: false,
        reasonLabel: 'Plain CP (guess & undo)',
        reasonDetail: 'No rules are learned from dead ends',
        resolutionTrace: null,
        incumbentObjective: null,
        objectiveCutoff: null,
        sentence: `Plain CP starts with the same ${geom.jobs.length} ${geom.jobs.length === 1 ? 'job' : 'jobs'}. When it hits a dead end, it undoes the last guess and tries the next value without remembering why the dead end happened.`,
        ...startSummary
    });

    for (const frame of frames) {
        const p = frame.payload || {};
        const lessonIdx = steps.length;
        rawToLessonIndex.set(frame.rawIndex, lessonIdx);
        const domSummary = summarizeDomains(frame.domains, geom);
        const incObj = p.incumbentObjective ?? null;

        if (frame.kind === 'propagate') {
            const reasonLabel = describeCpConstraint(p, geom);
            const prunedInfo = formatPrunedItems(frame.prunedByVar, geom);
            const forced = p.variable && frame.domains.get(p.variable)?.size === 1;
            steps.push({
                kind: forced ? 'forced' : 'narrow',
                solverKind: 'cp',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.depth,
                domains: frame.domains,
                prunedByVar: frame.prunedByVar,
                restoredVars: [],
                reasonLabel,
                reasonDetail: prunedInfo.text ? `Rules out ${prunedInfo.text}` : '',
                learnedRules: [],
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: incObj !== null ? incObj - 1 : null,
                sentence: buildCpPropagateSentence(frame, geom),
                ...domSummary
            });
        } else if (frame.kind === 'branch') {
            const info = parseScheduleVarName(p.variable || '', geom);
            const t = formatClockOffset(p.value, clockBase);
            const guessText = info.kind === 'start'
                ? `${info.jobName} starts at ${t}`
                : (info.kind === 'finish' ? `the day finishes at ${t}` : `${p.variable} = ${p.value}`);
            const tryText = info.kind === 'start'
                ? `${info.jobName} at ${t}`
                : (info.kind === 'finish' ? `finishing the day at ${t}` : `${p.variable} = ${p.value}`);
            const sentence = frame.undoInfo
                ? `Undo to depth ${frame.undoInfo.targetDepth} and try ${tryText}.`
                : `Guess (depth ${frame.depth}): ${guessText}.`;
            steps.push({
                kind: frame.undoInfo ? 'backtrack' : 'guess',
                solverKind: 'cp',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.depth,
                domains: frame.domains,
                prunedByVar: frame.prunedByVar,
                restoredVars: frame.undoInfo?.restoredVars || [],
                reasonLabel: frame.undoInfo ? `Undo & try next (depth ${frame.depth})` : `Guess at depth ${frame.depth}`,
                reasonDetail: frame.undoInfo ? 'Chronological backtrack (no rule learned)' : '',
                learnedRules: [],
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: incObj !== null ? incObj - 1 : null,
                sentence,
                ...domSummary
            });
        } else if (frame.kind === 'conflict') {
            const reasonLabel = describeCpConstraint(p, geom);
            steps.push({
                kind: 'conflict',
                solverKind: 'cp',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.depth,
                domains: frame.domains,
                prunedByVar: frame.prunedByVar,
                restoredVars: [],
                reasonLabel,
                reasonDetail: 'Dead end (plain CP does not learn a rule)',
                learnedRules: [],
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: incObj !== null ? incObj - 1 : null,
                sentence: buildCpConflictSentence(frame, geom),
                ...domSummary
            });
        } else if (frame.kind === 'incumbent') {
            const bestClock = formatClockOffset(incObj, clockBase);
            steps.push({
                kind: 'incumbent',
                solverKind: 'cp',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.depth,
                domains: frame.domains,
                prunedByVar: new Map(),
                restoredVars: [],
                reasonLabel: `Best finish so far: ${bestClock}`,
                reasonDetail: `Must beat ${bestClock} from here on`,
                learnedRules: [],
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: incObj !== null ? incObj - 1 : null,
                sentence: `Found a complete schedule finishing at ${bestClock}. Plain CP keeps searching to prove nothing finishes earlier.`,
                ...domSummary
            });
        } else if (frame.kind === 'prune') {
            const bestClock = incObj !== null ? formatClockOffset(incObj, clockBase) : '';
            steps.push({
                kind: 'prune',
                solverKind: 'cp',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.depth,
                domains: frame.domains,
                prunedByVar: new Map(),
                restoredVars: [],
                reasonLabel: 'Finish-bound cut',
                reasonDetail: bestClock ? `Cannot beat ${bestClock}` : 'Cannot beat best finish',
                learnedRules: [],
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: incObj !== null ? incObj - 1 : null,
                sentence: `Cut this branch: it cannot finish earlier than ${bestClock || 'the current best'}.`,
                ...domSummary
            });
        } else if (frame.kind === 'solution') {
            steps.push({
                kind: 'solution',
                solverKind: 'cp',
                rawIndex: frame.rawIndex,
                rawRange: [frame.rawIndex, frame.rawIndex],
                decisionLevel: frame.depth,
                domains: frame.domains,
                prunedByVar: new Map(),
                restoredVars: [],
                reasonLabel: 'Schedule found',
                reasonDetail: 'All jobs placed',
                learnedRules: [],
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: incObj,
                objectiveCutoff: null,
                sentence: 'Found a valid schedule with all jobs placed.',
                ...domSummary
            });
        }
    }

    const lastRecorded = steps[steps.length - 1];
    const isTruncated = Boolean(result?.trace?.truncated);

    if (isTruncated) {
        const rec = result.trace.recordedSteps ?? rawSteps.length;
        const tot = result.trace.totalSteps ?? rec;
        const bud = result.trace.budget ?? rec;
        steps.push({
            kind: 'truncated',
            solverKind: 'cp',
            rawIndex: null,
            rawRange: [-1, -1],
            decisionLevel: lastRecorded.decisionLevel,
            domains: cloneDomainMap(lastRecorded.domains),
            prunedByVar: new Map(),
            restoredVars: [],
            reasonLabel: 'Trace cut off',
            reasonDetail: `Recorded ${rec} of ${tot} engine steps (budget ${bud})`,
            learnedRules: [],
            activeRuleId: null,
            activeRuleMode: null,
            isRuleReuse: false,
            resolutionTrace: null,
            incumbentObjective: lastRecorded.incumbentObjective,
            objectiveCutoff: lastRecorded.objectiveCutoff,
            isTruncatedEnd: true,
            sentence: `Trace cut off at step ${rec} of ${tot} (trace budget ${bud}). The timeline stops at step ${rec} and does not jump ahead to the final schedule.`,
            ...summarizeDomains(lastRecorded.domains, geom)
        });
    } else if (result?.status === 'INFEASIBLE') {
        steps.push({
            kind: 'infeasible',
            solverKind: 'cp',
            rawIndex: null,
            rawRange: [-1, -1],
            decisionLevel: 0,
            domains: cloneDomainMap(lastRecorded.domains),
            prunedByVar: new Map(),
            restoredVars: [],
            reasonLabel: 'No valid schedule',
            reasonDetail: 'Proved infeasible',
            learnedRules: [],
            activeRuleId: null,
            activeRuleMode: null,
            isRuleReuse: false,
            resolutionTrace: null,
            incumbentObjective: null,
            objectiveCutoff: null,
            isInfeasible: true,
            sentence: 'Plain CP proved no valid schedule exists for these jobs.',
            ...summarizeDomains(lastRecorded.domains, geom)
        });
    } else if (result?.status === 'UNKNOWN') {
        steps.push({
            kind: 'truncated',
            solverKind: 'cp',
            rawIndex: null,
            rawRange: [-1, -1],
            decisionLevel: lastRecorded.decisionLevel,
            domains: cloneDomainMap(lastRecorded.domains),
            prunedByVar: new Map(),
            restoredVars: [],
            reasonLabel: 'Search limit reached',
            reasonDetail: 'Plain CP hit its node limit',
            learnedRules: [],
            activeRuleId: null,
            activeRuleMode: null,
            isRuleReuse: false,
            resolutionTrace: null,
            incumbentObjective: lastRecorded.incumbentObjective,
            objectiveCutoff: lastRecorded.objectiveCutoff,
            sentence: 'Plain CP reached its teaching node limit before finishing the search.',
            ...summarizeDomains(lastRecorded.domains, geom)
        });
    } else if ((result?.status === 'OPTIMAL' || result?.status === 'FEASIBLE') && result?.solution?.assignment) {
        if (lastRecorded.kind !== 'solution') {
            const solDomains = buildSolutionDomains(model, result.solution.assignment);
            const bestObj = result.solution.objective;
            const finText = bestObj !== null && bestObj !== undefined
                ? ` finishing at ${formatClockOffset(bestObj, clockBase)}`
                : '';
            const nodes = result.stats?.nodes ?? 0;
            const undos = result.stats?.backtracks ?? 0;
            const finClock = bestObj !== null && bestObj !== undefined ? formatClockOffset(bestObj, clockBase) : null;
            const lead = result.status === 'OPTIMAL' && finClock
                ? `Plain CP proved the earliest finish is ${finClock}`
                : (finClock ? `Plain CP found a schedule finishing at ${finClock}` : 'Plain CP found a valid schedule');
            steps.push({
                kind: 'solution',
                solverKind: 'cp',
                rawIndex: null,
                rawRange: [-1, -1],
                decisionLevel: 0,
                domains: solDomains,
                prunedByVar: new Map(),
                restoredVars: [],
                reasonLabel: result.status === 'OPTIMAL' ? 'Optimal schedule proved' : 'Valid schedule found',
                reasonDetail: finClock ? `Earliest finish: ${finClock}` : '',
                learnedRules: [],
                activeRuleId: null,
                activeRuleMode: null,
                isRuleReuse: false,
                resolutionTrace: null,
                incumbentObjective: bestObj ?? null,
                objectiveCutoff: null,
                isSolutionSummary: true,
                sentence: `${lead} after ${nodes} ${nodes === 1 ? 'node' : 'nodes'} and ${undos} ${undos === 1 ? 'undo' : 'undos'}.`,
                ...summarizeDomains(solDomains, geom)
            });
        }
    }

    const timeline = createLessonTimeline({
        steps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result?.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'cpsat';
    timeline.solverKind = 'cp';
    timeline.geom = geom;
    return timeline;
}

// Summarize both solvers honestly in their own work units (never comparing speed).
export function summarizeCpSatComparison(cpResult, lcgResult, geom) {
    const cpStats = cpResult?.stats || {};
    const lcgStats = lcgResult?.stats || {};
    const cpTotalSteps = cpResult?.trace?.totalSteps ?? (cpResult?.trace?.steps?.length || 0);
    const lcgTotalSteps = lcgResult?.trace?.totalSteps ?? (lcgResult?.trace?.steps?.length || 0);
    const rulesLearned = lcgStats.learnedRules ?? 0;
    const rulesReused = lcgStats.learnedRuleReuses ?? 0;
    const nonChron = lcgStats.nonChronologicalBackjumps ?? 0;
    const status = lcgResult?.status || cpResult?.status || 'UNKNOWN';
    const bestObj = lcgResult?.solution?.objective ?? cpResult?.solution?.objective ?? null;

    let takeaway = '';
    if (status === 'INFEASIBLE') {
        if (rulesReused > 0) {
            takeaway = `No schedule can fit these jobs. The learning solver learned ${rulesLearned} ${rulesLearned === 1 ? 'rule' : 'rules'} and reused ${rulesReused === 1 ? 'a rule once' : `rules ${rulesReused} times`} while proving infeasibility.`;
        } else {
            takeaway = `No schedule can fit these jobs. No rule was used again while proving infeasibility (${rulesLearned} ${rulesLearned === 1 ? 'rule' : 'rules'} learned).`;
        }
    } else if (status === 'UNKNOWN') {
        takeaway = 'One or both solvers hit the teaching search limit before finishing. Try fewer jobs or tighter windows.';
    } else if (rulesReused > 0) {
        const jumpNote = nonChron > 0
            ? `, and skipped intermediate levels ${nonChron} ${nonChron === 1 ? 'time' : 'times'}`
            : '';
        takeaway = `Learning paid off here: ${rulesLearned} ${rulesLearned === 1 ? 'rule' : 'rules'} learned, used again ${rulesReused === 1 ? 'once' : `${rulesReused} times`}${jumpNote}.`;
    } else if (rulesLearned > 0) {
        takeaway = `Learned ${rulesLearned} ${rulesLearned === 1 ? 'rule' : 'rules'}, but no rule was used again on these jobs.`;
    } else {
        takeaway = 'No rule was learned and no rule was used again on these jobs.';
    }

    return {
        status,
        bestObjective: bestObj,
        bestFinishClock: bestObj !== null && bestObj !== undefined ? formatClockOffset(bestObj, geom.clockBase) : null,
        cp: {
            status: cpResult?.status || 'UNKNOWN',
            nodes: cpStats.nodes ?? 0,
            backtracks: cpStats.backtracks ?? 0,
            propagations: cpStats.propagations ?? 0,
            totalSteps: cpTotalSteps,
            recordedSteps: cpResult?.trace?.recordedSteps ?? (cpResult?.trace?.steps?.length || 0),
            truncated: Boolean(cpResult?.trace?.truncated)
        },
        lcg: {
            status: lcgResult?.status || 'UNKNOWN',
            decisions: lcgStats.decisions ?? 0,
            conflicts: lcgStats.conflicts ?? 0,
            learnedRules: rulesLearned,
            learnedRuleReuses: rulesReused,
            backjumps: lcgStats.backjumps ?? 0,
            nonChronologicalBackjumps: nonChron,
            totalSteps: lcgTotalSteps,
            recordedSteps: lcgResult?.trace?.recordedSteps ?? (lcgResult?.trace?.steps?.length || 0),
            truncated: Boolean(lcgResult?.trace?.truncated)
        },
        takeaway,
        honestyNote: geom.honestyNote || 'Your own jobs: results depend on the schedule shape. Learning helps most when the same conflict pattern repeats under different choices.'
    };
}
