// Scores a split of an undirected graph into two groups: links cut, the volume of
// each side, and normalized cut = cut / volume A + cut / volume B. Volume is the
// sum of weighted degrees, so a link inside a side counts twice toward it.

// links: iterable of [u, v] or [u, v, weight]. sideOf(node) is true for side A,
// false for side B, null for a node outside the split. Self-loops are skipped,
// as both engines skip them when they cut. ncut is null when a side has no volume.
export function scoreCut(links, sideOf) {
    let cutWeight = 0;
    let cutLinks = 0;
    let volumeA = 0;
    let volumeB = 0;
    for (const [u, v, weight = 1] of links) {
        if (u === v) continue;
        const a = sideOf(u);
        const b = sideOf(v);
        if (a === null || b === null) continue;
        if (a) volumeA += weight; else volumeB += weight;
        if (b) volumeA += weight; else volumeB += weight;
        if (a !== b) {
            cutWeight += weight;
            cutLinks++;
        }
    }
    const ncut = volumeA > 0 && volumeB > 0 ? cutWeight / volumeA + cutWeight / volumeB : null;
    return { cutWeight, cutLinks, volumeA, volumeB, ncut };
}
