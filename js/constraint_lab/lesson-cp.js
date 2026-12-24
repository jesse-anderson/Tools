// Builds an exact, plain-English teaching lesson from a CP Sudoku engine trace.
// Every candidate set and sentence comes strictly from the engine's trace payloads.

import { createLessonTimeline, formatList } from './lesson.js';

const CELL_RE = /^r(\d+)c(\d+)$/;

export function parseCellName(name) {
    const m = CELL_RE.exec(String(name || ''));
    if (!m) return null;
    return { r: Number(m[1]), c: Number(m[2]) };
}

export function formatCellName(name) {
    const pos = parseCellName(name);
    if (!pos) return String(name);
    return `row ${pos.r + 1}, column ${pos.c + 1}`;
}

export function formatCellCompact(name) {
    const pos = parseCellName(name);
    if (!pos) return String(name);
    return `row ${pos.r + 1}, col ${pos.c + 1}`;
}

export function getSudokuGeometry(model) {
    const vars = model?.variables || [];
    let maxR = -1;
    let maxC = -1;
    for (const v of vars) {
        const pos = parseCellName(v.name);
        if (pos) {
            if (pos.r > maxR) maxR = pos.r;
            if (pos.c > maxC) maxC = pos.c;
        }
    }
    const gridSize = Math.max(maxR, maxC) + 1;
    const boxSize = Math.round(Math.sqrt(gridSize));
    if (gridSize < 4 || boxSize * boxSize !== gridSize) return null;
    return { gridSize, boxSize };
}

export function describeSudokuConstraint(model, constraintIndex, geom) {
    const con = model?.constraints?.[constraintIndex];
    if (!con || !Array.isArray(con.vars) || con.vars.length === 0) return null;
    const coords = con.vars.map(parseCellName).filter(Boolean);
    if (coords.length !== con.vars.length) return null;

    const allSameRow = coords.every((p) => p.r === coords[0].r);
    if (allSameRow) {
        const num = coords[0].r + 1;
        return { kind: 'row', num, label: `row ${num}`, title: `Row ${num}`, cells: [...con.vars] };
    }
    const allSameCol = coords.every((p) => p.c === coords[0].c);
    if (allSameCol) {
        const num = coords[0].c + 1;
        return { kind: 'col', num, label: `column ${num}`, title: `Column ${num}`, cells: [...con.vars] };
    }
    const br = Math.floor(coords[0].r / geom.boxSize);
    const bc = Math.floor(coords[0].c / geom.boxSize);
    const boxesPerRow = geom.gridSize / geom.boxSize;
    const num = br * boxesPerRow + bc + 1;
    return { kind: 'box', num, label: `box ${num}`, title: `Box ${num}`, cells: [...con.vars] };
}

function cloneDomainMap(m) {
    const out = new Map();
    for (const [k, s] of m.entries()) out.set(k, new Set(s));
    return out;
}

function sortedVals(set) {
    return set ? [...set].sort((a, b) => a - b) : [];
}

