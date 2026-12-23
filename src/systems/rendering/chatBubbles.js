/*
 * Doom's Enhancement Suite for SillyTavern — Chat bubbles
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
 * Chat Bubbles Rendering Module
 * Transforms AI messages into per-character chat bubbles with portraits.
 * Supports two visual styles: "discord" (full-width blocks) and "cards" (rounded cards).
 *
 * Works by parsing the rendered HTML inside .mes_text, splitting it into
 * narrator and dialogue segments, then re-rendering as styled bubbles.
 * Original HTML is preserved in a WeakMap keyed by the .mes_text element
 * for clean revert (a WeakMap entry is garbage-collected with the element,
 * unlike a data attribute which doubled every message's DOM footprint).
 */
import { extensionSettings } from '../../core/state.js';
import { getActiveCharacterColors, getActiveKnownCharacters, saveCharacterRosterChange, getActiveBubbleFills } from '../../core/persistence.js';
import { resolvePortrait, resolveFullPortrait, getCharacterList } from '../ui/portraitBar.js';
import { hexToRgb } from './sceneHeaders.js';
import { executeSlashCommandsOnChatInput } from '../../../../../../../scripts/slash-commands.js';
import { chat } from '../../../../../../../script.js';
import { isSyntheticTrackerMessage } from '../../utils/messageGuards.js';
import { stripGlintHtml } from './glintWords.js';
import { escapeHtml } from '../../utils/html.js';
import { parseTrackerJson } from '../../utils/trackerParse.js';
import { getEngine as getVoiceEngine, unlockVoicesAudio, isVoicesEnabled } from '../voices/voiceBoot.js';

/**
 * Extract character entries from characterThoughts data. Inlined here
 * (rather than imported from apiClient.js) to avoid the circular
 * dependency rendering → apiClient → rendering. Mirrors
 * parseCharacterEntriesFromThoughts() in apiClient.js — keep in sync
 * if that one's parsing changes.
 */
function _extractCharacterEntries(characterThoughtsData) {
    if (!characterThoughtsData) return [];
    try {
        // Memoized shared parse — read-only. Null (non-JSON) throws on the
        // property access below and lands in the legacy-text catch.
        const parsed = parseTrackerJson(characterThoughtsData);
        const arr = Array.isArray(parsed) ? parsed : (parsed.characters || []);
        return arr.filter(c => c && c.name && String(c.name).toLowerCase() !== 'unavailable');
    } catch {
        // Legacy text format fallback.
        const lines = String(characterThoughtsData).split('\n');
        const out = [];
        for (const line of lines) {
            if (line.trim().startsWith('- ')) {
                const name = line.trim().slice(2).trim();
                if (name && name.toLowerCase() !== 'unavailable') out.push({ name });
            }
        }
        return out;
    }
}

/**
 * Original (pre-bubble) HTML per .mes_text element. Entries disappear with
 * their element, so deleted/re-rendered messages never leak their HTML copy.
 */
const originalHtmlMap = new WeakMap();

/**
 * Clears all bubble bookkeeping for a .mes_text element WITHOUT restoring the
 * original HTML. Callers use this when SillyTavern has just re-rendered the
 * element with fresh content (render/edit/swipe), making the stored original
 * and the applied-style markers stale.
 * @param {HTMLElement} mesText
 */
export function clearBubbleState(mesText) {
    if (!mesText) return;
    originalHtmlMap.delete(mesText);
    mesText.removeAttribute('data-dooms-bubbles-applied');
    mesText.removeAttribute('data-dooms-bubbles-style');
    mesText.removeAttribute('data-dooms-bubbles-at');
}

// ─────────────────────────────────────────────
//  Helpers
// ─────────────────────────────────────────────

/** Strip HTML tags and return plain text */
function stripHtml(html) {
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    return tmp.textContent || tmp.innerText || '';
}

/**
 * True when an HTML fragment has something worth rendering: visible text, or
 * a media element (image / video / audio / iframe) that has no text content.
 */
function hasRenderableContent(html) {
    if (!html || !html.trim()) return false;
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    if ((tmp.textContent || '').trim()) return true;
    return !!tmp.querySelector('img, video, audio, iframe, picture, svg, canvas, object, embed');
}

/** Strip <font color> tags from HTML, keeping their inner content */
function stripFontColors(html) {
    return html.replace(/<\/?font[^>]*>/gi, '');
}

/**
 * Look up a character's assigned color from extensionSettings.characterColors.
 * Tries exact match first, then case-insensitive, then partial/substring match.
 */
function getAssignedColor(speakerName) {
    if (!speakerName) return null;
    const colors = getActiveCharacterColors();

    // 1. Exact match
    if (colors[speakerName]) return colors[speakerName];

    // 2. Case-insensitive match
    const lowerSpeaker = speakerName.toLowerCase();
    for (const [name, color] of Object.entries(colors)) {
        if (name.toLowerCase() === lowerSpeaker) return color;
    }

    // 3. Speaker name is contained in a stored name (e.g. "Sakura" matches "Sakura (Haruno)")
    //    or stored name is contained in speaker name
    for (const [name, color] of Object.entries(colors)) {
        const lowerName = name.toLowerCase();
        if (lowerName.includes(lowerSpeaker) || lowerSpeaker.includes(lowerName)) {
            return color;
        }
    }

    return null;
}

/**
 * Sync the color → speaker mapping from the AI's tracker output into
 * characterColors so the bubble splitter has an authoritative source
 * instead of guessing from surrounding narration.
 *
 * Design constraint learned the hard way (the test/auto-portraits version
 * of this trusted the AI and still misattributed): the tracker JSON is
 * written at the START of the reply, BEFORE the model has written any
 * dialogue — so its "color" field frequently doesn't match the font hex
 * actually used, or is a literal placeholder. Nothing here trusts the
 * model. Every registration is validated against the message itself:
 *
 *   1. VALIDATED JSON: an entry's "color" field is accepted only if that
 *      exact hex appears in the message's font tags and isn't already
 *      owned by someone else. A claim that doesn't match reality is
 *      discarded instead of poisoning the store.
 *   2. ELIMINATION: exactly one colorless present character + exactly one
 *      unowned font color in the message → they must be each other.
 *      Deterministic, no inference.
 *   3. ADJACENCY: for remaining unknowns, score each colorless candidate
 *      by how often their name appears in the narration immediately
 *      around that color's dialogue segments (other characters' dialogue
 *      is stripped from the windows first so quoted names don't vote).
 *      A unique best candidate wins; ties register nothing.
 *
 *   Existing assignments are NEVER overwritten — once a character has a
 *   color, this function only fills gaps. To deliberately reassign a
 *   color, do it through the Character Workshop or Roster.
 *
 * Called at parse time (both Together and Separate/External modes),
 * before any renderer runs.
 *
 * @param {string} messageText - the raw .mes string (contains <font> tags)
 * @param {string|object} characterThoughtsData - parsed/raw characterThoughts
 * @returns {number} number of (color, name) pairs registered this call
 */
