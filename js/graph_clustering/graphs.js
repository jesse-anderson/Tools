// Built-in sample graphs, edge-list parser, and deterministic 2D layouts.
// All graphs return { id, name, n, edges (Uint32Array), labels, description,
// recommended: { algorithm, resolution, seed }, planted (optional), positions }.

// Zachary's Karate Club (1977): 34 members (0-indexed), 78 undirected edges.
const KARATE_EDGE_PAIRS = [
    [1, 0], [2, 0], [2, 1], [3, 0], [3, 1], [3, 2], [4, 0], [5, 0], [6, 0],
    [6, 4], [6, 5], [7, 0], [7, 1], [7, 2], [7, 3], [8, 0], [8, 2], [9, 2],
    [10, 0], [10, 4], [10, 5], [11, 0], [12, 0], [12, 3], [13, 0], [13, 1],
    [13, 2], [13, 3], [16, 5], [16, 6], [17, 0], [17, 1], [19, 0], [19, 1],
    [21, 0], [21, 1], [25, 23], [25, 24], [27, 2], [27, 23], [27, 24],
    [28, 2], [29, 23], [29, 26], [30, 1], [30, 8], [31, 0], [31, 24],
    [31, 25], [31, 28], [32, 2], [32, 8], [32, 14], [32, 15], [32, 18],
    [32, 20], [32, 22], [32, 23], [32, 29], [32, 30], [32, 31], [33, 8],
    [33, 9], [33, 13], [33, 14], [33, 15], [33, 18], [33, 19], [33, 20],
    [33, 22], [33, 23], [33, 26], [33, 27], [33, 28], [33, 29], [33, 30],
    [33, 31], [33, 32]
];

// Published club split from Zachary (1977): 0 = Mr. Hi, 1 = Officer.
// Member 9 (0-indexed node 8) joined Mr. Hi despite weak officer support (Q = 0.358235).
export const KARATE_PUBLISHED_SPLIT = new Uint32Array([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0,
    0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1
]);

// Mulberry32 PRNG for deterministic layouts and planted-partition generation.
function createRng(seed) {
    let state = (seed >>> 0) || 1;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Fruchterman-Reingold force-directed layout normalized into [-1, 1]^2.
export function computeForceLayout(n, edges, seed = 42, initialPositions = null) {
    const pos = new Array(n);
    const rng = createRng(seed);

    if (initialPositions && initialPositions.length === n) {
        for (let i = 0; i < n; i++) {
            pos[i] = { x: initialPositions[i].x, y: initialPositions[i].y };
        }
    } else {
        for (let i = 0; i < n; i++) {
            const angle = (2 * Math.PI * i) / Math.max(1, n);
            const r = 0.72 + 0.12 * (rng() - 0.5);
            pos[i] = { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
        }
    }

    if (n <= 1) {
        return n === 1 ? [{ x: 0, y: 0 }] : [];
    }

    const area = 4.0;
    const k = Math.sqrt(area / n);
    const k2 = k * k;
    const iterations = n <= 80 ? 180 : n <= 200 ? 110 : 60;
    const dx = new Float64Array(n);
    const dy = new Float64Array(n);
    const m = edges.length / 2;

    for (let iter = 0; iter < iterations; iter++) {
        dx.fill(0);
        dy.fill(0);
        const temp = 0.25 * (1 - iter / iterations) + 0.005;

        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
                let rx = pos[i].x - pos[j].x;
                let ry = pos[i].y - pos[j].y;
                let dist2 = rx * rx + ry * ry;
                if (dist2 < 1e-6) {
                    rx = (rng() - 0.5) * 0.01;
                    ry = (rng() - 0.5) * 0.01;
                    dist2 = rx * rx + ry * ry;
                }
                const dist = Math.sqrt(dist2);
                const rep = k2 / dist;
                const fx = (rx / dist) * rep;
                const fy = (ry / dist) * rep;
                dx[i] += fx;
                dy[i] += fy;
                dx[j] -= fx;
                dy[j] -= fy;
            }
        }

        for (let e = 0; e < m; e++) {
            const u = edges[e * 2];
            const v = edges[e * 2 + 1];
            const rx = pos[u].x - pos[v].x;
            const ry = pos[u].y - pos[v].y;
            const dist = Math.sqrt(rx * rx + ry * ry) || 1e-4;
            const att = (dist * dist) / k;
            const fx = (rx / dist) * att;
            const fy = (ry / dist) * att;
            dx[u] -= fx;
            dy[u] -= fy;
            dx[v] += fx;
            dy[v] += fy;
        }

        // Mild central gravity keeps disconnected components inside the frame.
        for (let i = 0; i < n; i++) {
            dx[i] -= pos[i].x * 0.08;
            dy[i] -= pos[i].y * 0.08;
            const disp = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]);
            if (disp > 0) {
                const step = Math.min(disp, temp);
                pos[i].x += (dx[i] / disp) * step;
                pos[i].y += (dy[i] / disp) * step;
            }
        }
    }

    return normalizePositions(pos);
}

