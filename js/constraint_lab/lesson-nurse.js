// Builds exact, plain-English teaching lessons from CP engine traces for Nurse Scheduling.
// Every open shift, crossed-out shift, coverage count, and sentence comes strictly from engine trace payloads.

import { createLessonTimeline, extractPrunedEntries, formatList } from './lesson.js';

const WORK_DEPT_RE = /^work_([a-z0-9]+)_([a-z0-9]+)_([a-z0-9]+)_([a-z0-9]+)$/;
const WORK_SIMPLE_RE = /^work_([a-z0-9]+)_([a-z0-9]+)_([a-z0-9]+)$/;

const DAY_ORDER = ['day1', 'day2', 'day3', 'day4', 'day5', 'day6', 'day7', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const SHIFT_ORDER = ['morning', 'day', 'evening', 'night'];
const DEPT_ORDER = ['icu', 'er'];

const DAY_FULL = {
    day1: 'Day 1',
    day2: 'Day 2',
    day3: 'Day 3',
    day4: 'Day 4',
    day5: 'Day 5',
    day6: 'Day 6',
    day7: 'Day 7',
    mon: 'Monday',
    tue: 'Tuesday',
    wed: 'Wednesday',
    thu: 'Thursday',
    fri: 'Friday',
    sat: 'Saturday',
    sun: 'Sunday'
};

const DAY_SHORT = {
    day1: 'Day 1',
    day2: 'Day 2',
    day3: 'Day 3',
    day4: 'Day 4',
    day5: 'Day 5',
    day6: 'Day 6',
    day7: 'Day 7',
    mon: 'Mon',
    tue: 'Tue',
    wed: 'Wed',
    thu: 'Thu',
    fri: 'Fri',
    sat: 'Sat',
    sun: 'Sun'
};

const SHIFT_SHORT = {
    morning: 'M',
    evening: 'E',
    night: 'N',
    day: 'Day'
};

export function capWord(str) {
    const s = String(str || '');
    return s ? s[0].toUpperCase() + s.slice(1) : '';
}

export function formatDept(dept) {
    if (!dept) return '';
    return String(dept).toUpperCase();
}

export function formatDayFull(day) {
    return DAY_FULL[day] || capWord(day);
}

export function formatDayShort(day) {
    return DAY_SHORT[day] || capWord(day);
}

export function formatShiftShort(shift, twoShift) {
    if (twoShift) return shift === 'day' ? 'Day' : (shift === 'night' ? 'Night' : capWord(shift));
    return SHIFT_SHORT[shift] || capWord(shift);
}

export function parseWorkVar(name) {
    const str = String(name || '');
    const m4 = WORK_DEPT_RE.exec(str);
    if (m4) {
        return { nurse: m4[1], dept: m4[2], day: m4[3], shift: m4[4] };
    }
    const m3 = WORK_SIMPLE_RE.exec(str);
    if (m3) {
        return { nurse: m3[1], dept: null, day: m3[2], shift: m3[3] };
    }
    return null;
}

export function formatSlotPhrase(parsed) {
    if (!parsed) return 'that shift';
    const day = formatDayFull(parsed.day);
    if (parsed.dept) {
        return `${formatDept(parsed.dept)} ${parsed.shift} on ${day}`;
    }
    return `${day} ${parsed.shift}`;
}

export function formatSlotShort(parsed, twoShift) {
    if (!parsed) return '?';
    const d = formatDayShort(parsed.day);
    const s = formatShiftShort(parsed.shift, twoShift);
    return parsed.dept ? `${formatDept(parsed.dept)} ${d} ${s}` : `${d} ${s}`;
}

function orderByCanonical(items, canonical) {
    return [...items].sort((a, b) => {
        const ia = canonical.indexOf(a);
        const ib = canonical.indexOf(b);
        if (ia >= 0 && ib >= 0) return ia - ib;
        if (ia >= 0) return -1;
        if (ib >= 0) return 1;
        return a.localeCompare(b);
    });
}

function cloneDomainMap(m) {
    const out = new Map();
    for (const [k, s] of m.entries()) out.set(k, new Set(s));
    return out;
}

export function getNurseGeometry(model) {
    const vars = model?.variables || [];
    if (vars.length === 0) return null;

    const parsedByVar = new Map();
    const varByKey = new Map();
    const deptSet = new Set();
    const daySet = new Set();
    const shiftSet = new Set();
    const nurseDepts = new Map();
    const nurseSeenOrder = [];
    const nurseCanWork = new Map();

    for (const v of vars) {
        const p = parseWorkVar(v.name);
        if (!p) return null;
        parsedByVar.set(v.name, p);
        varByKey.set(`${p.dept || ''}|${p.nurse}|${p.day}|${p.shift}`, v.name);
        if (p.dept) deptSet.add(p.dept);
        daySet.add(p.day);
        shiftSet.add(p.shift);
        if (!nurseDepts.has(p.nurse)) {
            nurseDepts.set(p.nurse, new Set());
            nurseSeenOrder.push(p.nurse);
            nurseCanWork.set(p.nurse, false);
        }
        nurseDepts.get(p.nurse).add(p.dept);
        if (v.max >= 1) nurseCanWork.set(p.nurse, true);
    }

    const hasDepartments = deptSet.size > 0;
    const departments = hasDepartments ? orderByCanonical(deptSet, DEPT_ORDER) : [null];
    const days = orderByCanonical(daySet, DAY_ORDER);
    const shifts = orderByCanonical(shiftSet, SHIFT_ORDER);
    const floatNurses = new Set();
    const outNurses = new Set();
    for (const n of nurseSeenOrder) {
        if (nurseDepts.get(n).size > 1) floatNurses.add(n);
        if (!nurseCanWork.get(n)) outNurses.add(n);
    }

    // Order regular nurses alphabetically within each department, with float nurses at the bottom.
    const deptNurses = new Map();
    for (const dept of departments) {
        const regulars = [];
        const floats = [];
        for (const n of nurseSeenOrder) {
            if (!nurseDepts.get(n).has(dept)) continue;
            if (floatNurses.has(n)) floats.push(n);
            else regulars.push(n);
        }
        regulars.sort((a, b) => a.localeCompare(b));
        floats.sort((a, b) => a.localeCompare(b));
        deptNurses.set(dept, [...regulars, ...floats]);
    }

    const allNurses = [...nurseSeenOrder].sort((a, b) => {
        const fa = floatNurses.has(a) ? 1 : 0;
        const fb = floatNurses.has(b) ? 1 : 0;
        if (fa !== fb) return fa - fb;
        return a.localeCompare(b);
    });

    const requestVars = new Set();
    const objTerms = model?.objective?.terms || [];
    for (const t of objTerms) {
        if ((t.coeff ?? 0) > 0 && parsedByVar.has(t.var)) {
            requestVars.add(t.var);
        }
    }
    const hasObjective = Boolean(model?.objective && objTerms.length > 0);

    const fairnessByNurse = new Map();
    const deptCaps = [];
    const constraints = (model?.constraints || []).map((con) => {
        if (con.type === 'exactlyOne' && Array.isArray(con.literals) && con.literals.length > 0) {
            const cVars = con.literals.map((l) => l.var);
            const first = parsedByVar.get(cVars[0]);
            if (first && cVars.every((vn) => {
                const p = parsedByVar.get(vn);
                return p && p.dept === first.dept && p.day === first.day && p.shift === first.shift;
            })) {
                return { kind: 'shift', dept: first.dept, day: first.day, shift: first.shift, vars: cVars };
            }
        }
        if (con.type === 'atMostOne' && Array.isArray(con.literals) && con.literals.length > 0) {
            const cVars = con.literals.map((l) => l.var);
            const first = parsedByVar.get(cVars[0]);
            if (first && cVars.every((vn) => {
                const p = parsedByVar.get(vn);
                return p && p.nurse === first.nurse && p.day === first.day;
            })) {
                return { kind: 'nurse_day', nurse: first.nurse, day: first.day, vars: cVars };
            }
        }
        if (con.type === 'linear' && Array.isArray(con.terms) && con.terms.length > 0) {
            const cVars = con.terms.map((t) => t.var);
            const first = parsedByVar.get(cVars[0]);
            if (first && cVars.every((vn) => parsedByVar.get(vn)?.nurse === first.nurse)) {
                const termDepts = new Set(cVars.map((vn) => parsedByVar.get(vn)?.dept));
                if (termDepts.size === 1 && first.dept && floatNurses.has(first.nurse)) {
                    const desc = {
                        kind: 'dept_cap',
                        nurse: first.nurse,
                        dept: first.dept,
                        lb: con.lb ?? 0,
                        ub: con.ub ?? cVars.length,
                        vars: cVars
                    };
                    deptCaps.push(desc);
                    return desc;
                }
                const desc = {
                    kind: 'fairness',
                    nurse: first.nurse,
                    lb: con.lb ?? 0,
                    ub: con.ub ?? cVars.length,
                    vars: cVars
                };
                fairnessByNurse.set(first.nurse, { lb: desc.lb, ub: desc.ub });
                return desc;
            }
            return { kind: 'linear', lb: con.lb ?? null, ub: con.ub ?? null, vars: cVars };
        }
        if (con.type === 'implication' && con.antecedent?.var && con.consequent?.var) {
            return { kind: 'implication', antecedentVar: con.antecedent.var, consequentVar: con.consequent.var };
        }
        if (con.type === 'boolOr' && Array.isArray(con.literals)) {
            return { kind: 'boolOr', vars: con.literals.map((l) => l.var) };
        }
        return { kind: 'other', vars: [] };
    });

    const totalSlots = departments.length * days.length * shifts.length;
    const twoShift = shifts.length === 2 && shifts.includes('day') && shifts.includes('night');

    return {
        hasDepartments,
        departments,
        deptNurses,
        allNurses,
        floatNurses,
        outNurses,
        days,
        shifts,
        twoShift,
        totalSlots,
        varByKey,
        parsedByVar,
        requestVars,
        hasObjective,
        fairnessByNurse,
        deptCaps,
        constraints
    };
}

function computeMetRequests(domains, requestVars) {
    let met = 0;
    for (const vn of requestVars) {
        const dom = domains.get(vn);
        if (dom && dom.size === 1 && dom.has(1)) met += 1;
    }
    return met;
}

function computeCoveredSlots(domains, geom) {
    let covered = 0;
    for (const dept of geom.departments) {
        const nurses = geom.deptNurses.get(dept) || [];
        for (const d of geom.days) {
            for (const s of geom.shifts) {
                const hasOne = nurses.some((n) => {
                    const vn = geom.varByKey.get(`${dept || ''}|${n}|${d}|${s}`);
                    const dom = vn ? domains.get(vn) : null;
                    return dom && dom.size === 1 && dom.has(1);
                });
                if (hasOne) covered += 1;
            }
        }
    }
    return covered;
}

// Replay every Nurse Scheduling raw step strictly from branch, propagate, and prune payloads.
function replayNurseRawTrace(model, rawSteps, geom) {
    const initDomains = new Map();
    const initReasons = new Map();
    for (const v of model.variables || []) {
        const s = new Set();
        for (let d = v.min; d <= v.max; d++) s.add(d);
        initDomains.set(v.name, s);
        if (v.min === 0 && v.max === 0) initReasons.set(v.name, 'out');
    }

    const stack = [{
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        crossReasons: new Map(initReasons),
        branchVar: null,
        branchVal: null,
        rawIndex: -1,
        lastRawIndex: -1
    }];

    let current = {
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        crossReasons: new Map(initReasons)
    };

    let incumbentObj = null;
    let bestIncumbentFrame = null;
    const frames = [];
    const exactnessIssues = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const depth = typeof p.depth === 'number' ? p.depth : current.depth;
        const domainsBefore = cloneDomainMap(current.domains);

        if (p.incumbentObjective !== undefined && p.incumbentObjective !== null) {
            incumbentObj = p.incumbentObjective;
        }

        let undoInfo = null;
        let frameDomains = null;
        let frameGuesses = null;
        let frameReasons = null;
        const prunedByVar = new Map();
        const newlyForced = [];
        const conDesc = p.constraintKind === 'objectiveBound'
            ? { kind: 'objectiveBound' }
            : (p.constraintIndex !== undefined ? geom.constraints[p.constraintIndex] : null);

        if (s.kind === 'branch') {
            let failedBranch = null;
            if (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                while (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                    const popped = stack.pop();
                    if (popped.depth === depth + 1) failedBranch = popped;
                }
                const restoredSnap = stack[stack.length - 1];
                const prevFrame = frames[frames.length - 1];
                const prevShownDomains = prevFrame ? prevFrame.domains : domainsBefore;
                const restoredVars = [];
                for (const [vn, restDom] of restoredSnap.domains.entries()) {
                    const prevDom = prevShownDomains.get(vn);
                    if (restDom.size > (prevDom?.size ?? 0)) {
                        restoredVars.push(vn);
                    }
                }
                undoInfo = {
                    targetDepth: depth,
                    restoredRawIndex: restoredSnap.lastRawIndex,
                    failedVar: failedBranch?.branchVar || p.variable,
                    failedVal: failedBranch?.branchVal,
                    prevKind: prevFrame?.kind || null,
                    prevIncumbentVal: prevFrame?.kind === 'incumbent' ? prevFrame.incumbentValue : null,
                    incumbentAtUndo: incumbentObj,
                    restoredDomains: cloneDomainMap(restoredSnap.domains),
                    restoredGuesses: new Map(restoredSnap.guesses),
                    restoredReasons: new Map(restoredSnap.crossReasons),
                    restoredVars
                };
            }

            const base = stack[stack.length - 1];
            const nextDomains = cloneDomainMap(base.domains);
            const nextGuesses = new Map(base.guesses);
            const nextReasons = new Map(base.crossReasons);
            if (p.variable !== undefined && p.value !== undefined) {
                nextDomains.set(p.variable, new Set([p.value]));
                nextGuesses.set(p.variable, p.value);
                if (p.value === 0) nextReasons.set(p.variable, 'guess');
            }
            current = { depth: depth + 1, domains: nextDomains, guesses: nextGuesses, crossReasons: nextReasons };
            stack.push({
                depth: depth + 1,
                domains: cloneDomainMap(nextDomains),
                guesses: new Map(nextGuesses),
                crossReasons: new Map(nextReasons),
                branchVar: p.variable,
                branchVal: p.value,
                rawIndex: i,
                lastRawIndex: i
            });
            frameDomains = cloneDomainMap(nextDomains);
            frameGuesses = new Map(nextGuesses);
            frameReasons = new Map(nextReasons);

            frames.push({
                rawIndex: i,
                rawStep: s,
                kind: s.kind,
                depth: depth + 1,
                branchDepth: depth,
                conDesc: null,
                domainsBefore: cloneDomainMap(base.domains),
                domains: frameDomains,
                guesses: frameGuesses,
                crossReasons: frameReasons,
                prunedByVar,
                newlyForced,
                incumbentObj,
                metRequests: computeMetRequests(frameDomains, geom.requestVars),
                coveredSlots: computeCoveredSlots(frameDomains, geom),
                objectiveBound: null,
                objectiveCutoff: null,
                branchVar: p.variable,
                branchVal: p.value,
                undoInfo
            });
            continue;
        }

        if (s.kind === 'propagate' || s.kind === 'prune') {
            if (p.prunedTruncated) {
                exactnessIssues.push({ rawIndex: i, kind: 'pruned_truncated' });
            }
            if (s.kind === 'propagate' && !conDesc) {
                exactnessIssues.push({ rawIndex: i, kind: 'missing_constraint_reason' });
            }
            const prunedEntries = extractPrunedEntries(p);
            for (const [vn, removed] of prunedEntries.entries()) {
                const dom = current.domains.get(vn);
                if (!dom) continue;
                const beforeSize = dom.size;
                const actualRemoved = [];
                for (const val of removed) {
                    if (dom.delete(val)) actualRemoved.push(val);
                }
                if (actualRemoved.length > 0) {
                    prunedByVar.set(vn, actualRemoved.sort((a, b) => a - b));
                    if (beforeSize > 1 && dom.size === 1) {
                        const forcedVal = [...dom][0];
                        newlyForced.push({ varName: vn, value: forcedVal });
                        if (forcedVal === 0) {
                            const reason = conDesc?.kind === 'objectiveBound'
                                ? 'bound'
                                : (conDesc?.kind || 'rule');
                            current.crossReasons.set(vn, reason);
                        }
                    }
                }
            }
            if (s.kind === 'propagate') {
                stack[stack.length - 1].domains = cloneDomainMap(current.domains);
                stack[stack.length - 1].crossReasons = new Map(current.crossReasons);
                stack[stack.length - 1].lastRawIndex = i;
            }
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
            frameReasons = new Map(current.crossReasons);
        } else {
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
            frameReasons = new Map(current.crossReasons);
        }

        if (s.kind === 'incumbent') {
            const val = p.value ?? p.incumbentObjective ?? computeMetRequests(frameDomains, geom.requestVars);
            incumbentObj = val;
        }

        if (s.kind !== 'conflict' && p.domainSizes) {
            for (const [vn, expectedSize] of Object.entries(p.domainSizes)) {
                const dom = frameDomains.get(vn);
                if (dom && dom.size !== expectedSize) {
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'domain_size_mismatch',
                        variable: vn,
                        reconstructedSize: dom.size,
                        expectedSize
                    });
                }
            }
        }

        const frame = {
            rawIndex: i,
            rawStep: s,
            kind: s.kind,
            depth: current.depth,
            conDesc,
            domainsBefore,
            domains: frameDomains,
            guesses: frameGuesses,
            crossReasons: frameReasons,
            prunedByVar,
            newlyForced,
            incumbentObj,
            incumbentValue: s.kind === 'incumbent' ? (p.value ?? incumbentObj) : null,
            metRequests: computeMetRequests(frameDomains, geom.requestVars),
            coveredSlots: computeCoveredSlots(frameDomains, geom),
            objectiveBound: p.objectiveBound ?? null,
            objectiveCutoff: p.objectiveCutoff ?? null,
            undoInfo: null
        };
        if (s.kind === 'incumbent' && (!bestIncumbentFrame || frame.incumbentValue > bestIncumbentFrame.incumbentValue)) {
            bestIncumbentFrame = frame;
        }
        frames.push(frame);
    }

    return { initDomains, initReasons, frames, bestIncumbentFrame, exactnessIssues };
}

