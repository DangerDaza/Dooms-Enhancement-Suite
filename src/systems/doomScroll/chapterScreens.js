/**
 * The chapter view's markup: the frame (header, options, message list,
 * message box) and the parts of one message, drawn as Cast Chat. Pure:
 * data in, HTML out. src/chapterView.js puts it on the page and keeps it
 * in step with SillyTavern's chat.
 *
 * One message on the page:
 *
 *     <article class="ds-msg ds-msg-reply" data-i="12">
 *         <details class="ds-thoughts">…</details>      (when the model showed its thinking)
 *         <div class="ds-msg-body">…one row per block…</div>
 *         <div class="ds-msg-foot">…its buttons…</div>
 *     </article>
 *
 * One row (a spoken line, a paragraph of narration, or what the player
 * wrote). How rows look is DES's chat presentation, brought over at
 * Dazia's word; chapter.css has the styles for both looks:
 *
 *     <div class="ds-row ds-say ds-row-new" style="--ds-char:#e0707c">
 *         <div class="ds-row-main">
 *             <span class="ds-row-pic">…</span>                       (the picture floats; long text runs under it)
 *             <div class="ds-row-head"><span class="ds-row-name">Mara</span>…</div>
 *             <div class="ds-row-text ds-txt">…</div>
 *         </div>
 *     </div>
 *
 * A block's text sits in the element marked ds-txt, so while a reply
 * streams only that element's contents are replaced.
 *
 * The rows of a message are the children of its ds-msg-body, one per
 * block and in the blocks' order: whatever reads a message's blocks with
 * partsOf can find a block's row by its place (reading aloud lights the
 * row being read that way).
 */

import { esc } from './html.js';
import { blocksOf, speakerKey, withoutNotes, NOTE_TAGS } from './speech.js';
import { withoutComments } from './richHtml.js';
import { AGAIN_BUTTON } from './replyFailScreens.js';
import { withoutTrackerBlock } from './trackerBlock.js';

/** 'own' (the player wrote it), 'note' (never sent to the AI) or 'reply'. */
export const kindOf = (m) => (m.is_user ? 'own' : m.is_system ? 'note' : 'reply');
/** Whether a message is the one SillyTavern keeps a tool's calls in (the dice tool's roll): not the story's words, but sent to the model. */
export const toolCalls = (m) => !!(m && m.is_system && m.extra && Array.isArray(m.extra.tool_invocations));

/** The text a message shows: a translation when SillyTavern has put one beside it. */
/** The line over a read-only chat that is shown a page at a time. */
export const readProgress = (shown, total) => `Showing the first ${shown} of ${total} messages.`;

export const shownText = (m) => (m.extra && typeof m.extra.display_text === 'string' ? m.extra.display_text : String(m.mes ?? ''));

/** The model's own thinking, when it sent any. */
export const thoughtsOf = (m) => (m.extra && typeof m.extra.reasoning === 'string' ? m.extra.reasoning.trim() : '');

const TYPING = '<div class="ds-typing" role="status" aria-label="Writing"><i></i><i></i><i></i></div>';

/** The two looks of Cast Chat: rows with the speaker's colour down the edge, or a card for each line. */
export const LOOKS = Object.freeze(['rows', 'cards']);
export const normalizeLook = (v) => (LOOKS.includes(v) ? v : LOOKS[0]);

const NARRATOR = 'Narrator';
const UNKNOWN = 'Unknown';

/** A speaker's picture, or the first letter of their name when they have none. */
const pictureHtml = (look) => `<span class="ds-row-pic">${look.picture
    ? `<img src="${esc(look.picture)}" alt="" decoding="async" data-initial="${esc(look.initial)}">`
    : `<span class="ds-row-letter" aria-hidden="true">${esc(look.initial)}</span>`}</span>`;

/** The line above a row's words: who it is, and (on a card) what they are doing. */
const headHtml = (name, role = '') => `<div class="ds-row-head"><span class="ds-row-name">${esc(name)}</span>${role ? `<span class="ds-row-role">${role}</span>` : ''}</div>`;

/**
 * The bullhorn in the corner of a reply's row: read aloud from this row to
 * the end of its message, as the one on DES's own chat bubbles does
 * (src/systems/doomScroll/voiceTool.js shows it and answers it). Written for DES.
 */
const VOICE_FROM = '<button type="button" class="ds-row-voice" data-action="voice-from" aria-label="Read from here" title="Read from here"><i class="fa-solid fa-bullhorn" aria-hidden="true"></i></button>';