function normalizePositions(pos) {
    if (!pos.length) return pos;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pos) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const span = Math.max(maxX - minX, maxY - minY, 1e-4);
    const scale = 1.72 / span;
    return pos.map((p) => ({
        x: (p.x - cx) * scale,
        y: (p.y - cy) * scale
    }));
}

export function buildKarateGraph() {
    const n = 34;
    const edges = new Uint32Array(KARATE_EDGE_PAIRS.flat());
    const labels = Array.from({ length: n }, (_, i) => String(i + 1));

    // Seed positions with Mr. Hi on the left and Officer on the right so the layout is readable.
    const initial = Array.from({ length: n }, (_, i) => {
        const side = KARATE_PUBLISHED_SPLIT[i] === 0 ? -0.6 : 0.6;
        const angle = (2 * Math.PI * i) / n;
        return {
            x: side + 0.35 * Math.cos(angle),
            y: 0.55 * Math.sin(angle)
        };
    });

    return {
        id: 'karate',
        name: 'Zachary Karate Club',
        n,
        edges,
        labels,
        planted: KARATE_PUBLISHED_SPLIT,
        plantedLabel: 'Published club split (1977)',
        description: '34 members, 78 edges. Classic benchmark from Wayne Zachary (1977) with a known two-faction split (Q = 0.3582 at resolution 1.0).',
        recommended: { algorithm: 'leiden', resolution: 1.0, seed: 1 },
        positions: computeForceLayout(n, edges, 1977, initial)
    };
}

export function buildRingOfCliquesGraph() {
    // Classic Fortunato and Barthelemy (2007) resolution-limit graph: 30 K5 cliques
    // joined in a ring by single bridges (150 nodes, 330 edges, merge threshold 660/484).
    const numCliques = 30;
    const cliqueSize = 5;
    const n = numCliques * cliqueSize;
    const edgeList = [];
    const planted = new Uint32Array(n);
    const positions = new Array(n);

    const ringRadius = 0.85;
    const cliqueRadius = 0.055;
    // Place node 0 facing the previous clique and node 1 facing the next so bridges do not cross cliques.
    const localOffsets = [
        (-2 * Math.PI) / 5,
        (2 * Math.PI) / 5,
        0,
        (4 * Math.PI) / 5,
        (-4 * Math.PI) / 5
    ];

    for (let c = 0; c < numCliques; c++) {
        const base = c * cliqueSize;
        const ringAngle = (2 * Math.PI * c) / numCliques - Math.PI / 2;
        const cx = Math.cos(ringAngle) * ringRadius;
        const cy = Math.sin(ringAngle) * ringRadius;

        for (let i = 0; i < cliqueSize; i++) {
            const node = base + i;
            planted[node] = c;
            const localAngle = ringAngle + localOffsets[i];
            positions[node] = {
                x: cx + Math.cos(localAngle) * cliqueRadius,
                y: cy + Math.sin(localAngle) * cliqueRadius
            };
            for (let j = i + 1; j < cliqueSize; j++) {
                edgeList.push(base + i, base + j);
            }
        }
        // Single bridge edge to the next clique using distinct endpoints so each clique has degree sum 22.
        edgeList.push(base + 1, ((c + 1) % numCliques) * cliqueSize);
    }

    return {
        id: 'ring_cliques',
        name: 'Ring of 30 Cliques (Resolution Limit)',
        n,
        edges: new Uint32Array(edgeList),
        labels: Array.from({ length: n }, (_, i) => String(i)),
        planted,
        plantedLabel: '30 planted K5 cliques',
        description: '150 nodes, 330 edges: thirty K5 cliques joined in a ring by single bridges (Fortunato and Barthelemy 2007). At gamma = 1.0, both Louvain and Leiden merge adjacent cliques; raising gamma above 1.36 (660/484) resolves all 30 cliques.',
        recommended: { algorithm: 'leiden', resolution: 1.0, seed: 1 },
        positions: normalizePositions(positions)
    };
}