function summarizeVarList(varNames, geom, includeNurse = true) {
    if (varNames.length === 0) return '';
    if (varNames.length <= 3) {
        return formatList(varNames.map((vn) => {
            const p = geom.parsedByVar.get(vn);
            if (!p) return 'a shift';
            return includeNurse ? `${capWord(p.nurse)} on ${formatSlotPhrase(p)}` : formatSlotPhrase(p);
        }));
    }
    const first = geom.parsedByVar.get(varNames[0]);
    const sample = first
        ? (includeNurse ? `${capWord(first.nurse)} on ${formatSlotPhrase(first)}` : formatSlotPhrase(first))
        : 'one shift';
    return `${varNames.length} shifts (including ${sample})`;
}

// Explain why each nurse in an uncovered shift is unavailable, strictly from domainsBefore and model init.
function describeUncoveredReasons(con, domainsBefore, geom) {
    const reasons = [];
    for (const vn of con.vars) {
        const p = geom.parsedByVar.get(vn);
        if (!p) continue;
        const nurse = capWord(p.nurse);
        if (geom.outNurses.has(p.nurse)) {
            reasons.push(`${nurse} is out`);
            continue;
        }
        let otherShift = null;
        for (const dept of geom.departments) {
            const deptList = geom.deptNurses.get(dept) || [];
            if (!deptList.includes(p.nurse)) continue;
            for (const sh of geom.shifts) {
                if (dept === p.dept && sh === p.shift) continue;
                const cand = geom.varByKey.get(`${dept || ''}|${p.nurse}|${p.day}|${sh}`);
                const dom = cand ? domainsBefore.get(cand) : null;
                if (dom && dom.size === 1 && dom.has(1)) {
                    otherShift = { dept, shift: sh };
                    break;
                }
            }
            if (otherShift) break;
        }
        if (otherShift) {
            const shiftText = otherShift.dept && otherShift.dept !== p.dept
                ? `${formatDept(otherShift.dept)} ${otherShift.shift} shift`
                : `${otherShift.shift} shift`;
            reasons.push(`${nurse} is already on the ${shiftText}`);
            continue;
        }
        const fair = geom.fairnessByNurse.get(p.nurse);
        if (fair) {
            let assigned = 0;
            for (const [k, dom] of domainsBefore.entries()) {
                if (geom.parsedByVar.get(k)?.nurse === p.nurse && dom.size === 1 && dom.has(1)) assigned += 1;
            }
            if (assigned >= fair.ub) {
                reasons.push(`${nurse} has reached the maximum of ${fair.ub} shifts`);
                continue;
            }
        }
        reasons.push(`${nurse} is already ruled out`);
    }
    return reasons;
}

