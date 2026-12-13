// Draws the graph as SVG: drag a node, drag the background, zoom, and mark
// nodes and relationships with states.

const NS = 'http://www.w3.org/2000/svg';
const R = 17;
const MAX_EDGE_LABELS = 60;

function el(name, attrs = {}, parent = null) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    parent?.append(e);
    return e;
}

// Label kinds differ by shape as well as color.
const SHAPES = [
    (g) => el('circle', { r: R, class: 'gp-shape' }, g),
    (g) => el('rect', { x: -R, y: -R + 1, width: 2 * R, height: 2 * R - 2, rx: 4, class: 'gp-shape' }, g),
    (g) => el('path', { d: `M0 ${-R - 4}L${R + 4} 0L0 ${R + 4}L${-R - 4} 0Z`, class: 'gp-shape' }, g),
    (g) => el('path', { d: `M${-R} ${-R / 2}L0 ${-R - 2}L${R} ${-R / 2}V${R / 2}L0 ${R + 2}L${-R} ${R / 2}Z`, class: 'gp-shape' }, g)
];

export function createView(svg, { name, onNode }) {
    let graph = { nodes: [], edges: [] };
    let at = [];
    let nodeEls = [];
    let edgeEls = [];
    let bends = [];
    let box = { x: 0, y: 0, w: 100, h: 100 };
    let marked = [];

    // Nodes grow a little when zoomed out, so their names stay readable.
    let scale = 1;
    function setBox() {
        svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
        const unit = Math.max(box.w / (svg.clientWidth || 800), box.h / (svg.clientHeight || 500));
        const next = Math.min(Math.max(unit * 0.8, 1), 2.5);
        if (Math.abs(next - scale) < 0.02) return;
        scale = next;
        graph.nodes.forEach((_, i) => place(i));
        graph.edges.forEach((_, i) => route(i));
    }

    function place(i) { nodeEls[i].setAttribute('transform', `translate(${at[i][0].toFixed(1)} ${at[i][1].toFixed(1)}) scale(${scale.toFixed(2)})`); }

    function route(i) {
        const { from, to } = graph.edges[i];
        const [ax, ay] = at[from];
        const [bx, by] = at[to];
        const { line, text } = edgeEls[i];
        let mx;
        let my;
        if (from === to) {
            const s = 26 + bends[i] * 10;
            line.setAttribute('d', `M${ax - 8} ${ay - R}C${ax - s} ${ay - R - s * 1.6} ${ax + s} ${ay - R - s * 1.6} ${ax + 8} ${ay - R}`);
            [mx, my] = [ax, ay - R - s * 1.2];
        } else {
            const d = Math.max(Math.hypot(bx - ax, by - ay), 1);
            const [ux, uy] = [(bx - ax) / d, (by - ay) / d];
            const bend = bends[i] * 34;
            const [cx, cy] = [(ax + bx) / 2 - uy * bend, (ay + by) / 2 + ux * bend];
            // Stop at the edge of each shape, along the curve's own direction.
            const trim = (px, py, gap) => { const k = Math.max(Math.hypot(cx - px, cy - py), 1); return [px + (cx - px) / k * gap, py + (cy - py) / k * gap]; };
            const [sx, sy] = trim(ax, ay, R * scale + 2);
            const [ex, ey] = trim(bx, by, R * scale + 7);
            line.setAttribute('d', `M${sx.toFixed(1)} ${sy.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`);
            [mx, my] = [(ax + bx) / 4 + cx / 2, (ay + by) / 4 + cy / 2];
        }
        text?.setAttribute('x', mx.toFixed(1));
        text?.setAttribute('y', (my - 4).toFixed(1));
    }

    function fit() {
        if (!at.length) return;
        const xs = at.map((p) => p[0]);
        const ys = at.map((p) => p[1]);
        const pad = 60;
        const [x0, x1, y0, y1] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...ys) - pad, Math.max(...ys) + pad];
        box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        setBox();
    }

    function zoom(factor, cx = box.x + box.w / 2, cy = box.y + box.h / 2) {
        const w = Math.min(Math.max(box.w * factor, 150), 20000);
        const k = w / box.w;
        box = { x: cx - (cx - box.x) * k, y: cy - (cy - box.y) * k, w, h: box.h * k };
        setBox();
    }

    function show(next, positions) {
        graph = next;
        at = positions.map((p) => [...p]);
        svg.replaceChildren();
        const defs = el('defs', {}, svg);
        for (const kind of ['plain', 'path', 'try', 'no']) {
            const m = el('marker', { id: `gp-arrow-${kind}`, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto' }, defs);
            el('path', { d: 'M0 0L10 5L0 10Z', class: `gp-arrow gp-arrow-${kind}` }, m);
        }
        const edgeLayer = el('g', {}, svg);
        const nodeLayer = el('g', {}, svg);

        // Relationships between the same two nodes fan out.
        const groups = new Map();
        graph.edges.forEach(({ from, to }, i) => { const k = `${Math.min(from, to)} ${Math.max(from, to)}`; groups.set(k, [...(groups.get(k) ?? []), i]); });
        scale = 1;
        bends = new Array(graph.edges.length).fill(0);
        for (const list of groups.values()) {
            list.forEach((i, k) => {
                const { from, to } = graph.edges[i];
                const offset = from === to ? k : k - (list.length - 1) / 2;
                bends[i] = from <= to ? offset : -offset;
            });
        }
        const labels = [...new Set(graph.nodes.map((n) => n.label))];
        const named = graph.edges.length <= MAX_EDGE_LABELS;
        edgeEls = graph.edges.map((e) => {
            const g = el('g', { class: 'gp-edge' }, edgeLayer);
            const line = el('path', { class: 'gp-line' }, g);
            const text = named ? el('text', { class: 'gp-edge-text' }, g) : null;
            if (text) text.textContent = e.type;
            return { g, line, text };
        });
        nodeEls = graph.nodes.map((n, i) => {
            const k = labels.indexOf(n.label);
            const g = el('g', { class: `gp-node gp-c${k % 6}`, 'data-node': i }, nodeLayer);
            SHAPES[k % SHAPES.length](g);
            const text = el('text', { y: R + 14, class: 'gp-node-text' }, g);
            const full = name(n);
            text.textContent = full.length > 18 ? `${full.slice(0, 17)}…` : full;
            return g;
        });
        marked = [];
        graph.nodes.forEach((_, i) => place(i));
        graph.edges.forEach((_, i) => route(i));
        fit();
    }

    /** marks: { nodes: Map(id -> state), edges: Map(id -> state) }. Anything unmarked fades if dim is set. */
    function mark({ nodes = new Map(), edges = new Map(), dim = false } = {}) {
        for (const e of marked) e.removeAttribute('data-state');
        marked = [];
        const set = (e, state) => { e.setAttribute('data-state', state); marked.push(e); };
        for (const [i, state] of nodes) set(nodeEls[i], state);
        for (const [i, state] of edges) set(edgeEls[i].g, state);
        svg.classList.toggle('gp-dim', dim);
    }

    const toGraph = (ev) => {
        const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse());
        return [p.x, p.y];
    };
    let drag = null;
    svg.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        const hit = ev.target.closest('[data-node]');
        drag = { node: hit ? Number(hit.dataset.node) : null, last: toGraph(ev), from: [ev.clientX, ev.clientY], moved: false };
        svg.setPointerCapture(ev.pointerId);
    });
    svg.addEventListener('pointermove', (ev) => {
        if (!drag) return;
        if (!drag.moved && Math.hypot(ev.clientX - drag.from[0], ev.clientY - drag.from[1]) < 4) return;
        drag.moved = true;
        const p = toGraph(ev);
        if (drag.node === null) {
            box.x -= p[0] - drag.last[0];
            box.y -= p[1] - drag.last[1];
            setBox();
            return;
        }
        at[drag.node] = p;
        place(drag.node);
        graph.edges.forEach((e, i) => { if (e.from === drag.node || e.to === drag.node) route(i); });
    });
    const drop = (ev) => {
        if (drag && !drag.moved && ev.type === 'pointerup') onNode(drag.node);
        drag = null;
    };
    svg.addEventListener('pointerup', drop);
    svg.addEventListener('pointercancel', drop);
    // Plain scrolling moves the page. Ctrl or a pinch zooms.
    svg.addEventListener('wheel', (ev) => {
        if (!ev.ctrlKey && !ev.metaKey) return;
        ev.preventDefault();
        zoom(Math.exp(Math.max(-60, Math.min(60, ev.deltaY)) * 0.005), ...toGraph(ev));
    }, { passive: false });

    new ResizeObserver(setBox).observe(svg);

    return { show, mark, fit, zoom, positions: () => at.map((p) => [...p]) };
}
