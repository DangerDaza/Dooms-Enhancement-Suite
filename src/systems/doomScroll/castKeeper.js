/*
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll: who Cast View shows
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
 * Cast View's keeper in DES: answers who is in the scene, in the shape
 * Cast View (castView.js, castViewScreens.js) draws, from DES's own
 * tracker, and does what its buttons ask.
 *
 * - Who is here, and who was here earlier, is DES's Present Characters list
 *   (`getCharacterList` in portraitBar.js), so Cast View and DES's panel
 *   always agree.
 * - The scene's facts are DES's Info Box (date, time, weather, place …),
 *   and each card's details are what DES's tracker said of that character.
 * - Hide is DES's own soft remove (the same list "Send to Workshop" on the
 *   portrait bar uses); Show again takes them off it.
 * - "Bring in" puts the character on Cast View at once, marked arriving,
 *   and tells the narrator once, for the next reply only, that they have
 *   arrived. Who was brought in is kept in the chat's metadata
 *   (`dooms_scroll.brought`) and cleared when that reply has come.
 *
 * Written for DES; Cast View's drawing came from Dooms World Engine (see
 * docs/from-dwe.md), its keeper did not.
 */

import { lastGeneratedData, committedTrackerData, extensionSettings } from '../../core/state.js';
import { getActiveRemovedCharacters, saveCharacterRosterChange } from '../../core/persistence.js';
import { getCharacterList, updatePortraitBar, removeCharacter } from '../ui/portraitBar.js';
import { vitalsConfig, readVitals, vitalColor, clampVital } from '../../utils/vitals.js';
import { parseTrackerJson } from '../../utils/trackerParse.js';
import { openTrackerEditor } from '../ui/trackerEditor.js';
import { blocksOf } from './speech.js';

/** The narrator's note about someone brought in, in SillyTavern's extension prompts. */
export const ARRIVALS_KEY = 'dooms_scroll_arrivals';
const IN_CHAT = 1;
const META = 'dooms_scroll';

/** "recentEvents" → "Recent events". */
export const labelOf = (key) => {
    const words = String(key || '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
};

/** One value of the tracker as words: a string, a number, or an object's value / status / content. '' for nothing. */
export function wordsOf(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v).trim();
    if (Array.isArray(v)) return v.map(wordsOf).filter(Boolean).join(', ');
    if (typeof v === 'object') {
        for (const k of ['value', 'status', 'content', 'text', 'forecast', 'name']) if (v[k] !== undefined && typeof v[k] !== 'object') return wordsOf(v[k]);
        return '';
    }
    return '';
}

/**
 * DES's Info Box as the scene's rows: date, time, weather, temperature and
 * place first, then anything else it holds. Pure.
 * @param {object|string|null} info  the Info Box (its JSON, or parsed)
 * @returns {{ id: string, label: string, value: string }[]}
 */
export function sceneRows(info) {
    const o = typeof info === 'string' ? parseTrackerJson(info) : info;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return [];
    const rows = [];
    const add = (id, label, value) => { const v = String(value || '').trim(); if (v) rows.push({ id, label, value: v }); };
    for (const [key, v] of Object.entries(o)) {
        if (v === null || v === undefined) continue;
        const k = key.toLowerCase();
        if (k === 'time' && v && typeof v === 'object' && (v.start || v.end)) {
            add('time', 'Time', v.start && v.end && v.start !== v.end ? `${v.start} – ${v.end}` : (v.end || v.start));
        } else if (k === 'weather' && v && typeof v === 'object') {
            add('weather', 'Weather', [v.emoji, v.forecast || v.value].filter(Boolean).join(' '));
        } else if (k === 'temperature' && v && typeof v === 'object' && v.value !== undefined) {
            add('temperature', 'Temperature', `${v.value}°${v.unit || ''}`);
        } else {
            add(k, labelOf(key), wordsOf(v));
        }
    }
    const first = ['location', 'time', 'date', 'weather', 'temperature'];
    return rows.sort((a, b) => (first.indexOf(a.id) + 1 || 99) - (first.indexOf(b.id) + 1 || 99));
}

/**
 * What DES's tracker said of one character, as rows: what they think first,
 * then their relationship, the details, and any other field. Pure.
 * @param {object|null} details  the character's record in the tracker
 * @returns {{ id: string, label: string, value: string }[]}
 */