function buildNursePropagateSentence(frame, geom) {
    const con = frame.conDesc;
    const prunedEntries = [...frame.prunedByVar.entries()];
    const forcedOnes = frame.newlyForced.filter((f) => f.value === 1);
    const crossedOut = frame.newlyForced.filter((f) => f.value === 0);
    const causeVars = [];

    if (con?.kind === 'objectiveBound') {
        const ub = frame.objectiveBound ?? frame.metRequests;
        const inc = frame.incumbentObj;
        const cutoff = frame.objectiveCutoff ?? (inc !== null ? inc + 1 : null);
        if (forcedOnes.length > 0) {
            const desc = summarizeVarList(forcedOnes.map((f) => f.varName), geom, true);
            return {
                kind: 'bound',
                sentence: `Request bound: at most ${ub} requests can still be met. To beat the best roster of ${inc} (need at least ${cutoff}), force ${desc}.`,
                causeVars,
                groupVars: forcedOnes.map((f) => f.varName)
            };
        }
        const desc = summarizeVarList(prunedEntries.map(([vn]) => vn), geom, true);
        return {
            kind: 'bound',
            sentence: `Request bound: at most ${ub} requests can still be met. To beat ${inc} (need at least ${cutoff}), narrow ${desc}.`,
            causeVars,
            groupVars: prunedEntries.map(([vn]) => vn)
        };
    }

    if (con?.kind === 'shift') {
        const slotText = formatSlotPhrase(con);
        if (forcedOnes.length === 1) {
            const fn = forcedOnes[0].varName;
            const p = geom.parsedByVar.get(fn);
            const nurseName = capWord(p.nurse);
            const outInSlot = con.vars
                .filter((vn) => vn !== fn && geom.outNurses.has(geom.parsedByVar.get(vn)?.nurse))
                .map((vn) => capWord(geom.parsedByVar.get(vn).nurse));
            const outNote = outInSlot.length > 0 ? ` (${formatList(outInSlot)} ${outInSlot.length === 1 ? 'is' : 'are'} out)` : '';
            return {
                kind: 'forced',
                sentence: `${nurseName} is the only nurse left for ${slotText}${outNote}, forcing ${nurseName} onto ${slotText}.`,
                causeVars,
                groupVars: con.vars
            };
        }
        const chosenVar = con.vars.find((vn) => {
            const d = frame.domainsBefore.get(vn);
            return d && d.size === 1 && d.has(1);
        });
        if (chosenVar) causeVars.push(chosenVar);
        const chosenNurse = chosenVar ? capWord(geom.parsedByVar.get(chosenVar).nurse) : 'Another nurse';
        const crossedNurses = formatList(crossedOut.map((f) => capWord(geom.parsedByVar.get(f.varName).nurse)));
        return {
            kind: 'narrow',
            sentence: `${chosenNurse} already covers ${slotText}, so ${crossedNurses} cannot take ${slotText}.`,
            causeVars,
            groupVars: con.vars
        };
    }

    if (con?.kind === 'nurse_day') {
        const nurseName = capWord(con.nurse);
        const chosenVar = con.vars.find((vn) => {
            const d = frame.domainsBefore.get(vn);
            return d && d.size === 1 && d.has(1);
        });
        if (chosenVar) causeVars.push(chosenVar);
        const chosenPhrase = chosenVar ? formatSlotPhrase(geom.parsedByVar.get(chosenVar)) : `a shift on ${formatDayFull(con.day)}`;
        const crossedPhrases = formatList(crossedOut.map((f) => {
            const p = geom.parsedByVar.get(f.varName);
            return p.dept ? `${formatDept(p.dept)} ${p.shift} on ${formatDayFull(p.day)}` : `${formatDayFull(p.day)} ${p.shift}`;
        }), 'or');
        return {
            kind: 'narrow',
            sentence: `${nurseName} works ${chosenPhrase}, so ${nurseName} cannot take ${crossedPhrases}.`,
            causeVars,
            groupVars: con.vars
        };
    }

    if (con?.kind === 'dept_cap') {
        const nurseName = capWord(con.nurse);
        const deptName = formatDept(con.dept);
        for (const vn of con.vars) {
            const d = frame.domainsBefore.get(vn);
            if (d && d.size === 1 && d.has(1)) causeVars.push(vn);
        }
        if (crossedOut.length > 0) {
            const crossedText = summarizeVarList(crossedOut.map((f) => f.varName), geom, false);
            return {
                kind: 'narrow',
                sentence: `${nurseName} has reached the maximum of ${con.ub} ${deptName} shifts, crossing out ${crossedText}.`,
                causeVars,
                groupVars: con.vars
            };
        }
        const forcedText = summarizeVarList(forcedOnes.map((f) => f.varName), geom, false);
        return {
            kind: 'forced',
            sentence: `${nurseName} needs at least ${con.lb} ${deptName} shifts, forcing ${nurseName} onto ${forcedText}.`,
            causeVars,
            groupVars: con.vars
        };
    }

    if (con?.kind === 'fairness') {
        const nurseName = capWord(con.nurse);
        for (const vn of con.vars) {
            const d = frame.domainsBefore.get(vn);
            if (d && d.size === 1 && d.has(1)) causeVars.push(vn);
        }
        if (crossedOut.length > 0 && forcedOnes.length === 0) {
            const crossedText = summarizeVarList(crossedOut.map((f) => f.varName), geom, false);
            return {
                kind: 'narrow',
                sentence: `${nurseName} has reached the maximum of ${con.ub} shifts, so ${nurseName} is off for the rest of the roster (crossing out ${crossedText}).`,
                causeVars,
                groupVars: con.vars
            };
        }
        if (forcedOnes.length > 0) {
            const forcedText = summarizeVarList(forcedOnes.map((f) => f.varName), geom, false);
            return {
                kind: 'forced',
                sentence: `${nurseName} needs at least ${con.lb} shifts and must take ${forcedText}.`,
                causeVars,
                groupVars: con.vars
            };
        }
    }

    return {
        kind: forcedOnes.length > 0 ? 'forced' : 'narrow',
        sentence: `Rules narrow ${prunedEntries.length} shift ${prunedEntries.length === 1 ? 'option' : 'options'}.`,
        causeVars,
        groupVars: []
    };
}

