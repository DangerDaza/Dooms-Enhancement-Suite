/**
 * Relationships in play (docs/relationships-plan.md).
 *
 * The model lives in src/utils/bonds.js (pure). This module is the part
 * that touches the chat and the settings:
 *
 *   - who is tracked: the characters DES knows, and the player's own;
 *   - reading the chat: every reply's hidden note, as it stands now. The
 *     relationships are worked out from that each time they are asked for,
 *     so a swipe, an edit or a deleted message needs no undoing here;
 *   - where each pair started (chat_metadata.dooms_bonds.start), and the
 *     Workshop's relationship word as the start where nothing else is said;
 *   - the two prompt slots: how the people in the scene stand, and how to
 *     record a change.
 *
 * It imports no UI module. The shelf listens for BONDS_CHANGED_EVENT.
 */
import { getContext } from '../../../../../../extensions.js';
import { chat, chat_metadata } from '../../../../../../../script.js';
import { saveChatDebounced } from '../../core/chatSave.js';
import { extensionSettings, lastGeneratedData, committedTrackerData } from '../../core/state.js';
import { getActiveKnownCharacters, getActiveRemovedCharacters } from '../../core/persistence.js';
import { parseTrackerJson } from '../../utils/trackerParse.js';
import { isOffScene } from '../../utils/offScene.js';
import { relationshipFor } from '../../utils/characterWith.js';
import { resolvePersonaName } from './diceRolls.js';
import { withBackgroundProfile, BACKGROUND_BUSY, generateWithExternalAPI } from '../generation/apiClient.js';
import { safeGenerateRaw } from '../../utils/responseExtractor.js';
import { buildRecentText } from '../../utils/liveWorld.js';
import {
    MAX,
    FEELINGS,
    bondsConfig,
    bondKey,
    normalizeStart,
    normalizeValues,
    startFromWord,
    mayHoldBonds,
    parseBondNotes,
    makeResolver,
    settleChanges,
    computeBonds,
    buildBondsBlock,
    buildBondsRules,
    stripBondNotes,
    readBackDue,
    readBackPairs,
    buildReadBackPrompt,
    parseReadBack,
    foldBonds,
} from '../../utils/bonds.js';

export const BONDS_CHANGED_EVENT = 'dooms:bonds-changed';
const META_KEY = 'dooms_bonds';

// ─── Helpers ────────────────────────────────────────────────────────────────

function chatArray() {
    if (Array.isArray(chat)) return chat;
    try {
        const c = getContext().chat;
        return Array.isArray(c) ? c : [];
    } catch (e) {
        return [];
    }
}

function cfgNow() {
    return bondsConfig(extensionSettings);
}

/** The master switch and the feature's own. */
export function isBondsOn() {
    return !!extensionSettings.enabled && cfgNow().enabled;
}

export function getBondsConfig() {
    return cfgNow();
}

/** Tells the shelf's Relationships page (and anything else listening) to look again. */
export function notifyBondsChanged(detail = {}) {
    try {
        window.dispatchEvent(new CustomEvent(BONDS_CHANGED_EVENT, { detail }));
    } catch (e) { /* no window (tests) */ }
}

// ─── Who is tracked ─────────────────────────────────────────────────────────

/** The player's character, by the one rule the dice and the inventory use. */
export function bondsPlayer() {
    return resolvePersonaName() || '';
}

/** The tracker's characters as it last gave them: [{ name, here }]. */
function trackerCharacters() {
    const raw = lastGeneratedData.characterThoughts || committedTrackerData.characterThoughts;
    if (!raw) return [];
    let parsed = null;
    try { parsed = parseTrackerJson(raw); } catch (e) { parsed = null; }
    const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.characters) ? parsed.characters : []);
    const out = [];
    for (const c of list) {
        const name = c && typeof c.name === 'string' ? c.name.trim() : '';
        if (name && name.toLowerCase() !== 'unavailable') out.push({ name, here: !isOffScene(c.thoughts) });
    }
    return out;
}

/**
 * Everyone a relationship can be with or of: the characters DES knows
 * (its roster, and whoever the tracker lists now), less those the player
 * removed, and the player's own character. A name the player plays under
 * is the player's, never also a character's.
 * @returns {{ name: string, player: boolean, here: boolean, aliases: string[] }[]}
 */
