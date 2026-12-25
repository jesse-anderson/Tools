// Loads the name index for every scorable food from amino-acid-search.json.
// Import this to search; import a group module from amino-acid-foods.js for a
// food's amino acids.

const response = await fetch(new URL('./amino-acid-search.json', import.meta.url));
if (!response.ok) throw new Error(`Could not load the food name index (${response.status})`);
const { groupSlugs, columns, rows } = await response.json();

// A row's groupIndex is an index into GROUP_SLUGS, which follows FOOD_GROUPS.
export const GROUP_SLUGS = Object.freeze(groupSlugs);
export const SEARCH_COLUMNS = Object.freeze(columns);
export const SEARCH_ROWS = Object.freeze(rows);

const AminoAcidSearch = Object.freeze({ GROUP_SLUGS, SEARCH_COLUMNS, SEARCH_ROWS });

window.AminoAcidSearch = AminoAcidSearch;

export default AminoAcidSearch;
