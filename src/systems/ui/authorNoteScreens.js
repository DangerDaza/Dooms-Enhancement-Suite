/*
 * Doom's Enhancement Suite for SillyTavern — saved Author's Notes: the markup
 * Copyright (C) 2026 Jordan (DangerDaza)
 *
 * This file is part of Doom's Enhancement Suite and is licensed under the
 * GNU Affero General Public License v3.0 or later. If you redistribute this
 * file or a modified version of it, you must keep this notice intact, state
 * your changes, and release your version under the same license.
 *
 * See the LICENSE file in the project root for the full terms and for
 * additional copyright notices.
 *
 * https://github.com/DangerDaza/Dooms-Enhancement-Suite
 */

/**
 * Saved Author's Notes on the page, as markup: the chat's own Author's
 * Note, then the presets to put in or take out, edit, put in order and
 * delete. Pure: data in, markup out. The window and Doom Scroll's side
 * panel draw the same thing (src/systems/ui/authorNote.js).
 *
 * From Dooms World Engine's src/authorNoteScreens.js (docs/from-dwe.md),
 * with DES's own class names, and the order buttons on every list (DES
 * has the one list, where DWE has a second in its Settings).
 */

import { hasPreset, MAX_NAME, MAX_TEXT, MAX_PRESETS } from '../../utils/authorNotes.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The form that makes or changes one preset. `id` is the preset's, or 'new'. */
function formHtml(id, values, error, chapters) {
    return `<form class="dooms-an-form" data-action="an-save" data-id="${esc(id)}">
        <label class="dooms-an-field"><span>Name</span><input class="dooms-an-input" name="name" maxlength="${MAX_NAME}" value="${esc(values.name)}" placeholder="Do not parrot"></label>
        <label class="dooms-an-field"><span>What it says</span><textarea class="dooms-an-input" name="text" rows="3" maxlength="${MAX_TEXT}" placeholder="Do not parrot the user."${id === 'new' ? ' autofocus' : ''}>${esc(values.text)}</textarea></label>
        ${chapters ? `<label class="dooms-an-check"><input type="checkbox" name="always"${values.always ? ' checked' : ''}> <span>Put it in every new chapter</span></label>` : ''}
        ${error ? `<p class="dooms-an-error" role="alert">${esc(error)}</p>` : ''}
        <div class="dooms-an-acts">
            <button type="submit" class="dooms-an-btn is-primary">${id === 'new' ? 'Save preset' : 'Save'}</button>
            <button type="button" class="dooms-an-btn" data-action="an-cancel">Cancel</button>
        </div>
    </form>`;
}

/** One preset's row: its name and words, whether it is in this chat's note, and its buttons. */
function rowHtml(p, { note, ui, first, last, chapters }) {
    if (ui.editing === p.id) return `<li class="dooms-an-preset is-editing">${formHtml(p.id, ui.draft || p, ui.error, chapters)}</li>`;
    const using = note !== null && hasPreset(note, p.text);
    const use = note === null ? ''
        : `<button type="button" class="dooms-an-btn${using ? ' is-primary' : ''} dooms-an-use" data-action="an-use" data-id="${esc(p.id)}" aria-pressed="${using}" title="${using ? 'Take it out of this chat’s note' : 'Put it in this chat’s note'}">${using ? '✓ In the note' : 'Use'}</button>`;
    const asking = ui.asking === p.id
        ? `<div class="dooms-an-ask" role="alert"><span>Delete “${esc(p.name)}”? Notes it is already in keep their copy.</span>
               <button type="button" class="dooms-an-btn is-danger" data-action="an-remove-yes" data-id="${esc(p.id)}">Delete</button>
               <button type="button" class="dooms-an-btn" data-action="an-remove-no">Keep it</button></div>`
        : '';
    return `<li class="dooms-an-preset${using ? ' is-on' : ''}" data-preset="${esc(p.id)}">
        <div class="dooms-an-words">
            <span class="dooms-an-name">${esc(p.name)}${p.always && chapters ? ' <span class="dooms-an-tag" title="Put in every new chapter">Always</span>' : ''}</span>
            <span class="dooms-an-text">${esc(p.text)}</span>
        </div>
        <div class="dooms-an-tools">
            ${use}
            <button type="button" class="dooms-an-btn" data-action="an-edit" data-id="${esc(p.id)}">Edit</button>
            <button type="button" class="dooms-an-btn is-small" data-action="an-up" data-id="${esc(p.id)}"${first ? ' disabled' : ''} aria-label="Move ${esc(p.name)} up" title="Move up">↑</button>
            <button type="button" class="dooms-an-btn is-small" data-action="an-down" data-id="${esc(p.id)}"${last ? ' disabled' : ''} aria-label="Move ${esc(p.name)} down" title="Move down">↓</button>
            <button type="button" class="dooms-an-btn is-small" data-action="an-remove-ask" data-id="${esc(p.id)}" aria-label="Delete ${esc(p.name)}" title="Delete">✕</button>
        </div>
        ${asking}
    </li>`;
}

