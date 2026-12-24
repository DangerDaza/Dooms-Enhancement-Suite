/**
 * Relationships (docs/relationships-plan.md): how each character stands
 * with each other one, built from what happened in the story.
 *
 * A relationship is one-way: Mara toward Jack is a record of its own, apart
 * from Jack toward Mara. It is made of reasons. A reply that changes how
 * someone feels ends with a hidden note saying who, toward whom, which
 * feeling moved and why; the feelings are those reasons added up, on top of
 * where the two started. Nothing of the sum is stored: it is worked out from
 * the chat as it stands, so a swipe, an edit or a deleted message changes it
 * by itself and there is nothing to roll back.
 *
 * The pure part: the rules, the feelings and their words, the note and its
 * reading, the adding up, and the two texts the game master reads (how the
 * people in the scene stand, and how to record a change). No SillyTavern:
 * tools/bonds-test.mjs imports this directly. The part that touches the
 * chat is src/systems/features/bonds.js.
 *
 * On screen the word is "Relationships"; the code says bonds, since
 * `relationship` is already the tracker's one word toward the player.
 */

export const BONDS_LINE_SLOT = 'dooms-bonds-line';
export const BONDS_RULES_SLOT = 'dooms-bonds-rules';

/** A feeling runs from -MAX to MAX when it has an opposite (trust, distrust), from 0 to MAX when it has none (fear). */
export const MAX = 10;
/** From here on a feeling is strong, and a small moment in the same direction adds half a step (the more settled, the less one moment moves it). */
export const SETTLED = 6;
export const MAX_NAME = 60;
export const MAX_REASON = 160;
/** The sentence that says how a pair stands now (the read-back writes it). */
export const MAX_NOW = 240;
/** Changes read from one reply. */
export const MAX_CHANGES = 8;
/** Reasons a relationship keeps for showing; the feelings count every one. */
export const REASONS_KEEP = 40;
/** Reasons one line of the prompt carries, and how long each may be. */
export const TELL_REASONS = 3;
export const TELL_REASON_CHARS = 90;

/**
 * The feelings. `two`: it has an opposite and can go below zero. `low` and
 * `high` are the words for a little, some and a lot of it, below and above
 * zero. `also`: other words a model may write for it.
 */
export const FEELINGS = Object.freeze([
    { id: 'trust', label: 'Trust', two: true, low: ['wary', 'distrustful', 'deeply distrustful'], high: ['some trust', 'trusting', 'deep trust'], also: ['faith', 'confidence', 'distrust', 'suspicion'] },
    { id: 'affection', label: 'Affection', two: true, low: ['cool', 'dislike', 'hatred'], high: ['some fondness', 'fond', 'devoted'], also: ['warmth', 'fondness', 'liking', 'love', 'care', 'friendship'] },
    { id: 'respect', label: 'Respect', two: true, low: ['little regard', 'disdain', 'contempt'], high: ['some respect', 'respect', 'deep respect'], also: ['admiration', 'esteem', 'regard'] },
    { id: 'attraction', label: 'Attraction', two: false, low: [], high: ['a flicker of attraction', 'attracted', 'strongly attracted'], also: ['desire', 'lust', 'longing'] },
    { id: 'fear', label: 'Fear', two: false, low: [], high: ['uneasy', 'afraid', 'terrified'], also: ['dread', 'terror'] },
    { id: 'resentment', label: 'Resentment', two: false, low: [], high: ['a little resentment', 'resentful', 'bitterly resentful'], also: ['anger', 'grudge', 'bitterness', 'hostility', 'jealousy', 'envy'] },
]);
const FEELING = new Map(FEELINGS.map(f => [f.id, f]));
/** A word a model wrote for a feeling → the feeling's id; a word for its opposite flips the sign. */
const WORDS = new Map();
for (const f of FEELINGS) { WORDS.set(f.id, { id: f.id, flip: false }); for (const w of f.also) WORDS.set(w, { id: f.id, flip: w === 'distrust' || w === 'suspicion' }); }

