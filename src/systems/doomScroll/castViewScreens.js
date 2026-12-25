/**
 * Cast View's markup: the scene (time, weather, place) and the people in
 * it as portrait cards, the sheet that opens over them (the scene and
 * what its tracker keeps, one character's details, or bringing someone
 * in), and the button for the chapter's header. Pure: data in, HTML out.
 * src/castView.js puts it on the page and keeps it in step with the chat;
 * cast-view.css draws it as a column beside the chat on a wide screen and
 * as a row of faces above the message box on a narrow one. On a narrow
 * screen a swipe from the left brings the same panel in as a page of its
 * own, the whole screen (src/sidePages.js slides it): there each card is
 * large and says what the tracker last said of its character.
 *
 *     <aside class="ds-cv">
 *         <div class="ds-cv-head">…title, how many are here, the + button, and ✕ for the whole-screen page…</div>
 *         <div class="ds-cv-scroll">
 *             <button class="ds-cv-scene">…the scene's facts…</button>
 *             <div class="ds-cv-cards ds-cv-here">…a card for each one here…</div>
 *             <button class="ds-cv-plus">+</button>                    (the row's own +, narrow screens)
 *             <button class="ds-cv-was-toggle">Earlier in this chapter</button>
 *             <div class="ds-cv-cards ds-cv-was">…smaller cards…</div>
 *         </div>
 *         <div class="ds-cv-sheet">…</div>
 *     </aside>
 *
 * A card's colour arrives as --ds-char, as a line's does in Cast Chat.
 */

import { esc } from './html.js';
import { colorOf, spareColor } from './cast.js';

// In DES the scene and each character's details come from DES's own tracker (src/systems/doomScroll/castKeeper.js
// turns them into rows of { id, label, value }), so the scene tracker's own fields and tick boxes stay in DWE.
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const rowsOf = (rows) => (Array.isArray(rows) ? rows.filter(r => r && r.label && String(r.value ?? '').trim()) : []);

/** How much of a description a sheet shows before "Open in the Workshop" is the way to the rest. */
export const ABOUT_SHOWN = 700;
/** How many characters the "Bring someone in" list shows at once. */
export const FIND_SHOWN = 30;

/** Two heads, drawn for this project on a 24 by 24 grid (see src/icons.js for why none comes from a set). */
const PEOPLE = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.5" r="3.4"/><path d="M2.8 19.5c.5-3.6 3-5.6 6.2-5.6s5.7 2 6.2 5.6"/><path d="M15.6 5.4a3.3 3.3 0 0 1 0 6.3"/><path d="M17.8 14.3c2 .7 3.2 2.5 3.5 5.2"/></svg>';

/** The button in the chapter's header that shows and hides Cast View. */
export function toggleHtml(open, count = 0) {
    return `<button type="button" class="ds-ch-tool ds-cv-toggle" data-action="cast-toggle" aria-expanded="${open ? 'true' : 'false'}" aria-label="Cast View: who is in the scene" title="${open ? 'Hide Cast View' : 'Show Cast View'}">${PEOPLE}<span class="ds-ch-tool-count ds-cv-badge"${count ? '' : ' hidden'}>${Number(count)}</span></button>`;
}

/** How an entry looks: its colour, its picture for the mood it is in, the letter that stands in for a missing picture. */
export function lookOfEntry(e) {
    const c = e.character;
    const file = c ? ((typeof c.pictureOf === 'function' ? c.pictureOf(e.mood) : '') || c.portrait || '') : '';    // DES's portrait, for the mood when it has one
    const name = e.name || 'Unnamed';
    return { name, color: c ? colorOf(c) : spareColor(name), picture: String(file || ''), initial: name.charAt(0).toUpperCase() || '?' };
}

/** The word on a card: what its character is doing in the scene just now. '' for someone who is simply there. */
export function tagOf(e) {
    if (e.player) return 'You';
    if (e.arriving) return 'Arriving';
    if (e.speaking) return 'Speaking';
    return '';
}

