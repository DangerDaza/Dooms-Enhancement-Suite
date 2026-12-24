/*
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll: the side panels on a phone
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
 * The side panels other than the PCP Side panel (which is Cast View's own
 * page, castView.js): Tracker, Thoughts, Quests, Inventory and the
 * Author's Note (src/systems/ui/authorNote.js), each a whole page that
 * slides in over Doom Scroll's chat on a phone (sidePages.js moves them;
 * panelPrefs.js says which side holds which). A chapter tool: its pages
 * are put into the chat's frame when Doom Scroll is up and taken away with
 * it.
 *
 * What a panel shows is drawn by DES's own code: the scene header
 * (`sceneHeaderHtmlForDoomScroll`) and the shelf's Quests and Inventory
 * pages (`renderShelfPage`, which also handles their taps and edits), so a
 * panel is the same as the shelf, and follows the theme and UI setup.
 *
 * Every page stands inside one `.ds-side-clip`: a page waiting off the
 * right edge outside such a frame makes a phone lay the page out twice as
 * wide (see the side pages' part of doom-scroll.css).
 *
 * Written for DES; nothing here came from Dooms World Engine.
 */

import { PANELS } from './panelPrefs.js';
import { sceneHeaderHtmlFor } from '../rendering/sceneHeaders.js';
import { extensionSettings, lastGeneratedData, committedTrackerData } from '../../core/state.js';
import { parseTrackerJson } from '../../utils/trackerParse.js';
import { historyOf, coverage, thoughtsIn } from './trackerHistory.js';
import { esc as escapeHtml } from './html.js';

const LOG = '[Doom Scroll] side panels';

/** The shelf (src/systems/ui/shelfPages.js) is loaded the first time a panel of its is shown. */
let shelf = null;
const loadShelf = () => (shelf ||= import('../ui/shelfPages.js'));
let inventory = null;
const loadInventory = () => (inventory ||= import('../features/inventory.js'));
/** The Author's Note and the saved notes are loaded the first time their panel is shown. */
let authorNote = null;
const loadAuthorNote = () => (authorNote ||= import('../ui/authorNote.js'));

/** One panel's page: its head (name, ✕) and the part its owner draws into. */
function pageHtml(key, name) {
    return `<section class="ds-side ds-panel" data-panel="${escapeHtml(key)}" aria-label="${escapeHtml(name)}">
        <header class="ds-side-head">
            <h2 class="ds-side-title">${escapeHtml(name)}</h2>
            <span class="ds-side-note ds-panel-where"></span>
            <button type="button" class="ds-side-x" data-action="panel-close" title="Put the panels away" aria-label="Put the panels away">\u2715</button>
        </header>
        <div class="ds-side-body ds-panel-body${key === 'quests' || key === 'inventory' || key === 'bonds' ? ' dooms-shelf-host' : ''}${key === 'note' ? ' dooms-an-host' : ''}"></div>
    </section>`;
}

/** How many earlier replies a history panel shows at first, and how many more each "Show earlier" adds. */
const PAGE = 15;

const EMPTY = {
    tracker: 'No reply in this chat carries a tracker yet.',
    thoughts: 'No reply in this chat carries characters\' thoughts yet.',
    inventory: 'The inventory is off. Turn it on in DES\'s settings to carry things here.',
};

/**
 * @param {object} deps
 * @param {object} deps.pages   sidePages.js
 */