const clean = (v, max = 200) => String(v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const nameKey = (name) => clean(name, MAX_NAME).toLowerCase();
/** One key per direction: who feels it, then toward whom. */
export const bondKey = (from, to) => `${nameKey(from)}\u2192${nameKey(to)}`;

// ─── The rules ──────────────────────────────────────────────────────────

const CONFIG_DEFAULTS = Object.freeze({
    enabled: false,          // off until switched on: it adds to every prompt, which is the user's call
    tellTheAI: true,         // how the people in the scene stand rides every generation
    aiChanges: true,         // the game master records what changed
    step: 1,                 // how far one reply moves a feeling
    bigStep: 2,              // … and a moment that changes everything
    fadeAfter: 20,           // replies after which a passing reason is gone
    maxChars: 2400,          // the block the game master reads (about 600 tokens)
    chips: true,             // a small line under a reply that changed something
});
/** Attraction is the one feeling a story may not want at all, so it starts off. */
const FEELINGS_DEFAULT = Object.freeze({ trust: true, affection: true, respect: true, attraction: false, fear: true, resentment: true });

export function defaultBondsConfig() {
    return { ...CONFIG_DEFAULTS, feelings: { ...FEELINGS_DEFAULT } };
}

/** settings.bonds with the defaults filled in and every value within its range. */
export function bondsConfig(settings) {
    const c = isObj(settings) && isObj(settings.bonds) ? settings.bonds : {};
    const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    const feelings = {};
    for (const f of FEELINGS) feelings[f.id] = isObj(c.feelings) && typeof c.feelings[f.id] === 'boolean' ? c.feelings[f.id] : FEELINGS_DEFAULT[f.id];
    const step = int(c.step, 1, 3, CONFIG_DEFAULTS.step);
    return {
        enabled: c.enabled === true,
        tellTheAI: c.tellTheAI !== false,
        aiChanges: c.aiChanges !== false,
        step,
        bigStep: Math.max(step, int(c.bigStep, 1, 5, CONFIG_DEFAULTS.bigStep)),
        fadeAfter: int(c.fadeAfter, 1, 500, CONFIG_DEFAULTS.fadeAfter),
        maxChars: int(c.maxChars, 300, 8000, CONFIG_DEFAULTS.maxChars),
        chips: c.chips !== false,
        feelings,
    };
}

/** The feelings that are on, in their order. */
export const feelingsOn = (cfg) => FEELINGS.filter(f => cfg.feelings[f.id]);

const clampValue = (f, v) => Math.min(MAX, Math.max(f.two ? -MAX : 0, v));

/**
 * A set of feelings made safe: known feelings only, whole or half numbers within range.
 * Zeros are left out unless `zeros` (a feeling set to nothing by hand is still set).
 */
export function normalizeValues(raw, { zeros = false } = {}) {
    const out = {};
    if (!isObj(raw)) return out;
    for (const f of FEELINGS) {
        if (raw[f.id] === undefined || raw[f.id] === null || raw[f.id] === '') continue;
        const n = Number(raw[f.id]);
        if (!Number.isFinite(n)) continue;
        const v = clampValue(f, Math.round(n * 2) / 2);
        if (v || zeros) out[f.id] = v;
    }
    return out;
}

// ─── Where two people start ─────────────────────────────────────────────

/**
 * The starting points a chat keeps: { [bondKey]: { from, to, values, at? } }.
 * `values` is where each feeling stood; `at[feeling]` is the number of the
 * newest message that value already takes in (a feeling set by hand part
 * way through: replies up to there no longer move it, later ones do).
 * No `at` for a feeling: it is where the pair began, before any reply.
 * Anything malformed is dropped; a start that says nothing is not kept.
 */
export function normalizeStart(raw) {
    const out = {};
    if (!isObj(raw)) return out;
    for (const v of Object.values(raw)) {
        if (!isObj(v)) continue;
        const from = clean(v.from, MAX_NAME), to = clean(v.to, MAX_NAME);
        if (!from || !to || nameKey(from) === nameKey(to)) continue;
        const all = normalizeValues(v.values, { zeros: true });
        const values = {};
        const at = {};
        for (const [id, value] of Object.entries(all)) {
            const n = isObj(v.at) ? Math.floor(Number(v.at[id])) : NaN;
            if (Number.isFinite(n) && n >= 0) { values[id] = value; at[id] = n; }
            else if (value) values[id] = value;
        }
        if (!Object.keys(values).length) continue;
        const entry = { from, to, values };
        if (Object.keys(at).length) entry.at = at;
        if (typeof v.now === 'string' && clean(v.now, MAX_NOW)) { entry.now = clean(v.now, MAX_NOW); const n = Math.floor(Number(v.nowAt)); entry.nowAt = Number.isFinite(n) && n >= 0 ? n : 0; }
        out[bondKey(from, to)] = entry;
    }
    return out;
}

/**
 * Where one of the Workshop's relationship words puts someone toward the
 * player, for a pair nothing else has said anything about. Only DES's own
 * five words: a word the player made up says nothing here.
 */
const WORD_STARTS = Object.freeze({
    lover: { trust: 6, affection: 8, attraction: 7 },
    friend: { trust: 5, affection: 5, respect: 3 },
    ally: { trust: 4, respect: 4 },
    neutral: {},
    enemy: { trust: -6, affection: -6, resentment: 5 },
});
export function startFromWord(word) {
    const w = WORD_STARTS[clean(word, 40).toLowerCase()];
    return w ? { ...w } : null;
}

// ─── The note a reply ends with ─────────────────────────────────────────

/** The note in any of the forms a model writes it: an HTML comment (asked for), a tag, or square brackets. */
const NOTE_RES = [
    /<!--\s*bonds?\b:?([\s\S]*?)(?:-->|$)/gi,
    /<bonds?>([\s\S]*?)(?:<\/bonds?>|$)/gi,
    /\[\s*bonds?\s*:([^\]]*)\]/gi,
];
/** Whether a text may hold a note at all (a quick look before the regular expressions). */
export const mayHoldBonds = (text) => /bonds?\b/i.test(String(text || ''));

