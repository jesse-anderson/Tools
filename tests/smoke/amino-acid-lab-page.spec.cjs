// Page and integration tests for tools/amino-acid-lab.html.
//
// Anchors every numeric check directly to data/amino_acid_lab/*.csv in Node
// rather than reading values back from the engine, and proves lazy loading,
// null vs 0 distinction, extrapolations, exports, strict CSP, AA contrast,
// responsive layout, and keyboard accessibility.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const {
  repoRoot,
  attachDiagnostics,
  measureContrast,
  readDownloadText,
} = require('./helpers.cjs');

const PAGE_URL = '/tools/amino-acid-lab.html';
const LB_TO_KG = 0.45359237;

// Published FAO FNP 92 (2013) Table 5 adult3plus pattern (mg/g protein) and
// Table 3 >18y requirements (mg/kg/day), transcribed independently from the report.
const FAO_ADULT3PLUS = {
  His: 16, Ile: 30, Leu: 61, Lys: 48, SAA: 23, AAA: 41, Thr: 25, Trp: 6.6, Val: 40,
};
const FAO_REQ_ADULT = {
  His: 10, Ile: 20, Leu: 39, Lys: 30, SAA: 15, AAA: 25, Thr: 15, Trp: 4.0, Val: 26,
};

function parseCsv(text) {
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"' && cleaned[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const headers = rows[0];
  return rows.slice(1).filter((r) => r.length > 1).map((r) => {
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      obj[headers[c]] = r[c] !== undefined ? r[c] : '';
    }
    return obj;
  });
}

const FOODS_CSV_ROWS = parseCsv(
  fs.readFileSync(path.join(repoRoot, 'data', 'amino_acid_lab', 'foods.csv'), 'utf8')
);
const FOODS_BY_ID = new Map(FOODS_CSV_ROWS.map((r) => [Number(r.fdc_id), r]));

const TISSUE_CSV_ROWS = parseCsv(
  fs.readFileSync(path.join(repoRoot, 'data', 'amino_acid_lab', 'tissue_classes.csv'), 'utf8')
);
const TISSUE_BY_ID = new Map(TISSUE_CSV_ROWS.map((r) => [Number(r.fdc_id), r]));

function csvNum(row, col) {
  const raw = row[col];
  return raw === '' || raw === undefined ? null : Number(raw);
}

// Independently computes a worked day directly from data/amino_acid_lab/foods.csv.
function computeWorkedDayFromCsv(entries) {
  let totalGrams = 0;
  let proteinG = 0;
  let energyKcal = 0;
  const aaCols = [
    'tryptophan', 'threonine', 'isoleucine', 'leucine', 'lysine',
    'methionine', 'cystine', 'phenylalanine', 'tyrosine', 'valine', 'histidine',
  ];
  const aaG = Object.fromEntries(aaCols.map((k) => [k, 0]));

  for (const { fdcId, grams } of entries) {
    const row = FOODS_BY_ID.get(fdcId);
    if (!row) throw new Error(`Missing fdcId ${fdcId} in foods.csv`);
    totalGrams += grams;
    proteinG += csvNum(row, 'protein_g') * (grams / 100);
    energyKcal += csvNum(row, 'energy_kcal') * (grams / 100);
    for (const aa of aaCols) {
      aaG[aa] += csvNum(row, `${aa}_g`) * (grams / 100);
    }
  }

  const mgPerGProt = {
    His: (aaG.histidine * 1000) / proteinG,
    Ile: (aaG.isoleucine * 1000) / proteinG,
    Leu: (aaG.leucine * 1000) / proteinG,
    Lys: (aaG.lysine * 1000) / proteinG,
    SAA: ((aaG.methionine + aaG.cystine) * 1000) / proteinG,
    AAA: ((aaG.phenylalanine + aaG.tyrosine) * 1000) / proteinG,
    Thr: (aaG.threonine * 1000) / proteinG,
    Trp: (aaG.tryptophan * 1000) / proteinG,
    Val: (aaG.valine * 1000) / proteinG,
  };

  let minRatio = Infinity;
  let limiting = null;
  for (const [key, ref] of Object.entries(FAO_ADULT3PLUS)) {
    const r = mgPerGProt[key] / ref;
    if (r < minRatio) {
      minRatio = r;
      limiting = key;
    }
  }
  return { totalGrams, proteinG, energyKcal, aaG, mgPerGProt, score: minRatio, limiting };
}

