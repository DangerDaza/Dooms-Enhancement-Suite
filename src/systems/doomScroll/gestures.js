/**
 * Touch gestures: what counts as a tap, as a triple tap (three quick taps
 * on one spot) and as a sideways swipe, and the one listener that tells
 * them apart on the page.
 *
 * It knows nothing of what a gesture opens. It is handed two things to
 * call: `on.knock(point)` for a triple tap, and `on.swipe(dir, target)`
 * for a sideways swipe, which answers a small object that is told how far
 * the finger has gone (so a page can follow it) or null when nothing
 * there wants the swipe. So the screens can be laid out anew without a
 * line here changing.
 *
 * Touch only, on purpose: three clicks of a mouse select a paragraph, and
 * a mouse dragged sideways selects words. It listens to touch events and
 * not pointer events, because a browser stops sending pointer events for
 * a finger the moment it scrolls with it, and never stops sending these.
 * Every listener is passive: nothing here can hold a scroll up.
 *
 * The first half is pure (what a tap, a triple tap and a swipe are).
 * makeGestures is the only part that touches the page, and it is handed
 * the document and the window it works on.
 */

/** A tap: a press this short that moved no further than this. Longer is a long press, further is a scroll or a drag. */
export const TAP = Object.freeze({ holdMs: 350, slop: 12 });

/** A triple tap: this many taps, each no later than `gapMs` after the one before, all within `radius` of the first. */
export const KNOCK = Object.freeze({ taps: 3, gapMs: 450, radius: 48 });

/** A sideways swipe. Distances are in CSS pixels, times in milliseconds. */
export const SWIPE = Object.freeze({
    decideAt: 10,     // how far a finger travels before it is called a swipe or a scroll
    lean: 1.5,        // it is a swipe when it went this many times further sideways than up or down
    waitMs: 500,      // a finger that rested longer than this before it moved is a long press: words being selected
    far: 0.3,         // let go this far across the screen (a part of its width), the swipe carries through
    farMost: 140,     // and never further than this
    flick: 0.45,      // let go while moving this fast (pixels a millisecond), it carries through as well
    flickFrom: 24,    // once it has gone this far
    speedOver: 100,   // the speed is that of the last stretch, this long
});

/** A swipe up (DES: from the bottom strip, to open the Doom button's menu): judged when the finger lifts. */
export const RISE = Object.freeze({ least: 50, lean: 1.5, mostMs: 800 });

/** Whether a finger that went from `down` to `up` was a quick swipe up. */
export function isRise(down, up, rules = RISE) {
    if (!down || !up) return false;
    const dy = down.y - up.y;
    const dx = Math.abs(up.x - down.x);
    return dy >= rules.least && dy >= dx * rules.lean && up.t - down.t <= rules.mostMs;
}

/**
 * The setting (DES: `doomScroll.mobile`, on the Mobile settings tab): the gestures, and the phone's Back staying in
 * Doom Scroll (phoneBack.js), are on until switched off. `inChat` is what Back does in Doom Scroll once nothing is left
 * to close: 'stay' (nothing, the start) or 'leave' (say so once, and the next Back leaves).
 */
export function normalizeGesturePrefs(value) {
    const v = value && typeof value === 'object' ? value : {};
    return { knock: v.knock !== false, swipes: v.swipes !== false, up: v.up !== false, back: v.back !== false, inChat: v.inChat === 'leave' ? 'leave' : 'stay' };
}

const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
const point = (p) => ({ x: num(p && p.x), y: num(p && p.y), t: num(p && p.t) });

/** Whether a press was a tap: let go soon, without the finger having moved. */
export function isTap(down, up, rules = TAP) {
    if (!down || !up) return false;
    const held = up.t - down.t;
    return held >= 0 && held <= rules.holdMs && Math.hypot(up.x - down.x, up.y - down.y) <= rules.slop;
}

/**
 * Counts taps into triple taps. `tap({ x, y, t })` is told each finished
 * tap and answers true on the one that completes a triple tap. A tap that
 * comes too late, or lands too far from the first, starts the count again
 * with itself. After a triple tap the count starts from nothing, so six
 * quick taps are two, not four.
 */
export function makeKnocks(rules = KNOCK) {
    let run = [];
    return {
        tap(p) {
            const at = point(p);
            const last = run[run.length - 1];
            if (last && (at.t < last.t || at.t - last.t > rules.gapMs || Math.hypot(at.x - run[0].x, at.y - run[0].y) > rules.radius)) run = [];
            run.push(at);
            if (run.length < rules.taps) return false;
            run = [];
            return true;
        },
        reset() { run = []; },
        count: () => run.length,
    };
}

/**
 * Follows one finger from where it came down and says what it is doing:
 * 'wait' (it has not gone far enough to tell), 'swipe' (sideways: `dir()`
 * says which way), or 'no' (a scroll, or a long press), which is final.
 * `travel()` is how far it has gone in the swipe's own direction since it
 * was called a swipe, so a page that follows it starts from nothing and
 * doesn't jump; it shrinks again when the finger comes back.
 */