/** The text with every note taken out (what a reader, or a model reading history, sees). */
export function stripBondNotes(text) {
    let s = String(text ?? '');
    if (!mayHoldBonds(s)) return s;
    for (const re of NOTE_RES) s = s.replace(new RegExp(re.source, re.flags), '');
    return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}$/g, '\n').trimEnd();
}

const ARROW = /\s*(?:-+>|=+>|\u2192|\u2794|\u27F6|>)\s*/;
const SIGN = /[+\-\u2212\u2013]/;

/** "trust -1, resentment +2" → [{ id, delta }], a feeling once. */
function parseDeltas(text) {
    const out = [];
    const seen = new Set();
    const re = new RegExp(`([a-z]+)\\s*:?\\s*(${SIGN.source})\\s*(\\d+(?:\\.\\d+)?)?`, 'gi');
    for (const m of String(text || '').matchAll(re)) {
        const w = WORDS.get(m[1].toLowerCase());
        if (!w || seen.has(w.id)) continue;
        const n = m[3] === undefined ? 1 : Number(m[3]);
        if (!Number.isFinite(n) || n === 0) continue;
        const sign = (m[2] === '+' ? 1 : -1) * (w.flip ? -1 : 1);
        seen.add(w.id);
        out.push({ id: w.id, delta: sign * n });
    }
    return out;
}

/**
 * One line of a note: "Mara -> Jack: trust -1, resentment +1 | he lied about
 * the ledger | big". The first part is who and toward whom, then the
 * feelings, then the reason, then the words `big` (a moment that changes
 * everything), `passing` (it will blow over) or `lasting`. A line with no
 * reason, or with no feeling it names, is nothing: a change has a why.
 * @returns {{ from: string, to: string, deltas: { id: string, delta: number }[], reason: string, big: boolean, passing: boolean }|null}
 */
export function parseBondLine(line) {
    const s = String(line || '').replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').trim();
    const colon = s.indexOf(':');
    if (colon < 0) return null;
    const who = s.slice(0, colon).split(ARROW);
    if (who.length !== 2) return null;
    const from = clean(who[0].replace(/^\**|\**$/g, ''), MAX_NAME), to = clean(who[1].replace(/^\**|\**$/g, ''), MAX_NAME);
    if (!from || !to) return null;
    const parts = s.slice(colon + 1).split('|').map(p => p.trim());
    const deltas = parseDeltas(parts[0]);
    if (!deltas.length) return null;
    let reason = '';
    let big = /!\s*$/.test(parts[0]);
    let passing = false;
    for (const p of parts.slice(1)) {
        const flag = p.toLowerCase().replace(/[.!]+$/, '');
        if (/^(big|major|huge|a big moment)$/.test(flag)) big = true;
        else if (/^(passing|fading|fades|temporary|brief|fleeting)$/.test(flag)) passing = true;
        else if (/^(lasting|lasts|permanent)$/.test(flag)) passing = false;
        else if (!reason) reason = clean(p, MAX_REASON);
    }
    if (!reason) return null;
    return { from, to, deltas, reason, big, passing: passing && !big };
}