/**
 * A message's blocks, each ready for the page: { key, html, text, kind }.
 * `key` says what the block's element is (kind, speaker, look), `text` is
 * what goes in its ds-txt element, `html` the whole element. Two blocks
 * with one key differ only in `text`. `kind` says what the block is
 * ('speech', 'narration', 'code', 'note', 'own' for the player's words,
 * 'typing' while nothing is written yet), and a spoken line also carries
 * the `name` and `color` it was marked with.
 * `teller` names whose the unmarked text of a reply is: nobody's in a
 * chapter, where it is the narrator's; in an ordinary chat, whoever
 * SillyTavern says wrote the message (src/plainChat.js).
 *
 * A note tag (src/noteTags.js) is drawn by the part of the app that owns
 * it, as a small row where the tag stood; one that draws nothing leaves no
 * row at all.
 * @param {object} [opt]
 * @param {boolean} [opt.streaming]
 * @param {string} [opt.teller]
 * @param {object} [opt.noteTags]  the note tags and what draws each (NOTE_TAGS in src/speech.js)
 */
export function partsOf(m, cast, { streaming = false, teller = '', noteTags = NOTE_TAGS } = {}) {
    const kind = kindOf(m);
    const own = kind === 'own';
    const unwritten = streaming && Array.isArray(m.swipes) && Number.isInteger(m.swipe_id) && m.swipe_id >= m.swipes.length;    // a new version was asked for and hasn't begun
    const text = kind === 'reply' ? withoutTrackerBlock(shownText(m), { streaming }) : shownText(m);    // the tracker's block in a reply is DES's data, not the story (src/trackerBlock.js)
    const read = unwritten ? [] : blocksOf(text, { streaming, speech: kind === 'reply', own: own || toolCalls(m), noteTags });    // a tool's message is read for the rolls it keeps, as the player's own text is
    const blocks = [];
    for (const b of read) {
        if (b.kind !== 'note') { blocks.push(b); continue; }
        const draw = noteTags[b.note.tag] && noteTags[b.note.tag].draw;
        const html = typeof draw === 'function' ? String(draw(b.note, { cast, streaming, own }) || '') : '';
        if (html) blocks.push({ ...b, html });
    }
    if (!blocks.length && streaming) return [{ key: 'typing', text: '', html: TYPING, kind: 'typing' }];
    const words = kind === 'note' ? text : withoutComments(withoutNotes(text, { own, noteTags }));
    if (!blocks.length && words.trim()) blocks.push({ kind: 'narration', name: '', mood: '', color: '', html: esc(words.trim()) });    // nothing but "…" or a dash is still what was written
    let before = '';    // who spoke in the row just above, and with which picture; '' after narration
    return blocks.map(b => {
        if (b.kind === 'note') {
            before = '';
            const cls = `ds-tagnote ds-tagnote-${b.note.tag}`;
            if (own) return { key: `ds-par ${cls}`, text: b.html, html: `<div class="ds-par ${cls} ds-txt">${b.html}</div>`, kind: 'note' };
            return { key: `ds-row ${cls}`, text: b.html, html: `<div class="ds-row ${cls}"><div class="ds-row-main"><div class="ds-row-text ds-txt">${b.html}</div></div></div>`, kind: 'note' };
        }
        const rich = b.kind === 'html';    // a block of the model's own HTML (src/richHtml.js), already cleaned
        if (own) return { key: rich ? 'ds-par ds-rich' : 'ds-par', text: b.html, html: `<div class="ds-par${rich ? ' ds-rich' : ''} ds-txt">${b.html}</div>`, kind: b.kind === 'code' || rich ? b.kind : 'own' };    // the player's paragraphs share one row (messageHtml)
        if (b.kind !== 'speech' || kind !== 'reply') {
            before = '';
            const bare = kind !== 'reply' || rich || b.html.startsWith('<hr');    // a note isn't the narrator's, and a scene break or the model's own HTML needs no name over it
            const cls = `ds-row ds-nar${b.kind === 'code' ? ' ds-nar-code' : ''}${rich ? ' ds-nar-html' : ''}${bare ? ' ds-nar-bare' : ''} ds-row-new`;
            return { key: teller && !bare ? `${cls}|${teller}` : cls, text: b.html, html: `<div class="${cls}"><div class="ds-row-main">${bare ? '' : headHtml(teller || NARRATOR)}<div class="ds-row-text ds-txt${rich ? ' ds-rich' : ''}">${b.html}</div>${b.kind === 'narration' && !bare ? VOICE_FROM : ''}</div></div>`, kind: b.kind === 'code' || rich ? b.kind : 'narration' };
        }
        const look = cast.lookOf(b);
        const known = !!look.name;
        const who = `${speakerKey(b.name, b.color)}|${look.picture}`;
        const again = who === before;    // the same speaker carrying on with the same face: no second picture and name
        before = who;
        const style = known || b.color ? `--ds-char:${look.color}${look.fill ? `;--ds-fill:${look.fill};--ds-ink:${look.ink}` : ''}` : '';    // nobody's colour for a speaker with neither name nor colour
        const cls = `ds-row ds-say${known ? '' : ' ds-say-unknown'}${look.fill ? ' ds-say-filled' : ''} ${again ? 'ds-row-again' : 'ds-row-new'}`;
        const lead = again ? '' : `${known ? pictureHtml(look) : ''}${headHtml(known ? look.name : UNKNOWN, 'Speaking')}`;
        return {
            key: `${cls}|${style}|${lead}`,
            text: b.html,
            html: `<div class="${cls}" data-say="${esc(known ? look.name : b.name || '')}"${style ? ` style="${esc(style)}"` : ''}>${again ? '<span class="ds-row-indent" aria-hidden="true"></span>' : ''}<div class="ds-row-main">${lead}<div class="ds-row-text ds-txt">${b.html}</div>${VOICE_FROM}</div></div>`,
            kind: 'speech',
            name: b.name,
            color: b.color,
        };
    });
}

