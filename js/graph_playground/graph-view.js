// Draws the graph as SVG. Drag a node and its neighbors follow, drag the
// background to pan, scroll or pinch to zoom, and mark parts with states.

const NS = 'http://www.w3.org/2000/svg';
const R = 17;
const MAX_EDGE_LABELS = 60;
// Arrowhead length in user units, per state. The line stops at the arrow's base,
// so a thicker highlighted line never runs over the head; a bigger head grows
// with it. The line is trimmed to leave room for the longest.
const ARROW = { plain: 9, path: 13, try: 12, no: 12, wait: 9, ret: 11, keep: 10, undo: 12, 'undo-mix': 12, g0: 10, g1: 10, g2: 10, g3: 10, g4: 10, g5: 10 };
const ARROW_ROOM = Math.max(...Object.values(ARROW));
// How far a node follows the neighbor being dragged.
const PULL = 0.75;

function el(name, attrs = {}, parent = null) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    parent?.append(e);
    return e;
}

// Labels differ by shape as well as color.
const SHAPES = [
    (g) => el('circle', { r: R, class: 'gp-shape' }, g),
    (g) => el('rect', { x: -R, y: -R + 1, width: 2 * R, height: 2 * R - 2, rx: 4, class: 'gp-shape' }, g),
    (g) => el('path', { d: `M0 ${-R - 4}L${R + 4} 0L0 ${R + 4}L${-R - 4} 0Z`, class: 'gp-shape' }, g),
    (g) => el('path', { d: `M${-R} ${-R / 2}L0 ${-R - 2}L${R} ${-R / 2}V${R / 2}L0 ${R + 2}L${-R} ${R / 2}Z`, class: 'gp-shape' }, g)
];

// Outer outline matching each node shape, used to mark cut nodes without hiding badges.
const RING_SHAPES = [
    () => el('circle', { r: R + 6, class: 'gp-ring' }),
    () => el('rect', { x: -R - 6, y: -R - 5, width: 2 * (R + 6), height: 2 * (R + 5), rx: 8, class: 'gp-ring' }),
    () => el('path', { d: `M0 ${-R - 10}L${R + 10} 0L0 ${R + 10}L${-R - 10} 0Z`, class: 'gp-ring' }),
    () => el('path', { d: `M${-R - 6} ${-(R + 6) / 2}L0 ${-R - 8}L${R + 6} ${-(R + 6) / 2}V${(R + 6) / 2}L0 ${R + 8}L${-R - 6} ${(R + 6) / 2}Z`, class: 'gp-ring' })
];

/** A name short enough to draw. A long cell name keeps its address, not its sheet. */
function brief(full) {
    if (full.length <= 18) return full;
    const cell = /!([A-Z]{1,3}\d{1,7})$/.exec(full);
    return cell ? cell[1] : `${full.slice(0, 17)}…`;
}

/**
 * Callbacks: onNode(i), onEdge(i), onGround([x, y]) for clicks, onMove() after a
 * drag, onConnect(from, to) when a line is drawn in connect mode.
 */
