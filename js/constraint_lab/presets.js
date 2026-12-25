// Loads Constraint Lab reference data and holds presets, model descriptions,
// deterministic graph layouts, guided exercises, and glossary definitions.

let anchorsCache = null;
const satlibCache = new Map();

export async function loadAnchors() {
    if (anchorsCache) return anchorsCache;
    const url = new URL('../../data/constraint_lab/anchors.json', import.meta.url);
    const resp = await fetch(url.href);
    if (!resp.ok) throw new Error(`Failed to load anchors.json (${resp.status})`);
    anchorsCache = await resp.json();
    return anchorsCache;
}

export async function loadSatlibFile(filename) {
    if (satlibCache.has(filename)) return satlibCache.get(filename);
    const url = new URL(`../../data/constraint_lab/${filename}`, import.meta.url);
    const resp = await fetch(url.href);
    if (!resp.ok) throw new Error(`Failed to load ${filename} (${resp.status})`);
    const text = await resp.text();
    satlibCache.set(filename, text);
    return text;
}

const DIMACS_INT_RE = /^-?\d+$/;
const DIMACS_NAME_RE = /^[A-Za-z0-9_:@.-]+$/;

// Parse DIMACS header, clauses, and optional variable-name comments (`c var <n> <name>` or `c <n> <name>`).
// Stops at SATLIB '%' trailer; duplicates and out-of-range indices are ignored and recorded in ignoredNameLines.
export function summarizeDimacs(text) {
    const lines = String(text || '').split(/\r?\n/);
    let numVars = 0;
    let headerClauses = 0;
    let maxClauseVar = 0;
    const clauses = [];
    const nameCandidates = [];
    let current = [];

    for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx].trim();
        if (!line) continue;
        if (line.startsWith('%')) break;
        if (line.startsWith('c')) {
            const tokens = line.split(/\s+/);
            if (tokens[0] === 'c') {
                let rawIndex = null;
                let rawName = null;
                if (tokens.length === 4 && tokens[1] === 'var') {
                    rawIndex = tokens[2];
                    rawName = tokens[3];
                } else if (tokens.length === 3) {
                    rawIndex = tokens[1];
                    rawName = tokens[2];
                }
                if (rawIndex !== null && DIMACS_INT_RE.test(rawIndex) && DIMACS_NAME_RE.test(rawName)) {
                    nameCandidates.push({
                        line: idx + 1,
                        index: Number(rawIndex),
                        name: rawName,
                        text: line
                    });
                }
            }
            continue;
        }
        if (line.startsWith('p')) {
            const parts = line.split(/\s+/);
            numVars = Number(parts[2]) || 0;
            headerClauses = Number(parts[3]) || 0;
            continue;
        }
        for (const tok of line.split(/\s+/)) {
            const val = Number(tok);
            if (!Number.isInteger(val)) continue;
            if (val === 0) {
                if (current.length > 0) {
                    clauses.push(current);
                    current = [];
                }
            } else {
                const absVal = Math.abs(val);
                if (absVal > maxClauseVar) maxClauseVar = absVal;
                current.push(val);
            }
        }
    }
    if (current.length > 0) clauses.push(current);

    const effectiveNumVars = numVars > 0 ? numVars : maxClauseVar;
    const byIndex = new Map();
    const seenNames = new Map();
    const ignoredNameLines = [];

    for (const cand of nameCandidates) {
        if (!Number.isInteger(cand.index) || cand.index < 1 || cand.index > effectiveNumVars) {
            ignoredNameLines.push({
                line: cand.line,
                reason: 'out_of_range',
                index: cand.index,
                name: cand.name,
                text: cand.text,
                detail: `Line ${cand.line}: ignored "${cand.text}" (index ${cand.index} is outside 1..${effectiveNumVars})`
            });
            continue;
        }
        if (byIndex.has(cand.index)) {
            ignoredNameLines.push({
                line: cand.line,
                reason: 'duplicate_index',
                index: cand.index,
                name: cand.name,
                text: cand.text,
                detail: `Line ${cand.line}: ignored "${cand.text}" (duplicate index ${cand.index}, keeping ${byIndex.get(cand.index)})`
            });
            continue;
        }
        if (seenNames.has(cand.name)) {
            ignoredNameLines.push({
                line: cand.line,
                reason: 'duplicate_name',
                index: cand.index,
                name: cand.name,
                text: cand.text,
                detail: `Line ${cand.line}: ignored "${cand.text}" (duplicate name "${cand.name}", already assigned to x${seenNames.get(cand.name)})`
            });
            continue;
        }
        byIndex.set(cand.index, cand.name);
        seenNames.set(cand.name, cand.index);
    }

    const varNames = byIndex.size > 0
        ? Array.from({ length: effectiveNumVars }, (_, i) => byIndex.get(i + 1) || `x${i + 1}`)
        : null;

    return {
        numVars: effectiveNumVars,
        headerVars: numVars,
        headerClauses,
        clauses,
        clauseCount: clauses.length,
        varNames,
        namedVarCount: byIndex.size,
        ignoredNameLines
    };
}

// Starter 9x9 Sudoku derived from the Wikipedia example by removing r0c0 and r2c1.
// Has the same unique solution as the Wikipedia anchor, with 1 guess and 1 dead end under pairwise rules.
export const GUIDED_SUDOKU_GIVENS = '.3..7....6..195.....8....6.8...6...34..8.3..17...2...6.6....28....419..5....8..79';

// Mini 4x4 Sudoku warm-up with 4 clues and a unique solution (4231 / 1324 / 3142 / 2413).
export const MINI_4X4_GIVENS = '..3.1......2.4..';
export const MINI_4X4_SOLUTION = '4231132431422413';

