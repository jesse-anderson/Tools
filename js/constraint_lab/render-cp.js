// Renders Constraint Programming (CP) teaching boards with exact pencil marks,
// plain-English search trees, N-Queens / Worker matrices, and pairwise-vs-Regin comparisons.

import { el, svgEl, clear } from './dom.js';
import { extractPrunedEntries } from './lesson.js';
import { formatCellCompact, formatCellName, parseAssignVar } from './lesson-cp.js';
import { renderNurseLessonBoard } from './render-nurse.js';
import { renderOvenLessonBoard } from './render-oven.js';

// Reconstruct candidate domains and branch assignments up to stepIdx for non-Sudoku CP presets.
// Never substitutes finalAssignment unless this exact step reached that solution or optimal incumbent.
export function reconstructCpState(model, steps, stepIdx, finalAssignment, finalObjective = null) {
    const initDomains = new Map();
    for (const v of model.variables || []) {
        const vals = [];
        for (let d = v.min; d <= v.max; d++) vals.push(d);
        initDomains.set(v.name, new Set(vals));
    }

    const cloneMap = (m) => {
        const out = new Map();
        for (const [k, s] of m.entries()) out.set(k, new Set(s));
        return out;
    };

    const stack = [{ depth: 0, domains: cloneMap(initDomains), chosen: new Map() }];
    let current = { depth: 0, domains: cloneMap(initDomains), chosen: new Map() };
    let prunedVars = new Set();
    let activeVar = null;
    let isConflict = false;
    let isSolution = false;
    let isTruncated = false;
    let incumbentObj = null;
    let lastDomainSizes = {};

    const maxIdx = Math.min(stepIdx, steps.length - 1);
    for (let i = 0; i <= maxIdx; i++) {
        const s = steps[i];
        const p = s.payload || {};
        const depth = typeof p.depth === 'number' ? p.depth : current.depth;

        if (s.kind === 'branch') {
            while (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                stack.pop();
            }
            const base = stack[stack.length - 1];
            const nextDomains = cloneMap(base.domains);
            const nextChosen = new Map(base.chosen);
            if (p.variable !== undefined && p.value !== undefined) {
                nextDomains.set(p.variable, new Set([p.value]));
                nextChosen.set(p.variable, p.value);
            }
            current = { depth: depth + 1, domains: nextDomains, chosen: nextChosen };
            stack.push({ depth: depth + 1, domains: cloneMap(nextDomains), chosen: new Map(nextChosen) });
        } else if (s.kind === 'propagate' || s.kind === 'prune') {
            const prunedEntries = extractPrunedEntries(p);
            for (const [varName, removed] of prunedEntries.entries()) {
                const dom = current.domains.get(varName);
                if (dom) {
                    for (const val of removed) dom.delete(val);
                }
            }
            if (s.kind === 'propagate') {
                stack[stack.length - 1].domains = cloneMap(current.domains);
            }
        } else if (s.kind === 'incumbent') {
            incumbentObj = p.incumbentObjective ?? p.value ?? incumbentObj;
        }

        if (p.domainSizes) lastDomainSizes = p.domainSizes;
        if (p.incumbentObjective !== undefined) incumbentObj = p.incumbentObjective;

        if (i === maxIdx) {
            activeVar = s.kind === 'truncated' ? null : (p.variable || null);
            isConflict = s.kind === 'conflict' || s.kind === 'prune';
            isSolution = s.kind === 'solution' || s.kind === 'incumbent';
            isTruncated = s.kind === 'truncated';
            prunedVars = new Set(extractPrunedEntries(p).keys());
        }
    }

    const lastStep = maxIdx >= 0 ? steps[maxIdx] : null;
    const matchesChosen = Boolean(finalAssignment) && [...current.chosen.entries()].every(
        ([vn, val]) => finalAssignment[vn] === val
    );
    const matchesFinalStep = lastStep?.kind === 'solution' || (
        lastStep?.kind === 'incumbent' &&
        finalObjective !== null &&
        finalObjective !== undefined &&
        lastStep.payload?.value === finalObjective
    );
    const useFinal = Boolean(finalAssignment) && isSolution && !isTruncated && matchesFinalStep && matchesChosen;

    return {
        domains: current.domains,
        chosen: current.chosen,
        domainSizes: lastDomainSizes,
        prunedVars,
        activeVar,
        isConflict,
        isSolution,
        isTruncated,
        incumbentObj,
        finalAssignment: useFinal ? finalAssignment : null
    };
}

