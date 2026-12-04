#!/usr/bin/env node
/**
 * The scene chat save guard (docs/long-shot-plan.md D237).
 *
 * §1 the rules (src/utils/chatSaveGuard.js): a save body read; a scene's
 *    record found by card and file; which saves are refused.
 * §2 in the sandbox (src/core/chatSave.js): DES's own saves skipped while
 *    the chat in front is empty and not loaded whole, and the watched save
 *    request: SillyTavern's empty save after a failed load (the 67-byte
 *    header of the report) refused over a scene's chat, everything else
 *    passed through.
 *
 * Usage:  node tools/chat-save-guard-test.mjs     (from the repo root)
 * Exit:   0 = pass, 1 = failure
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { countMessages, loadedWhole, readSaveBody, sceneForChat, saveVerdict, unsafeToSave } from '../src/utils/chatSaveGuard.js';
import { buildSandbox } from './sandbox.mjs';

let failures = 0;
const check = (label, cond, extra = '') => {
    if (cond) console.log(`pass  ${label}`);
    else { console.error(`FAIL  ${label}${extra ? '\n      ' + extra : ''}`); failures++; }
};

const hub = {
    worlds: {
        nc: {
            card: 'Narrator8.png',
            scenes: [
                { id: 's3', title: 'Nina Works the Rope', chat: 'Scene 3 - Nina Works the Rope', card: '', messages: 43 },
                { id: 's4', title: 'Own card', chat: 'Scene 4 - Own', card: 'Scene4.png', ownCard: true },
                { id: 's2', title: 'Gone', chat: 'Scene 2 - Gone', card: '', gone: true, messages: 10 },
            ],
        },
    },
};
const body = ({ avatar = 'Narrator8.png', file = 'Scene 3 - Nina Works the Rope', meta = {}, messages = 0, force = false } = {}) => JSON.stringify({
    ch_name: 'Narrator8',
    file_name: file,
    chat: [{ chat_metadata: meta, user_name: 'unused', character_name: 'unused' }, ...Array.from({ length: messages }, (_, i) => ({ name: 'x', is_user: i % 2 === 0, mes: `m${i}` }))],
    avatar_url: avatar,
    force,
});

console.log('§1 the rules');
check('messages are counted, the header is not', countMessages([{ mes: 'a' }, { mes: '' }, {}, null]) === 2 && countMessages(null) === 0);
check('a whole load is one with integrity', loadedWhole({ integrity: 'abc' }) && !loadedWhole({}) && !loadedWhole(null) && !loadedWhole({ integrity: '' }));
const read = readSaveBody(body({ messages: 2, meta: { integrity: 'x' } }));
check('a save body is read: card, file, header, messages', read && read.avatar === 'Narrator8.png' && read.file === 'Scene 3 - Nina Works the Rope' && read.messages === 2 && read.meta.integrity === 'x' && read.force === false);
check('a body that is not a chat save is not read', readSaveBody('nope') === null && readSaveBody(JSON.stringify({ chat: 'x' })) === null && readSaveBody(new Uint8Array(3)) === null);
check('the scene is found by its file on the world\'s narrator, any case, with or without .jsonl', sceneForChat(hub, 'Narrator8.png', 'scene 3 - nina works the rope.jsonl')?.scene.id === 's3');
check('a scene on its own card is found only under that card', sceneForChat(hub, 'Scene4.png', 'Scene 4 - Own')?.scene.id === 's4' && sceneForChat(hub, 'Narrator8.png', 'Scene 4 - Own') === null);
check('a chat of another card, or no scene\'s, or one marked gone, is no scene', sceneForChat(hub, 'Other.png', 'Scene 3 - Nina Works the Rope') === null && sceneForChat(hub, 'Narrator8.png', 'Just a chat') === null && sceneForChat(hub, 'Narrator8.png', 'Scene 2 - Gone') === null && sceneForChat(null, 'a', 'b') === null);

const the67 = readSaveBody('{"ch_name":"Narrator8","file_name":"Scene 3 - Nina Works the Rope","chat":[{"chat_metadata":{},"user_name":"unused","character_name":"unused"}],"avatar_url":"Narrator8.png","force":false}');
const v67 = saveVerdict(the67, hub);
check('the report\'s 67-byte save over a scene\'s chat is refused', v67.ok === false && v67.why === 'empty' && v67.known === 43 && v67.scene.id === 's3');
check('...over a scene on its own card with no count kept, too', saveVerdict(readSaveBody(body({ avatar: 'Scene4.png', file: 'Scene 4 - Own' })), hub).ok === false);
check('a greeting alone with no integrity is refused', saveVerdict(readSaveBody(body({ messages: 1 })), hub).ok === false);
check('fewer messages than the scene was last seen with, with no integrity, is refused', saveVerdict(readSaveBody(body({ messages: 5 })), hub).why === 'shorter');
check('any save with no integrity is refused once a whole load has been seen', saveVerdict(readSaveBody(body({ messages: 50 })), hub, { integritySeen: true }).why === 'not-loaded' && saveVerdict(readSaveBody(body({ messages: 50 })), hub).ok === true);
check('a save from a whole load passes, empty or not (a scene cleared by hand)', saveVerdict(readSaveBody(body({ meta: { integrity: 'x' } })), hub, { integritySeen: true }).ok === true && saveVerdict(readSaveBody(body({ meta: { integrity: 'x' }, messages: 2 })), hub).ok === true);
check('DES\'s own direct writes (force) pass: a new scene\'s file, a backup', saveVerdict(readSaveBody(body({ force: true })), hub, { integritySeen: true }).ok === true);
check('an empty save of a chat that is no scene\'s passes', saveVerdict(readSaveBody(body({ file: 'Just a chat' })), hub, { integritySeen: true }).ok === true && saveVerdict(null, hub).ok === true);
check('a DES save is unsafe only with no messages and no integrity', unsafeToSave([], {}) && !unsafeToSave([], { integrity: 'x' }) && !unsafeToSave([{ mes: 'a' }], {}));

console.log('\n§2 in the sandbox');
const { SANDBOX, DES } = buildSandbox();
if (!existsSync(`${DES}/src/core/chatSave.js`)) {
    console.error('FAIL: sandbox missing after load-check — cannot run.');
    process.exit(1);
}
globalThis.__DES_CHAT__ = [];
globalThis.__DES_CHAT_METADATA__ = {};
globalThis.__DES_SAVES__ = { debounced: 0, immediate: 0 };
const scriptStub = `${SANDBOX}/script.js`;
writeFileSync(scriptStub, readFileSync(scriptStub, 'utf8')
    .replace('export const chat_metadata = anything;', 'export const chat_metadata = globalThis.__DES_CHAT_METADATA__;')
    .replace('export const chat = anything;', 'export const chat = globalThis.__DES_CHAT__;')
    .replace('export const saveChatDebounced = anything;', 'export const saveChatDebounced = () => { globalThis.__DES_SAVES__.debounced++; };')
    .replace('export const saveChatConditional = anything;', 'export const saveChatConditional = async () => { globalThis.__DES_SAVES__.immediate++; };'));
const extStub = `${SANDBOX}/scripts/extensions.js`;
writeFileSync(extStub, readFileSync(extStub, 'utf8')
    .replace('export const getContext = anything;', 'export const getContext = () => globalThis.__DES_CTX__;'));
const anything = new Proxy(function () {}, {
    get(t, p) {
        if (p === Symbol.toPrimitive) return () => 'stub';
        if (p === 'then') return undefined;
        if (p === Symbol.iterator) return function* () {};
        return anything;
    },
    apply() { return anything; },
    construct() { return {}; },
});
globalThis.__DES_ANYTHING__ = anything;
globalThis.__DES_CTX__ = { chat: globalThis.__DES_CHAT__, chatMetadata: globalThis.__DES_CHAT_METADATA__, chatId: 'Scene 3 - Nina Works the Rope' };
globalThis.window = globalThis;
globalThis.document = anything;
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.jQuery = anything;
globalThis.$ = anything;
const toasts = [];
globalThis.toastr = { info: (m) => toasts.push(['info', m]), warning: (m) => toasts.push(['warning', m]), success: (m) => toasts.push(['success', m]), error: (m) => toasts.push(['error', m]) };
const sent = [];
globalThis.fetch = async (url, init) => { sent.push({ url, body: init && init.body }); return new Response('{"ok":true}', { status: 200 }); };
const realWarn = console.warn;
console.warn = () => {};

const state = await import(pathToFileURL(`${DES}/src/core/state.js`).href);
state.extensionSettings.hub = JSON.parse(JSON.stringify(hub));
const cs = await import(pathToFileURL(`${DES}/src/core/chatSave.js`).href);
const meta = globalThis.__DES_CHAT_METADATA__;
const list = globalThis.__DES_CHAT__;

// DES's own saves while the chat is being opened: empty, no integrity.
await cs.saveChatConditional();
cs.saveChatDebounced();
check('DES saves nothing while the chat in front is empty and not loaded whole', globalThis.__DES_SAVES__.immediate === 0 && globalThis.__DES_SAVES__.debounced === 0 && cs.chatSaveUnsafe() === true);
meta.integrity = 'loaded';
await cs.saveChatConditional();
cs.saveChatDebounced();
check('...and saves once it is (an empty chat loaded whole is saved)', globalThis.__DES_SAVES__.immediate === 1 && globalThis.__DES_SAVES__.debounced === 1);
await cs.saveChatConditional({ chatId: 'another chat' });
check('an immediate save asked for another chat is skipped', globalThis.__DES_SAVES__.immediate === 1);
await cs.saveChatConditional({ chatId: 'Scene 3 - Nina Works the Rope' });
check('...and one asked for the chat in front goes ahead', globalThis.__DES_SAVES__.immediate === 2);
delete meta.integrity;
list.push({ mes: 'hello' });
cs.saveChatDebounced();
check('a chat with messages is saved whatever its metadata', globalThis.__DES_SAVES__.debounced === 2);
list.length = 0;

// The watched request.
check('the guard installs once', cs.installChatSaveGuard() === true && cs.installChatSaveGuard() === false);
const post = (b) => window.fetch('/api/chats/save', { method: 'POST', headers: {}, body: b, cache: 'no-cache' });
const r1 = await post('{"ch_name":"Narrator8","file_name":"Scene 3 - Nina Works the Rope","chat":[{"chat_metadata":{},"user_name":"unused","character_name":"unused"}],"avatar_url":"Narrator8.png","force":false}');
const j1 = await r1.json();
check('SillyTavern\'s empty save over the scene never reaches the server, and is answered as saved', sent.length === 0 && r1.ok === true && j1.refused === true);
check('the player is told once, with where the backups are', toasts.filter(t => t[0] === 'error').length === 1 && /backups/.test(toasts[0][1]) && /chat_narrator8_/.test(toasts[0][1]));
await post(body({ messages: 0 }));
check('a second refusal of the same file does not toast again', sent.length === 0 && toasts.filter(t => t[0] === 'error').length === 1);
await post(body({ meta: { integrity: 'x' }, messages: 44 }));
await post(body({ file: 'Just a chat' }));
await post(body({ force: true }));
await window.fetch('/api/chats/get', { method: 'POST', body: '{}' });
check('a whole save, another chat\'s, a forced one and any other request go through', sent.length === 4);
cs.noteChatLoaded();    // no integrity in front: nothing seen yet
await post(body({ messages: 50 }));
check('a longer save with no integrity goes through before any whole load has been seen', sent.length === 5);
meta.integrity = 'loaded';
cs.noteChatLoaded();
delete meta.integrity;
await post(body({ messages: 50 }));
check('...and is refused once one has', sent.length === 5);
const compressed = new Uint8Array([31, 139, 8]);
await window.fetch('/api/chats/save', { method: 'POST', body: compressed });
check('a compressed body (a large save) goes through untouched', sent.length === 6 && sent[5].body === compressed);

console.warn = realWarn;
console.log(failures === 0 ? '\nAll chat save guard checks pass' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