export function buildBadlyConnectedGraph() {
    // Three K12 cliques (0..11, 12..23, 24..35), node 36 with 10 edges into clique 0
    // and one edge each to nodes 37 and 38, where 37 joins clique 1 and 38 joins clique 2.
    const n = 39;
    const edgeList = [];
    const planted = new Uint32Array(n);
    const positions = new Array(n);

    const centers = [
        { x: 0.0, y: -0.62 },
        { x: -0.66, y: 0.46 },
        { x: 0.66, y: 0.46 }
    ];
    const rClique = 0.27;

    for (let c = 0; c < 3; c++) {
        const base = c * 12;
        for (let i = 0; i < 12; i++) {
            const node = base + i;
            planted[node] = c;
            const angle = (2 * Math.PI * i) / 12 + (c === 0 ? Math.PI / 2 : 0);
            positions[node] = {
                x: centers[c].x + Math.cos(angle) * rClique,
                y: centers[c].y + Math.sin(angle) * rClique
            };
            for (let j = i + 1; j < 12; j++) {
                edgeList.push(base + i, base + j);
            }
        }
    }

    // Node 36 bridges clique 0 (10 edges into nodes 0..9) to bridge leaves 37 and 38.
    for (let i = 0; i < 10; i++) {
        edgeList.push(36, i);
    }
    edgeList.push(36, 37);
    edgeList.push(36, 38);
    edgeList.push(37, 12);
    edgeList.push(38, 24);

    planted[36] = 0;
    planted[37] = 1;
    planted[38] = 2;

    positions[36] = { x: 0.0, y: -0.06 };
    positions[37] = { x: -0.26, y: 0.16 };
    positions[38] = { x: 0.26, y: 0.16 };

    return {
        id: 'badly_connected',
        name: 'Badly-Connected Bridge Demo',
        n,
        edges: new Uint32Array(edgeList),
        labels: Array.from({ length: n }, (_, i) => String(i)),
        planted,
        plantedLabel: '3 K12 cliques + bridge nodes',
        description: '39 nodes, 212 edges: three K12 cliques linked via hub 36 and bridge nodes 37 and 38. At resolution 2.0 (seed 2), Louvain returns a disconnected community while Leiden stays connected.',
        recommended: { algorithm: 'louvain', resolution: 2.0, seed: 2 },
        positions: normalizePositions(positions)
    };
}

export function buildPlantedPartitionGraph(mixing = 0.15, graphSeed = 7) {
    const clampedMix = Math.max(0, Math.min(0.75, Number(mixing) || 0));
    const numGroups = 4;
    const groupSize = 10;
    const n = numGroups * groupSize;
    const planted = new Uint32Array(n);
    const rng = createRng((graphSeed >>> 0) * 2654435761 + Math.round(clampedMix * 10000));

    // Keep expected degree near 7 across the mixing range so total edge count stays comparable.
    const targetDegree = 7.0;
    const pIn = Math.min(0.95, Math.max(0.02, ((1 - clampedMix) * targetDegree) / (groupSize - 1)));
    const pOut = Math.min(0.85, Math.max(0.0, (clampedMix * targetDegree) / (n - groupSize)));

    const edgeList = [];
    for (let i = 0; i < n; i++) {
        planted[i] = Math.floor(i / groupSize);
    }

    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            const p = planted[i] === planted[j] ? pIn : pOut;
            if (rng() < p) {
                edgeList.push(i, j);
            }
        }
    }

    // Arrange planted groups in four quadrants so community structure vs mixing is legible.
    const quadCenters = [
        { x: -0.52, y: -0.52 },
        { x: 0.52, y: -0.52 },
        { x: 0.52, y: 0.52 },
        { x: -0.52, y: 0.52 }
    ];
    const initial = new Array(n);
    for (let i = 0; i < n; i++) {
        const g = planted[i];
        const idx = i % groupSize;
        const a = (2 * Math.PI * idx) / groupSize;
        initial[i] = {
            x: quadCenters[g].x + Math.cos(a) * 0.24,
            y: quadCenters[g].y + Math.sin(a) * 0.24
        };
    }

    const edges = new Uint32Array(edgeList);
    return {
        id: 'planted',
        name: 'Planted Partition (Mixing Slider)',
        n,
        edges,
        labels: Array.from({ length: n }, (_, i) => String(i)),
        planted,
        plantedLabel: '4 planted groups of 10',
        mixing: clampedMix,
        graphSeed,
        description: `40 nodes, ${edges.length / 2} edges in 4 planted groups (mixing = ${clampedMix.toFixed(2)}). Dial mixing up toward 0.75 to watch structure vanish into noise.`,
        recommended: { algorithm: 'leiden', resolution: 1.0, seed: 1 },
        positions: clampedMix < 0.25 ? normalizePositions(initial) : computeForceLayout(n, edges, graphSeed + 99, initial)
    };
}