/** Every change a text's notes hold, in order, at most MAX_CHANGES. */
export function parseBondNotes(text) {
    const s = String(text ?? '');
    if (!mayHoldBonds(s)) return [];
    const out = [];
    for (const re of NOTE_RES) {
        for (const m of s.matchAll(new RegExp(re.source, re.flags))) {
            for (const line of String(m[1] || '').split(/\n|;;/)) {
                const ch = parseBondLine(line);
                if (ch) out.push(ch);
                if (out.length >= MAX_CHANGES) return out;
            }
        }
        if (out.length) break;    // one form a reply: a tag inside a comment is not read twice
    }
    return out;
}

// ─── Who is who ─────────────────────────────────────────────────────────

/**
 * Finds the person a note names among those tracked.
 * @param {{ name: string, player?: boolean, aliases?: string[] }[]} people
 * @returns {(name: string) => { name: string, player: boolean }|null}
 *   The exact name or an alias first (case apart); else a first or last
 *   name that only one of them carries.
 */
export function makeResolver(people) {
    const exact = new Map();
    const words = new Map();
    for (const p of Array.isArray(people) ? people : []) {
        const name = clean(p && p.name, MAX_NAME);
        if (!name) continue;
        const who = { name, player: !!p.player };
        for (const n of [name, ...((p && p.aliases) || [])]) { const k = nameKey(n); if (k && !exact.has(k)) exact.set(k, who); }
        for (const w of nameKey(name).split(' ')) { if (!w) continue; words.set(w, words.has(w) && words.get(w) !== who ? null : who); }
    }
    return (name) => {
        const k = nameKey(String(name || '').replace(/^the\s+/i, ''));
        if (!k) return null;
        return exact.get(k) || words.get(k) || null;
    };
}

// ─── Adding up ──────────────────────────────────────────────────────────

/**
 * A reply's changes made ready to count: names resolved, feelings that are
 * off left out, each step held to the rules, a pair and feeling once.
 * The player's own feelings are never tracked (they are the player's to
 * decide), and nobody has a relationship with themselves.
 * @returns {{ kept: object[], dropped: { change: object, why: string }[] }}
 */