// Build a 4x4 Sudoku CP model compatible with solveCpJson and exportCpOrtools.
export function buildMini4x4SudokuCp(givens = MINI_4X4_GIVENS) {
    const clean = String(givens || MINI_4X4_GIVENS).replace(/\s+/g, '');
    const variables = [];
    for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
            const ch = clean[r * 4 + c];
            const d = Number(ch);
            const isGiven = Number.isInteger(d) && d >= 1 && d <= 4;
            variables.push({
                name: `r${r}c${c}`,
                min: isGiven ? d : 1,
                max: isGiven ? d : 4,
                isBool: false
            });
        }
    }
    const constraints = [];
    for (let r = 0; r < 4; r++) {
        constraints.push({ type: 'allDifferent', vars: [0, 1, 2, 3].map((c) => `r${r}c${c}`) });
    }
    for (let c = 0; c < 4; c++) {
        constraints.push({ type: 'allDifferent', vars: [0, 1, 2, 3].map((r) => `r${r}c${c}`) });
    }
    for (let br = 0; br < 2; br++) {
        for (let bc = 0; bc < 2; bc++) {
            const vars = [];
            for (let dr = 0; dr < 2; dr++) {
                for (let dc = 0; dc < 2; dc++) {
                    vars.push(`r${br * 2 + dr}c${bc * 2 + dc}`);
                }
            }
            constraints.push({ type: 'allDifferent', vars });
        }
    }
    const model = { name: 'Mini 4x4 Sudoku', variables, constraints };
    return { model, json: JSON.stringify(model) };
}

// Build a Boolean CNF encoding of the Mini 4x4 Sudoku puzzle (`MINI_4X4_GIVENS`)
// with 1-based cell names like `r1c2=3` so readers can step the same puzzle in SAT and CP tabs.
export function buildMini4x4SudokuSat(givens = MINI_4X4_GIVENS, amo = 'pairwise') {
    const clean = String(givens || MINI_4X4_GIVENS).replace(/\s+/g, '');
    const varNames = [];
    for (let r = 1; r <= 4; r++) {
        for (let c = 1; c <= 4; c++) {
            for (let d = 1; d <= 4; d++) {
                varNames.push(`r${r}c${c}=${d}`);
            }
        }
    }
    const varId = (r, c, d) => (r - 1) * 16 + (c - 1) * 4 + d;

    const clauses = [];
    const seen = new Set();
    const addClause = (lits) => {
        const key = [...lits].sort((a, b) => a - b).join(' ');
        if (seen.has(key)) return;
        seen.add(key);
        clauses.push(lits);
    };

    const allocAux = (prefix) => {
        const id = varNames.length + 1;
        varNames.push(`${prefix}_${id}`);
        return id;
    };

    const addAtMostOne = (lits) => {
        const n = lits.length;
        if (n <= 1) return;
        if (amo === 'sequentialCounter') {
            const aux = [];
            for (let i = 0; i < n - 1; i++) aux.push(allocAux('sc'));
            addClause([-lits[0], aux[0]]);
            addClause([-lits[n - 1], -aux[n - 2]]);
            for (let i = 1; i < n - 1; i++) {
                addClause([-lits[i], aux[i]]);
                addClause([-aux[i - 1], aux[i]]);
                addClause([-lits[i], -aux[i - 1]]);
            }
            return;
        }
        if (amo === 'bitwise') {
            const bits = Math.ceil(Math.log2(n));
            const aux = [];
            for (let k = 0; k < bits; k++) aux.push(allocAux('bw'));
            for (let i = 0; i < n; i++) {
                for (let k = 0; k < bits; k++) {
                    const bitOn = ((i >> k) & 1) === 1;
                    addClause([-lits[i], bitOn ? aux[k] : -aux[k]]);
                }
            }
            return;
        }
        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
                addClause([-lits[i], -lits[j]]);
            }
        }
    };

    // Given clues as unit clauses.
    for (let r = 1; r <= 4; r++) {
        for (let c = 1; c <= 4; c++) {
            const d = Number(clean[(r - 1) * 4 + (c - 1)]);
            if (Number.isInteger(d) && d >= 1 && d <= 4) {
                addClause([varId(r, c, d)]);
            }
        }
    }

    // Each cell holds exactly one digit 1..4.
    for (let r = 1; r <= 4; r++) {
        for (let c = 1; c <= 4; c++) {
            const lits = [1, 2, 3, 4].map((d) => varId(r, c, d));
            addClause(lits);
            addAtMostOne(lits);
        }
    }

    // Each row and each column holds each digit 1..4 exactly once.
    for (let d = 1; d <= 4; d++) {
        for (let r = 1; r <= 4; r++) {
            const lits = [1, 2, 3, 4].map((c) => varId(r, c, d));
            addClause(lits);
            addAtMostOne(lits);
        }
        for (let c = 1; c <= 4; c++) {
            const lits = [1, 2, 3, 4].map((r) => varId(r, c, d));
            addClause(lits);
            addAtMostOne(lits);
        }
        // Each 2x2 box holds each digit 1..4 exactly once.
        for (let br = 0; br < 2; br++) {
            for (let bc = 0; bc < 2; bc++) {
                const lits = [];
                for (let dr = 1; dr <= 2; dr++) {
                    for (let dc = 1; dc <= 2; dc++) {
                        lits.push(varId(br * 2 + dr, bc * 2 + dc, d));
                    }
                }
                addClause(lits);
                addAtMostOne(lits);
            }
        }
    }

    return {
        cnf: {
            name: 'Mini 4x4 Sudoku CNF',
            numVars: varNames.length,
            clauses,
            varNames
        }
    };
}

