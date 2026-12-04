// Thermodynamic data copied from PHREEQC 3.9.0-17591 phreeqc.dat (citrate
// from minteq.v4.dat, NIST 46.2; brucite and portlandite from wateq4f.dat).
// Each species is a formation reaction from the master species below.

export const PHREEQC_RELEASE = '3.9.0-17591';
export const PHREEQC_DAT_SHA256 = '5745f0be5f5f585e72c647895b9b182388ab1f018db3d654529ce2461de499f1';

// Components the tool tracks; each has one master species.
// alk is the master species' alkalinity, as in SOLUTION_MASTER_SPECIES.
export const MASTERS = {
    Na: { species: 'Na+', z: 1, gfw: 22.98977, alk: 0 },
    K: { species: 'K+', z: 1, gfw: 39.0983, alk: 0 },
    Ca: { species: 'Ca+2', z: 2, gfw: 40.078, alk: 0 },
    Mg: { species: 'Mg+2', z: 2, gfw: 24.305, alk: 0 },
    Cl: { species: 'Cl-', z: -1, gfw: 35.453, alk: 0 },
    SO4: { species: 'SO4-2', z: -2, gfw: 96.0626, alk: 0 },
    C: { species: 'CO3-2', z: -2, gfw: 12.0111, alk: 2 },
    Cit: { species: 'Citrate-3', z: -3, gfw: 189.102, alk: 0 },
    // Gluconate, lactate and similar: pKa near 3.7 to 3.9, so fully dissociated
    // at drinking-water pH; carried as a spectator anion with no complexes.
    An: { species: 'Org-', z: -1, gfw: 1, alk: 0 },
};
export const COMPONENTS = Object.keys(MASTERS);

// Master species activity coefficients ("X = X" entries). Na+ and Cl- carry
// two -gamma lines in the file; PHREEQC keeps the last one read.
export const MASTER_GAMMA = {
    'H+': { a: 9, b: 0 },
    'Na+': { a: 4.08, b: 0.082 },
    'K+': { a: 3.5, b: 0.015 },
    'Ca+2': { a: 5, b: 0.165 },
    'Mg+2': { a: 5.5, b: 0.2 },
    'Cl-': { a: 3.63, b: 0.017 },
    'SO4-2': { a: 5.0, b: -0.04 },
    'CO3-2': { a: 5.4, b: 0 },
    'Citrate-3': null,
    'Org-': null,
};

const KCAL = 4.184;

