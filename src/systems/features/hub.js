/**
 * The Hub (docs/hub-plan.md D113–D133): a world played as many small
 * chats. The store under extensionSettings.hub (a narrator card, a sealed
 * snapshot and the scene records per world), the chat bridge (every
 * SillyTavern call behind one object, read from the context at call time
 * so an older build fails softly and the sandbox stubs one object), the
 * requests (the gap run, the openers, the recap), Start (the file written
 * whole, then opened), End (the recap, Canon over the scene, the advancer,
 * the snapshot), the scene records' moves, /hub and /endscene. The pure
 * parts are src/utils/hub.js; the window is the Atlas (src/systems/ui/atlas.js).
 */
import { getContext } from '../../../../../../extensions.js';
import { chat, chat_metadata, getRequestHeaders, setExtensionPrompt, extension_prompt_types, extension_prompt_roles, user_avatar } from '../../../../../../../script.js';
import { saveChatConditional, chatSaveUnsafe, noteChatLoaded } from '../../core/chatSave.js';
import { sceneForChat, loadedWhole, countMessages } from '../../utils/chatSaveGuard.js';
import * as ST from '../../../../../../../script.js';    // is_send_press read by name: a build without it reads undefined, not a link error
import { getMessageTimeStamp } from '../../../../../../RossAscends-mods.js';
import { SlashCommandParser } from '../../../../../../../scripts/slash-commands/SlashCommandParser.js';
import { SlashCommand } from '../../../../../../../scripts/slash-commands/SlashCommand.js';
import { extensionSettings, lastGeneratedData, committedTrackerData, setLastGeneratedData, setCommittedTrackerData } from '../../core/state.js';
import { generateTrackerExample } from '../generation/promptBuilder.js';
import { notifyQuestsChanged } from '../rendering/quests.js';
import { saveSettings, saveChatData, getActiveKnownCharacters } from '../../core/persistence.js';
import { withBackgroundProfile, BACKGROUND_BUSY, generateWithExternalAPI, waitForBackground, backgroundHolder } from '../generation/apiClient.js';
import { safeGenerateRaw } from '../../utils/responseExtractor.js';
import { sceneFactsFrom } from '../../utils/questCut.js';
import { normalizeNotes, noteForNew, chapterNotes } from '../../utils/authorNotes.js';
import {
    BLANK_PACK_ID, seedWorldState, normalizeWorldState, buildGapPrompt, validateGap, applyGap, parseAdvanceReply, recentChanges,
    placeLabel, placeChain, resolvePlace, liveWorldConfig, sameName, normalizePack,
} from '../../utils/liveWorld.js';
import { buildCanonBlock, normalizeCanon } from '../../utils/canon.js';
import { buildHooksPrompt, parseHooksReply, validateHooks, proposeRound, failRound, setAside as setAsidePureHook, normalizeHooks, emptyHooks, takeHook as takeHookPure, recordTaken } from '../../utils/questHooks.js';
import {
    HUB_META_KEY, hubConfig, normalizeHub, normalizeWorldEntry, gapOf, gapMoves, takeSnapshot, seedStores, personLine, properName, buildBrief,
    buildOpenersPrompt, parseOpenersReply, validateOpeners, openerMessage, sceneTitle, hubMark, readMark, markEnded, sceneHeader,
    sceneFileName, sceneTranscript, buildRecapPrompt, parseRecapReply, ledgerOfReply, sceneCardFields, sceneCardTag, markCardsGone, SCENE_NARRATOR_NAME, lastTrackerFacts, timeReached, presentFromTracker, openSceneOf, openScene, setSceneAside as setAsidePure,
    resumeScene as resumePure, endSceneRecord, reopenScene as reopenPure, sceneByChat, markChatGone, reconcileScenesWithChats,
    lastRecaps, hubStatusLine, describeEndResult, RECAP_BUDGET, removeGoneScene as removeGonePure, canDeleteScene, deleteSceneRecord, isStaleScene, markIsOfFile, sceneTranscriptPages, sceneTranscriptParts, sceneMenuModel, sceneTail, TAIL, renameSceneChat,
    adoptScene, ADOPTED_ID, backupFileName, loreEntries, castLore, standingLore, LORE_BOOKS, sceneLength, sceneIsLong, continuationSeed,
    readConflicts, mergeConflicts, normalizeConflicts, MAX_WRAP, MAX_NOTE, MAX_CAST, MAX_LINE, readPlot, MAX_PLOT,
    openersCount, untouchedLore, loreSample, freshCount, asksForLore, openerLength, replyWarning, wordCount,
    ownWorlds, campaignWorldId, campaignsOf, activeCampaignOf, worldsByCampaign, loreLibraryOn, carryCampaigns, storyCampaignOf, campaignsInWorld, campaignStoryIds,
    cleanBookNames, packOf, entryUntouched, storyIdsOf, heldBackBooks, storyBookBase, nextStoryId, storyOfChat, lastStoryOf, storiesOf, storyPlayedAt,
} from '../../utils/hub.js';
import { normalizeBook, bookIsEmpty } from '../../utils/atlas.js';
import { narratorTexts, countStyle, applyStyle } from '../../utils/styleLaw.js';
import { continuityDraft, readContinuity, stepDraft, draftChanges, applyContinuity, changeCounts, standingLines, threadLines, hasContinuity } from '../../utils/continuity.js';
import { continuityBookName, readBook, planBook, trackWritten, forgetBook, renameBook } from '../../utils/continuityBook.js';
import { diffEntry, undoChanges, areasInWords } from '../../utils/sceneLog.js';
import {
    normalizeNews, newsShared, setNewsShare, readWorldEvents, mergeEvents, cleanEvents, clockChanges, postNews, withdrawNews, restoreNews, removeNewsItem,
    newsDue, stillDue, markTaken, newsLine, newsBriefLine, applyNewsClocks, clockNewsLines, takeNews, newsList,
} from '../../utils/worldNews.js';

export const BRIEF_SLOT = 'dooms-scene-brief';
import { ensureCss } from '../../core/cssLoader.js';
import { isLiveWorldOn, loadPack, getWorldState, getActivePack, saveWorld, adoptWorld, presentNamesFromTracker, moveChatToWorld } from './liveWorld.js';
import { isCanonOn, updateCanon, onCanonChatChanged, canonContextNow, applyCanonReply } from './canon.js';
import { bondsForCarry } from './bonds.js';
import { dialogueConfig, dialogueOf, dialogueText, DIALOGUE } from '../../utils/exampleDialogue.js';
import { resolvePersonaName } from './diceRolls.js';
import { setStoryAnchor, userOfCard } from '../../utils/activeUser.js';
import { premiseOf, setStoryPremise } from '../../utils/storyPremise.js';
import { descriptionFor } from '../../utils/characterWith.js';

export const HUB_CHANGED_EVENT = 'dooms:hub-changed';

let current = null;        // { worldId, mark } for the chat in front when it is a scene, else null
let pending = null;        // a Start prepared and not yet committed
let pendingToken = 0;
let ending = false;
let bridgeOverride = null;
let openersTransport = null;
let recapTransport = null;
let gapTransport = null;
let hooksTransport = null;
let hooksBusyWorld = '';     // the world a hooks request runs for, '' when none
let timing = { idleStepMs: 250, idleMaxMs: 120000, retryMs: 4000, rateMs: 30000, startMaxMs: 300000, readMaxMs: 20000 };    // startMaxMs: how long a Start waits on one request; readMaxMs: on one read of a file or a lorebook (the owner, D220)    // retryMs, rateMs: how long a whole read's failed request waits before its second try (D198)

// ─── Helpers ────────────────────────────────────────────────────────────

function log(message, data = null) {
}

function notify(detail = {}) {
    refreshStoryAnchor();
    refreshStoryBooks();
    try { window.dispatchEvent(new CustomEvent(HUB_CHANGED_EVENT, { detail })); } catch (e) { /* no window (tests) */ }
}

function cfg() {
    return hubConfig(extensionSettings);
}

export function isHubOn() {
    return !!extensionSettings.enabled && isLiveWorldOn();
}

function chatArray() {
    if (Array.isArray(chat)) return chat;
    try { const c = getContext().chat; return Array.isArray(c) ? c : null; } catch (e) { return null; }
}

function meta() {
    if (chat_metadata && typeof chat_metadata === 'object') return chat_metadata;
    try { const m = getContext().chatMetadata; return m && typeof m === 'object' ? m : null; } catch (e) { return null; }
}

function chatId() {
    try { return getContext().chatId; } catch (e) { return undefined; }
}

/** The player under every name the chat may carry (Live World's rule). */
function playerNames() {
    const names = [];
    const add = (v) => { const t = String(v || '').trim(); if (t && !names.some(n => n.toLowerCase() === t.toLowerCase())) names.push(t); };
    try { add(resolvePersonaName()); } catch (e) { /* none */ }
    try { add(getContext().name1); } catch (e) { /* none */ }
    const list = chatArray();
    if (list) for (let i = list.length - 1; i >= 0; i--) { const m = list[i]; if (m && m.is_user) { add(m.name); break; } }
    return names;
}

function factsNow() {
    const f = sceneFactsFrom(lastGeneratedData.infoBox || committedTrackerData.infoBox);
    return { date: f.date || '', time: f.time || '', location: f.location || '' };
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** Waits for the main generation and the background request to finish, up to the timing's limit. */
async function whenIdle(maxMs = timing.idleMaxMs, isStopped = null) {
    const started = Date.now();
    for (;;) {
        if (ST.is_send_press !== true && !backgroundHolder()) return true;
        if (typeof isStopped === 'function' && isStopped()) return false;
        if (Date.now() - started >= maxMs) return false;
        await sleep(timing.idleStepMs);
    }
}

/** A span of time in words, for a wait that was given up on: "5 minutes", "20 seconds". */
const spanWords = (ms) => (ms >= 60000 ? `${Math.round(ms / 60000)} ${Math.round(ms / 60000) === 1 ? 'minute' : 'minutes'}` : `${Math.max(1, Math.round(ms / 1000))} seconds`);

/**
 * Work that is waited on for so long and no longer, or until the wait is
 * stopped (D220): a request that never answers held the Start sheet for
 * good. What the work was doing is left to finish or not by itself; its
 * answer, should one come, goes nowhere. The error says which it was by
 * its `code`: 'timeout' or 'stopped'.
 * @param {Promise<any>|any} work
 * @param {{ ms?: number, stop?: Promise<any>|null, what?: string }} o
 */
function limited(work, { ms = 0, stop = null, what = 'It' } = {}) {
    if (!(ms > 0) && !stop) return Promise.resolve(work);
    return new Promise((yes, no) => {
        let over = false;
        let timer = null;
        const end = (fn, v) => { if (over) return; over = true; if (timer) clearTimeout(timer); fn(v); };
        if (ms > 0) timer = setTimeout(() => end(no, Object.assign(new Error(`${what} did not answer in ${spanWords(ms)}`), { code: 'timeout' })), ms);
        if (stop) Promise.resolve(stop).then(() => end(no, Object.assign(new Error('stopped'), { code: 'stopped' })));
        Promise.resolve(work).then(v => end(yes, v), e => end(no, e));
    });
}

/** A wait that can be ended from outside: `stopped` settles when `stop()` is called. */
function stopper() {
    let fire = () => {};
    const stopped = new Promise(r => { fire = r; });
    return { stopped, stop: () => fire(true) };
}

/**
 * One background request. With `maxMs` it is waited on that long and no
 * longer, and with `stop` until that settles (D220); either way the line
 * is let go of, so the request after it is not held by one that never
 * came back. `onWait` is told when another request has the line first.
 */
async function request(prompt, { transport, label, maxMs = 0, stop = null, onWait = null }) {
    const external = extensionSettings.generationMode === 'external';
    const messages = [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }];
    const run = async () => {
        if (transport) return transport(prompt);
        if (external) return generateWithExternalAPI(messages);
        return safeGenerateRaw({ prompt: messages, quietToLoud: false });
    };
    if (backgroundHolder() && typeof onWait === 'function') { try { onWait(backgroundHolder()); } catch (e) { /* the caller's own */ } }
    await limited(waitForBackground(), { ms: maxMs, stop, what: 'The request before this one' });
    const result = await withBackgroundProfile(() => limited(run(), { ms: maxMs, stop, what: label === 'gap' ? 'The request that moves the world on' : label === 'openers' ? 'The request for the openings' : 'The request' }), { external, label });
    if (result === BACKGROUND_BUSY) return { busy: true, text: '' };
    const text = typeof result === 'string' ? result : (result && typeof result === 'object' && typeof result.text === 'string' ? result.text : String(result ?? ''));
    return { busy: false, text };
}

// ─── The store ──────────────────────────────────────────────────────────

let normalised = false;
function store() {
    if (!normalised || !extensionSettings.hub || typeof extensionSettings.hub !== 'object') {
        // One world, many campaigns (D238): the links are carried over once, the old ones kept first.
        const carried = carryCampaigns(extensionSettings.hub);
        if (carried.changed) keepCampaignLinks(carried.before);
        extensionSettings.hub = normalizeHub(carried.hub);
        normalised = true;
        if (carried.changed && carried.before && (Object.keys(carried.before.worlds).length || Object.keys(carried.before.campaigns).length)) {
            log('the campaigns were carried over to one world, many campaigns', { kept: HUB_LINKS_KEPT });
            try { saveSettings(); } catch (e) { log('settings save failed', String(e && e.message || e)); }
        }
    }
    return extensionSettings.hub;
}

/** Where the campaign links from before the carry-over are kept (D238): each entry's campaign and the campaigns' worlds as they were, to put back by hand if ever needed. */
export const HUB_LINKS_KEPT = 'hubLinksBeforeCampaigns';

/** The links as they were, kept once: a second carry-over never writes over the first one's copy. */
function keepCampaignLinks(before) {
    if (!before || extensionSettings[HUB_LINKS_KEPT]) return;
    extensionSettings[HUB_LINKS_KEPT] = { at: Date.now(), ...JSON.parse(JSON.stringify(before)) };
}

function saveStore(detail) {
    try { saveSettings(); } catch (e) { log('settings save failed', String(e && e.message || e)); }
    notify(detail);
}

/** A copy of the store. */
export function getHubStore() {
    return JSON.parse(JSON.stringify(store()));
}

/** A world's entry, made when missing (never saved by itself). */
function entryOf(worldId) {
    const s = store();
    const id = String(worldId || '').trim();
    if (!id) return null;
    if (!s.worlds[id]) s.worlds[id] = normalizeWorldEntry(null);
    return s.worlds[id];
}

function putEntry(worldId, entry, detail) {
    store().worlds[worldId] = entry;
    saveStore(detail);
}

/** A copy of a world's entry, or null when the world has none. */
export function worldEntry(worldId) {
    const e = store().worlds[String(worldId || '').trim()];
    return e ? JSON.parse(JSON.stringify(e)) : null;
}

/** The campaign a story is part of (D238): kept on the story's own entry. '' when it is in none. */
function campaignIdOf(storyId) {
    return storyCampaignOf(store().worlds, storyId);
}

/**
 * A world's stories (D216), in the order they were begun: each with its
 * name, its scenes, whether a scene of it is being played, and when it
 * was last played.
 */
export function worldStories(packId) {
    const list = bridge().characters();
    return storiesOf(store().worlds, String(packId || ''), (avatar) => { const c = list.find(x => x && x.avatar === avatar); return c ? String(c.name || '') : ''; });
}

/** The story of a world played last; '' when nothing has been played in it. */
export function lastStory(packId) {
    return lastStoryOf(store().worlds, String(packId || ''));
}

/** The story the chat in front belongs to: the scene's, or the one this chat began; '' when it is part of none. */
export function storyInFront() {
    try {
        const cur = currentScene();
        if (cur) return cur.worldId;
        const st = getWorldState();
        const card = chatCard();
        return st && st.pack ? storyOfChat(store().worlds, String(st.pack), chatId(), card ? card.avatar : '') : '';
    } catch (e) { return ''; }
}

/**
 * The story the chat in front is anchored to (D230): the story it belongs
 * to (a scene of it, or the chat it began from), else the story whose
 * narrator card the chat is on. The character card is the anchor: a chat
 * opened on a story's card by hand, with one of the card's own greetings,
 * is read as that story's for who is played, what the story is about and
 * which continuity book is on. It is not one of the story's scenes: only
 * Play as scenes and Start make those. '' when it is anchored to none.
 */
export function anchorStory() {
    try {
        const id = storyInFront();
        if (id) return id;
        const card = chatCard();
        return card ? worldOfCard(card.avatar) : '';
    } catch (e) { return ''; }
}

/**
 * What the chat in front is anchored to (D226, D230), handed to the one
 * rule of who is being played (src/utils/activeUser.js): the narrator card
 * of its story and the chat's own card, to look for a Workshop tie on,
 * and the player the story's memory keeps. With it, what the story is
 * about (D228). Asked again whenever the hub says something changed: the
 * chat in front, a chat taken as a story's beginning, an End.
 */
function refreshStoryAnchor() {
    try {
        const id = anchorStory();
        const e = id ? store().worlds[id] : null;
        const card = chatCard();
        setStoryAnchor({ player: e && e.memory && e.memory.player ? e.memory.player : '', cards: [e && e.card ? e.card : '', card ? card.avatar : ''] });
        setStoryPremise(id ? storyPremiseOf(id) : '');
    } catch (e) { setStoryAnchor(); setStoryPremise(''); }
}

/**
 * Who is played may have changed with nothing of the hub's changing: the
 * persona in use (SillyTavern's settings were saved), or a card tied to a
 * user character in the Workshop. The anchor is read again and the
 * continuity books put right for it (D230).
 */
export function onHubPlayerChanged() {
    refreshStoryAnchor();
    refreshStoryBooks();
}

/** What a story is about (D228): its narrator card's description, with its player for {{user}} (the user character tied to the card, else the one its memory keeps). '' when it has no card, or the card says nothing. */
export function storyPremiseOf(storyId) {
    try {
        const c = cardOf(storyId);
        if (!c) return '';
        const card = bridge().characters()[c.index];
        const e = store().worlds[String(storyId || '')];
        return premiseOf(card, { player: userOfCard(extensionSettings.userCharacters, c.avatar) || (e && e.memory && e.memory.player) || playerNames()[0] || '' });
    } catch (e) { return ''; }
}

/**
 * The continuity books of the campaign's world that are to be off for the
 * chat in front (D227, D230): with a story in front, every other story's;
 * with none, those of stories played as another of the player's
 * characters, and all of them where more than one is left. Nothing is
 * held back with no campaign on.
 */
export function storyBooksHeldBack() {
    try {
        const camp = activeCampaign();
        const world = camp ? campaignWorldId(extensionSettings, camp.id) : '';
        if (!world) return [];
        const users = extensionSettings.userCharacters && typeof extensionSettings.userCharacters === 'object' ? Object.keys(extensionSettings.userCharacters) : [];
        return heldBackBooks(store().worlds, world, anchorStory(), { player: resolvePersonaName() || '', users });
    } catch (e) { return []; }
}

let lastHeld = null;    // the books last held back, joined: the campaign's books are put right only when that changes

/** The campaign's books put right for the chat in front, when the books held back changed (D227). Best effort: a lorebook that cannot be reached leaves them as they were. */
function refreshStoryBooks() {
    const key = storyBooksHeldBack().join('\n');
    const was = lastHeld;
    lastHeld = key;
    if (key === was || (was === null && !key)) return;    // nothing held back, and nothing was: the books are left as the campaign set them
    import('../lorebook/campaignManager.js')
        .then(m => { m.setCampaignHoldBack(storyBooksHeldBack); return m.reconcileActiveCampaignBooks(); })
        .then(r => { if (r && (r.turnedOn || r.turnedOff)) log('the continuity books follow the story in front', r); })
        .catch(e => { lastHeld = null; log('the continuity books could not be switched for the story in front', String(e && e.message || e)); });
}

// ─── The world's one map (D217) ─────────────────────────────────────────
//
// A world's stories share the world as it is built, and its map: the
// markers placed, made and named, the regions, the roads, the land. The
// map is kept by the world's id in the hub's store, not in a chat and not
// in a story's memory, so a marker put down in one story is there in the
// others, between scenes and in every chat of the world.

/** Whether an id is one of the player's own worlds (not the blank one, not the template). */
export function isOwnWorld(packId) {
    const id = String(packId || '');
    return !!id && ownWorlds(extensionSettings)[id] !== undefined;
}

/**
 * The world's map; null when it has none yet. From before the map was the
 * world's: the map of the story played last that has one is taken as it
 * (kept from the next save on).
 */
export function worldMap(packId) {
    const pack = packOf(packId);
    if (!isOwnWorld(pack)) return null;
    const s = store();
    if (!s.maps || typeof s.maps !== 'object') s.maps = {};
    if (s.maps[pack]) return JSON.parse(JSON.stringify(s.maps[pack]));
    const ids = storyIdsOf(s.worlds, pack).sort((a, b) => storyPlayedAt(s.worlds[b]) - storyPlayedAt(s.worlds[a]));
    for (const id of ids) {
        const m = s.worlds[id].memory;
        const b = m && m.stores ? m.stores.dooms_atlas : null;
        if (b && !bookIsEmpty(b)) { s.maps[pack] = normalizeBook(b); return JSON.parse(JSON.stringify(s.maps[pack])); }
    }
    return null;
}

/** The world's map replaced, for all its stories and every chat of it. False for a world that is not the player's own. */
export function setWorldMap(packId, book) {
    const pack = packOf(packId);
    if (!isOwnWorld(pack)) return false;
    const s = store();
    if (!s.maps || typeof s.maps !== 'object') s.maps = {};
    s.maps[pack] = normalizeBook(book);
    saveStore({ source: 'map', world: pack });
    return true;
}

// ─── A world's news between its stories (D235) ───────────────────────────

/** A world's news as it is kept; null where it has none yet (reading makes none). */
function readNews(packId) {
    const s = store();
    const pack = packOf(packId);
    return s.news && typeof s.news === 'object' && s.news[pack] ? s.news[pack] : null;
}

function putNews(packId, news, detail) {
    const s = store();
    if (!s.news || typeof s.news !== 'object') s.news = {};
    s.news[packOf(packId)] = normalizeNews(news);
    saveStore(detail);
}

/** Whether the stories of a story's world share their events (D235): it has two or more, and sharing is not switched off for it. */
export function isNewsShared(storyId) {
    const pack = packOf(storyId);
    if (!pack) return false;
    return newsShared(readNews(pack), storyIdsOf(store().worlds, pack).length);
}

/** The switch for a world: its stories share their events, or keep them to themselves. What was sent out already is kept either way. */
export function setNewsShared(packId, on) {
    const pack = packOf(packId);
    if (!pack) return false;
    putNews(pack, setNewsShare(readNews(pack), on === true), { source: 'news', world: pack });
    return true;
}

/**
 * A world's news for the Atlas (D235), seen from one of its stories:
 * whether its stories share, the events kept (newest first, each with
 * where it came from and whom it has reached), how many clock moves, and
 * how much is due to that story's next scene or still in its future.
 * @returns {{ stories: number, shared: boolean, events: object[], clocks: number, due: number, later: number }}
 */
export function worldNews(storyId) {
    const id = String(storyId || '');
    const pack = packOf(id);
    const news = readNews(pack);
    let stories = [];
    try { stories = worldStories(pack); } catch (e) { stories = []; }
    const entry = store().worlds[id] || null;
    const facts = entry && entry.memory && entry.memory.facts ? entry.memory.facts : { date: '', time: '' };
    const due = newsDue(news, { story: id, date: facts.date, time: facts.time, fresh: !(entry && entry.memory && entry.memory.takenAt > 0) });
    return { stories: stories.length, shared: newsShared(news, stories.length), ...newsList(news, stories), due: due.events.length + due.clocks.length + due.waiting, later: due.later };
}

/** One event taken out of a world's news by hand: it reaches no story it has not reached yet. */
export function removeWorldNews(packId, id) {
    const pack = packOf(packId);
    const r = removeNewsItem(readNews(pack), id);
    if (!r.removed) return false;
    putNews(pack, r.news, { source: 'news', world: pack });
    return true;
}

/** The worlds the hub can play: the user's own (the blank world and the template are not bound). */
export function hubWorldIds() {
    const packs = liveWorldConfig(extensionSettings).customPacks || {};
    return Object.keys(packs).filter(id => id && id !== BLANK_PACK_ID);
}

// This DES starts chapters, so a saved Author's Note can be marked for every new one: the Author's Note window offers
// "Put it in every new chapter" only once this is on (src/utils/authorNotes.js).
chapterNotes.on = true;

// ─── The chat bridge ────────────────────────────────────────────────────

