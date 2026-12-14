// Force-directed layout. Pure and seeded: the same graph always opens the same way.

const SPACING = 90;
const REACH = SPACING * 3.2;
// Closest two nodes may sit, and closest a node may sit to a line that is not its own.
const NONE = [];
const APART = 64;
const CLEAR = 30;
// The drawing area is wider than it is tall.
const ASPECT = 1.55;

/** An instant, rough placement shown while the full layout runs off the main thread. */
export function seedLayout({ nodes }, places = null) {
    const n = nodes.length;
    if (places) return places.map(([x, y]) => [x * SPACING * 1.35, y * SPACING * 1.1]);
    const radius = SPACING * Math.sqrt(n) * 0.6;
    return Array.from({ length: n }, (_, i) => {
        const turn = i * 2.399963;
        const r = radius * Math.sqrt((i + 0.5) / n);
        return [r * Math.cos(turn), r * Math.sin(turn)];
    });
}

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

    const rounds = n > 1500 ? 90 : n > 400 ? 160 : 400;
    const dx = new Float64Array(n);
    const dy = new Float64Array(n);
    for (let round = 0; round < rounds; round++) {
        dx.fill(0);
        dy.fill(0);
        // Only nodes in the same or a neighboring square are close enough to matter.
        const squares = new Map();
        const cx = (i) => Math.floor(x[i] / REACH);
        const cy = (i) => Math.floor(y[i] / REACH);
        for (let i = 0; i < n; i++) { const k = cx(i) * 100003 + cy(i); if (squares.has(k)) squares.get(k).push(i); else squares.set(k, [i]); }
        for (let i = 0; i < n; i++) {
            for (let s = 0; s < 9; s++) for (const j of squares.get((cx(i) + (s % 3) - 1) * 100003 + cy(i) + Math.floor(s / 3) - 1) ?? NONE) {
                if (j <= i) continue;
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
    return untangle(widen(Array.from(x, (v, i) => [v, y[i]])), [...links.values()]);
}

/**
 * Move nodes off lines that are not theirs. A line running behind a node reads
 * as a relationship that does not exist.
 */
function untangle(points, links) {
    const n = points.length;
    // A big drawing is crowded whatever we do, so it skips this pass to stay quick.
    if (n > 900) return points;
    // Flat typed arrays and squared distances, so the common far-apart pair costs no square root.
    const px = Float64Array.from(points, (q) => q[0]);
    const py = Float64Array.from(points, (q) => q[1]);
    const A2 = APART * APART;
    const C2 = CLEAR * CLEAR;
    // Clearing lines looks at every node and line, so a large graph gets fewer rounds.
    const most = Math.min(1000, Math.ceil(8e6 / (n * (links.length + n / 2) || 1)));
    for (let round = 0; round < most; round++) {
        let quiet = true;
        for (let i = 0; i < n; i++) {
            const xi = px[i];
            const yi = py[i];
            for (let j = i + 1; j < n; j++) {
                let dx = xi - px[j];
                let dy = yi - py[j];
                const d2 = dx * dx + dy * dy;
                if (d2 >= A2 || d2 === 0) continue;
                const d = Math.sqrt(d2);
                const k = (APART - d) / d * 0.25;
                dx *= k; dy *= k;
                px[i] += dx; py[i] += dy; px[j] -= dx; py[j] -= dy;
                quiet = false;
            }
            for (const [a, b] of links) {
                if (a === i || b === i) continue;
                const lx = px[b] - px[a];
                const ly = py[b] - py[a];
                const t = ((px[i] - px[a]) * lx + (py[i] - py[a]) * ly) / (lx * lx + ly * ly || 1);
                if (t <= 0.05 || t >= 0.95) continue;
                let dx = px[i] - px[a] - t * lx;
                let dy = py[i] - py[a] - t * ly;
                const d2 = dx * dx + dy * dy;
                if (d2 >= C2) continue;
                const d = Math.sqrt(d2) || 1;
                const k = (CLEAR - d) / d * 0.2;
                dx *= k; dy *= k;
                px[i] += dx; py[i] += dy;
                px[a] -= dx * 0.5; py[a] -= dy * 0.5; px[b] -= dx * 0.5; py[b] -= dy * 0.5;
                quiet = false;
            }
        }
        if (quiet) break;
    }
    return Array.from({ length: n }, (_, i) => [px[i], py[i]]);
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
