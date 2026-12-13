// Graph Playground (tools/graph-playground.html): lists and workbooks brought
// in from files, and graphs too large to draw whole.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { open, ask, cells, states } = require('./graph-playground-site.cjs');
const { readDownloadText } = require('./helpers.cjs');
const XLSX = require(path.join('..', '..', 'js', 'vendor', 'dataset_diff', 'xlsx.full.min.js'));

const csv = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const load = async (page, files) => { await page.click('#mineOpen'); await page.setInputFiles('#importFiles', files); };
const load2 = (page, files) => page.setInputFiles('#importFiles', files);
const current = (page) => page.evaluate(() => window.GraphPlayground.current().graph);

test('text files are split as they should be', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const { parseCsv } = window.GraphPlayground;
    return ['\uFEFFa;b\r\n"x; y";"say ""hi"""\r\n\r\n', 'a\tb\n1\t', 'a,b\n"two\nlines", 2 \n""', 'a,b\n"open', 'one\ntwo'].map((t) => parseCsv(t)).map((x) => [x.rows, x.unclosed]);
  });
  expect(r).toEqual([
    [[['a', 'b'], ['x; y', 'say "hi"']], false], [[['a', 'b'], ['1', '']], false], [[['a', 'b'], ['two\nlines', '2']], false],
    [[['a', 'b'], ['open']], true], [[['one'], ['two']], false]
  ]);
});

