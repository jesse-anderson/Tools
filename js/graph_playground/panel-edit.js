// Edit mode: add, change and remove nodes and relationships.

import { $, button, fillSelect, make } from './dom.js';
import { LIMITS, addEdge, addNode, changeEdge, changeNode, cleanName, formatValue, parseValue, removeEdge, removeNode, turnEdge } from './graph-edit.js';

export function editPanel(ctx) {
    let chosen = null;   // { kind: 'node' | 'edge', i }
    let shown = null;    // What the property rows were built for.

    const full = (what, limit) => { $('editHint').textContent = `A graph here can have ${limit} ${what} at most.`; };
    const common = (list) => { const n = new Map(); for (const x of list) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };

    function newNode(point) {
        const { nodes } = ctx.graph;
        const label = chosen?.kind === 'node' ? nodes[chosen.i].label : common(nodes.map((n) => n.label)) ?? 'Person';
        const taken = new Set(nodes.map((n) => n.props.name));
        let k = nodes.length + 1;
        while (taken.has(`${label} ${k}`)) k++;
        const next = addNode(ctx.state, label, { name: `${label} ${k}` }, point.map(Math.round));
        if (!next) { full('nodes', LIMITS.nodes); return; }
        if (ctx.change(next)) choose('node', next.graph.nodes.length - 1);
    }

    function connect(from, to, type) {
        const { nodes, edges } = ctx.graph;
        // The type most used between these two labels, if there is one.
        const like = edges.filter((e) => nodes[e.from].label === nodes[from].label && nodes[e.to].label === nodes[to].label);
        const next = addEdge(ctx.state, from, to, type || common((like.length ? like : edges).map((e) => e.type)) || 'KNOWS');
        if (!next) { full('relationships', LIMITS.edges); return; }
        if (ctx.change(next)) choose('edge', next.graph.edges.length - 1);
    }

    const item = () => (chosen ? ctx.graph[chosen.kind === 'node' ? 'nodes' : 'edges'][chosen.i] : null);

    function readProps() {
        const props = {};
        for (const row of $('editProps').children) {
            const [key, value] = [cleanName(row.querySelector('.gp-key').value), parseValue(row.querySelector('.gp-value').value)];
            if (key && value !== null) props[key] = value;
        }
        return props;
    }

    /** Read the form back and apply it if anything is different. */
    function apply() {
        const now = item();
        if (!now) return;
        const before = chosen.kind === 'node' ? now.label : now.type;
        const name = cleanName($('editName').value) || before;
        const props = readProps();
        if (name === before && JSON.stringify(props) === JSON.stringify(now.props)) return;
        ctx.change((chosen.kind === 'node' ? changeNode : changeEdge)(ctx.state, chosen.i, name, props));
    }

    function propRow(key, value) {
        const k = make('input', { type: 'text', className: 'gp-key', value: key, maxLength: LIMITS.name });
        const v = make('input', { type: 'text', className: 'gp-value', value: formatValue(value), maxLength: LIMITS.text });
        k.setAttribute('aria-label', 'Property name');
        v.setAttribute('aria-label', 'Property value');
        for (const e of [k, v]) e.addEventListener('change', apply);
        const row = make('div', { className: 'gp-prop' }, k, v);
        const away = button('Remove', () => { row.remove(); apply(); });
        away.setAttribute('aria-label', `Remove the property ${key || 'in this row'}`);
        row.append(away);
        return row;
    }

    function choose(kind, i) {
        chosen = kind ? { kind, i } : null;
        draw();
    }

    function draw() {
        for (const id of ['editAdd', 'editConnect']) $(id).disabled = ctx.fixed;
        if (ctx.fixed) { chosen = null; $('editForm').hidden = true; $('editUndo').disabled = $('editRedo').disabled = true; $('editHint').textContent = `This graph is too large to edit here. The limit is ${LIMITS.nodes} nodes and ${LIMITS.edges.toLocaleString('en-US')} relationships.`; ctx.view.mark(); return; }
        const now = item();
        if (!now) { chosen = null; shown = null; }
        $('editUndo').disabled = !ctx.canUndo();
        $('editRedo').disabled = !ctx.canRedo();
        $('editForm').hidden = !now;
        const line = $('editConnect').checked;
        $('editHint').textContent = line ? 'Drag from one node to another to draw a relationship.' : now ? 'Changes apply as you leave a field.' : 'Click a node or a relationship to change it, or an empty spot to add a node.';
        if (!now) { ctx.view.mark(); return; }
        const node = chosen.kind === 'node';
        const { nodes, edges } = ctx.graph;
        $('editWhat').textContent = node ? ctx.who(chosen.i) : `${ctx.who(now.from)} ${now.type} ${ctx.who(now.to)}`;
        $('editNameLabel').textContent = node ? 'Label' : 'Type';
        $('editName').value = node ? now.label : now.type;
        $('editNames').replaceChildren(...[...new Set(node ? nodes.map((n) => n.label) : edges.map((e) => e.type))].map((value) => make('option', { value })));
        // Leaving matching rows alone keeps the cursor where it is.
        const id = chosen.kind + chosen.i;
        if (shown !== id || JSON.stringify(readProps()) !== JSON.stringify(now.props)) $('editProps').replaceChildren(...Object.entries(now.props).map(([k, v]) => propRow(k, v)));
        shown = id;
        $('editTurn').hidden = node;
        $('editLink').hidden = !node;
        if (node) fillSelect($('editTo'), nodes.map((_, i) => [i, ctx.who(i)]).sort((a, b) => a[1].localeCompare(b[1])));
        ctx.view.mark(node ? { nodes: new Map([[chosen.i, 'try']]) } : { nodes: new Map([[now.from, 'path'], [now.to, 'path']]), edges: new Map([[chosen.i, 'try']]) });
    }

    $('editUndo').addEventListener('click', () => { chosen = null; ctx.undo(); });
    $('editRedo').addEventListener('click', () => { chosen = null; ctx.redo(); });
    $('editAdd').addEventListener('click', () => newNode(ctx.view.middle().map((v) => v + (Math.random() - 0.5) * 60)));
    $('editConnect').addEventListener('change', () => { ctx.view.mode.connect = $('editConnect').checked; draw(); });
    $('editName').addEventListener('change', apply);
    $('editMore').addEventListener('click', () => { const row = propRow('', null); $('editProps').append(row); row.firstChild.focus(); });
    $('editTurn').addEventListener('click', () => ctx.change(turnEdge(ctx.state, chosen.i)));
    $('editLinkAdd').addEventListener('click', () => connect(chosen.i, Number($('editTo').value), cleanName($('editType').value)));
    $('editRemove').addEventListener('click', () => {
        const { kind, i } = chosen;
        chosen = null;
        ctx.change((kind === 'node' ? removeNode : removeEdge)(ctx.state, i));
    });

    return {
        enter() { ctx.view.mode.connect = $('editConnect').checked; draw(); },
        leave() { ctx.view.mode.connect = false; },
        changed: draw,
        node: (i) => choose('node', i),
        edge: (i) => choose('edge', i),
        ground(point) { if (ctx.fixed) return; if (chosen || $('editConnect').checked) choose(null); else newNode(point); },
        // A relationship from a node to itself is added with the form, not by a slip of the mouse.
        connect(from, to) { if (from !== to) connect(from, to); }
    };
}
