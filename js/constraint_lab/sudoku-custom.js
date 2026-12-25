// Custom 9x9 Sudoku entry, 81-character paste parser, live duplicate checker,
// and engine-backed uniqueness classification for Constraint Lab.

import { el, clear } from './dom.js';
import { formatCellName } from './lesson-cp.js';

export const UNIQUENESS_NODE_LIMIT = 250;
export const CUSTOM_SOLVE_MAX_NODES = 50000;

const VALID_DIGIT_RE = /^[1-9]$/;
const VALID_CHAR_RE = /^[0-9.]$/;

function formatHumanList(items) {
    if (items.length === 0) return '';
    if (items.length === 1) return items[0];
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    return `${items.slice(0, -1).join('; ')}; and ${items[items.length - 1]}`;
}

// Parse an 81-character Sudoku string (digits 1-9 with . or 0 for blanks; whitespace ignored).
export function parseSudokuString(rawText) {
    const cleaned = String(rawText ?? '').replace(/\s+/g, '');
    if (cleaned.length === 0) {
        return {
            ok: false,
            error: 'Nothing to load: paste 81 characters using digits 1 to 9 and . or 0 for blanks. Kept the current grid.'
        };
    }

    const badChars = [];
    const seenBad = new Set();
    for (const ch of cleaned) {
        if (!VALID_CHAR_RE.test(ch) && !seenBad.has(ch)) {
            seenBad.add(ch);
            badChars.push(ch);
            if (badChars.length >= 3) break;
        }
    }
    if (badChars.length > 0) {
        const quoted = badChars.map((c) => `"${c}"`).join(', ');
        return {
            ok: false,
            error: `Could not load paste: unexpected ${badChars.length === 1 ? 'character' : 'characters'} ${quoted}. Use only digits 1 to 9, with . or 0 for blanks. Kept the current grid.`
        };
    }

    if (cleaned.length !== 81) {
        return {
            ok: false,
            error: `Could not load paste: expected 81 characters, got ${cleaned.length}. Kept the current grid.`
        };
    }

    const cells = new Array(81);
    let clueCount = 0;
    for (let i = 0; i < 81; i++) {
        const ch = cleaned[i];
        if (VALID_DIGIT_RE.test(ch)) {
            cells[i] = ch;
            clueCount += 1;
        } else {
            cells[i] = '';
        }
    }

    return {
        ok: true,
        givens: formatSudokuGivens(cells),
        cells,
        clueCount
    };
}

// Convert an 81-element cell array into the canonical 81-character givens string.
export function formatSudokuGivens(cells) {
    let out = '';
    for (let i = 0; i < 81; i++) {
        const val = String(cells?.[i] ?? '');
        out += VALID_DIGIT_RE.test(val) ? val : '.';
    }
    return out;
}

// Check all 9 rows, 9 columns, and 9 boxes for duplicate clues and name every colliding cell.
export function findSudokuDuplicates(cells) {
    const conflictCells = new Set();
    const conflicts = [];

    const checkGroup = (kind, num, indices) => {
        const byDigit = new Map();
        for (const idx of indices) {
            const val = String(cells?.[idx] ?? '');
            if (!VALID_DIGIT_RE.test(val)) continue;
            if (!byDigit.has(val)) byDigit.set(val, []);
            const r = Math.floor(idx / 9);
            const c = idx % 9;
            byDigit.get(val).push(`r${r}c${c}`);
        }
        for (const [digit, names] of byDigit.entries()) {
            if (names.length < 2) continue;
            for (const name of names) conflictCells.add(name);
            const unitLabel = kind === 'row'
                ? `row ${num}`
                : (kind === 'col' ? `column ${num}` : `box ${num}`);
            const cellWords = formatHumanList(names.map(formatCellName));
            conflicts.push({
                kind,
                num,
                digit: Number(digit),
                cells: names,
                message: `Duplicate ${digit} in ${unitLabel}: ${cellWords}.`
            });
        }
    };

    for (let r = 0; r < 9; r++) {
        const idxs = [];
        for (let c = 0; c < 9; c++) idxs.push(r * 9 + c);
        checkGroup('row', r + 1, idxs);
    }
    for (let c = 0; c < 9; c++) {
        const idxs = [];
        for (let r = 0; r < 9; r++) idxs.push(r * 9 + c);
        checkGroup('col', c + 1, idxs);
    }
    for (let br = 0; br < 3; br++) {
        for (let bc = 0; bc < 3; bc++) {
            const idxs = [];
            for (let dr = 0; dr < 3; dr++) {
                for (let dc = 0; dc < 3; dc++) {
                    idxs.push((br * 3 + dr) * 9 + (bc * 3 + dc));
                }
            }
            checkGroup('box', br * 3 + bc + 1, idxs);
        }
    }

    return {
        hasDuplicates: conflicts.length > 0,
        conflictCells,
        conflicts
    };
}