export function makeSwipe(start, rules = SWIPE) {
    const from = point(start);
    let state = 'wait';
    let dir = '';
    let lockedAt = 0;      // the finger's x when it was called a swipe
    let last = from;
    let trail = [from];    // the last stretch, for the speed
    const sign = () => (dir === 'left' ? -1 : 1);
    return {
        move(p) {
            if (state === 'no') return state;
            const at = point(p);
            if (state === 'wait') {
                const dx = at.x - from.x;
                const dy = at.y - from.y;
                const late = at.t - from.t > rules.waitMs;
                if (Math.hypot(dx, dy) < rules.decideAt) {
                    if (late) state = 'no';
                    return state;
                }
                if (late || Math.abs(dx) < Math.abs(dy) * rules.lean) { state = 'no'; return state; }
                state = 'swipe';
                dir = dx < 0 ? 'left' : 'right';
                lockedAt = at.x;
            }
            last = at;
            trail.push(at);
            while (trail.length > 2 && at.t - trail[0].t > rules.speedOver) trail.shift();
            return state;
        },
        state: () => state,
        dir: () => dir,
        travel: () => (state === 'swipe' ? sign() * (last.x - lockedAt) : 0),
        /** Pixels a millisecond over the last stretch, in the swipe's own direction: below nothing when the finger is coming back. */
        speed() {
            if (state !== 'swipe') return 0;
            const first = trail[0];
            const took = last.t - first.t;
            return took > 0 ? sign() * (last.x - first.x) / took : 0;
        },
    };
}

/**
 * Whether a swipe that was let go carries through (the page it was
 * opening stays, the page it was closing goes) or falls back.
 * @param {{ travel: number, speed: number, width: number }} at  how far it went, how fast it was going, and the screen's width
 */
export function carriesThrough({ travel, speed, width }, rules = SWIPE) {
    if (speed <= -rules.flick) return false;    // flicked back the way it came
    if (speed >= rules.flick && travel >= rules.flickFrom) return true;
    const far = width > 0 ? Math.min(width * rules.far, rules.farMost) : rules.farMost;
    return travel >= far;
}

// ─── On the page ─────────────────────────────────────────────────────────────

/** Something that is pressed, typed in or picked from: a tap on it is its own business and counts towards nothing. */
const PRESSED = [
    'a[href]', 'button', 'input', 'textarea', 'select', 'option', 'label', 'summary', '[contenteditable]:not([contenteditable="false"])',
    '[role="button"]', '[role="menuitem"]', '[role="tab"]', '[role="option"]', '[role="checkbox"]', '[role="switch"]', '[role="slider"]',
    '[data-action]',
    '.interactable', '.menu_button', '.drawer-icon', '.drawer-toggle',    // SillyTavern's own names for the things it lets be pressed
].join(', ');

/** Places where quick taps are their own business: a popup, a menu, one of SillyTavern's drawers, and anything that says so. */
const NO_KNOCK = 'dialog, [role="dialog"], [role="menu"], .drawer-content, .popup, [data-no-knock]';

/** Where a swipe never starts: a box that is typed in (the finger moves the cursor there), and anything that says so. */
const NO_SWIPE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-no-swipe]';

const closest = (el, selector) => (el && typeof el.closest === 'function' ? el.closest(selector) : null);

/** Whether a tap on `target` counts towards a triple tap: not on something pressed, and not inside a popup, a menu or a drawer. */
export function countsAsTap(target, win) {
    if (!target || closest(target, PRESSED) || closest(target, NO_KNOCK)) return false;
    try { if (win.getComputedStyle(target).cursor === 'pointer') return false; } catch { /* not an element a style can be read of */ }    // whatever else was made to look pressed
    return true;
}

/** Whether a finger can scroll `el` sideways: it holds more than it shows, and neither it nor its sheet says otherwise. */
function scrollsSideways(el, win) {
    if (!(el.scrollWidth > el.clientWidth + 1)) return false;
    const style = win.getComputedStyle(el);
    if (style.overflowX !== 'auto' && style.overflowX !== 'scroll') return false;
    const touch = style.touchAction || 'auto';
    return touch === 'auto' || touch === 'manipulation' || touch.includes('pan-x');
}

/** Whether a sideways swipe may start on `target`: not in a box that is typed in, and not on anything that scrolls sideways itself. */
export function swipesFrom(target, win) {
    if (!target || closest(target, NO_SWIPE)) return false;
    for (let el = target; el && el.nodeType === 1; el = el.parentElement) {
        try { if (scrollsSideways(el, win)) return false; } catch { return false; }
    }
    return true;
}

