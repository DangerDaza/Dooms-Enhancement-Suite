#!/usr/bin/env node
/**
 * The Hub in the chat (docs/hub-plan.md D113–D133): a card bound to a
 * world, a scene's file written whole and opened (the loaders finding every
 * store in its header), two replies played, End (the recap, Canon over the
 * scene, the advancer, the sealed snapshot), a second scene after a gap
 * (the world moved first; the brief carrying last time; the ledger and the
 * quests kept), set aside, resume, reopen, a chat gone, the records
 * refreshed from the card's chats, a plain chat untouched, the chat
 * changing under End, Live World off.
 *
 * Usage:  node tools/hub-flow-test.mjs     (from the repo root)
 * Exit:   0 = pass, 1 = failure
 *
 * Same sandbox as tools/canon-flow-test.mjs. SillyTavern's chat calls are
 * reached through the context, so the test puts real functions on it: the
 * save endpoint records the files, "open" swaps the chat and its metadata
 * for the file's and runs DES's own loaders, as a chat change would.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { buildSandbox } from './sandbox.mjs';

const { SANDBOX, DES } = buildSandbox();
if (!existsSync(`${DES}/src/systems/features/hub.js`)) {
    console.error('FAIL: sandbox missing after load-check — cannot run.');
    process.exit(1);
}

globalThis.__DES_CHAT__ = [];
globalThis.__DES_CHAT_METADATA__ = {};
globalThis.__DES_SLOTS__ = {};
globalThis.__DES_SAVES__ = { debounced: 0, immediate: 0 };
const scriptStub = `${SANDBOX}/script.js`;
const before = readFileSync(scriptStub, 'utf8');
const patched = before
    .replace('export const chat_metadata = anything;', 'export const chat_metadata = globalThis.__DES_CHAT_METADATA__;')
    .replace('export const chat = anything;', 'export const chat = globalThis.__DES_CHAT__;')
    .replace('export const setExtensionPrompt = anything;', 'export const setExtensionPrompt = (key, value, position, depth, scan, role) => { globalThis.__DES_SLOTS__[key] = { value, position, depth, role }; };')
    .replace('export const extension_prompt_roles = anything;', 'export const extension_prompt_roles = { SYSTEM: 0, USER: 1, ASSISTANT: 2 };')
    .replace('export const extension_prompt_types = anything;', 'export const extension_prompt_types = { IN_PROMPT: 0, IN_CHAT: 1 };')
    .replace('export const saveChatDebounced = anything;', 'export const saveChatDebounced = () => { globalThis.__DES_SAVES__.debounced++; };')
    .replace('export const saveChatConditional = anything;', 'export const saveChatConditional = async () => { globalThis.__DES_SAVES__.immediate++; if (globalThis.__DES_PERSIST__) globalThis.__DES_PERSIST__(); };')
    .replace('export const getRequestHeaders = anything;', 'export const getRequestHeaders = () => ({});')
    .replace('export const user_avatar = anything;', "export const user_avatar = 'jordan.png';")
    + '\nexport let is_send_press = false;\nexport const __setSendPress = (v) => { is_send_press = v; };\n'
    + '\nexport let amount_gen = 350;\nexport const __setAmountGen = (v) => { amount_gen = v; };\n'
    // SillyTavern's own record of the card in front (what a reload comes back to), told by name (D202).
    + 'export const setActiveCharacter = (a) => { (globalThis.__DES_ACTIVE__ = globalThis.__DES_ACTIVE__ || []).push(a); };\n'
    + 'export const closeCurrentChat = async () => (typeof globalThis.__DES_CLOSE_CHAT__ === "function" ? globalThis.__DES_CLOSE_CHAT__() : false);\n';
if (patched === before || !patched.includes('getRequestHeaders = () => ({})')) { console.error('FAIL: the script stub was not patched (an import changed name?)'); process.exit(1); }
writeFileSync(scriptStub, patched);
const extStub = `${SANDBOX}/scripts/extensions.js`;
writeFileSync(extStub, readFileSync(extStub, 'utf8').replace('export const getContext = anything;', 'export const getContext = () => globalThis.__DES_CTX__;'));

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
const chat = globalThis.__DES_CHAT__;
const meta = globalThis.__DES_CHAT_METADATA__;
const saves = globalThis.__DES_SAVES__;

// ── SillyTavern as the test plays it: cards, chat files, the open ──────
const files = new Map();      // file name -> { header, messages, avatar }
const calls = [];             // every fetch
const ctxTarget = {
    chat, chat_metadata: meta, name1: 'Jordan', name2: 'Mara Vane', chatId: 'Mara Vane - 2026-11-02@20h00m00s000ms', user_avatar: '',
    characters: [{ name: 'Mara Vane', avatar: 'Mara Vane.png', chat: 'Mara Vane - 2026-11-02@20h00m00s000ms' }, { name: 'Someone Else', avatar: 'Someone Else.png', chat: 'x' }],
    characterId: 0, groupId: null,
    selectCharacterById: async (i) => { ctxTarget.characterId = i; ctxTarget.name2 = ctxTarget.characters[i].name; ctxTarget.chatId = ctxTarget.characters[i].chat; opens.push(`select:${i}`); },
    openCharacterChat: async (file) => { opens.push(`open:${file}`); await openFile(file); },
    getCurrentChatId: () => ctxTarget.chatId,
    reloadCurrentChat: async () => {},
    renameChat: async () => {},
    saveChat: async () => { saves.immediate++; persist(); },
    getCharacters: async () => {},
    unshallowCharacter: async () => {},
    tags: [], tagMap: {},    // SillyTavern's tags and which card has which (D209)
};
const opens = [];
/** SillyTavern's save: the chat in front written to its file, metadata and messages. */
function persist() {
    const f = files.get(ctxTarget.chatId);
    if (!f) return;
    f.header = { ...f.header, chat_metadata: JSON.parse(JSON.stringify(meta)) };
    f.messages = JSON.parse(JSON.stringify(chat));
}
globalThis.__DES_PERSIST__ = persist;
globalThis.__DES_CTX__ = new Proxy(ctxTarget, { get: (t, p) => (p in t ? t[p] : anything) });
globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.document = anything;
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 8, maxTouchPoints: 0 }, configurable: true });
globalThis.jQuery = anything;
globalThis.$ = anything;
globalThis.toastr = anything;
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
globalThis.dispatchEvent = () => true;
const userFiles = new Map();    // SillyTavern's user files (D206): name -> text
globalThis.fetch = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : {};
    calls.push({ url, body });
    if (url === '/api/files/upload') {
        // SillyTavern's own route: a name of letters, digits, dashes, underscores and dots, the data as base64.
        if (globalThis.__DES_FILES_DOWN__ || !/^[a-zA-Z0-9_\-.]+$/.test(String(body.name || '')) || !body.data) return { ok: false, status: 400, json: async () => ({}), text: async () => 'refused' };
        userFiles.set(body.name, Buffer.from(body.data, 'base64').toString('utf8'));
        return { ok: true, status: 200, json: async () => ({ path: `user/files/${body.name}` }), text: async () => '' };
    }
    if (typeof url === 'string' && url.startsWith('/user/files/')) {
        const name = decodeURIComponent(url.slice('/user/files/'.length));
        if (globalThis.__DES_FILES_DOWN__ || !userFiles.has(name)) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
        return { ok: true, status: 200, json: async () => JSON.parse(userFiles.get(name)), text: async () => userFiles.get(name) };
    }
    if (url === '/api/files/delete') {
        const name = String(body.path || '').replace(/^user\/files\//, '');
        if (!userFiles.has(name)) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
        userFiles.delete(name);
        return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
    }
    if (url === '/api/chats/save') {
        if (globalThis.__DES_CHAT_SAVE_FAILS__) return { ok: false, status: 500, json: async () => ({}), text: async () => 'no' };
        files.set(body.file_name, { header: body.chat[0], messages: body.chat.slice(1), avatar: body.avatar_url, chName: body.ch_name });
        return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
    }
    if (url === '/api/characters/chats') {
        const list = {};
        for (const [name, f] of files) if (f.avatar === body.avatar_url) list[name] = { file_name: `${name}.jsonl`, file_id: name, ...(body.metadata ? { chat_metadata: f.header.chat_metadata } : {}) };
        if (!Object.keys(list).length) return { ok: true, status: 200, json: async () => ({ error: true }) };    // a card never opened: no chats folder
        return { ok: true, status: 200, json: async () => list };
    }
    if (url === '/api/chats/get') {
        // SillyTavern's own route: the header and the messages of the file under the card's avatar; nothing when it is not there.
        const f = files.get(String(body.file_name || ''));
        const data = f && f.avatar === body.avatar_url ? [f.header, ...f.messages] : [];
        return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(data)) };
    }
    if (url === '/api/chats/delete') {
        // SillyTavern's own route: the file named with its extension, under the card's avatar; 400 when it is not there.
        const name = String(body.chatfile || '').replace(/\.jsonl$/i, '');
        const f = files.get(name);
        if (globalThis.__DES_DELETE_FAILS__ || !f || f.avatar !== body.avatar_url) return { ok: false, status: 400, json: async () => ({}), text: async () => '' };
        files.delete(name);
        opens.push(`delete:${name}`);
        return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' };
    }
    if (url === '/api/characters/merge-attributes') {
        const card = ctxTarget.characters.find(c => c.avatar === body.avatar);
        if (!card) return { ok: false, status: 400, json: async () => ({}), text: async () => '' };
        opens.push(`point:${body.avatar}:${body.chat}`);
        return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
    }
    if (url === '/api/characters/create') {
        // SillyTavern's own route: the file is named after the card, with a number where that name is taken; what it was sent is kept.
        if (globalThis.__DES_CREATE_FAILS__) return { ok: false, status: 500, json: async () => ({}), text: async () => 'no' };
        let base = String(body.ch_name);
        for (let k = 1; ctxTarget.characters.some(c => c.avatar === `${base}.png`); k++) base = `${body.ch_name}${k}`;
        ctxTarget.characters.push({ name: body.ch_name, avatar: `${base}.png`, chat: `${body.ch_name} - new`, data: { creator_notes: body.creator_notes, alternate_greetings: body.alternate_greetings }, description: body.description, first_mes: body.first_mes });
        return { ok: true, status: 200, text: async () => `${base}.png`, json: async () => ({}) };
    }
    if (url === '/api/characters/delete') {
        // SillyTavern's own route: the card goes, and its chats with it when asked. Its list is read again by the one who asked:
        // here the card in front keeps its place in the list by its avatar, as SillyTavern's getCharacters keeps it.
        const i = ctxTarget.characters.findIndex(c => c.avatar === body.avatar_url);
        if (globalThis.__DES_CARD_DELETE_FAILS__ || i < 0) return { ok: false, status: 400, json: async () => ({}), text: async () => '' };
        if (ctxTarget.characterId === i) throw new Error('the card in front was deleted: SillyTavern would reload the page');
        if (body.delete_chats) for (const [name, f] of [...files]) if (f.avatar === body.avatar_url) files.delete(name);
        const front = ctxTarget.characterId !== undefined && ctxTarget.characterId !== null ? ctxTarget.characters[ctxTarget.characterId] : null;
        ctxTarget.characters.splice(i, 1);
        if (front) ctxTarget.characterId = ctxTarget.characters.indexOf(front);
        opens.push(`delete-card:${body.avatar_url}`);
        return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

const state = await import(`${DES}/src/core/state.js`);
const { extensionSettings } = state;    // the tracker singletons are read through `state`: a chat load reassigns them
const persistence = await import(`${DES}/src/core/persistence.js`);
const lwUtils = await import(`${DES}/src/utils/liveWorld.js`);
const lw = await import(`${DES}/src/systems/features/liveWorld.js`);
// A new chat begins in the blank world (D216). These flows were written when a setting chose the world a new chat
// begins in; that choice is given here, so that they still open chats in the worlds they are about.
lw.__setNewChatWorld(() => (extensionSettings.liveWorld && extensionSettings.liveWorld.pack) || '');
const cn = await import(`${DES}/src/systems/features/canon.js`);
const inv = await import(`${DES}/src/systems/features/inventory.js`);
const hub = await import(`${DES}/src/systems/features/hub.js`);
const hubUtils = await import(`${DES}/src/utils/hub.js`);

let failures = 0;
const check = (label, cond, extra = '') => {
    if (cond) { console.log(`pass  ${label}`); }
    else { console.error(`FAIL  ${label}${extra ? '\n      ' + extra : ''}`); failures++; }
};
const user = (mes) => ({ is_user: true, name: 'Jordan', mes, extra: {} });
const ai = (mes) => ({ is_user: false, name: 'Mara Vane', mes, swipe_id: 0, swipes: [mes], extra: {} });
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const resetMeta = () => { for (const k of Object.keys(meta)) delete meta[k]; };

/** The loaders a chat change runs, in index.js's order. */
async function loaders() {
    persistence.loadChatData();
    inv.onInventoryChatChanged();
    await lw.onWorldChatChanged();
    cn.onCanonChatChanged();
    hub.onHubChatChanged();
}
/** SillyTavern opening a chat file: its header is the metadata, its messages the chat. */
async function openFile(file) {
    const f = files.get(file);
    if (!f) throw new Error(`no such chat: ${file}`);
    resetMeta();
    Object.assign(meta, JSON.parse(JSON.stringify(f.header.chat_metadata)));
    chat.length = 0;
    chat.push(...JSON.parse(JSON.stringify(f.messages)));
    ctxTarget.chatId = file;
    ctxTarget.characters[ctxTarget.characterId].chat = file;
    await loaders();
}
/** A chat that is not a scene: a plain greeting on the card. */
async function openPlain(name = 'Mara Vane - plain') {
    resetMeta();
    chat.length = 0;
    chat.push(ai('Hello, traveller.'));
    ctxTarget.chatId = name;
    await loaders();
}

const example = { ...JSON.parse(readFileSync(new URL('../worldpacks/example.json', import.meta.url), 'utf8')), id: 'harbourside' };
const elsewhere = { ...example, id: 'elsewhere', name: 'Elsewhere', description: 'A second world.' };
extensionSettings.enabled = true;
extensionSettings.generationMode = 'together';
extensionSettings.connectionProfile = '';
extensionSettings.userCharacters = {};
extensionSettings.perChatCharacterTracking = true;
extensionSettings.characterInjection = { 'Old Marit': { description: 'Keeps the Anchor; a net-mender with debts.', lorebook: '' } };
extensionSettings.liveWorld = { ...lwUtils.defaultLiveWorldConfig(), enabled: true, pack: 'blank', every: 50, customPacks: { harbourside: JSON.stringify(example), elsewhere: JSON.stringify(elsewhere) } };
extensionSettings.canon = { enabled: true, every: 50, recentMessages: 6, inject: true, depth: 3, role: 'system', maxChars: 1500 };
// Every scene a chat on the world's one narrator card (D114), which is what the sections below were written for; §27 is the
// other way, a card for every scene (D209), which is what a new install does.
extensionSettings.hub = { ...(extensionSettings.hub || {}), sceneCards: false };
extensionSettings.quests = { main: 'None', optional: [] };
hub.__setHubTiming({ idleStepMs: 5, idleMaxMs: 200, retryMs: 10, rateMs: 120 });
// The lorebooks, as SillyTavern keeps them (D189): a shelf of books by name, the ones switched on, and what was filed where.
// A book filed with a campaign is switched on only while `campaignOn` says the campaign is (it is off until §17).
const shelf = new Map();
const booksOn = new Set();
const filed = [];
let campaignOn = false;
const shelfApi = {
    names: async () => [...shelf.keys()],
    load: async (name) => shelf.get(name) || null,
    save: async (name, data) => { shelf.set(name, data); },
    create: async (name) => { shelf.set(name, { entries: {} }); },
    entry: async (name, data) => { const ids = Object.keys(data.entries).map(Number); const uid = ids.length ? Math.max(...ids) + 1 : 0; data.entries[uid] = { uid, key: [], keysecondary: [], comment: '', content: '', constant: false, disable: false, order: 100, position: 0 }; return data.entries[uid]; },
    active: async (name) => booksOn.has(name),
    file: async (campaignId, name) => { filed.push([campaignId || '', name]); if (campaignId && extensionSettings.lorebook && extensionSettings.lorebook.campaigns[campaignId]) extensionSettings.lorebook.campaigns[campaignId].books.push(name); if (!campaignId || campaignOn) booksOn.add(name); },
};
hub.__setBookApi(shelfApi);
await openPlain();

console.log('\n§1 the store and the card');
{
    check('the worlds the hub can play: the user\'s own', JSON.stringify(hub.hubWorldIds()) === '["harbourside","elsewhere"]');
    check('no card yet: not a scene, no status', !hub.isScene() && hub.worldEntry('harbourside') === null);
    const b = hub.bindCard('harbourside', 'Mara Vane.png');
    check('a card bound to a world; the same again changes nothing', b.ok && b.changed && hub.bindCard('harbourside', 'Mara Vane.png').changed === false && hub.cardOf('harbourside').index === 0 && hub.cardOf('harbourside').name === 'Mara Vane');
    const other = hub.bindCard('elsewhere', 'Mara Vane.png');
    check('one card narrates one world: a card bound elsewhere is refused', !other.ok && other.reason === 'bound-elsewhere' && other.world === 'harbourside');
    const made = await hub.makeNarratorCard('elsewhere');
    const create = calls.find(c => c.url === '/api/characters/create');
    check('Make a narrator card: the create call with the world\'s name and no greeting, then bound', made.ok && made.avatar === 'Narrator of Elsewhere.png' && create && create.body.ch_name === 'Narrator of Elsewhere' && create.body.first_mes === '' && create.body.description.includes('A second world.') && hub.cardOf('elsewhere').name === 'Narrator of Elsewhere', JSON.stringify(made));
    const lines = await hub.hubStatusLines();
    check('a status line per world', lines.length === 2 && lines[0].line.startsWith('Harbourside: narrated by Mara Vane; 0 chapters played; no chapter ended yet.'), JSON.stringify(lines));
    check('a plain chat on the bound card is not a scene; End is refused', !hub.isScene() && (await hub.prepareEnd()).reason === 'not-scene' && (await hub.commitEnd({})).reason === 'not-scene');
}

console.log('\n§2 the first scene');
let firstFile = '';
{
    let openersPrompt = null;
    hub.__setOpenersTransport(async (prompt) => { openersPrompt = prompt; return '```json\n{"when":{"date":"Day 1","time":"dusk"},"openers":[{"title":"The queue","text":"The Anchor is loud tonight. Old Marit looks up from her net. What do you do?","who":["Old Marit"]},{"title":"A quiet corner","text":"Rain drums the shutters. Marit waves you to the back room.","who":["Old Marit"]},{"title":"The stranger","text":"A stranger blocks the door. Marit shakes her head at you.","who":["Old Marit"]}]}\n```'; });
    const p = await hub.prepareScene({ worldId: 'harbourside', seed: { kind: 'place', id: 'the-anchor', label: 'The Anchor' }, place: { id: 'the-anchor' }, cast: ['Old Marit', 'Jordan'], gap: { id: 'now' }, note: 'find the ring' });
    check('prepared: three openers, when, the place and its region, the cast without the player', p.ok && p.openers.length === 3 && p.when.date === 'Day 1' && p.place.label === 'The Anchor, a tavern' && p.place.region && p.cast.length === 1 && p.cast[0] === 'Old Marit' && p.errors.length === 0, JSON.stringify(p));
    check('the request: the world, the spot, the person\'s Workshop line, the seed, the wish; no ledger and no last time yet', openersPrompt && openersPrompt.user.includes('World: Harbourside') && openersPrompt.user.includes('Where the scene opens: The Anchor, a tavern (') && openersPrompt.user.includes('Old Marit: Keeps the Anchor; a net-mender with debts.') && openersPrompt.user.includes('What Jordan says happens next (their own words; they come first):\nfind the ring\n') && openersPrompt.system.includes('"where": "<the place the scene opens in, a few words>"') && !openersPrompt.user.includes('[CANON') && !openersPrompt.user.includes('Last time'), openersPrompt && openersPrompt.user);
    check('a second Start while one is pending replaces it; the first token is cancelled', (await hub.commitScene(p.token - 1, {})).reason === 'cancelled' && hub.pendingStart().token === p.token);
    const r = await hub.commitScene(p.token, { choice: 1 });
    firstFile = r.file;
    const saved = files.get(firstFile);
    check('committed: the file written under the card as "Scene 1 - A quiet corner", the record open, the chat opened', r.ok && r.file === 'Scene 1 - A quiet corner' && saved && saved.avatar === 'Mara Vane.png' && saved.chName === 'Mara Vane' && r.scene.id === 's1' && opens.includes('open:Scene 1 - A quiet corner') && !opens.some(o => o.startsWith('select')), JSON.stringify({ r, opens }));
    const h = saved.header.chat_metadata;
    check('the header: a world state seeded from the pack and marked seeded; the mark with its file and the brief; tainted; the persona locked; no scenario override; an integrity id; the two unused names', h.dooms_world && h.dooms_world.pack === 'harbourside' && h.dooms_world.seeded === true && h.dooms_hub.scene === 's1' && h.dooms_hub.world === 'harbourside' && h.dooms_hub.file === firstFile && h.tainted === true && h.persona === 'jordan.png' && !('scenario' in h) && h.dooms_hub.brief.startsWith('[SCENE BRIEF: Harbourside, scene 1.') && h.dooms_hub.brief.includes('Where: The Anchor, a tavern (') && h.dooms_hub.brief.includes('When: Day 1, dusk.') && h.dooms_hub.brief.includes('Who is here: Old Marit: Keeps the Anchor; a net-mender with debts.') && h.dooms_hub.brief.includes('Jordan wants: find the ring') && typeof h.integrity === 'string' && saved.header.user_name === 'unused', h.dooms_hub.brief);
    check("with no saved Author's Note marked Always, the chapter's note is left to SillyTavern", !('note_prompt' in h));
    const t = h.dooms_tracker;
    const chars = JSON.parse(t.committedTrackerData.characterThoughts).characters;
    const box = JSON.parse(t.lastGeneratedData.infoBox);
    check('the tracker seeded: the cast present, the place and the date in the info box, the quests empty', chars.length === 1 && chars[0].name === 'Old Marit' && box.location.value === 'The Anchor, a tavern' && box.date.value === 'Day 1' && box.time.start === 'dusk' && t.quests.main === 'None', t.lastGeneratedData.infoBox);
    const m = saved.messages[0];
    check('the first message: the chosen opener in front, the other two as swipes, the tracker data on each, the mark on it', saved.messages.length === 1 && m.name === 'Mara Vane' && m.mes.startsWith('Rain drums') && m.swipes.length === 3 && m.swipes[1].startsWith('The Anchor is loud') && m.extra.dooms_tracker_swipes[2].infoBox === t.lastGeneratedData.infoBox && m.extra.dooms_hub.opener === true, JSON.stringify(m).slice(0, 200));
    check('the chat in front is the scene: the mark read, the record found, the loaders found their stores (the world from the header, the ledger empty)', hub.isScene() && hub.currentScene().scene.status === 'open' && hub.currentScene().worldId === 'harbourside' && lw.getWorldState() && lw.getWorldState().pack === 'harbourside' && lw.getActivePack().name === 'Harbourside' && cn.getCanon() && cn.getCanon().entries.length === 0 && meta.dooms_hub.scene === 's1');
    check('the info box in memory is the seeded one', JSON.parse(state.lastGeneratedData.infoBox).location.value === 'The Anchor, a tavern' && JSON.parse(state.committedTrackerData.characterThoughts).characters[0].name === 'Old Marit');
    // The tracker's own handler runs on the first-message event and overwrites the opener's swipe entry with nulls; the hub puts the seed back.
    chat[0].extra.dooms_tracker_swipes = { 0: { quests: null, infoBox: null, characterThoughts: null, player: null } };
    hub.onHubMessageReceived(0, 'first_message');
    check('the first-message event: the seed is back on every swipe of the opener and in the singletons, saved at once', chat[0].extra.dooms_tracker_swipes[0].infoBox === t.lastGeneratedData.infoBox && chat[0].extra.dooms_tracker_swipes[2].characterThoughts === t.lastGeneratedData.characterThoughts && chat[0].swipe_info[1].extra.dooms_tracker_swipes[1].infoBox === t.lastGeneratedData.infoBox && state.lastGeneratedData.infoBox === t.lastGeneratedData.infoBox, JSON.stringify(chat[0].extra.dooms_tracker_swipes[0]).slice(0, 200));
    delete globalThis.__DES_SLOTS__['dooms-tracker-example'];
    hub.onHubGenerationStarted(undefined, {}, false);
    const ex = globalThis.__DES_SLOTS__['dooms-tracker-example'];
    check('the first send: the tracker\'s example block set by the hub at depth 1 as the assistant (the chat holds the opener alone)', !!ex && ex.value.includes('```json') && ex.value.includes('Old Marit') && ex.depth === 1 && ex.role === 2, JSON.stringify(ex).slice(0, 200));
    const briefSlot = globalThis.__DES_SLOTS__['dooms-scene-brief'];
    check('the brief rides the hub\'s own slot at depth 2 as system, raw', !!briefSlot && briefSlot.value.includes('[SCENE BRIEF: Harbourside, scene 1.') && briefSlot.depth === 2 && briefSlot.role === 0 && briefSlot.position === 1, JSON.stringify(briefSlot).slice(0, 160));
    delete globalThis.__DES_SLOTS__['dooms-tracker-example'];
    hub.onHubGenerationStarted('quiet', {}, false);
    check('a quiet generation gets none, and no brief', !globalThis.__DES_SLOTS__['dooms-tracker-example'] && globalThis.__DES_SLOTS__['dooms-scene-brief'].value === '');
    const again = await hub.prepareScene({ worldId: 'harbourside', place: { id: 'the-quay' } });
    check('another Start while a scene is open is refused with the scene', !again.ok && again.reason === 'scene-open' && again.scene.id === 's1');
    check('the status line says so', (await hub.hubStatusLines())[0].line.includes('chapter 1 open at The Anchor, a tavern since Day 1'));
}

console.log('\n§3 played, then ended');
{
    chat.push(user('I ask Marit about the ring.'));
    chat.push(ai('"The governor\'s ring?" She lowers her voice. "Sunk with the Kestrel, they say."'));
    state.lastGeneratedData.infoBox = JSON.stringify({ date: { value: 'Day 1' }, time: { start: 'night', end: 'night' }, location: { value: 'The Anchor, a tavern' }, weather: { emoji: '🌧', forecast: 'rain' } });
    state.lastGeneratedData.quests = JSON.stringify({ main: 'Find the governor\'s ring', optional: [] });
    extensionSettings.quests = { main: 'Find the governor\'s ring', optional: [] };
    lw.onWorldMessageReceived(chat.length - 1);
    cn.onCanonMessageReceived(chat.length - 1);
    check('a reply counted by Live World and Canon as in any chat', lw.getWorldState().sinceLast === 1 && cn.getCanon().sinceLast === 1);
    {
        const m = hub.sceneMenu();
        check('the scene in front for the Doom button\'s menu (D200): its number, where it is, how long it has run, Continue fresh and End scene', !!m && m.label === 'Chapter 1' && m.line.startsWith('Chapter 1') && m.where === 'The Anchor, a tavern · Day 1 · 3 messages' && same(m.items.map(x => x.id), ['continue', 'end']) && m.busy === false && m.long === false && typeof hub.continueFresh === 'function', JSON.stringify(m));
    }
    let recapAsked = null;
    hub.__setRecapTransport(async (p) => { recapAsked = p; return '{"recap":"Jordan asked Old Marit about the ring; she said it sank with the Kestrel.","plot":"Jordan is after the governor\'s ring, said to have sunk with the Kestrel."}'; });
    const pe = await hub.prepareEnd();
    check('the record is asked for the overarching plot too, the story\'s first made from this scene alone (D236)', !!recapAsked && recapAsked.system.includes('"plot": "<the story\'s plot so far, and where it is heading>"') && recapAsked.system.includes(', from this scene.') && pe.plot === 'Jordan is after the governor\'s ring, said to have sunk with the Kestrel.' && pe.plotNew === true && pe.plotBefore === '');
    check('End prepared: the recap written, the scene named, the steps on', pe.ok && pe.recap === 'Jordan asked Old Marit about the ring; she said it sank with the Kestrel.' && pe.scene.id === 's1' && pe.steps.canon && pe.steps.world && pe.from === 'Day 1', JSON.stringify(pe));
    check('the recap is asked for with the scene\'s brief (kept on the mark, not in a scenario the chat does not have)', !!recapAsked && /The scene's brief:\n\[SCENE BRIEF/.test(recapAsked.user), recapAsked ? recapAsked.user.slice(0, 160) : 'not asked');
    let canonPrompt = null;
    cn.__setCanonTransport(async (prompt) => { canonPrompt = prompt; return '{"add":[{"kind":"person","name":"Old Marit","text":"Keeps the Anchor; says the ring sank with the Kestrel."},{"kind":"thing","name":"The governor\'s ring","text":"Said to have sunk with the Kestrel."}],"drop":[]}'; });
    let afterPrompt = null;
    lw.__setWorldTransport(async () => { throw new Error('the chat\'s own advancer must not run at End'); });
    hub.__setGapTransport(async (prompt) => { afterPrompt = prompt; return '{"elapsed":"an evening","now":{"date":"Day 2","time":"morning"},"clocks":{},"moved":[],"blurb":"Talk of the ring in every tavern.","heard":[]}'; });
    const before = saves.immediate;
    const chatBlurb = meta.dooms_world.blurb;
    const ce = await hub.commitEnd({ recap: pe.recap });
    check('End: the ledger read over the whole scene (both messages, the caps doubled), the world moved for the scene over the snapshot (the chat\'s own world untouched), the chat flushed, remembered', ce.ok && ce.canon === 'ok' && ce.world === 'ok' && ce.snapshot === 'ok' && ce.recap === 'kept' && canonPrompt && canonPrompt.user.includes('I ask Marit about the ring.') && canonPrompt.user.includes('Sunk with the Kestrel') && canonPrompt.system.includes('at most 16 adds and 8 drops') && afterPrompt && afterPrompt.system.includes('after a scene has ended') && afterPrompt.user.includes('Jordan asked Old Marit about the ring') && afterPrompt.user.includes('Day 1 to Day 1') && saves.immediate > before && meta.dooms_world.blurb === chatBlurb, JSON.stringify(ce));
    const e = hub.worldEntry('harbourside');
    check('the snapshot: the six stores sealed (no reply id on the ledger\'s lines nor the world\'s runs), the facts from the newest tracker data and the after-scene run\'s date, the quests, the ledger, the persona', e.memory && e.memory.stores.dooms_canon.entries.length === 2 && e.memory.stores.dooms_canon.entries.every(x => x.msgId === null) && e.memory.stores.dooms_world.runs.every(x => x.msgId === null) && e.memory.stores.dooms_world.blurb === 'Talk of the ring in every tavern.' && e.memory.facts.date === 'Day 2' && e.memory.facts.time === 'morning' && e.memory.facts.weather === '🌧 rain' && e.memory.facts.location === 'The Anchor, a tavern' && e.memory.stores.dooms_tracker.quests.main === 'Find the governor\'s ring' && e.memory.scene === 's1' && e.memory.player === 'Jordan', JSON.stringify(e.memory.facts));
    check('the mark records the ledger\'s read, so End again does not read it twice for the same reply', meta.dooms_hub.end && meta.dooms_hub.end.canonAt === chat[2].dooms_world_id);
    check('the record ended with its recap and dates; the mark ended in the chat; the chat in front reads as ended', e.scenes[0].status === 'ended' && e.scenes[0].recap === pe.recap && e.scenes[0].endDate === 'Day 1' && meta.dooms_hub.endedAt > 0 && hub.currentScene().ended === true);
    check('End keeps the overarching plot with the story (D236)', e.plot === 'Jordan is after the governor\'s ring, said to have sunk with the Kestrel.' && ce.plot === 'kept');
    check('End again is refused: not open', (await hub.prepareEnd()).reason === 'not-open');
    check('ended, the menu offers Continue fresh and Reopen in End\'s place', hub.sceneMenu().ended === true && same(hub.sceneMenu().items.map(x => x.id), ['continue', 'reopen']) && /\(ended\)$/.test(hub.sceneMenu().line));
    check('the status line: one scene played, the world\'s date', (await hub.hubStatusLines())[0].line === 'Harbourside: narrated by Mara Vane; 1 chapter played; the world\'s date is Day 2, morning.', (await hub.hubStatusLines())[0].line);
}

console.log('\n§4 the second scene, days later');
let secondFile = '';
{
    const clock = lw.getActivePack().clocks[0];
    let gapPrompt = null;
    hub.__setGapTransport(async (prompt) => { gapPrompt = prompt; return `{"elapsed":"three days","now":{"date":"Day 4","time":"morning"},"clocks":{"${clock.id}":${clock.start + 1}},"moved":[{"who":"Old Marit","to":"back-room"}],"blurb":"The cutter is searching holds.","heard":["The governor"]}`; });
    let openersPrompt = null;
    hub.__setOpenersTransport(async (prompt) => { openersPrompt = prompt; return '{"when":{"date":"Day 4","time":"morning"},"openers":[{"title":"The customs house","text":"Reyes stamps a paper without looking up. The queue shuffles. What do you do?","who":["Captain Reyes"]},{"title":"The quay","text":"Gulls over the quay.","who":[]}]}'; });
    const p = await hub.prepareScene({ worldId: 'harbourside', seed: { kind: 'rumour', text: 'The cutter is searching every hold.' }, place: { id: 'customs-house' }, cast: ['Captain Reyes'], gap: { id: 'days' } });
    check('the world moved first, in the Start\'s hand: the gap run told the time passing and the last scene; the world\'s memory is not written until the file is', p.ok && gapPrompt && gapPrompt.user.includes('Time passing now: some days later.') && gapPrompt.user.includes('Last: Jordan asked Old Marit about the ring') && gapPrompt.system.includes('some days later pass') && hub.worldEntry('harbourside').memory.facts.date === 'Day 2', JSON.stringify({ p, facts: hub.worldEntry('harbourside').memory.facts }));
    check('the openers asked with the ledger, last time, the open quest and the gap', openersPrompt.user.includes('[CANON') && openersPrompt.user.includes('Last scene: Jordan asked Old Marit') && openersPrompt.user.includes('Main: Find the governor\'s ring') && openersPrompt.user.includes('this scene opens some days later') && p.openers.length === 2, openersPrompt.user);
    // Saved Author's Notes marked Always start the new chapter's note, after SillyTavern's own default for new chats.
    extensionSettings.authorNotes = { presets: [{ id: 'an_parrot0001', name: 'Do not parrot', text: 'Do not parrot the user.', always: true }, { id: 'an_short00001', name: 'Short', text: 'Keep replies short.', always: false }] };
    globalThis.__DES_CTX__.extensionSettings = { note: { default: 'House style.' } };
    const r = await hub.commitScene(p.token, { choice: 0 });
    delete extensionSettings.authorNotes;
    delete globalThis.__DES_CTX__.extensionSettings;
    secondFile = r.file;
    const saved = files.get(secondFile);
    const h = saved.header.chat_metadata;
    check("the new chapter's Author's Note: SillyTavern's default, then the saved notes marked Always, and not the others", h.note_prompt === 'House style.\nDo not parrot the user.', JSON.stringify(h.note_prompt));
    check('committed: the world moved by the gap is written with the record: the clock and the place moved, the date from "now"', r.ok && hub.worldEntry('harbourside').memory.facts.date === 'Day 4' && hub.worldEntry('harbourside').memory.stores.dooms_world.clocks[clock.id] === clock.start + 1 && hub.worldEntry('harbourside').memory.stores.dooms_world.where['Old Marit'].endsWith('back-room'), JSON.stringify(hub.worldEntry('harbourside').memory.facts));
    check('the second file: the ledger\'s lines, the quests, the done list, the inventory bound to the new chat, the hook store; the brief carries since last time and last time', r.ok && r.file === 'Scene 2 - The customs house' && h.dooms_canon.entries.length === 2 && h.dooms_tracker.quests.main === 'Find the governor\'s ring' && (!h.dooms_inventory || h.dooms_inventory.chat === 'Scene 2 - The customs house') && h.dooms_hub.brief.includes('Since last time:') && h.dooms_hub.brief.includes('Old Marit:') && h.dooms_hub.brief.includes('Last time: Jordan asked Old Marit about the ring') && h.dooms_hub.brief.includes('some days later since the last scene') && h.dooms_hub.brief.includes('When: Day 4, morning'), h.dooms_hub.brief);
    check('opened: the loaders keep every line (the seal holds), the world\'s clocks as moved, the scene open', hub.currentScene().scene.id === 's2' && cn.getCanon().entries.length === 2 && cn.getCanon().entries[0].name === 'Old Marit' && lw.getWorldState().clocks[clock.id] === clock.start + 1 && lw.getWorldState().known['The governor'] === 'heard' && JSON.parse(state.committedTrackerData.characterThoughts).characters[0].name === 'Captain Reyes' && JSON.parse(state.lastGeneratedData.infoBox).location.value === 'The customs house');
    check('the block rides a generation in the scene chat from the first turn', (cn.onCanonGenerationStarted(undefined, {}, false), globalThis.__DES_SLOTS__['dooms-canon'].value.includes('Old Marit: Keeps the Anchor; says the ring sank')));
    check('the first scene is still ended, not aside', hub.worldEntry('harbourside').scenes[0].status === 'ended');
}

console.log('\n§5 aside, resume, reopen, gone, refreshed');
{
    check('set aside: nothing open', hub.setSceneAside('harbourside', 's2') && hub.worldEntry('harbourside').scenes[1].status === 'aside');
    await openPlain();
    const res = await hub.resumeScene('harbourside', 's2');
    check('resume opens the scene\'s chat on its card and sets it open', res.ok && opens[opens.length - 1] === `open:${secondFile}` && hub.currentScene().scene.status === 'open' && hub.isScene());
    const open1 = await hub.openSceneChat('harbourside', 's1');
    check('open the first (ended) scene\'s chat: the record stays ended; the chat in front reads ended', open1.ok && hub.currentScene().ended === true && hub.currentScene().scene.status === 'ended');
    const re = await hub.reopenCurrentScene();
    check('reopen: open again and marked reopened, the mark\'s end cleared, the other open scene set aside', re.ok && hub.currentScene().scene.status === 'open' && hub.currentScene().scene.reopened === true && meta.dooms_hub.endedAt === 0 && hub.worldEntry('harbourside').scenes[1].status === 'aside');
    // A rename in SillyTavern: the file renamed, the chat in front reloaded under the new name (its mark still naming the old), the event after.
    await hub.openSceneChat('harbourside', 's2');
    files.set('Scene 2 - Renamed', files.get(secondFile)); files.delete(secondFile);
    ctxTarget.chatId = 'Scene 2 - Renamed'; ctxTarget.characters[0].chat = 'Scene 2 - Renamed';
    hub.onHubChatChanged();
    check('reloaded under the new name before the event: the old mark makes it look like a branch', !hub.isScene());
    await hub.onHubChatRenamed({ avatarId: 'Mara Vane.png', groupId: null, oldFileName: `${secondFile}.jsonl`, newFileName: 'Scene 2 - Renamed.jsonl' });
    check('the rename event: the record follows the file, the mark names the new file, the chat is the scene again', hub.worldEntry('harbourside').scenes[1].chat === 'Scene 2 - Renamed' && meta.dooms_hub.file === 'Scene 2 - Renamed' && hub.isScene() && hub.currentScene().scene.id === 's2', JSON.stringify(hub.worldEntry('harbourside').scenes[1].chat));
    secondFile = 'Scene 2 - Renamed';
    hub.onHubChatDeleted(secondFile);
    check('a scene\'s chat deleted in SillyTavern: the record marked gone', hub.worldEntry('harbourside').scenes[1].gone === true && (await hub.resumeScene('harbourside', 's2')).reason === 'chat-gone');
    const rf = await hub.refreshScenes('harbourside');
    check('refreshed against the card\'s chats: the file is still there, so the record is back', rf.ok && rf.changed === 1 && hub.worldEntry('harbourside').scenes[1].gone === false, JSON.stringify(rf));
    files.delete(secondFile);
    const rf2 = await hub.refreshScenes('harbourside');
    check('the file really gone: marked again', rf2.changed === 1 && hub.worldEntry('harbourside').scenes[1].gone === true);
    // The settings lost: the records come back from the marks the chats carry.
    extensionSettings.hub.worlds.harbourside.scenes = [];
    extensionSettings.hub.worlds.harbourside.seq = 0;
    const rb = await hub.refreshScenes('harbourside');
    check('rebuilt from the card\'s chats: scene 1 is back from its mark', rb.ok && rb.scenes.length === 1 && rb.scenes[0].id === 's1' && rb.scenes[0].chat === firstFile && rb.scenes[0].title === 'A quiet corner', JSON.stringify(rb.scenes));
}

console.log('\n§6 the chat changing under End; Live World off');
{
    await hub.openSceneChat('harbourside', 's1');
    let plotAsked = null;
    hub.__setRecapTransport(async (p) => { plotAsked = p; return 'Jordan asked about the ring.'; });
    const pe = await hub.prepareEnd();
    const arc = hub.worldEntry('harbourside').plot;
    check('a later End is told the overarching plot as it stood, and a reply with none leaves it as it was (D236)', !!arc && !!plotAsked && plotAsked.user.includes(`The overarching plot as it stood before this scene:\n${arc}\n`) && pe.plot === arc && pe.plotNew === false);
    check('a reopened scene can be ended again; a prose recap is read; it is stale (scene 2 ended after it began) and the ledger was already read for its last reply', pe.ok && pe.recap === 'Jordan asked about the ring.' && pe.stale === true && pe.canonDone === true && pe.steps.canon === false, JSON.stringify({ stale: pe.stale, canonDone: pe.canonDone, steps: pe.steps }));
    const memBefore = JSON.stringify(hub.worldEntry('harbourside').memory);
    const ce = await hub.commitEnd({ recap: pe.recap, plot: 'A stale scene\'s plot.' });
    check('a stale scene does not overwrite the overarching plot a later scene left (D236)', hub.worldEntry('harbourside').plot === arc && !ce.plot);
    check('a stale scene ended keeps the world\'s memory: the record ended with its recap, the snapshot and the world kept as they were', ce.ok && ce.stale === true && ce.snapshot === 'kept' && ce.world === 'kept' && JSON.stringify(hub.worldEntry('harbourside').memory) === memBefore && hub.worldEntry('harbourside').scenes[0].status === 'ended' && hub.worldEntry('harbourside').scenes[0].recap === 'Jordan asked about the ring.', JSON.stringify(ce));
    await hub.reopenCurrentScene();
    chat.push(user('One more thing.'));
    chat.push(ai('Marit shrugs.'));
    lw.onWorldMessageReceived(chat.length - 1);
    cn.onCanonMessageReceived(chat.length - 1);
    const pe2 = await hub.prepareEnd();
    check('a new reply in the reopened scene: the ledger is to be read again', pe2.ok && pe2.canonDone === false && pe2.steps.canon === true);
    const ce2 = await hub.commitEnd({ recap: pe2.recap, replaceMemory: true });
    check('ended with "replace the world\'s memory": the snapshot is this scene\'s', ce2.ok && ce2.snapshot === 'ok' && hub.worldEntry('harbourside').memory.scene === 's1', JSON.stringify(ce2));
    await hub.reopenCurrentScene();
    chat.push(user('And another.'));
    chat.push(ai('Marit nods.'));
    cn.onCanonMessageReceived(chat.length - 1);
    const pe3 = await hub.prepareEnd();
    cn.__setCanonTransport(async () => { await openPlain('Mara Vane - elsewhere'); return '{"add":[]}'; });
    const ce3 = await hub.commitEnd({ recap: pe3.recap, replaceMemory: true });
    check('the chat changed while Canon ran: End stops before the snapshot', !ce3.ok && ce3.reason === 'changed' && hub.worldEntry('harbourside').memory.scene === 's1', JSON.stringify(ce3));
    cn.__setCanonTransport(async () => '{"add":[]}');
    // The opener deleted: the tracker nulls both stores; the hub puts the header's seed back.
    await hub.openSceneChat('harbourside', 's1');
    chat.length = 0;
    state.setLastGeneratedData({ quests: null, infoBox: null, characterThoughts: null, player: null, html: null });
    state.setCommittedTrackerData({ quests: null, infoBox: null, characterThoughts: null, player: null });
    hub.onHubMessageDeleted();
    check('the opener deleted: the seeded cast and place are back in both stores', !!state.lastGeneratedData.characterThoughts && JSON.parse(state.lastGeneratedData.characterThoughts).characters[0].name === 'Old Marit' && JSON.parse(state.committedTrackerData.infoBox).location.value === 'The Anchor, a tavern', String(state.lastGeneratedData.characterThoughts).slice(0, 120));
    // A branch of a scene: the same mark under another file is not the scene.
    const branchMeta = JSON.parse(JSON.stringify(meta));
    resetMeta(); Object.assign(meta, branchMeta); ctxTarget.chatId = 'Scene 1 - A quiet corner (branch)';
    hub.onHubChatChanged();
    check('a branch of a scene (its mark under another file) is not a scene: no End, no strip', !hub.isScene() && hub.currentScene() === null && (await hub.prepareEnd()).reason === 'not-scene');
    extensionSettings.liveWorld.enabled = false;
    const off = await hub.prepareScene({ worldId: 'harbourside', place: { id: 'the-quay' } });
    check('Live World off: the hub is off', !off.ok && off.reason === 'off' && !hub.isHubOn());
    extensionSettings.liveWorld.enabled = true;
    hub.__setChatBridge({ has: () => false });
    const old = await hub.prepareScene({ worldId: 'harbourside', place: { id: 'the-quay' } });
    check('a SillyTavern without the chat calls: too old, nothing done', !old.ok && old.reason === 'too-old');
    hub.__setChatBridge(null);
}

console.log('\n§7 hooks over the memory (§4.4)');
{
    extensionSettings.liveWorld.enabled = true;
    resetMeta(); chat.length = 0; globalThis.__DES_CTX__.chatId = 'chat-h7';
    hub.onHubChatChanged();
    for (const s of hub.worldEntry('harbourside').scenes) if (s.status === 'open') hub.setSceneAside('harbourside', s.id);
    let hooksPrompt = null;
    hub.__setHooksTransport(async (prompt) => { hooksPrompt = prompt; return '{"hooks":[{"title":"The cutter\'s papers","text":"Get a look at the cutter\'s manifest at the customs house before Reyes files it.","grounds":"the blockade","kind":"clock"},{"title":"Marit\'s errand","text":"Carry Old Marit\'s message to the governor\'s house by dusk.","grounds":"Old Marit","kind":"person"}]}'; });
    const r = await hub.proposeHubHooks('harbourside');
    const round = hub.hubHooks('harbourside');
    check('a round asked over the memory: the prompt reads the snapshot and the recaps stand in for recent scenes; two hooks written into the memory, sealed (no reply id)', r.ok && r.hooks.length === 2 && !!hooksPrompt && hooksPrompt.user.includes('Recent scenes') && hooksPrompt.user.includes('World: Harbourside') && round.proposed.length === 2 && round.proposed[0].msgId === null, JSON.stringify(r));
    const ids = round.proposed.map(h => h.id);
    check('a hook set aside leaves the round and is remembered; an unknown id changes nothing', hub.setHubHookAside('harbourside', ids[1]) === true && hub.hubHooks('harbourside').proposed.length === 1 && hub.hubHooks('harbourside').aside.length === 1 && hub.setHubHookAside('harbourside', 'nope') === false);
    hub.__setHooksTransport(async () => 'nothing of the kind');
    const bad = await hub.proposeHubHooks('harbourside');
    check('a reply with no hooks: the round stays, the failure noted', !bad.ok && bad.reason === 'invalid' && hub.hubHooks('harbourside').proposed.length === 1 && hub.hubHooks('harbourside').last.ok === false, JSON.stringify(bad));
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 5","time":"noon"},"openers":[{"title":"The manifest","text":"The customs house hums with the morning\'s business.","who":["Captain Reyes"]}]}');
    const hook = hub.hubHooks('harbourside').proposed[0];
    const p = await hub.prepareScene({ worldId: 'harbourside', place: { id: 'customs-house' }, cast: ['Captain Reyes'], gap: { id: 'now' }, seed: { kind: 'hook', id: hook.id, label: hook.title, text: hook.text } });
    const c = p.ok ? await hub.commitScene(p.token, { choice: 0 }) : p;
    const saved = c.ok ? files.get(c.file) : null;
    check('played: the hook is the scene\'s quest in the file and leaves the memory\'s round for its taken list', c.ok && !!saved && JSON.stringify(saved.header.chat_metadata.dooms_tracker).includes('manifest') && hub.hubHooks('harbourside').proposed.length === 0 && hub.hubHooks('harbourside').taken.length === 1 && hub.hubHooks('harbourside').taken[0].title === "The cutter's papers", JSON.stringify(c));
}

console.log('\n§8 hooks and Start, the review\'s cases');
{
    // §7 left a scene open. A round is asked with it set aside, then a scene opened over it: hooks over the memory are refused while a scene is open
    // (End writes the chat's stores over the memory, D122), Not this one with them; the Map window serves the open scene's own hooks.
    for (const s of hub.worldEntry('harbourside').scenes) if (s.status === 'open') hub.setSceneAside('harbourside', s.id);
    hub.__setHooksTransport(async () => '{"hooks":[{"title":"The night watch","text":"Find out why the watch doubled on the hill road.","grounds":"the hill","kind":"place"},{"title":"The ledger","text":"Read the customs ledger before it is copied.","grounds":"the blockade","kind":"clock"}]}');
    const asked = await hub.proposeHubHooks('harbourside');
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 6","time":"dawn"},"openers":[{"title":"The gate","text":"The hill road is quiet at dawn.","who":[]}]}');
    const p0 = await hub.prepareScene({ worldId: 'harbourside', place: { id: 'the-hill' }, cast: [], gap: { id: 'now' } });
    const c0 = p0.ok ? await hub.commitScene(p0.token, { choice: 0 }) : p0;
    const before = JSON.stringify(hub.hubHooks('harbourside'));
    const firstId = hub.hubHooks('harbourside').proposed[0].id;
    hub.__setHooksTransport(async () => '{"hooks":[{"title":"Never offered","text":"This round must not be written.","grounds":"x","kind":"other"}]}');
    const refused = await hub.proposeHubHooks('harbourside');
    check('a scene open: Offer hooks is refused with the scene named, Not this one does nothing, the memory\'s round stands', asked.ok && c0.ok && !refused.ok && refused.reason === 'scene-open' && refused.scene.id === c0.scene.id && hub.setHubHookAside('harbourside', firstId) === false && JSON.stringify(hub.hubHooks('harbourside')) === before, JSON.stringify({ asked, c0, refused }));
    hub.setSceneAside('harbourside', c0.scene.id);
    // A round that lands between a Start's prepare and its commit is in the memory the scene is seeded from and in the memory written back.
    const p1 = await hub.prepareScene({ worldId: 'harbourside', place: { id: 'the-hill' }, cast: [], gap: { id: 'now' } });
    hub.__setHooksTransport(async () => '{"hooks":[{"title":"The cellar door","text":"See what the Anchor keeps behind its cellar door.","grounds":"Old Marit","kind":"person"}]}');
    const landed = await hub.proposeHubHooks('harbourside');
    const c1 = p1.ok ? await hub.commitScene(p1.token, { choice: 0 }) : p1;
    const saved1 = c1.ok ? files.get(c1.file) : null;
    check('a round landing while a Start waits: the scene is seeded with it and the memory keeps it', landed.ok && c1.ok && !!saved1 && saved1.header.chat_metadata.dooms_hooks.proposed.some(h => h.title === 'The cellar door') && hub.hubHooks('harbourside').proposed.some(h => h.title === 'The cellar door'), JSON.stringify({ landed, c1, round: hub.hubHooks('harbourside') }));
    hub.setSceneAside('harbourside', c1.scene.id);
    // Play this on a hook of a round that another round replaced before the commit: recorded as played from the seed, the quest still the scene's.
    const hook = hub.hubHooks('harbourside').proposed.find(h => h.title === 'The cellar door');
    const p2 = await hub.prepareScene({ worldId: 'harbourside', place: { id: 'the-anchor' }, cast: ['Old Marit'], gap: { id: 'now' }, seed: { kind: 'hook', id: hook.id, label: hook.title, text: hook.text } });
    hub.__setHooksTransport(async () => '{"hooks":[{"title":"Another round","text":"Something else entirely.","grounds":"x","kind":"other"}]}');
    const replaced = await hub.proposeHubHooks('harbourside');
    const c2 = p2.ok ? await hub.commitScene(p2.token, { choice: 0 }) : p2;
    const saved2 = c2.ok ? files.get(c2.file) : null;
    const round = hub.hubHooks('harbourside');
    check('a hook the round no longer holds is the scene\'s quest still and under Played in the memory; the new round stays on offer', replaced.ok && c2.ok && !!saved2 && JSON.stringify(saved2.header.chat_metadata.dooms_tracker).includes('cellar door') && round.taken.some(h => h.id === hook.id && h.title === 'The cellar door') && round.proposed.some(h => h.title === 'Another round'), JSON.stringify({ c2, round }));
    hub.setSceneAside('harbourside', c2.scene.id);
    // A world no scene has ended in: a hooks round gives it a memory (the seed with the round), and the next Start's gap does not move it.
    const fresh = hub.worldEntry('elsewhere');
    const noMemory = !!fresh && !fresh.memory;
    hub.__setHooksTransport(async () => '{"hooks":[{"title":"A first errand","text":"Walk the second world\'s one road.","grounds":"the road","kind":"place"}]}');
    const first = await hub.proposeHubHooks('elsewhere');
    let gapCalls = 0;
    hub.__setGapTransport(async () => { gapCalls++; return '{"now":{"date":"Day 9","time":"noon"},"clocks":[],"moved":[]}'; });
    const p3 = await hub.prepareScene({ worldId: 'elsewhere', place: { id: 'the-anchor' }, cast: [], gap: { id: 'later' } });
    const mem = hub.worldEntry('elsewhere').memory;
    check('a world with no memory yet: the hooks round makes one from the seed (takenAt 0) and a Start "later" does not move it before its first scene', noMemory && first.ok && !!mem && mem.takenAt === 0 && hub.hubHooks('elsewhere').proposed.length === 1 && p3.ok && gapCalls === 0, JSON.stringify({ noMemory, first, takenAt: mem && mem.takenAt, p3, gapCalls }));
    hub.cancelStart();
}

console.log('\n§9 a chat already played, taken as where a campaign\'s scenes begin (D131, D172)');
{
    // A long chat on the blank world, with a card of its own, a map the player made, and a Lore Library campaign switched on.
    ctxTarget.characters.push({ name: 'The Redward', avatar: 'The Redward.png', chat: 'The Redward - long' }, { name: 'Third', avatar: 'Third.png', chat: 'Third - plain' });
    const redward = ctxTarget.characters.findIndex(c => c.avatar === 'The Redward.png');
    ctxTarget.characterId = redward;
    ctxTarget.name2 = 'The Redward';
    extensionSettings.lorebook = { enabled: true, campaigns: { camp1: { name: 'First Descent', books: ['FD - Campaign Complete', 'FD - Continuity'] } }, campaignOrder: ['camp1'], activeCampaignId: 'camp1' };
    const long = 'The Redward - long';
    files.set(long, { header: { chat_metadata: {} }, messages: [], avatar: 'The Redward.png', chName: 'The Redward' });
    resetMeta();
    chat.length = 0;
    chat.push(ai('The stair goes down.'));
    ctxTarget.chatId = long;
    await loaders();
    for (let i = 0; i < 4; i++) { chat.push(user(`We go on, landing ${i + 1}.`)); chat.push(ai(`Kiyoha takes the front on landing ${i + 1}. Lysandra reads what is left on her skin.`)); }
    const box = JSON.stringify({ date: { value: 'Day 41' }, time: { start: 'dusk', end: 'night' }, location: { value: 'Hask, the house on the lane' }, weather: { emoji: '🌫', forecast: 'fog off the fells' } });
    state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box });
    state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box });
    lw.recordCurrentScene();
    meta.dooms_atlas = { scale: 'region', spots: { 'pin:hask': { x: 1, y: 1 } }, made: [{ id: 'pin:hask', label: 'Hask', kind: 'settlement' }] };
    await persistence.saveChatData({ immediate: true });
    const before = lw.getWorldState();
    const storyPlaces = before.visited.map(v => v.id);
    check('the chat as it is: on the blank world named after its card, its places the story\'s own', before.pack === 'blank' && before.name === 'The Redward' && storyPlaces.length >= 1 && storyPlaces.every(id => id.startsWith('loc:')) && !hub.isScene(), JSON.stringify([before.pack, before.name, storyPlaces]));

    const plan = hub.scenesPlan();
    check('what playing it as scenes would do: a new world under the campaign\'s name, the chat\'s card its narrator, nothing replaced', plan.ok && plan.world.made === true && plan.world.id === 'first-descent' && plan.world.name === 'First Descent' && plan.campaign.id === 'camp1' && plan.card.avatar === 'The Redward.png' && plan.replaces === false && plan.scenes === 0, JSON.stringify(plan));
    let asked = null;
    hub.__setRecapTransport(async (p) => { asked = p; return '{"recap":"The company came up from the Fourth Landing with the inkstone; Kiyoha walked out on her own feet.","people":[{"name":"Kiyoha","now":"In Hask, on her own feet again; owes Jordan for the carry out."},{"name":"Jordan","now":"never told of"}],"threads":{"closed":[],"opened":["The inkstone has not been assayed yet."]}}'; });
    const prep = await hub.prepareAdopt();
    check('the same request says where the chat\'s people stand and what it has left open (D188), for the panel to show', prep.ok && /"people": \[\{"name"/.test(asked.system) && same(prep.continuity.people.map(x => x.name), ['Kiyoha']) && same(prep.continuity.opened.map(x => x.text), ['The inkstone has not been assayed yet.']) && prep.continuity.closed.length === 0, JSON.stringify(prep.continuity));
    check('the record of the chat so far is written from its last messages, by one request, and nothing is changed yet', prep.ok && prep.recap.startsWith('The company came up') && prep.error === '' && prep.messages === 9 && asked && asked.user.includes('landing 4') && lw.getWorldState().pack === 'blank' && !('first-descent' in extensionSettings.liveWorld.customPacks) && hub.worldEntry('first-descent') === null, JSON.stringify([prep.ok, prep.error, prep.messages]));
    const done = await hub.commitAdopt({ recap: prep.recap, continuity: { people: prep.continuity.people.map(x => ({ name: x.name, now: x.now })), opened: prep.continuity.opened.map(x => x.text), closed: [] } });
    check('taken with them, they are the world\'s first continuity, from scene 0', done.ok && same(done.continuity, { people: 1, opened: 1, closed: 0 }) && hub.worldEntry('first-descent').continuity.people[0].name === 'Kiyoha' && hub.worldEntry('first-descent').continuity.people[0].scene === 's0' && hub.worldEntry('first-descent').continuity.threads[0].text === 'The inkstone has not been assayed yet.', JSON.stringify(hub.worldEntry('first-descent') && hub.worldEntry('first-descent').continuity));
    const now = lw.getWorldState();
    const pack = lw.getActivePack();
    const entry = hub.worldEntry('first-descent');
    check('taken: the world made under the campaign\'s name with no places of its own, and the chat carried over to it under that name', done.ok && done.made === true && done.worldId === 'first-descent' && done.card === 'The Redward' && done.replaced === false && now.pack === 'first-descent' && now.name === '' && pack.name === 'First Descent' && pack.places.length === 0 && JSON.parse(extensionSettings.liveWorld.customPacks['first-descent']).name === 'First Descent', JSON.stringify(done));
    check('the places the story named stay the story\'s, so the map made of them stands', same(now.visited.map(v => v.id), storyPlaces));
    check('the world\'s entry: narrated by the chat\'s card, the campaign it is the scenes of, the hub can play it', entry.card === 'The Redward.png' && entry.campaign === 'camp1' && hub.hubWorldIds().includes('first-descent') && hub.cardOf('first-descent').name === 'The Redward');
    check('the chat\'s stores as they stand are the world\'s memory, sealed: the world, the map, where the story stopped', entry.memory.scene === 's0' && entry.memory.takenAt > 0 && entry.memory.stores.dooms_world.pack === 'first-descent' && same(entry.memory.stores.dooms_atlas.spots, { 'pin:hask': { x: 1, y: 1 } }) && entry.memory.stores.dooms_atlas.made[0].label === 'Hask' && entry.memory.facts.location === 'Hask, the house on the lane' && entry.memory.facts.date === 'Day 41' && entry.memory.stores.dooms_world.visited.every(v => v.visits.length === 0));
    const copy = files.get(done.backup);
    check('a copy of the chat as it was is saved beside it first: under its card, every message, its world still the blank one, the map in it, no scene\'s mark (D175)', done.backup === 'The Redward - long - before scenes' && !!copy && copy.avatar === 'The Redward.png' && copy.chName === 'The Redward' && copy.messages.length === 9 && copy.messages[8].mes.includes('landing 4') && copy.header.chat_metadata.dooms_world.pack === 'blank' && copy.header.chat_metadata.dooms_world.name === 'The Redward' && same(copy.header.chat_metadata.dooms_atlas.spots, { 'pin:hask': { x: 1, y: 1 } }) && !copy.header.chat_metadata.dooms_hub, JSON.stringify([done.backup, !!copy]));
    check('the chat is kept as scene 0, ended, with its record; it stays an ordinary chat', entry.scenes.length === 1 && entry.scenes[0].id === 's0' && entry.scenes[0].status === 'ended' && entry.scenes[0].chat === long && entry.scenes[0].card === 'The Redward.png' && entry.scenes[0].recap.startsWith('The company came up') && entry.scenes[0].endDate === 'Day 41' && !hub.isScene() && !meta.dooms_hub && hub.currentScene() === null);

    await hub.refreshScenes('first-descent');
    check('the hub\'s look over the chats finds scene 0\'s chat where it is', hub.worldEntry('first-descent').scenes[0].gone === false);
    // The first scene started from it: told what happened, and opening on the player's map.
    let openers = null;
    hub.__setOpenersTransport(async (prompt) => { openers = prompt; return '{"when":{"date":"Day 42","time":"morning"},"openers":[{"title":"The gate","text":"Fog lies on the lane. Kiyoha is already at the gate.","who":["Kiyoha"]},{"title":"The walk","text":"Scrivener\'s Walk is quiet.","who":[]},{"title":"The court","text":"The assay court has sent word.","who":[]}]}'; });
    const p = await hub.prepareScene({ worldId: 'first-descent', place: { id: storyPlaces[0], label: 'Hask' }, cast: ['Kiyoha'], gap: { id: 'now' } });
    const r = p.ok ? await hub.commitScene(p.token, { choice: 0 }) : p;
    const saved = r.ok ? files.get(r.file) : null;
    check('SillyTavern is told the scene\'s card is the one in front, so a reload comes back to the scene (D202)', (globalThis.__DES_ACTIVE__ || []).includes('The Redward.png'), JSON.stringify(globalThis.__DES_ACTIVE__));
    check('a first scene starts from it: scene 1 on the narrator\'s card, told what happened last time', p.ok && r.ok && r.scene.id === 's1' && saved.avatar === 'The Redward.png' && openers.user.includes('Last scene: The company came up from the Fourth Landing') && saved.header.chat_metadata.dooms_hub.brief.includes('Last time: The company came up'), JSON.stringify([p.ok, p.reason, r.ok, r.reason]));
    check('the scene opens on the player\'s map: the book rides the scene\'s header', !!saved && same(saved.header.chat_metadata.dooms_atlas.spots, { 'pin:hask': { x: 1, y: 1 } }) && saved.header.chat_metadata.dooms_atlas.made[0].label === 'Hask' && saved.header.chat_metadata.dooms_world.pack === 'first-descent');
    check('a scene chat cannot itself be taken', hub.isScene() && hub.scenesPlan().reason === 'scene' && (await hub.commitAdopt({ recap: 'x' })).reason === 'scene');
    // A marker placed during the scene is the world's once the scene ends.
    meta.dooms_atlas = { ...meta.dooms_atlas, spots: { ...meta.dooms_atlas.spots, 'pin:redfall-castle': { x: 4, y: 2 } }, made: [...meta.dooms_atlas.made, { id: 'pin:redfall-castle', label: 'Redfall Castle', kind: 'stronghold' }] };
    chat.push(user('We walk to the gate.'));
    chat.push(ai('Kiyoha laughs and shoulders the axe.'));
    // Stop on the End sheet: a record the model never answers is given up, and nothing is kept.
    hub.__setRecapTransport(() => new Promise(() => {}));
    let fireStop = () => {};
    const stopEnd = new Promise(r => { fireStop = r; });
    const stopSteps = [];
    const stopping = hub.prepareEnd({ stop: stopEnd, onStep: (g) => { stopSteps.push(g); if (g.phase === 'record') fireStop(true); } });
    const halted = await Promise.race([stopping, new Promise(r => setTimeout(() => r({ reason: 'hung' }), 3000))]);
    check('Stop gives up a record the model never answers: the scene stays open', halted.ok === false && halted.reason === 'stopped' && hub.isScene(), JSON.stringify(halted));
    hub.__setRecapTransport(async () => '{"recap":"They met at the gate in the fog."}');
    const endSteps = [];
    const pe = await hub.prepareEnd({ onStep: (g) => endSteps.push(g) });
    const recordSteps = endSteps.filter(x => x.phase === 'record');
    check('End says which request its record is on, for the sheet\'s bar (D198)', recordSteps.length === 1 && recordSteps[0].page === 1 && recordSteps[0].pages === 1 && same(recordSteps[0].states, ['run']), JSON.stringify(endSteps));
    check('End says each step before the record too, for the sheet\'s loading bar', endSteps.some(x => x.phase === 'book') && endSteps.some(x => x.phase === 'lore') && endSteps.findIndex(x => x.phase === 'lore') < endSteps.findIndex(x => x.phase === 'record'), JSON.stringify(endSteps));
    const ce = await hub.commitEnd({ recap: pe.recap, skipCanon: true, skipWorld: true });
    check('what a scene adds to the map is kept when it ends', pe.ok && ce.ok && Object.keys(hub.worldEntry('first-descent').memory.stores.dooms_atlas.spots).length === 2 && hub.worldEntry('first-descent').memory.stores.dooms_atlas.made.some(x => x.label === 'Redfall Castle'), JSON.stringify([pe.ok, pe.reason, ce.ok, ce.reason]));

    // The long chat played on and taken again: the memory is replaced, and only with the player's word.
    await openFile(long);
    const again = hub.scenesPlan();
    check('the long chat is on the campaign\'s world now; taking it again would replace what the scenes remember, and says so', again.ok && again.world.id === 'first-descent' && again.world.made === false && again.replaces === true && again.scenes === 1, JSON.stringify(again));
    const refused = await hub.commitAdopt({ recap: 'The long chat went on.' });
    const mid = hub.worldEntry('first-descent');
    check('without the player\'s word nothing is replaced', refused.ok === false && refused.reason === 'has-memory' && refused.scenes === 1 && mid.memory.scene === 's1' && mid.scenes[0].recap.startsWith('The company came up'));
    const replaced = await hub.commitAdopt({ recap: 'The long chat went on.', replace: true });
    const after = hub.worldEntry('first-descent');
    check('taken again, another copy is saved under a name of its own; the first is left as it was', replaced.backup === 'The Redward - long - before scenes (2)' && files.has(replaced.backup) && files.get('The Redward - long - before scenes').header.chat_metadata.dooms_world.pack === 'blank' && files.get(replaced.backup).header.chat_metadata.dooms_world.pack === 'first-descent');
    check('with it: the memory is the long chat\'s again, scene 0 is rewritten, the scene played since stays in the list', replaced.ok && replaced.replaced === true && replaced.made === false && after.memory.scene === 's0' && Object.keys(after.memory.stores.dooms_atlas.spots).length === 1 && same(after.scenes.map(x => x.id), ['s0', 's1']) && after.scenes[0].recap === 'The long chat went on.' && after.scenes[1].recap === 'They met at the gate in the fog.' && after.card === 'The Redward.png' && after.campaign === 'camp1');

    // The refusals.
    ctxTarget.groupId = 'g1';
    check('a group chat cannot be played as scenes', hub.scenesPlan().reason === 'group');
    ctxTarget.groupId = null;
    extensionSettings.lorebook.activeCampaignId = null;
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - another');
    const elsewhereBound = hub.scenesPlan();
    check('a card that narrates another world is not taken for a second one, and the world it narrates is named', elsewhereBound.ok === false && elsewhereBound.reason === 'bound-elsewhere' && elsewhereBound.boundTo === 'harbourside' && elsewhereBound.world.made === true, JSON.stringify(elsewhereBound));
    ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Third.png');
    ctxTarget.name2 = 'Third';
    await openPlain('Third - plain');
    const own = hub.scenesPlan();
    check('with no campaign switched on, the world is named after the chat\'s own', own.ok && own.campaign === null && own.world.made === true && own.world.name === 'Third' && own.world.id === 'third' && own.card.avatar === 'Third.png', JSON.stringify(own));
    // The copy cannot be saved: nothing is changed.
    hub.__setChatBridge({ saveChatFile: async () => { throw new Error('the disk is full'); } });
    const packsBefore = Object.keys(extensionSettings.liveWorld.customPacks).join();
    const unsaved = await hub.commitAdopt({ recap: 'x' });
    check('when the copy cannot be saved nothing is changed, and it says why', unsaved.ok === false && unsaved.reason === 'backup' && /disk is full/.test(unsaved.errors.join(' ')) && Object.keys(extensionSettings.liveWorld.customPacks).join() === packsBefore && lw.getWorldState().pack === 'blank' && hub.worldEntry('third') === null, JSON.stringify(unsaved));
    hub.__setChatBridge(null);
    extensionSettings.lorebook.activeCampaignId = 'camp1';
    const joins = hub.scenesPlan();
    check('with the campaign on, another chat is played in the campaign\'s world as a story of its own: the story there is is not replaced (D216)', joins.ok && joins.world.id === 'first-descent' && joins.world.made === false && joins.story.id === 'first-descent~2' && joins.story.made === true && joins.story.others === 1 && joins.card.avatar === 'Third.png' && joins.replaces === false, JSON.stringify(joins));
    extensionSettings.liveWorld.enabled = false;
    check('a chat that is no scene has no entry in the Doom button\'s menu', hub.currentScene() === null && hub.sceneMenu() === null);
    check('with Live World off there is nothing to play as scenes', hub.scenesPlan().reason === 'off' && (await hub.prepareAdopt()).reason === 'off');
    extensionSettings.liveWorld.enabled = true;
    hub.__setRecapTransport(null);
    hub.__setOpenersTransport(null);
}

console.log('\n§10 the world\'s map: carried as it is edited, and edited between scenes (D173)');
{
    const atlasBook = await import(`${DES}/src/systems/features/atlasBook.js`);
    const A = await import(`${DES}/src/utils/atlas.js`);
    const W = 'first-descent';
    const mem = () => hub.worldEntry(W).memory;
    check('an ordinary chat is read as it is', hub.atlasSource().kind === 'chat');
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 45","time":"morning"},"openers":[{"title":"The lane","text":"The lane is quiet.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}');
    hub.__setRecapTransport(async () => '{"recap":"A quiet scene on the lane."}');
    const start = async () => { const p = await hub.prepareScene({ worldId: W, place: { label: 'Hask' }, cast: [], gap: { id: 'now' } }); return p.ok ? hub.commitScene(p.token, { choice: 0 }) : p; };
    const s2 = await start();
    const taken = mem().takenAt;
    check('a scene being played is read as it is, too', s2.ok && s2.scene.id === 's2' && hub.atlasSource().kind === 'chat' && same(atlasBook.getBook().spots, mem().stores.dooms_atlas.spots), JSON.stringify([s2.ok, s2.reason]));
    atlasBook.setBook(A.placeAt(atlasBook.getBook(), 'pin:hask', { x: 5, y: 5 }));
    check('a marker moved in the scene being played is the world\'s at once; the memory\'s date does not move, so no scene goes stale by it', same(mem().stores.dooms_atlas.spots['pin:hask'], { x: 5, y: 5 }) && same(meta.dooms_atlas.spots['pin:hask'], { x: 5, y: 5 }) && mem().takenAt === taken && mem().scene === 's0');
    const held = hub.setWorldBook(W, A.placeAt(null, 'pin:hask', { x: 9, y: 9 }));
    check('while a scene is open the world\'s own copy is not edited from outside it: the scene\'s chat holds the live map', held.ok === false && held.reason === 'scene-open' && held.scene.id === 's2' && same(mem().stores.dooms_atlas.spots['pin:hask'], { x: 5, y: 5 }));
    hub.setSceneAside(W, 's2');
    atlasBook.setBook(A.placeAt(atlasBook.getBook(), 'pin:hask', { x: 6, y: 6 }));
    check('a scene set aside keeps its edits to itself', same(mem().stores.dooms_atlas.spots['pin:hask'], { x: 5, y: 5 }) && same(meta.dooms_atlas.spots['pin:hask'], { x: 6, y: 6 }));
    await hub.resumeScene(W, 's2');
    atlasBook.setBook(A.placeAt(atlasBook.getBook(), 'pin:hask', { x: 7, y: 7 }));
    check('resumed, they are the world\'s again', same(mem().stores.dooms_atlas.spots['pin:hask'], { x: 7, y: 7 }));

    chat.push(user('We wait on the lane.'));
    chat.push(ai('Nothing stirs.'));
    const pe = await hub.prepareEnd();
    const ce = await hub.commitEnd({ recap: pe.recap, skipCanon: true, skipWorld: true });
    const src = hub.atlasSource();
    check('ended: the chat in front is one the world has moved on from, and the Atlas is to read the world\'s memory', pe.ok && ce.ok && src.kind === 'world' && src.worldId === W && src.scene === 's2' && src.open === null && src.memory.scene === 's2' && same(src.memory.stores.dooms_atlas.spots['pin:hask'], { x: 7, y: 7 }), JSON.stringify([pe.ok, ce.ok, src.kind]));
    const between = A.placeAt(mem().stores.dooms_atlas, 'pin:redfall-castle', { x: -4, y: 3 });
    const before = mem().takenAt;
    const put = hub.setWorldBook(W, { ...between, junk: 1 });
    check('between scenes the world\'s own map is edited: made safe, the memory\'s date unmoved, the ended chat\'s copy left as it was', put.ok && same(mem().stores.dooms_atlas.spots['pin:redfall-castle'], { x: -4, y: 3 }) && !('junk' in mem().stores.dooms_atlas) && mem().takenAt === before && !meta.dooms_atlas.spots['pin:redfall-castle']);
    check('a world with no memory has no map of its own to edit', hub.setWorldBook('harbourside-x', {}).reason === 'no-memory' && hub.setWorldBook('', {}).reason === 'no-memory');
    const ended2 = ctxTarget.chatId;
    const s3 = await start();
    check('the next scene opens on the map as it was left between scenes', s3.ok && s3.scene.id === 's3' && same(files.get(s3.file).header.chat_metadata.dooms_atlas.spots['pin:redfall-castle'], { x: -4, y: 3 }) && same(atlasBook.getBook().spots['pin:hask'], { x: 7, y: 7 }));
    await openFile(ended2);
    const behind = hub.atlasSource();
    check('an ended scene\'s chat, with a later scene open: the memory is shown and the open scene named, and the map is that scene\'s to edit', behind.kind === 'world' && behind.open && behind.open.id === 's3' && hub.setWorldBook(W, {}).reason === 'scene-open');
    // A scene the memory has moved past keeps its edits to itself (its End would keep the newer memory, D123).
    await openFile(s3.file);
    chat.push(user('On.'));
    chat.push(ai('On.'));
    const pe3 = await hub.prepareEnd();
    await hub.commitEnd({ recap: pe3.recap, skipCanon: true, skipWorld: true });
    await openFile(ended2);
    await hub.reopenCurrentScene();
    const spot = mem().stores.dooms_atlas.spots['pin:hask'];
    atlasBook.setBook(A.placeAt(atlasBook.getBook(), 'pin:hask', { x: -9, y: -9 }));
    check('a scene reopened after the world moved past it does not write its map over the world\'s', hub.currentScene().scene.status === 'open' && hub.atlasSource().kind === 'chat' && same(mem().stores.dooms_atlas.spots['pin:hask'], spot) && same(meta.dooms_atlas.spots['pin:hask'], { x: -9, y: -9 }));
    hub.__setRecapTransport(null);
    hub.__setOpenersTransport(null);
}

console.log('\n§11 where a scene can be started from (D174)');
{
    const W = 'first-descent';
    // §10 left scene 2 reopened and in front, scene 3 ended after it.
    const playing = hub.sceneStartPlan();
    check('in a scene being played no other is started: it is ended first, and the plan names it', playing.ok === false && playing.reason === 'scene-open' && playing.scene.id === 's2', JSON.stringify(playing));
    hub.__setRecapTransport(async () => '{"recap":"Back on the lane."}');
    const pe = await hub.prepareEnd();
    await hub.commitEnd({ recap: pe.recap, skipCanon: true, skipWorld: true, replaceMemory: false });
    const after = hub.sceneStartPlan();
    check('between scenes one can be: in the world of the ended scene in front, numbered next, on the narrator\'s card', after.ok && after.worldId === W && after.number === 4 && after.card === 'The Redward', JSON.stringify(after));
    await openFile('The Redward - long');
    const fromLong = hub.sceneStartPlan();
    check('from the chat the scenes began from, too', fromLong.ok && fromLong.worldId === W && fromLong.number === 4, JSON.stringify(fromLong));
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    extensionSettings.lorebook.activeCampaignId = null;    // with a campaign on, a new chat is the campaign's world (D213, §31)
    await openPlain('Mara Vane - plain two');
    const plain = hub.sceneStartPlan();
    check('a chat whose world is not played as scenes has none to start (it has Play as scenes)', plain.ok === false && plain.reason === 'not-scenes', JSON.stringify(plain));
    extensionSettings.lorebook.activeCampaignId = 'camp1';
    extensionSettings.liveWorld.enabled = false;
    check('nor with Live World off', hub.sceneStartPlan().reason === 'off');
    extensionSettings.liveWorld.enabled = true;
    hub.__setRecapTransport(null);
}

console.log('\n§12 the openings are written with the people\'s lorebook entries (D177)');
{
    const W = 'first-descent';
    const books = {
        'FD - Campaign Complete': { entries: {
            11: { uid: 11, key: ['Kiyoha', 'oni'], comment: 'Kiyoha — who she is', content: 'KIYOHA — the company\'s front line. Big, loud, quick to laugh and quicker to temper; sings badly on the stair.', order: 90 },
            12: { uid: 12, key: ['Lysandra'], comment: 'Lysandra — who she is', content: 'LYSANDRA — the company\'s mage. Cool, composed; asks questions like an examiner.', order: 90 },
            16: { uid: 16, key: ['Jordan'], comment: 'FD: JORDAN — the healer', content: 'Jordan is the company\'s new healer, and nobody wanted him.', order: 100 },
        } },
        'FD - Continuity': { entries: { 0: { uid: 0, key: [], comment: 'STORY CANON', content: 'STYLE LAW: "sweetheart" is banned. RULING: the tests are over.', constant: true, order: 100 } } },
    };
    const read = [];
    hub.__setLoreReader(async (book) => { read.push(book); if (book === 'FD - Continuity' && read.filter(b => b === book).length === 2) throw new Error('the file is locked'); return books[book] || null; });
    let asked = null;
    hub.__setOpenersTransport(async (prompt) => { asked = prompt; return '{"when":{"date":"Day 46","time":"dawn"},"openers":[{"title":"a","text":"Kiyoha is singing, badly, at the gate.","who":["Kiyoha"]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}'; });
    const p = await hub.prepareScene({ worldId: W, place: { label: 'Hask' }, cast: ['Kiyoha', 'Dagger'], gap: { id: 'now' } });
    check('the world\'s campaign\'s books are read, and each person\'s own entry goes to the request under their name, with the player\'s own and the standing notes', p.ok && same(read, ['FD - Campaign Complete', 'FD - Continuity']) && asked.user.includes('[Kiyoha] KIYOHA — the company\'s front line') && asked.user.includes('sings badly on the stair') && asked.user.includes('[Jordan] Jordan is the company\'s new healer') && asked.user.includes('The story\'s standing notes:\nSTORY CANON: STYLE LAW: "sweetheart" is banned') && !asked.user.includes('LYSANDRA') && /no two of them sound alike/.test(asked.system), JSON.stringify([p.ok, p.reason, read]));
    check('the Start knows whose entries were found and who had none', same(p.lore.found, ['Kiyoha']) && same(p.lore.missing, ['Dagger']) && p.lore.standing === true && same(p.lore.books, ['FD - Campaign Complete', 'FD - Continuity']) && same(hub.pendingStart().lore, p.lore));
    hub.cancelStart();
    const p2 = await hub.prepareScene({ worldId: W, place: { label: 'Hask' }, cast: ['Lysandra'], gap: { id: 'now' } });
    check('a book that cannot be read is passed over: the scene still starts, with what the others hold', p2.ok && asked.user.includes('[Lysandra] LYSANDRA') && !asked.user.includes('standing notes') && same(p2.lore.books, ['FD - Campaign Complete']) && p2.lore.standing === false);
    hub.cancelStart();
    const p3 = await hub.prepareScene({ worldId: 'harbourside', place: { id: 'the-anchor' }, cast: ['Old Marit'], gap: { id: 'now' } });
    check('a world that is no campaign\'s reads none here, and its openings are asked for as before', (p3.ok || p3.reason === 'scene-open') && (!p3.ok || (!asked.user.includes('Their own notes') && same(p3.lore.books, []))), JSON.stringify([p3.ok, p3.reason]));
    hub.cancelStart();
    hub.__setLoreReader(null);
    hub.__setOpenersTransport(null);
}

console.log('\n§13 a scene holds the world still: it moves when the scene ends (D178)');
{
    const W = 'first-descent';
    const every = extensionSettings.liveWorld.every;
    extensionSettings.liveWorld.every = 2;
    let runs = 0;
    lw.__setWorldTransport(async () => { runs++; return '{"now":{"date":"Day 60","time":"noon"},"clocks":[],"moved":[],"news":[]}'; });
    const reply = async (text) => { chat.push(user('And then?')); chat.push(ai(text)); lw.onWorldMessageReceived(chat.length - 1); };
    // A long chat: the world moves every few replies, as it always has.
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - long three');
    await reply('One.');
    await reply('Two.');
    await wait(700);
    check('in a long chat the world still moves by the count of replies', lw.inScene() === false && runs === 1, `runs ${runs}`);
    // A scene: the same count is reached and nothing moves.
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 61","time":"morning"},"openers":[{"title":"a","text":"First.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}');
    const p = await hub.prepareScene({ worldId: W, place: { label: 'Hask' }, cast: [], gap: { id: 'now' } });
    const r = p.ok ? await hub.commitScene(p.token, { choice: 0 }) : p;
    runs = 0;
    await reply('One.');
    await reply('Two.');
    await reply('Three.');
    await wait(700);
    check('in a scene the replies are counted and the world is held: the party is in the scene, and nothing of what moves elsewhere reaches it', r.ok && lw.inScene() === true && runs === 0 && lw.getWorldState().sinceLast >= 2, JSON.stringify([r.ok, r.reason, runs, lw.getWorldState() && lw.getWorldState().sinceLast]));
    check('an advance armed by the count is refused in a scene; one asked for by hand still runs', (await lw.advanceNow({ reason: 'count' })).reason === 'scene' && (await lw.advanceNow({ reason: 'manual' })).ok !== undefined && runs === 1, `runs ${runs}`);
    // End: this is when the world moves.
    let gapRuns = 0;
    hub.__setGapTransport(async () => { gapRuns++; return '{"elapsed":"a day","now":{"date":"Day 61","time":"dusk"},"clocks":{},"moved":[],"blurb":"Word of the assay court reaches the lane.","heard":[]}'; });
    hub.__setRecapTransport(async () => '{"recap":"A day in Hask."}');
    const pe = await hub.prepareEnd();
    const ce = await hub.commitEnd({ recap: pe.recap, skipCanon: true });
    check('the world moves when the scene ends: one run, over the world\'s memory, and what moved is there to be read between scenes', pe.ok && ce.ok && ce.world === 'ok' && gapRuns === 1 && hub.atlasSource().kind === 'world' && hub.atlasSource().memory.stores.dooms_world.blurb === 'Word of the assay court reaches the lane.', JSON.stringify([pe.ok, ce.ok, ce.world, gapRuns]));
    check('an ended scene\'s chat is still a scene\'s: nothing moves by the count there either', lw.inScene() === true);
    extensionSettings.liveWorld.every = every;
    lw.__setWorldTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
    hub.__setOpenersTransport(null);
}

console.log('\n§14 the style law: what the narrator leaned on is held against the next scenes (D179)');
{
    const W = 'first-descent';
    hub.__setOpenersTransport(async (p) => { openersAsked = p; return '{"when":{"date":"Day 62","time":"morning"},"openers":[{"title":"a","text":"The lane, again.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}'; });
    let openersAsked = null;
    hub.__setRecapTransport(async () => '{"recap":"A scene of habits."}');
    const start = async () => { const p = await hub.prepareScene({ worldId: W, place: { label: 'Hask' }, cast: ['Kiyoha', 'Lysandra'], gap: { id: 'now' } }); return p.ok ? hub.commitScene(p.token, { choice: 0 }) : p; };
    // Off, as it is until switched on (D180): nothing is counted, nothing is held, the narrator is told nothing.
    check('the count of repeated phrases is off until it is switched on', hub.isStyleLawOn() === false);
    const s0 = await start();
    for (let i = 0; i < 4; i++) { chat.push(user(`Well, ${i}?`)); chat.push(ai(`"Step ${['up', 'down', 'back', 'in'][i]}, sweetheart," she says, with a slight knowing smile.`)); }
    const pe0 = await hub.prepareEnd();
    const ce0 = await hub.commitEnd({ recap: pe0.recap, skipCanon: true, skipWorld: true, bans: [{ phrase: 'sweetheart', kind: 'address', count: 4 }] });
    check('off: End counts nothing and shows no list, and holds nothing against the next scene even when handed phrases', s0.ok && pe0.ok && pe0.style === null && ce0.ok && ce0.style === undefined && hub.worldEntry(W).style.bans.length === 0, JSON.stringify([pe0.style, ce0.style, hub.worldEntry(W).style]));
    extensionSettings.hub.styleLaw = true;
    check('switched on in the settings, it is on', hub.isStyleLawOn() === true);
    const s1 = await start();
    check('a world with no law yet starts a scene with none in its brief or its openings', s1.ok && !meta.dooms_hub.brief.includes('Style law') && !/Style law/.test(openersAsked.system), JSON.stringify([s1.ok, s1.reason]));
    const who = ['Kiyoha', 'Lysandra'];
    const stock = ['turns with a slight knowing smile', 'answers with a slight knowing smile', 'hides a slight knowing smile', 'wears a slight knowing smile'];
    for (let i = 0; i < 8; i++) { chat.push(user(`Go on, ${i}.`)); chat.push(ai(`${who[i % 2]} ${stock[i % 4]}. "Step ${['up', 'down', 'back', 'in', 'out', 'over', 'aside', 'through'][i]}, sweetheart," she says.`)); }
    const pe = await hub.prepareEnd();
    const counted = Object.fromEntries(pe.style.phrases.map(p => [p.phrase, p]));
    check('End counts what the narrator leaned on in the scene, in code: the pet name everyone uses and the stock gesture, both chosen by themselves', pe.ok && pe.style.messages === 9 && counted.sweetheart && counted.sweetheart.kind === 'address' && counted.sweetheart.count === 8 && counted.sweetheart.ticked && counted['slight knowing smile'] && counted['slight knowing smile'].count === 8 && counted['slight knowing smile'].ticked && !pe.style.phrases.some(p => /kiyoha|lysandra/.test(p.phrase)), JSON.stringify(pe.style));
    const ce = await hub.commitEnd({ recap: pe.recap, skipCanon: true, skipWorld: true, bans: [{ phrase: 'sweetheart', kind: 'address', count: 8 }] });
    const law = hub.worldEntry(W).style;
    check('the phrases ticked on the sheet are the world\'s law; one left unticked is not', ce.ok && ce.style === 1 && same(law.bans.map(b => [b.phrase, b.kind, b.count, b.idle]), [['sweetheart', 'address', 8, 0]]), JSON.stringify(law));
    const s2 = await start();
    check('the next scene is told: its brief carries the law, and so does the request for its openings', s2.ok && meta.dooms_hub.brief.includes('Style law: the narration leaned on these and does not use them again: "sweetheart" as a way of addressing anyone.') && openersAsked.system.includes('"sweetheart" as a way of addressing anyone') && /no pet name or gesture is shared between them/.test(openersAsked.system), meta.dooms_hub && meta.dooms_hub.brief.slice(-260));
    for (let i = 0; i < 4; i++) { chat.push(user(`And ${i}?`)); chat.push(ai(`${who[i % 2]} ${stock[i % 4]} and says nothing.`)); }
    const pe2 = await hub.prepareEnd();
    const ce2 = await hub.commitEnd({ recap: pe2.recap, skipCanon: true, skipWorld: true });    // no sheet: End chooses by itself
    const law2 = hub.worldEntry(W).style;
    check('ended with no sheet, End chooses by itself: the stock gesture joins the law, whole and once; the pet name, not used this scene, has been idle one', ce2.ok && law2.bans.length === 2 && /slight knowing smile/.test(law2.bans[0].phrase) && law2.bans[0].idle === 0 && same([law2.bans[1].phrase, law2.bans[1].idle], ['sweetheart', 1]), JSON.stringify(law2));
    check('the law is the narrator\'s habit, not the world\'s memory: it is kept on the world\'s entry and no chat carries it', !('style' in hub.worldEntry(W).memory.stores) && !meta.dooms_style);
    // Switched off again: the list it made is kept where it is, and no scene is told of it.
    extensionSettings.hub.styleLaw = false;
    const s3 = await start();
    check('switched off again: the next scene is told nothing of the list, in its brief or its openings; the list itself is left as it was', s3.ok && !meta.dooms_hub.brief.includes('Style law') && !/Style law/.test(openersAsked.system) && same(hub.worldEntry(W).style, law2), JSON.stringify([s3.ok, s3.reason]));
    const pe3 = await hub.prepareEnd();
    await hub.commitEnd({ recap: pe3.recap, skipCanon: true, skipWorld: true });
    check('and ending a scene while it is off neither counts nor ages the list', pe3.style === null && same(hub.worldEntry(W).style, law2));
    hub.__setRecapTransport(null);
    hub.__setOpenersTransport(null);
}

console.log('\n§15 going straight on in a fresh chat (D181)');
{
    const W = 'first-descent';
    let openersAsked = null;
    let openerReply = '{"when":{"date":"Day 62","time":"dusk"},"openers":[{"title":"On the stair","text":"Kiyoha is still laughing when the lamp gutters.","who":["Kiyoha"]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}';
    hub.__setOpenersTransport(async (p) => { openersAsked = p; return openerReply; });
    let recapReply = '{"recap":"They went down to the third landing; Kiyoha took the front."}';
    hub.__setRecapTransport(async () => recapReply);
    let gapRuns = 0;
    hub.__setGapTransport(async () => { gapRuns++; return '{"elapsed":"a day","now":{"date":"Day 63","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}'; });
    // §14 left an ended scene in front: going on from it starts the next and ends nothing.
    const before = hub.worldEntry(W).scenes.length;
    const steps0 = [];
    const c0 = await hub.continueScene({ onStep: (w) => steps0.push(w) });
    check('from a scene that has ended already, the next is opened straight on and nothing is ended again', c0.ok && c0.stage === 'start' && hub.worldEntry(W).scenes.length === before + 1 && same(steps0, ['Writing how the next chapter opens…', 'Opening the next chapter…']) && hub.isScene() && !hub.currentScene().ended, JSON.stringify([c0, steps0]));
    // Played on: the tracker says where the story is and who is there now.
    const box = JSON.stringify({ date: { value: 'Day 62' }, time: { start: 'dusk', end: 'night' }, location: { value: 'The Black Stair, third landing' }, weather: { emoji: '🕯', forecast: 'still air' } });
    const thoughts = JSON.stringify({ characters: [{ name: 'Kiyoha', emoji: '🪓', thoughts: { content: 'x' } }, { name: 'Lysandra', emoji: '🦊', thoughts: { content: 'y' } }, { name: 'Jordan', emoji: '🙂', thoughts: { content: 'z' } }] });
    for (let i = 0; i < 3; i++) { chat.push(user(`Down, ${i}.`)); chat.push(ai(`Landing ${i + 1}. Kiyoha takes the front.${i === 2 ? ' "Well? Are you coming, healer?"' : ''}`)); }
    state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box, characterThoughts: thoughts });
    state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box, characterThoughts: thoughts });
    const len = hub.sceneLengthNow();
    check('the scene in front knows how long it has run and whether that is long enough for a fresh chat', len.count === 7 && len.nudgeAt === 60 && len.long === false && len.ended === false, JSON.stringify(len));
    extensionSettings.hub.nudgeAt = 5;
    check('past the length the player set, it is', hub.sceneLengthNow().long === true);
    extensionSettings.hub.nudgeAt = 60;
    const playedFile = ctxTarget.chatId;
    const playedId = hub.currentScene().mark.scene;
    const steps = [];
    gapRuns = 0;
    const c = await hub.continueScene({ onStep: (w) => steps.push(w) });
    const entry = hub.worldEntry(W);
    const prev = entry.scenes.find(x => x.id === playedId);
    const nextScene = entry.scenes[entry.scenes.length - 1];
    check('one go: the scene is ended with its record and the next is opened, each step said', c.ok && same(steps, ['Writing the record of the chapter…', 'Remembering the chapter…', 'Writing how the next chapter opens…', 'Opening the next chapter…']) && prev.status === 'ended' && prev.recap.startsWith('They went down to the third landing') && nextScene.status === 'open' && nextScene.id !== playedId && ctxTarget.chatId === c.file && ctxTarget.chatId !== playedFile, JSON.stringify([c, steps]));
    check('no time passes, so the world is not moved', gapRuns === 0);
    check('the next scene is where the story stood and with who was there, not where the last one began', meta.dooms_hub.place.label === 'The Black Stair, third landing' && same(meta.dooms_hub.cast, ['Kiyoha', 'Lysandra']) && meta.dooms_hub.gap.id === 'now', JSON.stringify([meta.dooms_hub.place, meta.dooms_hub.cast]));
    check('its opening is asked for as going straight on, with the words the last scene stopped on and the record of it', openersAsked.user.includes('What brought us here: The story goes straight on from the moment the last scene stopped') && openersAsked.user.includes('"Well? Are you coming, healer?"') && /this scene opens right after/i.test(openersAsked.user) && openersAsked.user.includes('Last scene: They went down to the third landing'), openersAsked.user.slice(0, 900));
    check('the first opening is the first message and the other two are its swipes', chat.length === 1 && chat[0].mes.startsWith('Kiyoha is still laughing') && chat[0].swipes.length === 3);
    // The record cannot be written: nothing is ended, and the End sheet is the way.
    chat.push(user('On.'));
    chat.push(ai('On, then.'));
    recapReply = '';
    const stuck = await hub.continueScene({});
    check('when the record cannot be written nothing is ended and nothing is started', stuck.ok === false && stuck.stage === 'end' && stuck.reason === 'no-recap' && hub.currentScene().ended === false && hub.worldEntry(W).scenes.length === entry.scenes.length);
    // No opening comes back: the scene is ended, the next is not started.
    recapReply = '{"recap":"On they went."}';
    openerReply = 'I would rather not.';
    const half = await hub.continueScene({});
    check('when no opening comes back the scene is ended and remembered, and the next is left to be started from the map', half.ok === false && half.stage === 'start' && half.reason === 'openers' && hub.currentScene().ended === true && hub.pendingStart() === null && hub.sceneStartPlan().ok === true, JSON.stringify(half));
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - plain four');
    check('a chat that is no scene has nothing to go on from, and no length', (await hub.continueScene({})).reason === 'not-scene' && hub.sceneLengthNow() === null);
    hub.__setRecapTransport(null);
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
}

console.log('\n§16 where the people stand and the open threads: written with the record, kept, told to the next scene (D188)');
{
    const W = 'first-descent';
    extensionSettings.hub.styleLaw = false;
    const utils = await import(`${DES}/src/utils/hub.js`);
    let openersAsked = null;
    hub.__setOpenersTransport(async (p) => { openersAsked = p; return '{"when":{"date":"Day 63","time":"morning"},"openers":[{"title":"a","text":"The lane, again.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}'; });
    const recapsAsked = [];
    let recapReply = () => '{"recap":"x"}';
    hub.__setRecapTransport(async (p) => { recapsAsked.push(p); return recapReply(p, recapsAsked.length); });
    hub.__setGapTransport(async () => '{"elapsed":"a day","now":{"date":"Day 64","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}');
    const start = async (cast = ['Kiyoha', 'Lysandra']) => { const p = await hub.prepareScene({ worldId: W, place: { label: 'Hask' }, cast, gap: { id: 'now' } }); return p.ok ? { ...(await hub.commitScene(p.token, { choice: 0 })), prep: p } : p; };
    const cont = () => hub.worldEntry(W).continuity;
    extensionSettings.hub.worlds[W].continuity = { people: [], threads: [], seq: 0 };    // what §9 took with the chat is set aside: this section starts from none
    check('a world whose scenes have said nothing of it has no continuity', cont().people.length === 0 && cont().threads.length === 0);

    // A scene: the record's request is asked for the people and the threads too, and its reply is checked.
    const s1 = await start();
    check('with nothing to tell, a scene\'s openings and brief say nothing of it', s1.ok && s1.prep.continuity.stand.length === 0 && s1.prep.continuity.threads === 0 && !openersAsked.user.includes('Where they stand now') && !meta.dooms_hub.brief.includes('Where they stand now') && !meta.dooms_hub.brief.includes('Still open'));
    chat.push(user('We go down.'));
    chat.push(ai('Kiyoha takes the front. On the Third Landing a stranger, Dagger, is waiting with the Factor\'s key. Lysandra says nothing.'));
    recapsAsked.length = 0;
    recapReply = () => JSON.stringify({
        recap: 'The company went down to the Third Landing and met Dagger, who holds the Factor\'s key.',
        people: [{ name: 'kiyoha', now: 'On the Third Landing, at the front; trusts Jordan with her back.' }, { name: 'Dagger', now: 'On the Third Landing with the Factor\'s key; has not said whose side he is on.' }, { name: 'Jordan', now: 'never told of' }, { name: 'Ghost', now: 'nobody the scene names' }],
        threads: { closed: [], opened: ['The Factor will want his key back.', 'Dagger has not said why he came.'] },
    });
    const pe = await hub.prepareEnd();
    check('the record\'s own request asks for them: one request, no other', recapsAsked.length === 1 && /"people": \[\{"name"/.test(recapsAsked[0].system) && /"threads": \{"closed"/.test(recapsAsked[0].system) && /never Jordan/.test(recapsAsked[0].system) && !recapsAsked[0].user.includes('Where they stood before') && !recapsAsked[0].user.includes('Open threads'));
    check('what it said comes back for the sheet: the people (in the world\'s spelling, the player and a stranger to the scene left out), the threads opened', pe.ok && same(pe.continuity.people.map(p => [p.name, p.was]), [['Kiyoha', ''], ['Dagger', '']]) && same(pe.continuity.opened.map(t => t.text), ['The Factor will want his key back.', 'Dagger has not said why he came.']) && pe.continuity.closed.length === 0 && pe.continuity.open === 0, JSON.stringify(pe.continuity));
    // The sheet's corrections are what is kept: Kiyoha reworded, Dagger crossed off, one thread reworded.
    const ce = await hub.commitEnd({ recap: pe.recap, skipCanon: true, skipWorld: true, continuity: { people: [{ name: 'Kiyoha', now: 'On the Third Landing, at the front; trusts Jordan with her back and has said so.' }], opened: ['The Factor will want his key back, and soon.', 'Dagger has not said why he came.'], closed: [] } });
    check('End keeps what the sheet handed it, and says so', ce.ok && same(ce.continuity, { people: 1, opened: 2, closed: 0 }) && cont().people.length === 1 && cont().people[0].now.endsWith('has said so.') && cont().people[0].scene === hub.currentScene().mark.scene && same(cont().threads.map(t => t.text), ['The Factor will want his key back, and soon.', 'Dagger has not said why he came.']) && /1 person's standing kept, 2 threads opened/.test(utils.describeEndResult(ce)), utils.describeEndResult(ce));
    check('it is kept with the world in the settings', extensionSettings.hub.worlds[W].continuity.threads.length === 2);

    // The next scene is told: its openings and its brief.
    const s2 = await start(['Kiyoha', 'Lysandra']);
    check('the next scene\'s openings are told where its people stand and what is open', s2.ok && openersAsked.user.includes('Where they stand now:\n- Kiyoha: On the Third Landing, at the front; trusts Jordan with her back and has said so\n') && openersAsked.user.includes('Left open by the story so far') && openersAsked.user.includes('- Dagger has not said why he came') && /that is how the story left them/.test(openersAsked.system) && same(s2.prep.continuity, { stand: ['Kiyoha'], threads: 2 }), openersAsked.user.slice(0, 1200));
    check('and so is its brief, which the narrator has every reply', meta.dooms_hub.brief.includes('Where they stand now: Kiyoha: On the Third Landing, at the front; trusts Jordan with her back and has said so.') && meta.dooms_hub.brief.includes('Still open: Dagger has not said why he came; The Factor will want his key back, and soon.'), meta.dooms_hub.brief);

    // Its record is told where they stood and what was open; with no sheet (the command), what the record said is kept.
    chat.push(user('We give the key back.'));
    chat.push(ai('The Factor takes his key without a word. Lysandra laughs for the first time in days. Kiyoha sleeps.'));
    recapsAsked.length = 0;
    recapReply = () => JSON.stringify({ recap: 'The key went back to the Factor.', people: [{ name: 'Kiyoha', now: 'Asleep at the stair foot; the debt of the key is off her mind.' }, { name: 'Lysandra', now: 'In Hask, laughing again; her ink is still gone.' }], threads: { closed: [1], opened: ['Lysandra still has no ink.'] } });
    const ended = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('a record is told where the scene\'s people stood before it and the threads open before it, numbered', recapsAsked.length === 1 && recapsAsked[0].user.includes('Where they stood before this scene:\n- Kiyoha: On the Third Landing') && recapsAsked[0].user.includes('Open threads:\n1. The Factor will want his key back, and soon.\n2. Dagger has not said why he came.'), recapsAsked[0].user.slice(0, 700));
    check('with no sheet, what the record said is kept: the people stand anew, the settled thread is gone, the new one is open', ended.ok && same(ended.continuity, { people: 2, opened: 1, closed: 1 }) && cont().people.find(p => p.name === 'Kiyoha').now.startsWith('Asleep at the stair foot') && cont().people.find(p => p.name === 'Lysandra').now.startsWith('In Hask, laughing') && same(cont().threads.map(t => t.text), ['Dagger has not said why he came.', 'Lysandra still has no ink.']), JSON.stringify(cont()));

    // What a prepared End said is this chat's, for this last reply: a reply later, it is not kept unseen.
    const s3 = await start(['Kiyoha']);
    chat.push(user('On.'));
    chat.push(ai('Kiyoha wakes.'));
    recapReply = () => JSON.stringify({ recap: 'Kiyoha woke.', people: [{ name: 'Kiyoha', now: 'Awake and hungry.' }], threads: { opened: ['Breakfast is owed.'] } });
    const pe3 = await hub.prepareEnd();
    chat.push(user('And then?'));
    chat.push(ai('Nothing yet.'));
    const ce3 = await hub.commitEnd({ recap: pe3.recap, skipCanon: true, skipWorld: true });
    check('a record written before the scene went on is not kept unseen once the scene has gone on', s3.ok && pe3.ok && ce3.ok && ce3.continuity === undefined && cont().people.find(p => p.name === 'Kiyoha').now.startsWith('Asleep') && cont().threads.length === 2);

    // A long scene, read in two passes: the second is told how things stand so far, and its numbers are of that list.
    const s4 = await start(['Kiyoha']);
    for (let i = 0; i < 26; i++) { chat.push(user(`Step ${i}. ${'We go on down the stair. '.repeat(20)}`)); chat.push(ai(`Kiyoha goes first, step ${i}. ${'The stair goes on down. '.repeat(40)}`)); }
    recapsAsked.length = 0;
    recapReply = (p, n) => (n === 1
        ? JSON.stringify({ recap: 'They went down.', people: [{ name: 'Kiyoha', now: 'Halfway down, tired.' }], threads: { closed: [], opened: ['The lamp oil is running low.'] } })
        : JSON.stringify({ recap: 'They went down and found oil.', people: [{ name: 'Kiyoha', now: 'At the stair foot, rested.' }], threads: { closed: [3], opened: [] } }));
    const pe4 = await hub.prepareEnd();
    check('a long scene is read in passes; the later pass is told how things stand so far, the thread the scene opened numbered with the rest', pe4.ok && pe4.pages >= 2 && recapsAsked.length === pe4.pages && recapsAsked[1].user.includes('Where they stand as of the record so far:\n- Kiyoha: Halfway down, tired.') && recapsAsked[1].user.includes('3. The lamp oil is running low.'), `${pe4.pages} pages; ${recapsAsked.length} asked`);
    {
        const u1 = String(recapsAsked[1].user);
        const lead = u1.includes('The lines just before this part') ? u1.slice(u1.indexOf('The lines just before this part'), u1.indexOf('The scene, continued:\n')) : '';
        const lastOfFirst = String(recapsAsked[0].user).split('The scene:\n').pop().split('\n').filter(x => x.trim() && !/^Answer with/.test(x)).pop();
        check('End\'s later pass is handed the last lines of the page before it too, to read across the cut (D199); the first pass has none', !String(recapsAsked[0].user).includes('The lines just before this part') && !!lead && !!lastOfFirst && lead.includes(lastOfFirst), JSON.stringify([lead.length, String(lastOfFirst).slice(0, 60)]));
    }
    check('what stands at the end is the last pass\'s word; a thread the scene opened and settled leaves no trace', same(pe4.continuity.people.map(p => p.now), ['At the stair foot, rested.']) && pe4.continuity.people[0].was.startsWith('Asleep') && pe4.continuity.opened.length === (pe4.pages > 2 ? pe4.continuity.opened.length : 0) && pe4.continuity.closed.length === 0 && pe4.continuity.open === 2, JSON.stringify(pe4.continuity));
    const ce4 = await hub.commitEnd({ recap: pe4.recap, skipCanon: true, skipWorld: true });
    check('ended, the world has it', ce4.ok && cont().people.find(p => p.name === 'Kiyoha').now === 'At the stair foot, rested.' && cont().threads.length === 2);

    // A scene the world has moved past does not overwrite what a later scene left.
    const old = await start(['Kiyoha']);
    const oldId = hub.currentScene().mark.scene;
    chat.push(user('Wait here.'));
    chat.push(ai('Kiyoha waits.'));
    await wait(5);
    check('a scene set aside', hub.setSceneAside(W, oldId) === true || hub.worldEntry(W).scenes.find(x => x.id === oldId).status === 'aside');
    await wait(5);
    const later = await start(['Kiyoha']);
    chat.push(user('Later.'));
    chat.push(ai('Kiyoha has moved on to the gate.'));
    recapReply = () => JSON.stringify({ recap: 'Later, at the gate.', people: [{ name: 'Kiyoha', now: 'At the gate, a day on.' }], threads: { opened: [] } });
    const laterEnd = await hub.endScene({ skipCanon: true, skipWorld: true });
    const back = await hub.openSceneChat(W, oldId);
    recapReply = () => JSON.stringify({ recap: 'She waited.', people: [{ name: 'Kiyoha', now: 'Waiting on the stair, a day before.' }], threads: { opened: ['An older thread.'] } });
    const stalePrep = await hub.prepareEnd();
    const staleEnd = await hub.commitEnd({ recap: stalePrep.recap, skipCanon: true, skipWorld: true });
    check('a scene that began before a later one ended keeps the world\'s continuity as the later one left it', old.ok && later.ok && laterEnd.ok && back.ok && stalePrep.ok && stalePrep.stale === true && staleEnd.ok && staleEnd.continuity === undefined && cont().people.find(p => p.name === 'Kiyoha').now === 'At the gate, a day on.' && !cont().threads.some(t => t.text === 'An older thread.'), JSON.stringify([stalePrep.stale, staleEnd.continuity, cont().people]));

    // Going straight on carries it too.
    const s5 = await start(['Kiyoha']);
    chat.push(user('On we go.'));
    chat.push(ai('Kiyoha shoulders her axe.'));
    recapReply = () => JSON.stringify({ recap: 'On they went.', people: [{ name: 'Kiyoha', now: 'On the road, axe shouldered.' }], threads: { opened: ['The road is watched.'] } });
    const on = await hub.continueScene({});
    check('going straight on keeps what the record said, and the scene it opens is told it', s5.ok && on.ok && cont().people.find(p => p.name === 'Kiyoha').now === 'On the road, axe shouldered.' && cont().threads.some(t => t.text === 'The road is watched.') && meta.dooms_hub.brief.includes('Where they stand now: Kiyoha: On the road, axe shouldered') && meta.dooms_hub.brief.includes('The road is watched'), meta.dooms_hub.brief);
    await hub.endScene({ skipCanon: true, skipWorld: true });

    hub.__setRecapTransport(null);
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - plain five');
}

console.log('\n§17 the continuity book: the world\'s own lorebook, written at End, the player\'s to edit (D189)');
{
    const W = 'first-descent';
    const utils = await import(`${DES}/src/utils/hub.js`);
    let openersAsked = null;
    hub.__setOpenersTransport(async (p) => { openersAsked = p; return '{"when":{"date":"Day 70","time":"morning"},"openers":[{"title":"a","text":"The lane, again.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}'; });
    const recapsAsked = [];
    let recapReply = () => '{"recap":"x"}';
    hub.__setRecapTransport(async (p) => { recapsAsked.push(p); return recapReply(p); });
    const start = async (cast = ['Kiyoha', 'Lysandra']) => { const p = await hub.prepareScene({ worldId: W, place: { label: 'Hask' }, cast, gap: { id: 'now' } }); return p.ok ? { ...(await hub.commitScene(p.token, { choice: 0 })), prep: p } : p; };
    const play = () => { chat.push(user('On.')); chat.push(ai('Kiyoha and Lysandra go on. Dagger follows.')); };
    const cont = () => hub.worldEntry(W).continuity;
    const entryOf = (title) => Object.values(shelf.get(hub.continuityBookOf(W)).entries).find(e => e.comment === title);

    // The book was made by the first End that had anything to keep (§9's, when the chat was taken), and filed with the campaign.
    check('the first continuity made the book: named after the campaign, filed with it', filed.length >= 1 && filed[0][0] === 'camp1' && filed[0][1] === 'First Descent - Scenes Continuity' && shelf.has('First Descent - Scenes Continuity') && extensionSettings.lorebook.campaigns.camp1.books.includes('First Descent - Scenes Continuity'), JSON.stringify(filed));
    const name = hub.continuityBookOf(W);
    check('the world knows its book, and the book holds an entry a person and one for the threads', !!name && shelf.has(name) && !!entryOf('Kiyoha: as things stand now') && entryOf('Kiyoha: as things stand now').content === 'Kiyoha, as the story stands now: On the road, axe shouldered.' && same(entryOf('Kiyoha: as things stand now').key, ['Kiyoha']) && entryOf('Kiyoha: as things stand now').constant === false && entryOf('Open threads').constant === true && entryOf('Open threads').content.includes('- The road is watched.'), JSON.stringify(shelf.get(name)));
    check('a name another book has is left to that book: this world\'s was given the next free one', name === 'First Descent - Scenes Continuity 2' && filed.some(f => f[1] === name));

    // Switched off (the campaign is not on): the brief carries where people stand. Switched on: the book does, and the brief leaves it out.
    const off = await start();
    check('with the book switched off a scene\'s brief says where its people stand and what is open', off.ok && meta.dooms_hub.brief.includes('Where they stand now: Kiyoha: On the road, axe shouldered') && meta.dooms_hub.brief.includes('Still open:'));
    check('the openings are not given the continuity book as a person\'s own notes: it is given by itself', openersAsked.user.includes('Where they stand now:\n- Kiyoha: On the road, axe shouldered') && !openersAsked.user.includes('as the story stands now'));
    play();
    recapReply = () => JSON.stringify({ recap: 'On they went.', people: [{ name: 'Kiyoha', now: 'At the gate of Hask, tired.' }], threads: { opened: [] } });
    const e1 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('End writes the book: the person\'s entry says how they stand now, and End says the book was written', e1.ok && e1.book === 'ok' && e1.bookResult.made === false && e1.bookResult.written === 1 && entryOf('Kiyoha: as things stand now').content === 'Kiyoha, as the story stands now: At the gate of Hask, tired.' && /the continuity book written/.test(utils.describeEndResult(e1)), JSON.stringify(e1.bookResult));
    booksOn.add(name);
    const on = await start();
    check('with the book switched on, SillyTavern carries it: the brief leaves both out, the openings are still told', on.ok && !meta.dooms_hub.brief.includes('Where they stand now') && !meta.dooms_hub.brief.includes('Still open') && openersAsked.user.includes('Where they stand now:\n- Kiyoha: At the gate of Hask, tired'), meta.dooms_hub.brief);

    // The player rewrites an entry in the book: it is how things stand.
    entryOf('Kiyoha: as things stand now').content = 'RUN 4: Kiyoha is Jordan\'s lover and says so in front of the company. She will not go down the stair without him.';
    entryOf('Kiyoha: as things stand now').key.push('oni');
    play();
    recapsAsked.length = 0;
    recapReply = () => JSON.stringify({ recap: 'A quiet day.', people: [{ name: 'Kiyoha', now: 'In Hask, rested.' }], threads: { opened: [] } });
    const pe = await hub.prepareEnd();
    check('a text the player wrote in the book is how things stood: the record is told it, and the sheet shows it', pe.ok && recapsAsked[0].user.includes('- Kiyoha: RUN 4: Kiyoha is Jordan\'s lover') && pe.continuity.people[0].was.startsWith('RUN 4: Kiyoha is Jordan\'s lover') && cont().people.find(p => p.name === 'Kiyoha').by === 'you' && pe.book === name);
    // Going straight on has no sheet: what the player wrote is not replaced unseen.
    const unseen = await hub.commitEnd({ recap: pe.recap, skipCanon: true, skipWorld: true });
    check('an End nobody was shown leaves what the player wrote as they wrote it, and says so', unseen.ok && same(unseen.continuityKept, ['Kiyoha']) && unseen.continuity.people === 0 && entryOf('Kiyoha: as things stand now').content.startsWith('RUN 4: Kiyoha is Jordan\'s lover') && cont().people.find(p => p.name === 'Kiyoha').now.startsWith('RUN 4') && /Kiyoha left as you wrote it in the book/.test(utils.describeEndResult(unseen)), utils.describeEndResult(unseen));
    // With the sheet, the player sees the new line and keeps it: the entry is written, its keys left as they made them.
    const s3 = await start();
    check('the next scene is told what the player wrote', s3.ok && openersAsked.user.includes('- Kiyoha: RUN 4: Kiyoha is Jordan\'s lover'));
    play();
    const pe3 = await hub.prepareEnd();
    const seen = await hub.commitEnd({ recap: pe3.recap, skipCanon: true, skipWorld: true, continuity: { people: [{ name: 'Kiyoha', now: 'In Hask, rested; still Jordan\'s lover.' }], opened: [], closed: [] } });
    check('an End the player saw takes its place: the entry\'s text is written, the keys they added left alone', seen.ok && seen.continuityKept === undefined && entryOf('Kiyoha: as things stand now').content === 'Kiyoha, as the story stands now: In Hask, rested; still Jordan\'s lover.' && same(entryOf('Kiyoha: as things stand now').key, ['Kiyoha', 'oni']) && !cont().people.find(p => p.name === 'Kiyoha').by);

    // The threads' entry edited: a line deleted settles the thread, a line added opens one.
    const th = entryOf('Open threads');
    const before = cont().threads.map(t => t.text);
    th.content = `Still open in the story:\n- ${before[0]}\n- Solveig's stair rule has not been tested.`;
    const s4 = await start();
    check('a thread added by hand in the book is told to the next scene; one deleted there is settled', s4.ok && same(cont().threads.map(t => t.text), [before[0], 'Solveig\'s stair rule has not been tested.']) && openersAsked.user.includes('- Solveig\'s stair rule has not been tested'), JSON.stringify(cont().threads));
    // An entry deleted in the book: the person's standing is let go.
    const lys = entryOf('Lysandra: as things stand now');
    check('Lysandra has an entry of her own', !!lys);
    delete shelf.get(name).entries[lys.uid];
    play();
    recapReply = () => JSON.stringify({ recap: 'Nothing much.', people: [], threads: { opened: [] } });
    const e4 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('an entry the player deleted is not made again: that person\'s standing is let go', e4.ok && !cont().people.some(p => p.name === 'Lysandra') && !entryOf('Lysandra: as things stand now') && e4.book === 'ok');
    // An entry of the player's own, added to DES's book, is never touched.
    shelf.get(name).entries[900] = { uid: 900, comment: 'The stair rule', key: ['stair'], content: 'Nobody goes down alone.', constant: true };
    const s5 = await start(['Kiyoha']);
    play();
    recapReply = () => JSON.stringify({ recap: 'Down a step.', people: [{ name: 'Kiyoha', now: 'On the first step.' }], threads: { opened: ['The first step is loose.'] } });
    const e5 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('an entry the player added to the book is left exactly as it is while the others are written', s5.ok && e5.ok && same(shelf.get(name).entries[900], { uid: 900, comment: 'The stair rule', key: ['stair'], content: 'Nobody goes down alone.', constant: true }) && entryOf('Kiyoha: as things stand now').content.endsWith('On the first step.') && entryOf('Open threads').content.includes('- The first step is loose.') && entryOf('Open threads').content.includes('- Solveig\'s stair rule has not been tested.'));

    // Renamed in the Lore Library: the world follows. Deleted: forgotten, and the next End writes a new book whole.
    shelf.set('FD - Where things stand', shelf.get(name));
    shelf.delete(name);
    hub.onHubBookRenamed(name, 'FD - Where things stand');
    check('the book renamed in the Lore Library: the world follows the name', hub.continuityBookOf(W) === 'FD - Where things stand' && !!entryOf('Kiyoha: as things stand now'));
    shelf.delete('FD - Where things stand');
    hub.onHubBookDeleted('FD - Where things stand');
    check('the book deleted in the Lore Library: the world forgets it and keeps its continuity', hub.continuityBookOf(W) === '' && cont().people.some(p => p.name === 'Kiyoha') && cont().threads.length >= 2);
    const s6 = await start(['Kiyoha']);
    play();
    recapReply = () => JSON.stringify({ recap: 'Another step.', people: [{ name: 'Kiyoha', now: 'On the second step.' }], threads: { opened: [] } });
    const e6 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('the next End makes a new book and writes it whole', s6.ok && e6.ok && e6.book === 'ok' && e6.bookResult.made === true && !!hub.continuityBookOf(W) && shelf.has(hub.continuityBookOf(W)) && entryOf('Kiyoha: as things stand now').content.endsWith('On the second step.') && !!entryOf('Open threads') && /the continuity book "[^"]+" made/.test(utils.describeEndResult(e6)), JSON.stringify(e6.bookResult));
    // A book that vanished without a word (the file deleted outside DES) is noticed the same way.
    shelf.delete(hub.continuityBookOf(W));
    const s7 = await start(['Kiyoha']);
    check('a book that is simply gone is noticed at the next Start: forgotten, the continuity kept and told', s7.ok && hub.continuityBookOf(W) === '' && openersAsked.user.includes('- Kiyoha: On the second step'));
    play();
    // A lorebook that fails does not stop End.
    hub.__setBookApi({ names: async () => { throw new Error('the lorebooks are away'); } });
    const e7 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('a lorebook that cannot be reached does not stop End: the scene is ended, the continuity kept, the book said to be unwritten', e7.ok && e7.book === 'failed' && cont().people.find(p => p.name === 'Kiyoha').now === 'On the second step.' && /the continuity book not written/.test(utils.describeEndResult(e7)));
    hub.__setBookApi(null);
    hub.__setRecapTransport(null);
    hub.__setOpenersTransport(null);
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - plain six');
}

console.log('\n§18 what a scene contradicts, and one Undo of End (D190)');
{
    const W = 'first-descent';
    const utils = await import(`${DES}/src/utils/hub.js`);
    // A shelf again, and the campaign's books as the player has them: who people are, and the hand-made Continuity.
    hub.__setBookApi({
        names: async () => [...shelf.keys()], load: async (name) => shelf.get(name) || null, save: async (name, data) => { shelf.set(name, data); }, create: async (name) => { shelf.set(name, { entries: {} }); },
        entry: async (name, data) => { const ids = Object.keys(data.entries).map(Number); const uid = ids.length ? Math.max(...ids) + 1 : 0; data.entries[uid] = { uid, key: [], comment: '', content: '', constant: false, disable: false }; return data.entries[uid]; },
        active: async (name) => booksOn.has(name), remove: async (name, data, uid) => { delete data.entries[uid]; },
        file: async (campaignId, name) => { filed.push([campaignId || '', name]); if (campaignId) extensionSettings.lorebook.campaigns[campaignId].books.push(name); },
    });
    const lore = {
        'FD - Campaign Complete': { entries: { 11: { uid: 11, key: ['Kiyoha', 'oni'], comment: 'Kiyoha — who she is', content: 'KIYOHA — the company\'s front line. She and Solveig came up the stair together and she trusts her with the rope.', order: 90 } } },
        'FD - Continuity': { entries: { 0: { uid: 0, key: [], comment: 'STORY CANON', content: 'RULING: the tests are over. LOOT LAW: the Factor\'s key was returned in run 2.', constant: true, order: 100 } } },
    };
    extensionSettings.lorebook.campaigns.camp1.books = ['FD - Campaign Complete', 'FD - Continuity', ...extensionSettings.lorebook.campaigns.camp1.books.filter(b => b.includes('Scenes Continuity'))];
    hub.__setLoreReader(async (book) => lore[book] || null);
    let openersAsked = null;
    hub.__setOpenersTransport(async (p) => { openersAsked = p; return '{"when":{"date":"Day 80","time":"morning"},"openers":[{"title":"a","text":"The lane, again.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}'; });
    const recapsAsked = [];
    let recapReply = () => '{"recap":"x"}';
    hub.__setRecapTransport(async (p) => { recapsAsked.push(p); return recapReply(p); });
    let gapRuns = 0;
    hub.__setGapTransport(async () => { gapRuns++; return '{"elapsed":"a day","now":{"date":"Day 81","time":"dawn"},"clocks":{},"moved":[],"blurb":"A day went by.","heard":[]}'; });
    const start = async (cast = ['Kiyoha']) => { const p = await hub.prepareScene({ worldId: W, place: { label: 'Hask' }, cast, gap: { id: 'now' } }); return p.ok ? { ...(await hub.commitScene(p.token, { choice: 0 })), prep: p } : p; };
    const entry = () => hub.worldEntry(W);
    const bookEntry = (title) => { const b = shelf.get(hub.continuityBookOf(W)); return b ? Object.values(b.entries).find(e => e.comment === title) : undefined; };
    const clash = { scene: 'Dagger still holds the Factor\'s key.', established: 'The Factor\'s key was returned in run 2.', source: 'the standing notes' };

    // A scene first, so the world has its continuity book with an entry for Kiyoha and one for the threads.
    const s0 = await start();
    chat.push(user('A day in Hask.'));
    chat.push(ai('Kiyoha rests.'));
    recapReply = () => JSON.stringify({ recap: 'A day in Hask.', people: [{ name: 'Kiyoha', now: 'In Hask, rested.' }], threads: { opened: ['The stair is still unmapped.'] }, conflicts: [] });
    const e0 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('a scene that contradicts nothing ends as before, and the world has its book', s0.ok && e0.ok && e0.conflicts === undefined && e0.book === 'ok' && !!bookEntry('Kiyoha: as things stand now') && !!bookEntry('Open threads'), JSON.stringify(e0.bookResult));

    // A scene whose record finds a contradiction.
    const s1 = await start();
    chat.push(user('Where is the key?'));
    chat.push(ai('Dagger turns the Factor\'s key over in his fingers. Kiyoha says she has never met Solveig.'));
    cn.onCanonChatChanged();
    const line = cn.addCanonLine({ kind: 'thing', name: 'The Factor\'s key', text: 'Returned to the Factor at the Counting Room.' });
    await persistence.saveChatData({ immediate: true });
    recapsAsked.length = 0;
    recapReply = () => JSON.stringify({ recap: 'Dagger showed the key.', people: [{ name: 'Kiyoha', now: 'In Hask, puzzled by Dagger.' }], threads: { opened: ['Why does Dagger have the key?'] }, conflicts: [clash, { scene: 'Kiyoha says she has never met Solveig.', established: 'She and Solveig came up the stair together.', source: 'Kiyoha\'s notes' }, { scene: 'half' }] });
    const before = JSON.parse(JSON.stringify(entry()));
    const ledgerBefore = JSON.stringify(meta.dooms_canon);
    const pe = await hub.prepareEnd();
    check('the record\'s one request is given what was established: the chat\'s ledger, the people\'s own lorebook entries and the standing notes, and is asked what the scene contradicts', s1.ok && pe.ok && !!line && recapsAsked.length === 1 && recapsAsked[0].user.includes('What the story has established (the ledger):') && recapsAsked[0].user.includes('Returned to the Factor at the Counting Room.') && pe.checked.ledger === true && recapsAsked[0].user.includes('The people\'s own notes:\n[Kiyoha] KIYOHA — the company\'s front line.') && recapsAsked[0].user.includes('The story\'s standing notes:') && recapsAsked[0].user.includes('LOOT LAW: the Factor\'s key was returned in run 2.') && /"conflicts": \[\{"scene"/.test(recapsAsked[0].system), recapsAsked[0].user.slice(0, 900));
    check('the continuity book is not given as a person\'s own notes: where they stood is told by itself', !recapsAsked[0].user.includes('as the story stands now'));
    check('what it found comes back for the sheet, with what it was checked against', pe.conflicts.length === 2 && same(pe.conflicts[0], clash) && pe.conflicts[1].source === 'Kiyoha\'s notes' && same(pe.checked.notes, ['Kiyoha']) && pe.checked.standing === true, JSON.stringify([pe.conflicts, pe.checked]));

    // Going straight on stops: the contradictions are the player's to see first. The sheet then shows that same record.
    const held = await hub.continueScene({});
    check('going straight on stops when the record found a contradiction: nothing is ended, and it says why', held.ok === false && held.reason === 'conflicts' && held.conflicts === 2 && held.stage === 'end' && hub.currentScene().ended === false && entry().scenes.find(x => x.id === hub.currentScene().mark.scene).status === 'open');
    const asked = recapsAsked.length;
    const again = await hub.prepareEnd();
    check('the End sheet then shows the record that was written: nothing is asked again', again.ok && again.conflicts.length === 2 && again.recap === 'Dagger showed the key.' && recapsAsked.length === asked);

    // Ended from the sheet: the list is kept with the scene, the world moves, the book is written.
    gapRuns = 0;
    const sceneId = hub.currentScene().mark.scene;
    const ce = await hub.commitEnd({ recap: again.recap, skipCanon: true, continuity: { people: [{ name: 'Kiyoha', now: 'In Hask, puzzled by Dagger.' }], opened: ['Why does Dagger have the key?'], closed: [] }, conflicts: again.conflicts });
    const record = () => entry().scenes.find(x => x.id === sceneId);
    check('ended, the scene keeps what it contradicted, and End says so', ce.ok && ce.conflicts === 2 && record().status === 'ended' && record().conflicts.length === 2 && /2 things in it contradict what was established/.test(utils.describeEndResult(ce)) && ce.undo === true, utils.describeEndResult(ce));
    check('that End moved the world, changed where Kiyoha stands, opened a thread and wrote the book', gapRuns === 1 && entry().memory.facts.date === 'Day 81' && entry().continuity.people.find(p => p.name === 'Kiyoha').now === 'In Hask, puzzled by Dagger.' && entry().continuity.threads.some(t => t.text === 'Why does Dagger have the key?') && bookEntry('Kiyoha: as things stand now').content.endsWith('puzzled by Dagger.') && bookEntry('Open threads').content.includes('- Why does Dagger have the key?') && meta.dooms_hub.endedAt > 0);

    // One Undo puts it all back.
    const can = hub.canUndoEnd();
    check('the End can be put back while its scene\'s chat is in front and no scene has started since', can.ok && can.scene === sceneId);
    const kiyohaBefore = before.continuity.people.find(p => p.name === 'Kiyoha').now;
    const un = await hub.undoEnd();
    check('undone: the scene is open again, its record as it was, the chat\'s mark not ended', un.ok && un.scene === sceneId && record().status === 'open' && record().recap === '' && !record().conflicts && meta.dooms_hub.endedAt === 0 && hub.currentScene().ended === false && hub.isScene());
    check('the world is as it was before the End: its memory, its date, where people stand, the threads', same(entry().memory, before.memory) && entry().continuity.people.find(p => p.name === 'Kiyoha').now === kiyohaBefore && same(entry().continuity.threads, before.continuity.threads) && same(entry().scenes, before.scenes) && same(entry().style, before.style), JSON.stringify([entry().memory.facts, entry().continuity.people]));
    check('the continuity book is as it was: the text End replaced is back, and it is still the world\'s book', bookEntry('Kiyoha: as things stand now').content === `Kiyoha, as the story stands now: ${kiyohaBefore}` && !bookEntry('Open threads').content.includes('Why does Dagger have the key?') && hub.continuityBookOf(W) === before.continuity.book.name && same(entry().continuity.book, before.continuity.book), JSON.stringify(shelf.get(hub.continuityBookOf(W))));
    check('the chat\'s ledger is as it was', JSON.stringify(meta.dooms_canon) === ledgerBefore);
    check('there is one Undo: it is not offered twice', hub.canUndoEnd().ok === false && (await hub.undoEnd()).ok === false);
    check('the chat\'s messages were never touched', chat.length === 3 && chat[2].mes.includes('never met Solveig'));

    // Put right and ended again: Canon reads the scene this time, and the Undo puts the ledger back too.
    chat[2].mes = 'Dagger turns a brass token over in his fingers. Kiyoha nods to Solveig.';
    chat[2].swipes = [chat[2].mes];
    recapReply = () => JSON.stringify({ recap: 'Dagger showed a token.', people: [{ name: 'Kiyoha', now: 'In Hask, at ease.' }], threads: { opened: [] }, conflicts: [] });
    cn.__setCanonTransport(async () => '{"add":[{"kind":"fact","name":"Dagger","text":"Dagger carries a brass token."}],"drop":[]}');
    const pe2 = await hub.prepareEnd();
    const ce2 = await hub.commitEnd({ recap: pe2.recap, skipWorld: true, continuity: { people: [{ name: 'Kiyoha', now: 'In Hask, at ease.' }], opened: [], closed: [] }, conflicts: pe2.conflicts });
    check('put right and ended again: no contradiction is found or kept, and the ledger has read the scene', pe2.ok && pe2.conflicts.length === 0 && ce2.ok && ce2.conflicts === undefined && !record().conflicts && ce2.canon === 'ok' && JSON.stringify(meta.dooms_canon).includes('brass token') && !/contradict/.test(utils.describeEndResult(ce2)), JSON.stringify([ce2.canon, pe2.conflicts]));
    const un2 = await hub.undoEnd();
    check('that End undone: the ledger is as it was before Canon read the scene, so ending again reads it afresh', un2.ok && JSON.stringify(meta.dooms_canon) === ledgerBefore && !meta.dooms_hub.end && cn.getCanon().entries.length === 1 && cn.getCanon().entries[0].name === 'The Factor\'s key', JSON.stringify(meta.dooms_canon));
    cn.__setCanonTransport(null);
    const ce3 = await hub.commitEnd({ recap: pe2.recap, skipCanon: true, skipWorld: true, continuity: { people: [], opened: [], closed: [] }, conflicts: [] });
    check('ended once more', ce3.ok && hub.canUndoEnd().ok === true);

    // The Undo is this scene's chat's, and goes when the world goes on.
    ctxTarget.characterId = 0;
    await openPlain('Mara Vane - plain seven');
    check('from another chat there is nothing to undo', hub.canUndoEnd().ok === false);
    const s2 = await start();
    play2();
    function play2() { chat.push(user('On.')); chat.push(ai('Kiyoha goes on.')); }
    recapReply = () => JSON.stringify({ recap: 'On.', people: [], threads: { opened: [] }, conflicts: [] });
    const e2 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('a scene ended by the command can be put back the same way', s2.ok && e2.ok && e2.undo === true && hub.canUndoEnd().ok === true);
    const s3 = await start();
    check('once the next scene starts the last End is not put back', s3.ok && hub.canUndoEnd().ok === false && (await hub.undoEnd()).reason === 'none');
    play2();
    // The command has no sheet: what the record found is kept with the scene and said in its answer.
    recapReply = () => JSON.stringify({ recap: 'On again.', people: [], threads: { opened: [] }, conflicts: [clash] });
    const e3 = await hub.endScene({ skipCanon: true, skipWorld: true });
    const last = entry().scenes[entry().scenes.length - 1];
    check('the command ends the scene and keeps what its record found, saying so with the way back', e3.ok && e3.conflicts === 1 && last.conflicts.length === 1 && /One thing in it contradicts what was established: the Atlas lists it, and one Undo puts the End back\./.test(utils.describeEndResult(e3)));
    await hub.undoEnd();
    // An End that made the book: undone, the book stays (empty of what End wrote) and is still the world's own.
    shelf.delete(hub.continuityBookOf(W));
    hub.onHubBookDeleted(hub.continuityBookOf(W));
    recapReply = () => JSON.stringify({ recap: 'On again.', people: [{ name: 'Kiyoha', now: 'On the road.' }], threads: { opened: [] }, conflicts: [] });
    const e4 = await hub.endScene({ skipCanon: true, skipWorld: true });
    const made = hub.continuityBookOf(W);
    const un4 = await hub.undoEnd();
    check('an End that made the book, undone: the entries it wrote are taken out, the book stays the world\'s, and the next End writes into it', e4.ok && e4.bookResult.made === true && un4.ok && un4.book === 'ok' && hub.continuityBookOf(W) === made && shelf.has(made) && Object.keys(shelf.get(made).entries).length === 0 && (await hub.endScene({ skipCanon: true, skipWorld: true })).bookResult.made === false && Object.keys(shelf.get(made).entries).length >= 1, JSON.stringify([e4.bookResult, un4, shelf.get(made)]));
    hub.__setBookApi(null);
    hub.__setLoreReader(null);
    hub.__setRecapTransport(null);
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - plain eight');
}

console.log('\n§19 a world picked in the Atlas: shown and started whatever chat is in front (D194)');
{
    const A = await import(`${DES}/src/utils/atlas.js`);
    const W = 'first-descent';
    // §18 left a plain chat of another card in front, and no scene of the world open.
    const wpack = (await lw.loadPack(W)).pack;
    const free = hub.startPlanFor(W);
    check('from a chat that is no scene of it, a scene of the world can be started: numbered next, on the world\'s narrator card', hub.currentScene() === null && free.ok && free.worldId === W && free.number === hub.worldEntry(W).seq + 1 && free.card === 'The Redward', JSON.stringify(free));
    const src = hub.worldSource(W, wpack);
    check('the world is shown from its memory, as between scenes', !!src && src.kind === 'world' && src.picked === true && src.worldId === W && src.open === null && src.memory.takenAt > 0 && src.memory.stores.dooms_world.pack === W);
    check('a world the scenes do not know, or one whose pack is not loaded, is not shown', hub.worldSource('nowhere', wpack) === null && hub.worldSource(W, null) === null && hub.worldSource('', wpack) === null);
    check('what is shown is a copy: changing it changes nothing kept', (() => { src.memory.facts.date = 'never'; return hub.worldEntry(W).memory.facts.date !== 'never'; })());
    check('its map can be changed from here', hub.setWorldBook(W, hub.worldEntry(W).memory.stores.dooms_atlas || null, { pack: wpack }).ok === true);
    // A scene of it started from here, then another chat in front: the world has a scene open, named, and its map is that scene's.
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 9","time":"noon"},"openers":[{"title":"On","text":"The road again.","who":[]},{"title":"Two","text":"Two.","who":[]},{"title":"Three","text":"Three.","who":[]}]}');
    hub.__setGapTransport(async () => '{}');
    const p0 = await hub.prepareScene({ worldId: W, seed: { kind: 'news', text: 'The bridge is out.' }, place: null, cast: [], gap: { id: 'now' } });
    const c0 = p0.ok ? await hub.commitScene(p0.token, { choice: 0 }) : p0;
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - plain picked');
    const held = hub.startPlanFor(W);
    check('a world with a scene open starts no other, whatever chat is in front; the plan names the scene', c0.ok && hub.currentScene() === null && held.ok === false && held.reason === 'scene-open' && !!held.scene && held.scene.id === c0.scene.id, JSON.stringify(held));
    check('it is shown with the open scene named, and its map is that scene\'s to change', hub.worldSource(W, wpack).open.id === c0.scene.id && hub.setWorldBook(W, A.placeAt(null, 'pin:x', { x: 1, y: 1 }), { pack: wpack }).reason === 'scene-open');
    hub.setSceneAside(W, c0.scene.id);
    check('set aside, the world is free again', hub.startPlanFor(W).ok && hub.worldSource(W, wpack).open === null);
    check('no world, or one with no narrator card, starts none', hub.startPlanFor('').reason === 'no-world' && hub.startPlanFor('nowhere').reason === 'no-card');

    // A world no scene has been played in: shown from its pack's own beginning; its map begins its memory, and the first scene carries it.
    extensionSettings.liveWorld.customPacks.newland = JSON.stringify({ ...example, id: 'newland', name: 'Newland' });
    const made = await hub.makeNarratorCard('newland');
    const npack = (await lw.loadPack('newland')).pack;
    const fresh = hub.worldSource('newland', npack);
    check('a world no scene was played in is shown from its pack\'s beginning, and nothing is written by the look', made.ok && !!fresh && fresh.memory.takenAt === 0 && fresh.open === null && fresh.memory.stores.dooms_world.pack === 'newland' && Object.keys(fresh.memory.stores.dooms_world.known || {}).length > 0 && hub.worldEntry('newland').memory === null, JSON.stringify([made.ok, fresh && fresh.memory.takenAt, hub.worldEntry('newland').memory]));
    check('with no pack given, a world with no memory has no map to change', hub.setWorldBook('newland', {}).reason === 'no-memory');
    const drawn = A.withWorld(A.placeAt(A.addPin(null, { label: 'Landfall', kind: 'settlement', x: 2, y: 3 }).book, 'pin:landfall', { x: 2, y: 3 }), { seed: 'newland', shape: 'islands', size: 'small' });
    const put = hub.setWorldBook('newland', drawn, { pack: npack });
    const nmem = hub.worldEntry('newland').memory;
    check('its map changed from the Atlas begins its memory: the map kept, the world as the pack begins it, and not a memory an End wrote', put.ok && !!nmem && nmem.takenAt === 0 && same(nmem.stores.dooms_atlas.world.seed, 'newland') && same(nmem.stores.dooms_atlas.spots['pin:landfall'], { x: 2, y: 3 }) && nmem.stores.dooms_world.pack === 'newland', JSON.stringify(put));
    check('the world is then shown with that map', same(hub.worldSource('newland', npack).memory.stores.dooms_atlas.spots['pin:landfall'], { x: 2, y: 3 }));
    let gaps = 0;
    hub.__setGapTransport(async () => { gaps++; return '{}'; });
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 1","time":"dawn"},"openers":[{"title":"Landfall","text":"The boat grounds on shingle.","who":[]},{"title":"Fog","text":"Fog on the water.","who":[]},{"title":"Gulls","text":"Gulls wheel.","who":[]}]}');
    const plan = hub.startPlanFor('newland');
    const p = await hub.prepareScene({ worldId: 'newland', seed: { kind: 'anywhere', text: 'A first landing.' }, place: { label: 'Landfall' }, cast: [], gap: { id: 'later', words: 'three days later' } });
    const c = p.ok ? await hub.commitScene(p.token, { choice: 0 }) : p;
    const file = c.ok ? files.get(c.file) : null;
    check('its first scene is started from there: scene 1 on its card, at a place named in the sheet, the world not moved before it', plan.ok && plan.number === 1 && p.ok && c.ok && c.scene.id === 's1' && c.scene.place.label === 'Landfall' && gaps === 0, JSON.stringify([plan, p.ok, c.ok, gaps]));
    check('and the scene\'s chat carries the map that was made', !!file && same(file.header.chat_metadata.dooms_atlas.spots['pin:landfall'], { x: 2, y: 3 }) && file.header.chat_metadata.dooms_atlas.world.seed === 'newland');
    check('the scene in front is then the world\'s own: nothing else is started for it', hub.currentScene() && hub.currentScene().worldId === 'newland' && hub.startPlanFor('newland').reason === 'scene-open');
    hub.__setGapTransport(null);
    hub.__setOpenersTransport(null);
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - plain nine');
}

console.log('\n§20 a scene deleted: its record and its chat, for one that never ended (D197)');
{
    const W = 'first-descent';
    const cardIndex = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    const newlandCard = hub.cardOf('newland');
    const scenesOf = (w) => hub.worldEntry(w).scenes;
    // SillyTavern as it opens a chat that is not there: it makes one, with the card's greeting.
    const openWas = ctxTarget.openCharacterChat;
    ctxTarget.openCharacterChat = async (file) => {
        if (!files.has(file)) { const c = ctxTarget.characters[ctxTarget.characterId]; files.set(file, { header: { chat_metadata: {} }, messages: [ai('Hello, traveller.')], avatar: c.avatar, chName: c.name }); }
        return openWas(file);
    };
    const emitted = [];
    ctxTarget.eventTypes = { CHAT_DELETED: 'chat_deleted' };
    ctxTarget.eventSource = { emit: async (type, name) => { emitted.push([type, name]); if (type === 'chat_deleted') hub.onHubChatDeleted(name); } };    // DES's own listener, as index.js wires it
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 1","time":"dawn"},"openers":[{"title":"Landfall","text":"The boat grounds on shingle.","who":[]},{"title":"Fog","text":"Fog on the water.","who":[]},{"title":"Gulls","text":"Gulls wheel.","who":[]}]}');
    hub.__setGapTransport(async () => '{}');

    // §19 left Newland's first scene open, its chat not in front, and the card pointing at it.
    const s1 = scenesOf('newland')[0];
    const mapBefore = JSON.stringify(hub.worldEntry('newland').memory.stores.dooms_atlas);
    check('the fixture: scene 1 of a world is open, another card\'s chat is in front, and the world\'s card points at the scene\'s chat', s1.status === 'open' && files.has(s1.chat) && hub.currentScene() === null && ctxTarget.characters[newlandCard.index].chat === s1.chat);
    opens.length = 0;
    const calledBefore = calls.length;
    const d1 = await hub.deleteScene('newland', 's1');
    const sent = calls.slice(calledBefore).filter(c => c.url === '/api/chats/delete');
    check('deleted: the chat file through SillyTavern\'s own route, by its name and the card\'s avatar', d1.ok && d1.chat === 'deleted' && d1.opened === null && sent.length === 1 && same(sent[0].body, { chatfile: `${s1.chat}.jsonl`, avatar_url: newlandCard.avatar }) && !files.has(s1.chat), JSON.stringify([d1, sent]));
    check('its record is gone, the number is free again, and a scene can be started', scenesOf('newland').length === 0 && hub.worldEntry('newland').seq === 0 && hub.startPlanFor('newland').ok && hub.startPlanFor('newland').number === 1);
    check('the world itself is as it was: the map made before the scene is still its map', JSON.stringify(hub.worldEntry('newland').memory.stores.dooms_atlas) === mapBefore);
    const pointedAt = ctxTarget.characters[newlandCard.index].chat;
    check('the card no longer points at the deleted chat: at a new one, told to SillyTavern, so no empty chat of the old name is made', pointedAt !== s1.chat && pointedAt.startsWith(`${newlandCard.name} - `) && opens.includes(`point:${newlandCard.avatar}:${pointedAt}`) && opens.indexOf(`delete:${s1.chat}`) < opens.indexOf(`point:${newlandCard.avatar}:${pointedAt}`), JSON.stringify(opens));
    check('SillyTavern is told the chat is gone, after the record has gone', same(emitted, [['chat_deleted', s1.chat]]) && scenesOf('newland').length === 0, JSON.stringify(emitted));
    check('the chat in front was not touched', ctxTarget.chatId === 'Mara Vane - plain nine' && !opens.some(o => o.startsWith('open:')));

    // The scene in front, on a card with no other chat: a new chat is opened first, then the file goes.
    const p2 = await hub.prepareScene({ worldId: 'newland', seed: { kind: 'anywhere', text: 'Again.' }, place: { label: 'Landfall' }, cast: [], gap: { id: 'now' } });
    const c2 = await hub.commitScene(p2.token, { choice: 0 });
    check('started again: scene 1 once more, and in front', c2.ok && c2.scene.id === 's1' && hub.currentScene() && hub.currentScene().worldId === 'newland' && ctxTarget.chatId === c2.file);
    files.delete(pointedAt);    // the new chat the card was pointed at was never opened, so SillyTavern never made it
    opens.length = 0;
    emitted.length = 0;
    const d2 = await hub.deleteScene('newland', 's1');
    const opened2 = opens.find(o => o.startsWith('open:'));
    check('deleted while in front: another chat is opened before the file is deleted, so nothing is left saving into it', d2.ok && d2.chat === 'deleted' && !!opened2 && opens.indexOf(opened2) < opens.indexOf(`delete:${c2.file}`) && !files.has(c2.file), JSON.stringify(opens));
    check('with no other chat on the card it is a new one, and the result says so', d2.opened && d2.opened.fresh === true && d2.opened.name.startsWith(`${newlandCard.name} - `) && ctxTarget.chatId === d2.opened.name && files.has(d2.opened.name) && new RegExp(`A new chat is open on ${newlandCard.name}\\.`).test((await import(`${DES}/src/utils/hub.js`)).describeDeleteResult(d2)), JSON.stringify(d2.opened));
    check('the chat in front is no scene any more, and the world has none', hub.currentScene() === null && scenesOf('newland').length === 0 && same(emitted, [['chat_deleted', c2.file]]));

    // The scene in front, in a world with other scenes: the world's latest other scene's chat is opened in its place.
    const before = scenesOf(W);
    const aside = before.filter(x => x.status === 'aside' && !x.gone).pop();
    const ended = before.filter(x => x.status === 'ended' && !x.gone && x.chat && files.has(x.chat)).pop();
    const p3 = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } });
    const c3 = await hub.commitScene(p3.token, { choice: 0 });
    const seqWith = hub.worldEntry(W).seq;
    opens.length = 0;
    const d3 = await hub.deleteScene(W, c3.scene.id);
    const latestOther = scenesOf(W).slice().reverse().find(x => !x.gone && x.chat && files.has(x.chat));
    check('deleted while in front in a world with other scenes: the latest other scene\'s chat is open in its place', c3.ok && d3.ok && d3.opened && d3.opened.fresh === false && d3.opened.name === latestOther.chat && ctxTarget.chatId === latestOther.chat && !files.has(c3.file), JSON.stringify([d3.opened, latestOther && latestOther.chat]));
    check('the others are as they were, and the number it had is free', same(scenesOf(W).map(x => [x.id, x.status]), before.map(x => [x.id, x.status])) && hub.worldEntry(W).seq === seqWith - 1 && hub.startPlanFor(W).number === seqWith);
    const refreshed = await hub.refreshScenes(W);
    check('reading the card\'s chats again does not bring it back', refreshed.ok && !scenesOf(W).some(x => x.chat === c3.file));

    // What is not deleted.
    const callsBefore = calls.length;
    const zero = scenesOf(W).find(x => x.id === 's0');
    const no1 = zero ? await hub.deleteScene(W, 's0') : { ok: false, reason: 'first' };
    check('scene 0, the chat the scenes began from, is not deleted; nothing is sent and its chat stays', no1.ok === false && no1.reason === 'first' && (!zero || files.has(zero.chat)) && calls.length === callsBefore && !!ended);
    check('no such scene, no such world: nothing happens', (await hub.deleteScene(W, 's999')).reason === 'no-scene' && (await hub.deleteScene('nowhere', 's1')).reason === 'no-world' && (await hub.deleteScene('', 's1')).reason === 'no-world');

    // SillyTavern refuses the delete: the scene stays, and says so.
    await openPlain('Mara Vane - plain ten');
    ctxTarget.characterId = 0;
    globalThis.__DES_DELETE_FAILS__ = true;
    const no2 = await hub.deleteScene(W, aside.id);
    globalThis.__DES_DELETE_FAILS__ = false;
    check('when SillyTavern does not delete the chat the scene stays in the list', no2.ok === false && no2.reason === 'file' && /400/.test(no2.error) && files.has(aside.chat) && scenesOf(W).some(x => x.id === aside.id && x.status === 'aside'), JSON.stringify(no2));
    // A set-aside scene, not in front and not what the card points at: the file and the record, nothing else.
    opens.length = 0;
    const pointedBefore = ctxTarget.characters[cardIndex('The Redward.png')] ? ctxTarget.characters[cardIndex('The Redward.png')].chat : '';
    const d4 = await hub.deleteScene(W, aside.id);
    check('a set-aside scene deleted from another chat: its file and its record go, nothing is opened', d4.ok && d4.chat === 'deleted' && d4.opened === null && !files.has(aside.chat) && !scenesOf(W).some(x => x.id === aside.id) && !opens.some(o => o.startsWith('open:')) && ctxTarget.chatId === 'Mara Vane - plain ten', JSON.stringify([d4, opens, pointedBefore]));
    // A scene whose chat is gone already loses its record alone.
    const p5 = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'Once more.' }, place: null, cast: [], gap: { id: 'now' } });
    const c5 = await hub.commitScene(p5.token, { choice: 0 });
    ctxTarget.characterId = 0;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - plain eleven');
    files.delete(c5.file);
    hub.onHubChatDeleted(c5.file);
    const sentBefore = calls.filter(c => c.url === '/api/chats/delete').length;
    const d5 = await hub.deleteScene(W, c5.scene.id);
    check('a scene whose chat is gone already: its record goes and nothing is asked of SillyTavern', c5.ok && d5.ok && d5.chat === 'gone' && !scenesOf(W).some(x => x.id === c5.scene.id) && calls.filter(c => c.url === '/api/chats/delete').length === sentBefore);
    ctxTarget.openCharacterChat = openWas;
    delete ctxTarget.eventSource;
    delete ctxTarget.eventTypes;
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
}

console.log('\n§21 a long chat read whole: a request a page, stopped, failed, taken up again (D198)');
{
    ctxTarget.characters.push({ name: 'Saga', avatar: 'Saga.png', chat: 'Saga - long' });
    ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Saga.png');
    ctxTarget.name2 = 'Saga';
    extensionSettings.lorebook = { enabled: false, campaigns: {}, campaignOrder: [], activeCampaignId: '' };
    const saga = 'Saga - long';
    files.set(saga, { header: { chat_metadata: {} }, messages: [], avatar: 'Saga.png', chName: 'Saga' });
    resetMeta();
    chat.length = 0;
    chat.push(ai('The road begins at the mill.'));
    ctxTarget.chatId = saga;
    await loaders();
    const leg = (i) => `leg-${String(i).padStart(3, '0')}`;
    const filler = ' The cart rolls on under a grey sky and Brannoch counts the milestones aloud while the mule complains.'.repeat(9);
    const LEGS = 90;
    for (let i = 1; i <= LEGS; i++) { chat.push(user(`We take ${leg(i)}.`)); chat.push({ is_user: false, name: 'Saga', mes: `On ${leg(i)} Brannoch finds the way.${filler}`, swipe_id: 0, swipes: [], extra: {} }); }
    const box = JSON.stringify({ date: { value: 'Day 90' }, time: { start: 'noon', end: 'dusk' }, location: { value: 'The mill road' }, weather: { emoji: '☁', forecast: 'grey' } });
    state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box });
    state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box });
    lw.recordCurrentScene();
    await persistence.saveChatData({ immediate: true });

    const plan = hub.scenesPlan();
    const reach = hub.adoptReach();
    const P = reach.pages;
    check('how much there is to read is known before anything is asked: every message, the requests the whole takes, about how many tokens it is', plan.ok && reach.messages === 1 + LEGS * 2 && P >= 4 && P <= 8 && reach.capped === false && reach.recent === 40 && reach.tokens >= 20000 && reach.tokens <= 30000 && reach.tokens % 1000 === 0, JSON.stringify([plan.ok, plan.reason, reach]));

    // What a request is told: the legs on its page, and the record so far.
    // A request's own part of the chat, apart from the lines that lead into it (D199).
    const own = (prompt) => { const u = String((prompt && prompt.user) || ''); const k = u.lastIndexOf('(This part)\n'); if (k >= 0) return u.slice(k + 12); const m = u.split(/The scene(?:, continued)?:\n/); return m[m.length - 1]; };
    const leadOf = (prompt) => { const u = String((prompt && prompt.user) || ''); const a = u.indexOf('The lines just before this part'); if (a < 0) return ''; const b = u.indexOf('(This part)\n', a); const c = u.search(/The scene, continued:\n/); return u.slice(a, b >= 0 ? b : c >= 0 ? c : u.length); };
    const legsIn = (prompt) => (own(prompt).match(/On leg-\d{3}/g) || []).map(x => x.slice(3));
    const reply = (prompt) => { const l = legsIn(prompt); return `{"recap":"The road ran as far as ${l[l.length - 1]}.","people":[{"name":"Brannoch","now":"On the mill road at ${l[l.length - 1]}."}],"threads":{"closed":[],"opened":[]}}`; };
    let asked = [];
    let fail = () => false;
    hub.__setRecapTransport(async (prompt) => { asked.push(prompt); if (fail(prompt, asked.length)) throw new Error('503 from the provider'); return reply(prompt); });

    // The last stretch only: one request, as before.
    const recent = await hub.prepareAdopt();
    check('asked for its last stretch only, one request reads the last forty messages and no further back', recent.ok && recent.whole === false && asked.length === 1 && legsIn(asked[0]).length === 20 && legsIn(asked[0])[0] === leg(LEGS - 19) && recent.recap === `The road ran as far as ${leg(LEGS)}.`, JSON.stringify([recent.ok, asked.length, legsIn(asked[0] || {}).length]));

    // The whole chat: a request a page, oldest first, each told the record so far.
    asked = [];
    const steps = [];
    const whole = await hub.prepareAdopt({ whole: true, onStep: (g) => steps.push(g) });
    const firsts = asked.map(a => legsIn(a)[0]);
    const lasts = asked.map(a => { const l = legsIn(a); return l[l.length - 1]; });
    check('read whole, the chat takes a request a page, from its first message to its last, none read twice', whole.ok && whole.whole === true && whole.pages === P && asked.length === P && firsts[0] === leg(1) && lasts[P - 1] === leg(LEGS) && asked.reduce((n, a) => n + legsIn(a).length, 0) === LEGS && asked.every((a, i) => i === 0 || Number(firsts[i].slice(4)) === Number(lasts[i - 1].slice(4)) + 1), JSON.stringify([whole.ok, whole.reason, asked.length, firsts, lasts]));
    check('each request is told the record as the ones before it left it, and the last one knows it is the last', asked.every((a, i) => i === 0 || JSON.stringify(a).includes(`The road ran as far as ${lasts[i - 1]}.`)) && !JSON.stringify(asked[0]).includes('The road ran as far as') && whole.recap === `The road ran as far as ${leg(LEGS)}.`, whole.recap);
    check('a request after the first is handed the last lines of the part before it, marked as recorded already, so it reads across the cut (D199); the first has none', leadOf(asked[0]) === '' && asked.slice(1).every((a, i) => { const l = leadOf(a); return /already in the record so far \(to read on from, not to record again\)/.test(l) && l.includes(`On ${lasts[i]} Brannoch finds the way.`) && l.includes(`We take ${lasts[i]}.`) && !own(a).includes(`On ${lasts[i]} `); }), JSON.stringify(asked.map(a => leadOf(a).length)));
    check('a cut never parts the player\'s message from the reply to it: every part after the first opens on the player\'s line', asked.slice(1).every(a => own(a).startsWith('Jordan: We take leg-')) && asked.every(a => /Saga: On leg-\d{3} Brannoch finds the way\./.test(own(a).split('\n').filter(x => x.trim() && !/^Answer with/.test(x)).pop())), JSON.stringify(asked.map(a => own(a).slice(0, 30))));
    check('where the people stand is carried from request to request: the last word on each is the one kept', whole.continuity.people.length === 1 && whole.continuity.people[0].name === 'Brannoch' && whole.continuity.people[0].now === `On the mill road at ${leg(LEGS)}.`, JSON.stringify(whole.continuity));
    check('the panel is told how every request stands as each is asked for: one running, the ones before it done', steps.length === P + 1 && steps.slice(0, P).every((g, i) => g.part === 'record' && g.page === i + 1 && g.pages === P && same(g.states, Array.from({ length: P }, (x, k) => (k < i ? 'done' : k === i ? 'run' : 'wait')))) && steps[P].states.every(x => x === 'done'), JSON.stringify(steps.map(g => g.states.join(','))));
    check('nothing is changed by the read, and nothing of it is left waiting', hub.worldEntry(plan.world.id) === null && hub.adoptPaused() === null && whole.skipped === 0 && whole.capped === false);

    // A request that fails once is asked for again by itself.
    asked = [];
    fail = (prompt, n) => n === 2;
    const flaky = await hub.prepareAdopt({ whole: true });
    check('a request that fails is asked for a second time before it counts: the read goes on', flaky.ok && asked.length === P + 1 && legsIn(asked[1])[0] === legsIn(asked[2])[0] && flaky.recap === `The road ran as far as ${leg(LEGS)}.`, JSON.stringify([flaky.ok, flaky.reason, asked.length]));

    // The requests go one at a time: none is sent before the one before it has come back.
    asked = [];
    fail = () => false;
    let out = 0;
    let most = 0;
    hub.__setRecapTransport(async (prompt) => { out++; most = Math.max(most, out); asked.push(prompt); await wait(8); out--; return reply(prompt); });
    const inTurn = await hub.prepareAdopt({ whole: true });
    check('the requests are sent one after another, never two at once', inTurn.ok && asked.length === P && most === 1);
    const pair = await Promise.all([hub.prepareAdopt({ whole: true }), hub.prepareAdopt({ whole: true })]);
    check('a second read asked for while one runs is refused, not run beside it', pair.filter(x => x.ok).length === 1 && pair.filter(x => !x.ok && x.reason === 'busy').length === 1 && most === 1, JSON.stringify(pair.map(x => [x.ok, x.reason])));
    hub.__setRecapTransport(async (prompt) => { asked.push(prompt); const why = fail(prompt, asked.length); if (why) throw new Error(why === true ? '503 from the provider' : why); return reply(prompt); });

    // The second try waits: a few moments, longer when the failure says the connection is held back.
    asked = [];
    fail = (prompt, n) => n === 2;
    let t0 = Date.now();
    const waitSteps = [];
    await hub.prepareAdopt({ whole: true, onStep: (g) => waitSteps.push(g.states.join(',')) });
    const plainWait = Date.now() - t0;
    asked = [];
    fail = (prompt, n) => (n === 2 ? '429 Too Many Requests' : false);
    t0 = Date.now();
    const limited = await hub.prepareAdopt({ whole: true });
    const limitedWait = Date.now() - t0;
    check('told "too many requests", the read waits longer before its second try, and goes on', limited.ok && asked.length === P + 1 && limitedWait >= 120 && limitedWait > plainWait + 60, JSON.stringify([limited.ok, plainWait, limitedWait]));
    check('while it waits the bar of that request says it is being tried again', waitSteps.some(x => x.split(',')[1] === 'retry') && waitSteps[waitSteps.length - 1].split(',').every(x => x === 'done'), JSON.stringify(waitSteps));
    asked = [];
    fail = (prompt, n) => { if (n === 2) { setTimeout(() => hub.stopAdopt(), 20); return '429 Too Many Requests'; } return false; };
    t0 = Date.now();
    const cut = await hub.prepareAdopt({ whole: true });
    check('Stop pressed during that wait ends it at once: the read stops at that request, to be carried on', cut.ok === false && cut.reason === 'stopped' && cut.page === 2 && cut.states[1] === 'wait' && asked.length === 2 && Date.now() - t0 < 110, JSON.stringify([cut.reason, cut.page, Date.now() - t0]));
    hub.dropAdoptRead();

    // The whole chat in one request, for a model that reads that much at once.
    asked = [];
    fail = () => false;
    const onceSteps = [];
    const once = await hub.prepareAdopt({ whole: true, once: true, onStep: (g) => onceSteps.push(g) });
    check('read in one request, the whole chat is handed over at once, first message to last', once.ok && once.whole === true && once.once === true && once.pages === 1 && asked.length === 1 && legsIn(asked[0]).length === LEGS && legsIn(asked[0])[0] === leg(1) && once.recap === `The road ran as far as ${leg(LEGS)}.` && onceSteps[0].pages === 1 && same(onceSteps[0].states, ['run']), JSON.stringify([once.ok, once.reason, asked.length, legsIn(asked[0] || {}).length]));
    asked = [];
    fail = () => 'context length exceeded';
    const tooBig = await hub.prepareAdopt({ whole: true, once: true });
    check('a model that cannot read that much fails the one request, and it says why: nothing is lost, and the chat can be read a part at a time instead', tooBig.ok === false && tooBig.reason === 'pass' && tooBig.pages === 1 && /context length exceeded/.test(tooBig.error) && hub.worldEntry(plan.world.id) === null);
    hub.dropAdoptRead();

    // One that fails twice stops the read there, with what was read kept.
    asked = [];
    const third = firsts[2];
    fail = (prompt) => legsIn(prompt)[0] === third;
    const stuck = await hub.prepareAdopt({ whole: true });
    const paused = hub.adoptPaused();
    check('a request that fails twice stops the read at it: the ones before are done, the ones after wait, and the failure is said', stuck.ok === false && stuck.reason === 'pass' && stuck.page === 3 && stuck.pages === P && same(stuck.states, Array.from({ length: P }, (x, k) => (k < 2 ? 'done' : k === 2 ? 'failed' : 'wait'))) && /503 from the provider/.test(stuck.error) && asked.length === 4, JSON.stringify(stuck));
    check('the read waits where it stopped', !!paused && paused.part === 'record' && paused.page === 3 && paused.states[2] === 'failed');
    asked = [];
    fail = () => false;
    const resumed = await hub.prepareAdopt({ whole: true, resume: true });
    check('tried again, only that request and the ones after it are asked for, told the record the second one left', resumed.ok && asked.length === P - 2 && legsIn(asked[0])[0] === third && JSON.stringify(asked[0]).includes(`The road ran as far as ${lasts[1]}.`) && resumed.recap === `The road ran as far as ${leg(LEGS)}.` && resumed.skipped === 0 && hub.adoptPaused() === null, JSON.stringify([resumed.ok, resumed.reason, asked.length]));

    // Skipped: the read goes on without that page.
    asked = [];
    const second = firsts[1];
    fail = (prompt) => legsIn(prompt)[0] === second;
    const stuck2 = await hub.prepareAdopt({ whole: true });
    asked = [];
    const skipped = await hub.prepareAdopt({ whole: true, resume: true, skip: true });
    check('skipped, the read goes on without that part: it is not asked for again, the next is told the record the first left and none of the skipped part\'s lines, and the answer says one was skipped', stuck2.reason === 'pass' && stuck2.page === 2 && skipped.ok && skipped.skipped === 1 && skipped.states[1] === 'skipped' && asked.length === P - 2 && legsIn(asked[0])[0] === third && JSON.stringify(asked[0]).includes(`The road ran as far as ${lasts[0]}.`) && !asked.some(a => legsIn(a)[0] === second) && leadOf(asked[0]) === '' && leadOf(asked[1]) !== '', JSON.stringify([stuck2.reason, skipped.ok, skipped.skipped, asked.length]));

    // Stop: the request in hand finishes, no more are asked for, and the read can be carried on.
    asked = [];
    fail = (prompt, n) => { if (n === 2) hub.stopAdopt(); return false; };
    const stopped = await hub.prepareAdopt({ whole: true });
    check('stopped, the request in hand finishes and no more are asked for', stopped.ok === false && stopped.reason === 'stopped' && asked.length === 2 && stopped.page === 3 && same(stopped.states.slice(0, 3), ['done', 'done', 'wait']) && hub.adoptPaused().page === 3, JSON.stringify(stopped));
    asked = [];
    fail = () => false;
    const carried = await hub.prepareAdopt({ whole: true, resume: true });
    check('carried on, it takes up at the next request', carried.ok && asked.length === P - 2 && legsIn(asked[0])[0] === third && carried.recap === `The road ran as far as ${leg(LEGS)}.`);
    // Started over: a read let go begins at the first page again.
    fail = (prompt) => legsIn(prompt)[0] === second;
    await hub.prepareAdopt({ whole: true });
    hub.dropAdoptRead();
    asked = [];
    fail = () => false;
    const afresh = await hub.prepareAdopt({ whole: true, resume: true });
    check('a read let go is not taken up: the next one starts at the chat\'s first page', hub.adoptPaused() === null && afresh.ok && asked.length === P && legsIn(asked[0])[0] === leg(1));

    // The ledger: Canon's own run, handed each page in turn.
    let canonAsked = [];
    let canonFail = () => false;
    cn.__setCanonTransport(async (prompt) => { canonAsked.push(prompt); const l = legsIn(prompt); if (canonFail(prompt, canonAsked.length)) return 'no ledger here'; return `{"add":[{"kind":"fact","name":"Road ${l[0]}","text":"Brannoch passed ${l[0]} and reached ${l[l.length - 1]}."}],"drop":[]}`; });
    const ledgerBefore = (meta.dooms_canon && meta.dooms_canon.entries ? meta.dooms_canon.entries.length : 0);
    const lsteps = [];
    const ledger = await hub.readAdoptLedger({ onStep: (g) => lsteps.push(g) });
    const entries = meta.dooms_canon.entries;
    check('the ledger reads the whole chat too: a request a page, each handed its own page, oldest first', ledger.ok && ledger.pages === P && ledger.added === P && ledger.skipped === 0 && canonAsked.length === P && same(canonAsked.map(a => legsIn(a)[0]), firsts) && legsIn(canonAsked[P - 1]).pop() === leg(LEGS), JSON.stringify([ledger, canonAsked.length]));
    check('the ledger\'s requests read across the cuts too: each after the first is handed the last lines of the part before, marked as read already', !String(canonAsked[0].user).includes('(This part)') && canonAsked.slice(1).every((a, i) => /They have been read already and are here to read on from/.test(leadOf(a)) && leadOf(a).includes(`On ${lasts[i]} Brannoch finds the way.`)), JSON.stringify(canonAsked.map(a => leadOf(a).length)));
    check('the ledger grows from page to page: a request is shown what the pages before it established', entries.length === ledgerBefore + P && firsts.every(f => entries.some(x => x.name === `Road ${f}`)) && JSON.stringify(canonAsked[1]).includes(`Road ${firsts[0]}`) && !JSON.stringify(canonAsked[0]).includes(`Road ${firsts[0]}`), JSON.stringify(entries.map(x => x.name)));
    check('its bars are told the same way', lsteps.length === P + 1 && lsteps[0].part === 'ledger' && same(lsteps[1].states.slice(0, 2), ['done', 'run']) && lsteps[P].states.every(x => x === 'done'));
    canonAsked = [];
    canonFail = (prompt) => legsIn(prompt)[0] === second;
    const lstuck = await hub.readAdoptLedger();
    check('a page the ledger cannot read twice running stops its read there, the ledger as far as it got', lstuck.ok === false && lstuck.reason === 'pass' && lstuck.page === 2 && lstuck.states[0] === 'done' && lstuck.states[1] === 'failed' && canonAsked.length === 3 && hub.adoptPaused().part === 'ledger', JSON.stringify(lstuck));
    canonAsked = [];
    const lskip = await hub.readAdoptLedger({ resume: true, skip: true });
    check('skipped or tried again as the record\'s read is: it goes on from there', lskip.ok && lskip.skipped === 1 && canonAsked.length === P - 2 && legsIn(canonAsked[0])[0] === third && hub.adoptPaused() === null, JSON.stringify([lskip, canonAsked.length]));
    extensionSettings.canon.enabled = false;
    check('with Canon off there is no ledger to read into', (await hub.readAdoptLedger()).reason === 'canon-off');
    extensionSettings.canon.enabled = true;
    // In one request: the whole chat handed to Canon at once, which may add more than a page's worth.
    canonAsked = [];
    canonFail = () => false;
    cn.__setCanonTransport(async (prompt) => { canonAsked.push(prompt); return JSON.stringify({ add: Array.from({ length: 40 }, (x, k) => ({ kind: 'thing', name: `Milestone ${k + 1}`, text: `Brannoch counted milestone ${k + 1} aloud.` })), drop: [] }); });
    const lonce = await hub.readAdoptLedger({ once: true });
    check('the ledger in one request: handed the whole chat at once, it may add more than a page does', lonce.ok && lonce.once === true && lonce.pages === 1 && canonAsked.length === 1 && legsIn(canonAsked[0]).length === LEGS && lonce.added > 16 && lonce.added <= 48, JSON.stringify([lonce.ok, lonce.reason, lonce.added, canonAsked.length]));

    // Taken: the memory holds what the ledger read.
    const done = await hub.commitAdopt({ recap: whole.recap, continuity: { people: whole.continuity.people.map(x => ({ name: x.name, now: x.now })), opened: [], closed: [] } });
    const entry = done.ok ? hub.worldEntry(done.worldId) : null;
    const kept = entry && entry.memory.stores.dooms_canon ? entry.memory.stores.dooms_canon.entries : [];
    check('taken after it, the world\'s memory holds the whole chat\'s ledger and its record', done.ok && entry.scenes[0].recap === `The road ran as far as ${leg(LEGS)}.` && firsts.filter(f => f !== second).every(f => kept.some(x => x.name === `Road ${f}`)) && entry.continuity.people[0].now === `On the mill road at ${leg(LEGS)}.`, JSON.stringify([done.ok, done.reason, kept.length]));

    // A chat longer than is read: the newest pages are the ones read, and it says so.
    await openPlain('Saga - endless');
    const big = 'x'.repeat(2500);
    for (let i = 0; i < 700; i++) chat.push({ is_user: false, name: 'Saga', mes: `${i} ${big}`, extra: {} });
    const far = hub.adoptReach();
    check('a chat longer than sixty requests read is read from sixty pages back, and says so', far.pages === 60 && far.capped === true && far.messages === 701, JSON.stringify(far));
    chat.length = 1;
    hub.__setRecapTransport(null);
    cn.__setCanonTransport(null);
}

console.log('\n§22 a scene opened from the list: its file looked for first, its card recorded as the one in front (D202)');
{
    const W = 'first-descent';
    ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Saga.png');
    ctxTarget.name2 = 'Saga';
    await openPlain('Saga - elsewhere');
    const sc = hub.worldEntry(W).scenes.find(x => x.id === 's1');
    const kept = files.get(sc.chat);
    globalThis.__DES_ACTIVE__ = [];
    opens.length = 0;
    const ok = await hub.openSceneChat(W, 's1');
    check('a scene whose chat is there is opened from another card\'s chat, and the answer says how many messages came up', ok.ok && ok.empty === false && ok.messages >= 1 && ctxTarget.chatId === sc.chat && ctxTarget.characters[ctxTarget.characterId].avatar === 'The Redward.png', JSON.stringify([ok, ctxTarget.chatId]));
    check('SillyTavern is told the scene\'s card is the one in front: a reload comes back to it, not to the card last clicked', same(globalThis.__DES_ACTIVE__, ['The Redward.png']), JSON.stringify(globalThis.__DES_ACTIVE__));
    // The file gone: SillyTavern asked for it would make an empty chat of that name and show it.
    ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Saga.png');
    ctxTarget.name2 = 'Saga';
    await openPlain('Saga - elsewhere');
    files.delete(sc.chat);
    globalThis.__DES_ACTIVE__ = [];
    opens.length = 0;
    const gone = await hub.openSceneChat(W, 's1');
    check('a scene whose chat file is not there is not opened: nothing is asked of SillyTavern, the chat in front stays, and the answer names the file', gone.ok === false && gone.reason === 'chat-gone' && gone.missing === sc.chat && !opens.some(o => o.startsWith('open:')) && ctxTarget.chatId === 'Saga - elsewhere' && globalThis.__DES_ACTIVE__.length === 0, JSON.stringify([gone, opens]));
    check('its record is marked gone and kept, and the words say what happened', hub.worldEntry(W).scenes.find(x => x.id === 's1').gone === true && /chat file is not there any more/.test(hubUtils.describeStartResult(gone)), hubUtils.describeStartResult(gone));
    files.set(sc.chat, kept);
    await hub.refreshScenes(W);
    check('the file back, the record is a scene again', hub.worldEntry(W).scenes.find(x => x.id === 's1').gone === false);
    // A chat that is there with nothing in it: opened, and said.
    // No scene in front, one being played elsewhere (D203): the Doom button's entry is the way back to it.
    {
        ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Saga.png');
        ctxTarget.name2 = 'Saga';
        await openPlain('Saga - elsewhere');
        check('with nothing being played anywhere there is no such entry', hub.sceneAway() === null && hub.sceneMenu() === null);
        // A scene started in the world and left: another chat opened over it.
        hub.__setOpenersTransport(async () => '{"when":{"date":"Day 50","time":"dawn"},"openers":[{"title":"The road","text":"The road is empty.","who":[]},{"title":"B","text":"Two.","who":[]},{"title":"C","text":"Three.","who":[]}]}');
        const pn = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } });
        const cn2 = pn.ok ? await hub.commitScene(pn.token, { choice: 0 }) : pn;
        hub.__setOpenersTransport(null);
        check('(a scene is started and left for another chat)', cn2.ok && hub.currentScene() !== null, JSON.stringify([pn.ok, pn.reason, cn2.ok, cn2.reason]));
        ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Saga.png');
        ctxTarget.name2 = 'Saga';
        await openPlain('Saga - elsewhere');
        const openOnes = Object.keys(extensionSettings.hub.worlds).flatMap(id => (hub.worldEntry(id).scenes || []).filter(x => x.status === 'open' && !x.gone).map(x => ({ id, x })));
        const latest = openOnes.slice().sort((a, b2) => (b2.x.startedAt || 0) - (a.x.startedAt || 0))[0];
        const away = hub.sceneAway();
        const m = hub.sceneMenu();

        check('from a chat that is no scene, the scene being played is found: of several worlds, the one started last', !!latest && !!away && away.worldId === latest.id && away.scene.id === latest.x.id, JSON.stringify([latest && [latest.id, latest.x.id], away && [away.worldId, away.scene.id]]));
        check('the Doom button\'s entry is then the way to it: its number, that it is not in front, Go to scene N', !!m && m.away === true && m.worldId === away.worldId && m.sceneId === away.scene.id && same(m.items.map(x => x.id), ['goto']) && m.items[0].label === `Go to chapter ${away.scene.id.replace(/^s/, '')}`, JSON.stringify(m));
        const went = await hub.openSceneChat(m.worldId, m.sceneId);
        check('pressed, its chat is in front, and the entry is the scene\'s own again', went.ok && hub.currentScene() && hub.currentScene().scene.id === away.scene.id && hub.sceneAway() === null && hub.sceneMenu().away === false, JSON.stringify(went));
        extensionSettings.liveWorld.enabled = false;
        await openPlain('Saga - elsewhere');
        check('with Live World off there is no such entry', hub.sceneAway() === null && hub.sceneMenu() === null);
        extensionSettings.liveWorld.enabled = true;
        await openPlain('Saga - elsewhere');
    }
    files.set(sc.chat, { ...kept, messages: [] });
    const empty = await hub.openSceneChat(W, 's1');
    check('a chat that comes up with nothing in it is opened and the answer says so, for the player to be told', empty.ok && empty.empty === true && empty.messages === 0, JSON.stringify(empty));
    files.set(sc.chat, kept);
}

console.log('\n§23 a world with a story and its narrator; a long chat on another card, in that world, begins a story of its own (D204, D216)');
{
    // Harbourside has had its narrator, Mara Vane, since §1. A long chat on another card, on that world, is played as scenes.
    const W = 'harbourside';
    const third = ctxTarget.characters.findIndex(c => c.avatar === 'Third.png');
    ctxTarget.characterId = third;
    ctxTarget.name2 = 'Third';
    const was = extensionSettings.liveWorld.pack;
    extensionSettings.liveWorld.pack = W;
    const long = 'Third - the long chat';
    files.set(long, { header: { chat_metadata: {} }, messages: [], avatar: 'Third.png', chName: 'Third' });
    resetMeta();
    chat.length = 0;
    chat.push(ai('The harbour is quiet.'));
    for (let i = 1; i <= 3; i++) { chat.push(user(`Day ${i}.`)); chat.push({ is_user: false, name: 'Third', mes: `The tide turns on day ${i}.`, extra: {} }); }
    ctxTarget.chatId = long;
    ctxTarget.characters[third].chat = long;
    await loaders();
    lw.recordCurrentScene();
    await persistence.saveChatData({ immediate: true });
    extensionSettings.liveWorld.pack = was;
    const W2 = 'harbourside~2';
    const firstWas = JSON.stringify(hub.worldEntry(W));
    const plan = hub.scenesPlan();
    check('the long chat begins a story of its own in that world: the story there is and its narrator are not its to take', plan.ok && plan.world.id === W && plan.story.id === W2 && plan.story.made === true && plan.story.others === 1 && plan.replaces === false && plan.card.avatar === 'Third.png' && hub.cardOf(W).avatar === 'Mara Vane.png', JSON.stringify([plan.ok, plan.reason, plan.card, plan.world, plan.story]));
    const done = await hub.commitAdopt({ recap: 'Three days in the harbour.' });
    const s0 = done.ok ? hub.worldEntry(W2).scenes.find(x => x.id === 's0') : null;
    check('taken, the new story\'s scene 0 is the long chat on its own card, and the world\'s first story is as it was: its memory, its scenes, its narrator', done.ok && done.worldId === W2 && done.packId === W && !!s0 && s0.chat === long && s0.card === 'Third.png' && hub.worldEntry(W2).card === 'Third.png' && JSON.stringify(hub.worldEntry(W)) === firstWas, JSON.stringify([done.ok, done.reason, done.worldId, s0 && [s0.chat, s0.card]]));
    check('the two stories are listed for the world, in the order they were begun', same(hub.worldStories(W).map(x => x.id), [W, W2]) && hub.lastStory(W) === W2 && hub.storyInFront() === W2, JSON.stringify(hub.worldStories(W)));
    check('the card of a scene is its own where it has one, its story\'s narrator where it has none', hub.cardOfScene(W2, s0).avatar === 'Third.png' && hub.cardOfScene(W, { id: 'sx', chat: 'x' }).avatar === 'Mara Vane.png' && hub.cardOfScene(W, { id: 'sx', chat: 'x', card: 'Nobody.png' }) === null);
    // From the narrator's card (a scene of the world, or any chat of it), scene 0 is opened.
    const mara = ctxTarget.characters.findIndex(c => c.avatar === 'Mara Vane.png');
    ctxTarget.characterId = mara;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - between');
    globalThis.__DES_ACTIVE__ = [];
    opens.length = 0;
    const r0 = await hub.openSceneChat(W2, 's0');
    check('opened from the other story\'s narrator card, scene 0 comes up on the card its chat is on, with its messages: its file is not looked for under that narrator', r0.ok && r0.empty === false && r0.messages === 7 && ctxTarget.characters[ctxTarget.characterId].avatar === 'Third.png' && ctxTarget.chatId === long && same(globalThis.__DES_ACTIVE__, ['Third.png']) && !files.has('Mara Vane - the long chat'), JSON.stringify([r0, ctxTarget.characters[ctxTarget.characterId].avatar, ctxTarget.chatId, opens]));
    check('nothing was made under the narrator\'s card in its name, and scene 0 is not marked gone', ![...files.entries()].some(([n, f]) => n === long && f.avatar === 'Mara Vane.png') && hub.worldEntry(W2).scenes.find(x => x.id === 's0').gone !== true);
    // And a scene on the narrator's card is opened there, from the long chat.
    const onNarrator = hub.worldEntry(W).scenes.find(x => x.id !== 's0' && !x.gone && x.chat && x.card === 'Mara Vane.png' && files.has(x.chat));
    const r1 = onNarrator ? await hub.openSceneChat(W, onNarrator.id) : { ok: false, reason: 'none' };
    check('a scene on the narrator\'s card is opened on the narrator\'s card, from the long chat', r1.ok && ctxTarget.characters[ctxTarget.characterId].avatar === 'Mara Vane.png' && ctxTarget.chatId === onNarrator.chat, JSON.stringify([r1, onNarrator && onNarrator.id]));
    // The card of scene 0 gone: said, not opened on another.
    const keptCard = ctxTarget.characters[third];
    ctxTarget.characters[third] = { name: 'Gone', avatar: 'Gone.png', chat: '' };
    const noCard = await hub.openSceneChat(W2, 's0');
    ctxTarget.characters[third] = keptCard;
    check('with the card of its chat gone, a scene is not opened on another card', noCard.ok === false && noCard.reason === 'card-gone');
}

console.log('\n§24 the openings are shown the last lines of the scene before, as they were played (D205)');
{
    const W = 'harbourside~2';    // the story the long chat began in §23 (D216)
    const longChat = 'Third - the long chat';
    const reads = () => calls.filter(c => c.url === '/api/chats/get').length;
    let asked = null;
    hub.__setOpenersTransport(async (prompt) => { asked = prompt; return '{"when":{"date":"Day 9","time":"dusk"},"openers":[{"title":"The tide","text":"The tide is still turning.","who":[]},{"title":"B","text":"Two.","who":[]},{"title":"C","text":"Three.","who":[]}]}'; });
    hub.__setGapTransport(async () => '{"elapsed":"an evening","now":{"date":"Day 9","time":"dusk"},"clocks":{},"moved":[],"blurb":"Quiet.","heard":[]}');
    for (const sc of hub.worldEntry(W).scenes.filter(x => x.status === 'open')) hub.setSceneAside(W, sc.id);
    // From a chat on the narrator's card: scene 0 is the long chat, on another card. Its file is read, not opened.
    const mara = ctxTarget.characters.findIndex(c => c.avatar === 'Mara Vane.png');
    ctxTarget.characterId = mara;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - between two');
    check('(the world\'s memory was made by scene 0, the long chat)', hub.worldEntry(W).memory.scene === 's0' && hub.worldEntry(W).scenes.find(x => x.id === 's0').chat === longChat);
    let before = reads();
    opens.length = 0;
    const now = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } });
    check('started right after, the request is shown the last lines of the scene before as they were played, read from its file on the card it is on', now.ok && asked.user.includes('The last lines of the scene before, as they were played (this scene carries straight on from the last of them):') && asked.user.includes('Third: The tide turns on day 3.') && asked.user.includes('Jordan: Day 3.') && asked.user.includes('Mara Vane: The harbour is quiet.') && reads() === before + 1 && !opens.some(o => o.startsWith('open:') || o.startsWith('select:')), JSON.stringify([now.ok, now.reason, reads() - before, opens]));
    check('it is told to carry straight on from that moment and to write as the narrator wrote there, and no longer told "plain prose"', /opens right after them: it carries straight on from that very moment\. No time is skipped/.test(asked.system) && /Write as the narrator wrote in those lines: the same person and tense/.test(asked.system) && /Make nothing up that those lines, the record or the notes do not give you/.test(asked.system) && !/plain prose, no markup/.test(asked.system));
    check('the Start says which lines it showed', same(now.tail, { messages: 7, scene: 's0', right: true }), JSON.stringify(now.tail));
    // The sheet is drawn from the pending start, not from what prepareScene returned: it must carry the same (found missing in D207).
    { const held = hub.pendingStart(); check('and the pending start, which the sheet is drawn from, carries it, with the continuity note and the card that will speak the openings', !!held && same(held.tail, now.tail) && same(held.continuity, now.continuity) && !!held.card && typeof held.card.name === 'string' && held.card.name.length > 0, JSON.stringify(held && [held.tail, held.continuity, held.card])); }
    hub.cancelStart();
    // Time has passed: fewer lines, and it is told not to carry the conversation on.
    const later = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'tomorrow' } });
    check('started the next day, it is shown how things were left and told to open on a new moment, not to carry the conversation on', later.ok && /This scene opens the next day after them: do not carry that conversation on\. Each opener is a new moment that follows from how things were left/.test(asked.system) && asked.user.includes('(this scene opens the next day after them):') && asked.user.includes('Third: The tide turns on day 3.') && later.tail.right === false && later.tail.messages === 7, JSON.stringify([later.ok, later.reason, later.tail]));
    hub.cancelStart();
    // The long chat in front: its lines are the chat's own, and no file is read.
    ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Third.png');
    ctxTarget.name2 = 'Third';
    await openFile(longChat);
    for (let i = 4; i <= 12; i++) { chat.push(user(`Day ${i}.`)); chat.push({ is_user: false, name: 'Third', mes: `The tide turns on day ${i}.`, extra: {} }); }
    before = reads();
    const front = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } });
    check('with the scene before in front its lines are the chat\'s own as it stands, the last fifteen of them, and no file is read', front.ok && reads() === before && front.tail.messages === 15 && asked.user.includes('Third: The tide turns on day 12.') && asked.user.includes('Jordan: Day 6.') && !asked.user.includes('Jordan: Day 5.'), JSON.stringify([front.ok, front.reason, front.tail, reads() - before]));
    hub.cancelStart();
    const eight = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'days' } });
    check('when time has passed it is the last eight', eight.ok && eight.tail.messages === 8 && asked.user.includes('Third: The tide turns on day 12.') && asked.user.includes('Jordan: Day 9.') && !asked.user.includes('Jordan: Day 8.'), JSON.stringify(eight.tail));
    hub.cancelStart();
    // Going on from a scene that is named: its own lines, from its own card.
    // (The world's first story has the scenes played before: the one named is one of those.)
    const W1 = 'harbourside';
    for (const sc of hub.worldEntry(W1).scenes.filter(x => x.status === 'open')) hub.setSceneAside(W1, sc.id);
    const named = hub.worldEntry(W1).scenes.find(x => x.id !== 's0' && !x.gone && x.chat && files.has(x.chat) && files.get(x.chat).messages.filter(m => !m.is_system && String(m.mes || '').trim()).length);
    const lastOf = named ? files.get(named.chat).messages.filter(m => !m.is_system).pop() : null;
    const from = named ? await hub.prepareScene({ worldId: W1, seed: { kind: 'scene', id: named.id, label: 'x', text: '' }, place: null, cast: [], gap: { id: 'now' } }) : { ok: false };
    check('going on from a named scene, the lines are that scene\'s, read from its file', !!named && from.ok && from.tail.scene === named.id && from.tail.messages >= 1 && asked.user.includes(String(lastOf.mes).replace(/\s+/g, ' ').slice(0, 40)), JSON.stringify([named && named.id, from.ok, from.reason, from.tail]));
    hub.cancelStart();
    // The file gone: the record stands alone, and the Start says so.
    ctxTarget.characterId = mara;
    ctxTarget.name2 = 'Mara Vane';
    await openPlain('Mara Vane - between two');
    const keptLong = files.get(longChat);
    files.delete(longChat);
    const gone = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } });
    check('where the chat of the scene before cannot be read the openings are written from its record as before, and the Start says it had no lines', gone.ok && !asked.user.includes('The last lines of the scene before') && /plain prose, no markup/.test(asked.system) && same(gone.tail, { messages: 0, scene: 's0', right: true }), JSON.stringify([gone.ok, gone.reason, gone.tail]));
    hub.cancelStart();
    files.set(longChat, keptLong);
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
}

console.log('\n§25 an ended scene deleted: what it changed in the world is taken back from its log (D206)');
{
    const W = 'logland';
    extensionSettings.liveWorld.customPacks[W] = JSON.stringify({ ...example, id: W, name: 'Logland' });
    ctxTarget.characters.push({ name: 'Logger', avatar: 'Logger.png', chat: 'Logger - plain' });
    const logger = ctxTarget.characters.findIndex(c => c.avatar === 'Logger.png');
    ctxTarget.characterId = logger;
    ctxTarget.name2 = 'Logger';
    files.set('Logger - plain', { header: { chat_metadata: {} }, messages: [], avatar: 'Logger.png', chName: 'Logger' });
    await openPlain('Logger - plain');
    extensionSettings.hub.styleLaw = false;
    hub.__setBookApi(shelfApi);    // the lorebooks, as at the top (an earlier section put SillyTavern's own back)
    check('(a world with its own narrator)', hub.bindCard(W, 'Logger.png').ok);
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 1","time":"morning"},"openers":[{"title":"a","text":"The mill wheel turns.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}');
    hub.__setGapTransport(async () => '{"elapsed":"a day","now":{"date":"Day 9","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}');
    let recapReply = '{"recap":"x"}';
    hub.__setRecapTransport(async () => recapReply);
    const entry = () => hub.worldEntry(W);
    const snap = () => JSON.parse(JSON.stringify({ memory: entry().memory, people: entry().continuity.people.map(p => [p.name, p.now]), threads: entry().continuity.threads.map(t => [t.text, t.status || (t.closed ? 'closed' : 'open'), !!t.closedAt]) }));
    const logsOf = () => [...userFiles.keys()].filter(n => n.startsWith('des-scene-log-logland-'));
    const start = async (cast = []) => { const p = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast, gap: { id: 'now' } }); return p.ok ? hub.commitScene(p.token, { choice: 0 }) : p; };
    /** A scene played and ended: a line for the ledger, the tracker's date, and what its record says of the people and the threads. */
    const play = async ({ date, fact, people, opened = [], closed = [] }, opts = {}) => {
        chat.push(user(`We go on, ${date}.`));
        chat.push({ is_user: false, name: 'Logger', mes: `It is ${date}.`, extra: {} });
        const box = JSON.stringify({ date: { value: date }, time: { start: 'noon', end: 'noon' }, location: { value: `The road, ${date}` }, weather: { emoji: '☁', forecast: 'grey' } });
        state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box });
        state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box });
        if (fact) cn.addCanonLine({ kind: 'fact', name: fact, text: `${fact} was established on ${date}.` });
        recapReply = JSON.stringify({ recap: `What happened on ${date}.`, people, threads: { closed, opened } });
        return hub.endScene({ skipCanon: true, skipWorld: true, ...opts });
    };
    const ledger = () => ((entry().memory.stores.dooms_canon || {}).entries || []).map(x => x.name);
    const bookOf = () => { const t = entry().continuity.book; const data = t ? shelf.get(t.name) : null; return data ? Object.values(data.entries).map(x => String(x.content)) : []; };

    // Three scenes, each ended.
    const c1 = await start(['Ana']);
    const e1 = await play({ date: 'Day 1', fact: 'The mill', people: [{ name: 'Ana', now: 'At the mill, wary.' }], opened: ['Ana has not said who sent her.'] });
    const A1 = snap();
    check('an End writes down what it changed in the world: a small file of the player\'s own, named on the scene\'s record', c1.ok && e1.ok && e1.log > 0 && logsOf().length === 1 && entry().scenes.find(x => x.id === 's1').log === logsOf()[0] && /^des-scene-log-logland-s1-\d+\.json$/.test(logsOf()[0]), JSON.stringify([c1.ok, c1.reason, e1.ok, e1.reason, e1.log, logsOf()]));
    {
        const file = JSON.parse(userFiles.get(logsOf()[0]));
        const changes = file.ends[0].changes;
        check('the log is what changed: the date, Ana, her thread, the ledger\'s line by itself', file.v === 1 && file.scene === 's1' && file.ends.length === 1 && changes.some(c => c.op === 'add' && c.key === 'Ana') && changes.some(c => c.op === 'add' && c.p.includes('dooms_canon')) && changes.some(c => c.p.join('/') === 'memory/facts/date') && !changes.some(c => c.p[0] === 'scenes'), JSON.stringify(changes.map(c => [c.op, c.p.map(x => (typeof x === 'string' ? x : x.key)).join('/')])).slice(0, 600));
    }
    await start(['Ana', 'Bo']);
    const e2 = await play({ date: 'Day 2', fact: 'The inn', people: [{ name: 'Ana', now: 'On the road, easier.' }, { name: 'Bo', now: 'At the inn, owed two coins.' }], opened: ['Bo is owed two coins.'], closed: [1] });
    const A2 = snap();
    {
        const changes2 = JSON.parse(userFiles.get(entry().scenes.find(x => x.id === 's2').log)).ends[0].changes;
        check('the log of a later scene holds what that scene changed, each with what was there before, and nothing it left alone', changes2.some(c => c.p.join('/') === 'memory/facts/date' && c.b === 'Day 1') && changes2.some(c => c.op === 'add' && c.key === 'Bo') && !JSON.stringify(changes2).includes('The mill') && !changes2.some(c => c.p.includes('clocks')), JSON.stringify(changes2.map(c => [c.op, c.p.map(x => (typeof x === 'string' ? x : x.key)).join('/')])).slice(0, 700));
    }
    const c3 = await start(['Bo', 'Cy']);
    const e3 = await play({ date: 'Day 3', fact: 'The north road', people: [{ name: 'Bo', now: 'Gone north.' }, { name: 'Cy', now: 'Arrived at the inn.' }], opened: ['Cy carries a sealed letter.'] });
    check('(three scenes ended: three logs; the world stands at the third)', e2.ok && e3.ok && logsOf().length === 3 && entry().memory.facts.date === 'Day 3' && same(ledger().filter(n => /mill|inn|north/i.test(n)), ['The mill', 'The inn', 'The north road']) && same(entry().continuity.people.map(p => p.name).sort(), ['Ana', 'Bo', 'Cy']) && bookOf().some(x => x.startsWith('Cy, as the story stands now')), JSON.stringify([e2.ok, e3.ok, logsOf().length, ledger(), bookOf()]));

    // The question asked first, then the newest scene deleted: the world is as the second scene left it.
    const plan3 = await hub.deletePlan(W, 's3');
    check('before it is deleted the plan says what would be taken back, and where', plan3.ok && plan3.kind === 'ended' && plan3.log === true && plan3.undone >= 5 && plan3.kept === 0 && plan3.areas.includes('where people stand') && plan3.areas.includes('the open threads') && plan3.areas.includes('the ledger') && plan3.areas.includes('the date and the place') && same(snap(), JSON.parse(JSON.stringify({ ...snap() }))), JSON.stringify(plan3));
    const file3 = entry().scenes.find(x => x.id === 's3').chat;
    const log3 = entry().scenes.find(x => x.id === 's3').log;
    const d3 = await hub.deleteScene(W, 's3');
    const B = snap();
    check('the newest ended scene deleted: its record, its chat and its log go, and its number is free', d3.ok && d3.taken.log === true && d3.taken.kept === 0 && d3.taken.undone === plan3.undone && !entry().scenes.some(x => x.id === 's3') && !files.has(file3) && !userFiles.has(log3) && entry().seq === 2, JSON.stringify([d3.ok, d3.reason, d3.taken]));
    check('the world\'s memory is as the chapter before left it: the date, the ledger, everything', same(B.memory, A2.memory), JSON.stringify([B.memory.facts, ledger()]));
    check('where people stand and the threads are as the chapter before left them: Bo back at the inn, Cy and her letter gone', same(B.people, A2.people) && same(B.threads, A2.threads), JSON.stringify([B.people, B.threads]));
    check('the continuity book says the same: Cy\'s entry is taken out, Bo\'s is put back', !bookOf().some(x => x.startsWith('Cy,')) && bookOf().some(x => x === 'Bo, as the story stands now: At the inn, owed two coins.') && !bookOf().some(x => /Cy carries a sealed letter/.test(x)) && d3.taken.book === 'ok', JSON.stringify(bookOf()));
    check('the Atlas says how much was taken back', /^Chapter 3 is deleted, and its chat is deleted\. \d+ things it changed in the world are taken back\./.test(hubUtils.describeDeleteResult(d3)), hubUtils.describeDeleteResult(d3));

    // A scene from the middle: what a later scene changed again stays, what still stands as it left it goes.
    const plan1 = await hub.deletePlan(W, 's1');
    const d1 = await hub.deleteScene(W, 's1');
    check('a scene deleted from the middle of the story: what still stands as it left it is taken back (its line in the ledger), and the plan said so beforehand', d1.ok && d1.taken.log === true && !ledger().includes('The mill') && ledger().includes('The inn') && d1.taken.undone >= 1 && d1.taken.undone === plan1.undone && d1.taken.kept === plan1.kept, JSON.stringify([d1.taken, plan1, ledger()]));
    check('what the scene after it changed again stays as that scene left it: the date, Ana on the road, the thread it settled', d1.taken.kept >= 3 && entry().memory.facts.date === 'Day 2' && entry().memory.scene === 's2' && entry().continuity.people.find(p => p.name === 'Ana').now === 'On the road, easier.' && same(snap().threads, A2.threads), JSON.stringify([d1.taken, snap().people, snap().threads]));
    check('the scene after it is still there, with its own log', same(entry().scenes.map(x => x.id), ['s2']) && logsOf().length === 1 && /stay as they are, changed again since/.test(hubUtils.describeDeleteResult(d1)));

    // A scene whose log could not be written (or that ended before logs were kept): deleted, and the world keeps it.
    await start(['Bo']);
    globalThis.__DES_FILES_DOWN__ = true;
    const e4 = await play({ date: 'Day 4', fact: 'The ford', people: [{ name: 'Bo', now: 'At the ford.' }] });
    globalThis.__DES_FILES_DOWN__ = false;
    const A4 = snap();
    const plan4 = await hub.deletePlan(W, 's3');
    const d4 = await hub.deleteScene(W, 's3');
    check('an End whose log could not be written still ends the scene; it has no log', e4.ok && e4.log === -1 && plan4.ok && plan4.kind === 'ended' && plan4.log === false);
    check('deleted, its record and chat go and the world keeps what happened in it, and says so', d4.ok && d4.taken.log === false && same(snap(), A4) && !entry().scenes.some(x => x.id === 's3') && /The world keeps what happened in it/.test(hubUtils.describeDeleteResult(d4)), JSON.stringify(d4.taken));

    // The Undo of an End (D190) takes its part of the log away again; a scene ended twice is taken back to before the first.
    await start(['Bo']);
    const before5 = snap();
    await play({ date: 'Day 5', fact: 'The bridge', people: [{ name: 'Bo', now: 'On the bridge.' }] });
    const logs5 = logsOf().length;
    const undone = await hub.undoEnd();
    check('an End that is undone leaves nothing of itself in the scene\'s log', undone.ok && logs5 === 2 && logsOf().length === 1 && !entry().scenes.find(x => x.status === 'open').log, JSON.stringify([undone.ok, undone.reason, logs5, logsOf()]));
    await play({ date: 'Day 5', fact: 'The bridge', people: [{ name: 'Bo', now: 'On the bridge.' }] });
    const reopened = await hub.reopenCurrentScene();
    const again = await play({ date: 'Day 6', fact: 'The far bank', people: [{ name: 'Bo', now: 'On the far bank.' }] }, { replaceMemory: true });
    const twice = entry().scenes.find(x => x.reopened || x.id === 's3');
    const ends = twice && twice.log ? JSON.parse(userFiles.get(twice.log)).ends.length : 0;
    check('a scene reopened and ended again keeps both Ends in the one log', reopened.ok && again.ok && ends === 2 && entry().memory.facts.date === 'Day 6', JSON.stringify([reopened.ok, again.ok, ends]));
    const dTwice = await hub.deleteScene(W, twice.id);
    check('deleted, the world is as it was before the scene\'s first End', dTwice.ok && dTwice.taken.log === true && dTwice.taken.kept === 0 && same(snap().memory, before5.memory) && same(snap().people, before5.people) && !ledger().includes('The bridge') && !ledger().includes('The far bank'), JSON.stringify([dTwice.taken, snap().memory.facts, before5.memory.facts, ledger()]));

    // A log that is not there any more: the scene is deleted as one without a log.
    await start(['Bo']);
    await play({ date: 'Day 7', fact: 'The hill', people: [{ name: 'Bo', now: 'On the hill.' }] });
    const lost = entry().scenes.find(x => x.status === 'ended' && x.id !== 's2');
    userFiles.delete(lost.log);
    const A7 = snap();
    const dLost = await hub.deleteScene(W, lost.id);
    check('a log that cannot be read is no log: the scene goes, the world keeps what happened in it', dLost.ok && dLost.taken.log === false && same(snap(), A7));
    check('scene 0 and a scene that is not there have no plan', (await hub.deletePlan('harbourside', 's0')).ok === false && (await hub.deletePlan(W, 's99')).ok === false && (await hub.deletePlan('nowhere', 's1')).ok === false);
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§26 the ledger filled from the record\'s own requests: a long chat read once (D208)');
{
    ctxTarget.characters.push({ name: 'Edda', avatar: 'Edda.png', chat: 'Edda - long' });
    ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Edda.png');
    ctxTarget.name2 = 'Edda';
    extensionSettings.lorebook = { enabled: false, campaigns: {}, campaignOrder: [], activeCampaignId: '' };
    extensionSettings.canon.enabled = true;
    const edda = 'Edda - long';
    files.set(edda, { header: { chat_metadata: {} }, messages: [], avatar: 'Edda.png', chName: 'Edda' });
    resetMeta();
    chat.length = 0;
    chat.push({ is_user: false, name: 'Edda', mes: 'The river begins at the weir.', swipe_id: 0, swipes: [], extra: {} });
    ctxTarget.chatId = edda;
    await loaders();
    const leg = (i) => `leg-${String(i).padStart(3, '0')}`;
    const filler = ' The barge drifts on under a white sky and Halla names the reeds aloud while the heron watches.'.repeat(9);
    const LEGS = 90;
    for (let i = 1; i <= LEGS; i++) { chat.push(user(`We pole past ${leg(i)}.`)); chat.push({ is_user: false, name: 'Edda', mes: `On ${leg(i)} Halla reads the water.${filler}`, swipe_id: 0, swipes: [], extra: {} }); }
    const box = JSON.stringify({ date: { value: 'Day 90' }, time: { start: 'noon', end: 'dusk' }, location: { value: 'The river' }, weather: { emoji: '☁', forecast: 'white' } });
    state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box });
    state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box });
    lw.recordCurrentScene();
    await persistence.saveChatData({ immediate: true });

    const plan = hub.scenesPlan();
    const P = hub.adoptReach().pages;
    const own = (prompt) => { const u = String((prompt && prompt.user) || ''); const m = u.split(/The scene(?:, continued)?:\n/); return m[m.length - 1]; };
    const legsIn = (prompt) => (own(prompt).match(/On leg-\d{3}/g) || []).map(x => x.slice(3));
    const wantsLedger = (prompt) => /"ledger": \{"add":/.test(prompt.system) && prompt.user.includes('The ledger so far:');
    const ledgerShown = (prompt) => { const u = String(prompt.user); const a = u.indexOf('The ledger so far:'); if (a < 0) return ''; const b = u.search(/\n\n(The record so far|The lines just before|The scene)/); return u.slice(a, b > a ? b : u.length); };
    const record = (prompt) => { const l = legsIn(prompt); return { recap: `The river ran as far as ${l[l.length - 1]}.`, people: [{ name: 'Halla', now: `On the river at ${l[l.length - 1]}.` }], threads: { closed: [], opened: [] } }; };
    const fact = (prompt) => { const l = legsIn(prompt); return { kind: 'fact', name: `Reach ${l[0]}`, text: `Halla read the water from ${l[0]} to ${l[l.length - 1]}.` }; };
    // What the narrator's stand-in answers: the record, and the ledger where it was asked for. `shape` changes one answer for a test.
    let asked = [];
    let shape = () => null;
    hub.__setRecapTransport(async (prompt) => {
        asked.push(prompt);
        const made = shape(prompt, asked.length);
        if (made instanceof Error) throw made;
        if (typeof made === 'string') return made;
        return JSON.stringify(wantsLedger(prompt) ? { ...record(prompt), ledger: { add: [fact(prompt)], drop: [] } } : record(prompt));
    });
    let canonAsked = [];
    // Canon's own request for a part: the part itself comes after the lines that lead into it (D199).
    const partOf = (prompt) => { const u = String(prompt.user); const k = u.lastIndexOf('(This part)\n'); return ((k >= 0 ? u.slice(k) : u).match(/On leg-\d{3}/g) || []).map(x => x.slice(3)); };
    cn.__setCanonTransport(async (prompt) => { canonAsked.push(prompt); const l = partOf(prompt); return JSON.stringify({ add: [{ kind: 'fact', name: `Reach ${l[0]}`, text: `Read alone from ${l[0]}.` }], drop: [] }); });
    const names = () => ((meta.dooms_canon && meta.dooms_canon.entries) || []).map(x => x.name);
    const wipe = () => { cn.clearCanon(); hub.dropAdoptRead(); asked = []; canonAsked = []; shape = () => null; };

    check('there is a long chat to read, and its ledger is empty', plan.ok && P >= 4 && P <= 8 && names().length === 0, JSON.stringify([plan.ok, plan.reason, P, names()]));

    // Read once: every request gives the record of its part and the facts of it.
    const steps = [];
    const both = await hub.prepareAdopt({ whole: true, ledger: true, onStep: (g) => steps.push(g) });
    const firsts = asked.map(a => legsIn(a)[0]);
    const lasts = asked.map(a => { const l = legsIn(a); return l[l.length - 1]; });
    check('with the ledger asked for, the chat is still read in a request a part, and Canon is not asked for anything by itself', both.ok && asked.length === P && canonAsked.length === 0 && both.pages === P, JSON.stringify([both.ok, both.reason, asked.length, canonAsked.length]));
    check('every request is asked for the facts of its part beside the record, by Canon\'s own rules, the record first', asked.every(a => wantsLedger(a) && /only what the scenes establish outright, never what you infer/.test(a.system) && /at most 16 adds and 8 drops/.test(a.system) && /The record comes first: write "recap", "people" and "threads" in full before "ledger"\./.test(a.system) && a.system.indexOf('"recap"') < a.system.indexOf('"ledger"')));
    check('the facts are written to the chat\'s ledger as each answer comes back: a fact a part, in order', both.ledger && same(both.ledger, { pages: P, read: P, missed: [], skipped: 0, added: P }) && same(names(), firsts.map(f => `Reach ${f}`)), JSON.stringify([both.ledger, names()]));
    check('each request is shown the ledger as the parts before it left it: the first an empty one, the second the first part\'s fact', /The ledger so far:\n\(empty\)/.test(ledgerShown(asked[0])) && ledgerShown(asked[1]).includes(`- Reach ${firsts[0]}: Halla read the water from ${firsts[0]} to ${lasts[0]}.`) && !ledgerShown(asked[1]).includes(`Reach ${firsts[1]}`) && ledgerShown(asked[P - 1]).includes(`Reach ${firsts[P - 2]}`), JSON.stringify([ledgerShown(asked[0]), ledgerShown(asked[1]).slice(0, 200)]));
    check('the record is what it was without the ledger: carried from request to request, the last word on each person kept', both.recap === `The river ran as far as ${leg(LEGS)}.` && both.continuity.people.length === 1 && both.continuity.people[0].now === `On the river at ${leg(LEGS)}.` && asked.every((a, i) => i === 0 || a.user.includes(`The river ran as far as ${lasts[i - 1]}.`)));
    check('the panel is told the ledger rides with the record', steps.length === P + 1 && steps.every(g => g.part === 'record' && g.ledger === true));
    check('the world is not made by the read: the ledger is the one thing it writes before the chat is taken', hub.worldEntry(plan.world.id) === null && hub.adoptPaused() === null);

    // Not asked for, or Canon off: the read is the record's alone, as before.
    wipe();
    const plain = await hub.prepareAdopt({ whole: true });
    check('not asked for, no request mentions the ledger, nothing is written to it and the answer has none', plain.ok && asked.length === P && asked.every(a => !/ledger/i.test(a.system) && !a.user.includes('The ledger so far')) && plain.ledger === null && names().length === 0);
    wipe();
    extensionSettings.canon.enabled = false;
    const off = await hub.prepareAdopt({ whole: true, ledger: true });
    extensionSettings.canon.enabled = true;
    cn.onCanonChatChanged();
    check('with Canon off there is no ledger to fill: the record is read alone though the ledger was asked for', off.ok && asked.every(a => !wantsLedger(a)) && off.ledger === null, JSON.stringify([off.ok, off.ledger]));

    // An answer with the record and no ledger: the part is done for the record, missed for the ledger, and read again for it alone.
    wipe();
    shape = (prompt, n) => (n === 2 ? JSON.stringify(record(prompt)) : null);
    const gap = await hub.prepareAdopt({ whole: true, ledger: true });
    check('an answer that holds the record and no ledger is not a failed request: the read goes on, and that part is the ledger\'s to read again', gap.ok && asked.length === P && same(gap.ledger, { pages: P, read: P - 1, missed: [1], skipped: 0, added: P - 1 }) && !names().includes(`Reach ${firsts[1]}`) && gap.recap === `The river ran as far as ${leg(LEGS)}.`, JSON.stringify([gap.ok, gap.ledger, asked.length]));
    const lsteps = [];
    const again = await hub.readAdoptLedger({ only: gap.ledger.missed, onStep: (g) => lsteps.push(g.states.join(',')) });
    check('read again for the ledger alone, only that part is asked for: one request, Canon\'s own, and the ledger has its fact', again.ok && again.some === 1 && again.added === 1 && again.skipped === 0 && canonAsked.length === 1 && partOf(canonAsked[0])[0] === firsts[1] && names().includes(`Reach ${firsts[1]}`) && names().length === P, JSON.stringify([again, canonAsked.length, names()]));
    check('its bars show the other parts done already and that one being read', lsteps[0] === Array.from({ length: P }, (x, k) => (k === 1 ? 'run' : 'done')).join(',') && again.states.every(x => x === 'done'), JSON.stringify(lsteps));

    // An answer that came back and cannot be read (cut short): asked again for the record alone.
    wipe();
    shape = (prompt, n) => (n === 2 ? '{"recap":"The river ran as far as leg-0' : null);
    const cutShort = await hub.prepareAdopt({ whole: true, ledger: true });
    check('an answer cut short is asked for again without the ledger, so the shorter answer can get through: the record is whole, that part is the ledger\'s to read again', cutShort.ok && asked.length === P + 1 && wantsLedger(asked[1]) && !wantsLedger(asked[2]) && !/ledger/i.test(asked[2].system) && legsIn(asked[1])[0] === legsIn(asked[2])[0] && wantsLedger(asked[3]) && same(cutShort.ledger.missed, [1]) && cutShort.ledger.added === P - 1 && cutShort.recap === `The river ran as far as ${leg(LEGS)}.`, JSON.stringify([cutShort.ok, cutShort.reason, asked.length, cutShort.ledger]));

    // A request that did not come back at all: asked again as it was, ledger and all.
    wipe();
    shape = (prompt, n) => (n === 2 ? new Error('429 Too Many Requests') : null);
    const held = await hub.prepareAdopt({ whole: true, ledger: true });
    check('a request the connection refused is asked for again as it was, with the ledger: nothing is missed', held.ok && asked.length === P + 1 && wantsLedger(asked[2]) && same(held.ledger, { pages: P, read: P, missed: [], skipped: 0, added: P }), JSON.stringify([held.ok, asked.length, held.ledger]));

    // A ledger that breaks the form, and one written beside the record instead of under it.
    wipe();
    shape = (prompt, n) => (n === 1 ? JSON.stringify({ ...record(prompt), ledger: { add: 'everything' } }) : n === 2 ? JSON.stringify({ ...record(prompt), add: [fact(prompt)], drop: [] }) : n === 3 ? JSON.stringify({ ...record(prompt), ledger: { add: [], drop: [] } }) : null);
    const odd = await hub.prepareAdopt({ whole: true, ledger: true });
    check('a ledger that breaks the form is a part missed and writes nothing; one written beside the record is taken; an empty one is a sound answer (nothing new in that part)', odd.ok && same(odd.ledger.missed, [0]) && odd.ledger.read === P - 1 && odd.ledger.added === P - 2 && !names().includes(`Reach ${firsts[0]}`) && names().includes(`Reach ${firsts[1]}`) && !names().includes(`Reach ${firsts[2]}`), JSON.stringify([odd.ledger, names()]));

    // Failed twice, taken up again: the ledger goes on with the record.
    wipe();
    shape = (prompt) => (legsIn(prompt)[0] === firsts[2] ? new Error('503 from the provider') : null);
    const stuck = await hub.prepareAdopt({ whole: true, ledger: true });
    const pausedView = hub.adoptPaused();
    check('a request that fails twice stops the read there with the record and the ledger as far as they got', stuck.ok === false && stuck.reason === 'pass' && stuck.page === 3 && stuck.ledger === true && !!pausedView && pausedView.ledger === true && same(names(), [`Reach ${firsts[0]}`, `Reach ${firsts[1]}`]), JSON.stringify([stuck, names()]));
    asked = [];
    shape = () => null;
    const resumed = await hub.prepareAdopt({ whole: true, resume: true });
    check('taken up again it goes on as it began, the ledger with it, though the call does not ask for it again', resumed.ok && asked.length === P - 2 && asked.every(wantsLedger) && same(resumed.ledger, { pages: P, read: P, missed: [], skipped: 0, added: P }) && names().length === P, JSON.stringify([resumed.ok, asked.length, resumed.ledger]));
    wipe();
    shape = (prompt) => (legsIn(prompt)[0] === firsts[1] ? new Error('503 from the provider') : null);
    await hub.prepareAdopt({ whole: true, ledger: true });
    const skipped = await hub.prepareAdopt({ whole: true, resume: true, skip: true });
    check('a part skipped is skipped for both: the ledger holds nothing of it, and it is not counted as one to read again', skipped.ok && skipped.skipped === 1 && same(skipped.ledger, { pages: P, read: P - 1, missed: [], skipped: 1, added: P - 1 }) && !names().includes(`Reach ${firsts[1]}`), JSON.stringify(skipped.ledger));

    // In one request: the whole chat, and more facts than a part gives.
    wipe();
    shape = (prompt) => JSON.stringify({ ...record(prompt), ledger: { add: Array.from({ length: 40 }, (x, k) => ({ kind: 'thing', name: `Reed ${k + 1}`, text: `Halla named reed ${k + 1} aloud.` })), drop: [] } });
    const once = await hub.prepareAdopt({ whole: true, once: true, ledger: true });
    check('read in one request, that one request gives the record and the ledger, and may add more than a part does', once.ok && once.once === true && asked.length === 1 && wantsLedger(asked[0]) && /at most 48 adds/.test(asked[0].system) && once.ledger.added === 40 && same(once.ledger.missed, []) && names().length === 40, JSON.stringify([once.ok, once.reason, once.ledger, names().length]));

    // Taken: the world's memory holds the ledger the read filled.
    wipe();
    const fill = await hub.prepareAdopt({ whole: true, ledger: true });
    const done = await hub.commitAdopt({ recap: fill.recap, continuity: { people: fill.continuity.people.map(x => ({ name: x.name, now: x.now })), opened: [], closed: [] } });
    const entry = done.ok ? hub.worldEntry(done.worldId) : null;
    const kept = entry && entry.memory.stores.dooms_canon ? entry.memory.stores.dooms_canon.entries.map(x => x.name) : [];
    check('taken after it, the world\'s memory holds the ledger and the record, from the one read', done.ok && entry.scenes[0].recap === `The river ran as far as ${leg(LEGS)}.` && firsts.every(f => kept.includes(`Reach ${f}`)) && canonAsked.length === 0, JSON.stringify([done.ok, done.reason, kept.length, canonAsked.length]));
    hub.__setRecapTransport(null);
    cn.__setCanonTransport(null);
}

console.log('\n§27 a narrator card of its own for every scene: made at Start, its openings its greetings, gone with the scene (D209)');
{
    const W = 'cardland';
    extensionSettings.liveWorld.customPacks[W] = JSON.stringify({ ...example, id: W, name: 'Cardland' });
    ctxTarget.characters.push({ name: 'Teller', avatar: 'Teller.png', chat: 'Teller - plain' });
    const at = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    ctxTarget.characterId = at('Teller.png');
    ctxTarget.name2 = 'Teller';
    files.set('Teller - plain', { header: { chat_metadata: {} }, messages: [], avatar: 'Teller.png', chName: 'Teller' });
    await openPlain('Teller - plain');
    extensionSettings.hub.styleLaw = false;
    hub.__setBookApi(shelfApi);
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 1","time":"morning"},"openers":[{"title":"The weir","text":"The weir is loud this morning.","who":[]},{"title":"The lane","text":"The lane is empty.","who":[]},{"title":"The court","text":"Word has come from the court.","who":[]}]}');
    hub.__setGapTransport(async () => '{"elapsed":"a day","now":{"date":"Day 9","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}');
    let recapReply = '{"recap":"x"}';
    hub.__setRecapTransport(async () => recapReply);
    const entry = () => hub.worldEntry(W);
    const sceneOf = (id) => entry().scenes.find(x => x.id === id);
    const start = async (pick = { choice: 0 }) => { const p = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } }); return p.ok ? hub.commitScene(p.token, pick) : p; };
    const play = async (date) => {
        chat.push(user(`We go on, ${date}.`));
        chat.push({ is_user: false, name: 'Narrator', mes: `It is ${date}.`, extra: {} });
        const box = JSON.stringify({ date: { value: date }, time: { start: 'noon', end: 'noon' }, location: { value: `The road, ${date}` }, weather: { emoji: '☁', forecast: 'grey' } });
        state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box });
        state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box });
        recapReply = JSON.stringify({ recap: `What happened on ${date}.`, people: [], threads: { closed: [], opened: [] } });
        return hub.endScene({ skipCanon: true, skipWorld: true });
    };
    const created = () => calls.filter(c => c.url === '/api/characters/create');
    const cardsNow = () => ctxTarget.characters.map(c => c.avatar);
    const tagOf = (avatar) => (ctxTarget.tagMap[avatar] || []).map(id => (ctxTarget.tags.find(t => t.id === id) || {}).name);

    // The old way first, on this world: one narrator card, every scene a chat on it.
    check('with scenes on the world\'s one card (the setting off), a world with no narrator cannot start a scene', hub.startPlanFor(W).ok === false && hub.startPlanFor(W).reason === 'no-card');
    check('(the world is given a narrator)', hub.bindCard(W, 'Teller.png').ok);
    const before = created().length;
    const old = await start();
    check('the old way: the scene is a chat on the world\'s narrator card, and no card is made', old.ok && files.get(old.file).avatar === 'Teller.png' && created().length === before && sceneOf('s1').card === 'Teller.png' && !sceneOf('s1').ownCard, JSON.stringify([old.ok, old.reason, sceneOf('s1')]));
    await play('Day 1');

    // A card for every scene.
    extensionSettings.hub.sceneCards = true;
    const plan = hub.startPlanFor(W);
    check('with a card for every scene, the plan says a new card is made and what the narrator is called', plan.ok && plan.newCard === true && plan.card === 'Narrator' && plan.number === 2, JSON.stringify(plan));
    extensionSettings.liveWorld.customPacks.nocard = JSON.stringify({ ...example, id: 'nocard', name: 'Nocard' });
    check('a world with no narrator card of its own can start one too, and asking does not make it a world of the hub', hub.startPlanFor('nocard').ok && hub.startPlanFor('nocard').newCard === true && hub.worldEntry('nocard') === null);
    globalThis.__DES_ACTIVE__ = [];
    const c2 = await start({ choice: 1 });
    const made = created().slice(before);
    const body = made.length ? made[0].body : {};
    check('Start makes one card for the scene, called Narrator, blank but for the line that says what it is', c2.ok && made.length === 1 && body.ch_name === 'Narrator' && body.description === 'You are the narrator of Cardland. The player\'s character is {{user}}. This chat is one scene of the story: the scene\'s brief says where it opens, who is there and what came before.' && body.personality === '' && body.scenario === '' && body.mes_example === '' && body.system_prompt === '' && body.world === '', JSON.stringify([c2.ok, c2.reason, c2.error, body.ch_name, body.description]));
    check('the three openings are the card\'s greetings: the one marked is its first message, the other two its alternates in their order', body.first_mes === 'The lane is empty.' && same(body.alternate_greetings, ['The weir is loud this morning.', 'Word has come from the court.']), JSON.stringify([body.first_mes, body.alternate_greetings]));
    check('its note, which SillyTavern shows under the name in its list and never sends, says which scene of which world it is for', /^Cardland · Scene 2: The lane · /.test(body.creator_notes) && /deleting the scene deletes this card/.test(body.creator_notes), body.creator_notes);
    check('it is tagged with its world, the tag made as a closed folder', same(tagOf('Narrator.png'), ['Cardland: scenes']) && ctxTarget.tags.find(t => t.name === 'Cardland: scenes').folder_type === 'CLOSED', JSON.stringify([ctxTarget.tagMap, ctxTarget.tags]));
    const f2 = files.get(c2.file);
    check('the scene\'s chat is written under that card, its first message the narrator\'s with the three openings as swipes, the marked one in front', !!f2 && f2.avatar === 'Narrator.png' && f2.chName === 'Narrator' && f2.messages.length === 1 && f2.messages[0].name === 'Narrator' && f2.messages[0].mes === 'The lane is empty.' && same(f2.messages[0].swipes, ['The lane is empty.', 'The weir is loud this morning.', 'Word has come from the court.']), JSON.stringify(f2 && [f2.avatar, f2.chName, f2.messages[0] && f2.messages[0].swipes]));
    check('the scene\'s record names its card and that the card is its own; the world\'s narrator is not changed', sceneOf('s2').card === 'Narrator.png' && sceneOf('s2').ownCard === true && entry().card === 'Teller.png');
    check('the scene is in front on its own card, and SillyTavern is told that card is the one in front', ctxTarget.characterId === at('Narrator.png') && ctxTarget.chatId === c2.file && hub.currentScene().scene.id === 's2' && same(globalThis.__DES_ACTIVE__, ['Narrator.png']), JSON.stringify([ctxTarget.characterId, at('Narrator.png'), ctxTarget.chatId, globalThis.__DES_ACTIVE__]));
    await play('Day 2');

    // The next scene: another card, the same tag.
    const c3 = await start({ choice: 'own', ownText: 'I wrote this opening myself.' });
    const body3 = created()[created().length - 1].body;
    check('the next scene gets a card of its own, another file in SillyTavern\'s list, under the same one tag', c3.ok && sceneOf('s3').card === 'Narrator1.png' && files.get(c3.file).avatar === 'Narrator1.png' && same(tagOf('Narrator1.png'), ['Cardland: scenes']) && ctxTarget.tags.filter(t => t.name === 'Cardland: scenes').length === 1, JSON.stringify([c3.ok, c3.reason, sceneOf('s3') && sceneOf('s3').card, cardsNow()]));
    check('opened with the player\'s own words, those are the card\'s one greeting', body3.first_mes === 'I wrote this opening myself.' && same(body3.alternate_greetings, []) && /^Cardland · Scene 3/.test(body3.creator_notes), JSON.stringify([body3.first_mes, body3.alternate_greetings]));

    // Going between scenes is going between cards.
    const back = await hub.openSceneChat(W, 's2');
    check('a scene opened from the list comes up on its own card', back.ok && ctxTarget.characterId === at('Narrator.png') && ctxTarget.chatId === c2.file, JSON.stringify([back, ctxTarget.characterId, ctxTarget.chatId]));
    const older = await hub.openSceneChat(W, 's1');
    check('and one from before, on the world\'s narrator card, on that', older.ok && ctxTarget.characterId === at('Teller.png') && ctxTarget.chatId === old.file);
    await hub.openSceneChat(W, 's3');

    // A chat renamed in SillyTavern is the scene's when it is under the scene's card.
    await hub.onHubChatRenamed({ oldFileName: `${c2.file}.jsonl`, newFileName: 'Renamed elsewhere.jsonl', avatarId: 'Teller.png' });
    check('a chat of that name renamed under another card is not the scene', sceneOf('s2').chat === c2.file);

    // What deleting it would take.
    files.set('Narrator - by hand', { header: { chat_metadata: {} }, messages: [], avatar: 'Narrator.png', chName: 'Narrator' });
    const p2 = await hub.deletePlan(W, 's2');
    const p3 = await hub.deletePlan(W, 's3');
    const p1 = await hub.deletePlan(W, 's1');
    check('the question before a scene is deleted knows its card goes too, and how many other chats are on that card', p2.ok && same(p2.card, { own: true, others: 1 }) && p3.ok && same(p3.card, { own: true, others: 0 }) && p1.ok && p1.card === undefined, JSON.stringify([p2.card, p3.card, p1.card]));

    // The scene in front deleted: another scene is opened first, on its own card, then the card goes.
    const opensAt = opens.length;
    const d3 = await hub.deleteScene(W, 's3');
    check('the scene in front, never ended, deleted: the world\'s latest other scene is opened in its place, then the card is deleted with its chat', d3.ok && d3.card === 'deleted' && d3.chat === 'deleted' && d3.opened && d3.opened.name === c2.file && ctxTarget.characterId === at('Narrator.png') && ctxTarget.chatId === c2.file && !cardsNow().includes('Narrator1.png') && !files.has(c3.file) && !sceneOf('s3') && opens.slice(opensAt).includes('delete-card:Narrator1.png') && ctxTarget.tagMap['Narrator1.png'] === undefined, JSON.stringify([d3, cardsNow(), opens.slice(opensAt)]));
    check('it is said in words', hubUtils.describeDeleteResult(d3) === `Chapter 3 is deleted, and its narrator card and its chat are deleted. "${c2.file}" is open in its place.`, hubUtils.describeDeleteResult(d3));
    check('the world\'s tag stays while another of its scene cards carries it', ctxTarget.tags.some(t => t.name === 'Cardland: scenes') && same(tagOf('Narrator.png'), ['Cardland: scenes']));

    // An ended scene, not in front, deleted: the card goes with every chat on it, what it changed is taken back, the chat in front stays.
    await hub.openSceneChat(W, 's1');
    const front = [ctxTarget.characters[ctxTarget.characterId].avatar, ctxTarget.chatId];
    const d2 = await hub.deleteScene(W, 's2');
    check('an ended scene deleted from elsewhere: its card goes with every chat on it, its changes are taken back, and the chat in front is still the one it was', d2.ok && d2.card === 'deleted' && d2.opened === null && d2.taken && d2.taken.log === true && !cardsNow().includes('Narrator.png') && !files.has(c2.file) && !files.has('Narrator - by hand') && same([ctxTarget.characters[ctxTarget.characterId].avatar, ctxTarget.chatId], front), JSON.stringify([d2.ok, d2.reason, d2.card, d2.opened, d2.taken, cardsNow()]));

    check('with the last of its scene cards gone, the tag made for them goes too', !ctxTarget.tags.some(t => t.name === 'Cardland: scenes') && Object.keys(ctxTarget.tagMap).length === 0, JSON.stringify([ctxTarget.tags, ctxTarget.tagMap]));

    // A card that cannot be made: nothing is started, and the Start is still there to try again.
    const scenesWere = entry().scenes.length;
    const filesWere = files.size;
    const pend = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } });
    globalThis.__DES_CREATE_FAILS__ = true;
    const noCard = await hub.commitScene(pend.token, { choice: 0 });
    globalThis.__DES_CREATE_FAILS__ = false;
    check('when SillyTavern will not make the card nothing is started: no scene, no file, and it says why', noCard.ok === false && noCard.reason === 'card' && entry().scenes.length === scenesWere && files.size === filesWere && hub.pendingStart() !== null && /could not make the chapter's narrator card/.test(hubUtils.describeStartResult(noCard)), JSON.stringify(noCard));
    // A file that cannot be written: the card made for it is taken away again.
    const cardsWere = cardsNow().length;
    globalThis.__DES_CHAT_SAVE_FAILS__ = true;
    const noFile = await hub.commitScene(pend.token, { choice: 0 });
    globalThis.__DES_CHAT_SAVE_FAILS__ = false;
    check('when the chat file cannot be written the card made for it is deleted again: no card is left with no scene', noFile.ok === false && noFile.reason === 'file' && cardsNow().length === cardsWere && entry().scenes.length === scenesWere, JSON.stringify([noFile, cardsNow()]));
    const again = await hub.commitScene(pend.token, { choice: 0 });
    check('tried again, the same Start goes through', again.ok && sceneOf(again.scene.id).ownCard === true && files.get(again.file).avatar === sceneOf(again.scene.id).card, JSON.stringify([again.ok, again.reason]));

    // The only other chat to go to is gone: the chat is closed before the card in front is deleted.
    const only = again.scene.id;
    for (const x of entry().scenes.filter(y => y.id !== only)) { const f = files.get(x.chat); if (f) files.delete(x.chat); }
    let closed = 0;
    globalThis.__DES_CLOSE_CHAT__ = async () => { closed++; ctxTarget.characterId = undefined; ctxTarget.chatId = undefined; return true; };
    const dOnly = await hub.deleteScene(W, only);
    check('with no other scene to go to, the chat is closed and then the card is deleted', dOnly.ok && dOnly.card === 'deleted' && closed === 1 && dOnly.opened && dOnly.opened.closed === true && /No chat is open now\./.test(hubUtils.describeDeleteResult(dOnly)), JSON.stringify([dOnly, closed]));
    globalThis.__DES_CLOSE_CHAT__ = null;

    // A card deleted in SillyTavern itself took its chat with it.
    ctxTarget.characterId = at('Teller.png');
    await openPlain('Teller - plain');
    const c5 = await start();
    const lostCard = sceneOf(c5.scene.id).card;
    await hub.openSceneChat(W, 's1').catch(() => {});
    ctxTarget.characterId = at('Teller.png');
    await openPlain('Teller - plain');
    ctxTarget.characters.splice(at(lostCard), 1);
    ctxTarget.characterId = at('Teller.png');
    files.delete(c5.file);
    const unreachable = await hub.openSceneChat(W, c5.scene.id);
    const refreshed = await hub.refreshScenes(W);
    check('a scene whose card was deleted in SillyTavern cannot be opened, and the list marks its chat as gone without asking SillyTavern about it', unreachable.ok === false && unreachable.reason === 'card-gone' && refreshed.ok && sceneOf(c5.scene.id).gone === true && sceneOf(c5.scene.id).status === 'aside', JSON.stringify([unreachable, refreshed.ok, sceneOf(c5.scene.id)]));
    const cardCallsWere = calls.filter(c => c.url === '/api/characters/delete').length;
    const dGone = await hub.deleteScene(W, c5.scene.id);
    check('its record is deleted and nothing is asked of SillyTavern: there is no card left to delete', dGone.ok && dGone.chat === 'gone' && !sceneOf(c5.scene.id) && calls.filter(c => c.url === '/api/characters/delete').length === cardCallsWere, JSON.stringify(dGone));

    // Going straight on in a fresh chat (D181) is a Start like any other: the next scene has a card of its own.
    const c6 = await start();
    chat.push(user('We go on.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'It is Day 7.', extra: {} });
    recapReply = JSON.stringify({ recap: 'What happened on Day 7.', people: [], threads: { closed: [], opened: [] } });
    const on = await hub.continueScene({});
    const nextId = on.ok && on.scene ? on.scene.id : '';
    check('a scene gone straight on from: the one before is ended on its card, and the next is opened on a new card of its own', c6.ok && on.ok && sceneOf(c6.scene.id).status === 'ended' && !!nextId && sceneOf(nextId).ownCard === true && sceneOf(nextId).card !== sceneOf(c6.scene.id).card && cardsNow().includes(sceneOf(nextId).card) && cardsNow().includes(sceneOf(c6.scene.id).card) && ctxTarget.characterId === at(sceneOf(nextId).card), JSON.stringify([c6.ok, on.ok, on.reason, on.stage, nextId, cardsNow()]));

    // A world made in the World Builder and never played: its first scene is started with nothing but the world.
    const fresh = await hub.prepareScene({ worldId: 'nocard', seed: { kind: 'anywhere', text: 'The first night.' }, place: null, cast: [], gap: { id: 'now' } });
    const first = fresh.ok ? await hub.commitScene(fresh.token, { choice: 0 }) : fresh;
    const made1 = hub.worldEntry('nocard');
    check('a new world with no chat, no narrator and no scene yet starts its first scene: a card is made, the scene is scene 1 on it, and the world is now one the hub knows', first.ok && !!made1 && made1.scenes.length === 1 && made1.scenes[0].id === 's1' && made1.scenes[0].ownCard === true && cardsNow().includes(made1.scenes[0].card) && files.get(first.file).avatar === made1.scenes[0].card && hub.hubWorldIds().includes('nocard') && hub.currentScene().worldId === 'nocard', JSON.stringify([first.ok, first.reason, first.error, made1 && made1.scenes]));

    extensionSettings.hub.sceneCards = false;
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§28 the openings are told the tracker of the last message: the time of day and the weather the scene before stopped in (D210)');
{
    const W = 'clockland';
    extensionSettings.liveWorld.customPacks[W] = JSON.stringify({ ...example, id: W, name: 'Clockland' });
    ctxTarget.characters.push({ name: 'Keeper', avatar: 'Keeper.png', chat: 'Keeper - plain' });
    ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Keeper.png');
    ctxTarget.name2 = 'Keeper';
    files.set('Keeper - plain', { header: { chat_metadata: {} }, messages: [], avatar: 'Keeper.png', chName: 'Keeper' });
    await openPlain('Keeper - plain');
    extensionSettings.hub.styleLaw = false;
    hub.__setBookApi(shelfApi);
    check('(a world with its own narrator)', hub.bindCard(W, 'Keeper.png').ok);
    let asked = null;
    let says = { date: 'Day 9', time: 'morning' };    // what the narrator answers for "when": never what the tracker had
    hub.__setOpenersTransport(async (prompt) => { asked = prompt; return JSON.stringify({ when: says, openers: [{ title: 'a', text: 'The lamps gutter.', who: [] }, { title: 'b', text: 'Second.', who: [] }, { title: 'c', text: 'Third.', who: [] }] }); });
    hub.__setGapTransport(async () => '{"elapsed":"a night","now":{"date":"Day 6","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}');
    hub.__setRecapTransport(async () => '{"recap":"They talked on the quay.","people":[],"threads":{"closed":[],"opened":[]}}');
    const box = (o) => JSON.stringify({ date: { value: 'Day 5' }, time: { start: '20:00', end: '21:40' }, location: { value: 'Saltport, the quay' }, weather: { emoji: '🌫', forecast: 'sea fog' }, temperature: { value: 4, unit: '°C' }, ...o });
    const setTracker = (b) => { state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: b }); state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: b }); };
    const prep = (gap, place = { id: '', label: 'The Rusty Anchor' }) => hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place, cast: [], gap });
    const boxOf = (file) => { const m = files.get(file).messages[0]; return JSON.parse(m.extra.dooms_tracker_swipes[0].infoBox); };
    const valOf = (v) => (v && typeof v === 'object' ? (v.value ?? v.forecast ?? '') : v);

    // The first scene of a world: nothing came before it, so there is nothing to tell.
    const p1 = await prep({ id: 'now' });
    check('a world\'s first scene has no scene before it: the request is as it was, and the narrator\'s "when" stands', p1.ok && !/by its tracker/.test(asked.user) && asked.user.includes('The story\'s date at the last scene:') && same(p1.when, { date: 'Day 9', time: 'morning' }) && p1.tail.then === undefined, JSON.stringify([p1.when, p1.tail]));
    const c1 = await hub.commitScene(p1.token, { choice: 0 });
    // Played: the last reply carries its own tracker, as every reply does. The chat's latest (what an End reads) is set to
    // something else here, to tell the two apart: the message's own is the one the lines were played in.
    chat.push(user('We wait on the quay.'));
    chat.push({ is_user: false, name: 'Keeper', mes: 'The fog comes in off the water as the ninth bell rings.', swipe_id: 0, swipes: [], extra: { dooms_tracker_swipes: { 0: { infoBox: box({}) } } } });
    setTracker(box({ time: { start: 'noon', end: 'noon' }, weather: { emoji: '☀', forecast: 'clear' }, temperature: undefined }));
    const e1 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('(the scene is ended; the world\'s memory holds what the chat\'s tracker last said)', c1.ok && e1.ok && hub.worldEntry(W).memory.facts.time === 'noon' && /clear/.test(hub.worldEntry(W).memory.facts.weather), JSON.stringify(hub.worldEntry(W).memory.facts));

    // Right after, somewhere whose name is not the tracker's place.
    says = { date: 'Day 9', time: 'morning' };
    const p2 = await prep({ id: 'now' });
    check('started right after, the request is told when the scene before stopped by the tracker of its last message: the date, the time it had reached, the place, the weather', p2.ok && asked.user.includes('When the scene before stopped, by its tracker at its last message: Day 5, 21:40, at Saltport, the quay. Weather then: 🌫 sea fog, 4°C.') && asked.user.includes('This scene opens right after: the same date, the same time of day and the same weather.'), asked.user.split('\n').slice(1, 4).join(' | '));
    check('the weather is told though the scene opens at a place of another name: no time has passed, so it is the same sky', !asked.user.includes('. Weather: ') && /every opener is written for that time of day and that weather/.test(asked.system));
    check('the scene opens at the tracker\'s date and time, whatever the narrator answered for "when"', same(p2.when, { date: 'Day 5', time: '21:40' }), JSON.stringify(p2.when));
    check('the Start says what the openings were told, and that it is the tracker\'s word; the sheet is drawn from the same', same(p2.tail.then, { date: 'Day 5', time: '21:40', weather: '🌫 sea fog, 4°C', fromTracker: true }) && same(hub.pendingStart().tail, p2.tail), JSON.stringify(p2.tail));
    says = { date: 'Day 12', time: 'noon' };
    const again = await hub.askOpenersAgain(p2.token);
    check('asked again, the date and time are still the tracker\'s', again.ok && same(again.when, { date: 'Day 5', time: '21:40' }) && same(hub.pendingStart().when, { date: 'Day 5', time: '21:40' }), JSON.stringify(again.when));
    const c2 = await hub.commitScene(p2.token, { choice: 0 });
    const b2 = c2.ok ? boxOf(c2.file) : {};
    check('the new scene\'s own tracker starts there: that date, that time, that weather, at the new place', c2.ok && valOf(b2.date) === 'Day 5' && valOf(b2.time.end) === '21:40' && valOf(b2.time.start) === '21:40' && /sea fog/.test(JSON.stringify(b2.weather)) && valOf(b2.location) === 'The Rusty Anchor' && hub.worldEntry(W).scenes.find(x => x.id === c2.scene.id).startDate === 'Day 5', JSON.stringify(b2));

    // A reply with no tracker of its own after the opening: the scene's End read the chat's latest, and that is newer than the opening's.
    chat.push(user('We go in.'));
    chat.push({ is_user: false, name: 'Keeper', mes: 'Rain starts on the shutters.', swipe_id: 0, swipes: [], extra: {} });
    setTracker(box({ time: { start: '21:40', end: '23:10' }, weather: { emoji: '🌧', forecast: 'rain' }, temperature: undefined, location: { value: 'The Rusty Anchor' } }));
    const e2 = await hub.endScene({ skipCanon: true, skipWorld: true });
    says = { date: 'Day 9', time: 'morning' };
    const p3 = await prep({ id: 'now' }, { id: '', label: 'The Rusty Anchor' });
    check('where the last reply has no tracker of its own, an older message\'s is not taken over what the scene\'s End read: the memory\'s word, the time it had reached', e2.ok && p3.ok && asked.user.includes(': Day 5, 23:10, at The Rusty Anchor. Weather then: 🌧 rain.') && same(p3.when, { date: 'Day 5', time: '23:10' }) && p3.tail.then.fromTracker === false && p3.tail.then.time === '23:10', JSON.stringify([p3.when, p3.tail, asked.user.split('\n').slice(2, 4)]));
    hub.cancelStart();

    // Time has passed: counted on from where it stopped; where the gap moved the world, what it came to is said.
    says = { date: 'Day 6', time: 'dawn' };
    const p4 = await prep({ id: 'tomorrow' }, { id: '', label: 'The mill' });
    check('started the next day, the request is told what the scene before stopped at and what the gap moved the world to; "when" is the narrator\'s', p4.ok && asked.user.includes(': Day 5, 23:10, at The Rusty Anchor. Weather then: 🌧 rain.') && asked.user.includes('This scene opens the next day after that: it is now Day 6, dawn.') && /"when" is the date and time given for this scene/.test(asked.system) && same(p4.when, { date: 'Day 6', time: 'dawn' }) && p4.tail.right === false, JSON.stringify([p4.when, asked.user.split('\n').slice(2, 4)]));
    hub.cancelStart();
    hub.__setGapTransport(async () => 'no');
    const p5 = await prep({ id: 'later' }, { id: '', label: 'The mill' });
    check('where the gap did not move the world, the request is told to count on from where it stopped', p5.ok && asked.user.includes('This scene opens later that day after that.') && !asked.user.includes('it is now') && /"when" is counted on from that by later that day/.test(asked.system), asked.user.split('\n').slice(2, 4).join(' | '));
    hub.cancelStart();
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§29 who the tracker had present when the scene before stopped: ticked on the sheet, told to the openings (D211)');
{
    const W = 'castland';
    extensionSettings.liveWorld.customPacks[W] = JSON.stringify({ ...example, id: W, name: 'Castland' });
    ctxTarget.characters.push({ name: 'Warden', avatar: 'Warden.png', chat: 'Warden - plain' });
    ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === 'Warden.png');
    ctxTarget.name2 = 'Warden';
    files.set('Warden - plain', { header: { chat_metadata: {} }, messages: [], avatar: 'Warden.png', chName: 'Warden' });
    await openPlain('Warden - plain');
    extensionSettings.hub.styleLaw = false;
    hub.__setBookApi(shelfApi);
    check('(a world with its own narrator)', hub.bindCard(W, 'Warden.png').ok);
    let asked = null;
    hub.__setOpenersTransport(async (prompt) => { asked = prompt; return JSON.stringify({ when: { date: 'Day 5', time: 'night' }, openers: [{ title: 'a', text: 'The lamps gutter.', who: [] }, { title: 'b', text: 'Second.', who: [] }, { title: 'c', text: 'Third.', who: [] }] }); });
    hub.__setGapTransport(async () => 'no');
    hub.__setRecapTransport(async () => '{"recap":"They talked.","people":[],"threads":{"closed":[],"opened":[]}}');
    const box = JSON.stringify({ date: { value: 'Day 5' }, time: { start: '20:00', end: '21:40' }, location: { value: 'The quay' }, weather: { emoji: '🌫', forecast: 'sea fog' } });
    const people = (list) => JSON.stringify({ characters: list });
    const kiyoha = { name: 'Kiyoha', emoji: '⚔', details: { appearance: 'Mail under a wet cloak' }, relationship: { status: 'Ally' }, thoughts: { content: 'He is late again.' } };
    const lysandra = { name: 'Lysandra', details: { appearance: 'Grey travelling dress' }, thoughts: { content: 'Her hands are cold.' } };
    const dagger = { name: 'Dagger', thoughts: { content: 'Off-scene: asleep upstairs' } };
    const jordan = { name: 'Jordan', details: { appearance: 'Tired' }, thoughts: { content: '' } };
    /** A scene played to its end: its last reply carries the tracker, and the chat's latest is the same, as it is when the tracker runs. */
    const playScene = async (who, cast = []) => {
        const p = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast, gap: { id: 'now' } });
        const c = await hub.commitScene(p.token, { choice: 0 });
        chat.push(user('We wait.'));
        chat.push({ is_user: false, name: 'Warden', mes: 'The fog comes in.', swipe_id: 0, swipes: [], extra: { dooms_tracker_swipes: { 0: { infoBox: box, characterThoughts: people(who) } } } });
        state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box, characterThoughts: people(who) });
        state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box, characterThoughts: people(who) });
        const e = await hub.endScene({ skipCanon: true, skipWorld: true });
        return { id: c.scene.id, file: c.file, ok: c.ok && e.ok };
    };

    check('a world with no scene yet has no one from a scene before', same(hub.lastScenePresent(W), []) && same(hub.lastScenePresent('nowhere'), []));
    const s1 = await playScene([kiyoha, lysandra, dagger, jordan]);
    check('with the scene before in front, the people its last reply\'s tracker had present are the ones to tick: not one it marked off the scene, never the player', s1.ok && same(hub.lastScenePresent(W), ['Kiyoha', 'Lysandra']), JSON.stringify(hub.lastScenePresent(W)));
    await openPlain('Warden - plain');
    check('from another chat they are read from the world\'s memory, which its End took from the same tracker: no request', same(hub.lastScenePresent(W), ['Kiyoha', 'Lysandra']));

    // The openings: told how the tracker had the people who are in this scene.
    const reads = calls.filter(c => c.url === '/api/chats/get').length;
    const p = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: ['Kiyoha'], gap: { id: 'now' } });
    check('started right after with one of them, the request is told how the tracker had that one, from the scene\'s own file: what she wore, how she stands with the player, what was on her mind', p.ok && calls.filter(c => c.url === '/api/chats/get').length === reads + 1 && asked.user.includes('How the tracker had them when the scene before stopped:\n- Kiyoha: appearance: Mail under a wet cloak; to the player: Ally; thinking: He is late again.\n'), asked.user.split('\n').slice(4, 9).join(' | '));
    check('someone who was there and is not in this scene is not told of, nor the one off the scene, nor the player', !asked.user.includes('- Lysandra: appearance') && !asked.user.includes('Dagger') && !asked.user.includes('- Jordan:'));
    check('the Start says whom the openings were told of; the sheet is drawn from the same', same(p.tail.then.people, ['Kiyoha']) && same(hub.pendingStart().tail.then.people, ['Kiyoha']), JSON.stringify(p.tail.then));
    hub.cancelStart();
    const p2 = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: ['Kiyoha', 'Lysandra'], gap: { id: 'later' } });
    check('later the same day both are told of, still so unless the time would have changed it', p2.ok && asked.user.includes('- Kiyoha: appearance') && asked.user.includes('- Lysandra: appearance: Grey travelling dress; thinking: Her hands are cold.') && /unless the time that has passed would have changed it/.test(asked.system) && same(p2.tail.then.people, ['Kiyoha', 'Lysandra']));
    hub.cancelStart();
    const p3 = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: ['Kiyoha'], gap: { id: 'tomorrow' } });
    check('the next day they are not: what a person wore and was thinking is no word on them a day later', p3.ok && !asked.user.includes('How the tracker had them') && p3.tail.then.people === undefined);
    hub.cancelStart();

    // A second scene with someone else: the memory is that scene's; going on from the first names the first.
    const s2 = await playScene([{ name: 'Old Marit', details: { appearance: 'Net-mender\'s apron' }, thoughts: { content: 'The debt is due.' } }], ['Old Marit']);
    await openPlain('Warden - plain');
    check('after the next scene the ones to tick are that scene\'s', s2.ok && same(hub.lastScenePresent(W), ['Old Marit']));
    const from1 = { kind: 'scene', id: s1.id, label: 'a', text: 'On from the first.' };
    check('going on from an older scene whose chat is not in front, there is no one to tick without reading its file: none are', same(hub.lastScenePresent(W, from1), []));
    const p4 = await hub.prepareScene({ worldId: W, seed: from1, place: null, cast: ['Kiyoha', 'Old Marit'], gap: { id: 'now' } });
    check('but its openings are told how the tracker of that scene had its people, read from that scene\'s file, and not how the newer scene\'s had theirs', p4.ok && asked.user.includes('- Kiyoha: appearance: Mail under a wet cloak') && !asked.user.includes('Net-mender') && same(p4.tail.then.people, ['Kiyoha']), JSON.stringify(p4.tail));
    hub.cancelStart();
    await hub.openSceneChat(W, s1.id);
    check('with that older scene in front its people are the ones to tick', same(hub.lastScenePresent(W, from1), ['Kiyoha', 'Lysandra']), JSON.stringify(hub.lastScenePresent(W, from1)));
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§30 example dialogue of the characters in play: sent with a reply while the tracker has them present, given to a scene\'s openings (D212)');
{
    const ed = await import(`${DES}/src/systems/features/exampleDialogue.js`);
    const slots = globalThis.__DES_SLOTS__;
    const slot = () => slots[ed.DIALOGUE_SLOT] || null;
    const people = (list) => JSON.stringify({ characters: list });
    const there = (name, thoughts = 'Watching.') => ({ name, emoji: '🙂', thoughts: { content: thoughts } });
    const setPresent = (committed, generated = committed) => {
        state.setCommittedTrackerData({ ...state.committedTrackerData, characterThoughts: committed });
        state.setLastGeneratedData({ ...state.lastGeneratedData, characterThoughts: generated });
    };
    const injWas = extensionSettings.characterInjection;
    extensionSettings.characterInjection = {
        Kiyoha: { description: 'A fighter.', lorebook: '', dialogue: '"You\'re late. Again."\n"Sit. Eat. Then you can tell me what went wrong."' },
        'Old Marit': { description: 'Keeps the Anchor.', lorebook: '', dialogue: '"Mind the nets, {{user}}."' },
        Lysandra: { description: 'A healer.', lorebook: '' },
        Jordan: { description: 'The player.', lorebook: '', dialogue: '"I am the player."' },
    };
    delete extensionSettings.exampleDialogue;

    setPresent(people([there('Kiyoha'), there('Lysandra'), there('Old Marit', 'Off-scene: at the Anchor'), there('Jordan')]));
    ed.onDialogueGenerationStarted('normal', {}, false);
    check('with a reply, the example dialogue of the characters the tracker has present is sent in a block of its own, four messages from the end, as the system', !!slot() && slot().position === 1 && slot().depth === 4 && slot().role === 0 && slot().value.includes('Kiyoha:\n"You\'re late. Again."\n"Sit. Eat. Then you can tell me what went wrong."') && /^\n\[How the people in this scene speak\./.test(slot().value), JSON.stringify(slot()));
    check('not one the tracker has off the scene, not one with nothing written, never the player', !slot().value.includes('Mind the nets') && !slot().value.includes('Lysandra') && !slot().value.includes('I am the player'));
    setPresent(people([there('Old Marit'), there('kiyoha')]));
    ed.onDialogueGenerationStarted('normal', {}, false);
    check('who is in the scene is read anew with each reply: one who has come in is sent, in the tracker\'s order, the player\'s name put in', slot().value.includes('Old Marit:\n"Mind the nets, Jordan."\n\nKiyoha:\n"You\'re late'), slot().value);
    setPresent(people([there('Lysandra')]), people([there('Kiyoha')]));
    ed.onDialogueGenerationStarted('normal', {}, false);
    check('the scene a reply is written from is the committed one: someone only the last reply brought in is not yet sent', slot().value === '');
    setPresent('', people([there('Kiyoha')]));
    ed.onDialogueGenerationStarted('normal', {}, false);
    check('with nothing committed yet, the last generated tracker says who is there', slot().value.includes('Kiyoha:'));

    setPresent(people([there('Kiyoha')]));
    ed.onDialogueGenerationStarted('normal', {}, false);
    const held = slot().value;
    setPresent(people([there('Old Marit')]));
    ed.onDialogueGenerationStarted('normal', {}, true);
    check('a dry run changes nothing', slot().value === held);
    for (const [type, data] of [['quiet', {}], ['impersonate', {}], ['normal', { quiet_prompt: 'x' }], ['normal', { quietImage: true }]]) {
        slots[ed.DIALOGUE_SLOT] = { value: 'stale' };
        ed.onDialogueGenerationStarted(type, data, false);
        check(`a ${type === 'normal' ? `generation with ${Object.keys(data)[0]}` : `${type} generation`} is sent none`, slot().value === '');
    }
    extensionSettings.exampleDialogue = { enabled: false };
    ed.onDialogueGenerationStarted('normal', {}, false);
    check('switched off in Settings, nothing is sent', slot().value === '' && same(ed.dialogueInPlay(), []));
    extensionSettings.exampleDialogue = { enabled: true, depth: 2, role: 'user' };
    ed.onDialogueGenerationStarted('normal', {}, false);
    check('the depth and the voice set in Settings are the ones used', slot().value.includes('Old Marit:') && slot().depth === 2 && slot().role === 1);
    extensionSettings.enabled = false;
    ed.onDialogueGenerationStarted('normal', {}, false);
    check('with the extension off nothing is sent', slot().value === '');
    extensionSettings.enabled = true;
    delete extensionSettings.exampleDialogue;
    setPresent(people([]));
    ed.onDialogueGenerationStarted('normal', {}, false);
    check('no one in the scene: the block is empty, not a heading with nothing under it', slot().value === '');
    slots[ed.DIALOGUE_SLOT] = { value: 'stale' };
    ed.clearDialogueSlot();
    check('the slot can be emptied', slot().value === '');

    // A scene: its openings are given the example dialogue of its people, and its first reply is sent them.
    const W = 'castland';
    let asked = null;
    hub.__setOpenersTransport(async (prompt) => { asked = prompt; return JSON.stringify({ when: { date: 'Day 5', time: 'night' }, openers: [{ title: 'a', text: 'The lamps gutter.', who: [] }, { title: 'b', text: 'Second.', who: [] }, { title: 'c', text: 'Third.', who: [] }] }); });
    hub.__setGapTransport(async () => 'no');
    hub.__setRecapTransport(async () => '{"recap":"They talked.","people":[],"threads":{"closed":[],"opened":[]}}');
    for (const sc of hub.worldEntry(W).scenes.filter(x => x.status === 'open')) hub.setSceneAside(W, sc.id);
    const p = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: ['Kiyoha', 'Lysandra'], gap: { id: 'tomorrow' } });
    check('a scene\'s openings are given the example dialogue of the people in it who have some, under their names, kept line by line', p.ok && asked.user.includes('How they speak (example lines, not to be repeated):\n[Kiyoha]\n"You\'re late. Again."\n"Sit. Eat. Then you can tell me what went wrong."\n') && !asked.user.includes('[Lysandra]') && !asked.user.includes('Mind the nets'), asked.user.split('\n').slice(3, 12).join(' | '));
    check('and told what the lines are for and that they are not to be repeated', /Where example lines are given for a person, they show that person's voice \(their words, their rhythm, their manner\): write what they say in it\. The lines are examples and were never said in this story: do not repeat or quote them\./.test(asked.system));
    check('the Start says whose example dialogue the openings were given; the sheet is drawn from the same', same(p.lore.voices, ['Kiyoha']) && same(hub.pendingStart().lore.voices, ['Kiyoha']), JSON.stringify(p.lore));
    const c = await hub.commitScene(p.token, { choice: 0 });
    ed.onDialogueGenerationStarted('normal', {}, false);
    check('the scene\'s first reply is sent it too: the scene starts with its people as the tracker\'s present characters', c.ok && slot().value.includes('Kiyoha:\n"You\'re late. Again."') && same(ed.dialogueInPlay().map(x => x.name), ['Kiyoha']), JSON.stringify([c.ok, c.reason, ed.dialogueInPlay().map(x => x.name)]));
    await hub.endScene({ skipCanon: true, skipWorld: true });
    extensionSettings.exampleDialogue = { enabled: false };
    const off = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: ['Kiyoha'], gap: { id: 'tomorrow' } });
    check('switched off in Settings, the openings are given none', off.ok && !asked.user.includes('How they speak') && !/example lines are given for a person/.test(asked.system) && off.lore.voices === undefined);
    hub.cancelStart();
    delete extensionSettings.exampleDialogue;
    extensionSettings.characterInjection = injWas;
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§31 the campaign decides the world: one campaign, one world, attached, swapped, made; the scene the D menu leads to; a new chat\'s world (D213)');
{
    const lbWas = extensionSettings.lorebook;
    const packWas = extensionSettings.liveWorld.pack;
    const cardsWas = extensionSettings.hub.sceneCards;
    extensionSettings.lorebook = { enabled: true, campaigns: { cA: { id: 'cA', name: 'Alpha', books: [] }, cB: { id: 'cB', name: 'Beta', books: [] }, cC: { id: 'cC', name: 'Gamma', books: [] } }, campaignOrder: ['cA', 'cB', 'cC'], activeCampaignId: null };
    extensionSettings.hub.sceneCards = true;
    extensionSettings.hub.styleLaw = false;
    const lb = extensionSettings.lorebook;
    const unfiled = [];
    shelfApi.unfile = async (campaignId, name) => { unfiled.push([campaignId, name]); const c = lb.campaigns[campaignId]; if (c) c.books = c.books.filter(b => b !== name); };
    hub.__setBookApi(shelfApi);
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 1","time":"morning"},"openers":[{"title":"The gate","text":"The gate stands open.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}');
    hub.__setGapTransport(async () => '{"elapsed":"a day","now":{"date":"Day 2","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}');
    hub.__setRecapTransport(async () => '{"recap":"x"}');
    const at = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    // A card that narrates no world: the chats of this section are on it.
    ctxTarget.characters.push({ name: 'Wanderer', avatar: 'Wanderer.png', chat: 'Wanderer - plain' });
    const onTeller = async (name) => { ctxTarget.characterId = at('Wanderer.png'); ctxTarget.name2 = 'Wanderer'; files.set(name, { header: { chat_metadata: {} }, messages: [], avatar: 'Wanderer.png', chName: 'Wanderer' }); await openPlain(name); };
    const packsNow = () => Object.keys(extensionSettings.liveWorld.customPacks);
    const camp = (id) => hub.campaignList().find(c => c.id === id);
    const worldOf = (id) => hub.worldsWithCampaigns().find(w => w.id === id);
    const start = async (W) => { const p = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } }); return p.ok ? hub.commitScene(p.token, { choice: 0 }) : p; };

    // What there is.
    check('no campaign is on: none is named, and every campaign is listed with no world', hub.campaignNow() === null && same(hub.campaignList(), [{ id: 'cA', name: 'Alpha', active: false, world: null }, { id: 'cB', name: 'Beta', active: false, world: null }, { id: 'cC', name: 'Gamma', active: false, world: null }]), JSON.stringify(hub.campaignList()));
    lb.activeCampaignId = 'cA';
    check('the campaign that is on is named and marked in the list', same(hub.campaignNow(), { id: 'cA', name: 'Alpha' }) && camp('cA').active === true && camp('cB').active === false && hub.worldOfCampaign('cA') === '');

    // A world made for a campaign.
    const before = packsNow().length;
    const made = await hub.makeCampaignWorld('cA');
    check('a world made for a campaign: an empty world of the player\'s own named after it, and attached', made.ok && made.worldId === 'alpha' && made.name === 'Alpha' && packsNow().length === before + 1 && JSON.parse(extensionSettings.liveWorld.customPacks.alpha).name === 'Alpha' && hub.worldOfCampaign('cA') === 'alpha' && same(camp('cA').world, { id: 'alpha', name: 'Alpha' }) && same(hub.campaignOfWorld('alpha'), { id: 'cA', name: 'Alpha' }), JSON.stringify(made));
    check('a scene of it can be started at once, on a narrator card of its own', hub.startPlanFor('alpha').ok && hub.startPlanFor('alpha').number === 1 && hub.startPlanFor('alpha').newCard === true);
    const again = await hub.makeCampaignWorld('cA');
    check('made again, the new one takes a free name; the world the campaign had is in no campaign, and is still there', again.ok && again.worldId === 'alpha-2' && again.was === 'alpha' && hub.worldOfCampaign('cA') === 'alpha-2' && hub.campaignOfWorld('alpha') === null && packsNow().includes('alpha') && worldOf('alpha').campaign === '', JSON.stringify(again));
    check('a campaign that is not there, a world that is not the player\'s: refused, nothing changed', (await hub.makeCampaignWorld('nobody')).reason === 'no-campaign' && (await hub.attachWorld('nobody', 'alpha')).reason === 'no-campaign' && (await hub.attachWorld('cA', 'nowhere')).reason === 'no-world' && (await hub.attachWorld('cA', 'blank')).reason === 'no-world' && hub.worldOfCampaign('cA') === 'alpha-2');

    // A world holds many campaigns (D240): putting one in a world takes nothing from another.
    const took = await hub.attachWorld('cB', 'alpha-2');
    check('a second campaign put in a world takes nothing from the first: both sit in it', took.ok && took.from === '' && took.was === '' && hub.worldOfCampaign('cB') === 'alpha-2' && hub.worldOfCampaign('cA') === 'alpha-2' && same(hub.worldCampaigns('alpha-2').map(c => c.id), ['cA', 'cB']) && same(worldOf('alpha-2').campaigns.map(c => c.id), ['cA', 'cB']), JSON.stringify(took));
    const back = await hub.attachWorld('cA', 'alpha');
    check('a campaign with no stories yet can be moved to another world: the other campaign stays where it is', back.ok && back.from === '' && back.was === 'alpha-2' && hub.worldOfCampaign('cA') === 'alpha' && hub.worldOfCampaign('cB') === 'alpha-2' && same(hub.worldCampaigns('alpha-2').map(c => c.id), ['cB']));
    const same1 = await hub.attachWorld('cA', 'alpha');
    check('put in the world it is in: nothing moves', same1.ok && same1.was === '' && same1.from === '' && hub.worldOfCampaign('cA') === 'alpha');

    // A story in no campaign joins the campaign put in its world, with its continuity book; leaving moves no book.
    extensionSettings.hub.worlds.alpha = { ...extensionSettings.hub.worlds.alpha, continuity: { people: [], threads: [], seq: 0, book: { name: 'Alpha - Scenes Continuity', people: {}, threads: null } } };
    lb.campaigns.cA.books = ['Alpha lore'];
    filed.length = 0;
    unfiled.length = 0;
    const gone = await hub.attachWorld('cA', '');
    check('a campaign with no stories taken out of its world: the world keeps everything, and no book is taken out', gone.ok && gone.was === 'alpha' && hub.worldOfCampaign('cA') === '' && hub.worldEntry('alpha').continuity.book.name === 'Alpha - Scenes Continuity' && same(unfiled, []) && same(lb.campaigns.cA.books, ['Alpha lore']), JSON.stringify([gone, unfiled, lb.campaigns.cA.books]));
    const rejoined = await hub.attachWorld('cC', 'alpha');
    check('a campaign put in a world whose stories are in none: nothing played there yet, so no story joins and no book is filed', rejoined.ok && same(filed, []) && hub.worldOfCampaign('cC') === 'alpha', JSON.stringify(filed));
    await hub.attachWorld('cC', '');
    await hub.attachWorld('cA', 'alpha');
    check('(Alpha sits in its world again; Gamma in none)', hub.worldOfCampaign('cA') === 'alpha' && hub.worldOfCampaign('cC') === '');

    // A new chat's world (D216): the blank one, whatever campaign is on; a chat is put into a world by hand.
    lw.__setNewChatWorld(null);
    await onTeller('Wanderer - of alpha');
    check('with a campaign on that has a world, a new chat still begins in the blank world: no world is given to a chat that did not ask for it', lw.getWorldState().pack === 'blank', JSON.stringify(lw.getWorldState().pack));
    check('moved by hand, it is the campaign\'s world', (await lw.moveChatToWorld('alpha')).ok && lw.getWorldState().pack === 'alpha');
    lb.activeCampaignId = 'cC';
    extensionSettings.liveWorld.pack = 'alpha-2';
    await onTeller('Wanderer - of gamma');
    check('nor does the setting that once chose a world for new chats: it is not read any more', lw.getWorldState().pack === 'blank', JSON.stringify(lw.getWorldState().pack));
    extensionSettings.liveWorld.pack = 'blank';
    lb.activeCampaignId = 'cB';
    await openFile('Wanderer - of alpha');
    check('a chat that has its world keeps it, whatever campaign is on', lw.getWorldState().pack === 'alpha');

    // Play as scenes: the campaign decides the world.
    const theirs = hub.scenesPlan();
    check('a chat of a world the campaign does not sit in is not played into it: it names the campaign\'s own world', theirs.ok === false && theirs.reason === 'other-world' && same(theirs.other, { id: 'alpha-2', name: 'Alpha' }) && theirs.world.id === 'alpha' && theirs.campaign.id === 'cB', JSON.stringify(theirs));
    lb.activeCampaignId = 'cA';
    const own = hub.scenesPlan();
    check('with its own campaign on it is: the campaign\'s world, nothing made', own.ok && own.world.id === 'alpha' && own.world.made === false && own.campaign.id === 'cA' && own.replaces === false, JSON.stringify(own));
    await hub.attachWorld('cA', 'alpha-2');
    const wrong = hub.scenesPlan();
    check('a chat whose world is in no campaign, while the campaign has another: refused, and the campaign\'s world is named', wrong.ok === false && wrong.reason === 'other-world' && wrong.world.id === 'alpha' && same(wrong.other, { id: 'alpha-2', name: 'Alpha' }), JSON.stringify(wrong));
    lb.activeCampaignId = 'cC';
    const joins = hub.scenesPlan();
    check('while the campaign has no world: the chat\'s own world becomes the campaign\'s', joins.ok && joins.world.id === 'alpha' && joins.world.made === false && joins.campaign.id === 'cC', JSON.stringify(joins));
    const taken = await hub.commitAdopt({ recap: 'The story so far.' });
    check('played as scenes, the story is the campaign\'s and the campaign sits in the world', taken.ok && taken.worldId === 'alpha' && hub.worldOfCampaign('cC') === 'alpha' && same(hub.campaignOfWorld('alpha'), { id: 'cC', name: 'Gamma' }) && same(hub.campaignStories('cC'), ['alpha']), JSON.stringify([taken.ok, taken.reason, hub.worldOfCampaign('cC')]));
    // A story filed under the wrong campaign is moved to another of its world, with its continuity book (D238).
    extensionSettings.hub.worlds.alpha = { ...extensionSettings.hub.worlds.alpha, continuity: { ...(extensionSettings.hub.worlds.alpha.continuity || { people: [], threads: [], seq: 0 }), book: { name: 'Alpha - Scenes Continuity', people: {}, threads: null } } };
    lb.campaigns.cC.books = ['Alpha - Scenes Continuity'];
    filed.length = 0;
    unfiled.length = 0;
    const toB = await hub.setStoryCampaign('alpha', 'cB');
    check('a story cannot be moved to a campaign that sits in another world', toB.reason === 'other-world' && hub.campaignOfWorld('alpha').id === 'cC', JSON.stringify(toB));
    lb.campaigns.cF = { id: 'cF', name: 'Phi', books: [] };
    const toF = await hub.setStoryCampaign('alpha', 'cF');
    check('moved to a campaign in no world: the story is its, the campaign sits in the story\'s world, and the book goes with it', toF.ok && toF.was === 'cC' && hub.campaignOfWorld('alpha').id === 'cF' && hub.worldOfCampaign('cF') === 'alpha' && hub.worldOfCampaign('cC') === 'alpha' && same(unfiled, [['cC', 'Alpha - Scenes Continuity']]) && same(filed, [['cF', 'Alpha - Scenes Continuity']]), JSON.stringify([toF, unfiled, filed]));
    check('a story that is not one is not moved', (await hub.setStoryCampaign('nowhere', 'cC')).reason === 'no-story' && (await hub.setStoryCampaign('alpha', 'nobody')).reason === 'no-campaign');
    await hub.setStoryCampaign('alpha', 'cC');
    delete lb.campaigns.cF;
    delete extensionSettings.hub.campaigns.cF;
    const stuck = await hub.attachWorld('cC', '');
    const moved = await hub.attachWorld('cC', 'alpha-2');
    check('a campaign with a story in its world is never moved out of it: refused, nothing changes', stuck.reason === 'has-stories' && moved.reason === 'has-stories' && hub.worldOfCampaign('cC') === 'alpha' && hub.campaignOfWorld('alpha').id === 'cC', JSON.stringify([stuck, moved]));
    // Another campaign, with no world yet, for what follows.
    lb.campaigns.cE = { id: 'cE', name: 'Epsilon', books: [] };
    lb.campaignOrder.push('cE');
    lb.activeCampaignId = 'cE';
    // (The card of the chat just taken narrates that world now: one card, one world. Another card's chat.)
    ctxTarget.characters.push({ name: 'Drifter', avatar: 'Drifter.png', chat: 'Drifter - plain' });
    ctxTarget.characterId = at('Drifter.png');
    ctxTarget.name2 = 'Drifter';
    files.set('Drifter - a blank one', { header: { chat_metadata: {} }, messages: [], avatar: 'Drifter.png', chName: 'Drifter' });
    await openPlain('Drifter - a blank one');
    const fresh = hub.scenesPlan();
    check('a chat with no world of the player\'s, in a campaign with none: a new world named after the campaign, under a free name', fresh.ok && fresh.world.made === true && fresh.world.name === 'Epsilon' && fresh.world.id === 'epsilon' && fresh.campaign.id === 'cE', JSON.stringify(fresh));
    // A chat on a card that narrates another world (D214): with a card for every scene it is taken all the same.
    ctxTarget.characterId = at('Teller.png');
    ctxTarget.name2 = 'Teller';
    files.set('Teller - on another world\'s card', { header: { chat_metadata: {} }, messages: [], avatar: 'Teller.png', chName: 'Teller' });
    await openPlain('Teller - on another world\'s card');
    const onBound = hub.scenesPlan();
    check('a chat on a card that narrates another world: with a narrator card for every scene the world needs none of its own, and the chat is taken', hub.worldEntry('cardland').card === 'Teller.png' && onBound.ok && onBound.sceneCards === true && onBound.card.avatar === '' && onBound.card.name === 'Narrator' && onBound.world.made === true, JSON.stringify(onBound));
    extensionSettings.hub.sceneCards = false;
    const refusedBound = hub.scenesPlan();
    check('with scenes on the world\'s one card it is refused, as before: the scenes would be chats on a card that is another world\'s', refusedBound.ok === false && refusedBound.reason === 'bound-elsewhere' && refusedBound.boundTo === 'cardland');
    extensionSettings.hub.sceneCards = true;
    const takenBound = await hub.commitAdopt({ recap: 'So far.' });
    const gw = takenBound.ok ? hub.worldEntry(takenBound.worldId) : null;
    check('taken: the new world has no narrator card of its own, the card stays the other world\'s, and the chat is kept as scene 0 on its own card', takenBound.ok && takenBound.sceneCards === true && gw.card === '' && hub.worldEntry('cardland').card === 'Teller.png' && gw.scenes[0].id === 's0' && gw.scenes[0].card === 'Teller.png' && hub.startPlanFor(takenBound.worldId).ok && hub.startPlanFor(takenBound.worldId).newCard === true, JSON.stringify([takenBound.ok, takenBound.reason, gw && gw.card, gw && gw.scenes[0]]));
    await hub.attachWorld('cA', 'alpha');
    await hub.attachWorld('cB', 'alpha-2');
    lb.activeCampaignId = 'cA';
    await onTeller('Wanderer - of alpha again');
    await lw.moveChatToWorld('alpha');
    const into = hub.scenesPlan();
    check('another chat in a campaign whose world has a story begins a story of its own there: the story there is is not replaced, and nothing is asked', into.ok && into.world.id === 'alpha' && into.story.id === 'alpha~2' && into.story.made === true && into.story.others === 1 && into.replaces === false, JSON.stringify(into));

    // The scene the D menu leads back to.
    const sa = await start('alpha');
    const fileA = sa.file;
    await onTeller('Wanderer - away');
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 1","time":"morning"},"openers":[{"title":"The quay","text":"The quay is wet.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}');    // (the sandbox keeps chats by name alone)
    await new Promise(r => setTimeout(r, 5));    // "started last" is told by the clock: the two must not start in one millisecond
    const sb = await start('alpha-2');
    await onTeller('Wanderer - away two');
    check('(a scene is being played in each of two worlds, and neither is in front)', sa.ok && sb.ok && hub.currentScene() === null, JSON.stringify([sa.ok, sa.reason, sb.ok, sb.reason]));
    lb.activeCampaignId = 'cA';
    check('with a campaign on, the scene to go back to is its world\'s', hub.sceneAway().worldId === 'alpha' && hub.sceneMenu().worldId === 'alpha');
    lb.activeCampaignId = 'cB';
    check('with the other campaign on, the other world\'s', hub.sceneAway().worldId === 'alpha-2' && hub.sceneMenu().worldId === 'alpha-2');
    lb.activeCampaignId = 'cE';
    check('a campaign whose world has no scene being played has none to go back to: another world\'s scene is not its own', hub.sceneAway() === null && hub.sceneMenu() === null);
    lb.activeCampaignId = null;
    check('with no campaign on, the scene started last, as before', hub.sceneAway().worldId === 'alpha-2');
    await openFile(fileA);
    lb.activeCampaignId = 'cB';
    check('the scene in front is the menu\'s, whatever campaign is on', hub.currentScene().worldId === 'alpha' && hub.sceneMenu().away !== true && hub.sceneAway() === null, JSON.stringify([fileA, hub.currentScene() && hub.currentScene().worldId, hub.sceneMenu(), hub.sceneAway()]));

    // The Lore Library switched to and added to from the Atlas.
    const switched = [];
    hub.__setCampaignApi({
        switchTo: async (id) => { switched.push(id); const changed = lb.activeCampaignId !== (id || null); lb.activeCampaignId = id || null; return changed; },
        create: async (name) => { const id = `c_${name.toLowerCase()}`; lb.campaigns[id] = { id, name, books: [] }; lb.campaignOrder.push(id); return id; },
    });
    const sw = await hub.switchCampaign('cA');
    check('a campaign switched to, as the Lore Library switches', sw.ok && sw.changed === true && same(switched, ['cA']) && hub.campaignNow().id === 'cA');
    check('one that is not there is not', (await hub.switchCampaign('nobody')).reason === 'no-campaign' && hub.campaignNow().id === 'cA');
    extensionSettings.liveWorld.customPacks.loose = JSON.stringify({ ...example, id: 'loose', name: 'Looseland' });
    const mk = await hub.makeCampaign('  Delta  ', { worldId: 'loose' });
    check('a campaign made with a world: made in the Lore Library, the world attached, and switched to', mk.ok && mk.id === 'c_delta' && mk.name === 'Delta' && hub.campaignNow().id === 'c_delta' && hub.worldOfCampaign('c_delta') === 'loose' && same(hub.campaignOfWorld('loose'), { id: 'c_delta', name: 'Delta' }), JSON.stringify(mk));
    check('one with no name, or the name of one there is, is not made', (await hub.makeCampaign('   ')).reason === 'no-name' && (await hub.makeCampaign('alpha')).reason === 'taken' && Object.keys(lb.campaigns).length === 5);
    const lines = await hub.hubStatusLines();
    check('the status lines say which campaign each story is in', lines.find(l => l.id === 'alpha').line.includes('(Gamma): ') && lines.find(l => l.id === 'loose').line.startsWith('Looseland (Delta): ') && lines.find(l => l.id === 'cardland').line.startsWith('Cardland (in no campaign): '), JSON.stringify(lines.map(l => l.line.slice(0, 40))));
    // The Lore Library switched off: no campaign decides anything.
    lb.enabled = false;
    check('with the Lore Library off no campaign decides the world: none is on, and the scene to go back to is the one started last, as before', hub.campaignsDecide() === false && hub.campaignNow() === null && (await (async () => { await openPlain('Wanderer - library off'); return hub.sceneAway(); })()).worldId === 'alpha-2' && lw.getWorldState().pack === (extensionSettings.liveWorld.pack || 'blank'), JSON.stringify([hub.campaignsDecide(), hub.campaignNow(), lw.getWorldState().pack]));
    lb.enabled = true;
    check('switched on again, they do', hub.campaignsDecide() === true && hub.campaignNow().id === 'c_delta');
    // A campaign deleted in the Lore Library: its world is in no campaign.
    delete lb.campaigns.c_delta;
    lb.campaignOrder = lb.campaignOrder.filter(x => x !== 'c_delta');
    lb.activeCampaignId = 'cA';
    check('a campaign deleted in the Lore Library leaves its world in no campaign, with its scenes', hub.campaignOfWorld('loose') === null && worldOf('loose').campaign === '' && packsNow().includes('loose'));

    // Adding a chat to the Atlas (D239): a chat in no world is asked to be added; each way in does only what it says.
    hub.__setActiveBooks(() => ['Alpha lore', 'Shared lore']);
    lw.__setNewChatWorld(null);
    await onTeller('Wanderer - to be added');
    check('a chat in no world of the player\'s needs adding; a scene or a chat in a world does not', hub.chatNeedsJoin() === true && lw.getWorldState().pack === 'blank');
    const worldsBefore = JSON.stringify(hub.joinWorlds().map(w => [w.id, w.campaigns.map(c => c.id)]));
    const camps = Object.keys(lb.campaigns).length;
    const joinedNew = await hub.joinChat({ world: { id: 'alpha' }, campaign: { name: 'Omega', emblem: 'dragon', colour: '#4fb286', desc: 'A new road.', books: true } });
    const omega = joinedNew.ok ? lb.campaigns[joinedNew.campaignId] : null;
    check('existing world, new campaign: made with its emblem, colour, description and the lorebooks on now, put in the world and switched to; the chat moves into the world', joinedNew.ok && !!omega && omega.name === 'Omega' && omega.icon === 'fa-dragon' && omega.color === '#4fb286' && omega.description === 'A new road.' && same(omega.books, ['Alpha lore', 'Shared lore']) && hub.worldOfCampaign(joinedNew.campaignId) === 'alpha' && hub.campaignNow().id === joinedNew.campaignId && lw.getWorldState().pack === 'alpha' && Object.keys(lb.campaigns).length === camps + 1, JSON.stringify([joinedNew, omega]));
    check('every campaign already in the world stays in it', hub.worldCampaigns('alpha').map(c => c.id).includes('cA') && hub.worldCampaigns('alpha').map(c => c.id).includes('cC') && hub.worldCampaigns('alpha').map(c => c.id).includes(joinedNew.campaignId), JSON.stringify([worldsBefore, hub.worldCampaigns('alpha')]));
    check('once added it needs no adding, and asking again is refused', hub.chatNeedsJoin() === false && (await hub.joinChat({ world: { id: 'alpha' }, campaign: { id: 'cA' } })).reason === 'not-needed');
    await onTeller('Wanderer - fresh one');
    const joinedFresh = await hub.joinChat({ world: { fresh: { name: 'Brightmoor', description: 'Moors.', icon: 'tree', cast: ['Kiyoha', 'Kiyoha', ''] } }, campaign: { name: 'Lantern', emblem: 'moon', books: false } });
    const bm = joinedFresh.ok ? JSON.parse(extensionSettings.liveWorld.customPacks[joinedFresh.worldId]) : null;
    check('start fresh: a new world with its description, icon and Workshop characters as its cast, then the new campaign in it', joinedFresh.ok && bm.name === 'Brightmoor' && bm.description === 'Moors.' && same(bm.cast.map(m => m.name), ['Kiyoha']) && extensionSettings.hub.icons[joinedFresh.worldId] === 'tree' && hub.worldOfCampaign(joinedFresh.campaignId) === joinedFresh.worldId && same(lb.campaigns[joinedFresh.campaignId].books, []) && lw.getWorldState().pack === joinedFresh.worldId, JSON.stringify([joinedFresh, bm && bm.cast]));
    check('a world of a name there is already is not made twice', (await hub.makeWorld({ name: 'brightmoor' })).reason === 'taken' && (await hub.makeWorld({ name: '  ' })).reason === 'no-name');
    await onTeller('Wanderer - another way');
    const joinedAlt = await hub.joinChat({ world: { id: 'alpha' }, campaign: { id: 'cC' }, story: 'The other road' });
    check('alternate story: the chat joins the campaign that is going, in its world, and the story\'s name waits in the chat', joinedAlt.ok && joinedAlt.campaignId === 'cC' && hub.campaignNow().id === 'cC' && lw.getWorldState().pack === 'alpha', JSON.stringify(joinedAlt));
    const altPlan = hub.scenesPlan();
    const altTaken = altPlan.ok ? await hub.commitAdopt({ recap: 'Another way it went.' }) : altPlan;
    check('read as a story, it is a new story of that campaign, under the name it was given, beside the OG', altTaken.ok && altTaken.worldId !== 'alpha' && hub.worldEntry(altTaken.worldId).name === 'The other road' && hub.campaignOfWorld(altTaken.worldId).id === 'cC' && hub.campaignStories('cC')[0] === 'alpha' && hub.campaignStoryNames('cC').includes('The other road'), JSON.stringify([altPlan.reason, altTaken.ok, altTaken.reason, altTaken.worldId]));
    await onTeller('Wanderer - wrong way');
    check('a campaign of another world is refused for an alternate story', (await hub.joinChat({ world: { id: 'alpha-2' }, campaign: { id: 'cC' } })).reason === 'other-world' && lw.getWorldState().pack === 'blank');
    hub.__setActiveBooks(null);


    // A world's lorebooks (D242): the world keeps a list, and each campaign in it takes up the ones it uses.
    {
        const before = JSON.stringify(lb.campaigns.cA.books);
        check('a world starts with no lorebooks of its own', same(hub.worldBooks('alpha'), []) && same(hub.campaignBookPicks('cA').books, []));
        const set = hub.setWorldBooks('alpha~2', ['ELD - Nero', ' ELD - Mara ', 'ELD - Nero', '', 7]);
        check('the list is the world\'s, whichever of its stories it is set from: names, trimmed, each once', set.ok && same(hub.worldBooks('alpha'), ['ELD - Nero', 'ELD - Mara', '7']) && same(hub.joinWorlds().find(w => w.id === 'alpha').books, ['ELD - Nero', 'ELD - Mara', '7']));
        check('listing them switches nothing on and changes no campaign\'s books', JSON.stringify(lb.campaigns.cA.books) === before && hub.campaignBookPicks('cA').books.every(b => b.on === false) && hub.campaignBookPicks('cA').world === 'alpha');
        const took = await hub.setCampaignBook('cA', 'ELD - Nero', true);
        check('a campaign in the world takes one up: it is filed with the campaign, and only that campaign', took.ok && lb.campaigns.cA.books.includes('ELD - Nero') && !lb.campaigns.cC.books.includes('ELD - Nero') && same(hub.campaignBookPicks('cA').books.map(b => [b.name, b.on]), [['ELD - Nero', true], ['ELD - Mara', false], ['7', false]]) && hub.campaignBookPicks('cC').books.every(b => !b.on));
        check('a book the world does not list, or a campaign that is not there, is refused', (await hub.setCampaignBook('cA', 'Somebody else\'s', true)).reason === 'no-book' && (await hub.setCampaignBook('nobody', 'ELD - Nero', true)).reason === 'no-campaign' && (await hub.setCampaignBook('cB', 'ELD - Nero', true)).reason === 'no-book');
        const put = await hub.setCampaignBook('cA', 'ELD - Nero', false);
        check('and puts it down again: out of the campaign\'s books, still on the world\'s list', put.ok && !lb.campaigns.cA.books.includes('ELD - Nero') && hub.worldBooks('alpha').includes('ELD - Nero'));
        hub.addWorldBooks('alpha', ['ELD - Mara', 'ELD - Tobin']);
        check('more are added after the ones there, none twice', same(hub.worldBooks('alpha'), ['ELD - Nero', 'ELD - Mara', '7', 'ELD - Tobin']));
        lw.__setNewChatWorld(null);
        await onTeller('Wanderer - with the world\'s books');
        hub.__setActiveBooks(() => []);
        const j = await hub.joinChat({ world: { id: 'alpha' }, campaign: { name: 'Sigma', books: false, picks: ['ELD - Tobin', 'Not the world\'s'] } });
        check('a campaign made in the world from the walk-through starts with the ones ticked, and only ones the world lists', j.ok && same(lb.campaigns[j.campaignId].books.filter(n => /^ELD|^Not/.test(n)), ['ELD - Tobin']), JSON.stringify(j.ok ? lb.campaigns[j.campaignId].books : j));
        hub.setWorldBooks('alpha', []);
        check('emptied, the world has no list, and the campaign keeps what it took', same(hub.worldBooks('alpha'), []) && lb.campaigns[j.campaignId].books.includes('ELD - Tobin'));
    }

    // A chat that already carries one of the player's worlds, while the campaign that is on sits in no world yet (D244):
    // the same question is asked, and the campaign is put in the world picked, beside the ones there.
    {
        lb.campaigns.c_held = { id: 'c_held', name: 'Held', books: ['Held lore'] };
        lb.campaignOrder = [...lb.campaignOrder, 'c_held'];
        lw.__setNewChatWorld(() => 'alpha');
        await openPlain('Wanderer - carries alpha');
        lb.activeCampaignId = 'cA';
        const quiet = hub.chatNeedsJoin();
        lb.activeCampaignId = 'c_held';
        const inAlpha = hub.worldCampaigns('alpha').map(c => c.id);
        const stories = JSON.stringify(Object.entries(extensionSettings.hub.worlds).map(([k, w]) => [k, w.campaign]));
        check('a chat that carries a world, with the campaign that is on in no world yet, is asked to be added; with a campaign that has its world it is not', lw.getWorldState().pack === 'alpha' && !hub.storyInFront() && quiet === false && hub.chatNeedsJoin() === true && same(hub.campaignAwaitingWorld(), { id: 'c_held', name: 'Held' }), JSON.stringify([lw.getWorldState().pack, hub.storyInFront(), quiet, hub.chatNeedsJoin(), hub.campaignAwaitingWorld()]));
        const j = await hub.joinChat({ world: { id: 'alpha' }, campaign: { id: 'c_held' } });
        check('the campaign that is on is put in the world picked: no campaign leaves it, no story changes campaign, its lorebooks are its own still', j.ok && j.campaignId === 'c_held' && hub.worldOfCampaign('c_held') === 'alpha' && inAlpha.every(id => hub.worldCampaigns('alpha').map(c => c.id).includes(id)) && JSON.stringify(Object.entries(extensionSettings.hub.worlds).map(([k, w]) => [k, w.campaign])) === stories && same(lb.campaigns.c_held.books, ['Held lore']) && hub.campaignNow().id === 'c_held', JSON.stringify([j, hub.worldCampaigns('alpha')]));
        const p = hub.scenesPlan();
        check('once it is in a world the chat needs no adding, and reading it would begin a story of that campaign', hub.chatNeedsJoin() === false && hub.campaignAwaitingWorld() === null && p.ok && p.campaign && p.campaign.id === 'c_held', JSON.stringify({ ok: p.ok, reason: p.reason, campaign: p.campaign }));
    }

    // Tidy.
    lw.__setNewChatWorld(() => (extensionSettings.liveWorld && extensionSettings.liveWorld.pack) || '');
    hub.__setCampaignApi(null);
    for (const w of ['alpha', 'alpha-2']) for (const sc of (hub.worldEntry(w) || { scenes: [] }).scenes.filter(x => x.status === 'open')) hub.setSceneAside(w, sc.id);
    delete shelfApi.unfile;
    extensionSettings.lorebook = lbWas;
    extensionSettings.liveWorld.pack = packWas;
    extensionSettings.hub.sceneCards = cardsWas;
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§32 a chat that carries the wrong world is moved to the campaign\'s; the extension\'s data is kept the chat in front\'s (D215)');
{
    const guard = await import(`${DES}/src/core/chatGuard.js`);
    const packWas = extensionSettings.liveWorld.pack;
    const at = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    extensionSettings.liveWorld.customPacks.oldland = JSON.stringify({ ...example, id: 'oldland', name: 'Oldland' });
    extensionSettings.liveWorld.customPacks.newland = JSON.stringify({ id: 'newland', name: 'Newland', version: 1, description: 'Another world.', places: [{ id: 'kabuki', label: 'Kabuki', kind: 'district' }], clocks: [], cast: [], blurb: 'Neon and rain.' });
    ctxTarget.characterId = at('Wanderer.png');
    ctxTarget.name2 = 'Wanderer';
    const here = (where) => { const box = JSON.stringify({ date: { value: 'Saturday' }, time: { start: 'noon', end: 'noon' }, location: { value: where }, weather: { emoji: '☁', forecast: 'grey' } }); state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box }); state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box }); };

    // A chat begun while another world was the world for new chats.
    extensionSettings.liveWorld.pack = 'oldland';
    files.set('Wanderer - begun in the wrong world', { header: { chat_metadata: {} }, messages: [], avatar: 'Wanderer.png', chName: 'Wanderer' });
    await openPlain('Wanderer - begun in the wrong world');
    chat.push(user('I step off the train.'));
    chat.push(ai('Kabuki is loud tonight.'));
    here('Kabuki');
    lw.recordCurrentScene();
    const before = lw.getWorldState();
    check('(the chat carries the world it was begun in: its clocks, its people\'s places)', before.pack === 'oldland' && Object.keys(before.clocks).length > 0 && Object.keys(before.where).length > 0 && lw.movedFrom() === null);
    const moved = await lw.moveChatToWorld('newland');
    const after = lw.getWorldState();
    check('moved to another world of the player\'s: the chat is that world, seeded anew from it, and nothing of the other is carried', moved.ok && moved.fresh === true && moved.from === 'oldland' && moved.fromName === 'Oldland' && after.pack === 'newland' && Object.keys(after.clocks).length === 0 && Object.keys(after.where).length === 0 && after.sinceLast === 0 && meta.dooms_world.pack === 'newland' && lw.getActivePack().name === 'Newland', JSON.stringify([moved, after.pack, after.clocks, after.where]));
    check('where the chat stands now is recorded in the world it was moved to, from its last reply', after.visited.length === 1 && /kabuki/i.test(JSON.stringify(after.visited[0])), JSON.stringify(after.visited));
    check('the world it had is kept beside it once, and named', same(lw.movedFrom() && { pack: lw.movedFrom().pack, name: lw.movedFrom().name }, { pack: 'oldland', name: 'Oldland' }));
    check('a world it is in already, a world that is not there: refused, nothing changed', (await lw.moveChatToWorld('newland')).ok === false && (await lw.moveChatToWorld('nowhere-at-all')).ok === false && (await lw.moveChatToWorld('')).ok === false && lw.getWorldState().pack === 'newland');
    const back = await lw.putChatWorldBack();
    const again = lw.getWorldState();
    check('Put it back: the chat is the world it was in, as it was', back.ok && back.name === 'Oldland' && again.pack === 'oldland' && same(again.clocks, before.clocks) && same(again.where, before.where) && same(again.visited, before.visited) && lw.movedFrom() === null && (await lw.putChatWorldBack()).ok === false, JSON.stringify([back, again.pack]));

    // From the blank world: what play has built is kept.
    extensionSettings.liveWorld.pack = 'blank';
    files.set('Wanderer - in no world', { header: { chat_metadata: {} }, messages: [], avatar: 'Wanderer.png', chName: 'Wanderer' });
    await openPlain('Wanderer - in no world');
    chat.push(user('I walk.'));
    chat.push(ai('The market at Kabuki.'));
    here('Kabuki');
    lw.recordCurrentScene();
    const grown = lw.getWorldState();
    const carried = await lw.moveChatToWorld('newland');
    const kept = lw.getWorldState();
    check('from the blank world the chat is carried over: the places it has been to are kept, and the world\'s own places take them in', grown.pack === 'blank' && grown.visited.length === 1 && carried.ok && carried.fresh === false && kept.pack === 'newland' && kept.visited.length === 1 && kept.visited[0].id === 'kabuki' && same(kept.visited[0].visits, grown.visited[0].visits), JSON.stringify([carried, kept.visited]));
    extensionSettings.liveWorld.enabled = false;
    check('with Live World off there is no world to move', (await lw.moveChatToWorld('oldland')).ok === false);
    extensionSettings.liveWorld.enabled = true;
    await loaders();

    // The extension's data is the chat in front's.
    const ran = [];
    guard.setChatLoaders([() => { ran.push('first'); }, async () => { await wait(8); ran.push('second'); }, () => { throw new Error('one of them fails'); }, () => { ran.push('last'); }]);
    guard.chatLoaded();
    check('the chat its handlers last ran for is the chat in front: nothing to do', guard.chatStateIsStale() === false && guard.guardChatState() === undefined && (await guard.ensureChatState({ wait: 0 })).reloaded === false && ran.length === 0);
    const wasChat = ctxTarget.chatId;
    ctxTarget.chatId = 'Wanderer - opened and never announced';
    check('another chat in front, and SillyTavern never reached the handlers: the data is another chat\'s', guard.chatStateIsStale() === true);
    const warn = console.warn;
    console.warn = () => {};
    const [one, two] = await Promise.all([guard.ensureChatState({ wait: 0 }), guard.ensureChatState({ wait: 0 })]);
    console.warn = warn;
    check('the handlers are run then, in their order, each waited for, one that fails not stopping the rest; asked twice at once, they run once', one.reloaded === true && two === one && same(ran, ['first', 'second', 'last']) && guard.chatStateIsStale() === false && /opened and never announced/.test(one.now), JSON.stringify([one, ran]));
    ran.length = 0;
    ctxTarget.chatId = 'Wanderer - about to be announced';
    setTimeout(() => guard.chatLoaded(), 30);    // SillyTavern announcing the chat itself, a moment after it swapped it in
    const waited = await guard.ensureChatState({ wait: 400 });
    check('SillyTavern is given a moment to announce the chat itself: when it does, nothing is run twice', waited.reloaded === false && ran.length === 0 && guard.chatStateIsStale() === false);
    const cardWas = ctxTarget.characterId;
    ctxTarget.characterId = at('Teller.png');
    check('a chat of the same name under another card is another chat', guard.chatStateIsStale() === true);
    ctxTarget.characterId = undefined;
    check('for the moment SillyTavern is reading its cards again the card is not known: the chat\'s name alone decides', guard.chatStateIsStale() === false);
    ctxTarget.characterId = cardWas;
    ctxTarget.chatId = undefined;
    check('with no chat open there is nothing to load', guard.chatStateIsStale() === false && (await guard.ensureChatState({ wait: 0 })).reloaded === false);
    ctxTarget.chatId = wasChat;
    guard.setChatLoaders([]);
    check('(with no handlers given, as in every other part of this file, the guard does nothing)', guard.chatStateIsStale() === false);
    extensionSettings.liveWorld.pack = packWas;
}

console.log('\n§33 a world\'s stories: scenes belong to one chat\'s story, the world is shared, and nothing of one story reaches another (D216)');
{
    const W = 'storyland';
    const W2 = 'storyland~2';
    const cardsWas = extensionSettings.hub.sceneCards;
    const lbWas = extensionSettings.lorebook;
    const packWas = extensionSettings.liveWorld.pack;
    extensionSettings.lorebook = { enabled: true, campaigns: {}, campaignOrder: [], activeCampaignId: null };
    extensionSettings.hub.sceneCards = true;
    extensionSettings.hub.styleLaw = false;
    extensionSettings.liveWorld.customPacks[W] = JSON.stringify({ ...example, id: W, name: 'Storyland' });
    extensionSettings.liveWorld.pack = W;    // (the flows' own way to open a chat in a world: see the top of this file)
    hub.__setBookApi(shelfApi);
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 9","time":"morning"},"openers":[{"title":"The docks","text":"The docks are wet.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}');
    hub.__setGapTransport(async () => '{"elapsed":"a day","now":{"date":"Day 9","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}');
    hub.__setRecapTransport(async () => '{"recap":"What happened.","people":[],"threads":{"closed":[],"opened":[]}}');
    const at = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    const ledger = (name, text) => ({ v: 1, entries: [{ id: 'c1', kind: 'person', name, text, msgId: '', gameDate: 'Day 1', at: 5, pinned: false, by: 'ai' }], counted: [], sinceLast: 0, last: null, lastError: null, retryNext: false, seq: 1 });
    const begin = async (avatar, name, file, fact) => {
        ctxTarget.characterId = at(avatar);
        ctxTarget.name2 = name;
        files.set(file, { header: { chat_metadata: {} }, messages: [], avatar, chName: name });
        await openPlain(file);
        chat.push(user(`I am ${name}'s player.`));
        chat.push({ is_user: false, name, mes: `${name} tells the tale.`, extra: {} });
        meta.dooms_canon = ledger(fact[0], fact[1]);
        await persistence.saveChatData({ immediate: true });
        await loaders();
    };
    const names = (entry) => ((entry.memory.stores.dooms_canon || {}).entries || []).map(x => x.name);

    // The first chat begins the world's first story.
    await begin('Wanderer.png', 'Wanderer', 'Wanderer - the first story', ['Jackie Welles', 'A fixer who owes the party a favour.']);
    const p1 = hub.scenesPlan();
    check('a chat of a world nothing has been played in begins its first story, kept under the world\'s own id', p1.ok && p1.world.id === W && p1.story.id === W && p1.story.made === true && p1.story.others === 0 && p1.replaces === false, JSON.stringify(p1));
    const d1 = await hub.commitAdopt({ recap: 'The first story so far.' });
    check('taken: the story\'s memory is that chat as it stands, its ledger with it', d1.ok && d1.worldId === W && same(names(hub.worldEntry(W)), ['Jackie Welles']), JSON.stringify([d1.ok, d1.reason]));
    const firstWas = JSON.stringify(hub.worldEntry(W));

    // A second chat, in the same world, on another card.
    await begin('Drifter.png', 'Drifter', 'Drifter - the second story', ['Evelyn Parker', 'A doll at Clouds with a plan.']);
    check('(the second chat is in the same world)', lw.getWorldState().pack === W && hub.storyInFront() === '');
    const p2 = hub.scenesPlan();
    check('a second chat of the same world begins a story of its own: the first is not replaced, and nothing is asked', p2.ok && p2.world.id === W && p2.world.made === false && p2.story.id === W2 && p2.story.made === true && p2.story.others === 1 && p2.replaces === false && p2.scenes === 0, JSON.stringify(p2));
    check('with no story of its own yet, the chat has no scene to start: it has Play as scenes', hub.sceneStartPlan().reason === 'not-scenes');
    const d2 = await hub.commitAdopt({ recap: 'The second story so far.' });
    check('taken: its memory is its own chat\'s, and the first story is as it was, to the letter', d2.ok && d2.worldId === W2 && d2.packId === W && d2.story.made === true && JSON.stringify(hub.worldEntry(W)) === firstWas && hub.worldEntry(W2).memory.stores.dooms_world.pack === W, JSON.stringify([d2.ok, d2.reason, d2.worldId]));
    check('the ledger is the story\'s own: what one chat established is not in the other\'s', same(names(hub.worldEntry(W2)), ['Evelyn Parker']) && same(names(hub.worldEntry(W)), ['Jackie Welles']));
    const list = hub.worldStories(W);
    check('the world lists its two stories, each named after the card its chat is on', same(list.map(x => [x.id, x.name, x.scenes, x.open]), [[W, 'Wanderer', 0, false], [W2, 'Drifter', 0, false]]) && hub.lastStory(W) === W2 && hub.storyInFront() === W2, JSON.stringify(list));

    // A scene of the second story.
    const startPlan2 = hub.sceneStartPlan();
    check('from the chat it began from, a scene of the second story can be started', startPlan2.ok && startPlan2.worldId === W2 && startPlan2.number === 1, JSON.stringify(startPlan2));
    const pr = await hub.prepareScene({ worldId: W2, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } });
    const c2 = pr.ok ? await hub.commitScene(pr.token, { choice: 0 }) : pr;
    const header = c2.ok ? files.get(c2.file).header.chat_metadata : {};
    check('the scene is the second story\'s: its mark names that story, its world is the shared one, and it is given that story\'s ledger alone', c2.ok && hub.currentScene().worldId === W2 && header.dooms_hub.world === W2 && header.dooms_world.pack === W && same((header.dooms_canon.entries || []).map(x => x.name), ['Evelyn Parker']), JSON.stringify([c2.ok, c2.reason, header.dooms_hub && header.dooms_hub.world, header.dooms_canon && header.dooms_canon.entries]));
    check('the first story has no scene being played, and can start its own', hub.worldEntry(W).scenes.every(x => x.status !== 'open') && hub.startPlanFor(W).ok && hub.startPlanFor(W).number === 1 && hub.startPlanFor(W2).reason === 'scene-open');
    // What the scene establishes stays in its story.
    chat.push(user('I ask about the relic.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'The relic is in Konpeki Plaza.', extra: {} });
    meta.dooms_canon = { ...meta.dooms_canon, entries: [...meta.dooms_canon.entries, { id: 'c2', kind: 'thing', name: 'The relic', text: 'In Konpeki Plaza.', msgId: '', gameDate: 'Day 9', at: 9, pinned: false, by: 'ai' }], seq: 2 };
    await persistence.saveChatData({ immediate: true });
    await loaders();
    const ended = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('ended: what the scene established is in its own story\'s memory, and the first story\'s is untouched', ended.ok && same(names(hub.worldEntry(W2)), ['Evelyn Parker', 'The relic']) && JSON.stringify(hub.worldEntry(W)) === firstWas, JSON.stringify([ended.ok, ended.reason, names(hub.worldEntry(W2))]));
    check('the story played last is the second', hub.lastStory(W) === W2 && hub.worldStories(W)[1].scenes === 1);

    // Back in the first story's chat.
    ctxTarget.characterId = at('Wanderer.png');
    ctxTarget.name2 = 'Wanderer';
    await openFile('Wanderer - the first story');
    const from1 = hub.sceneStartPlan();
    check('from the first story\'s chat, the scene started is the first story\'s, numbered for it', hub.storyInFront() === W && from1.ok && from1.worldId === W && from1.number === 1, JSON.stringify(from1));
    const again = hub.scenesPlan();
    check('the chat a story began from, played as scenes again, is that story taken again: what it remembers would be replaced, and that is asked first', again.ok && again.story.id === W && again.story.made === false && again.replaces === true && (await hub.commitAdopt({ recap: 'x' })).reason === 'has-memory', JSON.stringify(again));
    // A third chat of the world, part of no story.
    files.set('Wanderer - just a chat', { header: { chat_metadata: {} }, messages: [], avatar: 'Wanderer.png', chName: 'Wanderer' });
    await openPlain('Wanderer - just a chat');
    check('a chat of the world that began no story is part of none: it starts no scene of another\'s, and would begin a third', lw.getWorldState().pack === W && hub.storyInFront() === '' && hub.sceneStartPlan().reason === 'not-scenes' && hub.scenesPlan().story.id === 'storyland~3' && hub.scenesPlan().story.others === 2);

    // The campaign is the world's; the scene the D menu leads back to is any story's of it.
    extensionSettings.lorebook = { enabled: true, campaigns: { cs: { id: 'cs', name: 'Storyland' } }, campaignOrder: ['cs'], activeCampaignId: 'cs' };
    const att = await hub.attachWorld('cs', W);
    const prA = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } });
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 2","time":"noon"},"openers":[{"title":"The alley","text":"The alley is narrow.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}');
    const cA = prA.ok ? await hub.commitScene(prA.token, { choice: 0 }) : prA;
    await openPlain('Wanderer - just a chat');
    check('the campaign is the world\'s, whichever story: a scene of the first story being played is the way back under it', att.ok && cA.ok && same(hub.campaignOfWorld(W2), { id: 'cs', name: 'Storyland' }) && hub.sceneAway().worldId === W && hub.worldsWithCampaigns().find(w => w.id === W).stories === 2, JSON.stringify([att.ok, cA.ok, cA.reason, hub.sceneAway() && hub.sceneAway().worldId]));
    const lines = await hub.hubStatusLines();
    check('Settings has a line a story, each named', same(lines.filter(l => l.pack === W).map(l => [l.id, l.name]), [[W, 'Storyland, Wanderer'], [W2, 'Storyland, Drifter']]), JSON.stringify(lines.filter(l => l.pack === W).map(l => [l.id, l.name])));

    for (const id of [W, W2]) for (const sc of hub.worldEntry(id).scenes.filter(x => x.status === 'open')) hub.setSceneAside(id, sc.id);
    extensionSettings.lorebook = lbWas;
    extensionSettings.liveWorld.pack = packWas;
    extensionSettings.hub.sceneCards = cardsWas;
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§34 the map is the world\'s: one map for all its stories and every chat of it (D217)');
{
    const atlasBook = await import(`${DES}/src/systems/features/atlasBook.js`);
    const A = await import(`${DES}/src/utils/atlas.js`);
    const W = 'storyland';
    const W2 = 'storyland~2';
    const packWas = extensionSettings.liveWorld.pack;
    const at = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    const on = async (avatar, name, file) => { ctxTarget.characterId = at(avatar); ctxTarget.name2 = name; await openFile(file); };
    const pinsOf = (book) => book.made.map(m => m.label);

    // The first story's chat: a marker made there.
    await on('Wanderer.png', 'Wanderer', 'Wanderer - the first story');
    check('(the world has no map of its own yet)', hub.worldMap(W) === null || pinsOf(hub.worldMap(W)).length === 0);
    const made = A.addPin(atlasBook.getBook(), { label: 'The Afterlife', x: 2, y: 3 });
    check('a marker made in one story\'s chat is saved as the world\'s map', atlasBook.setBook(made.book) && same(pinsOf(hub.worldMap(W)), ['The Afterlife']) && same(pinsOf(hub.worldMap(W2)), ['The Afterlife']));
    // The second story's chat.
    await on('Drifter.png', 'Drifter', 'Drifter - the second story');
    const seen = atlasBook.getBook();
    check('the other story\'s chat has it on its map, where it was put', same(pinsOf(seen), ['The Afterlife']) && same(seen.spots[made.id], { x: 2, y: 3 }), JSON.stringify([pinsOf(seen), seen.spots]));
    atlasBook.setBook(A.addPin(seen, { label: "Lizzie's Bar", x: 5, y: 5 }).book);
    await on('Wanderer.png', 'Wanderer', 'Wanderer - the first story');
    check('and what is made there is on the first story\'s', same(pinsOf(atlasBook.getBook()), ['The Afterlife', "Lizzie's Bar"]));
    // A chat of the world that is part of no story.
    await openFile('Wanderer - just a chat');
    check('a chat of the world that is part of no story has the same map', lw.getWorldState().pack === W && same(pinsOf(atlasBook.getBook()), ['The Afterlife', "Lizzie's Bar"]));
    // A scene of a story: the chat it is started in is given the map as it stands.
    const open2 = hub.worldEntry(W2).scenes.find(x => x.id !== 's0' && x.chat && files.has(x.chat));
    if (open2) { ctxTarget.characterId = ctxTarget.characters.findIndex(c => c.avatar === (open2.card || 'Drifter.png')); await openFile(open2.chat); }
    check('a scene of a story reads the world\'s map as it stands now, not the copy it was started with', !!open2 && !!hub.currentScene() && hub.currentScene().worldId.split('~')[0] === W && !same(pinsOf(meta.dooms_atlas || { made: [] }), ['The Afterlife', "Lizzie's Bar"]) && same(pinsOf(atlasBook.getBook()), ['The Afterlife', "Lizzie's Bar"]), JSON.stringify([open2 && open2.chat, pinsOf(atlasBook.getBook())]));

    // A place a story named, put on the map: on the other story's map too.
    await on('Wanderer.png', 'Wanderer', 'Wanderer - the first story');
    const box = JSON.stringify({ date: { value: 'Day 3' }, time: { start: 'noon', end: 'noon' }, location: { value: 'The Coyote Cojo' }, weather: { emoji: '☁', forecast: 'grey' } });
    state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box });
    state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box });
    chat.push({ is_user: false, name: 'Wanderer', mes: 'The Coyote Cojo is loud.', extra: {} });
    lw.recordCurrentScene();
    const packS = lw.getActivePack();
    const drawn = A.atlasModel({ pack: packS, state: lw.getWorldState(), book: atlasBook.getBook() });
    const found = drawn.all.find(x => /coyote/i.test(x.label));
    check('(the first story has been to a place the world does not have)', !!found && found.id.startsWith('loc:'), JSON.stringify(drawn.all.map(x => x.id)));
    atlasBook.setBook(A.rememberPlaced(A.placeAt(atlasBook.getBook(), found.id, { x: 7, y: 1 }), drawn));
    await on('Drifter.png', 'Drifter', 'Drifter - the second story');
    const other = A.atlasModel({ pack: lw.getActivePack(), state: lw.getWorldState(), book: atlasBook.getBook() });
    const there = other.markers.find(x => x.id === found.id);
    check('put on the map in the first story, it is on the second story\'s map, which has not been there', !!there && /coyote/i.test(there.label) && there.x === 7 && there.y === 1 && there.visited === false, JSON.stringify(other.markers.map(x => [x.id, x.visited])));

    // A chat in the blank world keeps its own map.
    extensionSettings.liveWorld.pack = 'blank';
    files.set('Wanderer - blank and its own map', { header: { chat_metadata: {} }, messages: [], avatar: 'Wanderer.png', chName: 'Wanderer' });
    ctxTarget.characterId = at('Wanderer.png');
    await openPlain('Wanderer - blank and its own map');
    atlasBook.setBook(A.addPin(atlasBook.getBook(), { label: 'Only here', x: 1, y: 1 }).book);
    check('a chat in the blank world keeps its own map, and the world\'s is not touched by it', same(pinsOf(atlasBook.getBook()), ['Only here']) && same(pinsOf(meta.dooms_atlas), ['Only here']) && same(pinsOf(hub.worldMap(W)), ['The Afterlife', "Lizzie's Bar"]) && hub.worldMap('blank') === null && hub.setWorldMap('blank', {}) === false && hub.isOwnWorld('blank') === false && hub.isOwnWorld(W) === true);

    // From before the map was the world's: the map a story's memory holds is taken as the world's.
    extensionSettings.liveWorld.customPacks.oldmapland = JSON.stringify({ ...example, id: 'oldmapland', name: 'Oldmapland' });
    const oldBook = A.addPin(null, { label: 'From before', x: 4, y: 4 }).book;
    extensionSettings.hub.worlds.oldmapland = JSON.parse(JSON.stringify({ ...hub.worldEntry(W), memory: { ...hub.worldEntry(W).memory, stores: { ...hub.worldEntry(W).memory.stores, dooms_atlas: oldBook } }, continuity: undefined }));
    check('a world from before has the map its story remembers, as the world\'s', same(pinsOf(hub.worldMap('oldmapland')), ['From before']) && same(pinsOf(extensionSettings.hub.maps.oldmapland), ['From before']));
    delete extensionSettings.hub.worlds.oldmapland;
    delete extensionSettings.hub.maps.oldmapland;
    delete extensionSettings.liveWorld.customPacks.oldmapland;
    extensionSettings.liveWorld.pack = packWas;
}

console.log('\n§35 what the player says happens next, and how they say a scene ended (D218, D219)');
{
    const W = 'wishland';
    const cardsWas = extensionSettings.hub.sceneCards;
    const packWas = extensionSettings.liveWorld.pack;
    extensionSettings.hub.sceneCards = true;
    extensionSettings.hub.styleLaw = false;
    extensionSettings.liveWorld.customPacks[W] = JSON.stringify({ ...example, id: W, name: 'Wishland' });
    extensionSettings.liveWorld.pack = W;
    hub.__setBookApi(shelfApi);
    const at = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    ctxTarget.characterId = at('Wanderer.png');
    ctxTarget.name2 = 'Wanderer';
    files.set('Wanderer - wishland', { header: { chat_metadata: {} }, messages: [], avatar: 'Wanderer.png', chName: 'Wanderer' });
    await openPlain('Wanderer - wishland');
    chat.push(user('We begin.'));
    chat.push({ is_user: false, name: 'Wanderer', mes: 'It begins.', extra: {} });
    const taken = await hub.commitAdopt({ recap: 'It began.' });
    const packW = lw.getActivePack();
    const somewhere = packW.places[0];
    const other = packW.places.find(x => x.id !== somewhere.id && !x.label.toLowerCase().split(/\W+/).some(w => w.length >= 4 && somewhere.label.toLowerCase().includes(w)));
    let asked = null;
    let reply = { when: { date: 'Day 5', time: 'night' }, where: '', openers: [{ title: 'One', text: 'First.', who: [] }, { title: 'Two', text: 'Second.', who: [] }, { title: 'Three', text: 'Third.', who: [] }] };
    hub.__setOpenersTransport(async (prompt) => { asked = prompt; return JSON.stringify(reply); });
    hub.__setGapTransport(async () => '{"elapsed":"a day","now":{"date":"Day 5","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}');
    let recapAsked = null;
    hub.__setRecapTransport(async (prompt) => { recapAsked = prompt; return '{"recap":"They talked, and then it ended as told.","people":[],"threads":{"closed":[],"opened":[]}}'; });
    let canonAsked = null;
    cn.__setCanonTransport(async (prompt) => { canonAsked = prompt; return '{"add":[],"drop":[]}'; });
    const words = 'Three days later we go to the old mill to meet the smuggler. '.repeat(20).trim();
    const start = (o) => hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: '' }, place: { id: somewhere.id, label: somewhere.label }, cast: [], gap: { id: 'now' }, ...o });

    // What happens next.
    check('(the chat began the story, and the words are longer than the old line held)', taken.ok && taken.worldId === W && words.length > 1000 && !!other);
    const plain = await start({});
    check('with nothing said, the scene opens where the sheet says, and the request asks for no place back', plain.ok && plain.place.id === somewhere.id && !asked.system.includes('"where"') && !asked.user.includes('says happens next'));
    hub.cancelStart();
    reply = { ...reply, where: 'The old mill' };
    const told = await start({ note: words });
    check('what the player says happens next is sent whole, and the request is told it comes first', told.ok && asked.user.includes(words) && /it comes first: open the scene the way it asks/.test(asked.system) && asked.system.includes('"where": "<the place the scene opens in, a few words>"'));
    check('where the answer puts the scene somewhere the sheet did not, the scene is there: a place on no map yet, by its name', told.place.id === '' && told.place.label === 'The old mill' && hub.pendingStart().place.label === 'The old mill', JSON.stringify(told.place));
    hub.cancelStart();
    reply = { ...reply, where: other.label };
    const known = await start({ note: words });
    check('a place of the world by that name is that place', known.ok && known.place.id === other.id && known.place.label === other.label, JSON.stringify(known.place));
    hub.cancelStart();
    reply = { ...reply, where: `${somewhere.label}, the back of it` };
    const same1 = await start({ note: words });
    check('the place the sheet gave, said another way, is still that place', same1.ok && same1.place.id === somewhere.id, JSON.stringify(same1.place));
    hub.cancelStart();
    reply = { ...reply, where: 'The old mill' };
    const ignored = await start({});
    check('an answer that names a place unasked changes nothing: only the player\'s words move a scene', ignored.ok && ignored.place.id === somewhere.id);
    hub.cancelStart();
    const again = await start({ note: words });
    reply = { ...reply, where: other.label };
    const re = await hub.askOpenersAgain(again.token);
    check('asked again, the scene is where the new answer puts it', again.ok && re.ok && hub.pendingStart().place.id === other.id, JSON.stringify(hub.pendingStart().place));
    const c1 = await hub.commitScene(again.token, { choice: 0 });
    const header = c1.ok ? files.get(c1.file).header.chat_metadata : {};
    check('started, the scene is at that place: its mark, its record, and its brief with the start of the player\'s words', c1.ok && header.dooms_hub.place.label === other.label && hub.worldEntry(W).scenes.find(x => x.id === 's1').place.label === other.label && header.dooms_hub.brief.includes('Jordan wants: Three days later we go to the old mill') && !header.dooms_hub.brief.includes(words), JSON.stringify([c1.ok, c1.reason, header.dooms_hub && header.dooms_hub.place]));

    // How the scene ended.
    chat.push(user('I ask the smuggler his price.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'He names it, and waits.', extra: {} });
    const wrap = 'We paid the smuggler half up front and left by the river. He will bring the crate to the docks at dawn.';
    const first = await hub.prepareEnd();
    check('(the record is written first, as before, with nothing of how it ended)', first.ok && !recapAsked.user.includes('How the scene ended'));
    const second = await hub.prepareEnd({ wrap });
    check('written again with how the player says it ended: the request is given it after the scene, as what happened', second.ok && recapAsked.user.includes(`How the scene ended, in Jordan's own words (it happened, after the last of what is written above):\n${wrap}\n`) && /that is how it ended, though the scene as written stops before it/.test(recapAsked.system) && second.recap === 'They talked, and then it ended as told.');
    const ended = await hub.commitEnd({ recap: second.recap, skipWorld: true, wrap });
    const rec = hub.worldEntry(W).scenes.find(x => x.id === 's1');
    check('ended: it is kept with the scene, and the ledger reads it with the scene', ended.ok && rec.wrap === wrap && rec.status === 'ended' && !!canonAsked && canonAsked.user.includes(`How the scene ended, in Jordan's own words (it happened, after the last of what is written above):\n${wrap}`), JSON.stringify([ended.ok, ended.reason, rec.wrap, canonAsked && canonAsked.user.slice(-200)]));
    reply = { ...reply, where: '' };
    const next = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: '' }, place: null, cast: [], gap: { id: 'now' } });
    check('the next scene\'s openings are told how the one before ended, after its last lines, and to open from there', next.ok && asked.user.includes(`How the scene before ended, in Jordan's own words (it happened after those lines):\n${wrap}\n`) && asked.user.includes('He names it, and waits.') && /this scene opens from that end, not from the lines/.test(asked.system), asked.user.slice(-600));
    hub.cancelStart();
    // A scene ended with nothing said keeps none, and the scene after it is told none.
    const c2 = await (async () => { const p = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: '' }, place: null, cast: [], gap: { id: 'now' } }); return p.ok ? hub.commitScene(p.token, { choice: 1 }) : p; })();
    chat.push(user('On.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'On it goes.', extra: {} });
    canonAsked = null;
    const e2 = await hub.endScene({ skipWorld: true });
    const n3 = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: '' }, place: null, cast: [], gap: { id: 'now' } });
    check('a scene ended with nothing said of its end keeps none: the ledger and the next scene are told none', c2.ok && e2.ok && hub.worldEntry(W).scenes.find(x => x.id === 's2').wrap === undefined && !!canonAsked && !canonAsked.user.includes('How the scene ended') && n3.ok && !asked.user.includes('How the scene before ended'), JSON.stringify([c2.ok, e2.ok, e2.reason]));
    hub.cancelStart();

    cn.__setCanonTransport(null);
    extensionSettings.liveWorld.pack = packWas;
    extensionSettings.hub.sceneCards = cardsWas;
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§36 a Start that does not wait for good, as many openings as chosen, what happened in between, and new faces from the lorebooks (D220–D223)');
{
    const W = 'waitland';
    const api = await import(`${DES}/src/systems/generation/apiClient.js`);
    const cardsWas = extensionSettings.hub.sceneCards;
    const packWas = extensionSettings.liveWorld.pack;
    const loreWas = extensionSettings.lorebook;
    const openersWas = extensionSettings.hub.openers;
    extensionSettings.hub.sceneCards = true;
    extensionSettings.hub.styleLaw = false;
    extensionSettings.liveWorld.customPacks[W] = JSON.stringify({ ...example, id: W, name: 'Waitland' });
    extensionSettings.liveWorld.pack = W;
    hub.__setBookApi(shelfApi);
    const at = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    ctxTarget.characterId = at('Wanderer.png');
    ctxTarget.name2 = 'Wanderer';
    files.set('Wanderer - waitland', { header: { chat_metadata: {} }, messages: [], avatar: 'Wanderer.png', chName: 'Wanderer' });
    await openPlain('Wanderer - waitland');
    chat.push(user('We begin.'));
    chat.push({ is_user: false, name: 'Wanderer', mes: 'It begins at the Lantern House, where Isabella waits.', extra: {} });
    hub.__setRecapTransport(async () => '{"recap":"It began at the Lantern House, where Isabella waited.","people":[],"threads":{"closed":[],"opened":[]}}');
    const taken = await hub.commitAdopt({ recap: 'It began at the Lantern House, where Isabella waited.' });
    const five = (n) => ({ when: { date: 'Day 9', time: 'noon' }, openers: Array.from({ length: n }, (_, i) => ({ title: `T${i + 1}`, text: `Opening number ${i + 1}.`, who: [] })) });
    let asked = null;
    let answer = async () => JSON.stringify(five(6));
    hub.__setOpenersTransport(async (prompt) => { asked = prompt; return answer(prompt); });
    let gapAnswer = async () => '{"elapsed":"a week","now":{"date":"Day 9","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}';
    hub.__setGapTransport(async (prompt) => gapAnswer(prompt));
    const start = (o) => hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: '' }, place: null, cast: [], gap: { id: 'now' }, ...o });
    const never = () => new Promise(() => {});
    const soon = (ms) => new Promise(r => setTimeout(r, ms));

    // As many openings as chosen (D221).
    check('(the chat began the story)', taken.ok && taken.worldId === W);
    const steps = [];
    const three = await start({ onStep: (x) => steps.push(x.step) });
    check('unless a number is chosen, three are asked for and three are kept', three.ok && three.count === 3 && three.openers.length === 3 && asked.system.includes('Write 3 openers') && hub.pendingStart().count === 3);
    check('the sheet is told each step as it is done', same(steps, ['world', 'lore', 'book', 'lines', 'openers']), JSON.stringify(steps));
    hub.cancelStart();
    const fiveOf = await start({ count: 5 });
    check('five chosen: five asked for, five kept', fiveOf.ok && fiveOf.count === 5 && fiveOf.openers.length === 5 && asked.system.includes('Write 5 openers'));
    const two = await hub.askOpenersAgain(fiveOf.token, { count: 2 });
    check('asked again for another number: that many, and the Start holds the number', two.ok && two.openers.length === 2 && asked.system.includes('Write 2 openers') && hub.pendingStart().count === 2);
    const same2 = await hub.askOpenersAgain(fiveOf.token);
    check('asked again with no number: as many as last time', same2.ok && same2.openers.length === 2);
    hub.cancelStart();
    check('the number last chosen on the sheet is the one a Start with no number asks for', hub.setOpenersWanted(4) === 4 && hub.openersWanted() === 4 && extensionSettings.hub.openers === 4 && hub.setOpenersWanted(99) === 6 && hub.setOpenersWanted(0) === 3);
    hub.setOpenersWanted(4);
    const four = await start({});
    check('…four', four.ok && four.count === 4 && four.openers.length === 4);
    hub.cancelStart();
    hub.setOpenersWanted(3);
    // How long each is (D224).
    const asNarrator = await start({});
    check('unless a length is chosen, the openings are as long as the narrator writes, as before', asNarrator.ok && asNarrator.length === 'narrator' && hub.pendingStart().length === 'narrator' && /about as long as one of the narrator's own messages there/.test(asked.system) && !/words long/.test(asked.system));
    hub.cancelStart();
    const longOnes = await start({ length: 'long' });
    check('a length chosen: the request is told it outright', longOnes.ok && longOnes.length === 'long' && /each opener four to six paragraphs, about 450 to 650 words long/.test(asked.system) && hub.pendingStart().length === 'long');
    const shortAgain = await hub.askOpenersAgain(longOnes.token, { length: 'short' });
    check('asked again for another length: that length, and the Start holds it', shortAgain.ok && /each opener one paragraph, about 60 to 120 words long/.test(asked.system) && hub.pendingStart().length === 'short');
    const sameAgain = await hub.askOpenersAgain(longOnes.token);
    check('asked again with no length: as long as last time', sameAgain.ok && /each opener one paragraph, about 60 to 120 words long/.test(asked.system));
    hub.cancelStart();
    check('the length last chosen on the sheet is the one a Start with none asks for', hub.setOpenerLengthWanted('medium') === 'medium' && hub.openerLengthWanted() === 'medium' && extensionSettings.hub.openerLength === 'medium' && hub.setOpenerLengthWanted('nonsense') === 'narrator');
    hub.setOpenerLengthWanted('medium');
    const medium = await start({});
    check('…medium', medium.ok && medium.length === 'medium' && /each opener two or three paragraphs, about 180 to 320 words long/.test(asked.system));
    hub.cancelStart();
    hub.setOpenerLengthWanted('narrator');
    // Whether what is chosen will fit in the answer the connection gives (D225).
    {
        const modeWas = extensionSettings.generationMode;
        const profileWas = extensionSettings.connectionProfile;
        const extWas = extensionSettings.externalApiSettings;
        extensionSettings.generationMode = 'separate';
        extensionSettings.connectionProfile = '';
        ctxTarget.mainApi = 'openai';
        ctxTarget.chatCompletionSettings = { openai_max_tokens: 300 };
        check('how long an answer may be is SillyTavern\'s response length as it stands: a chat completion\'s', same(hub.replyLimit(), { tokens: 300, where: 'sillytavern' }), JSON.stringify(hub.replyLimit()));
        check('three long openings do not fit in it, and the sheet is told so, with where it is raised', /^Three long openings need about 2,900 tokens, but the response length here is 300: the answer is likely to be cut off\. Raise the response length in SillyTavern's AI Response Configuration, or choose fewer or shorter openings\.$/.test(hub.openersWarning({ count: 3, length: 'long' })), hub.openersWarning({ count: 3, length: 'long' }));
        check('one short one does, and nothing is said', hub.openersWarning({ count: 1, length: 'short' }) === '');
        ctxTarget.chatCompletionSettings = { openai_max_tokens: 8000 };
        check('with room for them nothing is said', hub.openersWarning({ count: 6, length: 'long' }) === '');
        ctxTarget.mainApi = 'textgenerationwebui';
        check('a text completion\'s', same(hub.replyLimit(), { tokens: 350, where: 'sillytavern' }), JSON.stringify(hub.replyLimit()));
        // As the narrator writes: as long as the narrator's messages in the chat in front have been.
        ctxTarget.mainApi = 'openai';
        ctxTarget.chatCompletionSettings = { openai_max_tokens: 1200 };
        const kept = chat.splice(0, chat.length);
        chat.push({ is_user: false, name: 'Narrator', mes: 'word '.repeat(40).trim(), extra: {} });
        const shortTalk = hub.openersWarning({ count: 3, length: 'narrator' });
        chat.push({ is_user: false, name: 'Narrator', mes: 'word '.repeat(900).trim(), extra: {} });
        const longTalk = hub.openersWarning({ count: 3, length: 'narrator' });
        check('as the narrator writes is counted by how long the narrator\'s messages in the chat in front have been', shortTalk === '' && /^Three openings as long as the narrator writes need about [\d,]+ tokens, but the response length here is 1,200/.test(longTalk), JSON.stringify([shortTalk, longTalk]));
        chat.splice(0, chat.length, ...kept);
        // The tracker's connection profile: its preset's, unless it is the profile in use already.
        ctxTarget.extensionSettings = { connectionManager: { selectedProfile: 'p-main', profiles: [{ id: 'p-main', name: 'Main', mode: 'cc', preset: 'Big' }, { id: 'p-side', name: 'Tracker', mode: 'cc', preset: 'Small' }, { id: 'p-text', name: 'Local', mode: 'tc', preset: 'Kobold' }, { id: 'p-bare', name: 'Bare', mode: 'cc' }] } };
        const presets = { openai: { names: ['Big', 'Small'], list: [{ openai_max_tokens: 4000 }, { openai_max_tokens: 500 }] }, textgenerationwebui: { names: { Kobold: 0 }, list: [{ genamt: 250 }] } };
        ctxTarget.getPresetManager = (api) => ({ getPresetList: () => ({ presets: presets[api].list, preset_names: presets[api].names }), getCompletionPresetByName: (n) => { const k = presets[api].names; return Array.isArray(k) ? presets[api].list[k.indexOf(n)] : presets[api].list[k[n]]; } });
        extensionSettings.connectionProfile = 'Tracker';
        check('with a connection profile set for background requests: its preset\'s response length, said by the profile\'s name', same(hub.replyLimit(), { tokens: 500, where: 'profile', name: 'Tracker' }) && /but the response length of the connection profile "Tracker" is 500: the answer is likely to be cut off\. Raise it in that profile's preset, or/.test(hub.openersWarning({ count: 3, length: 'medium' })), JSON.stringify(hub.replyLimit()));
        extensionSettings.connectionProfile = 'Local';
        check('a text completion profile\'s', same(hub.replyLimit(), { tokens: 250, where: 'profile', name: 'Local' }));
        extensionSettings.connectionProfile = 'Main';
        check('the profile in use already: the response length as it stands', same(hub.replyLimit(), { tokens: 1200, where: 'sillytavern' }));
        extensionSettings.connectionProfile = 'Bare';
        check('a profile that names no preset keeps the one in place', same(hub.replyLimit(), { tokens: 1200, where: 'sillytavern' }));
        extensionSettings.connectionProfile = 'Gone';
        check('a profile that is not there any more: as it stands', same(hub.replyLimit(), { tokens: 1200, where: 'sillytavern' }));
        // The external API.
        extensionSettings.generationMode = 'external';
        extensionSettings.externalApiSettings = { baseUrl: 'x', model: 'y', maxTokens: 1024 };
        check('the external API: its Max Tokens, and what it sends where none is set', same(hub.replyLimit(), { tokens: 1024, where: 'external' }) && /but Max Tokens for the External API is 1,024: .* Raise it in the extension's settings, or/.test(hub.openersWarning({ count: 5, length: 'long' })) && (extensionSettings.externalApiSettings = { baseUrl: 'x', model: 'y' }, hub.replyLimit().tokens === 2048));
        extensionSettings.generationMode = modeWas;
        extensionSettings.connectionProfile = profileWas;
        extensionSettings.externalApiSettings = extWas;
        delete ctxTarget.chatCompletionSettings;
        delete ctxTarget.extensionSettings;
        delete ctxTarget.getPresetManager;
        check('where it cannot be told (a chat completion with no response length to read), nothing is said', hub.replyLimit() === null && hub.openersWarning({ count: 6, length: 'long' }) === '');
        delete ctxTarget.mainApi;
        hub.__setReplyLimit(() => ({ tokens: 200, where: 'sillytavern' }));
        check('(the test\'s own limit can be set)', /response length here is 200/.test(hub.openersWarning({ count: 2, length: 'short' })));
        hub.__setReplyLimit(null);
    }
    // An answer that ran out before its end.
    answer = async () => JSON.stringify(five(5)).replace(/\{"title":"T4".*$/, '{"title":"T4","text":"Opening num');
    const cut = await start({ count: 5 });
    check('an answer cut short keeps the openings that came whole, and says so', cut.ok && cut.openers.length === 3 && cut.errors.length === 1 && /cut short: 3 of the 5 openings came whole/.test(cut.errors[0]) && cut.when && cut.when.date === 'Day 9', JSON.stringify([cut.openers.length, cut.errors]));
    hub.cancelStart();
    answer = async () => JSON.stringify(five(6));

    // A Start that does not wait for good (D220).
    hub.__setHubTiming({ startMaxMs: 80, readMaxMs: 80 });
    answer = never;
    let t0 = Date.now();
    const late = await start({});
    check('a request for the openings that never answers is given up on: the sheet gets no opening and is told why', late.ok && late.openers.length === 0 && /The request for the openings did not answer in/.test(late.errors.join(' ')) && Date.now() - t0 < 2000, JSON.stringify([late.ok, late.reason, late.errors]));
    check('the line is let go of: the request after it is not held by the one that never came back', api.backgroundHolder() === '');
    answer = async () => JSON.stringify(five(3));
    const after = await hub.askOpenersAgain(late.token);
    check('…and asking again works', after.ok && after.openers.length === 3);
    hub.cancelStart();
    // The world moved on first, by a request that never answers: the Start goes on without it.
    const endFirst = async () => { const p = await start({}); const c = p.ok ? await hub.commitScene(p.token, { choice: 0 }) : p; chat.push(user('On.')); chat.push({ is_user: false, name: 'Narrator', mes: 'On it goes.', extra: {} }); const e = await hub.endScene({ skipWorld: true }); return { c, e }; };
    const s1 = await endFirst();
    gapAnswer = never;
    const gapSteps = [];
    const moved = await start({ gap: { id: 'when', words: 'the next week' }, onStep: (x) => gapSteps.push(x.step === 'gap' ? `gap:${x.words}` : x.step) });
    check('(a scene was played and ended, so the world has a memory to move)', s1.c.ok && s1.e.ok, JSON.stringify([s1.c.ok, s1.c.reason, s1.e.ok, s1.e.reason]));
    check('a request to move the world on that never answers is given up on, and the openings are still written', moved.ok && moved.openers.length === 3 && moved.notes.some(x => /did not move for the gap/.test(x) && /did not answer in/.test(x)) && gapSteps[1] === 'gap:the next week' && gapSteps[gapSteps.length - 1] === 'openers', JSON.stringify([moved.ok, moved.notes, gapSteps]));
    hub.cancelStart();
    gapAnswer = async () => '{"elapsed":"a week","now":{"date":"Day 16","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}';
    // Stop.
    hub.__setHubTiming({ startMaxMs: 60000, readMaxMs: 60000 });
    answer = never;
    t0 = Date.now();
    const waiting = start({});
    await soon(30);
    hub.cancelStart();
    const stopped = await waiting;
    check('Stop while the openings are waited for: the Start comes back at once, nothing is kept, and the line is free', stopped.ok === false && stopped.reason === 'cancelled' && hub.pendingStart() === null && Date.now() - t0 < 2000 && api.backgroundHolder() === '', JSON.stringify([stopped, Date.now() - t0]));
    answer = async () => JSON.stringify(five(3));
    const held = await start({});
    answer = never;
    const againWait = hub.askOpenersAgain(held.token);
    await soon(30);
    hub.stopStartWait();
    const againStopped = await againWait;
    check('Stop while asking again: the openings from before stay', againStopped.ok === false && againStopped.reason === 'stopped' && hub.pendingStart() && hub.pendingStart().openers.length === 3 && api.backgroundHolder() === '');
    hub.cancelStart();
    answer = async () => { throw new Error('the connection dropped'); };
    const failed = await start({});
    check('a request that fails is said, and the sheet is not left waiting', failed.ok && failed.openers.length === 0 && /the connection dropped/.test(failed.errors.join(' ')));
    hub.cancelStart();
    check('in words for the sheet: a step that did not answer, something that went wrong', /did not answer in 5 minutes\. Nothing was started, and your words are kept/.test(hubUtils.describeStartResult({ ok: false, reason: 'timeout', error: 'The world did not answer in 5 minutes' })) && /Something went wrong while the chapter was prepared \(boom\)/.test(hubUtils.describeStartResult({ ok: false, reason: 'error', error: 'boom' })));
    hub.__setHubTiming({ startMaxMs: 300000, readMaxMs: 20000 });
    answer = async () => JSON.stringify(five(3));

    // What happened in between is kept with the scene it opens (D222).
    const between = 'Isabella and I spend the next week together, and I meet her mother. The story starts on our first day back.';
    let recapAsked = null;
    hub.__setRecapTransport(async (prompt) => { recapAsked = prompt; return '{"recap":"After a week together, they went back to work.","people":[],"threads":{"closed":[],"opened":[]}}'; });
    let canonAsked = null;
    cn.__setCanonTransport(async (prompt) => { canonAsked = prompt; return '{"add":[],"drop":[]}'; });
    const p2 = await start({ note: between, gap: { id: 'when', words: 'the next week' } });
    const c2 = p2.ok ? await hub.commitScene(p2.token, { choice: 0 }) : p2;
    const rec2 = () => hub.worldEntry(W).scenes.find(x => x.id === 's2');
    check('a scene started with the player\'s words keeps them with its record', c2.ok && rec2().note === between, JSON.stringify([c2.ok, c2.reason, rec2() && rec2().note]));
    chat.push(user('Back to work, then.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'The office smells of old coffee.', extra: {} });
    const pe = await hub.prepareEnd();
    check('its record is told what the player said had happened before it opened, and that what had happened by then did happen', pe.ok && pe.before === true && recapAsked.user.includes(`Before this scene opened, Jordan said this of what had happened since the scene before and of how this one should open (their own words):\n${between}\n`) && /did happen, off the page, and the record tells it/.test(recapAsked.system) && /What it only asks for, plans or expects is not part of the story unless the scene shows it/.test(recapAsked.system), recapAsked.user.slice(0, 400));
    const e2 = await hub.commitEnd({ recap: pe.recap, skipWorld: true });
    check('the ledger reads it with the scene', e2.ok && !!canonAsked && canonAsked.user.includes(`Before this scene opened, Jordan said this of what had happened since the scene before`) && canonAsked.user.includes(between), JSON.stringify([e2.ok, e2.reason]));
    const p3 = await start({});
    const c3 = p3.ok ? await hub.commitScene(p3.token, { choice: 0 }) : p3;
    chat.push(user('On.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'On it goes.', extra: {} });
    canonAsked = null;
    const pe3 = await hub.prepareEnd();
    const e3 = await hub.commitEnd({ recap: pe3.recap, skipWorld: true });
    check('a scene started with nothing said keeps none, and its record and the ledger are told none', c3.ok && e3.ok && hub.worldEntry(W).scenes.find(x => x.id === 's3').note === undefined && pe3.before === false && !recapAsked.user.includes('Before this scene opened') && !!canonAsked && !canonAsked.user.includes('Before this scene opened'));

    // New faces from the lorebooks (D223).
    extensionSettings.lorebook = { enabled: true, campaigns: { faces: { id: 'faces', name: 'Faces', books: ['Faces of the City'] } }, campaignOrder: ['faces'], activeCampaignId: 'faces' };
    extensionSettings.hub.worlds[W].campaign = 'faces';
    const bookOfFaces = { entries: {
        1: { uid: 1, key: ['Isabella'], comment: 'Isabella — who she is', content: 'Isabella is a singer with dark hair. She is in the story already.' },
        2: { uid: 2, key: ['Mira', 'Mira Okonkwo'], comment: 'Mira Okonkwo — who she is', content: 'Mira is a courier, twenty-six years old, with cropped red hair. She talks fast and she never sits with her back to a door.' },
        3: { uid: 3, key: ['Lantern House'], comment: 'The Lantern House', content: 'A tea house by the canal. It is named in the story already.' },
        4: { uid: 4, key: ['Sable'], comment: 'Sable (the forger)', content: 'Sable forges papers. She has grey eyes and her voice is soft; she is owed a favour by half the docks.' },
        5: { uid: 5, key: ['canal', 'canals'], comment: 'The Canals', content: 'Black water between the towers, crossed by iron bridges.' },
        6: { uid: 6, key: [], comment: 'STORY CANON', content: 'Always on: the standing notes.', constant: true },
        7: { uid: 7, key: ['Old Tom'], comment: 'Old Tom', content: 'Tom keeps the ferry. He is sixty years old and his beard is white; he has never missed a crossing.' },
    } };
    hub.__setLoreReader(async (book) => (book === 'Faces of the City' ? bookOfFaces : null));
    const who = (i, name) => ({ ...five(3), openers: five(3).openers.map((o, k) => (k === i ? { ...o, who: [name] } : o)) });
    answer = async () => JSON.stringify(who(0, 'Mira Okonkwo'));
    const plainStart = await start({ note: 'We go back to work the next day.' });
    check('words that do not name the lorebooks: the openings are given no one new', plainStart.ok && !asked.user.includes('From the lorebooks, not in the story yet') && plainStart.lore.fresh === undefined);
    hub.cancelStart();
    const wish = 'Each of the openings should lead to one of the unexplored girls in the lore books. They should be meeting me to accomplish something.';
    const fresh = await start({ note: wish });
    const block = fresh.ok && asked.user.includes('From the lorebooks, not in the story yet') ? asked.user.slice(asked.user.indexOf('From the lorebooks, not in the story yet')).split('\nThe last lines')[0] : '';
    check('words that name the lorebooks: the openings are given the entries the story has not touched', fresh.ok && block.includes('[Mira Okonkwo] Mira is a courier') && block.includes('[Sable] Sable forges papers') && block.includes('[Old Tom]'), block.slice(0, 500));
    check('…and not the ones in the story already (one of its people, a place its record names) nor the ones that are always on', !block.includes('[Isabella]') && !block.includes('[The Lantern House]') && !block.includes('STORY CANON') && !block.includes('Always on'), block.slice(0, 500));
    check('people come before places, and the kind the words ask for before the other', block.indexOf('[Mira Okonkwo]') < block.indexOf('[Old Tom]') && block.indexOf('[Sable]') < block.indexOf('[Old Tom]') && block.indexOf('[Old Tom]') < block.indexOf('[The Canals]'), block.slice(0, 700));
    check('the request is told to bring them in as the words ask, a different one in each opening, met for the first time', /because Jordan's words ask for someone or something out of them: bring them in as those words ask, a different one in each opener/.test(asked.system) && /met here for the first time/.test(asked.system));
    check('the Start knows who the openings were given', same([...fresh.lore.fresh].sort(), ['Mira Okonkwo', 'Old Tom', 'Sable', 'The Canals']) && fresh.lore.unmet === 4 && same(hub.pendingStart().lore.fresh, fresh.lore.fresh), JSON.stringify(fresh.lore));
    check('an opening may name one of them among its people', same(fresh.openers[0].who, ['Mira Okonkwo']), JSON.stringify(fresh.openers[0]));
    const c4 = await hub.commitScene(fresh.token, { choice: 0 });
    const head4 = c4.ok ? files.get(c4.file).header.chat_metadata : {};
    check('started with that opening shown first, she is one of the scene\'s people: on its record, its mark, and in its brief by the head of her entry', c4.ok && hub.worldEntry(W).scenes.find(x => x.id === 's4').cast.includes('Mira Okonkwo') && head4.dooms_hub.cast.includes('Mira Okonkwo') && /Mira Okonkwo: Mira is a courier/.test(head4.dooms_hub.brief), JSON.stringify([c4.ok, c4.reason, head4.dooms_hub && head4.dooms_hub.cast]));
    chat.push(user('I shake her hand.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'Mira grins.', extra: {} });
    const e4 = await hub.endScene({ skipWorld: true });
    answer = async () => JSON.stringify(who(1, 'Sable'));
    const later = await start({ note: wish });
    const block2 = later.ok ? asked.user.slice(asked.user.indexOf('From the lorebooks, not in the story yet')).split('\nThe last lines')[0] : '';
    check('once she is in the story she is not offered as someone new again', e4.ok && later.ok && !block2.includes('[Mira Okonkwo]') && block2.includes('[Sable]') && same([...later.lore.fresh].sort(), ['Old Tom', 'Sable', 'The Canals']), block2.slice(0, 300));
    const c5 = await hub.commitScene(later.token, { choice: 0 });
    check('an opening that is not shown first brings no one into the scene\'s people', c5.ok && !hub.worldEntry(W).scenes.find(x => x.id === 's5').cast.includes('Sable'));
    chat.push(user('On.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'On it goes.', extra: {} });
    await hub.endScene({ skipWorld: true });
    hub.__setLoreReader(async () => ({ entries: { 1: bookOfFaces.entries[1], 6: bookOfFaces.entries[6] } }));
    const none = await start({ note: wish });
    check('with no entry the story has not touched, the sheet is told so and the openings are written as before', none.ok && same(none.lore.fresh, []) && none.lore.unmet === 0 && !asked.user.includes('From the lorebooks, not in the story yet'));
    hub.cancelStart();

    hub.__setLoreReader(null);
    cn.__setCanonTransport(null);
    extensionSettings.lorebook = loreWas;
    extensionSettings.liveWorld.pack = packWas;
    extensionSettings.hub.sceneCards = cardsWas;
    extensionSettings.hub.openers = openersWas;
    extensionSettings.hub.openerLength = 'narrator';
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§37 the character card is the anchor: who is played, what the story is about and its continuity book follow the card (D226, D227, D228, D230)');
{
    const dice = await import(`${DES}/src/systems/features/diceRolls.js`);
    const au = await import(`${DES}/src/utils/activeUser.js`);
    const W = 'anchorland';
    const W2 = 'anchorland~2';
    const BOOK = 'Anchorland - Scenes Continuity';
    const cardsWas = extensionSettings.hub.sceneCards;
    const lbWas = extensionSettings.lorebook;
    const packWas = extensionSettings.liveWorld.pack;
    const usersWas = extensionSettings.userCharacters;
    const pinWas = extensionSettings.activeUserCharacter;
    extensionSettings.lorebook = { enabled: true, campaigns: {}, campaignOrder: [], activeCampaignId: null };
    extensionSettings.hub.sceneCards = true;
    extensionSettings.hub.styleLaw = false;
    extensionSettings.liveWorld.customPacks[W] = JSON.stringify({ ...example, id: W, name: 'Anchorland' });
    extensionSettings.liveWorld.pack = W;
    // Two of the player's characters, the first picked by hand in the Workshop (as the owner's Jack was).
    extensionSettings.userCharacters = { Jack: { linkedPersona: 'jack.png' }, 'Eli Vega': { linkedPersona: 'eli.png' } };
    extensionSettings.activeUserCharacter = 'Jack';
    ctxTarget.user_avatar = '';
    hub.__setBookApi(shelfApi);
    hub.__setOpenersTransport(async () => '{"when":{"date":"Day 9","time":"morning"},"openers":[{"title":"The docks","text":"The docks are wet.","who":[]},{"title":"b","text":"Second.","who":[]},{"title":"c","text":"Third.","who":[]}]}');
    hub.__setGapTransport(async () => '{"elapsed":"a day","now":{"date":"Day 9","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}');
    hub.__setRecapTransport(async () => '{"recap":"What happened.","people":[],"threads":{"closed":[],"opened":[]}}');
    // Two cards that narrate nothing yet.
    ctxTarget.characters.push({ name: 'Fixer', avatar: 'Fixer.png', chat: 'Fixer - plain' }, { name: 'Minotaur', avatar: 'Minotaur.png', chat: 'Minotaur - plain' });
    const at = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    const begin = async (avatar, name, file) => {
        ctxTarget.characterId = at(avatar);
        ctxTarget.name2 = name;
        files.set(file, { header: { chat_metadata: {} }, messages: [], avatar, chName: name });
        await openPlain(file);
        chat.push(user(`I am ${name}'s player.`));
        chat.push({ is_user: false, name, mes: `${name} tells the tale.`, extra: {} });
        await persistence.saveChatData({ immediate: true });
        await loaders();
    };
    const persona = (file) => { ctxTarget.user_avatar = file; hub.onHubPlayerChanged(); };

    // Jack's story, begun on the first card with nothing tied anywhere: the hand pick says who.
    await begin('Fixer.png', 'Fixer', 'Fixer - Jack begins');
    const d1 = await hub.commitAdopt({ recap: 'Jack so far.' });
    check('the first story is begun as the one picked by hand, and remembers him', d1.ok && d1.worldId === W && hub.worldEntry(W).memory.player === 'Jack' && hub.worldEntry(W).card === 'Fixer.png', JSON.stringify([d1.ok, d1.reason, d1.ok && hub.worldEntry(W).memory.player]));
    // Its continuity book, as an End would have made it, and the campaign the world is in.
    extensionSettings.hub.worlds[W].continuity = { ...extensionSettings.hub.worlds[W].continuity, book: { name: BOOK, people: {}, threads: null } };
    extensionSettings.lorebook = { enabled: true, campaigns: { ca: { id: 'ca', name: 'Anchorland', books: [BOOK] } }, campaignOrder: ['ca'], activeCampaignId: 'ca' };
    const att = await hub.attachWorld('ca', W);
    hub.onHubPlayerChanged();
    check('in the chat the story began from: anchored to it, played as Jack, its own book not held back', att.ok && hub.anchorStory() === W && dice.resolvePersonaName() === 'Jack' && same(hub.storyBooksHeldBack(), []), JSON.stringify([hub.anchorStory(), dice.resolvePersonaName(), hub.storyBooksHeldBack()]));

    // A new chat on another card, opened by hand with the card's own greeting: no story of the world yet.
    await begin('Minotaur.png', 'Minotaur', 'Minotaur - a greeting of the card');
    check('a chat on a card that is no story\'s is anchored to none; with nothing else said it is played as the hand pick, and the one story\'s book stays on as before', hub.storyInFront() === '' && hub.anchorStory() === '' && dice.resolvePersonaName() === 'Jack' && same(hub.storyBooksHeldBack(), []), JSON.stringify([hub.anchorStory(), dice.resolvePersonaName(), hub.storyBooksHeldBack()]));
    persona('eli.png');
    check('the hand pick comes before the persona in use (the Workshop is the boss)', dice.resolvePersonaName() === 'Jack', JSON.stringify([dice.resolvePersonaName()]));
    // Picking Eli's persona in SillyTavern moves the hand pick to Eli (src/systems/integration/personaSync.js).
    extensionSettings.activeUserCharacter = 'Eli Vega';
    hub.onHubPlayerChanged();
    check('played as another of the player\'s characters, Jack\'s book is held back', dice.resolvePersonaName() === 'Eli Vega' && same(hub.storyBooksHeldBack(), [BOOK]), JSON.stringify([dice.resolvePersonaName(), hub.storyBooksHeldBack()]));
    extensionSettings.activeUserCharacter = 'Jack';
    persona('jack.png');
    extensionSettings.userCharacters['Eli Vega'].cards = ['Minotaur.png'];
    hub.onHubPlayerChanged();
    check('the card tied to a user character in the Workshop decides, whatever persona is in use or picked', same(au.getStoryAnchor().cards, ['Minotaur.png']) && dice.resolvePersonaName() === 'Eli Vega' && same(hub.storyBooksHeldBack(), [BOOK]), JSON.stringify([au.getStoryAnchor(), dice.resolvePersonaName(), hub.storyBooksHeldBack()]));

    // Play as scenes on that chat: Eli's story, a second story of the same world.
    ctxTarget.characters[at('Minotaur.png')].description = '{{user}} is the Minotaur. {{char}} tells it.';
    const p2 = hub.scenesPlan();
    const d2 = await hub.commitAdopt({ recap: 'Eli so far.' });
    check('the chat begins a second story, remembered as the user character its card is tied to', p2.ok && p2.story.id === W2 && d2.ok && d2.worldId === W2 && hub.worldEntry(W2).memory.player === 'Eli Vega' && hub.worldEntry(W2).card === 'Minotaur.png' && hub.worldEntry(W).memory.player === 'Jack', JSON.stringify([p2.ok && p2.story.id, d2.ok, d2.reason]));
    check('the second story has no book of its own yet, and the first story\'s is held back in it all the same', hub.anchorStory() === W2 && !hub.continuityBookOf(W2) && same(hub.storyBooksHeldBack(), [BOOK]), JSON.stringify([hub.anchorStory(), hub.continuityBookOf(W2), hub.storyBooksHeldBack()]));
    check('what the story is about is its card\'s description, with the tied user character for {{user}}', hub.storyPremiseOf(W2) === 'Eli Vega is the Minotaur. Minotaur tells it.', hub.storyPremiseOf(W2));

    // A scene of Eli's story, on a card made for the scene: it follows the card its story began on. One of the cast has a
    // description saved for Eli alone (D234); it is kept but not read, everyone gets the one description (D246).
    const withWas = extensionSettings.characterWith;
    extensionSettings.characterWith = { 'old marit': { 'Eli Vega': { description: 'Keeps the Anchor; she patched Eli up after the pit fight.' } } };
    const pr = await hub.prepareScene({ worldId: W2, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: ['Old Marit'], gap: { id: 'now' } });
    const c2 = pr.ok ? await hub.commitScene(pr.token, { choice: 0 }) : pr;
    const sceneCard = c2.ok ? hub.worldEntry(W2).scenes.find(x => x.status === 'open').card : '';
    check('a scene on its own card is anchored to its story\'s narrator card: played as Eli Vega under Jack\'s persona and pick', c2.ok && sceneCard && sceneCard !== 'Minotaur.png' && hub.currentScene().worldId === W2 && same(au.getStoryAnchor().cards, ['Minotaur.png', sceneCard]) && dice.resolvePersonaName() === 'Eli Vega' && same(hub.storyBooksHeldBack(), [BOOK]), JSON.stringify([c2.ok, c2.reason, sceneCard, au.getStoryAnchor(), dice.resolvePersonaName()]));
    const brief = c2.ok ? String(files.get(c2.file).header.chat_metadata.dooms_hub.brief || '') : '';
    check('and its brief begins with what the story is about, since its card says nothing of it', /^\[SCENE BRIEF: Anchorland, scene 1\.\nThis story: Eli Vega is the Minotaur\. Minotaur tells it\./.test(brief), brief.slice(0, 160));
    check('a person of the scene is in its brief by the one description everyone gets, not one saved for the story\'s player (D246)', brief.includes('Who is here: Old Marit: Keeps the Anchor; a net-mender with debts.') && !brief.includes('patched Eli up'), brief);

    // Another chat on Jack's card, opened by hand: not a scene, not the chat the story began from.
    persona('eli.png');
    ctxTarget.characterId = at('Fixer.png');
    ctxTarget.name2 = 'Fixer';
    files.set('Fixer - another greeting', { header: { chat_metadata: {} }, messages: [], avatar: 'Fixer.png', chName: 'Fixer' });
    await openPlain('Fixer - another greeting');
    check('a chat opened by hand on a story\'s narrator card is anchored to that story, though it is none of its scenes', hub.storyInFront() === '' && hub.anchorStory() === W && hub.sceneStartPlan().reason === 'not-scenes');
    check('it is played as the player the story remembers, under another\'s persona, and reads that story\'s book alone', dice.resolvePersonaName() === 'Jack' && same(hub.storyBooksHeldBack(), []), JSON.stringify([dice.resolvePersonaName(), hub.storyBooksHeldBack()]));
    extensionSettings.hub.worlds[W2].continuity = { ...extensionSettings.hub.worlds[W2].continuity, book: { name: 'Anchorland (Eli Vega) - Scenes Continuity', people: {}, threads: null } };
    hub.onHubPlayerChanged();
    check('once the second story has its book, that one is held back in Jack\'s chats', same(hub.storyBooksHeldBack(), ['Anchorland (Eli Vega) - Scenes Continuity']));
    {
        // Jack's story reads the same description.
        let askedJack = null;
        hub.__setOpenersTransport(async (prompt) => { askedJack = prompt; return '{"when":{"date":"Day 9","time":"morning"},"openers":[{"title":"The docks","text":"The docks are wet.","who":[]}]}'; });
        const pj = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: ['Old Marit'], gap: { id: 'now' } });
        check('the same person in the first story, played as Jack, is read by the description for everyone', pj.ok && !!askedJack && askedJack.user.includes('Old Marit: Keeps the Anchor; a net-mender with debts.') && !askedJack.user.includes('patched Eli up'), JSON.stringify([pj.ok, pj.reason, askedJack && askedJack.user.slice(0, 600)]));
        hub.cancelStart();
    }
    extensionSettings.characterWith = withWas;
    extensionSettings.userCharacters.Jack.cards = ['Fixer.png'];
    extensionSettings.hub.worlds[W].memory.player = 'Someone Renamed';
    hub.onHubPlayerChanged();
    check('a tie on the story\'s card comes before the name the story remembers', dice.resolvePersonaName() === 'Jack');

    for (const id of [W, W2]) for (const sc of hub.worldEntry(id).scenes.filter(x => x.status === 'open')) hub.setSceneAside(id, sc.id);
    extensionSettings.userCharacters = usersWas;
    extensionSettings.activeUserCharacter = pinWas;
    ctxTarget.user_avatar = '';
    extensionSettings.lorebook = lbWas;
    extensionSettings.liveWorld.pack = packWas;
    extensionSettings.hub.sceneCards = cardsWas;
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
    hub.onHubPlayerChanged();
}

console.log('\n§38 a world\'s stories hear of each other: what a scene sends out, and what another story\'s next scene takes in (D235)');
{
    const W = 'newsland';
    const W2 = 'newsland~2';
    const cardsWas = extensionSettings.hub.sceneCards;
    const lbWas = extensionSettings.lorebook;
    const packWas = extensionSettings.liveWorld.pack;
    extensionSettings.lorebook = { enabled: true, campaigns: {}, campaignOrder: [], activeCampaignId: null };
    extensionSettings.hub.sceneCards = true;
    extensionSettings.hub.styleLaw = false;
    extensionSettings.liveWorld.customPacks[W] = JSON.stringify({ ...example, id: W, name: 'Newsland' });
    extensionSettings.liveWorld.pack = W;
    hub.__setBookApi(shelfApi);
    ctxTarget.characters.push({ name: 'Teller', avatar: 'Teller.png', chat: 'Teller - plain' }, { name: 'Bard', avatar: 'Bard.png', chat: 'Bard - plain' });
    const at = (avatar) => ctxTarget.characters.findIndex(c => c.avatar === avatar);
    const box = (date, time) => JSON.stringify({ date: { value: date }, time: { start: time, end: time }, location: { value: 'The quay' }, weather: { emoji: '☁', forecast: 'grey' } });
    const dated = (date, time) => { state.setLastGeneratedData({ ...state.lastGeneratedData, infoBox: box(date, time) }); state.setCommittedTrackerData({ ...state.committedTrackerData, infoBox: box(date, time) }); };
    const begin = async (avatar, name, file, date) => {
        ctxTarget.characterId = at(avatar);
        ctxTarget.name2 = name;
        files.set(file, { header: { chat_metadata: {} }, messages: [], avatar, chName: name });
        await openPlain(file);
        chat.push(user(`I am ${name}'s player.`));
        chat.push({ is_user: false, name, mes: `${name} tells the tale.`, extra: {} });
        dated(date, 'noon');
        await persistence.saveChatData({ immediate: true });
        await loaders();
    };
    const front = async (avatar, name, file) => { ctxTarget.characterId = at(avatar); ctxTarget.name2 = name; await openFile(file); };
    const newsNow = () => JSON.parse(JSON.stringify((extensionSettings.hub.news || {})[W] || { items: [] }));
    const itemsOf = () => newsNow().items.map(i => [i.kind, i.kind === 'event' ? i.text : `${i.clock} ${i.from}>${i.to}`, i.story, i.scene, i.date]);
    const ledger = (id) => ((hub.worldEntry(id).memory.stores.dooms_canon || {}).entries || []).map(x => `${x.name}: ${x.text}`);
    let openersAsked = null;
    let openersWhen = { date: 'Day 5', time: 'noon' };
    hub.__setOpenersTransport(async (prompt) => { openersAsked = prompt; return JSON.stringify({ when: openersWhen, openers: [{ title: 'The quay', text: 'The quay is busy.', who: [] }] }); });
    hub.__setGapTransport(async () => '{"elapsed":"some days","now":{"date":"Day 7","time":"dawn"},"clocks":{},"moved":[],"blurb":"x","heard":[]}');
    let recapAsked = null;
    let recapReply = '{"recap":"x"}';
    hub.__setRecapTransport(async (prompt) => { recapAsked = prompt; return recapReply; });
    const start = async (worldId, gap = { id: 'now' }) => { const p = await hub.prepareScene({ worldId, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap }); return { p, c: p.ok ? await hub.commitScene(p.token, { choice: 0 }) : p }; };

    // One story in the world: there is nobody to tell.
    await begin('Teller.png', 'Teller', 'Teller - the first story', 'Day 3');
    const d1 = await hub.commitAdopt({ recap: 'The first story so far.' });
    check('a world with one story shares nothing: its scenes are not asked for world events', d1.ok && d1.worldId === W && hub.isNewsShared(W) === false && hub.worldNews(W).shared === false, JSON.stringify([d1.ok, d1.reason, hub.worldNews(W)]));
    await begin('Bard.png', 'Bard', 'Bard - the second story', 'Day 5');
    const d2 = await hub.commitAdopt({ recap: 'The second story so far.' });
    check('with a second story the world\'s stories share their events, with nothing switched on', d2.ok && d2.worldId === W2 && hub.isNewsShared(W) && hub.isNewsShared(W2) && hub.worldEntry(W).memory.facts.date === 'Day 3' && hub.worldEntry(W2).memory.facts.date === 'Day 5', JSON.stringify([d2.ok, d2.reason, hub.worldEntry(W).memory.facts, hub.worldEntry(W2).memory.facts]));

    // A scene of the first story: it burns a ship and gets a captain arrested, and the blockade tightens while it is played.
    await front('Teller.png', 'Teller', 'Teller - the first story');
    const s1 = await start(W);
    check('a Start with nothing sent out yet takes nothing in, and its request is as it was', s1.c.ok && s1.p.news === null && !openersAsked.user.includes('News of the world') && !openersAsked.system.includes('News of the world'), JSON.stringify([s1.c.ok, s1.c.reason, s1.p.news]));
    chat.push(user('I set the Kestrel alight.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'The Kestrel burns at her moorings. The navy takes Captain Reyes away in irons.', extra: {} });
    dated('Day 4', 'night');
    meta.dooms_world = { ...meta.dooms_world, clocks: { ...meta.dooms_world.clocks, blockade: 2 } };
    await persistence.saveChatData({ immediate: true });
    await loaders();
    recapReply = JSON.stringify({ recap: 'Jordan burned the Kestrel; Captain Reyes was arrested.', people: [], threads: { closed: [], opened: [] }, world: [{ about: 'The Kestrel', what: 'The Kestrel was burned at her moorings on the quay.' }, { about: 'Captain Reyes', what: 'Captain Reyes was arrested by the navy.' }, { about: 'Jordan', what: '' }] });
    const pe = await hub.prepareEnd();
    check('the record\'s request also asks what the wider world would hear of, in the same answer', pe.ok && recapAsked.system.includes('"world": [{"about": "<who or what it concerns, a few words>", "what": "<what happened, one sentence>"}]') && recapAsked.system.includes('other stories are being told in this same world') && recapAsked.system.includes('Jordan is named in it only where people would know it was them'), recapAsked && recapAsked.system.slice(-900));
    check('the End sheet is handed the events and whom they are news to', pe.ok && same(pe.news, { events: [{ about: 'The Kestrel', text: 'The Kestrel was burned at her moorings on the quay.' }, { about: 'Captain Reyes', text: 'Captain Reyes was arrested by the navy.' }], to: ['Bard'] }), JSON.stringify(pe.news));
    const firstWas = JSON.stringify(hub.worldEntry(W2));
    const e1 = await hub.commitEnd({ recap: pe.recap, skipCanon: true, skipWorld: true, news: [pe.news.events[0]] });
    check('ended with one event left ticked: it is sent out with how the scene moved the world\'s clocks, stamped with the story, the scene and its date', e1.ok && same(e1.news, { events: 1, clocks: 1, to: ['Bard'] }) && same(itemsOf(), [['event', 'The Kestrel was burned at her moorings on the quay.', W, 's1', 'Day 4'], ['clock', 'blockade 1>2', W, 's1', 'Day 4']]) && newsNow().items[0].time === 'night', JSON.stringify([e1.ok, e1.reason, e1.news, itemsOf()]));
    check('nothing of the other story is touched by it', JSON.stringify(hub.worldEntry(W2)) === firstWas);
    const un = await hub.undoEnd();
    check('that End undone: what it sent out is taken back', un.ok && same(itemsOf(), []), JSON.stringify([un.ok, un.reason, itemsOf()]));
    const e1b = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('ended with no sheet (the command): the events are as the record said', e1b.ok && same(e1b.news, { events: 2, clocks: 1, to: ['Bard'] }) && same(itemsOf().map(x => x[1]), ['The Kestrel was burned at her moorings on the quay.', 'Captain Reyes was arrested by the navy.', 'blockade 1>2']), JSON.stringify([e1b.ok, e1b.reason, e1b.news, itemsOf()]));
    {
        const n = hub.worldNews(W2);
        check('the Atlas\'s list for the other story: both events, where they came from, and that they are due to its next scene', n.shared && n.stories === 2 && n.due === 3 && n.later === 0 && n.clocks === 1 && same(n.events.map(x => [x.text, x.from, x.date, x.reached, x.waiting]), [['Captain Reyes was arrested by the navy.', 'Teller', 'Day 4', [], ['Bard']], ['The Kestrel was burned at her moorings on the quay.', 'Teller', 'Day 4', [], ['Bard']]]) && hub.worldNews(W).due === 0, JSON.stringify(n));
    }

    // The second story's next scene, on Day 5: Day 4 is behind it.
    await front('Bard.png', 'Bard', 'Bard - the second story');
    const jackWas = JSON.stringify(hub.worldEntry(W));
    const s2 = await start(W2);
    check('its Start is told the news: each event with its date, and what the clock that caught up now shows', s2.p.ok && openersAsked.user.includes('News of the world since the last scene (it happened elsewhere; Jordan was not there):\n- The Kestrel was burned at her moorings on the quay. (Day 4)\n- Captain Reyes was arrested by the navy. (Day 4)\n- The blockade: Cargo is searched on the quay; prices of salt and lamp oil rise.\n') && openersAsked.system.includes('News of the world is given: things that happened elsewhere since the last scene, which Jordan took no part in and did not see.'), openersAsked && openersAsked.user);
    check('the sheet is told what arrives and from which story', same(s2.p.news, { events: [{ text: 'The Kestrel was burned at her moorings on the quay.', date: 'Day 4', from: 'Teller' }, { text: 'Captain Reyes was arrested by the navy.', date: 'Day 4', from: 'Teller' }], clocks: 1, later: 0, waiting: 0 }), JSON.stringify(s2.p.news));
    const h2 = s2.c.ok ? files.get(s2.c.file).header.chat_metadata : {};
    check('the scene\'s chat is seeded with it: the clock caught up, the events in its ledger as facts marked as news', s2.c.ok && h2.dooms_world.clocks.blockade === 2 && same((h2.dooms_canon.entries || []).map(x => [x.kind, x.name, x.text]), [['fact', 'The Kestrel', 'The Kestrel was burned at her moorings on the quay. (news from elsewhere, Day 4)'], ['fact', 'Captain Reyes', 'Captain Reyes was arrested by the navy. (news from elsewhere, Day 4)']]), JSON.stringify([s2.c.ok, s2.c.reason, h2.dooms_world && h2.dooms_world.clocks, h2.dooms_canon && h2.dooms_canon.entries]));
    check('its brief says it since last time: the events, then the clock by its public face', s2.c.ok && h2.dooms_hub.brief.includes('Since last time: Elsewhere, Day 4: The Kestrel was burned at her moorings on the quay; Elsewhere, Day 4: Captain Reyes was arrested by the navy; Day 4: The blockade: Cargo is searched on the quay; prices of salt and lamp oil rise.'), h2.dooms_hub && h2.dooms_hub.brief);
    check('the story\'s memory keeps it, and it has reached the story: nothing is due a second time', hub.worldEntry(W2).memory.stores.dooms_world.clocks.blockade === 2 && ledger(W2).length === 2 && newsNow().items.every(i => i.taken[W2] === 's1') && hub.worldNews(W2).due === 0, JSON.stringify([ledger(W2), newsNow().items.map(i => i.taken)]));
    check('the story it came from is as it was, to the letter', JSON.stringify(hub.worldEntry(W)) === jackWas);

    // The second story's scene ends on Day 6 with news of its own: the first story stands at Day 4.
    chat.push(user('I win the pit fight.'));
    chat.push({ is_user: false, name: 'Narrator', mes: 'The crowd roars.', extra: {} });
    dated('Day 6', 'dusk');
    await persistence.saveChatData({ immediate: true });
    await loaders();
    recapReply = JSON.stringify({ recap: 'Jordan won the pit fight.', people: [], threads: { closed: [], opened: [] }, world: [{ about: 'The Anchor', what: 'A stranger won the pit fight at the Anchor.' }] });
    const e2 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('its End sends out its own event and no clock: the clock it caught up with is not sent back as its own move', e2.ok && same(e2.news, { events: 1, clocks: 0, to: ['Teller'] }) && same(itemsOf().slice(-1), [['event', 'A stranger won the pit fight at the Anchor.', W2, 's1', 'Day 6']]), JSON.stringify([e2.ok, e2.reason, e2.news, itemsOf()]));
    await front('Teller.png', 'Teller', 'Teller - the first story');
    openersWhen = { date: 'Day 4', time: 'night' };
    const p3 = await hub.prepareScene({ worldId: W, seed: { kind: 'anywhere', text: 'On.' }, place: null, cast: [], gap: { id: 'now' } });
    check('the first story, still on Day 4, is not told of Day 6: it is in its future, and waits', p3.ok && same(p3.news, { events: [], clocks: 0, later: 1, waiting: 0 }) && !openersAsked.user.includes('News of the world') && hub.worldNews(W).later === 1 && hub.worldNews(W).due === 0, JSON.stringify([p3.ok, p3.reason, p3.news]));
    hub.cancelStart();
    openersWhen = { date: 'Day 7', time: 'dawn' };
    const s3 = await start(W, { id: 'days' });
    const h3 = s3.c.ok ? files.get(s3.c.file).header.chat_metadata : {};
    check('started some days later, the world moved to Day 7 first: now it is told, and takes it in', s3.c.ok && same(s3.p.news, { events: [{ text: 'A stranger won the pit fight at the Anchor.', date: 'Day 6', from: 'Bard' }], clocks: 0, later: 0, waiting: 0 }) && openersAsked.user.includes('- A stranger won the pit fight at the Anchor. (Day 6)\n') && h3.dooms_hub.brief.includes('Since last time: Elsewhere, Day 6: A stranger won the pit fight at the Anchor') && same(ledger(W), ['The Anchor: A stranger won the pit fight at the Anchor. (news from elsewhere, Day 6)']) && newsNow().items.find(i => i.story === W2).taken[W] === 's2', JSON.stringify([s3.c.ok, s3.c.reason, s3.p.news, ledger(W)]));

    // Sharing switched off for the world: its stories are as they were before there was any.
    hub.setNewsShared(W, false);
    recapReply = JSON.stringify({ recap: 'Nothing much.', people: [], threads: { closed: [], opened: [] }, world: [{ about: 'The quay', what: 'The quay was closed.' }] });
    dated('Day 8', 'noon');
    const before = itemsOf().length;
    const e3 = await hub.endScene({ skipCanon: true, skipWorld: true });
    check('switched off: the record is not asked for world events, and an End sends nothing out', e3.ok && hub.isNewsShared(W) === false && e3.news === undefined && !recapAsked.system.includes('"world"') && itemsOf().length === before && hub.worldNews(W).shared === false, JSON.stringify([e3.ok, e3.reason, e3.news]));
    check('what was sent out before is kept, for when it is switched on again', before === 4 && hub.worldNews(W).events.length === 3);
    hub.setNewsShared(W, true);

    // One event taken out by hand; and a scene deleted takes with it what it sent out.
    const gone = newsNow().items.find(i => i.text === 'Captain Reyes was arrested by the navy.').id;
    check('an event taken out of the world\'s news by hand is gone from it', hub.removeWorldNews(W, gone) === true && hub.removeWorldNews(W, gone) === false && !itemsOf().some(x => x[1].startsWith('Captain Reyes')));
    const del = await hub.deleteScene(W, 's1');
    check('a scene deleted takes back what it sent out; what another story took in of it stays in that story', del.ok && !newsNow().items.some(i => i.story === W && i.scene === 's1') && same(itemsOf().map(x => x[1]), ['A stranger won the pit fight at the Anchor.']) && ledger(W2).length === 2 && hub.worldEntry(W2).memory.stores.dooms_world.clocks.blockade === 2, JSON.stringify([del.ok, del.reason, itemsOf(), ledger(W2)]));

    for (const id of [W, W2]) for (const sc of hub.worldEntry(id).scenes.filter(x => x.status === 'open')) hub.setSceneAside(id, sc.id);
    extensionSettings.lorebook = lbWas;
    extensionSettings.liveWorld.pack = packWas;
    extensionSettings.hub.sceneCards = cardsWas;
    hub.__setOpenersTransport(null);
    hub.__setGapTransport(null);
    hub.__setRecapTransport(null);
}

console.log('\n§39 a scene chat that did not load (D237)');
{
    // A scene of the store whose chat is a file under a card SillyTavern lists.
    let pick = null;
    for (const [wid, e] of Object.entries(extensionSettings.hub.worlds)) {
        for (const s of e.scenes) {
            const card = s.card || e.card;
            const index = ctxTarget.characters.findIndex(c => c && c.avatar === card);
            if (!s.gone && s.chat && files.has(s.chat) && index >= 0 && files.get(s.chat).messages.length >= 2) { pick = { wid, s, index }; break; }
        }
        if (pick) break;
    }
    check('a scene with a played chat is there to try it on', !!pick);
    if (pick) {
        const rec = () => extensionSettings.hub.worlds[pick.wid].scenes.find(x => x.id === pick.s.id);
        ctxTarget.characterId = pick.index;
        const header = files.get(pick.s.chat).header;
        header.chat_metadata = { ...header.chat_metadata, integrity: header.chat_metadata.integrity || 'loaded-whole' };    // SillyTavern gives every chat it loads one
        await openFile(pick.s.chat);
        const n = chat.filter(m => typeof m.mes === 'string').length;
        check('a whole load keeps how many messages the scene\'s chat holds on its record', meta.integrity && rec().messages === n, JSON.stringify([n, rec().messages]));

        // SillyTavern's load failed: the chat emptied, the metadata {} with no integrity, the chat announced.
        const reloads = [];
        const reloadWas = ctxTarget.reloadCurrentChat;
        ctxTarget.reloadCurrentChat = async () => { reloads.push(ctxTarget.chatId); };
        const shown = [];
        globalThis.toastr = { warning: (m) => shown.push(['warning', m]), error: (m) => shown.push(['error', m]), info: () => {}, success: () => {} };
        const immediateBefore = saves.immediate;
        resetMeta();
        chat.length = 0;
        await loaders();
        await wait(5);
        check('the scene that came up empty is loaded again once, and the player told', reloads.length === 1 && reloads[0] === pick.s.chat && shown.length === 1 && shown[0][0] === 'warning');
        check('its record keeps the count, and the hub does not save the empty chat', rec().messages === n && saves.immediate === immediateBefore && files.get(pick.s.chat).messages.length === n);
        resetMeta();
        chat.length = 0;
        await loaders();
        await wait(5);
        check('empty again: no second reload, a lasting warning that names the backups', reloads.length === 1 && shown.length === 2 && shown[1][0] === 'error' && /backups/.test(shown[1][1]));

        // A whole load again: the scene is as it was.
        await openFile(pick.s.chat);
        check('loaded whole again, the chat is as it was and the count the same', !!meta.integrity && chat.length === files.get(pick.s.chat).messages.length && rec().messages === n);
        ctxTarget.reloadCurrentChat = reloadWas;
        globalThis.toastr = anything;
        ctxTarget.characterId = 0;
    }
}

console.log(failures ? `\n${failures} FAILED` : '\nall pass');
process.exit(failures ? 1 : 0);
