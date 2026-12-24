// Renders Graph Coloring teaching lessons on a shared SVG layout with active-node rings,
// neighbor color lists, exact-k search logs, and a four-way heuristic-vs-exact comparison table.

import { el, svgEl, clear } from './dom.js';
import { getColoringGraphLayout } from './presets.js';
import { COLORING_PALETTE, colorInfo } from './lesson-coloring.js';

function capitalize(str) {
    const s = String(str || '');
    return s ? s[0].toUpperCase() + s.slice(1) : '';
}

function colorChipClass(colorIdx) {
    if (colorIdx === null || colorIdx === undefined || colorIdx < 0) {
        return 'cl-col-chip is-uncolored';
    }
    return `cl-col-chip is-c${colorIdx % COLORING_PALETTE.length}`;
}

function renderColoringSidebar(lesson, step, graphMeta) {
    const method = lesson.method;
    const isExact = method === 'cp' || method === 'sat';
    const box = el('div', { className: 'cl-subbox cl-col-sidebar' });

    if (isExact) {
        box.appendChild(el('h3', { className: 'cl-subbox-title' }, [
            'Exact-k Search Progress',
            el('span', { className: 'cl-meta', text: method.toUpperCase() })
        ]));
        const attempts = step.kAttempts || [];
        if (attempts.length === 0) {
            box.appendChild(el('p', {
                className: 'cl-hint',
                text: 'Step forward to watch the solver test k = 1, 2, ... until the smallest valid coloring succeeds.'
            }));
        } else {
            const list = el('ul', { className: 'cl-col-k-list' });
            for (const att of attempts) {
                const isFail = att.outcome === 'infeasible';
                list.appendChild(el('li', {
                    className: `cl-col-k-row ${isFail ? 'is-fail' : 'is-ok'}`,
                    dataset: { candidateK: att.k, outcome: att.outcome }
                }, [
                    el('span', { className: 'cl-col-k-label', text: `k = ${att.k}` }),
                    el('span', { className: `cl-status-pill ${isFail ? 'is-bad' : 'is-ok'}`, text: isFail ? 'failed' : 'valid' }),
                    el('span', { className: 'cl-col-k-detail', text: att.detail })
                ]));
            }
            box.appendChild(list);
        }
        return box;
    }

    // Greedy / DSATUR: show the active node and its neighbors' colors.
    const activeNode = step.activeNode;
    box.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        activeNode !== null && activeNode !== undefined ? `Node v${activeNode} & Neighbors` : 'Neighbors & Colors',
        el('span', { className: 'cl-meta', text: method === 'dsatur' ? 'DSATUR' : 'Greedy' })
    ]));

    if (activeNode === null || activeNode === undefined) {
        const coloredCount = (step.colorsSoFar || []).filter((c) => c !== null && c !== undefined).length;
        box.appendChild(el('p', {
            className: 'cl-hint',
            text: coloredCount === 0
                ? 'Step forward to see each node picked, its neighbors listed with their current colors, and the smallest free color chosen.'
                : `${coloredCount} of ${graphMeta.nodes} nodes colored.`
        }));
        return box;
    }

    const chosen = colorInfo(step.assignedColor);
    const headerRow = el('div', { className: 'cl-col-decision-card', dataset: { activeNode } }, [
        el('div', { className: 'cl-col-decision-line' }, [
            el('strong', { text: `Deciding v${activeNode}` }),
            el('span', { className: colorChipClass(step.assignedColor), text: capitalize(chosen.name) })
        ]),
        el('p', {
            className: 'cl-meta',
            text: method === 'dsatur'
                ? `Saturation degree: ${step.saturationDegree} distinct neighbor ${step.saturationDegree === 1 ? 'color' : 'colors'}`
                : `Distinct neighbor colors: ${(step.blockedColors || []).length}`
        })
    ]);
    box.appendChild(headerRow);

    const neighbors = step.neighborDetails || [];
    const list = el('ul', { className: 'cl-col-neighbor-list', 'aria-label': `Neighbors of node v${activeNode}` });
    for (const nb of neighbors) {
        const info = colorInfo(nb.color);
        list.appendChild(el('li', {
            className: 'cl-col-neighbor-row',
            dataset: { neighborNode: nb.node, neighborColor: info.name }
        }, [
            el('span', { className: 'cl-col-nb-name', text: `v${nb.node}` }),
            el('span', { className: colorChipClass(nb.color), text: capitalize(info.name) })
        ]));
    }
    box.appendChild(list);
    return box;
}

