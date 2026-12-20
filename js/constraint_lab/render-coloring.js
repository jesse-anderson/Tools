// Renders Graph Coloring on a shared SVG graph layout across Greedy, DSATUR, CP, and SAT,
// plus a four-way comparison table distinguishing heuristic upper bounds from exact proofs.

import { el, svgEl, clear } from './dom.js';
import { getColoringGraphLayout } from './presets.js';

const PALETTE = [
    { fill: '#0284c7', text: '#ffffff' },
    { fill: '#d97706', text: '#ffffff' },
    { fill: '#16a34a', text: '#ffffff' },
    { fill: '#dc2626', text: '#ffffff' },
    { fill: '#7c3aed', text: '#ffffff' },
    { fill: '#0d9488', text: '#ffffff' },
    { fill: '#db2777', text: '#ffffff' },
    { fill: '#4f46e5', text: '#ffffff' }
];

function colorStyle(colorIdx) {
    if (colorIdx === null || colorIdx === undefined || colorIdx < 0) {
        return { fill: 'var(--cl-surface-alt)', text: 'var(--cl-svg-label)' };
    }
    return PALETTE[colorIdx % PALETTE.length];
}

export function renderColoringStage(container, { graphKey, graphMeta, method, greedyOrder, result, stepIdx }) {
    clear(container);
    if (!graphMeta) return;

    const steps = result?.trace?.steps || [];
    const curStep = stepIdx >= 0 && stepIdx < steps.length ? steps[stepIdx] : null;
    const p = curStep?.payload || {};
    const colorsSoFar = Array.isArray(p.colorsSoFar)
        ? p.colorsSoFar
        : (stepIdx >= steps.length - 1 && result?.solution?.colors ? result.solution.colors : new Array(graphMeta.nodes).fill(null));

    const pts = getColoringGraphLayout(graphKey, graphMeta.nodes);
    const width = 560;
    const height = 340;
    const padX = 48;
    const padY = 34;

    const mapPt = (pt) => ({
        x: padX + pt.x * (width - 2 * padX),
        y: padY + pt.y * (height - 2 * padY)
    });

    const svg = svgEl('svg', {
        className: 'cl-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': `${graphMeta.name} colored by ${method}`
    });

    // Edges first, checking for any conflict (should be zero on valid colorings)
    for (const [u, v] of graphMeta.edges) {
        const a = mapPt(pts[u]);
        const b = mapPt(pts[v]);
        const cu = colorsSoFar[u];
        const cv = colorsSoFar[v];
        const conflict = cu !== null && cu !== undefined && cu === cv;
        const touchingActive = p.node === u || p.node === v;
        svg.appendChild(svgEl('line', {
            x1: a.x, y1: a.y, x2: b.x, y2: b.y,
            stroke: conflict ? 'var(--cl-bad-text)' : (touchingActive ? 'var(--cl-focus)' : 'var(--cl-edge-muted)'),
            'stroke-width': conflict ? 2.6 : (touchingActive ? 2 : 1.1),
            opacity: graphMeta.nodes > 15 && !touchingActive ? 0.55 : 0.9
        }));
    }

    const r = graphMeta.nodes > 16 ? 12 : 16;
    const orderRank = new Map();
    if (method === 'greedy' && Array.isArray(greedyOrder)) {
        greedyOrder.forEach((v, idx) => orderRank.set(v, idx + 1));
    }

    for (let i = 0; i < graphMeta.nodes; i++) {
        const pt = mapPt(pts[i]);
        const c = colorsSoFar[i];
        const st = colorStyle(c);
        const isActive = p.node === i;
        const g = svgEl('g');
        g.appendChild(svgEl('title', {
            text: `Node v${i}: ${c === null || c === undefined ? 'uncolored' : `color ${c}`}`
        }));
        g.appendChild(svgEl('circle', {
            cx: pt.x, cy: pt.y, r: isActive ? r + 3 : r,
            fill: st.fill,
            stroke: isActive ? 'var(--cl-focus)' : 'var(--cl-grid-bold)',
            'stroke-width': isActive ? 3 : 1.4
        }));
        g.appendChild(svgEl('text', {
            x: pt.x, y: pt.y + 4,
            fill: st.text,
            'font-size': graphMeta.nodes > 16 ? '9.5' : '11',
            'font-weight': '700',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: `v${i}`
        }));

        if (orderRank.has(i)) {
            g.appendChild(svgEl('text', {
                x: pt.x + (graphKey === 'crown' ? (i < 6 ? -24 : 24) : 0),
                y: graphKey === 'crown' ? pt.y + 4 : pt.y - r - 5,
                fill: 'var(--cl-svg-sub)',
                'font-size': '9',
                'font-family': 'JetBrains Mono, monospace',
                'text-anchor': 'middle',
                text: `#${orderRank.get(i)}`
            }));
        }
        svg.appendChild(g);
    }

    const box = el('div', { className: 'cl-subbox' });
    const badgeText = method === 'cp' || method === 'sat'
        ? `Exact search (testing k = ${p.candidateK ?? result?.solution?.numColors ?? '?'})`
        : (method === 'dsatur'
            ? `Heuristic upper bound (saturation degree${p.saturationDegree !== undefined ? ` = ${p.saturationDegree}` : ''})`
            : 'Heuristic upper bound (fixed vertex order)');
    box.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        `${graphMeta.name} (${graphMeta.nodes} nodes, ${graphMeta.edges.length} edges, ${graphMeta.triangles} triangles)`,
        el('span', { className: 'cl-meta', text: badgeText })
    ]));
    box.appendChild(svg);

    // Legend strip for colors used
    const used = [...new Set(colorsSoFar.filter((c) => c !== null && c !== undefined))].sort((a, b) => a - b);
    const legend = el('div', { className: 'cl-row cl-row-tight' }, [
        el('span', { className: 'cl-meta', text: `Colors in view: ${used.length}` }),
        ...used.map((c) => el('span', { className: 'cl-status-pill', text: `C${c}` }))
    ]);
    box.appendChild(legend);
    container.appendChild(box);
}