export function settleChanges(changes, { resolve, cfg }) {
    const kept = [];
    const dropped = [];
    const seen = new Set();
    for (const ch of Array.isArray(changes) ? changes : []) {
        const from = resolve(ch.from), to = resolve(ch.to);
        if (!from || !to) { dropped.push({ change: ch, why: 'unknown' }); continue; }
        if (from.name === to.name) { dropped.push({ change: ch, why: 'self' }); continue; }
        if (from.player) { dropped.push({ change: ch, why: 'player' }); continue; }
        const limit = ch.big ? cfg.bigStep : cfg.step;
        const deltas = [];
        for (const d of ch.deltas) {
            if (!cfg.feelings[d.id]) continue;
            const key = `${bondKey(from.name, to.name)}|${d.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            deltas.push({ id: d.id, delta: Math.sign(d.delta) * Math.min(limit, Math.abs(d.delta)) });
        }
        if (!deltas.length) { dropped.push({ change: ch, why: 'feelings' }); continue; }
        kept.push({ from: from.name, to: to.name, deltas, reason: ch.reason, big: !!ch.big, passing: !!ch.passing });
    }
    return { kept, dropped };
}

/**
 * Every relationship, worked out from where each pair started and every
 * change the chat's replies hold, in order.
 * @param {{ index: number, changes: object[] }[]} replies  each reply with its settled changes, oldest first; a reply with none still counts as one gone by
 * @param {object} opts
 * @param {object} opts.start   normalizeStart's shape
 * @param {object} opts.cfg     bondsConfig's
 * @returns {Map<string, { from: string, to: string, values: object, reasons: object[] }>}
 *   `reasons`: { text, deltas, at, big, passing, faded }, oldest first; `deltas` is what the reason moved in fact.
 */
export function computeBonds(replies, { start = {}, cfg }) {
    const bonds = new Map();
    const bondOf = (from, to) => {
        const key = bondKey(from, to);
        if (!bonds.has(key)) bonds.set(key, { from, to, values: {}, reasons: [], at: {} });
        return bonds.get(key);
    };
    for (const s of Object.values(start)) {
        const b = bondOf(s.from, s.to);
        for (const f of FEELINGS) if (cfg.feelings[f.id] && s.values[f.id]) b.values[f.id] = clampValue(f, s.values[f.id]);
        b.start = { ...s.values };
        b.at = { ...(s.at || {}) };
        if (s.now) { b.now = s.now; b.nowAt = s.nowAt || 0; }
    }
    const list = Array.isArray(replies) ? replies : [];
    list.forEach((reply, n) => {
        const age = list.length - 1 - n;    // replies that came after this one
        for (const ch of reply.changes || []) {
            const b = bondOf(ch.from, ch.to);
            const faded = ch.passing && age >= cfg.fadeAfter;
            const moved = [];
            for (const d of ch.deltas) {
                const f = FEELING.get(d.id);
                if (!f || !cfg.feelings[f.id]) continue;
                if (faded) { moved.push({ id: f.id, delta: 0 }); continue; }
                // Set by hand since: the value kept already takes this reply in.
                if (b.at && b.at[f.id] !== undefined && reply.index <= b.at[f.id]) { moved.push({ id: f.id, delta: 0, before: true }); continue; }
                const now = b.values[f.id] || 0;
                const away = Math.sign(d.delta) === Math.sign(now) && Math.abs(now) >= SETTLED;
                const step = away && !ch.big ? d.delta / 2 : d.delta;
                const next = clampValue(f, now + step);
                if (next) b.values[f.id] = next; else delete b.values[f.id];
                moved.push({ id: f.id, delta: next - now });
            }
            b.reasons.push({ text: ch.reason, deltas: moved, at: reply.index, big: ch.big, passing: ch.passing, faded });
            if (b.reasons.length > REASONS_KEEP) b.reasons.shift();
        }
    });
    return bonds;
}

// ─── In words ───────────────────────────────────────────────────────────

/** 0 for nothing to speak of, then 1 (a little), 2 (some), 3 (a lot). */
export const strengthOf = (v) => { const a = Math.abs(Number(v) || 0); return a < 1 ? 0 : a < 4 ? 1 : a < 7 ? 2 : 3; };

/** One feeling's value as a word or two; '' when there is nothing to speak of. */
export function feelingWords(id, value) {
    const f = FEELING.get(id);
    const s = strengthOf(value);
    if (!f || !s) return '';
    return (value < 0 ? f.low : f.high)[s - 1] || '';
}

/** A relationship's feelings as words, in the feelings' order: "some trust, fond, a little resentment". */
export function standingWords(bond, cfg) {
    return feelingsOn(cfg).map(f => feelingWords(f.id, bond.values[f.id])).filter(Boolean).join(', ');
}

/** Whether there is anything to say of a relationship: a feeling worth a word, or a reason that still counts. */
export function saysSomething(bond, cfg) {
    return !!standingWords(bond, cfg) || !!bond.now || bond.reasons.some(r => !r.faded);
}

const cut = (t, max) => (t.length <= max ? t : `${t.slice(0, Math.max(1, max - 1)).replace(/[\s,;:.\-]+\S*$/, '').trim()}\u2026`);

/** The reasons a line of the prompt carries: the moments that changed everything first kept, then the newest, told oldest first. */
export function tellReasons(bond, count = TELL_REASONS) {
    const live = bond.reasons.map((r, i) => ({ r, i })).filter(x => !x.r.faded);
    const picked = [...live].sort((a, b) => (Number(b.r.big) - Number(a.r.big)) || (b.i - a.i)).slice(0, count);
    return picked.sort((a, b) => a.i - b.i).map(x => cut(x.r.text.replace(/[.;]+$/, ''), TELL_REASON_CHARS));
}

/** One relationship as the game master reads it. */
export function bondLine(bond, cfg) {
    const words = standingWords(bond, cfg) || 'nothing settled yet';
    const why = tellReasons(bond);
    return `${bond.from} \u2192 ${bond.to}: ${words}.${why.length ? ` Why: ${why.join('; ')}.` : ''}`;
}

// ─── What the game master reads ─────────────────────────────────────────

/**
 * How the people in the scene stand with each other, within the size the
 * rules allow. A relationship is told only when both of its people are in
 * the scene. Toward the player first, then between the others, each group
 * with whoever changed most recently first; when the block is full, what
 * comes last is left out.
 * @param {Map} bonds
 * @param {object} opts
 * @param {string[]} opts.present  everyone in the scene, the player included
 * @param {string} opts.player
 * @returns {{ text: string, told: number, left: number }}
 */
export function buildBondsBlock(bonds, { present = [], player = '', cfg }) {
    const here = new Set(present.map(nameKey).filter(Boolean));
    const me = nameKey(player);
    const list = [...bonds.values()].filter(b => here.has(nameKey(b.from)) && here.has(nameKey(b.to)) && saysSomething(b, cfg));
    const newest = (b) => (b.reasons.length ? b.reasons[b.reasons.length - 1].at : -1);
    list.sort((a, b) => (Number(nameKey(b.to) === me) - Number(nameKey(a.to) === me)) || (newest(b) - newest(a)));
    const head = '[RELATIONSHIPS: how the people in this scene stand with each other right now. Each line is one-way and comes from what has happened between them. Let it shape how they speak to each other, what they share or hold back, whose side they take and how they react; show it in what they do, never state it outright or quote these lines.';
    const lines = [];
    let size = head.length + 2;
    let left = 0;
    for (const b of list) {
        const line = bondLine(b, cfg);
        if (size + line.length + 1 > cfg.maxChars) { left++; continue; }
        lines.push(line);
        size += line.length + 1;
    }
    if (!lines.length) return { text: '', told: 0, left };
    return { text: `${head}\n${lines.join('\n')}]`, told: lines.length, left };
}

const listOf = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/**
 * How the game master records a change: a hidden note at the very end of
 * its reply. Short, and firm that most replies have none, that a change
 * needs a reason from the story, and that feelings fall as readily as they
 * rise (a model left alone only ever raises them).
 * @param {object} opts
 * @param {string[]} opts.people  whose feelings may be recorded (not the player)
 * @param {string} opts.player
 */
export function buildBondsRules({ people = [], player = 'the player', cfg }) {
    const names = feelingsOn(cfg).map(f => f.id);
    if (!names.length || !people.length) return '';
    const a = people[0], b = people.length > 1 ? people[1] : player;
    const f1 = names[0], f2 = names[names.length - 1];
    const example = f1 === f2 ? `${f1} -${cfg.step}` : `${f1} -${cfg.step}, ${f2} +${cfg.step}`;
    return `[RELATIONSHIP CHANGES: When something in this reply truly changes how one character feels about another (a betrayal, a rescue, a lie found out, a kindness that cost something, a line crossed), record it at the very end of your reply in a hidden HTML comment, one line per change, exactly in this form:\n<!--bonds\n${a} -> ${b}: ${example} | what happened, in a few words\n-->\nEach line is one-way: how the first person now feels about the second. The feelings are ${listOf(names)}. A step is +${cfg.step} or -${cfg.step}; only a moment that changes everything between them is +${cfg.bigStep} or -${cfg.bigStep}, and that line ends with "| big". End a line with "| passing" when it will blow over (a snapped word, a moment's irritation). Every line gives its reason, taken from what happened in this reply. Record only the feelings of ${listOf(people)}, toward each other or toward ${player}; never ${player}'s own feelings. Feelings fall as readily as they rise, and politeness, small talk and time passing change nothing. Most replies change nothing: then write no comment at all, never an empty one. The comment is not shown to the reader and replaces nothing: anything else you are required to output (a tracker or data block, for instance) still follows as usual.]`;
}

/** What one reply changed, for a small line under it: "Mara → Jack: trust ↓, resentment ↑ (he lied about the ledger)". */
export function describeChange(ch) {
    const moves = ch.deltas.map(d => `${d.id} ${d.delta > 0 ? '\u2191' : '\u2193'}${Math.abs(d.delta) > 1 ? '\u2191\u2193'[d.delta > 0 ? 0 : 1] : ''}`).join(', ');
    return `${ch.from} \u2192 ${ch.to}: ${moves} (${ch.reason.replace(/[.;]+$/, '')})`;
}
