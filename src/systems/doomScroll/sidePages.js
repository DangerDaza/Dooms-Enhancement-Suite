/**
 * The pages that slide in over a chapter's chat from the sides of the
 * screen: one from the left, one from the right, each filling the screen
 * under SillyTavern's top bar. A sideways swipe brings one in and the
 * swipe back the other way puts it away, the page following the finger
 * (src/gestures.js says what a swipe is, and knows nothing of pages).
 *
 * Each side holds a deck of panels (DES: Dazia, 23 Dec 2026, "swipe
 * throughable, so one right swipe is one panel and you can keep swiping to
 * get to other panels youve set up", on both sides). Whoever owns a panel
 * hands this a page under its key (`put(key, page)`): Cast View is the
 * PCP Side panel ('pcp'), src/systems/doomScroll/panels.js makes the rest.
 * `deck(side, keys)` says which panels a side holds, in order. A swipe in
 * from a side brings its first panel; going on the same way brings the
 * next one over it; the swipe back puts the top one away, down to none.
 * This file is the only one that moves them. How they look while they
 * stand is the side pages' part of doom-scroll.css and each owner's own.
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
 * A page, as its owner hands it to `put(key, page)`:
 *   el         the element that slides (a getter is fine: it is asked for each time)
 *   ready()    whether it can be opened now
 *   show()     it is about to come onto the screen: make it whole
 *   hide()     it has gone from the screen
 */
