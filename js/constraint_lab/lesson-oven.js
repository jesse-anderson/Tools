// Builds exact, plain-English teaching lessons from CP engine traces for Oven Scheduling.
// Every remaining start hour, chosen block, conflict, and clock-time sentence comes from engine trace payloads.

import { createLessonTimeline, extractPrunedEntries, formatList } from './lesson.js';
import { OVEN_PRESETS } from './presets.js';

const START_VAR_RE = /^start_([a-z0-9]+)_(\d+)$/;

export function parseOvenStartVar(name) {
    const m = START_VAR_RE.exec(String(name || ''));
    if (!m) return null;
    return { jobId: m[1], hour: Number(m[2]) };
}

export function formatClockHour(hour) {
    return `${hour}:00`;
}

export function formatClockRange(startHour, duration) {
    return `${startHour}:00 to ${startHour + duration}:00`;
}

function cloneDomainMap(m) {
    const out = new Map();
    for (const [k, s] of m.entries()) out.set(k, new Set(s));
    return out;
}

export function getOvenGeometry(model, preset = OVEN_PRESETS.bakery) {
    const cfg = preset || OVEN_PRESETS.bakery;
    const startHour = cfg.startHour ?? 8;
    const endHour = cfg.endHour ?? 14;
    const hours = [];
    for (let h = startHour; h < endHour; h++) hours.push(h);

    const jobs = (cfg.jobs || []).map((j) => ({ ...j }));
    const jobById = new Map(jobs.map((j) => [j.id, j]));
    const parsedByVar = new Map();
    const varsByJob = new Map(jobs.map((j) => [j.id, []]));

    for (const v of model?.variables || []) {
        const parsed = parseOvenStartVar(v.name);
        if (!parsed) return null;
        if (!jobById.has(parsed.jobId)) {
            const fallback = {
                id: parsed.jobId,
                name: parsed.jobId[0].toUpperCase() + parsed.jobId.slice(1),
                duration: 1,
                deadline: endHour,
                colorKey: 'info'
            };
            jobs.push(fallback);
            jobById.set(fallback.id, fallback);
            varsByJob.set(fallback.id, []);
        }
        parsedByVar.set(v.name, parsed);
        varsByJob.get(parsed.jobId).push(v.name);
    }

    const precedences = (cfg.precedences || []).map((p) => ({ ...p }));
    const precReason = (beforeId, afterId) => {
        const found = precedences.find((p) => p.before === beforeId && p.after === afterId);
        return found?.reason || null;
    };

    const constraints = (model?.constraints || []).map((con) => {
        if (con.type === 'exactlyOne' && Array.isArray(con.literals)) {
            const vars = con.literals.map((l) => l.var);
            const parsed = vars.map((vn) => parsedByVar.get(vn)).filter(Boolean);
            if (parsed.length === vars.length && parsed.length > 0 && parsed.every((p) => p.jobId === parsed[0].jobId)) {
                return { kind: 'job', jobId: parsed[0].jobId, vars };
            }
        }
        if (con.type === 'atMostOne' && Array.isArray(con.literals)) {
            const vars = con.literals.map((l) => l.var);
            const parsed = vars.map((vn) => parsedByVar.get(vn)).filter(Boolean);
            // Find the unique hour covered by every variable in this atMostOne constraint.
            let commonHour = null;
            for (const h of hours) {
                const allCover = parsed.every((p) => {
                    const dur = jobById.get(p.jobId)?.duration ?? 1;
                    return p.hour <= h && h < p.hour + dur;
                });
                if (allCover) {
                    commonHour = h;
                    break;
                }
            }
            if (commonHour !== null) {
                return { kind: 'hour', hour: commonHour, vars };
            }
        }
        if (con.type === 'implication' && con.antecedent?.var && con.consequent?.var) {
            const pa = parsedByVar.get(con.antecedent.var);
            const pb = parsedByVar.get(con.consequent.var);
            if (pa && pb) {
                return {
                    kind: 'precedence',
                    antecedentVar: con.antecedent.var,
                    consequentVar: con.consequent.var,
                    beforeJobId: pa.jobId,
                    beforeHour: pa.hour,
                    afterJobId: pb.jobId,
                    afterHour: pb.hour,
                    reason: precReason(pa.jobId, pb.jobId),
                    vars: [con.antecedent.var, con.consequent.var]
                };
            }
        }
        return { kind: 'other', vars: [] };
    });

    return {
        scenarioKey: cfg.key || 'bakery',
        label: cfg.label || model.name || 'Oven Scheduling',
        rulesSummary: cfg.rulesSummary || '',
        startHour,
        endHour,
        hours,
        totalHours: hours.length,
        jobs,
        jobById,
        parsedByVar,
        varsByJob,
        precedences,
        constraints
    };
}