// Fixed shift request table for the 7-day Week with Requests preset (20 requests, 3 conflict pairs).
// Two nurses also request two shifts on the same day, creating trade-offs between 15, 16, and 17 met.
export const NURSE_WEEK_REQUESTS = [
    ['ana', 'mon', 'morning'],
    ['ben', 'mon', 'morning'],
    ['ana', 'mon', 'evening'],
    ['chen', 'mon', 'night'],
    ['dana', 'tue', 'morning'],
    ['eli', 'tue', 'morning'],
    ['dana', 'tue', 'evening'],
    ['ben', 'tue', 'night'],
    ['chen', 'wed', 'morning'],
    ['eli', 'wed', 'evening'],
    ['ana', 'wed', 'night'],
    ['dana', 'thu', 'morning'],
    ['ben', 'thu', 'evening'],
    ['chen', 'thu', 'night'],
    ['eli', 'fri', 'morning'],
    ['ana', 'fri', 'evening'],
    ['ben', 'fri', 'evening'],
    ['dana', 'sat', 'morning'],
    ['chen', 'sat', 'evening'],
    ['eli', 'sun', 'morning']
];

export const NURSE_PRESETS = {
    basic: {
        key: 'basic',
        label: 'Basic roster (4 nurses, 3 days)',
        defaultValOrdering: 'minValue'
    },
    requests: {
        key: 'requests',
        label: 'Week with requests (5 nurses, 7 days)',
        defaultValOrdering: 'maxValue'
    },
    float: {
        key: 'float',
        label: 'Float nurse (ICU + ER)',
        defaultValOrdering: 'minValue'
    },
    sick_call: {
        key: 'sick_call',
        label: 'Sick call (Raj out)',
        defaultValOrdering: 'minValue'
    }
};

// Build a Nurse Scheduling CP model JSON compatible with solveCpJson and exportCpOrtools.
export function buildNurseSchedulingCp(scenarioKey = 'basic', { floatAvailable = false } = {}) {
    if (scenarioKey === 'requests') {
        const nurses = ['ana', 'ben', 'chen', 'dana', 'eli'];
        const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
        const shifts = ['morning', 'evening', 'night'];
        const reqSet = new Set(NURSE_WEEK_REQUESTS.map(([n, d, s]) => `work_${n}_${d}_${s}`));

        // Place requested variables first so First-Fail tie-breaking explores request trade-offs directly.
        const allVars = [];
        for (const d of days) {
            for (const s of shifts) {
                for (const n of nurses) {
                    allVars.push({ name: `work_${n}_${d}_${s}`, min: 0, max: 1, isBool: true });
                }
            }
        }
        const variables = [
            ...allVars.filter((v) => reqSet.has(v.name)),
            ...allVars.filter((v) => !reqSet.has(v.name))
        ];

        const constraints = [];
        for (const d of days) {
            for (const s of shifts) {
                constraints.push({
                    type: 'exactlyOne',
                    literals: nurses.map((n) => ({ var: `work_${n}_${d}_${s}`, negated: false }))
                });
            }
        }
        for (const n of nurses) {
            for (const d of days) {
                constraints.push({
                    type: 'atMostOne',
                    literals: shifts.map((s) => ({ var: `work_${n}_${d}_${s}`, negated: false }))
                });
            }
        }
        for (const n of nurses) {
            const terms = [];
            for (const d of days) {
                for (const s of shifts) {
                    terms.push({ var: `work_${n}_${d}_${s}`, coeff: 1 });
                }
            }
            constraints.push({ type: 'linear', terms, lb: 4, ub: 5 });
        }

        const objective = {
            sense: 'maximize',
            terms: NURSE_WEEK_REQUESTS.map(([n, d, s]) => ({ var: `work_${n}_${d}_${s}`, coeff: 1 })),
            constant: 0
        };
        const model = {
            name: 'Nurse Scheduling: Week with Requests',
            variables,
            constraints,
            objective
        };
        return {
            model,
            json: JSON.stringify(model),
            english: 'Schedule 5 nurses (Ana, Ben, Chen, Dana, Eli) across 7 days and 3 shifts (morning, evening, night) with one nurse per shift, at most one shift per day, 4 to 5 shifts per nurse, maximizing 20 shift requests.'
        };
    }

    if (scenarioKey === 'float' || scenarioKey === 'sick_call') {
        const isSickCall = scenarioKey === 'sick_call';
        const useFloat = isSickCall ? Boolean(floatAvailable) : true;
        const days = ['day1', 'day2', 'day3'];
        const shifts = ['day', 'night'];
        const deptNurses = {
            icu: useFloat ? ['ana', 'raj', 'dana'] : ['ana', 'raj'],
            er: useFloat ? ['ben', 'kim', 'dana'] : ['ben', 'kim']
        };
        const allNurses = useFloat ? ['ana', 'raj', 'ben', 'kim', 'dana'] : ['ana', 'raj', 'ben', 'kim'];

        const variables = [];
        for (const dept of ['icu', 'er']) {
            for (const n of deptNurses[dept]) {
                for (const d of days) {
                    for (const s of shifts) {
                        const isOut = isSickCall && n === 'raj';
                        variables.push({
                            name: `work_${n}_${dept}_${d}_${s}`,
                            min: 0,
                            max: isOut ? 0 : 1,
                            isBool: true
                        });
                    }
                }
            }
        }

        // Order day-by-day (day shifts, daily at-most-one, night shifts) so sick-call propagation
        // detects an uncovered night shift immediately after forcing the sole nurse onto the day shift.
        const constraints = [];
        for (const d of days) {
            for (const dept of ['icu', 'er']) {
                constraints.push({
                    type: 'exactlyOne',
                    literals: deptNurses[dept].map((n) => ({ var: `work_${n}_${dept}_${d}_day`, negated: false }))
                });
            }
            for (const n of allNurses) {
                const lits = [];
                for (const dept of ['icu', 'er']) {
                    if (!deptNurses[dept].includes(n)) continue;
                    for (const s of shifts) {
                        lits.push({ var: `work_${n}_${dept}_${d}_${s}`, negated: false });
                    }
                }
                constraints.push({ type: 'atMostOne', literals: lits });
            }
            for (const dept of ['icu', 'er']) {
                constraints.push({
                    type: 'exactlyOne',
                    literals: deptNurses[dept].map((n) => ({ var: `work_${n}_${dept}_${d}_night`, negated: false }))
                });
            }
        }
        if (useFloat) {
            const erTerms = [];
            for (const d of days) {
                for (const s of shifts) {
                    erTerms.push({ var: `work_dana_er_${d}_${s}`, coeff: 1 });
                }
            }
            constraints.push({ type: 'linear', terms: erTerms, lb: 0, ub: 2 });
        }
        for (const n of allNurses) {
            if (isSickCall && n === 'raj') continue;
            const terms = [];
            for (const dept of ['icu', 'er']) {
                if (!deptNurses[dept].includes(n)) continue;
                for (const d of days) {
                    for (const s of shifts) {
                        terms.push({ var: `work_${n}_${dept}_${d}_${s}`, coeff: 1 });
                    }
                }
            }
            constraints.push({ type: 'linear', terms, lb: 2, ub: 3 });
        }

        const name = isSickCall
            ? (useFloat ? 'Nurse Scheduling: Sick Call (Float On)' : 'Nurse Scheduling: Sick Call (Float Off)')
            : 'Nurse Scheduling: Float Nurse (ICU & ER)';
        const english = isSickCall
            ? (useFloat
                ? 'Raj is out sick from ICU across all 3 days, with float nurse Dana available to cover ICU or ER (at most 2 ER shifts). Each department needs 1 nurse per day and night shift, and every active nurse works 2 to 3 shifts with at most one shift a day.'
                : 'Raj is out sick from ICU across all 3 days, and float nurse Dana is unavailable. Each department needs 1 nurse per day and night shift with at most one shift a day, leaving ICU short-staffed.')
            : 'Schedule ICU nurses (Ana, Raj), ER nurses (Ben, Kim), and float nurse Dana across 3 days (day and night shifts). Each department needs 1 nurse per shift, every nurse works 2 to 3 shifts and at most one shift a day, and Dana takes at most 2 ER shifts.';
        const model = { name, variables, constraints };
        return { model, json: JSON.stringify(model), english };
    }

    // Default: Basic roster (OR-Tools docs example: 4 nurses, 3 days, 3 shifts, 2 to 3 shifts each).
    const nurses = ['ana', 'ben', 'chen', 'dana'];
    const days = ['day1', 'day2', 'day3'];
    const shifts = ['morning', 'evening', 'night'];
    const variables = [];
    for (const n of nurses) {
        for (const d of days) {
            for (const s of shifts) {
                variables.push({ name: `work_${n}_${d}_${s}`, min: 0, max: 1, isBool: true });
            }
        }
    }
    const constraints = [];
    for (const d of days) {
        for (const s of shifts) {
            constraints.push({
                type: 'exactlyOne',
                literals: nurses.map((n) => ({ var: `work_${n}_${d}_${s}`, negated: false }))
            });
        }
    }
    for (const n of nurses) {
        for (const d of days) {
            constraints.push({
                type: 'atMostOne',
                literals: shifts.map((s) => ({ var: `work_${n}_${d}_${s}`, negated: false }))
            });
        }
    }
    for (const n of nurses) {
        const terms = [];
        for (const d of days) {
            for (const s of shifts) {
                terms.push({ var: `work_${n}_${d}_${s}`, coeff: 1 });
            }
        }
        constraints.push({ type: 'linear', terms, lb: 2, ub: 3 });
    }
    const model = { name: 'Nurse Scheduling: Basic Roster', variables, constraints };
    return {
        model,
        json: JSON.stringify(model),
        english: 'Schedule 4 nurses (Ana, Ben, Chen, Dana) across 3 days and 3 shifts (morning, evening, night): one nurse per shift, at most one shift a day, and 2 or 3 shifts per nurse.'
    };
}

