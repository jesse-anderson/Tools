// Canvas renderers, DOM readouts, and interaction controller for the two-group
// normalized cut summary, Fiedler Line view, and single-pass cut sweep chart.

import { readThemeColors, getCommunityColor } from './renderer.js';
import {
    scorePartitionCut,
    buildLineCutModel,
    compareCutWithKmeans,
    formatKmeansDiffNote,
    formatZeroNodesNote
} from './cut-line.js';

export const LINE_PAD = { left: 22, right: 22, top: 24, bottom: 38 };
const SWEEP_PAD = { left: 48, right: 16, top: 18, bottom: 26 };

export function prepareCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width));
    const cssHeight = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssWidth * dpr);
    const targetH = Math.round(cssHeight * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width: cssWidth, height: cssHeight };
}

// Renders the two-group normalized cut block inside Partition Summary.
export function renderPartitionCutSummary(dom, graph, membership) {
    const score = graph
        ? scorePartitionCut(graph.n, graph.edges, membership)
        : scorePartitionCut(0, null, null);

    if (!dom) return score;

    if (!score.applicable) {
        if (dom.summaryCutNotice) {
            dom.summaryCutNotice.hidden = false;
            dom.summaryCutNotice.textContent = score.reason;
        }
        if (dom.summaryCutValues) dom.summaryCutValues.hidden = true;
        return score;
    }

    if (dom.summaryCutNotice) {
        dom.summaryCutNotice.hidden = true;
        dom.summaryCutNotice.textContent = '';
    }
    if (dom.summaryCutValues) dom.summaryCutValues.hidden = false;

    if (score.undefinedVolume) {
        if (dom.summaryCutFormula) dom.summaryCutFormula.textContent = 'Undefined';
        if (dom.summaryCutDetail) {
            dom.summaryCutDetail.textContent = `Links cut: ${score.cutLinks} | Volumes: ${score.volumeA} and ${score.volumeB}. Normalized cut is undefined because one side has no volume.`;
        }
    } else {
        if (dom.summaryCutFormula) dom.summaryCutFormula.textContent = score.formula;
        if (dom.summaryCutDetail) {
            dom.summaryCutDetail.textContent = `Links cut: ${score.cutLinks} | Volumes: ${score.volumeA} and ${score.volumeB} (lower is better)`;
        }
    }
    return score;
}

export function computeLineBounds(positions) {
    if (!positions || !positions.length) {
        return { minX: -1, maxX: 1 };
    }
    let minX = 0;
    let maxX = 0;
    for (let i = 0; i < positions.length; i++) {
        const v = Number(positions[i]) || 0;
        if (v < minX) minX = v;
        if (v > maxX) maxX = v;
    }
    let span = maxX - minX;
    if (span < 1e-6) {
        minX -= 0.5;
        maxX += 0.5;
        span = 1;
    }
    const pad = span * 0.1;
    return { minX: minX - pad, maxX: maxX + pad };
}

export function buildNiceTicks(minX, maxX, targetCount = 5) {
    const span = maxX - minX;
    if (span <= 0) return [0];
    const rough = span / Math.max(2, targetCount);
    const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
    const frac = rough / pow10;
    let step;
    if (frac <= 1.5) step = 1 * pow10;
    else if (frac <= 3.5) step = 2 * pow10;
    else if (frac <= 7.5) step = 5 * pow10;
    else step = 10 * pow10;

    const first = Math.ceil(minX / step) * step;
    const ticks = [];
    for (let v = first; v <= maxX + step * 1e-6; v += step) {
        const clean = Math.abs(v) < step * 1e-6 ? 0 : v;
        ticks.push(clean);
    }
    if (!ticks.some((t) => Math.abs(t) < step * 1e-6) && minX <= 0 && maxX >= 0) {
        ticks.push(0);
        ticks.sort((a, b) => a - b);
    }
    return ticks;
}

export function formatAxisTick(v, span) {
    if (Math.abs(v) < 1e-12) return '0';
    if (span < 0.02) return v.toFixed(4);
    if (span < 0.2) return v.toFixed(3);
    if (span < 2) return v.toFixed(2);
    return v.toFixed(1);
}