function summarizePlacement(domains, geom) {
    let placedCount = 0;
    let usedHours = 0;
    let openChoices = 0;
    const chosenByJob = new Map();

    for (const [vn, dom] of domains.entries()) {
        if (!dom) continue;
        if (dom.size === 2) openChoices += 1;
        if (dom.size === 1 && dom.has(1)) {
            const p = geom.parsedByVar.get(vn);
            if (p) {
                const job = geom.jobById.get(p.jobId);
                placedCount += 1;
                usedHours += job?.duration ?? 1;
                chosenByJob.set(p.jobId, p.hour);
            }
        }
    }
    return { placedCount, usedHours, openChoices, chosenByJob };
}

function replayOvenRawTrace(model, rawSteps, geom) {
    const initDomains = new Map();
    for (const v of model.variables || []) {
        const s = new Set();
        for (let d = v.min; d <= v.max; d++) s.add(d);
        initDomains.set(v.name, s);
    }

    const stack = [{
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        branchVar: null,
        branchVal: null,
        rawIndex: -1,
        lastRawIndex: -1
    }];

    let current = {
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map()
    };

    const frames = [];
    const exactnessIssues = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const depth = typeof p.depth === 'number' ? p.depth : current.depth;
        const domainsBefore = cloneDomainMap(current.domains);
        const conDesc = p.constraintIndex !== undefined ? geom.constraints[p.constraintIndex] : null;

        let undoInfo = null;
        const prunedByVar = new Map();
        const newlyForced = [];

        if (s.kind === 'branch') {
            let failedBranch = null;
            if (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                while (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                    const popped = stack.pop();
                    if (popped.depth === depth + 1) failedBranch = popped;
                }
                const restoredSnap = stack[stack.length - 1];
                const prevFrame = frames[frames.length - 1];
                const prevDomains = prevFrame ? prevFrame.domains : domainsBefore;
                const restoredVars = [];
                for (const [vn, restDom] of restoredSnap.domains.entries()) {
                    const prevDom = prevDomains.get(vn);
                    if (restDom.size > (prevDom?.size ?? 0)) restoredVars.push(vn);
                }
                undoInfo = {
                    targetDepth: depth,
                    restoredRawIndex: restoredSnap.lastRawIndex,
                    failedVar: failedBranch?.branchVar || p.variable,
                    failedVal: failedBranch?.branchVal,
                    restoredDomains: cloneDomainMap(restoredSnap.domains),
                    restoredGuesses: new Map(restoredSnap.guesses),
                    restoredVars
                };
            }

            const base = stack[stack.length - 1];
            const nextDomains = cloneDomainMap(base.domains);
            const nextGuesses = new Map(base.guesses);
            if (p.variable !== undefined && p.value !== undefined) {
                nextDomains.set(p.variable, new Set([p.value]));
                nextGuesses.set(p.variable, p.value);
            }
            current = { depth: depth + 1, domains: nextDomains, guesses: nextGuesses };
            stack.push({
                depth: depth + 1,
                domains: cloneDomainMap(nextDomains),
                guesses: new Map(nextGuesses),
                branchVar: p.variable,
                branchVal: p.value,
                rawIndex: i,
                lastRawIndex: i
            });
        } else if (s.kind === 'propagate') {
            const entries = extractPrunedEntries(p);
            for (const [vn, vals] of entries.entries()) {
                const dom = current.domains.get(vn);
                if (!dom) continue;
                const prevSize = dom.size;
                const actuallyRemoved = [];
                for (const v of vals) {
                    if (dom.delete(v)) actuallyRemoved.push(v);
                }
                if (actuallyRemoved.length > 0) {
                    prunedByVar.set(vn, actuallyRemoved);
                    if (prevSize > 1 && dom.size === 1) {
                        newlyForced.push({ varName: vn, value: [...dom][0] });
                    }
                }
            }
            stack[stack.length - 1].domains = cloneDomainMap(current.domains);
            stack[stack.length - 1].lastRawIndex = i;
        }

        const frameDomains = cloneDomainMap(current.domains);
        const frameGuesses = new Map(current.guesses);

        if (s.kind !== 'conflict' && p.domainSizes) {
            for (const [vn, expected] of Object.entries(p.domainSizes)) {
                const actual = frameDomains.get(vn)?.size;
                if (actual !== expected) {
                    exactnessIssues.push({ rawIndex: i, kind: s.kind, varName: vn, expected, actual });
                }
            }
        }

        const metrics = summarizePlacement(frameDomains, geom);
        frames.push({
            rawIndex: i,
            kind: s.kind,
            depth: current.depth,
            branchDepth: depth,
            branchVar: p.variable || null,
            branchVal: p.value,
            conDesc,
            domainsBefore,
            domains: frameDomains,
            guesses: frameGuesses,
            prunedByVar,
            newlyForced,
            undoInfo,
            ...metrics
        });
    }

    return { initDomains, frames, exactnessIssues };
}