export const OVEN_PRESETS = {
    bakery: {
        key: 'bakery',
        label: 'Bakery day (4 jobs, 8:00 to 14:00)',
        startHour: 8,
        endHour: 14,
        jobs: [
            { id: 'bread', name: 'Bread', duration: 2, deadline: 14, colorKey: 'info' },
            { id: 'cookies', name: 'Cookies', duration: 1, deadline: 10, colorKey: 'warn' },
            { id: 'pie', name: 'Pie', duration: 2, deadline: 14, colorKey: 'purple' },
            { id: 'cake', name: 'Cake', duration: 1, deadline: 14, colorKey: 'ok' }
        ],
        precedences: [
            { before: 'bread', after: 'pie', reason: 'shared dough' }
        ],
        rulesSummary: 'One oven from 8:00 to 14:00. Pie must start after Bread finishes (shared dough). Cookies must finish by 10:00.',
        english: 'Schedule 4 bakery jobs (Bread 2 h, Cookies 1 h, Pie 2 h, Cake 1 h) in one oven from 8:00 to 14:00 so no two jobs overlap, Pie starts after Bread finishes (shared dough), and Cookies finishes by 10:00.'
    },
    overbooked: {
        key: 'overbooked',
        label: 'Overbooked morning (no schedule fits)',
        startHour: 8,
        endHour: 14,
        jobs: [
            { id: 'bread', name: 'Bread', duration: 2, deadline: 12, colorKey: 'info' },
            { id: 'cookies', name: 'Cookies', duration: 1, deadline: 11, colorKey: 'warn' },
            { id: 'pie', name: 'Pie', duration: 2, deadline: 12, colorKey: 'purple' },
            { id: 'cake', name: 'Cake', duration: 1, deadline: 14, colorKey: 'ok' }
        ],
        precedences: [
            { before: 'bread', after: 'pie', reason: 'shared dough' }
        ],
        rulesSummary: 'One oven from 8:00 to 14:00. Pie must start after Bread finishes. Bread and Pie must finish by 12:00, and Cookies must finish by 11:00.',
        english: 'Schedule 4 bakery jobs (Bread 2 h by 12:00, Pie 2 h by 12:00 after Bread, Cookies 1 h by 11:00, Cake 1 h by 14:00) in one oven. The morning window 8:00 to 12:00 is overbooked, so no valid schedule exists.'
    }
};