test('formulas are read for what they refer to', async ({ page }) => {
  await open(page);
  const cases = [
    ['A1+$B$2*C3', ['A1', 'B2', 'C3'], 0], ['SUM(A1:A3,Sheet2!B2)', ['A1:A3', 'Sheet2!B2'], 0], ["'My sheet'!A1+'It''s'!B2:C3", ['My sheet!A1', "It's!B2:C3"], 0],
    ['IF(A1>1,"B2 and ""C3""",LOG10(D4))', ['A1', 'D4'], 0], ['rate*2', ['Inputs!B4'], 0], ['loop+nothing', [], 2], ['SUM(B5:B2)', ['B2:B5'], 0], ['[1]Sheet1!A1+A2', ['A2'], 1], ["'[Book.xlsx]S'!A1", [], 1],
    ['Sales[Total]+A1', ['A1'], 1], ['ATAN2(A1,B1)+TRUE', ['A1', 'B1'], 0], ['INDIRECT("A1")+OFFSET(C1,1,1)', ['C1'], 2], ['Q1+FY2024!C5', ['Q1', 'FY2024!C5'], 0], ['SUM(C:C)', ['C1:C1048576'], 0], ['Été!A1', ['Été!A1'], 0]
  ];
  const got = await page.evaluate((list) => {
    const { references } = window.GraphPlayground;
    const names = new Map([['rate', 'Inputs!$B$4'], ['loop', 'loop']]);
    const col = (n) => (n > 26 ? col(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);
    return list.map(([f]) => {
      const { ranges, unread } = references(f, names);
      return [f, ranges.map((r) => `${r.sheet ? `${r.sheet}!` : ''}${col(r.c1)}${r.r1}${r.r1 === r.r2 && r.c1 === r.c2 ? '' : `:${col(r.c2)}${r.r2}`}`), unread];
    });
  }, cases);
  expect(got).toEqual(cases);
});

test('a workbook becomes the graph of its formulas', async ({ page }) => {
  await open(page);
  // The workbook sample, written out as a real file, has to come back as itself.
  const sample = await page.evaluate(() => window.GraphPlayground.SAMPLES.find((s) => s.id === 'workbook').graph);
  const book = XLSX.utils.book_new();
  const sheets = {};
  for (const { label, props } of sample.nodes) {
    if (label === 'Sheet') { sheets[props.name] = { '!ref': 'A1:C9' }; continue; }
    const [sheet, ref] = props.name.split('!');
    sheets[sheet][ref] = { t: 'n', v: props.value, ...(props.formula ? { f: props.formula.slice(1) } : {}) };
    sheets[sheet][`A${ref.slice(1)}`] = { t: 's', v: props.holds };
  }
  sheets.Costs.C9 = { t: 's', v: 'A note nobody reads' };
  sheets['Tab two'] = { '!ref': 'A1:B2', A1: { t: 'n', v: 1 }, A2: { t: 'n', v: 2 }, B1: { t: 'n', v: 3, f: 'SUM(A1:A9)+Waste' } };
  for (const [name, sheet] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, sheet, name);
  book.Workbook = { Names: [{ Name: 'Waste', Ref: 'Inputs!$B$4' }] };
  const buffer = Buffer.from(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));

  await load(page, { name: 'Budget 2027.xlsx', mimeType: 'application/octet-stream', buffer });
  await expect(page.locator('#importState')).toContainText('nodes and');
  await expect(page.locator('#importAs')).toHaveValue('formulas');
  await expect(page.locator('#importNotes')).toContainText('cells that no formula reads were left out');
  const bare = await page.textContent('#importState');
  await page.check('#importSheets');
  expect(await page.textContent('#importState')).not.toBe(bare);
  await page.uncheck('#importSheets');
  await page.click('#importMake');
  await expect(page.locator('#mineName')).toHaveValue('Budget 2027');
  const graph = await current(page);
  const ties = (g, type) => g.edges.filter((e) => e.type === type).map((e) => `${g.nodes[e.from].props.name} ${g.nodes[e.to].props.name}`).sort();
  const extra = ["'Tab two'!B1 'Tab two'!A1", "'Tab two'!B1 'Tab two'!A2", "'Tab two'!B1 Inputs!B4"];
  expect(ties(graph, 'REFERS_TO')).toEqual([...ties(sample, 'REFERS_TO'), ...extra].sort());
  const byName = (g) => Object.fromEntries(g.nodes.filter((n) => n.label === 'Cell').map((n) => [n.props.name, n.props]));
  for (const [name, props] of Object.entries(byName(sample))) expect(byName(graph)[name]).toEqual({ ...props, sheet: name.split('!')[0] });
  expect(graph.nodes.every((n) => n.label === 'Cell')).toBe(true);
  await expect(page.locator('#starters button').first()).toHaveText(/^What .+ reads$/);
  await expect(page.locator('#resultSummary')).toContainText('row');
  await ask(page, "MATCH (c:Cell {name: 'Summary!B5'})-[:REFERS_TO*]->(i:Cell) WHERE i.formula IS NULL RETURN count(DISTINCT i)");
  expect(await cells(page)).toEqual([['5']]);
});

