/*
 * Doom's Enhancement Suite for SillyTavern — saved Author's Notes: what a preset is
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
 * Saved Author's Notes (Dazia, 24 Dec 2026: "We need a way to set authors
 * note and save them between chats like in DWE for des"; in DWE, 19 Dec 2026: "a way to quickly be able to
 * edit author's notes and have a bunch of presets that you can build so
 * like I always put do not parrot the user. I want to be able to save that
 * and use it in other chats quickly").
 *
 * The note itself is SillyTavern's own Author's Note for the open chat
 * (`note_prompt` in the chat's metadata): SillyTavern keeps it, places it
 * and sends it, and nothing here writes a prompt. What is ours is the list
 * of presets, kept with DES's settings (`authorNotes`), so every chat can
 * use them, in Doom Scroll and on SillyTavern's own chat screen.
 *
 * A preset is in use in a chat when its text stands in that chat's note as
 * a line (or as lines, for a preset of several). Putting it in adds the
 * line at the end; taking it out removes just that line. Nothing else
 * remembers which presets a chat uses: the note is the record, so editing
 * the note by hand, here or on SillyTavern's own screen, is always right.
 *
 * A preset marked `always` is put into the note of every chapter started
 * from then on, after SillyTavern's own default note for new chats.
 *
 * Pure: no SillyTavern, no page. `makeAuthorNotes` is handed where the
 * presets are kept (`home`: get, set) and keeps the screens' small state.
 *
 * From Dooms World Engine's src/authorNotes.js (docs/from-dwe.md).
 */

/** A new preset's id: `an_` and ten letters or digits. */
function newId(prefix, random = Math.random) {
    let s = '';
    for (let i = 0; i < 10; i++) s += Math.floor(random() * 36).toString(36);
    return `${prefix}_${s}`;
}

/**
 * Whether this DES has chapters for an `always` preset to go into. The code
 * that starts a chapter switches it on as it loads; where there is none, the
 * screens leave "Put it in every new chapter" out, and a preset keeps the
 * mark it has.
 */
export const chapterNotes = { on: false };

export const MAX_PRESETS = 60;
export const MAX_NAME = 80;
export const MAX_TEXT = 4000;
/** A new library starts with the one Dazia named. */
export const STARTING = Object.freeze([{ id: 'an_startparrot', name: 'Do not parrot', text: 'Do not parrot the user.', always: false }]);

const ID = /^an_[a-z0-9]{4,32}$/;
const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** One preset as saved, or null when it is not one. */
export function normalizePreset(raw) {
    if (!raw || typeof raw !== 'object' || !ID.test(raw.id)) return null;
    const text = clean(raw.text, MAX_TEXT);
    if (!text) return null;
    return { id: raw.id, name: clean(raw.name, MAX_NAME) || firstWords(text), text, always: raw.always === true };
}

/** The saved part as it is used: { presets }. Nothing saved yet is the starting list. */
export function normalizeNotes(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.presets)) return { presets: STARTING.map(p => ({ ...p })) };
    const seen = new Set();
    const presets = [];
    for (const p of raw.presets) {
        const one = normalizePreset(p);
        if (!one || seen.has(one.id)) continue;
        seen.add(one.id);
        presets.push(one);
        if (presets.length >= MAX_PRESETS) break;
    }
    return { presets };
}

/** A name from the start of a text, for a preset saved without one. */
export function firstWords(text, most = 40) {
    const line = String(text || '').trim().split(/\r?\n/)[0].trim();
    if (line.length <= most) return line;
    const cut = line.slice(0, most);
    const space = cut.lastIndexOf(' ');
    return `${(space > 12 ? cut.slice(0, space) : cut).trim()}…`;
}

const linesOf = (text) => String(text || '').split(/\r?\n/);
const trimmed = (lines) => lines.map(l => l.trim());

/** Where the preset's lines stand in the note, one after another, or -1. Spaces at either end of a line don't count. */
function placeOf(note, text) {
    const want = trimmed(linesOf(String(text || '').trim()));
    if (!want.length || !want[0]) return -1;
    const have = trimmed(linesOf(note));
    for (let i = 0; i + want.length <= have.length; i++) {
        if (want.every((line, k) => have[i + k] === line)) return i;
    }
    return -1;
}

/** Whether a preset's text stands in the note as its own line or lines. */
export const hasPreset = (note, text) => placeOf(note, text) >= 0;

/** The note with the preset's text added as a line at the end; the same note when it is there already. */
export function withPreset(note, text) {
    const add = String(text || '').trim();
    const was = String(note || '');
    if (!add || hasPreset(was, add)) return was;
    const kept = was.replace(/\s+$/, '');
    return kept ? `${kept}\n${add}` : add;
}

/** The note with the preset's lines taken out (the first place they stand), and an empty line it leaves behind. */
export function withoutPreset(note, text) {
    const was = String(note || '');
    const at = placeOf(was, text);
    if (at < 0) return was;
    const lines = linesOf(was);
    const size = linesOf(String(text).trim()).length;
    lines.splice(at, size);
    // An empty line left between two others where the preset was would be a gap of two: close it.
    if (at > 0 && at < lines.length && !lines[at - 1].trim() && !lines[at].trim()) lines.splice(at, 1);
    return lines.join('\n').replace(/^\s*\n/, '').replace(/\s+$/, '');
}