async function openCleanPage(page, baseURL) {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI || e.sourceFile || 'inline'}`);
    });
  });

  const diagnostics = attachDiagnostics(page, baseURL);
  const requests = [];
  page.on('request', (req) => requests.push(req.url()));

  const response = await page.goto(PAGE_URL, { waitUntil: 'load' });
  expect(response).not.toBeNull();
  expect(response.ok()).toBeTruthy();

  await expect.poll(() => page.evaluate(() => typeof window.AminoAcidLabPage)).toBe('object');
  return { diagnostics, requests };
}

async function addFoodBySearch(page, query, expectedFdcId) {
  await page.fill('#foodSearchInput', query);
  const btn = page.locator(`#searchResults button.search-result-btn[data-fdc-id="${expectedFdcId}"]`);
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(page.locator(`.day-entry[data-fdc-id="${expectedFdcId}"]`).last()).toBeVisible();
}

test('loads cleanly with no errors, no CSP violation, lazy assets, and all folds closed', async ({ page, baseURL }) => {
  const { diagnostics, requests } = await openCleanPage(page, baseURL);

  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.consoleErrors).toEqual([]);
  expect(diagnostics.failedRequests).toEqual([]);

  // Search index and food group modules must not load on initial page load.
  expect(requests.filter((u) => /amino-acid-search\.js/.test(u))).toEqual([]);
  expect(requests.filter((u) => /js\/amino_acid_lab\/foods\/.*\.js/.test(u))).toEqual([]);

  // Every fold and the disclaimer card start closed; disclaimer title and lead read while collapsed.
  const disclaimer = page.locator('#scopeDisclaimer');
  await expect(disclaimer).not.toHaveAttribute('open', '');
  await expect(disclaimer.locator('.disclaimer-title')).toBeVisible();
  await expect(disclaimer.locator('.disclaimer-title')).toHaveText(
    'Food composition averages, not a measurement of your food or a protein target for you.'
  );
  await expect(disclaimer.locator('.disclaimer-lead')).toBeVisible();
  await expect(disclaimer.locator('.disclaimer-lead')).toContainText(
    'This tool does not tell anyone how much protein to eat'
  );

  const foldCount = await page.locator('details.fold').count();
  expect(foldCount).toBe(6);
  for (let i = 0; i < foldCount; i += 1) {
    await expect(page.locator('details.fold').nth(i)).not.toHaveAttribute('open', '');
  }

  // Disclaimer content checks when opened.
  await disclaimer.locator('summary').click();
  await expect(disclaimer).toHaveAttribute('open', '');
  const disclaimerText = await disclaimer.innerText();
  for (const term of [
    'phenylketonuria',
    'maple syrup urine disease',
    'homocystinuria',
    'tyrosinemia',
    'averages',
    'does not tell anyone how much protein to eat',
    'PDCAAS and DIAAS',
  ]) {
    expect(disclaimerText).toContain(term);
  }

  await expect(page.locator('p.disclaimer')).toContainText('phenylketonuria');
  await expect(page.locator('#digestibilityNotice')).toContainText('DIAAS');
  await expect(page.locator('#digestibilityNotice')).toContainText('will not estimate');

  // Scoring pattern dropdown and banner show reader-friendly names, not raw lookup keys.
  const defaultOption = page.locator('#patternSelect option[value="fao2013.adult3plus"]');
  await expect(defaultOption).toHaveText('FAO 2013, Table 5, older children, adolescents and adults');
  await expect(defaultOption).toHaveAttribute('title', 'fao2013.adult3plus');
  const optionLabels = await page.locator('#patternSelect option').allTextContents();
  expect(optionLabels.length).toBeGreaterThan(0);
  for (const label of optionLabels) {
    expect(label).not.toMatch(/^(fao2013|who2007)\./);
  }
  await expect(page.locator('#activePatternInfo strong')).toHaveText(
    'Active scoring pattern: FAO 2013, Table 5, older children, adolescents and adults'
  );
  await expect(page.locator('#activePatternInfo code.pattern-key-code')).toHaveText('fao2013.adult3plus');

  const cspViolations = await page.evaluate(() => window.__cspViolations);
  expect(cspViolations).toEqual([]);
});