// Parse pasted edge list: one "a,b" or "a b" pair per line, node IDs or names.
export function parseEdgeList(text) {
    const rawLines = String(text || '').split(/\r?\n/);
    const nameToId = new Map();
    const labels = [];
    const seenEdges = new Set();
    const edgeList = [];
    let skippedSelfLoops = 0;
    let skippedDuplicates = 0;
    const errors = [];

    const getId = (token) => {
        if (!nameToId.has(token)) {
            const id = labels.length;
            nameToId.set(token, id);
            labels.push(token);
        }
        return nameToId.get(token);
    };

    rawLines.forEach((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith('//')) return;

        // Accept comma, whitespace, or tab separators (two endpoints per line).
        const parts = line.includes(',')
            ? line.split(',').map((s) => s.trim()).filter(Boolean)
            : line.split(/\s+/).filter(Boolean);

        if (parts.length < 2) {
            errors.push(`Line ${idx + 1}: expected two nodes ("a,b" or "a b")`);
            return;
        }

        const u = getId(parts[0]);
        const v = getId(parts[1]);
        if (u === v) {
            skippedSelfLoops++;
            return;
        }
        const a = Math.min(u, v);
        const b = Math.max(u, v);
        const key = `${a}:${b}`;
        if (seenEdges.has(key)) {
            skippedDuplicates++;
            return;
        }
        seenEdges.add(key);
        edgeList.push(a, b);
    });

    if (labels.length === 0 || edgeList.length === 0) {
        return {
            ok: false,
            error: errors[0] || 'Enter at least one edge as "a,b" or "a b".',
            errors
        };
    }

    if (labels.length > 500) {
        return {
            ok: false,
            error: `Graph has ${labels.length} nodes; limit is 500 nodes for interactive stepping.`,
            errors
        };
    }

    const n = labels.length;
    const edges = new Uint32Array(edgeList);
    return {
        ok: true,
        graph: {
            id: 'custom',
            name: 'Custom Edge List',
            n,
            edges,
            labels,
            planted: null,
            plantedLabel: null,
            description: `Custom graph: ${n} nodes, ${edges.length / 2} undirected edges.`,
            recommended: { algorithm: 'leiden', resolution: 1.0, seed: 1 },
            positions: computeForceLayout(n, edges, 17)
        },
        warnings: {
            skippedSelfLoops,
            skippedDuplicates,
            malformedLines: errors.length
        }
    };
}

export const SAMPLES = [
    { id: 'karate', label: 'Zachary Karate Club (34 nodes)', build: () => buildKarateGraph() },
    { id: 'ring_cliques', label: 'Ring of 30 Cliques (Resolution Limit)', build: () => buildRingOfCliquesGraph() },
    { id: 'badly_connected', label: 'Badly-Connected Bridge Demo (39 nodes)', build: () => buildBadlyConnectedGraph() },
    { id: 'planted', label: 'Planted Partition (Mixing Slider)', build: (opts) => buildPlantedPartitionGraph(opts?.mixing ?? 0.15, opts?.graphSeed ?? 7) }
];

export const DEFAULT_CUSTOM_EDGE_LIST = [
    '# Paste one edge per line: "a,b" or "a b"',
    'A,B', 'B,C', 'C,A', 'A,D', 'B,D', 'C,D',
    'D,E',
    'E,F', 'F,G', 'G,E', 'E,H', 'F,H', 'G,H'
].join('\n');