/** How the player's own row looks: one player is drawn as themselves, several under their joined names in the first one's colours. */
export function ownLook(m, cast) {
    const players = cast.players || [];
    const who = cast.find(m.name) || (players.length === 1 ? players[0] : null);
    if (who) return cast.lookOf({ name: who.name });
    const base = cast.lookOf({ name: players.length ? players[0].name : (m.name || 'You') });
    const name = m.name || base.name;
    return { ...base, name, picture: '', initial: name.charAt(0).toUpperCase() };
}

export function thoughtsHtml(text) {
    return `<details class="ds-thoughts"><summary>Thoughts</summary><div class="ds-thoughts-text">${esc(text)}</div></details>`;
}

/**
 * A message's buttons.
 * @param {object} s
 * @param {number} s.i           its place in the chat
 * @param {'own'|'note'|'reply'} s.kind
 * @param {boolean} s.last       the newest message
 * @param {boolean} s.open       Edit and Delete were asked for (they stay folded away behind ⋯)
 * @param {boolean} s.confirming a delete is waiting for its answer
 * @param {number} [s.below]     how many messages stand under this one: a delete takes them too, and its question says how many
 * @param {boolean} s.canSwipe
 * @param {{ at: number, of: number } | null} s.versions  which version of the reply is showing
 * @param {boolean} [s.locked]   the chapter is finished and only read: a message has no buttons of the chapter's own
 * @param {string} [s.tools]     the buttons the tools of the chapter view put on this message (src/chapterView.js), already as markup
 * @param {string} [s.more]      the buttons the tools put behind this message's ⋯, after Edit and Delete, already as markup
 * @param {boolean} [s.again]    the newest message is the player's and nothing answers it: it offers "Send again" (src/replyFailScreens.js)
 */
export function footHtml({ i, kind, last = false, open = false, confirming = false, below = 0, canSwipe = false, versions = null, locked = false, tools = '', more: toolMore = '', again = false }) {
    if (locked) return tools;
    const at = `data-i="${Number(i)}"`;
    if (confirming) {
        // Deleting a message takes everything under it too (Dazia, 25 Dec 2026: "when you delete a message it should delete everything under it").
        const under = Math.max(0, Number(below) || 0);
        const ask = under === 0 ? 'Delete this message?' : under === 1 ? 'Delete this message and the 1 below it?' : `Delete this message and the ${under} below it?`;
        return `<span class="ds-confirm">${ask}</span>
            <button type="button" class="ds-btn ds-btn-danger" data-action="chapter-delete-yes" ${at}>Delete</button>
            <button type="button" class="ds-btn" data-action="chapter-delete-no">Keep</button>`;
    }
    const more = `${tools}<button type="button" class="ds-tool ds-tool-more" data-action="chapter-tools" ${at} aria-expanded="${open ? 'true' : 'false'}" aria-label="Edit or delete this message" title="Edit or delete this message">⋯</button>${open
        ? `<button type="button" class="ds-tool" data-action="chapter-edit" ${at}>Edit</button><button type="button" class="ds-tool" data-action="chapter-delete-ask" ${at} title="${last ? 'Delete this message' : 'Delete this message and every message under it'}">Delete</button>${toolMore}` : ''}`;
    if (!last || kind !== 'reply') return `${last && kind === 'own' && again ? AGAIN_BUTTON : ''}${more}`;
    const count = versions && versions.of > 0 ? `<span class="ds-versions" aria-label="Version ${versions.at} of ${versions.of}">${versions.at}/${versions.of}</span>` : '';
    // The first message, while nothing has been played on, goes round its versions (a card's greetings, a story's intros) instead of asking for a new one.
    const next = Number(i) === 0 ? 'Next version. After the last one, back to the first.' : 'Next version. After the last one, a new reply is written.';
    const swipes = canSwipe
        ? `<span class="ds-swipes"><button type="button" class="ds-tool" data-action="chapter-swipe" data-way="left" aria-label="Earlier version" title="Earlier version">‹</button>${count}<button type="button" class="ds-tool" data-action="chapter-swipe" data-way="right" aria-label="Next version" title="${next}">›</button></span>`
        : '';
    return `${swipes}<button type="button" class="ds-tool" data-action="chapter-regenerate" title="Throw this reply away and ask again">Regenerate</button><button type="button" class="ds-tool" data-action="chapter-continue" title="Ask the narrator to carry on from here">Continue</button>${more}`;
}

