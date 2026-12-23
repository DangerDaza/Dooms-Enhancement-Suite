/**
 * Chat saves, guarded (docs/long-shot-plan.md D237).
 *
 * 1. Every DES save of the chat in front goes through saveChatConditional
 *    and saveChatDebounced from here, not from SillyTavern directly. They
 *    skip the save while the chat has no messages and no `integrity`
 *    (SillyTavern is opening it, or its load failed), and an immediate save
 *    asked for one chat is skipped once another is in front.
 * 2. The save request itself is watched (installChatSaveGuard): a save of
 *    a scene's chat that did not come from a whole load, and would leave it
 *    empty or shorter than it was, is refused before it reaches the server.
 *    That covers SillyTavern's own empty save after a failed load, which no
 *    DES code makes. The file on disk stays as it was; the toast says so.
 */
import {
    chat,
    chat_metadata,
    saveChatConditional as stSaveChatConditional,
    saveChatDebounced as stSaveChatDebounced,
} from '../../../../../../script.js';
import { getContext } from '../../../../../extensions.js';
import { extensionSettings } from './state.js';
import { readSaveBody, saveVerdict, unsafeToSave, loadedWhole } from '../utils/chatSaveGuard.js';

let integritySeen = false;    // a whole load has been seen this session: SillyTavern sets `integrity`
let installed = false;
const refusedFiles = new Set();

function log(message, data = null) {
    try { console.warn(`[Dooms Tracker] [Chat save] ${message}`, data ?? ''); } catch (e) { /* no console */ }
}

function currentChatId() {
    try { return getContext().chatId; } catch (e) { return undefined; }
}

function metaNow() {
    if (chat_metadata && typeof chat_metadata === 'object') return chat_metadata;
    try { return getContext().chatMetadata || null; } catch (e) { return null; }
}

function chatNow() {
    if (Array.isArray(chat)) return chat;
    try { return getContext().chat || []; } catch (e) { return []; }
}

/** Notes that the chat in front came from a whole load (called on every chat change). */
export function noteChatLoaded() {
    if (loadedWhole(metaNow())) integritySeen = true;
}

/** Whether a DES save now would write an empty chat over the file. */
export function chatSaveUnsafe() {
    return unsafeToSave(chatNow(), metaNow());
}

/**
 * SillyTavern's saveChatConditional, skipped while the chat in front is
 * mid-load or failed to load, or (with `chatId`) once another chat is in
 * front.
 * @param {{ chatId?: string }} [options]
 */
export function saveChatConditional({ chatId } = {}) {
    if (chatId !== undefined && chatId !== currentChatId()) {
        log('a save for another chat was skipped', { asked: chatId, now: currentChatId() });
        return Promise.resolve();
    }
    if (chatSaveUnsafe()) {
        log('a save was skipped: the chat in front has no messages and did not finish loading', { chat: currentChatId() });
        return Promise.resolve();
    }
    return stSaveChatConditional();
}

/** SillyTavern's saveChatDebounced, skipped as saveChatConditional is. */
export function saveChatDebounced() {
    if (chatSaveUnsafe()) {
        log('a debounced save was skipped: the chat in front has no messages and did not finish loading', { chat: currentChatId() });
        return;
    }
    stSaveChatDebounced();
}

function isChatSaveUrl(input) {
    try {
        const url = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : String(input || ''));
        return /\/api\/chats\/save(?:[?#]|$)/.test(url);
    } catch (e) { return false; }
}

function warnRefused(v, save) {
    const file = String(save.file || '');
    const card = String(save.avatar || '').replace(/\.png$/i, '');
    console.warn(`[Dooms Tracker] Refused to save the scene chat "${file}" (${card}) with ${v.messages} message(s): it did not finish loading, and the file on disk has ${v.known || 'more'}. The file was left as it was.`, v.why);
    log(`refused an empty save of the scene chat "${file}"`, { card, why: v.why, messages: v.messages, known: v.known, scene: v.scene && v.scene.id });
    if (refusedFiles.has(file)) return;
    refusedFiles.add(file);
    try {
        toastr.error(
            `SillyTavern tried to save the scene "${(v.scene && v.scene.title) || file}" with ${v.messages} message${v.messages === 1 ? '' : 's'} after its chat failed to load. DES stopped it, so the file on disk is untouched. Reload the page before you play on. Backups are in data/default-user/backups (chat_${card.toLowerCase()}_*.jsonl).`,
            'Scene chat protected',
            { timeOut: 0, extendedTimeOut: 0, closeButton: true, preventDuplicates: true },
        );
    } catch (e) { /* no toastr (tests) */ }
}

/**
 * Watches SillyTavern's chat save requests and refuses the ones that would
 * empty a scene's chat (see the top of this file). Installed once, early
 * in the extension's start, before SillyTavern opens the last chat.
 */
export function installChatSaveGuard() {
    if (installed || typeof window === 'undefined' || typeof window.fetch !== 'function') return false;
    const original = window.fetch;
    const guarded = function (input, init) {
        try {
            if (isChatSaveUrl(input) && init && typeof init.body === 'string') {
                const save = readSaveBody(init.body);
                const v = save ? saveVerdict(save, extensionSettings.hub, { integritySeen }) : { ok: true };
                if (!v.ok) {
                    warnRefused(v, save);
                    // Answered as a save that went through: an error answer makes SillyTavern show its own error, or for
                    // an integrity answer reload the page. The toast above says what happened.
                    return Promise.resolve(new Response(JSON.stringify({ ok: true, refused: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                }
            }
        } catch (e) {
            console.warn('[Dooms Tracker] The chat save guard failed; the save went ahead:', e);
        }
        return original.apply(this, arguments);
    };
    window.fetch = guarded;
    installed = true;
    return true;
}
