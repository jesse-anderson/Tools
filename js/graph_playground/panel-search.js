// Search mode: breadth first, depth first and fewest hops, with the queue or
// stack on show.

import { $, count, fillSelect, make } from './dom.js';
import { search } from './graph-search.js';

const NOTES = {
    bfs: 'Breadth first takes the node that has waited longest, so it finishes everything one hop away before it goes to two. The number in a node is its distance.',
    dfs: 'Depth first takes the node found most recently, so it runs down one route until it ends. The number in a node is its place in the order.',
    fewest: 'Breadth first, stopped at the goal. The first route to arrive has the fewest hops, which is not always the quickest or cheapest.'
};

export function searchPanel(ctx) {
    let start = 0;
    let end = 0;
    let setEnd = false;   // Whether the next click sets the goal.
    let found = null;

    function options() {
        const n = ctx.graph.nodes.length;
        start = Math.min(start, Math.max(n - 1, 0));
        if (end >= n || end === start) end = n > 1 ? (start === n - 1 ? 0 : n - 1) : 0;
        const names = [...new Set([...ctx.choices(), ...(n ? [start, end] : [])])].map((i) => [i, ctx.who(i)]).sort((a, b) => a[1].localeCompare(b[1]));
        fillSelect($('searchStart'), names, start);
        fillSelect($('searchEnd'), names, end);
    }

    function run() {
        const kind = $('searchKind').value;
        $('searchEndBox').hidden = kind !== 'fewest';
        $('searchNote').textContent = NOTES[kind];
        $('searchHint').textContent = kind === 'fewest' ? `Click a node to set the ${setEnd ? 'goal' : 'start'}.` : 'Click a node to start there.';
        $('frontierName').textContent = kind === 'dfs' ? 'Stack, top first' : 'Queue, front first';
        found = ctx.graph.nodes.length ? search(ctx.graph, { kind, start, end, follow: $('searchFollow').value }, ctx.name) : null;
        ctx.showPlayer(found?.steps.length ?? 0);
        if (!found) { $('sentence').textContent = 'This graph has no nodes to search.'; ctx.view.mark(); }
    }

    const on = (id, act) => $(id).addEventListener('change', () => { act($(id).value); run(); });
    on('searchKind', () => { setEnd = false; });
    on('searchFollow', () => {});
    on('searchStart', (v) => { start = Number(v); });
    on('searchEnd', (v) => { end = Number(v); });

    return {
        enter() { options(); run(); },
        changed() { options(); run(); },
        node(i) {
            if ($('searchKind').value === 'fewest' && setEnd) { end = i; setEnd = false; } else { start = i; setEnd = true; }
            options();
            run();
        },
        edge() {},
        ground() {},
        step(i) {
            const s = found.steps[i];
            $('frontier').replaceChildren(...(s?.waiting ?? []).slice(0, 12).map((n) => make('li', { textContent: ctx.who(n) })));
            const more = (s?.waiting.length ?? 0) - 12;
            if (more > 0) $('frontier').append(make('li', { textContent: `and ${more} more` }));
            $('counts').textContent = `Step ${i + 1} of ${found.steps.length}. ${count(s?.seen.length ?? 0, 'node')} visited, ${s?.waiting.length ?? 0} waiting.`;
            ctx.need([(s?.path ? s.path.nodes : null) ?? s?.at ?? start].flat());
            if (!s) {
                $('sentence').textContent = 'Press Step or Play.';
                ctx.view.mark({ nodes: new Map([[start, 'try'], ...($('searchKind').value === 'fewest' ? [[end, 'wait']] : [])]) });
                return;
            }
            $('sentence').textContent = s.text;
            const done = s.path;
            const nodes = new Map(s.waiting.map((n) => [n, 'wait']));
            for (const n of done ? done.nodes : s.seen) nodes.set(n, 'path');
            if (s.at !== null && !done) nodes.set(s.at, 'try');
            ctx.view.mark({ nodes, edges: new Map((done ? done.edges : s.tree).map((e) => [e, 'path'])), badges: s.badges, dim: true });
        }
    };
}
