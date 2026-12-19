// Reusable HiDPI canvas dendrogram with a vertically aligned quality curve,
// crossing-free leaf layout, multi-component forest support, and a draggable,
// keyboard-operable cut line. Works on a normalized tree independent of method.

const DEFAULT_PALETTE_DARK = [
    '#38bdf8', '#f59e0b', '#34d399', '#f472b6',
    '#a78bfa', '#fb7185', '#2dd4bf', '#facc15',
    '#60a5fa', '#fb923c', '#c084fc', '#4ade80'
];

const DEFAULT_PALETTE_LIGHT = [
    '#0284c7', '#d97706', '#059669', '#db2777',
    '#7c3aed', '#e11d48', '#0d9488', '#ca8a04',
    '#2563eb', '#ea580c', '#9333ea', '#16a34a'
];

function defaultTheme() {
    const style = typeof getComputedStyle === 'function'
        ? getComputedStyle(document.documentElement)
        : null;
    const get = (name, fallback) => (style ? style.getPropertyValue(name).trim() : '') || fallback;
    const light = typeof document !== 'undefined'
        && document.documentElement.getAttribute('data-theme') === 'light';
    return {
        light,
        canvasBg: light ? '#ffffff' : '#111113',
        surface: get('--bg-card', light ? '#ffffff' : '#18181b'),
        text: get('--text-primary', light ? '#0f172a' : '#fafafa'),
        textSecondary: get('--text-secondary', light ? '#475569' : '#a1a1aa'),
        border: get('--border-color', light ? '#e2e8f0' : '#27272a'),
        accent: get('--accent-educational', light ? '#16a34a' : '#22c55e'),
        focus: light ? '#b45309' : '#fbbf24',
        mutedBranch: light ? 'rgba(71, 85, 105, 0.55)' : 'rgba(161, 161, 170, 0.55)'
    };
}

function defaultColorForCluster(commId, light) {
    const palette = light ? DEFAULT_PALETTE_LIGHT : DEFAULT_PALETTE_DARK;
    const idx = ((commId % palette.length) + palette.length) % palette.length;
    return palette[idx];
}

function computeMinLeafIndex(node, cache) {
    if (cache.has(node)) return cache.get(node);
    let minLeaf = Infinity;
    if (node.isLeaf) {
        minLeaf = node.leafIndex;
    } else if (Array.isArray(node.children)) {
        for (const child of node.children) {
            const cMin = computeMinLeafIndex(child, cache);
            if (cMin < minLeaf) minLeaf = cMin;
        }
    }
    cache.set(node, minLeaf);
    return minLeaf;
}

// Computes crossing-free DFS leaf order and horizontal coordinates for a normalized tree.
export function layoutDendrogramTree(tree) {
    if (!tree || !Array.isArray(tree.roots) || !Array.isArray(tree.levels)) {
        throw new Error('Normalized dendrogram requires roots[] and levels[]');
    }

    const minLeafCache = new Map();
    for (const r of tree.roots) {
        computeMinLeafIndex(r, minLeafCache);
    }

    const preserveOrder = Boolean(tree.preserveChildOrder);
    const orderedChildren = new Map();

    const sortedRoots = preserveOrder
        ? [...tree.roots]
        : [...tree.roots].sort((a, b) => minLeafCache.get(a) - minLeafCache.get(b));

    const leafOrder = [];
    const leafPosByIndex = new Int32Array(tree.leafCount).fill(-1);
    const nodeGeom = new Map();

    function assignCoords(node) {
        if (node.isLeaf) {
            const pos = leafOrder.length;
            leafOrder.push(node.leafIndex);
            if (node.leafIndex >= 0 && node.leafIndex < tree.leafCount) {
                leafPosByIndex[node.leafIndex] = pos;
            }
            const geom = {
                xIndex: pos,
                spanMin: pos,
                spanMax: pos,
                height: Number(node.height) || 0,
                minLeaf: node.leafIndex
            };
            nodeGeom.set(node, geom);
            orderedChildren.set(node, []);
            return geom;
        }

        const kids = preserveOrder
            ? [...node.children]
            : [...node.children].sort((a, b) => minLeafCache.get(a) - minLeafCache.get(b));
        orderedChildren.set(node, kids);

        let spanMin = Infinity;
        let spanMax = -Infinity;
        let firstX = 0;
        let lastX = 0;
        kids.forEach((child, idx) => {
            const cg = assignCoords(child);
            if (idx === 0) firstX = cg.xIndex;
            if (idx === kids.length - 1) lastX = cg.xIndex;
            if (cg.spanMin < spanMin) spanMin = cg.spanMin;
            if (cg.spanMax > spanMax) spanMax = cg.spanMax;
        });

        const geom = {
            xIndex: (firstX + lastX) / 2,
            spanMin,
            spanMax,
            height: Number(node.height) || 0,
            minLeaf: minLeafCache.get(node)
        };
        nodeGeom.set(node, geom);
        return geom;
    }

    for (const root of sortedRoots) {
        assignCoords(root);
    }

    return {
        tree,
        roots: sortedRoots,
        orderedChildren,
        leafOrder,
        leafPosByIndex,
        nodeGeom
    };
}

