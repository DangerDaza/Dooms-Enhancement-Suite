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

    // Cast View: a column beside the chat (a row of faces on a phone), fed from DES's own tracker.
    const keeper = makeDesKeeper({ ctx, library: () => libraryFromDes() });
    const castView = makeCastView({
        keeper,
        play: { current: () => ({ library: libraryFromDes() }) },
        place: {
            get: () => { try { const v = localStorage.getItem('ds-cast-open'); return v === null ? null : v === '1'; } catch (e) { return null; } },
            set: (v) => { try { localStorage.setItem('ds-cast-open', v ? '1' : '0'); } catch (e) { /* no storage */ } },
        },
    });

    const view = makeChapterView({
        st,
        tools: [castView],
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

    refresh();

    return {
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
