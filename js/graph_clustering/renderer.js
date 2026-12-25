// Theme-aware HiDPI Canvas renderers for the graph view, modularity trace,
// ARI stability histogram, and null-model comparison bar chart.

const PALETTE_DARK = [
    '#38bdf8', '#f59e0b', '#34d399', '#f472b6',
    '#a78bfa', '#fb7185', '#2dd4bf', '#facc15',
    '#60a5fa', '#fb923c', '#c084fc', '#4ade80'
];

const PALETTE_LIGHT = [
    '#0284c7', '#d97706', '#059669', '#db2777',
    '#7c3aed', '#e11d48', '#0d9488', '#ca8a04',
    '#2563eb', '#ea580c', '#9333ea', '#16a34a'
];

export function isLightTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light';
}

export function getCommunityColor(commId, light = isLightTheme()) {
    const palette = light ? PALETTE_LIGHT : PALETTE_DARK;
    const idx = ((commId % palette.length) + palette.length) % palette.length;
    return palette[idx];
}

export function readThemeColors() {
    const style = getComputedStyle(document.documentElement);
    const get = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    const light = isLightTheme();
    return {
        light,
        canvasBg: get('--gc-canvas-bg', light ? '#ffffff' : '#111113'),
        surface: get('--bg-card', light ? '#ffffff' : '#18181b'),
        text: get('--text-primary', light ? '#0f172a' : '#fafafa'),
        textSecondary: get('--text-secondary', light ? '#475569' : '#a1a1aa'),
        border: get('--border-color', light ? '#e2e8f0' : '#27272a'),
        accent: get('--accent-educational', light ? '#16a34a' : '#22c55e'),
        focus: get('--gc-focus', light ? '#b45309' : '#fbbf24'),
        danger: get('--accent-error', light ? '#dc2626' : '#ef4444'),
        mutedBranch: light ? 'rgba(71, 85, 105, 0.52)' : 'rgba(161, 161, 170, 0.52)',
        edgeIntra: light ? 'rgba(15, 23, 42, 0.34)' : 'rgba(226, 232, 240, 0.28)',
        edgeInter: light ? 'rgba(100, 116, 139, 0.24)' : 'rgba(148, 163, 184, 0.16)',
        edgeRemoved: light ? 'rgba(148, 163, 184, 0.18)' : 'rgba(148, 163, 184, 0.11)',
        nodeTextOnFill: '#ffffff',
        nodeTextOnFillLight: '#0f172a'
    };
}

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

export function worldToScreen(p, width, height, pad = 34) {
    const usableW = Math.max(20, width - pad * 2);
    const usableH = Math.max(20, height - pad * 2);
    const scale = Math.min(usableW, usableH) / 2;
    return {
        x: width / 2 + p.x * scale,
        y: height / 2 + p.y * scale,
        scale
    };
}

export function screenToWorld(sx, sy, width, height, pad = 34) {
    const usableW = Math.max(20, width - pad * 2);
    const usableH = Math.max(20, height - pad * 2);
    const scale = Math.min(usableW, usableH) / 2;
    return {
        x: Math.max(-1.05, Math.min(1.05, (sx - width / 2) / scale)),
        y: Math.max(-1.05, Math.min(1.05, (sy - height / 2) / scale))
    };
}

function buildFocusEdgeSet(focusEdges) {
    const set = new Set();
    if (!Array.isArray(focusEdges) || !focusEdges.length) return set;
    if (Array.isArray(focusEdges[0])) {
        for (const pair of focusEdges) {
            if (pair.length >= 2) {
                const a = Math.min(pair[0], pair[1]);
                const b = Math.max(pair[0], pair[1]);
                set.add(`${a}:${b}`);
            }
        }
    } else {
        for (let i = 0; i + 1 < focusEdges.length; i += 2) {
            const a = Math.min(focusEdges[i], focusEdges[i + 1]);
            const b = Math.max(focusEdges[i], focusEdges[i + 1]);
            set.add(`${a}:${b}`);
        }
    }
    return set;
}

function formatEdgeScoreLabel(score) {
    if (!Number.isFinite(score)) return '';
    if (Math.abs(score - Math.round(score)) < 1e-4) {
        return String(Math.round(score));
    }
    return score.toFixed(1);
}

// Fractions along an edge where its score label may sit, middle first.
const EDGE_LABEL_POSITIONS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74];

