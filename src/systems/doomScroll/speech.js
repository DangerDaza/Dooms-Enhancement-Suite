/**
 * Reading a message: what is narration and who says what. Pure.
 *
 * The narrator is asked (src/prompts.js) to put each spoken line inside a
 * tag that names the speaker:
 *
 *     <say name="Mara" mood="amusement">"You're late."</say>
 *
 * so the chapter view never has to guess a speaker from the words around
 * a quote. The second way marks a speaker by colour alone, as DES does:
 *
 *     <font color=#4ba6d6>"You're late."</font>
 *
 * and the third is both at once, one tag that carries the colour, the
 * name and the mood:
 *
 *     <font color=#4ba6d6 name="Mara" mood="amusement">"You're late."</font>
 *
 * All three are read always, so a chat written one way still draws right
 * after another is switched on. This file is the only reader of the marks
 * and prompts.js the only writer of their rules; both use the names below.
 *
 * A model asked for both may write them its own way, and those are read
 * as well: a say tag that carries `color`, a say tag with a font tag just
 * inside it, and a font tag with a say tag just inside it.
 *
 * A message becomes a list of blocks, top to bottom: narration paragraphs
 * and spoken lines. While a reply is still streaming the same function
 * runs on the text so far: a half-written tag at the end is held back,
 * and a tag or mark that hasn't closed yet runs to the end.
 *
 * A message may also carry note tags for other parts of the app (an items
 * line, a roll): they are listed here (NOTE_TAGS), found by
 * src/noteTags.js, and come out as blocks of their own, where they stood.
 *
 * A block of HTML the model wrote (a styled div, a table) is a block of
 * its own too, drawn as HTML once SillyTavern's cleaner has been through
 * it (src/richHtml.js), and HTML comments are taken out of the words.
 */

import { esc } from './html.js';
import { inlineHtml, KNOWN_TAGS } from './inline.js';
import { makeNoteReader, attrsOf } from './noteTags.js';
import { htmlPieces, withoutComments, cleanHtml, HALF_BLOCK } from './richHtml.js';

export const SAY_TAG = 'say';
export const SAY_NAME = 'name';
export const SAY_MOOD = 'mood';

/** The attribute of a mark that holds the speaker's colour (a font tag's own word for it). */
export const SAY_COLOR = 'color';

/** The ways a speaker can be marked: by name, by colour, or by both at once. */
export const MARKINGS = Object.freeze(['names', 'colours', 'both']);
/** The way a new install starts on (Dazia asked for the narrator to be told the colours, 14 Dec 2026; that it starts on both is not confirmed). */
export const DEFAULT_MARKING = 'both';
export const normalizeMarking = (v) => (MARKINGS.includes(v) ? v : DEFAULT_MARKING);
/** Whether the narrator is asked to name the speaker, and whether to colour the line. */
export const marksNames = (marking) => normalizeMarking(marking) !== 'colours';
export const marksColours = (marking) => normalizeMarking(marking) !== 'names';