export function harvestNewSpeakerColors(messageText, characterThoughtsData) {
    if (!characterThoughtsData) return 0;

    const colors = getActiveCharacterColors() || {};
    const presentChars = _extractCharacterEntries(characterThoughtsData);
    if (presentChars.length === 0) return 0;

    const HEX_RE = /^#[0-9a-fA-F]{6}$/;
    const registered = [];

    // Colors actually used in this message's font tags, first-appearance order.
    const messageColors = [];
    {
        const seen = new Set();
        const re = /<font\s+color=["']?(#[0-9a-fA-F]{6})["']?>/gi;
        let m;
        while ((m = re.exec(messageText || '')) !== null) {
            const c = m[1].toLowerCase();
            if (!seen.has(c)) { seen.add(c); messageColors.push(c); }
        }
    }
    if (messageColors.length === 0) return 0;
    const messageColorSet = new Set(messageColors);
    const ownedColors = new Set(Object.values(colors).filter(Boolean).map(c => String(c).toLowerCase()));

    // Case-insensitive ownership: the model drifts name casing between turns
    // ('Seraphina' vs 'seraphina'); an exact-key check would treat the
    // re-cased name as a NEW colorless character and register a duplicate
    // color under a second key. Resolve every name through the stored
    // canonical casing.
    const canonicalByLower = new Map(
        Object.keys(colors).map(k => [k.toLowerCase(), k])
    );
    const hasColor = (name) => {
        const canonical = canonicalByLower.get(String(name).toLowerCase());
        return canonical !== undefined && !!colors[canonical];
    };

    const colorlessNames = () => {
        const out = [];
        for (const entry of presentChars) {
            const name = entry && entry.name;
            if (name && typeof name === 'string' && !hasColor(name)) out.push(name);
        }
        return out;
    };
    const unownedColors = () => messageColors.filter(c => !ownedColors.has(c));
    const register = (name, color, how) => {
        colors[name] = color;
        canonicalByLower.set(String(name).toLowerCase(), name);
        ownedColors.add(color);
        registered.push(`${name} → ${color} (${how})`);
    };

    // ── 1. VALIDATED JSON ──
    for (const entry of presentChars) {
        const name = entry && entry.name;
        if (!name || typeof name !== 'string' || hasColor(name)) continue;
        const proposed = typeof entry.color === 'string' ? entry.color.trim().toLowerCase() : '';
        if (!HEX_RE.test(proposed)) continue;
        if (!messageColorSet.has(proposed)) continue;  // claim doesn't match the message — discard
        if (ownedColors.has(proposed)) continue;       // already someone else's color
        register(name, proposed, 'validated JSON');
    }

    // ── 2. ELIMINATION ──
    {
        const names = colorlessNames();
        const newColors = unownedColors();
        if (names.length === 1 && newColors.length === 1) {
            register(names[0], newColors[0], 'elimination');
        }
    }

    // ── 2b. DRIFT RECONCILIATION ──
    // A present character can end up stored under a hex the model never
    // writes: the model migrates them to a new color between turns, or DES
    // auto-assigned a palette color the model never saw. Their real dialogue
    // color then stays unowned forever (hasColor(name) shields them from
    // step 1) and every line falls through to the narration fallbacks.
    // When a present character's tracker claim matches a live font color
    // that nobody owns, their stored color appears nowhere in this message,
    // and the claim isn't a hex the user deliberately replaced
    // (previousColors), adopt the claim: bank the old hex (historical
    // messages keep attributing through the previous-color alias pass) and
    // re-point the character at the color actually voicing them.
    // Runs AFTER elimination on purpose: a genuinely-new colorless speaker
    // gets first claim on the message's unowned hex — the model's color
    // field is written before any dialogue and "frequently doesn't match"
    // (see above), so a colored-but-silent character's stale claim must not
    // steal the newcomer's color.
    {
        let known = {};
        try { known = getActiveKnownCharacters() || {}; } catch (e) {}
        const knownKeyByLower = new Map(Object.keys(known).map(k => [k.toLowerCase(), k]));
        for (const entry of presentChars) {
            const name = entry && entry.name;
            if (!name || typeof name !== 'string') continue;
            const canonical = canonicalByLower.get(String(name).toLowerCase());
            if (canonical === undefined || !colors[canonical]) continue;   // colorless → steps 1/2's job
            const current = String(colors[canonical]).toLowerCase();
            const proposed = typeof entry.color === 'string' ? entry.color.trim().toLowerCase() : '';
            if (!HEX_RE.test(proposed) || proposed === current) continue;
            if (!messageColorSet.has(proposed)) continue;   // claim must match live usage
            if (ownedColors.has(proposed)) continue;        // someone else's color
            if (messageColorSet.has(current)) continue;     // still voiced in stored color — no drift
            const kKey = knownKeyByLower.get(canonical.toLowerCase());
            const kEntry = kKey !== undefined ? known[kKey] : undefined;
            const prevList = kEntry && Array.isArray(kEntry.previousColors) ? kEntry.previousColors : [];
            if (prevList.some(c => String(c).toLowerCase() === proposed)) continue; // user replaced this hex on purpose
            if (kEntry && typeof kEntry === 'object') {
                if (!Array.isArray(kEntry.previousColors)) kEntry.previousColors = [];
                if (!kEntry.previousColors.some(c => String(c).toLowerCase() === current)) {
                    kEntry.previousColors.push(colors[canonical]);
                }
            }
            ownedColors.delete(current);
            register(canonical, proposed, 'drift reconciled');
        }
    }

    // ── 3. ADJACENCY ──
    {
        const names = colorlessNames();
        if (names.length > 0 && typeof messageText === 'string') {
            for (const color of unownedColors()) {
                const best = _bestAdjacentName(messageText, color, names.filter(n => !hasColor(n)));
                if (best && !hasColor(best)) register(best, color, 'adjacency');
            }
        }
    }

    if (registered.length === 0) return 0;

    try { saveCharacterRosterChange(); } catch (e) {
        console.warn('[Dooms Tracker] harvestNewSpeakerColors: save failed', e);
    }
    console.log(`[Dooms Tracker] Registered ${registered.length} new speaker color${registered.length === 1 ? '' : 's'}: ${registered.join(', ')}`);
    return registered.length;
}

/**
 * Find the candidate name most strongly adjacent to a color's dialogue
 * segments. For every `<font color=X>...</font>` span, the surrounding
 * narration (a window before the open tag and after the close tag, with
 * ALL font-tagged spans stripped so other characters' quoted dialogue
 * can't vote) is searched for candidate names. Mentions score 1, mentions
 * hugging the segment boundary (within 60 chars) score 3. Returns the
 * unique best candidate, or null on a tie / no signal.
 */
function _bestAdjacentName(messageText, color, candidateNames) {
    if (!candidateNames || candidateNames.length === 0) return null;
    // NOTE: no single-candidate shortcut. With ONE colorless character but
    // SEVERAL unowned colors (e.g. an untracked one-off NPC also speaking),
    // returning the lone candidate without evidence binds them to whichever
    // color the loop reaches first. Even a single candidate must score
    // adjacency > 0 near THIS color's segments to be registered.

    const WINDOW = 200;
    const NEAR = 60;
    const scores = new Map(candidateNames.map(n => [n, 0]));
    const stripFonts = (s) => s.replace(/<font\b[^>]*>[\s\S]*?<\/font>/gi, ' ').replace(/<[^>]+>/g, ' ');

    const openRe = new RegExp(`<font\\s+color=["']?${color.replace('#', '#?')}["']?>`, 'gi');
    let m;
    while ((m = openRe.exec(messageText)) !== null) {
        const before = stripFonts(messageText.slice(Math.max(0, m.index - WINDOW), m.index));
        const closeIdx = messageText.indexOf('</font>', m.index);
        const afterStart = closeIdx === -1 ? openRe.lastIndex : closeIdx + 7;
        const after = stripFonts(messageText.slice(afterStart, afterStart + WINDOW));
        for (const name of candidateNames) {
            const nameRe = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
            let nm;
            while ((nm = nameRe.exec(before)) !== null) {
                const dist = before.length - nm.index;
                scores.set(name, scores.get(name) + (dist <= NEAR ? 3 : 1));
            }
            while ((nm = nameRe.exec(after)) !== null) {
                scores.set(name, scores.get(name) + (nm.index <= NEAR ? 3 : 1));
            }
        }
    }

    let best = null, bestScore = 0, tie = false;
    for (const [name, score] of scores) {
        if (score > bestScore) { best = name; bestScore = score; tie = false; }
        else if (score === bestScore && score > 0) tie = true;
    }
    return (!tie && bestScore > 0) ? best : null;
}

/** Build a color → speaker-name lookup for the bubble splitter.
 *
 *  Includes every known character in the current chat — present AND
 *  off-screen — so a character keeps a consistent color even when they
 *  are not in this turn's scene (e.g. quoted in a flashback or speaking
 *  from elsewhere).
 *
 *  Collision handling: the AI sometimes reuses a color it previously
 *  assigned to an absent character for a brand-new on-screen speaker. To
 *  keep that from attributing the new speaker's lines to the absent
 *  character, we build the map in two passes — absent-but-known first,
 *  present second — so a present speaker's color overrides any absent
 *  character that happens to share it. Off-screen characters only own a
 *  color that no present character has claimed. */
function buildColorToSpeakerMap() {
    const map = new Map();
    const colors = getActiveCharacterColors();
    const list = getCharacterList();
    const knownNames = new Set(
        list.map(c => String(c?.name || '').toLowerCase()).filter(Boolean)
    );
    const presentNames = new Set(
        list.filter(c => c && c.present !== false)
            .map(c => String(c.name || '').toLowerCase())
            .filter(Boolean)
    );
    // Pass 0 (lowest priority): previous-color aliases. When a user
    // manually recolors a character in the Workshop/Roster, the replaced
    // hex is kept as an alias so HISTORICAL messages (whose font tags
    // still use the old color) keep attributing to that character. Any
    // current owner of the same hex overrides the alias in later passes.
    try {
        const known = getActiveKnownCharacters() || {};
        for (const [name, entry] of Object.entries(known)) {
            if (!entry || !Array.isArray(entry.previousColors)) continue;
            if (!knownNames.has(name.toLowerCase())) continue;
            for (const prev of entry.previousColors) {
                if (prev) map.set(String(prev).toLowerCase(), name);
            }
        }
    } catch (e) { /* aliases are best-effort */ }
    // Pass 1: absent-but-known characters in this chat (lower priority).
    for (const [name, color] of Object.entries(colors)) {
        if (!color) continue;
        const lower = name.toLowerCase();
        if (!knownNames.has(lower) || presentNames.has(lower)) continue;
        map.set(color.toLowerCase(), name);
    }
    // Pass 2: present characters override on a shared color.
    for (const [name, color] of Object.entries(colors)) {
        if (!color) continue;
        if (!presentNames.has(name.toLowerCase())) continue;
        map.set(color.toLowerCase(), name);
    }
    return map;
}

/** Build a set of known character names (lowercase → original).
 *  Also registers first-name shortcuts for multi-word names so that
 *  narration like "Sylvaine turned" matches "Sylvaine Moonwhisper". */
function buildNameLookup() {
    const map = new Map();

    function addName(name) {
        const lower = name.toLowerCase();
        if (!map.has(lower)) map.set(lower, name);
        // Add a single-word shortcut for multi-word names, skipping leading
        // articles: "Sylvaine Moonwhisper" → "sylvaine", "The Anthem" →
        // "anthem". Registering the article itself was catastrophic — "The"
        // passes the ≥3-char guard, and a \bthe\b shortcut matches virtually
        // every narration sentence near its end, so EVERY unknown-color
        // dialogue in a chat with any "The X" character was attributed to
        // that character by the narration fallbacks.
        const parts = name.split(/\s+/);
        if (parts.length > 1) {
            let idx = 0;
            while (idx < parts.length - 1 && /^(?:the|a|an)$/i.test(parts[idx])) idx++;
            const firstName = parts[idx].toLowerCase();
            // ≥ 3 chars to avoid "Mr", "Le", etc.
            if (firstName.length >= 3 && !map.has(firstName)) map.set(firstName, name);
        }
    }

    const chars = getCharacterList();
    for (const c of chars) {
        addName(c.name);
    }
    // Note: knownCharacters is intentionally NOT included here.
    // It contains characters from ALL chats (historically seen), which causes
    // unnamed NPCs (shopkeepers, guards, etc.) to be incorrectly attributed
    // to named characters who aren't even in the current scene.
    // getCharacterList() already returns both present and absent-but-known
    // characters for the current chat, which is the correct scope.
    return map;
}

/**
 * Per-message attribution context, set by parseMessageIntoBubbles for the
 * duration of one (synchronous) parse. Carries what detectSpeaker needs for
 * elimination and color-constrained name search:
 *   nameColor:        lowercase name → lowercase stored color
 *   colorlessPresent: present, non-user characters with no stored color
 *   newlyResolved:    color → name pairs resolved by elimination this parse,
 *                      persisted to characterColors after the parse completes
 */
let _attribCtx = null;

function buildAttributionContext() {
    const colors = getActiveCharacterColors() || {};
    // nameColors: lowercase name → Set of lowercase hexes the character has
    // EVER owned (current color + previous-color aliases from manual
    // recolors). Used by the allowed() constraint in detectSpeaker — a
    // character may claim any color they have owned, but never someone
    // else's, and an unknown color can't belong to someone who already has
    // their own.
    const nameColors = new Map();
    const addOwned = (name, color) => {
        if (!name || !color) return;
        const key = String(name).toLowerCase();
        if (!nameColors.has(key)) nameColors.set(key, new Set());
        nameColors.get(key).add(String(color).toLowerCase());
    };
    for (const [n, c] of Object.entries(colors)) addOwned(n, c);
    try {
        const known = getActiveKnownCharacters() || {};
        for (const [n, entry] of Object.entries(known)) {
            if (entry && Array.isArray(entry.previousColors)) {
                for (const prev of entry.previousColors) addOwned(n, prev);
            }
        }
    } catch (e) { /* aliases are best-effort */ }
    // "Colorless" means no CURRENT color — previous aliases don't count
    // (a character whose color was cleared is eligible for elimination).
    const hasCurrent = new Set(
        Object.entries(colors).filter(([, c]) => c).map(([n]) => n.toLowerCase())
    );
    const colorlessPresent = getCharacterList()
        .filter(c => c && c.present !== false && !c.isUser && c.name &&
            !hasCurrent.has(String(c.name).toLowerCase()))
        .map(c => c.name);
    return { nameColors, colorlessPresent, newlyResolved: new Map() };
}

// ─────────────────────────────────────────────
//  Parser — split .mes_text HTML into segments
// ─────────────────────────────────────────────

/**
 * Parse a .mes_text element's content into an ordered array of segments.
 * @param {HTMLElement} mesText - The .mes_text DOM element
 * @param {{messageId?: number, persist?: boolean}} [opts]
 *   messageId: the chat index being parsed. Needed because callers usually
 *     pass a DETACHED container, where closest('.mes') finds nothing.
 *   persist: false = read-only (TTS reads must never write colours).
 * @returns {Array<{type: string, speaker: string|null, color: string|null, html: string}>}
 */
function parseMessageIntoBubbles(mesText, opts = {}) {
    const persist = opts.persist !== false;
    const colorMap = buildColorToSpeakerMap();
    const nameLookup = buildNameLookup();
    _attribCtx = buildAttributionContext();
    // Which font hexes actually appear in THIS message — the allowed()
    // constraint only excludes a character when their reserved color is in
    // live use here; a stored color that isn't even present (e.g. a palette
    // auto-assign) must not disqualify them from narration matching.
    _attribCtx.messageColors = new Set(
        [...mesText.querySelectorAll('font[color]')]
            .map(f => String(f.getAttribute('color') || '').toLowerCase())
            .filter(c => /^#[0-9a-f]{6}$/.test(c))
    );
    // Elimination + persistence only make sense for the LATEST message —
    // historical messages are re-parsed with TODAY'S roster (chat change,
    // style switch, lazy off-screen application), and eliminating against
    // the current scene would bind an old one-off speaker's color to
    // whichever character happens to be colorless now, then persist it.
    {
        let mesId = Number.isInteger(opts.messageId) ? opts.messageId : NaN;
        if (!Number.isFinite(mesId)) {
            const mesEl = mesText.closest && mesText.closest('.mes');
            mesId = mesEl ? parseInt(mesEl.getAttribute('mesid'), 10) : NaN;
        }
        _attribCtx.isLatest = Number.isFinite(mesId) &&
            Array.isArray(chat) && mesId === chat.length - 1;
    }
    // Track colours resolved during this message so repeated dialogue by the
    // same character is correctly attributed even when narration in between
    // doesn't mention the character's name.
    const resolvedColors = new Map();

    // Clone so we can safely manipulate
    const clone = mesText.cloneNode(true);

    // Remove inline thoughts (they live in .mes_text but aren't part of the message)
    clone.querySelectorAll('.dooms-inline-thought').forEach(el => el.remove());
    // Remove any previously applied bubble wrappers (safety)
    clone.querySelectorAll('.dooms-bubbles').forEach(el => el.remove());

    const allSegments = [];
    const blocks = getTopLevelBlocks(clone);

    // Track block (paragraph) index on each segment so the renderer can
    // distinguish "consecutive same-speaker within one paragraph" (continuation,
    // visually merged) from "consecutive same-speaker across paragraphs" (new
    // bubble, visible border). Without this, a multi-paragraph narrator passage
    // collapses into a single visual bubble even though the parser emits one
    // segment per paragraph.
    try {
        let blockIdx = 0;
        for (const block of blocks) {
            const segs = parseBlockIntoSegments(block, colorMap, nameLookup, resolvedColors, allSegments);
            for (const s of segs) s._block = blockIdx;
            allSegments.push(...segs);
            blockIdx++;
        }

        // Persist any color → name pairs that elimination resolved during this
        // parse (high-confidence: there was exactly one possible speaker), so
        // the mapping survives into future messages and the next generation's
        // reserved-colors list. Fuzzy narration matches are NOT persisted.
        if (persist && _attribCtx && _attribCtx.newlyResolved.size > 0) {
            const colors = getActiveCharacterColors() || {};
            let wrote = false;
            for (const [color, name] of _attribCtx.newlyResolved) {
                if (!colors[name]) { colors[name] = color; wrote = true; }
            }
            if (wrote) {
                try { saveCharacterRosterChange(); } catch (e) { /* non-fatal */ }
            }
        }
    } finally {
        // Always clear — a throw mid-parse must not leak this message's
        // constraints into the next message's attribution.
        _attribCtx = null;
    }

    return mergeConsecutiveNarration(allSegments);
}

/**
 * Read-only speaker split for TTS (voices/segmenter.js). Same attribution
 * the bubbles use, but never writes colours or the roster's colour map.
 * @param {HTMLElement} container - a detached copy of the message HTML
 * @param {number} messageId
 * @returns {Array<{narrator: boolean, speaker: string|null, html: string}>}
 */
export function parseSegmentsForTts(container, messageId) {
    return parseMessageIntoBubbles(container, { messageId, persist: false })
        .map(seg => ({ narrator: seg.type === 'narrator', speaker: seg.speaker || null, html: seg.html }));
}

/**
 * Removes graphics blocks (the parts bubbles leave un-bubbled: content
 * between GFX_START/GFX_END comments, or styled boxes when "skip styled
 * divs" is on) so TTS doesn't read status boxes aloud.
 * @param {HTMLElement} container - a detached element; modified in place
 */
export function removeGfxBlocks(container) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_COMMENT);
    const markers = [];
    while (walker.nextNode()) markers.push(walker.currentNode);
    for (const start of markers) {
        if (!/\bGFX_START\b/i.test(start.nodeValue || '') || !start.parentNode) continue;
        let node = start.nextSibling;
        while (node && !(node.nodeType === Node.COMMENT_NODE && /\bGFX_END\b/i.test(node.nodeValue || ''))) {
            const next = node.nextSibling;
            node.remove();
            node = next;
        }
    }
    const cbs = extensionSettings.chatBubbleSettings || {};
    if (cbs.skipStyledDivs === false) return;
    container.querySelectorAll('div[style*="background"], div[style*="border"], div[style*="padding"]').forEach(div => {
        const style = div.getAttribute('style') || '';
        if ((style.includes('background') || style.includes('color')) &&
            (style.includes('padding') || style.includes('border') || style.includes('margin'))) {
            div.remove();
        }
    });
}