export function toldRows(details) {
    if (!details || typeof details !== 'object') return [];
    const rows = [];
    const add = (id, label, value) => { const v = wordsOf(value); if (v) rows.push({ id, label, value: v }); };
    const skip = new Set(['name', 'emoji', 'thoughts', 'thoughtscontent', 'relationship', 'details', 'stats', 'vitals']);
    add('thinks', 'Thinks', details.thoughts ?? details.Thoughts);
    add('relationship', 'Relationship', details.relationship ?? details.Relationship);
    const nested = details.details && typeof details.details === 'object' ? details.details : {};
    for (const [k, v] of Object.entries(nested)) if (typeof v !== 'object' || v === null) add(k.toLowerCase(), labelOf(k), v);
    for (const [k, v] of Object.entries(details)) if (!skip.has(k.toLowerCase()) && (typeof v !== 'object' || v === null)) add(k.toLowerCase(), labelOf(k), v);
    return rows;
}

/**
 * One character's vitals as Cast View draws them (Settings → Stats): a row
 * for each vital that has a value, in the sheet's order, with the colour its
 * bar shows (the warning colour at or under "low at"). `bars` is how many of
 * them a card's face carries (none when "Show on cards" is off). Null when
 * vitals are off or there is nothing to show. Pure.
 * @param {*} statsField  the character's `stats` (either shape), or the persona's
 * @param {object} cfg    vitalsConfig(settings)
 * @returns {{ rows: { name: string, icon: string, value: number, color: string, low: boolean }[], bars: number }|null}
 */
export function vitalRows(statsField, cfg) {
    if (!cfg || !cfg.enabled) return null;
    const defs = cfg.customStats.filter(d => d.enabled);
    if (!defs.length) return null;
    const map = readVitals(statsField, defs);
    const rows = defs.filter(d => typeof map[d.name] === 'number').map(d => ({
        name: d.name, icon: d.icon || '', value: map[d.name], color: vitalColor(d, map[d.name], cfg.lowAt), low: map[d.name] <= cfg.lowAt,
    }));
    return rows.length ? { rows, bars: cfg.showOnCards ? cfg.maxBars : 0 } : null;
}

/** The note the narrator is given for whoever was brought in. Pure. */
export function arrivalsText(names) {
    const list = names.filter(Boolean);
    if (!list.length) return '';
    const who = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
    return `[${who} ${list.length === 1 ? 'has' : 'have'} just arrived in the scene. Bring ${list.length === 1 ? 'them' : 'them all'} in naturally in your next reply.]`;
}

/**
 * @param {object} deps
 * @param {() => object} deps.ctx            SillyTavern.getContext
 * @param {() => { characters: object[] }} deps.library  DES's characters as Doom Scroll's library (index.js libraryFromDes)
 * @param {Window} [deps.win]
 */
