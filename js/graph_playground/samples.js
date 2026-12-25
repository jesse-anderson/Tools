// The sample graphs and their starter queries. A graph is
// { nodes: [{ label, props }], edges: [{ from, to, type, props }] }.

import { KARATE_EDGE_PAIRS, KARATE_PUBLISHED_SPLIT } from '../algo_viz_common/karate.js';
import { DEPENDS_ON, PACKAGES, PACKAGES_DATE, PACKAGES_ROOT, PACKAGES_VERSION } from './sample-packages.js';
import { CYCLE, CYCLE_COMPOUNDS, EATS, GAS, GAS_COMPOUNDS, MAMMALS } from './sample-sourced.js';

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

const water = build((node, edge) => {
    const at = {};
    for (const [name, x, y] of [
        ['Intake', 0, 1], ['North', 1.1, 0], ['South', 1.1, 2], ['Mill', 2.3, 2],
        ['Hill', 2.3, 0], ['Ridge', 3.5, 0], ['Valve', 4.5, 1], ['Town', 5.7, 1]
    ]) at[name] = node('Junction', { name }, [x, y]);
    for (const [from, to, capacity] of [
        ['Intake', 'North', 8], ['North', 'Mill', 6], ['Mill', 'Valve', 6], ['Valve', 'Town', 15],
        ['Intake', 'South', 7], ['South', 'Mill', 5], ['North', 'Hill', 7], ['Hill', 'Ridge', 6],
        ['Ridge', 'Valve', 8]
    ]) edge(at[from], 'PIPE', at[to], { capacity });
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

/** Reactions as nodes. Every arrow points the way the material goes. */
function reactions(node, edge, compounds, list) {
    const at = new Map(compounds.map(([props, place]) => [props.name, node('Compound', props, place)]));
    for (const { props, uses, makes, place } of list) {
        const id = node('Reaction', props, place);
        for (const [name, amount] of uses) edge(at.get(name), 'INPUT_TO', id, { amount });
        for (const [name, amount] of makes) edge(id, 'PRODUCES', at.get(name), { amount });
    }
}

const cycle = build((node, edge) => {
    // The eight steps and what passes between them make the ring. The rest sit inside and outside it.
    const ring = (turn, r) => [4.4 + r * Math.sin(turn * Math.PI / 4), 4.4 - 1.12 * r * Math.cos(turn * Math.PI / 4)];
    const around = ['oxaloacetate', 'citrate', 'D-threo-isocitrate', '2-oxoglutarate', 'succinyl-CoA', 'succinate', 'fumarate', '(S)-malate'];
    const beside = { 'acetyl-CoA': [6.8, 0.2], H2O: [3.2, 3.4], CoA: [3.9, 5.6], 'H(+)': [4.4, 0], 'NAD(+)': [5, 4.6], NADH: [6, 3.7], CO2: [7.6, 7.4], GDP: [1.3, 7.7], phosphate: [2.2, 8.4], GTP: [3.5, 8.8], ubiquinone: [0, 5.1], ubiquinol: [0, 6.5] };
    const places = (name) => (around.includes(name) ? ring(around.indexOf(name), 3) : beside[name]);
    reactions(node, edge, CYCLE_COMPOUNDS.map(([name, formula, charge]) => [{ name, formula, charge }, places(name)]),
        CYCLE.map(([name, ec, rhea, uses, makes], i) => ({ props: { name, ec, rhea }, uses, makes, place: ring(i + 0.5, 3) })));
});

const gas = build((node, edge) => reactions(node, edge, GAS_COMPOUNDS.map(([name, formula]) => [{ name, formula }]),
    GAS.map(([name, heat, uses, makes]) => ({ props: { name, heat }, uses, makes }))));

const foodWeb = build((node, edge) => {
    const groups = new Map();
    const group = (name, rank, above) => {
        if (!groups.has(name)) { groups.set(name, node('Group', { name, rank })); if (above) edge(groups.get(name), 'PART_OF', above()); }
        return groups.get(name);
    };
    const animals = MAMMALS.map(([name, species, plants]) => node('Animal', { name, species, plants }));
    MAMMALS.forEach(([, , , family, order], i) => edge(animals[i], 'BELONGS_TO', group(family, 'family', () => group(order, 'order', () => group('Mammalia', 'class')))));
    for (const [eater, eaten] of EATS) edge(animals[eater], 'EATS', animals[eaten]);
});

const karate = build((node, edge) => {
    for (let i = 0; i < KARATE_PUBLISHED_SPLIT.length; i++) {
        node('Member', { name: String(i + 1), side: KARATE_PUBLISHED_SPLIT[i] === 0 ? 'Mr. Hi' : 'Officer' });
    }
    for (const [u, v] of KARATE_EDGE_PAIRS) edge(Math.min(u, v), 'TIE', Math.max(u, v));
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
        id: 'water', name: 'Water network', ...water,
        about: 'An invented town water main from Intake to Town. Each PIPE carries a numeric capacity in liters per second, and water flows along the arrows.',
        queries: [
            { title: 'Pipes leaving Intake', text: "MATCH (:Junction {name: 'Intake'})-[p:PIPE]->(j:Junction)\nRETURN j.name, p.capacity\nORDER BY p.capacity DESC, j.name",
                notice: 'Two mains leave Intake, feeding the north and south branches.' },
            { title: 'Every pipe by capacity', text: 'MATCH (a:Junction)-[p:PIPE]->(b:Junction)\nRETURN a.name, b.name, p.capacity\nORDER BY p.capacity, a.name, b.name',
                notice: 'Sorting from smallest to largest shows the narrowest pipes first.' },
            { title: 'Two-hop paths from Intake', text: "MATCH (:Junction {name: 'Intake'})-[a:PIPE]->(mid:Junction)-[b:PIPE]->(end:Junction)\nRETURN mid.name, end.name, a.capacity, b.capacity\nORDER BY mid.name, end.name",
                notice: 'Mill appears twice because both North and South feed into it.' },
            { title: 'Junctions with two incoming pipes', text: 'MATCH (a:Junction)-[:PIPE]->(j:Junction)<-[:PIPE]-(b:Junction)\nWHERE a.name < b.name\nRETURN j.name, a.name, b.name\nORDER BY j.name',
                notice: 'Using < keeps each merging pair once. Both Mill and Valve join two upstream branches.' },
            { title: 'Every junction Intake can feed', text: "MATCH (:Junction {name: 'Intake'})-[:PIPE*]->(j:Junction)\nRETURN DISTINCT j.name\nORDER BY j.name",
                notice: 'The star follows any number of pipes downstream, reaching all seven other junctions.' }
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
    },
    {
        id: 'cycle', name: 'Citric acid cycle', ...cycle,
        about: 'Eight reactions that cells use to burn acetyl-CoA. Compounds and reactions are both nodes, since a reaction has more than two ends. From Rhea and ChEBI (CC BY 4.0), in the direction the cycle runs.',
        queries: [
            { title: 'What one reaction takes and makes', text: "MATCH (a:Compound)-[i:INPUT_TO]->(r:Reaction {name: 'Citrate synthase'})-[p:PRODUCES]->(b:Compound)\nRETURN a.name, r.name, b.name",
                notice: 'Three inputs and three products give nine rows, one for each pairing. A row is a path, not a whole reaction.' },
            { title: 'Around the cycle', text: "MATCH (a:Compound {name: 'oxaloacetate'})-[:INPUT_TO|PRODUCES*16]->(a)\nRETURN a.name",
                notice: 'Sixteen steps and back to the start, through all eight reactions. There is exactly one way to do it. The SQL tab says why SQL has no short form of this.' },
            { title: 'The same trip in fewer steps', text: "MATCH (a:Compound {name: 'oxaloacetate'})-[:INPUT_TO|PRODUCES*12]->(a)\nRETURN a.name",
                notice: 'This one cuts across through CoA, made by one step and used by another. The graph allows it and the carbon does not go that way, so a path here means shares a compound with, not turns into.' },
            { title: 'Where NADH is made', text: "MATCH (r:Reaction)-[:PRODUCES]->(:Compound {name: 'NADH'})\nRETURN r.name, r.ec\nORDER BY r.name",
                notice: 'Three of the eight steps. NADH carries much of the energy on to what comes next in the cell.' },
            { title: 'Where carbon leaves', text: "MATCH (a:Compound)-[:INPUT_TO]->(r:Reaction)-[:PRODUCES]->(:Compound {name: 'CO2'})\nRETURN r.name, a.name, a.formula\nORDER BY r.name, a.name",
                notice: 'Two carbons come in with acetyl-CoA and two leave as carbon dioxide, in two separate steps.' },
            { title: 'Compounds in the most reactions', text: 'MATCH (c:Compound)-[:INPUT_TO|PRODUCES]-(r:Reaction)\nRETURN c.name, count(*) AS reactions\nORDER BY reactions DESC, c.name\nLIMIT 3',
                notice: 'The helpers come first. Anyone drawing a map of metabolism has to decide what to do about them.' }
        ]
    },
    {
        id: 'gas', name: 'Synthesis gas', ...gas,
        about: 'How natural gas becomes hydrogen, ammonia and methanol, in eight reactions. Heat is in kJ per mole as the reaction is written, and below zero means heat is given off. From two open-access papers, listed under View Licenses.',
        queries: [
            { title: 'Ways to make hydrogen', text: "MATCH (r:Reaction)-[p:PRODUCES]->(:Compound {name: 'hydrogen'})\nRETURN r.name, p.amount, r.heat\nORDER BY p.amount DESC, r.name",
                notice: 'The amount is on the relationship, because it belongs to this compound in this reaction.' },
            { title: 'From methane to ammonia', text: "MATCH (:Compound {name: 'methane'})-[:INPUT_TO]->(a:Reaction)-[:PRODUCES]->(c:Compound)-[:INPUT_TO]->(b:Reaction)-[:PRODUCES]->(:Compound {name: 'ammonia'})\nRETURN a.name, c.name, b.name",
                notice: 'Two routes in two reactions. A path follows one ingredient, so it says nothing about the nitrogen that is also needed.' },
            { title: 'Reactions that give off heat', text: 'MATCH (r:Reaction)\nWHERE r.heat < 0\nRETURN r.name, r.heat\nORDER BY r.heat',
                notice: 'The three reforming reactions are missing. They take heat in, so something has to supply it.' },
            { title: 'What carbon monoxide leads to', text: "MATCH (:Compound {name: 'carbon monoxide'})-[:INPUT_TO|PRODUCES*]->(c:Compound)\nRETURN DISTINCT c.name\nORDER BY c.name",
                notice: 'Ammonia is listed and holds no carbon. The path to it runs through hydrogen. The feeds, such as methane, are not listed, because nothing here makes them.' },
            { title: 'Made by one, used by another', text: 'MATCH (a:Reaction)-[:PRODUCES]->(c:Compound)-[:INPUT_TO]->(b:Reaction)\nRETURN c.name, count(*) AS pairs\nORDER BY pairs DESC, c.name',
                notice: 'Hydrogen and carbon monoxide are the crossing points. Together they are synthesis gas.' }
        ]
    },
    {
        id: 'foodweb', name: 'Serengeti food web', ...foodWeb,
        about: `The ${MAMMALS.length} mammals in a published Serengeti food web, who eats whom, and how they are classified. The study also has 129 plants, given here as a count for each animal. From Baskerville and others, 2011 (CC BY 4.0).`,
        queries: [
            { title: 'What lions eat', text: "MATCH (:Animal {name: 'Lion'})-[:EATS]->(b:Animal)\nRETURN b.name, b.species\nORDER BY b.name",
                notice: 'Lions are on their own list. The study records lions eating lions, and a relationship may start and end at one node.' },
            { title: 'Three levels of eating', text: 'MATCH (a:Animal)-[:EATS]->(b:Animal)-[:EATS]->(c:Animal)\nWHERE a <> b AND b <> c\nRETURN DISTINCT a.name, b.name\nORDER BY a.name, b.name',
                notice: 'Only two hunters here eat other hunters.' },
            { title: 'Who competes with the cheetah', text: "MATCH (:Animal {name: 'Cheetah'})-[:EATS]->(prey:Animal)<-[:EATS]-(other:Animal)\nRETURN other.name, count(*) AS shared\nORDER BY shared DESC, other.name",
                notice: 'Two arrows into the same node. Ecologists call this competing for prey, and it is the same pattern as two people who know the same person.' },
            { title: 'Hunters of one whole order', text: "MATCH (a:Animal)-[:EATS]->(b:Animal)-[:BELONGS_TO]->(:Group)-[:PART_OF*]->(:Group {name: 'Artiodactyla'})\nRETURN a.name, count(*) AS kinds\nORDER BY kinds DESC, a.name",
                notice: 'One pattern uses the food web and the family tree together. The star climbs the tree however many ranks it has.' },
            { title: 'Relatives of the giraffe', text: "MATCH (:Animal {name: 'Giraffe'})-[:BELONGS_TO]->(:Group)-[:PART_OF]->(o:Group)<-[:PART_OF]-(:Group)<-[:BELONGS_TO]-(b:Animal)\nRETURN o.name, b.name\nORDER BY b.name",
                notice: 'Up two levels and down two, which reaches everything in the same order outside its own family.' },
            { title: 'The widest plant diets', text: 'MATCH (a:Animal)\nWHERE a.plants > 25\nRETURN a.name, a.plants\nORDER BY a.plants DESC',
                notice: 'The hyraxes eat more kinds of plant than the elephant does. Part of that may be how closely each animal was studied.' }
        ]
    },
    {
        id: 'karate', name: 'Karate club', ...karate,
        about: "The 34 members and 78 friendships of Zachary's 1977 karate club, with the side each member joined (Mr. Hi or Officer) when the club split. TIE arrows point from the lower member number to the higher only for storage; the direction carries no meaning. Member 12 has a single tie, to member 1.",
        algoDefaults: {
            algorithm: 'st_min_cut',
            sourceNode: 0,
            targetNode: 33,
            orientation: 'UNDIRECTED',
            assumeUnitWeight: true
        },
        queries: [
            { title: 'Most connected members', text: 'MATCH (m:Member)-[:TIE]-(other:Member)\nRETURN m.name, m.side, count(*) AS ties\nORDER BY ties DESC, m.name\nLIMIT 10',
                notice: 'Member 34 (the club officer, 17 ties) and member 1 (Mr. Hi, 16 ties) sit at the center of the two sides. Patterns leave the arrow off because stored direction has no meaning here.' },
            { title: 'Ties across the split', text: "MATCH (a:Member {side: 'Mr. Hi'})-[:TIE]-(b:Member {side: 'Officer'})\nRETURN a.name, b.name\nORDER BY a.name, b.name",
                notice: 'Eleven ties crossed between the two sides when the club split. Compare that with the 10-link s-t minimum cut between members 1 and 34 in the Algorithms tab.' },
            { title: 'Members tied to both leaders', text: "MATCH (:Member {name: '1'})-[:TIE]-(m:Member)-[:TIE]-(:Member {name: '34'})\nRETURN m.name, m.side\nORDER BY m.name",
                notice: 'Four members (9, 14, 20 and 32) had direct ties to both leaders: three went with Mr. Hi and one went with the officer.' },
            { title: "Member 9's ties", text: "MATCH (:Member {name: '9'})-[:TIE]-(other:Member)\nRETURN other.name, other.side\nORDER BY other.side, other.name",
                notice: 'Member 9 had three ties to the officer side and only two to Mr. Hi, yet went with Mr. Hi when the club split.' },
            { title: 'Least connected members', text: 'MATCH (m:Member)-[:TIE]-(other:Member)\nRETURN m.name, m.side, count(*) AS ties\nORDER BY ties, m.name\nLIMIT 10',
                notice: 'Member 12 is the only member with a single tie (to member 1), which is why a global minimum cut separates member 12 alone.' }
        ]
    }
];

/** The text a node is drawn with. */
export function nodeName(node) {
    const name = node.props?.name ?? Object.values(node.props ?? {}).find((v) => v !== null);
    return name === undefined ? node.label : String(name);
}