function defaultBridge() {
    const ctx = () => getContext();
    const call = (name, ...args) => { const c = ctx(); if (typeof c[name] !== 'function') throw new Error(`too-old:${name}`); return c[name](...args); };
    const post = async (url, body) => {
        const res = await fetch(url, { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(body) });
        if (!res || !res.ok) throw new Error(`${url} answered ${res ? res.status : 'nothing'}`);
        return res;
    };
    return {
        has: (name) => { try { return typeof ctx()[name] === 'function'; } catch (e) { return false; } },
        characters: () => { try { const c = ctx().characters; return Array.isArray(c) ? c : []; } catch (e) { return []; } },
        characterId: () => { try { return ctx().characterId; } catch (e) { return undefined; } },
        groupId: () => { try { return ctx().groupId; } catch (e) { return undefined; } },
        chatId: () => chatId(),
        name2: () => { try { return String(ctx().name2 || ''); } catch (e) { return ''; } },
        selectCharacterById: (i) => call('selectCharacterById', i),
        openCharacterChat: (file) => call('openCharacterChat', file),
        // SillyTavern is told which card is in front, the way a click on it in its character list tells it (D202). It
        // records that only from its own clicks, not from a card selected for it: without this a reload goes back to
        // the card that was last clicked, not to the scene's.
        setActive: (avatar) => {
            try {
                if (typeof ST.setActiveCharacter !== 'function') return false;
                ST.setActiveCharacter(avatar);
                if (typeof ST.saveSettingsDebounced === 'function') ST.saveSettingsDebounced();
                return true;
            } catch (e) { return false; }
        },
        unshallowCharacter: async (i) => { try { if (typeof ctx().unshallowCharacter === 'function') await ctx().unshallowCharacter(i); } catch (e) { /* an older build */ } },
        getCharacters: async () => { try { if (typeof ctx().getCharacters === 'function') await ctx().getCharacters(); } catch (e) { /* an older build */ } },
        // Not while the chat in front has no messages and did not finish loading: that writes an empty chat over the file (D237).
        saveChat: async () => {
            if (chatSaveUnsafe()) { log('a save was skipped: the chat in front has no messages and did not finish loading'); return; }
            try { if (typeof ctx().saveChat === 'function') return await ctx().saveChat(); } catch (e) { /* fall through */ }
            return saveChatConditional();
        },
        listChats: async (avatar, { metadata = false } = {}) => {
            const res = await post('/api/characters/chats', { avatar_url: avatar, metadata, simple: !metadata });
            const data = await res.json();
            if (!data || typeof data !== 'object' || data.error) return [];    // a card never opened has no chats folder: SillyTavern answers { error: true }
            return (Array.isArray(data) ? data : Object.values(data)).filter(c => c && typeof c === 'object');
        },
        // SillyTavern's own note for new chats (its Author's Note panel's "Default Author's Note").
        defaultNote: () => { try { const v = ctx().extensionSettings?.note?.default; return typeof v === 'string' ? v : ''; } catch (e) { return ''; } },
        saveChatFile: async ({ chName, avatar, fileName, header, messages }) => {
            await post('/api/chats/save', { ch_name: chName, file_name: fileName, chat: [header, ...messages], avatar_url: avatar, force: true });
            return true;
        },
        createCharacter: async (fields) => {
            const res = await post('/api/characters/create', fields);
            return String(await res.text()).trim();
        },
        // A card deleted with its chats (D209: a scene's own card goes when the scene does), by SillyTavern's server route.
        // Not its own deleteCharacter, which closes whatever chat is in front first; so the card must not be the one in
        // front. SillyTavern's list is read again by the caller (getCharacters).
        deleteCharacter: async (avatar) => {
            const c = ctx();
            const list = Array.isArray(c.characters) ? c.characters : [];
            const index = list.findIndex(x => x && x.avatar === avatar);
            const character = index >= 0 ? list[index] : null;
            await post('/api/characters/delete', { avatar_url: avatar, delete_chats: true });
            try {
                if (c.tagMap && typeof c.tagMap === 'object') {
                    const had = Array.isArray(c.tagMap[avatar]) ? c.tagMap[avatar] : [];
                    delete c.tagMap[avatar];
                    // A tag made for a world's scene cards (tagCard) that no card carries any more goes with the last of them.
                    if (Array.isArray(c.tags)) for (const id of had) {
                        const i = c.tags.findIndex(t => t && t.id === id);
                        if (i >= 0 && /: scenes$/.test(String(c.tags[i].name)) && !Object.values(c.tagMap).some(list => Array.isArray(list) && list.includes(id))) c.tags.splice(i, 1);
                    }
                }
            } catch (e) { /* no tags */ }
            try { const types = c.eventTypes || c.event_types; if (character && c.eventSource && types && types.CHARACTER_DELETED) await c.eventSource.emit(types.CHARACTER_DELETED, { id: index, character }); } catch (e) { /* nobody to tell */ }
            try { if (typeof ST.saveSettingsDebounced === 'function') ST.saveSettingsDebounced(); } catch (e) { /* saved later */ }
            return true;
        },
        // A card given a tag, the tag made where there is none of that name, as a closed folder: with SillyTavern's
        // "tags as folders" on, a world's scene cards are one folder in its list and not a card each.
        tagCard: (avatar, name) => {
            try {
                const c = ctx();
                if (!Array.isArray(c.tags) || !c.tagMap || typeof c.tagMap !== 'object' || !avatar || !name) return false;
                let tag = c.tags.find(t => t && String(t.name).toLowerCase() === String(name).toLowerCase());
                if (!tag) {
                    let id = '';
                    try { id = crypto.randomUUID(); } catch (e) { id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`; }
                    tag = { id, name: String(name), folder_type: 'CLOSED', filter_state: 'UNDEFINED', sort_order: Math.max(0, ...c.tags.map(t => Number(t && t.sort_order) || 0)) + 1, is_hidden_on_character_card: false, color: '', color2: '', create_date: Date.now() };
                    c.tags.push(tag);
                }
                const mine = Array.isArray(c.tagMap[avatar]) ? c.tagMap[avatar] : [];
                if (!mine.includes(tag.id)) c.tagMap[avatar] = [...mine, tag.id];
                if (typeof ST.saveSettingsDebounced === 'function') ST.saveSettingsDebounced();
                return true;
            } catch (e) { return false; }
        },
        // No chat in front: SillyTavern's home, as its own Close chat leaves it.
        closeChat: async () => { try { if (typeof ST.closeCurrentChat === 'function') return (await ST.closeCurrentChat()) !== false; } catch (e) { /* stays as it is */ } return false; },
        // A chat's messages read from its file without opening it (D205), as SillyTavern reads one: its server route, by the card's avatar.
        readChat: async ({ chName, avatar, fileName }) => {
            const res = await post('/api/chats/get', { ch_name: chName, file_name: fileName, avatar_url: avatar });
            const data = await res.json();
            return Array.isArray(data) ? data.filter(m => m && typeof m === 'object' && typeof m.mes === 'string') : [];
        },
        // A small file kept among the player's own files on SillyTavern's side (D206: the log of what a scene's End changed).
        // Its upload route takes the text as base64; the file is read back as any user file is.
        saveUserFile: async (name, text) => {
            const bytes = new TextEncoder().encode(String(text));
            let bin = '';
            for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            await post('/api/files/upload', { name, data: btoa(bin) });
            return true;
        },
        readUserFile: async (name) => {
            const res = await fetch(`/user/files/${encodeURIComponent(name)}`, { method: 'GET', headers: getRequestHeaders(), cache: 'no-cache' });
            if (!res || !res.ok) throw new Error(`/user/files/${name} answered ${res ? res.status : 'nothing'}`);
            return res.json();
        },
        deleteUserFile: async (name) => { await post('/api/files/delete', { path: `user/files/${name}` }); return true; },
        // A chat file deleted (D197), as SillyTavern's own chat list deletes one: its server route, by the card's avatar.
        deleteChatFile: async ({ avatar, fileName }) => { await post('/api/chats/delete', { chatfile: `${fileName}.jsonl`, avatar_url: avatar }); return true; },
        // The chat a card opens on, kept on the card itself (SillyTavern does this when the chat a card points at is deleted).
        setCardChat: async ({ avatar, fileName }) => { await post('/api/characters/merge-attributes', { avatar, chat: fileName }); return true; },
        // SillyTavern and its extensions are told a chat is gone, as they are when its own list deletes one.
        chatDeleted: async (fileName) => { try { const c = ctx(); const types = c.eventTypes || c.event_types; if (c.eventSource && types && types.CHAT_DELETED) await c.eventSource.emit(types.CHAT_DELETED, fileName); } catch (e) { /* nobody to tell */ } },
        // A name for a new chat on a card, the way SillyTavern names one.
        freshChatName: (name) => { let stamp = ''; try { const c = ctx(); if (typeof c.humanizedDateTime === 'function') stamp = String(c.humanizedDateTime()); } catch (e) { stamp = ''; } return `${name} - ${stamp || new Date().toISOString().slice(0, 19).replace('T', '@').replace(/:/g, '-')}`; },
        timestamp: () => { try { return getMessageTimeStamp(); } catch (e) { return new Date().toISOString(); } },
        userAvatar: () => { try { return typeof user_avatar === 'string' ? user_avatar : ''; } catch (e) { return ''; } },
        uuid: () => { try { return crypto.randomUUID(); } catch (e) { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`; } },
    };
}

function bridge() {
    return bridgeOverride || defaultBridge();
}

/** Test hook: the SillyTavern calls behind one object (any member left out falls back to the default's). */
export function __setChatBridge(b) {
    bridgeOverride = b && typeof b === 'object' ? { ...defaultBridge(), ...b } : null;
}

export function __setOpenersTransport(fn) { openersTransport = typeof fn === 'function' ? fn : null; }
export function __setRecapTransport(fn) { recapTransport = typeof fn === 'function' ? fn : null; }
export function __setGapTransport(fn) { gapTransport = typeof fn === 'function' ? fn : null; }
export function __setHooksTransport(fn) { hooksTransport = typeof fn === 'function' ? fn : null; }
export function __setHubTiming(t) { timing = { ...timing, ...(t || {}) }; }

/** The card bound to a world: its index, avatar and name; null when none or gone. */
export function cardOf(worldId) {
    const e = store().worlds[String(worldId || '').trim()];
    if (!e || !e.card) return null;
    const list = bridge().characters();
    const index = list.findIndex(c => c && c.avatar === e.card);
    if (index < 0) return null;
    return { index, avatar: e.card, name: String(list[index].name || ''), chat: String(list[index].chat || '') };
}

/**
 * The card a scene's chat is on (D204): the scene's own, where its record
 * names one, else the world's narrator. They differ for the long chat
 * taken as scene 0 of a world that already had a narrator (D114: the
 * world keeps its narrator, the chat stays on its own card), and for the
 * scenes of a world whose narrator was changed since. A chat is under
 * its card's folder and nowhere else: asked for under another card,
 * SillyTavern finds nothing and makes an empty chat of that name there.
 * Null when that card is gone.
 */
export function cardOfScene(worldId, scene) {
    const avatar = scene && scene.card ? String(scene.card) : '';
    if (!avatar) return cardOf(worldId);
    const list = bridge().characters();
    const index = list.findIndex(c => c && c.avatar === avatar);
    if (index < 0) return null;
    return { index, avatar, name: String(list[index].name || ''), chat: String(list[index].chat || '') };
}

/** The world a card narrates, or ''. */
export function worldOfCard(avatar) {
    for (const [id, e] of Object.entries(store().worlds)) if (e.card && e.card === avatar) return id;
    return '';
}

/** Binds a card to a world (D114): one card, one world. */
export function bindCard(worldId, avatar) {
    const id = String(worldId || '').trim();
    const key = String(avatar || '').trim();
    if (!id) return { ok: false, reason: 'no-world' };
    if (!key) return { ok: false, reason: 'no-card' };
    const other = worldOfCard(key);
    if (other && other !== id) return { ok: false, reason: 'bound-elsewhere', world: other };
    const e = entryOf(id);
    if (e.card === key) return { ok: true, changed: false };
    putEntry(id, { ...e, card: key }, { source: 'bind', world: id });
    log(`${id} is narrated by ${key}`);
    return { ok: true, changed: true };
}

export function unbindCard(worldId) {
    const id = String(worldId || '').trim();
    const e = store().worlds[id];
    if (!e || !e.card) return false;
    putEntry(id, { ...e, card: '' }, { source: 'unbind', world: id });
    return true;
}

/**
 * Make a narrator card (D114): a card named after the world, its
 * description the world's and the narrator's template, no greeting, the
 * default avatar; made through SillyTavern's create endpoint with the body
 * its own /char-create sends; then bound.
 */
export async function makeNarratorCard(worldId) {
    const id = String(worldId || '').trim();
    const res = await loadPack(packOf(id));
    if (!res.ok) return { ok: false, reason: 'no-world', errors: res.errors };
    const pack = res.pack;
    const name = `Narrator of ${pack.name}`.slice(0, 80);
    const description = [pack.description ? pack.description : `The narrator of ${pack.name}.`, pack.template ? `\n\n${pack.template}` : '', `\n\nYou narrate the world of ${pack.name}. The player's character is {{user}}. Each chat is one scene; the scene's brief says where it opens, who is there and what came before.`].join('');
    const fields = {
        ch_name: name, description, first_mes: '', personality: '', scenario: '', mes_example: '', creator_notes: `Made by Doom's Enhancement Suite for the world "${pack.name}" (the Hub).`,
        system_prompt: '', post_history_instructions: '', creator: '', character_version: '', tags: [], talkativeness: '0.5', world: '', depth_prompt_prompt: '', depth_prompt_depth: '4', depth_prompt_role: 'system', fav: 'false', alternate_greetings: [], extensions: '{}',
    };
    try {
        const b = bridge();
        const avatarKey = await b.createCharacter(fields);
        if (!avatarKey) return { ok: false, reason: 'create', error: 'SillyTavern returned no card.' };
        const avatar = /\.png$/i.test(avatarKey) ? avatarKey : `${avatarKey}.png`;
        await b.getCharacters();
        const bound = bindCard(id, avatar);
        log(`made the narrator card "${name}" (${avatar})`);
        return { ok: bound.ok, reason: bound.ok ? undefined : bound.reason, avatar, name };
    } catch (e) {
        const error = String(e && e.message || e);
        log('the narrator card could not be made', error);
        return { ok: false, reason: 'create', error };
    }
}

// ─── The chat in front ──────────────────────────────────────────────────

/** Whether the chat in front is a scene (D113: the mark decides, nothing else). */
export function isScene() {
    return !!currentScene();
}

/** The chat in front as a scene: its world, its mark and its record; null when it is not one. */
export function currentScene() {
    const mark = readMark(meta());
    if (!mark) return null;
    if (!markIsOfFile(mark, chatId())) return null;    // a branch or a checkpoint of a scene carries its mark under another name (D113)
    const entry = store().worlds[mark.world] || null;
    const file = chatId();
    const record = entry ? (sceneByChat(entry, file) || entry.scenes.find(s => s.id === mark.scene) || null) : null;
    return { worldId: mark.world, mark, scene: record ? JSON.parse(JSON.stringify(record)) : null, ended: !!mark.endedAt };
}

// ─── A scene's chat that did not load (D237) ────────────────────────────

/** The card in front's avatar ('' for a group or no card). */
function avatarInFront() {
    try {
        const b = bridge();
        if (b.groupId()) return '';
        const card = b.characters()[b.characterId()];
        return card && card.avatar ? String(card.avatar) : '';
    } catch (e) { return ''; }
}

/** The hub's record of the chat in front, found by its card and file (the mark may be what was lost): { worldId, scene } or null. */
function sceneRecordInFront() {
    const id = chatId();
    if (id === undefined) return null;
    return sceneForChat(store(), avatarInFront(), id);
}

/**
 * How many messages a scene's chat holds, kept on its record while the
 * chat is whole (D237): what the save guard and the empty-scene check
 * compare against. Written with the settings, not announced.
 */
function recordSceneCount() {
    try {
        if (!loadedWhole(meta())) return;
        const found = sceneRecordInFront();
        if (!found) return;
        const n = countMessages(chatArray());
        if (found.scene.messages === n || (!found.scene.messages && n === 0)) return;
        if (n > 0) found.scene.messages = n; else delete found.scene.messages;
        saveSettings();
    } catch (e) { log('the chapter\'s message count could not be kept', String(e && e.message || e)); }
}

const reloadTried = new Set();    // the scene chats a failed load was retried for, this session

/**
 * A scene's chat that came up empty because SillyTavern's load of it
 * failed: no `integrity`, no messages, and the hub knows the file as a
 * scene's. The save guard keeps the file on disk as it was; the chat is
 * read again once, and if it fails again the player is told, before
 * anything is written or generated into the empty chat.
 * @returns {boolean} true when the chat in front is such a chat
 */
function checkFailedSceneLoad() {
    if (loadedWhole(meta()) || countMessages(chatArray()) > 0) return false;
    const found = sceneRecordInFront();
    if (!found) return false;
    const id = String(chatId());
    const title = found.scene.title || id;
    const had = found.scene.messages ? `${found.scene.messages} messages` : 'its messages';
    console.warn(`[Dooms Tracker] The chapter chat "${id}" came up empty: SillyTavern's load of it failed (the browser console line before this may say why). Its file on disk still holds ${had}.`);
    log(`chapter ${found.scene.id}: its chat "${id}" came up empty, a failed load`, { world: found.worldId, known: found.scene.messages || 0, retried: reloadTried.has(id) });
    if (!reloadTried.has(id)) {
        reloadTried.add(id);
        try { toastr.warning(`The chapter "${title}" came up empty because its chat did not load. Loading it again.`, 'Chapter', { timeOut: 8000 }); } catch (e) { /* no toastr */ }
        setTimeout(() => {
            try {
                const c = getContext();
                if (String(c.chatId) !== id || ST.is_send_press === true || typeof c.reloadCurrentChat !== 'function') return;
                Promise.resolve(c.reloadCurrentChat()).catch(err => log('the chapter\'s chat could not be loaded again', String(err && err.message || err)));
            } catch (e) { /* no context */ }
        }, 0);
    } else {
        const card = avatarInFront().replace(/\.png$/i, '').toLowerCase();
        try {
            toastr.error(`The chapter "${title}" still came up empty: its chat did not load again. Do not play on in it. Reload the page; if it is still empty, its backups are in data/default-user/backups (chat_${card}_*.jsonl).`, 'Chapter chat did not load', { timeOut: 0, extendedTimeOut: 0, closeButton: true, preventDuplicates: true });
        } catch (e) { /* no toastr */ }
    }
    return true;
}

/** CHAT_CHANGED: the chat in front, a scene or not. */
export function onHubChatChanged() {
    noteChatLoaded();
    try { checkFailedSceneLoad(); } catch (e) { log('the empty-scene check failed', String(e && e.message || e)); }
    recordSceneCount();
    pending = null;
    stripNote = '';
    if (lastEnd && chatId() !== lastEnd.chat) lastEnd = null;    // the last End is put back from its own scene's chat only (D190)
    const mark = extensionSettings.enabled ? readMark(meta()) : null;
    current = mark ? { worldId: mark.world, mark } : null;
    if (!current) setBriefSlot('');
    mountStrip();
    notify({ source: 'chat' });
}

/**
 * CHAT_RENAMED (SillyTavern's own event: the card's avatar, the old and the
 * new file names with their extension): a scene's record follows its
 * file, and the chat in front, reloaded under the new name with the old
 * name in its mark, has its mark rewritten so it is still the scene.
 */
export async function onHubChatRenamed(ev) {
    const e = ev && typeof ev === 'object' ? ev : {};
    const strip = (v) => String(v || '').replace(/\.jsonl$/i, '');
    const oldName = strip(e.oldFileName);
    const newName = strip(e.newFileName);
    if (!oldName || !newName) return;
    const s = store();
    let changed = false;
    for (const [id, entry] of Object.entries(s.worlds)) {
        const named = sceneByChat(entry, oldName);
        if (!named) continue;
        // The chat renamed is the scene's when it is under the scene's card: its own (D204, D209), else the world's narrator.
        const on = named.card || entry.card;
        if (e.avatarId && on && on !== e.avatarId) continue;
        s.worlds[id] = renameSceneChat(entry, oldName, newName).entry;
        changed = true;
    }
    if (changed) saveStore({ source: 'rename' });
    const m = meta();
    const mark = readMark(m);
    if (mark && mark.file && strip(mark.file).toLowerCase() === oldName.toLowerCase() && strip(chatId()).toLowerCase() === newName.toLowerCase()) {
        m[HUB_META_KEY] = { ...m[HUB_META_KEY], file: newName };
        try { await bridge().saveChat(); } catch (err) { log('the renamed mark could not be saved', String(err && err.message || err)); }
        onHubChatChanged();
    }
}

/** CHAT_DELETED (SillyTavern's own event, the chat's name): a scene's chat gone marks its record. */
export function onHubChatDeleted(name) {
    const file = typeof name === 'string' ? name : (name && typeof name === 'object' ? String(name.name || name.file || '') : '');
    if (!file) return;
    const s = store();
    let changed = false;
    for (const [id, e] of Object.entries(s.worlds)) {
        if (!sceneByChat(e, file)) continue;
        s.worlds[id] = markChatGone(e, file).entry;
        changed = true;
    }
    if (changed) saveStore({ source: 'chat-gone' });
}

/**
 * The chat in front flushed before a switch away from it: the tracker's
 * stores rebuilt and written through the conditional save, and any
 * background request landed. Debounced saves are lost on a chat switch.
 */
async function flushChat() {
    if (chatId() === undefined) return true;
    try { await saveChatData({ immediate: true }); } catch (e) { log('the flush failed', String(e && e.message || e)); return false; }
    try { await waitForBackground(); } catch (e) { /* no holder */ }
    return true;
}

/** The last reply's id (Live World's stamp, else Canon's), for the mark's record of what End ran. */
function lastReplyId() {
    const list = chatArray() || [];
    for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (!m || m.is_user || m.is_system) continue;
        return String(m.dooms_world_id || m.dooms_canon_id || `${i}:${String(m.mes || '').length}`);
    }
    return '';
}

// ─── The people's own notes, from the lorebooks (D177) ──────────────────

let loreReader = null;    // test hook: (book) => Promise<the book's data, or null>

/** Test hook: how a lorebook is read, or null for SillyTavern's. With a reader set, a world with no campaign reads no books. */
export function __setLoreReader(fn) {
    loreReader = typeof fn === 'function' ? fn : null;
}

/** The lorebooks a world's scenes take their people from: its campaign's (the Lore Library's), else the books switched on. */
async function booksOf(worldId) {
    const e = store().worlds[String(worldId || '')];
    const lb = extensionSettings.lorebook;
    const of = campaignIdOf(worldId);
    const c = of && lb && lb.campaigns && typeof lb.campaigns === 'object' ? lb.campaigns[of] : null;
    // The world's own continuity book (D189) is not read here: what it holds is given to a scene by itself, as how things stand now.
    const own = e && e.continuity && e.continuity.book ? e.continuity.book.name : '';
    const notOwn = (list) => list.map(String).filter(b => b && b !== own).slice(0, LORE_BOOKS);
    if (c && Array.isArray(c.books) && c.books.length) return notOwn(c.books);
    if (loreReader) return [];
    try { const api = await import('../lorebook/lorebookAPI.js'); return notOwn(api.getActiveWorldNames() || []); } catch (e2) { return []; }
}

/**
 * What the lorebooks hold for a scene (D177): each person's own entry and
 * the entries that are always on. A background request sees no lorebook,
 * so the openings are given these; a book that cannot be read is passed
 * over, and with none read the openings are written as before.
 * @returns {Promise<{ lore: Array<{ name: string, text: string }>, standing: string, found: string[], missing: string[], books: string[], entries: object[] }>}
 */
async function sceneLore(worldId, names, players = [], { onBook = null } = {}) {
    const out = { lore: [], standing: '', found: [], missing: [], books: [], entries: [] };
    try {
        const books = await booksOf(worldId);
        const entries = [];
        for (const [at, book] of books.entries()) {
            // Which book is being read, for a sheet that shows its progress.
            if (typeof onBook === 'function') { try { onBook(at + 1, books.length, book); } catch (e) { /* the caller's own */ } }
            try {
                // A book that does not answer is passed over like one that cannot be read (D220).
                const data = await limited(loreReader ? loreReader(book) : (async () => (await import('../lorebook/lorebookAPI.js')).loadWorldData(book, true))(), { ms: timing.readMaxMs, what: `The lorebook "${book}"` });
                if (data) { entries.push(...loreEntries(book, data)); out.books.push(book); }
            } catch (e) { log(`the lorebook "${book}" could not be read`, String(e && e.message || e)); }
        }
        if (!entries.length) return out;
        out.entries = entries;    // all of them, for the ones the story has not touched (D223)
        const cast = castLore(entries, names);
        // The player's own entry, when there is room for it: who they are matters to how a scene opens on them.
        const left = Math.max(0, 10000 - cast.found.reduce((n, f) => n + f.text.length, 0));
        const mine = players.length && left >= 400 ? castLore(entries.filter(x => !cast.found.some(f => f.title === x.title && f.book === x.book)), players.slice(0, 1), { total: Math.min(left, 2000), perPerson: 2000 }) : { found: [] };
        out.lore = [...cast.found, ...mine.found].map(f => ({ name: f.name, text: f.text }));
        out.found = cast.found.map(f => f.name);
        out.missing = cast.missing;
        out.standing = standingLore(entries);
    } catch (e) { log('the lorebooks could not be read for the chapter', String(e && e.message || e)); }
    return out;
}

// ─── The continuity book (D170, D189) ───────────────────────────────────

let bookApi = null;    // test hook: how a lorebook is listed, read, made, written and filed

/** Test hook: the lorebook's own doings ({ names, load, save, create, entry, active, file }), or null for SillyTavern's. */
export function __setBookApi(api) {
    bookApi = api && typeof api === 'object' ? api : null;
}

function defaultBookApi() {
    const lib = () => import('../lorebook/lorebookAPI.js');
    return {
        names: async () => { const list = (await lib()).getAllWorldNames(); return Array.isArray(list) ? list.filter(n => typeof n === 'string') : []; },
        load: async (name) => (await lib()).loadWorldData(name, true),
        save: async (name, data) => (await lib()).saveWorldData(name, data),
        create: async (name) => (await lib()).createNewWorld(name),
        entry: async (name, data) => (await lib()).createEntry(name, data),
        active: async (name) => (await lib()).isWorldActive(name),
        remove: async (name, data, uid) => { await (await lib()).deleteEntry(data, uid); if (data && data.entries) delete data.entries[uid]; },
        // Filed with the world's campaign, so it is switched on with the campaign's other books; a world with no campaign has it switched on by itself.
        file: async (campaignId, name) => {
            const lb = extensionSettings.lorebook;
            if (campaignId && lb && lb.campaigns && lb.campaigns[campaignId]) {
                const cm = await import('../lorebook/campaignManager.js');
                cm.addBookToCampaign(campaignId, name);
                await cm.queueReconcile();
            } else await (await lib()).activateWorld(name);
        },
        // A world that leaves a campaign takes its book out of the campaign's books (D213).
        unfile: async (campaignId, name) => {
            const lb = extensionSettings.lorebook;
            if (!campaignId || !lb || !lb.campaigns || !lb.campaigns[campaignId]) return;
            const cm = await import('../lorebook/campaignManager.js');
            cm.removeBookFromCampaign(campaignId, name);
            await cm.queueReconcile();
        },
    };
}
const books = () => bookApi || defaultBookApi();
const BOOK_WAIT_MS = 20000;    // a lorebook that does not answer does not hold up an End
/** A step of the book's, given up on when it takes too long: what it was doing is left to finish or not by itself. */
const bookStep = (work) => Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error('the lorebook did not answer in time')), BOOK_WAIT_MS))]);

/**
 * What the world's continuity book says that its continuity does not
 * (D189), taken in: an entry the player changed by hand is how things
 * stand, an entry they deleted is let go. Run before the continuity is
 * read (an End, a Start). A book that is gone is forgotten (a new one is
 * written at the next End); one that cannot be read changes nothing.
 */
async function syncFromBook(worldId) {
    const entry = store().worlds[String(worldId || '')];
    const track = entry && entry.continuity ? entry.continuity.book : null;
    if (!track) return null;
    try {
        const api = books();
        const names = await bookStep(api.names());
        if (!Array.isArray(names)) return null;
        if (!names.includes(track.name)) {
            putEntry(worldId, { ...entryOf(worldId), continuity: forgetBook(entry.continuity) }, { source: 'book', world: worldId });
            log(`the continuity book "${track.name}" is gone; a new one is written at the next End`);
            return null;
        }
        const data = await bookStep(api.load(track.name));
        if (!data) return null;
        const r = readBook(entry.continuity, data);
        if (r.changed) {
            putEntry(worldId, { ...entryOf(worldId), continuity: r.cont }, { source: 'book', world: worldId });
            log('the continuity book was changed by hand; what it says is taken', r.adopted);
        }
        return r.adopted;
    } catch (e) {
        log('the continuity book could not be read', String(e && e.message || e));
        return null;
    }
}

/**
 * The world's continuity written to its book (D189): the book made when
 * the world has none (named after its campaign and filed with it, so it
 * is on when the campaign is), an entry made for each person who has
 * none, the text changed where a standing has moved on, the threads'
 * entry kept up. Only texts DES wrote are written; `syncFromBook` runs
 * first, so nothing the player changed is written over unseen.
 * @returns {Promise<{ state: 'off'|'ok'|'failed', name?: string, made?: boolean, written?: number, error?: string }>}
 */
async function mirrorBook(worldId, { force = false } = {}) {
    const first = entryOf(worldId);
    if (!hasContinuity(first.continuity) && !first.continuity.book) return { state: 'off' };
    try {
        return await bookStep(writeBook(worldId, { force }));
    } catch (e) {
        const error = String(e && e.message || e);
        log('the continuity book could not be written', error);
        return { state: 'failed', error };
    }
}

async function writeBook(worldId, { force = false } = {}) {
    {
        // Forced (D206): the continuity was just put back to an earlier state and is what the book is to say; the book is not read into it first.
        if (!force) await syncFromBook(worldId);
        const entry = entryOf(worldId);
        let cont = entry.continuity;
        const api = books();
        const names = await api.names();
        if (!Array.isArray(names)) throw new Error('the lorebooks could not be listed');
        let name = cont.book ? cont.book.name : '';
        let made = false;
        if (!name || !names.includes(name)) {
            if (!name) {
                const lb = extensionSettings.lorebook;
                const camp = campaignIdOf(worldId) && lb && lb.campaigns ? lb.campaigns[campaignIdOf(worldId)] : null;
                const res = camp ? null : await loadPack(packOf(worldId));
                const wanted = continuityBookName(storyBookBase(camp ? camp.name : (res && res.ok ? res.pack.name : packOf(worldId)), worldId, entry));    // a later story's book says whose it is (D227)
                name = wanted;
                for (let n = 2; n < 100 && names.includes(name); n++) name = `${wanted} ${n}`;    // a book of that name that is not this world's is left alone
                if (names.includes(name)) throw new Error(`no free name for the book ("${wanted}")`);
            }
            await api.create(name);
            await api.file(campaignIdOf(worldId), name);
            cont = forgetBook(cont);
            made = true;
        }
        const data = await api.load(name);
        if (!data) throw new Error(`the lorebook "${name}" could not be read`);
        if (!data.entries || typeof data.entries !== 'object') data.entries = {};
        const plan = planBook(cont, data, { force });
        const written = [];
        const undo = { name, made, created: [], texts: [] };    // what this writing changed in the book: the entries it made, and the texts it replaced
        for (const op of plan.ops) {
            if (op.op === 'create') {
                const made1 = await api.entry(name, data);
                if (!made1 || !Number.isInteger(made1.uid)) continue;
                Object.assign(made1, { ...op.fields, key: op.fields.key.slice(), addMemo: true });
                written.push({ who: op.who, uid: made1.uid, content: op.fields.content });
                undo.created.push(made1.uid);
            } else if (data.entries[op.uid]) {
                undo.texts.push({ uid: op.uid, content: String(data.entries[op.uid].content ?? '') });
                data.entries[op.uid].content = op.content;
                written.push({ who: op.who, uid: op.uid, content: op.content });
            }
        }
        if (written.length) await api.save(name, data);
        putEntry(worldId, { ...entryOf(worldId), continuity: trackWritten(cont, name, written) }, { source: 'book', world: worldId });
        log(`the continuity book "${name}" ${made ? 'made and ' : ''}written`, { entries: written.length });
        return { state: 'ok', name, made, written: written.length, undo };
    }
}

/** Whether the world's continuity book is there and switched on: then SillyTavern's own World Info carries it into every reply, and a scene's brief need not. */
async function bookIsLive(worldId) {
    const entry = store().worlds[String(worldId || '')];
    const track = entry && entry.continuity ? entry.continuity.book : null;
    if (!track) return false;
    try { const api = books(); const names = await bookStep(api.names()); return Array.isArray(names) && names.includes(track.name) && (await bookStep(api.active(track.name))) === true; } catch (e) { return false; }
}

/** The name of a world's continuity book, '' when it has none yet. */
export function continuityBookOf(worldId) {
    const entry = store().worlds[String(worldId || '')];
    return entry && entry.continuity && entry.continuity.book ? entry.continuity.book.name : '';
}

/** A lorebook renamed in the Lore Library: a world whose continuity book it is follows the name. */
export function onHubBookRenamed(oldName, newName) {
    for (const [id, e] of Object.entries(store().worlds)) {
        if (e && e.continuity && e.continuity.book && e.continuity.book.name === oldName) putEntry(id, { ...entryOf(id), continuity: renameBook(e.continuity, newName) }, { source: 'book', world: id });
    }
}

/** A lorebook deleted in the Lore Library: a world whose continuity book it was forgets it (its continuity stays; the next End writes a new book). */
export function onHubBookDeleted(name) {
    for (const [id, e] of Object.entries(store().worlds)) {
        if (e && e.continuity && e.continuity.book && e.continuity.book.name === name) putEntry(id, { ...entryOf(id), continuity: forgetBook(e.continuity) }, { source: 'book', world: id });
    }
}

// ─── A scene's own narrator card (D209) ─────────────────────────────────

/**
 * The card for a scene, made through SillyTavern's create endpoint as
 * Make a narrator card makes one: blank but for the line that says what
 * it is, the scene's openings its greetings, a note of which scene it is
 * for, and the world's tag. SillyTavern's list is read again so the card
 * is among its characters.
 * @returns {Promise<{ ok: boolean, error?: string, card?: { index: number, avatar: string, name: string, chat: string } }>}
 */
