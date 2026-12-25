/*
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll: DES's own extras on a message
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
 * DES draws some of its features into SillyTavern's own chat: a box for each
 * dice roll a reply answers, the box for each vital mark a reply reached
 * (D233, vitalLimits.js), and the scene header under the newest reply.
 * Doom Scroll hides that chat and draws its own, so this tool hands Doom
 * Scroll the same markup, made by DES's own functions (`rollCardHtml`,
 * `vitalCardHtml`, `sceneHeaderHtmlForDoomScroll`), to put before and after a message's words
 * (chapterView.js `extrasHtml`). DES's styles for them are global, so they
 * look as they do on SillyTavern's chat, and follow the theme and UI setup.
 *
 * A roll's die can be changed here as on SillyTavern's chat (D57, with Let me
 * change the ruling on): the box comes from `rollCardsHtmlForReply` with its
 * die button, and diceRolls.js hears the presses in both chats.
 *
 * Written for DES; nothing here came from Dooms World Engine.
 */

import { rollsForReply, rollCardHtml, rollCardsHtmlForReply, DICE_CHANGED_EVENT } from '../features/diceRolls.js';
import { sceneHeaderHtmlForDoomScroll } from '../rendering/sceneHeaders.js';
import { vitalLimitsOn, vitalEventsOf, vitalCardHtml } from '../features/vitalLimits.js';
import { bondChangesOfReply, getBondsConfig, BONDS_CHANGED_EVENT } from '../features/bonds.js';
import { describeChange } from '../../utils/bonds.js';
import { esc } from './html.js';

const LOG = '[Doom Scroll] DES extras';

/** The newest message that is a reply (not the player's, not a note), by its number; -1 for none. */
function newestReply(chat) {
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (m && !m.is_user && !m.is_system) return i;
    }
    return -1;
}

/**
 * @param {object} deps
 * @param {() => object} deps.ctx   SillyTavern.getContext
 */
export function makeDesExtras({ ctx, headerElsewhere = () => false, win = globalThis.window, log = console }) {
    let redraw = null;
    let header = '';            // the scene header, worked out once per look at the chat
    let headerAt = -1;
    const again = () => { header = ''; headerAt = -1; if (redraw) redraw(); };

    function sceneHeader() {
        try { return sceneHeaderHtmlForDoomScroll(); } catch (err) { log.warn(LOG, 'the scene header could not be drawn', err); return ''; }
    }

    return {
        name: 'des-extras',
        mount(frame, current, c) { redraw = c && c.redraw ? c.redraw : null; header = ''; headerAt = -1; },
        unmount() { redraw = null; },
        renew: () => again(),
        heard(what) { if (what !== 'STREAM_TOKEN_RECEIVED') { header = ''; headerAt = -1; } },
        extrasHtml({ i, kind, m, streaming }) {
            if (kind === 'own' || !m || m.is_user || m.is_system) return null;
            let before = '';
            // the boxes with their die buttons; with the stats off a roll made earlier still shows, as it did, with nothing to press
            try { before = rollCardsHtmlForReply(i) || rollsForReply(i).map(roll => rollCardHtml(roll)).join(''); } catch (err) { log.warn(LOG, 'a roll could not be drawn', err); }
            let after = '';
            // The vital marks this reply reached (D233): under its words, as on SillyTavern's chat.
            if (!streaming) {
                try { if (vitalLimitsOn()) after = vitalEventsOf(m).map(vitalCardHtml).join(''); } catch (err) { log.warn(LOG, 'a vital box could not be drawn', err); }
            }
            // What this reply changed between people (docs/relationships-plan.md): a small line each, under its words.
            if (!streaming) {
                try {
                    const changes = getBondsConfig().chips ? bondChangesOfReply(i) : [];
                    if (changes.length) after += `<div class="dooms-bond-chips">${changes.map(ch => `<div class="dooms-bond-chip"><i class="fa-solid fa-people-arrows" aria-hidden="true"></i>${esc(describeChange(ch))}</div>`).join('')}</div>`;
                } catch (err) { log.warn(LOG, 'a relationship change could not be drawn', err); }
            }
            const chat = ctx().chat || [];
            // the Tracker side panel, while it can be swiped to, takes the header out of the chat (Dazia, 23 Dec 2026:
            // "enabling those would remove them from the main chat display")
            if (!streaming && i === newestReply(chat) && !headerElsewhere()) {
                if (headerAt !== i || !header) { header = sceneHeader(); headerAt = i; }
                after += header;
            }
            return { before, after };
        },
        /** DES's tracker or dice changed between replies: what is drawn is looked at again. */
        start() {
            win.addEventListener('dooms:present-changed', again);
            win.addEventListener(DICE_CHANGED_EVENT, again);
            win.addEventListener(BONDS_CHANGED_EVENT, (e) => { if (e && e.detail && e.detail.source === 'settings') again(); });
        },
    };
}
