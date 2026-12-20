// Renders 2D LP feasible polygons with sliding objective lines, simplex tableaus,
// dual prices, Knapsack LP-vs-rounding-vs-MIP comparisons, and MIP branch-and-bound trees.

import { el, svgEl, clear, fmtNum } from './dom.js';

// Extract (x, y) basic values from a simplex tableau snapshot.
function pointFromTableau(tableau, varX = 'x', varY = 'y') {
    if (!tableau) return { x: 0, y: 0, z: 0 };
    const vals = { [varX]: 0, [varY]: 0 };
    (tableau.basis || []).forEach((bName, i) => {
        if (bName === varX || bName === varY) {
            vals[bName] = tableau.rhs?.[i] ?? 0;
        }
    });
    return { x: vals[varX], y: vals[varY], z: tableau.objectiveValue ?? 0 };
}

// Compute the 2D feasible polygon of a 2-variable LP with x >= 0, y >= 0 and ax + by <= rhs.
function computeFeasiblePolygon(lpModel) {
    const halfPlanes = [
        { a: -1, b: 0, c: 0, label: 'x >= 0' },
        { a: 0, b: -1, c: 0, label: 'y >= 0' }
    ];
    for (const con of lpModel.constraints || []) {
        let a = 0;
        let b = 0;
        for (const [vName, coeff] of con.terms || []) {
            if (vName === 'x') a += coeff;
            if (vName === 'y') b += coeff;
        }
        if (con.ub !== null && con.ub !== undefined) {
            halfPlanes.push({ a, b, c: con.ub, label: `${con.name}: ${a ? `${a}x` : ''}${a && b ? '+' : ''}${b ? `${b}y` : ''} <= ${con.ub}` });
        }
        if (con.lb !== null && con.lb !== undefined) {
            halfPlanes.push({ a: -a, b: -b, c: -con.lb, label: `${con.name} >= ${con.lb}` });
        }
    }

    const candidates = [];
    for (let i = 0; i < halfPlanes.length; i++) {
        for (let j = i + 1; j < halfPlanes.length; j++) {
            const p1 = halfPlanes[i];
            const p2 = halfPlanes[j];
            const det = p1.a * p2.b - p2.a * p1.b;
            if (Math.abs(det) < 1e-9) continue;
            const x = (p1.c * p2.b - p2.c * p1.b) / det;
            const y = (p1.a * p2.c - p2.a * p1.c) / det;
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            const feasible = halfPlanes.every((h) => h.a * x + h.b * y <= h.c + 1e-7);
            if (feasible) {
                if (!candidates.some((pt) => Math.hypot(pt.x - x, pt.y - y) < 1e-5)) {
                    candidates.push({ x: Math.max(0, x), y: Math.max(0, y) });
                }
            }
        }
    }

    if (candidates.length === 0) return { vertices: [], halfPlanes };
    const cx = candidates.reduce((s, p) => s + p.x, 0) / candidates.length;
    const cy = candidates.reduce((s, p) => s + p.y, 0) / candidates.length;
    candidates.sort((p1, p2) => Math.atan2(p1.y - cy, p1.x - cx) - Math.atan2(p2.y - cy, p2.x - cx));
    return { vertices: candidates, halfPlanes };
}