async function makeSceneCard({ pack, sceneNo, title, place, date, openers }) {
    const f = sceneCardFields({ world: pack.name, sceneNo, title, place, date, openers });
    const fields = {
        ch_name: f.name, description: f.description, first_mes: f.first_mes, personality: '', scenario: '', mes_example: '', creator_notes: f.creator_notes,
        system_prompt: '', post_history_instructions: '', creator: '', character_version: '', tags: [], talkativeness: '0.5', world: '', depth_prompt_prompt: '', depth_prompt_depth: '4', depth_prompt_role: 'system', fav: 'false', alternate_greetings: f.alternate_greetings, extensions: '{}',
    };
    try {
        const b = bridge();
        const key = await b.createCharacter(fields);
        if (!key) return { ok: false, error: 'SillyTavern returned no card.' };
        const avatar = /\.png$/i.test(key) ? key : `${key}.png`;
        b.tagCard(avatar, sceneCardTag(pack.name));
        await b.getCharacters();
        const list = b.characters();
        const index = list.findIndex(c => c && c.avatar === avatar);
        if (index < 0) return { ok: false, error: `SillyTavern made the card (${avatar}) and does not list it.` };
        log(`made the narrator card for chapter ${sceneNo} (${avatar})`);
        return { ok: true, card: { index, avatar, name: String(list[index].name || f.name), chat: String(list[index].chat || '') } };
    } catch (e) {
        const error = String(e && e.message || e);
        log('the chapter\'s narrator card could not be made', error);
        return { ok: false, error };
    }
}

/**
 * A scene's own card deleted, with whatever chats are on it. Never the
 * card in front: SillyTavern reloads the page when the card in front is
 * gone from its list. True when it is gone (or was already).
 */
async function dropSceneCard(avatar) {
    const b = bridge();
    const list = b.characters();
    const index = list.findIndex(c => c && c.avatar === avatar);
    if (index < 0) return true;
    if (String(b.characterId()) === String(index) && !b.groupId()) { log(`the chapter's card ${avatar} is in front and is not deleted`); return false; }
    try {
        await b.deleteCharacter(avatar);
        await b.getCharacters();
        return true;
    } catch (e) {
        log('the chapter\'s narrator card could not be deleted', String(e && e.message || e));
        return false;
    }
}

// ─── Start (D117, D118, D119) ───────────────────────────────────────────

function guardStart(worldId) {
    if (!isHubOn()) return { ok: false, reason: 'off' };
    if (ST.is_send_press === true) return { ok: false, reason: 'busy' };
    const id = String(worldId || '').trim();
    if (!id) return { ok: false, reason: 'no-world' };
    const b = bridge();
    for (const name of ['selectCharacterById', 'openCharacterChat']) if (!b.has(name)) return { ok: false, reason: 'too-old', missing: name };
    const e = store().worlds[id];
    // A card of its own for every scene (D209): none is needed beforehand, the Start makes it. Otherwise the scene is a
    // chat on the world's one narrator card (D114), which has to be there.
    const own = cfg().sceneCards;
    if (!own && (!e || !e.card)) return { ok: false, reason: 'no-card' };
    const card = own ? { index: -1, avatar: '', name: SCENE_NARRATOR_NAME, chat: '', fresh: true } : cardOf(id);
    if (!card) return { ok: false, reason: 'card-gone' };
    const open = e ? openSceneOf(e) : null;
    if (open && !open.gone) return { ok: false, reason: 'scene-open', scene: JSON.parse(JSON.stringify(open)) };
    return { ok: true, id, entry: e || normalizeWorldEntry(null), card };
}

/** A place's own label (not the path the Map window prints). */
function labelOf(pack, placeId) {
    const id = resolvePlace(pack, placeId);
    const p = id ? pack.places.find(x => x.id === id) : null;
    return p ? p.label : placeLabel(pack, placeId);
}

/** The region (the top-level place) of a place of the pack; '' for a place the pack does not name. */
function regionOf(pack, placeId) {
    const id = resolvePlace(pack, placeId);
    const chain = placeChain(pack, id);    // root first
    if (!chain.length) return '';
    const top = chain[0];
    return top && top.id !== id ? top.label : '';
}

/** Every spelling of a name the story has: the world's known people first, then the Workshop's characters. */
function knownSpellings(worldState) {
    const keys = (o) => (o && typeof o === 'object' ? Object.keys(o) : []);
    let chat = {};
    try { chat = getActiveKnownCharacters() || {}; } catch (e) { chat = {}; }
    return [...keys(worldState && worldState.known), ...keys(extensionSettings.knownCharacters), ...keys(chat), ...keys(extensionSettings.characterInjection), ...keys(extensionSettings.campaignBaseShadow)];
}

/** The people's lines for the brief and the openers: the Workshop's description (one for everyone: D246), else the tier the world knows them by. */
function castLines(names, worldState) {
    const inj = extensionSettings.characterInjection && typeof extensionSettings.characterInjection === 'object' ? extensionSettings.characterInjection : {};
    const sides = extensionSettings.characterWith && typeof extensionSettings.characterWith === 'object' ? extensionSettings.characterWith : {};
    const playedAs = resolvePersonaName() || '';
    return names.map(name => {
        // The stores are keyed as the Workshop spells a name; a scene's cast is as the story does (accents, a longer form).
        const key = Object.keys(inj).find(k => sameName(k, name)) || Object.keys(sides).find(k => sameName(k, name)) || name;
        const description = descriptionFor(extensionSettings, key, playedAs);
        const tier = worldState && worldState.known ? (worldState.known[name] || Object.entries(worldState.known).find(([k]) => sameName(k, name))?.[1] || '') : '';
        return { name, line: personLine(name, { description, tier }) };
    });
}

/** The head of a lorebook entry as a person's line in the brief: its first sentence or two, within a line's length. */
const cutLine = (text) => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > MAX_LINE ? `${t.slice(0, MAX_LINE - 1).replace(/\s+\S*$/, '')}…` : t; };

/** The world's memory for a Start: the snapshot, or a first seed from the pack. */
function memoryFor(entry, pack, worldId) {
    if (entry.memory && entry.memory.stores && entry.memory.stores.dooms_world) return entry.memory;
    const state = seedWorldState(pack, { name: '' });
    state.pack = packOf(worldId);    // the story's world (D216)
    return { v: 1, takenAt: 0, scene: '', stores: { ...(entry.memory && entry.memory.stores ? entry.memory.stores : {}), dooms_world: state }, facts: entry.memory && entry.memory.facts ? entry.memory.facts : { date: '', time: '', location: '', weather: '' } };
}

/**
 * The world moves by the gap (§5.3): one run over the snapshot's world
 * state with no chat behind it; the snapshot takes the result. Nothing is
 * written when the reply breaks a rule, the request fails or the line is
 * busy; Start goes on either way.
 */
async function moveWorldByGap(worldId, pack, memory, gap, recaps, { mode = 'between', from = '', to = '', maxMs = 0, stop = null, onWait = null } = {}) {
    const state = normalizeWorldState(memory.stores.dooms_world);
    const lw = liveWorldConfig(extensionSettings);
    const players = playerNames();
    const prompt = buildGapPrompt({ pack, state, facts: memory.facts, gap: gap.words, recaps, maxStep: lw.maxStep, spoilerFree: lw.spoilerFree, player: players, mode, from, to, premise: storyPremiseOf(worldId) });
    log(mode === 'after' ? 'the world moves for the chapter just ended' : `the world moves by "${gap.words}" before the chapter`, { world: worldId });
    try {
        const r = await request(prompt, { transport: gapTransport, label: 'gap', maxMs, stop, onWait });
        if (r.busy) return { ok: false, reason: 'busy' };
        const v = validateGap(parseAdvanceReply(r.text), pack, state, { maxStep: lw.maxStep, player: players });
        if (!v.ok) { log('the gap run was discarded', v.errors); return { ok: false, reason: 'invalid', errors: v.errors }; }
        const next = applyGap(state, v.clean, pack, { facts: memory.facts, ranAt: Date.now() });
        const facts = { ...memory.facts, ...(v.clean.now ? { date: v.clean.now.date, time: v.clean.now.time } : {}) };
        return { ok: true, memory: { ...memory, stores: { ...memory.stores, dooms_world: next }, facts }, clean: v.clean };
    } catch (e) {
        const error = String(e && e.message || e);
        log('the gap run failed', error);
        return { ok: false, reason: 'error', error };
    }
}

/**
 * A Start prepared (D117): the guards, the world moved by the gap, the
 * openers asked. Returns what the picker shows; commitScene writes the
 * file and opens it. One pending Start at a time.
 * @param {{ worldId: string, seed?: object, place?: { id?: string, label?: string }, cast?: string[], gap?: { id: string, words?: string }, note?: string, hookId?: string }} args
 */
/**
 * The last lines of the scene a new one follows (D205), as they were
 * played: the scene it goes on from where the Start names one (Go on from
 * here, Continue fresh), else the scene whose End made the world's
 * memory (scene 0, the long chat, when no scene has been played yet),
 * else the last one that ended. Its messages are the chat in front where
 * that is the scene, else read from its file on the card its chat is on.
 * Fifteen messages when the scene opens right after, eight when time has
 * passed. Nothing where the chat cannot be read: the record stands alone.
 * @returns {Promise<{ text: string, messages: number, scene: string }>}
 */
/**
 * Where a scene opens once its openings are written (D218). The player's
 * own words come first: where they put the scene somewhere other than
 * the place the sheet gave, the request answers with that place, and the
 * scene is there: a place of the world or of its map when it has one of
 * that name, else a place of that name on no map yet.
 */
function placeBy(pack, given, said) {
    const name = String(said || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name) return given;
    // The same place said another way ("Jack's safe house, the bedroom" for "Jack's safehouse") is the place given: the two
    // share a word of substance. Only a place that is plainly another takes its place.
    const words = (t) => new Set(String(t || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 4 && !['with', 'from', 'that', 'this', 'near', 'room', 'house', 'street', 'place'].includes(w)));
    const a = words(name);
    if (given.label && (sameName(name, given.label) || [...words(given.label)].some(w => a.has(w)))) return given;
    const own = (pack && Array.isArray(pack.places) ? pack.places : []).find(x => x && sameName(x.label, name));
    if (own) return { id: own.id, label: own.label, region: regionOf(pack, own.id) };
    let pin = null;
    try { const map = worldMap(pack.id); pin = map ? map.made.find(x => sameName(x.label, name)) : null; } catch (e) { pin = null; }
    return pin ? { id: pin.id, label: pin.label, region: '' } : { id: '', label: name, region: '' };
}

/** The scene a Start goes on from (D205): the one it names, else the one whose End made the world's memory, else the last that ended; null when its chat is gone. */
function sceneBefore(entry, seed) {
    const named = seed && typeof seed === 'object' && seed.kind === 'scene' && seed.id ? String(seed.id) : '';
    const made = entry && entry.memory && entry.memory.scene ? String(entry.memory.scene) : '';
    const scenes = entry && Array.isArray(entry.scenes) ? entry.scenes : [];
    const ok = (x) => !!x && !x.gone && !!x.chat;
    return [scenes.find(x => x.id === named), scenes.find(x => x.id === made), scenes.slice().reverse().find(x => x.status === 'ended')].find(ok) || null;
}

/** Whether a card's chat of that name is the one in front. */
function chatInFront(card, file) {
    const b = bridge();
    const same = (a, c) => String(a || '').replace(/\.jsonl$/i, '').toLowerCase() === String(c || '').replace(/\.jsonl$/i, '').toLowerCase();
    return !!card && String(b.characterId()) === String(card.index) && !b.groupId() && same(chatId(), file);
}

/** Who the tracker of a world's memory had present, and how: the tracker as the memory's End read it. */
function memoryPresent(memory) {
    const t = memory && memory.stores && memory.stores.dooms_tracker;
    const d = t && typeof t === 'object' ? (t.lastGeneratedData && t.lastGeneratedData.characterThoughts ? t.lastGeneratedData : t.committedTrackerData) : null;
    return d && d.characterThoughts ? presentFromTracker(d.characterThoughts) : [];
}

/**
 * The people the tracker had present when the scene before stopped
 * (D211), by name and never the player: who the Start sheet ticks to
 * begin with. Read without a request: from the last reply of the chat in
 * front when that chat is the scene before, else from the world's memory
 * when the scene before is the one whose End made it. Empty where neither
 * can say (the openings are still told, once the scene's file is read).
 * @returns {string[]}
 */
export function lastScenePresent(worldId, seed = null) {
    try {
        const id = String(worldId || '').trim();
        const e = id ? store().worlds[id] : null;
        if (!e) return [];
        const players = playerNames();
        const names = (list) => list.map(p => p.name).filter(n => !players.some(p => sameName(p, n)));
        const s = sceneBefore(e, seed);
        if (s && chatInFront(cardOfScene(id, s), s.chat)) {
            const f = lastTrackerFacts(chatArray() || []);
            if (f && !f.back && f.present) return names(f.present);
        }
        const ofMemory = !!(s && e.memory && e.memory.scene === s.id);
        return ofMemory ? names(memoryPresent(e.memory)) : [];
    } catch (err) {
        return [];
    }
}

async function lastLinesFor(worldId, entry, seed, gap, players) {
    const none = { text: '', messages: 0, scene: '', facts: null };
    try {
        const s = sceneBefore(entry, seed);
        if (!s) return none;
        const card = cardOfScene(worldId, s);
        if (!card) return { ...none, scene: s.id };
        const b = bridge();
        const inFront = chatInFront(card, s.chat);
        const messages = inFront ? (chatArray() || []) : await limited(b.readChat({ chName: card.name, avatar: card.avatar, fileName: s.chat }), { ms: timing.readMaxMs, what: 'The chat of the chapter before' });
        const t = sceneTail(messages, { count: gap && gap.id === 'now' ? TAIL.now : TAIL.later, persona: players[0] || 'Player' });
        // The tracker as it stood at the last of those messages (D210): the lines have their tracker blocks taken out, so
        // the time of day and the weather they were played in are read from the message's own copy of the tracker.
        return { text: t.text, messages: t.messages, scene: s.id, facts: lastTrackerFacts(messages) };
    } catch (e) {
        log('the last lines of the chapter before could not be read; the openings are written from its record', String(e && e.message || e));
        return none;
    }
}

let startWait = null;      // the wait of the Start being prepared or asked again, for a Stop to end (D220)

/**
 * A Start prepared. It never throws and never waits for good (D220): a
 * step that does not answer in time, or that fails, is said by its
 * `reason` ('timeout', 'error') with what it was, and a Start stopped
 * meanwhile is 'cancelled'. `onStep` is told what is being done
 * ({ step: 'world'|'gap'|'lore'|'book'|'lines'|'line'|'openers', words?, count? }),
 * for the sheet to say while it waits. `count` is how many openings are
 * asked for (D221) and `length` how long each is (D224); what was last
 * chosen where none is given.
 */
export async function prepareScene(args = {}) {
    try {
        return await prepareSceneRun(args);
    } catch (e) {
        const error = String(e && e.message || e);
        if (e && e.code === 'stopped') return { ok: false, reason: 'cancelled' };
        log('the Start could not be prepared', error);
        return { ok: false, reason: e && e.code === 'timeout' ? 'timeout' : 'error', error };
    }
}

async function prepareSceneRun({ worldId, seed = null, place = null, cast = [], gap = null, note = '', hookId = '', count = 0, length = '', onStep = null } = {}) {
    const say = (step, more = {}) => { if (typeof onStep === 'function') { try { onStep({ step, ...more }); } catch (e) { /* the sheet's own */ } } };
    const g = guardStart(worldId);
    if (!g.ok) return g;
    const token = ++pendingToken;
    pending = null;
    if (startWait) startWait.stop();
    const wait = stopper();
    startWait = wait;
    // One request is waited on so long and no longer, and a Stop ends the wait at once (D220). While another request has
    // the line the sheet says so, and says the step again once the line is free.
    const lim = (step, more = {}) => ({ maxMs: timing.startMaxMs, stop: wait.stopped, onWait: (holder) => say(holder ? 'line' : step, holder ? {} : more) });
    const n = openersCount(count || cfg().openers);
    const len = openerLength(length || cfg().openerLength);    // how long each opening is (D224): as chosen, else as last chosen
    say('world');
    const res = await limited(loadPack(packOf(g.id)), { ms: timing.readMaxMs, stop: wait.stopped, what: 'The world' });
    if (token !== pendingToken) return { ok: false, reason: 'cancelled' };
    if (!res.ok) return { ok: false, reason: 'no-world', errors: res.errors };
    const pack = res.pack;
    const theGap = gapOf(gap && gap.id, gap && gap.words);
    let memory = memoryFor(g.entry, pack, g.id);
    const stoodAt = memory.facts;    // the world's date, time and weather as the last End left them, before any gap moves them on
    const recaps = lastRecaps(g.entry, 2);
    const notes = [];
    let movedMemory = null;    // the gap run's result is held with the Start and written with the record (a Start backed out of moves nothing)
    // A world no scene has ended in is not moved before its first: a memory a hooks round made (takenAt 0) is not one an End wrote.
    if (gapMoves(theGap) && g.entry.memory && g.entry.memory.takenAt > 0) {
        say('gap', { words: theGap.words });
        const moved = await moveWorldByGap(g.id, pack, memory, theGap, recaps, lim('gap', { words: theGap.words }));
        if (token !== pendingToken) return { ok: false, reason: 'cancelled' };
        if (moved.ok) { memory = moved.memory; movedMemory = moved.memory; }
        else notes.push(`The world did not move for the gap (${moved.reason}${moved.errors ? `: ${moved.errors.join(' ')}` : moved.error ? `: ${moved.error}` : ''}).`);
    }
    const worldState = normalizeWorldState(memory.stores.dooms_world);
    // The news of the world's other stories (D235): what their scenes sent out, has not reached this story and is not in
    // its future by the date this scene opens at. Held with the Start and taken in with the record, as the gap run is.
    const due = isNewsShared(g.id) ? newsDue(readNews(g.id), { story: g.id, date: memory.facts.date, time: memory.facts.time, fresh: !(g.entry.memory && g.entry.memory.takenAt > 0) }) : null;
    const caught = due && due.clocks.length ? applyNewsClocks(worldState, due.clocks, pack).state : worldState;    // the clocks as they stand once caught up
    const heard = due ? [...due.events.map(newsLine), ...clockNewsLines(worldState, caught, pack, { spoilerFree: liveWorldConfig(extensionSettings).spoilerFree })] : [];
    const placeId = place && place.id ? resolvePlace(pack, place.id) || String(place.id) : '';
    const label = (place && place.label) || (placeId ? labelOf(pack, placeId) : '') || memory.facts.location || '';
    const region = placeId ? regionOf(pack, placeId) : '';
    const players = playerNames();
    const names = [];
    // A name typed on the sheet takes the spelling the world or the Workshop already has for it ("siffa" is Siffa)
    const spelt = knownSpellings(worldState);
    for (const n of Array.isArray(cast) ? cast : []) { const c = properName(n, spelt); if (c && !players.some(p => sameName(p, c)) && !names.some(x => sameName(x, c))) names.push(c); }
    const lines = castLines(names, worldState);
    const seedText = seed && typeof seed === 'object' ? String(seed.text || seed.label || '') : String(seed || '');
    let weather = label && memory.facts.location && sameName(label, memory.facts.location) ? memory.facts.weather : '';
    const canonBlock = memory.stores.dooms_canon ? buildCanonBlock(normalizeCanon(memory.stores.dooms_canon), { maxChars: 1200 }) : '';
    const quests = memory.stores.dooms_tracker && memory.stores.dooms_tracker.quests ? memory.stores.dooms_tracker.quests : { main: 'None', optional: [] };
    // The people's own entries and the campaign's standing notes, read from its lorebooks (D177): the request sees no lorebook otherwise.
    say('lore');
    const notesOf = await limited(sceneLore(g.id, names, players), { stop: wait.stopped });
    if (token !== pendingToken) return { ok: false, reason: 'cancelled' };
    // Where the people of the scene stand now and what the story has left open (D188), as the scenes before left them
    // and as the player has since corrected them in the continuity book (D189).
    say('book');
    await limited(syncFromBook(g.id), { stop: wait.stopped });
    if (token !== pendingToken) return { ok: false, reason: 'cancelled' };
    const contNow = entryOf(g.id).continuity;
    const stand = standingLines(contNow, names);
    const threads = threadLines(contNow);
    // The last lines of the scene before, as they were played (D205): the record says what happened, not where it stopped.
    say('lines');
    const lastLines = await limited(lastLinesFor(g.id, g.entry, seed, theGap, players), { stop: wait.stopped });
    if (token !== pendingToken) return { ok: false, reason: 'cancelled' };
    // When the scene before stopped (D210): by the tracker of its last message, where its chat could be read and has one;
    // else by the world's memory as its End left it. The opening is written for that moment (right after) or counted
    // on from it; where the gap moved the world, the date and time it came to are said too.
    // A tracker some messages behind the end of the scene whose End made the world's memory is older than that memory:
    // the End read the tracker as it then stood. The memory's word is taken there.
    const ofMemory = !!(g.entry.memory && g.entry.memory.scene && lastLines.scene && g.entry.memory.scene === lastLines.scene);
    const lf = lastLines.facts && !(lastLines.facts.back > 0 && ofMemory && (stoodAt.date || stoodAt.time || stoodAt.weather)) ? lastLines.facts : null;
    const then = {
        date: (lf && lf.date) || stoodAt.date || '', time: (lf && lf.time) || timeReached(stoodAt.time) || '', location: (lf && lf.location) || stoodAt.location || '',
        weather: (lf && lf.weather) || stoodAt.weather || '', temperature: (lf && lf.temperature) || '', back: lf ? lf.back : 0,
    };
    const rightAfter = theGap.id === 'now' || !theGap.words;    // the request's own rule: no words for the gap is no gap
    // The weather the scene is seeded with and its openers are told: right after, the weather it stopped in, wherever the
    // scene opens (no time has passed); later, that weather only where the place is the same, as before.
    if (rightAfter && then.weather) weather = then.weather;
    else if (!rightAfter && lf && lf.weather && label && then.location && sameName(label, then.location)) weather = lf.weather;
    // How the tracker had the people of this scene when the scene before stopped (D211): from the same copy of the tracker
    // as the date and the weather, for the ones who are in this scene. Told where the scene opens right after or the same
    // day: what a person wore and the state they were in is no word on them weeks later.
    const wasThere = (lf && lf.present ? lf.present : ofMemory ? memoryPresent(g.entry.memory) : []).filter(x => !players.some(p => sameName(p, x.name)));
    const thenPeople = rightAfter || theGap.id === 'later' ? wasThere.filter(x => x.line && names.some(n => sameName(n, x.name))) : [];
    // How the people of the scene speak (D212): the example lines on their cards in the Workshop, where that is switched on.
    const voices = dialogueConfig(extensionSettings).enabled
        ? names.map(n => ({ name: n, text: dialogueText(dialogueOf(extensionSettings.characterInjection, n), { name: n, player: players[0] || '', max: DIALOGUE.opening }) })).filter(x => x.text)
        : [];
    // How the player said the scene before ended (D219), where its chat stops short of it: this scene opens from there.
    const before = sceneBefore(g.entry, seed);
    const wrapBefore = before && before.wrap && (!lastLines.scene || lastLines.scene === before.id) ? before.wrap : '';
    // Entries of the lorebooks the story has not touched (D223), where the player's words name the lorebooks: who is in the
    // story already is told by its people (the scenes', the world's, the ones the continuity keeps) and by its own text
    // (the records, the ledger, where people stand, the open threads). Kept in turn for this Start: Ask again draws the next.
    let pool = [];
    if (asksForLore(note) && notesOf.entries && notesOf.entries.length) {
        const cont = contNow && typeof contNow === 'object' ? contNow : {};
        const storyPeople = [...names, ...players, ...Object.keys(worldState.known || {}), ...g.entry.scenes.flatMap(x => x.cast || []), ...(Array.isArray(cont.people) ? cont.people.map(x => x.name) : [])];
        const storyText = [
            ...g.entry.scenes.map(x => `${x.title} ${x.recap} ${x.wrap || ''}`),
            memory.stores.dooms_canon ? buildCanonBlock(normalizeCanon(memory.stores.dooms_canon), { maxChars: 40000 }) : '',
            ...(Array.isArray(cont.people) ? cont.people.map(x => x.now) : []), ...(Array.isArray(cont.threads) ? cont.threads.map(x => x.text) : []),
        ].join('\n');
        pool = untouchedLore(notesOf.entries, { people: storyPeople, text: storyText, workshop: Object.keys(extensionSettings.characterInjection && typeof extensionSettings.characterInjection === 'object' ? extensionSettings.characterInjection : {}), words: note });
    }
    const fresh = loreSample(pool, { from: 0, count: freshCount(n) });
    const ask = { wrap: wrapBefore, then, thenPeople, voices, now: movedMemory ? { date: memory.facts.date, time: memory.facts.time } : null, tail: lastLines.text, world: pack, place: label, region, weather, date: memory.facts.date, time: memory.facts.time, gapWords: theGap.words, cast: lines.map(l => l.line), seed: seedText, canonBlock, recaps, quests, player: players[0] || '', note, lore: notesOf.lore, standing: notesOf.standing, style: isStyleLawOn() ? g.entry.style : null, stand, threads, premise: storyPremiseOf(g.id), news: heard, plot: g.entry.plot || '' };
    const prompt = buildOpenersPrompt({ ...ask, count: n, fresh, length: len });
    let openers = [];
    let when = null;
    let said = '';    // the place the scene opens in by the player's own words, as the request answered (D218)
    let errors = [];
    say('openers', { count: n });
    try {
        const r = await request(prompt, { transport: openersTransport, label: 'openers', ...lim('openers', { count: n }) });
        if (token !== pendingToken) return { ok: false, reason: 'cancelled' };
        if (r.busy) errors = ['Another request holds the line.'];
        else {
            const v = validateOpeners(parseOpenersReply(r.text), { cast: names, known: [...Object.keys(worldState.known || {}), ...fresh.map(f => f.name)], max: n });
            if (v.ok) { openers = v.clean.openers; when = v.clean.when; said = v.clean.where || ''; } else errors = v.errors;
            if (v.ok && v.clean.partial) errors = [cutShort(openers.length, n)];
            // Right after, the scene opens at the moment the one before stopped: its date and time are the tracker's, not
            // the narrator's to choose (D210). A tracker that is some messages behind the end is told to the request and
            // not held to.
            if (v.ok && rightAfter && !then.back && (then.date || then.time)) when = { date: then.date || (when && when.date) || '', time: then.time || (when && when.time) || '' };
            if (!v.ok) log('the openers were discarded', { errors: v.errors, reply: r.text.slice(0, 300) });
        }
    } catch (e) {
        if (e && e.code === 'stopped') return { ok: false, reason: 'cancelled' };
        errors = [`${String(e && e.message || e)}.`.replace(/\.\.$/, '.')];
        log('the openers request failed', errors[0]);
    }
    if (token !== pendingToken) return { ok: false, reason: 'cancelled' };    // stopped while it waited: nothing is kept
    // Since last time, for the brief: the other stories' events first, then what moved in the world (a clock that caught
    // up with another story's among them, by its public face).
    const since = [...(due ? due.events.map(newsBriefLine) : []), ...recentChanges(caught, pack, { limit: 8, spoilerFree: liveWorldConfig(extensionSettings).spoilerFree }).map(c => `${c.gameDate ? `${c.gameDate}: ` : ''}${c.text}`)];
    // What the sheet says of it: each event with the story it came from, and how much is still to come.
    const storyNames = {};
    if (due && due.events.length) { try { for (const x of worldStories(pack.id)) storyNames[x.id] = x.name; } catch (e) { /* unnamed */ } }
    const newsShown = due && (due.events.length || due.clocks.length || due.later || due.waiting)
        ? { events: due.events.map(x => ({ text: x.text, date: x.date, from: storyNames[x.story] || 'another story' })), clocks: clockNewsLines(worldState, caught, pack, { spoilerFree: liveWorldConfig(extensionSettings).spoilerFree }).length, later: due.later, waiting: due.waiting }
        : null;
    pending = {
        token, worldId: g.id, pack, card: g.card, memory, seed: seed && typeof seed === 'object' ? seed : { kind: 'anywhere', text: seedText }, given: { id: placeId, label, region }, place: placeBy(pack, { id: placeId, label, region }, note ? said : ''), cast: names, lines, gap: theGap, note: String(note || ''),
        weather, since, recaps, player: players, openers, when, errors, notes, prompt, movedMemory, news: due && (due.events.length || due.clocks.length) ? { events: due.events, clocks: due.clocks } : null, newsShown,
        count: n, length: len, ask, pool, poolAt: 0, fresh,    // how many were asked for (D221) and how long (D224); the lorebooks' untouched entries, kept in turn (D223)
        heldWhen: rightAfter && !then.back && (then.date || then.time) ? { date: then.date, time: then.time } : null,
        lore: { found: notesOf.found, missing: notesOf.missing, standing: !!notesOf.standing, books: notesOf.books, ...(voices.length ? { voices: voices.map(x => x.name) } : {}), ...(asksForLore(note) ? { fresh: fresh.map(f => f.name), unmet: pool.length } : {}) },
        stand, threads, continuity: { stand: stand.map(x => x.name), threads: threads.length },
        tail: { messages: lastLines.messages, scene: lastLines.scene, right: theGap.id === 'now', ...(then.date || then.time || then.weather || thenPeople.length ? { then: { date: then.date, time: then.time, weather: [then.weather, then.temperature].filter(Boolean).join(', '), fromTracker: !!lf, ...(thenPeople.length ? { people: thenPeople.map(x => x.name) } : {}) } } : {}) },
    };
    return { ok: true, token, world: { id: g.id, name: pack.name }, place: pending.place, cast: names, gap: theGap, openers, when, errors, notes, lore: pending.lore, continuity: pending.continuity, tail: pending.tail, count: n, length: len, news: newsShown };
}

/** What the sheet is told when an answer ran out before its end (D221): the openings that came whole are kept. */
const cutShort = (got, asked) => `The answer was cut short: ${got} of the ${asked} openings came whole. A longer response limit on the connection, or fewer openings, avoids it.`;

// ─── Hooks over the memory (§4.4) ────────────────────────────────────────

/** The round on offer in a world's memory (empty until one is asked for). */
export function hubHooks(worldId) {
    const entry = worldEntry(worldId);
    const raw = entry && entry.memory && entry.memory.stores ? entry.memory.stores.dooms_hooks : null;
    return raw ? normalizeHooks(raw) : emptyHooks();
}

export function isHooksBusy(worldId) {
    return !!hooksBusyWorld && hooksBusyWorld === String(worldId || '').trim();
}

