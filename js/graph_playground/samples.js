// The sample graphs and their starter queries. A graph is
// { nodes: [{ label, props }], edges: [{ from, to, type, props }] }.

import { DEPENDS_ON, PACKAGES, PACKAGES_DATE, PACKAGES_ROOT, PACKAGES_VERSION } from './sample-packages.js';

function build(define) {
    const nodes = [];
    const edges = [];
    const places = [];
    const node = (label, props, at) => { nodes.push({ label, props }); places.push(at ?? null); return nodes.length - 1; };
    const edge = (from, type, to, props = {}) => { edges.push({ from, to, type, props }); };
    define(node, edge);
    return { graph: { nodes, edges }, places: places.some(Boolean) ? places : null };
}

const social = build((node, edge) => {
    const [ana, ben, cleo, dev, eli, fay, gus, hana] = [['Ana', 34], ['Ben', 41], ['Cleo', 29], ['Dev', 37], ['Eli', null], ['Fay', 52], ['Gus', 23], ['Hana', 45]]
        .map(([name, age]) => node('Person', age === null ? { name } : { name, age }));
    const [harbor, mill, lake] = [['Harborview', 'coast'], ['Millbrook', 'inland'], ['Lakeside', 'lake']].map(([name, region]) => node('City', { name, region }));
    for (const [a, b, since] of [[ana, ben, 2015], [ana, cleo, 2019], [ben, dev, 2012], [cleo, dev, 2021], [dev, eli, 2018], [eli, ana, 2020],
        [fay, ben, 2009], [gus, cleo, 2022], [gus, hana, 2023], [hana, fay, 2011], [fay, gus, 2022], [dev, ben, 2012]]) edge(a, 'KNOWS', b, { since });
    for (const [a, c] of [[ana, harbor], [ben, harbor], [cleo, mill], [dev, mill], [eli, lake], [fay, lake], [gus, mill], [hana, harbor]]) edge(a, 'LIVES_IN', c);
});

const transit = build((node, edge) => {
    const at = {};
    for (const [name, x, y, zone] of [['Airport', 0, 0, 3], ['Northgate', 1, 0, 2], ['Museum', 2, 1, 1], ['Central', 3, 2, 1], ['Market', 4, 3, 1], ['Southport', 5, 4, 2], ['Beach', 6, 4, 3],
        ['Hilltop', 0, 4, 3], ['University', 1, 3, 2], ['Riverside', 2, 2.5, 1], ['Stadium', 4, 1, 2], ['East End', 5, 0.5, 2], ['Gardens', 6, 1.5, 3], ['Harbor', 5.5, 2.8, 2]]) at[name] = node('Station', { name, zone }, [x, y]);
    const line = (name, stops) => { for (let i = 1; i < stops.length; i++) edge(at[stops[i - 1][0]], 'CONNECTS', at[stops[i][0]], { line: name, minutes: stops[i][1] }); };
    line('Red', [['Airport'], ['Northgate', 6], ['Museum', 5], ['Central', 3], ['Market', 3], ['Southport', 5], ['Beach', 4]]);
    line('Blue', [['Hilltop'], ['University', 7], ['Riverside', 4], ['Central', 3], ['Stadium', 4], ['East End', 5]]);
    line('Green', [['East End'], ['Gardens', 4], ['Harbor', 5], ['Southport', 4]]);
    line('Express', [['Airport'], ['Central', 25]]);
});

const workbook = build((node, edge) => {
    const at = {};
    const sheets = Object.fromEntries(['Inputs', 'Costs', 'Summary'].map((name) => [name, node('Sheet', { name })]));
    for (const [sheet, ref, holds, value, formula] of [
        ['Inputs', 'B2', 'Units a month', 120], ['Inputs', 'B3', 'Price', 45], ['Inputs', 'B4', 'Waste rate', 0.08], ['Inputs', 'B5', 'Staff', 3], ['Inputs', 'B6', 'Rent', 900],
        ['Costs', 'B2', 'Fixed costs', 1500, '=Inputs!B6+200*Inputs!B5'], ['Costs', 'B3', 'Materials', 1440, '=Inputs!B2*12'],
        ['Costs', 'B4', 'Costs before waste', 2940, '=B2+B3'], ['Costs', 'B5', 'Waste', 235.2, '=B4*Inputs!B4'],
        ['Summary', 'B2', 'Sales', 5400, '=Inputs!B2*Inputs!B3'], ['Summary', 'B3', 'All costs', 3175.2, '=Costs!B4+Costs!B5'],
        ['Summary', 'B4', 'Profit', 2224.8, '=B2-B3'], ['Summary', 'B5', 'Margin', 0.412, '=B4/B2']
    ]) {
        at[`${sheet}!${ref}`] = node('Cell', { name: `${sheet}!${ref}`, holds, value, ...(formula ? { formula } : {}) });
        edge(at[`${sheet}!${ref}`], 'ON_SHEET', sheets[sheet]);
        const refs = new Set((formula ?? '').match(/(?:\w+!)?[A-Z]\d+/g) ?? []);
        for (const r of refs) edge(at[`${sheet}!${ref}`], 'REFERS_TO', at[r.includes('!') ? r : `${sheet}!${r}`]);
    }
});

