/**
 * Note tags: small tags a message may carry for a part of the app, such as
 * <items>+1 iron key</items> at the end of a reply, or <check who="Jack"/>
 * where a roll was called. Pure.
 *
 * A note tag is not one of the story's words. It is cut out of the text
 * where it stands and handed to the part of the app that owns it, which
 * may draw a small row in its place (src/chapterScreens.js) or nothing at
 * all. Which tags there are is the list in src/speech.js (NOTE_TAGS). This
 * file only finds them, and brings in nothing else, so a part that owns a
 * tag can read its own tags out of a message from here.
 *
 * Two kinds of tag:
 *
 *     paired   <items>+1 iron key</items>         what lies between is its `inner`
 *     single   <check who="Jack" stat="grit"/>    attributes only, no closing tag (`single: true` in the list)
 *
 * A paired tag whose closing tag was forgotten runs to the end of its
 * paragraph. While a reply is still being written, one that hasn't closed
 * yet is held back with everything after it, and so is the start of a tag
 * whose `>` hasn't arrived.
 */

const NAME = /^[a-z][a-z0-9-]{0,23}$/;
const ATTR = /([a-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/gi;
const FENCE = /```[\s\S]*?(?:```|$)/g;
const PARAGRAPH_END = /\n[ \t]*\n/;

/** A tag's attributes as written, by lower-cased name: `who="Jack" stat=grit` → { who: 'Jack', stat: 'grit' }. */
export function attrsOf(text) {
    const out = {};
    for (const m of String(text ?? '').matchAll(ATTR)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
    return out;
}

const NO_TAGS = Object.freeze({
    names: Object.freeze([]),
    cut: (text) => { const src = String(text ?? ''); return src ? [{ text: src }] : []; },
    strip: (text) => String(text ?? ''),
    held: (text) => String(text ?? ''),
});

/**
 * A reader for a list of note tags.
 * @param {Record<string, { single?: boolean, own?: boolean }>} defs  the tags by name (lower-case letters).
 *        `single`: attributes only, no closing tag. `own`: also read in what the player wrote.
 * @returns {{
 *   names: readonly string[],
 *   cut(text: string, opt?: { streaming?: boolean, own?: boolean }): ({ text: string } | { note: { tag: string, attrs: string, inner: string, raw: string, closed: boolean } })[],
 *   strip(text: string, opt?: { own?: boolean }): string,
 *   held(text: string): string,
 * }}
 *   `cut`: the text in pieces, in order: its words, and each note tag where it stood. `own`: the text is the
 *   player's, so only tags listed with `own` are read and the rest stay as typed.
 *   `strip`: the words alone. `held`: the text without the start of a tag at its very end (while it streams).
 */
export function makeNoteReader(defs) {
    const names = Object.keys(defs || {}).filter(n => NAME.test(n));
    if (!names.length) return NO_TAGS;
    const any = names.join('|');
    const open = new RegExp(`<(${any})\\b([^<>]*)>`, 'gi');
    const closing = Object.fromEntries(names.map(n => [n, new RegExp(`<\\/${n}\\s*>`, 'i')]));
    const stray = new RegExp(`<\\/(?:${any})\\s*>`, 'gi');
    const longest = Math.max(...names.map(n => n.length));
    const half = new RegExp(`<\\/?(?:(?:${any})\\b[^<>]{0,800}|[a-z]{0,${longest}})$`, 'i');

    function cut(text, { streaming = false, own = false } = {}) {
        const src = String(text ?? '');
        const out = [];
        const words = (s) => { const clean = own ? s : s.replace(stray, ''); if (clean) out.push({ text: clean }); };
        let at = 0;
        open.lastIndex = 0;
        for (let m = open.exec(src); m; m = open.exec(src)) {
            const tag = m[1].toLowerCase();
            const def = defs[tag] || {};
            if (own && !def.own) continue;    // what the player typed stays as typed
            let end = open.lastIndex;
            let inner = '';
            let closed = true;
            const selfClosed = /\/\s*$/.test(m[2]);
            if (!def.single && !selfClosed) {
                const rest = src.slice(end);
                const c = closing[tag].exec(rest);
                if (c) {
                    inner = rest.slice(0, c.index);
                    end += c.index + c[0].length;
                } else if (streaming) {
                    words(src.slice(at, m.index));    // still being written: held back until it closes
                    return out;
                } else {
                    const stop = rest.search(PARAGRAPH_END);
                    inner = stop < 0 ? rest : rest.slice(0, stop);
                    end += inner.length;
                    closed = false;
                }
            }
            words(src.slice(at, m.index));
            out.push({ note: { tag, attrs: m[2].replace(/\/\s*$/, '').trim(), inner, raw: src.slice(m.index, end), closed } });
            at = end;
            open.lastIndex = end;
        }
        words(src.slice(at));
        return out;
    }

    return {
        names: Object.freeze(names),
        cut,
        strip: (text, { own = false } = {}) => cut(text, { own }).map(p => p.text || '').join(''),
        held: (text) => String(text ?? '').replace(half, ''),
    };
}

const readers = new Map();

/**
 * Every tag of one name in a message, in order:
 * [{ tag, attrs, inner, raw, closed }]. `attrs` is what stood inside the
 * opening tag (read it with attrsOf), `inner` what lay between the tags,
 * `raw` the whole tag as written. `closed` is false for a paired tag that
 * ran to the end of its paragraph with no closing tag. Tags inside a code
 * fence are not read: they are shown as code.
 * @param {string} text
 * @param {string} name
 * @param {{ single?: boolean }} [opt]  the tag has attributes only and no closing tag
 */
export function noteTagsIn(text, name, { single = false } = {}) {
    const src = String(text ?? '');
    if (!src.includes('<')) return [];
    const key = `${name}|${single ? 1 : 0}`;
    if (!readers.has(key)) readers.set(key, makeNoteReader({ [name]: { single } }));
    return readers.get(key).cut(src.replace(/\r\n?/g, '\n').replace(FENCE, '\n\n')).filter(p => p.note).map(p => p.note);
}