// Build a time-indexed boolean CP model for Oven Scheduling compatible with solveCpJson and exportCpOrtools.
export function buildOvenSchedulingCp(scenarioKey = 'bakery') {
    const preset = OVEN_PRESETS[scenarioKey] || OVEN_PRESETS.bakery;
    const { startHour, endHour, jobs, precedences } = preset;

    const variables = [];
    const jobStarts = new Map();
    for (const job of jobs) {
        const dl = job.deadline ?? endHour;
        const starts = [];
        for (let t = startHour; t + job.duration <= dl; t++) {
            variables.push({ name: `start_${job.id}_${t}`, min: 0, max: 1, isBool: true });
            starts.push(t);
        }
        jobStarts.set(job.id, starts);
    }

    const constraints = [];
    // Each job gets exactly one start hour.
    for (const job of jobs) {
        const starts = jobStarts.get(job.id) || [];
        constraints.push({
            type: 'exactlyOne',
            literals: starts.map((t) => ({ var: `start_${job.id}_${t}`, negated: false }))
        });
    }
    // Precedence rules (A before B) written as implications so late A forbids early B.
    for (const prec of precedences) {
        const jobA = jobs.find((j) => j.id === prec.before);
        if (!jobA) continue;
        for (const tA of jobStarts.get(prec.before) || []) {
            for (const tB of jobStarts.get(prec.after) || []) {
                if (tB < tA + jobA.duration) {
                    constraints.push({
                        type: 'implication',
                        antecedent: { var: `start_${prec.before}_${tA}`, negated: false },
                        consequent: { var: `start_${prec.after}_${tB}`, negated: true }
                    });
                }
            }
        }
    }
    // For each hour, at most one job occupies the oven.
    for (let h = startHour; h < endHour; h++) {
        const lits = [];
        for (const job of jobs) {
            for (const t of jobStarts.get(job.id) || []) {
                if (t <= h && h < t + job.duration) {
                    lits.push({ var: `start_${job.id}_${t}`, negated: false });
                }
            }
        }
        if (lits.length > 1) {
            constraints.push({ type: 'atMostOne', literals: lits });
        }
    }

    const model = {
        name: `Oven Scheduling: ${preset.key === 'overbooked' ? 'Overbooked Morning' : 'Bakery Day'}`,
        variables,
        constraints
    };
    return { model, json: JSON.stringify(model), preset, english: preset.english };
}

// Export an Oven Scheduling CP model to DIMACS CNF with `c var <n> <Job>@<h>:00` comments.
export function exportOvenDimacs(model, preset = OVEN_PRESETS.bakery) {
    const vars = model?.variables || [];
    const varToId = new Map();
    const nameLines = [];
    const jobById = new Map((preset?.jobs || []).map((j) => [j.id, j]));

    vars.forEach((v, idx) => {
        const id = idx + 1;
        varToId.set(v.name, id);
        const m = /^start_([a-z0-9]+)_(\d+)$/.exec(v.name);
        const label = m
            ? `${jobById.get(m[1])?.name || m[1]}@${m[2]}:00`
            : v.name;
        nameLines.push(`c var ${id} ${label}`);
    });

    const clauses = [];
    const seen = new Set();
    const addClause = (lits) => {
        const key = [...lits].sort((a, b) => a - b).join(' ');
        if (seen.has(key)) return;
        seen.add(key);
        clauses.push(lits);
    };

    for (const con of model?.constraints || []) {
        if (con.type === 'exactlyOne' && Array.isArray(con.literals)) {
            const ids = con.literals.map((l) => varToId.get(l.var)).filter(Boolean);
            if (ids.length > 0) addClause(ids);
            for (let i = 0; i < ids.length; i++) {
                for (let j = i + 1; j < ids.length; j++) {
                    addClause([-ids[i], -ids[j]]);
                }
            }
        } else if (con.type === 'atMostOne' && Array.isArray(con.literals)) {
            const ids = con.literals.map((l) => varToId.get(l.var)).filter(Boolean);
            for (let i = 0; i < ids.length; i++) {
                for (let j = i + 1; j < ids.length; j++) {
                    addClause([-ids[i], -ids[j]]);
                }
            }
        } else if (con.type === 'implication' && con.antecedent?.var && con.consequent?.var) {
            const a = varToId.get(con.antecedent.var);
            const b = varToId.get(con.consequent.var);
            if (a && b) {
                const litA = con.antecedent.negated ? a : -a;
                const litB = con.consequent.negated ? -b : b;
                addClause([litA, litB]);
            }
        }
    }

    const lines = [
        `c ${model.name || 'Oven Scheduling'}`,
        ...nameLines,
        `p cnf ${vars.length} ${clauses.length}`,
        ...clauses.map((cl) => `${cl.join(' ')} 0`)
    ];
    return `${lines.join('\n')}\n`;
}