const packages = build((node, edge) => {
    for (const [name, version, license] of PACKAGES) node('Package', { name, version, license });
    for (const [from, to, range] of DEPENDS_ON) edge(from, 'DEPENDS_ON', to, { range });
});

export const SAMPLES = [
    {
        id: 'social', name: 'Social network', ...social,
        about: 'Eight invented people, who knows whom, and where they live. KNOWS has a direction: Ana knows Ben says nothing about whether Ben knows Ana.',
        queries: [
            { title: 'Who knows whom', text: 'MATCH (a:Person)-[:KNOWS]->(b:Person)\nRETURN a.name, b.name',
                notice: 'One arrow in the pattern, one row for every arrow in the graph that fits it.' },
            { title: 'Friends of friends', text: "MATCH (a:Person {name: 'Ana'})-[:KNOWS]->(b:Person)-[:KNOWS]->(c:Person)\nRETURN b.name AS through, c.name AS reaches\nORDER BY reaches, through",
                notice: 'Dev appears twice, because two different paths lead there. A row is a path that fits, not a person.' },
            { title: 'Two people who know the same person', text: 'MATCH (a:Person)-[:KNOWS]->(b:Person)<-[:KNOWS]-(c:Person)\nRETURN a.name, b.name, c.name',
                notice: 'Nobody is paired with themselves, because one match never uses a relationship twice. Open the SQL tab to see the line that has to say so.' },
            { title: 'A circle of three', text: 'MATCH (a:Person)-[:KNOWS]->(b:Person)-[:KNOWS]->(c:Person)-[:KNOWS]->(a)\nRETURN a.name, b.name, c.name',
                notice: 'Using a twice makes the path return to its start. There is one circle, and it shows up three times, once from each person in it.' },
            { title: 'Who is known by the most people', text: 'MATCH (a:Person)-[:KNOWS]->(b:Person)\nRETURN b.name AS person, count(*) AS known_by\nORDER BY known_by DESC, person',
                notice: 'There is no GROUP BY. Cypher groups by whatever you return that is not a summary. Choose a row to see every match it counts.' },
            { title: 'Who has no age on record', text: 'MATCH (p:Person)\nWHERE NOT p.age > 30\nRETURN p.name, p.age',
                notice: 'Eli is missing. With no age, the comparison is neither true nor false, so NOT does not rescue it. Add OR p.age IS NULL.' }
        ]
    },
    {
        id: 'transit', name: 'Transit map', ...transit,
        about: 'An invented city with three lines and an airport express. Trains run both ways, so these queries leave the arrow off.',
        queries: [
            { title: 'One stop from Central', text: "MATCH (:Station {name: 'Central'})-[c:CONNECTS]-(s:Station)\nRETURN s.name, c.line, c.minutes\nORDER BY c.minutes, s.name",
                notice: 'A pattern without an arrow matches in either direction.' },
            { title: 'Where to change lines', text: 'MATCH (:Station)-[a:CONNECTS]-(s:Station)-[b:CONNECTS]-(:Station)\nWHERE a.line < b.line\nRETURN DISTINCT s.name, a.line, b.line\nORDER BY s.name',
                notice: 'Using < and not <> keeps each pair of lines once.' },
            { title: 'Within two stops of Museum', text: "MATCH (:Station {name: 'Museum'})-[:CONNECTS*1..2]-(s:Station)\nRETURN DISTINCT s.name\nORDER BY s.name",
                notice: 'The star lets one relationship stand for a walk, here of one or two steps.' },
            { title: 'Airport to Central', text: "MATCH (:Station {name: 'Airport'})-[a:CONNECTS]-(x:Station)-[b:CONNECTS]-(y:Station)-[c:CONNECTS]-(:Station {name: 'Central'})\nRETURN x.name, y.name, a.minutes, b.minutes, c.minutes",
                notice: 'Three stops take 14 minutes. The express is a single hop and takes 25. Fewest hops is not the same as fastest.' }
        ]
    },
    {
        id: 'workbook', name: 'Workbook formulas', ...workbook,
        about: 'An invented three-sheet budget. Every cell is a node, and a formula points to the cells it reads.',
        queries: [
            { title: 'What a total reads', text: "MATCH (c:Cell {name: 'Summary!B4'})-[:REFERS_TO]->(input:Cell)\nRETURN input.name, input.holds, input.value",
                notice: 'One step only. The cells those cells read are another step away.' },
            { title: 'What breaks if I change this', text: "MATCH (c:Cell {name: 'Inputs!B2'})<-[:REFERS_TO]-(uses:Cell)\nRETURN uses.name, uses.holds, uses.formula",
                notice: 'Same relationship, arrow reversed. That is the question people ask before they edit a cell.' },
            { title: 'Every typed number behind Margin', text: "MATCH (c:Cell {name: 'Summary!B5'})-[:REFERS_TO*]->(input:Cell)\nWHERE input.formula IS NULL\nRETURN DISTINCT input.name, input.holds, input.value\nORDER BY input.name",
                notice: 'A star with no numbers goes as far as it can. In SQL this takes a recursive query. Compare the two in the SQL tab.' },
            { title: 'Formulas that cross sheets', text: 'MATCH (s:Sheet)<-[:ON_SHEET]-(c:Cell)-[:REFERS_TO]->(d:Cell)-[:ON_SHEET]->(t:Sheet)\nWHERE s <> t\nRETURN c.name, c.formula, d.name',
                notice: 'Two nodes can be compared directly, with no id column in sight.' },
            { title: 'Numbers typed in by hand', text: 'MATCH (c:Cell)\nWHERE c.formula IS NULL\nRETURN c.name, c.holds, c.value',
                notice: 'A missing property is null, so there is no need to store an empty one.' }
        ]
    },
    {
        id: 'packages', name: 'Package dependencies', ...packages,
        about: `What npm installed for ${PACKAGES_ROOT} ${PACKAGES_VERSION} on ${PACKAGES_DATE}: ${PACKAGES.length} packages. Real data, from the public npm registry, and a snapshot that will age.`,
        queries: [
            { title: 'What express asks for', text: "MATCH (:Package {name: 'express'})-[d:DEPENDS_ON]->(p:Package)\nRETURN p.name, p.version, d.range\nORDER BY p.name",
                notice: 'The range is on the relationship, because it belongs to neither package alone.' },
            { title: 'Who needs ms', text: "MATCH (p:Package)-[:DEPENDS_ON]->(:Package {name: 'ms'})\nRETURN p.name, p.version",
                notice: 'Step through it twice, starting from each end. The answer is the same and the work is not.' },
            { title: 'Three steps down', text: "MATCH (:Package {name: 'express'})-[:DEPENDS_ON]->(a:Package)-[:DEPENDS_ON]->(b:Package)-[:DEPENDS_ON]->(c:Package)\nRETURN DISTINCT c.name\nORDER BY c.name",
                notice: 'A pattern like this has a fixed length. The next one does not.' },
            { title: 'What stops working without ms', text: "MATCH (p:Package)-[:DEPENDS_ON*]->(:Package {name: 'ms'})\nRETURN DISTINCT p.name\nORDER BY p.name",
                notice: 'Any number of steps, so this finds the packages that never mention ms and need it all the same.' },
            { title: 'Most needed packages', text: 'MATCH (p:Package)-[:DEPENDS_ON]->(q:Package)\nRETURN q.name, count(*) AS needed_by\nORDER BY needed_by DESC, q.name\nLIMIT 10',
                notice: 'Counting arrows that come in is the simplest measure of importance in a graph.' },
            { title: 'Licenses other than MIT', text: "MATCH (p:Package)\nWHERE p.license <> 'MIT'\nRETURN p.name, p.license\nORDER BY p.license, p.name",
                notice: 'A pattern can be a single node. Then Cypher and SQL look much the same.' }
        ]
    }
];

/** The text a node is drawn with. */
export function nodeName(node) {
    const name = node.props?.name ?? Object.values(node.props ?? {}).find((v) => v !== null);
    return name === undefined ? node.label : String(name);
}