function renderTwoVarLpPolygon(lpModel, steps, stepIdx) {
    const { vertices, halfPlanes } = computeFeasiblePolygon(lpModel);
    const width = 440;
    const height = 310;
    const padL = 42;
    const padR = 20;
    const padT = 22;
    const padB = 34;

    const maxX = Math.max(8, ...vertices.map((v) => v.x * 1.25));
    const maxY = Math.max(8, ...vertices.map((v) => v.y * 1.25));
    const sx = (x) => padL + (x / maxX) * (width - padL - padR);
    const sy = (y) => height - padB - (y / maxY) * (height - padT - padB);

    const svg = svgEl('svg', {
        className: 'cl-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': '2D LP feasible region polygon and sliding objective line'
    });

    // Axes
    svg.appendChild(svgEl('line', { x1: padL, y1: padT, x2: padL, y2: height - padB, stroke: 'var(--cl-grid-bold)', 'stroke-width': 1.4 }));
    svg.appendChild(svgEl('line', { x1: padL, y1: height - padB, x2: width - padR, y2: height - padB, stroke: 'var(--cl-grid-bold)', 'stroke-width': 1.4 }));
    svg.appendChild(svgEl('text', { x: width - padR, y: height - 10, fill: 'var(--cl-svg-sub)', 'font-size': '11', 'text-anchor': 'end', text: `x (0..${fmtNum(maxX, 1)})` }));
    svg.appendChild(svgEl('text', { x: 12, y: padT + 6, fill: 'var(--cl-svg-sub)', 'font-size': '11', text: 'y' }));

    // Feasible polygon
    if (vertices.length >= 3) {
        const ptsAttr = vertices.map((v) => `${sx(v.x).toFixed(1)},${sy(v.y).toFixed(1)}`).join(' ');
        svg.appendChild(svgEl('polygon', {
            points: ptsAttr,
            fill: 'var(--cl-info-bg)',
            stroke: 'var(--cl-info-text)',
            'stroke-width': 1.8
        }));
    }

    // Constraint boundary lines
    for (const h of halfPlanes.slice(2)) {
        let p1 = null;
        let p2 = null;
        if (Math.abs(h.b) < 1e-9 && Math.abs(h.a) > 1e-9) {
            const x = h.c / h.a;
            p1 = { x, y: 0 };
            p2 = { x, y: maxY };
        } else if (Math.abs(h.a) < 1e-9 && Math.abs(h.b) > 1e-9) {
            const y = h.c / h.b;
            p1 = { x: 0, y };
            p2 = { x: maxX, y };
        } else if (Math.abs(h.b) > 1e-9) {
            p1 = { x: 0, y: h.c / h.b };
            p2 = { x: maxX, y: (h.c - h.a * maxX) / h.b };
        }
        if (p1 && p2) {
            svg.appendChild(svgEl('line', {
                x1: sx(p1.x), y1: sy(p1.y), x2: sx(p2.x), y2: sy(p2.y),
                stroke: 'var(--cl-edge-muted)',
                'stroke-dasharray': '4 3',
                'stroke-width': 1
            }));
        }
    }

    // Corner labels
    for (const v of vertices) {
        svg.appendChild(svgEl('circle', { cx: sx(v.x), cy: sy(v.y), r: 3.5, fill: 'var(--cl-svg-sub)' }));
        svg.appendChild(svgEl('text', {
            x: sx(v.x) + 6, y: sy(v.y) - 6,
            fill: 'var(--cl-svg-sub)',
            'font-size': '9.5',
            'font-family': 'JetBrains Mono, monospace',
            text: `(${fmtNum(v.x, 2)},${fmtNum(v.y, 2)})`
        }));
    }

    // Simplex path across visited corners up to stepIdx
    const pathPts = [];
    for (let i = 0; i <= Math.min(stepIdx, steps.length - 1); i++) {
        const tab = steps[i].payload?.tableau;
        if (tab) pathPts.push(pointFromTableau(tab));
    }

    for (let i = 1; i < pathPts.length; i++) {
        const a = pathPts[i - 1];
        const b = pathPts[i];
        svg.appendChild(svgEl('line', {
            x1: sx(a.x), y1: sy(a.y), x2: sx(b.x), y2: sy(b.y),
            stroke: 'var(--cl-ok-text)',
            'stroke-width': 2.6
        }));
    }

    // Current corner and sliding objective iso-profit line
    const curPt = pathPts.at(-1);
    if (curPt) {
        let cx = 0;
        let cy = 0;
        for (const [vName, coeff] of lpModel.objective?.terms || []) {
            if (vName === 'x') cx = coeff;
            if (vName === 'y') cy = coeff;
        }
        const z = cx * curPt.x + cy * curPt.y;
        if (Math.abs(cy) > 1e-9) {
            const yAt0 = z / cy;
            const yAtMax = (z - cx * maxX) / cy;
            svg.appendChild(svgEl('line', {
                x1: sx(0), y1: sy(yAt0), x2: sx(maxX), y2: sy(yAtMax),
                stroke: 'var(--cl-focus)',
                'stroke-width': 2.2,
                'stroke-dasharray': '6 4'
            }));
        }
        svg.appendChild(svgEl('circle', {
            cx: sx(curPt.x), cy: sy(curPt.y), r: 6.5,
            fill: 'var(--cl-ok-text)',
            stroke: 'var(--cl-canvas-bg)',
            'stroke-width': 2
        }));
        svg.appendChild(svgEl('text', {
            x: padL + 8, y: padT + 14,
            fill: 'var(--cl-focus)',
            'font-size': '11',
            'font-weight': '700',
            'font-family': 'JetBrains Mono, monospace',
            text: `z = ${fmtNum(z, 3)} at (${fmtNum(curPt.x, 2)}, ${fmtNum(curPt.y, 2)})`
        }));
    }

    return svg;
}

