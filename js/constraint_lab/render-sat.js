// Renders SAT decision trails by level, conflict implication graphs,
// learned clauses, CDCL-vs-DPLL comparisons, and At-Most-One encoding benchmarks.

import { el, svgEl, clear } from './dom.js';

function formatLit(lit, varNames) {
    const abs = Math.abs(lit);
    const sign = lit < 0 ? '-' : '+';
    const name = Array.isArray(varNames) && varNames[abs - 1] ? varNames[abs - 1] : `x${abs}`;
    return `${sign}${name}`;
}

// Reconstruct the decision-level trail, learned clauses, and latest implication graph up to stepIdx.
function reconstructSatState(steps, stepIdx) {
    let trailByLevel = [];
    const learnedClauses = [];
    let latestImplication = null;
    let latestConflictStepIdx = -1;
    const conflictIndices = [];

    const maxIdx = Math.min(stepIdx, steps.length - 1);
    for (let i = 0; i < steps.length; i++) {
        if (steps[i].kind === 'conflict' && steps[i].payload?.implicationGraph) {
            conflictIndices.push(i);
        }
    }

    for (let i = 0; i <= maxIdx; i++) {
        const s = steps[i];
        const p = s.payload || {};
        if (Array.isArray(p.trailByLevel)) {
            trailByLevel = p.trailByLevel.map((lvl) => ({
                level: lvl.level,
                assignments: [...(lvl.assignments || [])]
            }));
        } else if (s.kind === 'propagate' && p.lit !== undefined) {
            const dl = p.decisionLevel ?? 0;
            let col = trailByLevel.find((c) => c.level === dl);
            if (!col) {
                col = { level: dl, assignments: [] };
                trailByLevel.push(col);
                trailByLevel.sort((a, b) => a.level - b.level);
            }
            if (!col.assignments.some((a) => a.lit === p.lit)) {
                col.assignments.push({
                    lit: p.lit,
                    varName: p.varName || `x${Math.abs(p.lit)}`,
                    isDecision: false,
                    reasonClause: p.reasonClause
                });
            }
        }
        if (s.kind === 'learned_clause' && Array.isArray(p.learnedClause)) {
            learnedClauses.push({
                stepIndex: i,
                clause: p.learnedClause,
                backjumpLevel: p.backjumpLevel
            });
        }
        if (s.kind === 'conflict' && p.implicationGraph) {
            latestImplication = p.implicationGraph;
            latestConflictStepIdx = i;
        }
    }

    return { trailByLevel, learnedClauses, latestImplication, latestConflictStepIdx, conflictIndices };
}