// Spreads nodes vertically when they share or nearly share a horizontal position
// so each node remains visible and hoverable inside the plot rectangle.
export function layoutLineNodes(model, bounds, plot, baseRadius) {
    const n = model.n;
    const order = model.order;
    const positions = model.positions;
    const spanX = Math.max(1e-9, bounds.maxX - bounds.minX);
    const xOf = (val) => plot.x + ((val - bounds.minX) / spanX) * plot.w;

    const sxByOrder = order.map((id) => xOf(positions[id]));

    // Measure the densest horizontal window so tall stacks scale cleanly to plot height.
    const windowW = baseRadius * 2.1;
    let maxCluster = 1;
    let left = 0;
    for (let right = 0; right < n; right++) {
        while (sxByOrder[right] - sxByOrder[left] > windowW) left++;
        const count = right - left + 1;
        if (count > maxCluster) maxCluster = count;
    }

    const minY = plot.y + baseRadius + 6;
    const maxY = plot.y + plot.h - baseRadius - 6;
    const availH = Math.max(20, maxY - minY);
    const cy = (minY + maxY) / 2;

    const idealGap = baseRadius * 2 + 3;
    const step = maxCluster <= 1
        ? idealGap
        : Math.min(idealGap, Math.max(4, availH / Math.max(1, maxCluster - 1)));
    const minVertGap = Math.min(idealGap, step * 0.98);
    const horizGap = baseRadius * 2 + 2;

    const maxRings = Math.max(2, Math.ceil(availH / Math.max(2, step)) + 2);
    const candidates = [0];
    for (let k = 1; k <= maxRings; k++) {
        candidates.push(-k * step, k * step);
    }

    const placed = [];
    const byId = new Array(n);

    for (let r = 0; r < n; r++) {
        const id = order[r];
        const sx = sxByOrder[r];
        const nearby = [];
        for (let p = placed.length - 1; p >= 0; p--) {
            if (sx - placed[p].sx > horizGap) break;
            nearby.push(placed[p]);
        }

        let chosenY = cy;
        let foundClean = false;
        for (let c = 0; c < candidates.length; c++) {
            const ty = cy + candidates[c];
            if (ty < minY - 0.5 || ty > maxY + 0.5) continue;
            const clampedY = Math.max(minY, Math.min(maxY, ty));
            let collides = false;
            for (let k = 0; k < nearby.length; k++) {
                const dx = sx - nearby[k].sx;
                const dy = clampedY - nearby[k].sy;
                if (Math.abs(dx) < horizGap && Math.abs(dy) < minVertGap) {
                    collides = true;
                    break;
                }
            }
            if (!collides) {
                chosenY = clampedY;
                foundClean = true;
                break;
            }
        }

        if (!foundClean && nearby.length) {
            let bestY = cy;
            let bestMinDist = -1;
            const samples = 25;
            for (let s = 0; s <= samples; s++) {
                const ty = minY + (availH * s) / samples;
                let nearest = Infinity;
                for (let k = 0; k < nearby.length; k++) {
                    const d = Math.hypot(sx - nearby[k].sx, ty - nearby[k].sy);
                    if (d < nearest) nearest = d;
                }
                if (nearest > bestMinDist) {
                    bestMinDist = nearest;
                    bestY = ty;
                }
            }
            chosenY = bestY;
        }

        const entry = { id, rank: r, pos: positions[id], sx, sy: chosenY };
        placed.push(entry);
        byId[id] = entry;
    }

    return { xOf, points: byId, baseRadius };
}

export function computeLineNodeRadius(n, plot) {
    if (n <= 45) {
        return Math.min(9.5, Math.max(6, Math.min(plot.w, plot.h) * 0.042));
    }
    if (n <= 100) {
        return Math.min(6.5, Math.max(4.5, Math.min(plot.w, plot.h) * 0.03));
    }
    return 3.8;
}

