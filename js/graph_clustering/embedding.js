// Theme-aware HiDPI Canvas renderer and step-state helper for the 2D spectral
// eigenvector embedding (second and third normalized Laplacian eigenvectors).

import { readThemeColors, getCommunityColor } from './renderer.js';

const PLOT_PAD = { left: 56, right: 18, top: 22, bottom: 42 };

function prepareCanvas(canvas) {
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

export function getPlotRect(width, height) {
    return {
        x: PLOT_PAD.left,
        y: PLOT_PAD.top,
        w: Math.max(20, width - PLOT_PAD.left - PLOT_PAD.right),
        h: Math.max(20, height - PLOT_PAD.top - PLOT_PAD.bottom)
    };
}

// Computes padded data bounds for the 2D embedding, expanding degenerate axes cleanly.
export function computeEmbeddingBounds(embedding) {
    if (!Array.isArray(embedding) || !embedding.length) {
        return { minX: -1, maxX: 1, minY: -1, maxY: 1 };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < embedding.length; i++) {
        const pt = embedding[i];
        const vx = Number(pt?.[0]) || 0;
        const vy = Number(pt?.[1]) || 0;
        if (vx < minX) minX = vx;
        if (vx > maxX) maxX = vx;
        if (vy < minY) minY = vy;
        if (vy > maxY) maxY = vy;
    }
    let spanX = maxX - minX;
    let spanY = maxY - minY;
    if (spanX < 1e-6) {
        minX -= 0.5;
        maxX += 0.5;
        spanX = 1;
    }
    if (spanY < 1e-6) {
        minY -= 0.5;
        maxY += 0.5;
        spanY = 1;
    }
    const marginX = spanX * 0.14;
    const marginY = spanY * 0.14;
    return {
        minX: minX - marginX,
        maxX: maxX + marginX,
        minY: minY - marginY,
        maxY: maxY + marginY
    };
}

export function embeddingToScreen(vx, vy, bounds, plot) {
    const fx = (vx - bounds.minX) / Math.max(1e-9, bounds.maxX - bounds.minX);
    const fy = (vy - bounds.minY) / Math.max(1e-9, bounds.maxY - bounds.minY);
    return {
        x: plot.x + fx * plot.w,
        y: plot.y + (1 - fy) * plot.h
    };
}

// Extracts k-means stepping metadata from the spectral trace up to frameIndex:
// picked k, k-means++ initial centroid nodes so far, and projected 2D cluster means.
export function extractSpectralStepState(trace, frameIndex) {
    const embedding = Array.isArray(trace?.embedding) ? trace.embedding : [];
    const frames = Array.isArray(trace?.frames) ? trace.frames : [];
    const idx = Math.max(0, Math.min(frames.length - 1, frameIndex || 0));
    const frame = frames[idx] || null;

    let pickedK = 0;
    for (let i = 0; i < frames.length; i++) {
        if (frames[i].phase === 'embed' && Number.isFinite(Number(frames[i].metric))) {
            pickedK = Number(frames[i].metric);
            break;
        }
    }
    if (!pickedK && Array.isArray(trace?.membership) && trace.membership.length) {
        pickedK = new Set(trace.membership).size;
    }

    const initCentroidNodes = [];
    for (let i = 0; i <= idx && i < frames.length; i++) {
        if (frames[i].phase === 'init_centroid' && Array.isArray(frames[i].focus_nodes)) {
            for (const nodeId of frames[i].focus_nodes) {
                if (!initCentroidNodes.includes(nodeId)) {
                    initCentroidNodes.push(nodeId);
                }
            }
        }
    }

    const phase = frame ? frame.phase : 'init';
    const membership = frame?.membership || trace?.membership || [];
    const showClusterMeans = phase === 'assign' || phase === 'iterate' || phase === 'done';

    const clusterCentroids = [];
    if (showClusterMeans && embedding.length && membership.length === embedding.length) {
        const accum = new Map();
        for (let i = 0; i < embedding.length; i++) {
            const c = membership[i];
            let entry = accum.get(c);
            if (!entry) {
                entry = { community: c, sumX: 0, sumY: 0, count: 0 };
                accum.set(c, entry);
            }
            entry.sumX += Number(embedding[i][0]) || 0;
            entry.sumY += Number(embedding[i][1]) || 0;
            entry.count++;
        }
        for (const entry of accum.values()) {
            clusterCentroids.push({
                community: entry.community,
                x: entry.sumX / entry.count,
                y: entry.sumY / entry.count,
                count: entry.count
            });
        }
    }

    return {
        embedding,
        phase,
        membership,
        focusNodes: Array.isArray(frame?.focus_nodes) ? frame.focus_nodes : [],
        initCentroidNodes,
        clusterCentroids,
        pickedK
    };
}

function drawDiamond(ctx, x, y, size) {
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.lineTo(x + size, y);
    ctx.lineTo(x, y + size);
    ctx.lineTo(x - size, y);
    ctx.closePath();
}

export function drawEmbeddingCanvas(canvas, options) {
    const {
        graph,
        trace,
        frameIndex = 0,
        disconnectedCommunities = new Set(),
        hoverNode = -1,
        showLabels = true
    } = options;

    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    const stepState = extractSpectralStepState(trace, frameIndex);
    const {
        embedding,
        phase,
        membership,
        focusNodes,
        initCentroidNodes,
        clusterCentroids
    } = stepState;

    const plot = getPlotRect(width, height);
    const bounds = computeEmbeddingBounds(embedding);

    // Plot border.
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(plot.x, plot.y, plot.w, plot.h);

    // Zero reference axes if 0 lies within plotted bounds.
    ctx.save();
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    if (bounds.minX < 0 && bounds.maxX > 0) {
        const zeroX = embeddingToScreen(0, 0, bounds, plot).x;
        ctx.beginPath();
        ctx.moveTo(zeroX, plot.y);
        ctx.lineTo(zeroX, plot.y + plot.h);
        ctx.stroke();
    }
    if (bounds.minY < 0 && bounds.maxY > 0) {
        const zeroY = embeddingToScreen(0, 0, bounds, plot).y;
        ctx.beginPath();
        ctx.moveTo(plot.x, zeroY);
        ctx.lineTo(plot.x + plot.w, zeroY);
        ctx.stroke();
    }
    ctx.restore();

    // Axis ticks and labels for the second and third eigenvectors.
    ctx.fillStyle = theme.textSecondary;
    ctx.font = '10px "JetBrains Mono", monospace';

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(bounds.minX.toFixed(2), plot.x, plot.y + plot.h + 5);
    ctx.textAlign = 'right';
    ctx.fillText(bounds.maxX.toFixed(2), plot.x + plot.w, plot.y + plot.h + 5);
    if (bounds.minX < 0 && bounds.maxX > 0) {
        const zeroX = embeddingToScreen(0, 0, bounds, plot).x;
        if (zeroX > plot.x + 28 && zeroX < plot.x + plot.w - 28) {
            ctx.textAlign = 'center';
            ctx.fillText('0', zeroX, plot.y + plot.h + 5);
        }
    }

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(bounds.maxY.toFixed(2), plot.x - 6, plot.y + 4);
    ctx.fillText(bounds.minY.toFixed(2), plot.x - 6, plot.y + plot.h - 4);
    if (bounds.minY < 0 && bounds.maxY > 0) {
        const zeroY = embeddingToScreen(0, 0, bounds, plot).y;
        if (zeroY > plot.y + 18 && zeroY < plot.y + plot.h - 18) {
            ctx.fillText('0', plot.x - 6, zeroY);
        }
    }

    ctx.fillStyle = theme.textSecondary;
    ctx.font = '600 11px "Space Grotesk", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Second eigenvector (v2)', plot.x + plot.w / 2, height - 5);

    ctx.save();
    ctx.translate(14, plot.y + plot.h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Third eigenvector (v3)', 0, 0);
    ctx.restore();

    if (!embedding.length) {
        ctx.fillStyle = theme.textSecondary;
        ctx.font = '12px "Space Grotesk", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('No 2D spectral embedding available.', plot.x + plot.w / 2, plot.y + plot.h / 2);
        return;
    }

    const n = embedding.length;
    const screenPts = embedding.map((pt) => embeddingToScreen(Number(pt[0]) || 0, Number(pt[1]) || 0, bounds, plot));
    const focusSet = new Set(focusNodes);
    const allNodesFocused = focusSet.size >= n;

    const minDim = Math.min(plot.w, plot.h);
    const baseRadius = n <= 45
        ? Math.min(9.5, Math.max(5.5, minDim * 0.028))
        : n <= 100
            ? Math.min(6.5, Math.max(4.2, minDim * 0.02))
            : 3.6;

    // During k-means assign/iterate with a subset of reassigned nodes, draw dashed tethers to cluster means.
    const centroidByComm = new Map();
    for (const c of clusterCentroids) {
        centroidByComm.set(c.community, embeddingToScreen(c.x, c.y, bounds, plot));
    }

    if ((phase === 'assign' || phase === 'iterate') && focusSet.size > 0 && !allNodesFocused) {
        ctx.save();
        ctx.strokeStyle = theme.focus;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([3, 3]);
        for (const nodeId of focusSet) {
            const pt = screenPts[nodeId];
            const comm = membership[nodeId];
            const cen = centroidByComm.get(comm);
            if (!pt || !cen) continue;
            ctx.beginPath();
            ctx.moveTo(pt.x, pt.y);
            ctx.lineTo(cen.x, cen.y);
            ctx.stroke();
        }
        ctx.restore();
    }

    // Hover crosshairs behind nodes so the linked highlight reads immediately.
    if (hoverNode >= 0 && hoverNode < n) {
        const hp = screenPts[hoverNode];
        ctx.save();
        ctx.strokeStyle = theme.focus;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(plot.x, hp.y);
        ctx.lineTo(plot.x + plot.w, hp.y);
        ctx.moveTo(hp.x, plot.y);
        ctx.lineTo(hp.x, plot.y + plot.h);
        ctx.stroke();
        ctx.restore();
    }

    // Plot embedded nodes.
    const drawTextLabels = showLabels && n <= 45;
    const isPreAssign = phase === 'init' || phase === 'embed' || phase === 'init_centroid';

    ctx.font = `${Math.max(8, Math.round(baseRadius * 0.9))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < n; i++) {
        const pt = screenPts[i];
        const comm = membership[i] ?? 0;
        const isFocus = focusSet.has(i) && !allNodesFocused;
        const isHover = i === hoverNode;
        const isDisconnected = !isPreAssign && disconnectedCommunities.has(comm);
        const r = isHover ? baseRadius * 1.3 : isFocus ? baseRadius * 1.18 : baseRadius;

        if (isDisconnected) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, r + 4.5, 0, Math.PI * 2);
            ctx.strokeStyle = theme.danger;
            ctx.lineWidth = 1.8;
            ctx.setLineDash([3, 2]);
            ctx.stroke();
            ctx.restore();
        }

        if (isFocus || isHover) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, r + 5.5, 0, Math.PI * 2);
            ctx.fillStyle = theme.light ? 'rgba(180, 83, 9, 0.18)' : 'rgba(251, 191, 36, 0.24)';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = theme.focus;
            ctx.stroke();
            ctx.restore();
        }

        ctx.save();
        if (phase === 'init') {
            ctx.globalAlpha = 0.55;
        }
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isPreAssign ? theme.textSecondary : getCommunityColor(comm, theme.light);
        ctx.fill();
        ctx.lineWidth = isFocus || isHover ? 2.2 : 1.3;
        ctx.strokeStyle = isFocus || isHover ? theme.focus : theme.canvasBg;
        ctx.stroke();
        ctx.restore();

        if (drawTextLabels) {
            const label = graph?.labels?.[i] ?? String(i);
            const shortLabel = label.length > 3 ? label.slice(0, 3) : label;
            const brightFill = !isPreAssign && !theme.light && (comm % 12 === 7 || comm % 12 === 1 || comm % 12 === 2);
            ctx.fillStyle = brightFill ? theme.nodeTextOnFillLight : theme.nodeTextOnFill;
            ctx.fillText(shortLabel, pt.x, pt.y + 0.5);
        }
    }

    // During init_centroid, mark each k-means++ initial centroid node selected up to this frame.
    if (phase === 'init_centroid' && initCentroidNodes.length) {
        initCentroidNodes.forEach((nodeId, cIdx) => {
            const pt = screenPts[nodeId];
            if (!pt) return;
            const isNewest = focusSet.has(nodeId);
            const size = isNewest ? 9.5 : 7.5;
            ctx.save();
            drawDiamond(ctx, pt.x, pt.y, size);
            ctx.fillStyle = getCommunityColor(cIdx, theme.light);
            ctx.fill();
            ctx.lineWidth = isNewest ? 2.4 : 1.6;
            ctx.strokeStyle = isNewest ? theme.focus : theme.text;
            ctx.stroke();
            ctx.fillStyle = theme.text;
            ctx.font = '700 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(`C${cIdx + 1}`, pt.x + size + 3, pt.y - 2);
            ctx.restore();
        });
    }

    // During assign/iterate/done, draw 2D projected cluster centroid markers.
    if (clusterCentroids.length) {
        for (const cen of clusterCentroids) {
            const sp = centroidByComm.get(cen.community);
            if (!sp) continue;
            const size = 7;
            ctx.save();
            drawDiamond(ctx, sp.x, sp.y, size);
            ctx.fillStyle = getCommunityColor(cen.community, theme.light);
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = theme.text;
            ctx.stroke();
            ctx.restore();
        }
    }
}

export function hitTestEmbeddingNode(canvas, embedding, clientX, clientY) {
    if (!Array.isArray(embedding) || !embedding.length) return -1;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const plot = getPlotRect(rect.width, rect.height);
    const bounds = computeEmbeddingBounds(embedding);
    const hitRadius = embedding.length <= 45 ? 14 : embedding.length <= 100 ? 11 : 9;

    let best = -1;
    let bestDist2 = hitRadius * hitRadius;
    for (let i = 0; i < embedding.length; i++) {
        const pt = embeddingToScreen(Number(embedding[i][0]) || 0, Number(embedding[i][1]) || 0, bounds, plot);
        const dx = sx - pt.x;
        const dy = sy - pt.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= bestDist2) {
            bestDist2 = d2;
            best = i;
        }
    }
    return best;
}