export function renderColoringStage(container, { graphKey, graphMeta, method, greedyOrder, result, lesson, stepIdx }) {
    clear(container);
    if (!graphMeta) return;

    const isLesson = Boolean(lesson && lesson.isLesson);
    const steps = isLesson ? (lesson.steps || []) : (result?.trace?.steps || []);
    const clampedIdx = steps.length > 0 ? Math.max(0, Math.min(steps.length - 1, stepIdx)) : -1;
    const curStep = clampedIdx >= 0 ? steps[clampedIdx] : null;
    const colorsSoFar = isLesson
        ? (curStep?.colorsSoFar || new Array(graphMeta.nodes).fill(null))
        : (Array.isArray(curStep?.payload?.colorsSoFar)
            ? curStep.payload.colorsSoFar
            : new Array(graphMeta.nodes).fill(null));
    const activeNode = isLesson ? curStep?.activeNode : curStep?.payload?.node;
    const activeSat = isLesson ? curStep?.saturationDegree : curStep?.payload?.saturationDegree;
    const activeK = isLesson ? curStep?.candidateK : curStep?.payload?.candidateK;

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

    for (const [u, v] of graphMeta.edges) {
        const a = mapPt(pts[u]);
        const b = mapPt(pts[v]);
        const cu = colorsSoFar[u];
        const cv = colorsSoFar[v];
        const conflict = cu !== null && cu !== undefined && cu === cv;
        const touchingActive = activeNode === u || activeNode === v;
        svg.appendChild(svgEl('line', {
            x1: a.x, y1: a.y, x2: b.x, y2: b.y,
            stroke: conflict ? 'var(--cl-bad-text)' : (touchingActive ? 'var(--cl-focus)' : 'var(--cl-edge-muted)'),
            'stroke-width': conflict ? 2.6 : (touchingActive ? 2.4 : 1.1),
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
        const st = colorInfo(c);
        const isActive = activeNode === i;
        const g = svgEl('g', {
            className: isActive ? 'cl-col-node is-active' : 'cl-col-node',
            'data-node': String(i),
            'data-color': st.name
        });
        g.appendChild(svgEl('title', {
            text: `Node v${i}: ${st.name}`
        }));
        if (isActive) {
            g.appendChild(svgEl('circle', {
                cx: pt.x, cy: pt.y, r: r + 7,
                fill: 'none',
                stroke: 'var(--cl-focus)',
                'stroke-width': 2.5,
                'stroke-dasharray': '4 3'
            }));
        }
        g.appendChild(svgEl('circle', {
            cx: pt.x, cy: pt.y, r: isActive ? r + 2 : r,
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
                x: pt.x + (graphKey === 'crown' ? (i < 6 ? -26 : 26) : 0),
                y: graphKey === 'crown' ? pt.y + 4 : pt.y - r - 6,
                fill: 'var(--cl-svg-sub)',
                'font-size': '9',
                'font-family': 'JetBrains Mono, monospace',
                'text-anchor': 'middle',
                text: `#${orderRank.get(i)}`
            }));
        }
        svg.appendChild(g);
    }

    const graphBox = el('div', { className: 'cl-subbox' });
    const badgeText = method === 'cp' || method === 'sat'
        ? (activeK !== null && activeK !== undefined ? `Exact search (testing k = ${activeK})` : 'Exact chromatic search')
        : (method === 'dsatur'
            ? (activeSat !== null && activeSat !== undefined ? `Saturation degree = ${activeSat}` : 'DSATUR heuristic')
            : 'Greedy heuristic (fixed order)');
    graphBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        `${graphMeta.name} (${graphMeta.nodes} nodes, ${graphMeta.edges.length} edges, ${graphMeta.triangles} triangles)`,
        el('span', { className: 'cl-meta', text: badgeText })
    ]));
    graphBox.appendChild(svg);

    const used = [...new Set(colorsSoFar.filter((c) => c !== null && c !== undefined))].sort((a, b) => a - b);
    const legend = el('div', { className: 'cl-row cl-row-tight' }, [
        el('span', { className: 'cl-meta', text: `Colors in view: ${used.length}` }),
        ...used.map((c) => el('span', { className: colorChipClass(c), text: capitalize(colorInfo(c).name) }))
    ]);
    graphBox.appendChild(legend);

    if (isLesson && curStep) {
        const split = el('div', { className: 'cl-lesson-split' }, [
            graphBox,
            renderColoringSidebar(lesson, curStep, graphMeta)
        ]);
        container.appendChild(split);
    } else {
        container.appendChild(graphBox);
    }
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