/**
 * The list of presets with "+ New preset" under it. `note` is the open chat's note, or null when no chat is open;
 * `chapters` is whether there are chapters for an Always preset to go into (without them it is not offered or marked).
 */
export function presetsHtml(presets, ui, note = null, { chapters = false } = {}) {
    const rows = presets.map((p, i) => rowHtml(p, { note, ui, first: i === 0, last: i === presets.length - 1, chapters })).join('');
    const adding = ui.editing === 'new'
        ? `<div class="dooms-an-preset is-editing">${formHtml('new', ui.draft || { name: '', text: '', always: false }, ui.error, chapters)}</div>`
        : `<button type="button" class="dooms-an-add" data-action="an-new"${presets.length >= MAX_PRESETS ? ' disabled' : ''}>${presets.length >= MAX_PRESETS ? `${MAX_PRESETS} presets is the most there can be` : '+ New preset'}</button>`;
    return `${rows ? `<ul class="dooms-an-presets">${rows}</ul>` : '<p class="dooms-an-empty">No presets yet. A preset is a line you put in Author’s Notes often, saved so it is one tap away in any chat.</p>'}${adding}`;
}

/**
 * The whole thing: the chat's own Author's Note, then the presets.
 * `note` is the note's text, or null when no chat is open (then only the
 * presets are shown, to be kept in order); `where` is where SillyTavern
 * sends the note, in words ('' when it can't be told).
 */
export function noteHtml({ note, presets, ui, where = '', chapters = false }) {
    const mine = note === null
        ? `<section class="dooms-an-part"><p class="dooms-an-meta" data-an-nochat>No chat is open, so there is no note to write. Your saved notes are below; open a chat to use one.</p></section>`
        : `<section class="dooms-an-part">
            <label class="dooms-an-field dooms-an-note"><span>This chat’s Author’s Note</span>
                <textarea class="dooms-an-input" name="note" data-an-note rows="5" maxlength="${MAX_TEXT * 4}" placeholder="Nothing yet. Type here, or tap a preset below.">${esc(note)}</textarea></label>
            <p class="dooms-an-meta"><span data-an-saved role="status">Saved as you type.</span> It is SillyTavern’s own Author’s Note for this chat${where ? `, ${esc(where)}` : ''}; where it goes and how often are set in SillyTavern’s Author’s Note panel.</p>
            <div class="dooms-an-acts"><button type="button" class="dooms-an-btn" data-action="an-keep"${String(note || '').trim() ? '' : ' disabled'}>Save this note as a preset</button></div>
        </section>`;
    return `<div class="dooms-an">
        ${mine}
        <section class="dooms-an-part">
            <h3 class="dooms-an-head">Saved notes</h3>
            <p class="dooms-an-meta">${note === null ? 'They are kept for every chat.' : 'Tap Use to put one in this chat’s note, and again to take it out. They are kept for every chat.'}${chapters ? ' One marked Always starts every new chapter’s note.' : ''}</p>
            ${presetsHtml(presets, ui, note, { chapters })}
        </section>
    </div>`;
}