function boxesOverlap(a, b, pad = 2) {
    return !(
        a.x2 + pad <= b.x1
        || a.x1 >= b.x2 + pad
        || a.y2 + pad <= b.y1
        || a.y1 >= b.y2 + pad
    );
}

export function drawGraphCanvas(canvas, options) {
    const {
        graph,
        membership,
        focusNodes = [],
        focusEdges = [],
        removedEdges = [],
        edgeList = null,
        edgeScores = null,
        lastRemovedEdge = null,
        disconnectedCommunities = new Set(),
        hoverNode = -1,
        showLabels = true,
        cutOverlay = null
    } = options;

    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    if (!graph || !graph.n) {
        return { hasEdgeScores: false, scoredEdges: [], placedEdgeLabels: [], cutOverlay: null };
    }

    const pad = Math.max(24, Math.min(40, Math.min(width, height) * 0.08));
    const coords = graph.positions.map((p) => worldToScreen(p, width, height, pad));
    const focusNodeSet = new Set(focusNodes || []);
    const focusEdgeSet = buildFocusEdgeSet(focusEdges);
    const removedEdgeSet = buildFocusEdgeSet(removedEdges);

    // Optional Girvan-Newman edge betweenness scores aligned with trace.edge_list.
    const scoreByKey = new Map();
    let maxScore = 0;
    if (
        Array.isArray(edgeList)
        && Array.isArray(edgeScores)
        && edgeList.length === edgeScores.length
        && edgeList.length > 0
    ) {
        for (let i = 0; i < edgeList.length; i++) {
            const raw = edgeScores[i];
            if (raw === null || raw === undefined) continue;
            const score = Number(raw);
            if (!Number.isFinite(score)) continue;
            const u = edgeList[i][0];
            const v = edgeList[i][1];
            const a = Math.min(u, v);
            const b = Math.max(u, v);
            scoreByKey.set(`${a}:${b}`, { u, v, score, edgeIndex: i });
            if (score > maxScore) maxScore = score;
        }
    }
    const hasEdgeScores = scoreByKey.size > 0;
    const lastRemovedKey = Array.isArray(lastRemovedEdge) && lastRemovedEdge.length >= 2
        ? `${Math.min(lastRemovedEdge[0], lastRemovedEdge[1])}:${Math.max(lastRemovedEdge[0], lastRemovedEdge[1])}`
        : null;

    // Choose node radius cleanly based on graph size and canvas size.
    const minDim = Math.min(width, height);
    const baseRadius = graph.n <= 25
        ? Math.min(15, minDim * 0.038)
        : graph.n <= 45
            ? Math.min(12.5, minDim * 0.032)
            : graph.n <= 100
                ? Math.min(9.5, minDim * 0.024)
                : graph.n <= 200
                    ? Math.min(4.8, minDim * 0.013)
                    : 3.5;

    const m = graph.edges.length / 2;
    const scoredEdgesDrawn = [];
    const hasCutOverlay = Boolean(cutOverlay && cutOverlay.leftMask && cutOverlay.leftMask.length >= graph.n);
    const cutEdgesDrawn = [];

    if (hasCutOverlay) {
        const leftMask = cutOverlay.leftMask;

        // 1. Uncut edges within the same side of the line cut.
        ctx.save();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = theme.edgeIntra;
        ctx.beginPath();
        for (let e = 0; e < m; e++) {
            const u = graph.edges[e * 2];
            const v = graph.edges[e * 2 + 1];
            if (leftMask[u] !== leftMask[v]) continue;
            ctx.moveTo(coords[u].x, coords[u].y);
            ctx.lineTo(coords[v].x, coords[v].y);
        }
        ctx.stroke();
        ctx.restore();

        // 2. Cut links crossing between left (A) and right (B).
        ctx.save();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = theme.danger;
        ctx.setLineDash([6, 3]);
        ctx.beginPath();
        for (let e = 0; e < m; e++) {
            const u = graph.edges[e * 2];
            const v = graph.edges[e * 2 + 1];
            if (leftMask[u] === leftMask[v]) continue;
            ctx.moveTo(coords[u].x, coords[u].y);
            ctx.lineTo(coords[v].x, coords[v].y);
            cutEdgesDrawn.push([u, v]);
        }
        ctx.stroke();
        ctx.restore();
    } else if (hasEdgeScores) {
        // 0. Edges already gone before the last removal (score is null).
        ctx.save();
        ctx.lineWidth = 1.0;
        ctx.strokeStyle = theme.edgeRemoved;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        for (let e = 0; e < m; e++) {
            const u = graph.edges[e * 2];
            const v = graph.edges[e * 2 + 1];
            const key = `${Math.min(u, v)}:${Math.max(u, v)}`;
            if (scoreByKey.has(key) || focusEdgeSet.has(key)) continue;
            ctx.moveTo(coords[u].x, coords[u].y);
            ctx.lineTo(coords[v].x, coords[v].y);
        }
        ctx.stroke();
        ctx.restore();

        // Earlier removals inside a coarse multi-removal step (score is null, in focusEdgeSet).
        if (focusEdgeSet.size > 1) {
            ctx.save();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = theme.focus;
            ctx.globalAlpha = 0.5;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            for (let e = 0; e < m; e++) {
                const u = graph.edges[e * 2];
                const v = graph.edges[e * 2 + 1];
                const key = `${Math.min(u, v)}:${Math.max(u, v)}`;
                if (scoreByKey.has(key) || !focusEdgeSet.has(key)) continue;
                ctx.moveTo(coords[u].x, coords[u].y);
                ctx.lineTo(coords[v].x, coords[v].y);
            }
            ctx.stroke();
            ctx.restore();
        }

        // 1 & 2. Remaining scored edges with line width scaled by edge betweenness.
        for (let e = 0; e < m; e++) {
            const u = graph.edges[e * 2];
            const v = graph.edges[e * 2 + 1];
            const key = `${Math.min(u, v)}:${Math.max(u, v)}`;
            const entry = scoreByKey.get(key);
            if (!entry || key === lastRemovedKey) continue;
            const norm = maxScore > 0 ? Math.max(0, Math.min(1, entry.score / maxScore)) : 0;
            const lineWidth = 1.0 + 5.0 * norm;
            const sameComm = membership && membership[u] === membership[v];
            ctx.save();
            ctx.lineWidth = lineWidth;
            if (sameComm) {
                const alpha = theme.light ? (0.28 + 0.38 * norm) : (0.26 + 0.36 * norm);
                ctx.strokeStyle = theme.light
                    ? `rgba(15, 23, 42, ${alpha.toFixed(3)})`
                    : `rgba(226, 232, 240, ${alpha.toFixed(3)})`;
            } else {
                const alpha = theme.light ? (0.24 + 0.36 * norm) : (0.20 + 0.34 * norm);
                ctx.strokeStyle = theme.light
                    ? `rgba(71, 85, 105, ${alpha.toFixed(3)})`
                    : `rgba(148, 163, 184, ${alpha.toFixed(3)})`;
                ctx.setLineDash([4, 3]);
            }
            ctx.beginPath();
            ctx.moveTo(coords[u].x, coords[u].y);
            ctx.lineTo(coords[v].x, coords[v].y);
            ctx.stroke();
            ctx.restore();
            scoredEdgesDrawn.push({ u: entry.u, v: entry.v, score: entry.score, width: lineWidth, removed: false });
        }

        // 3. The removed edge of this step drawn on top in focus color at its scaled width.
        if (lastRemovedKey && scoreByKey.has(lastRemovedKey)) {
            const entry = scoreByKey.get(lastRemovedKey);
            const norm = maxScore > 0 ? Math.max(0, Math.min(1, entry.score / maxScore)) : 1;
            const lineWidth = Math.max(3.2, 1.0 + 5.0 * norm);
            ctx.save();
            ctx.lineWidth = lineWidth;
            ctx.strokeStyle = theme.focus;
            ctx.beginPath();
            ctx.moveTo(coords[entry.u].x, coords[entry.u].y);
            ctx.lineTo(coords[entry.v].x, coords[entry.v].y);
            ctx.stroke();
            ctx.restore();
            scoredEdgesDrawn.push({ u: entry.u, v: entry.v, score: entry.score, width: lineWidth, removed: true });
        }
    } else {
        // 0. Previously removed edges (Girvan-Newman) drawn faintly as ghosted dotted lines.
        if (removedEdgeSet.size > 0) {
            ctx.save();
            ctx.lineWidth = 1.0;
            ctx.strokeStyle = theme.edgeRemoved;
            ctx.setLineDash([2, 4]);
            ctx.beginPath();
            for (let e = 0; e < m; e++) {
                const u = graph.edges[e * 2];
                const v = graph.edges[e * 2 + 1];
                const key = `${Math.min(u, v)}:${Math.max(u, v)}`;
                if (!removedEdgeSet.has(key) || focusEdgeSet.has(key)) continue;
                ctx.moveTo(coords[u].x, coords[u].y);
                ctx.lineTo(coords[v].x, coords[v].y);
            }
            ctx.stroke();
            ctx.restore();
        }

        // 1. Inter-community edges (subtler so clusters pop).
        ctx.save();
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = theme.edgeInter;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        for (let e = 0; e < m; e++) {
            const u = graph.edges[e * 2];
            const v = graph.edges[e * 2 + 1];
            const key = `${Math.min(u, v)}:${Math.max(u, v)}`;
            if (focusEdgeSet.has(key) || removedEdgeSet.has(key)) continue;
            if (membership && membership[u] === membership[v]) continue;
            ctx.moveTo(coords[u].x, coords[u].y);
            ctx.lineTo(coords[v].x, coords[v].y);
        }
        ctx.stroke();
        ctx.restore();

        // 2. Intra-community edges.
        ctx.save();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = theme.edgeIntra;
        ctx.beginPath();
        for (let e = 0; e < m; e++) {
            const u = graph.edges[e * 2];
            const v = graph.edges[e * 2 + 1];
            const key = `${Math.min(u, v)}:${Math.max(u, v)}`;
            if (focusEdgeSet.has(key) || removedEdgeSet.has(key)) continue;
            if (!membership || membership[u] !== membership[v]) continue;
            ctx.moveTo(coords[u].x, coords[u].y);
            ctx.lineTo(coords[v].x, coords[v].y);
        }
        ctx.stroke();
        ctx.restore();

        // 3. Focus edges (if present in the trace frame).
        if (focusEdgeSet.size > 0) {
            ctx.save();
            ctx.lineWidth = 2.8;
            ctx.strokeStyle = theme.focus;
            ctx.beginPath();
            for (let e = 0; e < m; e++) {
                const u = graph.edges[e * 2];
                const v = graph.edges[e * 2 + 1];
                const key = `${Math.min(u, v)}:${Math.max(u, v)}`;
                if (!focusEdgeSet.has(key)) continue;
                ctx.moveTo(coords[u].x, coords[u].y);
                ctx.lineTo(coords[v].x, coords[v].y);
            }
            ctx.stroke();
            ctx.restore();
        }
    }

    // 4. Nodes, focus rings, disconnected-community markers, and labels.
    const drawTextLabels = showLabels && graph.n <= 60;
    ctx.font = `${Math.max(9, Math.round(baseRadius * 0.88))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const nodeBoxes = [];
    let leftNodeCount = 0;
    let rightNodeCount = 0;
    for (let i = 0; i < graph.n; i++) {
        const { x, y } = coords[i];
        const sideId = hasCutOverlay ? (cutOverlay.leftMask[i] ? 0 : 1) : null;
        if (hasCutOverlay) {
            if (sideId === 0) leftNodeCount++;
            else rightNodeCount++;
        }
        const comm = hasCutOverlay ? sideId : (membership ? membership[i] : 0);
        const fill = getCommunityColor(comm, theme.light);
        const isFocus = !hasCutOverlay && focusNodeSet.has(i);
        const isHover = i === hoverNode;
        const isDisconnected = !hasCutOverlay && disconnectedCommunities.has(comm);
        const r = isFocus ? baseRadius * 1.18 : isHover ? baseRadius * 1.12 : baseRadius;

        nodeBoxes.push({ x1: x - r - 3, y1: y - r - 3, x2: x + r + 3, y2: y + r + 3 });

        if (isDisconnected) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, r + 5.5, 0, Math.PI * 2);
            ctx.strokeStyle = theme.danger;
            ctx.lineWidth = 2;
            ctx.setLineDash([3, 2]);
            ctx.stroke();
            ctx.restore();
        }

        if (hasCutOverlay && sideId === 1) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, r + 3.2, 0, Math.PI * 2);
            ctx.strokeStyle = fill;
            ctx.lineWidth = 1.4;
            ctx.setLineDash([2.5, 2]);
            ctx.stroke();
            ctx.restore();
        }

        if (isFocus || (hasCutOverlay && isHover)) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, r + 7, 0, Math.PI * 2);
            ctx.fillStyle = theme.light ? 'rgba(180, 83, 9, 0.20)' : 'rgba(251, 191, 36, 0.25)';
            ctx.fill();
            ctx.lineWidth = 2.4;
            ctx.strokeStyle = theme.focus;
            ctx.stroke();
            ctx.restore();
        }

        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = isFocus || isHover ? 2.5 : 1.5;
        ctx.strokeStyle = isFocus || (hasCutOverlay && isHover) ? theme.focus : theme.canvasBg;
        ctx.stroke();

        if (drawTextLabels) {
            const label = graph.labels[i] ?? String(i);
            const shortLabel = label.length > 4 ? label.slice(0, 4) : label;
            // Use crisp dark ink on bright yellow/cyan fills in dark mode, white elsewhere.
            const brightFill = !theme.light && (comm % 12 === 7 || comm % 12 === 1 || comm % 12 === 2);
            ctx.fillStyle = brightFill ? theme.nodeTextOnFillLight : theme.nodeTextOnFill;
            ctx.fillText(shortLabel, x, y + 0.5);
        }
    }

    if (hasCutOverlay) {
        ctx.save();
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const ly = 14;
        let lx = 10;
        const leftColor = getCommunityColor(0, theme.light);
        const rightColor = getCommunityColor(1, theme.light);

        ctx.fillStyle = leftColor;
        ctx.beginPath();
        ctx.arc(lx + 4, ly, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = theme.textSecondary;
        ctx.fillText(`Left (${leftNodeCount})`, lx + 12, ly);
        lx += 12 + ctx.measureText(`Left (${leftNodeCount})`).width + 12;

        ctx.fillStyle = rightColor;
        ctx.beginPath();
        ctx.arc(lx + 4, ly, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = theme.textSecondary;
        ctx.fillText(`Right (${rightNodeCount})`, lx + 12, ly);
        lx += 12 + ctx.measureText(`Right (${rightNodeCount})`).width + 12;

        ctx.strokeStyle = theme.danger;
        ctx.lineWidth = 2.2;
        ctx.setLineDash([4, 2]);
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx + 14, ly);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = theme.textSecondary;
        ctx.fillText(`Cut (${cutEdgesDrawn.length})`, lx + 18, ly);
        ctx.restore();
    }

    // 5. Collision-free edge betweenness value labels when space permits.
    const placedEdgeLabels = [];
    if (hasEdgeScores) {
        ctx.save();
        ctx.font = '600 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const occupied = [...nodeBoxes];
        const candidates = [];
        for (const [key, entry] of scoreByKey.entries()) {
            const cu = coords[entry.u];
            const cv = coords[entry.v];
            if (!cu || !cv) continue;
            const text = formatEdgeScoreLabel(entry.score);
            const boxW = Math.ceil(ctx.measureText(text).width) + 8;
            const boxH = 14;
            const dx = cv.x - cu.x;
            const dy = cv.y - cu.y;
            const len = Math.hypot(dx, dy) || 1;
            const isRemoved = key === lastRemovedKey;
            if (!isRemoved && len < Math.max(boxW + baseRadius * 2.2, 30)) continue;
            // Spots to try along the edge, then beside it for the removed edge.
            const spots = EDGE_LABEL_POSITIONS.map((t) => [cu.x + dx * t, cu.y + dy * t, null]);
            if (isRemoved) {
                for (const off of [18, -18, 28, -28, 40, -40, 54, -54, 72, -72, 96, -96, 124, -124, 156, -156]) {
                    for (const t of EDGE_LABEL_POSITIONS) {
                        const at = [cu.x + dx * t, cu.y + dy * t];
                        spots.push([at[0] - (dy / len) * off, at[1] + (dx / len) * off, at]);
                    }
                }
            }
            const boxes = spots.map(([mx, my, edgePoint]) => ({
                mx,
                my,
                edgePoint,
                x1: mx - boxW / 2,
                y1: my - boxH / 2,
                x2: mx + boxW / 2,
                y2: my + boxH / 2
            })).filter((b) => b.x1 >= 4 && b.y1 >= 4 && b.x2 <= width - 4 && b.y2 <= height - 4);
            if (!boxes.length) continue;
            candidates.push({ ...entry, isRemoved, text, boxW, boxH, boxes });
        }

        // Place the removed edge first, then highest betweenness scores.
        candidates.sort((a, b) => {
            if (a.isRemoved !== b.isRemoved) return a.isRemoved ? -1 : 1;
            if (b.score !== a.score) return b.score - a.score;
            return a.edgeIndex - b.edgeIndex;
        });

        for (const cand of candidates) {
            const box = cand.boxes.find((b) => !occupied.some((o) => boxesOverlap(b, o, 2)));
            if (!box) continue;
            cand.box = box;
            occupied.push(box);

            // A label beside its edge gets a thin line back to it.
            if (box.edgePoint) {
                ctx.beginPath();
                ctx.moveTo(box.mx, box.my);
                ctx.lineTo(box.edgePoint[0], box.edgePoint[1]);
                ctx.strokeStyle = theme.focus;
                ctx.lineWidth = 1;
                ctx.stroke();
            }

            ctx.fillStyle = theme.canvasBg;
            ctx.fillRect(cand.box.x1, cand.box.y1, cand.boxW, cand.boxH);
            ctx.strokeStyle = cand.isRemoved ? theme.focus : theme.border;
            ctx.lineWidth = cand.isRemoved ? 1.4 : 1.0;
            ctx.strokeRect(cand.box.x1, cand.box.y1, cand.boxW, cand.boxH);
            ctx.fillStyle = theme.text;
            ctx.fillText(cand.text, cand.box.mx, cand.box.my + 0.5);

            placedEdgeLabels.push({
                u: cand.u,
                v: cand.v,
                score: cand.score,
                text: cand.text,
                removed: cand.isRemoved,
                x1: cand.box.x1,
                y1: cand.box.y1,
                x2: cand.box.x2,
                y2: cand.box.y2
            });
        }
        ctx.restore();
    }

    return {
        hasEdgeScores,
        scoredEdges: scoredEdgesDrawn,
        placedEdgeLabels,
        cutOverlay: hasCutOverlay
            ? {
                j: cutOverlay.j,
                leftCount: leftNodeCount,
                rightCount: rightNodeCount,
                cutEdgeCount: cutEdgesDrawn.length,
                cutEdges: cutEdgesDrawn
            }
            : null
    };
}

export function hitTestNode(canvas, graph, clientX, clientY) {
    if (!graph || !graph.n) return -1;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const pad = Math.max(24, Math.min(40, Math.min(rect.width, rect.height) * 0.08));
    const hitRadius = graph.n <= 45 ? 16 : graph.n <= 100 ? 12 : 9;
    let best = -1;
    let bestDist2 = hitRadius * hitRadius;

    for (let i = 0; i < graph.n; i++) {
        const c = worldToScreen(graph.positions[i], rect.width, rect.height, pad);
        const dx = sx - c.x;
        const dy = sy - c.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= bestDist2) {
            bestDist2 = d2;
            best = i;
        }
    }
    return best;
}

export function drawModularityChart(canvas, frames, currentIndex) {
    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    if (!frames || !frames.length) return;

    const padL = 42;
    const padR = 12;
    const padT = 10;
    const padB = 20;
    const plotW = Math.max(10, width - padL - padR);
    const plotH = Math.max(10, height - padT - padB);

    const qs = frames.map((f) => Number(f.modularity) || 0);
    let minQ = Math.min(0, ...qs);
    let maxQ = Math.max(0.1, ...qs);
    if (maxQ - minQ < 0.05) {
        maxQ += 0.05;
        minQ -= 0.05;
    }

    const xOf = (idx) => padL + (frames.length === 1 ? plotW / 2 : (idx / (frames.length - 1)) * plotW);
    const yOf = (q) => padT + (1 - (q - minQ) / (maxQ - minQ)) * plotH;

    // Zero baseline.
    const y0 = yOf(0);
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, y0);
    ctx.lineTo(padL + plotW, y0);
    ctx.stroke();

    // Modularity curve.
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    frames.forEach((f, idx) => {
        const x = xOf(idx);
        const y = yOf(qs[idx]);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Current step cursor.
    const curX = xOf(Math.max(0, Math.min(frames.length - 1, currentIndex)));
    const curY = yOf(qs[Math.max(0, Math.min(frames.length - 1, currentIndex))]);
    ctx.save();
    ctx.strokeStyle = theme.focus;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(curX, padT);
    ctx.lineTo(curX, padT + plotH);
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(curX, curY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = theme.focus;
    ctx.fill();

    // Axis labels.
    ctx.fillStyle = theme.textSecondary;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(maxQ.toFixed(2), padL - 6, padT + 4);
    ctx.fillText(minQ.toFixed(2), padL - 6, padT + plotH - 2);
    ctx.textAlign = 'left';
    ctx.fillText('Step 0', padL, height - 6);
    ctx.textAlign = 'right';
    ctx.fillText(`Step ${frames.length - 1}`, padL + plotW, height - 6);
}

export function drawAriHistogram(canvas, stability) {
    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    if (!stability || !stability.bins) return;

    const padL = 10;
    const padR = 10;
    const padT = 14;
    const padB = 22;
    const plotW = Math.max(10, width - padL - padR);
    const plotH = Math.max(10, height - padT - padB);
    const maxCount = Math.max(1, ...stability.bins);
    const binW = plotW / stability.bins.length;

    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT + plotH);
    ctx.lineTo(padL + plotW, padT + plotH);
    ctx.stroke();

    const barColor = stability.verdict === 'high'
        ? theme.accent
        : stability.verdict === 'moderate'
            ? theme.focus
            : theme.danger;

    stability.bins.forEach((count, i) => {
        const h = (count / maxCount) * (plotH - 4);
        const x = padL + i * binW + 2;
        const y = padT + plotH - h;
        ctx.fillStyle = barColor;
        ctx.fillRect(x, y, Math.max(2, binW - 4), h);
    });

    // Mean ARI vertical marker.
    const clampedMean = Math.max(0, Math.min(1, stability.mean));
    const meanX = padL + clampedMean * plotW;
    ctx.save();
    ctx.strokeStyle = theme.text;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(meanX, padT - 4);
    ctx.lineTo(meanX, padT + plotH);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = theme.textSecondary;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText('0.0', padL, padT + plotH + 5);
    ctx.textAlign = 'center';
    ctx.fillText('0.5', padL + plotW / 2, padT + plotH + 5);
    ctx.textAlign = 'right';
    ctx.fillText('1.0', padL + plotW, padT + plotH + 5);
}

export function drawNullComparisonChart(canvas, nullResult) {
    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    if (!nullResult) return;

    const nullMean = nullResult.nullQMean !== undefined ? nullResult.nullQMean : nullResult.nullQ;
    const nullMin = nullResult.nullQMin !== undefined ? nullResult.nullQMin : nullMean;
    const nullMax = nullResult.nullQMax !== undefined ? nullResult.nullQMax : nullMean;

    const padL = 62;
    const padR = 56;
    const padT = 12;
    const padB = 12;
    const plotW = Math.max(10, width - padL - padR);
    const maxVal = Math.max(0.1, Math.abs(nullResult.realQ), Math.abs(nullMax), Math.abs(nullMean), 0.5);

    const rows = [
        { label: 'Real Q', value: nullResult.realQ, color: theme.accent, min: null, max: null },
        { label: 'Null Q', value: nullMean, color: theme.textSecondary, min: nullMin, max: nullMax }
    ];

    const rowH = (height - padT - padB) / rows.length;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    rows.forEach((row, i) => {
        const cy = padT + i * rowH + rowH / 2;
        const barH = Math.min(16, rowH * 0.55);
        const w = Math.max(2, (Math.max(0, row.value) / maxVal) * plotW);

        ctx.fillStyle = theme.textSecondary;
        ctx.textAlign = 'right';
        ctx.fillText(row.label, padL - 8, cy);

        ctx.fillStyle = row.color;
        ctx.fillRect(padL, cy - barH / 2, w, barH);

        let labelRight = padL + w;
        if (row.min !== null && row.max !== null && row.max > row.min) {
            const xMin = padL + (Math.max(0, row.min) / maxVal) * plotW;
            const xMax = padL + (Math.max(0, row.max) / maxVal) * plotW;
            const cap = barH * 0.45;
            ctx.save();
            ctx.strokeStyle = theme.text;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(xMin, cy);
            ctx.lineTo(xMax, cy);
            ctx.moveTo(xMin, cy - cap);
            ctx.lineTo(xMin, cy + cap);
            ctx.moveTo(xMax, cy - cap);
            ctx.lineTo(xMax, cy + cap);
            ctx.stroke();
            ctx.restore();
            labelRight = Math.max(labelRight, xMax);
        }

        ctx.fillStyle = theme.text;
        ctx.textAlign = 'left';
        ctx.fillText(row.value.toFixed(4), labelRight + 6, cy);
    });
}