/**
 * Split a container into top-level blocks. A "block" is the unit that becomes
 * one chat bubble.
 *
 * Block boundaries we recognize:
 *   - <p>             — markdown's standard paragraph element
 *   - <br>            — both at the top level AND nested inside a <p> (the
 *                       common case when ST renders with simpleLineBreaks:
 *                       true, where every \n in the AI's reply becomes <br>
 *                       inside one giant <p>)
 *   - <div>           — block-level wrapper (we recurse so styled wrappers
 *                       don't swallow paragraphs)
 *   - \n\n in text    — unwrapped multi-paragraph plain text
 *
 * The walk descends into elements other than P/BR so nested paragraphs
 * inside a styled wrapper or inside a single <p> with <br>-separated lines
 * each become their own block.
 */
function getTopLevelBlocks(container) {
    const blocks = [];
    let pendingHtml = '';

    const flushPending = () => {
        const trimmed = pendingHtml.trim();
        if (hasRenderableContent(trimmed)) {
            const span = document.createElement('span');
            span.innerHTML = pendingHtml;
            blocks.push(span);
        }
        pendingHtml = '';
    };

    const walkNode = (node) => {
        for (const child of node.childNodes) {
            if (child.nodeType === Node.ELEMENT_NODE) {
                const tag = child.tagName;
                if (tag === 'BR') {
                    flushPending();
                } else if (tag === 'P') {
                    // Flush whatever was accumulating, then descend into the P
                    // so any <br> inside also creates block boundaries. If the
                    // P has no <br> descendants, the whole P becomes one block.
                    flushPending();
                    if (child.querySelector('br')) {
                        walkNode(child);
                        flushPending();
                    } else {
                        blocks.push(child);
                    }
                } else if (tag === 'DIV') {
                    // Recurse into divs (style wrappers etc) so nested
                    // paragraphs surface at this level.
                    flushPending();
                    walkNode(child);
                    flushPending();
                } else {
                    // Inline element — keep its outerHTML as part of the
                    // current accumulating block.
                    pendingHtml += child.outerHTML || child.textContent || '';
                }
            } else if (child.nodeType === Node.TEXT_NODE) {
                // Text content — split on \n\n (and treat single \n in unwrapped
                // text as a soft break too, since AI replies often use one
                // newline per paragraph).
                const text = child.textContent;
                const parts = text.split(/\n+/);
                for (let i = 0; i < parts.length; i++) {
                    pendingHtml += parts[i];
                    if (i < parts.length - 1) flushPending();
                }
            }
        }
    };

    walkNode(container);
    flushPending();
    return blocks;
}

