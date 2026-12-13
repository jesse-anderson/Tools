// Small page helpers shared by the controller and the panels.

import { formatValue } from './graph-edit.js';

export const $ = (id) => document.getElementById(id);
export const make = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
export const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const button = (text, act, className = 'gp-btn small') => { const b = make('button', { type: 'button', className, textContent: text }); b.addEventListener('click', act); return b; };
export const fillSelect = (select, options, value) => { select.replaceChildren(...options.map(([v, textContent]) => make('option', { value: v, textContent }))); if (value !== undefined) select.value = String(value); };

/** Properties on one line, as they would be written in Cypher. */
export const propText = (props = {}) => Object.entries(props).map(([k, v]) => `${k}: ${typeof v === 'string' ? `'${v}'` : formatValue(v)}`).join(', ');

/** Make something that is not a button work like one. */
export function onPress(e, act) {
    e.tabIndex = 0;
    e.addEventListener('click', act);
    e.addEventListener('keydown', (ev) => { if (ev.target === e && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); act(); } });
}

/** Arrow keys move along a tab list. choose(tab) is called for clicks and keys. */
export function tabList(root, chosen = () => {}) {
    const list = [...root.querySelectorAll('[role="tab"]')];
    const choose = (tab) => {
        for (const t of list) {
            t.setAttribute('aria-selected', String(t === tab));
            t.tabIndex = t === tab ? 0 : -1;
            const pane = t.getAttribute('aria-controls');
            if (pane) $(pane).hidden = t !== tab;
        }
        chosen(tab);
    };
    list.forEach((t, i) => {
        t.addEventListener('click', () => choose(t));
        t.addEventListener('keydown', (ev) => {
            const move = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
            if (!move) return;
            const next = list[(i + move + list.length) % list.length];
            choose(next);
            next.focus();
        });
    });
    return choose;
}