/** Which version of a reply is showing, or null when it has only ever had one and can't have more. */
export function versionsOf(m) {
    if (!Array.isArray(m.swipes) || !m.swipes.length) return { at: 1, of: 1 };
    const id = Number.isInteger(m.swipe_id) ? m.swipe_id : 0;
    return { at: Math.min(id, m.swipes.length - 1) + 1, of: m.swipes.length };
}

/**
 * A whole message, as it first goes on the page.
 * @param {object} [state]  as for footHtml, plus `streaming`; `parts` when the caller has read the message already
 */
export function messageHtml(m, i, cast, { streaming = false, last = false, open = false, confirming = false, below = 0, canSwipe = false, locked = false, parts = null, teller = '', tools = '', more = '', again = false, before = '', after = '' } = {}) {
    const kind = kindOf(m);
    const body = (parts || partsOf(m, cast, { streaming, teller })).map(p => p.html).join('');
    const foot = `<div class="ds-msg-foot">${footHtml({ i, kind, last, open, confirming, below, canSwipe, locked, versions: versionsOf(m), tools, more, again })}</div>`;
    const at = `data-i="${Number(i)}"`;
    if (kind === 'own') {
        const look = ownLook(m, cast);
        return `<article class="ds-msg ds-msg-own" ${at}><div class="ds-row ds-own ds-row-new" style="${esc(`--ds-char:${look.color}`)}"><div class="ds-row-main">${pictureHtml(look)}${headHtml(look.name, 'You')}<div class="ds-row-text ds-msg-body">${body}</div></div></div>${foot}</article>`;
    }
    const thoughts = thoughtsOf(m);
    const note = kind === 'note' && !toolCalls(m) ? '<span class="ds-note-tag">Not sent to the AI</span>' : '';    // a tool's calls (a dice roll) are sent, as the call and its answer
    // DES's own extras for a message (a roll's box before it, the scene header after it): what the tools' extrasHtml answer, kept up to date by chapterView.js
    return `<article class="ds-msg ds-msg-${kind}" ${at}>${thoughts ? thoughtsHtml(thoughts) : ''}${note}<div class="ds-msg-before">${before}</div><div class="ds-msg-body">${body}</div><div class="ds-msg-after">${after}</div>${foot}</article>`;
}

/** A message being edited: its text as written, in a box. */
export function editHtml(m, i, { error = '' } = {}) {
    return `<article class="ds-msg ds-msg-editing" data-i="${Number(i)}"><form class="ds-ch-editform" data-action="chapter-edit-save" data-i="${Number(i)}">
        ${error ? `<p class="ds-error" role="alert">${esc(error)}</p>` : ''}
        <textarea class="ds-input ds-ch-editbox" name="text" rows="6" aria-label="Message text">${esc(m.mes)}</textarea>
        <div class="ds-actions"><button type="submit" class="ds-btn ds-btn-main">Save</button><button type="button" class="ds-btn" data-action="chapter-edit-cancel">Cancel</button></div>
    </form></article>`;
}

/** What the player just sent, shown at once while SillyTavern takes it in. */
export function sendingHtml(text, name, cast) {
    return messageHtml({ is_user: true, name, mes: text }, -1, cast).replace('class="ds-msg ds-msg-own', 'class="ds-msg ds-msg-own ds-msg-sending');
}

const LOOK_CHOICES = [
    ['rows', 'Rows', 'Each line sits in a row with the speaker\'s colour down its left edge.'],
    ['cards', 'Cards', 'Each line sits in a card of its own.'],
];