// comp: moles of each master per mole of species. h: H+ in the reaction.
// w: H2O consumed (OH- = H2O - H+ has w 1). via: built on another species,
// whose log K is added (PHREEQC rewrites these in terms of masters).
// analytic: A1..A6 of log K = A1 + A2 T + A3/T + A4 log10 T + A5/T^2 + A6 T^2.
// dh: kJ/mol, used for van 't Hoff when there is no analytic expression.
// gamma: {a, b} from -gamma; null means PHREEQC's default (Davies if charged,
// log g = 0.1 I if neutral).
export const SPECIES = [
    { name: 'OH-', z: -1, comp: {}, h: -1, w: 1, logk: -14, dh: 56.4,
        analytic: [293.29227, 0.1360833, -10576.913, -123.73158, 0, -6.996455e-5], gamma: { a: 3.5, b: 0 } },
    { name: 'HCO3-', z: -1, comp: { C: 1 }, h: 1, logk: 10.329, dh: -3.561 * KCAL,
        analytic: [107.8871, 0.03252849, -5151.79, -38.92561, 563713.9], gamma: { a: 5.4, b: 7.8e-3 } },
    { name: 'CO2', z: 0, comp: { C: 1 }, h: 2, w: -1, logk: 16.681, dh: -5.738 * KCAL,
        analytic: [464.1965, 0.09344813, -26986.16, -165.75951, 2248628.9], gamma: { a: 0, b: 0.066 } },
    { name: '(CO2)2', z: 0, comp: { C: 2 }, h: 4, w: -2, via: [['CO2', 2]], logk: -1.78, dh: 37.4,
        analytic: [27.623, -3.834e-2, -5361], gamma: { a: 0, b: 0.066 } },
    { name: 'HCl', z: 0, comp: { Cl: 1 }, h: 1, logk: -0.46, dh: -4.6,
        analytic: [0.334, -2.684e-3, 1.015], gamma: { a: 0, b: 0.4256 } },
    { name: 'HSO4-', z: -1, comp: { SO4: 1 }, h: 1, logk: 1.988, dh: 3.85 * KCAL,
        analytic: [-56.889, 0.006473, 2307.9, 19.8858], gamma: null },
    { name: 'CaOH+', z: 1, comp: { Ca: 1 }, h: -1, w: 1, logk: -12.78, dh: 0, gamma: null },
    { name: 'CaCO3', z: 0, comp: { Ca: 1, C: 1 }, logk: 3.224, dh: 3.545 * KCAL,
        analytic: [-1228.732, -0.29944, 35512.75, 485.818], gamma: null },
    { name: 'CaHCO3+', z: 1, comp: { Ca: 1, C: 1 }, h: 1, logk: 6.27, dh: 34.23 * KCAL,
        analytic: [56.273, -4.1779e-2, -11194], gamma: { a: 6, b: 0 } },
    { name: 'CaSO4', z: 0, comp: { Ca: 1, SO4: 1 }, logk: 2.14, dh: 24.4,
        analytic: [1.478, 8.29e-3, -538.2], gamma: { a: 0, b: 4.45e-2 } },
    { name: 'CaHSO4+', z: 1, comp: { Ca: 1, SO4: 1 }, h: 1, via: [['HSO4-', 1]], logk: 1.08, dh: 0, gamma: null },
    { name: 'MgOH+', z: 1, comp: { Mg: 1 }, h: -1, w: 1, logk: -11.44, dh: 15.952 * KCAL, gamma: { a: 6.5, b: 0 } },
    { name: 'MgCO3', z: 0, comp: { Mg: 1, C: 1 }, logk: 2.98, dh: 2.713 * KCAL,
        analytic: [0.991, 0.00667], gamma: null },
    { name: 'MgHCO3+', z: 1, comp: { Mg: 1, C: 1 }, h: 1, logk: 11.399, dh: -2.771 * KCAL,
        analytic: [48.6721, 0.03252849, -2614.335, -18.00263, 563713.9], gamma: { a: 4, b: 0 } },
    { name: 'MgSO4', z: 0, comp: { Mg: 1, SO4: 1 }, logk: 2.42, dh: 19.0,
        analytic: [0, 9.64e-3, -136], gamma: { a: 0, b: 0.20 } },
    { name: 'Mg(SO4)2-2', z: -2, comp: { Mg: 1, SO4: 2 }, via: [['MgSO4', 1]], logk: 0.52, dh: -13.6,
        analytic: [0, -1.51e-3, 0, 0, 8.604e4], gamma: { a: 7, b: 0.047 } },
    { name: 'NaHCO3', z: 0, comp: { Na: 1, C: 1 }, h: 1, via: [['HCO3-', 1]], logk: -0.433, dh: 11.4,
        analytic: [-3.589, 7.94e-3, 273], gamma: { a: 0, b: 0.151 } },
    { name: 'NaSO4-', z: -1, comp: { Na: 1, SO4: 1 }, logk: 0.94, dh: 8.23,
        analytic: [-0.304, 4.51e-3, -28.9], gamma: { a: 3.5, b: 0.1072 } },
    { name: 'Na2SO4', z: 0, comp: { Na: 2, SO4: 1 }, logk: -2.37, dh: 82,
        analytic: [15.432, -5.75e-3, -4796], gamma: { a: 0, b: 8.85e-2 } },
    { name: 'KHCO3', z: 0, comp: { K: 1, C: 1 }, h: 1, via: [['HCO3-', 1]], logk: -0.35, dh: 12, gamma: { a: 0, b: 0.1 } },
    { name: 'KSO4-', z: -1, comp: { K: 1, SO4: 1 }, logk: 1.18, dh: 3,
        analytic: [-3.0246, 9.986e-3, 0, 0, 1.093e5], gamma: { a: 5.4, b: 0.19 } },
    // Citrate, minteq.v4.dat (NIST 46.2 and SCD 2.62), without its -gamma 0 0
    // lines so PHREEQC's defaults apply, as in the golden decks.
    { name: 'H(Citrate)-2', z: -2, comp: { Cit: 1 }, h: 1, logk: 6.396, dh: 3.3472, gamma: null },
    { name: 'H2(Citrate)-', z: -1, comp: { Cit: 1 }, h: 2, logk: 11.157, dh: 1.297, gamma: null },
    { name: 'H3(Citrate)', z: 0, comp: { Cit: 1 }, h: 3, logk: 14.285, dh: -2.7614, gamma: null },
    { name: 'Ca(Citrate)-', z: -1, comp: { Ca: 1, Cit: 1 }, logk: 4.87, dh: -8.368, gamma: null },
    { name: 'CaH(Citrate)', z: 0, comp: { Ca: 1, Cit: 1 }, h: 1, logk: 9.26, dh: -0.8368, gamma: null },
    { name: 'CaH2(Citrate)+', z: 1, comp: { Ca: 1, Cit: 1 }, h: 2, logk: 12.257, dh: 0, gamma: null },
    { name: 'Mg(Citrate)-', z: -1, comp: { Mg: 1, Cit: 1 }, logk: 4.89, dh: 8.368, gamma: null },
    { name: 'MgH(Citrate)', z: 0, comp: { Mg: 1, Cit: 1 }, h: 1, logk: 8.91, dh: 3.3472, gamma: null },
    { name: 'MgH2(Citrate)+', z: 1, comp: { Mg: 1, Cit: 1 }, h: 2, logk: 12.2, dh: 0, gamma: null },
    { name: 'Na(Citrate)-2', z: -2, comp: { Na: 1, Cit: 1 }, logk: 1.03, dh: -2.8033, gamma: null },
    { name: 'Na2(Citrate)-', z: -1, comp: { Na: 2, Cit: 1 }, logk: 1.5, dh: -5.1045, gamma: null },
    { name: 'NaH(Citrate)-', z: -1, comp: { Na: 1, Cit: 1 }, h: 1, logk: 6.45, dh: -3.5982, gamma: null },
    { name: 'K(Citrate)-2', z: -2, comp: { K: 1, Cit: 1 }, logk: 1.1, dh: 5.4392, gamma: null },
];