/**
 * Parse a single block element into segments (narrator text vs character dialogue).
 * Uses a recursive walk so that <font color> tags nested inside <em>, <strong>,
 * <q>, <span>, etc. (from markdown rendering) are still found and extracted.
 */
function parseBlockIntoSegments(block, colorMap, nameLookup, resolvedColors, previousSegments) {
    const segments = [];
    const fontElements = block.querySelectorAll('font[color]');

    // No font tags at all → pure narrator block
    if (fontElements.length === 0) {
        const text = block.innerHTML.trim();
        if (hasRenderableContent(text)) {
            segments.push({ type: 'narrator', speaker: null, color: null, html: text });
        }
        return segments;
    }

    // Pre-build a Set of elements that contain font[color] descendants.
    // This avoids calling child.querySelector('font[color]') inside the recursive
    // walk (O(n²) → O(n) by doing one upfront pass instead of per-child queries).
    const fontAncestors = new Set();
    for (const font of fontElements) {
        let el = font.parentElement;
        while (el && el !== block) {
            fontAncestors.add(el);
            el = el.parentElement;
        }
    }

    // Recursively walk the DOM tree to find <font color> elements at any depth.
    // Elements that DON'T contain a <font color> descendant are kept as opaque
    // narration HTML.  Elements that DO contain one are descended into so we
    // can split around the <font> boundaries.
    const parts = []; // { type: 'font', node } | { type: 'text', html }

    function walkNodes(parent) {
        for (const child of parent.childNodes) {
            if (child.nodeType === Node.ELEMENT_NODE &&
                child.tagName === 'FONT' && child.getAttribute('color')) {
                parts.push({ type: 'font', node: child });
            } else if (child.nodeType === Node.TEXT_NODE) {
                const text = child.textContent;
                if (text) parts.push({ type: 'text', html: text });
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                if (fontAncestors.has(child)) {
                    walkNodes(child);
                } else {
                    parts.push({ type: 'text', html: child.outerHTML });
                }
            }
        }
    }

    walkNodes(block);

    // Convert the flat parts list into narrator / dialogue segments
    let currentNarrationHtml = '';

    for (const part of parts) {
        if (part.type === 'font') {
            // Flush accumulated narration
            const narrationText = currentNarrationHtml.trim();
            if (hasRenderableContent(narrationText)) {
                segments.push({ type: 'narrator', speaker: null, color: null, html: narrationText });
            }
            currentNarrationHtml = '';

            // Extract dialogue segment
            const fontColor = part.node.getAttribute('color');
            const dialogueHtml = part.node.innerHTML;
            // Combine previous message segments + segments from this block for cross-block search
            const allPrior = previousSegments ? [...previousSegments, ...segments] : segments;
            const speaker = detectSpeaker(fontColor, narrationText, block, colorMap, nameLookup, resolvedColors, allPrior);

            // Remember this colour→speaker mapping for later blocks in the same message
            if (speaker && fontColor) {
                resolvedColors.set(fontColor.toLowerCase(), speaker);
            }

            segments.push({
                type: 'dialogue',
                speaker: speaker,
                color: fontColor,
                html: dialogueHtml
            });
        } else {
            currentNarrationHtml += part.html;
        }
    }

    // Flush remaining narration
    const finalNarration = currentNarrationHtml.trim();
    if (hasRenderableContent(finalNarration)) {
        segments.push({ type: 'narrator', speaker: null, color: null, html: finalNarration });
    }

    return segments;
}

/**
 * Find the character name that appears closest to the END of a text string.
 * This ensures that when narration mentions multiple characters, we pick the
 * one mentioned right before the dialogue — not just whichever name happens
 * to iterate first in the Map.
 * @returns {string|null} The original character name or null
 */
function findClosestName(text, nameLookup, allowed = null) {
    if (!text) return null;
    const lower = text.toLowerCase();
    let bestPos = -1;
    let bestName = null;

    for (const [key, original] of nameLookup) {
        if (allowed && !allowed(original)) continue;
        const re = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
        let match;
        while ((match = re.exec(lower)) !== null) {
            if (match.index > bestPos) {
                bestPos = match.index;
                bestName = original;
            }
        }
    }
    return bestName;
}

/**
 * Detect which character is speaking based on font colour and surrounding text.
 */
function detectSpeaker(fontColor, precedingText, blockElement, colorMap, nameLookup, resolvedColors, previousSegments) {
    // Strategy 1: Direct colour-to-name match from extension settings (most reliable)
    if (fontColor) {
        const normalised = fontColor.toLowerCase();
        if (colorMap.has(normalised)) return colorMap.get(normalised);
    }

    // Strategy 2: Colour was already resolved earlier in this message
    // (same character speaking again, narration in between doesn't repeat their name)
    if (fontColor && resolvedColors) {
        const normalised = fontColor.toLowerCase();
        if (resolvedColors.has(normalised)) return resolvedColors.get(normalised);
    }

    // A speaker constraint shared by every strategy below: a color the AI
    // was told is RESERVED for character X can never belong to character Y.
    // So when resolving an UNKNOWN color, characters that already own a
    // DIFFERENT color are excluded from consideration. Without this, the
    // narration fallbacks happily attribute a new character's dialogue to
    // whichever existing character is mentioned nearby — the original
    // "new character shows up as someone else" bug.
    const allowed = (name) => {
        if (!fontColor || !_attribCtx) return true;
        const owned = _attribCtx.nameColors.get(String(name).toLowerCase());
        if (!owned || owned.size === 0 || owned.has(fontColor.toLowerCase())) return true;
        // Exclusion is only justified when the character's reserved color is
        // actually IN USE in this message (they're being voiced elsewhere in
        // their own color, so this other color can't be them). A stored color
        // that doesn't appear here at all — e.g. the portrait bar's palette
        // auto-assign for a brand-new character — must not disqualify them,
        // or new characters become permanently "Unknown".
        const inUse = _attribCtx.messageColors
            ? [...owned].some(c => _attribCtx.messageColors.has(c))
            : true;
        return !inUse;
    };

    // Strategy 2.5: Elimination — if exactly one present character has no
    // stored color (and hasn't already claimed a different color in this
    // message), an unknown color can only be theirs. Deterministic; also
    // recorded for persistence so the mapping sticks for future messages.
    // LATEST MESSAGE ONLY: historical messages are re-parsed with today's
    // roster (chat change / style switch / lazy application), and eliminating
    // an old one-off speaker's color against whoever is colorless NOW would
    // persist a wrong pair into the permanent store.
    if (fontColor && _attribCtx && _attribCtx.isLatest) {
        const normalised = fontColor.toLowerCase();
        const claimed = new Set(
            [...resolvedColors.values()].map(n => String(n).toLowerCase())
        );
        const candidates = _attribCtx.colorlessPresent.filter(
            n => !claimed.has(String(n).toLowerCase())
        );
        if (candidates.length === 1) {
            _attribCtx.newlyResolved.set(normalised, candidates[0]);
            return candidates[0];
        }
    }

    // Strategy 3: Search for the character name closest to the END of the
    // preceding narration text (the name mentioned right before dialogue
    // is most likely the speaker, even if other characters are mentioned earlier)
    const searchText = (precedingText || '');
    if (searchText.trim()) {
        const found = findClosestName(searchText, nameLookup, allowed);
        if (found) return found;
    }

    // Strategy 4: Search the block's narration text (excluding dialogue
    // inside <font> tags) for the closest name to the end.
    // We strip font-tagged content first so that character names mentioned
    // INSIDE dialogue don't get falsely attributed as the speaker.
    const blockClone = blockElement.cloneNode(true);
    blockClone.querySelectorAll('font[color]').forEach(el => el.remove());
    const narrationOnlyText = (blockClone.textContent || '');
    const found = findClosestName(narrationOnlyText, nameLookup, allowed);
    if (found) return found;

    // Strategy 5: Search backwards through RECENT segments in this message
    // for the nearest character name mention (handles cross-block references
    // where the character is named in earlier narration but not in this block).
    // Limited to the last 3 segments to avoid distant mentions claiming
    // nearby unnamed NPC dialogue.
    if (previousSegments && previousSegments.length > 0) {
        const searchStart = Math.max(0, previousSegments.length - 3);
        for (let i = previousSegments.length - 1; i >= searchStart; i--) {
            const segText = stripHtml(previousSegments[i].html);
            const segFound = findClosestName(segText, nameLookup, allowed);
            if (segFound) return segFound;
        }
    }

    // Strategy 6: Only one character is in the scene — it must be them
    // (falls through to null if multiple characters or none)
    if (nameLookup.size === 1) {
        const [, name] = nameLookup.entries().next().value;
        return name;
    }

    return null; // Unknown speaker
}