/** The note a new chapter starts with: SillyTavern's own default for new chats, then every preset marked always. '' for none. */
export function noteForNew(presets, stDefault = '') {
    let note = String(stDefault || '').trim();
    for (const p of presets || []) if (p.always) note = withPreset(note, p.text);
    return note;
}

/**
 * The presets and what their screens show. Both the chapter's Note panel
 * and the Settings block use the same list, actions and editing state.
 * @param {{ get(): any, set(value: object): void }} home  `authorNotes` in the settings
 */
export function makeAuthorNotes({ home, random = Math.random }) {
    let ui = { editing: '', asking: '', draft: null, error: '' };    // editing: a preset's id or 'new'; draft: { name, text, always } for a new one

    const read = () => normalizeNotes(home.get());
    const write = (presets) => home.set({ presets });
    const list = () => read().presets;
    const reset = () => { ui = { editing: '', asking: '', draft: null, error: '' }; };

    return {
        list,
        find: (id) => list().find(p => p.id === id) || null,
        ui: () => ui,
        reset,
        /** What a new chapter's note starts as. */
        forNew: (stDefault = '') => noteForNew(list(), stDefault),

        /** Opens the form for a new preset, filled with `text` when one is given (the chat's note). */
        startNew(text = '') {
            const t = clean(text, MAX_TEXT);
            ui = { editing: 'new', asking: '', draft: { name: t ? firstWords(t) : '', text: t, always: false }, error: '' };
        },
        startEdit(id) { reset(); if (list().some(p => p.id === id)) ui.editing = id; },
        askRemove(id) { reset(); if (list().some(p => p.id === id)) ui.asking = id; },

        /** Saves the form: a new preset or a change to one. Answers the saved preset, or null with `ui.error` set. */
        save(id, { name, text, always }) {
            const t = clean(text, MAX_TEXT);
            const n = clean(name, MAX_NAME);
            if (!t) { ui = { ...ui, error: 'Write what the preset says first.', draft: { name: n, text: t, always: !!always } }; return null; }
            const presets = list();
            let saved;
            if (id && id !== 'new') {
                const at = presets.findIndex(p => p.id === id);
                if (at < 0) { reset(); return null; }
                saved = { ...presets[at], name: n || firstWords(t), text: t, always: !!always };
                presets[at] = saved;
            } else {
                if (presets.length >= MAX_PRESETS) { ui = { ...ui, error: `${MAX_PRESETS} presets is the most there can be. Delete one first.` }; return null; }
                saved = { id: newId('an', random), name: n || firstWords(t), text: t, always: !!always };
                presets.push(saved);
            }
            write(presets);
            reset();
            return saved;
        },

        setAlways(id, always) {
            const presets = list();
            const p = presets.find(x => x.id === id);
            if (!p) return;
            p.always = !!always;
            write(presets);
        },

        remove(id) {
            write(list().filter(p => p.id !== id));
            reset();
        },

        /**
         * A button of the presets' list that is the same wherever the list is drawn (the chapter's Note panel,
         * Settings). Answers whether it was one of them.
         */
        act(action, id = '') {
            switch (action) {
                case 'an-new': this.startNew(); return true;
                case 'an-edit': this.startEdit(id); return true;
                case 'an-remove-ask': this.askRemove(id); return true;
                case 'an-remove-yes': this.remove(id); return true;
                case 'an-cancel': case 'an-remove-no': reset(); return true;
                case 'an-up': this.move(id, -1); return true;
                case 'an-down': this.move(id, 1); return true;
                default: return false;
            }
        },

        /** The preset form sent: `get` reads its fields (FormData's get). */
        submit(id, get) {
            return this.save(id || 'new', { name: get('name'), text: get('text'), always: get('always') === 'on' });
        },

        /** Moves a preset one place up (-1) or down (+1) in the list. */
        move(id, by) {
            const presets = list();
            const at = presets.findIndex(p => p.id === id);
            const to = at + by;
            if (at < 0 || to < 0 || to >= presets.length) return;
            [presets[at], presets[to]] = [presets[to], presets[at]];
            write(presets);
        },
    };
}

/**
 * Where SillyTavern puts a chat's Author's Note, in words, from the chat's
 * own numbers (`note_position`, `note_depth`, `note_interval`, as its
 * Author's Note panel keeps them). '' when the chat holds none.
 */
export function noteWhere(meta = {}) {
    const position = Number(meta.note_position);
    const depth = Number(meta.note_depth);
    const every = Number(meta.note_interval);
    if (Number.isFinite(every) && meta.note_interval !== undefined && every <= 0) return 'but it is not sent at all: its frequency there is 0';
    let where = '';
    if (position === 1 && Number.isFinite(depth)) where = depth === 0 ? 'sent at the very end of the chat' : `sent ${depth} ${depth === 1 ? 'message' : 'messages'} from the end of the chat`;
    else if (position === 0) where = 'sent after the story string';
    else if (position === 2) where = 'sent before the story string';
    if (!where) return '';
    return Number.isFinite(every) && every > 1 ? `${where}, every ${every} replies` : where;
}