function collectLeaves(node, out) {
    if (node.isLeaf) {
        out.push(node.leafIndex);
        return;
    }
    for (const child of node.children) {
        collectLeaves(child, out);
    }
}

// Evaluates the partition obtained by cutting the normalized tree at levelIndex.
// Community IDs are canonicalized by each cluster's minimum leaf index (0 .. k-1).
export function cutDendrogramAtLevel(layout, levelIndex) {
    const { tree, roots, orderedChildren } = layout;
    const levels = tree.levels;
    if (!levels.length) {
        return {
            levelIndex: 0,
            bestLevelIndex: 0,
            cutHeight: 0,
            k: 0,
            modularity: 0,
            membership: new Uint32Array(tree.leafCount),
            activeSubtrees: [],
            level: null
        };
    }

    const clamped = Math.max(0, Math.min(levels.length - 1, Math.round(levelIndex)));
    const level = levels[clamped];
    const cutHeight = Number(level.cutHeight);

    const isSplitAboveCut = (node) => {
        if (node.isLeaf) return false;
        if (node.height > cutHeight) return true;
        if (node.height === cutHeight && node.levelIndex !== null && node.levelIndex !== undefined) {
            return node.levelIndex <= clamped;
        }
        return false;
    };

    const rawClusters = [];
    function traverse(node) {
        if (isSplitAboveCut(node)) {
            const kids = orderedChildren.get(node) || node.children;
            for (const child of kids) {
                traverse(child);
            }
        } else {
            const leafIndices = [];
            collectLeaves(node, leafIndices);
            let minLeaf = Infinity;
            for (const idx of leafIndices) {
                if (idx < minLeaf) minLeaf = idx;
            }
            rawClusters.push({ root: node, leafIndices, minLeaf });
        }
    }

    for (const root of roots) {
        traverse(root);
    }

    // Assign canonical community IDs in ascending order of minimum leaf index.
    const sorted = [...rawClusters].sort((a, b) => a.minLeaf - b.minLeaf);
    const membership = new Uint32Array(tree.leafCount);
    const activeSubtrees = [];
    const commBySubtreeRoot = new Map();

    sorted.forEach((cluster, commId) => {
        for (const leafIdx of cluster.leafIndices) {
            membership[leafIdx] = commId;
        }
        commBySubtreeRoot.set(cluster.root, commId);
        activeSubtrees.push({
            commId,
            root: cluster.root,
            leafIndices: cluster.leafIndices
        });
    });

    return {
        levelIndex: clamped,
        bestLevelIndex: Math.max(0, Math.min(levels.length - 1, tree.bestLevelIndex ?? 0)),
        cutHeight,
        k: activeSubtrees.length,
        modularity: Number(level.modularity) || 0,
        membership,
        activeSubtrees,
        commBySubtreeRoot,
        level
    };
}