function renderSudokuLessonBoard(lesson, lessonStep) {
    const { gridSize, boxSize } = lesson.geom;
    const givens = lesson.givens;
    const regionSet = new Set(lessonStep.regionCells || []);
    const causeSet = new Set(lessonStep.causeCells || []);
    const forcedSet = new Set((lessonStep.newlyForced || []).map((f) => f.cell));
    const emptySet = new Set(lessonStep.emptyCells || []);
    const focusSet = new Set(lessonStep.focusCells || []);

    const wrap = el('div', { className: `cl-sudoku-frame is-size-${gridSize}` });

    // Column coordinate headers (1..N) aligned above the grid.
    const colHeader = el('div', { className: `cl-sudoku-col-labels is-size-${gridSize}`, 'aria-hidden': 'true' }, [
        el('span', { className: 'cl-axis-corner' }),
        ...Array.from({ length: gridSize }, (_, c) => el('span', { className: 'cl-axis-lbl', text: String(c + 1) }))
    ]);
    wrap.appendChild(colHeader);

    const bodyRow = el('div', { className: 'cl-sudoku-body-row' });

    // Row coordinate headers (1..N) aligned left of the grid.
    const rowHeader = el('div', { className: `cl-sudoku-row-labels is-size-${gridSize}`, 'aria-hidden': 'true' },
        Array.from({ length: gridSize }, (_, r) => el('span', { className: 'cl-axis-lbl', text: String(r + 1) }))
    );
    bodyRow.appendChild(rowHeader);

    const grid = el('div', {
        className: `cl-sudoku-grid is-size-${gridSize}`,
        role: 'grid',
        'aria-label': `${gridSize} by ${gridSize} Sudoku board with candidate pencil marks`
    });

    for (let r = 0; r < gridSize; r++) {
        for (let c = 0; c < gridSize; c++) {
            const name = `r${r}c${c}`;
            const isGiven = givens.has(name);
            const dom = lessonStep.domains.get(name) || new Set();
            const removed = new Set(lessonStep.prunedByCell.get(name) || []);
            const restored = new Set(lessonStep.restoredByCell.get(name) || []);
            const untracedSize = lessonStep.untracedCounts?.get(name);
            const isConflictEmpty = emptySet.has(name);
            const isEmptyDom = dom.size === 0;
            const isGuessed = lessonStep.guesses.has(name);
            const isForcedNow = forcedSet.has(name);
            const isCause = causeSet.has(name);
            const isInRegion = regionSet.has(name);
            const isPrunedNow = removed.size > 0;
            const isRestoredNow = restored.size > 0;
            const isFocused = focusSet.has(name) || lessonStep.activeVar === name;

            const classes = ['cl-sudoku-cell'];
            if (c > 0 && (c + 1) % boxSize === 0 && c < gridSize - 1) classes.push('box-right');
            if (r > 0 && (r + 1) % boxSize === 0 && r < gridSize - 1) classes.push('box-bottom');
            if (isGiven) classes.push('is-given');
            if (isInRegion) classes.push('is-region');
            if (isCause) classes.push('is-cause');
            if (isPrunedNow) classes.push('is-pruned');
            if (isRestoredNow) classes.push('is-restored');
            if (isGuessed) classes.push('is-guess');
            if (isForcedNow) classes.push('is-forced');
            if (isFocused && !isConflictEmpty && !isEmptyDom) classes.push('is-active');
            if (isConflictEmpty || isEmptyDom) classes.push('is-conflict');

            const sortedDom = [...dom].sort((a, b) => a - b);
            const attrs = {
                className: classes.join(' '),
                role: 'gridcell',
                'data-cell': name,
                'data-row': String(r + 1),
                'data-col': String(c + 1)
            };

            if (isConflictEmpty) {
                attrs['data-conflict-empty'] = 'true';
            }

            if (untracedSize !== undefined) {
                attrs['data-untraced-size'] = String(untracedSize);
                attrs['aria-label'] = `${formatCellName(name)}: ${untracedSize} candidates left`;
            } else if (isEmptyDom) {
                attrs['data-candidates'] = '';
                attrs['aria-label'] = `${formatCellName(name)}: dead end, no valid digit left`;
            } else {
                attrs['data-candidates'] = sortedDom.join(',');
                if (isConflictEmpty) {
                    attrs['aria-label'] = `${formatCellName(name)}: dead end, emptied from ${sortedDom.join(', ')}`;
                } else {
                    attrs['aria-label'] = isGiven
                        ? `${formatCellName(name)}: starting clue ${givens.get(name)}`
                        : (sortedDom.length === 1
                            ? `${formatCellName(name)}: ${isGuessed ? 'guess ' : ''}${sortedDom[0]}`
                            : `${formatCellName(name)}: possible digits ${sortedDom.join(', ')}`);
                }
            }

            const cell = el('div', attrs);

            if (isEmptyDom) {
                cell.appendChild(el('span', { className: 'cl-sudoku-empty', text: 'X' }));
            } else if (untracedSize !== undefined) {
                cell.appendChild(el('span', {
                    className: 'cl-sudoku-untraced',
                    text: `? (${untracedSize})`
                }));
            } else if (isGiven) {
                cell.appendChild(el('span', { className: 'cl-sudoku-val is-given-val', text: givens.get(name) }));
            } else if (dom.size === 1) {
                const val = sortedDom[0];
                cell.appendChild(el('span', {
                    className: `cl-sudoku-val${isGuessed ? ' is-guess-val' : ' is-deduced-val'}`,
                    text: val
                }));
                if (isGuessed) {
                    cell.appendChild(el('span', { className: 'cl-guess-tag', 'aria-hidden': 'true', text: '?' }));
                }
            } else {
                const pm = el('div', { className: `cl-pm-grid is-box-${boxSize}` });
                for (let d = 1; d <= gridSize; d++) {
                    const isPoss = dom.has(d);
                    const wasRemoved = removed.has(d);
                    const wasRestored = restored.has(d);
                    let cls = 'cl-pm-digit is-gone';
                    let txt = '';
                    let hidden = true;
                    if (isPoss) {
                        cls = wasRestored ? 'cl-pm-digit is-possible is-restored' : 'cl-pm-digit is-possible';
                        txt = String(d);
                        hidden = false;
                    } else if (wasRemoved) {
                        cls = 'cl-pm-digit is-removed';
                        txt = String(d);
                        hidden = true;
                    }
                    pm.appendChild(el('span', {
                        className: cls,
                        'data-digit': String(d),
                        'aria-hidden': hidden ? 'true' : null,
                        text: txt
                    }));
                }
                cell.appendChild(pm);
            }

            if (isConflictEmpty && !isEmptyDom) {
                cell.appendChild(el('span', { className: 'cl-conflict-tag', 'aria-hidden': 'true', text: 'X' }));
            }

            grid.appendChild(cell);
        }
    }

    bodyRow.appendChild(grid);
    wrap.appendChild(bodyRow);

    const legend = el('div', { className: 'cl-sudoku-legend', 'aria-label': 'Board highlight key' }, [
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-given' }), 'Clue']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-cause' }), 'Cause']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-pruned' }), 'Eliminated']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-forced' }), 'Forced']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-guess' }), 'Guess']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-conflict' }), 'Dead end']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-restored' }), 'Restored'])
    ]);
    wrap.appendChild(legend);
    return wrap;
}

