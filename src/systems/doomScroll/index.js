/*
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll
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
 * Doom Scroll: SillyTavern's chat drawn as DES's own live chat view, standing
 * where SillyTavern's chat area was (that area, #sheld, is hidden while it is
 * up; SillyTavern's top bar and drawers stay over it).
 *
 * This is the one Doom Scroll file that knows DES and SillyTavern. Everything
 * else in this folder was copied from Dooms World Engine (docs/from-dwe.md)
 * and is handed what it needs from here:
 *   - the open chat (SillyTavern's own `chat` array, never a copy) through stChat.js,
 *   - the characters DES knows, as a "library" cast.js can match speakers in,
 *   - SillyTavern's DOMPurify for the model's own HTML (richHtml.js).
 *
 * Turned on by the chat bubble choice "Doom Scroll" (extensionSettings.doomScroll.on).
 * While it is on, DES's older bubbles are left off on SillyTavern's hidden chat.
 */

import { extensionSettings } from '../../core/state.js';
import { saveSettings, getActiveCharacterColors, getActiveKnownCharacters, getActiveBubbleFills } from '../../core/persistence.js';
import { resolvePortrait, resolveActiveUserName } from '../ui/portraitBar.js';
import { makeShell } from './shell.js';
import { makeStChat } from './stChat.js';
import { makeChapterView } from './chapterView.js';
import { makeFailWatch } from './replyFails.js';
import { makeNoticeReader } from './stNotices.js';
import { useCleaner, sillyTavernCleaner } from './richHtml.js';
import { normalizeLook } from './chapterScreens.js';
import { resolveThemeCss } from '../ui/themePalettes.js';
import { makeCastView } from './castView.js';
import { makeDesKeeper } from './castKeeper.js';
import { makeDesExtras } from './desExtras.js';
import { makeSidePages, NARROW } from './sidePages.js';
import { makeGestures, normalizeGesturePrefs } from './gestures.js';
import { makeClearView } from './clearView.js';
import { makePhoneBack, sillyTavernBack } from './phoneBack.js';
import { makePanels } from './panels.js';
import { makeVoiceTool } from './voiceTool.js';
import { isTouchDevice } from '../../utils/device.js';
import { knockMode } from '../../utils/fabGuard.js';
import { normalizePanels, inUse } from './panelPrefs.js';

const LOG = '[Doom Scroll]';

/** Doom Scroll's own settings, with what is missing filled in. */
export function doomScrollSettings() {
    const s = extensionSettings.doomScroll && typeof extensionSettings.doomScroll === 'object' ? extensionSettings.doomScroll : {};
    s.on = s.on === true;
    s.look = normalizeLook(s.look);
    extensionSettings.doomScroll = s;
    return s;
}

export const isDoomScrollOn = () => doomScrollSettings().on;

/** The Mobile settings tab's choices: the triple tap, the swipes and the phone's Back, each on until switched off. */
export const mobilePrefs = {
    get: () => normalizeGesturePrefs(doomScrollSettings().mobile),
    set: (value) => { doomScrollSettings().mobile = normalizeGesturePrefs(value); saveSettings(); },
};

/** Which side panels each side holds (the Mobile settings tab), and whether a side is panels or the Doom button's menu. */
export const panelPrefs = {
    get: () => normalizePanels(doomScrollSettings().panels),
    set: (value) => { doomScrollSettings().panels = normalizePanels(value); saveSettings(); },
};

/** Where in Doom Scroll a swipe from the right may start (the same places a swipe for Cast View may, sidePages.js). */
const SWIPES_ON = '#ds-root .ds-ch-scroll, #ds-root .ds-ch-head, #ds-root .ds-cv';
const NOT_ON = '.ds-cv-sheet, .ds-ch-drawer, .ds-ch-options, [role="dialog"]';
/** Where a swipe up for the Doom button's menu may start: the strip at the bottom (the row of faces, the message box's surround). */
const RISES_ON = '#ds-root .ds-cv:not(.ds-side), #ds-root .ds-ch-compose';
/** And how tall the strip at the very bottom of the screen is, in CSS pixels, from which a swipe up counts whatever it starts on. */
const RISE_STRIP = 160;
/** A tap's own late click lands up to most of a second after the finger is up: the Doom button's menu opens after it, or that click would shut it again. */
const OPEN_AFTER_MS = 450;
const QUIET_MS = 600;

/**
 * DES's Doom button menu (index.js `buildAllMenuItems`), as the triple tap, the swipe from the right and the phone's
 * Back reach it: through the button itself, whose click opens and shuts the menu.
 */