const picHtml = (look, cls = '') => `<span class="ds-cv-pic${cls}">${look.picture
    ? `<img src="${esc(look.picture)}" alt="" decoding="async" draggable="false">`
    : `<span class="ds-cv-letter" aria-hidden="true">${esc(look.initial)}</span>`}</span>`;

/**
 * What the scene tracker last said of one character, as the lines a large
 * card carries on the whole-screen page: their mood, what they are doing,
 * what they wear, what they think, and anything else that is tracked.
 * '' when it has said nothing of them.
 * @param {object} e           the entry
 * @param {object[]} person    the fields asked for about each character (src/sceneTracker.js)
 */
export function toldHtml(e) {
    return rowsOf(e.told).map(r => ({ field: r, value: r.value })).map(({ field, value }) => `<span class="ds-cv-told-row${field.id === 'thinks' ? ' ds-cv-thinks' : ''}"><span class="ds-cv-told-label">${esc(field.label)}</span><span class="ds-cv-told-value">${esc(value)}</span></span>`).join('');
}

/**
 * The thin bars a card's face carries: the first few vitals (as many as
 * Settings → Stats asks for), each in its own colour, with every vital
 * named when the card is pointed at. '' when there are none to show.
 * @param {object} e  the entry
 */
export function vitalsStripHtml(e) {
    const v = e.vitals;
    if (!v || !v.bars || !v.rows.length) return '';
    const title = v.rows.map(r => `${r.name} ${r.value}%`).join(' · ');
    return `<span class="ds-cv-vitals-in" title="${esc(title)}">${v.rows.slice(0, v.bars).map(r => `<i class="ds-cv-vital${r.low ? ' ds-cv-vital-low' : ''}" style="${esc(`--v:${r.value}%;--c:${r.color}`)}"></i>`).join('')}</span>`;
}

/**
 * A character's vitals on their sheet: a row each, with the bar and the
 * number. The number is a button (`cast-vital`) that becomes a box to type
 * a new value in, where `edit` allows it.
 */
export function vitalsSheetHtml(e, { edit = false } = {}) {
    const v = e.vitals;
    if (!v || !v.rows.length) return '';
    const rows = v.rows.map(r => `<div class="ds-cv-vital-row${r.low ? ' ds-cv-vital-low' : ''}">
            <span class="ds-cv-vital-icon" aria-hidden="true">${esc(r.icon)}</span>
            <span class="ds-cv-vital-name">${esc(r.name)}</span>
            <span class="ds-cv-vital-track"><i style="${esc(`--v:${r.value}%;--c:${r.color}`)}"></i></span>
            ${edit
        ? `<button type="button" class="ds-cv-vital-val" data-action="cast-vital" data-key="${esc(e.key)}" data-vital="${esc(r.name)}" title="Change ${esc(r.name)}" aria-label="${esc(`${r.name} ${r.value}%. Change it`)}">${r.value}%</button>`
        : `<span class="ds-cv-vital-val">${r.value}%</span>`}
        </div>`).join('');
    return `<div class="ds-cv-vitals-sheet" role="group" aria-label="Vitals"><h4>Vitals</h4>${rows}</div>`;
}

/**
 * One card, with what the page needs to keep it up to date without
 * drawing it again: `sig` is everything that makes it this card (change
 * it and the card is made anew); the picture, the word on it, its state
 * and what the tracker said (`told`) can change in place.
 * @param {object} e
 * @param {object} [o]
 * @param {object[]|null} [o.told]  the fields about each character, to have the card say what the tracker said of this one.
 *                                  Only the whole-screen page shows it, so it is left out everywhere else
 * @returns {{ key: string, sig: string, html: string, picture: string, tag: string, name: string, speaking: boolean, arriving: boolean, told: string }}
 */