/**
 * Asks for a round of hooks over the world's memory: Hooks' own prompt and
 * checks over the snapshot's world state and quests, the last recaps in
 * place of recent scenes; the round is written sealed into the memory (a
 * world with no memory yet gets one from the pack's seed) and a scene
 * started from a hook takes it as its quest (seedStores). Nothing is
 * written when the reply holds no usable hook; the round on offer stays
 * and the failure is noted.
 * @returns {Promise<{ ok: boolean, reason?: string, hooks?: object[], errors?: string[], error?: string }>}
 */
export async function proposeHubHooks(worldId) {
    if (!isLiveWorldOn()) return { ok: false, reason: 'off' };
    const id = String(worldId || '').trim();
    const entry = worldEntry(id);
    if (!id || !entry) return { ok: false, reason: 'no-world' };
    // While a scene is open its chat holds the live round and End writes the chat's stores over the memory (D122): a round
    // asked here would be lost at End, and a hook set aside offered again. The Map window serves the open scene's hooks.
    const open = openSceneOf(entry);
    if (open && !open.gone) return { ok: false, reason: 'scene-open', scene: JSON.parse(JSON.stringify(open)) };
    const res = await loadPack(packOf(id));
    if (!res.ok) return { ok: false, reason: 'no-world', errors: res.errors };
    if (hooksBusyWorld) return { ok: false, reason: 'running' };
    const pack = res.pack;
    hooksBusyWorld = id;
    notify({ source: 'hooks-start', world: id });
    try {
        const memory = memoryFor(entry, pack, id);
        const state = normalizeWorldState(memory.stores.dooms_world);
        const current = memory.stores.dooms_hooks ? normalizeHooks(memory.stores.dooms_hooks) : emptyHooks();
        const quests = memory.stores.dooms_tracker && memory.stores.dooms_tracker.quests ? memory.stores.dooms_tracker.quests : { main: 'None', optional: [] };
        const done = Array.isArray(memory.stores.dooms_quests_done) ? memory.stores.dooms_quests_done : [];
        const recent = lastRecaps(entry, 3).map((r, i) => `${i + 1}. ${r}`).join('\n');
        const now = { date: memory.facts.date, time: memory.facts.time, location: memory.facts.location };
        const prompt = buildHooksPrompt({ pack, state, quests, done, taken: current.taken, aside: current.aside, recent, now, player: memory.player || playerNames(), premise: storyPremiseOf(id) });
        log('hooks requested over the memory', { world: id });
        const r = await request(prompt, { transport: hooksTransport, label: 'hooks' });
        if (r.busy) return { ok: false, reason: 'busy' };
        const ranAt = Date.now();
        const latest = worldEntry(id);
        if (!latest) return { ok: false, reason: 'no-world' };
        const mem = latest.memory && latest.memory.stores && latest.memory.stores.dooms_world ? latest.memory : memoryFor(latest, pack, id);
        const held = mem.stores.dooms_hooks ? normalizeHooks(mem.stores.dooms_hooks) : current;
        // Checked against the round as it stands now: a hook set aside while the request ran is not offered back by it.
        const v = validateHooks(parseHooksReply(r.text), { quests, done, taken: held.taken, aside: held.aside });
        if (!v.ok) {
            putEntry(id, normalizeWorldEntry({ ...latest, memory: { ...mem, stores: { ...mem.stores, dooms_hooks: failRound(held, { error: v.errors.join(' '), ranAt }) } } }), { source: 'hooks-failed', world: id });
            log('hooks discarded', { errors: v.errors, reply: r.text.slice(0, 400) });
            return { ok: false, reason: 'invalid', errors: v.errors };
        }
        putEntry(id, normalizeWorldEntry({ ...latest, memory: { ...mem, stores: { ...mem.stores, dooms_hooks: proposeRound(held, v.hooks, { msgId: null, gameDate: now.date || '', ranAt }) } } }), { source: 'hooks', world: id });
        log('hooks offered', v.hooks.map(h => h.title));
        return { ok: true, hooks: v.hooks, errors: v.errors };
    } catch (e) {
        const error = String(e && e.message || e);
        log('the hooks request failed', error);
        return { ok: false, reason: 'error', error };
    } finally {
        hooksBusyWorld = '';
        notify({ source: 'hooks-end', world: id });
    }
}

/** A hook set aside in the memory's round (D103): not offered again. */
export function setHubHookAside(worldId, hookId) {
    const id = String(worldId || '').trim();
    const entry = worldEntry(id);
    if (!entry || !entry.memory || !entry.memory.stores || !entry.memory.stores.dooms_hooks) return false;
    const open = openSceneOf(entry);
    if (open && !open.gone) return false;    // the scene's End would write the chat's round over it (proposeHubHooks)
    const r = setAsidePureHook(normalizeHooks(entry.memory.stores.dooms_hooks), hookId);
    if (!r.hook) return false;
    putEntry(id, normalizeWorldEntry({ ...entry, memory: { ...entry.memory, stores: { ...entry.memory.stores, dooms_hooks: r.hooks } } }), { source: 'hook-aside', world: id });
    return true;
}

/** The pending Start, for the picker. */
export function pendingStart() {
    return pending ? { token: pending.token, world: { id: pending.worldId, name: pending.pack.name }, place: pending.place, cast: pending.cast, gap: pending.gap, openers: pending.openers, when: pending.when, errors: pending.errors, notes: pending.notes, lore: pending.lore || null,
        // What the openings were written with, for the sheet to say (D178, D205), and the card that will speak them (D207).
        continuity: pending.continuity || null, tail: pending.tail || null, card: { name: (pending.card && pending.card.name) || '' }, count: pending.count || pending.openers.length, length: pending.length || 'narrator' } : null;
}

/** Ask again (D119): three more; the old ones stay until the new land. */
export async function askOpenersAgain(token, { count = 0, length = '', onStep = null } = {}) {
    if (!pending || pending.token !== token) return { ok: false, reason: 'cancelled' };
    const p = pending;
    const say = (step, more = {}) => { if (typeof onStep === 'function') { try { onStep({ step, ...more }); } catch (e) { /* the sheet's own */ } } };
    const n = openersCount(count || p.count || cfg().openers);    // as many as before, or the number chosen beside the button (D221)
    const len = openerLength(length || p.length || cfg().openerLength);    // as long as before, or the length chosen there (D224)
    if (startWait) startWait.stop();
    const wait = stopper();
    startWait = wait;
    // Asking again is asking for other faces too (D223): the next of the lorebooks' untouched entries, round again past the last.
    const at = p.pool && p.pool.length ? ((p.poolAt || 0) + freshCount(p.count)) % p.pool.length : 0;
    const fresh = p.pool && p.pool.length ? loreSample(p.pool, { from: at, count: freshCount(n) }) : [];
    const prompt = p.ask ? buildOpenersPrompt({ ...p.ask, count: n, fresh, length: len }) : p.prompt;
    say('openers', { count: n });
    try {
        const r = await request(prompt, { transport: openersTransport, label: 'openers', maxMs: timing.startMaxMs, stop: wait.stopped, onWait: (holder) => say(holder ? 'line' : 'openers', holder ? {} : { count: n }) });
        if (!pending || pending.token !== token) return { ok: false, reason: 'cancelled' };
        if (r.busy) return { ok: false, reason: 'busy', openers: p.openers };
        const v = validateOpeners(parseOpenersReply(r.text), { cast: p.cast, known: [...Object.keys(normalizeWorldState(p.memory.stores.dooms_world).known || {}), ...fresh.map(f => f.name)], max: n });
        if (!v.ok) return { ok: false, reason: 'openers', errors: v.errors, openers: p.openers };
        p.openers = v.clean.openers;
        p.count = n;
        p.length = len;
        p.prompt = prompt;
        p.poolAt = at;
        p.fresh = fresh;
        if (p.lore && p.lore.fresh) p.lore = { ...p.lore, fresh: fresh.map(f => f.name) };
        if (p.note && p.given) p.place = placeBy(p.pack, p.given, v.clean.where || '');    // where the player's words put it, as this answer has it (D218)
        p.when = p.heldWhen || v.clean.when || p.when;    // right after, the date and time are the tracker's (D210), asked again or not
        p.errors = v.clean.partial ? [cutShort(p.openers.length, n)] : [];
        return { ok: true, openers: p.openers, when: p.when, errors: p.errors };
    } catch (e) {
        // Stopped, or no answer in time (D220): the openings from before stay.
        if (e && e.code === 'stopped') return { ok: false, reason: 'stopped', openers: p.openers };
        return { ok: false, reason: e && e.code === 'timeout' ? 'timeout' : 'error', error: String(e && e.message || e), openers: p.openers };
    }
}

/** The wait of a Start ended (D220): the request it is waiting on is given up on. What was prepared before stays. */
export function stopStartWait() {
    if (startWait) { const w = startWait; startWait = null; w.stop(); }
}

export function cancelStart() {
    pending = null;
    pendingToken++;
    stopStartWait();
}

/** How many openings a Start asks for (D221): as last chosen on the Start sheet, three until one is. */
export function openersWanted() {
    return cfg().openers;
}

// ─── Whether the openings chosen will fit in the answer (D225) ───────────

let replyLimitHook = null;    // test hook: () => { tokens, where, name? } | null

/** Test hook: how long an answer may be, or null for the connection's own. */
export function __setReplyLimit(fn) {
    replyLimitHook = typeof fn === 'function' ? fn : null;
}

/**
 * How long an answer to a background request may be, in tokens, as the
 * request will be made: the external API's Max Tokens where that is used;
 * the preset of the tracker's connection profile where one is set, is not
 * the one in use already and names a preset; else SillyTavern's response
 * length as it stands. Null where it cannot be told.
 * @returns {{ tokens: number, where: 'sillytavern'|'profile'|'external', name?: string }|null}
 */
export function replyLimit() {
    try {
        if (replyLimitHook) return replyLimitHook();
        if (extensionSettings.generationMode === 'external') {
            const n = Number((extensionSettings.externalApiSettings || {}).maxTokens) || 2048;    // what the request sends where none is set
            return { tokens: n, where: 'external' };
        }
        const c = getContext();
        const all = c.extensionSettings || c.extension_settings || {};
        const cm = all.connectionManager && typeof all.connectionManager === 'object' ? all.connectionManager : null;
        const name = extensionSettings.connectionProfile;
        const profile = name && cm && Array.isArray(cm.profiles) ? cm.profiles.find(p => p && p.name === name) : null;
        if (profile && profile.preset && profile.id !== cm.selectedProfile && typeof c.getPresetManager === 'function') {
            const text = profile.mode === 'tc';
            const pm = c.getPresetManager(text ? 'textgenerationwebui' : 'openai');
            const list = pm && typeof pm.getPresetList === 'function' ? pm.getPresetList() : null;
            const names = list ? list.preset_names : null;
            const has = Array.isArray(names) ? names.includes(profile.preset) : !!(names && names[profile.preset] !== undefined);
            const preset = has ? pm.getCompletionPresetByName(profile.preset) : null;
            const n = preset ? Number(text ? preset.genamt : preset.openai_max_tokens) : NaN;
            if (Number.isFinite(n) && n > 0) return { tokens: n, where: 'profile', name: String(name) };
        }
        const n = c.mainApi === 'openai' ? Number(c.chatCompletionSettings && c.chatCompletionSettings.openai_max_tokens) : Number(ST.amount_gen);
        return Number.isFinite(n) && n > 0 ? { tokens: n, where: 'sillytavern' } : null;
    } catch (e) {
        return null;
    }
}

/** How long the narrator's messages in the chat in front have been, in words: the last five of them, on average. 0 where there are none. */
function narratorWordsNow() {
    try {
        const list = (chatArray() || []).filter(m => m && !m.is_user && !m.is_system && typeof m.mes === 'string' && m.mes.trim()).slice(-5);
        return list.length ? Math.round(list.reduce((n, m) => n + wordCount(m.mes), 0) / list.length) : 0;
    } catch (e) {
        return 0;
    }
}

/**
 * What the Start sheet says when the openings chosen will not fit in the
 * answer the connection gives (D225); '' when they fit or it cannot be
 * told. Read with no request, as the choosers are changed.
 */
export function openersWarning({ count = 0, length = '' } = {}) {
    return replyWarning({ count: openersCount(count || cfg().openers), length: openerLength(length || cfg().openerLength), narratorWords: narratorWordsNow(), limit: replyLimit() });
}

/** How long an opening is (D224): as last chosen on the Start sheet, as the narrator writes until one is. */
export function openerLengthWanted() {
    return cfg().openerLength;
}

/** The length chosen, kept for the next Start. Nothing is drawn again for it. */
export function setOpenerLengthWanted(id) {
    const s = store();
    const v = openerLength(id);
    if (s.openerLength !== v) { s.openerLength = v; try { saveSettings(); } catch (e) { log('settings save failed', String(e && e.message || e)); } }
    return v;
}

/** The number chosen, kept for the next Start. Nothing is drawn again for it. */
export function setOpenersWanted(n) {
    const s = store();
    const v = openersCount(n);
    if (s.openers !== v) { s.openers = v; try { saveSettings(); } catch (e) { log('settings save failed', String(e && e.message || e)); } }
    return v;
}

/**
 * The file written and opened (D118): the chosen opener in front with the
 * others as swipes (or the player's own, or none), the stores seeded, the
 * brief as the scenario, the mark; saved under the card, the record made,
 * the card selected and the chat opened by name.
 * @param {number} token - the pending Start's
 * @param {{ choice?: number|'own'|'none', ownText?: string }} pick
 */
export async function commitScene(token, { choice = 0, ownText = '' } = {}) {
    if (!pending || pending.token !== token) return { ok: false, reason: 'cancelled' };
    const p = pending;
    const g = guardStart(p.worldId);
    if (!g.ok) return g;
    let list = [];
    if (choice === 'own') { const text = String(ownText || '').trim(); if (text) list = [{ title: sceneTitle({ seed: p.seed, place: p.place.label }), text, who: p.cast.slice() }]; }
    else if (choice !== 'none' && p.openers.length) { const i = Math.min(p.openers.length - 1, Math.max(0, Number(choice) || 0)); list = [p.openers[i], ...p.openers.filter((_, k) => k !== i)]; }
    const b = bridge();
    if (ST.is_send_press === true) return { ok: false, reason: 'busy' };
    const entry = entryOf(p.worldId);
    const n = entry.seq + 1;
    const title = sceneTitle({ opener: list[0] || null, seed: p.seed, place: p.place.label });
    // Whoever the opening shown first brings in out of the lorebooks (D223) is one of the scene's people from here on:
    // in its brief by their Workshop line, else by the head of their entry.
    const joined = choice !== 'own' && list.length && Array.isArray(p.fresh) && p.fresh.length
        ? (Array.isArray(list[0].who) ? list[0].who : []).filter(w => p.fresh.some(f => sameName(f.name, w)) && !p.cast.some(c => sameName(c, w)))
        : [];
    const cast = [...p.cast, ...joined].slice(0, MAX_CAST);
    const lines = [...p.lines, ...joined.map((w) => {
        const own = castLines([w], normalizeWorldState(p.memory.stores.dooms_world))[0];
        const f = p.fresh.find(x => sameName(x.name, w));
        return own && own.line !== w ? own : { name: w, line: personLine(w, { description: f ? cutLine(f.text) : '' }) };
    })].slice(0, MAX_CAST);
    // The scene's own card (D209), made now: blank but for a line that says what it is, the openings its greetings. It is
    // made before the file, which is written under it; a file that cannot be written takes the card away again.
    let card = p.card;
    let ownCard = false;
    if (card.fresh) {
        const made = await makeSceneCard({ pack: p.pack, sceneNo: n, title, place: p.place.label, date: (p.when && p.when.date) || (p.memory && p.memory.facts && p.memory.facts.date) || '', openers: list });
        if (!made.ok) return { ok: false, reason: 'card', error: made.error };
        card = made.card;
        ownCard = true;
    }
    let existing = [];
    if (!ownCard) { try { existing = (await b.listChats(card.avatar)).map(c => String(c.file_name || c.file_id || '')); } catch (e) { log('the card\'s chats could not be listed; the name is trusted', String(e && e.message || e)); } }
    const fileName = sceneFileName(n, title, existing);
    const now = Date.now();
    // The memory as it stands now, not as the Start read it: a hooks round that landed while the openers waited on the line
    // is in it. The gap run's world and facts go over it when it is the memory the run moved (the same takenAt); a memory
    // an End replaced meanwhile keeps its own world, and the run's is let go.
    const live = entry.memory && entry.memory.stores && entry.memory.stores.dooms_world ? entry.memory : null;
    const moved = p.movedMemory && (!live || live.takenAt === p.movedMemory.takenAt) ? p.movedMemory : null;
    let memoryNow = live || p.memory;
    if (moved) memoryNow = { ...memoryNow, stores: { ...memoryNow.stores, dooms_world: moved.stores.dooms_world }, facts: moved.facts };
    // The other stories' news is taken in with the Start (D235): the world's clocks catch up and, where the ledger is
    // kept, the events are written into it as facts, so the scene's chat is seeded with them and the story goes on
    // knowing them. Only what is still there to take: an End undone meanwhile took its own back.
    let took = [];
    if (p.news) try {
        const still = stillDue(readNews(p.worldId), p.news, p.worldId);
        memoryNow = takeNews(memoryNow, still, p.pack, { at: now, canon: isCanonOn() }).memory;
        took = [...still.events, ...still.clocks].map(x => x.id);
    } catch (e) { log('the other stories\' news could not be taken in', String(e && e.message || e)); }
    const hooked = p.seed && p.seed.kind === 'hook' && p.seed.id ? { id: p.seed.id, title: p.seed.label || '', text: p.seed.text || '' } : null;
    const seeded = seedStores(memoryNow, { chatId: fileName, place: p.place.label, cast, player: p.player, weather: p.weather, when: p.when, hookId: hooked ? hooked.id : '', hook: hooked, now });
    // With the continuity book switched on, SillyTavern's own World Info carries where people stand and the open threads
    // into every reply (D189); the brief says them only when the book is not there to.
    const bookOn = await bookIsLive(p.worldId);
    const brief = buildBrief({ premise: ownCard ? storyPremiseOf(p.worldId) : '', plot: g.entry.plot || '', world: p.pack.name, sceneNo: n, place: p.place.label, region: p.place.region, date: seeded.facts.date, time: seeded.facts.time, weather: seeded.facts.weather, gapWords: p.gap.words, cast: lines.map(l => l.line), seed: p.seed.text || p.seed.label || '', since: p.since, lastRecap: p.recaps[0] || '', beforeRecap: p.recaps[1] || '', player: p.player[0] || '', note: p.note, style: isStyleLawOn() ? g.entry.style : null, stand: bookOn ? [] : (p.stand || []), threads: bookOn ? [] : (p.threads || []) });
    const mark = hubMark({ world: p.worldId, scene: `s${n}`, title, seed: p.seed, place: p.place, cast, gap: p.gap, startedAt: now, startDate: seeded.facts.date, file: fileName, brief });
    // The brief rides DES's own slot every generation (D120): a chat-completion preset may not send the scenario at all.
    // The chapter's Author's Note starts with the saved notes marked Always, after SillyTavern's own default note for
    // new chats (Dazia, 24 Dec 2026: Always notes go into new chapters). None marked, the chapter is left to SillyTavern.
    let note = '';
    try { const presets = normalizeNotes(extensionSettings.authorNotes).presets; if (presets.some(x => x.always)) note = noteForNew(presets, typeof b.defaultNote === 'function' ? b.defaultNote() : ''); } catch (e) { log("the saved Author's Notes could not be read; the chapter starts without them", String(e && e.message || e)); }
    const header = sceneHeader({ stores: seeded.stores, mark, scenario: '', worldInfo: '', integrity: b.uuid(), persona: b.userAvatar(), note });
    const message = list.length ? openerMessage({ name: card.name, openers: list, chosen: 0, sendDate: b.timestamp(), tracker: seeded.tracker, title }) : null;
    try {
        await b.saveChatFile({ chName: card.name, avatar: card.avatar, fileName, header, messages: message ? [message] : [] });
    } catch (e) {
        const error = String(e && e.message || e);
        log('the chapter file could not be written', error);
        if (ownCard) await dropSceneCard(card.avatar);    // the card was made for a scene that is not there
        return { ok: false, reason: 'file', error };
    }
    const opened = openScene(entry, { title, seed: p.seed, place: p.place, cast, gap: p.gap, chat: fileName, card: card.avatar, ownCard, startedAt: now, startDate: seeded.facts.date, note: String(p.note || '').slice(0, MAX_NOTE) });    // what the player said happens next is kept for the record to be told (D222)
    // The record and the world moved by the gap are written together, once the file exists (D117, §2.2); a hook played
    // leaves the memory's round, the way it left the chat's copy (§4.4), and one the round no longer holds (another
    // round landed while the Start waited) is recorded as played from the seed. A world with no memory gets none here.
    let memoryOut = live || moved ? memoryNow : null;
    if (memoryOut && hooked && memoryOut.stores) {
        const taken = takeHookPure(memoryOut.stores.dooms_hooks || null, hooked.id, { takenAt: now });
        const hooks = taken.hook ? taken.hooks : recordTaken(taken.hooks, hooked, { takenAt: now }).hooks;
        memoryOut = { ...memoryOut, stores: { ...memoryOut.stores, dooms_hooks: hooks } };
    }
    putEntry(p.worldId, memoryOut ? { ...opened.entry, memory: memoryOut } : opened.entry, { source: 'start', world: p.worldId });
    if (took.length) putNews(p.worldId, markTaken(readNews(p.worldId), p.worldId, took, opened.scene.id), { source: 'start-news', world: packOf(p.worldId) });    // it has reached this story (D235)
    pending = null;
    lastEnd = null;    // the world has gone on: the last End is not put back from here (D190)
    log(`chapter ${n} written: "${fileName}"`);
    if (!(await flushChat())) log('the chat in front could not be flushed before the switch; its last edits may be lost');
    try {
        await b.unshallowCharacter(card.index);
        // The card's remembered chat is the scene first, so a select loads the scene and never a stray chat.
        const cards = b.characters();
        if (cards[card.index]) cards[card.index].chat = fileName;
        if (String(b.characterId()) !== String(card.index) || b.groupId()) {
            await b.selectCharacterById(card.index);
            if (String(b.characterId()) !== String(card.index) || b.groupId()) throw new Error('the narrator card could not be selected (a generation running?)');
        }
        await b.openCharacterChat(fileName);
        b.setActive(card.avatar);    // a reload comes back to this card, and so to this scene (D202)
    } catch (e) {
        const error = String(e && e.message || e);
        log('the chapter chat could not be opened', error);
        return { ok: false, reason: 'open', error, scene: opened.scene, file: fileName };
    }
    return { ok: true, scene: opened.scene, file: fileName, title };
}

/** Prepare and commit in one go with the first opener (the command path and the tests). */
export async function startScene(args, pick = { choice: 0 }) {
    const p = await prepareScene(args);
    if (!p.ok) return p;
    if (!p.openers.length && pick.choice !== 'own' && pick.choice !== 'none') pick = { choice: 'none' };
    return commitScene(p.token, pick);
}

// ─── End (D122) ─────────────────────────────────────────────────────────

function guardEnd() {
    const cur = currentScene();
    if (!cur) return { ok: false, reason: 'not-scene' };
    if (!extensionSettings.enabled) return { ok: false, reason: 'off' };
    const entry = store().worlds[cur.worldId];
    if (!entry) return { ok: false, reason: 'not-scene' };
    const record = cur.scene || null;
    if (record && record.status === 'ended' && cur.ended) return { ok: false, reason: 'not-open' };
    return { ok: true, cur, entry, record };
}

/** The style law is switched on (D180): off, nothing is counted, nothing is held against a scene and the narrator is told nothing of it. */
export function isStyleLawOn() {
    return cfg().styleLaw === true;
}

/** The names no phrase of a scene is made of: its people's, the player's, and everyone the world knows. */
function sceneNames() {
    const names = [...playerNames()];
    const cur = currentScene();
    if (cur && cur.mark && Array.isArray(cur.mark.cast)) names.push(...cur.mark.cast);
    const st = getWorldState();
    if (st && st.known && typeof st.known === 'object') names.push(...Object.keys(st.known));
    return names;
}

/** What the narrator leaned on in the scene in front (D179): counted over its own messages, in code. */
function sceneStyle() {
    try { return countStyle(narratorTexts(chatArray() || []), { names: sceneNames() }); } catch (e) { log('the style count failed', String(e && e.message || e)); return { messages: 0, phrases: [] }; }
}

let prepared = null;    // what the last prepared End's record said of the continuity: { id (the chat), reply (its last reply), change }

/** The people a scene's record may speak of: the ones it began with and the ones the tracker has there now (the player aside); and every name the world knows, for the spelling. */
function scenePeople(cur, players) {
    const cast = [];
    const add = (n) => { const c = String(n || '').trim(); if (c && !players.some(p => sameName(p, c)) && !cast.some(x => sameName(x, c))) cast.push(c); };
    for (const n of cur && cur.mark && Array.isArray(cur.mark.cast) ? cur.mark.cast : []) add(n);
    try { for (const n of presentNamesFromTracker()) add(n); } catch (e) { /* no tracker */ }
    const st = getWorldState();
    return { cast, known: [...cast, ...(st && st.known && typeof st.known === 'object' ? Object.keys(st.known) : [])] };
}

/**
 * The End sheet's first step (D122): the recap written for the user to
 * read and edit, and with it where the scene's people stand now and the
 * threads it settled and opened (D188). Waits for the main generation and
 * the background line.
 */
export async function prepareEnd({ onStep = null, wrap = '', stop = null } = {}) {
    const g = guardEnd();
    if (!g.ok) return g;
    // Stop pressed on the sheet: what is being waited on is let go, and nothing is kept. A request already sent finishes
    // or not by itself; its answer goes nowhere.
    let stopped = false;
    if (stop) Promise.resolve(stop).then(() => { stopped = true; });
    const halted = () => ({ ok: false, reason: 'stopped' });
    // What End is doing now, for the sheet's bar: each step before the record's requests can take a while by itself.
    const say = (phase, more = {}) => { if (typeof onStep === 'function') { try { onStep({ phase, ...more }); } catch (e) { /* the sheet is gone */ } } };
    if (ST.is_send_press === true || backgroundHolder()) say('idle');
    const idle = await whenIdle(timing.idleMaxMs, () => stopped);
    if (stopped) return halted();
    if (!idle) return { ok: false, reason: 'busy' };
    // A record the handover wrote and held back for its contradictions (D190) is the one the sheet shows: nothing is asked again.
    if (!wrap && prepared && prepared.held && prepared.id === chatId() && prepared.reply === lastReplyId() && prepared.result) { prepared.held = false; return prepared.result; }
    const token = { meta: meta(), id: chatId() };
    const players = playerNames();
    // The scene's brief is kept on the mark (D120: it rides the brief slot, the chat has no scenario of its own).
    const brief = g.cur.mark && typeof g.cur.mark.brief === 'string' ? g.cur.mark.brief : '';
    // What the player said happens next when they started it (D218): what it says had happened since the scene before is
    // part of the story, and the record is told it with the scene's first part (D222).
    const before = g.cur.scene && g.cur.scene.note ? String(g.cur.scene.note) : '';
    // A scene longer than one page is read in passes, oldest first, each pass carrying the record so far (§5.2).
    // Each pass after the first is handed the lines that lead into its page, and a cut never parts the player's message from its reply (D199).
    const parts = sceneTranscriptParts(chatArray() || [], { budget: RECAP_BUDGET, persona: players[0] || 'Player' });
    const pages = parts.map(x => x.text);
    // The same request says where the scene's people stand when it ends and which threads it settled and opened (D188):
    // it is told where they stood before and what was open, and a record written in passes carries both from pass to pass.
    const people = scenePeople(g.cur, players);
    say('book');
    try { await limited(syncFromBook(g.cur.worldId), { stop }); } catch (e) { if (stopped) return halted(); }    // what the player changed in the continuity book is how things stood (D189)
    if (stopped) return halted();
    if (meta() !== token.meta || (chatId() !== undefined && chatId() !== token.id)) return { ok: false, reason: 'changed' };
    let draft = continuityDraft(entryOf(g.cur.worldId).continuity, people.cast);
    // What was established before the scene, for the record to check the scene against (D190): the chat's ledger, the
    // scene's people's own lorebook entries and the campaign's standing notes (the continuity book aside: that is the draft).
    say('lore');
    let check;
    try { check = await limited(establishedFor(g.cur.worldId, people.cast, players, { onBook: (n, of, name) => say('lore', { n, of, name }) }), { stop }); } catch (e) { if (stopped || (e && e.code === 'stopped')) return halted(); check = { canon: '', lore: [], standing: '' }; }
    if (stopped) return halted();
    if (meta() !== token.meta || (chatId() !== undefined && chatId() !== token.id)) return { ok: false, reason: 'changed' };
    let conflicts = [];
    let recap = '';
    let error = '';
    // What the scene did that the world's other stories would hear of (D235), where the world's stories share their
    // events: asked for in the same request, a record written in passes gathering it a page at a time.
    const share = isNewsShared(g.cur.worldId);
    let events = [];
    // The story's overarching plot (D236), asked for with the last part: carried forward from where the last End left it,
    // or, for a story that has none yet, made from the records of the scenes before. Where none comes back, it stands as it was.
    const story = entryOf(g.cur.worldId);
    const plotBefore = story.plot || '';
    const plotAsk = { before: plotBefore, earlier: plotBefore ? [] : lastRecaps(story, 6) };
    let plot = '';
    try {
        const count = Math.max(1, pages.length);
        for (let i = 0; i < count; i++) {
            // Which request is being asked for, for the sheet's bars (D198).
            try { if (typeof onStep === 'function') onStep({ phase: 'record', page: i + 1, pages: count, states: Array.from({ length: count }, (x, k) => (k < i ? 'done' : k === i ? 'run' : 'wait')) }); } catch (e) { /* the sheet is gone */ }
            const prompt = buildRecapPrompt({ transcript: pages[i] || '', brief, player: players[0] || '', maxChars: cfg().recapChars, soFar: recap, last: i === pages.length - 1, continuity: draft, check, lead: i > 0 ? parts[i].lead : '', wrap, before, world: share ? { soFar: events } : null, plot: plotAsk });
            const r = await request(prompt, { transport: recapTransport, label: 'recap', stop });
            if (r.busy) { error = 'Another request holds the line.'; break; }
            const p = parseRecapReply(r.text, { maxChars: cfg().recapChars });
            if (!p.ok) { error = p.errors.join(' '); break; }
            recap = p.recap;
            error = '';
            draft = stepDraft(draft, readContinuity(p.reply, draft, { players, known: people.known, text: pages.slice(0, i + 1).join('\n') }));
            conflicts = mergeConflicts(conflicts, readConflicts(p.reply));
            if (share) events = mergeEvents(events, readWorldEvents(p.reply));
            if (i === count - 1) plot = readPlot(p.reply);
        }
    } catch (e) { if (stopped || (e && e.code === 'stopped')) return halted(); error = String(e && e.message || e); }
    if (stopped) return halted();
    if (meta() !== token.meta || (chatId() !== undefined && chatId() !== token.id)) return { ok: false, reason: 'changed' };
    const facts = factsNow();
    const stale = isStaleScene(g.cur.scene, g.entry.memory);
    const canonDone = !!(g.cur.mark.end && g.cur.mark.end.canonAt && g.cur.mark.end.canonAt === lastReplyId());
    const continuity = draftChanges(draft);
    // Kept for an End that has no sheet to hand it back (the command, the handover): this chat's, for this last reply.
    const result = { ok: true, recap, error, scene: g.cur.scene, mark: g.cur.mark, from: g.cur.mark.startDate, to: facts.date, stale, canonDone, steps: { canon: isCanonOn() && !canonDone, world: isLiveWorldOn() && !!getWorldState() }, pages: pages.length, style: isStyleLawOn() ? sceneStyle() : null, continuity, book: continuityBookOf(g.cur.worldId), conflicts, checked: { ledger: !!check.canon, notes: check.lore.map(l => l.name), standing: !!check.standing }, before: !!before, news: share ? { events, to: otherStories(g.cur.worldId) } : null, plot: plot || plotBefore, plotNew: !!plot, plotBefore };
    prepared = { id: token.id, reply: lastReplyId(), plot: plot || null, change: { people: continuity.people.map(x => ({ name: x.name, now: x.now })), opened: continuity.opened.map(t => t.text), closed: continuity.closed.map(t => t.id) }, conflicts, news: share ? events : null, result, held: false };
    return result;
}