export function renderColoringComparison(container, rows, onSelectMethod) {
    clear(container);
    if (!rows || rows.length === 0) return;

    const table = el('table', { className: 'cl-data-table', 'aria-label': 'Graph coloring methods comparison' });
    table.appendChild(el('thead', {}, el('tr', {}, [
        el('th', { text: 'Method' }),
        el('th', { text: 'Status' }),
        el('th', { text: 'Colors Used' }),
        el('th', { text: 'Optimality Guarantee' }),
        el('th', { text: 'Sub-solver Steps' }),
        el('th', { text: 'Solve (ms)' }),
        el('th', { text: 'Trace' })
    ])));
    const tbody = el('tbody');
    for (const r of rows) {
        const isExact = r.status === 'OPTIMAL';
        const guarantee = isExact
            ? 'Proved chromatic number (k-1 infeasible)'
            : 'Valid coloring only (heuristic upper bound, not proved minimal)';
        tbody.appendChild(el('tr', { className: isExact ? 'cl-highlight-row' : '' }, [
            el('td', { text: r.label }),
            el('td', {}, [
                r.status,
                isExact ? el('span', { className: 'cl-row-tag', text: 'proved optimal' }) : null
            ]),
            el('td', { text: String(r.numColors ?? '--') }),
            el('td', { text: guarantee }),
            el('td', { text: String(r.stats?.subSolverSteps ?? '--') }),
            el('td', { text: r.elapsedMs !== undefined ? r.elapsedMs.toFixed(1) : '--' }),
            el('td', {}, [
                el('button', {
                    type: 'button',
                    className: 'cl-btn cl-btn-small',
                    text: 'Inspect',
                    onClick: () => onSelectMethod(r.methodKey)
                })
            ])
        ]));
    }
    table.appendChild(tbody);
    container.appendChild(el('div', { className: 'cl-table-wrap' }, [table]));
    container.appendChild(el('p', {
        className: 'cl-hint',
        text: 'Highlight marks proved chromatic number (OPTIMAL), not fastest solve time. Greedy and DSATUR finish faster because they make one pass and return a FEASIBLE upper bound without proving k-1 colors are infeasible.'
    }));
}