const MARK = new RegExp(`<(\\/?)(${SAY_TAG}|font)\\b([^<>]*)>`, 'gi');
const FONT_COLOR = /\bcolor\s*=\s*["']?\s*(#[0-9a-f]{6}|#[0-9a-f]{3})(?![0-9a-f])/i;
const HEX_COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{3})$/i;
const OPENS_WITH_QUOTE = /^\s*["'\u201c\u2018\u00ab\u300c]/;
const OPENS_WITH_SAY = new RegExp(`^\\s*<${SAY_TAG}\\b`, 'i');
const FENCE = /```(?:[^\n`]*\n)?([\s\S]*?)(?:\n?```|$)/g;
/** The start of a tag whose end hasn't arrived yet, at the very end of the text. */
const HALF_TAG = new RegExp(`<\\/?(?:(?:${SAY_TAG}|${KNOWN_TAGS})\\b[^<>\\n]{0,160}|[a-z]{0,6})$`, 'i');
/** The start of an HTML comment at the very end of the text. */
const HALF_COMMENT = /<!-?-?$/;
const RULE = /^([-*_])(?:[ \t]*\1){2,}$/;
const HAS_WORDS = /[\p{L}\p{N}]/u;
const EMPTY_MARK = /<font\b[^<>]*>\s*$/i;    // a colour mark with nothing in it yet
/** Whether a paragraph says anything: words once its tags are set aside, or a scene break. */
const worded = (p) => HAS_WORDS.test(p.replace(/<[^<>]*>/g, '')) || RULE.test(p);
const BULLET = /^\s*[-*+]\s+(?=\S)/;
const NUMBERED = /^\s*\d+[.)]\s+(?=\S)/;
const QUOTED = /^\s*>\s?/;

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * The note tags a message may carry for a part of the app, by name
 * (src/noteTags.js finds them). A part adds its tag with one line here:
 *
 *     items: { draw: itemsNoteHtml },
 *
 * - `draw(note, { cast, streaming, own })` answers the HTML of a small row
 *   that stands where the tag stood, or '' to draw nothing (the tag is
 *   still taken out of the words). `note` is { tag, attrs, inner, raw,
 *   closed }; `own` says the message is the player's. It must be pure, and
 *   escape whatever it shows (src/html.js).
 * - `single: true`: the tag has attributes only and no closing tag.
 * - `own: true`: the tag is also read in what the player wrote. Without
 *   it, a tag is read in replies only.
 *
 * Keep each part's function in that part's own pure module, and have that
 * module read tags with src/noteTags.js, never by bringing this file in.
 */
export const NOTE_TAGS = Object.freeze({
    // DES's own tags join here as each DES feature gets its home in Doom Scroll (docs/doom-scroll.md, step 4).
});

const noteReaders = new WeakMap();
/** The reader for a list of note tags, made once for each list. */
function readerOf(tags) {
    if (!noteReaders.has(tags)) noteReaders.set(tags, makeNoteReader(tags));
    return noteReaders.get(tags);
}

/** Speakers compare by name: "Mara" and " mara " are one speaker. One marked only by colour compares by the colour. */
export const speakerKey = (name, color = '') => clean(name, 80).toLowerCase() || String(color || '').toLowerCase();

/** #abc and #AABBCC as #aabbcc. */
const fullHex = (hex) => (hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex).toLowerCase();

/**
 * The text cut at each speaker mark, in order:
 * [{ kind: 'narration' | 'speech', name, mood, color, text }].
 * A say tag names its speaker. A font tag is a speaker's when it names one,
 * or when what it colours starts with a quotation mark; any other coloured
 * text stays where it is, as coloured text. A speaker marked both ways has
 * a name and a colour.
 */
export function segmentsOf(text) {
    const src = String(text ?? '');
    const out = [];
    let speaker = null;    // { name, mood, color, by: 'say' | 'font', said } while inside a mark
    let around = '';       // the colour of a font tag wrapped round a say tag, until that say tag is read
    let shells = 0;        // font tags that only wrap a say tag, or sit just inside one: their closing tags are marks too
    let inner = 0;         // font tags left in the words while a shell is open: the next closing tag is theirs
    let at = 0;
    const cut = (m) => {
        const part = src.slice(at, m ? m.index : src.length);
        if (part) out.push(speaker ? { kind: 'speech', name: speaker.name, mood: speaker.mood, color: speaker.color, text: part } : { kind: 'narration', name: '', mood: '', color: '', text: part });
        if (part.trim() && speaker) speaker.said = true;
        if (m) at = m.index + m[0].length;
    };
    for (const m of src.matchAll(MARK)) {
        const closing = !!m[1];
        const after = src.slice(m.index + m[0].length);
        if (m[2].toLowerCase() === SAY_TAG) {
            cut(m);
            const a = closing ? null : attrsOf(m[3]);
            // a tag with no name is still speech: a line with no name on it
            speaker = a ? { name: clean(a[SAY_NAME], 80), mood: clean(a[SAY_MOOD], 32).toLowerCase(), color: HEX_COLOR.test(a[SAY_COLOR] || '') ? fullHex(a[SAY_COLOR]) : around, by: 'say', said: false } : null;
            around = '';
        } else if (closing) {
            if (speaker && speaker.by === 'font') { cut(m); speaker = null; } else if (inner) inner--; else if (shells) { cut(m); shells--; }
        } else {
            const c = FONT_COLOR.exec(m[3]);
            const color = c ? fullHex(c[1]) : '';
            if (!speaker) {
                const a = attrsOf(m[3]);
                const name = clean(a[SAY_NAME], 80);
                if (name) { cut(m); speaker = { name, mood: clean(a[SAY_MOOD], 32).toLowerCase(), color, by: 'font', said: false }; }
                else if (color && OPENS_WITH_QUOTE.test(after)) { cut(m); speaker = { name: '', mood: '', color, by: 'font', said: false }; }
                else if (color && OPENS_WITH_SAY.test(after)) { cut(m); around = color; shells++; }    // <font color=…><say name=…>: the colour is that speaker's
                else if (shells) inner++;
            } else if (speaker.by === 'say' && color && !speaker.said && !src.slice(at, m.index).trim() && OPENS_WITH_QUOTE.test(after)) {
                cut(m);    // <say name=…><font color=…>"…": the colour is the speaker's, and the tag is no part of the words
                if (!speaker.color) speaker.color = color;
                shells++;
            } else if (shells) inner++;
        }
    }
    cut(null);
    return out;
}

function narrationHtml(text, open) {
    if (RULE.test(text)) return '<hr class="ds-rule">';
    const lines = text.split('\n');
    const heading = lines.length === 1 && /^#{1,6}\s+(.+)$/.exec(text);
    if (heading) return `<strong class="ds-heading">${inlineHtml(heading[1], { open })}</strong>`;
    const listOf = (mark, tagName) => `<${tagName} class="ds-listing">${lines.map((l, i) => `<li>${inlineHtml(l.replace(mark, ''), { open: open && i === lines.length - 1 })}</li>`).join('')}</${tagName}>`;
    if (lines.every(l => BULLET.test(l))) return listOf(BULLET, 'ul');
    if (lines.every(l => NUMBERED.test(l))) return listOf(NUMBERED, 'ol');
    if (lines.every(l => QUOTED.test(l))) return `<blockquote class="ds-aside">${inlineHtml(lines.map(l => l.replace(QUOTED, '')).join('\n'), { open })}</blockquote>`;
    return inlineHtml(text, { open });
}

/** Prose (anything outside a code fence) into raw blocks, joining one speaker's back-to-back lines. */
function proseInto(out, chunk, speech) {
    const segments = speech ? segmentsOf(chunk) : [{ kind: 'narration', text: chunk }];
    const blank = { name: '', mood: '', color: '' };
    let gap = '';    // what was skipped since the last block, to know how two joined lines were set apart
    for (const seg of segments) {
        if (seg.kind === 'speech') {
            const text = seg.text.trim();
            if (!text) { gap += seg.text; continue; }
            const last = out[out.length - 1];
            if (last && last.kind === 'speech' && speakerKey(last.name, last.color) === speakerKey(seg.name, seg.color) && (!seg.mood || seg.mood === last.mood)) {
                last.text += (gap.includes('\n') ? '\n' : ' ') + text;
            } else out.push({ kind: 'speech', name: seg.name, mood: seg.mood, color: seg.color, text });
            gap = '';
            continue;
        }
        const paragraphs = seg.text.split(/\n[ \t]*\n\s*/).map(p => p.trim()).filter(worded);
        if (!paragraphs.length) { gap += seg.text; continue; }    // only a stray comma, dash or space between two tags
        for (const text of paragraphs) out.push({ kind: 'narration', ...blank, text });
        gap = '';
    }
}

/**
 * A message's blocks, top to bottom.
 * @param {string} text
 * @param {object} [opt]
 * @param {boolean} [opt.streaming]  the text is still being written
 * @param {boolean} [opt.speech]     read say tags (off for what the player wrote)
 * @param {boolean} [opt.own]        the text is the player's own: only note tags listed with `own` are read
 * @param {object} [opt.noteTags]    the note tags to read (NOTE_TAGS)
 * @returns {{ kind: 'narration' | 'speech' | 'code' | 'html' | 'note', name: string, mood: string, color: string, html: string, note?: object }[]}
 *   A 'note' block is a note tag, where it stood: `note` is { tag, attrs, inner, raw, closed } and `html` is
 *   empty, because drawing it is its own part's work (src/chapterScreens.js asks NOTE_TAGS).
 */
export function blocksOf(text, { streaming = false, speech = true, own = false, noteTags = NOTE_TAGS } = {}) {
    const notes = readerOf(noteTags);
    let src = String(text ?? '').replace(/\r\n?/g, '\n');
    if (streaming) src = notes.held(src.replace(HALF_COMMENT, '').replace(HALF_BLOCK, '').replace(HALF_TAG, '').replace(EMPTY_MARK, ''));
    const raw = [];
    /** Words between note tags: a block of HTML (src/richHtml.js) stands as it is, the rest is read for speakers. */
    const words = (chunk) => {
        for (const piece of htmlPieces(chunk)) {
            if (piece.html) raw.push({ kind: 'html', name: '', mood: '', color: '', text: piece.html });
            else proseInto(raw, piece.text, speech);
        }
    };
    /** Words outside a code fence: comments go, the note tags come out where they stand, the rest is prose. */
    const prose = (chunk) => {
        if (!speech && !own) { proseInto(raw, chunk, speech); return; }    // a note that was never sent: nothing in it is read
        for (const piece of notes.cut(withoutComments(chunk), { streaming, own })) {
            if (piece.note) raw.push({ kind: 'note', name: '', mood: '', color: '', text: '', note: piece.note });
            else words(piece.text);
        }
    };
    let at = 0;
    for (const m of src.matchAll(FENCE)) {
        prose(src.slice(at, m.index));
        raw.push({ kind: 'code', name: '', mood: '', color: '', text: m[1] });
        at = m.index + m[0].length;
    }
    prose(src.slice(at));
    return raw.map((b, i) => {
        if (b.kind === 'note') return { kind: 'note', name: '', mood: '', color: '', html: '', note: b.note };
        const open = streaming && i === raw.length - 1;
        const html = b.kind === 'code' ? `<pre class="ds-code"><code>${esc(b.text)}</code></pre>`
            : b.kind === 'html' ? cleanHtml(b.text)
            : b.kind === 'speech' ? inlineHtml(b.text, { open })
                : narrationHtml(b.text, open);
        return { kind: b.kind, name: b.name, mood: b.mood, color: b.color, html };
    }).filter(b => b.kind !== 'html' || b.html.trim());    // a block the cleaner left nothing of (a style block) leaves no row
}

/**
 * A message's words with its note tags taken out whole.
 * @param {string} text
 * @param {{ own?: boolean, noteTags?: object }} [opt]  `own`: the text is the player's, where only tags listed with `own` are read
 */
export const withoutNotes = (text, { own = false, noteTags = NOTE_TAGS } = {}) => readerOf(noteTags).strip(String(text ?? ''), { own });

/** The words of a message with the say tags and the note tags taken out: for a preview line or for reading aloud. */
export const plainText = (text, { noteTags = NOTE_TAGS } = {}) => withoutNotes(text, { noteTags }).replace(MARK, '').replace(/\s+/g, ' ').trim();