/** The names of a world's other stories, as the Atlas lists them: who a story's world events are news to (D235). */
function otherStories(storyId) {
    try { return worldStories(packOf(storyId)).filter(x => x.id !== String(storyId)).map(x => x.name); } catch (e) { return []; }
}

/**
 * What was established before a scene, for its record to check the scene
 * against (D190): the chat's own ledger as Canon's block, the scene's
 * people's own lorebook entries and the campaign's standing notes (read
 * as a scene's openings read them, D177). Whatever cannot be read is
 * left out; with nothing at all the record is still asked whether the
 * scene contradicts where its people stood.
 */
async function establishedFor(worldId, cast, players, { onBook = null } = {}) {
    const out = { canon: '', lore: [], standing: '' };
    try { const m = meta(); if (isCanonOn() && m && m.dooms_canon) out.canon = buildCanonBlock(normalizeCanon(m.dooms_canon), { maxChars: 2400 }) || ''; } catch (e) { log('the ledger could not be read for the record', String(e && e.message || e)); }
    try { const notes = await sceneLore(worldId, cast, players, { onBook }); out.lore = notes.lore; out.standing = notes.standing; } catch (e) { log('the lorebooks could not be read for the record', String(e && e.message || e)); }
    return out;
}

/**
 * End (D122): Canon over the scene, the advancer after the scene, the chat
 * flushed, the snapshot taken and sealed, the record and the mark ended,
 * and where the scene's people stand and the threads kept (D188).
 * Where the world's stories share their events (D235), what the scene
 * did that the others would hear of is sent out for them: `news` as the
 * End sheet has it (the events left ticked), else as the record said.
 * Each step says how it went; a chat that changes under End stops it
 * before anything of the world is touched.
 */
export async function commitEnd({ recap = '', skipRecap = false, skipCanon = false, skipWorld = false, replaceMemory = false, onStep = null, bans = null, continuity = undefined, conflicts = undefined, wrap = '', news = undefined, plot = undefined } = {}) {
    const step = (name, state) => { if (typeof onStep === 'function') { try { onStep(name, state); } catch (e) { /* the sheet's own */ } } };
    if (ending) return { ok: false, reason: 'running' };
    const g = guardEnd();
    if (!g.ok) return g;
    ending = true;
    notify({ source: 'end-start' });
    const token = { meta: meta(), id: chatId() };
    const changed = () => meta() !== token.meta || (chatId() !== undefined && chatId() !== token.id);
    const out = { ok: false, recap: skipRecap || !String(recap || '').trim() ? 'skipped' : 'kept', canon: 'off', world: 'off', snapshot: 'waiting', book: 'off' };
    try {
        const idle = await whenIdle();
        if (!idle) return { ...out, reason: 'busy' };
        const m = token.meta;
        const replyId = lastReplyId();
        // What this End is about to change, for one Undo (D190): the chat's mark and its ledger as they are now; the
        // world's entry and the book follow below, each just before it is written.
        const undo = { worldId: g.cur.worldId, chat: token.id, scene: g.cur.scene ? g.cur.scene.id : g.cur.mark.scene, mark: JSON.parse(JSON.stringify(m[HUB_META_KEY] || g.cur.mark)), hadCanon: 'dooms_canon' in m, canon: m.dooms_canon === undefined ? null : JSON.parse(JSON.stringify(m.dooms_canon)), entry: null, book: null, endedAt: 0 };
        lastEnd = null;
        // Canon over the whole scene, into the chat: the scene's own knowledge, read once per last reply (End again skips a step already run).
        const canonDone = !!(g.cur.mark.end && g.cur.mark.end.canonAt && g.cur.mark.end.canonAt === replyId);
        if (isCanonOn() && !skipCanon && !canonDone) {
            step('canon', 'running');
            // How the player says it ended is read with the scene (D219), and what they said had happened before it opened (D222).
            const before = g.cur.scene && g.cur.scene.note ? String(g.cur.scene.note) : '';
            let r = await updateCanon({ reason: 'scene-end', scope: 'scene', also: wrap, before });
            if (!r.ok && (r.reason === 'busy' || r.reason === 'running')) { await waitForBackground(); await sleep(timing.idleStepMs); r = await updateCanon({ reason: 'scene-end', scope: 'scene', also: wrap, before }); }
            out.canon = r.ok ? 'ok' : 'failed';
            out.canonResult = r;
            step('canon', out.canon);
            if (changed()) return { ...out, reason: 'changed' };
            if (r.ok && m && m[HUB_META_KEY]) m[HUB_META_KEY] = { ...m[HUB_META_KEY], end: { canonAt: replyId } };
        } else if (isCanonOn()) out.canon = canonDone ? 'ok' : 'skipped';
        // The flush: the tracker's stores rebuilt from memory and the chat written through the conditional save; then the snapshot, sealed.
        step('snapshot', 'running');
        try { await saveChatData({ immediate: true }); } catch (e) { log('the flush failed', String(e && e.message || e)); return { ...out, reason: 'flush', error: String(e && e.message || e) }; }
        if (changed()) return { ...out, reason: 'changed' };
        const facts = factsNow();
        const now = Date.now();
        const sceneId = g.cur.scene ? g.cur.scene.id : g.cur.mark.scene;
        const players = playerNames();
        let memory = takeSnapshot(m, { scene: sceneId, takenAt: now, player: players[0] || '' });
        // Relationships: the chat's own sum, folded into where each pair starts in the next scene (docs/relationships-plan.md).
        try { const carried = bondsForCarry(); if (carried) memory.stores.dooms_bonds = carried; } catch (e) { log('the relationships could not be carried', String(e && e.message || e)); }
        await syncFromBook(g.cur.worldId);    // what the player changed in the continuity book since is taken in before anything is written (D189)
        let entry = entryOf(g.cur.worldId);
        undo.entry = JSON.parse(JSON.stringify(entry));
        if (!g.cur.scene) entry = reconcileScenesWithChats(entry, [{ file: token.id || '', meta: m }], g.cur.worldId).entry;    // a record the settings lost: remade from the mark
        const record = entry.scenes.find(x => x.id === sceneId) || null;
        // A stale scene (begun before the memory was last written) keeps the world's memory unless told to replace it (D123).
        const stale = isStaleScene(record, entry.memory);
        const keep = stale && !replaceMemory;
        // The world moves for the scene just ended: over the snapshot's own world state, into the memory, never into the chat (§5.3).
        if (!keep && isLiveWorldOn() && !skipWorld && memory.stores.dooms_world) {
            step('world', 'running');
            const res = await loadPack(packOf(g.cur.worldId));
            if (res.ok) {
                const recapText = skipRecap ? '' : String(recap || '').trim();
                const moved = await moveWorldByGap(g.cur.worldId, res.pack, memory, { id: 'scene', words: 'the scene just played' }, [recapText, ...lastRecaps(entry, 1)].filter(Boolean), { mode: 'after', from: g.cur.mark.startDate, to: facts.date });
                if (moved.ok) memory = moved.memory;
                out.world = moved.ok ? 'ok' : 'failed';
                out.worldResult = moved;
            } else out.world = 'failed';
            step('world', out.world);
            if (changed()) return { ...out, reason: 'changed' };
        } else if (isLiveWorldOn() && memory.stores.dooms_world) out.world = keep ? 'kept' : 'skipped';
        const recapText = skipRecap ? '' : String(recap || '').trim();
        // What the record found the scene to contradict (D190) is kept with the scene: as the sheet had it, else as the record said.
        const found = normalizeConflicts(conflicts !== undefined ? conflicts : (prepared && prepared.id === token.id && prepared.reply === replyId ? prepared.conflicts : []));
        const ended = endSceneRecord(entry, sceneId, { endedAt: now, endDate: facts.date, recap: recapText, noRecap: !recapText, conflicts: found, wrap: String(wrap || '').slice(0, MAX_WRAP) });
        if (found.length) out.conflicts = found.length;
        // The style law (D179): the phrases the narrator leaned on in this scene are held against the next ones. The ones
        // chosen on the End sheet; with no sheet (/endscene), the ones the count chose by itself. It is the narrator's
        // habit, not the world's memory, so it is kept whatever becomes of the memory.
        let style = entry.style;
        if (isStyleLawOn()) try {
            const texts = narratorTexts(chatArray() || []);
            const chosen = Array.isArray(bans) ? bans : countStyle(texts, { names: sceneNames() }).phrases.filter(x => x.ticked);
            style = applyStyle(entry.style, { texts, chosen, scene: sceneId });
            out.style = style.bans.length;
        } catch (e) { log('the style law was not updated', String(e && e.message || e)); }
        // Where the scene's people stand now and the threads it settled and opened (D188): as the End sheet has them, else
        // as the record said when it was written for this chat and this last reply. Like the memory, a scene the world
        // has moved past does not overwrite what a later scene left (unless the memory is replaced with it).
        let cont = entry.continuity;
        const change = continuity !== undefined ? continuity : (prepared && prepared.id === token.id && prepared.reply === replyId ? prepared.change : null);
        if (change && !keep) try {
            // A standing the player wrote in the continuity book is not replaced by an End nobody was shown (D189).
            cont = applyContinuity(entry.continuity, change, { scene: sceneId, at: now, keepEdited: continuity === undefined });
            out.continuity = changeCounts(change);
            if (cont.kept && cont.kept.length) { out.continuity.people -= cont.kept.length; out.continuityKept = cont.kept.slice(); }
        } catch (e) { log('the continuity was not updated', String(e && e.message || e)); }
        // The scene's world events (D235): as the End sheet has them, else as the record said when it was written for this chat and this last reply.
        const saidNews = news !== undefined ? news : (prepared && prepared.id === token.id && prepared.reply === replyId ? prepared.news : null);
        // The story's overarching plot (D236): as the End sheet has it (the player's edits, or emptied), else as the record
        // wrote it for this chat and this last reply. Like the continuity, a scene the world has moved past does not overwrite it.
        const saidPlot = plot !== undefined ? String(plot || '').trim() : (prepared && prepared.id === token.id && prepared.reply === replyId ? prepared.plot : null);
        const arc = typeof saidPlot === 'string' && !keep ? saidPlot.slice(0, MAX_PLOT) : entry.plot;
        if (arc !== entry.plot) out.plot = arc ? 'kept' : 'cleared';
        prepared = null;
        putEntry(g.cur.worldId, { ...ended.entry, memory: keep ? entry.memory : memory, style, continuity: cont, plot: arc }, { source: 'end', world: g.cur.worldId });
        out.snapshot = keep ? 'kept' : 'ok';
        m[HUB_META_KEY] = markEnded(m[HUB_META_KEY] || g.cur.mark, { endedAt: now, endDate: facts.date });
        try { await bridge().saveChat(); } catch (e) { log('the mark could not be saved', String(e && e.message || e)); }
        current = { worldId: g.cur.worldId, mark: m[HUB_META_KEY] };
        step('snapshot', out.snapshot);
        // The world's other stories hear of the scene (D235): what it did that the wider world would notice, and how it
        // moved the world's clocks (the memory before the End against the memory after it), kept with the world for their
        // next scenes. A scene the world has moved past sends its events and no clock: its memory was not kept.
        if (isNewsShared(g.cur.worldId)) try {
            const pk = packOf(g.cur.worldId);
            let moves = [];
            if (!keep && memory.stores.dooms_world) {
                const res = await loadPack(pk);
                const was = undo.entry.memory && undo.entry.memory.stores ? undo.entry.memory.stores.dooms_world : null;
                if (res.ok) moves = clockChanges(was ? normalizeWorldState(was) : null, normalizeWorldState(memory.stores.dooms_world), res.pack);
            }
            const sent = postNews(readNews(pk), { story: g.cur.worldId, scene: sceneId, at: now, date: facts.date, time: timeReached(facts.time), events: cleanEvents(saidNews), clocks: moves });
            if (sent.posted || sent.replaced.length) putNews(pk, sent.news, { source: 'end-news', world: pk });
            undo.news = { pack: pk, replaced: sent.replaced };
            out.news = { events: sent.news.items.filter(i => i.kind === 'event' && i.story === g.cur.worldId && i.scene === sceneId && i.at === now).length, clocks: moves.length, to: otherStories(g.cur.worldId) };
        } catch (e) { log('the chapter\'s world events were not sent out', String(e && e.message || e)); }
        // The continuity book (D189): the world's own lorebook, brought up to what the continuity now says.
        step('book', 'running');
        const mirrored = await mirrorBook(g.cur.worldId);
        out.book = mirrored.state;
        out.bookResult = mirrored;
        step('book', out.book);
        undo.book = mirrored.undo || null;
        undo.endedAt = now;
        // What this End changed in the world, written down (D206): the scene can be deleted later and its changes taken back.
        const logged = await writeSceneLog(g.cur.worldId, sceneId, undo.entry);
        undo.log = logged.ok ? logged.file : '';
        out.log = logged.ok ? logged.changes : -1;
        lastEnd = undo;
        out.undo = true;
        mountStrip();
        log(`chapter ${sceneId} ended and remembered`, { canon: out.canon, world: out.world, snapshot: out.snapshot, stale });
        return { ...out, ok: true, stale, scene: ended.scene, memory: { takenAt: memory.takenAt, facts: memory.facts } };
    } catch (e) {
        const error = String(e && e.message || e);
        log('End failed', error);
        return { ...out, reason: 'error', error };
    } finally {
        ending = false;
        notify({ source: 'end' });
    }
}

/** Prepare and commit in one go (the command path and the tests). */
export async function endScene(opts = {}) {
    const p = await prepareEnd();
    if (!p.ok) return p;
    return commitEnd({ recap: p.recap, ...opts });
}

export function isEnding() {
    return ending;
}

// ─── One Undo of the last End (D190) ────────────────────────────────────

let lastEnd = null;    // what the last End changed, kept until another scene starts, another End runs or the chat changes; never stored

/**
 * Whether the last End can still be put back: its scene's chat is in
 * front, the scene is ended as that End left it, and the world has not
 * gone on to another scene since.
 * @returns {{ ok: boolean, scene?: string, reason?: string }}
 */
export function canUndoEnd() {
    if (!lastEnd || !lastEnd.entry) return { ok: false, reason: 'none' };
    if (ending || continuing) return { ok: false, reason: 'running' };
    if (chatId() !== lastEnd.chat) return { ok: false, reason: 'wrong-chat' };
    const entry = store().worlds[lastEnd.worldId];
    const record = entry ? entry.scenes.find(x => x.id === lastEnd.scene) : null;
    if (!record || record.status !== 'ended' || record.endedAt !== lastEnd.endedAt) return { ok: false, reason: 'moved-on' };
    if (entry.seq !== lastEnd.entry.seq || openSceneOf(entry)) return { ok: false, reason: 'moved-on' };
    return { ok: true, scene: lastEnd.scene };
}

/**
 * The last End put back, all of it (D190): the scene is open again with
 * its mark as it was; the world's entry is as it was before the End (the
 * record, the memory with the world as it stood, where people stand, the
 * threads, the style law); the chat's ledger is as it was before Canon
 * read the scene; and in the continuity book the entries that End made
 * are taken out and the texts it replaced are put back. What it sent out
 * for the world's other stories (D235) is taken back. The chat's
 * messages were never touched by End and are not touched here.
 * @returns {Promise<{ ok: boolean, reason?: string, scene?: string, book?: string, error?: string }>}
 */
export async function undoEnd() {
    const can = canUndoEnd();
    if (!can.ok) return can;
    if (ST.is_send_press === true) return { ok: false, reason: 'busy' };
    const u = lastEnd;
    const m = meta();
    if (!m) return { ok: false, reason: 'wrong-chat' };
    ending = true;
    try {
        // The book first: it is the one thing outside DES's own stores, and the least sure to answer.
        let book = 'off';
        if (u.book && u.book.name) {
            try {
                await bookStep((async () => {
                    const api = books();
                    const data = await api.load(u.book.name);
                    if (!data || !data.entries) throw new Error('the book could not be read');
                    for (const t of u.book.texts) if (data.entries[t.uid]) data.entries[t.uid].content = t.content;
                    for (const uid of u.book.created) { if (typeof api.remove === 'function') await api.remove(u.book.name, data, uid); else delete data.entries[uid]; }
                    await api.save(u.book.name, data);
                })());
                book = 'ok';
            } catch (e) { book = 'failed'; log('the continuity book could not be put back', String(e && e.message || e)); }
        }
        // The world's entry as it was. A book this End made stays (emptied of what End wrote): the world goes on knowing it is its own.
        const before = normalizeWorldEntry(u.entry);
        if (u.book && u.book.made && book === 'ok') before.continuity = trackWritten(before.continuity, u.book.name, []);
        putEntry(u.worldId, before, { source: 'undo-end', world: u.worldId });
        // What that End sent out for the world's other stories goes (D235), and what it replaced of an earlier End is back.
        if (u.news) try {
            const took = withdrawNews(readNews(u.news.pack), { story: u.worldId, scene: u.scene, at: u.endedAt });
            putNews(u.news.pack, restoreNews(took.news, u.news.replaced), { source: 'undo-end-news', world: u.news.pack });
        } catch (e) { log('the chapter\'s world events could not be taken back', String(e && e.message || e)); }
        // The chat: the scene's mark and the ledger as they were before End.
        m[HUB_META_KEY] = u.mark;
        if (u.hadCanon) m.dooms_canon = u.canon; else delete m.dooms_canon;
        try { onCanonChatChanged(); } catch (e) { log('the ledger could not be read again', String(e && e.message || e)); }
        try { await bridge().saveChat(); } catch (e) { log('the chat could not be saved after the Undo', String(e && e.message || e)); }
        current = { worldId: u.worldId, mark: m[HUB_META_KEY] };
        lastEnd = null;
        prepared = null;
        mountStrip();
        if (u.log) await dropLastLoggedEnd(u.log);    // the End that is undone did not happen: its part of the scene's log goes (D206)
        log(`the End of chapter ${u.scene} is undone`, { book });
        return { ok: true, scene: u.scene, book };
    } catch (e) {
        return { ok: false, reason: 'error', error: String(e && e.message || e) };
    } finally {
        ending = false;
        notify({ source: 'undo-end' });
    }
}

// ─── Starting from the Atlas (D174) ─────────────────────────────────────

/**
 * Whether a scene can be started from the chat in front, and in which
 * world (D174): between scenes, in the world of the ended scene in
 * front; in a chat that was taken as a world's beginning, in that world.
 * A scene being played or set aside must be ended first; a chat whose
 * world is not played as scenes has Play as scenes instead.
 * @returns {{ ok: boolean, reason: string, worldId?: string, number?: number, card?: string, scene?: object }}
 */
export function sceneStartPlan() {
    if (!isHubOn()) return { ok: false, reason: 'off' };
    const cur = currentScene();
    let worldId = '';
    if (cur) {
        if (!cur.ended) return { ok: false, reason: 'scene-open', scene: cur.scene };
        worldId = cur.worldId;
    } else {
        // A chat that is no scene starts a scene of the story it began (D216); a chat that began none has Play as scenes.
        worldId = storyInFront();
        const e = worldId ? store().worlds[worldId] : null;
        if (!e || !e.memory) return { ok: false, reason: 'not-scenes' };
    }
    const g = guardStart(worldId);
    if (!g.ok) return { ok: false, reason: g.reason, scene: g.scene };
    return { ok: true, reason: '', worldId, number: g.entry.seq + 1, card: g.card.name, newCard: !!g.card.fresh };
}

/**
 * Whether a scene of a world can be started whatever chat is in front
 * (D194): the Atlas showing a world that was picked, not the chat's.
 * @returns {{ ok: boolean, reason: string, worldId?: string, number?: number, card?: string, scene?: object }}
 */
export function startPlanFor(worldId) {
    const g = guardStart(worldId);
    if (!g.ok) return { ok: false, reason: g.reason, scene: g.scene };
    return { ok: true, reason: '', worldId: g.id, number: g.entry.seq + 1, card: g.card.name, newCard: !!g.card.fresh };
}

// ─── The world's map (D172, D173) ───────────────────────────────────────

/**
 * What the Atlas should show for the chat in front (D173). A scene that
 * has ended is a chat the world has moved on from: End moves the world in
 * the memory, and later scenes change it further, so the Atlas reads the
 * world's memory there, not the chat. Any other chat (a long chat, a
 * scene still being played, one set aside) is read as it is.
 * @returns {{ kind: 'chat' } | { kind: 'world', worldId: string, scene: string, open: object|null, memory: object }}
 *   `open` is the world's open scene's record when there is one (its chat holds the live map), else null
 */
export function atlasSource() {
    const cur = currentScene();
    if (!cur || !cur.ended) return { kind: 'chat' };
    const entry = store().worlds[cur.worldId];
    if (!entry || !entry.memory) return { kind: 'chat' };
    const open = openSceneOf(entry);
    return { kind: 'world', worldId: cur.worldId, scene: cur.mark.scene, open: open && !open.gone ? JSON.parse(JSON.stringify(open)) : null, memory: JSON.parse(JSON.stringify(entry.memory)) };
}

/**
 * A world as the Atlas shows it when it is picked there (D194), whatever
 * chat is in front: its memory, as between scenes; before its first scene
 * has ended, the pack's own beginning (nothing is written by the look).
 * @returns {null | { kind: 'world', worldId: string, scene: string, picked: true, open: object|null, memory: object }}  null when the hub has no such world
 */
export function worldSource(worldId, pack) {
    const id = String(worldId || '').trim();
    const entry = id ? store().worlds[id] : null;
    if (!entry || !pack) return null;
    const open = openSceneOf(entry);
    return { kind: 'world', worldId: id, scene: '', picked: true, open: open && !open.gone ? JSON.parse(JSON.stringify(open)) : null, memory: JSON.parse(JSON.stringify(memoryFor(entry, pack, id))) };
}

/**
 * The world's own copy of the map replaced (D173): the Atlas edited
 * between scenes. Refused while a scene is open: that scene's chat holds
 * the live map and its End would write over this one. The memory's date
 * is not moved, so no scene becomes stale by it. A world no scene has
 * ended in has no memory yet: given its `pack`, one is begun from the
 * pack's seed to hold the map (D194), as a round of hooks begins one; it
 * is not one an End wrote (takenAt 0), so the first scene starts as ever.
 */
export function setWorldBook(worldId, book, { pack = null } = {}) {
    const id = String(worldId || '').trim();
    const entry = id ? store().worlds[id] : null;
    if (!entry) return { ok: false, reason: 'no-memory' };
    const has = !!(entry.memory && entry.memory.stores && entry.memory.stores.dooms_world);
    if (!has && !pack) return { ok: false, reason: 'no-memory' };
    const open = openSceneOf(entry);
    if (open && !open.gone) return { ok: false, reason: 'scene-open', scene: JSON.parse(JSON.stringify(open)) };
    const memory = has ? entry.memory : memoryFor(entry, pack, id);
    putEntry(id, normalizeWorldEntry({ ...entry, memory: { ...memory, stores: { ...memory.stores, dooms_atlas: normalizeBook(book) } } }), { source: 'map', world: id });
    return { ok: true, reason: '' };
}

/**
 * A map edit made in the scene being played is the world's at once
 * (D173): the chat's book is copied into the world's memory, so a scene
 * left without an End loses no map work. Only for the world's open scene,
 * and not for one the memory has already moved past (its End keeps the
 * newer memory, D123). False when nothing was carried.
 */
export function carrySceneBook(book) {
    const cur = currentScene();
    if (!cur || cur.ended || !cur.scene || cur.scene.status !== 'open') return false;
    const entry = store().worlds[cur.worldId];
    if (!entry || !entry.memory || isStaleScene(cur.scene, entry.memory)) return false;
    putEntry(cur.worldId, { ...entry, memory: { ...entry.memory, stores: { ...entry.memory.stores, dooms_atlas: normalizeBook(book) } } }, { source: 'map', world: cur.worldId });
    return true;
}

// ─── A chat taken as where a world's scenes begin (D131, D172) ──────────

const ADOPT_MESSAGES = 40;    // how far back the record of the chat so far reads when it is not read whole
const ADOPT_PAGES_MAX = 60;   // the most passes a whole chat is read in (D198): a longer one is read from that many pages back
const ADOPT_RECAP_CHARS = 1200;    // a whole chat's record has more to say than one scene's; a scene's record holds 1500
const ADOPT_TRUNCATION = 2400;     // a whole read cuts a long message later than a scene's record does (1200): it is read once, to keep
const ADOPT_ONCE_ADDS = 48;        // what the ledger may add from a whole chat handed to it in one request (a scene's page: 16)
/** A failure that says the connection is being held back (a proxy's or a provider's limit): the second try waits longer. */
const RATE_LIMITED = /\b429\b|too many requests|rate.?limit|overloaded|quota|slow down|try again later/i;
let adopting = false;
let adoptStop = false;        // Stop was pressed while a whole chat was being read
/**
 * A whole chat's read in hand (D198): the record's passes, or the ledger's.
 * Kept between calls, so a pass that failed or a read that was stopped is
 * taken up where it stood. Each pass builds on the ones before it, and ten
 * good ones are not asked for again because the eleventh failed.
 * { part, meta, id, pages, total, at, states, recap, draft, people, maxChars, added, error }
 */
let adoptRun = null;
let adoptReading = false;     // a whole read is being asked for: a second one is refused, not run beside it
const sameChat = (run) => !!run && meta() === run.meta && (chatId() === undefined || chatId() === run.id);
const beginRun = (part, players, once = false) => {
    const { pages, leads, total } = adoptPages(players, { once });
    return { part, once: !!once, meta: meta(), id: chatId(), pages, leads, total, at: 0, states: pages.map(() => 'wait'), recap: '', draft: null, people: null, maxChars: 0, added: 0, error: '' };
};
/** A read as the panel shows it: which pass it is on, and every pass's state (wait | run | retry | done | failed | skipped), in order. */
const runView = (run) => ({ part: run.part, page: Math.min(run.at + 1, run.pages.length), pages: run.pages.length, states: run.states.slice(), error: run.error, ...(run.withLedger ? { ledger: true } : {}) });
const tell = (onStep, run) => { try { if (typeof onStep === 'function') onStep(runView(run)); } catch (e) { /* the panel is gone */ } };
/**
 * The wait before a failed request's second try: a few seconds, or longer
 * when the failure says the connection is being held back (429, "too many
 * requests"). The requests of a read are never sent together, one waits for
 * the one before it; this is for a limit on how many may be sent a minute.
 * Stop cuts it short.
 */
async function waitToRetry(failure) {
    const ms = RATE_LIMITED.test(String(failure || '')) ? timing.rateMs : timing.retryMs;
    const until = Date.now() + ms;
    while (!adoptStop && Date.now() < until) await sleep(Math.min(timing.idleStepMs, Math.max(1, until - Date.now())));
    await whenIdle();
}

/** A whole chat's pages, oldest first, as the record and the ledger read them (D198); with `once` the chat is one page, for one request. */
function adoptPages(players, { once = false } = {}) {
    const all = sceneTranscriptParts(chatArray() || [], { budget: once ? Infinity : RECAP_BUDGET, persona: players[0] || 'Player', truncation: ADOPT_TRUNCATION, maxPages: Infinity });
    const kept = all.length > ADOPT_PAGES_MAX ? all.slice(all.length - ADOPT_PAGES_MAX) : all;
    // Each page with the lines that lead into it (D199): a pass reads across the seam it was cut at.
    return { pages: kept.map(x => x.text), leads: kept.map(x => x.lead), total: all.length, chars: all.reduce((n, x) => n + x.text.length, 0) };
}

