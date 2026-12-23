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
 * page, castView.js): Scene, Quests and Inventory, each a whole page that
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
import { sceneHeaderHtmlForDoomScroll } from '../rendering/sceneHeaders.js';
import { esc as escapeHtml } from './html.js';

const LOG = '[Doom Scroll] side panels';

/** The shelf (src/systems/ui/shelfPages.js) is loaded the first time a panel of its is shown. */
let shelf = null;
const loadShelf = () => (shelf ||= import('../ui/shelfPages.js'));
let inventory = null;
const loadInventory = () => (inventory ||= import('../features/inventory.js'));

/** One panel's page: its head (name, ✕) and the part its owner draws into. */
function pageHtml(key, name) {
    return `<section class="ds-side ds-panel" data-panel="${escapeHtml(key)}" aria-label="${escapeHtml(name)}">
        <header class="ds-side-head">
            <h2 class="ds-side-title">${escapeHtml(name)}</h2>
            <span class="ds-side-note ds-panel-where"></span>
            <button type="button" class="ds-side-x" data-action="panel-close" title="Put the panels away" aria-label="Put the panels away">\u2715</button>
        </header>
        <div class="ds-side-body ds-panel-body${key === 'quests' || key === 'inventory' ? ' dooms-shelf-host' : ''}"></div>
    </section>`;
}

const EMPTY = {
    scene: 'The tracker has not said anything about the scene yet.',
    inventory: 'The inventory is off. Turn it on in DES\'s settings to carry things here.',
};

/**
 * @param {object} deps
 * @param {object} deps.pages   sidePages.js
 */
export function makePanels({ pages, doc = globalThis.document, win = globalThis.window, log = console }) {
    let clip = null;
    const els = new Map();       // key -> { el, body, shown }
    const safely = async (fn) => { try { return await fn(); } catch (err) { log.warn(LOG, err); return null; } };

    async function fill(key) {
        const it = els.get(key);
        if (!it || !it.shown) return;
        if (key === 'scene') {
            const html = await safely(() => sceneHeaderHtmlForDoomScroll()) || '';
            const want = html || `<p class="ds-panel-empty">${escapeHtml(EMPTY.scene)}</p>`;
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
            hide() { const it = els.get(key); if (it) it.shown = false; },
        };
    }

    const kept = PANELS.filter(p => p.key !== 'pcp');
    const owned = new Map(kept.map(p => [p.key, pageOf(p.key)]));

    function unmount() {
        for (const [key, page] of owned) pages.drop(key, page);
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
                for (const name of ['dooms:present-changed', 'dooms:inventory-changed', 'dooms:quests-rendered']) win.addEventListener(name, onChange);
            }
        },
        unmount,
        renew: () => fillShown(),
        heard(what) { if (what !== 'STREAM_TOKEN_RECEIVED') fillShown(); },
        click(action) {
            if (action !== 'panel-close') return false;
            pages.close();
            return true;
        },
        /** Escape and the phone's Back put the top panel away, when it is one of these, showing the one under it. */
        escape() { return owned.has(pages.showing()) ? pages.back() : false; },
    };
}