export const PROBLEM_MAP = [
    {
        mode: 'cp',
        shape: 'Picking values from finite choices under rules like "all different"',
        paradigm: 'Constraint Programming (CP)',
        example: 'Sudoku, N-Queens, assigning workers to tasks',
        output: 'A valid answer plus a check that every rule holds (or the cheapest valid answer)'
    },
    {
        mode: 'cp',
        cpPreset: 'nurse_scheduling',
        shape: 'Scheduling people or jobs onto shifts and time slots under non-overlap, ordering, and deadline rules',
        paradigm: 'Scheduling (CP)',
        example: 'Nurse rostering (shifts, requests, float, sick calls), Oven scheduling (non-overlapping jobs)',
        output: 'A valid roster or timeline meeting every rule, or proof that a shift or job cannot fit'
    },
    {
        mode: 'sat',
        shape: 'True/false logic puzzles written as "at least one of these holds" rules',
        paradigm: 'Boolean Logic (SAT)',
        example: 'Pigeonhole puzzle, 8-Queens in logic, 3-SAT benchmarks',
        output: 'True/false values that satisfy every rule, or a step-by-step proof that none exist'
    },
    {
        mode: 'coloring',
        shape: 'Labeling connected items so neighbors never share a label',
        paradigm: 'Graph Coloring (fast guesses vs exact proof)',
        example: 'Crown graph, triangle-free Grotzsch graph, Petersen graph',
        output: 'A quick valid coloring from fast rules, vs the proved smallest number of colors'
    },
    {
        mode: 'lpmip',
        shape: 'Maximizing profit or minimizing cost under linear budgets',
        paradigm: 'Linear & Integer Programming (LP / MIP)',
        example: 'Factory product mix (Wyndor), 0-1 Knapsack packing',
        output: 'Best continuous or whole-number plan, plus the value of extra budget (shadow prices)'
    },
    {
        mode: 'flows',
        shape: 'Moving supply through a network of pipes, routes, or pairings',
        paradigm: 'Network Flows & Matchings',
        example: 'Max flow & bottleneck cut, one-to-one pairing, cheapest shipping',
        output: 'Flow on each link plus proof via the tightest bottleneck cut or link prices'
    }
];

export const MODE_EXERCISES = {
    cp: [
        {
            id: 'cp-inkala-regin',
            title: 'Global AllDifferent vs pairwise on Inkala 2012',
            change: 'Switch AllDifferent from Pairwise to Global (Regin) on Inkala 2012 Sudoku, or click Compare.',
            watch: 'Watch search nodes drop from 1,851 (pairwise) to 59 (Regin matching) and Regin prunings climb.',
            action: { mode: 'cp', preset: 'sudoku_inkala', compare: 'alldiff' }
        },
        {
            id: 'cp-nqueens-ordering',
            title: 'Variable ordering on 8-Queens',
            change: 'Switch Variable Ordering between Input Order and First-Fail (smallest domain first) on 8-Queens.',
            watch: 'Watch search nodes and backtracks change as First-Fail detects tight rows earlier.',
            action: { mode: 'cp', preset: 'nqueens', n: 8, compare: 'ordering' }
        },
        {
            id: 'cp-worker-bound',
            title: 'Bound tightening on Worker Assignment',
            change: 'Load Worker Task Assignment and step through incumbent updates.',
            watch: 'Watch the incumbent cost tighten from the first feasible assignment down to the optimal cost of 13.',
            action: { mode: 'cp', preset: 'worker_assignment' }
        },
        {
            id: 'cp-nurse-sickcall',
            title: 'Float coverage during an ICU sick call',
            change: 'Load Nurse Scheduling (Sick call) and toggle Float nurse available off vs on.',
            watch: 'Watch propagation prove ICU night on Day 1 impossible without a float nurse, then solve when Dana covers ICU.',
            action: { mode: 'cp', preset: 'nurse_scheduling', nurseScenario: 'sick_call', floatAvailable: false }
        },
        {
            id: 'cp-oven-overbooked',
            title: 'Why an overbooked bakery morning fails',
            change: 'Load Oven Scheduling (Overbooked morning) and step through each dead end.',
            watch: 'Watch non-overlap and Pie-after-Bread rules exhaust every morning start for Bread until Pie has no slot left.',
            action: { mode: 'cp', preset: 'oven_scheduling', ovenScenario: 'overbooked' }
        }
    ],
    sat: [
        {
            id: 'sat-cdcl-dpll',
            title: 'Clause learning: CDCL vs DPLL on uuf50-01.cnf',
            change: 'Load SATLIB uuf50-01.cnf (UNSAT) and compare CDCL against DPLL.',
            watch: 'Watch conflicts and decisions: CDCL learns 1-UIP clauses to prune repeated dead ends while DPLL backtracks chronologically.',
            action: { mode: 'sat', preset: 'satlib_uuf50', compare: 'cdcl_dpll' }
        },
        {
            id: 'sat-php-graph',
            title: 'Implication graph & RUP proof on PHP(4,3)',
            change: 'Load Pigeonhole PHP(4,3) with CDCL and step to a conflict step.',
            watch: 'Inspect the implication graph from decision literals to CONFLICT, then see the learned 1-UIP clause and final verified RUP proof.',
            action: { mode: 'sat', preset: 'php43', algorithm: 'cdcl' }
        },
        {
            id: 'sat-amo-8queens',
            title: 'At-Most-One encoding tradeoffs on 8-Queens',
            change: 'Compare Pairwise, Sequential Counter (Sinz 2005), and Bitwise encodings in the AMO panel.',
            watch: 'Watch auxiliary variable count vs clause count and how each encoding affects propagations and conflicts.',
            action: { mode: 'sat', preset: 'nqueens8', compare: 'amo' }
        }
    ],
    coloring: [
        {
            id: 'col-crown-order',
            title: 'Why greedy order can fail badly (Crown 6+6)',
            change: 'Select Crown 6+6 and run Greedy in interleaved order [0,6,1,7,...] vs DSATUR, CP, and SAT.',
            watch: 'Watch Greedy use 6 colors on a 2-colorable bipartite graph, while DSATUR, CP, and SAT all find 2.',
            action: { mode: 'coloring', preset: 'crown', runAll: true, greedyOrder: 'interleaved' }
        },
        {
            id: 'col-grotzsch',
            title: 'Triangle-free does not mean 3-colorable (Grotzsch)',
            change: 'Select Grotzsch (Mycielski 4) and run all four methods.',
            watch: 'Watch CP and SAT prove chromatic number = 4 even though the graph has 0 triangles.',
            action: { mode: 'coloring', preset: 'grotzsch', runAll: true }
        }
    ],
    lpmip: [
        {
            id: 'lp-wyndor-duals',
            title: 'Simplex corners and shadow prices on Wyndor',
            change: 'Step through the Wyndor 2-variable LP from corner (0,0) to (2,6).',
            watch: 'Watch the objective line slide to 36 and check the dual prices [0, 1.5, 1]: Plant 1 has slack so its dual is 0.',
            action: { mode: 'lpmip', preset: 'wyndor' }
        },
        {
            id: 'mip-knapsack-gap',
            title: 'Why rounding an LP answer can miss the integer optimum',
            change: 'Load 0-1 Knapsack (MIP) and compare LP Relaxation (26.5), Round-Down (23), and Integer MIP (25).',
            watch: 'Watch Branch-and-Bound split on fractional x_2 = 0.5 and prune nodes whose LP bound cannot beat incumbent 25.',
            action: { mode: 'lpmip', preset: 'knapsack_mip' }
        },
        {
            id: 'mip-iou',
            title: 'Unbounded relaxation with no integer solution',
            change: 'Load the INFEASIBLE_OR_UNBOUNDED MIP example (0.5 <= 2x - 2y <= 1.5).',
            watch: 'Watch the engine report INFEASIBLE_OR_UNBOUNDED honestly with its unbounded-relaxation certificate.',
            action: { mode: 'lpmip', preset: 'mip_iou' }
        }
    ],
    flows: [
        {
            id: 'flow-clrs-cut',
            title: 'Augmenting paths to Min Cut on CLRS Fig. 26.1',
            change: 'Step through Max Flow and toggle the Residual Graph view at each augmentation.',
            watch: 'Watch total flow climb to 23 until no s-to-t residual path exists, exposing the min cut {s, v1, v2, v4} of capacity 23.',
            action: { mode: 'flows', preset: 'maxflow_clrs' }
        },
        {
            id: 'flow-bipartite-konig',
            title: 'Maximum matching equals minimum vertex cover',
            change: 'Load Bipartite Matching and step through the 4 unit augmentations.',
            watch: 'Watch the final certificate verify matching size 4 equals minimum vertex cover size 4 (Konig theorem).',
            action: { mode: 'flows', preset: 'bipartite' }
        },
        {
            id: 'flow-mcf-potentials',
            title: 'Reduced costs and potentials in Min-Cost Flow',
            change: 'Load Min-Cost Flow (OR-Tools 5-node preset) and step through the 5 shortest-path augmentations.',
            watch: 'Watch total cost reach 150 while node potentials satisfy reduced-cost complementary slackness on every arc.',
            action: { mode: 'flows', preset: 'min_cost_flow' }
        }
    ],
    cpsat: [
        {
            id: 'cpsat-three-jobs-reuse',
            title: 'Learn one rule and watch it fire again (3 jobs, 1 oven)',
            change: 'Open Three jobs, one oven in CP-SAT Learning and jump to the dead end, then jump to rule reused.',
            watch: 'Watch the dead end derive "If Bread starts at 9:00 or earlier, the day cannot finish before 13:00" and then fire again under the 12:00 cutoff.',
            action: { mode: 'cpsat', preset: 'three_jobs' }
        },
        {
            id: 'cpsat-five-jobs-payoff',
            title: 'Multi-level jump-backs on two ovens (5 jobs)',
            change: 'Switch to Five jobs, two ovens and compare 6 conflicts / 86 steps in Learning vs 152 nodes / 415 steps in Plain CP.',
            watch: 'Watch 5 learned rules, 3 multi-level jump-backs, and Rule #2 firing again on Oven B.',
            action: { mode: 'cpsat', preset: 'five_jobs' }
        },
        {
            id: 'cpsat-ordered-chain-honesty',
            title: 'When learning does not pay off (Ordered chain)',
            change: 'Load Ordered chain (Dough -> Bread -> Pie) and compare both solvers.',
            watch: 'Watch plain CP finish in 1 node and 0 undos (12 steps) with no learned rules reused.',
            action: { mode: 'cpsat', preset: 'ordered_chain' }
        }
    ]
};

