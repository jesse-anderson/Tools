// Walk mode: follow relationships one at a time and read the walk as Cypher.

import { $, button, propText } from './dom.js';
import { MAX_HOPS, toCypher, ways } from './graph-walk.js';

export function walkPanel(ctx) {
    let trail = { nodes: [], edges: [] };
    let choices = null;   // Set when several relationships lead to the node clicked.

    const follow = (way) => {
        trail = { nodes: [...trail.nodes, way.to], edges: [...trail.edges, way.edge] };
        choices = null;
        draw();
    };

    function draw() {
        const { graph } = ctx;
        const here = trail.nodes.at(-1);
        const started = here !== undefined;
        const all = started ? ways(graph, here) : [];
        const shown = choices ?? all;
        $('walkHint').textContent = !started ? 'Click a node to start walking.'
            : choices ? `Several relationships lead to ${ctx.who(choices[0].to)}. Pick one.`
                : all.length ? `You are at ${ctx.who(here)}. Click a neighbor, or pick a relationship.` : `You are at ${ctx.who(here)}, which has no relationships.`;
        $('walkTrail').textContent = trail.nodes.map((n, i) => {
            const e = graph.edges[trail.edges[i]];
            return ctx.who(n) + (e ? (e.from === n ? ` -${e.type}-> ` : ` <-${e.type}- `) : '');
        }).join('');
        $('walkWays').replaceChildren(...shown.slice(0, 200).map((w) => {
            const e = graph.edges[w.edge];
            const b = button(`${w.out ? `${e.type} to` : `${e.type} from`} ${ctx.who(w.to)}`, () => follow(w));
            const more = propText(e.props);
            if (more) b.title = more;
            if (trail.edges.includes(w.edge)) b.classList.add('gp-used');
            return b;
        }));
        $('walkBack').disabled = $('walkClear').disabled = !started;

        const again = new Set(trail.edges).size < trail.edges.length;
        const long = trail.edges.length > MAX_HOPS;
        $('walkCypher').hidden = $('walkUse').hidden = $('walkPin').parentElement.hidden = !started;
        $('walkCypher').textContent = started ? toCypher(graph, trail, $('walkPin').checked) : '';
        $('walkUse').disabled = long;
        $('walkNote').textContent = long ? `Queries here can follow ${MAX_HOPS} relationships at most, so this walk is too long to run.`
            : again ? 'You used a relationship twice. Cypher never does that in one match, so the query will not find this exact walk.' : '';

        const nodes = new Map(shown.map((w) => [w.to, 'wait']));
        for (const n of trail.nodes) nodes.set(n, 'path');
        if (started) nodes.set(here, 'try');
        const edges = new Map(shown.map((w) => [w.edge, 'wait']));
        for (const e of trail.edges) edges.set(e, 'path');
        ctx.need(trail.nodes.slice(-MAX_HOPS - 1));
        ctx.view.mark({ nodes, edges, dim: started });
    }

    const clear = () => { trail = { nodes: [], edges: [] }; choices = null; };
    $('walkBack').addEventListener('click', () => {
        if (choices) choices = null;
        else trail = { nodes: trail.nodes.slice(0, -1), edges: trail.edges.slice(0, Math.max(trail.nodes.length - 2, 0)) };
        draw();
    });
    $('walkClear').addEventListener('click', () => { clear(); draw(); });
    $('walkPin').addEventListener('change', draw);
    $('walkUse').addEventListener('click', () => ctx.useQuery($('walkCypher').textContent));

    return {
        enter: draw,
        changed() { clear(); draw(); },
        node(i) {
            if (!trail.nodes.length) { trail = { nodes: [i], edges: [] }; draw(); return; }
            const there = ways(ctx.graph, trail.nodes.at(-1)).filter((w) => w.to === i);
            if (there.length === 1) { follow(there[0]); return; }
            choices = there.length ? there : null;
            draw();
            if (!there.length) $('walkHint').textContent = `No relationship joins ${ctx.who(trail.nodes.at(-1))} and ${ctx.who(i)}. The dotted nodes are the ones in reach.`;
        },
        edge(i) {
            const way = trail.nodes.length ? ways(ctx.graph, trail.nodes.at(-1)).find((w) => w.edge === i) : null;
            if (way) follow(way);
        },
        ground() {}
    };
}