test('search matches ANDed terms, caps at 50 with total count, ranks deterministically, and loads one group module', async ({ page, baseURL }) => {
  const { diagnostics, requests } = await openCleanPage(page, baseURL);

  await page.fill('#foodSearchInput', 'chicken breast raw');
  await expect(page.locator('#searchResults li').first()).toBeVisible();

  const statusText = await page.locator('#searchStatus').innerText();
  expect(statusText).toMatch(/\d+\s+match/);

  const firstRun = await page.locator('#searchResults .search-result-desc').allInnerTexts();
  expect(firstRun.length).toBeGreaterThan(0);
  expect(firstRun.length).toBeLessThanOrEqual(50);
  for (const desc of firstRun) {
    const lower = desc.toLowerCase();
    expect(lower).toContain('chicken');
    expect(lower).toContain('breast');
    expect(lower).toContain('raw');
  }
  // Shorter descriptions rank before longer ones.
  for (let i = 1; i < firstRun.length; i += 1) {
    expect(firstRun[i].length).toBeGreaterThanOrEqual(firstRun[i - 1].length);
  }

  // Rendering search results must not load any food group module.
  expect(requests.filter((u) => /js\/amino_acid_lab\/foods\/.*\.js/.test(u))).toEqual([]);

  // Broad query proves 50-row cap and total match count readout.
  await page.fill('#foodSearchInput', 'raw');
  await expect(page.locator('#searchStatus')).toContainText('Showing 50 of');
  expect(await page.locator('#searchResults li').count()).toBe(50);

  // Re-running identical search returns the exact same deterministic order.
  await page.fill('#foodSearchInput', 'chicken breast raw');
  await expect.poll(() => page.locator('#searchResults .search-result-desc').allInnerTexts())
    .toEqual(firstRun);

  // Selecting one food loads exactly one group module, not 25.
  await page.locator('#searchResults button.search-result-btn[data-fdc-id="171077"]').click();
  await expect(page.locator('.day-entry[data-fdc-id="171077"]')).toBeVisible();

  const groupReqs = requests.filter((u) => /js\/amino_acid_lab\/foods\/.*\.js/.test(u));
  expect(groupReqs.length).toBe(1);
  expect(groupReqs[0]).toContain('/foods/poultry-products.js');

  const loadedSlugs = await page.evaluate(() => window.AminoAcidLabPage.getLoadedGroupSlugs());
  expect(loadedSlugs).toEqual(['poultry-products']);
  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.consoleErrors).toEqual([]);
});

