// Reads a workbook off the page thread and hands back plain cells. A classic
// worker, because SheetJS is a plain script.

self.addEventListener('message', async ({ data: bytes }) => {
    try {
        const { auditContainer } = await import('../dataset_diff/diff-workbook.js');
        const audit = auditContainer(new Uint8Array(bytes));
        if (!audit.ok) throw new Error(audit.error.kind === 'limit' ? 'This workbook unpacks to more than this page will open.' : 'This is not a workbook this page can read.');
        importScripts('../vendor/dataset_diff/xlsx.full.min.js');
        const book = XLSX.read(bytes, { type: 'array', cellFormula: true, cellHTML: false, cellText: false, cellStyles: false, dense: false });
        const sheets = book.SheetNames.map((name) => {
            const cells = [];
            for (const [ref, cell] of Object.entries(book.Sheets[name])) {
                if (ref[0] === '!' || !cell || (cell.v === undefined && !cell.f)) continue;
                const { r, c } = XLSX.utils.decode_cell(ref);
                const v = cell.t === 'e' ? cell.w || '#ERROR' : cell.v instanceof Date ? cell.v.toISOString() : cell.v ?? null;
                cells.push([r + 1, c + 1, v, cell.f ?? null]);
            }
            return { name, cells: cells.sort((a, b) => a[0] - b[0] || a[1] - b[1]) };
        });
        // A name that belongs to one sheet could mean two things, so only shared ones are used.
        const names = (book.Workbook?.Names ?? []).filter((n) => n.Sheet === undefined && n.Ref && !/^_xlnm/i.test(n.Name)).map((n) => [n.Name, n.Ref]);
        self.postMessage({ sheets, names });
    } catch (e) {
        self.postMessage({ failed: /password|encrypt/i.test(e.message) ? 'This workbook is locked with a password.' : e.message });
    }
});