// Plain-English search tree synced with CP lesson steps; clicking a node jumps to that step.
function renderLessonSearchTree(lesson, currentLessonIdx, onSeek) {
    const steps = lesson.steps;
    const nodes = [{ id: 0, parentId: null, depth: 0, label: 'Start', kind: 'root', lessonIndex: 0 }];
    const nodeById = new Map([[0, nodes[0]]]);
    const depthStack = [0];

    for (const st of steps) {
        if (st.kind === 'guess') {
            const depth = (st.branchDepth ?? 0) + 1;
            while (depthStack.length > depth) depthStack.pop();
            const parentId = depthStack[depthStack.length - 1] ?? 0;
            const id = nodes.length;
            const label = st.branchLabel || `${formatCellCompact(st.branchVar)} = ${st.branchVal}`;
            const node = { id, parentId, depth, label, kind: 'guess', lessonIndex: st.index };
            nodes.push(node);
            nodeById.set(id, node);
            depthStack.push(id);
        } else if (
            st.kind === 'conflict'
            || st.kind === 'prune'
            || st.kind === 'incumbent'
            || (st.kind === 'solution' && lesson.lessonKind !== 'worker' && !(lesson.lessonKind === 'nurse' && lesson.nurseGeom?.hasObjective))
        ) {
            const curId = depthStack[depthStack.length - 1] ?? 0;
            const cur = nodeById.get(curId);
            if (cur) {
                cur.kind = st.kind;
                cur.endLessonIndex = st.index;
                if (st.kind === 'incumbent' && st.incumbentValue !== undefined) {
                    cur.badge = lesson.lessonKind === 'nurse'
                        ? `${st.incumbentValue} met`
                        : `cost ${st.incumbentValue}`;
                }
            }
        }
    }

    if (nodes.length === 1) {
        const isInfeasible = steps.some((s) => s.kind === 'infeasible');
        const noun = lesson.lessonKind === 'nurse'
            ? 'roster'
            : (lesson.lessonKind === 'oven' ? 'schedule' : 'solution');
        return el('p', {
            className: 'cl-tree-empty',
            text: isInfeasible
                ? `No guesses needed: narrowing rules alone proved no valid ${noun} exists.`
                : 'No guesses needed on this puzzle: narrowing rules alone solved every step.'
        });
    }

    const maxNodesToDraw = 48;
    const shown = nodes.slice(0, maxNodesToDraw);
    const byDepth = new Map();
    let maxDepth = 0;
    for (const nd of shown) {
        if (!byDepth.has(nd.depth)) byDepth.set(nd.depth, []);
        byDepth.get(nd.depth).push(nd);
        if (nd.depth > maxDepth) maxDepth = nd.depth;
    }

    const width = 340;
    const rowH = 54;
    const height = Math.max(150, (maxDepth + 1) * rowH + 34);
    const pos = new Map();

    for (const [d, list] of byDepth.entries()) {
        const y = 26 + d * rowH;
        const stepX = width / (list.length + 1);
        list.forEach((nd, idx) => {
            pos.set(nd.id, { x: stepX * (idx + 1), y });
        });
    }

    const svg = svgEl('svg', {
        className: 'cl-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': 'Guess and backtrack search tree'
    });

    for (const nd of shown) {
        if (nd.parentId === null || !pos.has(nd.parentId)) continue;
        const a = pos.get(nd.parentId);
        const b = pos.get(nd.id);
        svg.appendChild(svgEl('line', {
            x1: a.x, y1: a.y, x2: b.x, y2: b.y,
            stroke: nd.lessonIndex <= currentLessonIdx ? 'var(--cl-grid-bold)' : 'var(--cl-grid-line)',
            'stroke-width': nd.lessonIndex <= currentLessonIdx ? 1.8 : 1
        }));
    }

    for (const nd of shown) {
        const pt = pos.get(nd.id);
        const visited = nd.lessonIndex <= currentLessonIdx;
        const outcomeReached = nd.endLessonIndex !== undefined && nd.endLessonIndex <= currentLessonIdx;
        const isCurrent = nd.lessonIndex === currentLessonIdx || nd.endLessonIndex === currentLessonIdx;
        const isBad = nd.kind === 'conflict' || nd.kind === 'prune';
        const isGood = nd.kind === 'solution' || nd.kind === 'incumbent';
        let fill = 'var(--cl-surface-alt)';
        let stroke = 'var(--cl-grid-bold)';
        if (visited) {
            if (outcomeReached && isBad) {
                fill = 'var(--cl-bad-bg)';
                stroke = 'var(--cl-bad-text)';
            } else if (outcomeReached && isGood) {
                fill = 'var(--cl-ok-bg)';
                stroke = 'var(--cl-ok-text)';
            } else {
                fill = 'var(--cl-purple-bg)';
                stroke = 'var(--cl-purple-text)';
            }
        }

        const g = svgEl('g', {
            className: 'cl-tree-node',
            onClick: () => onSeek(nd.lessonIndex)
        });
        const statusDesc = nd.kind === 'conflict' ? 'dead end'
            : (nd.kind === 'prune' ? 'cut by bound'
                : (nd.kind === 'incumbent' ? (nd.badge || 'plan found')
                    : (nd.kind === 'solution' ? 'solved' : 'guess')));
        g.appendChild(svgEl('title', { text: `${nd.label} (${statusDesc}, step ${nd.lessonIndex + 1})` }));
        g.appendChild(svgEl('circle', {
            cx: pt.x, cy: pt.y,
            r: isCurrent ? 12 : 9,
            fill,
            stroke: isCurrent ? 'var(--cl-focus)' : stroke,
            'stroke-width': isCurrent ? 2.6 : 1.6
        }));

        if (outcomeReached && (isBad || isGood)) {
            g.appendChild(svgEl('text', {
                x: pt.x, y: pt.y + 3,
                fill: isBad ? 'var(--cl-bad-text)' : 'var(--cl-ok-text)',
                'font-size': '8',
                'font-weight': '700',
                'text-anchor': 'middle',
                text: isBad ? 'X' : 'OK'
            }));
        }

        if (shown.length <= 16) {
            g.appendChild(svgEl('text', {
                x: pt.x, y: pt.y + 23,
                fill: 'var(--cl-svg-label)',
                'font-size': '10',
                'font-family': 'JetBrains Mono, monospace',
                'text-anchor': 'middle',
                text: nd.badge || nd.label
            }));
        }
        svg.appendChild(g);
    }

    if (nodes.length > maxNodesToDraw) {
        svg.appendChild(svgEl('text', {
            x: 8, y: height - 6,
            fill: 'var(--cl-svg-sub)',
            'font-size': '10',
            text: `Showing first ${maxNodesToDraw} of ${nodes.length} traced guesses.`
        }));
    }

    return svg;
}

const ATTACK_SYMBOLS = {
    row: '-',
    col: '|',
    diag_pos: '/',
    diag_neg: '\\'
};