test('worked day matches independent CSV calculations for protein, energy, score, limiting AA, and requirements', async ({ page, baseURL }) => {
  const { diagnostics } = await openCleanPage(page, baseURL);

  // 150 g raw chicken breast (171077) + 250 g cooked white rice (168878), 70 kg adult (>18y).
  await addFoodBySearch(page, 'chicken breast skinless boneless meat only raw', 171077);
  await page.locator('.day-entry[data-fdc-id="171077"] input[data-role="amount"]').fill('150');

  await addFoodBySearch(page, 'rice white long-grain regular enriched cooked', 168878);
  await page.locator('.day-entry[data-fdc-id="168878"] input[data-role="amount"]').fill('250');

  const expected = computeWorkedDayFromCsv([
    { fdcId: 171077, grams: 150 },
    { fdcId: 168878, grams: 250 },
  ]);

  const proteinText = await page.locator('.summary-card[data-card="protein"] .summary-card-value').innerText();
  const energyText = await page.locator('.summary-card[data-card="energy"] .summary-card-value').innerText();
  const scoreText = await page.locator('.summary-card[data-card="score"] .summary-card-value').innerText();
  const scoreSubText = await page.locator('.summary-card[data-card="score"] .summary-card-sub').innerText();
  const weightText = await page.locator('.summary-card[data-card="weight"] .summary-card-value').innerText();
  const weightSubText = await page.locator('.summary-card[data-card="weight"] .summary-card-sub').innerText();

  expect(proteinText).toBe(`${expected.proteinG.toFixed(2)} g`);
  expect(energyText).toBe(`${expected.energyKcal.toFixed(1)} kcal`);
  expect(expected.score).toBeGreaterThanOrEqual(1);
  expect(scoreText).toBe(`${(expected.score * 100).toFixed(2)}%`);
  expect(scoreSubText).toContain(
    'No limiting amino acid: every scored amino acid meets the pattern; lowest ratio Valine (Val).'
  );
  expect(scoreSubText).not.toContain('Limiting:');
  expect(scoreSubText).toContain('FAO 2013, Table 5, older children, adolescents and adults');
  expect(weightText).toBe('400.0 g');
  expect(weightSubText).toBe('0.0 g missing scored amino acids.');
  expect(weightSubText).not.toContain('Hydroxyproline');

  // Check daily requirement status for Lys and Trp against FAO Table 3 >18y at 70 kg.
  const lysIntakeMg = expected.aaG.lysine * 1000;
  const lysReqMg = FAO_REQ_ADULT.Lys * 70;
  const lysRow = page.locator('#requirementsTable tr[data-req-aa="Lys"]');
  await expect(lysRow).toContainText(lysIntakeMg.toFixed(2));
  await expect(lysRow).toContainText(lysReqMg.toFixed(1));
  await expect(lysRow).toContainText(lysIntakeMg >= lysReqMg ? 'Met' : 'Not met');

  // Reduce amounts to trigger a clear requirement shortfall and verify shortfall text.
  await page.locator('.day-entry[data-fdc-id="171077"] input[data-role="amount"]').fill('20');
  await page.locator('.day-entry[data-fdc-id="168878"] input[data-role="amount"]').fill('50');
  const smallDay = computeWorkedDayFromCsv([
    { fdcId: 171077, grams: 20 },
    { fdcId: 168878, grams: 50 },
  ]);
  const leuShortfall = (FAO_REQ_ADULT.Leu * 70) - (smallDay.aaG.leucine * 1000);
  await expect(page.locator('#requirementsTable tr[data-req-aa="Leu"]')).toContainText(
    `Not met (short by ${leuShortfall.toFixed(1)} mg)`
  );

  // Score below 100% (cooked white rice alone) keeps "Limiting" wording.
  await page.locator('.day-entry[data-fdc-id="171077"] button[data-role="remove"]').click();
  const riceOnly = computeWorkedDayFromCsv([{ fdcId: 168878, grams: 50 }]);
  expect(riceOnly.score).toBeLessThan(1);
  expect(riceOnly.limiting).toBe('Lys');
  await expect(page.locator('.summary-card[data-card="score"] .summary-card-value')).toHaveText(
    `${(riceOnly.score * 100).toFixed(2)}% (Lys)`
  );
  await expect(page.locator('.summary-card[data-card="score"] .summary-card-sub')).toContainText(
    'Limiting: Lysine (Lys).'
  );

  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.consoleErrors).toEqual([]);
});

test('distinguishes null (no data) from measured 0 (gelatin tryptophan)', async ({ page, baseURL }) => {
  await openCleanPage(page, baseURL);

  // Confirm from foods.csv that 171077 has blank hydroxyproline and 169599 has 0 tryptophan.
  expect(csvNum(FOODS_BY_ID.get(171077), 'hydroxyproline_g')).toBeNull();
  expect(csvNum(FOODS_BY_ID.get(169599), 'tryptophan_g')).toBe(0);
  expect(csvNum(FOODS_BY_ID.get(169599), 'hydroxyproline_g')).toBeNull();

  await addFoodBySearch(page, 'chicken breast skinless boneless meat only raw', 171077);
  await page.locator('#wholeDayFold > summary').click();

  const hypCell = page.locator('#wholeDayTable tr[data-aa="hydroxyproline"] td').nth(1);
  await expect(hypCell).toHaveText('no data');
  await expect(hypCell).toHaveAttribute('data-value-state', 'null');

  // Replace with gelatin (169599): tryptophan is measured 0, hydroxyproline is null (no data).
  await page.locator('#clearDayBtn').click();
  await addFoodBySearch(page, 'gelatins dry powder unsweetened', 169599);

  const trpCell = page.locator('#wholeDayTable tr[data-aa="tryptophan"] td').nth(1);
  await expect(trpCell).toHaveText('0');
  await expect(trpCell).toHaveAttribute('data-value-state', 'zero');

  await expect(hypCell).toHaveText('no data');
  await expect(hypCell).toHaveAttribute('data-value-state', 'null');
});

