// Theme-aware HiDPI Canvas renderer and step-state helper for the 2D spectral
// plot, supporting both the row-normalized k-means space and raw eigenvectors.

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

// Computes padded data bounds for 2D plotted points and optional overlay markers.
// When unitCircle is true, preserves 1:1 data aspect ratio around the origin.
export function computeEmbeddingBounds(points, extraPoints = [], options = {}) {
    const allPts = [];
    if (Array.isArray(points)) {
        for (let i = 0; i < points.length; i++) allPts.push(points[i]);
    }
    if (Array.isArray(extraPoints)) {
        for (let i = 0; i < extraPoints.length; i++) allPts.push(extraPoints[i]);
    }

    if (options && options.unitCircle) {
        let maxAbs = 1;
        for (let i = 0; i < allPts.length; i++) {
            const vx = Math.abs(Number(allPts[i]?.[0]) || 0);
            const vy = Math.abs(Number(allPts[i]?.[1]) || 0);
            if (vx > maxAbs) maxAbs = vx;
            if (vy > maxAbs) maxAbs = vy;
        }
        const radius = Math.max(1.16, maxAbs * 1.12);
        const plotW = Number(options.plotW) || 0;
        const plotH = Number(options.plotH) || 0;
        let halfX = radius;
        let halfY = radius;
        if (plotW > 0 && plotH > 0) {
            if (plotW >= plotH) {
                halfX = radius * (plotW / plotH);
            } else {
                halfY = radius * (plotH / plotW);
            }
        }
        return {
            minX: -halfX,
            maxX: halfX,
            minY: -halfY,
            maxY: halfY
        };
    }

    if (!allPts.length) {
        return { minX: -1, maxX: 1, minY: -1, maxY: 1 };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < allPts.length; i++) {
        const pt = allPts[i];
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
// picked k, engine centroids for the frame, k-means++ initial seed nodes, and
// page-computed cluster average positions in the raw eigenvector embedding.
export function extractSpectralStepState(trace, frameIndex) {
    const embedding = Array.isArray(trace?.embedding) ? trace.embedding : [];
    const kmeansPoints = Array.isArray(trace?.kmeans_points) ? trace.kmeans_points : [];
    const kmeansDims = kmeansPoints.length > 0 && Array.isArray(kmeansPoints[0])
        ? kmeansPoints[0].length
        : 0;
    const eigenvalues = Array.isArray(trace?.eigenvalues) ? trace.eigenvalues : [];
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
    if (!pickedK && kmeansDims > 0) {
        pickedK = kmeansDims;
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

    // Engine centroids come straight from the frame; done carries none, so keep
    // showing the last iterate frame's centroids matched by cluster label.
    let rawCentroids = [];
    if (phase === 'init_centroid' || phase === 'assign' || phase === 'iterate') {
        rawCentroids = Array.isArray(frame?.centroids) ? frame.centroids : [];
    } else if (phase === 'done') {
        for (let i = idx - 1; i >= 0; i--) {
            if (frames[i].phase === 'iterate' && Array.isArray(frames[i].centroids) && frames[i].centroids.length) {
                rawCentroids = frames[i].centroids;
                break;
            }
        }
        if (!rawCentroids.length) {
            for (let i = idx - 1; i >= 0; i--) {
                if (Array.isArray(frames[i].centroids) && frames[i].centroids.length) {
                    rawCentroids = frames[i].centroids;
                    break;
                }
            }
        }
    }

    const presentLabels = new Set(membership);
    const kmeansCentroids = rawCentroids.map((entry, slot) => {
        const hasLabel = entry && entry.label !== null && entry.label !== undefined;
        const label = hasLabel ? Number(entry.label) : null;
        return {
            slot,
            coords: Array.isArray(entry?.coords) ? entry.coords.map((v) => Number(v) || 0) : [],
            label,
            matched: label !== null && presentLabels.has(label)
        };
    });

    // Page-computed cluster averages for the raw eigenvector view only.
    const showClusterAverages = phase === 'assign' || phase === 'iterate' || phase === 'done';
    const clusterAverages = [];
    if (showClusterAverages && embedding.length && membership.length === embedding.length) {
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
            clusterAverages.push({
                community: entry.community,
                x: entry.sumX / entry.count,
                y: entry.sumY / entry.count,
                count: entry.count
            });
        }
    }

    return {
        embedding,
        kmeansPoints,
        kmeansDims,
        eigenvalues,
        phase,
        membership,
        focusNodes: Array.isArray(frame?.focus_nodes) ? frame.focus_nodes : [],
        initCentroidNodes,
        kmeansCentroids,
        clusterAverages,
        pickedK
    };
}

export function normalizeColumnPair(dims, colX, colY) {
    if (dims < 2) return { colX: 0, colY: 0 };
    const safeX = Number.isInteger(colX) && colX >= 0 && colX < dims ? colX : 0;
    let safeY = Number.isInteger(colY) && colY >= 0 && colY < dims ? colY : (safeX === 0 ? 1 : 0);
    if (safeY === safeX) {
        safeY = safeX === 0 ? 1 : 0;
    }
    return { colX: safeX, colY: safeY };
}

// Resolves plotted 2D point coordinates, diamond markers, axis labels, and empty-state
// reasons for either "kmeans" or "eigen" mode so drawing and hit-testing stay identical.
export function resolveSpectralPlotData(trace, frameIndex, viewMode = 'kmeans', colX = 0, colY = 1) {
    const mode = viewMode === 'eigen' ? 'eigen' : 'kmeans';
    const stepState = extractSpectralStepState(trace, frameIndex);
    const {
        embedding,
        kmeansPoints,
        kmeansDims,
        eigenvalues,
        phase,
        membership,
        focusNodes,
        initCentroidNodes,
        kmeansCentroids,
        clusterAverages,
        pickedK
    } = stepState;

    const n = membership.length || embedding.length || eigenvalues.length;
    const focusSet = new Set(focusNodes);

    if (mode === 'kmeans') {
        if (!kmeansPoints.length) {
            let statusMessage = 'k-means did not run for this trace.';
            if (n <= 1) {
                statusMessage = 'k-means did not run (single-node graph).';
            } else if (pickedK >= n) {
                statusMessage = `k-means did not run (k = n = ${n}, so every node is its own cluster).`;
            }
            return {
                mode,
                status: 'no_kmeans',
                statusMessage,
                n,
                k: pickedK,
                kmeansDims: 0,
                colX: 0,
                colY: 0,
                drawUnitCircle: false,
                xAxisLabel: '',
                yAxisLabel: '',
                coordNames: ['', ''],
                points: [],
                diamonds: [],
                stepState
            };
        }

        if (kmeansDims === 1) {
            return {
                mode,
                status: 'k_is_1',
                statusMessage: 'k = 1: row-normalizing the single eigenvector maps every node to 1.0 in one cluster, so there is no 2D k-means plane to plot.',
                n,
                k: pickedK || 1,
                kmeansDims: 1,
                colX: 0,
                colY: 0,
                drawUnitCircle: false,
                xAxisLabel: 'Row-norm col 1 (v1)',
                yAxisLabel: '',
                coordNames: ['u1', ''],
                points: [],
                diamonds: [],
                stepState
            };
        }

        const pair = normalizeColumnPair(kmeansDims, colX, colY);
        const points = kmeansPoints.map((row) => [
            Number(row?.[pair.colX]) || 0,
            Number(row?.[pair.colY]) || 0
        ]);
        const diamonds = kmeansCentroids.map((cen, idx) => ({
            kind: phase === 'init_centroid' ? 'init_centroid' : 'centroid',
            slot: cen.slot,
            label: cen.label,
            x: Number(cen.coords[pair.colX]) || 0,
            y: Number(cen.coords[pair.colY]) || 0,
            empty: phase !== 'init_centroid' && cen.label === null,
            isNewest: phase === 'init_centroid' && idx === kmeansCentroids.length - 1
        }));

        return {
            mode,
            status: 'ok',
            statusMessage: '',
            n,
            k: pickedK || kmeansDims,
            kmeansDims,
            colX: pair.colX,
            colY: pair.colY,
            drawUnitCircle: kmeansDims === 2,
            xAxisLabel: `Row-norm col ${pair.colX + 1} (v${pair.colX + 1})`,
            yAxisLabel: `Row-norm col ${pair.colY + 1} (v${pair.colY + 1})`,
            coordNames: [`u${pair.colX + 1}`, `u${pair.colY + 1}`],
            points,
            diamonds,
            stepState
        };
    }

    // Eigenvector view (raw eigenvectors 2 and 3, or 1 and 2 when n = 2).
    const isTwoNodes = n === 2;
    const xAxisLabel = isTwoNodes ? 'First eigenvector (v1)' : 'Second eigenvector (v2)';
    const yAxisLabel = isTwoNodes ? 'Second eigenvector (v2)' : 'Third eigenvector (v3)';
    const coordNames = isTwoNodes ? ['v1', 'v2'] : ['v2', 'v3'];

    if (!embedding.length) {
        return {
            mode,
            status: 'no_embedding',
            statusMessage: 'No 2D eigenvector embedding available.',
            n,
            k: pickedK,
            kmeansDims,
            colX: 0,
            colY: 1,
            drawUnitCircle: false,
            xAxisLabel,
            yAxisLabel,
            coordNames,
            points: [],
            diamonds: [],
            stepState
        };
    }

    const points = embedding.map((pt) => [Number(pt?.[0]) || 0, Number(pt?.[1]) || 0]);
    const diamonds = [];
    if (phase === 'init_centroid' && initCentroidNodes.length) {
        initCentroidNodes.forEach((nodeId, slot) => {
            const pt = points[nodeId];
            if (!pt) return;
            diamonds.push({
                kind: 'init_centroid',
                slot,
                label: null,
                nodeId,
                x: pt[0],
                y: pt[1],
                empty: false,
                isNewest: focusSet.has(nodeId)
            });
        });
    } else if (clusterAverages.length) {
        clusterAverages.forEach((avg, slot) => {
            diamonds.push({
                kind: 'cluster_average',
                slot,
                label: avg.community,
                x: avg.x,
                y: avg.y,
                count: avg.count,
                empty: false,
                isNewest: false
            });
        });
    }

    return {
        mode,
        status: 'ok',
        statusMessage: '',
        n,
        k: pickedK,
        kmeansDims,
        colX: 0,
        colY: 1,
        drawUnitCircle: false,
        xAxisLabel,
        yAxisLabel,
        coordNames,
        points,
        diamonds,
        stepState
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

function drawWrappedMessage(ctx, text, cx, cy, maxWidth, lineHeight) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';
    for (const word of words) {
        const next = current ? `${current} ${word}` : word;
        if (ctx.measureText(next).width <= maxWidth || !current) {
            current = next;
        } else {
            lines.push(current);
            current = word;
        }
    }
    if (current) lines.push(current);
    const startY = cy - ((lines.length - 1) * lineHeight) / 2;
    for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], cx, startY + i * lineHeight);
    }
}

