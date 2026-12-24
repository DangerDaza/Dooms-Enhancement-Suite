/**
 * The Hub (docs/hub-plan.md D113–D133): a world played as many small
 * chats. Between scenes the world keeps a sealed snapshot of the chat's own
 * stores (D115); a scene is a fresh chat whose file is written whole and
 * then opened (D118): the snapshot in its header, the brief as its
 * scenario (D120), the chosen opener as its first message with the other
 * two as swipes (D119). End reads the chat back into the snapshot (D122).
 *
 * The pure parts: the rules, the snapshot taken, sealed and seeded, the
 * brief, the openers' request and reading, the first message, the header
 * and the file name, the recap's request and reading, the scene records.
 * No SillyTavern: tools/hub-test.mjs imports this directly. The store, the
 * chat bridge, the requests and the commands live in
 * src/systems/features/hub.js; the window is the Atlas (src/systems/ui/atlas.js).
 */
import { normalizeWorldState, jsonObjectsIn, sameName, liveWorldConfig, BLANK_PACK_ID } from './liveWorld.js';
import { normalizeCanon, buildCanonBlock, canonAsk } from './canon.js';
import { normalizeHooks, takeHook as takeHookPure, recordTaken, questFromHook } from './questHooks.js';
import { sceneFactsFrom, cleanWhen } from './questCut.js';
import { isOffScene } from './offScene.js';
import { normalizeBook } from './atlas.js';
import { normalizeStyle, styleLawText } from './styleLaw.js';
import { premiseLine, BRIEF_PREMISE } from './storyPremise.js';
import { normalizeContinuity, emptyContinuity, draftBlocks, CONT } from './continuity.js';
import { normalizeNews, worldAsk } from './worldNews.js';
import { sealBonds } from './bonds.js';

export const HUB_META_KEY = 'dooms_hub';
/** The per-chat stores a snapshot carries, by the keys the chat keeps them under (D115). */
// The chat's stores a scene carries. The Atlas's book is one of them (docs/long-shot-plan.md D172): the map a
// player made is the world's, so every scene opens on it and what a scene adds to it is kept.
export const HUB_KEYS = Object.freeze(['dooms_tracker', 'dooms_inventory', 'dooms_quests_done', 'dooms_world', 'dooms_canon', 'dooms_hooks', 'dooms_atlas', 'dooms_bonds']);
export const ADOPTED_ID = 's0';        // the chat a world's scenes began from (D131, D172): "scene 0"
export const ADOPTED_TITLE = 'Before the chapters';
export const OPENERS = 3;             // the openings a Start asks for unless the player chose another number (D221)
export const MAX_OPENERS = 6;         // the most that can be asked for in one request
export const MAX_OPENER_TITLE = 60;
export const MAX_OPENER_TEXT = 4000;    // an opening may be as long as one of the narrator's own messages (D205); it was 1500
export const MAX_BRIEF = 3600;         // the brief carries where the scene's people stand and the open threads too (D188)
export const MAX_LINE = 200;           // a person's line in the brief
export const MAX_SEED = 400;           // what brought us here
export const MAX_NOTE = 2000;          // what the player says happens next (D218): a few paragraphs; it was a line of 300
export const BRIEF_NOTE = 600;         // of it in the scene's brief, which rides every reply
export const MAX_WRAP = 2000;          // how the player says a scene ended (D219)
export const MAX_CAST = 12;
export const MAX_TITLE = 60;           // a scene's title
export const MAX_SCENES = 200;
export const MAX_CONFLICTS = 6;        // contradictions a scene's record may hold (D190)
export const RECAP_CHARS = 600;
export const PLOT_CHARS = 1000;        // the overarching plot the record writes (D236): the story's plot so far and where it is heading
export const MAX_PLOT = 1500;          // as kept, the player's edits on the End sheet included
export const BRIEF_PLOT = 700;         // of it in the scene's brief, which rides every reply
export const LEDGER_ADDS = 16;         // what the ledger may add from one part of a long chat when it is asked for with the record (D208): Canon's own cap for a scene's page
export const LEDGER_DROPS = 8;
export const OLD_RECAP_CHARS = 200;    // the recaps of all but the last RECENT_RECAPS
export const RECENT_RECAPS = 20;
export const RECAP_BUDGET = 24000;     // characters of the scene's text a recap or a Canon run over the scene reads
export const SCENE_STATUS = Object.freeze(['open', 'aside', 'ended']);
export const SEED_KINDS = Object.freeze(['place', 'person', 'rumour', 'news', 'hook', 'scene', 'anywhere']);

/** The gaps a scene may start after (D117): the words the advancer and the brief get; `when` takes the player's own words. */
export const GAPS = Object.freeze([
    { id: 'now', label: 'Right after', words: '' },
    { id: 'later', label: 'Later that day', words: 'later that day' },
    { id: 'tomorrow', label: 'The next day', words: 'the next day' },
    { id: 'days', label: 'Days later', words: 'some days later' },
    { id: 'weeks', label: 'Weeks later', words: 'some weeks later' },
    { id: 'when', label: 'When…', words: '' },
]);

const clean = (v, max = 200) => String(v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
const isInt = (n) => Number.isInteger(n);
const copy = (o) => JSON.parse(JSON.stringify(o));
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

// ─── The rules ──────────────────────────────────────────────────────────

const CONFIG_DEFAULTS = Object.freeze({
    gap: 'later',          // the Start sheet's first choice
    recapChars: RECAP_CHARS,
    styleLaw: false,       // the count of repeated phrases at a scene's end and the list held against the next (D179): off until switched on (the owner, D180)
    nudgeAt: 60,           // messages after which a scene suggests going on in a fresh chat (D181); 0 never
    strip: false,          // the strip above a scene's chat (D121): off, the scene's options are in the Doom button's menu (the owner, D200)
    sceneCards: true,      // every scene gets a narrator card of its own, its openings the card's greetings (the owner, D209); off: every scene is a chat on the world's one narrator card (D114)
    openers: OPENERS,      // how many openings a Start asks for, as last chosen on the Start sheet (the owner, D221)
    openerLength: 'narrator',    // how long each is: as the narrator writes, or a size chosen on the Start sheet (the owner, D224)
});

export function defaultHubConfig() {
    return { ...CONFIG_DEFAULTS };
}

/** settings.hub's rules with the defaults filled in and every value within its range. */
export function hubConfig(settings) {
    const h = settings && isObj(settings.hub) ? settings.hub : {};
    const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    return {
        gap: GAPS.some(g => g.id === h.gap && g.id !== 'when') ? h.gap : CONFIG_DEFAULTS.gap,
        recapChars: int(h.recapChars, 200, 1500, CONFIG_DEFAULTS.recapChars),
        styleLaw: h.styleLaw === true,
        nudgeAt: h.nudgeAt === undefined || h.nudgeAt === null || h.nudgeAt === '' ? CONFIG_DEFAULTS.nudgeAt : int(h.nudgeAt, 0, 500, CONFIG_DEFAULTS.nudgeAt),
        // The player's word where it was given. Never asked: off, unless the Doom button's menu cannot be reached
        // (the button hidden, or set to open Settings directly), where the strip is the only place for a scene's options.
        // (A knock that opens the fly-out reaches it with no button at all, D201.)
        strip: typeof h.strip === 'boolean' ? h.strip : !!(settings && isObj(settings.fab) && settings.fab.knock !== 'menu' && (settings.fab.hidden === true || settings.fab.bypassFlyout === true)),
        sceneCards: typeof h.sceneCards === 'boolean' ? h.sceneCards : CONFIG_DEFAULTS.sceneCards,
        openers: openersCount(h.openers),
        openerLength: openerLength(h.openerLength),
    };
}

/** How many openings to ask for: a whole number from one to MAX_OPENERS, three where none was chosen. */
export function openersCount(n) {
    const v = Math.round(Number(n));
    return Number.isFinite(v) && v >= 1 ? Math.min(MAX_OPENERS, v) : OPENERS;
}

/**
 * How long an opening is (D224). 'narrator' is how it was before there was
 * a choice: about as long as one of the narrator's own messages in the
 * scene before, a paragraph or two where there is none. The others say a
 * size outright, in words the request is given; the longest stays within
 * what one opening may hold (MAX_OPENER_TEXT).
 */
export const OPENER_LENGTHS = Object.freeze([
    { id: 'narrator', label: 'As the narrator writes', words: '' },
    { id: 'short', label: 'Short', words: 'one paragraph, about 60 to 120 words' },
    { id: 'medium', label: 'Medium', words: 'two or three paragraphs, about 180 to 320 words' },
    { id: 'long', label: 'Long', words: 'four to six paragraphs, about 450 to 650 words' },
]);

/** A length as it is kept: one of OPENER_LENGTHS' ids, 'narrator' for anything else. */
export function openerLength(id) {
    return OPENER_LENGTHS.some(x => x.id === id) ? id : 'narrator';
}

// ─── Whether the answer will fit (D225) ─────────────────────────────────
//
// The openings come back in one answer, and a connection gives an answer
// so many tokens and no more (SillyTavern's own default is 300). Several
// long openings do not fit in that, and the answer comes back cut (D221
// keeps what came whole). The sheet says so before the request is made.

/** The words one opening may run to: a size's upper bound; as the narrator writes, as long as the narrator's messages have been (a paragraph or two, 160, where that is not known), within what one opening may hold. */
export function openerWords(length, narratorWords = 0) {
    const id = openerLength(length);
    if (id === 'short') return 120;
    if (id === 'medium') return 320;
    if (id === 'long') return 650;
    const n = Math.round(Number(narratorWords));
    return Math.min(700, Math.max(40, Number.isFinite(n) && n > 0 ? n : 160));
}

/** The tokens an answer of that many openings of that length needs, about: its words (a word is about 1.4 tokens), what stands around each opener (its title, its people, the marks of the answer's shape) and the date and the place. */
export function openersTokens({ count = OPENERS, length = 'narrator', narratorWords = 0 } = {}) {
    const n = openersCount(count);
    return Math.ceil(n * (openerWords(length, narratorWords) * 1.4 + 45) + 50);
}

/**
 * What the sheet says when the openings chosen will not fit in the answer
 * the connection gives: how long an answer may be, how much these need,
 * and where it is raised. '' when they fit, and when how long an answer
 * may be is not known.
 * @param {{ count?: number, length?: string, narratorWords?: number, limit?: { tokens: number, where?: 'sillytavern'|'profile'|'external', name?: string }|null }} o
 */
export function replyWarning({ count = OPENERS, length = 'narrator', narratorWords = 0, limit = null } = {}) {
    const max = isObj(limit) ? Math.floor(Number(limit.tokens)) : 0;
    if (!(max > 0)) return '';
    const need = openersTokens({ count, length, narratorWords });
    if (need <= max) return '';
    const n = openersCount(count);
    const id = openerLength(length);
    const what = n === 1 ? `${id === 'narrator' ? 'An opening' : `A ${id} opening`}${id === 'narrator' ? ' as long as the narrator writes' : ''} needs` : `${countWord(n).replace(/^./, c => c.toUpperCase())} ${id === 'narrator' ? 'openings as long as the narrator writes' : `${id} openings`} need`;
    const round = (v) => (v >= 1000 ? Math.round(v / 100) * 100 : Math.round(v / 10) * 10).toLocaleString('en-US');
    const max2 = max.toLocaleString('en-US');
    const name = clean(limit.name, 80);
    const [has, fix] = limit.where === 'external' ? [`Max Tokens for the External API is ${max2}`, 'Raise it in the extension\'s settings']
        : limit.where === 'profile' ? [`the response length of the connection profile${name ? ` "${name}"` : ''} is ${max2}`, 'Raise it in that profile\'s preset']
        : [`the response length here is ${max2}`, 'Raise the response length in SillyTavern\'s AI Response Configuration'];
    return `${what} about ${round(need)} tokens, but ${has}: the answer is likely to be cut off. ${fix}, or choose ${n > 1 ? 'fewer or shorter openings' : 'a shorter opening'}.`;
}

/** The words of a text, counted. */
export const wordCount = (text) => { const t = String(text || '').trim(); return t ? t.split(/\s+/).length : 0; };

/** A small number in words, as the sheet says it ("three ways it could open"). */
export const countWord = (n) => ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n] || String(n);

/**
 * The scene in front as the Doom button's menu shows it (D200): one entry,
 * "Scene N", that opens to which scene it is and what can be done with
 * it. The strip's own words and options (D121, D176, D181), with nothing
 * put above the chat.
 * @param {{ mark: object, scene?: object|null, ended: boolean, count?: number, long?: boolean, busy?: string, note?: string }} o
 */
export function sceneMenuModel({ mark = null, scene = null, ended = false, count = 0, long = false, busy = '', note = '', away = false } = {}) {
    const number = String((scene && scene.id) || (mark && mark.scene) || '').replace(/^s/, '');
    const title = (scene && scene.title) || (mark && mark.title) || '';
    // A scene being played whose chat is not the one in front (D203: SillyTavern's home screen after a reload, another
    // chat opened meanwhile): the one thing to do with it from here is go to it.
    if (away) {
        return {
            number, label: `Chapter ${number}`, line: `Chapter ${number}${title ? `: ${title}` : ''}`, where: 'Being played. Its chat is not the one in front.',
            nudge: '', note: '', busy: false, ended: false, long: false, away: true,
            items: [{ id: 'goto', label: `Go to chapter ${number}`, icon: 'fa-solid fa-arrow-right-to-bracket', title: 'Opens its chat', off: false, lit: true }],
        };
    }
    const place = mark && mark.place && mark.place.label ? mark.place.label : (scene && scene.place ? scene.place.label : '');
    const date = ended ? (mark && mark.endDate ? mark.endDate : '') : (mark && mark.startDate ? mark.startDate : (scene && scene.startDate ? scene.startDate : ''));
    const length = !ended && count > 0 ? `${count} ${count === 1 ? 'message' : 'messages'}` : '';
    const lit = !!long && !busy && !ended;
    const off = !!busy;
    return {
        number,
        label: `Chapter ${number}`,
        line: busy || `Chapter ${number}${title ? `: ${title}` : ''}${ended ? ' (ended)' : ''}`,
        where: busy ? '' : [ended ? '' : place, date, length].filter(Boolean).join(' · '),
        nudge: lit ? 'A good place to go on in a fresh chat.' : '',
        note: clean(note, 400),
        busy: off,
        ended: !!ended,
        long: lit,
        away: false,
        items: [
            { id: 'continue', label: 'Continue fresh', icon: 'fa-solid fa-forward-step', title: ended ? 'Start the next chapter straight on from this one: the same place, the same people, no time passed' : 'End this chapter and go straight on in a fresh chat: the same place, the same people, no time passed', off, lit },
            ended
                ? { id: 'reopen', label: `Reopen chapter ${number}`, icon: 'fa-solid fa-rotate-left', title: 'Play on; ending it again replaces its record and the memory', off, lit: false }
                : { id: 'end', label: `End chapter ${number}`, icon: 'fa-solid fa-flag-checkered', title: 'Write the record of this chapter and remember it', off, lit: false },
        ],
    };
}

/** A gap as the Start sheet chose it: an id from GAPS, with the player's own words for `when`. */
export function gapOf(id, text = '') {
    const g = GAPS.find(x => x.id === id) || GAPS[0];
    const words = g.id === 'when' ? cleanWhen(text) : g.words;
    return { id: g.id === 'when' && !words ? 'now' : g.id, words };
}

/** Whether the world moves before the scene (anything but Right after). */
export function gapMoves(gap) {
    return !!(gap && gap.id !== 'now' && gap.words);
}

// ─── The store ──────────────────────────────────────────────────────────

export function emptyWorldEntry() {
    return { card: '', name: '', campaign: '', memory: null, scenes: [], seq: 0, style: { bans: [] }, continuity: emptyContinuity(), plot: '' };
}

function cleanSeed(raw) {
    const s = isObj(raw) ? raw : {};
    return {
        kind: SEED_KINDS.includes(s.kind) ? s.kind : 'anywhere',
        id: clean(s.id, 120),
        label: clean(s.label, 80),
        text: clean(s.text, MAX_SEED),
    };
}

function cleanPlace(raw) {
    const p = isObj(raw) ? raw : { label: raw };
    return { id: clean(p.id, 120), label: clean(p.label, 80), region: clean(p.region, 80) };
}

function cleanGap(raw) {
    const g = isObj(raw) ? raw : {};
    return gapOf(g.id, g.words);
}

/**
 * The contradictions a scene's record found (D190), made safe: what the
 * scene says, what was established that it cannot be true beside, and
 * where that was established; each once, six at the most.
 * @returns {Array<{ scene: string, established: string, source: string }>}
 */
