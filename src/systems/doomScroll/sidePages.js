/**
 * The pages that slide in over a chapter's chat from the sides of the
 * screen: one from the left, one from the right, each filling the screen
 * under SillyTavern's top bar. A sideways swipe brings one in and the
 * swipe back the other way puts it away, the page following the finger
 * (src/gestures.js says what a swipe is, and knows nothing of pages).
 *
 * Whoever owns a side hands this a page: the element that slides and a
 * few small functions (below). Cast View owns the left (src/castView.js,
 * its whole-screen form); the Atlas owns the right (src/atlasPage.js).
 * This file is the only one that moves them. How they look while they
 * stand is `side-pages.css` and each owner's own sheet.
 *
 * A page says where it is with `data-slide` on its element: 'moving'
 * (under a finger; where it is is written on it), 'open', 'closing' (on
 * its way out), or nothing at all, which is away. The sheet draws each.
 *
 * Only on a narrow screen (`NARROW`): a wide one has Cast View beside the
 * chat already, and no edge to bring a page in from.
 */

/** The screens these pages are for: the same width under which Cast View is a row and not a column. */
export const NARROW = '(max-width: 999px)';

/** How long a page takes to slide the rest of the way, and so how long this waits before it calls one away. The sheet's transition is the same. */
export const SLIDE_MS = 220;

/** Where in the chapter view a swipe that opens a page may start: the chat itself, the header over it, and Cast View's row. */
const STARTS_ON = '.ds-ch-scroll, .ds-ch-head, .ds-cv';
/** And where it may not, though it is inside one of those: a sheet or a panel that is up over the chat. */
const NOT_ON = '.ds-cv-sheet, .ds-ch-drawer, .ds-ch-options, [role="dialog"]';

/**
 * What a sideways swipe means, given which page is open ('' for none).
 * With none open, a finger going right brings in the page from the left
 * and a finger going left the page from the right, as if it were pulled
 * in by its edge. With one open, only the swipe back towards its own
 * side does anything: it puts that page away.
 * @param {'left'|'right'} dir   which way the finger is going
 * @param {''|'left'|'right'} open
 * @returns {{ side: 'left'|'right', opening: boolean } | null}
 */
export function swipeMeans(dir, open) {
    if (dir !== 'left' && dir !== 'right') return null;
    if (!open) return { side: dir === 'right' ? 'left' : 'right', opening: true };
    return open === dir ? { side: open, opening: false } : null;
}

/**
 * How far off the screen a page stands, in pixels along x, for a finger
 * that has gone `travel` pixels. 0 is fully in; a page from the left
 * stands at minus its width when it is away, one from the right at plus.
 */
export function offsetOf(side, opening, travel, width) {
    const gone = Math.min(Math.max(travel, 0), width);
    const out = opening ? width - gone : gone;
    if (!out) return 0;
    return side === 'left' ? -out : out;
}

/**
 * @param {object} deps
 * @param {Window} deps.win
 *
 * A page, as its owner hands it to `put(side, page)`:
 *   el         the element that slides (a getter is fine: it is asked for each time)
 *   ready()    whether it can be opened now
 *   show()     it is about to come onto the screen: make it whole
 *   hide()     it has gone from the screen
 */