function renderImplicationGraph(graph, varNames) {
    const nodes = graph.nodes || [];
    const edges = graph.edges || [];
    if (nodes.length === 0) {
        return el('p', { className: 'cl-hint', text: 'No implication graph nodes recorded for this conflict.' });
    }

    // Group nodes by decision level, placing CONFLICT in its own rightmost column.
    const cols = new Map();
    for (const nd of nodes) {
        const colKey = nd.isConflict ? 'CONFLICT' : String(nd.level);
        if (!cols.has(colKey)) cols.set(colKey, []);
        cols.get(colKey).push(nd);
    }

    const colKeys = [...cols.keys()].sort((a, b) => {
        if (a === 'CONFLICT') return 1;
        if (b === 'CONFLICT') return -1;
        return Number(a) - Number(b);
    });

    const colW = 112;
    const width = Math.max(420, colKeys.length * colW + 30);
    const maxColLen = Math.max(...[...cols.values()].map((l) => l.length), 1);
    const height = Math.max(190, maxColLen * 44 + 46);
    const pos = new Map();

    colKeys.forEach((key, ci) => {
        const list = cols.get(key);
        list.sort((a, b) => Number(b.isDecision) - Number(a.isDecision));
        const x = 56 + ci * colW;
        list.forEach((nd, ri) => {
            const y = 38 + ((height - 56) * (ri + 0.5)) / Math.max(1, list.length);
            pos.set(nd.id, { x, y, node: nd });
        });
    });

    const svg = svgEl('svg', {
        className: 'cl-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': `Implication graph for conflict clause ${graph.conflictClauseIndex}`
    });

    const defs = svgEl('defs', {}, [
        svgEl('marker', {
            id: 'clArrowSat',
            viewBox: '0 0 10 10',
            refX: 9, refY: 5,
            markerWidth: 6, markerHeight: 6,
            orient: 'auto'
        }, [
            svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: 'var(--cl-grid-bold)' })
        ]),
        svgEl('marker', {
            id: 'clArrowConflict',
            viewBox: '0 0 10 10',
            refX: 9, refY: 5,
            markerWidth: 6, markerHeight: 6,
            orient: 'auto'
        }, [
            svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: 'var(--cl-bad-text)' })
        ])
    ]);
    svg.appendChild(defs);

    // Column level headers
    colKeys.forEach((key, ci) => {
        svg.appendChild(svgEl('text', {
            x: 56 + ci * colW,
            y: 18,
            fill: 'var(--cl-svg-sub)',
            'font-size': '10',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: key === 'CONFLICT' ? 'Conflict' : `Level ${key}`
        }));
    });

    // Draw edges
    for (const e of edges) {
        const a = pos.get(e.from);
        const b = pos.get(e.to);
        if (!a || !b) continue;
        const isConfEdge = e.to === 'CONFLICT';
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;
        const rStart = 22;
        const rEnd = b.node.isConflict ? 34 : 24;
        const x1 = a.x + (dx / dist) * rStart;
        const y1 = a.y + (dy / dist) * rStart;
        const x2 = b.x - (dx / dist) * rEnd;
        const y2 = b.y - (dy / dist) * rEnd;

        svg.appendChild(svgEl('line', {
            x1, y1, x2, y2,
            stroke: isConfEdge ? 'var(--cl-bad-text)' : 'var(--cl-grid-bold)',
            'stroke-width': isConfEdge ? 2 : 1.2,
            'marker-end': isConfEdge ? 'url(#clArrowConflict)' : 'url(#clArrowSat)'
        }));

        svg.appendChild(svgEl('text', {
            x: (x1 + x2) / 2,
            y: (y1 + y2) / 2 - 3,
            fill: isConfEdge ? 'var(--cl-bad-text)' : 'var(--cl-svg-sub)',
            'font-size': '8.5',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: `c${e.clauseIndex}`
        }));
    }

    // Draw nodes
    for (const { x, y, node } of pos.values()) {
        const w = node.isConflict ? 66 : 54;
        const h = 24;
        let fill = 'var(--cl-surface-alt)';
        let stroke = 'var(--cl-grid-bold)';
        let textFill = 'var(--cl-svg-label)';
        if (node.isConflict) {
            fill = 'var(--cl-bad-bg)';
            stroke = 'var(--cl-bad-text)';
            textFill = 'var(--cl-bad-text)';
        } else if (node.isDecision) {
            fill = 'var(--cl-info-bg)';
            stroke = 'var(--cl-info-text)';
            textFill = 'var(--cl-info-text)';
        }
        svg.appendChild(svgEl('rect', {
            x: x - w / 2, y: y - h / 2, width: w, height: h, rx: 6,
            fill, stroke, 'stroke-width': node.isDecision || node.isConflict ? 2 : 1.2
        }));
        const label = node.isConflict ? 'CONFLICT'
            : (node.lit !== null ? formatLit(node.lit, varNames) : node.id);
        svg.appendChild(svgEl('text', {
            x, y: y + 4,
            fill: textFill,
            'font-size': '9.5',
            'font-weight': node.isDecision || node.isConflict ? '700' : '500',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: label.length > 9 ? node.id : label
        }));
    }

    return svg;
}

