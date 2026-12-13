// Turns the engine's event list into steps a reader can follow. Pure.

const [CHECK, TRY, USED, WRONG_EDGE, WRONG_NODE, WHERE_FAILS, BOUND, BACK, ROW] = [0, 1, 2, 3, 4, 5, 6, 7, 8];

/**
 * Each step is { kind, text, part, path, node, edge }. part is the pattern
 * part being tested ({ kind: 'node' | 'rel', index } in written order) and
 * path is what is bound after the step: { nodes, edges } from where the search
 * started.
 */
export function readSteps(result, text, graph, name) {
    const { events = new Uint32Array(0), nodeSpans, relSpans, startedLast } = result;
    const places = nodeSpans.length;
    const written = (i) => (startedLast ? places - 1 - i : i);
    const hop = (h) => (startedLast ? places - 2 - h : h);
    const part = (i) => text.slice(...nodeSpans[written(i)]);
    const who = (n) => name(graph.nodes[n]);
    const distinct = /\bRETURN\s+DISTINCT\b/i.test(text);

    const steps = [];
    let nodes = [];
    let edges = [];
    const add = (kind, sentence, at, node = null, edge = null) => steps.push({ kind, text: sentence, part: at, node, edge, path: { nodes: [...nodes], edges: [...edges] } });

    for (let i = 0; i < events.length; i += 3) {
        const [kind, depth, node, edge] = [events[i] & 255, events[i] >>> 8, events[i + 1], events[i + 2]];
        if (kind === CHECK || kind === TRY) {
            // The verdict is the next event. Without one, the recording was cut off here.
            if (i + 3 >= events.length) break;
            const verdict = events[i + 3] & 255;
            i += 3;
            const place = kind === CHECK ? 0 : depth + 1;
            nodes.length = place;
            edges.length = Math.max(place - 1, 0);
            const nodePart = { kind: 'node', index: written(place) };
            let lead = `Look at ${who(node)}.`;
            if (kind === TRY) {
                const e = graph.edges[edge];
                lead = e.from === nodes[place - 1] ? `From ${who(nodes[place - 1])}, try ${e.type} to ${who(node)}.` : `From ${who(nodes[place - 1])}, try ${e.type} back to ${who(node)}.`;
            }
            if (verdict === USED) { add('no', `${lead} This path already uses that relationship, so it is skipped.`, { kind: 'rel', index: hop(depth) }, node, edge); continue; }
            if (verdict === WRONG_EDGE) { add('no', `${lead} The relationship does not fit ${text.slice(...relSpans[hop(depth)])}.`, { kind: 'rel', index: hop(depth) }, node, edge); continue; }
            if (verdict === WRONG_NODE) { add('no', `${lead} ${who(node)} does not fit ${part(place)}.`, nodePart, node, kind === TRY ? edge : null); continue; }
            if (verdict === WHERE_FAILS) { add('no', `${lead} ${who(node)} fits ${part(place)}, but WHERE is not true here.`, nodePart, node, kind === TRY ? edge : null); continue; }
            if (verdict === BOUND) {
                nodes.push(node);
                if (kind === TRY) edges.push(edge);
                add('yes', `${lead} ${who(node)} fits ${part(place)}.`, nodePart, node, kind === TRY ? edge : null);
            }
        } else if (kind === BACK) {
            nodes.length = depth + 1;
            edges.length = depth;
            add('back', `Nothing more to try there. Back to ${who(node)}.`, { kind: 'node', index: written(depth) }, node);
        } else if (kind === ROW) {
            add('row', distinct ? 'The whole pattern fits. It becomes a row, unless the same row is there already.' : 'The whole pattern fits. It becomes a row.', null, node);
        }
    }
    return steps;
}