// Draws the shared 1D line frame, horizontal midline, optional 0 reference line,
// horizontal axis ticks, and bottom axis caption used by both Line and Rounds views.
export function drawLineAxisAndFrame(ctx, options) {
    const {
        width,
        height,
        plot,
        bounds,
        xOf,
        theme,
        axisLabel,
        showZeroLine = true,
        ticks: explicitTicks = null
    } = options;

    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(plot.x, plot.y, plot.w, plot.h);

    const midY = plot.y + plot.h / 2;
    ctx.save();
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(plot.x, midY);
    ctx.lineTo(plot.x + plot.w, midY);
    ctx.stroke();
    ctx.restore();

    if (showZeroLine && bounds.minX < 0 && bounds.maxX > 0) {
        const zeroScreenX = xOf(0);
        ctx.save();
        ctx.strokeStyle = theme.textSecondary;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(zeroScreenX, plot.y);
        ctx.lineTo(zeroScreenX, plot.y + plot.h);
        ctx.stroke();
        ctx.restore();
    }

    const ticks = Array.isArray(explicitTicks)
        ? explicitTicks
        : buildNiceTicks(bounds.minX, bounds.maxX, width < 360 ? 4 : 6);
    const span = bounds.maxX - bounds.minX;
    ctx.fillStyle = theme.textSecondary;
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'top';

    let lastLabelRight = -Infinity;
    for (const tick of ticks) {
        const tx = xOf(tick);
        if (tx < plot.x - 1 || tx > plot.x + plot.w + 1) continue;
        ctx.beginPath();
        ctx.moveTo(tx, plot.y + plot.h);
        ctx.lineTo(tx, plot.y + plot.h + 4);
        ctx.stroke();

        const text = formatAxisTick(tick, span);
        const w = ctx.measureText(text).width;
        const leftEdge = tx - w / 2;
        if (leftEdge >= lastLabelRight + 6 && leftEdge >= 2 && tx + w / 2 <= width - 2) {
            ctx.textAlign = 'center';
            ctx.fillText(text, tx, plot.y + plot.h + 6);
            lastLabelRight = tx + w / 2;
        }
    }

    if (axisLabel) {
        ctx.fillStyle = theme.textSecondary;
        ctx.font = '600 10.5px "Space Grotesk", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(axisLabel, plot.x + plot.w / 2, height - 3);
    }

    return ticks;
}

