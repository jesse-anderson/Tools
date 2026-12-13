// Breadth-first, depth-first and fewest hops, kept step by step with the queue
// or stack on show. Pure. Order matches the engine: by relationship type, then
// in the order added.

/** Returns a function giving [neighbor, edge] pairs. follow is 'out', 'in' or 'both'. */
export function neighborhood({ nodes, edges }, follow) {
    const types = [...new Set(edges.map((e) => e.type))];
    const lists = nodes.map(() => types.map(() => ({ out: [], in: [] })));
    edges.forEach((e, i) => {
        const t = types.indexOf(e.type);
        lists[e.from][t].out.push([e.to, i]);
        lists[e.to][t].in.push([e.from, i]);
    });
    return (n) => lists[n].flatMap((x) => [...(follow === 'in' ? [] : x.out), ...(follow === 'out' ? [] : x.in)]);
}

// A large graph would fill memory with copies of the queue.
export const MAX_STEPS = 400;

const some = (names) => (names.length > 6 ? `${names.slice(0, 5).join(', ')} and ${names.length - 5} more` : names.join(', '));

/**
 * kind is 'bfs', 'dfs' or 'fewest'. Returns { steps, visits, path }. A step is
 * { text, at, seen, waiting, tree, badges, path }, with waiting in the order it
 * will be taken.
 */
export function search(graph, { kind, start, end = null, follow = 'out' }, name) {
    const near = neighborhood(graph, follow);
    const who = (n) => name(graph.nodes[n]);
    const stack = kind === 'dfs';
    const visits = [];
    const seen = new Set();
    const via = new Map([[start, null]]);
    const depth = new Map([[start, 0]]);
    const steps = [];
    // Entries are { node, via, depth }. The next one to take is first.
    let waiting = [{ node: start, via: null, depth: 0 }];

    let dropped = 0;
    const add = (text, at, path = null, last = false) => {
        if (!last && steps.length >= MAX_STEPS) { dropped++; return; }
        steps.push({
            text, at, path,
            seen: [...seen],
            waiting: waiting.map((w) => w.node),
            tree: visits.map((v) => v.via).filter((e) => e !== null),
            badges: new Map(stack ? visits.map((v, i) => [v.node, i + 1]) : [...depth].filter(([n]) => seen.has(n) || waiting.some((w) => w.node === n)))
        });
    };
    add(`Put ${who(start)} ${stack ? 'on the stack' : 'in the queue'}.`, null);

    while (waiting.length) {
        const now = waiting.shift();
        const took = `Take ${who(now.node)} from the ${stack ? 'top of the stack' : 'front of the queue'}.`;
        if (seen.has(now.node)) { add(`${took} It was visited already, so drop it.`, now.node); continue; }
        seen.add(now.node);
        visits.push(now);
        via.set(now.node, now.via);
        if (kind === 'fewest' && now.node === end) break;
        const found = [];
        for (const [to, edge] of near(now.node)) {
            if (stack ? seen.has(to) : depth.has(to)) continue;
            if (!stack) depth.set(to, now.depth + 1);
            found.push({ node: to, via: edge, depth: now.depth + 1 });
        }
        waiting = stack ? [...found, ...waiting] : [...waiting, ...found];
        const names = [...new Set(found.map((f) => who(f.node)))];
        add(`${took} ${names.length ? `${stack ? 'Not visited yet' : 'New'} from here: ${some(names)}. ${stack ? (names.length > 1 ? 'They go on top.' : 'It goes on top.') : names.length > 1 ? 'They join the back.' : 'It joins the back.'}` : 'Nothing new from here.'}`, now.node);
    }

    const skipped = () => (dropped ? ` ${dropped.toLocaleString('en-US')} steps before this one are not shown.` : '');
    let path = null;
    if (kind === 'fewest') {
        if (seen.has(end)) {
            path = { nodes: [end], edges: [] };
            while (via.get(path.nodes[0]) !== null) {
                const e = via.get(path.nodes[0]);
                const { from, to } = graph.edges[e];
                path.edges.unshift(e);
                path.nodes.unshift(follow === 'out' ? from : follow === 'in' ? to : to === path.nodes[0] ? from : to);
            }
            waiting = [];
            const hops = path.edges.length;
            add(`Take ${who(end)} from the front of the queue. That is the goal: ${hops} ${hops === 1 ? 'hop' : 'hops'}, by way of ${some(path.nodes.map(who))}.${skipped()}`, end, path, true);
        } else add(`The queue is empty and ${who(end)} was never reached.${skipped()}`, null, null, true);
    } else add(`Nothing is waiting, so the search is over. It visited ${visits.length} of ${graph.nodes.length} nodes.${skipped()}`, null, null, true);
    return { steps, visits, path };
}