export function cardOf(e, { told = null } = {}) {
    const look = lookOfEntry(e);
    const tag = tagOf(e);
    const cls = `ds-cv-card${e.player ? ' ds-cv-you' : ''}${e.character ? '' : ' ds-cv-stranger'}`;
    const sig = `${cls}|${look.name}|${look.color}|${look.picture ? 'p' : look.initial}`;
    const state = `${e.speaking ? ' ds-cv-speaking' : ''}${e.arriving ? ' ds-cv-arriving' : ''}`;
    const says = told ? toldHtml(e, told) : '';
    const bars = vitalsStripHtml(e);
    const html = `<button type="button" class="${cls}${state}" role="listitem" data-action="cast-card" data-key="${esc(e.key)}" style="${esc(`--ds-char:${look.color}`)}" aria-label="${esc(`${look.name}${tag ? `, ${tag.toLowerCase()}` : ''}`)}" title="${esc(look.name)}">${picHtml(look)}<span class="ds-cv-tag"${tag ? '' : ' hidden'}>${esc(tag)}</span><span class="ds-cv-name">${esc(look.name)}</span><span class="ds-cv-vitals">${bars}</span><span class="ds-cv-told">${says}</span></button>`;
    return { key: e.key, sig, html, picture: look.picture, tag, name: look.name, speaking: !!e.speaking, arriving: !!e.arriving, told: says, vitals: bars };
}

/** "3 here", counting everyone in the scene; a finished chapter counts everyone it had. */
export const countText = (list, reading = false) => (reading ? plural(list.here.length, 'character') : `${list.here.length} here`);

/** The words on the button that unfolds those who were here earlier. */
export const wasText = (n) => `Earlier in this chapter · ${n}`;

// ─── The scene ─────────────────────────────────────────────────────────────

/** How many of the scene's facts the panel itself shows; the sheet has them all. */
export const FACTS_SHOWN = 6;

/**
 * What stands inside the scene's button: its facts, in the order they are
 * asked for, or a word saying there are none yet.
 * @param {Record<string, string>} scene   what the scene blocks have said (src/castHere.js)
 * @param {{ scene: object[] }} fields     what is asked for (src/sceneTracker.js)
 * @param {object} [o]
 * @param {string} [o.from]  'tracker' or 'chat'
 */
export function sceneHtml(scene, fields, { from = 'tracker', reading = false } = {}) {
    const shown = rowsOf(scene).map(r => ({ field: r, value: r.value }));
    if (!shown.length) {
        const why = reading ? 'Nothing was tracked' : from === 'chat' ? 'Tracker off' : 'Filled in by the next reply';
        return `<span class="ds-cv-scene-word">Scene</span><span class="ds-cv-scene-none">${why}</span>`;
    }
    return shown.slice(0, FACTS_SHOWN).map(({ field, value }) => `<span class="ds-cv-fact"><span class="ds-cv-fact-label">${esc(field.label)}</span><span class="ds-cv-fact-value">${esc(value)}</span></span>`).join('')
        + (shown.length > FACTS_SHOWN ? `<span class="ds-cv-scene-more">and ${shown.length - FACTS_SHOWN} more</span>` : '');
}

/** What a screen reader hears for the scene's button. */
export function sceneLabel(scene, fields) {
    const shown = rowsOf(scene).map(r => ({ field: r, value: r.value }));
    return shown.length ? `The scene: ${shown.map(({ field, value }) => `${field.label} ${value}`).join(', ')}` : 'The scene and its tracker';
}

/**
 * The panel as it first goes on the page: empty, filled by src/castView.js.
 * @param {object} [o]
 * @param {boolean} [o.reading]  a finished chapter, only read: nobody can be brought in or hidden
 */
export function panelHtml({ reading = false } = {}) {
    const add = (cls, label) => (reading ? '' : `<button type="button" class="${cls}" data-action="cast-manage" aria-expanded="false" aria-label="Bring someone in" title="Bring someone in, and who was here earlier">${label}</button>`);
    return `<aside class="ds-cv${reading ? ' ds-cv-reading' : ''}" aria-label="Cast View">
        <div class="ds-cv-head">
            <h2 class="ds-cv-title">${reading ? 'In this chapter' : 'Cast View'}</h2>
            <span class="ds-cv-count"></span>
            ${add('ds-cv-add', '<span aria-hidden="true">+</span> Bring in')}
            <button type="button" class="ds-cv-full-x" data-action="cast-full-close" aria-label="Close Cast View" title="Back to the chat">✕</button>
        </div>
        <div class="ds-cv-scroll">
            <button type="button" class="ds-cv-scene" data-action="cast-scene" aria-expanded="false" title="The scene, and what its tracker keeps"></button>
            <div class="ds-cv-cards ds-cv-here" role="list" aria-label="${reading ? 'Who was in this chapter' : 'In the scene now'}"></div>
            ${add('ds-cv-plus', '<span aria-hidden="true">+</span>')}
            <button type="button" class="ds-cv-was-toggle" data-action="cast-earlier" aria-expanded="false" hidden></button>
            <div class="ds-cv-cards ds-cv-was" role="list" aria-label="Here earlier in this chapter" hidden></div>
        </div>
        <div class="ds-cv-sheet" hidden></div>
    </aside>`;
}