function makeFabMenu(win = window) {
    let pending = 0;
    let shutAt = 0;
    const button = () => document.getElementById('dooms-fab-settings');
    const isOpen = () => !!document.querySelector('#dooms-settings-fab .dooms-fab-menu.open');
    const shut = () => { if (!isOpen()) return false; button()?.click(); shutAt = Date.now(); return true; };
    function openSoon() {
        if (pending || isOpen() || !button()) return false;
        pending = win.setTimeout(() => { pending = 0; if (!isOpen()) button()?.click(); }, OPEN_AFTER_MS);
        return true;
    }
    return {
        openSoon,
        /** Three taps outside Doom Scroll's chat: the menu opens, or shuts when it was open. */
        knock: () => (isOpen() ? shut() : openSoon()),
        busy: () => !!pending || isOpen() || Date.now() - shutAt < QUIET_MS,
        back: () => shut(),
    };
}

const keyOf = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The characters DES knows, in the shape cast.js reads: { characters: [{ id, name, aliases, color, bubble, portrait, pictureOf }] }.
 * DES keeps characters by name, so a character's id here is its name.
 */
export function libraryFromDes() {
    const colors = getActiveCharacterColors() || {};
    const known = getActiveKnownCharacters() || {};
    const fills = getActiveBubbleFills() || {};
    const aliasMap = extensionSettings.characterAliases || {};
    const users = extensionSettings.userCharacters || {};
    const names = new Map();    // key → name as DES writes it
    for (const n of [...Object.keys(known), ...Object.keys(colors), ...Object.keys(aliasMap), ...Object.keys(users)]) {
        const k = keyOf(n);
        if (k && !names.has(k)) names.set(k, String(n).trim());
    }
    const characters = [];
    for (const name of names.values()) {
        const color = colors[name] || (users[name] && users[name].color) || '';
        characters.push({
            id: name,
            name,
            aliases: Array.isArray(aliasMap[name]) ? aliasMap[name].filter(a => typeof a === 'string') : [],
            color: /^#[0-9a-f]{6}$/i.test(color) ? color : '',
            bubble: { fill: !!fills[name] },
            portrait: '',
            pictureOf: () => resolvePortrait(name) || '',
        });
    }
    return { characters };
}

/** The player, as cast.js draws their own messages: the active DES user character when there is one, else SillyTavern's persona name. */
function playersNow(library, ctx) {
    const name = resolveActiveUserName() || ctx.name1 || '';
    if (!name) return [];
    const found = library.characters.find(c => keyOf(c.name) === keyOf(name));
    if (found) return [found];
    const users = extensionSettings.userCharacters || {};
    return [{ id: name, name, aliases: [], color: (users[name] && users[name].color) || '', bubble: {}, portrait: (users[name] && users[name].avatar) || '' }];
}

/** A short text that changes when anything about the characters that Doom Scroll draws changes. */
const signatureOf = (library, players) => JSON.stringify([
    library.characters.map(c => [c.name, c.color, c.bubble.fill, c.aliases.join('|')]),
    players.map(p => [p.name, p.color, p.portrait]),
]);

/**
 * Starts Doom Scroll. Safe to call once at startup whether or not it is on.
 * @returns {{ refresh(): void, ownScreen(): void, showAgain(): void, setOn(on: boolean): void, isUp(): boolean, back(): boolean, escape(): boolean, view: object }}
 */