function renderSimplexTableau(step) {
    const p = step?.payload || {};
    const tab = p.tableau;
    if (!tab) {
        return el('p', { className: 'cl-hint', text: 'No simplex tableau recorded for this step.' });
    }

    const cols = tab.columns || [];
    const basis = tab.basis || [];
    const rows = tab.rows || [];
    const rhs = tab.rhs || [];
    const rc = tab.reducedCosts || [];
    const pivotRow = p.pivotRow;
    const pivotCol = p.pivotCol;

    const table = el('table', { className: 'cl-tableau-table', 'aria-label': 'Simplex tableau' });
    const headRow = el('tr', {}, [
        el('th', { text: 'Basis' }),
        ...cols.map((c, ci) => el('th', { className: ci === pivotCol ? 'is-pivot-col' : '', text: c })),
        el('th', { text: 'RHS' })
    ]);
    table.appendChild(el('thead', {}, headRow));

    const tbody = el('tbody');
    rows.forEach((row, ri) => {
        const tr = el('tr', { className: ri === pivotRow ? 'is-pivot-row' : '' });
        tr.appendChild(el('td', { text: basis[ri] || `b${ri}` }));
        row.forEach((val, ci) => {
            const cls = ri === pivotRow && ci === pivotCol
                ? 'is-pivot-cell'
                : (ci === pivotCol ? 'is-pivot-col' : '');
            tr.appendChild(el('td', { className: cls, text: fmtNum(val, 3) }));
        });
        tr.appendChild(el('td', { text: fmtNum(rhs[ri], 3) }));
        tbody.appendChild(tr);
    });

    // Reduced costs / objective row
    const objTr = el('tr', { className: 'is-obj-row' });
    objTr.appendChild(el('td', { text: 'Reduced' }));
    rc.forEach((val, ci) => {
        objTr.appendChild(el('td', { className: ci === pivotCol ? 'is-pivot-col' : '', text: fmtNum(val, 3) }));
    });
    objTr.appendChild(el('td', { text: `z=${fmtNum(tab.objectiveValue, 3)}` }));
    tbody.appendChild(objTr);
    table.appendChild(tbody);

    return el('div', { className: 'cl-table-wrap' }, [table]);
}

