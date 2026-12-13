// Graph Playground (tools/graph-playground.html): the samples taken from
// published data. Sources are in data/graph_playground/.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { open } = require('./graph-playground-site.cjs');

const ROOT = path.join(__dirname, '..', '..');
const read = (name) => {
  const [head, ...rows] = fs.readFileSync(path.join(ROOT, 'data', 'graph_playground', name), 'utf8').trim().split(/\r?\n/).map((l) => l.split(','));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};
/** Atoms in a formula. The repeated unit of a quinone's tail counts as one element. */
const atoms = (formula) => {
  const out = {};
  const add = (e, n) => { out[e] = (out[e] ?? 0) + n; };
  if (formula.includes('(C5H8)n')) add('tail', 1);
  const rest = formula.replace('(C5H8)n.', '');
  expect(rest).toMatch(/^(?:[A-Z][a-z]?\d*)+$/);
  for (const [, e, n] of rest.matchAll(/([A-Z][a-z]?)(\d*)/g)) add(e, Number(n || 1));
  return out;
};
const graphs = (page) => page.evaluate(() => Object.fromEntries(window.GraphPlayground.SAMPLES.map((s) => [s.id, s.graph])));
const rowsOf = (page, id) => page.evaluate(async (which) => {
  const { SAMPLES, engine } = window.GraphPlayground;
  const s = SAMPLES.find((x) => x.id === which);
  await engine.load(s.graph);
  const out = {};
  for (const q of s.queries) out[q.title] = (await engine.query(q.text)).rows;
  return out;
}, id);

test('the sample file is what its script writes', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-graph-playground-samples.mjs'), '--check'], { encoding: 'utf8' });
  expect(out).toContain('8 + 8 reactions, 32 mammals, 85 links');
});

test('every reaction balances, as it is drawn', async ({ page }) => {
  await open(page);
  const all = await graphs(page);
  for (const id of ['cycle', 'gas']) {
    const { nodes, edges } = all[id];
    const reactions = nodes.map((n, i) => [n, i]).filter(([n]) => n.label === 'Reaction');
    expect(reactions).toHaveLength(8);
    for (const [r, i] of reactions) {
      const sum = {};
      let sides = [0, 0];
      for (const e of edges.filter((x) => x.from === i || x.to === i)) {
        const way = e.type === 'INPUT_TO' ? -1 : 1;
        expect([e.type, e.to === i]).toEqual([e.type, way < 0]);
        sides = way < 0 ? [sides[0] + 1, sides[1]] : [sides[0], sides[1] + 1];
        const c = nodes[way < 0 ? e.from : e.to].props;
        for (const [a, n] of Object.entries({ ...atoms(c.formula), charge: c.charge ?? 0 })) sum[a] = (sum[a] ?? 0) + way * n * e.props.amount;
      }
      expect(Math.min(...sides), r.props.name).toBeGreaterThan(0);
      expect(Object.entries(sum).filter(([, n]) => n !== 0), r.props.name).toEqual([]);
    }
  }
});

test('the cycle turns the right way, and its notes are true', async ({ page }) => {
  await open(page);
  const { nodes, edges } = (await graphs(page)).cycle;
  const name = (i) => nodes[i].props.name;
  const made = (r) => edges.filter((e) => e.type === 'PRODUCES' && name(e.from) === r).map((e) => name(e.to));
  for (const [r, main] of [['Citrate synthase', 'citrate'], ['Aconitase', 'D-threo-isocitrate'], ['Isocitrate dehydrogenase', '2-oxoglutarate'], ['Oxoglutarate dehydrogenase', 'succinyl-CoA'],
    ['Succinyl-CoA synthetase', 'succinate'], ['Succinate dehydrogenase', 'fumarate'], ['Fumarase', '(S)-malate'], ['Malate dehydrogenase', 'oxaloacetate']]) expect(made(r), r).toContain(main);

  const q = await rowsOf(page, 'cycle');
  expect(q['What one reaction takes and makes']).toHaveLength(9);
  expect(q['Around the cycle']).toHaveLength(1);
  expect(q['The same trip in fewer steps']).toHaveLength(1);
  expect(q['Where NADH is made']).toHaveLength(3);
  expect(new Set(q['Where carbon leaves'].map((r) => r[0]))).toEqual(new Set(['Isocitrate dehydrogenase', 'Oxoglutarate dehydrogenase']));
  expect(q['Compounds in the most reactions']).toEqual([['CoA', 3], ['NAD(+)', 3], ['NADH', 3]]);
  const [round, short] = await page.evaluate(async () => {
    const { engine, SAMPLES } = window.GraphPlayground;
    const s = SAMPLES.find((x) => x.id === 'cycle');
    const out = [];
    for (const t of ['Around the cycle', 'The same trip in fewer steps']) {
      const r = await engine.query(s.queries.find((x) => x.title === t).text);
      const path = r.paths[0][0];
      out.push(Array.from(path.slice(0, (path.length + 1) / 2), (i) => s.graph.nodes[i].props.name));
    }
    return out;
  });
  expect(new Set(round).size).toBe(16);
  expect(round).not.toContain('CoA');
  expect(short).toContain('CoA');
});