const ATTACK_LABELS = {
    row: 'row already has a queen',
    col: 'column attacked',
    diag_pos: 'up-right diagonal attacked',
    diag_neg: 'down-right diagonal attacked'
};

function renderNQueensLessonBoard(lesson, lessonStep) {
    const { n } = lesson.nQueensGeom;
    const causeSet = new Set((lessonStep.causeSquares || []).map((sq) => `${sq.row},${sq.col}`));
    const forcedSet = new Set((lessonStep.newlyForced || []).map((f) => `${f.row},${f.col}`));
    const conflictRowSet = new Set(lessonStep.conflictRows || []);

    const wrap = el('div', { className: `cl-nq-frame is-n-${n}` });

    const colHeader = el('div', { className: `cl-nq-col-labels is-n-${n}`, 'aria-hidden': 'true' }, [
        el('span', { className: 'cl-axis-corner' }),
        ...Array.from({ length: n }, (_, c) => el('span', { className: 'cl-axis-lbl', text: String(c + 1) })),
        el('span', { className: 'cl-axis-lbl cl-nq-open-head', text: 'Open' })
    ]);
    wrap.appendChild(colHeader);

    const bodyRow = el('div', { className: 'cl-nq-body-row' });

    const rowHeader = el('div', { className: `cl-nq-row-labels is-n-${n}`, 'aria-hidden': 'true' },
        Array.from({ length: n }, (_, r) => el('span', { className: 'cl-axis-lbl', text: String(r + 1) }))
    );
    bodyRow.appendChild(rowHeader);

    const grid = el('div', {
        className: `cl-nq-grid is-n-${n}`,
        role: 'grid',
        'aria-label': `${n} by ${n} N-Queens board showing open and attacked squares`
    });

    const openCol = el('div', { className: `cl-nq-open-col is-n-${n}`, 'aria-label': 'Open squares per row' });

    for (let r = 0; r < n; r++) {
        const vn = `q_${r}`;
        const dom = lessonStep.domains.get(vn) || new Set();
        const prunedRow = new Set(lessonStep.prunedQueens?.get(r) || []);
        const restoredRow = new Set(lessonStep.restoredByRow?.get(r) || []);
        const isRowConflict = conflictRowSet.has(r) || dom.size === 0;
        const isRowGuessed = lessonStep.guesses.has(vn);

        for (let c = 0; c < n; c++) {
            const key = `${r},${c}`;
            const inDomain = dom.has(c);
            const isQueen = dom.size === 1 && inDomain;
            const isOpen = inDomain && !isQueen;
            const attack = !inDomain ? lessonStep.attackReasons.get(key) : null;
            const isPrunedNow = prunedRow.has(c);
            const isRestoredNow = restoredRow.has(c);
            const isForcedNow = forcedSet.has(key);
            const isCause = causeSet.has(key);

            const classes = ['cl-nq-cell'];
            if ((r + c) % 2 === 1) classes.push('is-dark-sq');
            if (isQueen) classes.push('is-queen');
            else if (isOpen) classes.push('is-open');
            else classes.push('is-attacked');

            if (attack?.reason) classes.push(`is-attack-${attack.reason}`);
            if (isQueen && isRowGuessed) classes.push('is-guess');
            if (isForcedNow) classes.push('is-forced');
            if (isCause) classes.push('is-cause');
            if (isPrunedNow) classes.push('is-pruned');
            if (isRestoredNow) classes.push('is-restored');
            if (isRowConflict) classes.push('is-conflict');

            const sqState = isQueen ? 'queen' : (isOpen ? 'open' : 'attacked');
            const reasonText = attack ? (ATTACK_LABELS[attack.reason] || 'ruled out') : 'ruled out';
            const ariaLabel = isQueen
                ? `Row ${r + 1}, column ${c + 1}: ${isRowGuessed ? 'guessed ' : ''}queen`
                : (isOpen
                    ? `Row ${r + 1}, column ${c + 1}: open square`
                    : `Row ${r + 1}, column ${c + 1}: ${reasonText}`);

            const attrs = {
                className: classes.join(' '),
                role: 'gridcell',
                'data-row': String(r + 1),
                'data-col': String(c + 1),
                'data-in-domain': inDomain ? 'true' : 'false',
                'data-state': sqState,
                'aria-label': ariaLabel
            };
            if (attack?.reason) attrs['data-attack-reason'] = attack.reason;
            if (isQueen) {
                attrs['data-queen-row'] = String(r);
                attrs['data-queen-col'] = String(c);
            }

            const cell = el('div', attrs);
            if (isQueen) {
                cell.appendChild(el('span', {
                    className: `cl-nq-queen${isRowGuessed ? ' is-guess-val' : ''}`,
                    text: 'Q'
                }));
                if (isRowGuessed) {
                    cell.appendChild(el('span', { className: 'cl-guess-tag', 'aria-hidden': 'true', text: '?' }));
                }
            } else if (isOpen) {
                cell.appendChild(el('span', { className: 'cl-nq-open-mark', 'aria-hidden': 'true', text: String(c + 1) }));
            } else {
                const sym = ATTACK_SYMBOLS[attack?.reason] || 'x';
                cell.appendChild(el('span', {
                    className: `cl-nq-attack-mark${isPrunedNow ? ' is-just-pruned' : ''}`,
                    'aria-hidden': 'true',
                    text: sym
                }));
            }
            grid.appendChild(cell);
        }

        const countCls = ['cl-nq-row-count'];
        if (dom.size === 0 || isRowConflict) countCls.push('is-conflict');
        else if (dom.size === 1) countCls.push('is-fixed');
        openCol.appendChild(el('span', {
            className: countCls.join(' '),
            'data-row-open': String(r + 1),
            'data-open-count': String(dom.size),
            'aria-label': `Row ${r + 1}: ${dom.size} ${dom.size === 1 ? 'square' : 'squares'} in domain`,
            text: String(dom.size)
        }));
    }

    bodyRow.appendChild(grid);
    bodyRow.appendChild(openCol);
    wrap.appendChild(bodyRow);

    const legend = el('div', { className: 'cl-sudoku-legend', 'aria-label': 'N-Queens board key' }, [
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-forced' }), 'Queen']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-guess' }), 'Guess']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-cause' }), 'Cause']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-pruned' }), 'Eliminated']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-attacked' }), 'Attacked (- | / \\)']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-conflict' }), 'Dead end']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-restored' }), 'Restored'])
    ]);
    wrap.appendChild(legend);
    return wrap;
}

