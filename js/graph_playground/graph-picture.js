// The drawing as an SVG or PNG file, with the page's styles written into it.

import { downloadBlob, embedFont, loadFontDataUrl, serializeSvg, svgToPngBlob } from '../diagram_common/export.js';

const STYLES = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linejoin', 'opacity', 'font-size', 'font-weight', 'font-family', 'text-anchor', 'dominant-baseline', 'paint-order'];
const PAD = 24;

function portrait(svg) {
    const copy = svg.cloneNode(true);
    const [from, to] = [[...svg.querySelectorAll('*')], [...copy.querySelectorAll('*')]];
    from.forEach((e, i) => {
        // embedFont looks for a bare <defs>, so that tag is left as it is.
        if (e.closest('title') || e.tagName === 'defs') return;
        const style = getComputedStyle(e);
        for (const key of STYLES) to[i].setAttribute(key, style.getPropertyValue(key));
        if (e.classList.contains('gp-line')) to[i].setAttribute('marker-end', style.getPropertyValue('marker-end').replace(/url\("?[^#]*#([\w-]+)"?\)/, 'url(#$1)'));
    });
    for (const e of copy.querySelectorAll('.gp-hit, .gp-rubber')) e.remove();
    const drawn = [...svg.querySelectorAll('.gp-node, .gp-line')].map((e) => {
        const b = e.getBBox();
        const m = e.classList.contains('gp-node') ? e.transform.baseVal.consolidate().matrix : { a: 1, d: 1, e: 0, f: 0 };
        return [b.x * m.a + m.e, b.y * m.d + m.f, (b.x + b.width) * m.a + m.e, (b.y + b.height) * m.d + m.f];
    });
    const [x0, y0, x1, y1] = [0, 1, 2, 3].map((k) => (k < 2 ? Math.min(...drawn.map((b) => b[k])) - PAD : Math.max(...drawn.map((b) => b[k])) + PAD));
    const size = { width: Math.ceil(x1 - x0), height: Math.ceil(y1 - y0) };
    copy.setAttribute('viewBox', `${x0} ${y0} ${size.width} ${size.height}`);
    for (const [k, v] of Object.entries(size)) copy.setAttribute(k, v);
    for (const k of ['class', 'id', 'role', 'aria-labelledby']) copy.removeAttribute(k);
    const back = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [k, v] of Object.entries({ x: x0, y: y0, ...size, fill: getComputedStyle(svg).backgroundColor })) back.setAttribute(k, v);
    copy.querySelector('defs').after(back);
    return { text: serializeSvg(copy), ...size };
}

export async function savePicture(svg, kind, stem) {
    const { text, width, height } = portrait(svg);
    const withFont = embedFont(text, await loadFontDataUrl());
    const blob = kind === 'svg' ? new Blob([withFont], { type: 'image/svg+xml' }) : await svgToPngBlob(withFont, width, height, 2);
    downloadBlob(blob, `${stem}.${kind}`);
}