export function normalizeConflicts(list) {
    const out = [];
    const seen = new Set();
    for (const c of Array.isArray(list) ? list : []) {
        if (!isObj(c)) continue;
        const scene = clean(c.scene ?? c.says, 260), established = clean(c.established ?? c.against, 260);
        if (!scene || !established) continue;
        const k = `${scene.toLowerCase()}|${established.toLowerCase()}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ scene, established, source: clean(c.source ?? c.where, 80) });
        if (out.length >= MAX_CONFLICTS) break;
    }
    return out;
}

/** What a record's reply says the scene contradicts (the reply's JSON, or null for prose). */
export const readConflicts = (reply) => normalizeConflicts(isObj(reply) ? reply.conflicts : null);

/** The overarching plot a record's reply wrote (D236), cut to the length; '' when it wrote none (the reply's JSON, or null for prose). */
export function readPlot(reply, { maxChars = PLOT_CHARS } = {}) {
    const text = isObj(reply) && typeof reply.plot === 'string' ? clean(reply.plot, 5000) : '';
    return text.length > maxChars ? cutText(text, maxChars) : text;
}

/** Two lists of contradictions as one (a record written in passes finds them a page at a time). */
export const mergeConflicts = (a, b) => normalizeConflicts([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]);

export function normalizeScene(raw, seq = 0) {
    const r = isObj(raw) ? raw : {};
    const id = clean(r.id, 24) || `s${seq}`;
    const conflicts = normalizeConflicts(r.conflicts);
    return {
        id,
        title: clean(r.title, MAX_TITLE),
        seed: cleanSeed(r.seed),
        place: cleanPlace(r.place),
        cast: (Array.isArray(r.cast) ? r.cast : []).map(n => clean(n, 60)).filter(Boolean).slice(0, MAX_CAST),
        gap: cleanGap(r.gap),
        chat: clean(r.chat, 200),
        card: clean(r.card, 200),
        startedAt: Number.isFinite(r.startedAt) ? r.startedAt : 0,
        endedAt: Number.isFinite(r.endedAt) ? r.endedAt : 0,
        startDate: clean(r.startDate, 80),
        endDate: clean(r.endDate, 80),
        status: SCENE_STATUS.includes(r.status) ? r.status : 'open',
        recap: clean(r.recap, 1500),
        reopened: r.reopened === true,
        gone: r.gone === true,
        noRecap: r.noRecap === true,
        ...(clean(r.wrap, MAX_WRAP) ? { wrap: clean(r.wrap, MAX_WRAP) } : {}),    // how the player said it ended, where the chat stops short of it (D219); absent when they said nothing
        ...(clean(r.note, MAX_NOTE) ? { note: clean(r.note, MAX_NOTE) } : {}),    // what the player said happens next when they started it (D218), kept for its record to be told what had happened in between (D222)
        ...(r.ownCard === true ? { ownCard: true } : {}),    // its card was made for it (D209) and goes when it does; absent for a scene on the world's narrator card or on the player's own
        ...(r.log ? { log: clean(r.log, 160) } : {}),    // the file that holds what its End changed in the world (D206); absent for a scene ended before that was kept
        ...(conflicts.length ? { conflicts } : {}),    // what the scene's record found against what was established (D190); absent when it found nothing
        ...(Number.isFinite(r.messages) && r.messages > 0 ? { messages: Math.floor(r.messages) } : {}),    // how many messages its chat held when last seen whole (D237); absent before that
    };
}

export function normalizeMemory(raw) {
    if (!isObj(raw) || !isObj(raw.stores)) return null;
    const stores = {};
    for (const k of HUB_KEYS) if (raw.stores[k] !== undefined && raw.stores[k] !== null) stores[k] = copy(raw.stores[k]);
    const f = isObj(raw.facts) ? raw.facts : {};
    return {
        v: 1,
        takenAt: Number.isFinite(raw.takenAt) ? raw.takenAt : 0,
        scene: clean(raw.scene, 24),
        player: clean(raw.player, 60),
        stores: sealStores(stores),
        facts: { date: clean(f.date, 80), time: clean(f.time, 80), location: clean(f.location, 80), weather: clean(f.weather, 120) },
    };
}

export function normalizeWorldEntry(raw) {
    const r = isObj(raw) ? raw : {};
    const e = emptyWorldEntry();
    e.card = clean(r.card, 200);
    e.name = clean(r.name, 80);            // the story's own name (D216); '' for one named after where it began
    e.campaign = clean(r.campaign, 80);    // the Lore Library campaign this story is part of (D172, D238: kept on each story); '' for none
    e.style = normalizeStyle(r.style);     // the phrases held against the next scenes (D179)
    e.continuity = normalizeContinuity(r.continuity);    // where each person stands now, and the threads left open (D188)
    e.plot = clean(r.plot, MAX_PLOT);      // the overarching plot: the story so far and where it is heading, as the last End left it (D236)
    e.memory = normalizeMemory(r.memory);
    e.seq = isInt(r.seq) && r.seq >= 0 ? r.seq : 0;
    const seen = new Set();
    let n = 0;
    for (const s of Array.isArray(r.scenes) ? r.scenes : []) {
        const sc = normalizeScene(s, ++n);
        if (seen.has(sc.id)) continue;
        seen.add(sc.id);
        e.scenes.push(sc);
    }
    for (const sc of e.scenes) { const m = /^s(\d+)$/.exec(sc.id); if (m && Number(m[1]) > e.seq) e.seq = Number(m[1]); }
    return capScenes(e);
}

/** Lorebook names as kept in a list: strings, trimmed, each once, in the order given (D242). */
export function cleanBookNames(list) {
    const out = [];
    for (const v of Array.isArray(list) ? list : []) { const n = String(v == null ? '' : v).trim().slice(0, 200); if (n && !out.includes(n)) out.push(n); if (out.length >= 500) break; }
    return out;
}

/** extensionSettings.hub made safe: the rules and every world's entry. */
export function normalizeHub(raw) {
    const r = isObj(raw) ? raw : {};
    const out = { v: 1, ...hubConfig({ hub: r }), worlds: {}, maps: {}, news: {}, campaigns: {}, campaignsCarried: r.campaignsCarried === 1 ? 1 : 0 };
    // A world's icon (D239), by the world's id: picked when the world was made.
    // A world's lorebooks (D242): the books every campaign in the world may pick from. Names only; nothing is switched on by being here.
    out.books = {};
    if (isObj(r.books)) for (const [id, v] of Object.entries(r.books)) { const k = clean(id, 60); const list = cleanBookNames(v); if (k && list.length) out.books[k] = list; }
    out.icons = {};
    if (isObj(r.icons)) for (const [id, v] of Object.entries(r.icons)) { const k = clean(id, 60); const i = clean(v, 40); if (k && /^[a-z0-9-]+$/.test(i)) out.icons[k] = i; }
    // The world each campaign sits in (D238), by the campaign's id: a world holds many campaigns, a campaign sits in one world.
    if (isObj(r.campaigns)) for (const [id, c] of Object.entries(r.campaigns)) { const k = clean(id, 80); const w = isObj(c) ? clean(c.world, 60) : ''; if (k && w) out.campaigns[k] = { world: w }; }
    if (isObj(r.worlds)) for (const [id, w] of Object.entries(r.worlds)) { const k = clean(id, 70); if (k) out.worlds[k] = normalizeWorldEntry(w); }    // a story's id is its world's and a number (D216)
    // A world's one map (D217), by the world's id: shared by its stories and by every chat of it.
    if (isObj(r.maps)) for (const [id, b] of Object.entries(r.maps)) { const k = clean(id, 60); if (k && isObj(b)) out.maps[k] = normalizeBook(b); }
    // A world's news between its stories (D235), by the world's id: what each story's scenes sent out for the others.
    if (isObj(r.news)) for (const [id, n] of Object.entries(r.news)) { const k = clean(id, 60); if (k && isObj(n)) out.news[k] = normalizeNews(n); }
    return out;
}

/** The caps (D128): two hundred scenes a world, the recaps of all but the last twenty cut short. Same entry back when nothing changed. */
export function capScenes(entry) {
    let scenes = entry.scenes;
    let changed = false;
    if (scenes.length > MAX_SCENES) { scenes = scenes.slice(scenes.length - MAX_SCENES); changed = true; }
    const cutBefore = scenes.length - RECENT_RECAPS;
    scenes = scenes.map((s, i) => {
        if (i < cutBefore && (s.recap.length > OLD_RECAP_CHARS || s.conflicts)) { changed = true; const { conflicts: _old, ...rest } = s; return { ...rest, recap: s.recap.length > OLD_RECAP_CHARS ? cutText(s.recap, OLD_RECAP_CHARS) : s.recap }; }
        return s;
    });
    return changed ? { ...entry, scenes } : entry;
}

/** Text cut to `max` characters at the last sentence end when one is near enough, else at a word, with an ellipsis. */
export function cutText(text, max) {
    const t = clean(text, 100000);
    if (t.length <= max) return t;
    const head = t.slice(0, max);
    // The last sentence end within the head that a space (or the end of the head) follows.
    let stop = -1;
    for (let i = head.length - 1; i >= 0; i--) {
        if (!/[.!?…"”]/.test(head[i])) continue;
        const after = i + 1 < head.length ? head[i + 1] : t[max];
        if (after === ' ' || after === undefined) { stop = i; break; }
    }
    if (stop >= max * 0.6) return head.slice(0, stop + 1).trim();
    const body = t.slice(0, Math.max(0, max - 1));
    const space = body.lastIndexOf(' ');
    return `${(space > max * 0.5 ? body.slice(0, space) : body).trimEnd()}…`;
}

// ─── The snapshot: taken, sealed, seeded ────────────────────────────────

/**
 * Sealed (D115, §3.2): every reply id stripped, so the loaders of a fresh
 * chat, which wind back whatever is tied to a reply the chat does not
 * hold, keep every line. Live World's log, runs and last run get a null
 * id, its count empties, its visits empty (an entry with no visits stands
 * where it is, its picture kept); Canon's lines and last run get a null id
 * and its count empties; the inventory loses its chat binding (Start
 * rewrites it); Hooks' ids are nulled for tidiness. Each store passes
 * through its own normaliser first. Idempotent.
 */
export function sealStores(stores) {
    const out = {};
    const src = isObj(stores) ? stores : {};
    if (src.dooms_world !== undefined && src.dooms_world !== null) {
        const w = normalizeWorldState(src.dooms_world);
        w.log = w.log.map(e => ({ ...e, msgId: null }));
        w.runs = w.runs.map(r => ({ ...r, msgId: null }));
        if (w.last) w.last = { ...w.last, msgId: null };
        w.lastError = null;
        w.retryNext = false;
        w.counted = [];
        w.sinceLast = 0;
        w.visited = w.visited.map(v => ({ ...v, visits: [] }));
        out.dooms_world = w;
    }
    if (src.dooms_canon !== undefined && src.dooms_canon !== null) {
        const c = normalizeCanon(src.dooms_canon);
        c.entries = c.entries.map(e => ({ ...e, msgId: null }));
        if (c.last) c.last = { ...c.last, msgId: null };
        c.lastError = null;
        c.retryNext = false;
        c.counted = [];
        c.sinceLast = 0;
        out.dooms_canon = c;
    }
    if (src.dooms_hooks !== undefined && src.dooms_hooks !== null) {
        const h = normalizeHooks(src.dooms_hooks);
        h.proposed = h.proposed.map(x => ({ ...x, msgId: null }));
        h.taken = h.taken.map(x => ({ ...x, msgId: null }));
        if (h.last) h.last = { ...h.last, msgId: null };
        out.dooms_hooks = h;
    }
    if (isObj(src.dooms_inventory)) {
        const inv = copy(src.dooms_inventory);
        delete inv.chat;
        out.dooms_inventory = inv;
    }
    if (Array.isArray(src.dooms_quests_done)) out.dooms_quests_done = copy(src.dooms_quests_done);
    // Relationships (docs/relationships-plan.md): where each pair stands, with nothing tied to a message. End scene hands the
    // snapshot the chat's sum folded (features/hub.js); a store that was not folded keeps only what was set, not what the chat said.
    if (isObj(src.dooms_bonds)) out.dooms_bonds = sealBonds(src.dooms_bonds);
    if (isObj(src.dooms_atlas)) out.dooms_atlas = normalizeBook(src.dooms_atlas);    // the map: nothing in it is tied to a reply, so it is made safe and no more
    if (isObj(src.dooms_tracker)) {
        const t = copy(src.dooms_tracker);
        t.syncedExpressionPortraits = {};
        t.syncedExpressionLabels = {};
        if (isObj(t.doomCounterState)) {
            // The counter's total stays; what was pending in the old scene does not (resetCounters' shape).
            t.doomCounterState = { ...t.doomCounterState, pendingTwist: null, pendingTwistIsKnife: false, pendingKnifeCharacter: null, triggered: false, countdownActive: false, lowStreakCount: 0 };
        }
        out.dooms_tracker = t;
    }
    return out;
}

/** The tracker's facts (date, time, location, weather) read from a data object's info box; '' for the unknown. */
export function factsFrom(trackerData) {
    const d = isObj(trackerData) ? trackerData : {};
    const box = parseLoose(d.infoBox);
    const f = sceneFactsFrom(box || d.infoBox || null);
    return { date: clean(f.date, 80), time: clean(f.time, 80), location: clean(f.location, 80), weather: weatherText(box) };
}

/** "🌧 rain over the harbour" from an info box's weather field, in any of its shapes. */
export function weatherText(box) {
    const w = isObj(box) ? box.weather : null;
    if (typeof w === 'string') return clean(w, 120);
    if (!isObj(w)) return '';
    const emoji = clean(w.emoji, 8);
    const text = clean(w.forecast ?? w.text ?? w.value, 100);
    return [emoji, text].filter(Boolean).join(' ');
}

/** The moment a tracker's time had reached: the end of "start → end" (or of { start, end }), else the one time it gives. */
export function timeReached(time) {
    const val = (v) => (isObj(v) ? clean(v.value ?? v.text ?? '', 80) : clean(v, 80));
    if (isObj(time) && ('start' in time || 'end' in time)) return val(time.end) || val(time.start);
    const parts = val(time).split(/\s*(?:→|->)\s*/).map(x => x.trim()).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
}

export const PRESENT_LINE = 320;    // characters of how the tracker had one person, as an opening is told it

/**
 * Who the tracker had in the scene, and how (D211): its Present
 * Characters as [{ name, line }], the line what it kept of each (what
 * they wore, their state, how they stood with the player, what was on
 * their mind), in the tracker's own words and under its own field names.
 * A character the tracker marks as off the scene is not present, as on
 * the panel. Reads the tracker's JSON in either shape and the older text
 * form ("- Name").
 * @param {*} raw  the tracker's characterThoughts
 * @returns {{ name: string, line: string }[]}
 */
export function presentFromTracker(raw) {
    const text = (v) => (isObj(v) ? clean(v.value ?? v.content ?? v.text ?? v.status ?? '', 400) : Array.isArray(v) ? v.map(x => text(x)).filter(Boolean).join(', ') : clean(v, 400));
    const words = (k) => String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().trim();
    let list = readCharacters(raw).list;
    if (!list.length && typeof raw === 'string' && !raw.trim().startsWith('{') && !raw.trim().startsWith('[')) {
        list = raw.split('\n').map(l => l.trim().match(/^-\s+(.+)$/)).filter(m => m && !m[1].includes(':') && !m[1].includes('---')).map(m => ({ name: m[1].trim() }));
    }
    const out = [];
    for (const c of list) {
        if (!isObj(c)) continue;
        const name = clean(c.name, 60);
        if (!name || name.toLowerCase() === 'unavailable' || isOffScene(c.thoughts)) continue;
        if (out.some(x => sameName(x.name, name))) continue;
        const bits = [];
        if (isObj(c.details)) for (const [k, v] of Object.entries(c.details)) { const t = text(v); if (t) bits.push(`${words(k)}: ${t}`); }
        const rel = text(c.relationship);
        if (rel) bits.push(`to the player: ${rel}`);
        const mind = text(c.thoughts);
        if (mind) bits.push(`thinking: ${mind}`);
        const line = bits.join('; ');
        out.push({ name, line: line.length > PRESENT_LINE ? cutText(line, PRESENT_LINE) : line });
    }
    return out.slice(0, MAX_CAST);
}

/**
 * What the tracker said at the last reply of a chat (D210): the date, the
 * time it had reached, the place, the weather and the temperature. Read
 * from the message's own copy of the tracker, which is kept with every
 * reply for the swipe in front, so it is that message's and not the
 * chat's latest. The last few replies are looked through for one that has
 * it; `back` is how many of the chat's messages come after that one (0:
 * it is the last message's own). `present` is who that same copy had in
 * the scene and how (D211), where it says.
 * @returns {{ date: string, time: string, location: string, weather: string, temperature: string, back: number, present?: { name: string, line: string }[] }|null}
 */
export function lastTrackerFacts(chat, { reach = 6 } = {}) {
    const list = (Array.isArray(chat) ? chat : []).filter(m => m && typeof m === 'object' && !m.is_system && typeof m.mes === 'string');
    let replies = 0;
    for (let i = list.length - 1; i >= 0 && replies < reach; i--) {
        const m = list[i];
        if (m.is_user) continue;
        replies++;
        const id = Number.isInteger(m.swipe_id) && m.swipe_id >= 0 ? m.swipe_id : 0;
        const own = isObj(m.extra) && isObj(m.extra.dooms_tracker_swipes) ? m.extra.dooms_tracker_swipes[id] : null;
        const kept = Array.isArray(m.swipe_info) && isObj(m.swipe_info[id]) && isObj(m.swipe_info[id].extra) && isObj(m.swipe_info[id].extra.dooms_tracker_swipes) ? m.swipe_info[id].extra.dooms_tracker_swipes[id] : null;
        const data = isObj(own) && own.infoBox ? own : isObj(kept) && kept.infoBox ? kept : null;
        if (!data) continue;
        const box = parseLoose(data.infoBox);
        const f = sceneFactsFrom(box || data.infoBox);
        const t = isObj(box) ? box.temperature : null;
        const out = {
            date: clean(f.date, 80),
            time: timeReached(isObj(box) && box.time !== undefined ? box.time : f.time),
            location: clean(f.location, 80),
            weather: weatherText(box),
            temperature: isObj(t) ? clean([t.value, t.unit].filter(v => v !== undefined && v !== null && v !== '').join(''), 24) : clean(t, 24),
            back: list.length - 1 - i,
        };
        const present = presentFromTracker(data.characterThoughts);
        if (present.length) out.present = present;
        if (out.date || out.time || out.location || out.weather) return out;
    }
    return null;
}

function parseLoose(v) {
    if (isObj(v)) return v;
    if (typeof v !== 'string') return null;
    const s = v.trim().replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/, '');
    if (!s.startsWith('{')) return null;
    try { const o = JSON.parse(s); return isObj(o) ? o : null; } catch (e) { return null; }
}

/**
 * The snapshot taken at End (D122): the chat's stores sealed, the facts
 * from the committed tracker data (the last generated when none is
 * committed), the scene that wrote it.
 */
export function takeSnapshot(chatMeta, { scene = '', takenAt = 0, player = '' } = {}) {
    const meta = isObj(chatMeta) ? chatMeta : {};
    const stores = {};
    for (const k of HUB_KEYS) if (meta[k] !== undefined && meta[k] !== null) stores[k] = meta[k];
    const tracker = isObj(meta.dooms_tracker) ? meta.dooms_tracker : {};
    // The last generated data is the newest (the committed copy lags a reply behind it, Live World's own order).
    const data = isObj(tracker.lastGeneratedData) && tracker.lastGeneratedData.infoBox ? tracker.lastGeneratedData : tracker.committedTrackerData;
    return { v: 1, takenAt, scene: clean(scene, 24), player: clean(player, 60), stores: sealStores(stores), facts: factsFrom(data) };
}

/** A scene is stale when the world's memory was written after it began: ending it would replace what a newer scene wrote (D123). */
export function isStaleScene(scene, memory) {
    if (!scene || !memory || !Number.isFinite(memory.takenAt) || !memory.takenAt) return false;
    const began = Number.isFinite(scene.startedAt) ? scene.startedAt : 0;
    return began > 0 && began < memory.takenAt;
}

/** The snapshot sealed again (an End stamps the opener too; the seal is cheap and idempotent). */
export function sealSnapshot(memory) {
    return normalizeMemory(memory);
}

function setBoxField(box, key, value, shape) {
    if (!value) return;
    const cur = box[key];
    if (key === 'time') {
        if (isObj(cur)) box.time = { ...cur, start: value, end: value };
        else box.time = shape === 'object' ? { start: value, end: value } : value;
        return;
    }
    if (key === 'weather') {
        const m = /^(\p{Extended_Pictographic}[️‍\p{Extended_Pictographic}]*)\s*(.*)$/u.exec(value);
        const emoji = m ? m[1] : '';
        const text = m ? m[2] : value;
        if (isObj(cur) || shape === 'object') box.weather = { ...(isObj(cur) ? cur : {}), emoji: emoji || (isObj(cur) ? cur.emoji : '') || '', forecast: text || emoji };
        else box.weather = value;
        return;
    }
    if (isObj(cur)) box[key] = { ...cur, value };
    else box[key] = shape === 'object' ? { value } : value;
}

/** The present characters' JSON read into { wasArray, list, outer }; an empty list when unreadable. */
function readCharacters(json) {
    const parsed = typeof json === 'string' ? (() => { try { return JSON.parse(json); } catch (e) { return null; } })() : json;
    if (Array.isArray(parsed)) return { wasArray: true, list: parsed, outer: null };
    if (isObj(parsed) && Array.isArray(parsed.characters)) return { wasArray: false, list: parsed.characters, outer: parsed };
    return { wasArray: false, list: [], outer: null };
}

/**
 * The stores a scene's header carries (D118, §3.4): the snapshot sealed
 * again, the tracker's last generated and committed data both pointed at
 * the scene (the place, the cast with the vitals the snapshot knows, the
 * weather, the date and time when given), the inventory bound to the new
 * chat, the seeding hook moved to taken. Returns the stores and the facts
 * the brief says.
 */
export function seedStores(memory, { chatId = '', place = '', cast = [], player = [], weather = '', when = null, hookId = '', hook = null, now = 0 } = {}) {
    const mem = normalizeMemory(memory) || { stores: {}, facts: { date: '', time: '', location: '', weather: '' }, player: '' };
    const stores = sealStores(mem.stores);
    const players = (Array.isArray(player) ? player : [player]).map(p => clean(p, 60)).filter(Boolean);
    // A hook played from the hub is a quest too, as a hook taken in the Map window is (D102): the quest rides the seeded stores.
    // A round that landed while the Start waited no longer holds the hook: what the seed kept of it is recorded as taken instead.
    let hookQuest = '';
    if (hookId && (stores.dooms_hooks || (hook && typeof hook === 'object'))) {
        const taken = takeHookPure(stores.dooms_hooks || null, hookId, { takenAt: now });
        stores.dooms_hooks = taken.hooks;
        let played = taken.hook;
        if (!played && hook && typeof hook === 'object') { const r = recordTaken(stores.dooms_hooks, { ...hook, id: hookId }, { takenAt: now }); stores.dooms_hooks = r.hooks; played = r.hook; }
        if (played) hookQuest = questFromHook(played);
    }
    // The persona's vitals are the persona's: another persona starts fresh (the block carries no name, so the snapshot does).
    const personaChanged = !!(mem.player && players[0] && !sameName(mem.player, players[0]));
    const isPlayer = (n) => players.some(p => sameName(p, n));
    const names = [];
    for (const n of Array.isArray(cast) ? cast : []) { const c = clean(n, 60); if (c && !isPlayer(c) && !names.some(x => sameName(x, c))) names.push(c); }
    const facts = {
        date: when && clean(when.date, 80) ? clean(when.date, 80) : mem.facts.date,
        time: when && clean(when.time, 80) ? clean(when.time, 80) : mem.facts.time,
        location: clean(place, 80) || mem.facts.location,
        weather: clean(weather, 120) || mem.facts.weather,
    };
    const tracker = isObj(stores.dooms_tracker) ? stores.dooms_tracker : {};
    if (!isObj(tracker.quests)) tracker.quests = { main: 'None', optional: [] };
    if (hookQuest && !tracker.quests.optional.some(q => sameName(q, hookQuest))) tracker.quests = { ...tracker.quests, optional: [...tracker.quests.optional, hookQuest] };
    const questsJson = JSON.stringify(tracker.quests);
    const adjust = (data) => {
        const d = isObj(data) ? { ...data } : { quests: null, infoBox: null, characterThoughts: null, player: null };
        d.quests = questsJson;
        if (personaChanged) d.player = null;
        const box = parseLoose(d.infoBox) || {};
        const shape = isObj(box.date) || isObj(box.location) || isObj(box.time) ? 'object' : (d.infoBox ? 'string' : 'object');
        setBoxField(box, 'date', facts.date, shape);
        setBoxField(box, 'time', facts.time, shape);
        setBoxField(box, 'location', facts.location, shape);
        setBoxField(box, 'weather', facts.weather, shape);
        d.infoBox = Object.keys(box).length ? JSON.stringify(box) : d.infoBox;
        const { wasArray, list, outer } = readCharacters(d.characterThoughts);
        const next = names.map(name => {
            const prev = list.find(c => isObj(c) && typeof c.name === 'string' && sameName(c.name, name));
            const base = prev ? { ...prev, name: prev.name } : { name, emoji: '🙂' };
            return { ...base, thoughts: { content: '' } };
        });
        d.characterThoughts = JSON.stringify(wasArray ? next : { ...(outer || {}), characters: next });
        return d;
    };
    // Both copies from the newest data (the committed copy lags a reply behind in a chat; a scene starts with one truth).
    const generated = adjust(tracker.lastGeneratedData && tracker.lastGeneratedData.infoBox ? tracker.lastGeneratedData : (tracker.committedTrackerData || tracker.lastGeneratedData));
    const committed = { ...generated };
    stores.dooms_tracker = { ...tracker, lastGeneratedData: generated, committedTrackerData: committed, syncedExpressionPortraits: {}, syncedExpressionLabels: {}, timestamp: now || tracker.timestamp || 0 };
    if (isObj(stores.dooms_inventory)) stores.dooms_inventory = { ...stores.dooms_inventory, chat: clean(chatId, 200) || null };
    return { stores, facts, cast: names, hookQuest, tracker: { quests: questsJson, infoBox: generated.infoBox || null, characterThoughts: generated.characterThoughts || null, player: generated.player || null } };
}

// ─── The people's own notes (D177) ──────────────────────────────────────

export const LORE_PER_PERSON = 2600;     // characters of one person's entry an opening is written with
export const LORE_CAST_TOTAL = 10000;    // of all the people's together
export const LORE_STANDING = 6000;       // of the entries that are always on
export const LORE_BOOKS = 12;            // lorebooks read for one scene at the most

const loreName = (t) => clean(t, 200).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/**
 * The names a lorebook key stands for (D229). A key is a word or phrase,
 * or, written between slashes, a pattern SillyTavern matches as a regular
 * expression ("/\\bCash\\b/", used where case-insensitive matching would
 * catch "cash"). A pattern is read as the names it plainly spells: word
 * boundaries, anchors, plain groups and escapes let go, alternatives
 * split ("/\\b(Nina|Nina Cho)\\b/i" is Nina and Nina Cho). One that
 * spells no plain name (character classes, repeats, wildcards) stands
 * for none, so it is not mistaken for one.
 * @returns {string[]}
 */
export function keyNames(key) {
    const k = clean(key, 200);
    const m = /^\/(.+)\/([a-z]*)$/s.exec(k);
    if (!m) return k ? [clean(k, 80)] : [];
    let body = m[1].replace(/\\[bB]/g, '').replace(/^\^|\$$/g, '').replace(/\(\?:/g, '(').replace(/\\([.\-'’ ])/g, '$1');
    if (/[\[\]{}*+?\\.]/.test(body)) return [];
    // One level of grouping: "a(b|c)" is ab and ac; "(a|b)" is a and b.
    const out = [];
    const g = /^([^()|]*)\(([^()]*)\)([^()|]*)$/.exec(body);
    const alts = g ? g[2].split('|').map(x => `${g[1]}${x}${g[3]}`) : (/[()]/.test(body) ? null : body.split('|'));
    if (!alts) return [];
    for (const a of alts) { const t = clean(a, 80); if (t && /\p{L}/u.test(t) && !out.includes(t)) out.push(t); }
    return out;
}

/** A lorebook's entries as a plain list, the switched-off and the empty left out: { book, title, keys, content, constant, order }. Keys are the names they stand for (D229). */
export function loreEntries(book, data) {
    const src = isObj(data) && isObj(data.entries) ? Object.values(data.entries) : Array.isArray(data) ? data : [];
    return src.filter(x => isObj(x) && x.disable !== true && typeof x.content === 'string' && x.content.trim())
        .map(x => ({ book: clean(book, 200), title: clean(x.comment, 200), keys: [...new Set((Array.isArray(x.key) ? x.key : []).flatMap(keyNames))], content: String(x.content).trim(), constant: x.constant === true, order: Number.isFinite(x.order) ? x.order : 100 }));
}

/**
 * The entry that is each person's own, for the people of a scene (D177):
 * the one whose title begins with their name ("Kiyoha — who she is"),
 * else one with their name among its keys, else one whose title names
 * them; by the whole name first, then by its first word. One entry a
 * person, cut to a length, the whole within a total. An entry that is
 * always on is not taken here (the standing notes carry it) but counts
 * as found; two people who share one entry get it once.
 * @returns {{ found: Array<{ name: string, title: string, book: string, text: string }>, missing: string[] }}
 */
export function castLore(entries, names, { perPerson = LORE_PER_PERSON, total = LORE_CAST_TOTAL } = {}) {
    const list = Array.isArray(entries) ? entries : [];
    const found = [];
    const missing = [];
    const used = new Set();
    let left = total;
    for (const raw of Array.isArray(names) ? names : []) {
        const name = clean(raw, 60);
        const whole = loreName(name);
        if (!whole) continue;
        const first = whole.split(' ')[0];
        const tries = first !== whole && first.length >= 3 ? [[whole, 0], [first, 3]] : [[whole, 0]];
        let best = null;
        for (const x of list) {
            const title = loreName(x.title);
            const keys = x.keys.map(loreName);
            let rank = 99;
            for (const [n, worse] of tries) {
                if (title === n || title.startsWith(`${n} `)) rank = Math.min(rank, 1 + worse);
                else if (keys.includes(n)) rank = Math.min(rank, 2 + worse);
                else if (` ${title} `.includes(` ${n} `)) rank = Math.min(rank, 3 + worse);
            }
            if (rank === 99) continue;
            if (!best || rank < best.rank || (rank === best.rank && x.content.length > best.x.content.length)) best = { rank, x };
        }
        if (!best) { missing.push(name); continue; }
        if (best.x.constant || used.has(best.x)) continue;    // carried by the standing notes, or given already under another name
        if (left < 200) continue;
        used.add(best.x);
        const text = cutText(best.x.content, Math.min(perPerson, left));
        left -= text.length;
        found.push({ name, title: best.x.title, book: best.x.book, text });
    }
    return { found, missing };
}

/** The entries that are always on, the weightiest first (by their order), as one text within a length: a campaign's standing notes (its canon, its ledger, its style law). */
export function standingLore(entries, { max = LORE_STANDING } = {}) {
    const on = (Array.isArray(entries) ? entries : []).filter(x => x && x.constant).slice().sort((a, b) => b.order - a.order);
    const parts = [];
    let left = max;
    for (const x of on) {
        if (left < 200) break;
        const text = cutText(`${x.title ? `${x.title}: ` : ''}${x.content}`, left);
        parts.push(text);
        left -= text.length + 2;
    }
    return parts.join('\n\n');
}

// ─── Who the lorebooks hold that the story has not met (D223) ───────────
//
// A player's words for the next scene may ask for someone out of the
// lorebooks ("each opening should lead to one of the unexplored girls in
// the lore books"). The openings' request sees no lorebook but what it is
// given (D177), and it was given the entries of the scene's own people:
// nobody the story had not met. Where the words name the lorebooks, it is
// also given entries the story has not touched, people first.

export const LORE_FRESH_EACH = 900;      // characters of one entry the story has not touched, as an opening is given it
export const LORE_FRESH_TOTAL = 10000;   // of all the ones given to one request
export const LORE_FRESH_POOL = 60;       // of them kept in turn for one Start (Ask again draws the next ones)

/** Words a name may begin with that are not the name: two entries that share one are not the same person's. */
const NOT_A_NAME = new Set(['the', 'old', 'young', 'little', 'big', 'doc', 'doctor', 'lord', 'lady', 'miss', 'mister', 'madam', 'madame', 'sir', 'dame', 'captain', 'father', 'mother', 'sister', 'brother', 'uncle', 'aunt', 'king', 'queen', 'prince', 'princess', 'master', 'mistress', 'saint']);

/** Whether a player's words for the next scene name the lorebooks ("lore books", "lorebook", "lore-books"). Read with no request. */
export function asksForLore(text) {
    return /\blore[\s-]?books?\b/i.test(String(text || ''));
}

/** The name an entry goes by: its title before what is said of it ("Kiyoha — who she is", "Rogue (fixer)", "Character: Mira"), else its first key. */
export function loreEntryName(entry) {
    const title = clean(entry && entry.title, 200);
    let head = title.split(/\s+[—–-]\s+|[([|/]/)[0].trim();
    if (head.includes(':')) {
        const parts = head.split(':').map(x => x.trim()).filter(Boolean);
        head = parts.length > 1 && /^(?:character|char|npc|person|people|girl|woman|man|oc|profile|bio|lore|entry|cast)s?$/i.test(parts[0]) ? parts[1] : (parts[0] || '');
    }
    const key = entry && Array.isArray(entry.keys) && entry.keys.length ? entry.keys[0] : '';
    return clean(head || key, 60);
}

/**
 * The entries of the lorebooks that the story has not touched, the likeliest
 * people first: for the openings, where the player's words ask for someone
 * new. An entry is in the story already when one of the story's people is
 * its person (matched as a scene's people are matched to their entries),
 * or when the story's own text (its records, its ledger, where its people
 * stand, its open threads) names it or one of its keys. Entries that are
 * always on are the standing notes, given already, and are left out.
 * Among the rest, an entry with a card in the Workshop or that reads as a
 * person (she, he, hair, age) comes before one that does not, and the
 * kind the words ask for ("girls") before the other; ties in an order
 * drawn afresh each time.
 * @param {Array} entries          loreEntries() of every book read
 * @param {{ people?: string[], text?: string, workshop?: string[], words?: string, rand?: () => number, pool?: number, perEntry?: number }} o
 * @returns {Array<{ name: string, title: string, book: string, text: string, person: boolean }>}
 */
export function untouchedLore(entries, { people = [], text = '', workshop = [], words = '', rand = Math.random, pool = LORE_FRESH_POOL, perEntry = LORE_FRESH_EACH } = {}) {
    // The story's people by their whole name, by the name before what is said of them ("Doc Imura, the back-alley
    // ripperdoc"), and by a first name where it is a name (four letters or more, and not a word names begin with:
    // "The Canals" is not the entry of "The Baron", nor "Old Tom" of "Old Marit").
    const known = [];
    const firsts = [];
    for (const raw of Array.isArray(people) ? people : []) {
        const whole = loreName(raw);
        if (!whole) continue;
        const head = loreName(String(raw).split(/[,(]/)[0]) || whole;
        for (const n of [whole, head]) if (!known.includes(n)) known.push(n);
        const first = head.split(' ')[0];
        if (first !== head && first.length >= 4 && !NOT_A_NAME.has(first) && !firsts.includes(first)) firsts.push(first);
    }
    const story = String(text || '');
    const cards = (Array.isArray(workshop) ? workshop : []).map(loreName).filter(Boolean);
    const said = String(words || '');
    const wantShe = /\b(?:girls?|wom[ae]n|females?|lad(?:y|ies))\b/i.test(said);
    const wantHe = /\b(?:boys?|m[ae]n|males?|guys?)\b/i.test(said);
    const out = [];
    const seen = new Set();
    for (const x of Array.isArray(entries) ? entries : []) {
        if (!isObj(x) || x.constant || typeof x.content !== 'string' || !x.content.trim()) continue;
        const name = loreEntryName(x);
        const key = loreName(name);
        if (key.length < 2 || seen.has(key)) continue;
        const title = loreName(x.title);
        const keys = (Array.isArray(x.keys) ? x.keys : []).map(loreName).filter(Boolean);
        const ofPerson = known.some(n => key === n || title === n || title.startsWith(`${n} `) || keys.includes(n) || ` ${title} `.includes(` ${n} `))
            || firsts.some(f => key === f || key.split(' ')[0] === f || keys.includes(f));
        const named = [name, ...(Array.isArray(x.keys) ? x.keys : [])].some(k => clean(k, 80).length >= 4 && namedIn(story, k));
        seen.add(key);
        if (ofPerson || named) continue;
        const body = x.content;
        const she = (body.match(/\b(?:she|her|hers|herself)\b/gi) || []).length;
        const he = (body.match(/\b(?:he|him|his|himself)\b/gi) || []).length;
        const traits = /\b(?:age|aged|years?\s+old|hair|eyes|personality|appearance|occupation|height|born|wears?|voice)\b/i.test(body);
        const card = cards.some(c => c === key || c.startsWith(`${key} `) || key.startsWith(`${c} `));
        let score = (card ? 4 : 0) + Math.min(2, she + he) + (traits ? 1 : 0);
        if (wantShe && !wantHe && she > he) score += 2;
        if (wantHe && !wantShe && he > she) score += 2;
        out.push({ name, title: clean(x.title, 200), book: clean(x.book, 200), text: cutText(body, perEntry), score, tie: Number(rand()) || 0 });
    }
    out.sort((a, b) => b.score - a.score || a.tie - b.tie);
    return out.slice(0, Math.max(1, pool | 0)).map(({ tie, score, ...rest }) => ({ ...rest, person: score >= 2 }));
}

/** How many of them one request is given: about twice the openings asked for, so that each opening can have its own and there is a choice. */
export const freshCount = (openers) => Math.min(14, Math.max(6, 2 * openersCount(openers) + 2));

/** The ones given to a request: `count` of the pool from `from` on (round again past its end), within a total length. */
export function loreSample(pool, { from = 0, count = 8, total = LORE_FRESH_TOTAL } = {}) {
    const list = Array.isArray(pool) ? pool.filter(x => isObj(x) && x.name && x.text) : [];
    const out = [];
    let left = total;
    for (let k = 0; k < Math.min(list.length, Math.max(1, count | 0)); k++) {
        if (left < 200) break;
        const x = list[(Math.max(0, from | 0) + k) % list.length];
        const text = x.text.length > left ? cutText(x.text, left) : x.text;
        left -= text.length;
        out.push({ name: x.name, text });
    }
    return out;
}

// ─── The brief ──────────────────────────────────────────────────────────

const noStop = (s) => String(s || '').replace(/[.;,\s]+$/, '');

/**
 * A name as the story already spells it. A name typed in on the Start
 * sheet ("siffa") that differs from a known one ("Siffa") only in its
 * capitals or spaces takes the known spelling, so the brief, the tracker
 * and the Workshop all speak of one person (a second spelling became a
 * second character with a colour of its own: Dazia, 24 Dec 2026). A name
 * already spelt as a known one, or like none of them, stays as it is.
 * Among several known spellings the first with a capital in it wins.
 * @param {string} name
 * @param {string[]} spellings  the names the world and the Workshop know, the surest first
 */
export function properName(name, spellings = []) {
    const typed = clean(name, 60);
    if (!typed) return '';
    const key = typed.toLowerCase();
    const same = (Array.isArray(spellings) ? spellings : []).map(n => clean(n, 60)).filter(n => n && n.toLowerCase() === key);
    if (!same.length || same.includes(typed)) return typed;
    return same.find(n => n !== key) || same[0];
}

/** One line for a person in the brief: the Workshop's description cut short, else the pack's line, else the tier word. */
export function personLine(name, { description = '', line = '', tier = '' } = {}) {
    const text = clean(description, MAX_LINE) || clean(line, MAX_LINE) || (tier === 'known' ? 'someone the player knows' : tier === 'heard' ? 'someone the player has heard of' : '');
    return text ? `${clean(name, 60)}: ${text}` : clean(name, 60);
}

/**
 * The brief (D120): the chat's scenario override. At most MAX_BRIEF
 * characters, the older parts cut first: before that, then since last
 * time, then the open threads, then last time, then where the people
 * stand, then the people's lines, then the seed.
 */
export function buildBrief({ world = '', sceneNo = 0, place = '', region = '', date = '', time = '', weather = '', gapWords = '', cast = [], seed = '', since = [], lastRecap = '', beforeRecap = '', player = '', note = '', style = null, stand = [], threads = [] , premise = '', plot = '' } = {}) {
    const head = `[SCENE BRIEF: ${clean(world, 80) || 'the world'}${sceneNo ? `, scene ${sceneNo}` : ''}.`;
    const whereParts = [];
    if (place) whereParts.push(`Where: ${clean(place, 80)}${region && !sameName(region, place) ? ` (${clean(region, 80)})` : ''}.`);
    const when = [date, time].map(s => clean(s, 80)).filter(Boolean).join(', ');
    if (when || gapWords) whereParts.push(`When: ${[when, gapWords ? `${clean(gapWords, 80)} since the last scene` : ''].filter(Boolean).join('; ')}.`);
    if (weather) whereParts.push(`Weather: ${clean(weather, 120)}.`);
    const parts = {
        // What the story is about, from its narrator card (D228): given only for a scene on a card of its own, which does not carry it.
        premise: premise ? `This story: ${cutText(clean(premise, 4000), BRIEF_PREMISE)}` : '',
        // The overarching plot as the last End left it (D236): the long arc, which the last two recaps alone do not carry.
        plot: plot ? `The story so far: ${cutText(clean(plot, MAX_PLOT), BRIEF_PLOT)}` : '',
        where: whereParts.join(' '),
        who: cast.length ? `Who is here: ${cast.slice(0, MAX_CAST).map(c => noStop(typeof c === 'string' ? clean(c, 260) : personLine(c.name, c))).join('; ')}.` : '',
        // Where the people here stand as the last scene with each of them left it, and what the story has left open (D188).
        stand: stand.length ? `Where they stand now: ${stand.slice(0, MAX_CAST).map(p => `${clean(p.name, 60)}: ${noStop(clean(p.now, CONT.personChars))}`).join('; ')}.` : '',
        threads: threads.length ? `Still open: ${threads.map(t => noStop(clean(t, CONT.threadChars))).filter(Boolean).slice(0, CONT.briefThreads).join('; ')}.` : '',
        seed: seed ? `What brought us here: ${clean(seed, MAX_SEED)}` : '',
        since: since.length ? `Since last time: ${since.map(s => noStop(clean(s, 200))).filter(Boolean).slice(0, 12).join('; ')}.` : '',    // a line holds a piece of news from another story with its date (D235)
        last: lastRecap ? `Last time: ${clean(lastRecap, 1500)}` : '',
        before: beforeRecap ? `Before that: ${clean(beforeRecap, 1500)}` : '',
        note: note ? `${clean(player, 60) || 'The player'} wants: ${cutText(clean(note, MAX_NOTE), BRIEF_NOTE)}` : '',
    };
    const end = (s) => (s && !/[.!?…"”\]]$/.test(s) ? `${s}.` : s);
    const law = styleLawText(style, { max: 500 });    // the style law (D179): short, and never cut to make room
    const assemble = () => [head, end(parts.premise), end(parts.plot), parts.where, parts.who, parts.stand, end(parts.seed), parts.since, end(parts.last), end(parts.before), parts.threads, end(parts.note), law].filter(Boolean).join('\n') + ']';
    const order = ['before', 'since', 'threads', 'plot', 'last', 'premise', 'stand', 'who', 'seed', 'note'];
    let text = assemble();
    for (const key of order) {
        if (text.length <= MAX_BRIEF) break;
        const over = text.length - MAX_BRIEF;
        if (!parts[key]) continue;
        if (parts[key].length - over < 40) parts[key] = '';
        else parts[key] = cutText(parts[key], parts[key].length - over - 1);
        text = assemble();
    }
    if (text.length > MAX_BRIEF) text = `${text.slice(0, MAX_BRIEF - 2).trimEnd()}…]`;
    return text;
}

// ─── The openers (D119, §5.1) ───────────────────────────────────────────

/**
 * The request: the public world, the spot, the people, the seed, the gap,
 * the ledger's block, the last recaps, the open quests, the player's line,
 * the narrator's template; and the exact JSON asked for.
 * @returns {{ system: string, user: string }}
 */
export function buildOpenersPrompt({ world = {}, place = '', region = '', weather = '', date = '', time = '', gapWords = '', cast = [], seed = '', canonBlock = '', recaps = [], quests = { main: 'None', optional: [] }, player = '', note = '', count = OPENERS, lore = [], standing = '', style = null, stand = [], threads = [], tail = '', then = null, now = null, thenPeople = [], voices = [], wrap = '', fresh = [], length = 'narrator', premise = '', news = [], plot = '' } = {}) {
    const name = clean(world.name, 80) || 'the world';
    // The overarching plot as the last End left it (D236): where the story stands as a whole and where it is heading.
    const arc = clean(plot, MAX_PLOT);
    // What the world's other stories did that this one would have heard of by now (D235): each a line, with its date.
    const heard = (Array.isArray(news) ? news : []).map(x => clean(x, 220)).filter(Boolean).slice(0, 12);
    // How long each opener is (D224): a size the player chose, said outright; else as it was (as the narrator writes).
    const size = (OPENER_LENGTHS.find(x => x.id === openerLength(length)) || OPENER_LENGTHS[0]).words;
    // What the player says happens next (D218) is the main word on the scene: it outranks the place, the people and the time
    // given beside it. How they said the scene before ended (D219) is where this one opens from.
    const wish = clean(note, MAX_NOTE);
    const ended = clean(wrap, MAX_WRAP);
    // Example lines of how the people of the scene speak, from their cards in the Workshop (D212). Kept as written: line
    // breaks are part of an example.
    const speak = (Array.isArray(voices) ? voices : []).filter(x => isObj(x) && clean(x.name, 60) && String(x.text || '').trim()).slice(0, MAX_CAST).map(x => `[${clean(x.name, 60)}]\n${String(x.text).trim().slice(0, 1600)}`);
    // How the tracker had the people of this scene when the scene before stopped (D211): what they wore, their state, what was on their mind.
    const asTracked = (Array.isArray(thenPeople) ? thenPeople : []).filter(x => isObj(x) && clean(x.name, 60) && clean(x.line, PRESENT_LINE + 20)).slice(0, MAX_CAST).map(x => `- ${clean(x.name, 60)}: ${clean(x.line, PRESENT_LINE + 20)}`);
    // When the scene before stopped, by its tracker at its last message (D210): the date, the time it had reached, the
    // place, the weather. The opening is written for that moment or counted on from it; before this the request was told
    // the weather only where the place's name matched, and the time as a span.
    const t = isObj(then) ? { date: clean(then.date, 80), time: clean(then.time, 80), location: clean(then.location, 80), weather: clean(then.weather, 120), temperature: clean(then.temperature, 24), back: Number(then.back) > 0 ? Math.floor(Number(then.back)) : 0 } : null;
    const known = !!(t && (t.date || t.time || t.weather));
    const opensAt = isObj(now) && (clean(now.date, 80) || clean(now.time, 80)) ? [clean(now.date, 80), clean(now.time, 80)].filter(Boolean).join(', ') : '';
    // The last lines of the scene before, as they were played (D205): what the scene carries on from, or how things were left.
    const lastLines = String(tail || '').trim();
    const rightAfter = !gapWords;
    // Where the people here stand now and what the story has left open (D188): the last scenes' own word on it.
    const standNow = (Array.isArray(stand) ? stand : []).filter(p => p && p.name && p.now).slice(0, MAX_CAST).map(p => `- ${clean(p.name, 60)}: ${clean(p.now, CONT.personChars)}`);
    const open = (Array.isArray(threads) ? threads : []).map(t => clean(t, CONT.threadChars)).filter(Boolean).slice(0, CONT.briefThreads + 2);
    const who = clean(player, 60) || 'the player';
    const n = openersCount(count);    // as many as the player chose (D221)
    // Entries of the lorebooks the story has not touched (D223), where the player's words ask for someone out of them.
    const unmet = (Array.isArray(fresh) ? fresh : []).filter(l => isObj(l) && l.name && l.text).map(l => ({ name: clean(l.name, 60), text: clean(l.text, LORE_FRESH_EACH + 20) }));
    // The people's own notes and the story's standing notes, from the lorebooks (D177): a background request sees no lorebook unless it is put in.
    const notes = (Array.isArray(lore) ? lore : []).filter(l => l && l.name && l.text).map(l => ({ name: clean(l.name, 60), text: clean(l.text, LORE_PER_PERSON) }));
    const standingText = clean(standing, LORE_STANDING + 400);
    const law = styleLawText(style, { max: 500 });
    const system = `You are the narrator of ${name}. A new scene is about to open and you write its first message: how the scene opens, before ${who} has done anything. You answer with one JSON object and nothing else, in exactly this shape:
{"when": {"date": "<the story's date when the scene opens>", "time": "<the time of day>"}, ${wish ? '"where": "<the place the scene opens in, a few words>", ' : ''}"openers": [{"title": "<four words at most>", "text": "<the opening narration>", "who": ["<names of the people present>"]}]}
Write ${n} opener${n > 1 ? 's' : ''} that differ in what happens, not in wording. ${known
        ? (!gapWords
            ? (t.back
                ? `You are told the date, the time of day and the weather as the tracker of the scene before last had them, a few messages before it stopped. This scene opens right after its last lines: the time of day and the weather are as those lines leave them, and as the tracker had them where the lines do not say; "when" is the date and the time of day it has come to, and every opener is written for that hour and that weather. `
                : `You are told when the scene before stopped, by its tracker: its date, the time of day it had reached and the weather. This scene opens at that same moment: "when" is that date and that time of day, and every opener is written for that time of day and that weather (the light, the sky, what people are doing at that hour); none of them opens at another hour or under another sky. `)
            : `You are told when the scene before stopped, by its tracker: its date, the time of day it had reached and the weather. ${opensAt ? '"when" is the date and time given for this scene' : `"when" is counted on from that by ${clean(gapWords, 80)}`}, and every opener is written for the time of day it comes to; the weather follows from what it was, changed only as that much time would change it. `)
        : ''}${lastLines
        ? (rightAfter
            ? `The last lines of the scene before are given as they were played, and this scene opens right after them: it carries straight on from that very moment. No time is skipped, nobody has moved unless those lines moved them, and nothing in them is told again or changed. Each opener is the next thing that happens there, and it stops with the next move still ${who}'s. `
            : `The last lines of the scene before are given as they were played, so that you know how things were left. This scene opens ${clean(gapWords, 80)} after them: do not carry that conversation on. Each opener is a new moment that follows from how things were left: the place as ${who} finds it now, who is there, the first thing that happens, and it stops with the first move still ${who}'s. `)
        : `Each opener: the place as ${who} finds it, who is there, the first thing that happens, and it stops with the first move still ${who}'s; `}${lastLines
        ? `Write as the narrator wrote in those lines: the same person and tense, speech set out the same way (its marks and any colour tags), ${size ? `and each opener ${size} long, whatever the length of the narrator's messages there` : 'about as long as one of the narrator\'s own messages there'}; no headings, no dice, no tracker or status block, nothing resolved or decided. Make nothing up that those lines, the record or the notes do not give you: where you do not know, stay with what is there. `
        : `${size || 'a paragraph or two'}, plain prose, no markup, no headings, no dice, nothing resolved or decided. `}Never speak or act for ${who}. Nobody ${who} has not met is named as a friend. ${heard.length ? `News of the world is given: things that happened elsewhere since the last scene, which ${who} took no part in and did not see. They are true, and they are known the way news is known: the world this scene opens in has them in it, and where one of them changes how a person or a place here stands, it holds over what is said of them elsewhere here. An opener may show one being talked about, or what it has changed, where that would come up by itself; none has to, and ${who} is never made to have been there. ` : ''}${wish ? `What ${who} says happens next is given in their own words, and it comes first: open the scene the way it asks. Where it names the place, says who is there, or says how much time has passed, follow it over the place, the people and the time given elsewhere here; what it leaves unsaid is as given. "where" is the place the scene opens in by that. ` : ''}${ended ? `Where it is given how the scene before ended in ${who}'s own words, that happened, after its last lines: this scene opens from that end, not from the lines, and nothing in it is undone. ` : ''}${unmet.length ? `Entries of the lorebooks that are not in the story yet are given, because ${who}'s words ask for someone or something out of them: bring them in as those words ask${n > 1 ? ', a different one in each opener' : ''}, each written as their entry says and met here for the first time (${who} does not know them). Whoever of them is in an opener is named in its "who", by the name in brackets. ` : ''}${notes.length ? 'Where a person\'s own notes are given they are who that person is: write each of them as their notes say, in their own manner and their own way of speaking, so that no two of them sound alike. ' : ''}${standNow.length ? 'Where it is said how a person stands now, that is how the story left them: they pick up from there, and it holds over older notes where the two differ. ' : ''}${speak.length ? 'Where example lines are given for a person, they show that person\'s voice (their words, their rhythm, their manner): write what they say in it. The lines are examples and were never said in this story: do not repeat or quote them. ' : ''}${asTracked.length ? `Where it is said how the tracker had a person when the scene before stopped, they are still so as this scene opens: dressed as they were, in the state they were in${gapWords ? ', unless the time that has passed would have changed it' : ''}. What was on a person's mind is theirs: it shapes what they do and is not said aloud. ` : ''}${standingText ? 'The story\'s standing notes hold over anything else you are given. ' : ''}${law ? `${law} ` : ''}${world.template ? `The narrator's own rules: ${clean(world.template, 1200)}` : ''}`.trim();
    const people = cast.length ? cast.map(c => (typeof c === 'string' ? clean(c, 260) : personLine(c.name, c))).join('\n- ') : 'no one in particular';
    const q = [quests && quests.main && quests.main !== 'None' ? `Main: ${clean(quests.main, 200)}` : '', ...((quests && Array.isArray(quests.optional)) ? quests.optional.map(x => clean(x, 200)).filter(Boolean).slice(0, 6) : [])].filter(Boolean);
    const user = `World: ${name}${world.blurb ? `. ${clean(world.blurb, 600)}` : ''}${premiseLine(premise)}
Where the scene opens: ${clean(place, 80) || 'anywhere that fits'}${region && !sameName(region, place) ? ` (${clean(region, 80)})` : ''}${!known && weather ? `. Weather: ${clean(weather, 120)}` : ''}
${known
        ? `When the scene before stopped, by its tracker${t.back ? ` (${t.back} ${t.back === 1 ? 'message' : 'messages'} before its last, the latest it has)` : ' at its last message'}: ${[t.date, t.time].filter(Boolean).join(', ') || 'the date and time unknown'}${t.location ? `, at ${t.location}` : ''}.${t.weather || t.temperature ? ` Weather then: ${[t.weather, t.temperature].filter(Boolean).join(', ')}.` : ''}
${!gapWords ? (t.back ? 'This scene opens right after the last lines: the time of day and the weather are as those lines leave them, and as the tracker had them where the lines do not say.' : `This scene opens right after: the same date, the same time of day${t.weather ? ' and the same weather' : ''}.`) : opensAt ? `This scene opens ${clean(gapWords, 80)} after that: it is now ${opensAt}.` : `This scene opens ${clean(gapWords, 80)} after that.`}`
        : `The story's date at the last scene: ${[date, time].map(s => clean(s, 80)).filter(Boolean).join(', ') || 'unknown'}${gapWords ? `; this scene opens ${clean(gapWords, 80)}` : '; this scene opens right after'}.`}
People here:
- ${people}
${asTracked.length ? `How the tracker had them when the scene before stopped:\n${asTracked.join('\n')}\n` : ''}${notes.length ? `Their own notes:\n${notes.map(l => `[${l.name}] ${l.text}`).join('\n')}\n` : ''}${speak.length ? `How they speak (example lines, not to be repeated):\n${speak.join('\n')}\n` : ''}${standNow.length ? `Where they stand now:\n${standNow.join('\n')}\n` : ''}${standingText ? `The story's standing notes:\n${standingText}\n` : ''}What brought us here: ${clean(seed, MAX_SEED) || 'nothing in particular; the world as it is'}
${arc ? `The story so far (its plot, and where it is heading; a scene may move it on, none has to):\n${arc}\n` : ''}${canonBlock ? `What the story has established:\n${clean(canonBlock, 1200)}\n` : ''}${heard.length ? `News of the world since the last scene (it happened elsewhere; ${who} was not there):\n${heard.map(x => `- ${x}`).join('\n')}\n` : ''}${recaps.length ? `Last time:\n${recaps.map(r => clean(r, 700)).filter(Boolean).slice(0, 2).map((r, i) => `${i ? 'Before that' : 'Last scene'}: ${r}`).join('\n')}\n` : ''}${q.length ? `Open quests: ${q.join('; ')}\n` : ''}${open.length ? `Left open by the story so far (a scene may pick one up; none has to be):\n${open.map(t => `- ${t}`).join('\n')}\n` : ''}${wish ? `What ${who} says happens next (their own words; they come first):\n${wish}\n` : ''}${unmet.length ? `From the lorebooks, not in the story yet (${who} has not met them):\n${unmet.map(l => `[${l.name}] ${l.text}`).join('\n')}\n` : ''}${lastLines ? `The last lines of the scene before, as they were played (${rightAfter ? 'this scene carries straight on from the last of them' : `this scene opens ${clean(gapWords, 80)} after them`}):\n${lastLines}\n` : ''}${ended ? `How the scene before ended, in ${who}'s own words (it happened after ${lastLines ? 'those lines' : 'what its record tells'}):\n${ended}\n` : ''}The player: ${who} (never written for).

Answer with the JSON object only.`;
    return { system, user };
}

/** The first object in the reply that carries openers (fenced, bare or whole); null when none. */
export function parseOpenersReply(text) {
    const objects = jsonObjectsIn(text);
    const whole = objects.find(o => isObj(o) && Array.isArray(o.openers));
    if (whole) return whole;
    // A reply that ran out before its end closes no outer object (D221: more openers asked for is a longer answer). The
    // openers that came whole are kept, with the date and the place where they were written before the cut.
    const raw = String(text || '');
    const parts = objects.filter(o => isObj(o) && typeof o.text === 'string' && o.text.trim());
    if (parts.length && /"openers"\s*:/.test(raw)) {
        const when = objects.find(o => isObj(o) && typeof o.date === 'string' && typeof o.time === 'string' && !('text' in o));
        const m = /"where"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(raw);
        let where = '';
        try { where = m ? String(JSON.parse(m[1])) : ''; } catch (e) { where = ''; }
        return { ...(when ? { when } : {}), ...(where ? { where } : {}), openers: parts, partial: true };
    }
    return objects.find(o => isObj(o) && (o.title || o.text)) || null;
}

/**
 * The reply checked: one to `max` openers with a title and a text within
 * length, `who` cut to the cast and the known, `when` taken whole or not
 * at all. A reply with nothing usable fails. `partial` where the reply was
 * cut short and only the openers that came whole are in it.
 * @returns {{ ok: boolean, errors: string[], clean: { when: {date:string,time:string}|null, openers: {title:string,text:string,who:string[]}[] }|null }}
 */
export function validateOpeners(reply, { cast = [], known = [], max = OPENERS } = {}) {
    const errors = [];
    if (!isObj(reply)) return { ok: false, errors: ['The reply is not a JSON object.'], clean: null };
    const list = Array.isArray(reply.openers) ? reply.openers : ((reply.title || reply.text) ? [reply] : []);
    if (!list.length) return { ok: false, errors: ['The reply carries no openers.'], clean: null };
    const names = [...cast, ...known].map(n => clean(n, 60)).filter(Boolean);
    const openers = [];
    const seen = new Set();
    for (const o of list) {
        if (!isObj(o)) { errors.push('An opener is not an object.'); continue; }
        const textRaw = typeof o.text === 'string' ? o.text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
        if (!textRaw) { errors.push('An opener has no text.'); continue; }
        const text = textRaw.length > MAX_OPENER_TEXT ? cutText(textRaw, MAX_OPENER_TEXT) : textRaw;
        if (/<\/?(details|summary|script|style)\b/i.test(text)) { errors.push('An opener carries markup.'); continue; }
        let title = clean(o.title, MAX_OPENER_TITLE);
        if (!title) title = cutText(text.split(/(?<=[.!?])\s/)[0], MAX_OPENER_TITLE).replace(/[.…]+$/, '');
        const key = text.toLowerCase().slice(0, 200);
        if (seen.has(key)) { errors.push('An opener repeats another.'); continue; }
        seen.add(key);
        const who = [];
        for (const w of Array.isArray(o.who) ? o.who : []) { if (typeof w !== 'string') continue; const hit = names.find(n => sameName(n, w)); if (hit && !who.includes(hit)) who.push(hit); }
        openers.push({ title, text, who });
        if (openers.length >= openersCount(max)) break;
    }
    if (!openers.length) return { ok: false, errors: errors.length ? errors : ['No usable opener.'], clean: null };
    let when = null;
    if (isObj(reply.when)) { const d = clean(reply.when.date, 80); const t = clean(reply.when.time, 80); if (d && t) when = { date: d, time: t }; }
    // The place the scene opens in by the player's own words (D218), where the request asked for it.
    const where = clean(reply.where, 80);
    return { ok: true, errors, clean: { when, openers, ...(where ? { where } : {}), ...(reply.partial === true ? { partial: true } : {}) } };
}

/**
 * The first message (D119): the chosen opener in front with the others as
 * its swipes, the seeded tracker data on every swipe so the Tracker Data
 * view, the scene headers and history persistence see the state on it,
 * and the hub's own mark on the message.
 */
export function openerMessage({ name = 'Narrator', openers = [], chosen = 0, sendDate = '', tracker = null, title = '' } = {}) {
    const list = openers.filter(o => isObj(o) && o.text);
    if (!list.length) return null;
    const i = Math.min(list.length - 1, Math.max(0, chosen | 0));
    const ordered = [list[i], ...list.filter((_, k) => k !== i)];
    const swipes = ordered.map(o => o.text);
    const swipeData = {};
    if (isObj(tracker)) for (let k = 0; k < swipes.length; k++) swipeData[k] = copy(tracker);
    const extraFor = () => ({ ...(isObj(tracker) ? { dooms_tracker_swipes: copy(swipeData) } : {}), [HUB_META_KEY]: { opener: true, title: clean(title || ordered[0].title, MAX_TITLE) } });
    return {
        name: clean(name, 100) || 'Narrator',
        is_user: false,
        is_system: false,
        send_date: sendDate,
        mes: swipes[0],
        swipe_id: 0,
        swipes,
        swipe_info: swipes.map(() => ({ send_date: sendDate, gen_started: sendDate, gen_finished: sendDate, extra: extraFor() })),
        extra: extraFor(),
    };
}

/** A scene's title: the opener's, else the seed's label, else the place's. */
export function sceneTitle({ opener = null, seed = null, place = '' } = {}) {
    return clean(opener && opener.title, MAX_TITLE) || clean(seed && (seed.label || seed.text), MAX_TITLE) || clean(place, MAX_TITLE) || 'A chapter';
}

// ─── The file (D118) ────────────────────────────────────────────────────

/** The hub's mark on a scene chat: what the strip, the Scenes panel and a rebuild from the card's chats read. */
export function hubMark({ world = '', scene = '', title = '', seed = null, place = null, cast = [], gap = null, startedAt = 0, startDate = '', file = '', brief = '' } = {}) {
    return { v: 1, world: clean(world, 70), scene: clean(scene, 24), file: clean(file, 200), title: clean(title, MAX_TITLE), seed: cleanSeed(seed), place: cleanPlace(place), cast: cast.map(n => clean(n, 60)).filter(Boolean).slice(0, MAX_CAST), gap: cleanGap(gap), startedAt: Number.isFinite(startedAt) ? startedAt : 0, startDate: clean(startDate, 80), brief: String(brief || '').slice(0, MAX_BRIEF + 200), endedAt: 0, endDate: '', end: null };
}

/** Whether a mark belongs to this chat file: a branch or a checkpoint of a scene carries the scene's mark under another name and is not the scene (D113). */
export function markIsOfFile(mark, file) {
    if (!mark) return false;
    if (!mark.file) return true;    // a mark from before the file was recorded: trusted
    const a = String(mark.file).replace(/\.jsonl$/i, '').toLowerCase();
    const b = String(file || '').replace(/\.jsonl$/i, '').toLowerCase();
    return !b || a === b;
}

/** The mark read back from a chat's metadata; null when the chat is not a scene. */
export function readMark(chatMeta) {
    const m = isObj(chatMeta) ? chatMeta[HUB_META_KEY] : null;
    if (!isObj(m) || !clean(m.world, 70) || !clean(m.scene, 24)) return null;
    const end = isObj(m.end) ? { canonAt: clean(m.end.canonAt, 60) } : null;
    return { ...hubMark(m), endedAt: Number.isFinite(m.endedAt) ? m.endedAt : 0, endDate: clean(m.endDate, 80), end };
}

/** The mark after End (the date it ended) or after Reopen (the end cleared). */
export function markEnded(mark, { endedAt = 0, endDate = '', end = undefined } = {}) {
    return { ...mark, endedAt: Number.isFinite(endedAt) ? endedAt : 0, endDate: clean(endDate, 80), end: end === undefined ? (mark && mark.end ? mark.end : null) : end };
}

/**
 * The file's first line: the chat's metadata, SillyTavern's own two unused
 * names beside it. The stores, the mark, the brief as the scenario, the
 * world's book as the chat lorebook when there is one, an integrity id.
 */
export function sceneHeader({ stores = {}, mark = null, scenario = '', worldInfo = '', integrity = '', persona = '', note = '' } = {}) {
    const meta = {};
    for (const k of HUB_KEYS) if (stores[k] !== undefined && stores[k] !== null) meta[k] = copy(stores[k]);
    if (mark) meta[HUB_META_KEY] = copy(mark);
    if (scenario) meta.scenario = String(scenario);
    if (worldInfo) meta.world_info = clean(worldInfo, 200);
    if (integrity) meta.integrity = clean(integrity, 80);
    if (persona) meta.persona = clean(persona, 200);    // SillyTavern's own per-chat persona lock: the scene opens under the persona it was started with
    if (note && String(note).trim()) meta.note_prompt = String(note).trim();    // SillyTavern's own Author's Note for the chat: the saved notes marked Always (src/utils/authorNotes.js)
    meta.tainted = true;    // SillyTavern's own "this chat has been played" flag: without it message 0 is a pristine greeting (overswipe loops, a card save replaces it)
    return { chat_metadata: meta, user_name: 'unused', character_name: 'unused' };
}

/** A chat file's name: "Scene <n> - <title>", safe for a file, free among `existing` (names with or without .jsonl). */
export function sceneFileName(n, title, existing = []) {
    const safeTitle = clean(title, MAX_TITLE).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/[.\s]+$/g, '').replace(/\s+/g, ' ').trim() || 'A scene';
    const base = `Scene ${Math.max(1, n | 0)} - ${safeTitle}`.slice(0, 100).trim();
    const taken = new Set((Array.isArray(existing) ? existing : []).map(x => String(x || '').replace(/\.jsonl$/i, '').toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; i < 1000; i++) { const name = `${base} (${i})`; if (!taken.has(name.toLowerCase())) return name; }
    return `${base} (${Date.now()})`;
}

// ─── A scene's length, and going straight on (D181) ─────────────────────

/** How long a scene has run: its messages, the player's and the narrator's, system ones aside. */
export function sceneLength(chat) {
    let n = 0;
    for (const m of Array.isArray(chat) ? chat : []) if (m && typeof m === 'object' && !m.is_system && typeof m.mes === 'string') n++;
    return n;
}

/** A scene has run long enough that a fresh chat is worth it: at the mark or past it; never with the mark at 0. */
export function sceneIsLong(count, nudgeAt) {
    return Number.isFinite(nudgeAt) && nudgeAt > 0 && Number.isFinite(count) && count >= nudgeAt;
}

/**
 * What the next scene is told when it goes straight on from this one
 * (D181), as its "what brought us here": that no time has passed and
 * nobody has moved, and the words the last scene stopped on (the end of
 * the narrator's last message, from the start of a sentence where one is
 * near), so the opening picks the moment up instead of starting a new one.
 */
export function continuationSeed(chat) {
    const list = Array.isArray(chat) ? chat : [];
    let last = '';
    for (let i = list.length - 1; i >= 0 && !last; i--) {
        const m = list[i];
        if (!m || typeof m !== 'object' || m.is_user || m.is_system || typeof m.mes !== 'string') continue;
        last = clean(m.mes.replace(/<think>[\s\S]*?<\/think>/gi, ' ').replace(/<trackers?>[\s\S]*?<\/trackers?>/gi, ' ').replace(/```[\s\S]*?```/g, ' ').replace(/\[(ITEM|CHECK|SAVE)[^\]]*\]/g, ' ').replace(/[*_]+/g, ''), 4000);
    }
    const lead = 'The story goes straight on from the moment the last scene stopped: no time has passed and nobody has moved. Open on that moment; do not repeat it and do not skip ahead.';
    if (!last) return lead;
    const room = MAX_SEED - lead.length - 24;
    let tail = last.length > room ? last.slice(last.length - room) : last;
    if (tail.length < last.length) { const cut = tail.search(/[.!?…"”]\s+\S/); tail = cut >= 0 && cut < tail.length * 0.6 ? tail.slice(cut + 1).trim() : `…${tail.replace(/^\S*\s/, '')}`; }
    return `${lead} It stopped on: ${tail}`;
}

/** A backup's name (D175): the chat's own with what it is said after it, safe for a file, free among `existing` (names with or without .jsonl). */
export function backupFileName(chat, existing = []) {
    const own = String(chat ?? '').replace(/\.jsonl$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Chat';
    const base = `${own.slice(0, 120).trim()} - before scenes`;
    const taken = new Set((Array.isArray(existing) ? existing : []).map(x => String(x || '').replace(/\.jsonl$/i, '').toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; i < 1000; i++) { const name = `${base} (${i})`; if (!taken.has(name.toLowerCase())) return name; }
    return `${base} (${Date.now()})`;
}

// ─── The recap (D122, §5.2) ─────────────────────────────────────────────

/** The scene's text for a recap or a Canon run over the scene: the newest kept within the budget. */
export function sceneTranscript(chat, { budget = RECAP_BUDGET, persona = 'Player', truncation = 1200 } = {}) {
    const list = Array.isArray(chat) ? chat : [];
    const out = [];
    let used = 0;
    for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (!m || typeof m !== 'object' || m.is_system || typeof m.mes !== 'string') continue;
        let text = m.mes.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<trackers?>[\s\S]*?<\/trackers?>/gi, '').replace(/```[\s\S]*?```/g, '').replace(/\[(ITEM|CHECK|SAVE)[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        if (text.length > truncation) text = `${text.slice(0, truncation - 1).trimEnd()}…`;
        const line = `${m.is_user ? (m.name || persona) : (m.name || 'Narrator')}: ${text}`;
        if (used + line.length > budget && out.length) break;
        out.unshift(line);
        used += line.length + 1;
    }
    return out.join('\n');
}

/** A message's text as a request reads it: the model's thinking, the tracker's blocks, code and the dice's marks taken out, on one line. */
const messageText = (mes) => String(mes ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<trackers?>[\s\S]*?<\/trackers?>/gi, '').replace(/```[\s\S]*?```/g, '').replace(/\[(ITEM|CHECK|SAVE)[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();

/** How much of the scene before the request for a scene's openings is shown (D205). */
export const TAIL = Object.freeze({
    now: 15,        // messages, when the scene opens right after
    later: 8,       // messages, when time has passed: enough to know how things were left
    each: 1000,     // an earlier message is cut here, from its end
    last: 2400,     // the last two keep this much, from their end: how a scene ended is at the end of its last messages
    budget: 16000,  // all of it together; the oldest lines go first
});

/**
 * The last lines of a scene as they were played (D205), for the request
 * that writes how the next one opens. The record of a scene is a few
 * lines: it says what happened, not the moment it stopped on, and an
 * opening written from it alone makes that moment up. A long message is
 * cut, the last two from their start (they keep their end).
 * @returns {{ text: string, messages: number }}
 */
export function sceneTail(chat, { count = TAIL.now, persona = 'Player', each = TAIL.each, last = TAIL.last, budget = TAIL.budget } = {}) {
    const list = [];
    for (const m of Array.isArray(chat) ? chat : []) {
        if (!m || typeof m !== 'object' || m.is_system || typeof m.mes !== 'string') continue;
        const text = messageText(m.mes);
        if (text) list.push({ who: m.is_user ? (m.name || persona) : (m.name || 'Narrator'), text });
    }
    const tail = list.slice(-Math.max(1, count | 0));
    const lines = tail.map((m, i) => {
        let text = m.text;
        if (tail.length - 1 - i < 2) { if (text.length > last) text = `…${text.slice(text.length - last + 1).trimStart()}`; }
        else if (text.length > each) text = `${text.slice(0, each - 1).trimEnd()}…`;
        return `${m.who}: ${text}`;
    });
    let used = lines.reduce((n, l) => n + l.length + 1, 0);
    while (lines.length > 2 && used > budget) { used -= lines[0].length + 1; lines.shift(); }
    return { text: lines.join('\n'), messages: lines.length };
}

/** A chat's messages as a record reads them: one line each, the tracker's blocks and the dice's marks taken out, a long one cut. */
function transcriptLines(chat, { persona = 'Player', truncation = 1200 } = {}) {
    const list = Array.isArray(chat) ? chat : [];
    const lines = [];
    for (const m of list) {
        if (!m || typeof m !== 'object' || m.is_system || typeof m.mes !== 'string') continue;
        let text = messageText(m.mes);
        if (!text) continue;
        if (text.length > truncation) text = `${text.slice(0, truncation - 1).trimEnd()}…`;
        lines.push({ user: !!m.is_user, text: `${m.is_user ? (m.name || persona) : (m.name || 'Narrator')}: ${text}` });
    }
    return lines;
}

/** Lines dealt into pages of at most `budget` characters, cut between messages; with `turns`, never between the player's message and the reply to it. */
function pagesOfLines(lines, { budget, turns = false }) {
    const pages = [];
    let page = [];
    let used = 0;
    for (const line of lines) {
        if (used + line.text.length > budget && page.length) {
            // The player's message goes over with the reply to it: a page does not end on a question whose answer the next one opens with.
            const carried = turns && !line.user && page.length > 1 && page[page.length - 1].user ? page.pop() : null;
            pages.push(page);
            page = carried ? [carried] : [];
            used = carried ? carried.text.length + 1 : 0;
        }
        page.push(line);
        used += line.text.length + 1;
    }
    if (page.length) pages.push(page);
    return pages;
}

/**
 * A scene's messages as pages for its record (§5.2), oldest first: a
 * scene longer than one page is read in passes, each carrying the record
 * so far. At most `maxPages`; the oldest beyond them are not read.
 */
export function sceneTranscriptPages(chat, { budget = RECAP_BUDGET, persona = 'Player', truncation = 1200, maxPages = 4 } = {}) {
    const pages = pagesOfLines(transcriptLines(chat, { persona, truncation }), { budget }).map(page => page.map(l => l.text).join('\n'));
    if (pages.length > maxPages) return pages.slice(pages.length - maxPages);    // the oldest beyond the passes are not read
    return pages;
}

export const LEAD_CHARS = 2400;    // how much of the page before is handed to a pass to read on from (D199)
export const LEAD_LINES = 6;

/**
 * The same pages as parts that can be read across their seams (D199).
 * A page is cut where the budget runs out, which may be the middle of a
 * conversation: the pass that reads the next page is told the record so
 * far, and with only that would open on a line whose "she" and "it" it
 * has not seen. So each part after the first carries its `lead`: the
 * last few lines of the page before it (at most LEAD_LINES of them and
 * LEAD_CHARS characters, always at least one), to read on from and not
 * to record again. And a cut never falls between the player's message
 * and the reply to it.
 * @returns {{ text: string, lead: string }[]}
 */
export function sceneTranscriptParts(chat, { budget = RECAP_BUDGET, persona = 'Player', truncation = 1200, maxPages = 4, leadChars = LEAD_CHARS, leadLines = LEAD_LINES } = {}) {
    const pages = pagesOfLines(transcriptLines(chat, { persona, truncation }), { budget, turns: true });
    const parts = pages.map((page, i) => {
        const lead = [];
        let used = 0;
        const before = i > 0 ? pages[i - 1] : [];
        for (let k = before.length - 1; k >= 0 && lead.length < leadLines; k--) {
            if (lead.length && used + before[k].text.length > leadChars) break;
            lead.unshift(before[k].text);
            used += before[k].text.length + 1;
        }
        return { text: page.map(l => l.text).join('\n'), lead: lead.join('\n') };
    });
    return parts.length > maxPages ? parts.slice(parts.length - maxPages) : parts;
}

/**
 * The request that writes a scene's record (D122, §5.2). With
 * `continuity` (a draft from continuity.js) the same request also says
 * where each person of the scene stands when it ends and which threads
 * it settled and opened (D188): no request of its own. Without it, the
 * record alone, as before. With `check` (what was established before the
 * scene: the ledger's block, the people's own lorebook entries, the
 * story's standing notes) it also says what the scene contradicts
 * (D190), again in the same request. With `world` (the world's stories
 * share their events, D235) it also lists what the scene did that the
 * wider world would hear of: `world.soFar` is what the earlier parts of
 * a long scene listed. With `plot` it also writes the story's overarching
 * plot (D236): the plot so far and where it is heading, carried forward
 * from `plot.before` (as the last End left it) or, for a story that has
 * none yet, from `plot.earlier` (the records of the scenes before, newest
 * first). Asked with the scene's last part only.
 * @param {{ canon?: string, lore?: Array<{ name: string, text: string }>, standing?: string }|null} o.check
 * @param {{ soFar?: Array<{ text: string }> }|null} o.world
 * @param {{ before?: string, earlier?: string[] }|null} o.plot
 */
export function buildRecapPrompt({ transcript = '', brief = '', player = '', maxChars = RECAP_CHARS, soFar = '', last = true, continuity = null, check = null, lead = '', ledger = null, wrap = '', before = '', world = null, plot = null } = {}) {
    const who = clean(player, 60) || 'the player';
    // The overarching plot (D236), asked for with the scene's last part: the story as a whole, carried forward from where the
    // last End left it, or (a story that has none yet) made from the records of the scenes before.
    const arc = last && isObj(plot) ? { before: clean(plot.before, MAX_PLOT), earlier: plot.before ? [] : (Array.isArray(plot.earlier) ? plot.earlier : []).map(r => clean(r, 700)).filter(Boolean).slice(0, 6) } : null;
    // What the scene did that the world's other stories would hear of (D235), asked for in the same answer where the
    // world's stories share their events. A record written in passes is told what the earlier parts listed.
    const news = isObj(world) ? worldAsk({ player, soFar: soFar ? world.soFar : [] }) : null;
    // What the player said happens next when they started the scene (D218), given with its first part (D222): what it says
    // had happened since the scene before did happen, off the page, and belongs in the record.
    const between = !soFar ? clean(before, MAX_NOTE) : '';
    // How the player says the scene ended (D219): given with its last part. It happened, though the chat stops short of it.
    const ending = last ? clean(wrap, MAX_WRAP) : '';
    // The ledger's facts asked for in the same answer (D208): a long chat is read once, each request giving the record of its
    // part and what the part established. The ask is Canon's own (canonAsk), so the two requests cannot say different things.
    const led = isObj(ledger) ? canonAsk({ entries: ledger.entries, player: ledger.players && ledger.players.length ? ledger.players : player, names: ledger.names, adds: ledger.adds || LEDGER_ADDS, drops: ledger.drops || LEDGER_DROPS }) : null;
    const blocks = continuity ? draftBlocks(continuity, { soFar: !!soFar }) : { people: '', threads: '' };
    const told = isObj(check) ? { canon: clean(check.canon, 2400), lore: (Array.isArray(check.lore) ? check.lore : []).filter(l => l && l.name && l.text).map(l => ({ name: clean(l.name, 60), text: clean(l.text, LORE_PER_PERSON) })), standing: clean(check.standing, LORE_STANDING + 400) } : null;
    const shape = `{"recap": "<what happened in this scene>"${arc ? ', "plot": "<the story\'s plot so far, and where it is heading>"' : ''}${continuity ? ', "people": [{"name": "<someone in the scene>", "now": "<where they stand as the scene ends>"}], "threads": {"closed": [<numbers of the open threads this scene settled>], "opened": ["<a thread this scene leaves open>"]}' : ''}${told ? ', "conflicts": [{"scene": "<what the scene says or shows>", "established": "<what was established that it contradicts>", "source": "<where that was established>"}]' : ''}${news ? `, ${news.shape}` : ''}${led ? `, "ledger": ${led.shape}` : ''}}`;
    const against = told
        ? ` "conflicts": only where the scene plainly contradicts something established before it${told.canon ? ', in what the story has established' : ''}${told.lore.length ? ', in a person\'s own notes' : ''}${told.standing ? ', in the story\'s standing notes' : ''}${blocks.people ? ', or in where a person stood before the scene' : ''}: two things that cannot both be true. A change the scene itself brings about is not a contradiction (someone wounded who is healed in it, a debt that is paid in it, a place left). Something the notes do not speak of is not one either. "source" names where it was established (the ledger, a person's notes by their name, the standing notes, where a person stood). At most ${MAX_CONFLICTS}; an empty list when there are none, which is the usual case.`
        : '';
    const more = continuity
        ? ` "people": one entry for each person who took part in the scene or was changed by it, never ${who}; "now" is at most 280 characters, present tense: where they are, what state they are in, how they stand with ${who} and with the others, what they want, owe or have promised next. Where it is given how a person stood before, carry forward what still holds and change what the scene changed; say how things stand, not what kind of person they are. "threads.closed": the numbers of the open threads listed that this scene settled for good (done, answered, paid, given up); a thread that only moved forward stays open. "threads.opened": what the scene leaves unsettled and the story should come back to (a promise not yet kept, a question not answered, a danger not dealt with, a debt, a task taken on): at most 140 characters each, at most 6, none that is listed already. An empty list where there is nothing to say.`
        : '';
    const alsoLedger = led
        ? ` "ledger": apart from the record, you keep the canon of the story: the facts it has established, as a ledger of one-line entries. From the ledger so far and this part of the scene alone (not the record so far, whose facts are in the ledger already): ${led.rules}. An empty "add" where this part established nothing new. The record comes first: write "recap"${continuity ? ', "people" and "threads"' : ''} in full before "ledger".`
        : '';
    const overarching = arc
        ? ` Rules for "plot": the overarching plot of the whole story, not of this scene alone; at most ${PLOT_CHARS} characters; ${who} by name; no markup. First the plot so far: what the story is about, its main conflict, what ${who} is after and what stands in the way, and the turns that brought it to where it is now${arc.before ? '. You are given the plot as it stood before this scene: keep what still holds, fold this scene in where it moved the story, and drop what no longer matters; do not retell the scene' : arc.earlier.length ? ', from the records of the scenes before and this one' : ', from this scene'}. Then where it is heading: the goals being pursued, the dangers gathering, the promises and questions still open, what is at stake. Only directions the story has already set up: invent no twist, no new character and no outcome, and never say what ${who} will do.`
        : '';
    const system = `You write the record of a scene that has just ended, for the narrator of the next one. You answer with one JSON object and nothing else: ${shape}. Rules for "recap": at most ${maxChars} characters; past tense; ${who} by name; what was said, learned, promised, lost and gained; nothing that did not happen; no advice, no questions, no markup.${overarching}${more}${against}${news ? news.rules : ''}${alsoLedger}${soFar ? ' The record so far covers the earlier part of the scene: carry what still matters forward and add what this part adds.' : ''}${!last ? ' This is not the end of the scene yet: the record will be continued.' : ''}`;
    const established = told ? `${told.canon ? `What the story has established (the ledger):\n${told.canon}\n\n` : ''}${told.lore.length ? `The people's own notes:\n${told.lore.map(l => `[${l.name}] ${l.text}`).join('\n')}\n\n` : ''}${told.standing ? `The story's standing notes:\n${told.standing}\n\n` : ''}` : '';
    const user = `${brief ? `The scene's brief:\n${clean(brief, MAX_BRIEF)}\n\n` : ''}${established}${blocks.people ? `${blocks.people}\n\n` : ''}${blocks.threads ? `${blocks.threads}\n\n` : ''}${led ? `The ledger so far:\n${led.ledger || '(empty)'}\n${led.known.length ? `Names the story knows: ${led.known.join(', ')}\n` : ''}\n` : ''}${arc && arc.before ? `The overarching plot as it stood before this scene:\n${arc.before}\n\n` : ''}${arc && arc.earlier.length ? `The records of the scenes before this one, newest first:\n${arc.earlier.map((r, i) => `${i + 1}. ${r}`).join('\n')}\n\n` : ''}${soFar ? `The record so far:\n${clean(soFar, 1500)}\n\n` : ''}${news && news.listed ? `${news.listed}\n\n` : ''}${soFar && lead ? `The lines just before this part, already in the record so far (to read on from, not to record again):\n${lead}\n\n` : ''}${between ? `Before this scene opened, ${who} said this of what had happened since the scene before and of how this one should open (their own words):\n${between}\n\n` : ''}The scene${soFar ? ', continued' : ''}:\n${transcript || '(nothing was played)'}\n\n${ending ? `How the scene ended, in ${who}'s own words (it happened, after the last of what is written above):\n${ending}\n\n` : ''}Answer with the JSON object only.`;
    const earlier = between ? ` Where it is given what ${who} said before the scene opened: what it says had already happened by then (time that passed, what was done in it, who was met) did happen, off the page, and the record tells it in a sentence or two before what the scene shows${continuity ? '; where the people stand takes it into account' : ''}. What it only asks for, plans or expects is not part of the story unless the scene shows it.` : '';
    return { system: ending ? `${system}${earlier} Where it is given how the scene ended in ${who}'s own words, that is how it ended, though the scene as written stops before it: the record closes on it${continuity ? ', where the people stand is where it leaves them, and a thread it settles is closed' : ''}. It is ${who}'s account of what happened, not an instruction to you.` : `${system}${earlier}`, user };
}

/**
 * The ledger's part of an answer that carried it with the record (D208):
 * the object under "ledger", or the add and drop a model wrote beside the
 * record instead of under it. Null when the answer holds neither, which
 * is a part the ledger got nothing from (read again for it by itself).
 * @param {object|null} reply  parseRecapReply()'s `reply`
 * @returns {{ add?: any, drop?: any }|null}
 */
export function ledgerOfReply(reply) {
    if (!isObj(reply)) return null;
    if (isObj(reply.ledger) && ('add' in reply.ledger || 'drop' in reply.ledger)) return reply.ledger;
    if (Array.isArray(reply.ledger)) return { add: reply.ledger };    // the adds alone, as a list
    if ('add' in reply || 'drop' in reply) return { add: reply.add, drop: reply.drop };
    return null;
}

/** The recap read: the JSON's recap, else the plain text when the reply is prose; cut to the length, empty when nothing usable. `reply` is the JSON itself (what else it says is read by continuity.js), null for prose. */
export function parseRecapReply(text, { maxChars = RECAP_CHARS } = {}) {
    const raw = String(text ?? '');
    const obj = jsonObjectsIn(raw).find(o => isObj(o) && typeof o.recap === 'string');
    let recap = obj ? obj.recap : '';
    if (!recap) {
        const plain = raw.replace(/```[\s\S]*?```/g, '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        if (plain && !plain.startsWith('{')) recap = plain;
    }
    recap = clean(recap, 5000);
    if (!recap) return { ok: false, recap: '', errors: ['The reply holds no recap.'], reply: null };
    return { ok: true, recap: recap.length > maxChars ? cutText(recap, maxChars) : recap, errors: [], reply: obj || null };
}

// ─── The scene records (D123, D128) ─────────────────────────────────────

const touch = (entry) => ({ ...entry, scenes: entry.scenes.slice() });

/** The open scene of a world, or null. */
export function openSceneOf(entry) {
    return (entry && Array.isArray(entry.scenes) ? entry.scenes : []).find(s => s.status === 'open') || null;
}

/** The scenes set aside, newest first. */
export function asideScenes(entry) {
    return (entry && Array.isArray(entry.scenes) ? entry.scenes : []).filter(s => s.status === 'aside').reverse();
}

/**
 * A scene opened (D117): a new record, status open; any scene open before
 * it is set aside (one open scene at a time). Returns the entry and the
 * scene.
 */
export function openScene(entry, { title = '', seed = null, place = null, cast = [], gap = null, chat = '', card = '', ownCard = false, startedAt = 0, startDate = '', note = '' } = {}) {
    const next = touch(normalizeWorldEntry(entry));
    next.scenes = next.scenes.map(s => (s.status === 'open' ? { ...s, status: 'aside' } : s));
    next.seq += 1;
    const scene = normalizeScene({ id: `s${next.seq}`, title, seed, place, cast, gap, chat, card, ownCard: ownCard === true, startedAt, startDate, status: 'open', note }, next.seq);
    next.scenes.push(scene);
    return { entry: capScenes(next), scene };
}

function withScene(entry, id, fn) {
    const next = touch(normalizeWorldEntry(entry));
    const i = next.scenes.findIndex(s => s.id === id);
    if (i < 0) return { entry: next, scene: null };
    const scene = fn({ ...next.scenes[i] }, next);
    next.scenes[i] = scene;
    return { entry: next, scene };
}

export function setSceneAside(entry, id) {
    return withScene(entry, id, s => (s.status === 'open' ? { ...s, status: 'aside' } : s));
}

/** Resume sets the scene open and any other open scene aside. */
export function resumeScene(entry, id) {
    return withScene(entry, id, (s, next) => {
        if (s.gone) return s;
        next.scenes = next.scenes.map(x => (x.status === 'open' && x.id !== id ? { ...x, status: 'aside' } : x));
        return { ...s, status: 'open' };
    });
}

/** End (D122): status ended, the recap, the dates. */
export function endSceneRecord(entry, id, { endedAt = 0, endDate = '', recap = '', noRecap = false, conflicts = [], wrap = '' } = {}) {
    const found = normalizeConflicts(conflicts);
    const ending = clean(wrap, MAX_WRAP);
    const r = withScene(entry, id, s => { const { conflicts: _old, wrap: _was, ...rest } = s; return { ...rest, ...(ending ? { wrap: ending } : {}), status: 'ended', endedAt: Number.isFinite(endedAt) ? endedAt : 0, endDate: clean(endDate, 80), recap: clean(recap, 1500), noRecap: noRecap === true || !clean(recap, 1500), ...(found.length ? { conflicts: found } : {}) }; });
    return { ...r, entry: capScenes(r.entry) };
}

/**
 * A chat already played, taken as where a world's scenes begin (D131,
 * D172): kept as "scene 0", ended, first in the list, with the record of
 * what happened in it. Taken again (the chat went on, or another chat is
 * taken), the record is replaced; the scenes played since stay.
 */
export function adoptScene(entry, { title = ADOPTED_TITLE, chat = '', card = '', recap = '', place = null, startDate = '', endDate = '', endedAt = 0 } = {}) {
    const next = touch(normalizeWorldEntry(entry));
    const text = clean(recap, 1500);
    const scene = normalizeScene({ id: ADOPTED_ID, title: title || ADOPTED_TITLE, seed: { kind: 'anywhere' }, place, cast: [], gap: null, chat, card, startedAt: 0, endedAt: Number.isFinite(endedAt) ? endedAt : 0, startDate, endDate, status: 'ended', recap: text, noRecap: !text }, 0);
    next.scenes = [scene, ...next.scenes.filter(s => s.id !== ADOPTED_ID)];
    return { entry: capScenes(next), scene };
}

/** Reopen: an ended scene back to open (others aside), marked reopened. */
export function reopenScene(entry, id) {
    return withScene(entry, id, (s, next) => {
        if (s.status !== 'ended' || s.gone) return s;
        next.scenes = next.scenes.map(x => (x.status === 'open' ? { ...x, status: 'aside' } : x));
        return { ...s, status: 'open', reopened: true, endedAt: 0, endDate: '' };
    });
}

/** The scene whose chat file this is (names with or without .jsonl), or null. */
export function sceneByChat(entry, file) {
    const key = String(file || '').replace(/\.jsonl$/i, '').toLowerCase();
    if (!key) return null;
    return (entry && Array.isArray(entry.scenes) ? entry.scenes : []).find(s => s.chat.toLowerCase() === key) || null;
}

/** A chat deleted in SillyTavern: its record stays, marked gone; an open one is no longer open. */
export function markChatGone(entry, file) {
    const s = sceneByChat(entry, file);
    if (!s) return { entry: normalizeWorldEntry(entry), scene: null };
    return withScene(entry, s.id, x => ({ ...x, gone: true, status: x.status === 'open' ? 'aside' : x.status }));
}

/** A chat renamed in SillyTavern: the record follows. */
export function renameSceneChat(entry, oldFile, newFile) {
    const s = sceneByChat(entry, oldFile);
    if (!s) return { entry: normalizeWorldEntry(entry), scene: null };
    return withScene(entry, s.id, x => ({ ...x, chat: String(newFile || '').replace(/\.jsonl$/i, '') }));
}

/**
 * Whether a scene can be deleted (docs/long-shot-plan.md D197): one that
 * is open or set aside and was never ended. An ended scene has been
 * remembered by the world (its record is told to the scenes after it;
 * where people stand, the ledger and the clocks moved on from it), and so
 * has one that was ended and then reopened: those stay in the list.
 * @returns {{ ok: boolean, reason: '' | 'no-scene' | 'ended' | 'remembered' }}
 */
export function canDeleteScene(scene) {
    if (!scene) return { ok: false, reason: 'no-scene' };
    // Scene 0 is the chat the world's scenes began from: its chat is the player's own long chat, and its memory is where the world starts.
    if (scene.id === ADOPTED_ID) return { ok: false, reason: 'first' };
    return { ok: true, reason: '' };
}

/**
 * What deleting a scene does (D197, D206): 'unended' for one that never
 * ended (nothing of it was remembered: its record and its chat go),
 * 'ended' for one the world remembers (what it changed is taken back as
 * far as its log says and it still stands), '' for one that is not
 * deleted (scene 0) or whose chat is gone (that one is removed).
 */
export function deleteKind(scene) {
    if (!scene || scene.gone || !canDeleteScene(scene).ok) return '';
    return scene.status === 'ended' || scene.reopened ? 'ended' : 'unended';
}

/**
 * A scene's record deleted (D197), when canDeleteScene allows it. Nothing
 * of the world's memory is touched: a scene that never ended left none.
 * When it was the last scene started, its number is free for the next.
 * @returns {{ entry: object, removed: boolean, reason: string, scene: object|null }}
 */
export function deleteSceneRecord(entry, id) {
    const next = touch(normalizeWorldEntry(entry));
    const s = next.scenes.find(x => x.id === id) || null;
    const can = canDeleteScene(s);
    if (!can.ok) return { entry: next, removed: false, reason: can.reason, scene: null };
    next.scenes = next.scenes.filter(x => x.id !== id);
    if (id === `s${next.seq}`) next.seq = next.scenes.reduce((n, x) => { const m = /^s(\d+)$/.exec(x.id); return m ? Math.max(n, Number(m[1])) : n; }, 0);
    return { entry: next, removed: true, reason: '', scene: s };
}

/** One line for the Atlas after a scene was deleted, or was not. */
export function describeDeleteResult(r) {
    if (!r) return '';
    const n = String(r.scene && r.scene.id || '').replace(/^s/, '');
    if (r.ok) {
        // A scene with a card of its own (D209): the card goes with it, chat and all; one that could not be deleted is said.
        const went = r.card === 'deleted' ? (r.chat === 'gone' ? 'its narrator card is deleted (its chat was gone already)' : 'its narrator card and its chat are deleted')
            : r.chat === 'gone' ? 'its chat was gone already'
            : r.card === 'kept' ? 'its chat is deleted; its narrator card could not be deleted and is still in SillyTavern\'s list'
            : 'its chat is deleted';
        const moved = r.opened ? (r.opened.closed ? ' No chat is open now.' : r.opened.fresh ? ` A new chat is open on ${r.opened.card || 'the card'}.` : ` "${r.opened.name}" is open in its place.`) : '';
        // An ended scene (D206): what it changed in the world, taken back as far as it still stood.
        const t = r.taken && typeof r.taken === 'object' ? r.taken : null;
        const back = !t ? ''
            : !t.log ? ' The world keeps what happened in it: it ended before a log of what it changed was kept.'
            : !t.undone && !t.kept ? ' Its End had changed nothing in the world, so there was nothing to take back.'
            : !t.undone ? ` Nothing it changed in the world could be taken back: ${t.kept} ${t.kept === 1 ? 'thing stays as it is' : 'things stay as they are'}, changed again since.`
            : ` ${t.undone} ${t.undone === 1 ? 'thing' : 'things'} it changed in the world ${t.undone === 1 ? 'is' : 'are'} taken back${t.kept ? `; ${t.kept} ${t.kept === 1 ? 'stays' : 'stay'} as ${t.kept === 1 ? 'it is' : 'they are'}, changed again since` : ''}.`;
        return `Chapter ${n} is deleted, and ${went}.${back}${moved}`;
    }
    const why = {
        'no-scene': 'That chapter is no longer in the list.',
        first: 'Chapter 0 is the chat the chapters began from: it is not deleted. Play as chapters on that chat again starts the world over from it.',
        'no-world': 'No world to delete it from.',
        'card-gone': 'The narrator card is gone, so its chat cannot be reached.',
        busy: 'A reply or a request is running; try again when it is done.',
        switch: `The chapter's chat is in front and another could not be opened in its place${r.error ? ` (${r.error})` : ''}. Nothing was deleted.`,
        file: `SillyTavern did not delete the chat${r.error ? ` (${r.error})` : ''}. The chapter is still in the list.`,
        card: `SillyTavern did not delete the chapter's narrator card${r.error ? ` (${r.error})` : ''}. The chapter is still in the list.`,
    };
    return why[r.reason] || `Nothing was deleted: ${r.error || r.reason || 'unknown'}.`;
}

/** A record removed, only when its chat is gone (nothing else leaves the list). */
export function removeGoneScene(entry, id) {
    const next = touch(normalizeWorldEntry(entry));
    const s = next.scenes.find(x => x.id === id);
    if (!s || !s.gone) return { entry: next, removed: false };
    next.scenes = next.scenes.filter(x => x.id !== id);
    return { entry: next, removed: true };
}

/**
 * The records against the card's chat list (D128): a record whose file is
 * missing is marked gone; a chat carrying the hub's mark for this world
 * that no record names is added back (a rebuild after lost settings), its
 * status from the mark (ended when it says so, else aside).
 * @param {object} entry
 * @param {{ file: string, meta?: object }[]} chats - the card's chats, names with or without .jsonl, each with its header's metadata when listed with it
 * @param {string} worldId
 * @param {{ card?: string }} [o] - the card whose chats were listed: a record kept under another card (a chat taken
 *   as scene 0 from a card that is not the narrator's, D172) is not in that list and is left as it is
 */
export function reconcileScenesWithChats(entry, chats, worldId, { card = '' } = {}) {
    const next = touch(normalizeWorldEntry(entry));
    const list = (Array.isArray(chats) ? chats : []).map(c => ({ file: String(c && (c.file ?? c.file_name ?? c.file_id) || '').replace(/\.jsonl$/i, ''), meta: c && isObj(c.meta) ? c.meta : (c && isObj(c.chat_metadata) ? c.chat_metadata : null) })).filter(c => c.file);
    const files = new Set(list.map(c => c.file.toLowerCase()));
    let changed = 0;
    next.scenes = next.scenes.map(s => {
        if (card && s.card && s.card !== card) return s;
        const present = s.chat && files.has(s.chat.toLowerCase());
        if (s.chat && !present && !s.gone) { changed++; return { ...s, gone: true, status: s.status === 'open' ? 'aside' : s.status }; }
        if (present && s.gone) { changed++; return { ...s, gone: false }; }
        return s;
    });
    for (const c of list) {
        const mark = readMark(c.meta);
        if (!mark || mark.world !== clean(worldId, 60)) continue;
        if (next.scenes.some(s => s.chat.toLowerCase() === c.file.toLowerCase())) continue;
        if (!markIsOfFile(mark, c.file)) {
            // The mark names another file. Its original still listed: a branch or a checkpoint, not the scene.
            // Its original gone: the scene was renamed in SillyTavern; its record follows the file.
            if (files.has(String(mark.file).replace(/\.jsonl$/i, '').toLowerCase())) continue;
            const mine = next.scenes.find(s => s.id === mark.scene && (s.gone || !files.has(s.chat.toLowerCase())));
            if (mine) { mine.chat = c.file; mine.gone = false; changed++; continue; }
        }
        next.seq += 1;
        next.scenes.push(normalizeScene({ id: next.scenes.some(s => s.id === mark.scene) ? `s${next.seq}` : mark.scene, title: mark.title, seed: mark.seed, place: mark.place, cast: mark.cast, gap: mark.gap, chat: c.file, startedAt: mark.startedAt, startDate: mark.startDate, endedAt: mark.endedAt, endDate: mark.endDate, status: mark.endedAt ? 'ended' : 'aside' }, next.seq));
        changed++;
    }
    for (const sc of next.scenes) { const m = /^s(\d+)$/.exec(sc.id); if (m && Number(m[1]) > next.seq) next.seq = Number(m[1]); }
    return { entry: changed ? capScenes(next) : next, changed };
}

/** The last recaps, newest first, for the brief and the openers. */
export function lastRecaps(entry, count = 2) {
    return (entry && Array.isArray(entry.scenes) ? entry.scenes : []).filter(s => s.status === 'ended' && s.recap).map(s => s.recap).reverse().slice(0, count);
}

// ─── The lines ──────────────────────────────────────────────────────────

/** One line for the hub's foot and the Settings status (D128). */
export function hubStatusLine({ worldName = '', entry = null, cardName = '', sceneCards = false, campaign } = {}) {
    // With the campaign it is attached to (D213), where the caller says which: '' is a world in no campaign.
    const whose = campaign === undefined ? '' : clean(campaign, 80) ? ` (${clean(campaign, 80)})` : ' (in no campaign)';
    const name = `${clean(worldName, 80) || 'This world'}${whose}`;
    // With a card made for every scene (D209) a world needs none of its own to be played.
    if (!sceneCards && (!entry || !entry.card)) return `${name}: no narrator card yet; pick one to play it from the hub.`;
    if (!entry) return `${name}: every chapter gets a narrator card of its own; no chapter played yet.`;
    const open = openSceneOf(entry);
    const ended = entry.scenes.filter(s => s.status === 'ended').length;
    const aside = entry.scenes.filter(s => s.status === 'aside' && !s.gone).length;
    const facts = entry.memory && entry.memory.facts;
    const when = facts && facts.date ? `the world's date is ${facts.date}${facts.time ? `, ${facts.time}` : ''}` : 'no chapter ended yet';
    const narrated = sceneCards ? 'every chapter gets a narrator card of its own' : cardName ? `narrated by ${clean(cardName, 80)}` : 'narrator card set';
    const count = `${ended} chapter${ended === 1 ? '' : 's'} played${aside ? `, ${aside} set aside` : ''}`;
    const now = open ? `chapter ${open.id.replace(/^s/, '')} open${open.place.label ? ` at ${open.place.label}` : ''}${open.startDate ? ` since ${open.startDate}` : ''}` : when;
    return `${name}: ${narrated}; ${count}; ${now}.`;
}

/** One line for the Start sheet after Start was pressed. */
export function describeStartResult(r) {
    if (!r) return '';
    if (r.ok) return `Chapter ${String(r.scene && r.scene.id || '').replace(/^s/, '') || ''} is open${r.scene && r.scene.place && r.scene.place.label ? ` at ${r.scene.place.label}` : ''}.`;
    const why = {
        off: 'Live World is off (Settings → Live World).',
        'no-card': 'This world has no narrator card yet.',
        card: 'SillyTavern could not make the chapter\'s narrator card, so nothing was started.',
        'card-gone': 'The narrator card is gone; pick another.',
        'no-world': 'No world to play.',
        'scene-open': 'A chapter is still open: end it or set it aside first.',
        temporary: 'A temporary chat is in front; open any card first.',
        group: 'A group cannot be the narrator.',
        'too-old': 'This SillyTavern is too old for the hub.',
        openers: 'The narrator wrote no usable opener; write your own, ask again, or start without one.',
        file: 'SillyTavern refused the new chat file.',
        open: 'The chat is written; open it from Chapters.',
        'chat-gone': 'That chapter\'s chat file is not there any more, so it was not opened. Its record stays in the list.',
        busy: 'Another request is running; try again in a moment.',
        cancelled: 'Nothing was started.',
        stopped: 'Stopped. Nothing was started, and your words are kept.',
    };
    if (r.reason === 'timeout') return `${r.error || 'A step did not answer in time'}. Nothing was started, and your words are kept: try again.`;
    if (r.reason === 'error') return `Something went wrong while the chapter was prepared (${r.error || 'unknown'}). Nothing was started, and your words are kept.`;
    return why[r.reason] || `Nothing was started: ${r.error || r.reason || 'unknown'}.`;
}

// ─── What a Start is doing while the sheet waits (D220) ─────────────────

/**
 * The step a Start is at, in words for the sheet: it waited behind one
 * line that never changed, for up to six things done one after another.
 * @param {{ step?: string, words?: string, count?: number }} at
 */
export function startStepWords({ step = '', words = '', count = OPENERS } = {}) {
    const n = openersCount(count);
    if (step === 'world') return 'Reading the world…';
    if (step === 'gap') return `Moving the world on${words ? ` (${clean(words, 80)})` : ''}…`;
    if (step === 'lore') return 'Reading the lorebooks…';
    if (step === 'book') return 'Reading where the people stand…';
    if (step === 'lines') return 'Reading the last lines of the chapter before…';
    if (step === 'line') return 'Waiting for another request to finish…';
    if (step === 'opening') return 'Opening the chapter…';
    return n === 1 ? 'Writing how it could open…' : `Writing ${countWord(n)} ways it could open…`;
}

/** A time waited, as the sheet shows it: 0:07, 2:41. */
export function elapsedWords(ms) {
    const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ─── What the player says happens next (D218) ───────────────────────────
//
// The box at the head of the Start sheet is the main word on a scene, and
// it outranks the sheet's Where, Who and When. What it says of them is
// read here, with no request: a place of the map named in it, the people
// the story knows who are named in it, and how much time it says has
// passed. What it does not say is left as the sheet has it; what it says
// that cannot be read this way (a place on no map, a stranger) the
// openings' own request is told to follow, and answers with.

const escapeRe = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whether a name stands in a text as a word of its own, whatever its case. */
const namedIn = (text, name) => { const n = clean(name, 80); return n.length >= 3 && new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(n)}($|[^\\p{L}\\p{N}])`, 'iu').test(text); };

const COUNT = '(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a\\s+few|a\\s+couple\\s+of|several|some|many|\\d{1,3})';
const SPAN = '(?:minute|hour|day|night|evening|morning|week|month|season|year)s?';
const TIME_PASSED = [
    new RegExp(`\\b${COUNT}\\s+${SPAN}\\s+(?:later|after(?:wards?)?|on|pass(?:es|ed)?|go(?:es)?\\s+by|have\\s+passed|has\\s+passed)\\b`, 'i'),
    new RegExp(`\\bafter\\s+${COUNT}\\s+${SPAN}\\b`, 'i'),
    /\b(?:the\s+)?(?:next|following)\s+(?:morning|day|night|evening|afternoon|week|month|season|year)\b/i,
    /\blater\s+that\s+(?:same\s+)?(?:day|night|evening|morning|afternoon|week)\b/i,
    /\bthat\s+(?:same\s+)?(?:night|evening|afternoon)\b/i,
    /\b(?:tomorrow(?:\s+(?:morning|night|evening))?|tonight|at\s+(?:dawn|dusk|nightfall|sunrise|sunset|midnight|noon)|by\s+(?:morning|nightfall|evening))\b/i,
    /\b(?:hours|days|weeks|months|years)\s+(?:later|pass(?:ed)?|go\s+by|have\s+passed)\b/i,
];
const NO_TIME = /\b(?:right\s+after|straight\s+after|immediately|at\s+once|moments?\s+later|seconds?\s+later|without\s+a\s+pause|pick(?:s|ing)?\s+up\s+(?:right\s+)?where|continu(?:e|es|ing)\s+(?:straight|right)\s+(?:on|from))\b/i;

/**
 * What a player's words for the next scene say of where, who and when.
 * @param {string} text
 * @param {{ places?: Array<{ id: string, label: string }>, people?: string[] }} [known]
 * @returns {{ place: { id: string, label: string }|null, people: string[], gap: { id: 'now'|'when', words: string }|null }}
 *   `place`: the place of the map it names (the longest name found); `people`: the known people it names, in the
 *   order given; `gap`: how much time it says has passed, in its own words, or 'now' where it says none has;
 *   `lore`: whether it names the lorebooks (someone out of them is asked for, D223).
 */
export function readDirection(text, { places = [], people = [] } = {}) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    const out = { place: null, people: [], gap: null, lore: false };
    if (!t) return out;
    out.lore = asksForLore(t);    // someone out of the lorebooks is asked for (D223)
    for (const p of Array.isArray(places) ? places : []) {
        if (!isObj(p) || !p.label || !namedIn(t, p.label)) continue;
        if (!out.place || clean(p.label, 80).length > out.place.label.length) out.place = { id: String(p.id || ''), label: clean(p.label, 80) };
    }
    for (const n of Array.isArray(people) ? people : []) {
        const name = clean(n, 60);
        if (!name || out.people.some(x => sameName(x, name))) continue;
        // By the whole name; by the name before what is said of them ("Doc Imura, the back-alley ripperdoc", "Cassie
        // (Katherine Hightower)"); or by its first word where that is a name of its own (four letters or more) and no one else's.
        const head = name.split(/[,(]/)[0].trim();
        const first = name.split(/[\s,(]/)[0];
        const alone = first.length >= 4 && first !== name && !people.some(o => clean(o, 60) !== name && sameName(clean(o, 60).split(/[\s,(]/)[0], first));
        if (namedIn(t, name) || (head !== name && head.length >= 4 && namedIn(t, head)) || (alone && namedIn(t, first))) out.people.push(name);
    }
    if (NO_TIME.test(t)) out.gap = { id: 'now', words: '' };
    else for (const re of TIME_PASSED) { const m = re.exec(t); if (m) { const w = clean(m[0], 80); out.gap = { id: 'when', words: w.charAt(0).toLowerCase() + w.slice(1) }; break; } }
    return out;
}

/** What was read of a player's words, in a line for the sheet: "at The Afterlife · with Rogue · three days later". '' when nothing was. */
export function describeDirection(read) {
    const r = isObj(read) ? read : {};
    const parts = [];
    if (r.place && r.place.label) parts.push(`at ${r.place.label}`);
    if (Array.isArray(r.people) && r.people.length) parts.push(`with ${r.people.join(', ')}`);
    if (r.gap) parts.push(r.gap.id === 'now' ? 'right after' : r.gap.words);
    if (r.lore) parts.push('new faces from the lorebooks');
    return parts.join(' · ');
}

// ─── A world's stories (D216) ───────────────────────────────────────────
//
// A world is shared by many chats; scenes belong to one story. A story
// begins from one chat (Play as scenes) or from the world itself (its
// first scene started with no chat), and has its own scenes and its own
// memory: the date, where people are, the clocks, the news, the quests,
// the inventory, the ledger. Two stories in one world never cross. What
// they share is the world as it is built (its places, clocks and cast).
//
// A story is an entry of the hub's store, as a world's one memory was.
// The first story of a world is kept under the world's own id, so that
// everything made before stories is a first story as it stands; the
// ones after it under the world's id, a `~` and a number. Each story
// keeps the campaign it is part of on its own entry (D238).

export const STORY_SEP = '~';    // never in a world's id (letters, digits and hyphens)

/** The world a story is of: the story's id up to its number. A world's own id is its first story's. */
export function packOf(storyId) {
    const id = String(storyId || '');
    const at = id.indexOf(STORY_SEP);
    return at < 0 ? id : id.slice(0, at);
}

/** Whether a story's entry stands untouched: no scene of it, and no memory an End or a chat taken wrote. */
export function entryUntouched(entry) {
    return !isObj(entry) || (!(isObj(entry.memory) && entry.memory.takenAt > 0) && !(Array.isArray(entry.scenes) && entry.scenes.length));
}

const storyNo = (id) => { const at = String(id).indexOf(STORY_SEP); const n = at < 0 ? 1 : Number(String(id).slice(at + 1)); return Number.isFinite(n) && n > 0 ? n : 1; };

/** The stories of a world that have anything in them, in the order they were begun. */
export function storyIdsOf(worlds, packId) {
    const all = isObj(worlds) ? worlds : {};
    const pack = String(packId || '');
    if (!pack) return [];
    return Object.keys(all).filter(id => packOf(id) === pack && !entryUntouched(all[id])).sort((a, b) => storyNo(a) - storyNo(b));
}

/** The id a new story of a world takes: the world's own while nothing is kept under it, else the next number free. */
export function nextStoryId(worlds, packId) {
    const all = isObj(worlds) ? worlds : {};
    const pack = String(packId || '');
    if (entryUntouched(all[pack])) return pack;
    for (let n = 2; n < 1000; n++) { const id = `${pack}${STORY_SEP}${n}`; if (entryUntouched(all[id])) return id; }
    return `${pack}${STORY_SEP}${Date.now()}`;
}

/**
 * The continuity books held back for the chat in front (D227, D230):
 * every story of a world keeps its own book, filed with the world's
 * campaign, and a story's book is to be on only where that story is read.
 *
 * With a story in front (the chat is one of its scenes, the chat it began
 * from, or a chat on its narrator card), every other story's book is held
 * back, whether or not the story in front has a book of its own yet.
 *
 * With none in front, the books of stories played as another of the
 * player's characters are held back: `player` is who is being played now
 * and `users` the Workshop's user characters, and only a story whose
 * remembered player is one of them, and not this one, counts as
 * another's. Of the books left, one stays on (a world played as one story
 * is as before stories); more than one are all held back, since nothing
 * says which the chat should read.
 *
 * Each name once, in the stories' order.
 */
export function heldBackBooks(worlds, packId, storyId = '', { player = '', users = [] } = {}) {
    const all = isObj(worlds) ? worlds : {};
    const pack = String(packId || '');
    if (!pack) return [];
    const bookOf = (id) => { const e = all[id]; return e && isObj(e.continuity) && isObj(e.continuity.book) ? clean(e.continuity.book.name, 200) : ''; };
    const playerOf = (id) => { const e = all[id]; return e && isObj(e.memory) ? clean(e.memory.player, 60) : ''; };
    const named = Object.keys(all).filter(id => packOf(id) === pack && bookOf(id)).sort((a, b) => storyNo(a) - storyNo(b));
    const mine = storyId && packOf(storyId) === pack ? String(storyId) : '';
    let held;
    if (mine) held = named.filter(id => id !== mine);
    else {
        const list = Array.isArray(users) ? users : [];
        const isUser = (n) => !!n && list.some(u => sameName(u, n));
        const anothers = (id) => isUser(player) && isUser(playerOf(id)) && !sameName(playerOf(id), player);
        const rest = named.filter(id => !anothers(id));
        held = named.filter(id => anothers(id) || rest.length > 1);
    }
    const keep = mine ? bookOf(mine) : '';
    const out = [];
    for (const id of held) { const b = bookOf(id); if (b !== keep && !out.includes(b)) out.push(b); }
    return out;
}

/** What a story's continuity book is named after (D227): the campaign's or world's name, and for a story after the world's first, who it is played as (else its own name, else its number). */
export function storyBookBase(base, storyId, entry) {
    const name = clean(base, 60);
    if (!storyId || packOf(storyId) === String(storyId)) return name;
    const e = isObj(entry) ? entry : {};
    const who = clean(e.memory && e.memory.player, 40) || clean(e.name, 40) || `story ${storyNo(storyId)}`;
    return `${name} (${who})`;
}

/**
 * The story a chat began: the one whose scene 0 is that chat (D172),
 * under that card where both are known. '' when the chat began none.
 */
export function storyOfChat(worlds, packId, chat, card = '') {
    const all = isObj(worlds) ? worlds : {};
    const file = String(chat || '').replace(/\.jsonl$/i, '').toLowerCase();
    if (!file) return '';
    for (const id of storyIdsOf(all, packId)) {
        const s0 = all[id].scenes.find(x => x.id === ADOPTED_ID);
        if (!s0 || !s0.chat || s0.gone) continue;
        if (String(s0.chat).replace(/\.jsonl$/i, '').toLowerCase() !== file) continue;
        if (card && s0.card && s0.card !== card) continue;
        return id;
    }
    return '';
}

/** When a story was last played: its last End or its last Start, whichever is later. */
export function storyPlayedAt(entry) {
    if (!isObj(entry)) return 0;
    const ended = isObj(entry.memory) && Number(entry.memory.takenAt) > 0 ? Number(entry.memory.takenAt) : 0;
    const started = (Array.isArray(entry.scenes) ? entry.scenes : []).reduce((m, x) => Math.max(m, Number(x && x.startedAt) || 0, Number(x && x.endedAt) || 0), 0);
    return Math.max(ended, started);
}

/** The story of a world played last; '' when it has none. */
export function lastStoryOf(worlds, packId) {
    const all = isObj(worlds) ? worlds : {};
    const ids = storyIdsOf(all, packId);
    if (!ids.length) return '';
    return ids.slice().sort((a, b) => (storyPlayedAt(all[b]) - storyPlayedAt(all[a])) || (storyNo(b) - storyNo(a)))[0];
}

/**
 * A world's stories for a list: each with its name (its own, else the
 * card its first chat is on, else "Story N"), its scenes, whether one is
 * being played, and when it was last played.
 * @param {(avatar: string) => string} [cardName]  a card's name by its avatar
 * @returns {{ id: string, name: string, scenes: number, open: boolean, playedAt: number }[]}
 */
export function storiesOf(worlds, packId, cardName = null) {
    const all = isObj(worlds) ? worlds : {};
    const ids = storyIdsOf(all, packId);
    const seen = {};
    return ids.map((id, i) => {
        const e = all[id];
        const s0 = e.scenes.find(x => x.id === ADOPTED_ID);
        let from = '';
        try { from = s0 && s0.card && typeof cardName === 'function' ? clean(cardName(s0.card), 80) : ''; } catch (err) { from = ''; }
        let name = clean(e.name, 80) || from || `Story ${i + 1}`;
        // Two stories begun on one card are told apart by their number.
        seen[name] = (seen[name] || 0) + 1;
        if (seen[name] > 1) name = `${name} (${seen[name]})`;
        const open = openSceneOf(e);
        return { id, name, scenes: e.scenes.filter(x => x.id !== ADOPTED_ID).length, open: !!(open && !open.gone), playedAt: storyPlayedAt(e) };
    });
}

// ─── A campaign's world (D213, D238) ────────────────────────────────────
//
// The Lore Library's active campaign decides the world, as it decides which
// version of a character is in play. A world holds many campaigns; a
// campaign sits in one world (`hub.campaigns`), and each story keeps the
// campaign it is part of on its own entry (`campaign`). Nothing a campaign
// does takes another campaign out of its world.

/** The player's own worlds, id → name, as the World Builder keeps them (the blank world and the template are no one's). */
export function ownWorlds(settings) {
    const packs = liveWorldConfig(settings || {}).customPacks || {};
    const out = {};
    for (const id of Object.keys(packs)) {
        if (!id || id === BLANK_PACK_ID) continue;
        let name = id;
        try { const raw = typeof packs[id] === 'string' ? JSON.parse(packs[id]) : packs[id]; if (raw && raw.name) name = String(raw.name); } catch (e) { /* its id stands */ }
        out[id] = name;
    }
    return out;
}

/** Of several worlds, the one most played (scenes, then the last played, then by id). */
function mostPlayed(worlds, ids) {
    const weight = (w) => { const s = storyIdsOf(worlds, w); return [s.reduce((n, sid) => n + worlds[sid].scenes.length, 0), s.reduce((m, sid) => Math.max(m, storyPlayedAt(worlds[sid])), 0)]; };
    return ids.slice().sort((a, b) => { const x = weight(a); const y = weight(b); return (y[0] - x[0]) || (y[1] - x[1]) || a.localeCompare(b); })[0] || '';
}

/**
 * The carry-over to one world, many campaigns (D238). Before it, a world
 * held one campaign, kept on the entry under the world's own id, and every
 * story of the world was that campaign's. After it, each story keeps its
 * own campaign, and `campaigns` says which world each campaign sits in.
 *
 * Only fills what is blank: a story that already names a campaign keeps
 * it, and a campaign already given a world keeps that one. Done once
 * (`campaignsCarried`), so running it again changes nothing. Nothing is
 * taken away. `before` is what the links were, to put back by hand.
 * @returns {{ hub: object, changed: boolean, before: { worlds: Object<string,string>, campaigns: object }|null }}
 */
export function carryCampaigns(raw) {
    const hub = isObj(raw) ? raw : {};
    if (hub.campaignsCarried === 1) return { hub, changed: false, before: null };
    const worlds = isObj(hub.worlds) ? hub.worlds : {};
    const campaigns = isObj(hub.campaigns) ? { ...hub.campaigns } : {};
    const before = { worlds: {}, campaigns: JSON.parse(JSON.stringify(campaigns)) };
    for (const [id, e] of Object.entries(worlds)) if (isObj(e) && e.campaign) before.worlds[id] = String(e.campaign);
    const out = { ...worlds };
    // A campaign's world: the world whose own entry names it; of several (from before one campaign, one world), the most played.
    const byCampaign = {};
    for (const [id, e] of Object.entries(worlds)) if (packOf(id) === id && isObj(e) && typeof e.campaign === 'string' && e.campaign) (byCampaign[e.campaign] = byCampaign[e.campaign] || []).push(id);
    for (const [cid, ids] of Object.entries(byCampaign)) if (!isObj(campaigns[cid]) || !campaigns[cid].world) campaigns[cid] = { world: mostPlayed(worlds, ids) };
    // Each story of a world with a campaign takes that campaign, unless it names one already.
    for (const [id, e] of Object.entries(worlds)) {
        const pack = packOf(id);
        if (id === pack || !isObj(e) || e.campaign) continue;
        const head = worlds[pack];
        if (isObj(head) && typeof head.campaign === 'string' && head.campaign) out[id] = { ...e, campaign: head.campaign };
    }
    return { hub: { ...hub, worlds: out, campaigns, campaignsCarried: 1 }, changed: true, before };
}

/** The settings' hub as it is after the carry-over (D238): what every reader below goes by, so a hub not carried over yet reads the same. */
function carriedHub(settings) {
    return carryCampaigns(settings && isObj(settings.hub) ? settings.hub : {}).hub;
}

/** The campaign a story is part of (D238); '' for none. */
export function storyCampaignOf(worlds, storyId) {
    const e = isObj(worlds) ? worlds[String(storyId || '')] : null;
    return isObj(e) && typeof e.campaign === 'string' ? e.campaign : '';
}

/**
 * The world a campaign sits in; '' when it has none (D238): the one the
 * hub names for it, else the world of its stories (the most played of
 * them). Only a world that is still the player's counts.
 */
export function campaignWorldId(settings, campaignId) {
    const id = String(campaignId || '').trim();
    if (!id) return '';
    const own = ownWorlds(settings);
    const hub = carriedHub(settings);
    const named = isObj(hub.campaigns) && isObj(hub.campaigns[id]) ? String(hub.campaigns[id].world || '') : '';
    if (named && own[named] !== undefined) return named;
    const worlds = isObj(hub.worlds) ? hub.worlds : {};
    const packs = [...new Set(Object.keys(worlds).filter(k => isObj(worlds[k]) && worlds[k].campaign === id).map(packOf))].filter(w => own[w] !== undefined);
    return packs.length < 2 ? packs[0] || '' : mostPlayed(worlds, packs);
}

/** The campaigns that sit in a world (D238), in the Lore Library's order: [{ id, name }]. A campaign the Lore Library no longer has is left out. */
export function campaignsInWorld(settings, packId) {
    const pack = String(packId || '');
    if (!pack) return [];
    return campaignsOf(settings).filter(c => campaignWorldId(settings, c.id) === pack);
}

/** The stories of a world that are part of a campaign (D238), in the order they were begun. */
export function campaignStoryIds(settings, campaignId) {
    const id = String(campaignId || '');
    const pack = campaignWorldId(settings, id);
    if (!id || !pack) return [];
    const worlds = carriedHub(settings).worlds || {};
    return storyIdsOf(worlds, pack).filter(sid => storyCampaignOf(worlds, sid) === id);
}

/** Whether the Lore Library is switched on (it is unless switched off): with it off there are no campaigns to follow, and a world is the chat's own, as before. */
export function loreLibraryOn(settings) {
    const lb = settings && isObj(settings.lorebook) ? settings.lorebook : null;
    return !lb || lb.enabled !== false;
}

/** The Lore Library's campaigns in its order: [{ id, name }]. */
export function campaignsOf(settings) {
    const lb = settings && isObj(settings.lorebook) ? settings.lorebook : null;
    const all = lb && isObj(lb.campaigns) ? lb.campaigns : {};
    const order = (lb && Array.isArray(lb.campaignOrder) ? lb.campaignOrder : []).filter(id => isObj(all[id]));
    return [...order, ...Object.keys(all).filter(id => isObj(all[id]) && !order.includes(id))].map(id => ({ id, name: clean(all[id].name, 80) || id }));
}

/** The campaign that is switched on: { id, name }; null when none is. */
export function activeCampaignOf(settings) {
    const lb = settings && isObj(settings.lorebook) ? settings.lorebook : null;
    const id = lb && lb.enabled !== false && typeof lb.activeCampaignId === 'string' ? lb.activeCampaignId : '';
    return id ? campaignsOf(settings).find(c => c.id === id) || null : null;
}

/** The world of the campaign that is switched on; '' with no campaign, or one that has no world yet. */
export function activeCampaignWorldId(settings) {
    const c = activeCampaignOf(settings);
    return c ? campaignWorldId(settings, c.id) : '';
}

/**
 * Every world of the player's with the campaigns that sit in it (D238),
 * by name. `campaign` is the first of them (the one its first story is
 * part of, when that one sits here), kept for the screens that show one.
 * @returns {{ id: string, name: string, campaign: string, campaignName: string, campaigns: { id: string, name: string }[], scenes: number, stories: number }[]}
 */
export function worldsByCampaign(settings) {
    const own = ownWorlds(settings);
    const worlds = carriedHub(settings).worlds || {};
    return Object.keys(own).map(id => {
        const campaigns = campaignsInWorld(settings, id);
        const head = storyCampaignOf(worlds, id);
        const first = campaigns.find(c => c.id === head) || campaigns[0] || null;
        const stories = storyIdsOf(worlds, id);
        return { id, name: own[id], campaign: first ? first.id : '', campaignName: first ? first.name : '', campaigns, scenes: stories.reduce((n, sid) => n + worlds[sid].scenes.filter(x => isObj(x) && x.id !== ADOPTED_ID).length, 0), stories: stories.length };
    }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// ─── A scene's own narrator card (D209) ─────────────────────────────────

/** What every scene's narrator is called: the name on its messages. Which scene a card is for is said in its note, shown under the name in SillyTavern's list. */
export const SCENE_NARRATOR_NAME = 'Narrator';

/** The tag a world's scene cards carry, so that SillyTavern can show them as one folder. */
export function sceneCardTag(worldName) {
    return `${clean(worldName, 60) || 'World'}: scenes`;
}

/**
 * The card made for a scene (D209): blank, but for one line that says
 * what it is. Nothing is copied from another card: the scene's brief is
 * sent with every reply, and the story so far reaches the narrator
 * through the ledger, the continuity book and the lorebooks. The scene's
 * openings are the card's greetings (the first shown, the others its
 * alternates, which SillyTavern shows as the first message's swipes), so
 * a chat started on the card by hand opens the same way. The note, which
 * is never sent, says which scene of which world the card is for.
 * @returns {{ name: string, description: string, first_mes: string, alternate_greetings: string[], creator_notes: string }}
 */
export function sceneCardFields({ world = '', sceneNo = 0, title = '', place = '', date = '', openers = [] } = {}) {
    const w = clean(world, 80) || 'this world';
    const texts = (Array.isArray(openers) ? openers : []).map(o => String(o && typeof o === 'object' ? o.text : o || '').trim()).filter(Boolean);
    return {
        name: SCENE_NARRATOR_NAME,
        description: `You are the narrator of ${w}. The player's character is {{user}}. This chat is one scene of the story: the scene's brief says where it opens, who is there and what came before.`,
        first_mes: texts[0] || '',
        alternate_greetings: texts.slice(1),
        creator_notes: [`${w} · Scene ${sceneNo || '?'}${clean(title, MAX_TITLE) ? `: ${clean(title, MAX_TITLE)}` : ''}`, clean(place, 80), clean(date, 80)].filter(Boolean).join(' · ') + '. Made for this scene by Doom\'s Enhancement Suite; deleting the scene deletes this card.',
    };
}

/**
 * Scenes whose own card is no longer among SillyTavern's (D209: a card
 * deleted there takes its chats with it): their chats are gone. One whose
 * card is there again is not brought back from here: its chat is looked
 * for when it is opened.
 * @param {string[]} avatars  the cards there are
 */
export function markCardsGone(entry, avatars) {
    const next = touch(normalizeWorldEntry(entry));
    const there = new Set((Array.isArray(avatars) ? avatars : []).map(String));
    let changed = 0;
    next.scenes = next.scenes.map(s => {
        if (!s.ownCard || !s.card || s.gone || there.has(s.card)) return s;
        changed++;
        return { ...s, gone: true, status: s.status === 'open' ? 'aside' : s.status };
    });
    return { entry: changed ? next : entry, changed };
}

/** One line for the End sheet after End ran. */
export function describeEndResult(r) {
    if (!r) return '';
    if (r.ok) {
        const parts = [];
        if (r.recap === 'skipped') parts.push('no recap'); else if (r.recap) parts.push('the recap kept');
        if (r.canon === 'ok') parts.push('the ledger read'); else if (r.canon === 'skipped') parts.push('the ledger skipped'); else if (r.canon === 'off') parts.push('Canon off');
        if (r.world === 'ok') parts.push('the world moved'); else if (r.world === 'skipped') parts.push('the world not moved'); else if (r.world === 'off') parts.push('Live World off');
        if (r.book === 'ok') parts.push(r.bookResult && r.bookResult.made ? `the continuity book "${r.bookResult.name}" made` : 'the continuity book written'); else if (r.book === 'failed') parts.push('the continuity book not written');
        // Where people stand and the threads (D188): said when the scene changed any.
        const c = r.continuity && typeof r.continuity === 'object' ? r.continuity : null;
        if (Array.isArray(r.continuityKept) && r.continuityKept.length) parts.push(`${r.continuityKept.join(', ')} left as you wrote ${r.continuityKept.length === 1 ? 'it' : 'them'} in the book`);
        if (c && (c.people || c.opened || c.closed)) parts.push([c.people ? `${c.people} ${c.people === 1 ? 'person\'s' : 'people\'s'} standing kept` : '', c.opened ? `${c.opened} ${c.opened === 1 ? 'thread' : 'threads'} opened` : '', c.closed ? `${c.closed} settled` : ''].filter(Boolean).join(', '));
        // What went out to the world's other stories (D235), where the world's stories share their events.
        const nw = r.news && typeof r.news === 'object' ? r.news : null;
        if (nw && (nw.events || nw.clocks)) parts.push(`${[nw.events ? `${nw.events} world ${nw.events === 1 ? 'event' : 'events'}` : '', nw.clocks ? `${nw.clocks} clock ${nw.clocks === 1 ? 'move' : 'moves'}` : ''].filter(Boolean).join(' and ')} sent out as news to the world's other ${Array.isArray(nw.to) && nw.to.length === 1 ? 'story' : 'stories'}`);
        const found = Number.isFinite(r.conflicts) ? r.conflicts : 0;
        return `The chapter is ended and remembered${parts.length ? ` (${parts.join(', ')})` : ''}.${found ? ` ${found === 1 ? 'One thing in it contradicts' : `${found} things in it contradict`} what was established: the Atlas lists ${found === 1 ? 'it' : 'them'}, and one Undo puts the End back.` : ''}`;
    }
    const why = {
        'not-scene': 'This chat is not a chapter.',
        'not-open': 'The chapter is not open.',
        'wrong-chat': 'The chapter\'s chat is not in front; open it from Chapters.',
        flush: 'The chat could not be saved; nothing in the world was touched.',
        changed: 'The chat changed; end it again from the Chapters panel.',
        busy: 'A generation is running; End waits for it.',
        cancelled: 'The chapter stays open.',
        stopped: 'Stopped. The chapter stays open; End chapter writes the record again from the start.',
    };
    return why[r.reason] || `The chapter stays open: ${r.error || r.reason || 'unknown'}.`;
}