const choicesHtml = (name, action, choices, chosen) => choices.map(([value, label, about]) => `<label class="ds-check ds-opening"><input type="radio" name="${name}" value="${value}" data-action="${action}"${chosen === value ? ' checked' : ''}>
        <span><strong>${label}</strong><span class="ds-item-meta">${esc(about)}</span></span></label>`).join('');

/** The choice of rows or cards as radio buttons. */
export const lookChoicesHtml = (action, chosen) => choicesHtml('look', action, LOOK_CHOICES, normalizeLook(chosen));

/** The chat's options: how Doom Scroll looks, and the way back to SillyTavern's own chat screen. */
export function optionsHtml(look = LOOKS[0]) {
    return `<fieldset class="ds-fieldset"><legend>How Doom Scroll looks</legend><div class="ds-checks ds-openings">${choicesHtml('look', 'chapter-look', LOOK_CHOICES, normalizeLook(look))}</div></fieldset>
        <div class="ds-ch-more"><button type="button" class="ds-btn" data-action="chapter-own-screen">Show SillyTavern's own chat</button><span class="ds-item-meta">Puts SillyTavern's chat screen back until the page is reloaded or Doom Scroll is opened again from the Doom button.</span></div>`;
}

/**
 * The one drawer the tools share (src/systems/doomScroll/chapterView.js opens it for a tool and
 * closes it): beside the chat on a wide screen, over it on a narrow one, the
 * whole screen on a phone. A tool draws into its body; the title and the
 * close button are the same for all of them.
 */
const DRAWER = `<aside class="ds-ch-drawer" tabindex="-1" hidden>
                <header class="ds-ch-drawer-head">
                    <h2 class="ds-ch-drawer-title"></h2>
                    <button type="button" class="ds-ch-drawer-close" data-action="chapter-drawer-close" aria-label="Close this panel" title="Close">✕</button>
                </header>
                <div class="ds-ch-drawer-body"></div>
            </aside>`;

/**
 * The frame the messages sit in.
 * @param {{ name: string, file: string, players: object[] }} open  SillyTavern's open chat (src/systems/doomScroll/index.js `openChat`)
 * @param {object} [opt]
 * @param {string} [opt.draft]  what was in the message box last time
 * @param {string} [opt.look]   'rows' or 'cards'
 * @param {string} [opt.tools]  the header buttons of the tools that live in this view, already as markup
 */
export function chapterFrame(open, { draft = '', look = LOOKS[0], tools = '' } = {}) {
    const names = (open.players || []).map(p => p.name).filter(Boolean);
    const as = names.length === 1 ? names[0] : '';
    // No bar over the chat (Dazia, 23 Dec 2026: "This whole menu can go, why is the top panel even there? Remove it."):
    // rows or cards is chosen in DES's settings beside Bubble Style, and SillyTavern's own chat is in the Doom button's menu.
    void tools;
    return `<div class="ds-chapter ds-look-${normalizeLook(look)}">
        <div class="ds-ch-main">
            <div class="ds-ch-scroll" tabindex="-1">
                <div class="ds-ch-list" role="log" aria-label="The chat so far, as Doom Scroll" aria-live="off">
                    <button type="button" class="ds-add ds-ch-earlier" data-action="chapter-earlier" hidden>Show earlier messages</button>
                    <p class="ds-empty ds-ch-none" hidden>Nothing has been written yet. Send the first message, or send an empty one to ask for a reply.</p>
                    <div class="ds-ch-messages"></div>
                    <div class="ds-ch-failed"></div>
                    <div class="ds-ch-sending"></div>
                    <div class="ds-ch-waiting" hidden>${TYPING}</div>
                </div>
            </div>
            <button type="button" class="ds-btn ds-ch-latest" data-action="chapter-latest" aria-label="Latest" title="Latest" hidden>↓</button>
            ${DRAWER}
        </div>
        <p class="ds-error ds-ch-error" role="alert" hidden></p>
        <form class="ds-ch-compose" data-action="chapter-send">
            <textarea class="ds-input ds-ch-box" name="text" rows="1" maxlength="20000" autocomplete="off" aria-label="Your message" placeholder="${esc(as ? `Write as ${as}` : 'Write your message')}">${esc(draft)}</textarea>
            <button type="submit" class="ds-btn ds-btn-main ds-ch-send">Send</button>
            <button type="button" class="ds-btn ds-btn-danger ds-ch-stop" data-action="chapter-stop" hidden>Stop</button>
        </form>
    </div>`;
}