/**
 * Merge consecutive narrator segments into one so we don't get fragmented blocks.
 */
/**
 * Merge consecutive narrator segments, but only within the same paragraph.
 * Short fragments (single <br>-separated lines from the same block) get merged,
 * but separate paragraphs (<p>/<div> blocks) stay as individual bubbles.
 * This prevents giant walls of narration text in a single bubble.
 */
function mergeConsecutiveNarration(segments) {
    // Don't merge — each paragraph from the parser stays as its own bubble.
    // This gives visual breathing room to long narration passages.
    return segments;
}

// ─────────────────────────────────────────────
//  Avatar HTML helper
// ─────────────────────────────────────────────

function getAvatarHtml(speakerName, prefix) {
    if (!speakerName) {
        // Narrator
        return `<div class="${prefix}-avatar-letter">\u{1F4D6}</div>`;
    }

    // Use resolvePortrait (cropped npcAvatars / ST thumbnails) instead of
    // resolveFullPortrait (raw character card images) — the cropped versions
    // are portrait-oriented and look much better in small bubble avatars.
    const portraitSrc = resolvePortrait(speakerName);
    const emoji = getActiveKnownCharacters()[speakerName]?.emoji || '\u{1F464}';

    if (portraitSrc) {
        return `<img src="${escapeHtml(portraitSrc)}" alt="${escapeHtml(speakerName)}"
                     onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" />
                <div class="${prefix}-avatar-letter" style="display:none;">${emoji}</div>`;
    }

    return `<div class="${prefix}-avatar-letter">${emoji}</div>`;
}

// ─────────────────────────────────────────────
//  Discord-style Renderer (Mockup 2)
// ─────────────────────────────────────────────

function renderDiscordBubbles(segments) {
    if (!segments.length) return '';
    let lastSpeaker = null;
    let lastBlock = -1;
    const cbs = extensionSettings.chatBubbleSettings || {};
    const showAvatars = cbs.showAvatars !== false;
    const showAuthorNames = cbs.showAuthorNames !== false;
    const showNarratorLabel = cbs.showNarratorLabel !== false;
    const noAvatarsClass = showAvatars ? '' : ' dooms-bubbles--no-avatars';

    const html = segments.map((seg, index) => {
        const isNarrator = seg.type === 'narrator';
        const speaker = isNarrator ? '__narrator__' : (seg.speaker || '__unknown__');
        const displayName = isNarrator ? 'Narrator' : (seg.speaker || 'Unknown');
        // Continuation only if same speaker AND same paragraph block. A
        // paragraph boundary always promotes the next segment to new-speaker
        // styling so the user sees a visible bubble break.
        const isContinuation = speaker === lastSpeaker && seg._block === lastBlock;
        lastSpeaker = speaker;
        lastBlock = seg._block;

        const assignedColor = seg.speaker && getAssignedColor(seg.speaker);
        const color = seg.color || assignedColor || '';
        const borderStyle = bubbleStyle(color, seg.speaker);
        const textStyle = color ? ` style="color: ${escapeHtml(color)}"` : '';

        const typeClass = isNarrator ? 'dooms-bubble-narrator' :
            (seg.speaker ? 'dooms-bubble-character' : 'dooms-bubble-unknown');
        const contClass = isContinuation ? 'dooms-bubble-continuation' : 'dooms-bubble-new-speaker';

        // Inline avatar: new-speaker dialogue gets an avatar, continuation gets
        // a spacer, narrator gets nothing.
        //
        // The avatar goes INSIDE the content column (where it floats) rather
        // than beside it. As a flex sibling it owned its own column, so a
        // message longer than the portrait left a tall empty gutter under the
        // portrait and squeezed the text into a narrow strip. Floated inside
        // the text flow, the text runs alongside the portrait and then wraps
        // underneath it at full width once it clears the bottom.
        //
        // The continuation spacer stays a flex sibling: it has no height to
        // float and its only job is holding the indent that keeps continuation
        // text aligned with the first bubble's text (spacer + flex gap ==
        // avatar width + float margin).
        let avatarContent = '';
        let spacerContent = '';
        if (!isNarrator && !isContinuation && seg.speaker) {
            avatarContent = `<div class="dooms-bubble-avatar">${getAvatarHtml(seg.speaker, 'dooms-bubble')}</div>`;
        } else if (!isNarrator && isContinuation) {
            spacerContent = '<div class="dooms-bubble-avatar-spacer"></div>';
        }

        const showHeader = !isContinuation && showAuthorNames && (!isNarrator || showNarratorLabel);
        const headerContent = showHeader ? `
            <div class="dooms-bubble-header">
                <span class="dooms-bubble-author">${escapeHtml(displayName)}</span>
            </div>` : '';

        const textHtml = stripFontColors(seg.html);
        const ttsButton = `<button class="dooms-bubble-tts" title="Read from here"><i class="fa-solid fa-bullhorn"></i></button>`;

        return `<div class="dooms-bubble ${typeClass} ${contClass}" data-segment-index="${index}" data-speaker="${escapeHtml(seg.speaker || '')}"${borderStyle}>
            ${spacerContent}
            <div class="dooms-bubble-content">
                ${avatarContent}
                ${headerContent}
                <div class="dooms-bubble-text"${textStyle}>${textHtml}</div>
                ${ttsButton}
            </div>
        </div>`;
    }).join('');

    return `<div class="dooms-bubbles dooms-bubbles-discord${noAvatarsClass}">${html}</div>`;
}

function renderDiscordUserBubble(html) {
    return `<div class="dooms-bubbles dooms-bubbles-discord">
        <div class="dooms-bubble dooms-bubble-user dooms-bubble-new-speaker">
            <div class="dooms-bubble-content">
                <div class="dooms-bubble-text">${html}</div>
            </div>
        </div>
    </div>`;
}

// ─────────────────────────────────────────────
//  Card-style Renderer (Mockup 3)
// ─────────────────────────────────────────────

function renderCardBubbles(segments) {
    if (!segments.length) return '';
    let lastSpeaker = null;
    let lastBlock = -1;
    const cbs = extensionSettings.chatBubbleSettings || {};
    const showAvatars = cbs.showAvatars !== false;
    const showAuthorNames = cbs.showAuthorNames !== false;
    const showNarratorLabel = cbs.showNarratorLabel !== false;
    const noAvatarsClass = showAvatars ? '' : ' dooms-bubbles--no-avatars';

    const html = segments.map((seg, index) => {
        const isNarrator = seg.type === 'narrator';
        const speaker = isNarrator ? '__narrator__' : (seg.speaker || '__unknown__');
        const displayName = isNarrator ? 'Narrator' : (seg.speaker || 'Unknown');
        // Continuation only if same speaker AND same paragraph block.
        const isContinuation = speaker === lastSpeaker && seg._block === lastBlock;
        lastSpeaker = speaker;
        lastBlock = seg._block;

        const assignedColor = seg.speaker && getAssignedColor(seg.speaker);
        const color = seg.color || assignedColor || '';
        const borderStyle = bubbleStyle(color, seg.speaker);
        const textStyle = color ? ` style="color: ${escapeHtml(color)}"` : '';
        const typeClass = isNarrator ? 'dooms-card-narrator' :
            (seg.speaker ? 'dooms-card-character' : 'dooms-card-unknown');
        const contClass = isContinuation ? 'dooms-card-continuation' : 'dooms-card-new-speaker';
        const roleLabel = isNarrator ? 'Narration' : 'Speaking';
        const roleClass = isNarrator ? 'dooms-card-role-narrator' : 'dooms-card-role-character';

        // Inline avatar: new-speaker gets avatar, continuation gets spacer,
        // narrator gets nothing. Avatar floats inside the body for text
        // wrap-around — see the Discord renderer above for the rationale.
        let avatarContent = '';
        let spacerContent = '';
        if (!isNarrator && !isContinuation && seg.speaker) {
            avatarContent = `<div class="dooms-card-avatar">${getAvatarHtml(seg.speaker, 'dooms-card')}</div>`;
        } else if (!isNarrator && isContinuation) {
            spacerContent = '<div class="dooms-card-avatar-spacer"></div>';
        }

        // Only show header on new speaker, same as discord
        const showHeader = !isContinuation && showAuthorNames && (!isNarrator || showNarratorLabel);
        const roleBadge = !isNarrator ? `<span class="dooms-card-role ${roleClass}">${roleLabel}</span>` : '';
        const headerHtml = showHeader ? `
                <div class="dooms-card-header">
                    <span class="dooms-card-author">${escapeHtml(displayName)}</span>
                    ${roleBadge}
                </div>` : '';

        const ttsButton = `<button class="dooms-bubble-tts" title="Read from here"><i class="fa-solid fa-bullhorn"></i></button>`;

        return `<div class="dooms-card ${typeClass} ${contClass}" data-segment-index="${index}" data-speaker="${escapeHtml(seg.speaker || '')}"${borderStyle}>
            ${spacerContent}
            <div class="dooms-card-body">
                ${avatarContent}
                ${headerHtml}
                <div class="dooms-card-text"${textStyle}>${stripFontColors(seg.html)}</div>
                ${ttsButton}
            </div>
        </div>`;
    }).join('');

    return `<div class="dooms-bubbles dooms-bubbles-cards${noAvatarsClass}">${html}</div>`;
}