export function bondsPeople() {
    const player = bondsPlayer();
    const mine = new Set(Object.keys(extensionSettings.userCharacters || {}).map(n => n.toLowerCase()));
    if (player) mine.add(player.toLowerCase());
    const removed = new Set((getActiveRemovedCharacters() || []).map(n => String(n).toLowerCase()));
    const aliases = extensionSettings.characterAliases && typeof extensionSettings.characterAliases === 'object' ? extensionSettings.characterAliases : {};
    const aliasesOf = (name) => {
        const key = Object.keys(aliases).find(k => k.toLowerCase() === name.toLowerCase());
        return key && Array.isArray(aliases[key]) ? aliases[key].filter(a => typeof a === 'string') : [];
    };
    const out = [];
    const seen = new Set();
    const add = (name, here) => {
        const key = name.toLowerCase();
        if (!name || mine.has(key) || removed.has(key)) return;
        if (seen.has(key)) { if (here) out.find(p => p.name.toLowerCase() === key).here = true; return; }
        seen.add(key);
        out.push({ name, player: false, here: !!here, aliases: aliasesOf(name) });
    };
    for (const c of trackerCharacters()) add(c.name, c.here);
    let known = {};
    try { known = getActiveKnownCharacters() || {}; } catch (e) { known = {}; }
    for (const name of Object.keys(known)) add(name, false);
    if (player) out.unshift({ name: player, player: true, here: true, aliases: [] });
    return out;
}

// ─── Where each pair started ────────────────────────────────────────────────

function metaNow() {
    return chat_metadata && typeof chat_metadata === 'object' ? chat_metadata : null;
}

/** The starts this chat keeps, made safe (a copy). */
function storedStart() {
    const md = metaNow();
    return normalizeStart(md && md[META_KEY] && md[META_KEY].start);
}

/**
 * Where every pair started: what the chat keeps, and for a character toward
 * the player with nothing kept, what the Workshop's relationship word says
 * (the word for whoever is played, D234).
 */
function startNow(people) {
    const start = storedStart();
    const player = people.find(p => p.player);
    if (!player) return start;
    for (const p of people) {
        if (p.player) continue;
        const key = bondKey(p.name, player.name);
        let word = '';
        try { word = relationshipFor(extensionSettings, p.name, player.name) || ''; } catch (e) { word = ''; }
        const seed = normalizeValues(startFromWord(word));
        if (!Object.keys(seed).length) continue;
        // What the chat keeps for a feeling wins; the word fills in the others.
        const had = start[key];
        if (!had) start[key] = { from: p.name, to: player.name, values: seed };
        else if (!had.carried) {
            for (const [id, v] of Object.entries(seed)) if (had.values[id] === undefined) had.values[id] = v;
        }
    }
    return start;
}

// ─── Reading the chat ───────────────────────────────────────────────────────

/** What a message's text holds, read once for each text it has had. */
const parsed = new WeakMap();
function notesOf(m) {
    const text = typeof m.mes === 'string' ? m.mes : '';
    const had = parsed.get(m);
    if (had && had.text === text) return had.changes;
    const changes = mayHoldBonds(text) ? parseBondNotes(text) : [];
    parsed.set(m, { text, changes });
    return changes;
}

/** A reply the story is made of: not the player's, not a note, not a tool's record. */
const isReply = (m) => !!m && typeof m === 'object' && !m.is_user && !m.is_system && !Array.isArray(m.extra?.tool_invocations);
/**
 * A swipe just asked for and not yet written: SillyTavern moves swipe_id
 * past the swipes it holds while mes still carries the swipe before. Its
 * text is the old swipe's, so it says nothing for the new one.
 */
const isPending = (m) => Array.isArray(m.swipes) && Number.isInteger(m.swipe_id) && m.swipe_id >= m.swipes.length;

/** Every reply of the chat with the changes its note holds, settled against who is tracked now. */
function repliesNow(people, cfg) {
    const resolve = makeResolver(people);
    const out = [];
    const list = chatArray();
    for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!isReply(m)) continue;
        const raw = isPending(m) ? [] : notesOf(m);
        out.push({ index: i, changes: raw.length ? settleChanges(raw, { resolve, cfg }).kept : [] });
    }
    return out;
}

/**
 * Every relationship as the chat stands now.
 * @returns {{ bonds: Map, people: object[], player: string, cfg: object }}
 */
export function getBonds() {
    const cfg = cfgNow();
    const people = bondsPeople();
    const bonds = computeBonds(repliesNow(people, cfg), { start: startNow(people), cfg, length: chatArray().length });
    return { bonds, people, player: (people.find(p => p.player) || {}).name || '', cfg };
}