function capLabel(s) {
    const str = String(s || '');
    return str ? str[0].toUpperCase() + str.slice(1) : '';
}

function renderWorkerLessonMatrix(lesson, lessonStep) {
    const geom = lesson.workerGeom;
    const causeSet = new Set(lessonStep.causeVars || []);
    const groupSet = new Set(lessonStep.groupVars || []);
    const conflictSet = new Set(lessonStep.conflictVars || []);
    const restoredSet = new Set(lessonStep.restoredVars || []);
    const forcedOneSet = new Set((lessonStep.newlyForced || []).filter((f) => f.value === 1).map((f) => f.varName));

    const wrap = el('div', { className: 'cl-worker-frame' });

    const incumbentText = lessonStep.incumbentObj !== null && lessonStep.incumbentObj !== undefined
        ? String(lessonStep.incumbentObj)
        : 'None yet';
    const cutoffText = lessonStep.isSolution && lessonStep.incumbentObj !== null
        ? `Optimal (${lessonStep.incumbentObj})`
        : (lessonStep.incumbentObj !== null && lessonStep.incumbentObj !== undefined
            ? `<= ${lessonStep.incumbentObj - 1}`
            : 'None yet');

    const boundStrip = el('div', { className: 'cl-bound-strip', 'aria-label': 'Cost and bound summary' }, [
        el('div', { className: 'cl-bound-card' }, [
            el('span', { className: 'cl-bound-label', text: 'Chosen Cost' }),
            el('span', { className: 'cl-bound-val', 'data-chosen-cost': String(lessonStep.chosenCost ?? 0), text: String(lessonStep.chosenCost ?? 0) })
        ]),
        el('div', { className: `cl-bound-card${lessonStep.kind === 'incumbent' || lessonStep.isSolution ? ' is-best' : ''}` }, [
            el('span', { className: 'cl-bound-label', text: 'Best Plan So Far' }),
            el('span', { className: 'cl-bound-val', 'data-incumbent-cost': incumbentText, text: incumbentText })
        ]),
        el('div', { className: `cl-bound-card${lessonStep.kind === 'bound' || lessonStep.kind === 'prune' ? ' is-cutoff' : ''}` }, [
            el('span', { className: 'cl-bound-label', text: 'Next Plan Cutoff' }),
            el('span', { className: 'cl-bound-val', 'data-cutoff-text': cutoffText, text: cutoffText })
        ])
    ]);
    wrap.appendChild(boundStrip);

    if (geom.implications.length > 0) {
        const imp = geom.implications[0];
        const ant = parseAssignVar(imp.antecedentVar);
        const cons = parseAssignVar(imp.consequentVar);
        wrap.appendChild(el('p', {
            className: 'cl-worker-rule-note',
            text: `Extra rule: if ${capLabel(ant.worker)} takes ${capLabel(ant.task)}, ${capLabel(cons.worker)} must take ${capLabel(cons.task)}.`
        }));
    }

    const table = el('table', {
        className: 'cl-matrix-table cl-worker-matrix',
        'aria-label': 'Worker assignment cost matrix showing chosen and crossed-out options'
    });
    table.appendChild(el('thead', {}, el('tr', {}, [
        el('th', { scope: 'col', text: 'Worker \\ Task' }),
        ...geom.tasks.map((t) => el('th', { scope: 'col', text: capLabel(t) }))
    ])));

    const tbody = el('tbody');
    for (const w of geom.workers) {
        const tr = el('tr');
        tr.appendChild(el('th', { scope: 'row', text: capLabel(w) }));
        for (const t of geom.tasks) {
            const vn = `assign_${w}_${t}`;
            const cost = geom.costByVar.get(vn) ?? '?';
            const dom = lessonStep.domains.get(vn) || new Set();
            const sortedDom = [...dom].sort((a, b) => a - b);
            const isOpen = dom.size === 2;
            const isChosen = dom.size === 1 && dom.has(1);
            const isCrossed = dom.size === 1 && dom.has(0);
            const isGuessed = lessonStep.guesses.has(vn);
            const isForcedNow = forcedOneSet.has(vn);
            const isCause = causeSet.has(vn);
            const isInGroup = groupSet.has(vn);
            const isPrunedNow = lessonStep.prunedByVar?.has(vn);
            const isRestoredNow = restoredSet.has(vn);
            const isConflict = conflictSet.has(vn);
            const crossReason = isCrossed ? (lessonStep.crossReasons?.get(vn) || 'rule') : null;

            const classes = ['cl-wm-cell'];
            if (isInGroup) classes.push('is-region');
            if (isChosen) classes.push('is-chosen');
            else if (isCrossed) classes.push('is-crossed');
            else classes.push('is-open');

            if (isCrossed && crossReason === 'bound') classes.push('is-bound-out');
            if (isGuessed && isChosen) classes.push('is-guess');
            if (isForcedNow) classes.push('is-forced');
            if (isCause) classes.push('is-cause');
            if (isPrunedNow) classes.push('is-pruned');
            if (isRestoredNow) classes.push('is-restored');
            if (isConflict) classes.push('is-conflict');

            const cellState = isChosen ? 'chosen' : (isCrossed ? 'crossed' : 'open');
            let tagText = 'Open';
            if (isChosen) tagText = isGuessed ? 'Guess' : 'Chosen';
            else if (isCrossed) {
                tagText = crossReason === 'bound' ? 'Bound' : (crossReason === 'guess' ? 'Skip' : 'Out');
            }

            const tdAttrs = {
                className: classes.join(' '),
                'data-var': vn,
                'data-worker': w,
                'data-task': t,
                'data-cost': String(cost),
                'data-domain': sortedDom.join(','),
                'data-state': cellState,
                'data-val': isChosen ? '1' : (isCrossed ? '0' : ''),
                'aria-label': `${capLabel(w)} on ${capLabel(t)}, cost ${cost}: ${tagText}`
            };
            if (crossReason) tdAttrs['data-cross-reason'] = crossReason;

            const td = el('td', tdAttrs, [
                el('span', {
                    className: `cl-wm-cost${isCrossed ? ' is-crossed-cost' : ''}`,
                    text: String(cost)
                }),
                el('span', { className: 'cl-wm-tag', text: tagText })
            ]);
            tr.appendChild(td);
        }
        tbody.appendChild(tr);
    }
    table.appendChild(tbody);

    wrap.appendChild(el('div', { className: 'cl-table-wrap' }, [table]));

    const legend = el('div', { className: 'cl-sudoku-legend', 'aria-label': 'Cost matrix key' }, [
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-forced' }), 'Chosen']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-guess' }), 'Guess']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-cause' }), 'Cause']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-pruned' }), 'Crossed out']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-conflict' }), 'Dead end']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-restored' }), 'Restored'])
    ]);
    wrap.appendChild(legend);
    return wrap;
}

