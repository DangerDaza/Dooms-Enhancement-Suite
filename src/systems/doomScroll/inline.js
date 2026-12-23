/**
 * One run of message text to safe HTML: emphasis, bold, strike, code,
 * quoted speech and line breaks. Pure.
 *
 * Everything that isn't one of those marks is escaped, so nothing a model
 * or a person writes can become markup. A mark needs its partner inside
 * the run; one without is shown as it was typed. While the run is still
 * being written (`open`), a mark without a partner holds to the end
 * instead, so text streams in already styled.
 */

import { esc } from './html.js';

/** The HTML tags that are understood. Any other tag is shown as text. */
export const KNOWN_TAGS = 'b|strong|i|em|u|s|del|strike|font|span|br';

const TOKEN = new RegExp(`(\`[^\`\\n]+\`)|<(\\/?)(${KNOWN_TAGS})\\b([^<>]*)>|(\\*+|~~|_|"|“|”|\\n)`, 'gi');
const TAG_KIND = { b: 'strong', strong: 'strong', i: 'em', em: 'em', u: 'u', s: 's', del: 's', strike: 's', font: 'font' };
const OPEN = { em: '<em>', strong: '<strong>', s: '<s>', u: '<u>', q: '<span class="ds-q">', font: '<span>' };
const CLOSE = { em: '</em>', strong: '</strong>', s: '</s>', u: '</u>', q: '</span>', font: '</span>' };
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FONT_COLOR = /\bcolor\s*=\s*["']?\s*(#[0-9a-f]{3,6})\b/i;

const isSpace = (ch) => !ch || /\s/.test(ch);
const isWord = (ch) => !!ch && /[\p{L}\p{N}]/u.test(ch);

/**
 * @param {string} text  one paragraph or one spoken line
 * @param {object} [opt]
 * @param {boolean} [opt.open]  the text is still being written
 * @returns {string} HTML
 */
export function inlineHtml(text, { open = false } = {}) {
    const src = String(text ?? '');
    const parts = [];    // safe HTML strings, and { html, lit } for a mark still waiting for its partner
    const stack = [];    // those waiting marks: { at, kind, mark, auto }

    const literal = (s) => { if (s) parts.push(esc(s)); };
    const openMark = (kind, mark, html, lit, auto = false) => {
        stack.push({ at: parts.length, kind, mark, auto });
        parts.push({ html, lit });
    };
    /** A waiting mark gets its answer: it held (and is closed here), or it was only text. */
    const settle = (m, held, closing = CLOSE[m.kind]) => {
        parts[m.at] = held ? parts[m.at].html : parts[m.at].lit;
        if (held) parts.push(closing);
    };
    /** Closes the nearest waiting mark of this kind. Marks opened after it never found a partner. */
    const closeMark = (mark, closing) => {
        let i = stack.length - 1;
        while (i >= 0 && stack[i].mark !== mark) i--;
        if (i < 0) return false;
        for (const loose of stack.splice(i + 1).reverse()) settle(loose, loose.auto);
        settle(stack.pop(), true, closing);
        return true;
    };

    const stars = (run, prev, next) => {
        let n = run.length;
        if (!isSpace(prev)) {
            while (n > 0 && stack.length) {
                const top = stack[stack.length - 1].mark;
                if (top === '**' && n >= 2) { closeMark('**'); n -= 2; } else if (top === '*') { closeMark('*'); n -= 1; } else break;
            }
            if (n >= 2 && closeMark('**')) n -= 2;
            if (n >= 1 && closeMark('*')) n -= 1;
        }
        if (n > 0 && !isSpace(next)) {
            if (n >= 2) { openMark('strong', '**', OPEN.strong, '**'); n -= 2; }
            if (n >= 1) { openMark('em', '*', OPEN.em, '*'); n -= 1; }
        }
        literal('*'.repeat(n));
    };

    const tag = (closing, name, attrs) => {
        const kind = TAG_KIND[name];
        if (name === 'br') { parts.push('<br>'); return; }
        if (!kind) return;    // span: the tag is dropped, its text stays
        if (closing) { closeMark(`<${kind}>`); return; }
        let html = OPEN[kind];
        if (kind === 'font') {
            const m = FONT_COLOR.exec(attrs);
            if (m && HEX.test(m[1])) html = `<span style="color:${m[1].toLowerCase()}">`;
        }
        openMark(kind, `<${kind}>`, html, '', true);
    };

    let at = 0;
    for (const m of src.matchAll(TOKEN)) {
        literal(src.slice(at, m.index));
        at = m.index + m[0].length;
        const prev = src[m.index - 1];
        const next = src[at];
        if (m[1]) { parts.push(`<code>${esc(m[1].slice(1, -1))}</code>`); continue; }
        if (m[3]) { tag(!!m[2], m[3].toLowerCase(), m[4]); continue; }
        const mark = m[5];
        if (mark[0] === '*') stars(mark, prev, next);
        else if (mark === '\n') parts.push('<br>');
        else if (mark === '~~') {
            if (!isSpace(prev) && closeMark('~~')) continue;
            if (!isSpace(next)) openMark('s', '~~', OPEN.s, '~~'); else literal(mark);
        } else if (mark === '_') {
            if (!isSpace(prev) && !isWord(next) && closeMark('_')) continue;
            if (!isSpace(next) && !isWord(prev)) openMark('em', '_', OPEN.em, '_'); else literal(mark);
        } else if (mark === '"') {
            if (!isSpace(prev) && closeMark('"', '&quot;</span>')) continue;
            if (!isSpace(next)) openMark('q', '"', `${OPEN.q}&quot;`, '&quot;'); else literal(mark);
        } else if (mark === '“') openMark('q', '“', `${OPEN.q}“`, '“');
        else if (!closeMark('“', '”</span>')) literal(mark);
    }
    literal(src.slice(at));
    for (const m of stack.reverse()) settle(m, m.auto || open);
    return parts.join('');
}