function renderCardUserBubble(html) {
    return `<div class="dooms-bubbles dooms-bubbles-cards">
        <div class="dooms-card dooms-card-user">
            <div class="dooms-card-body">
                <div class="dooms-card-text">${html}</div>
            </div>
        </div>
    </div>`;
}

// ─────────────────────────────────────────────
//  Apply / Revert
// ─────────────────────────────────────────────
export function applyChatBubbles(messageElement, style) {
    if (!style || style === 'off') return;

    // Skip GuidedGenerations' synthetic tracker/note messages — bubble
    // styling on their <details> markup garbles GG's tracker UI.
    // Belt-and-suspenders: callers also guard, but applyAllChatBubbles
    // iterates the whole DOM and could hit one without checking.
    const mesIdAttr = messageElement.getAttribute && messageElement.getAttribute('mesid');
    const parseOpts = {};
    if (mesIdAttr) {
        const idx = parseInt(mesIdAttr, 10);
        if (Number.isFinite(idx)) parseOpts.messageId = idx;
        if (Number.isFinite(idx) && Array.isArray(chat)) {
            if (isSyntheticTrackerMessage(chat[idx])) return;
        }
    }

    const mesText = messageElement.querySelector('.mes_text');
    if (!mesText) return;

    const isUser = messageElement.getAttribute('is_user') === 'true';

    // Check if already processed with this style
    const currentStyle = mesText.getAttribute('data-dooms-bubbles-style');
    if (currentStyle === style) return;

    // If processed with a different style, revert first
    if (currentStyle) {
        revertSingleMessage(mesText);
    }

    // Store original HTML for clean revert. Glint Words spans are display
    // only, so the copy (rebuilt from, and restored before a Continue)
    // leaves them out; the glint pass re-wraps the bubbles afterwards.
    if (!originalHtmlMap.has(mesText)) {
        originalHtmlMap.set(mesText, stripGlintHtml(mesText.innerHTML));
    }
    const originalHtml = originalHtmlMap.get(mesText);

    mesText.setAttribute('data-dooms-bubbles-applied', 'true');
    mesText.setAttribute('data-dooms-bubbles-style', style);
    // When the bubbles were built: Glint Words waits for this before playing
    // a new message's entrances, so the bubble rewrite can't cut them off.
    mesText.setAttribute('data-dooms-bubbles-at', String(Date.now()));

    if (isUser) {
        mesText.innerHTML = style === 'discord'
            ? renderDiscordUserBubble(originalHtml)
            : renderCardUserBubble(originalHtml);
        return;
    }

    // Clone the original HTML to work with
    const tempContainer = document.createElement('div');
    tempContainer.innerHTML = originalHtml;

    const cbs = extensionSettings.chatBubbleSettings || {};
    const skipStyledDivs = cbs.skipStyledDivs !== false;

    const childNodes = Array.from(tempContainer.childNodes);
    const hasGfxMarkers = childNodes.some(node =>
        node.nodeType === Node.COMMENT_NODE &&
        /\bGFX_START\b/i.test(node.nodeValue || '')
    );

    // Split HTML into "html" and "gfx" parts.
    // Primary signal: explicit <!-- GFX_START --> ... <!-- GFX_END --> markers.
    // Fallback signal: style heuristic for presets that don't emit markers.
    const parts = [];
    const serializeNodes = (nodes) => {
        const wrapper = document.createElement('div');
        for (const node of nodes) {
            wrapper.appendChild(node.cloneNode(true));
        }
        return wrapper.innerHTML;
    };

    if (hasGfxMarkers) {

        let inGfxBlock = false;
        let pendingNodes = [];
        let gfxNodes = [];

        const flushPending = () => {
            if (pendingNodes.length === 0) return;
            const html = serializeNodes(pendingNodes);
            if (html.trim()) {
                parts.push({ type: 'html', content: html });
            }
            pendingNodes = [];
        };

        const flushGfx = () => {
            if (gfxNodes.length === 0) return;
            const html = serializeNodes(gfxNodes);
            if (html.trim()) {
                parts.push({ type: 'gfx', content: html });
            }
            gfxNodes = [];
        };

        for (const node of childNodes) {
            if (node.nodeType === Node.COMMENT_NODE) {
                const comment = node.nodeValue || '';

                if (/\bGFX_START\b/i.test(comment)) {
                    flushPending();
                    inGfxBlock = true;
                    continue;
                }

                if (/\bGFX_END\b/i.test(comment)) {
                    flushGfx();
                    inGfxBlock = false;
                    continue;
                }
            }

            if (inGfxBlock) {
                gfxNodes.push(node);
            } else {
                pendingNodes.push(node);
            }
        }

        // Gracefully handle malformed input where GFX_END is missing.
        if (inGfxBlock) {
            flushGfx();
        }
        flushPending();
    } else if (skipStyledDivs) {
        // Fallback: detect likely GFX divs by inline style patterns.
        const gfxDivs = Array.from(tempContainer.querySelectorAll('div[style*="background"], div[style*="border"], div[style*="padding"]')).filter(div => {
            const style = div.getAttribute('style') || '';
            return (style.includes('background') || style.includes('color')) &&
                (style.includes('padding') || style.includes('border') || style.includes('margin'));
        });

        // If no GFX blocks found, process normally
        if (gfxDivs.length === 0) {
            const segments = parseMessageIntoBubbles(tempContainer, parseOpts);

            const bubblesHtml = style === 'discord'
                ? renderDiscordBubbles(segments)
                : renderCardBubbles(segments);

            const thoughts = mesText.querySelectorAll('.dooms-inline-thought');
            const thoughtsHtml = Array.from(thoughts).map(t => t.outerHTML).join('');

            mesText.innerHTML = bubblesHtml + thoughtsHtml;
            return;
        }

        // Walk top-level child nodes so duplicate GFX div HTML is handled correctly.
        const gfxDivSet = new Set(gfxDivs);
        let pendingNodes = [];

        const flushPending = () => {
            if (pendingNodes.length === 0) return;
            const html = serializeNodes(pendingNodes);
            if (html.trim()) {
                parts.push({ type: 'html', content: html });
            }
            pendingNodes = [];
        };

        for (const child of childNodes) {
            if (gfxDivSet.has(child)) {
                flushPending();
                parts.push({ type: 'gfx', content: child.outerHTML });
            } else {
                pendingNodes.push(child);
            }
        }
        flushPending();
    } else {
        const segments = parseMessageIntoBubbles(tempContainer, parseOpts);

        const bubblesHtml = style === 'discord'
            ? renderDiscordBubbles(segments)
            : renderCardBubbles(segments);

        const thoughts = mesText.querySelectorAll('.dooms-inline-thought');
        const thoughtsHtml = Array.from(thoughts).map(t => t.outerHTML).join('');

        mesText.innerHTML = bubblesHtml + thoughtsHtml;
        return;
    }

    // Process each part
    const finalParts = [];

    for (const part of parts) {
        if (part.type === 'gfx') {
            // GFX block: render as-is with NO bubble wrapper
            finalParts.push(part.content);
        } else {
            // HTML section: apply bubbles
            const div = document.createElement('div');
            div.innerHTML = part.content;
            const segments = parseMessageIntoBubbles(div, parseOpts);

            const bubblesHtml = style === 'discord'
                ? renderDiscordBubbles(segments)
                : renderCardBubbles(segments);

            finalParts.push(bubblesHtml);
        }
    }

    // Combine all parts
    let finalHtml = finalParts.join('');

    // Preserve inline thoughts
    const thoughts = mesText.querySelectorAll('.dooms-inline-thought');
    const thoughtsHtml = Array.from(thoughts).map(t => t.outerHTML).join('');

    mesText.innerHTML = finalHtml + thoughtsHtml;
}