function renderNQueensBoard(model, state) {
    const qVars = (model.variables || []).filter((v) => v.name.startsWith('q_'));
    const n = qVars.length || 4;
    const cellSize = 36;
    const marginLeft = 30;
    const barArea = 74;
    const width = marginLeft + n * cellSize + barArea;
    const height = 26 + n * cellSize + 10;

    const svg = svgEl('svg', {
        className: 'cl-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': `${n}-Queens board with row domain sizes`
    });

    svg.appendChild(svgEl('text', {
        x: marginLeft + n * cellSize + 8,
        y: 16,
        fill: 'var(--cl-svg-sub)',
        'font-size': '10',
        'font-family': 'JetBrains Mono, monospace',
        text: '|Domain|'
    }));

    for (let r = 0; r < n; r++) {
        const name = `q_${r}`;
        const domSize = state.domainSizes[name] ?? n;
        const domSet = state.domains.get(name);
        const placedCol = state.finalAssignment ? state.finalAssignment[name]
            : (state.chosen.has(name) ? state.chosen.get(name)
                : (domSet && domSet.size === 1 ? [...domSet][0] : null));
        const isRowActive = state.activeVar === name;
        const isRowConflict = (state.isConflict && isRowActive) || domSize === 0;

        svg.appendChild(svgEl('text', {
            x: marginLeft - 8,
            y: 24 + r * cellSize + cellSize / 2 + 4,
            fill: 'var(--cl-svg-sub)',
            'font-size': '11',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'end',
            text: `q${r}`
        }));

        for (let c = 0; c < n; c++) {
            const x = marginLeft + c * cellSize;
            const y = 24 + r * cellSize;
            const isQueen = placedCol === c;
            const darkSq = (r + c) % 2 === 1;
            let fill = darkSq ? 'var(--cl-surface-alt)' : 'var(--cl-canvas-bg)';
            if (isRowConflict) fill = 'var(--cl-cell-conflict)';
            else if (isQueen) fill = 'var(--cl-ok-bg)';
            else if (isRowActive) fill = 'var(--cl-cell-active)';
            else if (domSet && !domSet.has(c)) fill = 'var(--cl-surface-alt)';

            svg.appendChild(svgEl('rect', {
                x, y, width: cellSize, height: cellSize,
                fill,
                stroke: 'var(--cl-grid-line)',
                'stroke-width': 1
            }));

            if (isQueen) {
                svg.appendChild(svgEl('text', {
                    x: x + cellSize / 2,
                    y: y + cellSize / 2 + 6,
                    fill: 'var(--cl-ok-text)',
                    'font-size': '18',
                    'font-weight': '700',
                    'text-anchor': 'middle',
                    'data-queen-row': String(r),
                    'data-queen-col': String(c),
                    text: 'Q'
                }));
            } else if (domSet && !domSet.has(c)) {
                svg.appendChild(svgEl('circle', {
                    cx: x + cellSize / 2,
                    cy: y + cellSize / 2,
                    r: 2.5,
                    fill: 'var(--cl-edge-muted)'
                }));
            }
        }

        const barX = marginLeft + n * cellSize + 8;
        const barY = 24 + r * cellSize + 10;
        const barW = Math.max(0, Math.round((domSize / n) * 44));
        svg.appendChild(svgEl('rect', {
            x: barX, y: barY, width: 44, height: 14, rx: 3,
            fill: 'var(--cl-surface-alt)', stroke: 'var(--cl-grid-line)', 'stroke-width': 1
        }));
        if (barW > 0) {
            svg.appendChild(svgEl('rect', {
                x: barX, y: barY, width: barW, height: 14, rx: 3,
                fill: domSize === 1 ? 'var(--cl-ok-text)' : 'var(--cl-info-text)',
                opacity: 0.75
            }));
        }
        svg.appendChild(svgEl('text', {
            x: barX + 50,
            y: barY + 11,
            fill: domSize === 0 ? 'var(--cl-bad-text)' : 'var(--cl-svg-label)',
            'font-size': '11',
            'font-family': 'JetBrains Mono, monospace',
            text: String(domSize)
        }));
    }

    return svg;
}

function renderWorkerMatrix(model, state) {
    const workers = ['alice', 'bob', 'carol', 'dave'];
    const tasks = ['design', 'backend', 'testing', 'docs'];
    const costs = new Map();
    for (const term of model.objective?.terms || []) {
        costs.set(term.var, term.coeff);
    }

    const table = el('table', { className: 'cl-matrix-table', 'aria-label': 'Worker task assignment cost matrix' });
    const thead = el('thead', {}, el('tr', {}, [
        el('th', { text: 'Worker \\ Task' }),
        ...tasks.map((t) => el('th', { text: t }))
    ]));
    table.appendChild(thead);

    const tbody = el('tbody');
    for (const w of workers) {
        const tr = el('tr');
        tr.appendChild(el('th', { text: w }));
        for (const t of tasks) {
            const name = `assign_${w}_${t}`;
            const cost = costs.get(name) ?? '?';
            const dom = state.domains.get(name);
            const val = state.finalAssignment ? state.finalAssignment[name]
                : (state.chosen.has(name) ? state.chosen.get(name)
                    : (dom && dom.size === 1 ? [...dom][0] : null));
            const td = el('td', {
                className: val === 1 ? 'is-chosen' : '',
                'data-var': name,
                'data-val': val === null ? '' : String(val),
                text: val === 1 ? `${cost} [1]` : (val === 0 ? `${cost} [0]` : String(cost))
            });
            tr.appendChild(td);
        }
        tbody.appendChild(tr);
    }
    table.appendChild(tbody);

    const wrap = el('div', { className: 'cl-table-wrap' }, [table]);
    if (state.incumbentObj !== null) {
        wrap.appendChild(el('p', {
            className: 'cl-hint',
            text: `Best incumbent cost so far: ${state.incumbentObj}`
        }));
    }
    return wrap;
}