// ─── The sheet ─────────────────────────────────────────────────────────────

const closeBtn = '<button type="button" class="ds-cv-x" data-action="cast-sheet-close" aria-label="Close" title="Close">✕</button>';
const errorHtml = (error) => (error ? `<p class="ds-error" role="alert">${esc(error)}</p>` : '');

/** The start of a long text, cut at the end of a sentence or a word. */
export function startOf(text, max = ABOUT_SHOWN) {
    const t = String(text ?? '').trim();
    if (t.length <= max) return t;
    const cut = t.slice(0, max);
    const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    const at = stop > max * 0.5 ? stop + 1 : cut.lastIndexOf(' ');
    return `${cut.slice(0, at > 0 ? at : max).trim()} …`;
}

const paragraphs = (text) => esc(text).split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');

/**
 * One character's sheet: who they are, from the Workshop, and what can be done.
 * @param {object} e  the entry
 * @param {object} o
 * @param {'here'|'was'|'hidden'} o.where  which list the entry is on
 * @param {object|null} o.library
 * @param {boolean} [o.reading]
 * @param {string} [o.error]
 * @param {boolean} [o.busy]   something asked for is still being saved
 */
export function detailHtml(e, { where = 'here', library = null, fields = null, reading = false, error = '', busy = false } = {}) {
    const look = lookOfEntry(e);
    const c = e.character;
    const mood = String(e.mood || '');
    const told = rowsOf(e.told).map(r => ({ field: r, value: r.value }));
    const meta = [
        e.player ? 'You play them' : c ? (c.kind === 'player' ? 'Player character' : 'NPC') : 'Not in the Workshop yet',
        c && c.pronouns ? c.pronouns : '',
        where === 'here' && e.arriving ? 'Arriving' : where === 'was' ? 'Was here earlier' : where === 'hidden' ? 'Hidden' : '',
        mood && where === 'here' && !told.some(t => t.field.id === 'mood') ? `Mood: ${mood.replace(/_/g, ' ')}` : '',
    ].filter(Boolean);
    // what the scene tracker last said of them
    const now = told.length
        ? `<dl class="ds-cv-now" aria-label="${where === 'here' && !reading ? 'Right now' : 'When last seen'}">${told.map(({ field, value }) => `<div class="ds-cv-now-row${field.id === 'thinks' ? ' ds-cv-thinks' : ''}"><dt>${esc(field.label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : '';
    const vitals = vitalsSheetHtml(e, { edit: !reading && where === 'here' });
    const about = c
        ? `${vitals}${now}${c.description ? `<div class="ds-cv-about">${paragraphs(startOf(c.description))}</div>` : (now || vitals ? '' : '<p class="ds-cv-none">The tracker has said nothing about them yet.</p>')}
           ${c.appearance ? `<div class="ds-cv-about ds-cv-looks"><h4>Looks</h4>${paragraphs(startOf(c.appearance, 300))}</div>` : ''}
`
        : `${vitals}${now}<p class="ds-cv-none">The narrator brought ${esc(look.name)} into the story.</p>`;
    const off = busy ? ' disabled' : '';
    const buttons = [];
    if (!e.player) buttons.push(`<button type="button" class="ds-btn" data-action="cast-workshop" data-key="${esc(e.key)}">Open in the Workshop</button>`);
    if (!reading) {
        if (c && !e.player && where === 'was') buttons.push(`<button type="button" class="ds-btn ds-btn-main" data-action="cast-bring" data-id="${esc(c.id)}"${off}>Bring in</button>`);
        if (where === 'hidden') buttons.push(`<button type="button" class="ds-btn ds-btn-main" data-action="cast-show" data-key="${esc(e.key)}"${off}>Show again</button>`);
        else if (!e.player) buttons.push(`<button type="button" class="ds-btn" data-action="cast-hide" data-key="${esc(e.key)}"${off} title="Takes them off Cast View in this chapter until you show them again. The story itself is not changed.">Hide</button>`);
    }
    return `<div class="ds-cv-sheet-in ds-cv-detail" role="dialog" aria-label="${esc(look.name)}" style="${esc(`--ds-char:${look.color}`)}">
        <div class="ds-cv-sheet-head">
            ${picHtml(look, ' ds-cv-pic-big')}
            <div class="ds-cv-who"><h3 class="ds-cv-sheet-name">${esc(look.name)}</h3><p class="ds-cv-meta">${meta.map(esc).join(' · ')}</p></div>
            ${closeBtn}
        </div>
        ${errorHtml(error)}
        <div class="ds-cv-sheet-body">${about}</div>
        ${buttons.length ? `<div class="ds-cv-sheet-foot">${buttons.join('')}</div>` : ''}
    </div>`;
}

const rowHtml = (e, action, attr, note = '') => {
    const look = lookOfEntry(e);
    return `<button type="button" class="ds-cv-row" data-action="${action}" ${attr} style="${esc(`--ds-char:${look.color}`)}">${picHtml(look, ' ds-cv-pic-small')}<span class="ds-cv-row-name">${esc(look.name)}</span>${note ? `<span class="ds-cv-row-note">${esc(note)}</span>` : ''}</button>`;
};

/**
 * The Workshop characters that can be brought in: everyone who is not
 * here and not played in this chapter, those who were here earlier first,
 * then by name; only those matching what was typed.
 * @returns {{ shown: object[], total: number, was: Map<string, number> }}  `was`: who was here earlier, by id
 */
export function findable(library, list, query = '', max = FIND_SHOWN) {
    const here = new Set(list.here.map(e => e.key));
    const was = new Map(list.earlier.map((e, i) => [e.key, i]));
    const q = String(query ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const all = ((library && library.characters) || [])
        .filter(c => !here.has(c.id) && c.name)
        .filter(c => !q || [c.name, ...(c.aliases || [])].some(n => n.toLowerCase().includes(q)))
        .sort((a, b) => (was.has(a.id) ? was.get(a.id) : Infinity) - (was.has(b.id) ? was.get(b.id) : Infinity) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { shown: all.slice(0, max), total: all.length, was };
}

/**
 * What changes in the "Bring someone in" sheet as its box is typed in:
 * the characters found, and under them who was here earlier and who is
 * hidden.
 */
export function manageBodyHtml(list, { library = null, query = '', busy = false } = {}) {
    const found = findable(library, list, query);
    const asEntry = (c) => ({ key: c.id, id: c.id, name: c.name, character: c, mood: '' });
    const results = found.shown.length
        ? found.shown.map(c => rowHtml(asEntry(c), 'cast-bring', `data-id="${esc(c.id)}"${busy ? ' disabled' : ''}`, found.was.has(c.id) ? 'Was here' : c.kind === 'player' ? 'Player character' : '')).join('')
        : `<p class="ds-cv-none">${String(query).trim() ? 'Nobody in the Workshop has that name.' : ((library && library.characters) || []).length ? 'Everyone in the Workshop is already here.' : 'The Workshop has no characters yet. Make one under Characters.'}</p>`;
    const more = found.total > found.shown.length ? `<p class="ds-cv-none">Showing ${found.shown.length} of ${found.total}. Type a name to find the rest.</p>` : '';
    const strangers = list.earlier.filter(e => !e.character);
    const others = strangers.length
        ? `<h4 class="ds-cv-sub">Here earlier, not in the Workshop</h4><div class="ds-cv-rows">${strangers.map(e => rowHtml(e, 'cast-card', `data-key="${esc(e.key)}"`)).join('')}</div>` : '';
    const gone = list.hidden.length
        ? `<h4 class="ds-cv-sub">Hidden from Cast View</h4><div class="ds-cv-rows">${list.hidden.map(e => rowHtml(e, 'cast-show', `data-key="${esc(e.key)}"${busy ? ' disabled' : ''}`, 'Show again')).join('')}</div>` : '';
    return `<div class="ds-cv-rows ds-cv-found">${results}</div>${more}${others}${gone}`;
}

/** The "Bring someone in" sheet. Its box is drawn once; what is under it is manageBodyHtml, swapped as the box is typed in. */
export function manageHtml(list, { library = null, query = '', error = '', busy = false } = {}) {
    return `<div class="ds-cv-sheet-in ds-cv-manage" role="dialog" aria-label="Bring someone in">
        <div class="ds-cv-sheet-head"><div class="ds-cv-who"><h3 class="ds-cv-sheet-name">Bring someone in</h3><p class="ds-cv-meta">They join the scene, and the narrator is told they have arrived.</p></div>${closeBtn}</div>
        <input type="search" class="ds-input ds-cv-find" name="cast-find" value="${esc(query)}" autocomplete="off" spellcheck="false" enterkeyhint="search" aria-label="Find a character in the Workshop" placeholder="Find a character in the Workshop">
        <div class="ds-cv-error">${errorHtml(error)}</div>
        <div class="ds-cv-sheet-body ds-cv-manage-body">${manageBodyHtml(list, { library, query, busy })}</div>
    </div>`;
}

// ─── The scene's sheet ─────────────────────────────────────────────────────

/** The scene's facts in full, for the top of its sheet. */
export function sceneFactsHtml(scene, fields, { from = 'tracker', reading = false } = {}) {
    const shown = rowsOf(scene).map(r => ({ field: r, value: r.value }));
    // `ds-cv-facts-few`: a wide screen's panel already shows them all, just above the sheet, so there they are not said twice
    if (shown.length) return `<dl class="ds-cv-now ds-cv-facts${shown.length <= FACTS_SHOWN ? ' ds-cv-facts-few' : ''}">${shown.map(({ field, value }) => `<div class="ds-cv-now-row"><dt>${esc(field.label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
    if (reading) return '<p class="ds-cv-none">Nothing was tracked.</p>';
    if (from === 'chat') return '<p class="ds-cv-none">DES\'s tracker is off, so nothing is kept about the scene.</p>';
    return '<p class="ds-cv-none">Nothing yet. The next reply fills this in.</p>';
}

/** In DES, what the tracker keeps is chosen in DES's own tracker editor: the sheet only leads there. */
export function sceneSetupHtml() {
    return `<p class="ds-item-meta ds-cv-keeps-note">What the scene and each character's card show comes from DES's tracker. Choose what it keeps in the tracker editor.</p>
        <div class="ds-actions"><button type="button" class="ds-btn" data-action="cast-tracker-setup">Edit what the tracker keeps</button></div>`;
}

/**
 * The scene's sheet: its facts, and what the tracker keeps. The facts and
 * the choices are two parts (`ds-cv-scene-facts`, `ds-cv-scene-setup`),
 * each swapped on its own by src/castView.js.
 */
export function sceneSheetHtml(scene, fields, { from = 'tracker', reading = false, error = '', busy = false } = {}) {
    return `<div class="ds-cv-sheet-in ds-cv-scene-sheet" role="dialog" aria-label="The scene">
        <div class="ds-cv-sheet-head"><div class="ds-cv-who"><h3 class="ds-cv-sheet-name">The scene</h3><p class="ds-cv-meta">${reading ? 'As the last reply of the chapter left it.' : 'As the narrator last reported it.'}</p></div>${closeBtn}</div>
        <div class="ds-cv-error">${errorHtml(error)}</div>
        <div class="ds-cv-sheet-body">
            <div class="ds-cv-scene-facts">${sceneFactsHtml(scene, fields, { from, reading })}</div>
            ${reading ? '' : `<div class="ds-cv-scene-setup">${sceneSetupHtml(fields, { from, busy })}</div>`}
        </div>
    </div>`;
}