/**
 * Revert a single message to its original HTML.
 */
function revertSingleMessage(mesText) {
    const original = originalHtmlMap.get(mesText);
    if (original !== undefined) {
        mesText.innerHTML = original;
    }
    clearBubbleState(mesText);
}

/**
 * Shared IntersectionObserver for lazy chat-bubble application.
 * Created once, reused across calls to applyAllChatBubbles().
 * @type {IntersectionObserver|null}
 */
let _bubbleObserver = null;

/**
 * Disconnect and discard the current bubble observer (if any).
 * Called when bubbles are reverted or on chat change before re-observing.
 */
function _teardownBubbleObserver() {
    if (_bubbleObserver) {
        _bubbleObserver.disconnect();
        _bubbleObserver = null;
    }
}

/**
 * Apply bubbles to ALL messages in the chat.
 *
 * Visible messages are processed immediately; off-screen messages are
 * deferred via an IntersectionObserver so the main thread isn't blocked
 * on large chats (perf fix).
 */
export function applyAllChatBubbles() {
    const style = extensionSettings.chatBubbleMode;
    if (!style || style === 'off') return;

    // Tear down any prior observer so we don't double-process
    _teardownBubbleObserver();

    const chatContainer = document.querySelector('#chat');
    if (!chatContainer) return;

    const messages = chatContainer.querySelectorAll('.mes');
    if (messages.length === 0) return;

    // Defer to next animation frame so we don't block the triggering event
    requestAnimationFrame(() => {
        const viewTop = 0;
        const viewBottom = window.innerHeight;

        const deferred = [];

        for (const msg of messages) {
            const rect = msg.getBoundingClientRect();
            // Visible (with generous margin) — apply now
            if (rect.bottom >= viewTop - 200 && rect.top <= viewBottom + 200) {
                applyChatBubbles(msg, style);
            } else {
                deferred.push(msg);
            }
        }

        // Lazy-apply to off-screen messages as they scroll into view
        if (deferred.length > 0) {
            _bubbleObserver = new IntersectionObserver((entries, obs) => {
                const currentStyle = extensionSettings.chatBubbleMode;
                if (!currentStyle || currentStyle === 'off') {
                    obs.disconnect();
                    return;
                }
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        applyChatBubbles(entry.target, currentStyle);
                        obs.unobserve(entry.target);
                    }
                }
            }, { rootMargin: '300px 0px' });

            for (const msg of deferred) {
                _bubbleObserver.observe(msg);
            }
        }
    }); // end requestAnimationFrame
}

/**
 * Revert the last AI message's bubbles back to original HTML.
 * Must be called BEFORE SillyTavern starts a Continue/generation so it
 * reads clean HTML instead of bubble-wrapped DOM with stripped font tags.
 */
export function revertLastMessageBubbles() {
    const lastMes = document.querySelector('#chat .mes:last-child');
    if (!lastMes) return;
    const mesText = lastMes.querySelector('.mes_text[data-dooms-bubbles-applied]');
    if (mesText) {
        revertSingleMessage(mesText);
    }
}

/**
 * Revert ALL messages in the chat to original HTML.
 */
export function revertAllChatBubbles() {
    // Stop observing any pending off-screen messages
    _teardownBubbleObserver();
    const processed = document.querySelectorAll('#chat .mes .mes_text[data-dooms-bubbles-applied]');
    for (const mesText of processed) {
        revertSingleMessage(mesText);
    }
}

/**
 * Handle the chat bubble mode setting changing.
 */
export function onChatBubbleModeChanged(oldMode, newMode) {
    if (oldMode === newMode) return;

    if (newMode === 'off') {
        revertAllChatBubbles();
    } else {
        // Revert first (in case switching between discord ↔ cards)
        revertAllChatBubbles();
        applyAllChatBubbles();
    }
}

/**
 * Update avatar images in existing chat bubbles without a full re-render.
 * Called when expression portraits change so bubble avatars stay in sync.
 */
export function refreshBubbleAvatars() {
    const avatars = document.querySelectorAll('.dooms-bubble-avatar img, .dooms-card-avatar img');
    for (const img of avatars) {
        const bubble = img.closest('[data-speaker]');
        if (!bubble) continue;
        const speaker = bubble.getAttribute('data-speaker');
        if (!speaker) continue;
        const newSrc = resolvePortrait(speaker);
        if (newSrc && img.src !== newSrc) {
            img.src = newSrc;
        }
    }
}

/**
 * Apply chat bubble CSS custom properties to :root for live theming.
 * Called when chatBubbleSettings change so the CSS vars update in real-time.
 */
// ─────────────────────────────────────────────
//  Character fill — the bubble in the speaker's colour, the words opposite
// ─────────────────────────────────────────────

/**
 * Parses a CSS colour into [r, g, b]. Hex (#rgb, #rrggbb) and rgb()/rgba()
 * are what dialogue colours are stored as; anything else returns null.
 * @param {string} c
 * @returns {number[]|null}
 */
function parseColorRgb(c) {
    const v = String(c || '').trim();
    let m = v.match(/^#([0-9a-f]{3})$/i);
    if (m) return m[1].split('').map(x => parseInt(x + x, 16));
    m = v.match(/^#([0-9a-f]{6})/i);
    if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
    m = v.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
    if (m) return [1, 2, 3].map(i => Number(m[i]));
    return null;
}

/**
 * The text colour for a bubble filled with `color`: the opposite hue, kept
 * saturated, light on a dark fill and dark on a light one. Blue gives a
 * warm yellow, red gives cyan.
 * @param {string} color - the speaker's dialogue colour
 * @returns {string|null} a CSS colour, or null when the colour can't be read
 */
export function contrastInkFor(color) {
    const hsl = contrastInkHsl(color);
    return hsl ? `hsl(${hsl.h} ${hsl.s}% ${hsl.l}%)` : null;
}

/**
 * The same contrast colour as a hex string, for a colour input.
 * @param {string} color
 * @returns {string|null} '#rrggbb' or null when the colour cannot be read
 */
export function contrastInkHex(color) {
    const hsl = contrastInkHsl(color);
    if (!hsl) return null;
    const s = hsl.s / 100, l = hsl.l / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hsl.h / 60) % 2) - 1));
    const m = l - c / 2;
    const seg = Math.floor(hsl.h / 60) % 6;
    const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][seg];
    const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
    return `#${to(r)}${to(g)}${to(b)}`;
}

/**
 * The opposite hue of a colour, light on a dark colour and dark on a light
 * one, as HSL parts.
 * @param {string} color
 * @returns {{h:number, s:number, l:number}|null}
 */