export function renderSatStage(container, { cnfModel, result, stepIdx, onSeek }) {
    clear(container);
    const steps = result?.trace?.steps || [];
    const varNames = cnfModel?.varNames || null;
    const state = reconstructSatState(steps, stepIdx);

    // 1. Trail by Decision Level
    const trailBox = el('div', { className: 'cl-subbox' });
    trailBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        'Assignment Trail by Decision Level',
        el('span', { className: 'cl-meta', text: 'Blue = decision, Plain = unit propagation' })
    ]));

    if (state.trailByLevel.length === 0) {
        trailBox.appendChild(el('p', { className: 'cl-hint', text: 'Trail is empty at this step.' }));
    } else {
        const cols = el('div', { className: 'cl-trail-levels' });
        for (const lvl of state.trailByLevel) {
            const col = el('div', { className: 'cl-level-col' }, [
                el('div', { className: 'cl-level-head', text: `Level ${lvl.level}` })
            ]);
            if (lvl.assignments.length === 0) {
                col.appendChild(el('span', { className: 'cl-meta', text: '(empty)' }));
            } else {
                for (const a of lvl.assignments.slice(0, 24)) {
                    const sign = a.lit < 0 ? '-' : '+';
                    const label = a.varName ? `${sign}${a.varName}` : String(a.lit);
                    col.appendChild(el('div', {
                        className: a.isDecision ? 'cl-lit-chip is-decision' : 'cl-lit-chip'
                    }, [
                        el('span', { text: label }),
                        el('span', {
                            className: 'cl-lit-reason',
                            text: a.isDecision ? 'dec' : `c${a.reasonClause ?? '?'}`
                        })
                    ]));
                }
                if (lvl.assignments.length > 24) {
                    col.appendChild(el('span', { className: 'cl-meta', text: `+${lvl.assignments.length - 24} more` }));
                }
            }
            cols.appendChild(col);
        }
        trailBox.appendChild(cols);
    }
    container.appendChild(trailBox);

    // 2. Split: Implication Graph + Learned Clauses
    const split = el('div', { className: 'cl-split-2' });

    const impBox = el('div', { className: 'cl-subbox' });
    const impHeader = el('h3', { className: 'cl-subbox-title' }, [
        'Conflict Implication Graph',
        state.conflictIndices.length > 0
            ? el('button', {
                type: 'button',
                className: 'cl-btn cl-btn-small',
                text: `Jump to Conflict (${state.conflictIndices.length})`,
                onClick: () => {
                    const next = state.conflictIndices.find((idx) => idx > stepIdx) ?? state.conflictIndices[0];
                    onSeek(next);
                }
            })
            : el('span', { className: 'cl-meta', text: '0 conflicts in trace' })
    ]);
    impBox.appendChild(impHeader);

    if (state.latestImplication) {
        impBox.appendChild(el('p', {
            className: 'cl-hint',
            text: `Conflict at step ${state.latestConflictStepIdx + 1} on clause #${state.latestImplication.conflictClauseIndex}: [${(state.latestImplication.conflictClause || []).join(', ')}]`
        }));
        impBox.appendChild(renderImplicationGraph(state.latestImplication, varNames));
    } else if (state.conflictIndices.length > 0) {
        impBox.appendChild(el('p', {
            className: 'cl-hint',
            text: 'Step forward to a conflict step (or click Jump to Conflict) to inspect the implication graph.'
        }));
    } else {
        impBox.appendChild(el('p', {
            className: 'cl-hint',
            text: 'Unit propagation solved this instance with zero conflicts.'
        }));
    }

    const learnedBox = el('div', { className: 'cl-subbox' });
    learnedBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        'Learned 1-UIP Clauses',
        el('span', { className: 'cl-meta', text: `${state.learnedClauses.length} learned so far` })
    ]));
    if (state.learnedClauses.length === 0) {
        learnedBox.appendChild(el('p', {
            className: 'cl-hint',
            text: 'No learned clauses at this step (DPLL does not learn clauses; CDCL learns a 1-UIP clause on each conflict).'
        }));
    } else {
        const list = el('ul', { className: 'cl-cert-checks' });
        for (const lc of state.learnedClauses.slice(-8).reverse()) {
            const textClause = lc.clause.map((l) => formatLit(l, varNames)).join(' OR ');
            list.appendChild(el('li', { className: 'cl-cert-check' }, [
                el('span', { className: 'cl-cert-mark is-pass', text: `L${lc.backjumpLevel}` }),
                el('span', { text: `(${textClause})` })
            ]));
        }
        learnedBox.appendChild(list);
    }

    split.appendChild(impBox);
    split.appendChild(learnedBox);
    container.appendChild(split);
}

