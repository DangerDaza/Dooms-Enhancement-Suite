/**
 * SillyTavern's error notices, read off the page.
 *
 * When a reply fails, SillyTavern mostly says why in a passing notice (a
 * "toast") at the top of the screen, and keeps the words nowhere else.
 * While a reply is being asked for, this reads each error notice as it is
 * put up, so the note under the failed message can repeat it after the
 * notice is gone (src/replyFails.js).
 *
 * It only reads: the notices are SillyTavern's and show as they always
 * do. It listens while a reply is asked for and at no other time, and
 * only to what is added to the notices' own holder and to the page's top
 * level (where the holder appears with the first notice and goes with the
 * last), never to the chat.
 *
 * The one file of this part that touches the page.
 */

const HOLDER = 'toast-container';    // the id of the notices' holder
const ERROR = 'toast-error';

/**
 * @param {object} [deps]
 * @param {Document} [deps.doc]
 * @param {Window} [deps.win]
 */
export function makeNoticeReader({ doc = globalThis.document, win = globalThis.window } = {}) {
    const Observer = win && win.MutationObserver;
    const part = (el, sel) => { const found = el.querySelector(sel); return found ? String(found.textContent || '').replace(/\s+/g, ' ').trim() : ''; };

    return {
        /**
         * Calls fn({ title, text }) for each error notice SillyTavern puts
         * up from now on. Answers what stops it; a notice put up a moment
         * before the stop is still told of.
         * @param {(notice: { title: string, text: string }) => void} fn
         * @returns {() => void}
         */
        listen(fn) {
            if (!Observer || !doc || !doc.body) return () => {};
            const seen = new WeakSet();
            let holder = null;
            let inner = null;
            const read = (node) => {
                if (!node || node.nodeType !== 1 || !node.classList || !node.classList.contains(ERROR) || seen.has(node)) return;
                seen.add(node);
                const notice = { title: part(node, '.toast-title'), text: part(node, '.toast-message') };
                if (notice.title || notice.text) fn(notice);
            };
            const readAll = (el) => { for (const node of [...el.children]) read(node); };
            const hold = (el) => {
                if (holder === el) return;
                if (inner) inner.disconnect();
                holder = el;
                inner = new Observer((records) => { for (const r of records) for (const node of r.addedNodes) read(node); });
                inner.observe(el, { childList: true });
            };
            const first = doc.getElementById(HOLDER);
            if (first) { for (const old of [...first.children]) seen.add(old); hold(first); }    // what is already up was said about something else
            const outer = new Observer(() => { const el = doc.getElementById(HOLDER); if (el && el !== holder) { readAll(el); hold(el); } });
            outer.observe(doc.body, { childList: true });
            return () => {
                const el = doc.getElementById(HOLDER);
                if (el) readAll(el);
                outer.disconnect();
                if (inner) inner.disconnect();
            };
        },
    };
}