function renderCpSearchTree(steps, currentIdx, onSeek) {
    const nodes = [{ id: 0, parentId: null, depth: 0, label: 'root', kind: 'root', stepIndex: 0 }];
    const nodeById = new Map([[0, nodes[0]]]);
    const depthStack = [0];

    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const p = s.payload || {};
        if (s.kind === 'branch') {
            const depth = (p.depth ?? 0) + 1;
            while (depthStack.length > depth) depthStack.pop();
            const parentId = depthStack[depthStack.length - 1] ?? 0;
            const id = nodes.length;
            const label = `${p.variable}=${p.value}`;
            const node = { id, parentId, depth, label, kind: 'branch', stepIndex: i };
            nodes.push(node);
            nodeById.set(id, node);
            depthStack.push(id);
        } else if (s.kind === 'conflict' || s.kind === 'solution' || s.kind === 'incumbent') {
            const curId = depthStack[depthStack.length - 1] ?? 0;
            const cur = nodeById.get(curId);
            if (cur) {
                cur.kind = s.kind;
                cur.endStepIndex = i;
                if (s.kind === 'incumbent' && p.value !== undefined) {
                    cur.badge = `obj=${p.value}`;
                }
            }
        }
    }

    const maxNodesToDraw = 64;
    const shown = nodes.slice(0, maxNodesToDraw);
    const byDepth = new Map();
    let maxDepth = 0;
    for (const nd of shown) {
        if (!byDepth.has(nd.depth)) byDepth.set(nd.depth, []);
        byDepth.get(nd.depth).push(nd);
        if (nd.depth > maxDepth) maxDepth = nd.depth;
    }

    const width = 460;
    const rowH = 44;
    const height = Math.max(160, (maxDepth + 1) * rowH + 34);
    const pos = new Map();

    for (const [d, list] of byDepth.entries()) {
        const y = 24 + d * rowH;
        const stepX = width / (list.length + 1);
        list.forEach((nd, idx) => {
            pos.set(nd.id, { x: stepX * (idx + 1), y });
        });
    }

    const svg = svgEl('svg', {
        className: 'cl-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': 'CP search tree with conflicts and solutions marked'
    });

    for (const nd of shown) {
        if (nd.parentId === null || !pos.has(nd.parentId)) continue;
        const a = pos.get(nd.parentId);
        const b = pos.get(nd.id);
        svg.appendChild(svgEl('line', {
            x1: a.x, y1: a.y, x2: b.x, y2: b.y,
            stroke: nd.stepIndex <= currentIdx ? 'var(--cl-grid-bold)' : 'var(--cl-grid-line)',
            'stroke-width': nd.stepIndex <= currentIdx ? 1.6 : 1
        }));
    }

    for (const nd of shown) {
        const pt = pos.get(nd.id);
        const visited = nd.stepIndex <= currentIdx;
        const isCurrent = nd.stepIndex === currentIdx || nd.endStepIndex === currentIdx;
        let fill = 'var(--cl-surface-alt)';
        let stroke = 'var(--cl-grid-bold)';
        if (visited) {
            if (nd.kind === 'conflict') {
                fill = 'var(--cl-bad-bg)';
                stroke = 'var(--cl-bad-text)';
            } else if (nd.kind === 'solution' || nd.kind === 'incumbent') {
                fill = 'var(--cl-ok-bg)';
                stroke = 'var(--cl-ok-text)';
            } else {
                fill = 'var(--cl-info-bg)';
                stroke = 'var(--cl-info-text)';
            }
        }

        const g = svgEl('g', {
            className: 'cl-tree-node',
            onClick: () => onSeek(nd.endStepIndex ?? nd.stepIndex)
        });
        g.appendChild(svgEl('title', { text: `${nd.label} (${nd.kind}, step ${nd.stepIndex + 1})` }));
        g.appendChild(svgEl('circle', {
            cx: pt.x, cy: pt.y,
            r: isCurrent ? 11 : 8,
            fill,
            stroke: isCurrent ? 'var(--cl-focus)' : stroke,
            'stroke-width': isCurrent ? 2.6 : 1.5
        }));
        const symbol = nd.kind === 'conflict' ? 'X' : (nd.kind === 'solution' || nd.kind === 'incumbent' ? 'OK' : '');
        if (symbol && visited) {
            g.appendChild(svgEl('text', {
                x: pt.x, y: pt.y + 3,
                fill: nd.kind === 'conflict' ? 'var(--cl-bad-text)' : 'var(--cl-ok-text)',
                'font-size': '8',
                'font-weight': '700',
                'text-anchor': 'middle',
                text: symbol
            }));
        }
        if (shown.length <= 28) {
            g.appendChild(svgEl('text', {
                x: pt.x, y: pt.y + 20,
                fill: 'var(--cl-svg-sub)',
                'font-size': '9',
                'font-family': 'JetBrains Mono, monospace',
                'text-anchor': 'middle',
                text: nd.badge || nd.label
            }));
        }
        svg.appendChild(g);
    }

    if (nodes.length > maxNodesToDraw) {
        svg.appendChild(svgEl('text', {
            x: 8, y: height - 6,
            fill: 'var(--cl-svg-sub)',
            'font-size': '10',
            text: `Showing first ${maxNodesToDraw} of ${nodes.length} traced branch nodes.`
        }));
    }

    return svg;
}

