// Renders Constraint Programming (CP) boards, live domain shrinking,
// the CP search tree with failures marked, and pairwise-vs-Regin comparisons.

import { el, svgEl, clear } from './dom.js';

// Reconstruct candidate domains and branch assignments up to stepIdx.
function reconstructCpState(model, steps, stepIdx, finalAssignment) {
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

    // Depth stack holds snapshots so backtracking restores pruned domains.
    const stack = [{ depth: 0, domains: cloneMap(initDomains), chosen: new Map() }];
    let current = { depth: 0, domains: cloneMap(initDomains), chosen: new Map() };
    let prunedVars = new Set();
    let activeVar = null;
    let isConflict = false;
    let isSolution = false;
    let incumbentObj = null;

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
            stack.push(current);
        } else if (s.kind === 'propagate') {
            if (Array.isArray(p.pruned)) {
                for (const [varName, removed] of p.pruned) {
                    const dom = current.domains.get(varName);
                    if (dom && Array.isArray(removed)) {
                        for (const val of removed) dom.delete(val);
                    }
                }
            }
        } else if (s.kind === 'incumbent') {
            incumbentObj = p.incumbentObjective ?? p.value ?? incumbentObj;
        }

        if (i === maxIdx) {
            activeVar = p.variable || null;
            isConflict = s.kind === 'conflict';
            isSolution = s.kind === 'solution' || s.kind === 'incumbent';
            prunedVars = new Set(Array.isArray(p.pruned) ? p.pruned.map(([vn]) => vn) : []);
            if (p.incumbentObjective !== undefined) incumbentObj = p.incumbentObjective;
        }
    }

    const lastStep = maxIdx >= 0 ? steps[maxIdx] : null;
    const domainSizes = lastStep?.payload?.domainSizes || {};
    const useFinal = Boolean(finalAssignment) && (isSolution || (maxIdx === steps.length - 1 && !isConflict));

    return {
        domains: current.domains,
        chosen: current.chosen,
        domainSizes,
        prunedVars,
        activeVar,
        isConflict,
        isSolution,
        incumbentObj,
        finalAssignment: useFinal ? finalAssignment : null
    };
}

function renderSudokuBoard(model, state) {
    const grid = el('div', { className: 'cl-sudoku-grid', role: 'grid', 'aria-label': '9 by 9 Sudoku board' });
    const givens = new Map();
    for (const v of model.variables || []) {
        if (v.min === v.max) givens.set(v.name, v.min);
    }

    for (let r = 0; r < 9; r++) {
        for (let c = 0; c < 9; c++) {
            const name = `r${r}c${c}`;
            const isGiven = givens.has(name);
            const dom = state.domains.get(name);
            const size = state.domainSizes[name] ?? (dom ? dom.size : 9);
            const classes = ['cl-sudoku-cell'];
            if (c === 2 || c === 5) classes.push('box-right');
            if (r === 2 || r === 5) classes.push('box-bottom');
            if (isGiven) classes.push('is-given');
            if (state.prunedVars.has(name)) classes.push('is-pruned');
            if (state.activeVar === name) classes.push(state.isConflict ? 'is-conflict' : 'is-active');
            if (size === 0) classes.push('is-conflict');

            const cell = el('div', { className: classes.join(' '), 'data-cell': name });
            if (isGiven) {
                cell.appendChild(el('span', { className: 'cl-sudoku-val', text: givens.get(name) }));
            } else if (state.finalAssignment && state.finalAssignment[name] !== undefined) {
                cell.appendChild(el('span', { className: 'cl-sudoku-val', text: state.finalAssignment[name] }));
            } else if (state.chosen.has(name)) {
                cell.appendChild(el('span', { className: 'cl-sudoku-val', text: state.chosen.get(name) }));
            } else if (dom && dom.size === 1) {
                cell.appendChild(el('span', { className: 'cl-sudoku-val', text: [...dom][0] }));
            } else if (dom && dom.size > 0 && dom.size <= 9) {
                const sorted = [...dom].sort((a, b) => a - b);
                cell.appendChild(el('span', { className: 'cl-sudoku-cands', text: sorted.join('') }));
            } else {
                cell.appendChild(el('span', { className: 'cl-sudoku-cands', text: size === 0 ? 'X' : `|D|=${size}` }));
            }
            grid.appendChild(cell);
        }
    }
    return grid;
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
        const placedCol = state.finalAssignment ? state.finalAssignment[name]
            : (state.chosen.has(name) ? state.chosen.get(name) : null);
        const domSet = state.domains.get(name);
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

        // Row domain size bar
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
            const val = state.finalAssignment ? state.finalAssignment[name]
                : (state.chosen.has(name) ? state.chosen.get(name) : null);
            const td = el('td', {
                className: val === 1 ? 'is-chosen' : '',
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

// Reconstruct a clean CP search tree SVG from trace steps; clicking any node scrubs to that step.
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

    // Draw edges first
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

    // Draw nodes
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

export function renderCpStage(container, { presetKey, model, result, stepIdx, onSeek }) {
    clear(container);
    if (!model) return;
    const steps = result?.trace?.steps || [];
    const state = reconstructCpState(model, steps, stepIdx, result?.solution?.assignment || null);

    const split = el('div', { className: 'cl-split-2' });

    const leftBox = el('div', { className: 'cl-subbox' });
    const leftTitle = presetKey.startsWith('sudoku') ? 'Sudoku Domains & Assignments'
        : (presetKey === 'nqueens' ? 'Chessboard & Row Domain Sizes' : 'Worker-Task Cost Matrix');
    leftBox.appendChild(el('h3', { className: 'cl-subbox-title', text: leftTitle }));

    if (presetKey.startsWith('sudoku')) {
        leftBox.appendChild(renderSudokuBoard(model, state));
    } else if (presetKey === 'nqueens') {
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