export function renderSatComparison(container, data) {
    clear(container);
    if (!data) return;

    if (data.kind === 'cdcl_dpll') {
        const table = el('table', { className: 'cl-data-table', 'aria-label': 'CDCL versus DPLL comparison' });
        table.appendChild(el('thead', {}, el('tr', {}, [
            el('th', { text: 'Solver' }),
            el('th', { text: 'Status' }),
            el('th', { text: 'Decisions' }),
            el('th', { text: 'Propagations' }),
            el('th', { text: 'Conflicts' }),
            el('th', { text: 'Learned Clauses' }),
            el('th', { text: 'Backjumps' }),
            el('th', { text: 'Solve (ms)' })
        ])));
        const tbody = el('tbody');
        const conflicts = data.rows.map((r) => r.stats?.conflicts ?? Infinity);
        const minConf = Math.min(...conflicts);
        const maxConf = Math.max(...conflicts);
        const hasUniqueMin = data.rows.length > 1 && minConf < maxConf;
        for (const r of data.rows) {
            const isFewestConf = hasUniqueMin && (r.stats?.conflicts ?? Infinity) === minConf;
            tbody.appendChild(el('tr', { className: isFewestConf ? 'cl-highlight-row' : '' }, [
                el('td', { text: r.label }),
                el('td', { text: r.status }),
                el('td', { text: String(r.stats?.decisions ?? '--') }),
                el('td', { text: String(r.stats?.propagations ?? '--') }),
                el('td', {}, [
                    String(r.stats?.conflicts ?? '--'),
                    isFewestConf ? el('span', { className: 'cl-row-tag', text: 'fewest conflicts' }) : null
                ]),
                el('td', { text: String(r.stats?.learnedClauses ?? 0) }),
                el('td', { text: String(r.stats?.backjumps ?? 0) }),
                el('td', { text: r.elapsedMs !== undefined ? r.elapsedMs.toFixed(1) : '--' })
            ]));
        }
        table.appendChild(tbody);
        container.appendChild(el('div', { className: 'cl-table-wrap' }, [table]));
        container.appendChild(el('p', {
            className: 'cl-hint',
            text: 'Highlight marks fewest conflicts, not fastest wall time. CDCL learns 1-UIP clauses and backjumps to cut search conflicts, while DPLL does less bookkeeping per step and can finish in fewer milliseconds on tiny instances.'
        }));
        return;
    }

    if (data.kind === 'amo') {
        const table = el('table', { className: 'cl-data-table', 'aria-label': 'At-Most-One encoding sizes and solve effort' });
        table.appendChild(el('thead', {}, el('tr', {}, [
            el('th', { text: 'Encoding' }),
            el('th', { text: 'n=8 (Clauses / Aux)' }),
            el('th', { text: 'n=100 (Clauses / Aux)' }),
            el('th', { text: 'Instance Vars' }),
            el('th', { text: 'Instance Clauses' }),
            el('th', { text: 'Decisions' }),
            el('th', { text: 'Propagations' }),
            el('th', { text: 'Conflicts' })
        ])));
        const tbody = el('tbody');
        for (const r of data.rows) {
            tbody.appendChild(el('tr', {}, [
                el('td', { text: r.label }),
                el('td', { text: `${r.n8.clausesAdded} / ${r.n8.auxVars}` }),
                el('td', { text: `${r.n100.clausesAdded} / ${r.n100.auxVars}` }),
                el('td', { text: String(r.numVars ?? '--') }),
                el('td', { text: String(r.numClauses ?? '--') }),
                el('td', { text: String(r.stats?.decisions ?? '--') }),
                el('td', { text: String(r.stats?.propagations ?? '--') }),
                el('td', { text: String(r.stats?.conflicts ?? '--') })
            ]));
        }
        table.appendChild(tbody);
        container.appendChild(el('div', { className: 'cl-table-wrap' }, [table]));
        container.appendChild(el('p', {
            className: 'cl-hint',
            text: 'Pairwise uses n(n-1)/2 clauses with 0 auxiliary variables; Sinz sequential counter uses 3n-4 clauses and n-1 auxiliary variables; Bitwise uses n*ceil(log2 n) clauses and ceil(log2 n) auxiliary variables. Smaller clause counts trade off against auxiliary variables and propagation work, so no single encoding is fastest on every formula.'
        }));
    }
}
