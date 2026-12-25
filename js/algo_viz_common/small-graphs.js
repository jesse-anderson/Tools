// Small made-up graphs shared by Graph Clustering and Graph Playground.
// Nodes are listed in drawing order, links as [from, to] or [from, to, capacity].

// Two triangles joined by C-D, with G hanging off F.
export const TOY_NODES = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
export const TOY_LINKS = [
    ['A', 'B'], ['B', 'C'], ['C', 'A'], ['C', 'D'], ['D', 'E'], ['E', 'F'], ['F', 'D'],
    ['F', 'G']
];
// Starting positions for the drifting rounds, in the order of TOY_NODES.
export const TOY_START = [0.2, -0.9, -0.1, 0.8, -0.6, 1, -0.4];

// An office of 16: sales S1 to S6, engineering E1 to E6, a night crew N1 to N3,
// and one new hire who only knows E3.
export const OFFICE_NODES = [
    'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'E1', 'E2', 'E3', 'E4', 'E5', 'E6',
    'N1', 'N2', 'N3', 'New'
];
export const OFFICE_LINKS = [
    ['S1', 'S3'], ['S1', 'S6'], ['S1', 'N1'], ['S2', 'S3'], ['S2', 'S4'], ['S2', 'S5'],
    ['S2', 'S6'], ['S2', 'E1'], ['S3', 'S5'], ['S3', 'S6'], ['S4', 'S5'], ['S4', 'S6'],
    ['S4', 'E4'], ['S4', 'N2'], ['S5', 'S6'], ['S5', 'E5'], ['E1', 'E2'], ['E1', 'E3'],
    ['E1', 'E4'], ['E1', 'E5'], ['E1', 'E6'], ['E2', 'E3'], ['E2', 'E4'], ['E2', 'E6'],
    ['E3', 'E5'], ['E3', 'E6'], ['E3', 'New'], ['E4', 'E5'], ['E5', 'E6'], ['N1', 'N2'],
    ['N1', 'N3'], ['N2', 'N3']
];

// Two triangles with strong links inside and two weak links between them.
export const TRIANGLE_NODES = ['A', 'B', 'C', 'D', 'E', 'F'];
export const TRIANGLE_LINKS = [
    ['A', 'B', 3], ['B', 'C', 3], ['C', 'A', 3], ['C', 'D', 1], ['B', 'E', 1], ['D', 'E', 3],
    ['E', 'F', 3], ['F', 'D', 3]
];
