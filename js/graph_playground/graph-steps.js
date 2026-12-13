// Turns the engine's event list into steps a reader can follow. Pure.

const [CHECK, TRY, USED, WRONG_EDGE, WRONG_NODE, WHERE_FAILS, BOUND, BACK, ROW, STEP, END] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/**
 * Each step is { kind, text, part, path, node, edge }. part is the pattern
 * part being tested ({ kind: 'node' | 'rel', index } in written order) and
 * path is what is walked after the step: { nodes, edges } from where the search
 * started. A step that covers several starting nodes lists them in also.
 */
export function readSteps(result, text, graph, name) {
    const { events = new Uint32Array(0), nodeSpans, relSpans, startedLast } = result;
    const places = nodeSpans.length;
    const written = (i) => (startedLast ? places - 1 - i : i);
    const hop = (h) => (startedLast ? places - 2 - h : h);
    const part = (i) => text.slice(...nodeSpans[written(i)]);
    const along = (h) => text.slice(...relSpans[hop(h)]);
    const who = (n) => name(graph.nodes[n]);
    const returns = text.slice(text.search(/\bRETURN\b/i));
    const rowText = /\b(count|sum|avg|min|max)\s*\(/i.test(returns) ? 'The whole pattern fits. It is added to its group.'
        : /^RETURN\s+DISTINCT\b/i.test(returns) ? 'The whole pattern fits. It becomes a row, unless the same row is there already.' : 'The whole pattern fits. It becomes a row.';

    const steps = [];
    let nodes = [];
    let edges = [];
    const entered = [];   // How long the path was when each place was filled.
    const add = (kind, sentence, at, node = null, edge = null) => steps.push({ kind, text: sentence, part: at, node, edge, path: { nodes: [...nodes], edges: [...edges] } });

    /** The verdict on putting a node in a place. Returns false if there is none to read. */
    function verdict(kind, lead, place, node, edge) {
        const at = { kind: 'node', index: written(place) };
        if (kind === WRONG_NODE) add('no', `${lead} ${who(node)} does not fit ${part(place)}.`, at, node, edge);
        else if (kind === WHERE_FAILS) add('no', `${lead} ${who(node)} fits ${part(place)}, but WHERE is not true here.`, at, node, edge);
        else if (kind === BOUND) {
            // The end of a walk is on the path already.
            if (edge !== null || !nodes.length) nodes.push(node);
            if (edge !== null) edges.push(edge);
            entered[place] = edges.length;
            add('yes', `${lead} ${who(node)} fits ${part(place)}.`, at, node, edge);
        } else return false;
        return true;
    }

    for (let i = 0; i < events.length; i += 3) {
        const [kind, depth, length, node, edge] = [events[i] & 255, (events[i] >>> 8) & 255, events[i] >>> 16, events[i + 1], events[i + 2]];
        // Without the event after it, one of these has no verdict: the recording was cut off here.
        const next = i + 3 < events.length ? events[i + 3] & 255 : null;
        if ((kind === CHECK || kind === TRY || kind === END) && next === null) break;

        if (kind === CHECK) {
            [nodes, edges] = [[], []];
            if (verdict(next, `Look at ${who(node)}.`, 0, node, null)) steps.at(-1).first = true;
            i += 3;
        } else if (kind === TRY) {
            nodes.length = length + 1;
            edges.length = length;
            const from = nodes[length];
            const e = graph.edges[edge];
            const lead = e.from === from ? `From ${who(from)}, try ${e.type} to ${who(node)}.` : `From ${who(from)}, try ${e.type} back to ${who(node)}.`;
            const rel = { kind: 'rel', index: hop(depth) };
            if (next === USED) add('no', `${lead} This path already uses that relationship, so it is skipped.`, rel, node, edge);
            else if (next === WRONG_EDGE) add('no', `${lead} The relationship does not fit ${along(depth)}.`, rel, node, edge);
            else if (next === STEP) {
                nodes.push(node);
                edges.push(edge);
                add('yes', `${lead} That is step ${edges.length - entered[depth]} of the walk along ${along(depth)}.`, rel, node, edge);
            } else verdict(next, lead, depth + 1, node, edge);
            i += 3;
        } else if (kind === END) {
            const taken = edges.length - entered[depth];
            verdict(next, taken ? `The walk could stop at ${who(node)}.` : `A walk of no steps stays at ${who(node)}.`, depth + 1, node, null);
            i += 3;
        } else if (kind === BACK) {
            const same = nodes.length === length + 1;
            nodes.length = length + 1;
            edges.length = length;
            add('back', same ? `Now see whether the walk can go on from ${who(node)}.` : `Nothing more to try there. Back to ${who(node)}.`, { kind: 'node', index: written(depth) }, node);
        } else if (kind === ROW) add('row', rowText, null, node);
    }
    return fold(steps, who, part(0));
}

/** Turn a run of starting nodes that do not fit into one step. */
function fold(steps, who, wanted) {
    const out = [];
    for (let i = 0; i < steps.length; i++) {
        const misses = (s) => s?.first && s.kind === 'no';
        let end = i;
        while (misses(steps[end])) end++;
        if (end - i < 3) { out.push(steps[i]); continue; }
        const nodes = steps.slice(i, end).map((s) => s.node);
        const names = nodes.slice(0, 3).map(who).join(', ');
        out.push({ ...steps[i], also: nodes, text: `None of these ${nodes.length} nodes can start a match for ${wanted}: ${names}${nodes.length > 3 ? ` and ${nodes.length - 3} more` : ''}.` });
        i = end - 1;
    }
    return out;
}