export function makePanels({ pages, ctx = () => globalThis.SillyTavern.getContext(), doc = globalThis.document, win = globalThis.window, log = console }) {
    let clip = null;
    const els = new Map();       // key -> { el, body, shown }
    const shownCount = { tracker: PAGE, thoughts: PAGE };    // how far back a history panel goes for now

    const live = () => ({
        infoBox: lastGeneratedData.infoBox || committedTrackerData.infoBox,
        characterThoughts: lastGeneratedData.characterThoughts || committedTrackerData.characterThoughts,
        quests: extensionSettings.quests,
    });

    /** Which reply an entry belongs to, in words: its number, and the time and place its tracker gave. */
    function whenOf(i, tracker, newest) {
        let info = null;
        try { info = parseTrackerJson(tracker.infoBox); } catch { info = null; }
        const pick = (v) => (v && typeof v === 'object' ? (v.value || v.start || '') : (typeof v === 'string' ? v : ''));
        const bits = [newest ? 'Newest reply' : `Reply ${i + 1}`];
        if (info && typeof info === 'object') {
            const time = info.time && typeof info.time === 'object' ? [info.time.start, info.time.end].filter(Boolean).join(' \u2192 ') : pick(info.time);
            const place = pick(info.location);
            if (time) bits.push(String(time));
            if (place) bits.push(String(place));
        }
        return bits.join(' \u00B7 ');
    }

    /** The Tracker or Thoughts panel: an entry for each reply, newest first, and "Show earlier" while there are more. */
    function historyHtml(key) {
        const chat = (ctx() || {}).chat || [];
        const all = historyOf(chat, live());
        const entries = all.slice(0, shownCount[key]);
        const parts = [];
        entries.forEach(({ i, tracker }, n) => {
            let body = '';
            if (key === 'tracker') {
                try { body = sceneHeaderHtmlFor(tracker.infoBox, tracker.characterThoughts, n === 0 ? extensionSettings.quests : tracker.quests); } catch (err) { log.warn(LOG, err); }
            } else {
                body = thoughtsIn(tracker, parseTrackerJson).map(t => `<div class="ds-hist-thought"><b class="ds-hist-who">${escapeHtml(t.emoji ? `${t.emoji} ${t.name}` : t.name)}</b><p>${escapeHtml(t.thought)}</p></div>`).join('');
            }
            if (!body) return;
            parts.push(`<article class="ds-hist${n === 0 ? ' ds-hist-newest' : ''}" data-i="${i}"><h3 class="ds-hist-when">${escapeHtml(whenOf(i, tracker, n === 0))}</h3>${body}</article>`);
        });
        if (!parts.length) return `<p class="ds-panel-empty">${escapeHtml(EMPTY[key])}</p>`;
        if (all.length > entries.length) parts.push(`<button type="button" class="ds-add ds-hist-more" data-action="panel-earlier" data-panel="${key}">Show earlier</button>`);
        else {
            const { replies, kept } = coverage(chat);
            if (kept < replies) parts.push(`<p class="ds-hist-note">${escapeHtml(`${replies - kept} earlier ${replies - kept === 1 ? 'reply has' : 'replies have'} no tracker saved, so ${replies - kept === 1 ? 'it is' : 'they are'} not listed.`)}</p>`);
        }
        return parts.join('');
    }
    const safely = async (fn) => { try { return await fn(); } catch (err) { log.warn(LOG, err); return null; } };

    async function fill(key) {
        const it = els.get(key);
        if (!it || !it.shown) return;
        if (key === 'note') {
            // Drawn by its own code into the page's body, once; after that it is only brought up to date, and never
            // while it is being typed into.
            if (it.note) { await safely(() => it.note.refresh()); return; }
            if (it.mounting) return;
            it.mounting = true;
            const m = await safely(loadAuthorNote);
            const ui = m && els.get(key) === it ? await safely(() => m.mountAuthorNote(it.body)) : null;
            it.mounting = false;
            if (ui && els.get(key) !== it) { await safely(() => ui.destroy()); return; }    // the page went while it loaded
            it.note = ui;
            return;
        }
        if (key === 'tracker' || key === 'thoughts') {
            const want = await safely(() => historyHtml(key)) || '';
            if (it.body.dataset.html !== want) { it.body.innerHTML = want; it.body.dataset.html = want; }
            return;
        }
        if (key === 'inventory') {
            const inv = await safely(loadInventory);
            if (!inv || !inv.isInventoryOn()) {
                const want = `<p class="ds-panel-empty">${escapeHtml(EMPTY.inventory)}</p>`;
                if (it.body.dataset.html !== want) { it.body.innerHTML = want; it.body.dataset.html = want; }
                return;
            }
        }
        const m = await safely(loadShelf);
        if (m && els.get(key) === it) await safely(() => m.renderShelfPage(key, it.body));
    }

    const fillShown = () => { for (const [key, it] of els) if (it.shown) fill(key); };

    function pageOf(key) {
        return {
            get el() { const it = els.get(key); return it ? it.el : null; },
            ready: () => els.has(key),
            show() { const it = els.get(key); if (it) { it.shown = true; delete it.body.dataset.html; fill(key); win.requestAnimationFrame(() => { const where = it.el.querySelector('.ds-panel-where'); if (where) where.textContent = it.el.dataset.deck || ''; }); } },
            hide() { const it = els.get(key); if (it) { it.shown = false; if (it.note) safely(() => it.note.flush()); } },
        };
    }

    const kept = PANELS.filter(p => p.key !== 'pcp');
    const owned = new Map(kept.map(p => [p.key, pageOf(p.key)]));

    function unmount() {
        for (const [key, page] of owned) pages.drop(key, page);
        for (const it of els.values()) if (it.note) { const ui = it.note; it.note = null; safely(() => ui.destroy()); }    // what was being typed is written first
        if (clip) clip.remove();
        clip = null;
        els.clear();
    }

    const onChange = () => fillShown();
    let listening = false;

    return {
        name: 'side-panels',
        mount(frame, current, c = {}) {
            unmount();
            if (!frame || c.reading) return;
            shownCount.tracker = PAGE;
            shownCount.thoughts = PAGE;
            clip = doc.createElement('div');
            clip.className = 'ds-side-clip ds-panels';
            clip.innerHTML = kept.map(p => pageHtml(p.key, p.name)).join('');
            frame.appendChild(clip);
            for (const p of kept) {
                const el = clip.querySelector(`[data-panel="${p.key}"]`);
                els.set(p.key, { el, body: el.querySelector('.ds-panel-body'), shown: false });
                pages.put(p.key, owned.get(p.key));
            }
            if (!listening) {
                listening = true;
                for (const name of ['dooms:present-changed', 'dooms:inventory-changed', 'dooms:quests-rendered', 'dooms:bonds-changed']) win.addEventListener(name, onChange);
                // The note or the saved notes changed in the window: the panel follows (its own changes are already drawn).
                win.addEventListener('dooms:author-note-changed', (ev) => { const it = els.get('note'); if (it && it.note && it.shown && !(ev.detail && ev.detail.host === it.body)) safely(() => it.note.refresh()); });
            }
        },
        unmount,
        renew: () => fillShown(),
        heard(what) {
            if (what === 'STREAM_TOKEN_RECEIVED') return;
            // Another chat is in front: the note's page shows that chat's note, and what was typed is not written into it.
            if (what === 'CHAT_CHANGED') for (const it of els.values()) if (it.note) safely(() => it.note.chatChanged());
            fillShown();
        },
        click(action, btn) {
            if (action === 'panel-earlier') {
                const key = btn && btn.dataset ? btn.dataset.panel : '';
                if (shownCount[key]) { shownCount[key] += PAGE; fill(key); }
                return true;
            }
            if (action !== 'panel-close') return false;
            pages.close();
            return true;
        },
        /** Escape and the phone's Back put the top panel away, when it is one of these, showing the one under it. */
        escape() { return owned.has(pages.showing()) ? pages.back() : false; },
    };
}
