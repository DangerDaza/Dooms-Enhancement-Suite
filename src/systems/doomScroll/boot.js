/*
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll start-up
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
 * The small, always-loaded half of Doom Scroll: the "Doom Scroll" choice in
 * the Bubble Style list, and loading the rest (its code and styles/doom-scroll.css)
 * only once it is on, so a player who never picks it pays nothing for it.
 *
 * Doom Scroll is a fourth bubble style next to Off, Discord and Cards, but it
 * is kept as its own setting (extensionSettings.doomScroll.on): while it is on,
 * chatBubbleMode is 'off', so DES's older bubbles do no work on SillyTavern's
 * hidden chat, and every check of chatBubbleMode elsewhere stays as it was.
 */

import { extensionSettings } from '../../core/state.js';
import { saveSettings } from '../../core/persistence.js';
import { ensureCss } from '../../core/cssLoader.js';

export const DOOM_SCROLL = 'doomscroll';

let running = null;    // the started Doom Scroll (index.js `initDoomScroll`), once it has been loaded
let loading = null;

const settings = () => {
    if (!extensionSettings.doomScroll || typeof extensionSettings.doomScroll !== 'object') extensionSettings.doomScroll = {};
    return extensionSettings.doomScroll;
};

export const doomScrollOn = () => settings().on === true;

/** What the Bubble Style list shows: 'doomscroll' while Doom Scroll is on, else DES's own bubble mode. */
export const bubbleChoice = () => (doomScrollOn() ? DOOM_SCROLL : (extensionSettings.chatBubbleMode || 'off'));

/** Loads and starts Doom Scroll once. */
function load() {
    if (running) return Promise.resolve(running);
    if (!loading) {
        loading = Promise.all([ensureCss('doom-scroll'), import('./index.js')])
            .then(([, mod]) => { running = mod.initDoomScroll(); return running; })
            .catch((err) => { loading = null; console.error('[Doom Scroll] could not start', err); throw err; });
    }
    return loading;
}

/** At DES's start: brings Doom Scroll up when it was left on. */
export function startDoomScroll() {
    if (doomScrollOn()) load().catch(() => {});
}

/**
 * A choice in the Bubble Style list. Answers the older bubble mode DES should
 * now use ('off' while Doom Scroll is on), for the caller to hand to
 * onChatBubbleModeChanged.
 * @param {string} value  'off', 'discord', 'cards' or 'doomscroll'
 */
export function chooseBubbleStyle(value) {
    const s = settings();
    if (value === DOOM_SCROLL) {
        s.on = true;
        extensionSettings.chatBubbleMode = 'off';
        saveSettings();
        load().then(r => r.setOn(true)).catch(() => {});
        return 'off';
    }
    const was = s.on;
    s.on = false;
    extensionSettings.chatBubbleMode = value;
    saveSettings();
    if (was && running) running.setOn(false);
    return value;
}

/** Whether Doom Scroll is on the page now. */
export const doomScrollUp = () => !!(running && running.isUp());

/** The running Doom Scroll, or null before it was ever turned on. */
export const doomScroll = () => running;

/** Puts Doom Scroll back after SillyTavern's own chat screen was asked for. */
export function showDoomScroll() {
    if (doomScrollOn()) load().then(r => r.showAgain()).catch(() => {});
}

/** Shows SillyTavern's own chat screen until Doom Scroll is asked for again. */
export function showSillyTavernChat() {
    if (running) running.ownScreen();
}

/**
 * The Mobile settings tab (template.html, data-accordion="mobile"): shows the choices as saved and keeps each change.
 * Safe to call each time the settings are drawn. The gestures read these as they happen, so nothing needs restarting.
 */
