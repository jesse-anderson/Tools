// Renders Network Flow teaching lessons (Max Flow / Min Cut, Residual Graphs, Bipartite Matching,
// Min-Cost Flow with potentials, and Linear Sum Assignment) with saturated-arc and cut highlights.

import { el, svgEl, clear } from './dom.js';
import { getFlowNodePositions } from './presets.js';
import { displayFlowNode } from './lesson-flows.js';

function pathHasArc(pathNodes, u, v) {
    if (!Array.isArray(pathNodes) || pathNodes.length < 2) return false;
    for (let i = 0; i < pathNodes.length - 1; i++) {
        if (pathNodes[i] === u && pathNodes[i + 1] === v) return true;
    }
    return false;
}

function drawCurvedArc(svg, a, b, curveOffset, attrs, labelText, labelColor, extraData = null) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const r = 20;
    const x1 = a.x + (dx / dist) * r;
    const y1 = a.y + (dy / dist) * r;
    const x2 = b.x - (dx / dist) * r;
    const y2 = b.y - (dy / dist) * r;
    const cx = (x1 + x2) / 2 + nx * curveOffset;
    const cy = (y1 + y2) / 2 + ny * curveOffset;

    const d = Math.abs(curveOffset) < 0.5
        ? `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`
        : `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;

    const pathAttrs = { d, fill: 'none', ...attrs };
    if (extraData) {
        for (const [k, v] of Object.entries(extraData)) pathAttrs[k] = String(v);
    }
    svg.appendChild(svgEl('path', pathAttrs));

    if (labelText) {
        const lx = Math.abs(curveOffset) < 0.5 ? (x1 + x2) / 2 + nx * 11 : cx + nx * 9;
        const ly = Math.abs(curveOffset) < 0.5 ? (y1 + y2) / 2 + ny * 11 : cy + ny * 9;
        svg.appendChild(svgEl('text', {
            x: lx, y: ly,
            fill: labelColor || 'var(--cl-svg-label)',
            'font-size': '9.5',
            'font-weight': '600',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: labelText
        }));
    }
}

export function renderFlowStage(container, { presetKey, model, result, lesson, stepIdx, flowViewMode, onToggleFlowView }) {
    clear(container);
    if (!model || !result) return;

    const isLesson = Boolean(lesson && lesson.isLesson);
    const steps = isLesson ? (lesson.steps || []) : (result.trace?.steps || []);
    const clampedIdx = steps.length > 0 ? Math.max(0, Math.min(steps.length - 1, stepIdx)) : -1;
    const curStep = clampedIdx >= 0 ? steps[clampedIdx] : null;
    const p = isLesson ? curStep : (curStep?.payload || {});
    const arcFlows = p?.arcFlows || [];
    const augPath = p?.augmentingPath || null;
    const isFinalCut = isLesson ? Boolean(curStep?.isMinCut) : curStep?.kind === 'min_cut';
    const isBipartite = presetKey === 'bipartite';
    const isAssignment = presetKey === 'linear_assignment';
    const isMcf = presetKey === 'min_cost_flow';
    const isCostFamily = isMcf || isAssignment;
    const showResidual = flowViewMode === 'residual' && !isAssignment;

    const posNorm = getFlowNodePositions(presetKey, model);
    const width = 620;
    const height = isBipartite || isAssignment ? 340 : 320;
    const padX = isAssignment ? 76 : 48;
    const padY = 46;
    const pos = {};
    for (const [name, pt] of Object.entries(posNorm)) {
        pos[name] = {
            x: padX + pt.x * (width - 2 * padX),
            y: padY + pt.y * (height - 2 * padY)
        };
    }

    const svg = svgEl('svg', {
        className: 'cl-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': `${presetKey} ${showResidual ? 'residual' : 'flow'} network graph`
    });

    const mkArrow = (id, fill) => svgEl('marker', {
        id, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto'
    }, [svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill })]);

    svg.appendChild(svgEl('defs', {}, [
        mkArrow('clFlowDef', 'var(--cl-edge-muted)'),
        mkArrow('clFlowAug', 'var(--cl-focus)'),
        mkArrow('clFlowSat', 'var(--cl-ok-text)'),
        mkArrow('clFlowCut', 'var(--cl-bad-text)'),
        mkArrow('clFlowFwd', 'var(--cl-info-text)'),
        mkArrow('clFlowBack', 'var(--cl-warn-text)')
    ]));

    // Derive cut strictly from trace step data so truncated traces never leak final cuts.
    const sourceSide = new Set(isFinalCut ? (isLesson ? (curStep?.sourceSide || []) : (p?.reachableFromSource || [])) : []);
    const cutArcSet = new Set(
        isFinalCut
            ? (isLesson
                ? (curStep?.cutArcs || []).map((a) => `${a.from}->${a.to}`)
                : arcFlows.filter((a) => sourceSide.has(a.from) && !sourceSide.has(a.to)).map((a) => `${a.from}->${a.to}`))
            : []
    );
    const vertexCover = new Set(
        isBipartite && isFinalCut && (!isLesson || curStep?.isSolution)
            ? (result.solution?.minimumVertexCover || [])
            : []
    );

    const arcPairSet = new Set(arcFlows.map((a) => `${a.from}->${a.to}`));

    if (showResidual) {
        for (const arc of arcFlows) {
            const a = pos[arc.from];
            const b = pos[arc.to];
            if (!a || !b) continue;
            const fwd = (arc.capacity ?? 0) - (arc.flow ?? 0);
            const back = arc.flow ?? 0;
            const onAugFwd = pathHasArc(augPath, arc.from, arc.to);
            const onAugBack = pathHasArc(augPath, arc.to, arc.from);
            if (fwd > 0) {
                drawCurvedArc(svg, a, b, 14, {
                    stroke: onAugFwd ? 'var(--cl-focus)' : 'var(--cl-info-text)',
                    'stroke-width': onAugFwd ? 3 : 1.5,
                    'marker-end': onAugFwd ? 'url(#clFlowAug)' : 'url(#clFlowFwd)'
                }, `+${fwd}`, onAugFwd ? 'var(--cl-focus)' : 'var(--cl-info-text)');
            }
            if (back > 0) {
                drawCurvedArc(svg, b, a, 18, {
                    stroke: onAugBack ? 'var(--cl-focus)' : 'var(--cl-warn-text)',
                    'stroke-width': onAugBack ? 3 : 1.4,
                    'stroke-dasharray': '5 3',
                    'marker-end': onAugBack ? 'url(#clFlowAug)' : 'url(#clFlowBack)'
                }, `-${back}`, onAugBack ? 'var(--cl-focus)' : 'var(--cl-warn-text)');
            }
        }
    } else {
        for (const arc of arcFlows) {
            const a = pos[arc.from];
            const b = pos[arc.to];
            if (!a || !b) continue;
            if (isAssignment && arc.flow === 0 && !pathHasArc(augPath, arc.from, arc.to)) {
                drawCurvedArc(svg, a, b, 0, {
                    stroke: 'var(--cl-grid-line)',
                    'stroke-width': 0.9,
                    opacity: 0.45
                }, '', null);
                continue;
            }
            const onAug = pathHasArc(augPath, arc.from, arc.to) || pathHasArc(augPath, arc.to, arc.from);
            const isCut = cutArcSet.has(`${arc.from}->${arc.to}`);
            const isSat = arc.capacity > 0 && arc.flow >= arc.capacity;
            const hasReverse = arcPairSet.has(`${arc.to}->${arc.from}`);
            const curve = hasReverse ? 14 : 0;

            let stroke = arc.flow > 0 ? (isSat ? 'var(--cl-ok-text)' : 'var(--cl-info-text)') : 'var(--cl-edge-muted)';
            let marker = arc.flow > 0 ? (isSat ? 'url(#clFlowSat)' : 'url(#clFlowFwd)') : 'url(#clFlowDef)';
            let dash = null;
            let widthStroke = isSat ? 2.6 : (arc.flow > 0 ? 2 : 1.2);

            if (isCut) {
                stroke = 'var(--cl-bad-text)';
                marker = 'url(#clFlowCut)';
                dash = '6 3';
                widthStroke = 2.8;
            } else if (onAug) {
                stroke = 'var(--cl-focus)';
                marker = 'url(#clFlowAug)';
                widthStroke = 3.2;
            }

            let label;
            if (isMcf) {
                label = `${arc.flow}/${arc.capacity} ($${arc.unitCost})${isSat ? ' full' : ''}`;
            } else if (isAssignment) {
                label = `$${arc.unitCost}`;
            } else if (isBipartite && (arc.from === '__source' || arc.to === '__sink')) {
                label = arc.flow ? '1' : '';
            } else {
                label = `${arc.flow}/${arc.capacity}${isSat && !isBipartite ? ' full' : ''}`;
            }

            drawCurvedArc(
                svg,
                a,
                b,
                curve,
                {
                    stroke,
                    'stroke-width': widthStroke,
                    'stroke-dasharray': dash,
                    'marker-end': marker
                },
                label,
                isCut ? 'var(--cl-bad-text)' : (onAug ? 'var(--cl-focus)' : (isSat ? 'var(--cl-ok-text)' : 'var(--cl-svg-label)')),
                {
                    'data-arc': `${arc.from}->${arc.to}`,
                    'data-saturated': isSat ? 'true' : 'false',
                    'data-on-aug': onAug ? 'true' : 'false',
                    'data-cut': isCut ? 'true' : 'false'
                }
            );
        }
    }

    const potentials = p?.potentials || null;
    for (const [name, pt] of Object.entries(pos)) {
        const inSource = sourceSide.has(name);
        const inCover = vertexCover.has(name);
        const onAug = Array.isArray(augPath) && augPath.includes(name);
        let fill = 'var(--cl-surface-alt)';
        let stroke = 'var(--cl-grid-bold)';
        if (inCover) {
            fill = 'var(--cl-warn-bg)';
            stroke = 'var(--cl-warn-text)';
        } else if (isFinalCut && !isBipartite) {
            fill = inSource ? 'var(--cl-info-bg)' : 'var(--cl-purple-bg)';
            stroke = inSource ? 'var(--cl-info-text)' : 'var(--cl-purple-text)';
        } else if (onAug) {
            fill = 'var(--cl-focus-dim)';
            stroke = 'var(--cl-focus)';
        }

        const shortName = displayFlowNode(name);
        svg.appendChild(svgEl('circle', {
            cx: pt.x, cy: pt.y, r: 19,
            fill, stroke, 'stroke-width': onAug || inCover ? 2.5 : 1.6
        }));
        svg.appendChild(svgEl('text', {
            x: pt.x, y: pt.y + 4,
            fill: 'var(--cl-svg-label)',
            'font-size': shortName.length > 4 ? '9' : '11',
            'font-weight': '700',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: shortName
        }));

        const normPt = posNorm[name] || { x: 0.5, y: 0.5 };
        let labelX = pt.x;
        let labelY = pt.y + 32;
        let labelAnchor = 'middle';
        if (isAssignment) {
            const onLeft = normPt.x < 0.5;
            labelX = onLeft ? pt.x - 25 : pt.x + 25;
            labelY = pt.y + 4;
            labelAnchor = onLeft ? 'end' : 'start';
        } else if (normPt.y < 0.45) {
            labelY = pt.y - 25;
        }

        if (potentials && potentials[name] !== undefined) {
            svg.appendChild(svgEl('text', {
                className: 'cl-flow-node-anno',
                x: labelX, y: labelY,
                fill: 'var(--cl-svg-sub)',
                'font-size': '9.5',
                'font-family': 'JetBrains Mono, monospace',
                'text-anchor': labelAnchor,
                text: `pi=${potentials[name]}`
            }));
        } else if (isFinalCut && !isBipartite) {
            svg.appendChild(svgEl('text', {
                className: 'cl-flow-node-anno',
                x: labelX, y: labelY,
                fill: inSource ? 'var(--cl-info-text)' : 'var(--cl-purple-text)',
                'font-size': '9.5',
                'font-weight': '600',
                'font-family': 'JetBrains Mono, monospace',
                'text-anchor': labelAnchor,
                text: inSource ? 'S-side' : 'T-side'
            }));
        }
    }

    const box = el('div', { className: 'cl-subbox' });
    const headerRight = !isAssignment && typeof onToggleFlowView === 'function'
        ? el('div', { className: 'cl-seg', role: 'group', 'aria-label': 'Flow display view' }, [
            el('button', {
                type: 'button',
                className: `cl-seg-btn${!showResidual ? ' active' : ''}`,
                text: 'Flow / Capacity',
                onClick: () => onToggleFlowView('flow')
            }),
            el('button', {
                type: 'button',
                className: `cl-seg-btn${showResidual ? ' active' : ''}`,
                text: 'Residual Graph',
                onClick: () => onToggleFlowView('residual')
            })
        ])
        : el('span', { className: 'cl-meta', text: 'Potentials and active assignments' });

    box.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        showResidual ? 'Residual Graph' : 'Flow Network',
        headerRight
    ]));

    // Live status strip for the current lesson step
    if (isLesson && curStep) {
        if (isCostFamily) {
            box.appendChild(el('div', { className: 'cl-bound-strip cl-lp-pivot-strip' }, [
                el('div', { className: 'cl-bound-card' }, [
                    el('span', { className: 'cl-bound-label', text: 'Total Cost' }),
                    el('span', { className: 'cl-bound-val', dataset: { flowMetric: 'totalCost' }, text: String(curStep.totalCost ?? 0) })
                ]),
                el('div', { className: 'cl-bound-card' }, [
                    el('span', { className: 'cl-bound-label', text: isAssignment ? 'Unassigned' : 'Supply Left' }),
                    el('span', { className: 'cl-bound-val', dataset: { flowMetric: 'remainingExcess' }, text: String(curStep.remainingExcess ?? 0) })
                ]),
                el('div', { className: 'cl-bound-card' }, [
                    el('span', { className: 'cl-bound-label', text: 'Step Unit Cost' }),
                    el('span', { className: 'cl-bound-val', dataset: { flowMetric: 'unitCost' }, text: curStep.pathUnitCost !== null && curStep.pathUnitCost !== undefined ? String(curStep.pathUnitCost) : '--' })
                ])
            ]));
        } else {
            box.appendChild(el('div', { className: 'cl-bound-strip cl-lp-pivot-strip' }, [
                el('div', { className: 'cl-bound-card' }, [
                    el('span', { className: 'cl-bound-label', text: isBipartite ? 'Matched Pairs' : 'Total Flow' }),
                    el('span', { className: 'cl-bound-val', dataset: { flowMetric: 'totalFlow' }, text: String(curStep.totalFlow ?? 0) })
                ]),
                el('div', { className: 'cl-bound-card' }, [
                    el('span', { className: 'cl-bound-label', text: 'Step Bottleneck' }),
                    el('span', { className: 'cl-bound-val', dataset: { flowMetric: 'bottleneck' }, text: curStep.bottleneck !== null && curStep.bottleneck !== undefined ? `+${curStep.bottleneck}` : '--' })
                ]),
                el('div', { className: 'cl-bound-card' }, [
                    el('span', { className: 'cl-bound-label', text: 'Saturated Arcs' }),
                    el('span', { className: 'cl-bound-val', dataset: { flowMetric: 'saturatedCount' }, text: String(curStep.saturatedCount ?? 0) })
                ])
            ]));
        }
    }

    box.appendChild(svg);

    if (showResidual) {
        box.appendChild(el('div', { className: 'cl-row cl-row-tight' }, [
            el('span', { className: 'cl-status-pill is-info', text: 'Solid blue: forward capacity (+cap)' }),
            el('span', { className: 'cl-status-pill is-warn', text: 'Dashed amber: reverse pushback (-flow)' })
        ]));
    } else if (isFinalCut && !isBipartite) {
        box.appendChild(el('div', { className: 'cl-row cl-row-tight' }, [
            el('span', { className: 'cl-status-pill is-info', text: `S-side: {${[...sourceSide].map(displayFlowNode).join(', ')}}` }),
            el('span', { className: 'cl-status-pill', text: 'Purple node: T-side' }),
            el('span', { className: 'cl-status-pill is-bad', text: 'Dashed red: Min-cut arc' })
        ]));
    } else if (!isAssignment) {
        box.appendChild(el('div', { className: 'cl-row cl-row-tight' }, [
            el('span', { className: 'cl-status-pill is-warn', text: 'Amber: augmenting path' }),
            el('span', { className: 'cl-status-pill is-ok', text: 'Green (full): saturated arc' }),
            el('span', { className: 'cl-status-pill is-info', text: 'Blue: partial flow' })
        ]));
    }
    container.appendChild(box);

    if (isAssignment && model.workers && model.tasks) {
        const chosenSet = new Set(
            arcFlows.filter((a) => a.flow > 0).map((a) => `${a.from}->${a.to}`)
        );
        const costMap = new Map((model.arcs || []).map((c) => [`${c.worker}->${c.task}`, c.cost]));
        const table = el('table', { className: 'cl-matrix-table', 'aria-label': 'Linear sum assignment cost matrix' });
        table.appendChild(el('thead', {}, el('tr', {}, [
            el('th', { text: 'Worker \\ Task' }),
            ...model.tasks.map((t) => el('th', { text: t }))
        ])));
        const tbody = el('tbody');
        for (const w of model.workers) {
            const tr = el('tr', {}, [el('th', { text: w })]);
            for (const t of model.tasks) {
                const key = `${w}->${t}`;
                const chosen = chosenSet.has(key);
                tr.appendChild(el('td', {
                    className: chosen ? 'is-chosen' : '',
                    text: chosen ? `${costMap.get(key)} [assigned]` : String(costMap.get(key) ?? '--')
                }));
            }
            tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        const matBox = el('div', { className: 'cl-subbox' }, [
            el('h3', { className: 'cl-subbox-title', text: 'Assignment Cost Matrix' }),
            el('div', { className: 'cl-table-wrap' }, [table])
        ]);
        container.appendChild(matBox);
    }
}