export function renderCpStage(container, { presetKey, model, result, lesson, traceSteps, stepIdx, onSeek }) {
    clear(container);
    if (!model) {
        if (presetKey === 'sudoku_custom') {
            container.appendChild(el('p', {
                className: 'cl-hint',
                text: 'Enter clues in your 9x9 grid above (or paste an 81-character puzzle) and press Solve puzzle to step through the lesson.'
            }));
        }
        return;
    }

    if (lesson && lesson.isLesson) {
        const clamped = Math.max(0, Math.min(lesson.steps.length - 1, stepIdx));
        const lessonStep = lesson.steps[clamped];
        if (!lessonStep) return;

        const layout = el('div', { className: 'cl-lesson-split' });
        const boardBox = el('div', { className: 'cl-subbox cl-board-box' });

        if (lesson.lessonKind === 'nqueens' && lesson.nQueensGeom) {
            boardBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
                `${lesson.nQueensGeom.n}-Queens Board`,
                el('span', { className: 'cl-meta', text: 'Shaded = attacked, numbers = open' })
            ]));
            boardBox.appendChild(renderNQueensLessonBoard(lesson, lessonStep));
        } else if (lesson.lessonKind === 'worker' && lesson.workerGeom) {
            boardBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
                'Worker-Task Cost Matrix',
                el('span', { className: 'cl-meta', text: 'Lower total cost is better' })
            ]));
            boardBox.appendChild(renderWorkerLessonMatrix(lesson, lessonStep));
        } else if (lesson.lessonKind === 'nurse' && lesson.nurseGeom) {
            const hint = lesson.nurseGeom.hasObjective
                ? 'Filled = assigned, crossed = ruled out, * = requested'
                : 'Filled = assigned, crossed = ruled out';
            boardBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
                'Nurse Roster Grid',
                el('span', { className: 'cl-meta', text: hint })
            ]));
            boardBox.appendChild(renderNurseLessonBoard(lesson, lessonStep));
        } else if (lesson.lessonKind === 'oven' && lesson.ovenGeom) {
            boardBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
                'Oven Timeline & Start Choices',
                el('span', { className: 'cl-meta', text: 'Solid = placed | Dashed = still possible' })
            ]));
            boardBox.appendChild(renderOvenLessonBoard(lesson, lessonStep));
        } else if (lesson.geom) {
            boardBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
                `${lesson.geom.gridSize}x${lesson.geom.gridSize} Sudoku Board`,
                el('span', { className: 'cl-meta', text: 'Pencil marks = remaining choices' })
            ]));
            boardBox.appendChild(renderSudokuLessonBoard(lesson, lessonStep));
        } else {
            return;
        }

        const treeBox = el('div', { className: 'cl-subbox cl-tree-box' });
        treeBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
            'Search Tree (Guesses & Backtracks)',
            el('span', { className: 'cl-meta', text: 'Click a node to jump' })
        ]));
        treeBox.appendChild(renderLessonSearchTree(lesson, clamped, onSeek));

        layout.appendChild(boardBox);
        layout.appendChild(treeBox);
        container.appendChild(layout);
        return;
    }

    const steps = Array.isArray(traceSteps) ? traceSteps : (result?.trace?.steps || []);
    const state = reconstructCpState(
        model,
        steps,
        stepIdx,
        result?.solution?.assignment || null,
        result?.solution?.objective ?? null
    );

    const split = el('div', { className: 'cl-split-2' });

    const leftBox = el('div', { className: 'cl-subbox' });
    const leftTitle = presetKey === 'nqueens' ? 'Chessboard & Row Domain Sizes' : 'Worker-Task Cost Matrix';
    leftBox.appendChild(el('h3', { className: 'cl-subbox-title', text: leftTitle }));

    if (presetKey === 'nqueens') {
        leftBox.appendChild(renderNQueensBoard(model, state));
    } else {
        leftBox.appendChild(renderWorkerMatrix(model, state));
    }

    const rightBox = el('div', { className: 'cl-subbox' });
    rightBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        'CP Search Tree',
        el('span', { className: 'cl-meta', text: 'Click a node to jump' })
    ]));
    if (steps.length > 0) {
        rightBox.appendChild(renderCpSearchTree(steps, stepIdx, onSeek));
    } else {
        rightBox.appendChild(el('p', { className: 'cl-hint', text: 'Solve to generate the search tree.' }));
    }

    split.appendChild(leftBox);
    split.appendChild(rightBox);
    container.appendChild(split);
}

export function renderCpComparison(container, comparison) {
    clear(container);
    if (!comparison || !comparison.rows?.length) return;

    const table = el('table', { className: 'cl-data-table', 'aria-label': comparison.title });
    table.appendChild(el('thead', {}, el('tr', {}, [
        el('th', { text: 'Configuration' }),
        el('th', { text: 'Status' }),
        el('th', { text: 'Nodes' }),
        el('th', { text: 'Backtracks' }),
        el('th', { text: 'Propagations' }),
        el('th', { text: 'Domain Prunings' }),
        el('th', { text: 'Regin Prunings' }),
        el('th', { text: 'Solve (ms)' })
    ])));
    const tbody = el('tbody');
    const nodeCounts = comparison.rows.map((r) => r.stats?.nodes ?? Infinity);
    const minNodes = Math.min(...nodeCounts);
    const maxNodes = Math.max(...nodeCounts);
    const hasUniqueMin = comparison.rows.length > 1 && minNodes < maxNodes;
    for (const row of comparison.rows) {
        const isFewestNodes = hasUniqueMin && (row.stats?.nodes ?? Infinity) === minNodes;
        tbody.appendChild(el('tr', { className: isFewestNodes ? 'cl-highlight-row' : '' }, [
            el('td', { text: row.label }),
            el('td', { text: row.status }),
            el('td', {}, [
                String(row.stats?.nodes ?? '--'),
                isFewestNodes ? el('span', { className: 'cl-row-tag', text: 'fewest nodes' }) : null
            ]),
            el('td', { text: String(row.stats?.backtracks ?? '--') }),
            el('td', { text: String(row.stats?.propagations ?? '--') }),
            el('td', { text: String(row.stats?.domainPrunings ?? '--') }),
            el('td', { text: String(row.stats?.reginPrunings ?? 0) }),
            el('td', { text: row.elapsedMs !== undefined ? row.elapsedMs.toFixed(1) : '--' })
        ]));
    }
    table.appendChild(tbody);
    container.appendChild(el('div', { className: 'cl-table-wrap' }, [table]));
    if (comparison.takeaway) {
        container.appendChild(el('p', { className: 'cl-hint', text: comparison.takeaway }));
    }
    container.appendChild(el('p', {
        className: 'cl-hint',
        text: 'Highlight marks fewest search nodes, not fastest wall time. Stronger propagation or domain-size ordering does more work per node to prune the search tree, so on a small teaching solver wall-clock milliseconds can go either way.'
    }));
}
