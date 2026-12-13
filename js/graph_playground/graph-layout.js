// Force-directed layout. Pure and seeded: the same graph always opens the same way.

const SPACING = 90;
const REACH = SPACING * 3.2;
// The drawing area is wider than it is tall.
const ASPECT = 1.55;

/** Returns [x, y] for every node. places, if given, are fixed positions on a coarse grid. */
export function layout({ nodes, edges }, places = null) {
    const n = nodes.length;
    if (places) return places.map(([x, y]) => [x * SPACING * 1.35, y * SPACING * 1.1]);
    if (n === 0) return [];

    let seed = 0x2F6E2B1;
    const random = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    const radius = SPACING * Math.sqrt(n) * 0.6;
    for (let i = 0; i < n; i++) {
        const turn = i * 2.399963;
        const r = radius * Math.sqrt((i + 0.5) / n);
        x[i] = r * Math.cos(turn) + random();
        y[i] = r * Math.sin(turn) + random();
    }

    const links = new Map();
    for (const { from, to } of edges) if (from !== to) links.set(Math.min(from, to) * n + Math.max(from, to), [from, to]);
    const degree = new Float64Array(n);
    for (const [a, b] of links.values()) { degree[a]++; degree[b]++; }

    const rounds = 400;
    const dx = new Float64Array(n);
    const dy = new Float64Array(n);
    for (let round = 0; round < rounds; round++) {
        dx.fill(0);
        dy.fill(0);
        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
                const ax = x[i] - x[j];
                const ay = y[i] - y[j];
                const d2 = Math.max(ax * ax + ay * ay, 1);
                // Past a few spacings nodes ignore each other, which keeps big graphs compact.
                if (d2 > REACH * REACH) continue;
                const push = (SPACING * SPACING) / d2;
                dx[i] += ax * push; dy[i] += ay * push;
                dx[j] -= ax * push; dy[j] -= ay * push;
            }
            // A weak pull to the middle keeps separate pieces on screen.
            dx[i] -= x[i] * 0.06;
            dy[i] -= y[i] * 0.06;
        }
        for (const [a, b] of links.values()) {
            const ax = x[a] - x[b];
            const ay = y[a] - y[b];
            const d = Math.max(Math.hypot(ax, ay), 1);
            // Links of busy nodes are looser, so a hub does not swallow its neighbors.
            const pull = d / SPACING / Math.sqrt(Math.min(degree[a], degree[b]));
            dx[a] -= ax * pull; dy[a] -= ay * pull;
            dx[b] += ax * pull; dy[b] += ay * pull;
        }
        const limit = SPACING * 0.5 * (1 - round / rounds) + 0.5;
        for (let i = 0; i < n; i++) {
            const d = Math.hypot(dx[i], dy[i]);
            const step = d > limit ? limit / d : 1;
            x[i] += dx[i] * step;
            y[i] += dy[i] * step;
        }
    }
    return widen(Array.from(x, (v, i) => [v, y[i]]));
}

/** Turn the long way round to horizontal, then stretch sideways to fill the space. */
function widen(points) {
    const n = points.length;
    const [mx, my] = [0, 1].map((k) => points.reduce((sum, p) => sum + p[k], 0) / n);
    let [xx, xy, yy] = [0, 0, 0];
    for (const [px, py] of points) { xx += (px - mx) ** 2; xy += (px - mx) * (py - my); yy += (py - my) ** 2; }
    const turn = -0.5 * Math.atan2(2 * xy, xx - yy);
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const out = points.map(([px, py]) => [(px - mx) * cos - (py - my) * sin, (px - mx) * sin + (py - my) * cos]);
    const span = (k) => Math.max(...out.map((p) => p[k])) - Math.min(...out.map((p) => p[k]));
    const stretch = Math.min(Math.max((span(1) * ASPECT) / Math.max(span(0), 1), 1), 1.6);
    return out.map(([px, py]) => [px * stretch, py]);
}