// Saturation index phases, written as IAP terms of masters, H+ and water.
export const PHASES = [
    { name: 'Calcite', comp: { Ca: 1, C: 1 }, logk: -8.45, dh: -3.15 * KCAL,
        analytic: [-67.87, -5.1813e-2, 0, 30.25746], source: 'phreeqc.dat' },
    { name: 'Aragonite', comp: { Ca: 1, C: 1 }, logk: -8.336, dh: -2.589 * KCAL,
        analytic: [-171.9773, -0.077993, 2903.293, 71.595], source: 'phreeqc.dat' },
    { name: 'Gypsum', comp: { Ca: 1, SO4: 1 }, w: 2, logk: -4.55, dh: -6.70,
        analytic: [72.244, -1.474e-2, -4040, -23.7823], source: 'phreeqc.dat' },
    // Written as dissolution by H+: IAP = a(M+2) a(H2O)^2 / a(H+)^2.
    { name: 'Brucite', comp: { Mg: 1 }, h: -2, w: 2, logk: 16.84, dh: -27.1 * KCAL, source: 'wateq4f.dat' },
    { name: 'Portlandite', comp: { Ca: 1 }, h: -2, w: 2, logk: 22.8, dh: -31 * KCAL, source: 'wateq4f.dat' },
];

// CO2(g) = CO2(aq), K = a(CO2) / p(CO2).
export const CO2_GAS = { logk: -1.468, dh: -4.776 * KCAL,
    analytic: [10.5624, -2.3547e-2, -3972.8, 0, 5.8746e5, 1.9194e-5] };