export function initDoomScroll() {
    const ctx = () => SillyTavern.getContext();
    const purify = SillyTavern.libs?.DOMPurify || globalThis.DOMPurify;
    if (purify && typeof purify.sanitize === 'function') useCleaner(sillyTavernCleaner(purify));

    const fails = makeFailWatch({ notices: makeNoticeReader({ doc: document, win: window }) });
    const st = { chat: makeStChat(ctx, { log: console, fails }), userName: () => ctx().name1 };
    const shell = makeShell(document);
    let own = false;          // SillyTavern's own chat screen was asked for: stays until Doom Scroll is asked for again
    let signature = '';

    // Cast View: a column beside the chat (a row of faces on a phone), fed from DES's own tracker. On a phone a swipe from the left brings it in as a whole page.
    // The swipes, the triple tap and the side panels are a phone's or tablet's alone: never a computer's, even one with a
    // touch screen or a narrow window (Dazia, 24 Dec 2026)
    const touchScreen = () => isTouchDevice(window);
    const sidePages = makeSidePages({ win: window, allowed: touchScreen });
    const keeper = makeDesKeeper({ ctx, library: () => libraryFromDes() });
    const castView = makeCastView({
        keeper,
        pages: sidePages,
        play: { current: () => ({ library: libraryFromDes() }) },
        place: {
            // Always shown: the button that folded it was in the bar over the chat, which is gone (Dazia, 23 Dec 2026)
            get: () => true,
            set: () => {},
        },
    });

    // The side panels on a phone: the PCP Side panel (Cast View, above) and the rest (panels.js), in decks the settings set
    const panels = makePanels({ pages: sidePages });
    const deckUp = () => {
        const p = panelPrefs.get();
        sidePages.deck('left', p.left.on ? p.left.list : []);
        sidePages.deck('right', p.right.on ? p.right.list : []);
    };
    deckUp();

    const phoneWide = window.matchMedia ? window.matchMedia(NARROW) : null;
    const extras = makeDesExtras({ ctx, headerElsewhere: () => touchScreen() && !!(phoneWide && phoneWide.matches) && mobilePrefs.get().swipes && inUse(panelPrefs.get(), 'tracker') });    // DES's roll boxes and scene header, drawn in Doom Scroll's own chat
    extras.start();

    const view = makeChapterView({
        st,
        tools: [panels, castView, extras, makeVoiceTool({})],    // makeVoiceTool: DES's Voices, a Read aloud button on each message
        look: { get: () => doomScrollSettings().look, set: (v) => { doomScrollSettings().look = normalizeLook(v); saveSettings(); } },
        ownScreen: () => ownScreen(),
    });

    /** SillyTavern's open chat, as the view is handed it, or null when none is open. */
    function openChat() {
        const c = ctx();
        const group = c.groupId ? (c.groups || []).find(g => g.id === c.groupId) : null;
        const character = !group && c.characterId !== undefined && c.characterId !== null ? (c.characters || [])[c.characterId] : null;
        if (!group && !character) return null;
        const file = typeof c.getCurrentChatId === 'function' ? String(c.getCurrentChatId() || '') : String(c.chatId || '');
        if (!file) return null;
        const library = libraryFromDes();
        const players = playersNow(library, c);
        signature = signatureOf(library, players);
        return { key: `${group ? 'g' : 'c'}:${group ? group.id : character.avatar}:${file}`, name: group ? group.name : character.name, file, library, players };
    }

    /** Puts DES's active theme on the view (styles/doom-scroll.css reads these five). */
    function paint() {
        const root = shell.root();
        if (!root) return;
        const palette = resolveThemeCss(extensionSettings.theme, extensionSettings.customColors) || {};
        for (const k of ['bg', 'accent', 'text', 'highlight', 'border']) {
            if (palette[k]) root.style.setProperty(`--ds-theme-${k}`, palette[k]);
            else root.style.removeProperty(`--ds-theme-${k}`);
        }
    }

    function down() {
        view.unmount();
        if (shell.isOpen()) shell.hide();
    }

    /** The view's buttons, forms and switches are handed to it from one set of listeners on the root (as DWE's app does). */
    function wire(root) {
        if (root.dataset.wired) return;
        // A speaker's picture that can't be loaded shows their first letter instead of an empty box
        root.addEventListener('error', (e) => {
            const img = e.target;
            if (!img || img.tagName !== 'IMG' || !img.parentElement || !img.parentElement.classList.contains('ds-row-pic')) return;
            const letter = document.createElement('span');
            letter.className = 'ds-row-letter';
            letter.setAttribute('aria-hidden', 'true');
            letter.textContent = img.dataset.initial || '';
            img.replaceWith(letter);
        }, true);
        root.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-action]');
            if (!btn || btn.tagName === 'FORM') return;
            view.click(btn.dataset.action, btn);
        });
        root.addEventListener('submit', (e) => {
            const form = e.target.closest('form[data-action]');
            if (!form) return;
            e.preventDefault();    // never let a form reload SillyTavern's page
            view.submit(form.dataset.action, form);
        });
        root.addEventListener('change', (e) => {
            const input = e.target.closest('input[data-action]');
            if (input) view.change(input);
        });
        root.dataset.wired = '1';
    }

    /** Brings the page in line with the setting and SillyTavern's open chat. */
    function refresh() {
        try {
            if (!isDoomScrollOn() || own) { down(); return; }
            const open = openChat();
            if (!open) { down(); return; }    // SillyTavern's welcome screen, with no chat open, stays its own
            const root = shell.show();
            wire(root);
            paint();
            view.mount(root, open);
        } catch (err) {
            console.error(LOG, 'could not draw the chat; SillyTavern\'s own chat is shown instead', err);
            down();
        }
    }

    /** The characters or colours DES knows may have changed: the view takes them up only when something it draws did. */
    function charactersChanged() {
        if (!view.mounted()) return;
        const c = ctx();
        const library = libraryFromDes();
        const next = signatureOf(library, playersNow(library, c));
        if (next === signature) { view.renew(); return; }
        refresh();
        const open = openChat();
        if (open) view.renew(open);
    }

    function ownScreen() {
        own = true;
        down();
    }

    function showAgain() {
        own = false;
        refresh();
    }

    // Escape in Doom Scroll never leaves it, and only acts while the focus is in it, so Escape for one of DES's own windows is left to that window.
    shell.onEscape(() => { const root = shell.root(); if (root && root.contains(document.activeElement)) view.escape(); return true; });

    const c = ctx();
    const on = (name, fn) => { const type = c.eventTypes && c.eventTypes[name]; if (type) c.eventSource.on(type, fn); };
    on('CHAT_CHANGED', () => { refresh(); keeper.opened(); });
    on('MESSAGE_RECEIVED', () => { keeper.replied(); setTimeout(charactersChanged, 0); });    // DES's tracker may have named someone new or given them a colour
    on('CHARACTER_MESSAGE_RENDERED', () => setTimeout(charactersChanged, 0));
    on('SETTINGS_UPDATED', () => setTimeout(charactersChanged, 0));
    window.addEventListener('dooms:theme-applied', paint);
    window.addEventListener('dooms:present-changed', () => keeper.changed());    // DES's Present Characters list may have changed    // theme.js applyTheme: the theme or the UI setup changed

    // ─── The phone: gestures and Back (the Mobile settings tab) ─────────────
    const fabMenu = makeFabMenu();
    const narrow = window.matchMedia ? window.matchMedia(NARROW) : null;
    const clearView = makeClearView({ doc: document, win: window, castChat: () => view.mounted() && shell.isOpen(), menu: fabMenu });
    const gestures = makeGestures({
        doc: document, win: window, prefs: mobilePrefs,
        on: {
            // Long Shot's own triple tap set to "Opens the menu, no button" (D201) is then the one way to the Doom menu by a
            // tap, and it opens it itself (index.js mountKnock): the same three taps must not shut it again or clear the view.
            knock: (point) => touchScreen() && isDoomScrollOn() && knockMode(extensionSettings) !== 'menu' && clearView.knock(point),
            // A swipe up from the bottom strip (the row of faces, around the message box) opens the Doom button's menu
            // (Dazia, 23 Dec 2026: "a swipe up from the bottom to open the d menu fly out")
            up(target, from) {
                if (!touchScreen()) return;
                if (!view.mounted() || sidePages.which() || !target || typeof target.closest !== 'function') return;
                if (!target.closest('#ds-root') || target.closest(NOT_ON)) return;
                // from the bottom of the screen, whatever is there (Dazia: "change the swipe up to be just on the screen"),
                // or from the strip of faces and the message box's surround a little higher up
                const low = from && from.y >= window.innerHeight - RISE_STRIP;
                if (!low && !target.closest(RISES_ON)) return;
                fabMenu.openSoon();
            },
            swipe(dir, target) {
                if (!touchScreen()) return null;
                deckUp();
                const page = sidePages.swipe(dir, target);    // the side panels, each side's in turn
                if (page) return page;
                // A side switched to the Doom menu, or holding no panel, opens the Doom button's menu (Dazia, 23 Dec 2026:
                // "you should have the option to disable a side and just make it the doom menu")
                const from = dir === 'right' ? 'left' : 'right';
                if (sidePages.which() || sidePages.holds(from) || (narrow && !narrow.matches) || !view.mounted()) return null;
                if (!target || typeof target.closest !== 'function' || !target.closest(SWIPES_ON) || target.closest(NOT_ON)) return null;
                return { move() {}, end(through) { if (through) fabMenu.openSoon(); }, cancel() {} };
            },
        },
    });
    const phoneBack = makePhoneBack({
        win: window,
        enabled: () => isDoomScrollOn() && mobilePrefs.get().back && touchScreen(),
        on: {
            back() {
                if (clearView.back() || fabMenu.back() || sillyTavernBack(document)) return true;
                if (view.mounted() && view.back()) return true;
                if (own) { showAgain(); return true; }    // over SillyTavern's own chat, Back brings Doom Scroll up again
                return view.mounted() && mobilePrefs.get().inChat !== 'leave';
            },
            top: () => { try { toastr.info('Press Back again to leave SillyTavern.', '', { timeOut: 2500 }); } catch (e) { /* no toastr */ } },
        },
    });
    clearView.start();
    gestures.start();
    phoneBack.start();

    refresh();

    return {
        /** The Mobile settings tab switched the phone's Back off: our steps on the browser's history are walked back over now. */
        backOff: () => phoneBack.off(),
        refresh,
        ownScreen,
        showAgain,
        charactersChanged,
        /** Turns Doom Scroll on or off from DES's settings. */
        setOn(value) {
            doomScrollSettings().on = !!value;
            own = false;
            refresh();
        },
        /** Whether Doom Scroll is on the page now. */
        isUp: () => view.mounted(),
        back: () => view.back(),
        escape: () => view.escape(),
        view,
        castView,
    };
}