function renderMipTree(step) {
    const tree = step?.payload?.tree || [];
    const activeId = step?.payload?.nodeId;
    if (tree.length === 0) {
        return el('p', { className: 'cl-hint', text: 'No branch-and-bound nodes in this step.' });
    }

    const byDepth = new Map();
    let maxDepth = 0;
    for (const nd of tree) {
        const d = nd.depth ?? 0;
        if (!byDepth.has(d)) byDepth.set(d, []);
        byDepth.get(d).push(nd);
        if (d > maxDepth) maxDepth = d;
    }

    const maxRow = Math.max(...[...byDepth.values()].map((l) => l.length), 1);
    const width = Math.max(540, maxRow * 108 + 40);
    const rowH = 74;
    const height = Math.max(190, (maxDepth + 1) * rowH + 36);
    const pos = new Map();

    for (const [d, list] of byDepth.entries()) {
        const y = 34 + d * rowH;
        const stepX = width / (list.length + 1);
        list.forEach((nd, idx) => pos.set(nd.id, { x: stepX * (idx + 1), y, node: nd }));
    }

    const svg = svgEl('svg', {
        className: 'cl-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': 'MIP Branch and Bound search tree'
    });

    for (const nd of tree) {
        if (nd.parentId === undefined || nd.parentId === null || !pos.has(nd.parentId)) continue;
        const a = pos.get(nd.parentId);
        const b = pos.get(nd.id);
        svg.appendChild(svgEl('line', {
            x1: a.x, y1: a.y + 18, x2: b.x, y2: b.y - 18,
            stroke: 'var(--cl-grid-bold)',
            'stroke-width': 1.4
        }));
    }

    for (const nd of tree) {
        const pt = pos.get(nd.id);
        const isCurrent = nd.id === activeId;
        let fill = 'var(--cl-surface-alt)';
        let stroke = 'var(--cl-grid-bold)';
        if (nd.state === 'integer' || nd.state === 'incumbent') {
            fill = 'var(--cl-ok-bg)';
            stroke = 'var(--cl-ok-text)';
        } else if (nd.state === 'pruned' || nd.state === 'pruned_bound') {
            fill = 'var(--cl-warn-bg)';
            stroke = 'var(--cl-warn-text)';
        } else if (nd.state === 'infeasible') {
            fill = 'var(--cl-bad-bg)';
            stroke = 'var(--cl-bad-text)';
        } else if (nd.state === 'branched') {
            fill = 'var(--cl-info-bg)';
            stroke = 'var(--cl-info-text)';
        }

        const w = 96;
        const h = 38;
        const g = svgEl('g');
        g.appendChild(svgEl('rect', {
            x: pt.x - w / 2, y: pt.y - h / 2, width: w, height: h, rx: 7,
            fill,
            stroke: isCurrent ? 'var(--cl-focus)' : stroke,
            'stroke-width': isCurrent ? 2.6 : 1.4
        }));
        g.appendChild(svgEl('text', {
            x: pt.x, y: pt.y - 4,
            fill: 'var(--cl-svg-label)',
            'font-size': '9.5',
            'font-weight': '700',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: `#${nd.id} ${nd.branchNote || ''}`
        }));
        const bndText = nd.lpBound !== undefined && nd.lpBound !== null
            ? `LP=${fmtNum(nd.lpBound, 2)} (${nd.state})`
            : String(nd.state);
        g.appendChild(svgEl('text', {
            x: pt.x, y: pt.y + 11,
            fill: 'var(--cl-svg-sub)',
            'font-size': '8.5',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: bndText
        }));
        svg.appendChild(g);
    }

    return svg;
}

export function renderLpMipStage(container, { presetKey, model, result, stepIdx }) {
    clear(container);
    if (!model || !result) return;
    const steps = result.trace?.steps || [];
    const curStep = stepIdx >= 0 && stepIdx < steps.length ? steps[stepIdx] : null;

    if (result.mode === 'lp') {
        const isTwoVar = (model.variables || []).length === 2
            && model.variables[0].name === 'x'
            && model.variables[1].name === 'y';

        const split = el('div', { className: isTwoVar ? 'cl-split-2' : '' });
        if (isTwoVar) {
            const polyBox = el('div', { className: 'cl-subbox' });
            polyBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
                'Feasible Region & Sliding Objective',
                el('span', { className: 'cl-meta', text: 'Dashed amber = iso-profit line' })
            ]));
            polyBox.appendChild(renderTwoVarLpPolygon(model, steps, stepIdx));
            split.appendChild(polyBox);
        }

        const tabBox = el('div', { className: 'cl-subbox' });
        tabBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
            'Simplex Tableau',
            el('span', { className: 'cl-meta', text: curStep?.payload?.entering ? `enter ${curStep.payload.entering}, leave ${curStep.payload.leaving}` : `Status: ${result.status}` })
        ]));
        tabBox.appendChild(renderSimplexTableau(curStep));

        // Duals panel if optimal
        if (result.status === 'OPTIMAL' && result.solution) {
            const duals = result.solution.duals || [];
            const dualText = (model.constraints || []).map((c, i) => `${c.name}: ${fmtNum(duals[i], 4)}`).join(' | ');
            tabBox.appendChild(el('p', {
                className: 'cl-hint',
                text: `Optimal primal: ${Object.entries(result.solution.values || {}).map(([k, v]) => `${k}=${fmtNum(v, 4)}`).join(', ')} | Objective = ${fmtNum(result.solution.objective, 4)}`
            }));
            tabBox.appendChild(el('p', {
                className: 'cl-hint',
                text: `Dual shadow prices: ${dualText}`
            }));
        }
        split.appendChild(tabBox);
        container.appendChild(split);
        return;
    }

    // MIP mode
    const treeBox = el('div', { className: 'cl-subbox' });
    treeBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        'Branch-and-Bound Tree',
        el('span', { className: 'cl-meta', text: `Status: ${result.status}` })
    ]));
    if (result.status === 'INFEASIBLE_OR_UNBOUNDED') {
        treeBox.appendChild(el('div', { className: 'cl-callout cl-callout-info' }, [
            el('strong', { text: 'Status: INFEASIBLE_OR_UNBOUNDED. ' }),
            'The LP relaxation is unbounded along a ray, so the integer program cannot have a finite optimum (it is either integer-infeasible or unbounded). Inspect the certificate below for the verified recession ray.'
        ]));
    }
    treeBox.appendChild(renderMipTree(curStep));
    container.appendChild(treeBox);
}