/** What the reply at `index` changed (settled), for the line under it; [] for none. */
export function bondChangesOfReply(index) {
    if (!isBondsOn()) return [];
    const m = chatArray()[index];
    if (!isReply(m) || isPending(m)) return [];
    const raw = notesOf(m);
    if (!raw.length) return [];
    const cfg = cfgNow();
    return settleChanges(raw, { resolve: makeResolver(bondsPeople()), cfg }).kept;
}

// ─── Prompt ─────────────────────────────────────────────────────────────────

/** How the people in the scene stand with each other, or '' while off, not told, or there is nothing to say. */
export function buildBondsLineForGeneration() {
    if (!isBondsOn()) return '';
    const { bonds, people, player, cfg } = getBonds();
    if (!cfg.tellTheAI) return '';
    return buildBondsBlock(bonds, { present: people.filter(p => p.here).map(p => p.name), player, cfg }).text;
}

/** How the game master records a change this generation, or '' while off or there is nobody whose feelings to record. */
export function buildBondsRulesForGeneration() {
    if (!isBondsOn()) return '';
    const cfg = cfgNow();
    if (!cfg.aiChanges) return '';
    const people = bondsPeople();
    const here = people.filter(p => !p.player && p.here).map(p => p.name);
    return buildBondsRules({ people: here, player: bondsPlayer() || 'the player', cfg });
}

// ─── By hand ────────────────────────────────────────────────────────────────

function writeStart(change) {
    const md = metaNow();
    if (!md) return false;
    const rec = md[META_KEY] && typeof md[META_KEY] === 'object' ? md[META_KEY] : (md[META_KEY] = {});
    const start = normalizeStart(rec.start);
    change(start);
    rec.v = 1;
    rec.start = start;
    try { saveChatDebounced(); } catch (e) { /* no chat open */ }
    return true;
}

/**
 * Sets one feeling of one relationship by hand, as of now: the value is
 * kept with the number of the newest message, so nothing said up to here
 * moves it any more and the story goes on from it.
 * @returns {boolean}
 */
export function setBondFeeling(from, to, id, value) {
    const f = FEELINGS.find(x => x.id === id);
    if (!f || !from || !to || String(from).toLowerCase() === String(to).toLowerCase()) return false;
    const want = Math.min(MAX, Math.max(f.two ? -MAX : 0, Math.round(Number(value) || 0)));
    const at = Math.max(0, chatArray().length - 1);
    const key = bondKey(from, to);
    const ok = writeStart((start) => {
        const entry = start[key] || { from, to, values: {} };
        entry.values = { ...entry.values, [id]: want };
        entry.at = { ...(entry.at || {}), [id]: at };
        start[key] = entry;
    });
    if (ok) notifyBondsChanged({ source: 'edit' });
    return ok;
}

/** Lets go of what was set by hand for one feeling (or, with no id, for the whole pair): the story's own sum stands again. */
export function clearBondHand(from, to, id = '') {
    const key = bondKey(from, to);
    const ok = writeStart((start) => {
        const entry = start[key];
        if (!entry) return;
        const ids = id ? [id] : Object.keys(entry.at || {});
        for (const x of ids) {
            if (entry.at && entry.at[x] !== undefined) { delete entry.at[x]; delete entry.values[x]; }
        }
        if (entry.at && !Object.keys(entry.at).length) delete entry.at;
        if (!Object.keys(entry.values).length && !entry.now) delete start[key];
    });
    if (ok) notifyBondsChanged({ source: 'edit' });
    return ok;
}

// ─── Into the next scene ────────────────────────────────────────────────────

/**
 * The relationships as this chat leaves them, for End scene's snapshot
 * (features/hub.js): what the next scene's chat starts from. Null while
 * relationships are off (what the snapshot already holds is left as it is).
 */
export function bondsForCarry() {
    if (!isBondsOn()) return null;
    const { bonds, cfg } = getBonds();
    return foldBonds(bonds, cfg);
}

// ─── The read-back ──────────────────────────────────────────────────────────

const READ_DELAY_MS = 4000;
const READ_BUSY_RETRY_MS = 45000;
const READ_MAX_RETRIES = 3;
let reading = false;
let readTimer = null;
let readRetries = 0;
let transport = null;

/** For tests: the request a read-back makes, answered by `fn(prompt)` in place of the model. */
export function __setBondsTransport(fn) {
    transport = typeof fn === 'function' ? fn : null;
}

export const isBondsReading = () => reading;

function chatIdNow() {
    try { return String(getContext().chatId || ''); } catch (e) { return ''; }
}

