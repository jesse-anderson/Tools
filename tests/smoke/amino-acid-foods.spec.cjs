// Data-layer verification for Amino Acid Lab via window.AminoAcidFoods.
// Page: tools/amino-acid-lab.html
//
// Independently parses the vendored USDA SR Legacy CSVs in Node and checks
// every generated food group module, every food row, every amino acid value,
// every derivation code, and every portion against the source CSVs.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(REPO_ROOT, 'data', 'amino_acid_lab');
const HARNESS_PATH = '/__amino-acid-foods-harness__';

const EXPECTED_AMINO_ACIDS = [
  'tryptophan',
  'threonine',
  'isoleucine',
  'leucine',
  'lysine',
  'methionine',
  'cystine',
  'phenylalanine',
  'tyrosine',
  'valine',
  'histidine',
  'arginine',
  'alanine',
  'aspartic_acid',
  'glutamic_acid',
  'glycine',
  'proline',
  'serine',
  'hydroxyproline',
];

function slugify(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// RFC-4180 CSV parser handling quoted fields, doubled quotes, and CRLF or LF.
function parseCsv(text) {
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (inQuotes) {
    throw new Error('Unterminated quoted CSV field');
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function readCsvWithHeader(filename) {
  const raw = fs.readFileSync(path.join(DATA_DIR, filename), 'utf8');
  const parsed = parseCsv(raw);
  const headers = parsed[0];
  const rows = parsed.slice(1).map((cells) => {
    const obj = {};
    for (let i = 0; i < headers.length; i += 1) {
      obj[headers[i]] = cells[i];
    }
    return obj;
  });
  return { headers, rows };
}

function readCsvObjects(filename) {
  return readCsvWithHeader(filename).rows;
}

function parseCsvNumberOrNull(raw) {
  if (raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Expected finite number in CSV, got ${JSON.stringify(raw)}`);
  }
  return n;
}

async function loadIndex(page, baseURL) {
  const errors = [];
  const foodModuleRequests = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('request', (req) => {
    if (req.url().includes('/js/amino_acid_lab/foods/')) {
      foodModuleRequests.push(req.url());
    }
  });

  await page.route(`${baseURL}${HARNESS_PATH}`, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!DOCTYPE html><html><head><meta charset="utf-8"><script type="module" src="/js/amino_acid_lab/amino-acid-foods.js"></script></head><body></body></html>',
    });
  });

  await page.goto(`${baseURL}${HARNESS_PATH}`);
  await expect.poll(() => page.evaluate(() => typeof window.AminoAcidFoods), { timeout: 10000 })
    .toBe('object');
  expect(errors).toEqual([]);
  return { foodModuleRequests };
}

test.describe('Amino Acid Lab data index and group modules', () => {
  test('exposes index metadata, 25 sorted groups summing to 4856, and loads groups lazily', async ({ page, baseURL }) => {
    const { foodModuleRequests } = await loadIndex(page, baseURL);

    // Loading the index must not import any per-group module eagerly.
    expect(foodModuleRequests).toEqual([]);

    const meta = await page.evaluate(() => {
      const F = window.AminoAcidFoods;
      return {
        groups: F.FOOD_GROUPS,
        totalFoods: F.TOTAL_FOODS,
        columns: F.COLUMNS,
        portionColumns: F.PORTION_COLUMNS,
        aminoAcids: F.AMINO_ACIDS,
        scoredAminoAcids: F.SCORED_AMINO_ACIDS,
        derivationCodes: F.DERIVATION_CODES,
        rowToFoodType: typeof F.rowToFood,
        loadGroupType: typeof F.loadGroup,
      };
    });

    expect(meta.groups).toHaveLength(25);
    const sum = meta.groups.reduce((acc, g) => acc + g.count, 0);
    expect(meta.totalFoods).toBe(4856);
    expect(sum).toBe(meta.totalFoods);

    const titles = meta.groups.map((g) => g.title);
    const sortedTitles = [...titles].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(titles).toEqual(sortedTitles);

    expect(meta.columns).toEqual([
      'fdcId',
      'description',
      'protein',
      'water',
      'energy',
      'nitrogenFactor',
      'amino',
      'derivation',
      'portions',
    ]);
    expect(meta.portionColumns).toEqual(['amount', 'measure', 'grams']);
    expect(meta.aminoAcids).toEqual(EXPECTED_AMINO_ACIDS);
    expect(meta.scoredAminoAcids).toEqual(EXPECTED_AMINO_ACIDS.slice(0, 11));
    expect(meta.rowToFoodType).toBe('function');
    expect(meta.loadGroupType).toBe('function');

    const legendCsv = readCsvObjects('derivation_codes.csv');
    expect(Object.keys(meta.derivationCodes)).toHaveLength(legendCsv.length);
    for (const row of legendCsv) {
      expect(meta.derivationCodes[row.code]).toBe(row.description);
    }
  });

  test('loads every group via loadGroup with exact row count and rejects unknown slugs', async ({ page, baseURL }) => {
    await loadIndex(page, baseURL);

    const result = await page.evaluate(async () => {
      const F = window.AminoAcidFoods;
      const loaded = [];
      for (const group of F.FOOD_GROUPS) {
        const rows = await F.loadGroup(group.slug);
        loaded.push({
          slug: group.slug,
          expected: group.count,
          actual: Array.isArray(rows) ? rows.length : -1,
        });
      }

      const badSlugs = ['not-a-real-food-group', '../amino-acid-foods', ''];
      const rejections = [];
      for (const bad of badSlugs) {
        try {
          await F.loadGroup(bad);
          rejections.push({ slug: bad, rejected: false, message: '' });
        } catch (err) {
          rejections.push({
            slug: bad,
            rejected: true,
            isError: err instanceof Error,
            message: err.message,
          });
        }
      }

      return { loaded, rejections };
    });

    expect(result.loaded).toHaveLength(25);
    for (const entry of result.loaded) {
      expect(entry.actual, `row count for ${entry.slug}`).toBe(entry.expected);
    }

    for (const rej of result.rejections) {
      expect(rej.rejected, `rejection for ${JSON.stringify(rej.slug)}`).toBe(true);
      expect(rej.isError).toBe(true);
      expect(rej.message).toContain(rej.slug);
    }
  });

  test('matches every food, amino acid, derivation code, and portion against independent CSV reads', async ({ page, baseURL }) => {
    await loadIndex(page, baseURL);

    const csvFoods = readCsvObjects('foods.csv');
    const portionsFile = readCsvWithHeader('portions.csv');
    expect(portionsFile.headers).toEqual(['fdc_id', 'amount', 'measure', 'gram_weight']);
    const csvPortions = portionsFile.rows;
    expect(csvFoods).toHaveLength(4856);
    expect(csvPortions).toHaveLength(9817);

    const csvPortionsByFdc = new Map();
    for (const p of csvPortions) {
      const id = Number(p.fdc_id);
      if (!csvPortionsByFdc.has(id)) {
        csvPortionsByFdc.set(id, []);
      }
      csvPortionsByFdc.get(id).push(p);
    }

    const csvBySlug = new Map();
    for (const f of csvFoods) {
      const slug = slugify(f.food_group);
      if (!csvBySlug.has(slug)) {
        csvBySlug.set(slug, []);
      }
      csvBySlug.get(slug).push(f);
    }

    const browserData = await page.evaluate(async () => {
      const F = window.AminoAcidFoods;
      const bySlug = {};
      let badAminoTypeCount = 0;
      let badAminoSamples = [];
      let nullHydroxyprolineCount = 0;
      let zeroHydroxyprolineCount = 0;
      let nullNitrogenFactorCount = 0;
      const zeroTrpWithProtein = [];
      const unknownDerivations = [];

      for (const group of F.FOOD_GROUPS) {
        const rows = await F.loadGroup(group.slug);
        bySlug[group.slug] = rows;

        for (const row of rows) {
          const fdcId = row[0];
          const description = row[1];
          const protein = row[2];
          const nitrogenFactor = row[5];
          const amino = row[6];
          const deriv = row[7];

          if (nitrogenFactor === null) {
            nullNitrogenFactorCount += 1;
          }

          for (let i = 0; i < amino.length; i += 1) {
            const val = amino[i];
            const isValid = val === null || (typeof val === 'number' && Number.isFinite(val));
            if (!isValid) {
              badAminoTypeCount += 1;
              if (badAminoSamples.length < 5) {
                badAminoSamples.push({ fdcId, index: i, type: typeof val, val: String(val) });
              }
            }
          }

          if (amino[18] === null) {
            nullHydroxyprolineCount += 1;
          } else if (amino[18] === 0) {
            zeroHydroxyprolineCount += 1;
          }

          if (amino[0] === 0 && typeof protein === 'number' && protein > 1) {
            zeroTrpWithProtein.push({ fdcId, description, protein, tryptophan: amino[0] });
          }

          for (let i = 0; i < deriv.length; i += 1) {
            const code = deriv[i];
            if (code !== null && !Object.prototype.hasOwnProperty.call(F.DERIVATION_CODES, code)) {
              unknownDerivations.push({ fdcId, amino: F.AMINO_ACIDS[i], code });
            }
          }
        }
      }

      return {
        bySlug,
        badAminoTypeCount,
        badAminoSamples,
        nullHydroxyprolineCount,
        zeroHydroxyprolineCount,
        nullNitrogenFactorCount,
        zeroTrpWithProtein,
        unknownDerivations,
      };
    });

    // Type safety, null vs zero invariants, and derivation code completeness.
    expect(browserData.badAminoTypeCount, JSON.stringify(browserData.badAminoSamples)).toBe(0);
    expect(browserData.nullHydroxyprolineCount).toBe(3462);
    expect(browserData.zeroHydroxyprolineCount).toBeGreaterThan(0);
    expect(browserData.nullNitrogenFactorCount).toBe(869);
    expect(browserData.zeroTrpWithProtein.length).toBeGreaterThan(0);
    expect(
      browserData.zeroTrpWithProtein.some((f) => f.fdcId === 169599 && f.protein === 85.6 && f.tryptophan === 0)
    ).toBe(true);
    expect(browserData.unknownDerivations).toEqual([]);

    // Exhaustive food-by-food and portion-by-portion comparison against CSVs.
    expect(Object.keys(browserData.bySlug).sort()).toEqual([...csvBySlug.keys()].sort());

    let checkedFoods = 0;
    let checkedPortions = 0;
    const mismatches = [];

    for (const [slug, expectedRows] of csvBySlug.entries()) {
      const actualRows = browserData.bySlug[slug];
      if (actualRows.length !== expectedRows.length) {
        mismatches.push(`${slug}: length ${actualRows.length} !== ${expectedRows.length}`);
        continue;
      }

      for (let i = 0; i < expectedRows.length; i += 1) {
        const csvRow = expectedRows[i];
        const genRow = actualRows[i];
        checkedFoods += 1;

        const expectedId = Number(csvRow.fdc_id);
        if (genRow[0] !== expectedId) {
          mismatches.push(`${slug}[${i}]: fdcId ${genRow[0]} !== ${expectedId}`);
        }
        if (genRow[1] !== csvRow.description) {
          mismatches.push(`${slug}[${i}] (${expectedId}): description mismatch`);
        }

        const scalarChecks = [
          ['protein', genRow[2], parseCsvNumberOrNull(csvRow.protein_g)],
          ['water', genRow[3], parseCsvNumberOrNull(csvRow.water_g)],
          ['energy', genRow[4], parseCsvNumberOrNull(csvRow.energy_kcal)],
          ['nitrogenFactor', genRow[5], parseCsvNumberOrNull(csvRow.nitrogen_factor)],
        ];
        for (const [label, actual, expected] of scalarChecks) {
          if (actual !== expected) {
            mismatches.push(`${expectedId} ${label}: got ${actual} (${typeof actual}), expected ${expected}`);
          }
        }

        const genAmino = genRow[6];
        const genDeriv = genRow[7];
        if (genAmino.length !== 19 || genDeriv.length !== 19) {
          mismatches.push(`${expectedId}: amino/derivation length ${genAmino.length}/${genDeriv.length}`);
        } else {
          for (let a = 0; a < EXPECTED_AMINO_ACIDS.length; a += 1) {
            const name = EXPECTED_AMINO_ACIDS[a];
            const expectedVal = parseCsvNumberOrNull(csvRow[`${name}_g`]);
            const actualVal = genAmino[a];
            if (actualVal !== expectedVal) {
              mismatches.push(`${expectedId} ${name}: got ${actualVal} (${typeof actualVal}), expected ${expectedVal}`);
            }
            const rawCode = csvRow[`${name}_derivation`];
            const expectedCode = rawCode === '' ? null : rawCode;
            if (genDeriv[a] !== expectedCode) {
              mismatches.push(`${expectedId} ${name}_derivation: got ${genDeriv[a]}, expected ${expectedCode}`);
            }
          }
        }

        const expectedPortions = csvPortionsByFdc.get(expectedId) || [];
        const genPortions = genRow[8];
        if (genPortions.length !== expectedPortions.length) {
          mismatches.push(`${expectedId}: portion count ${genPortions.length} !== ${expectedPortions.length}`);
        } else {
          for (let p = 0; p < expectedPortions.length; p += 1) {
            checkedPortions += 1;
            const ep = expectedPortions[p];
            const gp = genPortions[p];
            const expectedAmount = parseCsvNumberOrNull(ep.amount);
            const expectedGrams = parseCsvNumberOrNull(ep.gram_weight);
            if (
              gp.length !== 3 ||
              gp[0] !== expectedAmount ||
              gp[1] !== ep.measure ||
              gp[2] !== expectedGrams
            ) {
              mismatches.push(
                `${expectedId} portion[${p}]: got ${JSON.stringify(gp)}, expected ${JSON.stringify([
                  expectedAmount,
                  ep.measure,
                  expectedGrams,
                ])}`
              );
            }
          }
        }

        if (mismatches.length >= 20) break;
      }
      if (mismatches.length >= 20) break;
    }

    expect(mismatches).toEqual([]);
    expect(checkedFoods).toBe(4856);
    expect(checkedPortions).toBe(9817);
  });

  test('rowToFood round-trips rows with nulls, zeros, multiple portions, and no portions', async ({ page, baseURL }) => {
    await loadIndex(page, baseURL);

    const out = await page.evaluate(async () => {
      const F = window.AminoAcidFoods;
      const baked = await F.loadGroup('baked-products');
      const sweets = await F.loadGroup('sweets');
      const beverages = await F.loadGroup('beverages');

      const waffleRow = baked.find((r) => r[0] === 167516);
      const gelatinRow = sweets.find((r) => r[0] === 169599);
      const noPortionsRow = [...baked, ...sweets, ...beverages].find((r) => r[8].length === 0);

      const sampleRows = [waffleRow, gelatinRow, noPortionsRow].filter(Boolean);
      return sampleRows.map((row) => ({
        row,
        food: F.rowToFood(row),
        aminoAcids: F.AMINO_ACIDS,
      }));
    });

    expect(out).toHaveLength(3);

    for (const { row, food, aminoAcids } of out) {
      expect(Object.keys(food).sort()).toEqual([
        'amino',
        'derivation',
        'description',
        'energy',
        'fdcId',
        'nitrogenFactor',
        'portions',
        'protein',
        'water',
      ]);
      expect(food.fdcId).toBe(row[0]);
      expect(food.description).toBe(row[1]);
      expect(food.protein).toBe(row[2]);
      expect(food.water).toBe(row[3]);
      expect(food.energy).toBe(row[4]);
      expect(food.nitrogenFactor).toBe(row[5]);

      expect(Object.keys(food.amino)).toEqual(aminoAcids);
      expect(Object.keys(food.derivation)).toEqual(aminoAcids);
      for (let i = 0; i < aminoAcids.length; i += 1) {
        const name = aminoAcids[i];
        expect(food.amino[name]).toBe(row[6][i]);
        expect(food.derivation[name]).toBe(row[7][i]);
      }

      expect(food.portions).toHaveLength(row[8].length);
      for (let p = 0; p < row[8].length; p += 1) {
        expect(Object.keys(food.portions[p]).sort()).toEqual(['amount', 'grams', 'measure']);
        expect(food.portions[p]).toEqual({
          amount: row[8][p][0],
          measure: row[8][p][1],
          grams: row[8][p][2],
        });
      }
    }

    // Explicit spot checks on waffle (nulls) and gelatin (true zero tryptophan).
    const waffle = out[0].food;
    expect(waffle.nitrogenFactor).toBeNull();
    expect(waffle.amino.hydroxyproline).toBeNull();
    expect(waffle.derivation.hydroxyproline).toBeNull();
    expect(waffle.portions).toHaveLength(2);
    expect(waffle.portions[0]).toEqual({ amount: 1, measure: 'waffle, square', grams: 39 });

    const gelatin = out[1].food;
    expect(gelatin.protein).toBe(85.6);
    expect(gelatin.nitrogenFactor).toBe(5.55);
    expect(gelatin.amino.tryptophan).toBe(0);
    expect(gelatin.amino.cystine).toBe(0);
    expect(gelatin.amino.hydroxyproline).toBeNull();
    expect(gelatin.derivation.tryptophan).toBeNull();

    const noPortions = out[2].food;
    expect(noPortions.portions).toEqual([]);
  });
});