export function wireMobileSettings($ = globalThis.jQuery) {
    if (!$) return;
    const prefs = () => {
        const m = settings().mobile && typeof settings().mobile === 'object' ? settings().mobile : {};
        return { knock: m.knock !== false, swipes: m.swipes !== false, up: m.up !== false, back: m.back !== false, inChat: m.inChat === 'leave' ? 'leave' : 'stay' };
    };
    const keep = (change) => { settings().mobile = { ...prefs(), ...change }; saveSettings(); };
    const now = prefs();
    $('#rpg-toggle-mobile-knock').prop('checked', now.knock).off('change.dsMobile').on('change.dsMobile', function () { keep({ knock: $(this).prop('checked') }); });
    $('#rpg-toggle-mobile-swipes').prop('checked', now.swipes).off('change.dsMobile').on('change.dsMobile', function () { keep({ swipes: $(this).prop('checked') }); });
    $('#rpg-toggle-mobile-up').prop('checked', now.up).off('change.dsMobile').on('change.dsMobile', function () { keep({ up: $(this).prop('checked') }); });
    $('#rpg-toggle-mobile-back').prop('checked', now.back).off('change.dsMobile').on('change.dsMobile', function () {
        const on = $(this).prop('checked');
        keep({ back: on });
        if (!on && running && running.backOff) running.backOff();    // Back leaves as it used to, at once
    });
    wirePanelSettings($);
    // Rows or cards (Theme › Chat Bubbles, beside Bubble Style): it was in the bar over Doom Scroll, which is gone
    $('#rpg-ds-look').val(settings().look === 'cards' ? 'cards' : 'rows').off('change.dsMobile').on('change.dsMobile', function () {
        const look = $(this).val() === 'cards' ? 'cards' : 'rows';
        settings().look = look;
        saveSettings();
        if (running && running.view && running.view.setLook) running.view.setLook(look);
    });
    $('#rpg-mobile-back-in-chat').val(now.inChat).off('change.dsMobile').on('change.dsMobile', function () { keep({ inChat: $(this).val() === 'leave' ? 'leave' : 'stay' }); });
}

/**
 * The side panels' part of the Mobile tab: whether each side is panels or the Doom menu, and which side holds which
 * panel, in what order (panelPrefs.js). Drawn here, since the settings load before Doom Scroll is first turned on.
 */
function wirePanelSettings($) {
    import('./panelPrefs.js').then(({ PANELS, normalizePanels, whereIs, movePanel, shiftPanel }) => {
        const get = () => normalizePanels(settings().panels);
        const keep = (next) => {
            settings().panels = normalizePanels(next);
            saveSettings();
            draw();
            if (running && running.view && running.view.renew) running.view.renew();    // the chat shows again what a panel no longer takes
        };
        const esc = (v) => String(v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
        function draw() {
            const p = get();
            $('#rpg-mobile-panels-left').val(p.left.on ? 'on' : 'off');
            $('#rpg-mobile-panels-right').val(p.right.on ? 'on' : 'off');
            const order = [...p.left.list, ...p.right.list, ...PANELS.map(x => x.key).filter(k => !whereIs(p, k))];
            const rows = order.map((key) => {
                const panel = PANELS.find(x => x.key === key);
                const where = whereIs(p, key);
                const list = where ? p[where].list : [];
                const at = list.indexOf(key);
                const opts = [['left', 'Left'], ...(panel.left ? [] : [['right', 'Right']]), ['', 'Off']]
                    .map(([v, l]) => `<option value="${v}"${v === where ? ' selected' : ''}>${l}</option>`).join('');
                return `<div class="ds-panel-setup-row" data-panel="${esc(key)}">
                    <span class="ds-panel-setup-name"><b>${esc(panel.name)}</b><small>${esc(panel.about)}</small></span>
                    <select class="rpg-accordion-select ds-panel-setup-side" data-panel="${esc(key)}" aria-label="Side for ${esc(panel.name)}">${opts}</select>
                    <button type="button" class="ds-panel-setup-move" data-panel="${esc(key)}" data-by="-1" title="Earlier" aria-label="Move ${esc(panel.name)} earlier"${!where || at <= 0 ? ' disabled' : ''}>\u25B2</button>
                    <button type="button" class="ds-panel-setup-move" data-panel="${esc(key)}" data-by="1" title="Later" aria-label="Move ${esc(panel.name)} later"${!where || at >= list.length - 1 ? ' disabled' : ''}>\u25BC</button>
                </div>`;
            }).join('');
            $('#rpg-mobile-panels').html(rows);
        }
        $('#rpg-mobile-panels-left').off('change.dsPanels').on('change.dsPanels', function () { const p = get(); keep({ ...p, left: { ...p.left, on: $(this).val() === 'on' } }); });
        $('#rpg-mobile-panels-right').off('change.dsPanels').on('change.dsPanels', function () { const p = get(); keep({ ...p, right: { ...p.right, on: $(this).val() === 'on' } }); });
        $('#rpg-mobile-panels').off('.dsPanels')
            .on('change.dsPanels', '.ds-panel-setup-side', function () { keep(movePanel(get(), this.dataset.panel, $(this).val())); })
            .on('click.dsPanels', '.ds-panel-setup-move', function () { keep(shiftPanel(get(), this.dataset.panel, Number(this.dataset.by))); });
        draw();
    }).catch(err => console.error('[Doom Scroll] the side panels settings failed', err));
}