test('the synthesis gas figures agree with each other and with the notes', async ({ page }) => {
  // Two reactions that differ by a third must differ in heat by that third.
  const heat = Object.fromEntries(read('synthesis_gas.csv').map((r) => [r.reaction, Number(r.heat_kj_used)]));
  expect(Math.abs(heat['CO to methanol'] - heat['CO2 to methanol'] - heat['Water-gas shift'])).toBeLessThan(0.5);
  for (const r of read('synthesis_gas.csv')) expect(Number(r.heat_kj_used)).toBeCloseTo(Number(r.heat_kj_as_printed) * (r.reaction === 'Ammonia synthesis' ? 2 : 1), 6);
  await open(page);
  const q = await rowsOf(page, 'gas');
  expect(q['Ways to make hydrogen'].map((r) => r[0])).toEqual(['Propane reforming', 'Ethane reforming', 'Steam reforming', 'Partial oxidation', 'Water-gas shift']);
  expect(q['From methane to ammonia'].map((r) => r[1])).toEqual(['hydrogen', 'hydrogen']);
  expect(q['Reactions that give off heat'].filter((r) => r[0].includes('reforming'))).toEqual([]);
  expect(q['Reactions that give off heat']).toHaveLength(5);
  expect(q['What carbon monoxide leads to'].flat()).toEqual(['ammonia', 'carbon dioxide', 'carbon monoxide', 'hydrogen', 'methanol', 'water']);
  expect(new Set(q['Made by one, used by another'].slice(0, 2).map((r) => r[0]))).toEqual(new Set(['hydrogen', 'carbon monoxide']));
});

test('the food web is the published one, and its notes are true', async ({ page }) => {
  const links = read('serengeti_links.csv');
  const mammals = read('serengeti_mammals.csv');
  const species = read('serengeti_species.csv');
  expect([species.length, links.length, mammals.length]).toEqual([161, 592, 32]);
  const english = new Map(mammals.map((m) => [m.code, m.common_name]));
  // Everything that eats is drawn, and everything else is a plant.
  expect(new Set(links.map((l) => l.pred_code))).toEqual(new Set(english.keys()));
  for (const m of mammals) expect(species.find((s) => s.code === m.code).species).toBe(m.species);

  await open(page);
  const { nodes, edges } = (await graphs(page)).foodweb;
  const name = (i) => nodes[i].props.name;
  const drawn = edges.filter((e) => e.type === 'EATS').map((e) => `${name(e.from)} > ${name(e.to)}`).sort();
  expect(drawn).toEqual(links.filter((l) => english.has(l.prey_code)).map((l) => `${english.get(l.pred_code)} > ${english.get(l.prey_code)}`).sort());
  for (const m of mammals) {
    expect(nodes.find((n) => n.props.name === m.common_name).props.plants).toBe(links.filter((l) => l.pred_code === m.code && !english.has(l.prey_code)).length);
    const up = (n) => edges.filter((e) => ['BELONGS_TO', 'PART_OF'].includes(e.type) && name(e.from) === n).map((e) => name(e.to));
    expect([up(m.common_name), up(m.family), up(m.order)]).toEqual([[m.family], [m.order], ['Mammalia']]);
  }
  const q = await rowsOf(page, 'foodweb');
  expect(q['What lions eat'].map((r) => r[0])).toContain('Lion');
  expect(new Set(q['Three levels of eating'].map((r) => r[0]))).toEqual(new Set(['Leopard', 'Lion']));
  expect(q['Who competes with the cheetah'][0][1]).toBe(8);
  expect(q['Hunters of one whole order'][0]).toEqual(['Lion', 15]);
  expect(q['Relatives of the giraffe'].map((r) => r[1])).not.toContain('Giraffe');
  expect(q['Relatives of the giraffe']).toHaveLength(mammals.filter((m) => m.order === 'Artiodactyla' && m.family !== 'Giraffidae').length);
  expect(q['The widest plant diets'].slice(0, 3).map((r) => r[0])).toEqual(['Rock hyrax', 'Bush hyrax', 'African elephant']);
});

test('the sources are named on the page', async ({ page }) => {
  await open(page);
  await page.click('#viewLicenses');
  for (const at of ['rhea-db.org', 'ebi.ac.uk/chebi', 'd4su00647j', 'ma12233902', 'pcbi.1002321', '15468/39omei']) await expect(page.locator(`#licenseDialog a[href*="${at}"]`)).toBeVisible();
  await expect(page.locator('p.disclaimer').first()).toContainText('not a reference for biology or process design');
});
