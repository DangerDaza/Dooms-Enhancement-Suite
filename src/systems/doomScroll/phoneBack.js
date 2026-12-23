/**
 * The phone's Back button. SillyTavern is one page that never adds a step
 * to the browser's history, so on Android, Back leaves it: the tab goes
 * back to wherever it was before, or the browser closes. Here Back stays
 * in the app (Dazia, 18 Dec 2026, "Yes" to: Back closes whatever is open,
 * otherwise goes up one level, and at the top asks before leaving).
 *
 * How: a few steps of our own are put on the browser's history, all on
 * the same address, and each Back that comes back to one of them is
 * heard (`popstate`) and handed to `on.back()`. Chrome lets a page add
 * steps only right after the person touched it: steps added without that
 * are skipped by the Back button, and the whole page's with them. So steps
 * are only ever added inside a tap or a key press (`topUp`), never at the
 * start and never on hearing a Back; one tap adds all `DEPTH` at once,
 * which is how several Backs in a row each go up a level. The first Back
 * after the page loads, before anything was touched, still leaves.
 *
 * At the top, `on.back()` answers false: the person is told once to press
 * Back again to leave (`on.top()`), our steps are walked back over at once
 * without a word, and the next Back leaves. A tap meanwhile puts the steps
 * back.
 *
 * Touch screens only (`touch()`): a desk's Back button and mouse keep the
 * browser's own Back. It is a switch in DES's Mobile settings (`doomScroll.mobile.back`,
 * on unless false).
 *
 * In DES (Doom Scroll), Back closes what is open: the cleared view, the
 * Doom button's menu, SillyTavern's popup or drawer, then Doom Scroll's
 * own sheets and side page; with nothing open it stays in Doom Scroll, or
 * leaves, as the Mobile settings say. DWE's screen-by-screen way up
 * (`upOf`) was left behind: DES has no screens to go up through.
 *
 * makePhoneBack is the only part that touches the page, and it is handed
 * the window it works on.
 */

/** How many steps of ours wait on the browser's history: how many Backs in a row stay in the app without a tap between them. */
export const DEPTH = 8;

/** The mark on a step of ours, with its place from 1 up; the step the page loaded on is 0. */
const MARK = 'dsBack';

/** Which of our steps a history entry's state is: 1 up for ours, 0 for any other. */
export function stepOf(state) {
    const n = state && typeof state === 'object' ? state[MARK] : 0;
    return Number.isInteger(n) && n > 0 && n <= DEPTH ? n : 0;
}

/**
 * @param {object} deps
 * @param {Window} deps.win
 * @param {() => boolean} deps.enabled   whether Back is to stay in the app: the switch, on a touch screen
 * @param {{ back(): boolean, top(): void }} deps.on   back(): close or go up, true when it did; top(): there was nowhere to go, say so
 */
export function makePhoneBack({ win, enabled, on, log = console }) {
    const history = win.history;
    let at = 0;            // which step the browser is on
    let skipping = 0;      // popstates of our own walking back to come, not to be heard as Backs
    let listening = false;

    const safely = (fn, fallback) => { try { return fn(); } catch (err) { log.error('[Doom Scroll] the Back button failed', err); return fallback; } };
    const here = () => stepOf(history.state);
    /** Whether the browser counts this as the person's doing: Chrome skips steps added otherwise. Where it can't say, the event itself is taken as such. */
    const touched = () => !win.navigator || !win.navigator.userActivation || win.navigator.userActivation.isActive;

    /** Puts our steps back on, up to DEPTH, from where the browser is. Only from inside a tap or key press. */
    function topUp() {
        if (skipping || !safely(enabled, false) || !touched()) return;
        at = here();
        if (at >= DEPTH) return;
        const url = win.location.href;
        for (let n = at + 1; n <= DEPTH; n += 1) history.pushState({ [MARK]: n }, '', url);
        at = DEPTH;
    }

    /** Walks back over our steps to the one the page loaded on, without a word: the next Back leaves. */
    function walkOff() {
        const from = here();
        if (!from) return;
        skipping += 1;
        history.go(-from);
    }

    function onPop() {
        const now = here();
        if (skipping) { skipping -= 1; at = now; return; }
        const was = at;
        at = now;
        if (now >= was) return;    // Forward, or a step that is not ours: not a Back
        if (!safely(enabled, false)) { walkOff(); return; }    // switched off since the steps were put on: they are left at once
        if (safely(() => on.back(), true)) return;
        safely(() => on.top());
        walkOff();
    }

    const PRESSES = ['pointerup', 'keydown', 'click'];

    return {
        /** Starts listening, for as long as the page is up. Safe to call again. */
        start() {
            if (listening) return;
            listening = true;
            at = here();
            win.addEventListener('popstate', onPop);
            for (const name of PRESSES) win.addEventListener(name, topUp, { capture: true, passive: true });
        },
        stop() {
            if (!listening) return;
            listening = false;
            win.removeEventListener('popstate', onPop);
            for (const name of PRESSES) win.removeEventListener(name, topUp, { capture: true });
        },
        /** The switch was turned off: our steps are walked back over now, so Back leaves as it used to. */
        off: () => walkOff(),
        /** For tests: which step the browser is on. */
        step: () => here(),
    };
}

/**
 * Back over something of SillyTavern's that is open: its topmost popup is
 * cancelled as Escape would (SillyTavern's popups answer the dialog's own
 * `cancel`), else, where `drawers` says its top bar can be seen, a drawer
 * open from that bar is shut by its own toggle, as a tap on its icon
 * would. A drawer pinned open stays. False: nothing of SillyTavern's was
 * open.
 */
export function sillyTavernBack(doc, { drawers = true } = {}) {
    const popups = Array.from(doc.querySelectorAll('dialog[open]'));
    const popup = popups[popups.length - 1];
    if (popup) {
        popup.dispatchEvent(new Event('cancel', { cancelable: true }));
        return true;
    }
    if (!drawers) return false;
    for (const content of Array.from(doc.querySelectorAll('.drawer-content.openDrawer:not(.pinnedOpen)'))) {
        const toggle = content.parentElement && Array.from(content.parentElement.children).find(el => el.classList.contains('drawer-toggle'));
        if (!toggle) continue;
        toggle.click();
        return true;
    }
    return false;
}