function formatCellList(cells) {
    const names = cells.map(formatCellName);
    if (names.length === 0) return '';
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} and ${names[1]}`;
    return `${names.slice(0, -1).join('; ')}; and ${names[names.length - 1]}`;
}

function formatForcedList(forcedEntries) {
    const parts = forcedEntries.map((f) => `${formatCellName(f.cell)} to ${f.value}`);
    if (parts.length === 0) return '';
    if (parts.length === 1) return parts[0];
    if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
    return `${parts.slice(0, -1).join('; ')}; and ${parts[parts.length - 1]}`;
}

function countGivens(model) {
    let count = 0;
    for (const v of model?.variables || []) {
        if (v.min === v.max) count += 1;
    }
    return count;
}

// Replay every raw trace step once, checking domain sizes against payload.domainSizes.
// Never recomputes candidates when the engine omits pruned entries on a conflict step.
function replaySudokuRawTrace(model, rawSteps, geom) {
    const initDomains = new Map();
    const givens = new Map();
    for (const v of model.variables || []) {
        const s = new Set();
        for (let d = v.min; d <= v.max; d++) s.add(d);
        initDomains.set(v.name, s);
        if (v.min === v.max) givens.set(v.name, v.min);
    }

    const stack = [{
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        branchVar: null,
        branchVal: null,
        branchChoices: [],
        rawIndex: -1,
        lastRawIndex: -1
    }];

    let current = {
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map()
    };
    stack[0] = {
        ...stack[0],
        domains: cloneDomainMap(initDomains)
    };

    const frames = [];
    const exactnessIssues = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const depth = typeof p.depth === 'number' ? p.depth : current.depth;
        const domainsBefore = cloneDomainMap(current.domains);
        const guessesBefore = new Map(current.guesses);
        const prevDepth = current.depth;

        let undoInfo = null;
        let frameDomains = null;
        let frameGuesses = null;
        const prunedByCell = new Map();
        const newlyForced = [];
        const untracedCounts = new Map();
        const emptyCells = [];

        if (s.kind === 'branch') {
            let failedBranch = null;
            if (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                while (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                    const popped = stack.pop();
                    if (popped.depth === depth + 1) failedBranch = popped;
                }
                const restoredSnap = stack[stack.length - 1];
                const restoredByCell = new Map();
                const prevFrame = frames[frames.length - 1];
                const prevShownDomains = prevFrame ? prevFrame.domains : domainsBefore;
                for (const [vn, restDom] of restoredSnap.domains.entries()) {
                    const prevDom = prevShownDomains.get(vn);
                    const restoredDigits = [];
                    for (const d of restDom) {
                        if (!prevDom || !prevDom.has(d)) restoredDigits.push(d);
                    }
                    if (restoredDigits.length > 0) {
                        restoredByCell.set(vn, restoredDigits.sort((a, b) => a - b));
                    }
                }
                undoInfo = {
                    targetDepth: depth,
                    fromDepth: prevDepth,
                    restoredRawIndex: restoredSnap.lastRawIndex,
                    failedVar: failedBranch?.branchVar || p.variable,
                    failedVal: failedBranch?.branchVal,
                    restoredDomains: cloneDomainMap(restoredSnap.domains),
                    restoredGuesses: new Map(restoredSnap.guesses),
                    restoredByCell,
                    nextVar: p.variable,
                    nextVal: p.value
                };
            }

            const base = stack[stack.length - 1];
            const choicesBefore = sortedVals(base.domains.get(p.variable));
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
                branchChoices: choicesBefore,
                rawIndex: i,
                lastRawIndex: i
            });
            frameDomains = cloneDomainMap(nextDomains);
            frameGuesses = new Map(nextGuesses);
            frames.push({
                rawIndex: i,
                rawStep: s,
                kind: s.kind,
                depth: depth + 1,
                branchDepth: depth,
                region: null,
                domainsBefore: cloneDomainMap(base.domains),
                domains: frameDomains,
                guesses: frameGuesses,
                prunedByCell,
                newlyForced,
                emptyCells,
                untracedCounts,
                branchVar: p.variable,
                branchVal: p.value,
                branchChoices: choicesBefore,
                undoInfo
            });
            continue;
        }

        if (s.kind === 'propagate') {
            if (Array.isArray(p.pruned)) {
                for (const [vn, removed] of p.pruned) {
                    const dom = current.domains.get(vn);
                    if (!dom || !Array.isArray(removed)) continue;
                    const beforeSize = dom.size;
                    const actualRemoved = [];
                    for (const val of removed) {
                        if (dom.delete(val)) actualRemoved.push(val);
                    }
                    if (actualRemoved.length > 0) {
                        prunedByCell.set(vn, actualRemoved.sort((a, b) => a - b));
                        if (beforeSize > 1 && dom.size === 1) {
                            newlyForced.push({ cell: vn, value: [...dom][0] });
                        }
                    }
                }
            }
            // Keep the top stack entry synced with root/depth propagations before the next child branch.
            stack[stack.length - 1].domains = cloneDomainMap(current.domains);
            stack[stack.length - 1].lastRawIndex = i;
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
        } else if (s.kind === 'conflict') {
            // Keep exact pre-failing-propagation domains; only flag the cell(s) the engine emptied.
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
            if (p.domainSizes) {
                for (const [vn, expectedSize] of Object.entries(p.domainSizes)) {
                    if (expectedSize === 0 && frameDomains.has(vn)) {
                        emptyCells.push(vn);
                    }
                }
            }
        } else {
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
        }

        // Cross-check non-conflict steps against engine domainSizes to catch any untraced delta.
        if (s.kind !== 'conflict' && p.domainSizes) {
            for (const [vn, expectedSize] of Object.entries(p.domainSizes)) {
                const dom = frameDomains.get(vn);
                if (dom && dom.size !== expectedSize) {
                    untracedCounts.set(vn, expectedSize);
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'domain_size_mismatch',
                        cell: vn,
                        reconstructedSize: dom.size,
                        expectedSize
                    });
                }
            }
        }

        const region = p.constraintIndex !== undefined
            ? describeSudokuConstraint(model, p.constraintIndex, geom)
            : null;

        frames.push({
            rawIndex: i,
            rawStep: s,
            kind: s.kind,
            depth: current.depth,
            region,
            domainsBefore,
            domains: frameDomains,
            guesses: frameGuesses,
            prunedByCell,
            newlyForced,
            emptyCells,
            untracedCounts,
            undoInfo: null
        });
    }

    return { initDomains, givens, frames, exactnessIssues };
}

function getEarlierRuledOut(frame, geom, cell, forcedValue, accountedDigits) {
    const domBefore = frame.domainsBefore.get(cell);
    const accounted = new Set(accountedDigits);
    const out = [];
    for (let d = 1; d <= geom.gridSize; d++) {
        if (d === forcedValue || accounted.has(d)) continue;
        if (!domBefore || !domBefore.has(d)) out.push(d);
    }
    return out;
}

function formatEarlierClause(digits) {
    if (!digits || digits.length === 0) return '';
    const verb = digits.length === 1 ? 'was' : 'were';
    return `${formatList(digits)} ${verb} already ruled out`;
}

function buildSinglePropagateSentence(frame, geom) {
    const region = frame.region;
    const regionTitle = region ? region.title : 'This group';
    const regionLabel = region ? region.label : 'this group';
    const prunedEntries = [...frame.prunedByCell.entries()];
    const allRemoved = [...new Set(prunedEntries.flatMap(([, vals]) => vals))].sort((a, b) => a - b);
    const usedRegin = String(frame.rawStep?.note || '').includes('Regin');

    // Collect every cell already fixed in this group before this step, and those matching removed digits.
    const allFixedBeforeCells = [];
    const allFixedBeforeDigits = [];
    const causeCells = [];
    const fixedBeforeRemovedSet = new Set();
    if (region) {
        for (const vn of region.cells) {
            const dom = frame.domainsBefore.get(vn);
            if (dom && dom.size === 1) {
                const digit = [...dom][0];
                allFixedBeforeCells.push(vn);
                allFixedBeforeDigits.push(digit);
                if (allRemoved.includes(digit)) {
                    causeCells.push(vn);
                    fixedBeforeRemovedSet.add(digit);
                }
            }
        }
    }
    allFixedBeforeDigits.sort((a, b) => a - b);

    const forcedByCell = new Map(frame.newlyForced.map((f) => [f.cell, f.value]));
    const forcedDigitsInStep = new Set(frame.newlyForced.map((f) => f.value));
    const narrowedOnlyCells = prunedEntries.map(([vn]) => vn).filter((vn) => !forcedByCell.has(vn));
    const beforeTaken = allRemoved.filter((d) => fixedBeforeRemovedSet.has(d));
    const cascadeRemoved = allRemoved.filter((d) => !fixedBeforeRemovedSet.has(d) && forcedDigitsInStep.has(d));
    const isReginLockedGroup = usedRegin && allRemoved.some((d) => !fixedBeforeRemovedSet.has(d) && !forcedDigitsInStep.has(d));
    const digitList = formatList(allRemoved);

    let sentence = '';
    let finalCauseCells = causeCells;

    if (isReginLockedGroup) {
        if (prunedEntries.length === 1) {
            const [cell, vals] = prunedEntries[0];
            const rem = sortedVals(frame.domains.get(cell));
            if (rem.length === 1) {
                const earlier = getEarlierRuledOut(frame, geom, cell, rem[0], vals);
                const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${formatList(vals)}${earlierPart}, so ${formatCellName(cell)} must be ${rem[0]}.`;
            } else {
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${formatList(vals)}, leaving ${formatList(rem, 'or')} in ${formatCellName(cell)}.`;
            }
        } else if (frame.newlyForced.length === 1) {
            const nf = frame.newlyForced[0];
            const cellRemoved = frame.prunedByCell.get(nf.cell) || [];
            const earlier = getEarlierRuledOut(frame, geom, nf.cell, nf.value, cellRemoved);
            if (cellRemoved.length === allRemoved.length) {
                const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
                const narrowNote = narrowedOnlyCells.length > 0
                    ? ` (also narrowing ${formatCellList(narrowedOnlyCells)})`
                    : '';
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, so ${formatCellName(nf.cell)} must be ${nf.value}${narrowNote}.`;
            } else {
                const earlierPart = earlier.length > 0 ? ' (with other digits already ruled out earlier)' : '';
                if (narrowedOnlyCells.length > 0) {
                    sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)} and narrowing ${formatCellList(narrowedOnlyCells)}.`;
                } else {
                    sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}.`;
                }
            }
        } else if (frame.newlyForced.length > 1) {
            const anyEarlier = frame.newlyForced.some((nf) => getEarlierRuledOut(frame, geom, nf.cell, nf.value, allRemoved).length > 0);
            const earlierPart = anyEarlier ? ' (with other digits already ruled out earlier)' : '';
            if (narrowedOnlyCells.length > 0) {
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}, and narrowing ${formatCellList(narrowedOnlyCells)}.`;
            } else {
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}.`;
            }
        } else {
            sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList} from ${formatCellList(narrowedOnlyCells)}.`;
        }
    } else if (cascadeRemoved.length > 0 && beforeTaken.length > 0) {
        // Distinguish cells forced directly by already-placed digits from cells forced by the chain.
        const initialTriggers = frame.newlyForced.filter((f) => {
            const pruned = frame.prunedByCell.get(f.cell) || [];
            return pruned.length > 0 && pruned.every((d) => fixedBeforeRemovedSet.has(d));
        });
        const triggerSet = new Set(initialTriggers.map((f) => f.cell));
        const chainedForced = frame.newlyForced.filter((f) => !triggerSet.has(f.cell));
        const triggers = initialTriggers.length > 0 ? initialTriggers : frame.newlyForced;
        const followForced = initialTriggers.length > 0 ? chainedForced : [];
        const hasMultiHop = chainedForced.some((f) => cascadeRemoved.includes(f.value));

        const groupDigits = allFixedBeforeDigits.length > 0 ? allFixedBeforeDigits : beforeTaken;
        if (allFixedBeforeDigits.length > 0) finalCauseCells = allFixedBeforeCells;

        let lead = '';
        if (triggers.length === 1) {
            const earlier = getEarlierRuledOut(frame, geom, triggers[0].cell, triggers[0].value, groupDigits);
            const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
            lead = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, forcing ${formatForcedList(triggers)}`;
        } else {
            const anyEarlier = triggers.some((t) => getEarlierRuledOut(frame, geom, t.cell, t.value, groupDigits).length > 0);
            const earlierPart = anyEarlier ? ' (with other digits already ruled out earlier)' : '';
            lead = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, forcing ${formatForcedList(triggers)}`;
        }

        if (hasMultiHop) {
            const tailParts = [];
            if (followForced.length > 0) tailParts.push(`force ${formatForcedList(followForced)}`);
            if (narrowedOnlyCells.length > 0) tailParts.push(`narrow ${formatCellList(narrowedOnlyCells)}`);
            const tail = tailParts.length > 0 ? ` to ${tailParts.join(' and ')}` : '';
            sentence = `${lead}, which cascades in ${regionLabel}${tail}.`;
        } else if (followForced.length > 0 && narrowedOnlyCells.length > 0) {
            const sep = followForced.length > 1 ? ', and' : ' and';
            sentence = `${lead}, which also rules out ${formatList(cascadeRemoved)} in ${regionLabel}, forcing ${formatForcedList(followForced)}${sep} narrowing ${formatCellList(narrowedOnlyCells)}.`;
        } else if (followForced.length > 0) {
            sentence = `${lead}, which also rules out ${formatList(cascadeRemoved)} in ${regionLabel} and forces ${formatForcedList(followForced)}.`;
        } else if (narrowedOnlyCells.length > 0) {
            sentence = `${lead}, which also crosses ${formatList(cascadeRemoved)} off ${formatCellList(narrowedOnlyCells)}.`;
        } else {
            sentence = `${lead} in ${regionLabel}.`;
        }
    } else if (prunedEntries.length === 1) {
        const [cell, vals] = prunedEntries[0];
        const rem = sortedVals(frame.domains.get(cell));
        if (rem.length === 1) {
            const groupDigits = allFixedBeforeDigits.length > 0 ? allFixedBeforeDigits : vals;
            if (allFixedBeforeDigits.length > 0) finalCauseCells = allFixedBeforeCells;
            const earlier = getEarlierRuledOut(frame, geom, cell, rem[0], groupDigits);
            const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
            sentence = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, so ${formatCellName(cell)} must be ${rem[0]}.`;
        } else if (rem.length <= 4) {
            sentence = `${regionTitle} already has ${formatList(vals)}, so ${formatCellName(cell)} can only be ${formatList(rem, 'or')}.`;
        } else {
            const pronoun = vals.length === 1 ? 'it' : 'them';
            sentence = `${regionTitle} already has ${formatList(vals)}, crossing ${pronoun} off ${formatCellName(cell)} (leaving ${formatList(rem, 'or')}).`;
        }
    } else if (frame.newlyForced.length > 0) {
        const groupDigits = allFixedBeforeDigits.length > 0
            ? allFixedBeforeDigits
            : (beforeTaken.length > 0 ? beforeTaken : allRemoved);
        if (allFixedBeforeDigits.length > 0) finalCauseCells = allFixedBeforeCells;

        if (frame.newlyForced.length === 1) {
            const nf = frame.newlyForced[0];
            const earlier = getEarlierRuledOut(frame, geom, nf.cell, nf.value, groupDigits);
            const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
            const narrowNote = narrowedOnlyCells.length > 0
                ? ` (also narrowing ${formatCellList(narrowedOnlyCells)})`
                : '';
            sentence = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, so ${formatCellName(nf.cell)} must be ${nf.value}${narrowNote}.`;
        } else {
            const anyEarlier = frame.newlyForced.some((nf) => getEarlierRuledOut(frame, geom, nf.cell, nf.value, groupDigits).length > 0);
            const earlierPart = anyEarlier ? ' (with other digits already ruled out earlier)' : '';
            if (narrowedOnlyCells.length > 0) {
                sentence = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}, and narrowing ${formatCellList(narrowedOnlyCells)}.`;
            } else {
                sentence = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}.`;
            }
        }
    } else {
        const knownDigits = beforeTaken.length > 0 ? beforeTaken : allRemoved;
        const knownList = formatList(knownDigits);
        const pronoun = knownDigits.length === 1 ? 'it' : 'them';
        sentence = `${regionTitle} already has ${knownList}, crossing ${pronoun} off ${formatCellList(narrowedOnlyCells)}.`;
    }

    return {
        kind: frame.newlyForced.length > 0 ? 'forced' : 'narrow',
        sentence,
        causeCells: finalCauseCells,
        regionCells: region ? region.cells : [],
        regionKind: region ? region.kind : null,
        regionLabel: region ? region.label : '',
        forcedByCell
    };
}

function buildConflictSentence(frame) {
    const region = frame.region;
    const regionLabel = region ? region.label : 'this group';
    const regionTitle = region ? region.title : 'This group';
    const empty = frame.emptyCells;

    if (empty.length > 0) {
        const target = empty[0];
        const beforeDom = sortedVals(frame.domainsBefore.get(target));
        const collidingCells = [];
        const fixedBeforeDigits = new Set();
        if (region) {
            for (const vn of region.cells) {
                if (vn === target) continue;
                const d = frame.domainsBefore.get(vn);
                if (d && d.size === 1) {
                    const val = [...d][0];
                    if (beforeDom.includes(val)) {
                        collidingCells.push({ cell: vn, digit: val });
                        fixedBeforeDigits.add(val);
                    }
                }
            }
        }
        if (beforeDom.length === 1 && collidingCells.length >= 1) {
            const other = collidingCells[0];
            return {
                sentence: `Dead end in ${regionLabel}: both ${formatCellName(other.cell)} and ${formatCellName(target)} must be ${other.digit}, leaving ${formatCellName(target)} with no valid digit.`,
                causeCells: collidingCells.map((c) => c.cell)
            };
        }
        const allAlreadyFixed = beforeDom.length > 0 && beforeDom.every((d) => fixedBeforeDigits.has(d));
        if (allAlreadyFixed) {
            const digits = formatList(beforeDom);
            return {
                sentence: `Dead end in ${regionLabel}: ${digits} ${beforeDom.length === 1 ? 'is' : 'are'} already taken in ${regionLabel}, leaving ${formatCellName(target)} with no valid digit.`,
                causeCells: collidingCells.map((c) => c.cell)
            };
        }
        if (beforeDom.length > 0) {
            return {
                sentence: `Dead end in ${regionLabel}: keeping all digits distinct in ${regionLabel} leaves ${formatCellName(target)} (only ${formatList(beforeDom, 'or')}) with no valid digit.`,
                causeCells: collidingCells.map((c) => c.cell)
            };
        }
        return {
            sentence: `Dead end in ${regionLabel}: ${formatCellName(target)} has no valid digit left.`,
            causeCells: []
        };
    }

    return {
        sentence: `Dead end in ${regionLabel}: ${regionTitle} no longer has enough distinct digits to fill every cell.`,
        causeCells: []
    };
}

export function buildSudokuLesson(model, result) {
    const geom = getSudokuGeometry(model);
    if (!geom) return null;

    const rawSteps = result?.trace?.steps || [];
    const { initDomains, givens, frames, exactnessIssues } = replaySudokuRawTrace(model, rawSteps, geom);
    const lessonSteps = [];
    const rawToLessonIndex = new Map();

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

    const clueCount = countGivens(model);
    const emptyCount = (model.variables || []).length - clueCount;
    pushLessonStep({
        kind: 'start',
        sentence: `Start: ${clueCount} clues are placed on this ${geom.gridSize}x${geom.gridSize} board. Each of the ${emptyCount} empty cells starts with digits 1 through ${geom.gridSize} as candidates.`,
        rawRange: [-1, -1],
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        prunedByCell: new Map(),
        newlyForced: [],
        causeCells: [],
        regionCells: [],
        focusCells: [],
        emptyCells: [],
        restoredByCell: new Map(),
        untracedCounts: new Map(),
        activeVar: null,
        depth: 0
    });

    // Emit one single-group lesson step per effective propagate event.
    // Skip propagate events that remove nothing or only repeat removals already shown.
    const emitSinglePropagate = (f) => {
        const info = buildSinglePropagateSentence(f, geom);
        pushLessonStep({
            kind: info.kind,
            rawKind: f.kind,
            sentence: info.sentence,
            rawRange: [f.rawIndex, f.rawIndex],
            domains: f.domains,
            guesses: f.guesses,
            prunedByCell: f.prunedByCell,
            newlyForced: f.newlyForced,
            causeCells: info.causeCells,
            regionCells: info.regionCells,
            regionKind: info.regionKind,
            regionLabel: info.regionLabel,
            focusCells: f.newlyForced.map((nf) => nf.cell),
            emptyCells: [],
            restoredByCell: new Map(),
            untracedCounts: f.untracedCounts,
            activeVar: f.newlyForced[0]?.cell || null,
            depth: f.depth
        });
    };

    for (let i = 0; i < frames.length; i++) {
        const f = frames[i];

        if (f.kind === 'propagate') {
            if (f.prunedByCell.size === 0) {
                rawToLessonIndex.set(f.rawIndex, Math.max(0, lessonSteps.length - 1));
                continue;
            }
            emitSinglePropagate(f);
            continue;
        }

        if (f.kind === 'branch') {
            if (f.undoInfo) {
                const u = f.undoInfo;
                const restoredCount = u.restoredByCell.size;
                const failedName = formatCellName(u.failedVar);
                const failedValText = u.failedVal !== undefined ? `trying ${u.failedVal}` : 'that guess';
                const restoreNote = restoredCount > 0
                    ? ` and restore candidates in ${restoredCount} ${restoredCount === 1 ? 'cell' : 'cells'}`
                    : '';
                pushLessonStep({
                    kind: 'backtrack',
                    sentence: `Undo back to ${failedName}: ${failedValText} hit a dead end, so back up${restoreNote}.`,
                    rawRange: [u.restoredRawIndex, u.restoredRawIndex],
                    counterRawIndex: Math.max(0, f.rawIndex - 1),
                    domains: u.restoredDomains,
                    guesses: u.restoredGuesses,
                    prunedByCell: new Map(),
                    newlyForced: [],
                    causeCells: [],
                    regionCells: [],
                    focusCells: [u.failedVar],
                    emptyCells: [],
                    restoredByCell: u.restoredByCell,
                    untracedCounts: new Map(),
                    activeVar: u.failedVar,
                    depth: u.targetDepth
                });
            }

            const choicesText = formatList(f.branchChoices, 'or');
            const targetName = formatCellName(f.branchVar);
            const sentence = f.undoInfo
                ? `Try the next choice for ${targetName}: set it to ${f.branchVal} (choices were ${choicesText}).`
                : `Stuck: no cell is forced. ${targetName[0].toUpperCase()}${targetName.slice(1)} has the fewest choices (${choicesText}), so try ${f.branchVal}.`;

            const branchStepIdx = pushLessonStep({
                kind: 'guess',
                sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByCell: new Map(),
                newlyForced: [],
                causeCells: [],
                regionCells: [],
                focusCells: [f.branchVar],
                emptyCells: [],
                restoredByCell: new Map(),
                untracedCounts: f.untracedCounts,
                activeVar: f.branchVar,
                depth: f.depth,
                branchVar: f.branchVar,
                branchVal: f.branchVal,
                branchDepth: f.branchDepth
            });
            rawToLessonIndex.set(f.rawIndex, branchStepIdx);
            continue;
        }

        if (f.kind === 'conflict') {
            const info = buildConflictSentence(f);
            pushLessonStep({
                kind: 'conflict',
                sentence: info.sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByCell: new Map(),
                newlyForced: [],
                causeCells: info.causeCells,
                regionCells: f.region ? f.region.cells : [],
                focusCells: f.emptyCells,
                emptyCells: f.emptyCells,
                restoredByCell: new Map(),
                untracedCounts: new Map(),
                activeVar: f.emptyCells[0] || null,
                depth: f.depth
            });
            continue;
        }

        if (f.kind === 'solution') {
            pushLessonStep({
                kind: 'solution',
                sentence: `Solved! Every row, column, and box contains digits 1 through ${geom.gridSize} once, with no contradictions.`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByCell: new Map(),
                newlyForced: [],
                causeCells: [],
                regionCells: [],
                focusCells: [],
                emptyCells: [],
                restoredByCell: new Map(),
                untracedCounts: new Map(),
                activeVar: null,
                depth: f.depth,
                isSolution: true
            });
            continue;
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
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. The solver finished with status ${result.status}; switch to Regin's stronger rule in "Under the hood" to finish in far fewer steps.`,
                rawRange: [truncRaw, truncRaw],
                counterRawIndex: lastFrame.rawIndex,
                domains: lastFrame.domains,
                guesses: lastFrame.guesses,
                prunedByCell: new Map(),
                newlyForced: [],
                causeCells: [],
                regionCells: [],
                focusCells: [],
                emptyCells: lastFrame.emptyCells,
                restoredByCell: new Map(),
                untracedCounts: new Map(),
                activeVar: null,
                depth: lastFrame.depth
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
    timeline.geom = geom;
    timeline.givens = givens;
    return timeline;
}