export function createView(svg, { name, describe, onNode, onEdge, onGround, onMove, onConnect }) {
    let graph = { nodes: [], edges: [] };
    let at = [];
    let nodeEls = [];
    let nodeShapeIdx = [];
    let edgeEls = [];
    let bends = [];
    let touching = [];   // Per node, its relationships.
    let drawnNodes = [];
    let drawnEdges = [];
    let box = { x: 0, y: 0, w: 100, h: 100 };
    let widest = 100;
    let scale = 1;
    let nodeW = [];   // Measured label widths, so collision tests need no reflow.
    let edgeW = [];
    let mids = [];    // Middle of each drawn relationship, where its label goes.
    let labeled = false;
    let linkText = null;   // Flow over capacity by relationship, while a cut run is on show.
    let marked = new Set();
    let nodeScales = new Map();
    let edgeOrientation = null;
    let rubber = null;
    const mode = { connect: false, follow: true };

    // ---------- Drawing ----------

    function place(i) {
        const s = scale * (nodeScales.get(i) ?? 1);
        nodeEls[i].setAttribute('transform', `translate(${at[i][0].toFixed(1)} ${at[i][1].toFixed(1)}) scale(${s.toFixed(2)})`);
    }

    function route(i) {
        const { from, to } = graph.edges[i];
        const [ax, ay] = at[from];
        const [bx, by] = at[to];
        const { line, hit, text } = edgeEls[i];
        const rFrom = R * scale * (nodeScales.get(from) ?? 1);
        const rTo = R * scale * (nodeScales.get(to) ?? 1);
        const undirected = edgeOrientation === 'UNDIRECTED';
        const reversed = edgeOrientation === 'REVERSE';
        let d;
        let mid;
        if (from === to) {
            const s = rFrom * 1.6 + bends[i] * 10;
            const sign = reversed ? -1 : 1;
            const endGap = undirected ? 0 : 3;
            d = `M${ax - sign * rFrom / 2} ${ay - rFrom}C${ax - sign * s} ${ay - rFrom - s * 1.6} ${ax + sign * s} ${ay - rFrom - s * 1.6} ${ax + sign * rFrom / 2} ${ay - rFrom - endGap}`;
            mid = [ax, ay - rFrom - s * 1.2];
        } else {
            const gap = Math.max(Math.hypot(bx - ax, by - ay), 1);
            const [ux, uy] = [(bx - ax) / gap, (by - ay) / gap];
            const bend = bends[i] * 34;
            const [cx, cy] = [(ax + bx) / 2 - uy * bend, (ay + by) / 2 + ux * bend];
            // Stop at the edge of each shape, along the curve's own direction.
            const trim = (px, py, by2) => { const k = Math.max(Math.hypot(cx - px, cy - py), 1); return [px + (cx - px) / k * by2, py + (cy - py) / k * by2].map((v) => v.toFixed(1)); };
            const headRoom = undirected ? 2 : ARROW_ROOM;
            if (reversed) {
                d = `M${trim(bx, by, rTo + 2).join(' ')}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${trim(ax, ay, rFrom + headRoom).join(' ')}`;
            } else {
                d = `M${trim(ax, ay, rFrom + 2).join(' ')}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${trim(bx, by, rTo + headRoom).join(' ')}`;
            }
            mid = [(ax + bx) / 4 + cx / 2, (ay + by) / 4 + cy / 2, ux, uy, gap - rFrom - rTo];
        }
        line.setAttribute('d', d);
        hit.setAttribute('d', d);
        mids[i] = mid;
        if (text) placeText(i);
    }

    /**
     * Middle of a flow label. It sits on its line, in a box that hides the line, or
     * just above it when the box would leave too little of a short link in view.
     */
    function flowSpot(i) {
        const [x, y, ux = 1, uy = 0, room = 0] = mids[i];
        const [w, h] = [(edgeW[i] || 0) + 6 * scale, 15 * scale];
        const covered = Math.min(w / Math.max(Math.abs(ux), 0.01), h / Math.max(Math.abs(uy), 0.01));
        if (room - covered >= 26 * scale) return { x, y, w, h };
        const off = (Math.abs(uy) * w + Math.abs(ux) * h) / 2 + scale;
        const up = ux < 0 ? -1 : 1;
        return { x: x + uy * up * off, y: y - ux * up * off, w, h };
    }

    /** A type name sits above its line. */
    function placeText(i) {
        const { g, text } = edgeEls[i];
        const flow = g.hasAttribute('data-flow');
        const { x, y, w, h } = flow ? flowSpot(i) : { x: mids[i][0], y: mids[i][1] };
        text.setAttribute('x', x.toFixed(1));
        text.setAttribute('y', (flow ? y + 4 * scale : y - 4).toFixed(1));
        const bg = g.querySelector('.gp-flow-bg');
        if (!bg) return;
        for (const [k, v] of Object.entries({ x: x - w / 2, y: y - h / 2, width: w, height: h, rx: 3 * scale })) bg.setAttribute(k, v.toFixed(1));
    }

    function setBox() {
        svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
        // Nodes grow a little when zoomed out, so their names stay readable.
        const unit = Math.max(box.w / (svg.clientWidth || 800), box.h / (svg.clientHeight || 500));
        const next = Math.min(Math.max(unit * 0.8, 1), 2.5);
        if (Math.abs(next - scale) < 0.02) return;
        scale = next;
        drawnNodes.forEach(place);
        drawnEdges.forEach(route);
        drawnEdges.forEach(sizeFlowText);
        placeLabels();
    }

    /** Flow labels grow with the nodes when zoomed out and lose their spaces to fit between them. */
    function sizeFlowText(i) {
        const { g, text } = edgeEls[i] ?? {};
        if (!text) return;
        const flow = linkText?.get(i);
        g.toggleAttribute('data-flow', flow !== undefined);
        const next = flow === undefined ? graph.edges[i].type : scale > 1.3 ? flow.replaceAll(' ', '') : flow;
        const size = flow === undefined ? '' : `${(11 * scale).toFixed(1)}px`;
        if (text.textContent === next && text.style.fontSize === size) return;
        text.textContent = next;
        text.style.fontSize = size;
        edgeW[i] = text.getComputedTextLength();
        g.querySelector('.gp-flow-bg')?.remove();
        if (flow) g.insertBefore(el('rect', { class: 'gp-flow-bg' }), text);
        placeText(i);
    }

    function sizeBadgeBg(g) {
        const bg = g?.querySelector('.gp-badge-bg');
        const t = g?.querySelector('.gp-badge');
        if (!bg || !t) return;
        const raw = t.getComputedTextLength();
        const w = (raw > 0 ? Math.ceil(raw) : t.textContent.length * 5.5) + 6;
        bg.setAttribute('x', (-w / 2).toFixed(1));
        bg.setAttribute('width', w.toFixed(1));
    }

    /**
     * Hide a relationship's type label when it would sit on a node name, a wide
     * badge, or a label already placed, so a crowded drawing stays readable. Node
     * names and actively highlighted relationships are always kept; the type is
     * still on the tooltip and in the line below the drawing.
     */
    function placeLabels() {
        if (!labeled) return;
        const pad = 2;
        const boxes = [];
        const boxOf = (cx, cy, w, h) => [cx - w / 2 - pad, cy - h / 2, cx + w / 2 + pad, cy + h / 2];
        const clash = (a) => boxes.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);
        // A very large drawing skips the node-name test; there the edges carry no labels anyway.
        if (drawnNodes.length <= 500) {
            for (const i of drawnNodes) {
                const ns = scale * (nodeScales.get(i) ?? 1);
                boxes.push(boxOf(at[i][0], at[i][1] + (R + 14) * ns, (nodeW[i] || 0) * ns, 13 * ns));
                const bg = nodeEls[i]?.querySelector('.gp-badge-bg');
                if (bg) {
                    boxes.push(boxOf(at[i][0], at[i][1], Number(bg.getAttribute('width')) * ns, Number(bg.getAttribute('height')) * ns));
                }
            }
        }
        const withText = drawnEdges.filter((i) => edgeEls[i]?.text);
        // Flow numbers are short and outlined, so they may sit closer to a name.
        const boxFor = (i) => {
            const { g, text: t } = edgeEls[i];
            const flow = g.hasAttribute('data-flow');
            return boxOf(Number(t.getAttribute('x')), Number(t.getAttribute('y')) - (flow ? 4 * scale : 0), (edgeW[i] || 0) - (flow ? 4 * pad : 0), flow ? 8 * scale : 9);
        };
        const show = (i, on) => {
            for (const e of [edgeEls[i].text, edgeEls[i].g.querySelector('.gp-flow-bg')]) if (e) e.style.visibility = on ? '' : 'hidden';
        };
        const lit = (i) => { const st = edgeEls[i].g.getAttribute('data-state'); return Boolean(st && st !== 'wait'); };
        for (const i of withText) if (lit(i)) { show(i, true); boxes.push(boxFor(i)); }
        for (const i of withText) {
            if (lit(i)) continue;
            const b = boxFor(i);
            const hidden = clash(b);
            show(i, !hidden);
            if (!hidden) boxes.push(b);
        }
    }

    function fit() {
        const xs = drawnNodes.length ? drawnNodes.map((i) => at[i][0]) : [0];
        const ys = drawnNodes.length ? drawnNodes.map((i) => at[i][1]) : [0];
        const pad = 60;
        const [w, h] = [Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...ys) - Math.min(...ys) + 2 * pad];
        // One or two nodes should not fill the screen.
        const [fullW, fullH] = [Math.max(w, 420), Math.max(h, 270)];
        box = { x: Math.min(...xs) - pad - (fullW - w) / 2, y: Math.min(...ys) - pad - (fullH - h) / 2, w: fullW, h: fullH };
        widest = box.w * 3;
        setBox();
    }

    /** Zoom about a point. Returns false at the limit. */
    function zoom(factor, cx = box.x + box.w / 2, cy = box.y + box.h / 2) {
        const w = Math.min(Math.max(box.w * factor, 120), widest);
        const k = w / box.w;
        if (Math.abs(k - 1) < 1e-6) return false;
        box = { x: cx - (cx - box.x) * k, y: cy - (cy - box.y) * k, w, h: box.h * k };
        setBox();
        return true;
    }

    /**
     * keep leaves the zoom and position as they are, for a graph being edited.
     * A node with no position is not drawn, and edges lists the relationships to
     * draw when that is not all of them.
     */
    function show(next, positions, { keep = false, edges = null, placeholder = '' } = {}) {
        stopSettling();
        graph = next;
        at = graph.nodes.map((_, i) => (positions[i] ? [...positions[i]] : null));
        drawnNodes = at.flatMap((p, i) => (p ? [i] : []));
        drawnEdges = edges ?? graph.edges.map((_, i) => i);
        svg.replaceChildren();
        const defs = el('defs', {}, svg);
        // refX 0 puts the line's end at the arrow's base; the head reaches forward
        // to its tip, so the line stops where the head starts, whatever its width.
        for (const [kind, len] of Object.entries(ARROW)) {
            const m = el('marker', { id: `gp-arrow-${kind}`, viewBox: '0 0 10 10', refX: 0, refY: 5, markerWidth: len, markerHeight: len, markerUnits: 'userSpaceOnUse', orient: 'auto' }, defs);
            el('path', { d: 'M0 1.6L10 5L0 8.4Z', class: `gp-arrow gp-arrow-${kind}` }, m);
        }
        const edgeLayer = el('g', {}, svg);
        const nodeLayer = el('g', {}, svg);
        rubber = el('line', { class: 'gp-rubber', visibility: 'hidden' }, svg);

        // Relationships between the same two nodes fan out.
        const groups = new Map();
        touching = graph.nodes.map(() => []);
        drawnEdges.forEach((i) => {
            const { from, to } = graph.edges[i];
            const k = `${Math.min(from, to)} ${Math.max(from, to)}`;
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(i);
            touching[from].push(i);
            if (to !== from) touching[to].push(i);
        });
        bends = new Array(graph.edges.length).fill(0);
        for (const list of groups.values()) {
            list.forEach((i, k) => {
                const { from, to } = graph.edges[i];
                const offset = from === to ? k : k - (list.length - 1) / 2;
                bends[i] = from <= to ? offset : -offset;
            });
        }
        const labels = [...new Set(graph.nodes.map((n) => n.label))];
        labeled = drawnEdges.length <= MAX_EDGE_LABELS;
        edgeW = [];
        mids = [];
        nodeW = [];
        edgeEls = [];
        for (const i of drawnEdges) {
            const e = graph.edges[i];
            const g = el('g', { class: 'gp-edge', 'data-edge': i }, edgeLayer);
            el('title', {}, g).textContent = describe(e);
            const hit = el('path', { class: 'gp-hit' }, g);
            const line = el('path', { class: 'gp-line' }, g);
            const text = labeled ? el('text', { class: 'gp-edge-text' }, g) : null;
            if (text) { text.textContent = e.type; edgeW[i] = text.getComputedTextLength(); }
            edgeEls[i] = { g, line, hit, text };
        }
        nodeEls = [];
        nodeShapeIdx = [];
        for (const i of drawnNodes) {
            const n = graph.nodes[i];
            const k = labels.indexOf(n.label);
            const g = el('g', { class: `gp-node gp-c${k % 6}`, 'data-node': i }, nodeLayer);
            el('title', {}, g).textContent = describe(n);
            const shapeIdx = k % SHAPES.length;
            SHAPES[shapeIdx](g);
            const text = el('text', { y: R + 14, class: 'gp-node-text' }, g);
            text.textContent = brief(name(n));
            if (labeled) nodeW[i] = text.getComputedTextLength();
            nodeEls[i] = g;
            nodeShapeIdx[i] = shapeIdx;
        }
        marked = new Set();
        linkText = null;
        nodeScales = new Map();
        edgeOrientation = null;
        svg.removeAttribute('data-orientation');
        svg.classList.remove('gp-dim');
        drawnNodes.forEach(place);
        drawnEdges.forEach(route);
        if (keep) setBox(); else fit();
        // An empty drawing says so, instead of showing a blank canvas.
        if (!drawnNodes.length && placeholder) el('text', { x: (box.x + box.w / 2).toFixed(1), y: (box.y + box.h / 2).toFixed(1), class: 'gp-empty' }, svg).textContent = placeholder;
        placeLabels();
        // The web font arrives after the first measure, so measure again once it is ready.
        document.fonts?.ready.then(() => {
            if (!edgeEls.length && !nodeEls.length) return;
            for (const i of drawnNodes) sizeBadgeBg(nodeEls[i]);
            if (!labeled) return;
            for (const i of drawnEdges) if (edgeEls[i]?.text) { edgeW[i] = edgeEls[i].text.getComputedTextLength(); placeText(i); }
            for (const i of drawnNodes) { const t = nodeEls[i]?.querySelector('.gp-node-text'); if (t) nodeW[i] = t.getComputedTextLength(); }
            placeLabels();
        });
    }

    /**
     * Move the drawn nodes to new positions without rebuilding anything, so
     * highlights and selections survive. Used when the off-thread layout finishes
     * and the quick placement is replaced by the real one. Same node set as show.
     */
    function reposition(positions) {
        stopSettling();
        at = graph.nodes.map((_, i) => (positions[i] ? [...positions[i]] : null));
        drawnNodes.forEach(place);
        drawnEdges.forEach(route);
        placeLabels();
        fit();
    }

    /**
     * nodes and edges map an id to a visual state ('path', 'try', 'no', 'wait',
     * 'ret', 'keep', 'undo', 'undo-mix', 'g0'..'g5', 'r0'..'r4'). badges map a node to text inside it.
     * rings is a Set of node ids outlined with an outer cut-node ring. scales map
     * a node to a relative size factor. orientation sets edge arrow display for
     * algorithm runs ('NATURAL', 'REVERSE', 'UNDIRECTED', or null outside runs).
     * labels maps a relationship to text shown in place of its type.
     * dim fades everything else.
     */
    function mark({ nodes = new Map(), edges = new Map(), badges = new Map(), rings = null, scales = null, labels = null, orientation = null, dim = false } = {}) {
        for (const e of marked) {
            e.removeAttribute('data-state');
            e.removeAttribute('data-ring');
            e.querySelector('.gp-badge-bg')?.remove();
            e.querySelector('.gp-badge')?.remove();
            e.querySelector('.gp-ring')?.remove();
        }
        marked = new Set();
        const hadScales = nodeScales.size > 0;
        const nextScales = scales && scales.size ? new Map(scales) : new Map();
        const scalesChanged = hadScales || nextScales.size > 0;
        nodeScales = nextScales;
        const nextOrient = orientation === 'UNDIRECTED' || orientation === 'REVERSE' || orientation === 'NATURAL' ? orientation : null;
        const geomChanged = (edgeOrientation === 'UNDIRECTED' || edgeOrientation === 'REVERSE' || nextOrient === 'UNDIRECTED' || nextOrient === 'REVERSE')
            && edgeOrientation !== nextOrient;
        edgeOrientation = nextOrient;
        if (edgeOrientation) svg.setAttribute('data-orientation', edgeOrientation);
        else svg.removeAttribute('data-orientation');
        const set = (e, state) => { if (!e) return; e.setAttribute('data-state', state); marked.add(e); };
        for (const [i, state] of nodes) set(nodeEls[i], state);
        for (const [i, state] of edges) set(edgeEls[i]?.g, state);
        if (rings) {
            for (const i of rings) {
                const g = nodeEls[i];
                if (!g) continue;
                g.setAttribute('data-ring', 'cut');
                const ring = RING_SHAPES[nodeShapeIdx[i] ?? 0]();
                g.insertBefore(ring, g.querySelector('.gp-shape'));
                marked.add(g);
            }
        }
        for (const [i, n] of badges) {
            const g = nodeEls[i];
            if (!g) continue;
            const text = String(n);
            const isPair = text.includes('/');
            const t = el('text', { class: isPair ? 'gp-badge gp-badge-pair' : 'gp-badge', y: isPair ? 4 : 5 }, g);
            t.textContent = text;
            if (isPair) {
                const bg = el('rect', { class: 'gp-badge-bg', x: -15, y: -7.5, width: 30, height: 15, rx: 6.5 });
                g.insertBefore(bg, t);
                sizeBadgeBg(g);
            }
            marked.add(g);
        }
        linkText = labels;
        drawnEdges.forEach(sizeFlowText);
        svg.classList.toggle('gp-dim', dim);
        if (scalesChanged) {
            drawnNodes.forEach(place);
            drawnEdges.forEach(route);
        } else if (geomChanged) {
            drawnEdges.forEach(route);
        }
        // A highlighted relationship keeps its label; recheck the rest around it.
        placeLabels();
    }

    // ---------- Following a dragged node ----------

    let home = [];
    let frame = 0;

    function stopSettling() { cancelAnimationFrame(frame); frame = 0; }

    /**
     * Each node moves toward the average shift of its neighbors, so a leaf
     * follows closely and a busy hub hardly stirs.
     */
    function settle() {
        frame = 0;
        const shift = at.map((p, i) => p && [p[0] - home[i][0], p[1] - home[i][1]]);
        const moved = new Set();
        touching.forEach((list, i) => {
            if (i === drag?.node || !list.length) return;
            let [sx, sy] = [0, 0];
            for (const k of list) { const { from, to } = graph.edges[k]; const other = shift[from === i ? to : from]; sx += other[0]; sy += other[1]; }
            const [dx, dy] = [(sx / list.length * PULL - shift[i][0]) * 0.25, (sy / list.length * PULL - shift[i][1]) * 0.25];
            if (Math.abs(dx) + Math.abs(dy) < 0.05) return;
            at[i] = [at[i][0] + dx, at[i][1] + dy];
            moved.add(i);
        });
        redraw(moved);
        if (moved.size) frame = requestAnimationFrame(settle);
    }

    function redraw(nodes) {
        const lines = new Set();
        for (const i of nodes) { place(i); for (const k of touching[i]) lines.add(k); }
        for (const k of lines) route(k);
        placeLabels();
    }

    // ---------- Pointer ----------

    const toGraph = (x, y) => { const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM().inverse()); return [p.x, p.y]; };
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const fingers = new Map();
    let drag = null;
    let pinch = null;

    const nodeAt = (x, y) => { const hit = document.elementFromPoint(x, y)?.closest?.('[data-node]'); return hit && svg.contains(hit) ? Number(hit.dataset.node) : null; };
    const spread = () => { const [a, b] = [...fingers.values()]; return { gap: Math.hypot(a[0] - b[0], a[1] - b[1]), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; };

    svg.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        fingers.set(ev.pointerId, [ev.clientX, ev.clientY]);
        svg.setPointerCapture(ev.pointerId);
        if (fingers.size === 2) { drag = null; rubber.setAttribute('visibility', 'hidden'); pinch = spread(); return; }
        const node = ev.target.closest('[data-node]');
        const edge = ev.target.closest('[data-edge]');
        stopSettling();
        home = at.map((p) => p && [...p]);
        drag = { node: node ? Number(node.dataset.node) : null, edge: edge ? Number(edge.dataset.edge) : null, last: toGraph(ev.clientX, ev.clientY), from: [ev.clientX, ev.clientY], moved: false };
    });

    svg.addEventListener('pointermove', (ev) => {
        if (fingers.has(ev.pointerId)) fingers.set(ev.pointerId, [ev.clientX, ev.clientY]);
        if (pinch && fingers.size === 2) {
            const now = spread();
            zoom(pinch.gap / Math.max(now.gap, 1), ...toGraph(now.x, now.y));
            pinch = now;
            return;
        }
        if (!drag || (!drag.moved && Math.hypot(ev.clientX - drag.from[0], ev.clientY - drag.from[1]) < 4)) return;
        drag.moved = true;
        const p = toGraph(ev.clientX, ev.clientY);
        if (drag.node === null) {
            box.x -= p[0] - drag.last[0];
            box.y -= p[1] - drag.last[1];
            setBox();
        } else if (mode.connect) {
            const [x1, y1] = at[drag.node];
            for (const [k, v] of Object.entries({ x1, y1, x2: p[0], y2: p[1], visibility: 'visible' })) rubber.setAttribute(k, v);
        } else {
            at[drag.node] = p;
            redraw([drag.node]);
            if (mode.follow && !calm.matches && !frame) frame = requestAnimationFrame(settle);
        }
    });

    function lift(ev) {
        fingers.delete(ev.pointerId);
        if (pinch) { if (!fingers.size) pinch = null; return; }
        const was = drag;
        drag = null;
        stopSettling();
        rubber.setAttribute('visibility', 'hidden');
        if (!was || ev.type === 'pointercancel') return;
        if (was.moved) {
            if (was.node === null) return;
            if (!mode.connect) { onMove(); return; }
            const to = nodeAt(ev.clientX, ev.clientY);
            if (to !== null) onConnect(was.node, to);
        } else if (was.node !== null) onNode(was.node);
        else if (was.edge !== null) onEdge(was.edge);
        else onGround(was.last);
    }
    svg.addEventListener('pointerup', lift);
    svg.addEventListener('pointercancel', lift);

    svg.addEventListener('wheel', (ev) => {
        // Lines and pages are turned into rough pixels.
        const by = ev.deltaY * [1, 16, 400][ev.deltaMode];
        // At the limit the scroll is left alone, so the page is never stuck.
        if (zoom(Math.exp(Math.max(-120, Math.min(120, by)) * 0.0022), ...toGraph(ev.clientX, ev.clientY))) ev.preventDefault();
    }, { passive: false });
    new ResizeObserver(setBox).observe(svg);

    return { show, reposition, mark, fit, zoom, mode, drawn: (i) => Boolean(at[i]), positions: () => at.map((p) => p && [Math.round(p[0]), Math.round(p[1])]), middle: () => [box.x + box.w / 2, box.y + box.h / 2] };
}