export function makeSidePages({ win, allowed = () => true, log = console }) {
    const pages = new Map();                 // key -> page
    const decks = { left: ['left'], right: ['right'] };    // which keys each side holds, in order (a page put under 'left' or 'right' alone is that side's one)
    let stack = [];          // the keys up, bottom first, all from one side
    let side = '';           // which side they come from
    let moving = null;       // a page under a finger: { key, opening }
    const leaving = new Map();    // key -> timer, for pages on their way out
    const narrow = win.matchMedia ? win.matchMedia(NARROW) : null;
    const fits = () => (!narrow || narrow.matches) && !!allowed();    // `allowed`: DES hands it whether this is a phone or tablet at all
    const safely = (fn) => { try { return fn(); } catch (err) { log.error('[Doom Scroll] a side page failed', err); return null; } };
    const elOf = (key) => (pages.get(key) ? pages.get(key).el || null : null);
    const listed = (s) => decks[s].filter(k => pages.has(k) && elOf(k));
    const top = () => stack[stack.length - 1] || '';

    function place(key, x) {
        const el = elOf(key);
        if (el) el.style.transform = `translate3d(${Math.round(x)}px, 0, 0)`;
    }

    /** A page that was on its way out is away now. */
    function gone(key) {
        if (leaving.has(key)) { win.clearTimeout(leaving.get(key)); leaving.delete(key); }
        const el = elOf(key);
        if (el) { delete el.dataset.slide; el.style.transform = ''; el.style.zIndex = ''; delete el.dataset.deck; }
        const page = pages.get(key);
        if (page) safely(() => page.hide());
    }

    /** Brings a page onto the page, still off the screen's edge, ready to be moved or opened. `depth`: how many are under it. */
    function bring(key, from, depth) {
        if (leaving.has(key)) { win.clearTimeout(leaving.get(key)); leaving.delete(key); } else safely(() => pages.get(key).show());
        const el = elOf(key);
        el.dataset.side = from;
        el.style.zIndex = String(7 + depth);
        const n = listed(from).length;
        el.dataset.deck = n > 1 ? `${depth + 1} of ${n}` : '';
        const doc = el.ownerDocument;
        const typing = doc.activeElement;
        if (typing && typing.matches && typing.matches('input, textarea, [contenteditable]') && !el.contains(typing)) typing.blur();    // a phone's keyboard goes down: the page is coming over the box that was typed in
        return el;
    }

    function settleOpen(key) {
        const el = elOf(key);
        if (!el) return;
        el.style.transform = '';
        el.dataset.slide = 'open';
    }

    function settleAway(key, { now = false } = {}) {
        const el = elOf(key);
        stack = stack.filter(k => k !== key);
        if (!stack.length) side = '';
        const below = top();
        if (below && elOf(below)) { elOf(below).dataset.slide = 'open'; }
        if (!el) return;
        el.style.transform = '';
        if (now) { gone(key); return; }
        el.dataset.slide = 'closing';
        if (leaving.has(key)) win.clearTimeout(leaving.get(key));
        leaving.set(key, win.setTimeout(() => gone(key), SLIDE_MS + 40));
    }

    /** Whether a swipe that would open a page may start on `target`. */
    function startsHere(target) {
        const any = [...pages.keys()].map(elOf).find(Boolean);
        const frame = any && any.closest ? any.closest('.ds-chapter') : null;
        if (!frame || !target || !frame.contains(target) || typeof target.closest !== 'function') return false;
        return !!target.closest(STARTS_ON) && !target.closest(NOT_ON);
    }

    /** A finger following a page in (`opening`) or out. */
    function follow(key, from, opening) {
        const page = pages.get(key);
        const el = elOf(key);
        el.dataset.slide = 'moving';
        const width = el.offsetWidth || win.innerWidth;
        moving = { key, opening };
        place(key, offsetOf(from, opening, 0, width));
        const mine = moving;
        /** Lets go of the page; false when it is no longer this swipe's to settle (it was closed or taken away meanwhile). */
        const letGo = () => {
            if (moving !== mine) return false;
            moving = null;
            return pages.get(key) === page && elOf(key) === el;
        };
        return {
            move(travel) { if (moving === mine && pages.get(key) === page) place(key, offsetOf(from, opening, travel, width)); },
            /** The finger was lifted. `through`: the swipe carried through, so a page being opened stays and one being closed goes. */
            end(through) {
                if (!letGo()) return;
                if (through === opening) { if (opening) { stack = [...stack.filter(k => k !== key), key]; side = from; } settleOpen(key); } else if (opening) { gone(key); } else settleAway(key);
            },
            /** The swipe was called off: the page goes back to where it was. */
            cancel() {
                if (!letGo()) return;
                if (opening) gone(key); else settleOpen(key);
            },
        };
    }

    /**
     * A finger has started sideways (src/gestures.js `on.swipe`). Answers
     * what follows it, or null when no page here wants it.
     */
    function swipe(dir, target) {
        if (moving || !fits() || (dir !== 'left' && dir !== 'right')) return null;
        if (!stack.length) {
            const from = dir === 'right' ? 'left' : 'right';
            const key = listed(from)[0];
            if (!key) return null;
            if (!safely(() => pages.get(key).ready()) || !startsHere(target)) return null;
            bring(key, from, 0);
            return follow(key, from, true);
        }
        const up = top();
        if (!elOf(up) || !elOf(up).contains(target)) return null;
        if (dir === side) return follow(up, side, false);    // back towards its own side: the top page goes, showing the one under it
        const deck = listed(side);
        const next = deck[deck.indexOf(up) + 1];
        if (!next || !safely(() => pages.get(next).ready())) return null;
        bring(next, side, stack.length);
        return follow(next, side, true);
    }

    if (narrow) {
        const onWidth = () => { if (!narrow.matches) close({ now: true }); };
        if (narrow.addEventListener) narrow.addEventListener('change', onWidth); else if (narrow.addListener) narrow.addListener(onWidth);
    }

    /** Puts away every page that is up. `now`: at once, with no slide. */
    function close({ now = false } = {}) {
        if (moving) { const { key, opening } = moving; moving = null; if (opening) gone(key); }
        if (!stack.length) return false;
        const keys = stack.slice();
        stack = [];
        side = '';
        for (const key of keys) {
            const el = elOf(key);
            if (!el) continue;
            if (now || key !== keys[keys.length - 1]) { gone(key); continue; }
            el.style.transform = '';
            el.dataset.slide = 'closing';
            leaving.set(key, win.setTimeout(() => gone(key), SLIDE_MS + 40));
        }
        return true;
    }

    /** Takes a page away, putting it away first: its owner is leaving the screen. */
    function drop(key, page) {
        if (!pages.has(key) || (page && pages.get(key) !== page)) return;
        if (moving && moving.key === key) moving = null;
        const el = elOf(key);
        if (stack.includes(key) || leaving.has(key) || (el && el.dataset.slide)) {
            stack = stack.filter(k => k !== key);
            if (!stack.length) side = '';
            gone(key);
        }
        pages.delete(key);
    }

    return {
        /** Gives a panel its page, under its key ('pcp', 'quests', …; or 'left' / 'right' for a side's one page). */
        put(key, page) {
            if (!key || !page) return;
            if (pages.has(key) && pages.get(key) !== page) drop(key, pages.get(key));
            pages.set(key, page);
        },
        drop,
        /** Says which panels a side holds, in order. Those up that it no longer holds are put away. */
        deck(from, keys) {
            if (from !== 'left' && from !== 'right') return;
            decks[from] = Array.isArray(keys) ? keys.filter(k => typeof k === 'string' && k) : [];
            if (side === from && stack.some(k => !decks[from].includes(k))) close({ now: true });
        },
        /** Whether a side holds any panel that can be shown. */
        holds: (from) => (from === 'left' || from === 'right') && listed(from).length > 0,
        /** Opens a side's first panel without a swipe. False: there is none, or it can't be opened now. */
        open(from) {
            const key = (from === 'left' || from === 'right') ? listed(from)[0] : '';
            if (!key || !fits() || moving) return false;
            if (side === from && stack.length) return true;
            if (!safely(() => pages.get(key).ready())) return false;
            if (stack.length) close({ now: true });
            const el = bring(key, from, 0);
            el.dataset.slide = 'moving';    // on the page but off the screen, so that the next line slides it in
            el.style.transform = '';
            void el.offsetWidth;
            stack = [key];
            side = from;
            settleOpen(key);
            return true;
        },
        close,
        /** Puts the top page away, showing the one under it. False: none is up. */
        back() {
            if (moving || !stack.length) return false;
            settleAway(top());
            return true;
        },
        /** Which side's pages are up: 'left', 'right', or '' for none. */
        which: () => side,
        /** The key of the page on top, or '' for none. */
        showing: top,
        swipe,
    };
}