// Summarize engine primary and uniqueness probe results into a plain-English status object.
export function classifyUniquenessResult(primaryResult, uniquenessResult) {
    if (primaryResult?.status === 'INFEASIBLE') {
        return {
            state: 'none',
            tone: 'is-bad',
            title: 'No solution',
            message: 'The solver proved this puzzle has no valid solution.'
        };
    }
    if (primaryResult?.status === 'UNKNOWN') {
        return {
            state: 'unchecked',
            tone: 'is-warn',
            title: 'Search limit reached',
            message: 'The solver hit its search limit before finding a solution, so uniqueness was not checked.'
        };
    }
    if (!uniquenessResult) {
        return {
            state: 'unchecked',
            tone: 'is-warn',
            title: 'Uniqueness not checked',
            message: 'Uniqueness was not checked for this puzzle.'
        };
    }
    const found = uniquenessResult.stats?.solutionsFound ?? uniquenessResult.solution?.solutionCount ?? 0;
    if (found >= 2) {
        return {
            state: 'multiple',
            tone: 'is-info',
            title: 'More than one solution',
            message: 'This puzzle has more than one valid solution. The lesson below finds one of them.'
        };
    }
    if (uniquenessResult.status === 'OPTIMAL' && found === 1) {
        return {
            state: 'unique',
            tone: 'is-ok',
            title: 'Unique solution',
            message: 'The solver checked and confirmed this puzzle has exactly one solution.'
        };
    }
    return {
        state: 'unchecked',
        tone: 'is-warn',
        title: 'Uniqueness not checked',
        message: 'The solver hit its search limit before ruling out a second solution, so uniqueness was not checked.'
    };
}

// Ask the WASM engine whether a solvable Sudoku has 1 solution, 2+ solutions, or hits the search limit.
export async function checkSudokuUniqueness(engine, modelJson, primaryResult, { maxNodes = UNIQUENESS_NODE_LIMIT } = {}) {
    if (primaryResult?.status === 'INFEASIBLE' || primaryResult?.status === 'UNKNOWN') {
        return classifyUniquenessResult(primaryResult, null);
    }
    const uniqRes = await engine.solveCp(modelJson, {
        allDifferentMode: 'globalRegin',
        varOrdering: 'firstFail',
        valOrdering: 'minValue',
        findAllSolutions: true,
        maxSolutions: 2,
        maxNodes,
        traceBudget: 0
    });
    return classifyUniquenessResult(primaryResult, uniqRes);
}

// Interactive 9x9 Sudoku entry controller mounted inside #customSudokuPanel.
const CHANGED_NOTICE = {
    tone: 'is-warn',
    title: 'Puzzle changed',
    message: 'The lesson below is still for the puzzle you solved last. Press Solve puzzle to update it.'
};