function findChosenInVars(vars, domains) {
    const out = [];
    for (const vn of vars || []) {
        const d = domains.get(vn);
        if (d && d.size === 1 && d.has(1)) out.push(vn);
    }
    return out;
}

function formatPrunedStarts(vars, geom) {
    const byJob = new Map();
    for (const vn of vars) {
        const p = geom.parsedByVar.get(vn);
        if (!p) continue;
        if (!byJob.has(p.jobId)) byJob.set(p.jobId, []);
        byJob.get(p.jobId).push(p.hour);
    }
    const phrases = [];
    for (const job of geom.jobs) {
        const hrs = byJob.get(job.id);
        if (!hrs || hrs.length === 0) continue;
        hrs.sort((a, b) => a - b);
        const timeText = formatList(hrs.map(formatClockHour), 'or');
        phrases.push(`${job.name} at ${timeText}`);
    }
    return formatList(phrases);
}

function buildOvenPropagateSentence(frame, geom) {
    const con = frame.conDesc;
    const prunedVars = [...frame.prunedByVar.keys()];
    const forcedOnes = frame.newlyForced.filter((f) => f.value === 1);
    const crossedOut = frame.newlyForced.filter((f) => f.value === 0);
    const causeVars = [];

    if (con?.kind === 'job') {
        const job = geom.jobById.get(con.jobId);
        const jobName = job?.name || con.jobId;
        const dur = job?.duration ?? 1;
        if (forcedOnes.length === 1) {
            const p = geom.parsedByVar.get(forcedOnes[0].varName);
            return {
                kind: 'forced',
                sentence: `${jobName} has only one start hour left, forcing ${jobName} to run ${formatClockRange(p.hour, dur)}.`,
                causeVars,
                groupVars: con.vars,
                activeHour: p.hour
            };
        }
        const chosen = findChosenInVars(con.vars, frame.domainsBefore);
        if (chosen.length > 0) causeVars.push(chosen[0]);
        const cp = chosen[0] ? geom.parsedByVar.get(chosen[0]) : null;
        const otherHours = crossedOut
            .map((f) => geom.parsedByVar.get(f.varName)?.hour)
            .filter((h) => h !== undefined)
            .sort((a, b) => a - b)
            .map(formatClockHour);
        const rangeText = cp ? formatClockRange(cp.hour, dur) : 'its chosen slot';
        return {
            kind: 'narrow',
            sentence: `${jobName} runs ${rangeText}, so ${jobName} cannot also start at ${formatList(otherHours, 'or')}.`,
            causeVars,
            groupVars: con.vars,
            activeHour: cp?.hour ?? null
        };
    }

    if (con?.kind === 'precedence') {
        const jobA = geom.jobById.get(con.beforeJobId);
        const jobB = geom.jobById.get(con.afterJobId);
        const aName = jobA?.name || con.beforeJobId;
        const bName = jobB?.name || con.afterJobId;
        const aDur = jobA?.duration ?? 1;
        const aDom = frame.domainsBefore.get(con.antecedentVar);
        const bDom = frame.domainsBefore.get(con.consequentVar);
        const reasonNote = con.reason ? ` (${con.reason})` : '';

        if (aDom && aDom.size === 1 && aDom.has(1)) {
            causeVars.push(con.antecedentVar);
            const finishA = con.beforeHour + aDur;
            return {
                kind: 'narrow',
                sentence: `${aName} runs ${formatClockRange(con.beforeHour, aDur)}, so the oven is busy until ${formatClockHour(finishA)} and ${bName} cannot start at ${formatClockHour(con.afterHour)}${reasonNote}.`,
                causeVars,
                groupVars: con.vars,
                activeHour: con.afterHour
            };
        }
        if (bDom && bDom.size === 1 && bDom.has(1)) {
            causeVars.push(con.consequentVar);
            return {
                kind: 'narrow',
                sentence: `${bName} starts at ${formatClockHour(con.afterHour)}, so ${aName} cannot start at ${formatClockHour(con.beforeHour)} because it would not finish before ${formatClockHour(con.afterHour)}${reasonNote}.`,
                causeVars,
                groupVars: con.vars,
                activeHour: con.beforeHour
            };
        }
    }

    if (con?.kind === 'hour') {
        const h = con.hour;
        const chosen = findChosenInVars(con.vars, frame.domainsBefore);
        if (chosen.length > 0) causeVars.push(chosen[0]);
        const cp = chosen[0] ? geom.parsedByVar.get(chosen[0]) : null;
        const cJob = cp ? geom.jobById.get(cp.jobId) : null;
        const chosenText = cJob
            ? `${cJob.name} runs ${formatClockRange(cp.hour, cJob.duration)}`
            : `The oven is busy from ${formatClockRange(h, 1)}`;
        const blockedText = formatPrunedStarts(prunedVars, geom);
        return {
            kind: 'narrow',
            sentence: `${chosenText}, so the oven is busy at ${formatClockRange(h, 1)} and ${blockedText} cannot start then.`,
            causeVars,
            groupVars: con.vars,
            activeHour: h
        };
    }

    return {
        kind: forcedOnes.length > 0 ? 'forced' : 'narrow',
        sentence: `Rules narrow ${formatPrunedStarts(prunedVars, geom)}.`,
        causeVars,
        groupVars: prunedVars,
        activeHour: null
    };
}

