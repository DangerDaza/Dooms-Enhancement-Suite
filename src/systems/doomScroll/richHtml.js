/**
 * HTML a model writes in a reply, as SillyTavern would show it. Pure.
 *
 * A model asked for something showy writes blocks of HTML among its words
 * (a name plate in a styled `<div>`, a table, a picture), often between
 * HTML comments that only mark where they start and end:
 *
 *     <!-- GFX_START -->
 *     <div style="background: #2b2b2b; padding: 12px">MOURNE</div>
 *     <!-- GFX_END -->
 *
 * SillyTavern draws those. Cast Chat does too: this file finds them in a
 * message's words (`htmlPieces`), takes the comments out
 * (`withoutComments`), and hands each block to the one cleaner it was
 * given (`useCleaner`): in SillyTavern that is SillyTavern's own
 * DOMPurify, with the settings SillyTavern cleans a message with, so
 * scripts and anything else unsafe are gone before the page sees it.
 * Without a cleaner (under Node) a block is shown as text, escaped, as it
 * was before.
 *
 * Only the elements named in `BLOCK_TAGS` start a block. Everything else
 * is still read by src/speech.js and src/inline.js as before, so a
 * speaker's mark, a note tag or a word in bold is never taken for HTML.
 */

import { esc } from './html.js';

/** Elements that start a block of HTML wherever they stand. `p` is not one: a model wraps whole paragraphs of narration in it. */
export const BLOCK_TAGS = Object.freeze([
    'div', 'table', 'details', 'section', 'article', 'aside', 'header', 'footer', 'figure', 'center',
    'img', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'pre', 'blockquote',
    'svg', 'audio', 'video', 'marquee', 'fieldset', 'style', 'iframe', 'object', 'embed', 'form', 'button',
]);
/** Those with no closing tag: the block is the tag alone. */
const VOID = new Set(['img', 'hr', 'embed']);

const NAMES = BLOCK_TAGS.join('|');
const OPENING = new RegExp(`<(${NAMES})(?=[\\s/>])[^<>]*>`, 'i');
/** A block tag begun at the very end of the text, its `>` not written yet. */
export const HALF_BLOCK = new RegExp(`<\\/?(?:${NAMES})(?:[\\s/][^<>]*)?$`, 'i');

/** HTML comments out of the words. One never closed runs to the end, as in a browser. */
export const withoutComments = (text) => String(text ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, '');

/**
 * The words cut at each block of HTML, in order: [{ text } | { html }].
 * A block runs from its opening tag to the closing tag that matches it
 * (the same element inside it counted), or to the end when it hasn't
 * closed: a reply still being written, or a model that never closed it.
 * @param {string} text
 */
export function htmlPieces(text) {
    const src = String(text ?? '');
    const out = [];
    let at = 0;
    while (at < src.length) {
        const rest = src.slice(at);
        const m = OPENING.exec(rest);
        if (!m) break;
        if (m.index) out.push({ text: rest.slice(0, m.index) });
        const name = m[1].toLowerCase();
        const from = at + m.index;
        let end = from + m[0].length;
        if (!VOID.has(name) && !/\/\s*>$/.test(m[0])) end = closeOf(src, name, end);
        out.push({ html: src.slice(from, end) });
        at = end;
    }
    if (at < src.length) out.push({ text: src.slice(at) });
    return out;
}

/** Where the element opened just before `from` ends: after its matching closing tag, or the end of the text. */
function closeOf(src, name, from) {
    const tag = new RegExp(`<(\\/?)${name}(?=[\\s/>])[^<>]*>`, 'gi');
    tag.lastIndex = from;
    let depth = 1;
    for (let m = tag.exec(src); m; m = tag.exec(src)) {
        if (m[1]) depth--;
        else if (!/\/\s*>$/.test(m[0])) depth++;
        if (!depth) return m.index + m[0].length;
    }
    return src.length;
}

let cleaner = null;
const cleaned = new Map();    // what each block came out as, so a reply drawn once a frame is cleaned once
const KEEP = 400;

/**
 * The function every block of HTML goes through before it is drawn:
 * raw HTML in, safe HTML out. `index.js` hands it SillyTavern's own.
 * @param {((raw: string) => string) | null} fn
 */
export function useCleaner(fn) {
    cleaner = typeof fn === 'function' ? fn : null;
    cleaned.clear();
}

/**
 * A block's line breaks as SillyTavern shows them: a break between words
 * is a line of its own (`<br>`), and one beside a tag is only the way the
 * HTML was laid out, so it goes. Inside `<pre>` or a text box nothing changes.
 */
export function withBreaks(raw) {
    const src = String(raw ?? '');
    if (/<(?:pre|textarea)\b/i.test(src)) return src;
    return src.replace(/[ \t]*\n[ \t]*/g, (m, at) => (src[at - 1] === '>' || src[at + m.length] === '<' || at === 0 || at + m.length === src.length ? '' : '<br>'));
}

/** One block of HTML as it may be put on the page. */
export function cleanHtml(raw) {
    const src = String(raw ?? '');
    if (!cleaner) return esc(src);
    if (cleaned.has(src)) return cleaned.get(src);
    let out;
    try { out = String(cleaner(withBreaks(src)) ?? ''); } catch { out = esc(src); }
    if (cleaned.size >= KEEP) cleaned.delete(cleaned.keys().next().value);
    cleaned.set(src, out);
    return out;
}

/**
 * How SillyTavern's own DOMPurify cleans a message (its `messageFormatting`,
 * 1.19.1): `MESSAGE_SANITIZE` switches on SillyTavern's hooks (a class gets
 * `custom-` in front, and outside pictures are held back when the person
 * said so). One thing more is kept out: a `<style>` block, which here
 * would restyle the whole app, not one message.
 * @param {{ sanitize: Function }} purify
 */
export const sillyTavernCleaner = (purify) => (raw) => purify.sanitize(raw, {
    RETURN_DOM: false,
    RETURN_DOM_FRAGMENT: false,
    RETURN_TRUSTED_TYPE: false,
    MESSAGE_SANITIZE: true,
    FORBID_TAGS: ['style'],
});