export const GLOSSARY = [
    { term: 'Variable', def: 'An unknown choice the solver must assign a value to, such as a cell digit in Sudoku, a Boolean switch in SAT, or a production quantity in an LP.' },
    { term: 'Domain', def: 'The set of values a variable is currently allowed to take, such as {1..9} for an empty Sudoku cell or [0, infinity) for a continuous LP variable.' },
    { term: 'Constraint', def: 'A rule that restricts which combinations of variable values are legal, such as AllDifferent(row), a linear inequality 3x + 2y <= 18, or a SAT clause.' },
    { term: 'Propagation', def: 'Deducing and removing impossible values from variable domains (or forcing Boolean literals via unit clauses) without branching.' },
    { term: 'Fixpoint', def: 'The state where running all constraint propagators again removes no more values, so the solver must either stop or make a search decision.' },
    { term: 'Literal', def: 'A Boolean variable x (positive) or its negation -x (negative). Assigning x = true makes literal x true and -x false.' },
    { term: 'Clause', def: 'A logical OR (disjunction) of literals, such as (x_1 OR -x_2 OR x_3). A clause is satisfied when at least one of its literals is true.' },
    { term: 'CNF', def: 'Conjunctive Normal Form: a logical AND of clauses. Standard input format (DIMACS) for SAT solvers.' },
    { term: 'Relaxation', def: 'A simpler problem formed by dropping difficult constraints, such as dropping integrality in a MIP to solve an LP that provides a valid bound.' },
    { term: 'Feasible', def: 'An assignment that satisfies every constraint and domain bound. A feasible solution is valid, though not yet proved to have the best objective.' },
    { term: 'Optimal', def: 'A feasible solution accompanied by a proof that no other feasible solution can achieve a better objective value.' },
    { term: 'Bound', def: 'A proved limit on the best possible objective value (an upper bound when maximizing, or a lower bound when minimizing), used to prune search branches.' },
    { term: 'Dual', def: 'In linear programming, a multiplier (shadow price) on each constraint. Any dual-feasible assignment bounds the primal objective, and at optimum primal equals dual.' },
    { term: 'Certificate', def: 'Machine-checkable evidence that a solver result is right: an assignment checked against constraints, primal-dual equality, an equal-capacity min cut, or a RUP refutation for UNSAT.' },
    { term: 'Lazy Clause Generation', def: 'A CP-SAT technique where integer constraint propagators explain each bound pruning as a clause on demand, letting a SAT conflict engine learn new rules and backjump.' },
    { term: 'Backjump', def: 'Undoing straight back to the decision level that actually caused a conflict, skipping intermediate guesses that played no part in the dead end.' }
];