test('unit selector checks leucine in every basis against CSV-derived figures', async ({ page, baseURL }) => {
  await openCleanPage(page, baseURL);

  await page.fill('#bodyWeightInput', '80');
  await page.selectOption('#bodyWeightUnitSelect', 'kg');

  await addFoodBySearch(page, 'chicken breast skinless boneless meat only raw', 171077);
  await page.locator('.day-entry[data-fdc-id="171077"] input[data-role="amount"]').fill('200');
  await addFoodBySearch(page, 'rice white long-grain regular enriched cooked', 168878);
  await page.locator('.day-entry[data-fdc-id="168878"] input[data-role="amount"]').fill('300');

  const day = computeWorkedDayFromCsv([
    { fdcId: 171077, grams: 200 },
    { fdcId: 168878, grams: 300 },
  ]);
  const leuG = day.aaG.leucine;

  await page.locator('#wholeDayFold > summary').click();
  const leuCell = page.locator('#wholeDayTable tr[data-aa="leucine"] td').nth(1);

  // Per day (g and mg)
  await expect(leuCell).toHaveText(leuG.toFixed(4));
  await page.selectOption('#massUnitSelect', 'mg');
  await expect(leuCell).toHaveText((leuG * 1000).toFixed(2));

  // Per kg body weight (mg/kg/day)
  await page.selectOption('#basisSelect', 'perKg');
  const expectedPerKg = (leuG * 1000) / 80;
  await expect(leuCell).toHaveText(expectedPerKg.toFixed(2));

  // Per lb body weight (mg/lb/day = perKg * LB_TO_KG)
  await page.selectOption('#basisSelect', 'perLb');
  const expectedPerLb = expectedPerKg * LB_TO_KG;
  await expect(leuCell).toHaveText(expectedPerLb.toFixed(2));

  // Per g protein (uses the day's own protein total)
  await page.selectOption('#basisSelect', 'perGramProtein');
  const expectedPerProt = (leuG * 1000) / day.proteinG;
  await expect(leuCell).toHaveText(expectedPerProt.toFixed(2));

  // Per 1000 kcal (g/1000 kcal)
  await page.selectOption('#basisSelect', 'per1000Kcal');
  const expectedPer1000Kcal = (leuG * 1000) / day.energyKcal;
  await expect(leuCell).toHaveText(expectedPer1000Kcal.toFixed(4));

  // Per 100 g food (g/100 g food)
  await page.selectOption('#basisSelect', 'per100gFood');
  const expectedPer100g = (leuG * 100) / day.totalGrams;
  await expect(leuCell).toHaveText(expectedPer100g.toFixed(4));
});

test('other compounds show extrapolation sources, verbatim basis_differs note, and no data for unmatched foods', async ({ page, baseURL }) => {
  await openCleanPage(page, baseURL);

  const porkTissue = TISSUE_BY_ID.get(167818);
  expect(porkTissue.muscle_measured).toBe('basis_differs');
  expect(porkTissue.note).toBeTruthy();

  await addFoodBySearch(page, 'pork fresh loin whole separable lean and fat raw', 167818);
  await addFoodBySearch(page, 'rice white long-grain regular enriched cooked', 168878);

  await page.locator('#otherCompoundsFold > summary').click();
  const taurineBlock = page.locator('#otherCompoundsContent .compound-block[data-compound="taurine"]');
  await expect(taurineBlock).toBeVisible();

  // Other compounds fold carries its own per-compound coverage readout (not mixed into the weight card).
  await expect(taurineBlock.locator('.compound-coverage')).toContainText('Covered: 100.0 g, no data: 100.0 g');

  // Matched basis_differs pork row carries its source, extrapolation text, and verbatim basisNote.
  const porkRow = taurineBlock.locator('tr[data-fdc-id="167818"][data-source-key="laidlaw1990"]');
  await expect(porkRow).toBeVisible();
  await expect(porkRow.locator('.compound-source-tag')).toHaveText('laidlaw1990');
  await expect(porkRow).toContainText('Extrapolated from laidlaw1990');
  await expect(porkRow.locator('.basis-differs-note')).toHaveText(porkTissue.note);

  // Unmatched rice row says "no data for this food", never 0 or blank.
  const riceRow = taurineBlock.locator('tr[data-fdc-id="168878"]');
  await expect(riceRow).toContainText('no data for this food');

  // Every matched row across all compound blocks carries a source tag and extrapolation label.
  const matchedRows = page.locator('#otherCompoundsContent tbody tr[data-source-key]');
  const matchedCount = await matchedRows.count();
  expect(matchedCount).toBeGreaterThan(0);
  for (let i = 0; i < matchedCount; i += 1) {
    await expect(matchedRows.nth(i).locator('.compound-source-tag')).not.toBeEmpty();
    await expect(matchedRows.nth(i).locator('.extrapolation-note').first()).toContainText('Extrapolated from');
  }

  // Sources fold lists vendored files and CSV source keys from the data.
  await page.locator('#sourcesFold > summary').click();
  await expect(page.locator('#sourcesContent')).toContainText('data/amino_acid_lab/foods.csv');
  await expect(page.locator('#sourcesContent')).toContainText('wu2020');
  await expect(page.locator('#sourcesContent')).toContainText('laidlaw1990');
  await expect(page.locator('#sourcesContent')).toContainText('purchas2004');
});