export function drawEmbeddingCanvas(canvas, options) {
    const {
        graph,
        trace,
        frameIndex = 0,
        viewMode = 'kmeans',
        colX = 0,
        colY = 1,
        disconnectedCommunities = new Set(),
        hoverNode = -1,
        showLabels = true
    } = options;

    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    const resolved = resolveSpectralPlotData(trace, frameIndex, viewMode, colX, colY);
    const {
        mode,
        status,
        statusMessage,
        drawUnitCircle,
        xAxisLabel,
        yAxisLabel,
        coordNames,
        points,
        diamonds,
        stepState
    } = resolved;
    const { phase, membership, focusNodes } = stepState;

    const plot = getPlotRect(width, height);

    // Plot border.
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(plot.x, plot.y, plot.w, plot.h);

    if (status !== 'ok' || !points.length) {
        ctx.fillStyle = theme.textSecondary;
        ctx.font = '12px "Space Grotesk", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        drawWrappedMessage(ctx, statusMessage || 'No spectral plot available.', plot.x + plot.w / 2, plot.y + plot.h / 2, plot.w - 32, 18);
        return {
            mode,
            status,
            statusMessage,
            colX: resolved.colX,
            colY: resolved.colY,
            xAxisLabel,
            yAxisLabel,
            coordNames,
            drawUnitCircle: false,
            unitCircle: null,
            bounds: null,
            plot,
            points: [],
            diamonds: []
        };
    }

    const diamondCoords = diamonds.map((d) => [d.x, d.y]);
    const bounds = computeEmbeddingBounds(points, diamondCoords, {
        unitCircle: drawUnitCircle,
        plotW: plot.w,
        plotH: plot.h
    });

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

    // Unit circle for exact k = 2 row-normalized k-means space.
    let unitCircle = null;
    if (drawUnitCircle) {
        const origin = embeddingToScreen(0, 0, bounds, plot);
        const unitX = embeddingToScreen(1, 0, bounds, plot);
        const radiusPx = Math.abs(unitX.x - origin.x);
        unitCircle = { cx: origin.x, cy: origin.y, r: radiusPx };
        ctx.save();
        ctx.strokeStyle = theme.textSecondary;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(origin.x, origin.y, radiusPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = theme.textSecondary;
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('r = 1', origin.x + radiusPx * 0.72 + 4, origin.y - radiusPx * 0.72);
        ctx.restore();
    }

    // Axis ticks and labels.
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
    ctx.fillText(xAxisLabel, plot.x + plot.w / 2, height - 5);

    ctx.save();
    ctx.translate(14, plot.y + plot.h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(yAxisLabel, 0, 0);
    ctx.restore();

    const n = points.length;
    const screenPts = points.map((pt) => embeddingToScreen(pt[0], pt[1], bounds, plot));
    const focusSet = new Set(focusNodes);
    const allNodesFocused = focusSet.size >= n;

    const minDim = Math.min(plot.w, plot.h);
    const baseRadius = n <= 45
        ? Math.min(9.5, Math.max(5.5, minDim * 0.028))
        : n <= 100
            ? Math.min(6.5, Math.max(4.2, minDim * 0.02))
            : 3.6;

    const diamondScreenByLabel = new Map();
    const drawnDiamonds = diamonds.map((d) => {
        const sp = embeddingToScreen(d.x, d.y, bounds, plot);
        if (d.label !== null && d.label !== undefined && !d.empty) {
            diamondScreenByLabel.set(d.label, sp);
        }
        return {
            ...d,
            sx: sp.x,
            sy: sp.y
        };
    });

    // During assign/iterate with a subset of reassigned nodes, draw dashed tethers to matching marker.
    if ((phase === 'assign' || phase === 'iterate') && focusSet.size > 0 && !allNodesFocused) {
        ctx.save();
        ctx.strokeStyle = theme.focus;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([3, 3]);
        for (const nodeId of focusSet) {
            const pt = screenPts[nodeId];
            const comm = membership[nodeId];
            const cen = diamondScreenByLabel.get(comm);
            if (!pt || !cen) continue;
            ctx.beginPath();
            ctx.moveTo(pt.x, pt.y);
            ctx.lineTo(cen.x, cen.y);
            ctx.stroke();
        }
        ctx.restore();
    }

    // Hover crosshairs behind nodes so linked highlight reads immediately.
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

    // Draw diamond markers (engine k-means centroids in kmeans view, or cluster average positions in eigen view).
    for (const d of drawnDiamonds) {
        ctx.save();
        if (d.kind === 'init_centroid') {
            const size = d.isNewest ? 9.5 : 7.5;
            drawDiamond(ctx, d.sx, d.sy, size);
            ctx.fillStyle = getCommunityColor(d.slot, theme.light);
            ctx.fill();
            ctx.lineWidth = d.isNewest ? 2.4 : 1.6;
            ctx.strokeStyle = d.isNewest ? theme.focus : theme.text;
            ctx.stroke();
            ctx.fillStyle = theme.text;
            ctx.font = '700 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(`C${d.slot + 1}`, d.sx + size + 3, d.sy - 2);
        } else if (d.empty) {
            const size = 7;
            drawDiamond(ctx, d.sx, d.sy, size);
            ctx.fillStyle = theme.canvasBg;
            ctx.fill();
            ctx.lineWidth = 1.8;
            ctx.setLineDash([2, 2]);
            ctx.strokeStyle = theme.textSecondary;
            ctx.stroke();
        } else {
            const size = 7;
            drawDiamond(ctx, d.sx, d.sy, size);
            ctx.fillStyle = getCommunityColor(d.label, theme.light);
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = theme.text;
            ctx.stroke();
        }
        ctx.restore();
    }

    return {
        mode,
        status,
        statusMessage: '',
        colX: resolved.colX,
        colY: resolved.colY,
        xAxisLabel,
        yAxisLabel,
        coordNames,
        drawUnitCircle,
        unitCircle,
        bounds,
        plot,
        points: points.map((p, id) => ({
            id,
            x: p[0],
            y: p[1],
            sx: screenPts[id].x,
            sy: screenPts[id].y,
            community: membership[id] ?? 0
        })),
        diamonds: drawnDiamonds
    };
}

export function hitTestEmbeddingNode(canvas, traceOrEmbedding, clientX, clientY, opts = {}) {
    if (!canvas) return -1;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const plot = getPlotRect(rect.width, rect.height);

    let points = [];
    let diamondCoords = [];
    let drawUnitCircle = false;

    if (Array.isArray(traceOrEmbedding)) {
        points = traceOrEmbedding;
    } else if (traceOrEmbedding && typeof traceOrEmbedding === 'object') {
        const resolved = resolveSpectralPlotData(
            traceOrEmbedding,
            opts.frameIndex ?? 0,
            opts.viewMode || 'kmeans',
            opts.colX ?? 0,
            opts.colY ?? 1
        );
        if (resolved.status !== 'ok' || !resolved.points.length) return -1;
        points = resolved.points;
        diamondCoords = resolved.diamonds.map((d) => [d.x, d.y]);
        drawUnitCircle = resolved.drawUnitCircle;
    }

    if (!points.length) return -1;
    const bounds = computeEmbeddingBounds(points, diamondCoords, {
        unitCircle: drawUnitCircle,
        plotW: plot.w,
        plotH: plot.h
    });
    const hitRadius = points.length <= 45 ? 14 : points.length <= 100 ? 11 : 9;

    let best = -1;
    let bestDist2 = hitRadius * hitRadius;
    for (let i = 0; i < points.length; i++) {
        const pt = embeddingToScreen(Number(points[i][0]) || 0, Number(points[i][1]) || 0, bounds, plot);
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