// Deterministic 2D layouts in a [0..1] x [0..1] normalized box for coloring presets.
export function getColoringGraphLayout(graphKey, numNodes) {
    const pts = [];
    if (graphKey === 'crown') {
        const half = Math.floor(numNodes / 2);
        for (let i = 0; i < half; i++) {
            const y = 0.12 + (0.76 * i) / Math.max(1, half - 1);
            pts.push({ x: 0.22, y });
        }
        for (let i = 0; i < numNodes - half; i++) {
            const y = 0.12 + (0.76 * i) / Math.max(1, numNodes - half - 1);
            pts.push({ x: 0.78, y });
        }
        return pts;
    }
    if (graphKey === 'petersen' && numNodes === 10) {
        for (let i = 0; i < 5; i++) {
            const a = -Math.PI / 2 + (2 * Math.PI * i) / 5;
            pts.push({ x: 0.5 + 0.4 * Math.cos(a), y: 0.5 + 0.4 * Math.sin(a) });
        }
        for (let i = 0; i < 5; i++) {
            const a = -Math.PI / 2 + (2 * Math.PI * i) / 5;
            pts.push({ x: 0.5 + 0.19 * Math.cos(a), y: 0.5 + 0.19 * Math.sin(a) });
        }
        return pts;
    }
    if (graphKey === 'grotzsch' && numNodes === 11) {
        // Nodes 0..4 inner 5-cycle, 5..9 shadow ring, 10 apex center.
        for (let i = 0; i < 5; i++) {
            const a = -Math.PI / 2 + (2 * Math.PI * i) / 5;
            pts.push({ x: 0.5 + 0.42 * Math.cos(a), y: 0.5 + 0.42 * Math.sin(a) });
        }
        for (let i = 0; i < 5; i++) {
            const a = -Math.PI / 2 + (2 * Math.PI * i) / 5 + Math.PI / 5;
            pts.push({ x: 0.5 + 0.24 * Math.cos(a), y: 0.5 + 0.24 * Math.sin(a) });
        }
        pts.push({ x: 0.5, y: 0.5 });
        return pts;
    }
    if (graphKey === 'mycielski5' && numNodes === 23) {
        // Nodes 0..10 inner Grotzsch, 11..21 outer shadow ring, 22 apex at center.
        for (let i = 0; i < 11; i++) {
            const a = -Math.PI / 2 + (2 * Math.PI * i) / 11;
            pts.push({ x: 0.5 + 0.26 * Math.cos(a), y: 0.5 + 0.26 * Math.sin(a) });
        }
        for (let i = 0; i < 11; i++) {
            const a = -Math.PI / 2 + (2 * Math.PI * i) / 11 + Math.PI / 11;
            pts.push({ x: 0.5 + 0.44 * Math.cos(a), y: 0.5 + 0.44 * Math.sin(a) });
        }
        pts.push({ x: 0.5, y: 0.5 });
        return pts;
    }
    for (let i = 0; i < numNodes; i++) {
        const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, numNodes);
        pts.push({ x: 0.5 + 0.4 * Math.cos(a), y: 0.5 + 0.4 * Math.sin(a) });
    }
    return pts;
}

// Deterministic node positions for the four flow presets in [0..1] x [0..1].
export function getFlowNodePositions(presetKey, model) {
    if (presetKey === 'maxflow_clrs') {
        return {
            s: { x: 0.1, y: 0.5 },
            v1: { x: 0.36, y: 0.22 },
            v2: { x: 0.36, y: 0.78 },
            v3: { x: 0.66, y: 0.22 },
            v4: { x: 0.66, y: 0.78 },
            t: { x: 0.9, y: 0.5 }
        };
    }
    if (presetKey === 'min_cost_flow') {
        return {
            n0: { x: 0.12, y: 0.5 },
            n1: { x: 0.42, y: 0.2 },
            n2: { x: 0.42, y: 0.8 },
            n3: { x: 0.82, y: 0.22 },
            n4: { x: 0.82, y: 0.78 }
        };
    }
    if (presetKey === 'bipartite') {
        const pos = { __source: { x: 0.08, y: 0.5 }, __sink: { x: 0.92, y: 0.5 } };
        const left = model.left || [];
        const right = model.right || [];
        left.forEach((n, i) => {
            pos[n] = { x: 0.33, y: 0.14 + (0.72 * i) / Math.max(1, left.length - 1) };
        });
        right.forEach((n, i) => {
            pos[n] = { x: 0.67, y: 0.14 + (0.72 * i) / Math.max(1, right.length - 1) };
        });
        return pos;
    }
    if (presetKey === 'linear_assignment') {
        const pos = {};
        const workers = model.workers || [];
        const tasks = model.tasks || [];
        workers.forEach((w, i) => {
            pos[w] = { x: 0.24, y: 0.16 + (0.68 * i) / Math.max(1, workers.length - 1) };
        });
        tasks.forEach((t, i) => {
            pos[t] = { x: 0.76, y: 0.16 + (0.68 * i) / Math.max(1, tasks.length - 1) };
        });
        return pos;
    }
    return {};
}