/**
 * @param {object} deps
 * @param {Document} deps.doc
 * @param {Window} deps.win
 * @param {{ get(): object|undefined, set(value: object): void }} [deps.prefs]  the setting: { knock, swipes }
 * @param {object} deps.on
 * @param {(point: { x: number, y: number }) => void} [deps.on.knock]  a triple tap landed there
 * @param {(dir: 'left'|'right', target: Element) => ({ move(travel: number): void, end(through: boolean): void, cancel(): void } | null)} [deps.on.swipe]
 *   a finger has started sideways, towards `dir`, from `target`. What it answers is told how far the finger has gone
 *   in that direction (never below nothing), then once whether the swipe carried through, or that it was called off
 * @param {() => number} [deps.now]  the clock, in milliseconds
 */
export function makeGestures({ doc, win, prefs = null, on = {}, now = null, log = console }) {
    const clock = now || (() => (win.performance && win.performance.now ? win.performance.now() : Date.now()));
    const knocks = makeKnocks();
    let press = null;        // the finger that is down: { id, down, target, swipe, handler, knock }
    let listening = false;

    const chosen = () => normalizeGesturePrefs(prefs ? prefs.get() : null);
    const at = (touch) => ({ x: touch.clientX, y: touch.clientY, t: clock() });
    const safely = (fn) => { try { return fn(); } catch (err) { log.error('[Doom Scroll] a touch gesture failed', err); return null; } };

    /** Lets go of the finger that was being followed; a page it was moving goes back to where it was. */
    function drop() {
        const was = press;
        press = null;
        if (was && was.handler) safely(() => was.handler.cancel());
    }

    function mine(e) {
        if (!press) return null;
        for (const touch of e.changedTouches) if (touch.identifier === press.id) return touch;
        return null;
    }

    function onStart(e) {
        drop();    // a finger whose end was never heard (what it was on left the page) is let go of here
        if (e.touches.length !== 1) { knocks.reset(); return; }    // a second finger: a pinch, which is nobody's here
        const touch = e.changedTouches[0];
        const want = chosen();
        const down = at(touch);
        press = {
            id: touch.identifier, down, target: e.target,
            swipe: want.swipes && on.swipe ? makeSwipe(down) : null,
            handler: null,
            knock: want.knock && !!on.knock,
            // a swipe up may come of it: never from a box that is typed in, but from anything else, a row that scrolls
            // sideways included (a full row of faces must not block it: Dazia, 23 Dec 2026)
            rise: want.up && !!on.up && !closest(e.target, NO_SWIPE),
        };
    }

    function onMove(e) {
        const touch = mine(e);
        if (!touch || !press.swipe) return;
        const state = press.swipe.move(at(touch));
        if (state === 'wait') return;
        if (state === 'no') { press.swipe = null; return; }
        if (!press.handler) {
            const target = press.target;
            const dir = press.swipe.dir();
            press.handler = swipesFrom(target, win) ? safely(() => on.swipe(dir, target)) || null : null;
            if (!press.handler) { press.swipe = null; return; }    // nothing there wants it: the rest of this finger's way is not looked at
        }
        const travel = Math.max(0, press.swipe.travel());
        safely(() => press.handler.move(travel));
    }

    function onEnd(e) {
        const touch = mine(e);
        if (!touch) return;
        const was = press;
        press = null;
        const up = at(touch);
        if (was.handler) {
            was.swipe.move(up);
            const through = carriesThrough({ travel: was.swipe.travel(), speed: was.swipe.speed(), width: win.innerWidth });
            safely(() => was.handler.end(through));
            knocks.reset();
            return;
        }
        if (was.rise && isRise(was.down, up)) { knocks.reset(); safely(() => on.up(was.target, was.down)); return; }
        if (!was.knock || !isTap(was.down, up) || !countsAsTap(was.target, win)) { knocks.reset(); return; }
        if (knocks.tap(up)) safely(() => on.knock({ x: up.x, y: up.y }));
    }

    function onCancel(e) {
        if (!mine(e)) return;
        drop();
        knocks.reset();
    }

    const LISTENERS = [['touchstart', onStart], ['touchmove', onMove], ['touchend', onEnd], ['touchcancel', onCancel]];

    return {
        /** Starts listening, for as long as the page is up. Safe to call again. */
        start() {
            if (listening) return;
            listening = true;
            for (const [name, fn] of LISTENERS) doc.addEventListener(name, fn, { capture: true, passive: true });
        },
        stop() {
            if (!listening) return;
            listening = false;
            for (const [name, fn] of LISTENERS) doc.removeEventListener(name, fn, { capture: true });
            drop();
            knocks.reset();
        },
        /** For the Settings screen. */
        view: () => chosen(),
        /** Switches one on or off: 'knock' (the triple tap), 'swipes', or 'back' (the phone's Back, src/phoneBack.js). */
        set(which, isOn) {
            if (!prefs || !['knock', 'swipes', 'up', 'back'].includes(which)) return;
            prefs.set({ ...chosen(), [which]: !!isOn });
            if (!isOn) { if (which === 'swipes') drop(); else knocks.reset(); }
        },
        /** What Back does in Cast Chat with nothing left to close: 'stay' or 'leave'. */
        setInChat(way) {
            if (!prefs) return;
            prefs.set({ ...chosen(), inChat: way === 'leave' ? 'leave' : 'stay' });
        },
    };
}
