// Runs the force-directed layout off the page thread, so a big graph never
// freezes the UI. The algorithm itself is in graph-layout.js and is shared with
// the page (the page uses it directly for small graphs). One message in, the
// positions out, tagged with the request id so stale answers can be dropped.

import { layout } from './graph-layout.js';

self.addEventListener('message', ({ data: { id, n, edges, places } }) => {
    // The layout only needs how many nodes there are and which ends each edge joins.
    const graph = { nodes: { length: n }, edges: edges.map(([from, to]) => ({ from, to })) };
    self.postMessage({ id, at: layout(graph, places) });
});