/**
 * How much there is to read in the chat in front (D198), for the panel to
 * say before anything is asked: its messages, the passes the whole of it
 * takes (a pass is a page of the chat's text, one request), whether it
 * is longer than is read, and about how many tokens the whole of it is,
 * for the choice of reading it in one request.
 * @returns {{ messages: number, pages: number, capped: boolean, recent: number, tokens: number }}
 */
export function adoptReach() {
    try {
        const list = (chatArray() || []).filter(m => m && typeof m === 'object' && !m.is_system && typeof m.mes === 'string' && m.mes.trim());
        const p = adoptPages(playerNames());
        return { messages: list.length, pages: p.pages.length, capped: p.total > p.pages.length, recent: Math.min(ADOPT_MESSAGES, list.length), tokens: Math.ceil(p.chars / 4 / 1000) * 1000 };    // the one-request read is the whole chat, whatever its length
    } catch (e) {
        return { messages: 0, pages: 0, capped: false, recent: 0, tokens: 0 };
    }
}

/** Stop pressed while a whole chat is being read: the pass in hand finishes and no more are asked for. What was read is kept, to carry on from. */
export function stopAdopt() {
    adoptStop = true;
}

/** A read of the chat in front that stopped part-way (a pass failed, or Stop), as the panel shows it; null when there is none. */
export function adoptPaused() {
    return adoptRun && sameChat(adoptRun) && adoptRun.at < adoptRun.pages.length ? runView(adoptRun) : null;
}

/** A read that stopped part-way let go: the next one starts from the chat's first page. */
export function dropAdoptRead() {
    adoptRun = null;
    adoptStop = false;
}

export function isAdopting() {
    return adopting;
}

/** The Lore Library campaign that is switched on, or null (plain data: the lorebook cluster is not loaded for it). */
function activeCampaign() {
    return activeCampaignOf(extensionSettings);
}

/** The character the chat in front is with: its index, avatar and name; null in a group or with none. */
function chatCard() {
    const b = bridge();
    if (b.groupId()) return null;
    const i = b.characterId();
    const list = b.characters();
    const c = i !== undefined && i !== null && list[Number(i)] ? list[Number(i)] : null;
    return c && c.avatar ? { index: Number(i), avatar: String(c.avatar), name: String(c.name || '') } : null;
}

/** A world id no world of the player's has yet, made from a name. */
function freeWorldId(name) {
    const packs = liveWorldConfig(extensionSettings).customPacks || {};
    const worlds = store().worlds;
    const base = normalizePack({ id: name, name }).pack.id || 'world';
    const taken = (id) => id === BLANK_PACK_ID || Object.prototype.hasOwnProperty.call(packs, id) || Object.prototype.hasOwnProperty.call(worlds, id);
    let id = base;
    for (let n = 2; taken(id) && n < 500; n++) id = `${base}-${n}`;
    return id;
}

/**
 * What playing the chat in front as scenes would do (D172), nothing
 * changed: the world it would be, the card that narrates it, and whether
 * a memory would be replaced.
 *
 * With a campaign on, the campaign decides the world (D213): the world it
 * is attached to; one it has none, the chat's own world when that is one
 * of the player's and in no campaign (it becomes the campaign's), else a
 * new one named after the campaign. A chat whose own world is another
 * campaign's, or is not the one this campaign has, is refused: the mix-up
 * is said, not played into. With no campaign on: the chat's own world
 * when it has one of the player's, else a new one named after the chat's.
 * @returns {{ ok: boolean, reason: string, world?: { id: string, name: string, made: boolean }, campaign?: { id: string, name: string }|null, card?: { avatar: string, name: string }, replaces?: boolean, scenes?: number, boundTo?: string, other?: { id: string, name: string }, theirs?: { id: string, name: string } }}
 */
export function scenesPlan() {
    if (!isHubOn()) return { ok: false, reason: 'off' };
    if (chatId() === undefined || !meta()) return { ok: false, reason: 'no-chat' };
    if (bridge().groupId()) return { ok: false, reason: 'group' };
    if (currentScene()) return { ok: false, reason: 'scene' };
    const state = getWorldState();
    if (!state) return { ok: false, reason: 'no-world' };
    const card = chatCard();
    if (!card) return { ok: false, reason: 'no-card' };
    const campaign = activeCampaign();
    const own = ownWorlds(extensionSettings);
    const mine = (id) => !!id && own[id] !== undefined;
    const worlds = store().worlds;
    const pack = getActivePack();
    const named = (id) => ({ id, name: own[id] || id, made: false });
    const had = campaign ? campaignWorldId(extensionSettings, campaign.id) : '';
    let world;
    if (mine(state.pack)) {
        world = { id: state.pack, name: (pack && pack.name) || own[state.pack] || state.pack, made: false };
        if (campaign) {
            // The chat's own world against the campaign that is on (D213, D238): a world holds many campaigns, so only a
            // campaign that sits in another world, or a story this chat began in another campaign, stands in the way.
            if (had && had !== state.pack) return { ok: false, reason: 'other-world', world, campaign, other: { id: had, name: own[had] || had } };
            const began = storyOfChat(worlds, state.pack, chatId(), card.avatar);
            const theirsId = began ? storyCampaignOf(worlds, began) : '';
            const theirs = theirsId ? campaignsOf(extensionSettings).find(c => c.id === theirsId) : null;
            if (theirs && theirs.id !== campaign.id) return { ok: false, reason: 'other-campaign', world, campaign, theirs };
        }
    } else if (had) world = named(had);
    else {
        const name = (campaign && campaign.name) || state.name || (pack && pack.name) || 'The world';
        world = { id: freeWorldId(name), name, made: true };
    }
    // The story (D216): the one this chat began, taken again; else a new one in that world. A world's other stories are
    // never touched: scenes belong to one chat's story, the world is shared.
    const mineStory = world.made ? '' : storyOfChat(worlds, world.id, chatId(), card.avatar);
    const story = { id: mineStory || (world.made ? world.id : nextStoryId(worlds, world.id)), made: !mineStory, others: world.made ? 0 : storyIdsOf(worlds, world.id).filter(x => x !== mineStory).length };
    const entry = (mineStory && worlds[story.id]) || null;
    // One card, one story (D114): a story that has its narrator keeps it; else the chat's card is the narrator, unless it narrates another.
    const bound = entry && entry.card ? cardOf(story.id) : null;
    const other = bound ? '' : worldOfCard(card.avatar);
    const each = cfg().sceneCards;
    // With a card for every scene (D209) a world needs no narrator of its own: a chat on a card that narrates another world
    // is taken all the same, and the card stays that world's (D214). Without, it is refused: the scenes would be chats on it.
    if (other && other !== story.id && !each) return { ok: false, reason: 'bound-elsewhere', boundTo: other, world, campaign, card: { avatar: card.avatar, name: card.name } };
    const narrator = bound ? { avatar: bound.avatar, name: bound.name } : other && other !== story.id ? { avatar: '', name: SCENE_NARRATOR_NAME } : { avatar: card.avatar, name: card.name };
    return { ok: true, reason: '', world, story, campaign, card: narrator, sceneCards: each, replaces: !!(entry && entry.memory && entry.memory.takenAt), scenes: entry ? entry.scenes.filter(x => x.id !== ADOPTED_ID).length : 0 };
}

// ─── The campaign's world (D213) ────────────────────────────────────────
//
// The Lore Library's active campaign decides the world the Atlas shows and
// the world a scene is started in, as it decides which version of a
// character is in play. One campaign, one world; the link is the world
// entry's `campaign`. The pure parts are in src/utils/hub.js.

let campaignApi = null;    // test hook: how a campaign is switched to and made

/** Test hook: the Lore Library's own doings ({ switchTo, create }), or null for its own. */
export function __setCampaignApi(api) {
    campaignApi = api && typeof api === 'object' ? api : null;
}

function defaultCampaignApi() {
    const lib = () => import('../lorebook/campaignManager.js');
    return {
        switchTo: async (id) => (await lib()).setActiveCampaign(id || null),
        create: async (name) => (await lib()).createCampaign(name),
    };
}
const campaignsApi = () => campaignApi || defaultCampaignApi();

/** The Lore Library campaign that is switched on: { id, name }; null when none is. */
export function campaignNow() {
    return activeCampaignOf(extensionSettings);
}

/** Whether campaigns decide the world (D213): scenes on, and the Lore Library on. With the Lore Library off a world is the chat's own, as before. */
export function campaignsDecide() {
    return isHubOn() && loreLibraryOn(extensionSettings);
}

/**
 * The Lore Library's campaigns in its order, each with the world it is
 * attached to.
 * @returns {{ id: string, name: string, active: boolean, world: { id: string, name: string }|null }[]}
 */
export function campaignList() {
    store();
    const own = ownWorlds(extensionSettings);
    const now = campaignNow();
    return campaignsOf(extensionSettings).map(c => {
        const w = campaignWorldId(extensionSettings, c.id);
        return { id: c.id, name: c.name, active: !!now && now.id === c.id, world: w ? { id: w, name: own[w] || w } : null };
    });
}

/** The world a campaign is attached to; '' when it has none. */
export function worldOfCampaign(campaignId) {
    store();
    return campaignWorldId(extensionSettings, campaignId);
}

/**
 * The campaign a story is part of: { id, name }; null when it is in none
 * (D238). Given a world's own id, that is its first story's.
 */
export function campaignOfWorld(worldId) {
    const id = campaignIdOf(worldId);
    if (id) return campaignsOf(extensionSettings).find(c => c.id === id) || null;
    // A world's own id whose first story names none: the first campaign that sits in the world.
    const sid = String(worldId || '');
    return sid && packOf(sid) === sid ? worldCampaigns(sid)[0] || null : null;
}

/** The campaigns that sit in a world (D238): [{ id, name }], in the Lore Library's order. */
export function worldCampaigns(worldId) {
    store();
    return campaignsInWorld(extensionSettings, packOf(worldId));
}

/** A campaign's stories (D238), in the order they were begun. */
export function campaignStories(campaignId) {
    store();
    return campaignStoryIds(extensionSettings, campaignId);
}

/** Every world of the player's with the campaign it is attached to, by name: the list a campaign's world is chosen from. */
export function worldsWithCampaigns() {
    store();
    return worldsByCampaign(extensionSettings);
}

/**
 * The world a campaign sits in, set (D213, D238). A world holds many
 * campaigns: putting a campaign in a world never takes another campaign
 * out of it, and no story changes campaign. A campaign that already has
 * stories in another world is refused ('has-stories'): its stories would
 * be left behind. With no `worldId` the campaign is in no world (refused
 * the same way while it has stories).
 * @returns {Promise<{ ok: boolean, reason: string, worldId?: string, was?: string, from?: string }>}
 *   `was`: the world the campaign was in, when it was another; `from` is always '' (nothing is taken from another campaign)
 */
export async function attachWorld(campaignId, worldId) {
    const cid = String(campaignId || '').trim();
    const wid = String(worldId || '').trim();
    const all = campaignsOf(extensionSettings);
    if (!all.some(c => c.id === cid)) return { ok: false, reason: 'no-campaign' };
    const own = ownWorlds(extensionSettings);
    if (wid && own[wid] === undefined) return { ok: false, reason: 'no-world' };
    if (ending || adopting || continuing) return { ok: false, reason: 'busy' };
    const s = store();
    const was = campaignWorldId(extensionSettings, cid);
    if (was === wid) return { ok: true, reason: '', worldId: wid, was: '', from: '' };
    const played = Object.keys(s.worlds).filter(id => packOf(id) !== wid && storyCampaignOf(s.worlds, id) === cid && !entryUntouched(s.worlds[id]));
    if (played.length) return { ok: false, reason: 'has-stories', worldId: wid, was };
    const campaigns = { ...(s.campaigns || {}) };
    if (wid) campaigns[cid] = { world: wid }; else delete campaigns[cid];
    s.campaigns = campaigns;
    // The world's stories that are in no campaign join this one, with their continuity books (D189); a story of another campaign never moves.
    const joining = wid ? storyIdsOf(s.worlds, wid).filter(id => !storyCampaignOf(s.worlds, id)) : [];
    for (const id of joining) s.worlds[id] = { ...s.worlds[id], campaign: cid };
    saveStore({ source: 'campaign', world: wid || was });
    try {
        const api = books();
        for (const id of joining) { const e = s.worlds[id]; const b = e && e.continuity && e.continuity.book ? e.continuity.book.name : ''; if (b) await bookStep(api.file(cid, b)); }
    } catch (e) { log('a continuity book could not be filed with its campaign', String(e && e.message || e)); }
    log(`${cid} sits in ${wid || 'no world'}`, { was, joined: joining });
    return { ok: true, reason: '', worldId: wid, was: was && was !== wid ? was : '', from: '' };
}

/**
 * A story moved to another campaign of its world (D238), as when a story
 * was filed under the wrong one. The campaign must sit in the story's
 * world, or in none (it is then put there). The story's continuity book
 * goes with it: out of the old campaign's books, into the new one's. No
 * other story changes.
 * @returns {Promise<{ ok: boolean, reason: string, was?: string }>}
 */
export async function setStoryCampaign(storyId, campaignId) {
    const sid = String(storyId || '').trim();
    const cid = String(campaignId || '').trim();
    const s = store();
    if (!sid || !s.worlds[sid] || entryUntouched(s.worlds[sid])) return { ok: false, reason: 'no-story' };
    if (cid && !campaignsOf(extensionSettings).some(c => c.id === cid)) return { ok: false, reason: 'no-campaign' };
    if (ending || adopting || continuing) return { ok: false, reason: 'busy' };
    const pack = packOf(sid);
    const home = cid ? campaignWorldId(extensionSettings, cid) : '';
    if (home && home !== pack) return { ok: false, reason: 'other-world', world: home };
    const was = storyCampaignOf(s.worlds, sid);
    if (was === cid) return { ok: true, reason: '', was };
    s.worlds[sid] = { ...s.worlds[sid], campaign: cid };
    if (cid && !home) s.campaigns = { ...(s.campaigns || {}), [cid]: { world: pack } };
    saveStore({ source: 'campaign', world: sid });
    const book = s.worlds[sid].continuity && s.worlds[sid].continuity.book ? s.worlds[sid].continuity.book.name : '';
    if (book) {
        try {
            const api = books();
            if (was && typeof api.unfile === 'function') await bookStep(api.unfile(was, book));
            if (cid) await bookStep(api.file(cid, book));
        } catch (e) { log('a continuity book could not be moved with its story', String(e && e.message || e)); }
    }
    log(`${sid} is part of ${cid || 'no campaign'}`, { was });
    return { ok: true, reason: '', was };
}

// ─── Adding a chat to the Atlas (D239) ──────────────────────────────────

/** Where the name an alternate story was given waits in the chat, until the chat is read and the story is made. */
export const STORY_NAME_KEY = 'dooms_atlas_story';

/**
 * Whether the chat in front is part of no world yet (D239): the Atlas then
 * asks to add it. A scene, a chat a story began, and a chat moved into one
 * of the player's worlds are all part of one.
 */
export function chatNeedsJoin() {
    try {
        if (!isHubOn() || chatId() === undefined || !meta() || bridge().groupId()) return false;
        if (currentScene() || storyInFront()) return false;
        const state = getWorldState();
        if (!state) return false;
        if (ownWorlds(extensionSettings)[state.pack] === undefined) return true;
        // The chat carries one of the player's worlds, and is no story of it; the campaign that is on sits in no world yet (D244): the same question.
        return !!campaignAwaitingWorld();
    } catch (e) { return false; }
}

/**
 * The campaign that is on, when it sits in no world yet (D244): { id, name }; else null. The walk-through offers to put
 * it in the world picked, in place of making another campaign.
 */
export function campaignAwaitingWorld() {
    try {
        if (!campaignsDecide()) return null;
        const c = activeCampaign();
        return c && c.id && !campaignWorldId(extensionSettings, c.id) ? { id: c.id, name: c.name || c.id } : null;
    } catch (e) { return null; }
}

/** Every world of the player's for the walk-through: its campaigns, stories and chapters. */
export function joinWorlds() {
    store();
    return worldsByCampaign(extensionSettings).map(w => ({ id: w.id, name: w.name, campaigns: w.campaigns, stories: w.stories, scenes: w.scenes, books: worldBooks(w.id) }));
}

/** A campaign's stories by name, the first (the OG) first. */
export function campaignStoryNames(campaignId) {
    const ids = campaignStories(campaignId);
    if (!ids.length) return [];
    const all = worldStories(packOf(ids[0]));
    return ids.map(id => (all.find(x => x.id === id) || { name: id }).name);
}

// ─── A world's lorebooks (D242) ──────────────────────────────────────────

/** The lorebooks a world offers to its campaigns (D242): names, in the order they were added. */
export function worldBooks(packId) {
    const list = store().books[packOf(String(packId || ''))];
    return Array.isArray(list) ? [...list] : [];
}

/** The world's list set to `names` (D242). Nothing is switched on or off, and no campaign's own books change. */
export function setWorldBooks(packId, names) {
    const pack = packOf(String(packId || ''));
    if (!pack) return { ok: false, reason: 'no-world' };
    const hub = store();
    const list = cleanBookNames(names);
    if (list.length) hub.books[pack] = list; else delete hub.books[pack];
    saveStore({ source: 'books' });
    return { ok: true, reason: '', books: list };
}

/** `names` added to the world's list, after the ones there (D242). */
export function addWorldBooks(packId, names) {
    return setWorldBooks(packId, [...worldBooks(packId), ...cleanBookNames(names)]);
}

/** The world's lorebooks as a campaign in it has them (D242): each with whether the campaign uses it. */
export function campaignBookPicks(campaignId) {
    const id = String(campaignId || '');
    const lb = extensionSettings.lorebook;
    const rec = id && lb && lb.campaigns ? lb.campaigns[id] : null;
    const world = id ? campaignWorldId(extensionSettings, id) : '';
    const mine = new Set(rec && Array.isArray(rec.books) ? rec.books : []);
    return { campaign: rec ? { id, name: String(rec.name || '') } : null, world, books: worldBooks(world).map(name => ({ name, on: mine.has(name) })) };
}

/**
 * One of the world's lorebooks taken up or put down by a campaign in that
 * world (D242): filed with the campaign, so the Lore Library switches it on
 * and off with the campaign's other books. The book itself is not changed,
 * and stays on the world's list either way.
 */
export async function setCampaignBook(campaignId, name, on) {
    const id = String(campaignId || '');
    const book = String(name || '').trim();
    const lb = extensionSettings.lorebook;
    if (!id || !lb || !lb.campaigns || !lb.campaigns[id]) return { ok: false, reason: 'no-campaign' };
    const world = campaignWorldId(extensionSettings, id);
    if (!book || !worldBooks(world).includes(book)) return { ok: false, reason: 'no-book' };
    try {
        const api = books();
        if (on) await api.file(id, book); else await api.unfile(id, book);
        notify({ source: 'books' });
        return { ok: true, reason: '' };
    } catch (e) { return { ok: false, reason: 'error', error: String(e && e.message || e) }; }
}

let bookLister = null;
/** Test hook: how the lorebooks switched on now are listed, or null for SillyTavern's. */
export function __setActiveBooks(fn) { bookLister = typeof fn === 'function' ? fn : null; }

/** The lorebooks switched on now, in SillyTavern's own list (D239). */
export async function activeBookNames() {
    if (bookLister) return bookLister();
    try { const api = await import('../lorebook/lorebookAPI.js'); return [...(api.getActiveWorldNames() || [])]; } catch (e) { return []; }
}

/** A short description written by the model ("Write it for me", D239): the prompt's answer as it came, or '' with the reason. */
export async function writeShort(prompt) {
    try {
        const r = await request(prompt, { label: 'describe', maxMs: 120000 });
        if (r.busy) return { ok: false, reason: 'busy', text: '' };
        return { ok: true, reason: '', text: r.text };
    } catch (e) { return { ok: false, reason: 'error', text: '', error: String(e && e.message || e) }; }
}

/**
 * A new world of the player's own (D239): an empty one, with the Workshop
 * characters who belong there as its cast (heard of, at no place yet).
 * Its map, places and clocks are set up later from its dashboard.
 * @returns {Promise<{ ok: boolean, reason: string, worldId?: string, errors?: string[] }>}
 */
export async function makeWorld({ name = '', description = '', icon = '', cast = [] } = {}) {
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!clean) return { ok: false, reason: 'no-name' };
    if (Object.values(ownWorlds(extensionSettings)).some(n => sameName(n, clean))) return { ok: false, reason: 'taken' };
    const id = freeWorldId(clean);
    const people = [...new Set((Array.isArray(cast) ? cast : []).map(n => String(n || '').trim()).filter(Boolean))].map(n => ({ name: n, tier: 'heard' }));
    const saved = await saveWorld({ id, name: clean, version: 1, description: String(description || '').trim().slice(0, 2000), places: [], clocks: [], cast: people, blurb: '' });
    if (!saved || !saved.ok) return { ok: false, reason: 'world', errors: (saved && saved.errors) || [] };
    if (icon) { const s = store(); s.icons = { ...(s.icons || {}), [id]: String(icon).slice(0, 40) }; saveStore({ source: 'world', world: id }); }
    return { ok: true, reason: '', worldId: id };
}

/**
 * The chat in front added to the Atlas (D239), as the walk-through's last
 * step asks: a new world made first when one is asked for, a new campaign
 * made (with its emblem, colour, description and, when asked, the
 * lorebooks on now) or one already there used, the campaign put in the
 * world and switched to, and the chat moved into the world. An alternate
 * story's name waits in the chat for the story the chat begins when it is
 * read. Nothing that was there is changed but the chat's world.
 * @param {{ world?: { id?: string, fresh?: object }, campaign: { id?: string, name?: string, emblem?: string, colour?: string, desc?: string, books?: boolean }, story?: string }} plan
 * @returns {Promise<{ ok: boolean, reason: string, worldId?: string, campaignId?: string, error?: string }>}
 */
export async function joinChat(plan = {}) {
    if (!chatNeedsJoin()) return { ok: false, reason: 'not-needed' };
    if (ending || adopting || continuing) return { ok: false, reason: 'busy' };
    const token = { id: chatId(), meta: meta() };
    let worldId = plan.world && plan.world.id ? String(plan.world.id) : '';
    if (!worldId && plan.world && plan.world.fresh) {
        const made = await makeWorld(plan.world.fresh);
        if (!made.ok) return { ok: false, reason: made.reason, error: (made.errors || []).join(' ') };
        worldId = made.worldId;
    }
    if (!worldId || ownWorlds(extensionSettings)[worldId] === undefined) return { ok: false, reason: 'no-world' };
    const c = plan.campaign || {};
    let campaignId = c.id ? String(c.id) : '';
    if (campaignId) {
        if (!campaignsOf(extensionSettings).some(x => x.id === campaignId)) return { ok: false, reason: 'no-campaign' };
        const home = campaignWorldId(extensionSettings, campaignId);
        if (home && home !== worldId) return { ok: false, reason: 'other-world' };
        if (!home) { const a = await attachWorld(campaignId, worldId); if (!a.ok) return { ok: false, reason: a.reason }; }
        const sw = await switchCampaign(campaignId);
        if (!sw.ok) return { ok: false, reason: 'error', error: sw.error };
    } else {
        let books = [];
        if (c.books) { try { books = [...new Set((await activeBookNames()).map(String).filter(Boolean))]; } catch (e) { books = []; } }
        // The world's own lorebooks the campaign was given (D242): only ones the world lists.
        if (Array.isArray(c.picks) && c.picks.length) { const offered = new Set(worldBooks(worldId)); books = [...new Set([...c.picks.map(String).filter(n => offered.has(n)), ...books])]; }
        const made = await makeCampaign(c.name, { worldId });
        if (!made.ok) return { ok: false, reason: made.reason, error: made.error || '' };
        campaignId = made.id;
        const rec = extensionSettings.lorebook && extensionSettings.lorebook.campaigns ? extensionSettings.lorebook.campaigns[campaignId] : null;
        if (rec) {
            if (c.emblem) rec.icon = `fa-${String(c.emblem).replace(/^fa-/, '')}`;
            if (c.colour) rec.color = String(c.colour);
            if (c.desc) rec.description = String(c.desc).trim().slice(0, 2000);
            if (books.length) rec.books = [...new Set([...(rec.books || []), ...books])];
            saveStore({ source: 'campaign' });
        }
    }
    if (chatId() !== token.id || meta() !== token.meta) return { ok: false, reason: 'changed', worldId, campaignId };
    const state = getWorldState();
    if (state && state.pack !== worldId) {
        const moved = await moveChatToWorld(worldId);
        if (!moved.ok) return { ok: false, reason: 'move', error: moved.error || '', worldId, campaignId };
    }
    const name = String(plan.story || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const m = meta();
    if (m && name) { m[STORY_NAME_KEY] = name; try { await saveChatData({ immediate: true }); } catch (e) { /* kept with the next save */ } }
    log('a chat was added to the Atlas', { worldId, campaignId, story: name });
    return { ok: true, reason: '', worldId, campaignId };
}

/**
 * A new world made for a campaign and attached to it (D213): an empty
 * world of the player's own, named after the campaign, that begins with
 * its first scene.
 * @returns {Promise<{ ok: boolean, reason: string, worldId?: string, name?: string, was?: string, errors?: string[] }>}
 */
export async function makeCampaignWorld(campaignId) {
    const camp = campaignsOf(extensionSettings).find(c => c.id === String(campaignId || ''));
    if (!camp) return { ok: false, reason: 'no-campaign' };
    if (ending || adopting || continuing) return { ok: false, reason: 'busy' };
    const name = camp.name || 'The world';
    const id = freeWorldId(name);
    const saved = await saveWorld({ id, name, version: 1, description: '', places: [], clocks: [], cast: [], blurb: '' });
    if (!saved || !saved.ok) return { ok: false, reason: 'world', errors: (saved && saved.errors) || [] };
    const r = await attachWorld(camp.id, id);
    return r.ok ? { ok: true, reason: '', worldId: id, name, was: r.was || '' } : r;
}

/**
 * The Lore Library switched to a campaign (D213), as its own switch does
 * it: the campaign's books on, its versions of the characters in play.
 * @returns {Promise<{ ok: boolean, reason: string, changed?: boolean, error?: string }>}
 */
export async function switchCampaign(campaignId) {
    const id = String(campaignId || '').trim();
    if (id && !campaignsOf(extensionSettings).some(c => c.id === id)) return { ok: false, reason: 'no-campaign' };
    try {
        const changed = await campaignsApi().switchTo(id);
        notify({ source: 'campaign' });
        return { ok: true, reason: '', changed: !!changed };
    } catch (e) {
        return { ok: false, reason: 'error', error: String(e && e.message || e) };
    }
}

/**
 * A campaign made in the Lore Library and switched to (D213); with
 * `worldId`, that world is its world.
 * @returns {Promise<{ ok: boolean, reason: string, id?: string, name?: string, error?: string }>}
 */
export async function makeCampaign(name, { worldId = '' } = {}) {
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!clean) return { ok: false, reason: 'no-name' };
    if (campaignsOf(extensionSettings).some(c => sameName(c.name, clean))) return { ok: false, reason: 'taken' };
    try {
        const id = await campaignsApi().create(clean);
        if (!id || !campaignsOf(extensionSettings).some(c => c.id === id)) return { ok: false, reason: 'error', error: 'The campaign was not made.' };
        if (worldId) { const a = await attachWorld(id, worldId); if (!a.ok) log('the new campaign could not be given its world', a.reason); }
        const sw = await switchCampaign(id);
        if (!sw.ok) return { ok: false, reason: 'error', error: sw.error || 'The campaign was made and could not be switched to.', id, name: clean };
        return { ok: true, reason: '', id, name: clean };
    } catch (e) {
        return { ok: false, reason: 'error', error: String(e && e.message || e) };
    }
}

/**
 * The first half of playing a chat as scenes: the record of the chat so
 * far, written by one background request over its last messages (as many
 * of the last forty as one page holds), for the player to read and edit.
 * Nothing is changed. Waits for the main generation and the background line.
 *
 * With `whole` the chat is read from its first message (D198), the way a
 * long scene's record is written: page by page, oldest first, each pass
 * carrying the record so far, where the people stand and what is open on
 * to the next. The requests are never sent together: each waits for the
 * one before it. With `once` as well the whole chat is one page, for one
 * request (a model that reads that much at once). `onStep({ part, page,
 * pages, states })` says which pass is being asked for and how each one
 * stands. A pass is asked for twice before it counts as failed, the
 * second time after a wait (longer when the failure says the connection
 * is held back). One that fails, or Stop (stopAdopt), stops
 * the read where it is with everything before it kept: the answer is
 * `reason: 'pass'` or `'stopped'` with the passes' states, and the same
 * call with `resume` takes it up at that pass, or with `skip` as well
 * goes on without that page.
 *
 * With `ledger` as well (D208), and Canon on, each request of a whole
 * read is also asked for the ledger's facts of its part, and they are
 * written to the chat's ledger as each comes back: the chat is read once,
 * not once for the record and once more for the ledger. That is the one
 * thing a read changes before the chat is taken, as Canon's own runs do
 * while a chat is played. The answer's `ledger` says how it went: the
 * parts it was read from, what was added, and `missed`, the parts whose
 * answer held the record and no ledger that could be used (they can be
 * read for the ledger alone: readAdoptLedger's `only`).
 */