export function createCustomSudokuController({ container, getPresetGivens, onSolve, onTryInSat }) {
    const cells = new Array(81).fill('');
    const inputs = new Array(81);
    const cellEls = new Array(81);
    let activeIdx = 0;
    let editorOpen = true;
    let solved = null;
    let currentNotice = null;
    let validation = findSudokuDuplicates(cells);

    clear(container);

    // Compact summary header shown whenever Your own 9x9 is selected.
    const summaryText = el('span', { className: 'cl-custom-summary-text', id: 'customSudokuSummaryText' });
    const toggleBtn = el('button', {
        type: 'button',
        className: 'cl-btn cl-btn-small',
        id: 'customSudokuToggleBtn',
        'aria-expanded': 'true',
        'aria-controls': 'customSudokuEditorBody',
        text: 'Hide editor'
    });
    const satBtn = el('button', {
        type: 'button',
        className: 'cl-btn cl-btn-small',
        id: 'customSudokuSatBtn',
        text: 'Try in SAT tab'
    });
    const summaryBar = el('div', { className: 'cl-custom-summary-bar', id: 'customSudokuSummaryBar' }, [
        summaryText,
        el('div', { className: 'cl-row cl-row-tight cl-custom-summary-actions' }, [toggleBtn, satBtn])
    ]);

    // Persistent result / uniqueness callout for solved custom puzzles.
    const noticeBox = el('div', {
        className: 'cl-callout cl-custom-notice',
        id: 'customSudokuNotice',
        role: 'status',
        'aria-live': 'polite',
        hidden: true
    });

    // Editor body: Start-from bar, 9x9 input grid, Solve button, keypad, and paste box.
    const editorBody = el('div', { className: 'cl-custom-editor-body', id: 'customSudokuEditorBody' });

    const startFromBar = el('div', {
        className: 'cl-custom-start-bar',
        id: 'customSudokuStartFrom',
        role: 'group',
        'aria-label': 'Start from an existing preset or clear the grid'
    }, [
        el('span', { className: 'cl-nurse-subbar-label', text: 'Start from:' }),
        el('button', { type: 'button', className: 'cl-btn cl-btn-small', dataset: { loadPreset: 'sudoku_guided' }, text: 'Starter 9x9' }),
        el('button', { type: 'button', className: 'cl-btn cl-btn-small', dataset: { loadPreset: 'sudoku_wiki' }, text: 'Wikipedia 9x9' }),
        el('button', { type: 'button', className: 'cl-btn cl-btn-small', dataset: { loadPreset: 'sudoku_inkala' }, text: 'Inkala 2012' }),
        el('button', { type: 'button', className: 'cl-btn cl-btn-small', id: 'customSudokuClearBtn', text: 'Clear grid' })
    ]);

    // 9x9 editable grid with 1..9 row and column headers and roving tabindex.
    const gridFrame = el('div', { className: 'cl-sudoku-input-frame' });
    const colHeader = el('div', { className: 'cl-sudoku-col-labels is-size-9', 'aria-hidden': 'true' }, [
        el('span', { className: 'cl-axis-corner' }),
        ...Array.from({ length: 9 }, (_, c) => el('span', { className: 'cl-axis-lbl', text: String(c + 1) }))
    ]);
    const bodyRow = el('div', { className: 'cl-sudoku-body-row' });
    const rowHeader = el('div', { className: 'cl-sudoku-row-labels is-size-9', 'aria-hidden': 'true' },
        Array.from({ length: 9 }, (_, r) => el('span', { className: 'cl-axis-lbl', text: String(r + 1) }))
    );
    const gridEl = el('div', {
        className: 'cl-sudoku-input-grid',
        id: 'customSudokuGrid',
        role: 'grid',
        'aria-label': 'Enter your 9 by 9 Sudoku clues'
    });

    for (let r = 0; r < 9; r++) {
        for (let c = 0; c < 9; c++) {
            const idx = r * 9 + c;
            const name = `r${r}c${c}`;
            const cellClasses = ['cl-sudoku-in-cell'];
            if (c === 2 || c === 5) cellClasses.push('box-right');
            if (r === 2 || r === 5) cellClasses.push('box-bottom');

            const input = el('input', {
                type: 'text',
                inputmode: 'numeric',
                autocomplete: 'off',
                spellcheck: 'false',
                className: 'cl-sudoku-in-input',
                tabindex: idx === 0 ? '0' : '-1',
                dataset: { cell: name, row: String(r), col: String(c), idx: String(idx) },
                'aria-label': `Row ${r + 1}, column ${c + 1}`
            });
            const dupMark = el('span', { className: 'cl-dup-mark', 'aria-hidden': 'true', text: '!' });
            const cellDiv = el('div', { className: cellClasses.join(' '), role: 'gridcell' }, [input, dupMark]);

            inputs[idx] = input;
            cellEls[idx] = cellDiv;
            gridEl.appendChild(cellDiv);
        }
    }

    bodyRow.append(rowHeader, gridEl);
    gridFrame.append(colHeader, bodyRow);

    // Side column: duplicate alert, Solve button, digit keypad, and 81-char paste input.
    const dupAlert = el('div', {
        className: 'cl-custom-dup-alert',
        id: 'customSudokuDupAlert',
        role: 'alert',
        hidden: true
    });

    const solveBtn = el('button', {
        type: 'button',
        className: 'cl-btn cl-btn-primary cl-custom-solve-btn',
        id: 'customSudokuSolveBtn',
        text: 'Solve puzzle'
    });

    const padHint = el('p', {
        className: 'cl-hint cl-custom-pad-hint',
        text: 'Type digits 1 to 9 (arrow keys move between cells), or tap a cell and use the keypad:'
    });
    const padEl = el('div', {
        className: 'cl-custom-pad',
        id: 'customSudokuPad',
        role: 'group',
        'aria-label': 'Sudoku digit keypad'
    });
    for (let d = 1; d <= 9; d++) {
        padEl.appendChild(el('button', {
            type: 'button',
            className: 'cl-btn cl-custom-pad-btn',
            dataset: { padDigit: String(d) },
            'aria-label': `Enter digit ${d}`,
            text: String(d)
        }));
    }
    padEl.appendChild(el('button', {
        type: 'button',
        className: 'cl-btn cl-custom-pad-btn cl-custom-pad-clear',
        dataset: { padDigit: '' },
        'aria-label': 'Erase selected cell',
        text: 'Erase'
    }));

    const pasteInput = el('textarea', {
        className: 'cl-textarea cl-custom-paste-input',
        id: 'customSudokuPasteInput',
        rows: '3',
        spellcheck: 'false',
        placeholder: '81 characters: 1-9 for clues, . or 0 for blanks (line breaks tolerated)'
    });
    const loadPasteBtn = el('button', {
        type: 'button',
        className: 'cl-btn cl-btn-small',
        id: 'customSudokuLoadPasteBtn',
        text: 'Load paste'
    });
    const pasteMsg = el('p', {
        className: 'cl-custom-paste-msg',
        id: 'customSudokuPasteMsg',
        role: 'status',
        'aria-live': 'polite',
        hidden: true
    });
    const pasteWrap = el('div', { className: 'cl-custom-paste-wrap' }, [
        el('label', { className: 'cl-label cl-custom-paste-label', for: 'customSudokuPasteInput', text: 'Or paste an 81-character puzzle' }),
        pasteInput,
        el('div', { className: 'cl-row cl-row-tight' }, [loadPasteBtn]),
        pasteMsg
    ]);

    const sideCol = el('div', { className: 'cl-custom-sudoku-side' }, [
        dupAlert,
        el('div', { className: 'cl-custom-action-row' }, [solveBtn]),
        padHint,
        padEl,
        pasteWrap
    ]);

    const mainLayout = el('div', { className: 'cl-custom-sudoku-layout' }, [gridFrame, sideCol]);
    editorBody.append(startFromBar, mainLayout);
    container.append(summaryBar, noticeBox, editorBody);

    function setPasteMessage(msg, isError = false) {
        if (!msg) {
            pasteMsg.hidden = true;
            pasteMsg.textContent = '';
            pasteMsg.classList.remove('is-error', 'is-ok');
            return;
        }
        pasteMsg.hidden = false;
        pasteMsg.textContent = msg;
        pasteMsg.classList.toggle('is-error', isError);
        pasteMsg.classList.toggle('is-ok', !isError);
    }

    function countClues() {
        let n = 0;
        for (let i = 0; i < 81; i++) {
            if (cells[i]) n += 1;
        }
        return n;
    }

    function updatePeerHighlights() {
        const ar = Math.floor(activeIdx / 9);
        const ac = activeIdx % 9;
        const abr = Math.floor(ar / 3);
        const abc = Math.floor(ac / 3);
        for (let i = 0; i < 81; i++) {
            const r = Math.floor(i / 9);
            const c = i % 9;
            const sameUnit = r === ar || c === ac || (Math.floor(r / 3) === abr && Math.floor(c / 3) === abc);
            cellEls[i].classList.toggle('is-selected', i === activeIdx);
            cellEls[i].classList.toggle('is-peer', i !== activeIdx && sameUnit);
            inputs[i].tabIndex = i === activeIdx ? 0 : -1;
        }
    }

    function syncValidationAndSummary() {
        validation = findSudokuDuplicates(cells);
        const clueCount = countClues();
        summaryText.textContent = `Your 9x9 Sudoku (${clueCount} ${clueCount === 1 ? 'clue' : 'clues'})`;

        for (let i = 0; i < 81; i++) {
            const name = inputs[i].dataset.cell;
            const isDup = validation.conflictCells.has(name);
            cellEls[i].classList.toggle('is-filled', Boolean(cells[i]));
            cellEls[i].classList.toggle('is-dup', isDup);
            if (isDup) {
                inputs[i].setAttribute('aria-invalid', 'true');
                inputs[i].setAttribute('aria-describedby', 'customSudokuDupAlert');
            } else {
                inputs[i].removeAttribute('aria-invalid');
                inputs[i].removeAttribute('aria-describedby');
            }
        }

        clear(dupAlert);
        if (validation.hasDuplicates) {
            dupAlert.hidden = false;
            dupAlert.appendChild(el('p', {
                className: 'cl-custom-dup-title',
                text: `Fix ${validation.conflicts.length === 1 ? 'this duplicate clue' : 'these duplicate clues'} before solving:`
            }));
            const ul = el('ul', { className: 'cl-custom-dup-list' });
            for (const c of validation.conflicts) {
                ul.appendChild(el('li', { text: c.message }));
            }
            dupAlert.appendChild(ul);
        } else {
            dupAlert.hidden = true;
        }

        solveBtn.disabled = validation.hasDuplicates;
        satBtn.disabled = validation.hasDuplicates;
    }

    function setCellValue(idx, digit) {
        const clean = VALID_DIGIT_RE.test(String(digit ?? '')) ? String(digit) : '';
        cells[idx] = clean;
        inputs[idx].value = clean;
        setPasteMessage('');
        syncValidationAndSummary();
        refreshNotice();
    }

    function moveFocus(nextIdx) {
        activeIdx = Math.max(0, Math.min(80, nextIdx));
        updatePeerHighlights();
        inputs[activeIdx].focus();
        inputs[activeIdx].select();
    }

    function applyParsedPaste(rawText) {
        const parsed = parseSudokuString(rawText);
        if (!parsed.ok) {
            setPasteMessage(parsed.error, true);
            return false;
        }
        for (let i = 0; i < 81; i++) {
            cells[i] = parsed.cells[i];
            inputs[i].value = parsed.cells[i];
        }
        syncValidationAndSummary();
        refreshNotice();
        updatePeerHighlights();
        const dupNote = validation.hasDuplicates
            ? ' Duplicate clues are highlighted below.'
            : '';
        setPasteMessage(`Loaded ${parsed.clueCount} ${parsed.clueCount === 1 ? 'clue' : 'clues'} into the grid.${dupNote}`, false);
        return true;
    }

    function setEditorOpen(open) {
        editorOpen = Boolean(open);
        editorBody.hidden = !editorOpen;
        toggleBtn.setAttribute('aria-expanded', editorOpen ? 'true' : 'false');
        toggleBtn.textContent = editorOpen ? 'Hide editor' : 'Edit puzzle';
    }

    function setResultNotice(info) {
        currentNotice = info || null;
        clear(noticeBox);
        noticeBox.className = 'cl-callout cl-custom-notice';
        if (!currentNotice) {
            noticeBox.hidden = true;
            return;
        }
        noticeBox.hidden = false;
        if (currentNotice.tone) noticeBox.classList.add(currentNotice.tone);
        noticeBox.append(
            el('strong', { text: `${currentNotice.title}: ` }),
            document.createTextNode(currentNotice.message)
        );
    }

    // The lesson on screen belongs to the puzzle last solved. Say so once the grid differs from it.
    function refreshNotice() {
        if (!solved) setResultNotice(null);
        else if (formatSudokuGivens(cells) === solved.givens) setResultNotice(solved.info);
        else setResultNotice(CHANGED_NOTICE);
    }

    function markSolved(givens, info) {
        solved = { givens, info };
        refreshNotice();
    }

    function setGivens(givensStr, { openEditor = true, clearNotice = true, statusMsg = '' } = {}) {
        const parsed = parseSudokuString(givensStr);
        if (!parsed.ok) return false;
        for (let i = 0; i < 81; i++) {
            cells[i] = parsed.cells[i];
            inputs[i].value = parsed.cells[i];
        }
        if (clearNotice) refreshNotice();
        setEditorOpen(openEditor);
        syncValidationAndSummary();
        updatePeerHighlights();
        setPasteMessage(statusMsg, false);
        return true;
    }

    // Wire grid input keyboard, virtual-keyboard input, focus, and direct paste.
    for (let i = 0; i < 81; i++) {
        const input = inputs[i];
        input.addEventListener('focus', () => {
            activeIdx = i;
            updatePeerHighlights();
        });
        input.addEventListener('keydown', (ev) => {
            if (ev.ctrlKey || ev.metaKey || ev.altKey) {
                if (ev.key === 'Enter' && !validation.hasDuplicates && typeof onSolve === 'function') {
                    ev.preventDefault();
                    onSolve(formatSudokuGivens(cells));
                }
                return;
            }
            const r = Math.floor(i / 9);
            const c = i % 9;
            if (ev.key === 'ArrowRight') {
                ev.preventDefault();
                moveFocus(r * 9 + Math.min(8, c + 1));
                return;
            }
            if (ev.key === 'ArrowLeft') {
                ev.preventDefault();
                moveFocus(r * 9 + Math.max(0, c - 1));
                return;
            }
            if (ev.key === 'ArrowDown') {
                ev.preventDefault();
                moveFocus(Math.min(8, r + 1) * 9 + c);
                return;
            }
            if (ev.key === 'ArrowUp') {
                ev.preventDefault();
                moveFocus(Math.max(0, r - 1) * 9 + c);
                return;
            }
            if (ev.key === 'Home') {
                ev.preventDefault();
                moveFocus(r * 9);
                return;
            }
            if (ev.key === 'End') {
                ev.preventDefault();
                moveFocus(r * 9 + 8);
                return;
            }
            if (ev.key === 'Backspace' || ev.key === 'Delete' || ev.key === '0' || ev.key === '.' || ev.key === ' ') {
                ev.preventDefault();
                setCellValue(i, '');
                return;
            }
            if (VALID_DIGIT_RE.test(ev.key)) {
                ev.preventDefault();
                setCellValue(i, ev.key);
            }
        });
        input.addEventListener('input', () => {
            const raw = input.value;
            if (raw.length === 0) {
                setCellValue(i, '');
                return;
            }
            // Handle virtual keyboards or programmatic .fill() calls cleanly.
            const trimmed = raw.trim();
            if (trimmed === '0' || trimmed === '.') {
                setCellValue(i, '');
                return;
            }
            const last = trimmed[trimmed.length - 1];
            if (VALID_DIGIT_RE.test(last)) {
                setCellValue(i, last);
            } else {
                input.value = cells[i];
            }
        });
        input.addEventListener('paste', (ev) => {
            ev.preventDefault();
            const text = ev.clipboardData?.getData('text') ?? '';
            const trimmed = text.trim();
            if (VALID_DIGIT_RE.test(trimmed)) {
                setCellValue(i, trimmed);
                return;
            }
            applyParsedPaste(text);
        });
    }

    // Touch / mouse digit keypad.
    padEl.querySelectorAll('[data-pad-digit]').forEach((btn) => {
        btn.addEventListener('click', () => {
            setCellValue(activeIdx, btn.dataset.padDigit || '');
            inputs[activeIdx].focus();
        });
    });

    // Start-from preset loaders and Clear button.
    startFromBar.querySelectorAll('[data-load-preset]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const presetKey = btn.dataset.loadPreset;
            if (typeof getPresetGivens !== 'function') return;
            const givens = await getPresetGivens(presetKey);
            if (!givens) return;
            setGivens(givens, {
                openEditor: true,
                clearNotice: true,
                statusMsg: `Loaded ${btn.textContent} into the grid. Change any cells and press Solve puzzle.`
            });
        });
    });
    startFromBar.querySelector('#customSudokuClearBtn').addEventListener('click', () => {
        setGivens('.'.repeat(81), { openEditor: true, clearNotice: true, statusMsg: 'Cleared the grid.' });
        pasteInput.value = '';
        moveFocus(0);
    });

    // Paste textarea loader.
    loadPasteBtn.addEventListener('click', () => {
        applyParsedPaste(pasteInput.value);
    });
    pasteInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
            ev.preventDefault();
            applyParsedPaste(pasteInput.value);
        }
    });

    // Summary bar toggle & SAT button & Solve button.
    toggleBtn.addEventListener('click', () => setEditorOpen(!editorOpen));
    solveBtn.addEventListener('click', () => {
        if (validation.hasDuplicates) return;
        if (typeof onSolve === 'function') onSolve(formatSudokuGivens(cells));
    });
    satBtn.addEventListener('click', () => {
        if (validation.hasDuplicates) return;
        if (typeof onTryInSat === 'function') onTryInSat(formatSudokuGivens(cells));
    });

    syncValidationAndSummary();
    updatePeerHighlights();

    return {
        getGivens() { return formatSudokuGivens(cells); },
        getClueCount: countClues,
        getValidation() { return validation; },
        getNotice() { return currentNotice; },
        hasSolved() { return Boolean(solved); },
        forgetSolved() { solved = null; refreshNotice(); },
        markSolved,
        isEditorOpen() { return editorOpen; },
        setEditorOpen,
        setResultNotice,
        setGivens,
        loadPaste: applyParsedPaste,
        focusFirstCell() { moveFocus(0); }
    };
}