test('a workbook sheet with very many cells can be read as a list', async ({ page }) => {
  await open(page);
  const rows = [['from', 'to', 'a', 'b', 'c', 'd']];
  for (let i = 0; i < 30000; i++) rows.push([`n${i % 900}`, `n${(i * 7) % 900}`, i, i, i, i]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Links');
  await load(page, { name: 'links.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(XLSX.write(book, { type: 'array', bookType: 'xlsx' })) });
  await expect(page.locator('#importAs')).toHaveValue('lists');
  await expect(page.locator('#importState')).toHaveText('900 nodes and 30,000 relationships.', { timeout: 30000 });
});

test('two lists become a graph, and what did not fit is said', async ({ page }) => {
  await open(page);
  await load(page, [
    csv('people.csv', 'id,name,age,zip,member\n1,Ana,34,01234,TRUE\n2,Ben,,99999,false\n3,Cy,7.5,00001,true\n2,Ben again,1,1,true\n,No id,1,1,true\n'),
    csv('knows.csv', 'from_id,to_id,type,since\n1,2,KNOWS,2015\n2,3,KNOWS,\n3,9,LIKES,2016\n')
  ]);
  await expect(page.locator('#importState')).toHaveText('4 nodes and 3 relationships.');
  const notes = page.locator('#importNotes');
  for (const t of ['1 row repeated an id', 'label Unlisted', '1 row had an empty id']) await expect(notes).toContainText(t);
  await page.fill('#plan0labelName', 'Person');
  await page.keyboard.press('Tab');
  await page.click('#importMake');
  const g = await current(page);
  expect(g.nodes).toEqual([
    { label: 'Person', props: { id: 1, name: 'Ana', age: 34, zip: '01234', member: true } }, { label: 'Person', props: { id: 2, name: 'Ben', zip: '99999', member: false } },
    { label: 'Person', props: { id: 3, name: 'Cy', age: 7.5, zip: '00001', member: true } }, { label: 'Unlisted', props: { name: '9' } }
  ]);
  expect(g.edges.map((e) => [e.from, e.to, e.type, e.props])).toEqual([[0, 1, 'KNOWS', { since: 2015 }], [1, 2, 'KNOWS', {}], [2, 3, 'LIKES', { since: 2016 }]]);
  await ask(page, 'MATCH (a:Person)-[:KNOWS*]->(b) RETURN a.name, b.name');
  expect((await cells(page)).sort()).toEqual([['Ana', 'Ben'], ['Ana', 'Cy'], ['Ben', 'Cy']]);
  // Small enough to keep, so it is there after a reload.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#sample optgroup[label="My graphs"] option')).toHaveText(['knows']);
});

test('foreign keys become relationships, and each list keeps its own ids', async ({ page }) => {
  await open(page);
  await load(page, [
    // Every table counts from 1, and the join table comes before what it joins.
    csv('enrollments.csv', 'person_id,course_id,grade\n1,1,A\n1,2,B\n3,2,C\n'),
    csv('people.csv', 'city_id,id,name,manager_id\n2,1,Ana,\n1,2,Ben,1\n,3,Cy,1\n7,4,Di,2\n'),
    csv('cities.csv', 'id,name\n1,Oslo\n2,Lima\n'),
    csv('courses.csv', 'course_id,title\n1,Graphs\n2,Joins\n')
  ]);
  await expect(page.locator('#importState')).toHaveText('9 nodes and 9 relationships.');
  await expect(page.locator('#importNotes li')).toHaveText([/^1 end of relationships named an id that is not in the list/]);
  await expect(page.locator('#plan0role')).toHaveValue('edges');
  await expect(page.locator('#plan1link0type')).toHaveValue('CITY');
  await page.fill('#plan1link0type', 'LIVES_IN');
  await page.keyboard.press('Tab');
  await page.click('#importMake');
  const g = await current(page);
  const name = (i) => g.nodes[i].props.name ?? g.nodes[i].props.title;
  expect(g.edges.map((e) => `${name(e.from)} ${e.type} ${name(e.to)}`).sort()).toEqual([
    'Ana ENROLLMENT Graphs', 'Ana ENROLLMENT Joins', 'Ana LIVES_IN Lima', 'Ben LIVES_IN Oslo', 'Ben MANAGER Ana', 'Cy ENROLLMENT Joins', 'Cy MANAGER Ana', 'Di LIVES_IN 7', 'Di MANAGER Ben'
  ]);
  // The relationship holds the key, so the node does not repeat it.
  expect(g.nodes.find((x) => x.props.name === 'Ben')).toEqual({ label: 'Person', props: { id: 2, name: 'Ben' } });
  expect(g.edges.filter((e) => e.type === 'ENROLLMENT').map((e) => e.props.grade)).toEqual(['A', 'B', 'C']);
  await ask(page, "MATCH (p:Person)-[:LIVES_IN]->(c:City {name: 'Lima'}) RETURN p.name");
  expect(await cells(page)).toEqual([['Ana']]);
});

test('links can be added, pointed elsewhere and removed', async ({ page }) => {
  await open(page);
  await load(page, [csv('people.csv', 'id,name,lives\n1,Ana,2\n2,Ben,1\n'), csv('cities.csv', 'id,name\n1,Oslo\n2,Lima\n'), csv('ties.csv', 'from,to\n1,2\n')]);
  // Nothing says what "lives" holds, so it is left as a property, and ids in both lists are owned up to.
  await expect(page.locator('#importState')).toHaveText('4 nodes and 1 relationship.');
  await expect(page.locator('#importNotes')).toContainText('2 ends of relationships named an id that more than one list holds');
  await page.selectOption('#plan2fromList', { label: 'people.csv' });
  await page.selectOption('#plan2toList', { label: 'cities.csv' });
  await expect(page.locator('#importNotes li')).toHaveCount(0);
  const people = page.locator('.gp-plan').first();
  await people.getByRole('button', { name: 'Read a column as a relationship' }).click();
  await page.selectOption('#plan0link0col', { label: 'lives' });
  await expect(page.locator('#plan0link0to')).toHaveValue('1');
  await expect(page.locator('#importState')).toHaveText('4 nodes and 3 relationships.');
  await page.selectOption('#plan0link0to', { label: 'people.csv' });
  await expect(page.locator('#plan0link0to')).toHaveValue('0');
  // Taking away a list takes away what pointed to it, and nothing else.
  await page.getByRole('button', { name: 'Remove cities.csv' }).click();
  await expect(page.locator('#plan0link0to')).toHaveValue('0');
  await expect(page.locator('#importState')).toHaveText('2 nodes and 3 relationships.');
  await page.getByRole('button', { name: 'Stop reading lives as a relationship' }).click();
  await expect(page.locator('#importState')).toHaveText('2 nodes and 1 relationship.');
  // A link goes when the list it points to does.
  await load2(page, csv('cities.csv', 'id,name\n1,Oslo\n2,Lima\n'));
  await people.getByRole('button', { name: 'Read a column as a relationship' }).click();
  await expect(page.locator('#plan0link0to option:checked')).toHaveText('cities.csv');
  await page.getByRole('button', { name: 'Remove cities.csv' }).click();
  await expect(page.locator('#plan0link0to')).toHaveCount(0);
  await page.click('#importMake');
  const g = await current(page);
  expect([g.nodes[0].props, g.edges.map((e) => [e.from, e.to])]).toEqual([{ id: 1, name: 'Ana', lives: 2 }, [[0, 1]]]);
});

test('only columns that really name another row are read as links', async ({ page }) => {
  await open(page);
  const got = await page.evaluate(() => {
    const { parseCsv, guess, relate } = window.GraphPlayground;
    const links = (files) => {
      const plans = relate(Object.entries(files).map(([name, text]) => { const table = { name, rows: parseCsv(text).rows }; return { table, hasNames: true, ...guess(table, true) }; }));
      return plans.map((p) => (p.role === 'nodes' ? p.links.map((l) => `${l.type}>${l.to.table.name}`).join() : `${p.role} ${p.fromList?.table.name} ${p.toList?.table.name}`));
    };
    const city = 'id,name\n1,Oslo\n2,Lima\n';
    return [
      links({ City: city, Person: 'id,homeCityId,workCityId\n1,1,2\n' }),
      links({ cities: city, trips: 'id,city_id,days\n1,88,2\n2,99,3\n' }),
      links({ 'cities.csv': 'name,size\nOslo,1\nLima,2\n', 'shops.csv': 'id,city,open\n1,Oslo,9\n2,Rome,8\n' }),
      links({ staff: 'id,name,manager\n1,Ana,Kim\n2,Ben,Lee\n' }),
      links({ orders: 'id,day\n1,2\n', items: 'id,day\n1,2\n', order_items: 'id,order_id,item_id\n1,1,1\n' }),
      links({ city: city, home_cities: city, people: 'id,home_city_id,x\n1,2,9\n' }),
      links({ categories: 'id,size\nA,1\nB,2\n', things: 'id,category,x\n1,A,1\n2,B,1\n' }),
      links({ staff: 'name,manager,city_id\nAna,,1\nBen,Ana,2\n', cities: city }),
      links({ staff: 'name,manager,city\nAna,,Oslo\nBen,Ana,Lima\n', cities: 'id,size\nOslo,1\nLima,2\n' }),
      links({ movies: 'id,title,year\n1,A,2\n', addresses: 'id,movie_id,x\n1,1,1\n' })
    ];
  });
  expect(got).toEqual([['', 'HOME_CITY>City,WORK_CITY>City'], ['', ''], ['edges undefined undefined', ''], [''], ['', '', 'ORDER>orders,ITEM>items'], ['', '', 'HOME_CITY>home_cities'], ['', ''], ['MANAGER>staff,CITY>cities', ''], ['MANAGER>staff,CITY>cities', ''], ['', 'MOVIE>movies']]);
});

test('a join table can be read as nodes instead, and the limits hold', async ({ page }) => {
  await open(page);
  await load(page, [csv('people.csv', 'id,name\n1,Ana\n2,Ben\n'), csv('clubs.csv', 'id,name\n1,Chess\n'), csv('members.csv', 'person_id,club_id\n1,1\n2,1\n')]);
  await expect(page.locator('#importState')).toHaveText('3 nodes and 2 relationships.');
  await page.selectOption('#plan2role', 'nodes');
  await expect(page.locator('#plan2role')).toHaveValue('nodes');
  await expect(page.locator('#plan2link0type')).toHaveValue('CLUB');
  await expect(page.locator('#importState')).toHaveText('5 nodes and 2 relationships.');
  const over = await page.evaluate(() => {
    const { buildGraph } = window.GraphPlayground;
    const list = (rows) => [{ table: { name: 'x', rows, typed: true }, hasNames: false, role: 'edges', from: 0, to: 1, type: -1, typeName: 'T' }];
    const size = ({ graph, notes }) => [graph.nodes.length, graph.edges.length, notes];
    return [size(buildGraph(list(Array.from({ length: 10001 }, (_, i) => [2 * i, 2 * i + 1])))), size(buildGraph(list(Array.from({ length: 50001 }, () => [1, 2]))))];
  });
  expect(over).toEqual([
    [20000, 10000, ['A graph here holds 20,000 nodes, so 2 were left out.', '1 relationship did not fit and was left out.']],
    [2, 50000, ['1 relationship did not fit and was left out.']]
  ]);
});

test('rows can be pasted, without a header, and bad files are refused', async ({ page }) => {
  await open(page);
  await page.click('#mineOpen');
  await page.click('#importDialog summary');
  await page.fill('#importPaste', 'Ana,Ben\nBen,Cy');
  await page.click('#importPasteAdd');
  await expect(page.locator('#importState')).toHaveText('2 nodes and 1 relationship.');
  await page.locator('.gp-plan input[type="checkbox"]').uncheck();
  await expect(page.locator('#importState')).toHaveText('3 nodes and 2 relationships.');
  await expect(page.locator('#importNotes li')).toHaveCount(0);
  await page.setInputFiles('#importFiles', csv('bad.csv', 'a,b\n"x,y\n'));
  await expect(page.locator('#importProblem')).toContainText('never closed');
  await page.setInputFiles('#importFiles', { name: 'bad.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('not a workbook') });
  await expect(page.locator('#importProblem')).toContainText('not a workbook');
  await page.click('#importClose');
  await expect(page.locator('#mineRow')).toBeHidden();
});

test('a partial drawing never makes a connected node look alone', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const { pickNodes, subgraph } = window.GraphPlayground;
    const nodes = Array.from({ length: 400 }, () => ({ label: 'A', props: {} }));
    const edges = [];
    // A dense block first, then one tie each for the rest.
    for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) if (i !== j) edges.push({ from: i, to: j, type: 'X', props: {} });
    for (let i = 60; i < 400; i++) edges.push({ from: i, to: i % 60, type: 'X', props: {} });
    const ids = pickNodes({ nodes, edges }, 200);
    const piece = subgraph({ nodes, edges }, ids, 300);
    const tied = new Set(piece.graph.edges.flatMap((e) => [e.from, e.to]));
    return [ids.length, new Set(ids).size, tied.size, piece.edgeIds.length, piece.left > 0, pickNodes({ nodes, edges }, 200, [399]).includes(399)];
  });
  expect(r).toEqual([200, 200, 200, 300, true, true]);
});

test('the largest drawing is laid out in seconds', async ({ page }) => {
  await open(page);
  const ms = await page.evaluate(() => {
    const nodes = Array.from({ length: 2000 }, () => ({ label: 'A', props: {} }));
    const edges = Array.from({ length: 6000 }, (_, i) => ({ from: i % 2000, to: (i * 7919 + 13) % 2000, type: 'X', props: {} }));
    const t = performance.now();
    const p = window.GraphPlayground.layout({ nodes, edges });
    if (p.length !== 2000 || p.flat().some((v) => !Number.isFinite(v))) return Infinity;
    return performance.now() - t;
  });
  expect(ms).toBeLessThan(15000);
});

test('a large graph is queried whole and drawn in part', async ({ page }) => {
  await open(page);
  // 12,000 nodes in a ring with shortcuts to 40 hubs.
  const n = 12000;
  const rows = ['source,target,type'];
  for (let i = 0; i < n; i++) { rows.push(`n${i},n${(i + 1) % n},NEXT`); if (i % 2) rows.push(`n${i},n${(i * 7919) % 40},HUB`); }
  await load(page, csv('ring.csv', rows.join('\n')));
  await expect(page.locator('#importState')).toHaveText('12,000 nodes and 18,000 relationships.');
  await page.click('#importMake');
  await expect(page.locator('#graphDesc')).toContainText('Showing 200 of 12,000 nodes');
  await expect(page.locator('#graph [data-node]')).toHaveCount(200);
  await ask(page, 'MATCH (a)-[:NEXT]->(b) RETURN count(*)');
  expect(await cells(page)).toEqual([['12000']]);

  // A row whose nodes are not drawn brings the drawing to them.
  await ask(page, "MATCH (a {name: 'n6000'})-[:NEXT*3]->(b) RETURN b.name");
  expect(await cells(page)).toEqual([['n6003']]);
  await page.locator('#results tbody tr').first().click();
  expect([await states(page, 'node'), await states(page, 'edge')]).toEqual([['path', 'path', 'path', 'path'], ['path', 'path', 'path']]);
  await expect(page.locator('#graph .gp-node[data-state] .gp-node-text')).toHaveText(['n6000', 'n6001', 'n6002', 'n6003']);

  await page.click('#modeSearch');
  await page.locator('#seek').press('End');
  await expect(page.locator('#sentence')).toContainText('steps before this one are not shown');
  await page.click('#modeEdit');
  await expect(page.locator('#editHint')).toContainText('too large to edit');
  await expect(page.locator('#editAdd')).toBeDisabled();
  await page.selectOption('#cap', '500');
  await expect(page.locator('#graph [data-node]')).toHaveCount(500);

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#mineSave')]);
  const text = await readDownloadText(download);
  await page.selectOption('#sample', 'social');
  await expect(page.locator('#capRow')).toBeHidden();
  await expect(page.locator('#graph [data-node]')).toHaveCount(11);
  await load(page, { name: 'ring.graph.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.locator('#graphDesc')).toContainText('of 12,000 nodes, 18,000 relationships');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('graphPlayground.graphs.v1') || '{"projects":[]}').projects.length)).toBe(0);
});
