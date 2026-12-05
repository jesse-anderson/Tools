// Small DOM and number helpers shared by the page modules. Text goes in
// through textContent only.

export const $ = (id) => document.getElementById(id);

export function fmt(v, digits = 3) {
    if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a';
    if (v === 0) return '0';
    const a = Math.abs(v);
    if (a >= 1000) return Math.round(v).toLocaleString('en-US');
    if (a >= 0.01) return Number(v.toPrecision(digits)).toString();
    return v.toExponential(2);
}

export function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else node.setAttribute(k, v);
    }
    for (const c of children) if (c !== null && c !== undefined) node.append(c);
    return node;
}

// Cells may be strings or nodes; the first cell of each row is its header.
export function table(headers, rows, caption) {
    const t = el('table');
    if (caption) t.append(el('caption', { class: 'visually-hidden', text: caption }));
    const thead = el('thead');
    const hr = el('tr');
    headers.forEach((h) => hr.append(el('th', { scope: 'col', text: h })));
    thead.append(hr);
    const tbody = el('tbody');
    for (const r of rows) {
        const tr = el('tr');
        r.forEach((c, i) => {
            const cellEl = i === 0 ? el('th', { scope: 'row' }) : el('td');
            cellEl.append(c);
            tr.append(cellEl);
        });
        tbody.append(tr);
    }
    t.append(thead, tbody);
    return el('div', { class: 'table-scroll' }, t);
}

export function fillSelect(select, options, value) {
    select.replaceChildren(...options.map((o) => el('option', { value: o.value, text: o.label })));
    if (value !== undefined) select.value = value;
}