function buildOvenConflictInfo(frame, geom) {
    const con = frame.conDesc;
    if (con?.kind === 'job') {
        const job = geom.jobById.get(con.jobId);
        const jobName = job?.name || con.jobId;
        const deadlineText = job && job.deadline < geom.endHour
            ? ` before its ${formatClockHour(job.deadline)} deadline`
            : '';
        // Mention placed jobs that currently occupy the oven or enforce precedence.
        const placed = [];
        for (const other of geom.jobs) {
            if (other.id === con.jobId) continue;
            const hr = frame.chosenByJob.get(other.id);
            if (hr !== undefined) {
                placed.push(`${other.name} runs ${formatClockRange(hr, other.duration)}`);
            }
        }
        const detail = placed.length > 0 ? ` while ${formatList(placed)}` : '';
        return {
            conflictVars: con.vars,
            conflictJobId: con.jobId,
            conflictHour: null,
            sentence: `${jobName} has no start hour left${deadlineText}${detail}.`
        };
    }
    if (con?.kind === 'hour') {
        const chosen = findChosenInVars(con.vars, frame.domainsBefore);
        const colliding = chosen.map((vn) => {
            const p = geom.parsedByVar.get(vn);
            const j = geom.jobById.get(p.jobId);
            return `${j.name} (${formatClockRange(p.hour, j.duration)})`;
        });
        return {
            conflictVars: con.vars,
            conflictJobId: null,
            conflictHour: con.hour,
            sentence: `Hour ${formatClockRange(con.hour, 1)} is double-booked: ${formatList(colliding)} both need the oven then.`
        };
    }
    if (con?.kind === 'precedence') {
        const jobA = geom.jobById.get(con.beforeJobId);
        const jobB = geom.jobById.get(con.afterJobId);
        return {
            conflictVars: con.vars,
            conflictJobId: con.afterJobId,
            conflictHour: con.afterHour,
            sentence: `${jobB.name} cannot start at ${formatClockHour(con.afterHour)} while ${jobA.name} runs ${formatClockRange(con.beforeHour, jobA.duration)}.`
        };
    }
    return {
        conflictVars: [],
        conflictJobId: null,
        conflictHour: null,
        sentence: 'The oven rules conflict on this branch.'
    };
}

