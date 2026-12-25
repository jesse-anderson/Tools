// Search view and lazy food loader for Amino Acid Lab.
//
// Loads the name index (amino-acid-search.js, 400 KiB of JSON) on first search or JSON
// import rather than at page load, renders at most 50 deterministic matches,
// and loads only the selected food's group module with per-group caching.

import { FOOD_GROUPS, loadGroup, rowToFood } from './amino-acid-foods.js';

export const MAX_SEARCH_RESULTS = 50;

let searchIndexPromise = null;
let searchRowsByFdcId = null;
const groupCache = new Map();

// Dynamically loads amino-acid-search.js once and caches the promise.
export function ensureSearchIndex() {
    if (!searchIndexPromise) {
        searchIndexPromise = import('./amino-acid-search.js').then((mod) => {
            const rows = mod.SEARCH_ROWS;
            const slugs = mod.GROUP_SLUGS;
            searchRowsByFdcId = new Map();
            for (const row of rows) {
                searchRowsByFdcId.set(row[0], row);
            }
            return { rows, slugs };
        });
    }
    return searchIndexPromise;
}

// Filters SEARCH_ROWS by optional groupIndex and ANDed whitespace terms, then
// ranks shorter descriptions first, then A to Z, then fdcId for determinism.
export function filterAndRankSearchRows(rows, query, groupIndex = null) {
    const terms = String(query || '')
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);

    const hasGroup = Number.isInteger(groupIndex) && groupIndex >= 0;
    const matches = [];

    for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        if (hasGroup && row[2] !== groupIndex) continue;
        if (terms.length > 0) {
            const descLower = row[1].toLowerCase();
            let allFound = true;
            for (let t = 0; t < terms.length; t += 1) {
                if (!descLower.includes(terms[t])) {
                    allFound = false;
                    break;
                }
            }
            if (!allFound) continue;
        }
        matches.push(row);
    }

    matches.sort((a, b) => {
        if (a[1].length !== b[1].length) return a[1].length - b[1].length;
        const la = a[1].toLowerCase();
        const lb = b[1].toLowerCase();
        if (la !== lb) return la < lb ? -1 : 1;
        if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
        return a[0] - b[0];
    });

    return matches;
}

async function getGroupRowsCached(slug) {
    if (groupCache.has(slug)) {
        return groupCache.get(slug);
    }
    const rows = await loadGroup(slug);
    groupCache.set(slug, rows);
    return rows;
}

// Loads a single food object by fdcId, loading only its own group module.
// Returns { food, groupIndex } or null if fdcId is not in the USDA index.
export async function loadFoodByFdcId(fdcId) {
    const id = Number(fdcId);
    if (!Number.isInteger(id)) return null;

    const { slugs } = await ensureSearchIndex();
    const indexRow = searchRowsByFdcId ? searchRowsByFdcId.get(id) : null;
    if (!indexRow) return null;

    const groupIndex = indexRow[2];
    const slug = slugs[groupIndex];
    if (!slug) return null;
    const groupRows = await getGroupRowsCached(slug);
    const rawRow = groupRows.find((r) => r[0] === id);
    if (!rawRow) return null;

    return { food: rowToFood(rawRow), groupIndex };
}

function formatIndexProtein(proteinG) {
    if (proteinG === null || proteinG === undefined) {
        return 'protein: no data';
    }
    return `${Number(proteinG).toFixed(1)} g protein / 100 g`;
}

// Wires the food search box, group filter, and result list.
export function createSearchView({
    searchInput,
    groupSelect,
    clearBtn,
    statusEl,
    resultsEl,
    onSelectFood,
}) {
    for (let i = 0; i < FOOD_GROUPS.length; i += 1) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = `${FOOD_GROUPS[i].title} (${FOOD_GROUPS[i].count})`;
        groupSelect.appendChild(opt);
    }

    let searchToken = 0;

    function clearResults(message) {
        resultsEl.replaceChildren();
        statusEl.textContent = message;
    }

    async function runSearch() {
        const query = searchInput.value;
        const groupVal = groupSelect.value;
        const groupIndex = groupVal === '' ? null : Number(groupVal);

        if (query.trim() === '' && groupIndex === null) {
            clearResults('Type a food name or select a food group to search.');
            return;
        }

        const token = ++searchToken;
        statusEl.textContent = 'Loading food index...';

        let index;
        try {
            index = await ensureSearchIndex();
        } catch (err) {
            if (token === searchToken) {
                clearResults(`Could not load food search index: ${err.message}`);
            }
            return;
        }
        if (token !== searchToken) return;

        const matches = filterAndRankSearchRows(index.rows, query, groupIndex);
        const totalCount = matches.length;
        const shown = matches.slice(0, MAX_SEARCH_RESULTS);

        if (totalCount === 0) {
            clearResults('0 matches.');
            return;
        }

        statusEl.textContent = totalCount > MAX_SEARCH_RESULTS
            ? `Showing ${shown.length} of ${totalCount} matches.`
            : `${totalCount} ${totalCount === 1 ? 'match' : 'matches'}.`;

        const frag = document.createDocumentFragment();
        for (const row of shown) {
            const [fdcId, description, rowGroupIndex, proteinG] = row;
            const li = document.createElement('li');
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'search-result-btn';
            btn.dataset.fdcId = String(fdcId);
            btn.dataset.groupIndex = String(rowGroupIndex);

            const descSpan = document.createElement('span');
            descSpan.className = 'search-result-desc';
            descSpan.textContent = description;

            const metaSpan = document.createElement('span');
            metaSpan.className = 'search-result-meta';
            metaSpan.textContent = formatIndexProtein(proteinG);

            btn.appendChild(descSpan);
            btn.appendChild(metaSpan);
            li.appendChild(btn);
            frag.appendChild(li);
        }
        resultsEl.replaceChildren(frag);
    }

    resultsEl.addEventListener('click', async (event) => {
        const btn = event.target.closest('button.search-result-btn');
        if (!btn) return;
        const fdcId = Number(btn.dataset.fdcId);
        btn.disabled = true;
        try {
            const loaded = await loadFoodByFdcId(fdcId);
            if (loaded) {
                onSelectFood(loaded.food, loaded.groupIndex);
            }
        } finally {
            btn.disabled = false;
        }
    });

    searchInput.addEventListener('input', () => {
        runSearch();
    });

    groupSelect.addEventListener('change', () => {
        runSearch();
    });

    clearBtn.addEventListener('click', () => {
        searchInput.value = '';
        groupSelect.value = '';
        clearResults('Type a food name or select a food group to search.');
        searchInput.focus();
    });

    return {
        runSearch,
        loadFoodByFdcId,
        ensureSearchIndex,
        getLoadedGroupSlugs: () => [...groupCache.keys()],
    };
}