export function makeSidePages({ win, log = console }) {
    const pages = { left: null, right: null };
    let open = '';           // which side's page is up
    let moving = null;       // a page under a finger: { side, opening, width }
    let leaving = null;      // a page on its way out: { side, timer }
    const narrow = win.matchMedia ? win.matchMedia(NARROW) : null;
    const fits = () => !narrow || narrow.matches;
    const safely = (fn) => { try { return fn(); } catch (err) { log.error('[Doom Scroll] a side page failed', err); return null; } };
    const elOf = (side) => (pages[side] ? pages[side].el || null : null);

    function place(side, x) {
        const el = elOf(side);
        if (el) el.style.transform = `translate3d(${Math.round(x)}px, 0, 0)`;
    }

    /** A page that was on its way out is away now. */
    function gone(side) {
        if (leaving && leaving.side === side) { win.clearTimeout(leaving.timer); leaving = null; }
        const el = elOf(side);
        if (el) { delete el.dataset.slide; el.style.transform = ''; }
        if (pages[side]) safely(() => pages[side].hide());
    }

    /** Brings a page onto the page, still off the screen's edge, ready to be moved or opened. */
    function bring(side) {
        if (leaving && leaving.side === side) { win.clearTimeout(leaving.timer); leaving = null; } else safely(() => pages[side].show());
        const el = elOf(side);
        const doc = el.ownerDocument;
        const typing = doc.activeElement;
        if (typing && typing.matches && typing.matches('input, textarea, [contenteditable]') && !el.contains(typing)) typing.blur();    // a phone's keyboard goes down: the page is coming over the box that was typed in
        return el;
    }

    function settleOpen(side) {
        const el = elOf(side);
        open = side;
        el.style.transform = '';
        el.dataset.slide = 'open';
    }

    function settleAway(side, { now = false } = {}) {
        const el = elOf(side);
        if (open === side) open = '';
        if (!el) return;
        el.style.transform = '';
        if (leaving && leaving.side !== side) gone(leaving.side);    // one page slides out at a time
        if (leaving) { win.clearTimeout(leaving.timer); leaving = null; }
        if (now) { gone(side); return; }
        el.dataset.slide = 'closing';
        leaving = { side, timer: win.setTimeout(() => gone(side), SLIDE_MS + 40) };
    }

    /** Whether a swipe that would open `side`'s page may start on `target`. */
    function startsHere(side, target) {
        const el = elOf(side);
        const frame = el && el.closest ? el.closest('.ds-chapter') : null;
        if (!frame || !target || !frame.contains(target) || typeof target.closest !== 'function') return false;
        return !!target.closest(STARTS_ON) && !target.closest(NOT_ON);
    }

    /**
     * A finger has started sideways (src/gestures.js `on.swipe`). Answers
     * what follows it, or null when no page here wants it.
     */
    function swipe(dir, target) {
        if (moving || !fits()) return null;
        const means = swipeMeans(dir, open);
        if (!means) return null;
        const { side, opening } = means;
        const page = pages[side];
        if (!page || !elOf(side)) return null;
        if (opening) {
            if (!safely(() => page.ready()) || !startsHere(side, target)) return null;
        } else if (!elOf(side).contains(target)) return null;
        const el = opening ? bring(side) : elOf(side);
        el.dataset.slide = 'moving';
        const width = el.offsetWidth || win.innerWidth;
        moving = { side, opening, width };
        place(side, offsetOf(side, opening, 0, width));
        const mine = moving;
        /** Lets go of the page; false when it is no longer this swipe's to settle (it was closed or taken away meanwhile). */
        const letGo = () => {
            if (moving !== mine) return false;
            moving = null;
            return pages[side] === page && elOf(side) === el;
        };
        return {
            move(travel) { if (moving === mine && pages[side] === page) place(side, offsetOf(side, opening, travel, width)); },
            /** The finger was lifted. `through`: the swipe carried through, so a page being opened stays and one being closed goes. */
            end(through) {
                if (!letGo()) return;
                if (through === opening) settleOpen(side); else settleAway(side);
            },
            /** The swipe was called off: the page goes back to where it was. */
            cancel() {
                if (!letGo()) return;
                if (opening) settleAway(side); else settleOpen(side);
            },
        };
    }

    if (narrow) {
        const onWidth = () => { if (!narrow.matches) close({ now: true }); };
        if (narrow.addEventListener) narrow.addEventListener('change', onWidth); else if (narrow.addListener) narrow.addListener(onWidth);
    }

    /** Puts away whichever page is up. `now`: at once, with no slide. */
    function close({ now = false } = {}) {
        if (moving) { const { side } = moving; moving = null; settleAway(side, { now }); return true; }
        if (!open) return false;
        settleAway(open, { now });
        return true;
    }

    /** Takes a page off its side, putting it away first: its owner is leaving the screen. */
    function drop(side, page) {
        if (!pages[side] || (page && pages[side] !== page)) return;
        if (moving && moving.side === side) moving = null;
        const el = elOf(side);
        if (open === side || (leaving && leaving.side === side) || (el && el.dataset.slide)) {
            if (open === side) open = '';
            gone(side);
        }
        pages[side] = null;
    }

    return {
        /** Gives `side` its page. */
        put(side, page) {
            if (side !== 'left' && side !== 'right') return;
            if (pages[side] && pages[side] !== page) drop(side, pages[side]);
            pages[side] = page;
        },
        drop,
        /** Opens `side`'s page without a swipe. False: there is none, or it can't be opened now. */
        open(side) {
            const page = pages[side];
            if (!page || !elOf(side) || !fits() || moving) return false;
            if (open === side) return true;
            if (!safely(() => page.ready())) return false;
            if (open) settleAway(open, { now: true });
            const el = bring(side);
            el.dataset.slide = 'moving';    // on the page but off the screen, so that the next line slides it in
            void el.offsetWidth;
            settleOpen(side);
            return true;
        },
        close,
        /** Which page is up: 'left', 'right', or '' for none. */
        which: () => open,
        swipe,
    };
}