export function drawCutLineCanvas(canvas, options) {
    const {
        graph,
        model,
        j,
        kmeansMembership,
        hoverNode = -1,
        showLabels = true
    } = options;

    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    if (!model || model.status !== 'ok' || !graph) {
        return null;
    }

    const plot = {
        x: LINE_PAD.left,
        y: LINE_PAD.top,
        w: Math.max(20, width - LINE_PAD.left - LINE_PAD.right),
        h: Math.max(20, height - LINE_PAD.top - LINE_PAD.bottom)
    };

    const n = model.n;
    const baseRadius = computeLineNodeRadius(n, plot);

    const bounds = computeLineBounds(model.positions);
    const layout = layoutLineNodes(model, bounds, plot, baseRadius);
    const { xOf, points } = layout;

    const safeJ = Math.max(1, Math.min(model.cuts.length, j));
    const cut = model.cuts[safeJ - 1];
    const cutScreenX = xOf(cut.cutX);
    const zeroScreenX = xOf(0);

    // Subtle left/right shading behind the nodes.
    ctx.save();
    ctx.fillStyle = theme.light ? 'rgba(2, 132, 199, 0.04)' : 'rgba(56, 189, 248, 0.05)';
    ctx.fillRect(plot.x, plot.y, Math.max(0, cutScreenX - plot.x), plot.h);
    ctx.fillStyle = theme.light ? 'rgba(217, 119, 6, 0.04)' : 'rgba(245, 158, 11, 0.05)';
    ctx.fillRect(cutScreenX, plot.y, Math.max(0, plot.x + plot.w - cutScreenX), plot.h);
    ctx.restore();

    const ticks = drawLineAxisAndFrame(ctx, {
        width,
        height,
        plot,
        bounds,
        xOf,
        theme,
        axisLabel: 'Position: v2 / sqrt(degree)',
        showZeroLine: Math.abs(zeroScreenX - cutScreenX) > 2
    });

    // Side labels at the top of the plot.
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = theme.textSecondary;
    ctx.textAlign = 'left';
    ctx.fillText(`Left: ${safeJ}`, plot.x + 2, plot.y - 6);
    ctx.textAlign = 'right';
    ctx.fillText(`Right: ${n - safeJ}`, plot.x + plot.w - 2, plot.y - 6);

    // Hover crosshair behind nodes.
    if (hoverNode >= 0 && hoverNode < n && points[hoverNode]) {
        const hp = points[hoverNode];
        ctx.save();
        ctx.strokeStyle = theme.focus;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hp.sx, plot.y);
        ctx.lineTo(hp.sx, plot.y + plot.h);
        ctx.moveTo(plot.x, hp.sy);
        ctx.lineTo(plot.x + plot.w, hp.sy);
        ctx.stroke();
        ctx.restore();
    }

    // Clear vertical cut line.
    ctx.save();
    ctx.strokeStyle = cut.separatesTie ? theme.focus : theme.danger;
    ctx.lineWidth = 2.4;
    if (cut.separatesTie) ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(cutScreenX, plot.y - 2);
    ctx.lineTo(cutScreenX, plot.y + plot.h + 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const cutTag = cut.spansZero ? 'cut = 0' : `cut ${safeJ}`;
    ctx.font = '700 10px "JetBrains Mono", monospace';
    const tagW = ctx.measureText(cutTag).width;
    const clampedTagX = Math.max(plot.x + 48, Math.min(plot.x + plot.w - 58, cutScreenX));
    if (clampedTagX - tagW / 2 > plot.x + 42 && clampedTagX + tagW / 2 < plot.x + plot.w - 52) {
        ctx.fillStyle = cut.separatesTie ? theme.focus : theme.danger;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(cutTag, clampedTagX, plot.y - 6);
    }
    ctx.restore();

    // Nodes colored by k-means group.
    const drawTextLabels = showLabels && n <= 45;
    ctx.font = `${Math.max(8, Math.round(baseRadius * 0.9))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const renderedPoints = new Array(n);
    for (let r = 0; r < n; r++) {
        const id = model.order[r];
        const pt = points[id];
        const comm = kmeansMembership ? (kmeansMembership[id] ?? 0) : 0;
        const cutSide = r < safeJ ? 0 : 1;
        const isHover = id === hoverNode;
        const radius = isHover ? baseRadius * 1.3 : baseRadius;

        if (isHover) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(pt.sx, pt.sy, radius + 5, 0, Math.PI * 2);
            ctx.fillStyle = theme.light ? 'rgba(180, 83, 9, 0.18)' : 'rgba(251, 191, 36, 0.24)';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = theme.focus;
            ctx.stroke();
            ctx.restore();
        }

        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, radius, 0, Math.PI * 2);
        ctx.fillStyle = getCommunityColor(comm, theme.light);
        ctx.fill();
        ctx.lineWidth = isHover ? 2.2 : 1.3;
        ctx.strokeStyle = isHover ? theme.focus : theme.canvasBg;
        ctx.stroke();

        if (drawTextLabels) {
            const label = graph.labels[id] ?? String(id);
            const shortLabel = label.length > 3 ? label.slice(0, 3) : label;
            const brightFill = !theme.light && (comm % 12 === 7 || comm % 12 === 1 || comm % 12 === 2);
            ctx.fillStyle = brightFill ? theme.nodeTextOnFillLight : theme.nodeTextOnFill;
            ctx.fillText(shortLabel, pt.sx, pt.sy + 0.5);
        }

        renderedPoints[id] = {
            id,
            rank: r,
            pos: pt.pos,
            sx: pt.sx,
            sy: pt.sy,
            community: comm,
            cutSide
        };
    }

    return {
        status: 'ok',
        j: safeJ,
        cutX: cut.cutX,
        cutScreenX,
        zeroScreenX,
        bounds,
        plot,
        baseRadius,
        ticks,
        points: renderedPoints
    };
}

export function hitTestCutLineNode(canvas, renderInfo, clientX, clientY) {
    if (!canvas || !renderInfo || !Array.isArray(renderInfo.points) || !renderInfo.points.length) {
        return -1;
    }
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const hitR = Math.max(12, (renderInfo.baseRadius || 8) + 5);
    let best = -1;
    let bestDist2 = hitR * hitR;

    for (let i = 0; i < renderInfo.points.length; i++) {
        const pt = renderInfo.points[i];
        if (!pt) continue;
        const dx = sx - pt.sx;
        const dy = sy - pt.sy;
        const d2 = dx * dx + dy * dy;
        if (d2 <= bestDist2) {
            bestDist2 = d2;
            best = pt.id;
        }
    }
    return best;
}

export function drawCutSweepChart(canvas, options) {
    const { model, j } = options;
    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    if (!model || model.status !== 'ok' || !model.cuts.length) {
        return null;
    }

    const cuts = model.cuts;
    const count = cuts.length;
    const safeJ = Math.max(1, Math.min(count, j));
    const plot = {
        x: SWEEP_PAD.left,
        y: SWEEP_PAD.top,
        w: Math.max(20, width - SWEEP_PAD.left - SWEEP_PAD.right),
        h: Math.max(20, height - SWEEP_PAD.top - SWEEP_PAD.bottom)
    };

    const finiteVals = cuts.map((c) => c.ncut).filter((v) => v !== null && Number.isFinite(v));
    let minY = finiteVals.length ? Math.min(0, ...finiteVals) : 0;
    let maxY = finiteVals.length ? Math.max(...finiteVals) : 1;
    if (maxY - minY < 0.05) {
        maxY += 0.1;
        minY = Math.max(0, minY - 0.05);
    } else {
        maxY += (maxY - minY) * 0.1;
    }

    const xOf = (cutJ) => (
        count === 1
            ? plot.x + plot.w / 2
            : plot.x + ((cutJ - 1) / (count - 1)) * plot.w
    );
    const yOf = (val) => plot.y + (1 - (val - minY) / Math.max(1e-9, maxY - minY)) * plot.h;

    // Frame and baseline.
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(plot.x, plot.y, plot.w, plot.h);

    // Subtle tie ticks along bottom axis where a cut separates tied nodes.
    ctx.save();
    ctx.strokeStyle = theme.focus;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.2;
    for (let i = 0; i < count; i++) {
        if (!cuts[i].separatesTie) continue;
        const tx = xOf(cuts[i].j);
        ctx.beginPath();
        ctx.moveTo(tx, plot.y + plot.h - 4);
        ctx.lineTo(tx, plot.y + plot.h);
        ctx.stroke();
    }
    ctx.restore();

    // Normalized cut curve across j = 1 .. n - 1.
    ctx.save();
    ctx.strokeStyle = theme.textSecondary;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    let started = false;
    const points = [];
    for (let i = 0; i < count; i++) {
        const c = cuts[i];
        if (c.ncut === null || !Number.isFinite(c.ncut)) {
            started = false;
            continue;
        }
        const sx = xOf(c.j);
        const sy = yOf(c.ncut);
        points.push({ j: c.j, ncut: c.ncut, sx, sy });
        if (!started) {
            ctx.moveTo(sx, sy);
            started = true;
        } else {
            ctx.lineTo(sx, sy);
        }
    }
    ctx.stroke();
    ctx.restore();

    // Marker 1: Cut at 0.
    const zeroCut = cuts[model.zeroCutJ - 1];
    let zeroMarker = null;
    if (zeroCut && zeroCut.ncut !== null) {
        const zx = xOf(zeroCut.j);
        const zy = yOf(zeroCut.ncut);
        zeroMarker = { j: zeroCut.j, ncut: zeroCut.ncut, sx: zx, sy: zy };
        ctx.save();
        ctx.strokeStyle = theme.textSecondary;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(zx, plot.y);
        ctx.lineTo(zx, plot.y + plot.h);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = theme.canvasBg;
        ctx.strokeStyle = theme.text;
        ctx.lineWidth = 1.8;
        ctx.fillRect(zx - 3.5, zy - 3.5, 7, 7);
        ctx.strokeRect(zx - 3.5, zy - 3.5, 7, 7);
        ctx.restore();
    }

    // Marker 2: Lowest along this line.
    const lowestCut = cuts[model.lowestCutJ - 1];
    let lowestMarker = null;
    if (lowestCut && lowestCut.ncut !== null) {
        const lx = xOf(lowestCut.j);
        const ly = yOf(lowestCut.ncut);
        lowestMarker = { j: lowestCut.j, ncut: lowestCut.ncut, sx: lx, sy: ly };
        ctx.save();
        ctx.fillStyle = theme.accent;
        ctx.strokeStyle = theme.canvasBg;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(lx, ly - 5.5);
        ctx.lineTo(lx + 5.5, ly);
        ctx.lineTo(lx, ly + 5.5);
        ctx.lineTo(lx - 5.5, ly);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    // Marker 3: Current cut j.
    const curCut = cuts[safeJ - 1];
    let currentMarker = null;
    if (curCut && curCut.ncut !== null) {
        const cx = xOf(curCut.j);
        const cy = yOf(curCut.ncut);
        currentMarker = { j: curCut.j, ncut: curCut.ncut, sx: cx, sy: cy };
        ctx.save();
        ctx.strokeStyle = theme.danger;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx, plot.y);
        ctx.lineTo(cx, plot.y + plot.h);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = theme.danger;
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = theme.canvasBg;
        ctx.stroke();
        ctx.restore();
    }

    // Axis labels.
    ctx.fillStyle = theme.textSecondary;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(maxY.toFixed(2), plot.x - 6, plot.y + 4);
    ctx.fillText(minY.toFixed(2), plot.x - 6, plot.y + plot.h - 3);

    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText('cut 1', plot.x, plot.y + plot.h + 6);
    ctx.textAlign = 'right';
    ctx.fillText(`cut ${count}`, plot.x + plot.w, plot.y + plot.h + 6);

    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    const titleText = plot.w < 260
        ? 'Normalized cut (click to move)'
        : 'Normalized cut along line (click to move)';
    ctx.fillText(titleText, plot.x, plot.y - 4);

    return {
        plot,
        minY,
        maxY,
        count,
        j: safeJ,
        zeroMarker,
        lowestMarker,
        currentMarker,
        points
    };
}

export function hitTestSweepChartJ(canvas, chartInfo, clientX) {
    if (!canvas || !chartInfo || chartInfo.count <= 1) return 1;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const { plot, count } = chartInfo;
    const frac = Math.max(0, Math.min(1, (x - plot.x) / Math.max(1, plot.w)));
    return 1 + Math.round(frac * (count - 1));
}

// Manages Line view state, slider/button/chart/hover wiring, and graph overlay state
// so main.js only delegates a few lines to it.
export function createCutLineController(hooks) {
    const { dom, onSetK2, onCutChange, onHoverChange } = hooks;

    let model = null;
    let currentJ = 1;
    let lastLineRender = null;
    let lastChartRender = null;
    let lastKmeansDiff = null;
    let lastContext = null;

    function getCut() {
        if (!model || model.status !== 'ok' || !model.cuts.length) return null;
        const safeJ = Math.max(1, Math.min(model.cuts.length, currentJ));
        return model.cuts[safeJ - 1];
    }

    function updateHoverReadout(graph, hoverNode, kmeansMembership) {
        if (!dom.cutLineReadout) return;
        if (!model || model.status !== 'ok' || !graph) {
            dom.cutLineReadout.textContent = '';
            return;
        }
        if (hoverNode < 0 || hoverNode >= graph.n) {
            dom.cutLineReadout.textContent = 'Hover a node here or on the graph to highlight both views.';
            return;
        }
        const label = graph.labels[hoverNode] ?? String(hoverNode);
        const pos = model.positions[hoverNode];
        const side = model.rank[hoverNode] < currentJ ? 'left (A)' : 'right (B)';
        const km = kmeansMembership ? kmeansMembership[hoverNode] : 0;
        dom.cutLineReadout.textContent = `Node ${label} | position ${pos.toFixed(4)} | cut side: ${side} | k-means group ${km}`;
    }

    function render(ctx) {
        lastContext = ctx;
        const {
            active,
            graph,
            trace,
            pickedK,
            kmeansMembership,
            hoverNode = -1,
            showLabels = true
        } = ctx;

        if (!active) {
            if (dom.embeddingCanvasWrap) dom.embeddingCanvasWrap.hidden = false;
            if (dom.embeddingReadout) dom.embeddingReadout.hidden = false;
            if (dom.embeddingViewNote) dom.embeddingViewNote.hidden = false;
            if (dom.lineStatusPanel) dom.lineStatusPanel.hidden = true;
            if (dom.lineActiveBody) dom.lineActiveBody.hidden = true;
            return null;
        }

        if (!model || model._traceRef !== trace || model._kRef !== pickedK || model._graphRef !== graph) {
            model = buildLineCutModel(graph, trace, pickedK);
            model._traceRef = trace;
            model._kRef = pickedK;
            model._graphRef = graph;
            currentJ = model.status === 'ok' ? model.zeroCutJ : 1;
        }

        if (dom.embeddingCanvasWrap) dom.embeddingCanvasWrap.hidden = true;
        if (dom.embeddingReadout) dom.embeddingReadout.hidden = true;

        if (model.status !== 'ok') {
            lastLineRender = null;
            lastChartRender = null;
            lastKmeansDiff = null;
            if (dom.embeddingViewNote) {
                dom.embeddingViewNote.hidden = true;
                dom.embeddingViewNote.textContent = '';
            }
            if (dom.lineActiveBody) dom.lineActiveBody.hidden = true;
            if (dom.lineStatusPanel) dom.lineStatusPanel.hidden = false;
            if (dom.lineStatusMessage) dom.lineStatusMessage.textContent = model.message;
            if (dom.lineSetK2Btn) dom.lineSetK2Btn.hidden = model.status !== 'wrong_k';
            if (dom.embeddingMeta) {
                dom.embeddingMeta.textContent = model.status === 'wrong_k'
                    ? `k = ${model.k} | Line needs k = 2`
                    : 'k = 2 | Line unavailable';
            }
            return { model, j: currentJ, lineRender: null, chartRender: null, kmeansDiff: null };
        }

        currentJ = Math.max(1, Math.min(model.cuts.length, currentJ));
        const cut = model.cuts[currentJ - 1];
        const diff = compareCutWithKmeans(model.rank, currentJ, kmeansMembership, graph.labels);
        lastKmeansDiff = diff;

        if (dom.lineStatusPanel) dom.lineStatusPanel.hidden = true;
        if (dom.lineActiveBody) dom.lineActiveBody.hidden = false;

        if (dom.embeddingMeta) {
            dom.embeddingMeta.textContent = 'k = 2 | Line';
        }
        if (dom.embeddingViewNote) {
            const anchorLabel = graph.labels[model.anchorNode] ?? String(model.anchorNode);
            dom.embeddingViewNote.hidden = false;
            dom.embeddingViewNote.textContent = `Horizontal position is the second eigenvector divided by the square root of the degree, flipped so node ${anchorLabel} is negative. Vertical spread only separates overlapping nodes and means nothing. Node color is the k-means group. ${formatKmeansDiffNote(diff)}`;
        }
        if (dom.lineDegenerateNote) {
            dom.lineDegenerateNote.hidden = !model.degenerateSecond;
            dom.lineDegenerateNote.textContent = model.degenerateNote;
        }
        if (dom.lineZeroNote) {
            const zeroNote = formatZeroNodesNote(model.zeroNodes, graph.labels);
            dom.lineZeroNote.hidden = !zeroNote;
            dom.lineZeroNote.textContent = zeroNote;
        }

        if (dom.cutSlider) {
            dom.cutSlider.min = '1';
            dom.cutSlider.max = String(model.cuts.length);
            dom.cutSlider.value = String(currentJ);
            dom.cutSlider.setAttribute('aria-valuetext', `Cut ${currentJ} of ${model.cuts.length}`);
            dom.cutSlider.disabled = model.cuts.length <= 1;
        }
        if (dom.cutAtZeroBtn) {
            dom.cutAtZeroBtn.disabled = currentJ === model.zeroCutJ;
        }
        if (dom.cutLowestBtn) {
            dom.cutLowestBtn.disabled = currentJ === model.lowestCutJ;
        }

        if (dom.cutSweepReadout) {
            const tags = [];
            if (currentJ === model.zeroCutJ) tags.push('cut at 0');
            if (currentJ === model.lowestCutJ) tags.push('lowest along this line');
            const tagText = tags.length ? ` (${tags.join(', ')})` : '';
            const ncutExpr = cut.ncut === null
                ? 'Normalized cut is undefined'
                : `${cut.cutLinks}/${cut.volumeA} + ${cut.cutLinks}/${cut.volumeB} = ${cut.ncut.toFixed(4)}`;
            dom.cutSweepReadout.textContent = `Cut ${currentJ} of ${model.cuts.length}${tagText} | Links cut: ${cut.cutLinks} | Volumes: ${cut.volumeA} and ${cut.volumeB} | ${ncutExpr}`;
        }

        if (dom.cutTieNotice) {
            if (cut.separatesTie) {
                const leftLabel = graph.labels[cut.leftEndNode] ?? String(cut.leftEndNode);
                const rightLabel = graph.labels[cut.rightStartNode] ?? String(cut.rightStartNode);
                dom.cutTieNotice.hidden = false;
                dom.cutTieNotice.textContent = `This cut separates nodes at the same position (${leftLabel} and ${rightLabel}), where the order among them is arbitrary.`;
            } else {
                dom.cutTieNotice.hidden = true;
                dom.cutTieNotice.textContent = '';
            }
        }

        if (dom.cutLineCanvas) {
            lastLineRender = drawCutLineCanvas(dom.cutLineCanvas, {
                graph,
                model,
                j: currentJ,
                kmeansMembership,
                hoverNode,
                showLabels
            });
        }
        if (dom.cutSweepChart) {
            lastChartRender = drawCutSweepChart(dom.cutSweepChart, {
                model,
                j: currentJ
            });
        }

        updateHoverReadout(graph, hoverNode, kmeansMembership);
        return {
            model,
            j: currentJ,
            cut,
            lineRender: lastLineRender,
            chartRender: lastChartRender,
            kmeansDiff: diff
        };
    }

    function setCutJ(nextJ) {
        if (!model || model.status !== 'ok' || !model.cuts.length) return null;
        const clamped = Math.max(1, Math.min(model.cuts.length, Math.round(Number(nextJ) || 1)));
        if (clamped === currentJ && lastContext) {
            if (dom.cutSlider) dom.cutSlider.value = String(clamped);
            return getCut();
        }
        currentJ = clamped;
        if (lastContext) {
            render(lastContext);
        }
        if (onCutChange) onCutChange(getCut());
        return getCut();
    }

    function resetForNewTrace() {
        model = null;
        currentJ = 1;
        lastLineRender = null;
        lastChartRender = null;
        lastKmeansDiff = null;
    }

    function getGraphOverlay(active) {
        if (!active || !model || model.status !== 'ok') return null;
        const cut = getCut();
        if (!cut) return null;
        const leftMask = new Uint8Array(model.n);
        for (let r = 0; r < currentJ; r++) {
            leftMask[model.order[r]] = 1;
        }
        return {
            j: currentJ,
            leftMask,
            cutLinks: cut.cutLinks,
            volumeA: cut.volumeA,
            volumeB: cut.volumeB,
            ncut: cut.ncut,
            separatesTie: cut.separatesTie
        };
    }

    function wireEvents() {
        dom.lineSetK2Btn?.addEventListener('click', () => {
            if (onSetK2) onSetK2();
        });

        dom.cutSlider?.addEventListener('input', () => {
            setCutJ(dom.cutSlider.value);
        });

        dom.cutAtZeroBtn?.addEventListener('click', () => {
            if (model && model.status === 'ok') {
                setCutJ(model.zeroCutJ);
            }
        });

        dom.cutLowestBtn?.addEventListener('click', () => {
            if (model && model.status === 'ok') {
                setCutJ(model.lowestCutJ);
            }
        });

        if (dom.cutSweepChart) {
            let draggingChart = false;
            const moveFromEvent = (e) => {
                if (!lastChartRender || !model || model.status !== 'ok') return;
                const nextJ = hitTestSweepChartJ(dom.cutSweepChart, lastChartRender, e.clientX);
                setCutJ(nextJ);
            };
            dom.cutSweepChart.addEventListener('pointerdown', (e) => {
                if (!lastChartRender || !model || model.status !== 'ok') return;
                draggingChart = true;
                dom.cutSweepChart.setPointerCapture(e.pointerId);
                moveFromEvent(e);
            });
            dom.cutSweepChart.addEventListener('pointermove', (e) => {
                if (!draggingChart) return;
                moveFromEvent(e);
            });
            const endDrag = () => { draggingChart = false; };
            dom.cutSweepChart.addEventListener('pointerup', endDrag);
            dom.cutSweepChart.addEventListener('pointercancel', endDrag);
        }

        if (dom.cutLineCanvas) {
            dom.cutLineCanvas.addEventListener('pointermove', (e) => {
                if (!lastLineRender) return;
                const hit = hitTestCutLineNode(dom.cutLineCanvas, lastLineRender, e.clientX, e.clientY);
                if (onHoverChange) onHoverChange(hit);
            });
            dom.cutLineCanvas.addEventListener('pointerleave', () => {
                if (onHoverChange) onHoverChange(-1);
            });
        }
    }

    wireEvents();

    return {
        render,
        setCutJ,
        resetForNewTrace,
        getGraphOverlay,
        updateHoverReadout,
        getState() {
            return {
                model,
                j: currentJ,
                cut: getCut(),
                lineRender: lastLineRender,
                chartRender: lastChartRender,
                kmeansDiff: lastKmeansDiff
            };
        }
    };
}