export function renderKnapsackComparison(container, knapSummary) {
    clear(container);
    if (!knapSummary) return;

    const { lpRes, mipRes, roundDownValue, roundDownWeight, roundDownItems, values, weights, capacity } = knapSummary;
    const table = el('table', { className: 'cl-data-table', 'aria-label': 'Knapsack LP relaxation versus round-down versus integer MIP' });
    table.appendChild(el('thead', {}, el('tr', {}, [
        el('th', { text: 'Method' }),
        el('th', { text: 'Objective' }),
        el('th', { text: 'Weight / Cap' }),
        el('th', { text: 'Variable Assignment' }),
        el('th', { text: 'Verdict' })
    ])));

    const lpVals = lpRes?.solution?.values || {};
    const lpAssign = values.map((_, i) => `x_${i}=${fmtNum(lpVals[`x_${i}`] ?? 0, 2)}`).join(', ');
    const lpWt = values.reduce((s, _, i) => s + (lpVals[`x_${i}`] ?? 0) * weights[i], 0);

    const mipVals = mipRes?.solution?.values || {};
    const mipAssign = values.map((_, i) => `x_${i}=${fmtNum(mipVals[`x_${i}`] ?? 0, 0)}`).join(', ');
    const mipWt = values.reduce((s, _, i) => s + (mipVals[`x_${i}`] ?? 0) * weights[i], 0);
    const mipItems = values.map((_, i) => ((mipVals[`x_${i}`] ?? 0) > 0.5 ? i : null)).filter((x) => x !== null);

    const tbody = el('tbody', {}, [
        el('tr', {}, [
            el('td', { text: 'LP Relaxation (continuous 0 <= x_i <= 1)' }),
            el('td', { text: fmtNum(lpRes?.solution?.objective, 4) }),
            el('td', { text: `${fmtNum(lpWt, 2)} / ${capacity}` }),
            el('td', { text: lpAssign }),
            el('td', { text: 'Valid upper bound, NOT integer-feasible when fractional' })
        ]),
        el('tr', { className: 'cl-warn-row' }, [
            el('td', { text: 'Naive Round-Down of LP Solution' }),
            el('td', { text: String(roundDownValue) }),
            el('td', { text: `${roundDownWeight} / ${capacity}` }),
            el('td', { text: `items {${roundDownItems.join(', ')}}` }),
            el('td', { text: roundDownValue < (mipRes?.solution?.objective ?? 0) ? 'Feasible, but SUBOPTIMAL (misses integer optimum)' : 'Matches integer optimum at this capacity' })
        ]),
        el('tr', { className: 'cl-highlight-row' }, [
            el('td', { text: 'Integer MIP (Branch-and-Bound)' }),
            el('td', { text: fmtNum(mipRes?.solution?.objective, 4) }),
            el('td', { text: `${fmtNum(mipWt, 2)} / ${capacity}` }),
            el('td', { text: `${mipAssign} (items {${mipItems.join(', ')}})` }),
            el('td', { text: 'Proved integer OPTIMAL' })
        ])
    ]);
    table.appendChild(tbody);
    container.appendChild(el('div', { className: 'cl-table-wrap' }, [table]));
    container.appendChild(el('p', {
        className: 'cl-hint',
        text: 'Rounding an LP relaxation down produces a feasible integer point, not an optimal one: at capacity 14, LP gives 26.5, rounding down gives 23, while Branch-and-Bound proves the integer optimum is 25.'
    }));
}
