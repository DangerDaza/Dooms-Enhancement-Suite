/**
 * The cleared view: in Cast Chat, three quick taps slide away everything
 * but the chat (SillyTavern's top bar, the chapter's own bar, Cast View
 * and the D button; an open drawer or ⋯ options are shut), and three more bring it all back
 * (Dazia, 19 Dec 2026: "change the triple tap to hide all UI elements
 * minus the chat and then to show all UI elements. That includes the D
 * button and the two bars at the top including the silly tavern bar", and
 * "a nice animation between the transition instead of just like a glitchy
 * appearing out of nowhere"). The message box stays: Dazia's pick on a card.
 *
 * The state is one class on the body, `ds-clear`, and nothing else: no
 * setting, nothing kept. `src/shell.js` takes it off whenever what it
 * covers changes or the app is put away, so leaving Cast Chat always
 * brings everything back, and `clear-view.css` only answers to it while
 * Cast Chat is up (`body.ds-under.ds-clear`). The slide is the sheet's:
 * here the bar's and Cast View's sizes are measured as they are at that
 * moment and written as variables, so each can be drawn back into the
 * edge by exactly its own size while the chat grows into the room.
 *
 * Away from Cast Chat there is no chat to clear, and three taps open the
 * D button's menu as they always did (`menu`, handed in). The D menu
 * stays one triple tap away while the view is cleared: the first brings
 * the D button back.
 *
 * Only `makeClearView` touches the page; `knockMeans` is pure.
 */

export const CLEAR = 'ds-clear';
/** On the body for the length of one slide, so the sheet's transitions run then and at no other time (Cast Chat coming up must not slide). */
export const SLIDING = 'ds-clearing';
export const SLIDE_MS = 400;

/**
 * What three taps do, from how things stand:
 *   'show'  the view is cleared: everything comes back
 *   'menu'  the D menu is open or was just put away by the first of these taps
 *           (its own knock deals with that), or this is not Cast Chat
 *   'clear' Cast Chat is up: everything but the chat goes
 */
export function knockMeans({ castChat = false, cleared = false, menuBusy = false } = {}) {
    if (cleared) return 'show';
    if (!castChat || menuBusy) return 'menu';
    return 'clear';
}

/**
 * @param {object} o
 * @param {Document} o.doc
 * @param {Window} o.win
 * @param {() => boolean} o.castChat   whether Cast Chat is what is up (the app shown, covering SillyTavern's chat only)
 * @param {{ knock(point): boolean, busy(): boolean, back(): boolean }} o.menu   the Doom button's menu (index.js `fabMenu`)
 */
export function makeClearView({ doc, win, castChat, menu }) {
    const body = () => doc.body;
    const isOn = () => body().classList.contains(CLEAR);
    let slideTimer = 0;

    function slide() {
        body().classList.add(SLIDING);
        if (slideTimer) win.clearTimeout(slideTimer);
        slideTimer = win.setTimeout(() => { slideTimer = 0; body().classList.remove(SLIDING); }, SLIDE_MS);
    }

    /** The sizes the sheet slides each part away by: the bar, and Cast View as a column or a row. */
    function measure() {
        const root = doc.getElementById('ds-root');
        if (!root) return;
        const head = root.querySelector('.ds-ch-head');
        const cast = root.querySelector('.ds-cv:not(.ds-side)');
        root.style.setProperty('--ds-clear-head', `${head ? head.offsetHeight : 0}px`);
        root.style.setProperty('--ds-clear-cv-w', `${cast ? cast.offsetWidth : 0}px`);
        root.style.setProperty('--ds-clear-cv-h', `${cast ? cast.offsetHeight : 0}px`);
    }

    /** A tool's drawer and the chapter's ⋯ options are shut, as their own ✕ and ⋯ shut them: they belong to the bar that goes. */
    function shut() {
        const root = doc.getElementById('ds-root');
        if (!root) return;
        if (root.querySelector('.ds-chapter.ds-ch-drawer-open')) root.querySelector('.ds-ch-drawer-close')?.click();
        root.querySelector('.ds-ch-menu[aria-expanded="true"]')?.click();
    }

    function clear() {
        if (isOn() || !castChat()) return false;
        menu.back();    // the D menu goes with its button
        shut();
        measure();
        slide();
        body().classList.add(CLEAR);
        return true;
    }

    function show() {
        if (!isOn()) return false;
        slide();
        body().classList.remove(CLEAR);
        return true;
    }

    /** Escape brings everything back, before anything else hears it. */
    function onKey(e) {
        if (e.key !== 'Escape' || !isOn()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        show();
    }

    return {
        /** Three quick taps landed at `point` (src/gestures.js). Answers whether anything was done. */
        knock(point) {
            const means = knockMeans({ castChat: castChat(), cleared: isOn(), menuBusy: menu.busy() });
            if (means === 'show') return show();
            if (means === 'clear') return clear();
            return menu.knock(point);
        },
        /** The phone's Back (src/phoneBack.js): brings everything back when the view is cleared. False: it was not. */
        back: () => show(),
        clear,
        show,
        isOn,
        start() { win.addEventListener('keydown', onKey, true); },
    };
}