test('CSV export carries active unit in header; JSON export reloads cleanly and reports unknown fdcId', async ({ page, baseURL }) => {
  await openCleanPage(page, baseURL);

  await addFoodBySearch(page, 'chicken breast skinless boneless meat only raw', 171077);
  await page.locator('.day-entry[data-fdc-id="171077"] input[data-role="amount"]').fill('125');
  await page.selectOption('#basisSelect', 'perGramProtein');

  const [csvDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#exportCsvBtn'),
  ]);
  const csvText = await readDownloadText(csvDownload);
  const firstLine = csvText.split(/\r?\n/)[0];
  expect(firstLine).toBe('amino_acid,amount (mg/g protein),covered_food_g,missing_food_g');
  expect(csvText).toContain('Hydroxyproline,no data,0,125');

  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#exportJsonBtn'),
  ]);
  const jsonText = await readDownloadText(jsonDownload);

  await page.click('#clearDayBtn');
  await expect(page.locator('.day-entry')).toHaveCount(0);

  // Reload the exported JSON via the file input and verify exact restoration.
  await page.setInputFiles('#importJsonInput', {
    name: 'amino-acid-day.json',
    mimeType: 'application/json',
    buffer: Buffer.from(jsonText, 'utf8'),
  });
  await expect(page.locator('.day-entry[data-fdc-id="171077"]')).toHaveCount(1);
  await expect(page.locator('.day-entry[data-fdc-id="171077"] input[data-role="amount"]')).toHaveValue('125');

  // Import JSON containing an unknown fdcId and verify it is reported visibly rather than dropped silently.
  const badPayload = JSON.stringify({
    schema: 'amino-acid-lab-day-v1',
    dayList: [
      { fdcId: 171077, amount: 100, unit: 'g', portionIndex: null },
      { fdcId: 99999999, amount: 50, unit: 'g', portionIndex: null },
    ],
  });
  await page.setInputFiles('#importJsonInput', {
    name: 'bad-day.json',
    mimeType: 'application/json',
    buffer: Buffer.from(badPayload, 'utf8'),
  });
  await expect(page.locator('.day-entry[data-fdc-id="171077"]')).toHaveCount(1);
  await expect(page.locator('#ioStatus')).toBeVisible();
  await expect(page.locator('#ioStatus')).toContainText('99999999');

  const cspViolations = await page.evaluate(() => window.__cspViolations);
  expect(cspViolations).toEqual([]);
});

