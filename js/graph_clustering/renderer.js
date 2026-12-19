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

export function drawGraphCanvas(canvas, options) {
    const {
        graph,
        membership,
        focusNodes = [],
        focusEdges = [],
        removedEdges = [],
        disconnectedCommunities = new Set(),
        hoverNode = -1,
        showLabels = true
    } = options;

    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    if (!graph || !graph.n) return;

    const pad = Math.max(24, Math.min(40, Math.min(width, height) * 0.08));
    const coords = graph.positions.map((p) => worldToScreen(p, width, height, pad));
    const focusNodeSet = new Set(focusNodes || []);
    const focusEdgeSet = buildFocusEdgeSet(focusEdges);
    const removedEdgeSet = buildFocusEdgeSet(removedEdges);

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

    // 4. Nodes, focus rings, disconnected-community markers, and labels.
    const drawTextLabels = showLabels && graph.n <= 60;
    ctx.font = `${Math.max(9, Math.round(baseRadius * 0.88))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < graph.n; i++) {
        const { x, y } = coords[i];
        const comm = membership ? membership[i] : 0;
        const fill = getCommunityColor(comm, theme.light);
        const isFocus = focusNodeSet.has(i);
        const isHover = i === hoverNode;
        const isDisconnected = disconnectedCommunities.has(comm);
        const r = isFocus ? baseRadius * 1.18 : isHover ? baseRadius * 1.12 : baseRadius;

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

        if (isFocus) {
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
        ctx.strokeStyle = isFocus ? theme.focus : theme.canvasBg;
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
