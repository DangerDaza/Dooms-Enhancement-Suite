/*
 * Doom's Enhancement Suite for SillyTavern — saved Author's Notes: the window and the part that touches the page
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
 * The Author's Note window (the Doom button's menu opens it) and the same
 * thing mounted in any box (Doom Scroll's side panel on a phone): the open
 * chat's own Author's Note to edit, and the saved notes to put in or take
 * out with a tap (src/utils/authorNotes.js says what a preset is). Loaded
 * the first time either is opened.
 *
 * The note is SillyTavern's: it is `note_prompt` in the chat's metadata,
 * where SillyTavern's own Author's Note panel keeps it. SillyTavern sends
 * what its panel's box (#extension_floating_prompt) holds, not the
 * metadata, so a write puts the words in both, with an input event the way
 * its own /note command does. Nothing here writes a prompt.
 *
 * What is typed is written a moment after the last key and again when the
 * window closes, only while the chat it was typed for is still the one in
 * front, and the box is never drawn again while it has the focus.
 *
 * `makeNoteUi` came from Dooms World Engine's src/authorNoteTool.js and
 * `stNote` from `st.authorNote` in its src/sillytavern.js (docs/from-dwe.md);
 * the window around them was written for DES.
 */

import { noteHtml, presetsHtml } from './authorNoteScreens.js';
import { hasPreset, withPreset, withoutPreset, makeAuthorNotes, noteWhere, chapterNotes } from '../../utils/authorNotes.js';

const LOG = "[Dooms Tracker] [Author's Note]";
/** How long after the last key the note is written, in milliseconds. */
export const TYPE_WAIT = 500;

/**
 * The open chat's Author's Note, SillyTavern's own.
 * @param {() => object} ctx  SillyTavern.getContext
 */
export function stNote(ctx, doc = globalThis.document) {
    const meta = () => { try { const c = ctx(); return c && c.chatMetadata && typeof c.chatMetadata === 'object' ? c.chatMetadata : null; } catch (e) { return null; } };
    const chatId = () => { try { const c = ctx(); return typeof c.getCurrentChatId === 'function' ? c.getCurrentChatId() : c.chatId; } catch (e) { return undefined; } };
    return {
        /** Whether a chat is open: without one there is no note to write. */
        has: () => !!meta() && chatId() !== undefined && chatId() !== null && chatId() !== '',
        /** What tells one chat from another: its metadata object, which SillyTavern replaces as a chat opens, and its id. */
        mark: () => ({ meta: meta(), id: chatId() }),
        same(mark) { return !!mark && mark.meta === meta() && mark.id === chatId(); },
        get: () => { const m = meta(); const v = m ? m.note_prompt : ''; return typeof v === 'string' ? v : ''; },
        set(text) {
            const c = ctx();
            const m = meta();
            if (!m) return;
            m.note_prompt = String(text);
            const box = doc ? doc.getElementById('extension_floating_prompt') : null;
            if (box) {
                box.value = m.note_prompt;
                box.dispatchEvent(new Event('input', { bubbles: true }));
            }
            if (typeof c.saveMetadataDebounced === 'function') c.saveMetadataDebounced();
            else if (typeof c.saveMetadata === 'function') c.saveMetadata();
        },
        /** Where it goes, in words, from the chat's own numbers; '' when the chat holds none. */
        where: () => noteWhere(meta() || {}),
    };
}

/**
 * The note and the presets drawn into `host`, with its taps, typing and
 * forms answered there.
 * @param {object} o
 * @param {HTMLElement} o.host
 * @param {object} o.notes  makeAuthorNotes
 * @param {object} o.note   stNote
 * @param {() => void} [o.changed]  called after the note or the presets change
 */