test('clears WCAG AA contrast in both themes, has no overflow across viewports, and is keyboard accessible', async ({ page, baseURL }) => {
  await openCleanPage(page, baseURL);

  // Add foods (including basis_differs pork + rice) and open all folds so every style is measured.
  await addFoodBySearch(page, 'pork fresh loin whole separable lean and fat raw', 167818);
  await page.locator('.day-entry[data-fdc-id="167818"] input[data-role="amount"]').fill('30');
  await addFoodBySearch(page, 'rice white long-grain regular enriched cooked', 168878);
  await page.locator('.day-entry[data-fdc-id="168878"] input[data-role="amount"]').fill('100');

  const folds = page.locator('details.fold > summary');
  for (let i = 0; i < (await folds.count()); i += 1) {
    await folds.nth(i).click();
  }
  await expect(page.locator('#otherCompoundsContent .basis-differs-note').first()).toBeVisible();

  const contrastSelector = [
    'h1', 'h2', 'h3', '.tagline', '.panel-header p', '.field-note',
    '.input-group label', '.pattern-banner', '.pattern-key-code', '.info-banner',
    'p.disclaimer', 'p.disclaimer a', '.disclaimer-title', '.disclaimer-lead',
    '.summary-card-label', '.summary-card-value', '.summary-card-sub',
    '.data-table th', '.data-table td', '.status-met', '.status-short',
    '.cell-nodata', '.basis-differs-note', '.extrapolation-note',
    '.compound-source-tag', '.tool-btn:not(:disabled)', '.day-entry-name',
    '.day-entry-sub', '.day-entry-remove', '.fold > summary',
    '.combiner-pane-heading', '.combiner-bound-name', '.combiner-bound-current',
    '.combiner-lock-label', '.combiner-field-tag', '.combiner-metric',
  ].join(',');

  for (const theme of ['dark', 'light']) {
    const measured = await measureContrast(page, contrastSelector, theme);
    expect(measured.length).toBeGreaterThan(20);
    const failures = measured.filter((m) => !m.pass);
    expect(
      failures,
      `Contrast failures in ${theme} theme: ${JSON.stringify(failures.slice(0, 5))}`
    ).toEqual([]);
  }

  // Responsive overflow check from desktop down to phone.
  for (const vp of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
    { width: 375, height: 812 },
  ]) {
    await page.setViewportSize(vp);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(
      overflow.scrollWidth,
      `Horizontal overflow at ${vp.width}x${vp.height}: scrollWidth=${overflow.scrollWidth}`
    ).toBeLessThanOrEqual(overflow.innerWidth);
  }

  // At 390 px phone width, every row's Requirement and Status cell must fit inside the viewport unclipped.
  await page.setViewportSize({ width: 390, height: 844 });
  const reqPhoneCheck = await page.evaluate(() => {
    const table = document.getElementById('requirementsTable');
    const scrollBox = table.closest('.table-scroll');
    const rows = [...table.querySelectorAll('tbody tr')];
    const clipped = [];
    for (const row of rows) {
      const aa = row.dataset.reqAa;
      const reqCell = row.cells[2];
      const statusCell = row.cells[3];
      for (const [name, cell] of [['requirement', reqCell], ['status', statusCell]]) {
        const rect = cell.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || rect.left < 0 || rect.right > window.innerWidth + 0.5) {
          clipped.push({ aa, name, left: rect.left, right: rect.right, width: rect.width, height: rect.height });
        }
      }
    }
    return {
      rowCount: rows.length,
      scrollWidth: scrollBox.scrollWidth,
      clientWidth: scrollBox.clientWidth,
      clipped,
    };
  });
  expect(reqPhoneCheck.rowCount).toBe(9);
  expect(reqPhoneCheck.scrollWidth).toBeLessThanOrEqual(reqPhoneCheck.clientWidth);
  expect(reqPhoneCheck.clipped).toEqual([]);

  // Every visible interactive control has an accessible name.
  const unnamed = await page.evaluate(() => {
    const controls = document.querySelectorAll('button, input:not([hidden]), select, a[href], summary');
    const missing = [];
    for (const el of controls) {
      if (el.offsetParent === null) continue;
      let name = el.getAttribute('aria-label') || '';
      if (!name && el.getAttribute('aria-labelledby')) {
        const ref = document.getElementById(el.getAttribute('aria-labelledby'));
        if (ref) name = ref.textContent || '';
      }
      if (!name && el.id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) name = lbl.textContent || '';
      }
      if (!name) name = el.textContent || '';
      if (!name.trim()) missing.push(el.outerHTML.slice(0, 120));
    }
    return missing;
  });
  expect(unnamed).toEqual([]);

  // Keyboard operability: close a fold via keyboard and add a food via Enter on a focused search result.
  await page.setViewportSize({ width: 1280, height: 800 });
  const wholeDaySummary = page.locator('#wholeDayFold > summary');
  await wholeDaySummary.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#wholeDayFold')).not.toHaveAttribute('open', '');
  await page.keyboard.press('Space');
  await expect(page.locator('#wholeDayFold')).toHaveAttribute('open', '');

  await page.locator('#foodSearchInput').focus();
  await page.locator('#foodSearchInput').fill('egg whole raw fresh');
  const eggBtn = page.locator('#searchResults button.search-result-btn[data-fdc-id="171287"]');
  await expect(eggBtn).toBeVisible();
  await eggBtn.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.day-entry[data-fdc-id="171287"]')).toBeVisible();
});