function formatFinalSchedule(chosenByJob, geom) {
    const items = [];
    for (const [jobId, hr] of chosenByJob.entries()) {
        const j = geom.jobById.get(jobId);
        if (j) items.push({ hr, text: `${j.name} ${formatClockRange(hr, j.duration)}` });
    }
    items.sort((a, b) => a.hr - b.hr);
    return items.map((x) => x.text).join(', ');
}

export function buildOvenLesson(model, result, { scenarioKey = 'bakery' } = {}) {
    const preset = OVEN_PRESETS[scenarioKey] || OVEN_PRESETS.bakery;
    const geom = getOvenGeometry(model, preset);
    if (!geom) return null;

    const rawSteps = result?.trace?.steps || [];
    const { initDomains, frames, exactnessIssues } = replayOvenRawTrace(model, rawSteps, geom);
    const lessonSteps = [];
    const rawToLessonIndex = new Map();

    const pushLessonStep = (stepObj) => {
        const idx = lessonSteps.length;
        lessonSteps.push({ index: idx, ...stepObj });
        if (Array.isArray(stepObj.rawRange) && stepObj.rawRange[0] >= 0) {
            for (let r = stepObj.rawRange[0]; r <= stepObj.rawRange[1]; r++) {
                if (!rawToLessonIndex.has(r)) rawToLessonIndex.set(r, idx);
            }
        }
        return idx;
    };

    const initMetrics = summarizePlacement(initDomains, geom);
    const jobsSummary = geom.jobs.map((j) => `${j.name} ${j.duration} h`).join(', ');
    const extraRules = geom.rulesSummary.replace(/^One oven from [^.]+\.\s*/i, '');
    const startSentence = scenarioKey === 'overbooked'
        ? `Start: ${geom.jobs.length} bakery jobs (${jobsSummary}) share one oven from ${formatClockRange(geom.startHour, geom.totalHours)}. ${extraRules} Step forward to see where the schedule runs out of room.`
        : `Start: ${geom.jobs.length} bakery jobs (${jobsSummary}) share one oven from ${formatClockRange(geom.startHour, geom.totalHours)}. ${extraRules}`;

    pushLessonStep({
        kind: 'start',
        rawKind: 'start',
        sentence: startSentence,
        rawRange: [-1, -1],
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        prunedByVar: new Map(),
        newlyForced: [],
        causeVars: [],
        groupVars: [],
        conflictVars: [],
        conflictJobId: null,
        conflictHour: null,
        restoredVars: [],
        activeVar: null,
        activeHour: null,
        depth: 0,
        ...initMetrics
    });

    for (let i = 0; i < frames.length; i++) {
        const f = frames[i];

        if (f.kind === 'propagate') {
            if (f.prunedByVar.size === 0) {
                rawToLessonIndex.set(f.rawIndex, Math.max(0, lessonSteps.length - 1));
                continue;
            }
            const info = buildOvenPropagateSentence(f, geom);
            pushLessonStep({
                kind: info.kind,
                rawKind: f.kind,
                sentence: info.sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByVar: f.prunedByVar,
                newlyForced: f.newlyForced,
                causeVars: info.causeVars,
                groupVars: info.groupVars,
                conflictVars: [],
                conflictJobId: null,
                conflictHour: null,
                restoredVars: [],
                activeVar: f.newlyForced[0]?.varName || [...f.prunedByVar.keys()][0] || null,
                activeHour: info.activeHour,
                depth: f.depth,
                placedCount: f.placedCount,
                usedHours: f.usedHours,
                openChoices: f.openChoices,
                chosenByJob: f.chosenByJob
            });
            continue;
        }

        if (f.kind === 'branch') {
            if (f.undoInfo) {
                const u = f.undoInfo;
                const fp = geom.parsedByVar.get(u.failedVar);
                const fJob = fp ? geom.jobById.get(fp.jobId) : null;
                const failedText = fp && fJob
                    ? (u.failedVal === 1
                        ? `starting ${fJob.name} at ${formatClockHour(fp.hour)}`
                        : `skipping ${fJob.name} at ${formatClockHour(fp.hour)}`)
                    : 'that choice';
                const restoredCount = u.restoredVars.length;
                const restoreNote = restoredCount > 0
                    ? `, restoring ${restoredCount} ${restoredCount === 1 ? 'start option' : 'start options'}`
                    : '';
                const restMetrics = summarizePlacement(u.restoredDomains, geom);

                pushLessonStep({
                    kind: 'backtrack',
                    sentence: `Undo ${failedText}: that branch hit a dead end${restoreNote}.`,
                    rawRange: [u.restoredRawIndex, u.restoredRawIndex],
                    counterRawIndex: Math.max(0, f.rawIndex - 1),
                    domains: u.restoredDomains,
                    guesses: u.restoredGuesses,
                    prunedByVar: new Map(),
                    newlyForced: [],
                    causeVars: [],
                    groupVars: [],
                    conflictVars: [],
                    conflictJobId: null,
                    conflictHour: null,
                    restoredVars: u.restoredVars,
                    activeVar: u.failedVar,
                    activeHour: fp?.hour ?? null,
                    depth: u.targetDepth,
                    ...restMetrics
                });
            }

            const bp = geom.parsedByVar.get(f.branchVar);
            const bJob = bp ? geom.jobById.get(bp.jobId) : null;
            const jobName = bJob?.name || f.branchVar;
            const dur = bJob?.duration ?? 1;
            let guessSentence = '';
            if (f.undoInfo) {
                guessSentence = f.branchVal === 1
                    ? `Try the other choice: start ${jobName} at ${formatClockHour(bp.hour)} (${formatClockRange(bp.hour, dur)}).`
                    : `Try the other choice: do not start ${jobName} at ${formatClockHour(bp.hour)}.`;
            } else {
                guessSentence = f.branchVal === 1
                    ? `No start is forced yet. Try starting ${jobName} at ${formatClockHour(bp.hour)} (${formatClockRange(bp.hour, dur)}).`
                    : `No start is forced yet. Try skipping ${jobName} at ${formatClockHour(bp.hour)}.`;
            }

            const shortLabel = bp && bJob
                ? `${bJob.name} ${formatClockHour(bp.hour)}=${f.branchVal}`
                : `${f.branchVar}=${f.branchVal}`;

            const stepIdx = pushLessonStep({
                kind: 'guess',
                rawKind: f.kind,
                sentence: guessSentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                conflictJobId: null,
                conflictHour: null,
                restoredVars: [],
                activeVar: f.branchVar,
                activeHour: bp?.hour ?? null,
                depth: f.depth,
                branchVar: f.branchVar,
                branchVal: f.branchVal,
                branchLabel: shortLabel,
                branchDepth: f.branchDepth,
                placedCount: f.placedCount,
                usedHours: f.usedHours,
                openChoices: f.openChoices,
                chosenByJob: f.chosenByJob
            });
            rawToLessonIndex.set(f.rawIndex, stepIdx);
            continue;
        }

        if (f.kind === 'solution') {
            const sched = formatFinalSchedule(f.chosenByJob, geom);
            pushLessonStep({
                kind: 'solution',
                rawKind: f.kind,
                sentence: `Solved! All ${geom.jobs.length} jobs fit in the oven without overlap: ${sched}.`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                conflictJobId: null,
                conflictHour: null,
                restoredVars: [],
                activeVar: null,
                activeHour: null,
                depth: f.depth,
                placedCount: f.placedCount,
                usedHours: f.usedHours,
                openChoices: f.openChoices,
                chosenByJob: f.chosenByJob,
                isSolution: true
            });
            continue;
        }

        if (f.kind === 'conflict') {
            const info = buildOvenConflictInfo(f, geom);
            const isFinalInfeasible = !result?.trace?.truncated
                && result?.status === 'INFEASIBLE'
                && i === frames.length - 1;
            const sentence = isFinalInfeasible
                ? `No solution: ${info.sentence} Every remaining option failed, proving no valid oven schedule exists.`
                : `Dead end: ${info.sentence}`;

            pushLessonStep({
                kind: isFinalInfeasible ? 'infeasible' : 'conflict',
                rawKind: f.kind,
                sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: info.conflictVars,
                conflictVars: info.conflictVars,
                conflictJobId: info.conflictJobId,
                conflictHour: info.conflictHour,
                restoredVars: [],
                activeVar: info.conflictVars[0] || null,
                activeHour: info.conflictHour,
                depth: f.depth,
                placedCount: f.placedCount,
                usedHours: f.usedHours,
                openChoices: f.openChoices,
                chosenByJob: f.chosenByJob,
                isInfeasible: isFinalInfeasible
            });
        }
    }

    if (result?.trace?.truncated) {
        const lastFrame = frames[frames.length - 1];
        if (lastFrame && lastFrame.kind !== 'solution') {
            const truncRaw = lastFrame.kind === 'conflict'
                ? Math.max(-1, lastFrame.rawIndex - 1)
                : lastFrame.rawIndex;
            pushLessonStep({
                kind: 'truncated',
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. The solver finished with status ${result.status}; earlier steps show only the recorded portion of the search.`,
                rawRange: [truncRaw, truncRaw],
                counterRawIndex: lastFrame.rawIndex,
                domains: lastFrame.domains,
                guesses: lastFrame.guesses,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                conflictJobId: null,
                conflictHour: null,
                restoredVars: [],
                activeVar: null,
                activeHour: null,
                depth: lastFrame.depth,
                placedCount: lastFrame.placedCount,
                usedHours: lastFrame.usedHours,
                openChoices: lastFrame.openChoices,
                chosenByJob: lastFrame.chosenByJob
            });
        }
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result?.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'oven';
    timeline.ovenGeom = geom;
    timeline.scenarioKey = geom.scenarioKey;
    return timeline;
}
