/**
 * When a reply fails, on the page: the note that stands under the newest
 * message of Cast Chat, and the words over the message box for a message
 * that was never sent. Pure markup: a failure in (src/replyFails.js), HTML
 * out.
 *
 * The note says what became of the reply, why in plain words, what the
 * service or SillyTavern itself said, and offers to ask again; everything
 * as it came is behind "Details".
 */

import { esc } from './html.js';

/** What "ask again" can mean, by what the failed reply left behind. `how` is what the button asks the chapter view for. */
const WAYS = {
    again: { how: 'again', label: 'Send again', title: 'Asks for the reply again. Your message is not added a second time.' },
    retry: { how: 'again', label: 'Try again', title: 'Asks for the reply again.' },
    continue: { how: 'continue', label: 'Carry on from here', title: 'Asks the narrator to carry on from where the reply ends.' },
    regenerate: { how: 'regenerate', label: 'Ask again', title: 'Throws this reply away and asks for it again.' },
    swipe: { how: 'swipe', label: 'Try another version', title: 'Asks for a new version of the reply.' },
};

/**
 * The ways to ask again that fit a failure, the likeliest first.
 * @param {object} fail  what `st.chat.failure()` answers
 * @param {object} [opt]
 * @param {boolean} [opt.canSwipe]  this SillyTavern can be asked for another version
 * @returns {{ how: string, label: string, title: string }[]}
 */
export function waysOf(fail, { canSwipe = false } = {}) {
    if (!fail) return [];
    if (fail.after !== 'reply') return [fail.after === 'own' ? WAYS.again : WAYS.retry];    // no reply stands there: the request for one is made again
    if (fail.type === 'continue') return [WAYS.continue];    // the reply before it is whole: never offer to throw that away
    const part = fail.wrote && !fail.empty;    // part of a reply is there
    if (fail.type === 'swipe' && canSwipe) return part ? [WAYS.continue, WAYS.swipe] : [WAYS.swipe];    // the earlier versions are kept: never offer to throw them away
    if (part) return [WAYS.continue, WAYS.regenerate];
    if (fail.wrote) return [{ ...WAYS.regenerate, label: 'Try again', title: 'Throws the empty reply away and asks again.' }];
    // Nothing was written. A reply stands there from before: asked for again, it is what Regenerate would have replaced, or what a new reply comes after.
    return [fail.type === 'regenerate' ? { ...WAYS.regenerate, label: 'Try again' } : WAYS.retry];
}

/** What the service or SillyTavern said, as a sentence of the note. */
const saidLine = (fail) => (fail.said ? `${fail.by || 'SillyTavern'} said: “${fail.said}”` : '');

/**
 * The note under the newest message.
 * @param {object} fail  what `st.chat.failure()` answers
 * @param {object} [opt]
 * @param {boolean} [opt.canSwipe]
 */
export function failNoteHtml(fail, { canSwipe = false } = {}) {
    if (!fail) return '';
    const ways = waysOf(fail, { canSwipe }).map((w, k) => `<button type="button" class="ds-btn${k === 0 ? ' ds-btn-main' : ''}" data-action="chapter-retry" data-how="${esc(w.how)}" title="${esc(w.title)}">${esc(w.label)}</button>`).join('');
    const said = saidLine(fail);
    return `<div class="ds-fail ds-fail-${esc(fail.kind)}" role="alert">
        <p class="ds-fail-what"><strong class="ds-fail-head">${esc(fail.head)}</strong> <span class="ds-fail-why">${esc(fail.why)}</span></p>
        ${said ? `<p class="ds-fail-said">${esc(said)}</p>` : ''}
        <div class="ds-fail-ways">${ways}<button type="button" class="ds-btn" data-action="chapter-fail-dismiss" title="Puts this note away. Nothing else changes.">Dismiss</button></div>
        ${fail.raw ? `<details class="ds-fail-details"><summary>Details</summary><div class="ds-fail-raw">${esc(fail.raw)}</div></details>` : ''}
    </div>`;
}

/** The words over the message box when SillyTavern never took the message. */
export function unsentText(fail) {
    const said = fail ? saidLine(fail) : '';
    return `Your message was not sent. ${fail && fail.why ? `${fail.why} ` : ''}${said ? `${said} ` : ''}It is back in the box: Send sends it again.`;
}

/** The button on the player's own newest message while nothing answers it: asks for the reply without the message being added again. */
export const AGAIN_BUTTON = `<button type="button" class="ds-tool ds-tool-again" data-action="chapter-again" title="${esc(WAYS.again.title)}">Send again</button>`;
