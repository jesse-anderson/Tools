// Ingredients: formula, what one mole adds to each component, and how it may
// be measured. Formula weights are computed from standard atomic weights.

export const ATOMIC_WEIGHT = {
    H: 1.008, C: 12.011, O: 15.999, Na: 22.98977, Mg: 24.305, S: 32.06,
    Cl: 35.45, K: 39.0983, Ca: 40.078,
};

// Parses formulas like "Ca(C6H11O7)2·H2O" into element counts.
export function parseFormula(formula) {
    const counts = {};
    const parts = formula.split(/[·.*]/);
    for (const part of parts) {
        const m = part.match(/^(\d+)(.*)$/);
        const mult = m ? Number(m[1]) : 1;
        const body = m ? m[2] : part;
        const stack = [{}];
        const re = /([A-Z][a-z]?)(\d*)|(\()|(\))(\d*)/g;
        let t;
        while ((t = re.exec(body))) {
            if (t[1]) {
                const top = stack[stack.length - 1];
                top[t[1]] = (top[t[1]] || 0) + Number(t[2] || 1);
            } else if (t[3]) {
                stack.push({});
            } else {
                const inner = stack.pop();
                const n = Number(t[5] || 1);
                const top = stack[stack.length - 1];
                for (const [el, c] of Object.entries(inner)) top[el] = (top[el] || 0) + c * n;
            }
        }
        for (const [el, c] of Object.entries(stack[0])) counts[el] = (counts[el] || 0) + c * mult;
    }
    return counts;
}

export function formulaWeight(formula) {
    let w = 0;
    for (const [el, n] of Object.entries(parseFormula(formula))) {
        if (!(el in ATOMIC_WEIGHT)) throw new Error(`No atomic weight for ${el}`);
        w += ATOMIC_WEIGHT[el] * n;
    }
    return w;
}

// tspGrams: grams per level US teaspoon where a source gives one; otherwise
// the ingredient is weigh-only. role: raiser, mineral, acid.
// adds: moles of each tool component per mole of ingredient.
export const INGREDIENTS = [
    { id: 'nahco3', name: 'Baking soda (sodium bicarbonate)', formula: 'NaHCO3', adds: { Na: 1, C: 1 },
        role: 'raiser', tspGrams: 4.6, tspSource: 'USDA FoodData Central 175040' },
    { id: 'khco3', name: 'Potassium bicarbonate', formula: 'KHCO3', adds: { K: 1, C: 1 }, role: 'raiser' },
    { id: 'na2co3', name: 'Sodium carbonate (food grade soda ash)', formula: 'Na2CO3', adds: { Na: 2, C: 1 }, role: 'raiser', caustic: true },
    { id: 'k2co3', name: 'Potassium carbonate (food grade)', formula: 'K2CO3', adds: { K: 2, C: 1 }, role: 'raiser', caustic: true },
    { id: 'caoh2', name: 'Pickling lime (calcium hydroxide)', formula: 'Ca(OH)2', adds: { Ca: 1 }, role: 'raiser', caustic: true },
    { id: 'mgoh2', name: 'Magnesium hydroxide', formula: 'Mg(OH)2', adds: { Mg: 1 }, role: 'raiser', slow: true },
    { id: 'caco3', name: 'Calcium carbonate', formula: 'CaCO3', adds: { Ca: 1, C: 1 }, role: 'raiser', slow: true },
    { id: 'nacl', name: 'Table salt (sodium chloride)', formula: 'NaCl', adds: { Na: 1, Cl: 1 },
        role: 'mineral', tspGrams: 6, tspSource: 'UC ANR, canning and table salt' },
    { id: 'kcl', name: 'Potassium chloride (salt substitute)', formula: 'KCl', adds: { K: 1, Cl: 1 }, role: 'mineral' },
    { id: 'kcit', name: 'Potassium citrate monohydrate', formula: 'K3C6H5O7·H2O', adds: { K: 3, Cit: 1 }, role: 'mineral' },
    { id: 'kgluc', name: 'Potassium gluconate', formula: 'KC6H11O7', adds: { K: 1, An: 1 }, anionGfw: 195.15, role: 'mineral' },
    { id: 'cacl2', name: 'Calcium chloride dihydrate', formula: 'CaCl2·2H2O', adds: { Ca: 1, Cl: 2 }, role: 'mineral' },
    { id: 'caso4', name: 'Gypsum (calcium sulfate dihydrate)', formula: 'CaSO4·2H2O', adds: { Ca: 1, SO4: 1 }, role: 'mineral', slow: true },
    { id: 'calac', name: 'Calcium lactate pentahydrate', formula: 'Ca(C3H5O3)2·5H2O', adds: { Ca: 1, An: 2 }, anionGfw: 89.07, role: 'mineral' },
    { id: 'cagluc', name: 'Calcium gluconate monohydrate', formula: 'Ca(C6H11O7)2·H2O', adds: { Ca: 1, An: 2 }, anionGfw: 195.15, role: 'mineral' },
    { id: 'mgso4', name: 'Epsom salt (magnesium sulfate heptahydrate)', formula: 'MgSO4·7H2O', adds: { Mg: 1, SO4: 1 }, role: 'mineral' },
    { id: 'mgcl2', name: 'Magnesium chloride hexahydrate', formula: 'MgCl2·6H2O', adds: { Mg: 1, Cl: 2 }, role: 'mineral' },
    { id: 'citric', name: 'Citric acid (anhydrous)', formula: 'C6H8O7', adds: { Cit: 1 }, role: 'acid' },
    { id: 'citricmh', name: 'Citric acid monohydrate', formula: 'C6H8O7·H2O', adds: { Cit: 1 }, role: 'acid' },
];

for (const ing of INGREDIENTS) ing.fw = formulaWeight(ing.formula);

export function findIngredient(id) {
    const ing = INGREDIENTS.find((x) => x.id === id);
    if (!ing) throw new Error(`Unknown ingredient: ${id}`);
    return ing;
}

// Component totals (mol) from a list of { id, grams }.
export function molesFrom(items) {
    const tot = {};
    for (const { id, grams } of items) {
        const ing = findIngredient(id);
        const mol = grams / ing.fw;
        for (const [c, n] of Object.entries(ing.adds)) tot[c] = (tot[c] || 0) + n * mol;
    }
    return tot;
}