function buildNurseConflictInfo(frame, geom) {
    const con = frame.conDesc;
    if (con?.kind === 'shift') {
        const slotText = formatSlotPhrase(con);
        const reasons = describeUncoveredReasons(con, frame.domainsBefore, geom);
        const detail = reasons.length > 0 ? `: ${formatList(reasons)}` : '';
        return {
            conflictVars: con.vars,
            sentence: `${slotText} has nobody left${detail}.`
        };
    }
    if (con?.kind === 'nurse_day') {
        return {
            conflictVars: con.vars,
            sentence: `${capWord(con.nurse)} would have to work more than one shift on ${formatDayFull(con.day)}.`
        };
    }
    if (con?.kind === 'dept_cap') {
        return {
            conflictVars: con.vars,
            sentence: `${capWord(con.nurse)} cannot stay within the limit of ${con.ub} ${formatDept(con.dept)} shifts.`
        };
    }
    if (con?.kind === 'fairness') {
        let assigned = 0;
        let possible = 0;
        for (const vn of con.vars) {
            const dom = frame.domainsBefore.get(vn);
            if (!dom) continue;
            if (dom.size === 1 && dom.has(1)) assigned += 1;
            if (dom.has(1)) possible += 1;
        }
        if (possible < con.lb) {
            return {
                conflictVars: con.vars,
                sentence: `${capWord(con.nurse)} can reach at most ${possible} ${possible === 1 ? 'shift' : 'shifts'}, below the minimum of ${con.lb}.`
            };
        }
        return {
            conflictVars: con.vars,
            sentence: `${capWord(con.nurse)} already has ${assigned} shifts, over the maximum of ${con.ub}.`
        };
    }
    return {
        conflictVars: [],
        sentence: 'No valid shift assignment fits the remaining rules.'
    };
}