export function makeDesKeeper({ ctx, library, win = globalThis.window, log = console }) {
    const listeners = new Set();
    const tell = () => { for (const fn of listeners) { try { fn(); } catch (err) { log.error('[Doom Scroll] Cast View', err); } } };

    function meta() {
        const md = ctx().chatMetadata;
        if (!md) return { brought: [] };
        if (!md[META] || typeof md[META] !== 'object') md[META] = {};
        if (!Array.isArray(md[META].brought)) md[META].brought = [];
        return md[META];
    }
    const save = () => { const c = ctx(); if (typeof c.saveMetadata === 'function') return c.saveMetadata(); return null; };

    function writeArrivals() {
        const c = ctx();
        if (typeof c.setExtensionPrompt !== 'function') return;
        c.setExtensionPrompt(ARRIVALS_KEY, arrivalsText(meta().brought), IN_CHAT, 1);
    }

    /** Who spoke in the newest reply, by name in small letters. */
    function speakers() {
        const chat = ctx().chat || [];
        for (let i = chat.length - 1; i >= 0; i--) {
            const m = chat[i];
            if (!m || m.is_system) continue;
            if (m.is_user) return new Set();
            return new Set(blocksOf(String(m.mes || '')).filter(b => b.kind === 'speech' && b.name).map(b => b.name.toLowerCase()));
        }
        return new Set();
    }

    function characterOf(name, lib) {
        const lower = name.toLowerCase();
        return lib.characters.find(c => c.name.toLowerCase() === lower || (c.aliases || []).some(a => a.toLowerCase() === lower)) || null;
    }

    function list() {
        const lib = library() || { characters: [] };
        const data = lastGeneratedData.characterThoughts || committedTrackerData.characterThoughts;
        let all = [];
        try { all = getCharacterList() || []; } catch (err) { log.error('[Doom Scroll] Cast View could not read DES\'s characters', err); }
        const spoke = speakers();
        const brought = meta().brought;
        const removed = new Set((getActiveRemovedCharacters() || []).map(n => String(n).toLowerCase()));
        // Vitals: the bars DES's own panel draws on its cards. Read once for the list; the persona's are in the "player" block.
        const cfg = vitalsConfig(extensionSettings);
        const playerStats = () => {
            if (!cfg.player.enabled) return null;
            const o = parseTrackerJson(lastGeneratedData.player || committedTrackerData.player);
            return o && typeof o === 'object' ? o.stats : null;
        };
        const vitalsFor = (c) => { try { return cfg.enabled ? vitalRows(c.isUser ? playerStats() : (c.details || null)?.stats, cfg) : null; } catch (err) { log.error('[Doom Scroll] Cast View could not read the vitals', err); return null; } };
        const entry = (c, extra = {}) => ({
            key: c.name, id: c.name, name: c.name, mood: '',
            character: characterOf(c.name, lib) || { id: c.name, name: c.name, aliases: [], color: '', portrait: '' },
            player: !!c.isUser, speaking: spoke.has(c.name.toLowerCase()), arriving: false,
            told: toldRows(c.details || null), vitals: vitalsFor(c), ...extra,
        });
        const here = all.filter(c => c.present).map(c => entry(c));
        const earlier = all.filter(c => !c.present && !brought.some(b => b.toLowerCase() === c.name.toLowerCase())).map(c => entry(c, { speaking: false }));
        for (const name of brought) {
            if (here.some(e => e.name.toLowerCase() === name.toLowerCase()) || removed.has(name.toLowerCase())) continue;
            here.push(entry({ name, present: true }, { arriving: true }));
        }
        const hidden = (getActiveRemovedCharacters() || []).map(name => entry({ name: String(name) }, { speaking: false }));
        return { here, earlier, hidden, scene: sceneRows(lastGeneratedData.infoBox || committedTrackerData.infoBox), data };
    }

    async function bring(name) {
        const m = meta();
        if (!m.brought.some(b => b.toLowerCase() === String(name).toLowerCase())) m.brought.push(String(name));
        writeArrivals();
        await save();
        tell();
        return true;
    }

    async function hide(name) {
        const m = meta();
        m.brought = m.brought.filter(b => b.toLowerCase() !== String(name).toLowerCase());
        writeArrivals();
        removeCharacter(String(name));
        await save();
        tell();
        return true;
    }

    async function show(name) {
        const removed = getActiveRemovedCharacters();
        const lower = String(name).toLowerCase();
        for (let i = removed.length - 1; i >= 0; i--) if (String(removed[i]).toLowerCase() === lower) removed.splice(i, 1);
        saveCharacterRosterChange();
        updatePortraitBar();
        tell();
        return true;
    }

    /**
     * A vital set by hand on a character's sheet: the same writers DES's own
     * card uses, so the value lands on the reply's stored data and is what
     * the next prompt shows. False when it was not a number or not a vital.
     */
    async function setVital(name, vital, value) {
        const v = clampVital(value);
        if (v === null) return false;
        const isUser = list().here.some(e => e.player && e.name === name);
        const { updateCharacterField, updatePlayerVital } = await import('../rendering/thoughts.js');
        if (isUser) { if (!updatePlayerVital(vital, v)) return false; } else updateCharacterField(name, vital, String(v));
        tell();
        return true;
    }

    /** A reply has come: the narrator has been told of whoever was brought in, so the note is taken back. */
    function replied() {
        const md = ctx().chatMetadata;
        if (!md || !md[META] || !Array.isArray(md[META].brought) || !md[META].brought.length) return;
        md[META].brought = [];
        writeArrivals();
        save();
        tell();
    }

    /** A chat was opened: its own arrivals (if any) are the ones the narrator is told of. */
    function opened() { writeArrivals(); tell(); }

    return {
        list,
        listRead: () => list(),
        fields: () => ({ scene: [], person: [] }),
        from: () => 'tracker',
        bring, hide, show, setVital,
        workshop(name) {
            const isUser = list().here.some(e => e.player && e.name === name);
            win.dispatchEvent(new CustomEvent('dooms:open-workshop', { detail: { characterName: name, isUser } }));
        },
        setup() { try { openTrackerEditor(); } catch (err) { log.error('[Doom Scroll] could not open the tracker editor', err); } },
        onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        changed: tell,
        replied,
        opened,
    };
}