export async function prepareAdopt({ whole = false, once = false, onStep = null, resume = false, skip = false, ledger = false } = {}) {
    const plan = scenesPlan();
    if (!plan.ok) return plan;
    const idle = await whenIdle();
    if (!idle) return { ok: false, reason: 'busy' };
    const token = { meta: meta(), id: chatId() };
    const players = playerNames();
    if (whole) {
        if (adoptReading) return { ok: false, reason: 'busy' };
        adoptReading = true;
        try { return await readRecordWhole(plan, players, { once, onStep, resume, skip, ledger }); } finally { adoptReading = false; }
    }
    const pages = sceneTranscriptPages((chatArray() || []).slice(-ADOPT_MESSAGES), { budget: RECAP_BUDGET, persona: players[0] || 'Player' });
    let recap = '';
    let error = '';
    // The same request says where the people of the chat stand now and what it has left open (D188): the world's first continuity.
    const people = scenePeople(null, players);
    const before = plan.world && !plan.world.made ? entryOf(plan.world.id).continuity : null;    // taken again: what the scenes since have said stands until this says otherwise
    let draft = continuityDraft(before, people.cast);
    if (pages.length) {
        try {
            const prompt = buildRecapPrompt({ transcript: pages[pages.length - 1], brief: '', player: players[0] || '', maxChars: cfg().recapChars, soFar: '', last: true, continuity: draft });
            const r = await request(prompt, { transport: recapTransport, label: 'recap' });
            if (r.busy) error = 'Another request holds the line.';
            else {
                const p = parseRecapReply(r.text, { maxChars: cfg().recapChars });
                if (p.ok) { recap = p.recap; draft = stepDraft(draft, readContinuity(p.reply, draft, { players, known: people.known, text: pages[pages.length - 1] })); } else error = p.errors.join(' ');
            }
        } catch (e) { error = String(e && e.message || e); }
    }
    if (meta() !== token.meta || (chatId() !== undefined && chatId() !== token.id)) return { ok: false, reason: 'changed' };
    return { ok: true, reason: '', plan: scenesPlan(), recap, error, messages: (chatArray() || []).length, continuity: draftChanges(draft), whole: false, pages: pages.length ? 1 : 0 };
}

/** The record of the whole chat, in passes (D198): prepareAdopt's other way. */
async function readRecordWhole(plan, players, { once = false, onStep = null, resume = false, skip = false, ledger = false } = {}) {
    let run = resume && adoptRun && adoptRun.part === 'record' && sameChat(adoptRun) ? adoptRun : null;
    if (!run) {
        run = beginRun('record', players, once);
        run.people = scenePeople(null, players);
        run.draft = continuityDraft(plan.world && !plan.world.made ? entryOf(plan.world.id).continuity : null, run.people.cast);
        run.maxChars = Math.max(cfg().recapChars, ADOPT_RECAP_CHARS);
        // The ledger rides with the record (D208) where it was asked for and Canon is on; a read taken up again keeps what it began with.
        run.withLedger = !!ledger && isCanonOn() && !!canonContextNow();
        run.ledgerOf = run.pages.map(() => '');    // per part: '' not read yet | 'done' | 'missed'
    } else if (skip && run.at < run.pages.length) {
        run.states[run.at] = 'skipped';
        run.at++;
    }
    adoptRun = run;
    adoptStop = false;
    run.error = '';
    while (run.at < run.pages.length) {
        const i = run.at;
        if (!sameChat(run)) { adoptRun = null; return { ok: false, reason: 'changed' }; }
        if (adoptStop) { run.states[i] = 'wait'; return { ok: false, reason: 'stopped', ...runView(run) }; }
        run.states[i] = 'run';
        tell(onStep, run);
        // The lines that lead into this page ride with it when the page before was read (D199); one that was skipped is not in the record to read on from.
        const lead = i > 0 && run.states[i - 1] === 'done' ? run.leads[i] : '';
        const ask = { transcript: run.pages[i], brief: '', player: players[0] || '', maxChars: run.maxChars, soFar: run.recap, last: i === run.pages.length - 1, continuity: run.draft, lead };
        // With the ledger (D208): the request is shown the ledger as the parts before left it and asked for this part's facts too.
        const canon = run.withLedger ? canonContextNow() : null;
        const both = canon ? { ...ask, ledger: { entries: canon.entries, names: canon.names, players: canon.players, ...(run.once ? { adds: ADOPT_ONCE_ADDS } : {}) } } : null;
        let p = null;
        let failure = '';
        let alone = false;    // the second try asks for the record alone
        // Asked for twice before it counts as failed: the line may be held for a moment, and a reply that broke the form is often right the second time.
        // An answer that came back and could not be read, with the ledger asked for in it, is asked for again without the ledger: the longer
        // answer is the likelier one to be cut short, and the record is what the read cannot go on without. A request that did not come
        // back at all (the connection, a limit) is asked for again as it was.
        for (let attempt = 0; attempt < 2 && !(p && p.ok); attempt++) {
            if (attempt) { run.states[i] = 'retry'; tell(onStep, run); await waitToRetry(failure); if (adoptStop || !sameChat(run)) break; }
            try {
                const r = await request(both && !alone ? buildRecapPrompt(both) : buildRecapPrompt(ask), { transport: recapTransport, label: 'recap' });
                if (r.busy) { failure = 'Another request held the connection.'; continue; }
                p = parseRecapReply(r.text, { maxChars: run.maxChars });
                failure = p.ok ? '' : p.errors.join(' ');
                if (!p.ok && both) alone = true;
            } catch (e) { p = null; failure = String(e && e.message || e); }
        }
        if (!sameChat(run)) { adoptRun = null; return { ok: false, reason: 'changed' }; }
        if ((!p || !p.ok) && adoptStop) { run.states[i] = 'wait'; return { ok: false, reason: 'stopped', ...runView(run) }; }    // stopped while it waited to try again
        if (!p || !p.ok) {
            run.states[i] = 'failed';
            run.error = failure || 'The request did not complete.';
            return { ok: false, reason: 'pass', ...runView(run), errors: [run.error] };
        }
        run.recap = p.recap;
        run.draft = stepDraft(run.draft, readContinuity(p.reply, run.draft, { players, known: run.people.known, text: run.pages.slice(0, i + 1).join('\n') }));
        if (both) {
            // The ledger's part of the answer, written as a run of Canon's own is. An answer with the record and no ledger that can be
            // used (none in it, one that breaks the form, the record asked for alone the second time) is a part the ledger missed.
            const said = alone ? null : ledgerOfReply(p.reply);
            let wrote = null;
            try { wrote = said ? applyCanonReply(said, run.once ? { adds: ADOPT_ONCE_ADDS } : {}) : null; } catch (e) { wrote = null; }
            if (wrote && wrote.ok) { run.added += Number(wrote.added) || 0; run.ledgerOf[i] = 'done'; } else run.ledgerOf[i] = 'missed';
        }
        run.states[i] = 'done';
        run.at = i + 1;
    }
    tell(onStep, run);
    adoptRun = null;
    const missed = run.withLedger ? run.ledgerOf.map((x, k) => (x === 'missed' ? k : -1)).filter(k => k >= 0) : [];
    return {
        ok: true, reason: '', plan: scenesPlan(), recap: run.recap, error: '', messages: (chatArray() || []).length, continuity: draftChanges(run.draft), whole: true, once: run.once, pages: run.pages.length, skipped: run.states.filter(x => x === 'skipped').length, capped: run.total > run.pages.length, states: run.states.slice(),
        // How the ledger went, where it rode with the record (D208); null where it was not asked for.
        ledger: run.withLedger ? { pages: run.pages.length, read: run.ledgerOf.filter(x => x === 'done').length, missed, skipped: run.states.filter(x => x === 'skipped').length, added: run.added } : null,
    };
}

/**
 * The whole chat read into its ledger (D198), page by page, oldest first:
 * Canon's own run, handed each page in turn, the ledger growing from one
 * to the next. Canon by itself reads the last sixteen messages every few
 * replies, and at a scene's end one page: a long chat played with it off,
 * or before it was there, has a ledger that knows little of it. Read
 * before the chat is taken (commitAdopt), so the memory has it.
 *
 * As the record's read: `onStep` says how each pass stands, a pass is
 * asked for twice, and one that fails, or Stop, stops the read there with
 * the ledger as far as it got; `resume` takes it up, `skip` goes on
 * without that page. The pages are read in order, one request at a time,
 * because a later page may settle what an earlier one left open. With
 * `once` the whole chat is handed over in one request, and may add more
 * than a page does. With `only` (the numbers of some parts, from 0) those
 * parts alone are read and the others count as read already: the parts
 * whose answer held no ledger when it was asked for with the record (D208).
 * @returns {Promise<{ ok: boolean, reason: string, part?: string, page?: number, pages?: number, states?: string[], added?: number, skipped?: number, errors?: string[] }>}
 */
export async function readAdoptLedger({ once = false, onStep = null, resume = false, skip = false, only = null } = {}) {
    const plan = scenesPlan();
    if (!plan.ok) return plan;
    if (!isCanonOn()) return { ok: false, reason: 'canon-off' };
    if (adopting || adoptReading) return { ok: false, reason: 'busy' };
    adoptReading = true;
    try { return await readLedgerWhole({ once, onStep, resume, skip, only }); } finally { adoptReading = false; }
}

async function readLedgerWhole({ once, onStep, resume, skip, only }) {
    const idle = await whenIdle();
    if (!idle) return { ok: false, reason: 'busy' };
    let run = resume && adoptRun && adoptRun.part === 'ledger' && sameChat(adoptRun) ? adoptRun : null;
    if (!run) {
        run = beginRun('ledger', playerNames(), once);
        // Some parts alone (D208): the others were read for the ledger with the record, and stand as done.
        if (Array.isArray(only)) {
            const want = new Set(only.map(Number).filter(k => Number.isInteger(k) && k >= 0 && k < run.pages.length));
            run.states = run.pages.map((x, k) => (want.has(k) ? 'wait' : 'done'));
            run.some = want.size;
        }
    } else if (skip && run.at < run.pages.length) { run.states[run.at] = 'skipped'; run.at++; }
    adoptRun = run;
    adoptStop = false;
    run.error = '';
    const why = (r) => (r && (r.error || (Array.isArray(r.errors) && r.errors.join(' ')) || ({ busy: 'Another request held the connection.', running: 'Canon was already reading.', stale: 'The chat changed.', off: 'Canon is off.' })[r.reason])) || 'The request did not complete.';
    while (run.at < run.pages.length) {
        const i = run.at;
        if (run.states[i] === 'done') { run.at = i + 1; continue; }    // read already, with the record
        if (!sameChat(run)) { adoptRun = null; return { ok: false, reason: 'changed' }; }
        if (adoptStop) { run.states[i] = 'wait'; return { ok: false, reason: 'stopped', ...runView(run), added: run.added }; }
        run.states[i] = 'run';
        tell(onStep, run);
        let r = null;
        // The page with the lines that lead into it (D199), marked as read already: the ledger's request reads across the seam too.
        const text = i > 0 && run.leads[i] ? `(The lines just before this part. They have been read already and are here to read on from.)\n${run.leads[i]}\n\n(This part)\n${run.pages[i]}` : run.pages[i];
        for (let attempt = 0; attempt < 2 && !(r && r.ok); attempt++) {
            if (attempt) { run.states[i] = 'retry'; tell(onStep, run); try { await waitForBackground(); } catch (e) { /* no holder */ } await waitToRetry(why(r)); if (adoptStop || !sameChat(run)) break; }
            try { r = await updateCanon({ reason: 'adopt', scope: 'scene', text, ...(run.once ? { adds: ADOPT_ONCE_ADDS } : {}) }); } catch (e) { r = { ok: false, reason: 'error', error: String(e && e.message || e) }; }
        }
        if (!sameChat(run)) { adoptRun = null; return { ok: false, reason: 'changed' }; }
        if ((!r || !r.ok) && adoptStop) { run.states[i] = 'wait'; return { ok: false, reason: 'stopped', ...runView(run), added: run.added }; }
        if (!r || !r.ok) {
            run.states[i] = 'failed';
            run.error = why(r);
            return { ok: false, reason: 'pass', ...runView(run), added: run.added, errors: [run.error] };
        }
        run.added += Number(r.added) || 0;
        run.states[i] = 'done';
        run.at = i + 1;
    }
    tell(onStep, run);
    adoptRun = null;
    return { ok: true, reason: '', part: 'ledger', once: run.once, pages: run.pages.length, skipped: run.states.filter(x => x === 'skipped').length, added: run.added, states: run.states.slice(), ...(run.some !== undefined ? { some: run.some } : {}) };
}

/**
 * A copy of the chat in front, written beside it under its card before
 * anything is changed (D175): its metadata and every message as they
 * stand, under the chat's own name with "before scenes" after it. An
 * ordinary chat, to open if the scenes are not wanted after all.
 * @returns {Promise<{ ok: boolean, file: string, error: string }>}
 */
async function backupChat(card) {
    try {
        const list = chatArray();
        const m = meta();
        const id = chatId();
        if (!card || !card.avatar || !list || !m || id === undefined) return { ok: false, file: '', error: 'There is no chat to copy.' };
        const b = bridge();
        const existing = (await b.listChats(card.avatar)).map(c => String(c.file_name || c.file_id || ''));
        const file = backupFileName(id, existing);
        const header = { chat_metadata: JSON.parse(JSON.stringify(m)), user_name: 'unused', character_name: 'unused' };
        await b.saveChatFile({ chName: card.name, avatar: card.avatar, fileName: file, header, messages: JSON.parse(JSON.stringify(list)) });
        return { ok: true, file, error: '' };
    } catch (e) {
        return { ok: false, file: '', error: String(e && e.message || e) };
    }
}

/**
 * The chat in front becomes where a world's scenes begin (D131, D172).
 * The world is made when the chat has none of the player's (an empty one
 * under the campaign's name: the places the story named stay the story's,
 * so the map made of them stands), the chat is carried over to it, the
 * chat's card narrates it, the chat's stores as they stand are the world's
 * memory, sealed, and the chat is kept as scene 0 with its record. The
 * chat itself stays an ordinary chat and can go on being played; taken
 * again, the memory is replaced (`replace` says the player knows). Before
 * any of it a copy of the chat is written beside it (D175); when the copy
 * cannot be written, nothing is changed.

 * @returns {Promise<{ ok: boolean, reason: string, worldId?: string, worldName?: string, made?: boolean, card?: string, replaced?: boolean, recap?: string, backup?: string }>}
 */
export async function commitAdopt({ recap = '', replace = false, continuity = null } = {}) {
    if (adopting) return { ok: false, reason: 'running' };
    const plan = scenesPlan();
    if (!plan.ok) return plan;
    if (plan.replaces && !replace) return { ok: false, reason: 'has-memory', world: plan.world, scenes: plan.scenes };
    if (ST.is_send_press === true) return { ok: false, reason: 'busy' };
    adopting = true;
    try {
        const token = { meta: meta(), id: chatId() };
        const packId = plan.world.id;      // the world the chat is carried over to
        const worldId = plan.story.id;     // the story the chat begins, or began: its own entry (D216)
        // The copy first: the chat as it stands before its world is changed under it.
        await flushChat();
        const kept = await backupChat(chatCard());
        if (!kept.ok) return { ok: false, reason: 'backup', errors: [kept.error] };
        if (meta() !== token.meta || (chatId() !== undefined && chatId() !== token.id)) return { ok: false, reason: 'changed' };
        if (plan.world.made) {
            const saved = await saveWorld({ id: packId, name: plan.world.name, version: 1, description: '', places: [], clocks: [], cast: [], blurb: '' });
            if (!saved.ok) return { ok: false, reason: 'world', errors: saved.errors };
        }
        const state = getWorldState();
        if (!state) return { ok: false, reason: 'no-world' };
        if (state.pack !== packId) {
            const moved = await adoptWorld(packId, { ownName: true });
            if (!moved.ok) return { ok: false, reason: 'world', errors: [moved.error || 'The chat could not be carried over to the world.'] };
        }
        if (meta() !== token.meta || (chatId() !== undefined && chatId() !== token.id)) return { ok: false, reason: 'changed' };
        await flushChat();
        const m = meta();
        if (!m || m !== token.meta) return { ok: false, reason: 'changed' };
        const now = Date.now();
        const players = playerNames();
        const memory = takeSnapshot(m, { scene: ADOPTED_ID, takenAt: now, player: players[0] || '' });
        // Relationships: the chat's own sum, folded into where each pair starts in the next scene (docs/relationships-plan.md).
        try { const carried = bondsForCarry(); if (carried) memory.stores.dooms_bonds = carried; } catch (e) { log('the relationships could not be carried', String(e && e.message || e)); }
        const facts = factsNow();
        const card = chatCard();
        const base = { ...entryOf(worldId) };
        if (!base.card || !cardOf(worldId)) base.card = plan.card.avatar;    // none yet, or the one it had is gone
        // The story keeps its campaign, and the campaign sits in this world (D238); no other story or campaign is touched.
        // The name an alternate story was given when the chat was added (D239), for a story made now.
        if (plan.story.made && !base.name && typeof m[STORY_NAME_KEY] === 'string' && m[STORY_NAME_KEY].trim()) base.name = m[STORY_NAME_KEY].trim().slice(0, 80);
        if (plan.campaign) {
            base.campaign = plan.campaign.id;
            const s = store();
            if (!s.campaigns || !s.campaigns[plan.campaign.id]) s.campaigns = { ...(s.campaigns || {}), [plan.campaign.id]: { world: packId } };
        }
        const r = adoptScene({ ...base, memory }, { chat: String(chatId() || ''), card: card ? card.avatar : '', recap, place: { label: facts.location || '' }, endDate: facts.date || '', endedAt: now });
        // Where the chat's people stand now and what it has left open (D188), as the panel has them.
        const cont = continuity ? applyContinuity(r.entry.continuity, continuity, { scene: ADOPTED_ID, at: now }) : r.entry.continuity;
        putEntry(worldId, { ...r.entry, continuity: cont }, { source: 'adopt', world: worldId });
        const mirrored = await mirrorBook(worldId);    // the world's continuity book, made with its first continuity (D189)
        log(`${worldId} is played as chapters from "${chatId()}"`, { made: plan.world.made, replaced: plan.replaces, campaign: plan.campaign ? plan.campaign.id : '', backup: kept.file });
        return { ok: true, reason: '', worldId, packId, story: { id: worldId, made: plan.story.made, others: plan.story.others }, worldName: plan.world.name, made: plan.world.made, card: plan.card.name, sceneCards: !!plan.sceneCards, replaced: plan.replaces, recap: r.scene.recap, backup: kept.file, continuity: continuity ? changeCounts(continuity) : null, book: mirrored.state === 'ok' ? mirrored.name : '' };
    } catch (e) {
        return { ok: false, reason: 'error', errors: [String(e && e.message || e)] };
    } finally {
        adopting = false;
    }
}

// ─── Going straight on in a fresh chat (D181) ───────────────────────────

let continuing = false;

export function isContinuing() {
    return continuing;
}

/** How long the scene in front has run and whether it is long enough to go on in a fresh chat; null when the chat is no scene. */
export function sceneLengthNow() {
    const cur = currentScene();
    if (!cur) return null;
    const count = sceneLength(chatArray() || []);
    return { count, nudgeAt: cfg().nudgeAt, long: !cur.ended && sceneIsLong(count, cfg().nudgeAt), ended: cur.ended };
}

/** Where the scene in front stands now, for the one that goes straight on from it: its world, the place the story is at, who is there, and the words it stopped on. */
function continuationOf(cur) {
    const players = playerNames();
    const at = factsNow().location || (cur.mark.place && cur.mark.place.label) || '';
    const began = cur.mark.place || {};
    const place = began.label && sameName(at, began.label) ? { id: began.id || '', label: began.label } : { label: at };
    let cast = [];
    try { cast = presentNamesFromTracker(); } catch (e) { cast = []; }
    if (!cast.length) cast = Array.isArray(cur.mark.cast) ? cur.mark.cast : [];
    cast = cast.filter(n => n && !players.some(p => sameName(p, n)));
    return { worldId: cur.worldId, sceneId: cur.mark.scene, title: cur.mark.title || '', place, cast, seedText: continuationSeed(chatArray() || []) };
}

/**
 * The scene in front ended and the next one opened straight on from it,
 * in one go (D181): the same place, the same people, no time passed. The
 * point of it is a fresh chat without a break in the story: the record
 * is written, the scene remembered (the ledger read, the world not moved:
 * no time passes), and the next scene's first opening is taken as it
 * comes; the other two are its swipes. A scene that has ended already is
 * only gone on from. It stops, with nothing more changed, when the record
 * cannot be written (the End sheet is the way then), when the world has
 * moved past the scene, or when no opening comes back (the scene is
 * ended; the next is started from the map).
 * @param {object} o
 * @param {Function} o.onStep   told what is being done, in words
 * @returns {Promise<{ ok: boolean, reason: string, stage: 'end'|'start', scene?: object, file?: string, error?: string }>}
 */
export async function continueScene({ onStep = null } = {}) {
    const say = (word) => { if (typeof onStep === 'function') { try { onStep(word); } catch (e) { /* the caller's own */ } } };
    if (continuing) return { ok: false, reason: 'running', stage: 'end' };
    const cur = currentScene();
    if (!cur) return { ok: false, reason: 'not-scene', stage: 'end' };
    continuing = true;
    try {
        const next = continuationOf(cur);    // read while the scene's chat is in front and its tracker is the live one
        if (!cur.ended) {
            say('Writing the record of the chapter…');
            const p = await prepareEnd();
            if (!p.ok) return { ok: false, reason: p.reason, stage: 'end' };
            if (p.stale) return { ok: false, reason: 'stale', stage: 'end' };
            if (p.error || !p.recap) return { ok: false, reason: 'no-recap', stage: 'end', error: p.error || '' };
            // What the scene contradicts is the player's to see before it is kept (D190): the handover stops, and the End
            // sheet shows the record it wrote (the same one: nothing is asked again).
            if (p.conflicts && p.conflicts.length) { if (prepared) prepared.held = true; return { ok: false, reason: 'conflicts', stage: 'end', conflicts: p.conflicts.length }; }
            say('Remembering the chapter…');
            const e = await commitEnd({ recap: p.recap, skipWorld: true });
            if (!e.ok) return { ok: false, reason: e.reason, stage: 'end' };
        }
        say('Writing how the next chapter opens…');
        const p2 = await prepareScene({ worldId: next.worldId, seed: { kind: 'scene', id: next.sceneId, label: next.title, text: next.seedText }, place: next.place, cast: next.cast, gap: { id: 'now' } });
        if (!p2.ok) return { ok: false, reason: p2.reason, stage: 'start' };
        if (!p2.openers.length) { cancelStart(); return { ok: false, reason: 'openers', stage: 'start', error: (p2.errors || []).join(' ') }; }
        say('Opening the next chapter…');
        const r = await commitScene(p2.token, { choice: 0 });
        if (!r.ok) return { ok: false, reason: r.reason, stage: 'start' };
        return { ok: true, reason: '', stage: 'start', scene: r.scene, file: r.file };
    } catch (e) {
        return { ok: false, reason: 'error', stage: 'end', error: String(e && e.message || e) };
    } finally {
        continuing = false;
    }
}

/** Why a handover stopped, in words for the strip. */
function continueRefusal(r) {
    if (r.stage === 'start') return r.reason === 'openers' ? 'The chapter is ended, but no opening came back for the next. Open the Atlas and start it from the map.' : `The chapter is ended, but the next could not be opened (${describeStartWord(r)}). Open the Atlas and start it from the map.`;
    if (r.reason === 'no-recap') return 'The record of the chapter could not be written. Use End chapter to write it yourself.';
    if (r.reason === 'conflicts') return `The record found ${r.conflicts === 1 ? 'one thing' : `${r.conflicts} things`} in this chapter that ${r.conflicts === 1 ? 'contradicts' : 'contradict'} what was established. End chapter shows ${r.conflicts === 1 ? 'it' : 'them'}, with the record already written.`;
    if (r.reason === 'stale') return 'A later chapter has ended since this one began. Use End chapter to choose what is kept.';
    if (r.reason === 'busy') return 'A reply is still being written. Try again when it is done.';
    if (r.reason === 'running') return 'This is already being done.';
    return `The chapter could not be ended (${r.reason || 'unknown'}). Use End chapter.`;
}
const describeStartWord = (r) => (r.reason === 'scene-open' ? 'another chapter is open' : r.reason === 'busy' ? 'another request is running' : r.reason === 'card-gone' ? 'the narrator card is gone' : r.reason === 'card' ? 'SillyTavern could not make the chapter\'s narrator card' : r.reason || 'unknown');

/** What a handover is doing, said where there is no strip to say it (D200): one notice that changes with each step and goes when it is done. */
let handoverToast = null;
function sayHandover(word) {
    try {
        if (typeof toastr === 'undefined' || !toastr) return;
        if (handoverToast) { toastr.clear(handoverToast); handoverToast = null; }
        if (word) handoverToast = toastr.info(word, 'Continue fresh', { timeOut: 0, extendedTimeOut: 0, tapToDismiss: false });
    } catch (e) { /* no notices here */ }
}

/**
 * Going straight on in a fresh chat (D181), from the strip or from the
 * Doom button's menu (D200): the handover run with its steps said as they
 * are taken, and why it stopped when it does. On the strip where it is
 * shown; otherwise in a notice, and kept for the menu to show.
 */
export async function continueFresh() {
    if (continuing) return;
    const bar = cfg().strip;
    stripNote = '';
    stripBusy = 'Going on in a fresh chat…';
    mountStrip();
    if (!bar) sayHandover(stripBusy);
    const r = await continueScene({ onStep: (word) => { stripBusy = word; mountStrip(); if (!bar) sayHandover(word); } });
    stripBusy = '';
    stripNote = r.ok ? '' : continueRefusal(r);
    mountStrip();
    if (!bar) {
        sayHandover('');
        try { if (!r.ok && typeof toastr !== 'undefined' && toastr) toastr.warning(stripNote, 'Continue fresh', { timeOut: 15000 }); } catch (e) { /* no notices here */ }
    }
    // The record could not be written, or the world has moved past the scene: the End sheet is where that is settled.
    if (!r.ok && r.stage === 'end' && (r.reason === 'no-recap' || r.reason === 'stale')) {
        try { const m = await import('../ui/atlas.js'); await m.openAtlasEnd(); } catch (e) { log('the End sheet could not be opened', String(e && e.message || e)); }
    }
}

// ─── The scene chat's own events ────────────────────────────────────────

const OPENER = (m) => !!(m && !m.is_user && m.extra && m.extra[HUB_META_KEY] && m.extra[HUB_META_KEY].opener);

/** The header's seeded tracker data, the four fields. */
function seededTracker() {
    const m = meta();
    const t = m && m.dooms_tracker;
    const d = t && (t.lastGeneratedData || t.committedTrackerData);
    if (!d || typeof d !== 'object') return null;
    return { quests: d.quests || null, infoBox: d.infoBox || null, characterThoughts: d.characterThoughts || null, player: d.player || null };
}

/**
 * MESSAGE_RECEIVED, after the tracker's own handler: the first-message
 * event runs the tracker's parse over the opener (no block, all four
 * fields null) and overwrites its swipe entry; the seed is put back on
 * every swipe, and the singletons hold it.
 */
export function onHubMessageReceived(messageId, type) {
    if (!extensionSettings.enabled) return;
    recordSceneCount();
    try { mountStrip(); } catch (e) { /* no DOM */ }    // the scene is a reply longer: its count, and the nudge when it is due (D181)
    const list = chatArray();
    const m = list && list.length ? list[list.length - 1] : null;
    if (!OPENER(m) || (type !== 'first_message' && list.length > 1)) return;
    if (!currentScene()) return;
    const seed = seededTracker();
    if (!seed) return;
    const n = Array.isArray(m.swipes) && m.swipes.length ? m.swipes.length : 1;
    if (!m.extra) m.extra = {};
    m.extra.dooms_tracker_swipes = {};
    for (let k = 0; k < n; k++) m.extra.dooms_tracker_swipes[k] = JSON.parse(JSON.stringify(seed));
    if (Array.isArray(m.swipe_info)) m.swipe_info.forEach((si, k) => { if (si && typeof si === 'object') { si.extra = si.extra && typeof si.extra === 'object' ? si.extra : {}; si.extra.dooms_tracker_swipes = { [k]: JSON.parse(JSON.stringify(seed)) }; } });
    setLastGeneratedData({ ...lastGeneratedData, ...seed });
    setCommittedTrackerData({ ...committedTrackerData, ...seed });
    try { saveChatData({ immediate: true }); } catch (e) { /* saved later */ }
}

/**
 * MESSAGE_DELETED, after the tracker's own handler: a scene whose opener
 * is deleted has no reply left, and the tracker nulled both stores; the
 * header's seed comes back, so the first reply still knows the scene.
 */
export function onHubMessageDeleted() {
    if (extensionSettings.enabled) recordSceneCount();
    if (!extensionSettings.enabled || !currentScene()) return;
    try { mountStrip(); } catch (e) { /* no DOM */ }
    const list = chatArray() || [];
    if (list.some(x => x && !x.is_user && !x.is_system)) return;
    const seed = seededTracker();
    if (!seed) return;
    setLastGeneratedData({ ...lastGeneratedData, ...seed });
    setCommittedTrackerData({ ...committedTrackerData, ...seed });
    try { notifyQuestsChanged(); } catch (e) { /* no window */ }
    try { saveChatData({ immediate: true }); } catch (e) { /* saved later */ }
}

/**
 * GENERATION_STARTED, after the tracker's injector: at a scene's first
 * send the chat holds the opener alone and the injector finds no reply at
 * depth one or more, so the committed block (the seeded cast, place, date,
 * vitals) would not be shown; the hub sets the example slot itself.
 */
function setBriefSlot(text) {
    try { setExtensionPrompt(BRIEF_SLOT, text ? `\n${text}\n` : '', extension_prompt_types.IN_CHAT, 2, false, extension_prompt_roles.SYSTEM); } catch (e) { /* no ST */ }
}

export function onHubGenerationStarted(type, data, dryRun) {
    if (dryRun) return;
    const quiet = type === 'quiet' || type === 'impersonate' || !!(data && (data.quiet_prompt || data.quietImage || data.quiet_image));
    const cur = extensionSettings.enabled ? currentScene() : null;
    // The brief (D120): the mark's, while the chat is a scene and the generation is a real one.
    setBriefSlot(cur && !quiet && cur.mark.brief ? cur.mark.brief : '');
    if (!cur || quiet || extensionSettings.generationMode !== 'together') return;
    const list = chatArray();
    if (!list || list.length !== 1 || !OPENER(list[0])) return;
    let raw = '';
    try { raw = generateTrackerExample(); } catch (e) { raw = ''; }
    if (!raw) return;
    try { setExtensionPrompt('dooms-tracker-example', `\`\`\`json\n${raw}\n\`\`\`\n`, extension_prompt_types.IN_CHAT, 1, false, extension_prompt_roles.ASSISTANT); } catch (e) { log('the first reply\'s example could not be set', String(e && e.message || e)); }
}