export function makeNoteUi({ host, notes, note, changed = () => {}, readForm = (form) => new FormData(form), timers = globalThis, log = console }) {
    let waiting = null;    // the timer of a write that waits for typing to stop
    let typedFor = null;   // the chat the waiting write was typed for
    let lastBox = null;

    const box = () => host.querySelector('[data-an-note]');
    const current = () => { const b = box(); return b ? b.value : String(note.get() || ''); };

    function write(text, mark = null) {
        if (waiting) { timers.clearTimeout(waiting); waiting = null; }
        const forChat = mark || typedFor;
        typedFor = null;
        if (forChat && !note.same(forChat)) return;    // another chat is in front now: what was typed is not its note
        if (!note.has()) return;
        try { note.set(text); } catch (err) { log.error(LOG, 'the note could not be saved', err); }
        changed();
    }

    /** Writes what is typed now, when a write is waiting. */
    function flush() {
        if (!waiting) return;
        const b = box() || lastBox;
        if (b) write(b.value); else { timers.clearTimeout(waiting); waiting = null; typedFor = null; }
    }

    function draw() {
        const top = host.scrollTop;
        host.innerHTML = noteHtml({ note: note.has() ? String(note.get() || '') : null, presets: notes.list(), ui: notes.ui(), where: note.has() ? note.where() : '', chapters: chapterNotes.on });
        host.scrollTop = top;
        lastBox = box();
        const focus = host.querySelector('[autofocus]');
        if (focus) { focus.focus(); if (focus.setSelectionRange) focus.setSelectionRange(focus.value.length, focus.value.length); }
    }

    /** Only the presets: after typing, so their Use buttons say what the note holds, with the box left as it is. */
    function drawPresets() {
        const keep = box();
        const text = keep ? keep.value : '';
        const list = host.querySelector('.dooms-an-presets');
        const at = host.ownerDocument ? host.ownerDocument.activeElement : null;
        if (list && !(at && list.contains(at)) && !notes.ui().editing) {
            const tmp = host.ownerDocument.createElement('div');
            tmp.innerHTML = presetsHtml(notes.list(), notes.ui(), keep ? text : null, { chapters: chapterNotes.on });
            const fresh = tmp.querySelector('.dooms-an-presets');
            if (fresh && list.parentNode) list.parentNode.replaceChild(fresh, list);
        }
        const keepBtn = host.querySelector('[data-action="an-keep"]');
        if (keepBtn) keepBtn.disabled = !text.trim();
    }

    function onInput(e) {
        if (!e.target || !e.target.matches || !e.target.matches('[data-an-note]')) return;
        if (waiting) timers.clearTimeout(waiting);
        else typedFor = note.mark();
        const saved = host.querySelector('[data-an-saved]');
        if (saved) saved.textContent = 'Saving…';
        waiting = timers.setTimeout(() => {
            waiting = null;
            const b = box();
            if (!b) { typedFor = null; return; }
            write(b.value);
            const s = host.querySelector('[data-an-saved]');
            if (s) s.textContent = 'Saved.';
            drawPresets();
        }, TYPE_WAIT);
    }

    function onClick(e) {
        const btn = e.target && e.target.closest ? e.target.closest('[data-action^="an-"]') : null;
        if (!btn || !host.contains(btn) || btn.tagName === 'FORM') return;
        const action = btn.dataset.action;
        const id = btn.dataset.id || '';
        if (action === 'an-use') {
            const p = notes.find(id);
            if (p && note.has()) {
                const was = current();
                write(hasPreset(was, p.text) ? withoutPreset(was, p.text) : withPreset(was, p.text), note.mark());
            }
        } else if (action === 'an-keep') { flush(); notes.startNew(current()); }
        else { flush(); if (!notes.act(action, id)) return; changed(); }
        draw();
    }

    function onSubmit(e) {
        const form = e.target;
        if (!form || !form.dataset || form.dataset.action !== 'an-save') return;
        e.preventDefault();
        flush();
        const f = readForm(form);
        const id = form.dataset.id || 'new';
        // A form with no "every new chapter" box (this DES has no chapters) leaves a preset's mark as it was.
        const was = form.querySelector('[name="always"]') ? null : notes.find(id);
        notes.submit(id, (k) => (k === 'always' && was ? (was.always ? 'on' : null) : f.get(k)));
        changed();
        draw();
    }

    host.addEventListener('input', onInput);
    host.addEventListener('click', onClick);
    host.addEventListener('submit', onSubmit);

    return {
        draw,
        flush,
        /** Draws again unless something in it is being typed into (a phone would drop its keyboard). */
        refresh() {
            const at = host.ownerDocument ? host.ownerDocument.activeElement : null;
            if (waiting || (at && host.contains(at) && /^(TEXTAREA|INPUT)$/.test(at.tagName))) return;
            draw();
        },
        /** Another chat is in front: what was being typed was the other chat's, so it is written there or let go, never here. */
        chatChanged() {
            if (waiting) { timers.clearTimeout(waiting); waiting = null; typedFor = null; }
            notes.reset();
            draw();
        },
        /** Escape: a form or a question put away first. Answers whether there was one. */
        escape() {
            const ui = notes.ui();
            if (!ui.editing && !ui.asking) return false;
            notes.reset();
            draw();
            return true;
        },
        destroy() {
            flush();
            host.removeEventListener('input', onInput);
            host.removeEventListener('click', onClick);
            host.removeEventListener('submit', onSubmit);
            notes.reset();
            lastBox = null;
        },
    };
}