function buildStartSentence(geom) {
    const dayCount = geom.days.length;
    const shiftCount = geom.shifts.length;
    const totalReqs = geom.requestVars.size;

    if (geom.hasDepartments) {
        const icuList = formatList((geom.deptNurses.get('icu') || []).filter((n) => !geom.floatNurses.has(n)).map(capWord));
        const erList = formatList((geom.deptNurses.get('er') || []).filter((n) => !geom.floatNurses.has(n)).map(capWord));
        const floatPart = geom.floatNurses.size > 0
            ? `, plus float nurse ${formatList([...geom.floatNurses].map(capWord))} (either department, at most 2 ER shifts)`
            : ' with no float nurse available';
        const outPart = geom.outNurses.size > 0
            ? ` ${formatList([...geom.outNurses].map(capWord))} ${geom.outNurses.size === 1 ? 'is' : 'are'} out sick.`
            : '';
        return `Start: cover ICU (${icuList}) and ER (${erList})${floatPart} across ${dayCount} days (day and night shifts, 1 nurse per shift, at most 1 shift a day).${outPart}`;
    }

    const nurseList = formatList(geom.allNurses.map(capWord));
    const sampleFair = geom.fairnessByNurse.values().next().value;
    const fairText = sampleFair ? `, ${sampleFair.lb} to ${sampleFair.ub} shifts each` : '';
    const objText = totalReqs > 0 ? `, maximizing ${totalReqs} shift requests` : '';
    return `Start: schedule ${nurseList} across ${dayCount} days and ${shiftCount} shifts (1 nurse per shift, at most 1 shift a day${fairText})${objText}.`;
}