// ─── The records' moves (D123) ──────────────────────────────────────────

export function setSceneAside(worldId, id) {
    const e = store().worlds[String(worldId || '')];
    if (!e) return false;
    const r = setAsidePure(e, id);
    if (!r.scene) return false;
    putEntry(String(worldId), r.entry, { source: 'aside', world: String(worldId) });
    return true;
}

/**
 * A scene's chat put in front (D123), on the card its chat is on (D204). The file is looked for first (D202):
 * SillyTavern asked to open a chat that is not there makes an empty one of
 * that name and shows it, which reads as a scene that lost its messages.
 * A scene whose file is gone is marked so and not opened. The card is
 * then recorded as the one in front, so a reload comes back to it. The
 * answer says when the chat came up with nothing in it.
 * @returns {Promise<{ ok: boolean, reason?: string, error?: string, empty?: boolean, messages?: number }>}
 */
export async function openSceneChat(worldId, id) {
    const e = store().worlds[String(worldId || '')];
    const s = e ? e.scenes.find(x => x.id === id) : null;
    if (!s || !s.chat || s.gone) return { ok: false, reason: 'chat-gone' };
    const card = cardOfScene(worldId, s);    // the card the chat is on, which is not always the world's narrator (D204)
    if (!card) return { ok: false, reason: 'card-gone' };
    const b = bridge();
    if (ST.is_send_press === true) return { ok: false, reason: 'busy' };
    // Is the file there? Asked of SillyTavern's own list of the card's chats. A list that cannot be had is no answer:
    // the chat is opened as before.
    const same = (a, c) => String(a || '').replace(/\.jsonl$/i, '').toLowerCase() === String(c || '').replace(/\.jsonl$/i, '').toLowerCase();
    let listed = null;
    try { listed = (await b.listChats(card.avatar)).map(c => String(c.file_name || c.file_id || '')); } catch (err) { listed = null; log('the card\'s chats could not be listed before the chapter was opened', String(err && err.message || err)); }
    if (listed && !listed.some(n => same(n, s.chat))) {
        log(`chapter ${id}: its chat "${s.chat}" is not among the ${listed.length} chats of ${card.avatar}; it is not opened`, listed.slice(0, 40));
        try { await refreshScenes(String(worldId)); } catch (err) { /* the list says so when it is next read */ }
        return { ok: false, reason: 'chat-gone', missing: s.chat };
    }
    if (!(await flushChat())) log('the chat in front could not be flushed before the switch; its last edits may be lost');
    try {
        await b.unshallowCharacter(card.index);
        const cards = b.characters();
        if (cards[card.index]) cards[card.index].chat = s.chat;
        if (String(b.characterId()) !== String(card.index) || b.groupId()) {
            await b.selectCharacterById(card.index);
            if (String(b.characterId()) !== String(card.index) || b.groupId()) throw new Error('the narrator card could not be selected (a generation running?)');
        }
        await b.openCharacterChat(s.chat);
        b.setActive(card.avatar);
        const messages = (chatArray() || []).filter(m => m && !m.is_system).length;
        log(`chapter ${id}: "${s.chat}" of ${card.avatar} is in front with ${messages} ${messages === 1 ? 'message' : 'messages'}`);
        return { ok: true, empty: messages === 0, messages };
    } catch (e) {
        return { ok: false, reason: 'open', error: String(e && e.message || e) };
    }
}

/** Resume (D123): the scene open again (any other open one aside) and its chat in front. */
export async function resumeScene(worldId, id) {
    const e = store().worlds[String(worldId || '')];
    if (!e) return { ok: false, reason: 'no-world' };
    const r = resumePure(e, id);
    if (!r.scene || r.scene.status !== 'open') return { ok: false, reason: 'chat-gone' };
    putEntry(String(worldId), r.entry, { source: 'resume', world: String(worldId) });
    return openSceneChat(worldId, id);
}

/** Reopen (D122): the ended scene in front is open again; its mark follows. */
export async function reopenCurrentScene() {
    const cur = currentScene();
    if (!cur || !cur.scene) return { ok: false, reason: 'not-scene' };
    const e = store().worlds[cur.worldId];
    const r = reopenPure(e, cur.scene.id);
    if (!r.scene || r.scene.status !== 'open') return { ok: false, reason: 'not-open' };
    putEntry(cur.worldId, r.entry, { source: 'reopen', world: cur.worldId });
    const m = meta();
    if (m) { m[HUB_META_KEY] = markEnded(cur.mark, { endedAt: 0, endDate: '' }); try { await bridge().saveChat(); } catch (err) { /* saved later */ } }
    current = { worldId: cur.worldId, mark: m ? m[HUB_META_KEY] : cur.mark };
    mountStrip();
    notify({ source: 'reopen' });
    return { ok: true, scene: r.scene };
}

/** A record whose chat is gone, removed (nothing else leaves the list). */
export function removeGoneScene(worldId, id) {
    const e = store().worlds[String(worldId || '')];
    if (!e) return false;
    const r = removeGonePure(e, id);
    if (!r.removed) return false;
    putEntry(String(worldId), r.entry, { source: 'remove', world: String(worldId) });
    return true;
}

/**
 * A scene deleted (D197): its record and its chat file, for a scene that
 * is open or set aside and was never ended (canDeleteScene). Nothing of
 * the world's memory is put back, because such a scene left none: what
 * the world moved by before it began, a hook it was started from and the
 * map as it was edited in it stay as they are.
 *
 * The chat file is deleted through SillyTavern's own server route. When
 * that chat is the one in front, another is opened first (the world's
 * latest other scene, else any other chat of the card, else a new one),
 * so nothing is left saving into a file that is gone. When the card only
 * points at it, the card is pointed at another, or SillyTavern would make
 * an empty chat of that name the next time the card is opened. The record
 * goes only once the file has: a chat that could not be deleted keeps its
 * scene. A scene whose chat is gone already loses its record alone.
 *
 * A scene with a card of its own (D209) loses the card, and with it the
 * chat and any other chat on that card: when the scene is the one in
 * front, another scene of the world is opened first (on its own card),
 * else the chat is closed, because SillyTavern cannot lose the card that
 * is in front. `card` says how that went: 'deleted', or 'kept' when the
 * card could not be deleted (the chat is deleted by itself then).
 * @returns {Promise<{ ok: boolean, reason?: string, error?: string, scene?: object, chat?: 'deleted'|'gone', card?: 'deleted'|'kept', opened?: { name: string, fresh: boolean, card: string }|null }>}
 */
export async function deleteScene(worldId, id) {
    const world = String(worldId || '').trim();
    const e = world ? store().worlds[world] : null;
    if (!e) return { ok: false, reason: 'no-world' };
    const scene = e.scenes.find(x => x.id === id) || null;
    const can = canDeleteScene(scene);
    if (!can.ok) return { ok: false, reason: can.reason, scene: scene ? JSON.parse(JSON.stringify(scene)) : null };
    if (ST.is_send_press === true || ending || isContinuing()) return { ok: false, reason: 'busy', scene };
    // A scene the world remembers (ended, or ended once and reopened): what its End changed is taken back with it, as far
    // as its log says and it still stands (D206). The log is read, and the book's own edits taken in, before anything goes.
    const remembered = scene.status === 'ended' || scene.reopened;
    const ends = remembered ? await readSceneLog(scene) : null;
    if (remembered && ends) { try { await syncFromBook(world); } catch (err) { /* the book as it was last read */ } }
    const finish = async (chat, opened, cardOut = '') => {
        const latest = store().worlds[world];
        const back = ends ? undoChanges(latest, ends) : null;
        const r = deleteSceneRecord(back ? back.entry : latest, id);
        if (!r.removed) return { ok: false, reason: r.reason || 'no-scene', scene };
        if (pending && pending.worldId === world) pending = null;    // a Start waiting on the world as it was is let go
        if (lastEnd && lastEnd.worldId === world && lastEnd.scene === id) lastEnd = null;    // its End is not there to undo any more
        const trackBefore = latest && latest.continuity ? latest.continuity.book : null;
        putEntry(world, r.entry, { source: 'delete', world });
        // What the scene sent out for the world's other stories goes with it (D235). What its Start took in from them
        // stays in the story's memory, as what the world moved by before it began does (D197).
        try {
            const sent = withdrawNews(readNews(world), { story: world, scene: id });
            if (sent.removed) putNews(world, sent.news, { source: 'delete-news', world: packOf(world) });
        } catch (err) { log('the chapter\'s world events could not be taken back', String(err && err.message || err)); }
        let taken = null;
        if (remembered) {
            taken = back ? { log: true, ...shownCounts(back), book: await bookAfterTakeBack(world, trackBefore) } : { log: false, undone: 0, kept: 0, areas: [] };
            if (scene.log) { try { await bridge().deleteUserFile(scene.log); } catch (err) { log('the chapter\'s log could not be deleted', String(err && err.message || err)); } }
        }
        log(`chapter ${id} deleted`, { chat, card: cardOut, opened: opened ? opened.name : '', taken });
        return { ok: true, scene: JSON.parse(JSON.stringify(scene)), chat, ...(cardOut ? { card: cardOut } : {}), opened: opened || null, taken };
    };
    const card = cardOfScene(world, scene);    // the file is under the card the chat is on (D204)
    const b = bridge();
    const file = scene.chat;
    const same = (a, c) => String(a || '').replace(/\.jsonl$/i, '').toLowerCase() === String(c || '').replace(/\.jsonl$/i, '').toLowerCase();
    // A card made for the scene goes with it (D209), chat and all. Its card gone already (deleted in SillyTavern): the record alone.
    if (scene.ownCard && scene.card) {
        if (!card) return finish('gone', null);
        const cardInFront = String(b.characterId()) === String(card.index) && !b.groupId();
        let opened = null;
        if (cardInFront) {
            if (!(await flushChat())) log('the chat in front could not be flushed before its card is deleted');
            // Somewhere else to stand: the world's latest other scene whose chat can be opened, on its own card; else no chat at all.
            const others = e.scenes.slice().reverse().filter(x => x.id !== id && !x.gone && x.chat && (x.card || e.card) !== scene.card);
            for (const o of others) {
                const went = await openSceneChat(world, o.id);
                if (went.ok) { const oc = cardOfScene(world, o); opened = { name: o.chat, fresh: false, card: oc ? oc.name : '' }; break; }
            }
            if (!opened) {
                if (!(await b.closeChat())) return { ok: false, reason: 'switch', error: 'the chapter is in front and no other chat could be opened in its place', scene };
                opened = { name: '', fresh: false, card: '', closed: true };
            }
            const now = b.characters().findIndex(c => c && c.avatar === scene.card);
            if (now >= 0 && String(b.characterId()) === String(now) && !b.groupId()) return { ok: false, reason: 'switch', error: 'the chapter\'s card is still in front', scene };
        }
        if (await dropSceneCard(scene.card)) {
            const out = await finish(scene.gone || !file ? 'gone' : 'deleted', opened, 'deleted');
            if (out.ok && file && !scene.gone) await b.chatDeleted(file);
            return out;
        }
        log(`chapter ${id}: its card could not be deleted; its chat is deleted by itself`);
        if (cardInFront) return { ok: false, reason: 'card', error: 'SillyTavern would not delete the chapter\'s card', scene, opened };
    }
    if (scene.gone || !scene.chat) return finish('gone', null);
    if (!card) return { ok: false, reason: 'card-gone', scene };
    const inFront = String(b.characterId()) === String(card.index) && !b.groupId() && same(chatId(), file);
    const pointed = same(card.chat, file);
    // The chat to stand in for it, where one is needed: the world's latest other scene whose chat is there, else any
    // other chat of the card, else a new one.
    let other = null;
    if (inFront || pointed) {
        let names = [];
        try { names = (await b.listChats(card.avatar)).map(c => String(c.file_name || c.file_id || '').replace(/\.jsonl$/i, '')).filter(n => n && !same(n, file)); } catch (err) { log('the card\'s chats could not be listed', String(err && err.message || err)); }
        const ofScene = e.scenes.slice().reverse().find(x => x.id !== id && !x.gone && x.chat && names.some(n => same(n, x.chat)));
        other = ofScene ? { name: ofScene.chat, fresh: false, card: card.name } : names.length ? { name: names[names.length - 1], fresh: false, card: card.name } : { name: b.freshChatName(card.name), fresh: true, card: card.name };
    }
    let opened = null;
    if (inFront) {
        if (!(await flushChat())) log('the chat in front could not be flushed before it is deleted');
        try {
            await b.openCharacterChat(other.name);
            if (same(chatId(), file)) throw new Error('the chapter\'s chat is still in front');
        } catch (err) {
            const error = String(err && err.message || err);
            log('another chat could not be opened in place of the chapter\'s', error);
            return { ok: false, reason: 'switch', error, scene };
        }
        opened = other;
    }
    try {
        await b.deleteChatFile({ avatar: card.avatar, fileName: file });
    } catch (err) {
        const error = String(err && err.message || err);
        log('the chapter\'s chat could not be deleted', error);
        return { ok: false, reason: 'file', error, scene, opened };
    }
    if (pointed && !inFront) {
        const cards = b.characters();
        if (cards[card.index]) cards[card.index].chat = other.name;
        try { await b.setCardChat({ avatar: card.avatar, fileName: other.name }); } catch (err) { log('the card could not be pointed at another chat; SillyTavern may open an empty one of the old name', String(err && err.message || err)); }
    }
    const out = await finish('deleted', opened, scene.ownCard ? 'kept' : '');
    if (out.ok) await b.chatDeleted(file);    // after the record has gone: DES's own listener finds nothing left to mark
    return out;
}

// ─── The log of what a scene's End changed (D206) ───────────────────────────

/** The log's file name: letters, digits, dashes and dots only (SillyTavern's own rule for a user file). */
const sceneLogName = (worldId, sceneId, startedAt) => `des-scene-log-${String(worldId || 'world').replace(/[^a-zA-Z0-9-]+/g, '-').slice(0, 60)}-${String(sceneId || 's').replace(/[^a-zA-Z0-9-]+/g, '')}-${Number(startedAt) || Date.now()}.json`;

/**
 * The difference between the world's entry before an End and as it now
 * stands, written to the scene's log: a small file of the player's own
 * on SillyTavern's side, named on the scene's record. A scene ended
 * again after being reopened adds to the same log. Where the file
 * cannot be written the scene has no log: it can still be deleted, but
 * the world then keeps what happened in it.
 */
async function writeSceneLog(worldId, sceneId, before) {
    try {
        const after = entryOf(worldId);
        const rec = after.scenes.find(x => x.id === sceneId);
        if (!rec) return { ok: false };
        const changes = diffEntry(before, after);
        const b = bridge();
        const file = rec.log || sceneLogName(worldId, sceneId, rec.startedAt);
        let ends = [];
        if (rec.log) { try { const old = await b.readUserFile(rec.log); if (old && Array.isArray(old.ends)) ends = old.ends; } catch (e) { log('the chapter\'s earlier log could not be read; a new one is begun', String(e && e.message || e)); } }
        ends.push({ at: Date.now(), changes });
        await b.saveUserFile(file, JSON.stringify({ v: 1, world: String(worldId), scene: sceneId, ends }));
        if (rec.log !== file) { const now = entryOf(worldId); putEntry(worldId, { ...now, scenes: now.scenes.map(x => (x.id === sceneId ? { ...x, log: file } : x)) }, { source: 'end-log', world: worldId }); }
        return { ok: true, file, changes: changes.length, ends: ends.length };
    } catch (e) {
        log('the log of what the chapter changed could not be written: it can be deleted later, but the world will keep what happened in it', String(e && e.message || e));
        return { ok: false };
    }
}

/** An End that was undone (D190) taken out of the scene's log again; a log with nothing left in it goes. */
async function dropLastLoggedEnd(file) {
    try {
        const b = bridge();
        const old = await b.readUserFile(file);
        const ends = old && Array.isArray(old.ends) ? old.ends.slice(0, -1) : [];
        if (ends.length) await b.saveUserFile(file, JSON.stringify({ ...old, ends }));
        else await b.deleteUserFile(file);
    } catch (e) { log('the chapter\'s log could not be brought up to date after the Undo', String(e && e.message || e)); }
}

/** A scene's log read: its Ends' changes, oldest first; null where it has none or it cannot be read. */
async function readSceneLog(scene) {
    if (!scene || !scene.log) return null;
    try {
        const data = await bridge().readUserFile(scene.log);
        return data && Array.isArray(data.ends) ? data.ends.map(e => (e && Array.isArray(e.changes) ? e.changes : [])) : null;
    } catch (e) {
        log(`the log of chapter ${scene.id} could not be read`, String(e && e.message || e));
        return null;
    }
}

/** What is said to the player of a taking back: the changes that are theirs to know of, not DES's own bookkeeping. */
function shownCounts(r) {
    let undone = 0;
    let kept = 0;
    for (const [area, n] of Object.entries(r.areas || {})) { if (area === 'book' || area === 'other') continue; undone += n.undone; kept += n.kept; }
    return { undone, kept, areas: areasInWords(r.areas) };
}

/**
 * What deleting a scene would do, for the question asked before it is
 * done (D206). For an ended scene with a log: how many of the things it
 * changed in the world would be taken back and how many stay, changed
 * again since, and where they are. Nothing is changed.
 * @returns {Promise<{ ok: boolean, kind: string, reason?: string, log?: boolean, undone?: number, kept?: number, areas?: string[] }>}
 */
export async function deletePlan(worldId, id) {
    const world = String(worldId || '').trim();
    const e = world ? store().worlds[world] : null;
    const scene = e ? e.scenes.find(x => x.id === id) || null : null;
    const can = canDeleteScene(scene);
    if (!can.ok) return { ok: false, kind: '', reason: can.reason };
    // One the world remembers (a scene whose chat is gone is asked about too: its log is still there to take its changes back).
    const kind = scene.status === 'ended' || scene.reopened ? 'ended' : 'unended';
    // Its own card goes with it (D209), and so does any other chat started on that card by hand: how many is said.
    let card = null;
    if (scene.ownCard && scene.card && cardOfScene(world, scene)) {
        let others = 0;
        try { others = (await bridge().listChats(scene.card)).map(c => String(c.file_name || c.file_id || '').replace(/\.jsonl$/i, '')).filter(n => n && n.toLowerCase() !== String(scene.chat || '').toLowerCase()).length; } catch (err) { others = 0; }
        card = { own: true, others };
    }
    if (kind !== 'ended') return { ok: true, kind, ...(card ? { card } : {}) };
    const ends = await readSceneLog(scene);
    if (!ends) return { ok: true, kind, log: false, undone: 0, kept: 0, areas: [], ...(card ? { card } : {}) };
    try { await syncFromBook(world); } catch (err) { /* the book as it was last read */ }
    return { ok: true, kind, log: true, ...shownCounts(undoChanges(entryOf(world), ends)), ...(card ? { card } : {}) };
}

/**
 * The continuity book after a scene's changes were taken back (D206):
 * the entries its End made for people who are gone again are taken out,
 * and the rest are written from the continuity as it now stands. A book
 * the scene's End made stays, emptied: the world goes on knowing it is
 * its own (as the Undo of an End leaves it, D190).
 */
async function bookAfterTakeBack(worldId, trackBefore) {
    if (!trackBefore || !trackBefore.name) return 'off';
    try {
        const now = entryOf(worldId);
        if (!now.continuity.book || !now.continuity.book.name) putEntry(worldId, { ...now, continuity: trackWritten(now.continuity, trackBefore.name, []) }, { source: 'delete-book', world: worldId });
        const track = entryOf(worldId).continuity.book;
        const uidsOf = (t) => [...Object.values((t && t.people) || {}).map(x => x && x.uid), t && t.threads ? t.threads.uid : null].filter(Number.isInteger);
        const still = new Set(uidsOf(track));
        const gone = uidsOf(trackBefore).filter(uid => !still.has(uid));
        if (gone.length) {
            await bookStep((async () => {
                const api = books();
                const data = await api.load(trackBefore.name);
                if (!data || !data.entries) throw new Error('the book could not be read');
                for (const uid of gone) { if (typeof api.remove === 'function') await api.remove(trackBefore.name, data, uid); else delete data.entries[uid]; }
                await api.save(trackBefore.name, data);
            })());
        }
        const mirrored = await mirrorBook(worldId, { force: true });
        return mirrored.state;
    } catch (e) {
        log('the continuity book could not be put back after the chapter was deleted', String(e && e.message || e));
        return 'failed';
    }
}

// ─── The strip (D121) ───────────────────────────────────────────────────

/**
 * The strip across the top of the chat column while the chat in front is
 * a scene: mounted before #chat, its view loaded with the window's views
 * on first need (the plain chat pays nothing). Nothing is mounted where
 * there is no chat column.
 */
function mountStrip() {
    markDoomButton();
    let chatEl = null;
    try { chatEl = typeof document !== 'undefined' && document && typeof document.getElementById === 'function' ? document.getElementById('chat') : null; } catch (e) { chatEl = null; }
    if (!chatEl || typeof chatEl.insertAdjacentHTML !== 'function') return;
    const cur = extensionSettings.enabled ? currentScene() : null;
    const existing = document.getElementById(STRIP_DOM_ID);
    // Off (D200), nothing is put above the chat: the scene's options are in the Doom button's menu.
    if (!cur || !cfg().strip) { stripToken++; if (existing && typeof existing.remove === 'function') existing.remove(); return; }
    const token = ++stripToken;
    Promise.all([ensureCss('modals').catch(() => {}), import('../ui/atlasViews.js')]).then(([, v]) => {
        if (token !== stripToken) return;
        const again = currentScene();
        if (!again) return;
        const count = sceneLength(chatArray() || []);
        const long = !again.ended && sceneIsLong(count, cfg().nudgeAt);    // the scene has run long enough that a fresh chat is worth it (D181)
        const html = v.atlasStripHtml({ mark: again.mark, scene: again.scene, ended: again.ended, count, long, busy: stripBusy, note: stripNote });    // the Atlas is the scenes' window (D176)
        let el = document.getElementById(STRIP_DOM_ID);
        if (!el) {
            chatEl.insertAdjacentHTML('beforebegin', `<div id="${STRIP_DOM_ID}" class="dooms-scene-strip" role="region" aria-label="This scene"></div>`);
            el = document.getElementById(STRIP_DOM_ID);
        }
        if (el) { el.innerHTML = html; if (el.classList && typeof el.classList.toggle === 'function') { el.classList.toggle('is-long', long); el.classList.toggle('is-busy', !!stripBusy); } }
    }).catch(e => log('the strip could not be shown', String(e && e.message || e)));
}

/**
 * The scene in front for the Doom button's menu (D200): which scene it
 * is, how long it has run, whether a fresh chat is due, what a handover
 * is doing or why the last one stopped, and what can be pressed. Null
 * when the chat in front is no scene.
 */
export function sceneMenu() {
    const cur = extensionSettings.enabled ? currentScene() : null;
    if (!cur) {
        // No scene in front, and one is being played somewhere (D203): the entry is the way back to it.
        const away = sceneAway();
        return away ? { ...sceneMenuModel({ scene: away.scene, away: true }), worldId: away.worldId, sceneId: away.scene.id } : null;
    }
    const count = sceneLength(chatArray() || []);
    return sceneMenuModel({ mark: cur.mark, scene: cur.scene, ended: cur.ended, count, long: !cur.ended && sceneIsLong(count, cfg().nudgeAt), busy: stripBusy, note: stripNote });
}

/**
 * The scene being played whose chat is not the one in front (D203): the
 * world's open scene, where its chat and its narrator card are there.
 * With a campaign on, its world's (D213); with none, of several worlds
 * the one started last. Null when the chat in front is a scene, or
 * nothing is being played.
 * @returns {{ worldId: string, scene: object }|null}
 */
export function sceneAway() {
    try {
        if (!isHubOn() || currentScene()) return null;
        const worlds = store().worlds || {};
        // With a campaign on, the scene being played is its world's (D213): another campaign's scene is not this one's way back.
        const campaign = campaignNow();
        const only = campaign ? campaignWorldId(extensionSettings, campaign.id) : '';
        if (campaign && !only) return null;
        let best = null;
        for (const id of Object.keys(worlds)) {
            if (only && packOf(id) !== only) continue;    // any story of the campaign's world (D216)
            const s = (worlds[id].scenes || []).find(x => x.status === 'open' && !x.gone && x.chat);
            if (!s || !cardOfScene(id, s)) continue;
            if (!best || (Number(s.startedAt) || 0) > (Number(best.scene.startedAt) || 0)) best = { worldId: id, scene: JSON.parse(JSON.stringify(s)) };
        }
        return best;
    } catch (e) {
        return null;
    }
}

/** The Doom button says a scene has run long (a dot) or that a handover is running, so the chat needs no strip to say it (D200). */
function markDoomButton() {
    try {
        const fab = typeof document !== 'undefined' && document && typeof document.getElementById === 'function' ? document.getElementById('dooms-settings-fab') : null;
        if (!fab || !fab.classList || typeof fab.classList.toggle !== 'function') return;
        const m = sceneMenu();
        fab.classList.toggle('dooms-fab-scene-long', !!(m && m.long));
        fab.classList.toggle('dooms-fab-scene-busy', !!(m && m.busy));
    } catch (e) { /* no button here */ }
}

const STRIP_DOM_ID = 'dooms-scene-strip';
let stripBusy = '';    // what a handover is doing, shown on the strip in place of its text
let stripNote = '';    // why the last handover stopped, shown on the strip until the chat changes or another is tried
let stripToken = 0;

/** The records against the card's chats (D128): gone files marked, marked chats the list lost brought back. */
export async function refreshScenes(worldId) {
    const id = String(worldId || '');
    let e = store().worlds[id];
    if (!e) return { ok: false, reason: 'no-world' };
    // Scenes with a card of their own (D209): a card deleted in SillyTavern took its chats with it. Read from the list
    // SillyTavern already has; no request a card.
    const cards = markCardsGone(e, bridge().characters().map(c => (c && c.avatar) || ''));
    if (cards.changed) { putEntry(id, cards.entry, { source: 'refresh', world: id }); e = store().worlds[id]; }
    const card = cardOf(id);
    if (!card) return cards.changed || e.scenes.some(x => x.ownCard) ? { ok: true, changed: cards.changed, scenes: JSON.parse(JSON.stringify(e.scenes)) } : { ok: false, reason: 'card-gone' };
    try {
        const chats = await bridge().listChats(card.avatar, { metadata: true });
        const r = reconcileScenesWithChats(e, chats.map(c => ({ file: c.file_name || c.file_id || '', meta: c.chat_metadata || null })), id, { card: card.avatar });
        if (r.changed) putEntry(id, r.entry, { source: 'refresh', world: id });
        return { ok: true, changed: r.changed || cards.changed, scenes: JSON.parse(JSON.stringify(r.entry.scenes)) };
    } catch (err) {
        return { ok: false, reason: 'error', error: String(err && err.message || err) };
    }
}

/** One line per world for Settings and /hub. */
export async function hubStatusLines() {
    const out = [];
    for (const pack of hubWorldIds()) {
        const res = await loadPack(pack);
        const worldName = res.ok ? res.pack.name : pack;
        const stories = worldStories(pack);
        // A line a story (D216); a world with none yet has one line, under its own id.
        for (const st of (stories.length ? stories : [{ id: pack, name: '' }])) {
            const card = cardOf(st.id);
            const name = stories.length > 1 ? `${worldName}, ${st.name}` : worldName;
            out.push({ id: st.id, pack, name, card: card ? card.avatar : '', cardName: card ? card.name : '', line: hubStatusLine({ worldName: name, entry: store().worlds[st.id] || null, cardName: card ? card.name : '', sceneCards: cfg().sceneCards, campaign: campaignsOf(extensionSettings).length ? (campaignOfWorld(st.id) || { name: '' }).name : undefined }) });
        }
    }
    return out;
}

// ─── Init ───────────────────────────────────────────────────────────────

/** Registers /hub and /endscene. The events are wired by index.js. */
export function initHub() {
    // The continuity books of a world's other stories stay off when the campaign is switched on (D227).
    import('../lorebook/campaignManager.js').then(m => m.setCampaignHoldBack(storyBooksHeldBack)).catch(() => { /* no Lore Library */ });
    try {
        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'hub',
            callback: async () => {
                try { const m = await import('../ui/atlas.js'); await m.openAtlas({ tab: 'scenes' }); return ''; } catch (e) { log('the Atlas failed to load', String(e && e.message || e)); }
                const lines = await hubStatusLines();
                return lines.length ? lines.map(l => l.line).join('\n') : 'No world of your own yet: build one in the World Builder, then pick its narrator card in Settings → Live World → The Hub.';
            },
            helpString: 'Chapters: opens the Atlas on the world\'s chapters (Settings → Live World → The Hub).',
        }));
        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'endscene',
            callback: async () => describeEndResult(await endScene()),
            helpString: 'The Hub: ends this chapter and remembers it (the recap, the ledger, the world, the snapshot).',
        }));
    } catch (e) {
        log('the hub commands could not be registered', String(e && e.message || e));
    }
    // The strip's buttons: the window, the End sheet, Reopen (the window's module loads on first use).
    try {
        $(document).on('click', `#${STRIP_DOM_ID} [data-act]`, async function (ev) {
            const act = this.getAttribute('data-act');
            ev.preventDefault();
            if (act === 'reopen') { const r = await reopenCurrentScene(); if (!r.ok) log('reopen refused', r.reason); return; }
            if (act === 'continue') { await continueFresh(); return; }
            const m = await import('../ui/atlas.js');
            if (act === 'end') await m.openAtlasEnd();
            else await m.openAtlas();
        });
    } catch (e) { /* no jQuery (tests) */ }
}