function readAtNow() {
    const md = metaNow();
    const n = md && md[META_KEY] ? Math.floor(Number(md[META_KEY].readAt)) : NaN;
    const last = chatArray().length - 1;
    return Number.isFinite(n) ? Math.min(n, last) : -1;    // a chat cut back since: counted from its end
}

function replyIndexes() {
    const out = [];
    const list = chatArray();
    for (let i = 0; i < list.length; i++) if (isReply(list[i])) out.push(i);
    return out;
}

/**
 * A read-back now: one quiet request that writes, for each pair with
 * something new, a sentence saying how they stand. Feelings are not
 * touched: they stay the sum of the story's own reasons. Nothing is
 * written when the chat moved meanwhile or the answer can't be read.
 * @returns {Promise<{ ok: boolean, reason?: string, wrote?: number }>}
 */
export async function runBondsReadBack({ reason = 'manual' } = {}) {
    if (!isBondsOn()) return { ok: false, reason: 'off' };
    if (reading) return { ok: false, reason: 'running' };
    const { bonds, player, cfg } = getBonds();
    const pairs = readBackPairs(bonds, cfg);
    const list = chatArray();
    const at = list.length - 1;
    const id = chatIdNow();
    const markRead = () => {
        const md = metaNow();
        if (!md) return;
        const rec = md[META_KEY] && typeof md[META_KEY] === 'object' ? md[META_KEY] : (md[META_KEY] = {});
        rec.v = 1;
        rec.readAt = at;
    };
    if (!pairs.length) { markRead(); return { ok: true, wrote: 0 }; }
    reading = true;
    notifyBondsChanged({ source: 'reading' });
    try {
        const recent = buildRecentText(list.map(m => (m && typeof m.mes === 'string' ? { ...m, mes: stripBondNotes(m.mes) } : m)), { count: cfg.readMessages, persona: player || 'Player' });
        const prompt = buildReadBackPrompt({ pairs, recent, cfg });
        const external = extensionSettings.generationMode === 'external';
        const messages = [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }];
        const run = async () => {
            if (transport) return transport(prompt);
            if (external) return generateWithExternalAPI(messages);
            return safeGenerateRaw({ prompt: messages, quietToLoud: false });
        };
        const result = transport ? await run() : await withBackgroundProfile(run, { external, label: 'relationships' });
        if (result === BACKGROUND_BUSY) {
            if (reason !== 'manual' && readRetries < READ_MAX_RETRIES) { readRetries++; scheduleReadBack(reason, READ_BUSY_RETRY_MS); }
            return { ok: false, reason: 'busy' };
        }
        if (chatIdNow() !== id || chatArray().length - 1 !== at) return { ok: false, reason: 'changed' };
        const text = typeof result === 'string' ? result : (result && typeof result === 'object' && typeof result.text === 'string' ? result.text : String(result ?? ''));
        const got = parseReadBack(text, pairs);
        if (!got.length) return { ok: false, reason: 'unreadable' };
        writeStart((start) => {
            for (const g of got) {
                const key = bondKey(g.from, g.to);
                const entry = start[key] || { from: g.from, to: g.to, values: {} };
                entry.now = g.now;
                entry.nowAt = at;
                start[key] = entry;
            }
        });
        markRead();
        readRetries = 0;
        return { ok: true, wrote: got.length };
    } catch (e) {
        console.warn('[Dooms Tracker] Relationships: the read-back failed', e);
        return { ok: false, reason: 'failed', error: String(e && e.message || e) };
    } finally {
        reading = false;
        notifyBondsChanged({ source: 'read' });
    }
}

function scheduleReadBack(reason, delay = READ_DELAY_MS) {
    if (readTimer) clearTimeout(readTimer);
    const id = chatIdNow();
    readTimer = setTimeout(() => {
        readTimer = null;
        if (chatIdNow() !== id) return;
        runBondsReadBack({ reason }).catch(() => {});
    }, delay);
}

/** MESSAGE_RECEIVED: every few replies, a read-back a moment after the reply lands (while it is switched on). */
export function onBondsMessageReceived() {
    if (!isBondsOn()) return;
    const cfg = cfgNow();
    if (!cfg.readBack || reading || readTimer) return;
    if (readBackDue(replyIndexes(), readAtNow(), cfg.readEvery)) { readRetries = 0; scheduleReadBack('count'); }
}

// ─── Events ─────────────────────────────────────────────────────────────────

/** The chat, a reply, a swipe, an edit or a deletion: whatever shows relationships looks again. */
export function onBondsChatMoved() {
    if (!isBondsOn()) return;
    notifyBondsChanged({ source: 'chat' });
}