export function buildNurseLesson(model, result, options = {}) {
    const geom = getNurseGeometry(model);
    if (!geom) return null;

    const rawSteps = result?.trace?.steps || [];
    const { initDomains, initReasons, frames, bestIncumbentFrame, exactnessIssues } = replayNurseRawTrace(model, rawSteps, geom);
    const lessonSteps = [];
    const rawToLessonIndex = new Map();
    const totalReqs = geom.requestVars.size;

    const pushLessonStep = (stepObj) => {
        const idx = lessonSteps.length;
        lessonSteps.push({ index: idx, ...stepObj });
        if (Array.isArray(stepObj.rawRange)) {
            const [a, b] = stepObj.rawRange;
            if (a >= 0) {
                for (let r = a; r <= b; r++) {
                    if (!rawToLessonIndex.has(r)) rawToLessonIndex.set(r, idx);
                }
            }
        }
        return idx;
    };

    pushLessonStep({
        kind: 'start',
        sentence: buildStartSentence(geom),
        rawRange: [-1, -1],
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        crossReasons: new Map(initReasons),
        prunedByVar: new Map(),
        newlyForced: [],
        causeVars: [],
        groupVars: [],
        conflictVars: [],
        restoredVars: [],
        metRequests: 0,
        coveredSlots: 0,
        incumbentObj: null,
        objectiveCutoff: null,
        activeVar: null,
        depth: 0
    });

    let endedWithRootInfeasible = false;

    for (let i = 0; i < frames.length; i++) {
        const f = frames[i];

        if (f.kind === 'propagate') {
            if (f.prunedByVar.size === 0) {
                rawToLessonIndex.set(f.rawIndex, Math.max(0, lessonSteps.length - 1));
                continue;
            }
            const info = buildNursePropagateSentence(f, geom);
            pushLessonStep({
                kind: info.kind,
                rawKind: f.kind,
                sentence: info.sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: f.prunedByVar,
                newlyForced: f.newlyForced,
                causeVars: info.causeVars,
                groupVars: info.groupVars,
                conflictVars: [],
                restoredVars: [],
                metRequests: f.metRequests,
                coveredSlots: f.coveredSlots,
                incumbentObj: f.incumbentObj,
                objectiveCutoff: f.objectiveCutoff ?? (f.incumbentObj !== null ? f.incumbentObj + 1 : null),
                activeVar: f.newlyForced[0]?.varName || [...f.prunedByVar.keys()][0] || null,
                depth: f.depth
            });
            continue;
        }

        if (f.kind === 'prune') {
            const ub = f.objectiveBound ?? f.metRequests;
            const inc = f.incumbentObj;
            const cutoff = f.objectiveCutoff ?? (inc !== null ? inc + 1 : null);
            pushLessonStep({
                kind: 'prune',
                rawKind: f.kind,
                sentence: `Branch cut by request bound: at most ${ub} requests can still be met here, which cannot beat the best roster of ${inc} (need at least ${cutoff}).`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: f.prunedByVar,
                newlyForced: f.newlyForced,
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                restoredVars: [],
                metRequests: f.metRequests,
                coveredSlots: f.coveredSlots,
                incumbentObj: f.incumbentObj,
                objectiveCutoff: cutoff,
                activeVar: null,
                depth: f.depth
            });
            continue;
        }

        if (f.kind === 'branch') {
            if (f.undoInfo) {
                const u = f.undoInfo;
                const fp = geom.parsedByVar.get(u.failedVar);
                const failedAction = fp
                    ? (u.failedVal === 1
                        ? `assigning ${capWord(fp.nurse)} to ${formatSlotPhrase(fp)}`
                        : `leaving ${capWord(fp.nurse)} off ${formatSlotPhrase(fp)}`)
                    : 'that choice';
                const restoredCount = u.restoredVars.length;
                const restoreNote = restoredCount > 0
                    ? `, restoring ${restoredCount} ${restoredCount === 1 ? 'option' : 'options'}`
                    : '';
                let undoSentence = '';
                if (u.prevKind === 'incumbent' && u.prevIncumbentVal !== null) {
                    undoSentence = `Saved the roster meeting ${u.prevIncumbentVal} requests. Undo ${failedAction} to search for a better roster.`;
                } else if (u.prevKind === 'prune' && u.incumbentAtUndo !== null) {
                    undoSentence = `That branch could not beat ${u.incumbentAtUndo} requests. Undo ${failedAction}${restoreNote}.`;
                } else {
                    undoSentence = `Undo ${failedAction}: that branch hit a dead end${restoreNote}.`;
                }

                pushLessonStep({
                    kind: 'backtrack',
                    sentence: undoSentence,
                    rawRange: [u.restoredRawIndex, u.restoredRawIndex],
                    counterRawIndex: Math.max(0, f.rawIndex - 1),
                    domains: u.restoredDomains,
                    guesses: u.restoredGuesses,
                    crossReasons: u.restoredReasons,
                    prunedByVar: new Map(),
                    newlyForced: [],
                    causeVars: [],
                    groupVars: [],
                    conflictVars: [],
                    restoredVars: u.restoredVars,
                    metRequests: computeMetRequests(u.restoredDomains, geom.requestVars),
                    coveredSlots: computeCoveredSlots(u.restoredDomains, geom),
                    incumbentObj: u.incumbentAtUndo,
                    objectiveCutoff: u.incumbentAtUndo !== null ? u.incumbentAtUndo + 1 : null,
                    activeVar: u.failedVar,
                    depth: u.targetDepth
                });
            }

            const bp = geom.parsedByVar.get(f.branchVar);
            const nurseName = bp ? capWord(bp.nurse) : f.branchVar;
            const slotPhrase = bp ? formatSlotPhrase(bp) : 'that shift';
            const reqTag = geom.requestVars.has(f.branchVar) ? ' (requested)' : '';
            let guessSentence = '';
            if (f.undoInfo) {
                guessSentence = f.branchVal === 1
                    ? `Try the other choice: assign ${nurseName} to ${slotPhrase}${reqTag}.`
                    : `Try the other choice: leave ${nurseName} off ${slotPhrase}${reqTag}.`;
            } else {
                guessSentence = f.branchVal === 1
                    ? `No shift is forced yet. Try assigning ${nurseName} to ${slotPhrase}${reqTag}.`
                    : `No shift is forced yet. Try leaving ${nurseName} off ${slotPhrase}${reqTag}.`;
            }

            const shortLabel = bp ? `${capWord(bp.nurse)} ${formatSlotShort(bp, geom.twoShift)}=${f.branchVal}` : `${f.branchVar}=${f.branchVal}`;
            const stepIdx = pushLessonStep({
                kind: 'guess',
                sentence: guessSentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                restoredVars: [],
                metRequests: f.metRequests,
                coveredSlots: f.coveredSlots,
                incumbentObj: f.incumbentObj,
                objectiveCutoff: f.incumbentObj !== null ? f.incumbentObj + 1 : null,
                activeVar: f.branchVar,
                depth: f.depth,
                branchVar: f.branchVar,
                branchVal: f.branchVal,
                branchLabel: shortLabel,
                branchDepth: f.branchDepth
            });
            rawToLessonIndex.set(f.rawIndex, stepIdx);
            continue;
        }

        if (f.kind === 'incumbent') {
            const val = f.incumbentValue;
            pushLessonStep({
                kind: 'incumbent',
                sentence: `Found a roster meeting ${val} of ${totalReqs} requests; from now on any branch that cannot beat ${val} (meeting at least ${val + 1}) is cut.`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                restoredVars: [],
                metRequests: val,
                coveredSlots: f.coveredSlots,
                incumbentObj: val,
                incumbentValue: val,
                objectiveCutoff: val + 1,
                activeVar: null,
                depth: f.depth
            });
            continue;
        }

        if (f.kind === 'solution') {
            pushLessonStep({
                kind: 'solution',
                sentence: `Solved! All ${geom.totalSlots} shifts are covered and every nurse meets every rule.`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                restoredVars: [],
                metRequests: f.metRequests,
                coveredSlots: f.coveredSlots,
                incumbentObj: f.incumbentObj,
                objectiveCutoff: null,
                activeVar: null,
                depth: f.depth,
                isSolution: true
            });
            continue;
        }

        if (f.kind === 'conflict') {
            const info = buildNurseConflictInfo(f, geom);
            const isRootInfeasibleEnd = !result?.trace?.truncated
                && result?.status === 'INFEASIBLE'
                && f.depth === 0
                && i === frames.length - 1;
            if (isRootInfeasibleEnd) endedWithRootInfeasible = true;
            pushLessonStep({
                kind: isRootInfeasibleEnd ? 'infeasible' : 'conflict',
                rawKind: f.kind,
                sentence: isRootInfeasibleEnd
                    ? `No solution: ${info.sentence}`
                    : `Dead end: ${info.sentence}`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: info.conflictVars,
                conflictVars: info.conflictVars,
                restoredVars: [],
                metRequests: f.metRequests,
                coveredSlots: f.coveredSlots,
                incumbentObj: f.incumbentObj,
                objectiveCutoff: f.incumbentObj !== null ? f.incumbentObj + 1 : null,
                activeVar: info.conflictVars[0] || null,
                depth: f.depth,
                isInfeasible: isRootInfeasibleEnd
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
                crossReasons: lastFrame.crossReasons,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                restoredVars: [],
                metRequests: lastFrame.metRequests,
                coveredSlots: lastFrame.coveredSlots,
                incumbentObj: lastFrame.incumbentObj,
                objectiveCutoff: lastFrame.incumbentObj !== null ? lastFrame.incumbentObj + 1 : null,
                activeVar: null,
                depth: lastFrame.depth
            });
        }
    } else if (result?.status === 'OPTIMAL' && geom.hasObjective && bestIncumbentFrame) {
        const val = bestIncumbentFrame.incumbentValue;
        pushLessonStep({
            kind: 'solution',
            sentence: `Proved optimal! Every remaining branch was cut or hit a dead end, so the best roster meets ${val} of ${totalReqs} requests.`,
            rawRange: [bestIncumbentFrame.rawIndex, bestIncumbentFrame.rawIndex],
            counterRawIndex: Math.max(0, rawSteps.length - 1),
            domains: bestIncumbentFrame.domains,
            guesses: bestIncumbentFrame.guesses,
            crossReasons: bestIncumbentFrame.crossReasons,
            prunedByVar: new Map(),
            newlyForced: [],
            causeVars: [],
            groupVars: [],
            conflictVars: [],
            restoredVars: [],
            metRequests: val,
            coveredSlots: bestIncumbentFrame.coveredSlots,
            incumbentObj: val,
            objectiveCutoff: null,
            activeVar: null,
            depth: bestIncumbentFrame.depth,
            isSolution: true
        });
    } else if (result?.status === 'INFEASIBLE' && !endedWithRootInfeasible) {
        const lastFrame = frames[frames.length - 1];
        pushLessonStep({
            kind: 'infeasible',
            sentence: 'No solution: every remaining branch hit a dead end, proving no valid roster exists.',
            rawRange: [lastFrame ? lastFrame.rawIndex : -1, lastFrame ? lastFrame.rawIndex : -1],
            domains: lastFrame ? lastFrame.domains : cloneDomainMap(initDomains),
            guesses: lastFrame ? lastFrame.guesses : new Map(),
            crossReasons: lastFrame ? lastFrame.crossReasons : new Map(initReasons),
            prunedByVar: new Map(),
            newlyForced: [],
            causeVars: [],
            groupVars: [],
            conflictVars: [],
            restoredVars: [],
            metRequests: lastFrame ? lastFrame.metRequests : 0,
            coveredSlots: lastFrame ? lastFrame.coveredSlots : 0,
            incumbentObj: null,
            objectiveCutoff: null,
            activeVar: null,
            depth: 0,
            isInfeasible: true
        });
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result?.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'nurse';
    timeline.nurseGeom = geom;
    timeline.scenarioKey = options.scenarioKey || 'basic';
    timeline.floatAvailable = Boolean(options.floatAvailable);
    return timeline;
}
