// The step controls, shared by query steps and searches.

const $ = (id) => document.getElementById(id);

/** show(i) draws step i; -1 is before the first. */
export function createPlayer(show) {
    let length = 0;
    let at = -1;
    let stops = [];
    let timer = null;

    function pause() {
        clearInterval(timer);
        timer = null;
        $('play').textContent = 'Play';
    }

    function go(next) {
        at = Math.max(-1, Math.min(next, length - 1));
        const done = at === length - 1;
        $('seek').value = String(at + 1);
        $('stepBack').disabled = $('toStart').disabled = at < 0;
        $('stepOn').disabled = $('nextRow').disabled = done;
        if (done) pause();
        show(at);
    }

    function play() {
        if (timer) { pause(); return; }
        if (at === length - 1) go(-1);
        $('play').textContent = 'Pause';
        timer = setInterval(() => go(at + 1), Number($('speed').value));
        go(at + 1);
    }

    /** stopAt lists the steps that Next match jumps to. */
    function load(count, stopAt = null) {
        pause();
        length = count;
        stops = stopAt ?? [];
        $('nextRow').hidden = stopAt === null;
        $('seek').max = String(count);
        if (count) go(-1);
    }

    const by = (id, act) => $(id).addEventListener('click', () => { pause(); act(); });
    by('toStart', () => go(-1));
    by('stepBack', () => go(at - 1));
    by('stepOn', () => go(at + 1));
    by('nextRow', () => go(stops.find((s) => s > at) ?? length - 1));
    $('play').addEventListener('click', play);
    $('seek').addEventListener('input', () => { pause(); go(Number($('seek').value) - 1); });
    $('speed').addEventListener('change', () => { if (timer) { pause(); play(); } });

    return { load, pause, play, go };
}