function prepareHiDpiCanvas(canvas) {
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

function buildNiceTicks(minVal, maxVal, targetCount = 5) {
    const span = maxVal - minVal;
    if (span <= 0) return [minVal];
    const roughStep = span / Math.max(1, targetCount);
    const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
    const norm = roughStep / mag;
    const step = (norm <= 1.5 ? 1 : norm <= 3.5 ? 2 : norm <= 7.5 ? 5 : 10) * mag;
    const ticks = [];
    const first = Math.ceil(minVal / step) * step;
    for (let v = first; v <= maxVal + step * 1e-6; v += step) {
        ticks.push(Math.round(v * 1e9) / 1e9);
    }
    return ticks;
}

// Creates an interactive dendrogram + side-by-side quality curve controller on a canvas.
export function createDendrogramController(options) {
    const {
        canvas,
        onCutChange = null,
        onHover = null,
        colorForCluster = null,
        getTheme = null
    } = options;

    if (!canvas) {
        throw new Error('createDendrogramController requires a canvas element');
    }

    let layout = null;
    let currentCut = null;
    let dragging = false;
    let hoverLeaf = -1;
    let lastMetrics = null;

    // Make canvas focusable and announce slider semantics to assistive tech.
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'slider');
    canvas.setAttribute('aria-orientation', 'vertical');
    if (!canvas.getAttribute('aria-label')) {
        canvas.setAttribute('aria-label', 'Dendrogram cut level');
    }

    function updateAria() {
        if (!layout || !currentCut) return;
        const maxIdx = Math.max(0, layout.tree.levels.length - 1);
        canvas.setAttribute('aria-valuemin', '0');
        canvas.setAttribute('aria-valuemax', String(maxIdx));
        canvas.setAttribute('aria-valuenow', String(currentCut.levelIndex));
        const metricName = layout.tree.metricLabel || 'Q';
        const isBest = currentCut.levelIndex === currentCut.bestLevelIndex;
        const suffix = isBest ? ' (best cut)' : '';
        canvas.setAttribute(
            'aria-valuetext',
            `k = ${currentCut.k} communities, ${metricName} = ${currentCut.modularity.toFixed(4)}${suffix}`
        );
    }

    function computePlotMetrics(width, height) {
        const tree = layout.tree;
        const leafCount = Math.max(1, tree.leafCount);
        const showQPanel = width >= 360;
        const padL = 52;
        const padR = 14;
        const padT = 26;
        const showLeafLabels = leafCount <= 52 && ((showQPanel ? width * 0.68 : width - padL - padR) / leafCount) >= 10.5;
        const padB = showLeafLabels ? 30 : 18;
        const gap = showQPanel ? 22 : 0;

        const totalPlotW = Math.max(40, width - padL - padR);
        const qPanelW = showQPanel ? Math.max(108, Math.min(185, Math.round(totalPlotW * 0.27))) : 0;
        const treeW = Math.max(40, totalPlotW - qPanelW - gap);
        const plotH = Math.max(40, height - padT - padB);

        const yMin = Number(tree.heightAxis?.min) || 0;
        let yMax = Number(tree.heightAxis?.max);
        if (!Number.isFinite(yMax) || yMax <= yMin) {
            yMax = Math.max(1, ...tree.levels.map((l) => Number(l.cutHeight) || 0));
        }
        // Leave headroom above the highest cut level so the top cut line is easy to grab.
        const maxCut = Math.max(...tree.levels.map((l) => Number(l.cutHeight) || 0), yMax);
        const topHeight = Math.max(yMax, maxCut);

        const xForLeafPos = (pos) => {
            if (leafCount === 1) return padL + treeW / 2;
            const inset = Math.min(14, treeW / (leafCount * 2));
            const usable = Math.max(1, treeW - inset * 2);
            return padL + inset + (pos / (leafCount - 1)) * usable;
        };

        const yForHeight = (h) => {
            const frac = topHeight > yMin ? (h - yMin) / (topHeight - yMin) : 0;
            return padT + plotH - frac * plotH;
        };

        const heightForY = (py) => {
            const frac = Math.max(0, Math.min(1, (padT + plotH - py) / Math.max(1, plotH)));
            return yMin + frac * (topHeight - yMin);
        };

        return {
            width,
            height,
            padL,
            padR,
            padT,
            padB,
            gap,
            treeX: padL,
            treeW,
            qX: padL + treeW + gap,
            qW: qPanelW,
            showQPanel,
            showLeafLabels,
            plotH,
            yMin,
            topHeight,
            xForLeafPos,
            yForHeight,
            heightForY
        };
    }

    function draw() {
        const { ctx, width, height } = prepareHiDpiCanvas(canvas);
        const theme = getTheme ? getTheme() : defaultTheme();

        ctx.fillStyle = theme.canvasBg;
        ctx.fillRect(0, 0, width, height);

        if (!layout || !currentCut) return;

        const m = computePlotMetrics(width, height);
        lastMetrics = m;
        const { tree, roots, orderedChildren, leafOrder, nodeGeom } = layout;
        const clusterColor = (commId) => (
            colorForCluster ? colorForCluster(commId, theme.light) : defaultColorForCluster(commId, theme.light)
        );

        // 1. Axis frame, title, and vertical axis ticks.
        ctx.strokeStyle = theme.border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(m.treeX, m.padT);
        ctx.lineTo(m.treeX, m.padT + m.plotH);
        ctx.lineTo(m.treeX + m.treeW, m.padT + m.plotH);
        ctx.stroke();

        const axisLabel = tree.heightAxis?.label || 'Height';
        const formatTick = typeof tree.heightAxis?.formatTick === 'function'
            ? tree.heightAxis.formatTick
            : (v) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

        ctx.fillStyle = theme.textSecondary;
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(axisLabel, m.treeX, 6);

        const ticks = Array.isArray(tree.heightAxis?.ticks) && tree.heightAxis.ticks.length
            ? tree.heightAxis.ticks
            : buildNiceTicks(m.yMin, m.topHeight, 4).map((v) => ({ value: v, label: formatTick(v) }));
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (const tick of ticks) {
            const t = typeof tick === 'object' ? tick.value : tick;
            const label = typeof tick === 'object' ? tick.label : formatTick(tick);
            const py = m.yForHeight(t);
            if (py < m.padT - 2 || py > m.padT + m.plotH + 2) continue;
            ctx.strokeStyle = theme.border;
            ctx.beginPath();
            ctx.moveTo(m.treeX - 4, py);
            ctx.lineTo(m.treeX, py);
            ctx.stroke();

            ctx.fillStyle = theme.textSecondary;
            ctx.fillText(label, m.treeX - 7, py);
        }

        // 2. Draw tree branches (neutral above cut line, cluster-colored below).
        const yCut = m.yForHeight(currentCut.cutHeight);
        const commBySubtreeRoot = currentCut.commBySubtreeRoot;

        function strokeVertical(x, yTopSeg, yBotSeg, colorAbove, colorBelow) {
            // Canvas y increases downward: yTopSeg <= yBotSeg.
            if (colorAbove === colorBelow || yBotSeg <= yCut || yTopSeg >= yCut) {
                ctx.strokeStyle = yTopSeg >= yCut ? colorBelow : colorAbove;
                ctx.lineWidth = yTopSeg >= yCut ? 1.8 : 1.3;
                ctx.beginPath();
                ctx.moveTo(x, yTopSeg);
                ctx.lineTo(x, yBotSeg);
                ctx.stroke();
                return;
            }
            // Segment crosses yCut: split into upper neutral half and lower colored half.
            ctx.strokeStyle = colorAbove;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(x, yTopSeg);
            ctx.lineTo(x, yCut);
            ctx.stroke();

            ctx.strokeStyle = colorBelow;
            ctx.lineWidth = 1.9;
            ctx.beginPath();
            ctx.moveTo(x, yCut);
            ctx.lineTo(x, yBotSeg);
            ctx.stroke();
        }

        function drawSubtree(node, inheritedCommId) {
            const myCommId = commBySubtreeRoot.has(node)
                ? commBySubtreeRoot.get(node)
                : inheritedCommId;
            const g = nodeGeom.get(node);
            const nx = m.xForLeafPos(g.xIndex);
            const ny = m.yForHeight(g.height);

            if (node.isLeaf) return { x: nx, y: ny };

            const kids = orderedChildren.get(node) || node.children;
            const isBelowCut = myCommId !== null && myCommId !== undefined;
            const branchColor = isBelowCut ? clusterColor(myCommId) : theme.mutedBranch;

            const childCoords = kids.map((child) => {
                const cg = nodeGeom.get(child);
                const cx = m.xForLeafPos(cg.xIndex);
                const cy = m.yForHeight(cg.height);
                const childComm = commBySubtreeRoot.has(child)
                    ? commBySubtreeRoot.get(child)
                    : myCommId;
                const lowerColor = childComm !== null && childComm !== undefined
                    ? clusterColor(childComm)
                    : theme.mutedBranch;
                strokeVertical(cx, ny, cy, branchColor, lowerColor);
                drawSubtree(child, childComm);
                return { x: cx, y: cy };
            });

            if (childCoords.length >= 2) {
                ctx.strokeStyle = branchColor;
                ctx.lineWidth = isBelowCut ? 1.8 : 1.3;
                ctx.beginPath();
                ctx.moveTo(childCoords[0].x, ny);
                ctx.lineTo(childCoords[childCoords.length - 1].x, ny);
                ctx.stroke();
            }

            return { x: nx, y: ny };
        }

        // Extend each top-level root stem up to the top of the plot so multi-component
        // forests clearly show roots.length trunks crossing a top cut line.
        const yCeiling = m.padT;
        for (const root of roots) {
            const rg = nodeGeom.get(root);
            const rx = m.xForLeafPos(rg.xIndex);
            const ry = m.yForHeight(rg.height);
            const rootComm = commBySubtreeRoot.has(root) ? commBySubtreeRoot.get(root) : null;
            const lowerColor = rootComm !== null ? clusterColor(rootComm) : theme.mutedBranch;
            strokeVertical(rx, yCeiling, ry, theme.mutedBranch, lowerColor);
            drawSubtree(root, rootComm);
        }

        // 3. Draw leaf ticks and optional labels along the bottom axis.
        const leafBaseY = m.padT + m.plotH;
        const labels = tree.leafLabels || [];
        ctx.font = '9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';

        for (let pos = 0; pos < leafOrder.length; pos++) {
            const leafIdx = leafOrder[pos];
            const lx = m.xForLeafPos(pos);
            const comm = currentCut.membership[leafIdx];
            const isHovered = leafIdx === hoverLeaf;
            ctx.fillStyle = clusterColor(comm);
            ctx.beginPath();
            ctx.arc(lx, leafBaseY, isHovered ? 3.5 : 2.1, 0, Math.PI * 2);
            ctx.fill();

            if (m.showLeafLabels) {
                const raw = labels[leafIdx] !== undefined ? String(labels[leafIdx]) : String(leafIdx);
                const shortLabel = raw.length > 3 ? raw.slice(0, 3) : raw;
                ctx.fillStyle = isHovered ? theme.text : theme.textSecondary;
                ctx.fillText(shortLabel, lx, leafBaseY + 6);
            }
        }

        // 4. Right-hand vertically aligned quality (Q) curve.
        const bestLevel = tree.levels[currentCut.bestLevelIndex];
        const yBest = bestLevel ? m.yForHeight(bestLevel.cutHeight) : null;

        if (m.showQPanel) {
            const levels = tree.levels;
            const qs = levels.map((l) => Number(l.modularity) || 0);
            let minQ = Math.min(0, ...qs);
            let maxQ = Math.max(0.1, ...qs);
            if (maxQ - minQ < 0.08) {
                maxQ += 0.04;
                minQ -= 0.04;
            }
            const xForQ = (q) => m.qX + ((q - minQ) / (maxQ - minQ)) * m.qW;

            // Panel title and frame.
            ctx.fillStyle = theme.textSecondary;
            ctx.font = '10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(tree.metricLabel || 'Modularity Q', m.qX, 6);

            ctx.strokeStyle = theme.border;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(m.qX, m.padT);
            ctx.lineTo(m.qX, m.padT + m.plotH);
            ctx.lineTo(m.qX + m.qW, m.padT + m.plotH);
            ctx.stroke();

            // Q = 0 vertical reference line.
            if (minQ < 0 && maxQ > 0) {
                const xZero = xForQ(0);
                ctx.save();
                ctx.strokeStyle = theme.border;
                ctx.setLineDash([2, 2]);
                ctx.beginPath();
                ctx.moveTo(xZero, m.padT);
                ctx.lineTo(xZero, m.padT + m.plotH);
                ctx.stroke();
                ctx.restore();
            }

            // Curve polyline across all cut levels.
            ctx.strokeStyle = theme.accent;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            levels.forEach((lvl, idx) => {
                const px = xForQ(qs[idx]);
                const py = m.yForHeight(lvl.cutHeight);
                if (idx === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            });
            ctx.stroke();

            // X-axis endpoints (minQ and maxQ).
            ctx.fillStyle = theme.textSecondary;
            ctx.font = '9.5px "JetBrains Mono", monospace';
            ctx.textBaseline = 'top';
            ctx.textAlign = 'left';
            ctx.fillText(minQ.toFixed(2), m.qX, m.padT + m.plotH + 5);
            ctx.textAlign = 'right';
            ctx.fillText(maxQ.toFixed(2), m.qX + m.qW, m.padT + m.plotH + 5);

            // Best-Q marker dot on the curve.
            if (bestLevel && yBest !== null) {
                const bx = xForQ(Number(bestLevel.modularity) || 0);
                ctx.beginPath();
                ctx.arc(bx, yBest, 3.8, 0, Math.PI * 2);
                ctx.fillStyle = theme.accent;
                ctx.fill();
            }

            // Active cut dot on the curve.
            const ax = xForQ(currentCut.modularity);
            ctx.beginPath();
            ctx.arc(ax, yCut, 4.8, 0, Math.PI * 2);
            ctx.fillStyle = theme.focus;
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = theme.canvasBg;
            ctx.stroke();
        }

        // 5. Persistent best-Q reference line across both panels.
        const lineRightX = m.showQPanel ? m.qX + m.qW : m.treeX + m.treeW;
        if (bestLevel && yBest !== null) {
            ctx.save();
            ctx.strokeStyle = theme.accent;
            ctx.lineWidth = 1.4;
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(m.treeX, yBest);
            ctx.lineTo(lineRightX, yBest);
            ctx.stroke();
            ctx.restore();

            // Compact best-Q badge anchored at left of dendrogram when separated from active line.
            const bestText = `Best Q (k=${bestLevel.k})`;
            ctx.font = '600 9.5px "JetBrains Mono", monospace';
            const tw = ctx.measureText(bestText).width + 10;
            const bh = 16;
            const by = Math.max(m.padT + 1, Math.min(m.padT + m.plotH - bh - 1, yBest - bh - 3));
            ctx.fillStyle = theme.surface;
            ctx.strokeStyle = theme.accent;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(m.treeX + 4, by, tw, bh, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = theme.accent;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(bestText, m.treeX + 9, by + bh / 2 + 0.5);
        }

        // 6. Active draggable cut line and handle pill.
        ctx.save();
        ctx.strokeStyle = theme.focus;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(m.treeX, yCut);
        ctx.lineTo(lineRightX, yCut);
        ctx.stroke();
        ctx.restore();

        const pillText = `k=${currentCut.k}  Q=${currentCut.modularity.toFixed(3)}`;
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const pillW = ctx.measureText(pillText).width + 14;
        const pillH = 18;
        const pillX = Math.max(m.treeX + 4, m.treeX + m.treeW - pillW - 4);
        const pillY = Math.max(m.padT + 1, Math.min(m.padT + m.plotH - pillH - 1, yCut - pillH / 2));

        ctx.fillStyle = theme.focus;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, 9);
        ctx.fill();

        ctx.fillStyle = theme.light ? '#ffffff' : '#0f172a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    }

    function nearestLevelForClientY(clientY) {
        if (!layout || !lastMetrics) return 0;
        const rect = canvas.getBoundingClientRect();
        const py = clientY - rect.top;
        const targetH = lastMetrics.heightForY(py);
        const levels = layout.tree.levels;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < levels.length; i++) {
            const d = Math.abs(levels[i].cutHeight - targetH);
            if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
            }
        }
        return bestIdx;
    }

    function leafAtPointer(clientX, clientY) {
        if (!layout || !lastMetrics) return -1;
        const rect = canvas.getBoundingClientRect();
        const px = clientX - rect.left;
        const py = clientY - rect.top;
        const m = lastMetrics;
        if (px < m.treeX - 8 || px > m.treeX + m.treeW + 8 || py < m.padT || py > m.height) {
            return -1;
        }
        let closestLeaf = -1;
        let closestDist = 14;
        for (let pos = 0; pos < layout.leafOrder.length; pos++) {
            const lx = m.xForLeafPos(pos);
            const d = Math.abs(px - lx);
            if (d < closestDist) {
                closestDist = d;
                closestLeaf = layout.leafOrder[pos];
            }
        }
        return closestLeaf;
    }

    function applyCutLevel(levelIndex, emit = true) {
        if (!layout) return null;
        const next = cutDendrogramAtLevel(layout, levelIndex);
        const changed = !currentCut || currentCut.levelIndex !== next.levelIndex;
        currentCut = next;
        updateAria();
        draw();
        if (emit && changed && typeof onCutChange === 'function') {
            onCutChange(currentCut);
        }
        return currentCut;
    }

    function onPointerDown(e) {
        if (!layout || !lastMetrics) return;
        const rect = canvas.getBoundingClientRect();
        const py = e.clientY - rect.top;
        if (py < lastMetrics.padT - 12 || py > lastMetrics.padT + lastMetrics.plotH + 12) return;
        dragging = true;
        canvas.focus({ preventScroll: true });
        if (typeof canvas.setPointerCapture === 'function') {
            try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        }
        const idx = nearestLevelForClientY(e.clientY);
        applyCutLevel(idx, true);
    }

    function onPointerMove(e) {
        if (!layout || !lastMetrics) return;
        if (dragging) {
            const idx = nearestLevelForClientY(e.clientY);
            applyCutLevel(idx, true);
            return;
        }
        const leaf = leafAtPointer(e.clientX, e.clientY);
        if (leaf !== hoverLeaf) {
            hoverLeaf = leaf;
            draw();
            if (typeof onHover === 'function') {
                if (leaf >= 0) {
                    const labels = layout.tree.leafLabels || [];
                    onHover({
                        leafIndex: leaf,
                        label: labels[leaf] !== undefined ? String(labels[leaf]) : String(leaf),
                        community: currentCut ? currentCut.membership[leaf] : 0
                    });
                } else {
                    onHover(null);
                }
            }
        }
    }

    function endDrag() {
        dragging = false;
    }

    function onPointerLeave() {
        if (!dragging && hoverLeaf !== -1) {
            hoverLeaf = -1;
            draw();
            if (typeof onHover === 'function') onHover(null);
        }
    }

    function onKeyDown(e) {
        if (!layout || !currentCut) return;
        const maxIdx = layout.tree.levels.length - 1;
        let next = null;

        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
            next = Math.min(maxIdx, currentCut.levelIndex + 1);
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
            next = Math.max(0, currentCut.levelIndex - 1);
        } else if (e.key === 'PageDown') {
            next = Math.min(maxIdx, currentCut.levelIndex + 5);
        } else if (e.key === 'PageUp') {
            next = Math.max(0, currentCut.levelIndex - 5);
        } else if (e.key === 'Home') {
            next = 0;
        } else if (e.key === 'End') {
            next = maxIdx;
        } else if (e.key === 'Enter' || e.key === 'b' || e.key === 'B') {
            next = currentCut.bestLevelIndex;
        }

        if (next !== null) {
            e.preventDefault();
            applyCutLevel(next, true);
        }
    }

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('keydown', onKeyDown);

    return {
        setTree(tree, opts = {}) {
            if (!tree) {
                layout = null;
                currentCut = null;
                hoverLeaf = -1;
                draw();
                return null;
            }
            layout = layoutDendrogramTree(tree);
            hoverLeaf = -1;
            const startIdx = opts.levelIndex !== undefined
                ? opts.levelIndex
                : (tree.bestLevelIndex ?? 0);
            currentCut = cutDendrogramAtLevel(layout, startIdx);
            updateAria();
            draw();
            if (opts.emit && typeof onCutChange === 'function') {
                onCutChange(currentCut);
            }
            return currentCut;
        },

        setCutLevel(levelIndex, opts = {}) {
            const emit = opts.emit !== false;
            return applyCutLevel(levelIndex, emit);
        },

        resetToBest(opts = {}) {
            if (!layout) return null;
            const emit = opts.emit !== false;
            return applyCutLevel(layout.tree.bestLevelIndex ?? 0, emit);
        },

        getCutState() {
            if (!layout || !currentCut) return null;
            return {
                levelIndex: currentCut.levelIndex,
                bestLevelIndex: currentCut.bestLevelIndex,
                levelCount: layout.tree.levels.length,
                cutHeight: currentCut.cutHeight,
                k: currentCut.k,
                modularity: currentCut.modularity,
                membership: Array.from(currentCut.membership),
                leafOrder: [...layout.leafOrder],
                level: currentCut.level
            };
        },

        getLayout() {
            return layout;
        },

        redraw() {
            draw();
        },

        destroy() {
            canvas.removeEventListener('pointerdown', onPointerDown);
            canvas.removeEventListener('pointermove', onPointerMove);
            canvas.removeEventListener('pointerup', endDrag);
            canvas.removeEventListener('pointercancel', endDrag);
            canvas.removeEventListener('pointerleave', onPointerLeave);
            canvas.removeEventListener('keydown', onKeyDown);
        }
    };
}
