// Opens the Graph Playground under the site's own address, answered from this
// checkout, because its engine runs nowhere else. Not a spec.
const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE = 'https://tools.jesse-anderson.net';
const PAGE = '/tools/graph-playground.html';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain', '.woff2': 'font/woff2' };

async function open(page) {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g/.test(m.text() + m.location().url)) problems.push(m.text()); });
  await page.context().route((url) => url.origin === SITE, (route) => {
    const file = path.join(ROOT, decodeURIComponent(new URL(route.request().url()).pathname));
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
  });
  await page.goto(SITE + PAGE);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 20000 });
  return problems;
}

const ask = async (page, text) => {
  await page.fill('#query', text);
  await page.click('#run');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
};
const cells = (page) => page.locator('#results tbody tr').evaluateAll((rows) => rows.map((r) => [...r.cells].map((c) => c.textContent)));
const states = (page, kind) => page.locator(`#graph .gp-${kind}[data-state]`).evaluateAll((list) => list.map((e) => e.dataset.state).sort());

module.exports = { SITE, PAGE, open, ask, cells, states };