// ─── DES's own: where the presets are kept, and the window ──────────────

let made = null;

/** The saved notes, kept in DES's settings (`authorNotes`), and the open chat's note. Made once. */
async function parts() {
    if (made) return made;
    const [{ extensionSettings }, { saveSettings }, { getContext }] = await Promise.all([
        import('../../core/state.js'),
        import('../../core/persistence.js'),
        import('../../../../../../extensions.js'),
    ]);
    const home = { get: () => extensionSettings.authorNotes, set: (value) => { extensionSettings.authorNotes = value; saveSettings(); } };
    made = { getContext, note: stNote(getContext) };
    made.notesFor = () => makeAuthorNotes({ home });    // each place it is drawn keeps its own open form
    return made;
}

/**
 * The note and the saved notes mounted in a box (Doom Scroll's side panel).
 * Answers the ui (draw, refresh, chatChanged, escape, destroy).
 */
export async function mountAuthorNote(host) {
    const p = await parts();
    try { const { ensureCss } = await import('../../core/cssLoader.js'); await ensureCss('author-note'); } catch (e) { /* the sheet failed to load: it still works */ }
    const ui = makeNoteUi({ host, notes: p.notesFor(), note: p.note, changed: () => { try { window.dispatchEvent(new CustomEvent('dooms:author-note-changed', { detail: { host } })); } catch (e) { /* no page */ } } });
    ui.draw();
    return ui;
}

const ROOT = 'dooms-author-note';
let open = null;    // { ui, off }

export function isAuthorNoteOpen() {
    return !!open;
}

export function closeAuthorNote() {
    if (!open) return;
    const was = open;
    open = null;
    try { was.ui.destroy(); } catch (e) { console.warn(LOG, e); }
    try { was.off(); } catch (e) { /* nothing to take off */ }
    const root = document.getElementById(ROOT);
    if (root) root.remove();
}

/** The Author's Note window, over everything. Opening it while it is open closes it. */
export async function openAuthorNote() {
    if (open) { closeAuthorNote(); return; }
    const root = document.createElement('div');
    root.id = ROOT;
    root.innerHTML = `<div class="dooms-an-veil"><div class="dooms-an-card" role="dialog" aria-modal="true" aria-labelledby="dooms-an-title">
        <header class="dooms-an-top"><h2 id="dooms-an-title"><i class="fa-solid fa-note-sticky" aria-hidden="true"></i> Author’s Note</h2><button type="button" class="dooms-an-x" data-an-close aria-label="Close" title="Close">✕</button></header>
        <div class="dooms-an-body"></div>
    </div></div>`;
    document.body.appendChild(root);
    const ui = await mountAuthorNote(root.querySelector('.dooms-an-body'));
    const p = await parts();

    let pressed = null;
    const onDown = (ev) => { pressed = ev.target; };
    const onClick = (ev) => {
        const was = pressed;
        pressed = null;
        const veil = root.querySelector('.dooms-an-veil');
        if (ev.target.closest && ev.target.closest('[data-an-close]')) { closeAuthorNote(); return; }
        if (ev.target === veil && was === veil) closeAuthorNote();    // a press on the dim band itself, not one that began inside the window
    };
    // Escape is this window's while it is open, whatever stands under it: heard at the window itself, before the
    // page's own listeners (SillyTavern's, DES's other windows'), and not passed on.
    const onKey = (ev) => {
        if (ev.key !== 'Escape' || !open) return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (!ui.escape()) closeAuthorNote();
    };
    // The same note changed elsewhere (Doom Scroll's panel, another chat opened): the window follows.
    const onChat = () => ui.chatChanged();
    const onElsewhere = (ev) => { if (!ev.detail || ev.detail.host !== root.querySelector('.dooms-an-body')) ui.refresh(); };
    root.addEventListener('pointerdown', onDown, true);
    root.addEventListener('click', onClick);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('dooms:author-note-changed', onElsewhere);
    let es = null;
    let evt = '';
    try { const c = p.getContext(); es = c.eventSource; evt = (c.eventTypes || c.event_types || {}).CHAT_CHANGED || ''; if (es && evt) es.on(evt, onChat); } catch (e) { es = null; }
    open = {
        ui,
        off() {
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('dooms:author-note-changed', onElsewhere);
            try { if (es && evt && typeof es.removeListener === 'function') es.removeListener(evt, onChat); } catch (e) { /* gone already */ }
        },
    };
}