const R_KJ = 8.314462618e-3;
const T_REF = 298.15;

export function logKAt(entry, tk) {
    const a = entry.analytic;
    if (a && a.length) {
        const [a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0] = a;
        return a1 + a2 * tk + a3 / tk + a4 * Math.log10(tk) + a5 / (tk * tk) + a6 * tk * tk;
    }
    return entry.logk - (entry.dh || 0) / (R_KJ * Math.LN10) * (1 / tk - 1 / T_REF);
}

// Relative dielectric constant of water, Bradley and Pitzer 1979, as in
// PHREEQC calc_dielectrics (pressure in atm).
export function dielectric(tc, patm = 1) {
    const T = tc + 273.15;
    const u = [342.79, -5.0866e-3, 9.469e-7, -2.0525, 3.1159e3, -1.8289e2, -8.0325e3, 4.2142e6, 2.1417];
    const d1000 = u[0] * Math.exp(T * (u[1] + T * u[2]));
    const c = u[3] + u[4] / (u[5] + T);
    const b = u[6] + u[7] / T + u[8] * T;
    const pb = patm * 1.01325;
    return d1000 + c * Math.log((b + pb) / (b + 1e3));
}

// Density of pure water in g/cm3, Wagner and Pruss 2002 eqn 2.6 plus PHREEQC's
// pressure polynomial, as in calc_rho_0.
export function waterDensity(tc, patm = 1) {
    const T = tc + 273.15;
    const th = 1 - T / 647.096;
    const b = [1.99274064, 1.09965342, -0.510839303, -1.75493479, -45.5170352, -6.7469445e5];
    const rhoSat = 322.0 * (1 + b[0] * th ** (1 / 3) + b[1] * th ** (2 / 3) + b[2] * th ** (5 / 3)
        + b[3] * th ** (16 / 3) + b[4] * th ** (43 / 3) + b[5] * th ** (110 / 3));
    const p0 = 5.1880000E-02 + tc * (-4.1885519E-04 + tc * (6.6780748E-06 + tc * (-3.6648699E-08 + tc * 8.3501912E-11)));
    const p1 = -6.0251348E-06 + tc * (3.6696407E-07 + tc * (-9.2056269E-09 + tc * (6.7024182E-11 + tc * -1.5947241E-13)));
    const p2 = -2.2983596E-09 + tc * (-4.0133819E-10 + tc * (1.2619821E-11 + tc * (-9.8952363E-14 + tc * 2.3363281E-16)));
    const p3 = 7.0517647E-11 + tc * (6.8566831E-12 + tc * (-2.2829750E-13 + tc * (1.8113313E-15 + tc * -4.2475324E-18)));
    const pSat = Math.exp(11.6702 - 3816.44 / (T - 46.13));
    let pa = Math.max(patm, pSat);
    pa -= (pSat - 1e-6);
    const rho = rhoSat + pa * (p0 + pa * (p1 + pa * (p2 + Math.sqrt(pa) * p3)));
    return Math.max(rho, 0.01) / 1e3;
}

// Debye-Huckel A (log10, (mol/kg)^-0.5) and B (1/Angstrom (mol/kg)^-0.5).
export function debyeHuckel(tc, patm = 1) {
    const T = tc + 273.15;
    const eps = dielectric(tc, patm);
    const e2DkT = 1.671008e-3 / (eps * T);
    const bCm = Math.sqrt(8 * 3.14159265358979 * 6.02252e23 * e2DkT * waterDensity(tc, patm) / 1e3);
    return { A: bCm * e2DkT / (2 * Math.LN10), B: bCm / 1e8, eps };
}