function contrastInkHsl(color) {
    const rgb = parseColorRgb(color);
    if (!rgb) return null;
    const [r, g, b] = rgb.map(x => x / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0, sat = 0;
    if (max !== min) {
        const d = max - min;
        sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
        else if (max === g) h = ((b - r) / d + 2) * 60;
        else h = ((r - g) / d + 4) * 60;
    }
    const lin = (x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
    const luminance = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const darkFill = luminance < 0.36;
    const hue = Math.round((h + 180) % 360);
    const s = Math.round(Math.max(sat * 100, 65));
    return { h: hue, s, l: darkFill ? 88 : 16 };
}

/**
 * A speaker's Bubble Fill entry (Workshop → Appearance → Dialogue color),
 * matched the way colours are: exact, then case-insensitive. The stored
 * value is `true` (fill in the dialogue colour, words in its opposite) or
 * `{ fill, ink }` with either colour chosen by the user; an empty one
 * means "auto".
 * @param {string} speaker
 * @returns {{fill: string, ink: string}|null} null when the fill is off
 */
export function bubbleFillFor(speaker) {
    if (!speaker) return null;
    let fills;
    try { fills = getActiveBubbleFills(); } catch (_) { return null; }
    if (!fills) return null;
    // Matched the way getAssignedColor matches: exact, then case-insensitive,
    // then either name contained in the other, so a speaker who gets the
    // colour gets the fill too.
    let entry = fills[speaker];
    if (entry === undefined) {
        const lower = speaker.toLowerCase();
        const names = Object.keys(fills).filter(n => fills[n]);
        const key = names.find(n => n.toLowerCase() === lower)
            || names.find(n => { const ln = n.toLowerCase(); return ln.includes(lower) || lower.includes(ln); });
        entry = key ? fills[key] : undefined;
    }
    if (!entry) return null;
    if (entry === true) return { fill: '', ink: '' };
    return { fill: typeof entry.fill === 'string' ? entry.fill : '', ink: typeof entry.ink === 'string' ? entry.ink : '' };
}

/**
 * Inline style for the bubble element: its dialogue colour as the left
 * border, plus the fill variables when the speaker has Bubble Fill on.
 * The fill is the chosen colour or else the dialogue colour; the ink is
 * the chosen colour or else the fill's contrast.
 * @param {string} color
 * @param {string} speaker
 * @returns {string} ` style="..."` or ''
 */
function bubbleStyle(color, speaker) {
    const parts = [];
    if (color) parts.push(`border-left-color: ${escapeHtml(color)}`);
    const entry = bubbleFillFor(speaker);
    if (entry) {
        const fill = entry.fill || color;
        const ink = entry.ink || (fill ? contrastInkFor(fill) : null);
        if (fill && ink) parts.push(`--cb-fill: ${escapeHtml(fill)}`, `--cb-ink: ${escapeHtml(ink)}`);
    }
    return parts.length ? ` style="${parts.join('; ')}"` : '';
}

export function applyChatBubbleSettings() {
    const s = extensionSettings.chatBubbleSettings || {};
    const root = document.documentElement;

    // Colors
    root.style.setProperty('--cb-narrator-color', s.narratorTextColor || '#999999');
    root.style.setProperty('--cb-unknown-color', s.unknownSpeakerColor || '#aaaaaa');
    root.style.setProperty('--cb-accent', s.accentColor || '#e94560');
    root.style.setProperty('--cb-narrator-font-style', (s.narratorItalic !== false) ? 'italic' : 'normal');

    // Background tint — decompose into RGB for rgba()
    const tintRgb = hexToRgb(s.backgroundTint || '#1a1a2e');
    root.style.setProperty('--cb-bg-tint-rgb', tintRgb);
    root.style.setProperty('--cb-bg-opacity', String((s.backgroundOpacity ?? 5) / 100));

    // Sizing
    root.style.setProperty('--cb-font-size', `${(s.fontSize ?? 92) / 100}em`);
    root.style.setProperty('--cb-avatar-size', `${s.avatarSize ?? 40}px`);
    root.style.setProperty('--cb-avatar-height', `${Math.round((s.avatarSize ?? 40) * 1.28)}px`);
    root.style.setProperty('--cb-border-radius', `${s.borderRadius ?? 6}px`);
    root.style.setProperty('--cb-spacing', `${s.spacing ?? 12}px`);

    // The switches, for Doom Scroll (styles/doom-scroll.css), which draws its own rows from the same settings.
    root.dataset.cbAvatars = s.showAvatars === false ? 'off' : 'on';
    root.dataset.cbNames = s.showAuthorNames === false ? 'off' : 'on';
    root.dataset.cbNarratorLabel = s.showNarratorLabel === false ? 'off' : 'on';
}

// ─────────────────────────────────────────────
//  Bubble TTS — read-from-here button
// ─────────────────────────────────────────────

/**
 * Collects text from the given bubble element through the end of the message.
 * @param {HTMLElement} bubbleEl - The .dooms-bubble element to start from
 * @returns {string} Combined text content
 */
function getTextFromBubbleForward(bubbleEl) {
    const container = bubbleEl.closest('.dooms-bubbles');
    if (!container) return '';
    const allBubbles = container.querySelectorAll('.dooms-bubble, .dooms-card');
    const startIdx = Array.from(allBubbles).indexOf(bubbleEl);
    if (startIdx === -1) return '';

    let text = '';
    for (let i = startIdx; i < allBubbles.length; i++) {
        const textDiv = allBubbles[i].querySelector('.dooms-bubble-text, .dooms-card-text');
        if (textDiv) {
            text += textDiv.textContent.trim() + '\n';
        }
    }
    return text.trim();
}

/**
 * Escapes text for SillyTavern's /speak command: an unescaped "|" ends the
 * command (the rest ran as another command) and "{{" is read as a macro.
 */
export function escapeForSpeak(text) {
    return String(text)
        .replace(/\|/g, '\\|')
        .replace(/\{\{/g, '\\{\\{');
}

/** SillyTavern's own TTS (the path used while DES voices are off). */
async function speakWithSillyTavern(text, mesEl, what) {
    // Add .tts-speaking class to the parent .mes so the TTS highlight system
    // can find the correct message via _findCurrentTtsMessage()
    if (mesEl) {
        document.querySelectorAll('#chat .mes.dooms-bubble-tts-speaking').forEach(el => {
            el.classList.remove('dooms-bubble-tts-speaking');
            el.classList.remove('tts-speaking');
        });
        mesEl.classList.add('tts-speaking');
        mesEl.classList.add('dooms-bubble-tts-speaking');
    }
    // Use /speak without voice arg — SillyTavern's TTS will look up the voice
    // internally from its own voice map. Passing voice= causes errors when the
    // speaker name doesn't have a mapped voice in the TTS extension settings.
    try {
        await executeSlashCommandsOnChatInput(`/speak ${escapeForSpeak(text)}`, { quiet: true });
    } catch (err) {
        console.error(`[Dooms Tracker] ${what} TTS failed:`, err);
        toastr.info('TTS is not available. Make sure a TTS extension is enabled.', "Doom's Tracker");
    }
}

function voicesOn() {
    return isVoicesEnabled();
}

/**
 * Initializes the delegated click handlers for the bullhorn buttons. While
 * DES voices are on they read with per-character voices; otherwise they go
 * to SillyTavern's own TTS as before.
 * Should be called once during extension initialization.
 */
export function initBubbleTtsHandlers() {
    $(document).on('click', '.dooms-bubble-tts', async function (e) {
        e.preventDefault();
        e.stopPropagation();

        const bubble = $(this).closest('.dooms-bubble, .dooms-card')[0];
        if (!bubble) return;

        if (voicesOn()) {
            unlockVoicesAudio();
            const engine = await getVoiceEngine();
            engine.speakFromBubble(bubble);
            return;
        }

        const text = getTextFromBubbleForward(bubble);
        if (!text) return;
        await speakWithSillyTavern(text, $(bubble).closest('.mes')[0], 'Bubble');
    });

    // ── Inline thought TTS button ──
    // Reads only the thought text for the clicked character — stops after that thought.
    $(document).on('click', '.dooms-thought-tts', async function (e) {
        e.preventDefault();
        e.stopPropagation(); // Prevent the <summary> click from toggling the <details>

        const $thought = $(this).closest('.dooms-inline-thought');
        if (!$thought.length) return;

        if (voicesOn()) {
            unlockVoicesAudio();
            const engine = await getVoiceEngine();
            engine.speakThought($thought[0]);
            return;
        }

        const text = $thought.find('.dooms-inline-thought-content').text().trim();
        if (!text) return;
        await speakWithSillyTavern(text, $(this).closest('.mes')[0], 'Thought');
    });

    // ── Reasoning / thinking panel TTS button ──
    // Reads the AI's reasoning/thinking text aloud.
    $(document).on('click', '.dooms-reasoning-tts', async function (e) {
        e.preventDefault();
        e.stopPropagation();

        const $details = $(this).closest('.mes_reasoning_details');
        if (!$details.length) return;

        const text = $details.find('.mes_reasoning').text().trim();
        if (!text) return;

        if (voicesOn()) {
            const mesId = parseInt($(this).closest('.mes').attr('mesid'), 10);
            unlockVoicesAudio();
            const engine = await getVoiceEngine();
            engine.speakReasoning(Number.isFinite(mesId) ? mesId : null, text);
            return;
        }

        await speakWithSillyTavern(text, $(this).closest('.mes')[0], 'Reasoning');
    });

    // ── Whole-message button (DES voices only) ──
    $(document).on('click', '.dooms-message-tts', async function (e) {
        e.preventDefault();
        e.stopPropagation();
        const mesId = parseInt($(this).closest('.mes').attr('mesid'), 10);
        if (!Number.isFinite(mesId) || !voicesOn()) return;
        unlockVoicesAudio();
        const engine = await getVoiceEngine();
        engine.speakMessage(mesId);
    });
}

/**
 * Adds a "Read with DES voices" button to each message's action bar while
 * DES voices are on (works with chat bubbles on or off), and removes them
 * when voices are off. Safe to call repeatedly.
 * @param {HTMLElement|Document} [scope=document]
 */
export function injectMessageTtsButtons(scope = document) {
    if (!voicesOn()) {
        scope.querySelectorAll('.dooms-message-tts').forEach(el => el.remove());
        return;
    }
    const mesList = scope.matches?.('.mes') ? [scope] : scope.querySelectorAll('#chat .mes');
    for (const mes of mesList) {
        if (mes.getAttribute('is_system') === 'true') continue;
        const bar = mes.querySelector('.mes_buttons');
        if (!bar || bar.querySelector('.dooms-message-tts')) continue;
        const btn = document.createElement('div');
        btn.className = 'dooms-message-tts mes_button fa-solid fa-bullhorn';
        btn.title = 'Read with DES voices';
        const extra = bar.querySelector('.extraMesButtonsHint');
        if (extra && extra.parentNode === bar) bar.insertBefore(btn, extra);
        else bar.prepend(btn);
    }
}

/**
 * Injects a TTS button into reasoning/thinking panel action bars.
 * Safe to call multiple times — skips panels that already have the button.
 *
 * @param {HTMLElement|Document} [scope=document] - Scope to search within (a .mes element or document)
 */
export function injectReasoningTtsButtons(scope = document) {
    const actionBars = scope.querySelectorAll('.mes_reasoning_actions');
    for (const bar of actionBars) {
        // Skip if already injected
        if (bar.querySelector('.dooms-reasoning-tts')) continue;

        const btn = document.createElement('div');
        btn.className = 'dooms-reasoning-tts mes_button fa-solid fa-bullhorn';
        btn.title = 'Read thinking aloud';

        // Insert before the edit (pencil) button so order is: … copy → tts → edit
        const editBtn = bar.querySelector('.mes_reasoning_edit');
        if (editBtn) {
            bar.insertBefore(btn, editBtn);
        } else {
            bar.appendChild(btn);
        }
    }
}
