/*
 * Doom's Enhancement Suite for SillyTavern — Character Workshop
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
 * Character Workshop — per-character editor + scene injector.
 *
 * Scope: Identity (read-only) and Appearance (portrait + dialogue color).
 * Plus an "Inject into Scene" action that (a) adds the character to the
 * active known-characters roster so they appear on the portrait bar,
 * and (b) queues a one-shot SillyTavern extension prompt instructing
 * the AI to bring the character into the scene on the next turn. The
 * injection is cleared automatically once generation ends.
 *
 * Opening is decoupled from portraitBar.js via a window CustomEvent
 * ('dooms:open-workshop') so portraitBar does not import this module.
 */

import { extensionSettings, lastGeneratedData, updateLastGeneratedData } from '../../core/state.js';
import {
    saveSettings,
    saveChatData,
    getActiveKnownCharacters,
    getActiveRemovedCharacters,
    getActiveBannedCharacters,
    getActiveCharacterColors,
    getActiveBubbleFills,
    saveCharacterRosterChange,
} from '../../core/persistence.js';
import { contrastInkHex } from '../rendering/chatBubbles.js';
import { clearPortraitCache, updatePortraitBar, openExpressionFolder, resolvePortrait, resolveFullPortrait, upscaleImage, resolveActiveUserName } from './portraitBar.js';
import { callGenericPopup, POPUP_TYPE } from '../../../../../../popup.js';
import { getBase64Async } from '../../../../../../utils.js';
import { getSafeThumbnailUrl, deletePortraitsIfUnreferenced, takePortraitHistoryValues } from '../../utils/avatars.js';
import { migrateAvatarsToFiles } from '../../utils/avatarMigration.js';
import { generateKnifeSuggestions } from '../generation/doomCounter.js';
// Attribute scores (Project Short Fuse, Phase 2): one sheet per name, not
// per version, kept in extensionSettings.characterAttributes.
import { attributeDefs, attributesOn, attributesConfig, getSheet, getProficiencies, setSheet, deleteSheet } from '../../utils/d20.js';
import { i18n } from '../../core/i18n.js';
import { getAllWorldNames, activateWorld, isWorldActive } from '../lorebook/lorebookAPI.js';
// Campaign versions of a character (Base + one per campaign). The version
// on the stage decides where buildDraft reads from and commitDraft writes to.
import {
    BASE_VERSION,
    getActiveCampaignId,
    hasProfile,
    isLiveVersion,
    readVersion,
    writeVersion,
    addProfile,
    removeProfile,
    deleteCharacterEverywhere,
    removeFromLive,
    listProfileCampaigns,
    countVersions,
    userVersionsWithoutOwnPortrait,
    isPersonaFileRef,
    portraitRefKey,
} from '../lorebook/campaignProfiles.js';
import { getCampaignsInOrder } from '../lorebook/campaignManager.js';
import {
    extension_prompt_types,
    eventSource,
    event_types,
    getRequestHeaders,
} from '../../../../../../../script.js';
import { desSetExtensionPrompt as setExtensionPrompt, recordPortraitArm, recordPortraitDisarm, recordPortraitFire } from '../generation/inspector.js';
import { getContext } from '../../../../../../extensions.js';
import { power_user } from '../../../../../../power-user.js';
import { escapeHtml } from '../../utils/html.js';
import { DIALOGUE_COLOR_LIST } from '../../utils/dialogueColors.js';
import { invalidateVoices, getEngineIfLoaded } from '../voices/voiceBoot.js';
import { applyPopupLayout } from './settingsRail.js';
import { DIALOGUE, cleanDialogue } from '../../utils/exampleDialogue.js';
import { cardsOf, setCardsOf, cardOptions } from '../../utils/activeUser.js';
import { withOf, cleanWith, withChoices, relationshipFor } from '../../utils/characterWith.js';
import { syncPersona } from '../integration/personaSync.js';

/**
 * Runs a save function, surfacing failures instead of silently discarding
 * the user's edit — a swallowed save error loses knife/alias/color changes
 * with zero feedback.
 */
function saveOrWarn(saveFn, what) {
    try {
        saveFn();
    } catch (e) {
        console.error(`[DES Workshop] ${what} save failed`, e);
        try {
            if (window.toastr) window.toastr.error(`Failed to save ${what} — changes may be lost. Check the console.`, 'Character Workshop', { timeOut: 5000 });
        } catch (toastError) { /* toast is best-effort */ }
    }
}

// SillyTavern extension-prompt slot key; must be unique per feature.
const INJECT_SLOT = 'dooms-workshop-scene-inject';
// Separate slot for "Eject from scene" — strong anti-inject direction
// that tells the AI to stop writing this character even if they appear
// in prior chat history. Distinct slot so eject can be set/cleared
// independently of any pending inject.
const EJECT_SLOT = 'dooms-workshop-scene-eject';
// Persistent ban slot — populated whenever bannedCharacters is non-empty,
// stays in the prompt every turn until the user un-banishes everyone.
// Eject is one-shot; this is the standing version for "the AI keeps
// writing this character no matter what I do."
const BAN_SLOT = 'dooms-workshop-banned-characters';

const DEFAULT_EJECT_PROMPT =
`[SCENE DIRECTION — REMOVE CHARACTER]
The character "{name}" has left the scene and is no longer present. In your next response:
- Do NOT have them speak.
- Do NOT have them act.
- Do NOT describe them as present.
- Do NOT include them in your presentCharacters tracker output.

If they appeared in earlier turns, treat that as a completed scene — they have moved on. Continue the current scene without them.

This is a one-time direction from the user; do not mention these bracketed instructions in your reply.
`;

// Default scene-direction template. Users can override per-character via the
// Injection tab. Supports {name}/{description}/{lorebook}/{relationship}
// substitution plus conditional blocks {?var}...{/var} that are emitted only
// when the variable is a non-empty string.
const DEFAULT_INJECT_PROMPT =
`[SCENE DIRECTION — INJECT CHARACTER]
Incorporate the character "{name}" into your next response. Have them arrive, reveal themselves, or otherwise become present in a way that fits the current scene naturally. Include them in your presentCharacters tracker output for this turn.
{?relationship}
Relationship to the player: {relationship}. Reflect this dynamic in how they act and speak.
{/relationship}{?description}

Character notes for "{name}":
{description}
{/description}{?lorebook}

The lorebook "{lorebook}" has been activated for additional context about this character; consult its entries as relevant.
{/lorebook}

This is a one-time direction from the user; do not mention these bracketed instructions in your reply.
`;

// Shared palette (with human names for tooltips) — src/utils/dialogueColors.js
// is the single source of truth for both this swatch grid and the portrait
// bar's automatic color assignment.

let draft = null;
let $modal = null;
let listenersBound = false;
// Guards the two-layer stage crossfade: a tile clicked before the previous
// portrait finished decoding must win, not the older load handler.
let stageToken = 0;
// Milliseconds the editor pane takes to slide/fade on a version switch.
// Zero under performance mode / reduced motion (the CSS also kills the
// transitions there, this just skips the wait).
const VERSION_SWITCH_MS = 220;
/** Guard so rapid clicks on Generate Knives don't stack API calls. */
let _knifeGenInProgress = false;

/**
 * Knife generation themes. Clicking Generate Knives shows these as chips;
 * the chosen theme steers the AI so every batch doesn't drift toward
 * betrayal/villainy — Regrets and Fortune in particular produce knives
 * that make a character sympathetic or lucky rather than compromised.
 */
const KNIFE_THEMES = [
    { id: 'mixed',    emoji: '🎲', label: 'Mixed',      guidance: 'Mix sympathetic, neutral, and compromising beats across the options — debts, secrets, old flames, rivals, regrets, lucky breaks. Do NOT make every knife paint the character as a villain or traitor.' },
    { id: 'betrayal', emoji: '🗡️', label: 'Betrayal',   guidance: 'Focus on betrayal where {{user}} is the betrayed party — divided loyalties, double lives, deals with the wrong side, and broken promises that are set to cut {{user}} specifically, not strangers or off-screen characters.' },
    { id: 'enemies',  emoji: '⚔️', label: 'Enemies',    guidance: 'Focus on rivals, grudges, and people from the character\'s past hunting them or wanting them ruined — danger that comes FOR the character, not treachery BY them.' },
    { id: 'debts',    emoji: '💰', label: 'Debts',      guidance: 'Focus on money owed, favors about to be called in, contracts, and obligations the character cannot easily pay.' },
    { id: 'flames',   emoji: '💔', label: 'Old Flames', guidance: 'Focus on past romances, heartbreak, lost loves, exes, and unresolved feelings that resurface.' },
    { id: 'secrets',  emoji: '🤫', label: 'Secrets',    guidance: 'Focus on hidden identities, concealed pasts, and truths the character keeps — not necessarily shameful ones: some secrets are protective, sad, or wondrous.' },
    { id: 'regrets',  emoji: '🩹', label: 'Regrets',    guidance: 'Focus on guilt, grief, old wounds, and mistakes that haunt the character — sympathetic beats that make them vulnerable rather than villainous.' },
    { id: 'fortune',  emoji: '🍀', label: 'Fortune',    guidance: 'Focus on POSITIVE surprises: inheritances, secret talents, old friends returning with help, debts owed TO the character, lucky breaks from their past.' },
];
let _wsInitialized = false; // guard: don't double-register window/eventSource listeners
let pendingInjectClear = false; // true while an inject prompt is queued
// True only between a real (non-quiet, non-dryRun) GENERATION_STARTED and its
// matching ENDED. Quiet generations from autotrigger extensions
// (GuidedGenerations thinking/state/clothes guides) and ST's tokenizer dryRuns
// are invisible to the inject lifecycle — without this guard, the very first
// quiet gen consumes injectStartsToSkip and its ENDED clears INJECT_SLOT
// before the user's actual reply runs.
let inRealGeneration = false;
// Number of GENERATION_STARTED fires to let pass before clearing. Set to 1
// at inject time; the generation the inject was for passes without clearing,
// any subsequent START triggers a clear in case GENERATION_ENDED never fired.
let injectStartsToSkip = 0;

// Characters currently mid-inject. Keyed lowercase so lookups are stable
// regardless of casing. Each entry tracks anything we need to undo on
// either a natural completion or a manual Cancel.
const pendingInjects = new Map(); // name.toLowerCase() -> { name, disarmAttach: fn|null }

// Mirror state for Eject — same lifecycle as inject (one-shot prompt,
// clears on the generation after the eject was queued).
let pendingEjectClear = false;
let ejectStartsToSkip = 0;

/**
 * Push the standing "these characters are not in this scene" prompt into
 * the BAN_SLOT extension prompt, or clear it if no one is currently
 * banished. Called whenever bannedCharacters changes and once at init so
 * the slot is repopulated on extension load.
 */
export function refreshBanPrompt() {
    let banned = [];
    try { banned = getActiveBannedCharacters() || []; } catch (e) {}
    if (!Array.isArray(banned) || banned.length === 0) {
        try {
            setExtensionPrompt(BAN_SLOT, '', extension_prompt_types.IN_PROMPT, 0, false);
        } catch (e) {}
        return;
    }
    const list = banned.map(n => `- "${n}"`).join('\n');
    const prompt =
`[SCENE DIRECTION — CHARACTERS NOT IN SCENE]
The following characters are NOT in the current scene and must NOT appear in your response:
${list}

For each banished character:
- Do NOT have them speak.
- Do NOT have them act or be present.
- Do NOT include them in your presentCharacters tracker output.
- If they were referenced in earlier turns, treat that as a completed scene — they are no longer present.

This is a standing direction; do not mention these bracketed instructions in your reply.
`;
    try {
        setExtensionPrompt(BAN_SLOT, prompt, extension_prompt_types.IN_PROMPT, 0, false);
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: refreshBanPrompt setExtensionPrompt failed', e);
    }
}

/**
 * Toggle a character's banished state. When banished:
 *  - Added to the active bannedCharacters list (per-chat or global per
 *    perChatCharacterTracking).
 *  - Soft-removed from the panel via removedCharacters so the card
 *    disappears immediately (matches the user intent).
 *  - The standing BAN_SLOT extension prompt is refreshed so the AI is
 *    told not to include them on the next and every subsequent turn
 *    until the user un-banishes.
 * When un-banished: removed from bannedCharacters; soft-remove is left
 * alone (the user can restore via the Workshop's banner).
 */
export function setCharacterBanished(name, banished) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    let banned;
    try { banned = getActiveBannedCharacters(); } catch (e) { return; }
    if (!Array.isArray(banned)) return;
    const isCurrentlyBanned = banned.some(n => typeof n === 'string' && n.toLowerCase() === lower);
    if (banished && !isCurrentlyBanned) {
        banned.push(trimmed);
        // Soft-remove so the card drops out of the panel immediately.
        try {
            const removed = getActiveRemovedCharacters();
            if (Array.isArray(removed) && !removed.some(n => typeof n === 'string' && n.toLowerCase() === lower)) {
                removed.push(trimmed);
            }
        } catch (e) {}
        saveCharacterRosterChange();
        saveOrWarn(saveSettings, 'settings');
        refreshBanPrompt();
        try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
    } else if (!banished && isCurrentlyBanned) {
        for (let i = banned.length - 1; i >= 0; i--) {
            if (typeof banned[i] === 'string' && banned[i].toLowerCase() === lower) {
                banned.splice(i, 1);
            }
        }
        saveCharacterRosterChange();
        saveOrWarn(saveSettings, 'settings');
        refreshBanPrompt();
    }
}

/**
 * Lookup helper used by the Workshop's UI to render the toggle state.
 */
function isCharacterBanished(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return false;
    const lower = trimmed.toLowerCase();
    try {
        const banned = getActiveBannedCharacters();
        return Array.isArray(banned) && banned.some(n => typeof n === 'string' && n.toLowerCase() === lower);
    } catch (e) { return false; }
}

function broadcastInjectState(name, pending) {
    try {
        window.dispatchEvent(new CustomEvent('dooms:inject-state-changed', {
            detail: { name, pending: !!pending },
        }));
    } catch (e) {}
}

function t(key, fallback, vars) {
    let s;
    try {
        s = i18n?.getTranslation?.(key);
    } catch (e) {
        s = null;
    }
    if (!s) s = fallback;
    if (vars && typeof s === 'string') {
        for (const [k, v] of Object.entries(vars)) {
            s = s.split(`{${k}}`).join(v);
        }
    }
    return s;
}

export function initCharacterWorkshop() {
    // Workshop is part of the Present Characters Panel feature set;
    // when PCP is disabled the Workshop has nothing useful to do, so
    // we early-return and skip listener registration.
    if (extensionSettings?.showPortraitBar === false) {
        console.log('[Dooms Tracker] Character Workshop disabled (Present Characters Panel off), skipping init');
        return;
    }
    // Idempotency guard: if init runs twice (extension hot-reload, manual
    // re-init, etc.) don't double-register the window + eventSource
    // listeners — doing so duplicates every open-workshop / cancel-inject
    // / generation-ended handler and leads to subtle state corruption.
    if (_wsInitialized) return;
    _wsInitialized = true;
    window.addEventListener('dooms:open-workshop', (e) => {
        const name = e?.detail?.characterName;
        const isUser = !!e?.detail?.isUser;
        if (name) openCharacterWorkshop(name, { isUser });
    });
    // Portrait-bar (or any other surface) can request a pending-inject be
    // cancelled via this event. Same decoupling pattern as open-workshop.
    window.addEventListener('dooms:cancel-inject', (e) => {
        const name = e?.detail?.name;
        if (name) cancelInject(name);
    });
    // Clear the inject prompt after the targeted generation. Belt-and-
    // suspenders: trigger from ENDED/STOPPED (normal path) and also from
    // the START of any *subsequent* generation (covers streaming paths or
    // aborts where ENDED never fires).
    try {
        eventSource.on(event_types.GENERATION_ENDED, onGenerationEndedForInject);
        eventSource.on(event_types.GENERATION_STOPPED, onGenerationEndedForInject);
        eventSource.on(event_types.GENERATION_STARTED, onGenerationStartedForInject);
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: failed to register GENERATION_ENDED listener', e);
    }
    // Repopulate the standing ban prompt from saved bannedCharacters so it
    // survives a page reload. Also re-fire on chat changes since the banned
    // list is per-chat when perChatCharacterTracking is on.
    try { refreshBanPrompt(); } catch (e) {}
    try {
        eventSource.on(event_types.CHAT_CHANGED, () => {
            try { refreshBanPrompt(); } catch (err) {}
        });
    } catch (e) {}
}

// Tracks the in-flight close fade-out timeout. Cancelled on reopen so a
// pending .hide() can't fire after we've reopened, and so the closing-
// animation doesn't visibly overlap the new modal's content.
let _pendingCloseTimeout = null;

export function openCharacterWorkshop(characterName, options = {}) {
    if (!characterName) {
        console.warn('[Dooms Tracker] openCharacterWorkshop called without a name');
        return;
    }
    if (!ensureModal()) return;

    // Kill any pending close-fade-out: prevents (a) the previous modal's
    // content flashing during its fadeOut overlapping the new fadeIn,
    // and (b) the close-timeout firing .hide() after we've reopened.
    if (_pendingCloseTimeout) {
        clearTimeout(_pendingCloseTimeout);
        _pendingCloseTimeout = null;
    }
    $modal.removeClass('is-closing');

    // Mode resolution. The YOU-tagged tile is the source of truth for
    // user intent: if the dispatch says isUser=true the user clicked the
    // YOU badge (or the Roster Users tab), and that's authoritative —
    // open user mode regardless of what other stores hold. The earlier
    // version of this routine ignored the dispatch flag whenever an NPC
    // entry existed without a matching userCharacters[name] key, which
    // meant clicking the YOU tile for an active persona that lacked a
    // formal Workshop entry still opened NPC mode.
    //
    // When the dispatch flag is false/missing (Roster Characters tab
    // click, programmatic open), fall back to data inference so a stale
    // NPC stub for a persona name doesn't force NPC mode either.
    let isUser;
    if (options.isUser) {
        isUser = true;
    } else {
        // Case-insensitive lookup so AI-cased names (e.g., "yashiro" coming
        // off a PCP tile) match the canonical persona key ("Yashiro"). And
        // use active getters for the NPC stores so per-chat tracking sees
        // chat_metadata.dooms_tracker.knownCharacters / characterColors —
        // the global properties are stale when perChatCharacterTracking is
        // on, which would mislabel a real per-chat NPC as a user persona.
        const lowerName = String(characterName).toLowerCase();
        const userChars = extensionSettings.userCharacters || {};
        const activeUser = extensionSettings.activeUserCharacter;
        const userExists = Object.keys(userChars).some(k => k.toLowerCase() === lowerName)
            || (typeof activeUser === 'string' && activeUser.toLowerCase() === lowerName);
        let activeKnown = {};
        let activeColors = {};
        try { activeKnown = getActiveKnownCharacters() || {}; } catch (e) {}
        try { activeColors = getActiveCharacterColors() || {}; } catch (e) {}
        const npcAvatars = extensionSettings.npcAvatars || {};
        const npcExists = Object.keys(activeKnown).some(k => k.toLowerCase() === lowerName)
            || Object.keys(activeColors).some(k => k.toLowerCase() === lowerName)
            || Object.keys(npcAvatars).some(k => k.toLowerCase() === lowerName);
        isUser = userExists && !npcExists;
    }
    // Open on the version the chat currently sees: the active campaign's
    // when the character has one, else Base.
    loadVersion(characterName, isUser, null, { fullReset: true });

    if (!listenersBound) {
        bindStaticListeners();
        listenersBound = true;
    }

    $modal.attr('data-theme', extensionSettings?.theme || 'default');
    // Rail or strip, following the Settings window's layout choice
    try { applyPopupLayout('character-workshop-popup'); } catch (_) { }
    $modal.addClass('is-open').css('display', '');

    // Only now does the relationship strip have a width to measure, so this
    // has to come after the modal is shown — landing on the selected chip and
    // sizing up the arrows both depend on real layout.
    if (!isUser) {
        scrollSelectedRelationshipIntoView();
        updateRelationshipArrows();
    }
}

/** Opens or closes the phone footer's "More" fly-out. */
function setFooterMoreOpen(open) {
    if (!$modal) return;
    $modal.find('.cw-footer').toggleClass('is-more-open', !!open);
    $modal.find('#cw-more-toggle').attr('aria-expanded', open ? 'true' : 'false');
}

export function closeCharacterWorkshop() {
    if (!$modal || !$modal.length) return;
    setFooterMoreOpen(false);
    $modal.removeClass('is-open').addClass('is-closing');
    if (_pendingCloseTimeout) clearTimeout(_pendingCloseTimeout);
    // Clear the Expressions tab's lazy-load cache so the next open
    // re-fetches sprites — protects against a stale uploaded-count
    // display if the underlying sprite folder changed between opens.
    $modal.find('#cw-expressions-pane').removeAttr('data-character');
    _pendingCloseTimeout = setTimeout(() => {
        $modal.removeClass('is-closing').hide();
        _pendingCloseTimeout = null;
    }, 200);
    draft = null;
    closeVersionAddMenu();
    try { getEngineIfLoaded()?.stopAudition(); } catch (e) {}
    try { voicePaneModule?.onWorkshopClosed?.(); } catch (e) {}
}

/**
 * The card on the stage was deleted from somewhere else (the Roster, which
 * can sit on top of an open Workshop). Closes the Workshop, so a later Save
 * cannot bring the card back from the draft, pointing at portrait files the
 * delete removed.
 * @returns {boolean} true when it was showing that card
 */
export function closeWorkshopIfShowing(name, isUser = false) {
    if (!$modal || !draft) return false;
    if (draft.name !== name || !!draft.isUser !== !!isUser) return false;
    closeCharacterWorkshop();
    return true;
}

// ─── Versions (Base + campaigns) ────────────────────────────────────────────

/** The version the chat currently sees for `name`: the active campaign's if it has one, else Base. */
function defaultVersionFor(name, isUser = false) {
    const active = getActiveCampaignId();
    return active && hasProfile(active, name, isUser) ? active : BASE_VERSION;
}

function campaignById(id) {
    if (!id || id === BASE_VERSION) return null;
    return extensionSettings.lorebook?.campaigns?.[id] || null;
}

/** Display name of a version ("Base" or the campaign's name). */
function versionLabel(versionId) {
    if (!versionId || versionId === BASE_VERSION) return t('characterWorkshop.versionBase', 'Base');
    return campaignById(versionId)?.name || versionId;
}

/** Whether the OS/user asked for no motion, or DES performance mode is on. */
function motionDisabled() {
    try {
        if (document.body.classList.contains('dooms-perf-mode')) return true;
        return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    } catch (e) { return false; }
}

/**
 * Builds the draft for one version of a character and paints the whole
 * card. This is the one render entry point — opening the card, clicking a
 * version tile, and the post-campaign-switch refresh all come through here.
 * @param {string} name
 * @param {boolean} isUser
 * @param {string|null} versionId - 'base', a campaign id, or null for the live default
 * @param {{fullReset?: boolean, carry?: object|null}} [options]
 *   fullReset: also clear the knife/alias inputs, suggestions and jump to
 *   the Identity pane (opening the card). A version switch keeps the pane
 *   and the half-typed inputs. carry: dirty version-independent fields
 *   (colour, aliases; pronouns and the linked persona on the player's card)
 *   from the previous draft to keep across the switch.
 */
function loadVersion(name, isUser, versionId, { fullReset = false, carry = null } = {}) {
    draft = buildDraft(name, isUser, versionId);
    if (carry) {
        if (carry.dirty?.color) { draft.color = carry.color; draft.dirty.color = true; }
        if (carry.dirty?.bubbleFill) {
            draft.bubbleFill = !!carry.bubbleFill;
            draft.bubbleFillColor = carry.bubbleFillColor || '';
            draft.bubbleInkColor = carry.bubbleInkColor || '';
            draft.dirty.bubbleFill = true;
        }
        if (carry.dirty?.aliases) { draft.aliases = [...(carry.aliases || [])]; draft.dirty.aliases = true; }
        if (carry.dirty?.attributes) { draft.attributes = { ...(carry.attributes || {}) }; draft.proficiencies = [...(carry.proficiencies || [])]; draft.dirty.attributes = true; }
        // The player's card: pronouns and the linked persona are the card's own too.
        if (carry.dirty?.pronouns) { draft.pronouns = carry.pronouns || ''; draft.dirty.pronouns = true; }
        if (carry.dirty?.linkedPersona) { draft.linkedPersona = carry.linkedPersona || ''; draft.dirty.linkedPersona = true; }
    }
    // Stamp the modal with a mode attribute so CSS can flip NPC-only vs
    // user-only sections without a JS class-toggle on every section.
    $modal.attr('data-mode', isUser ? 'user' : 'npc');
    // A tab that is not shown for the player's own character (Dialogue) cannot stay the one in front.
    if (isUser && $modal.find('.workshop-nav button.active.cw-npc-only').length) activatePane('identity');
    $modal.toggleClass('cw-version-readonly-portrait', !draft.isLive && !isUser);

    renderTitle();
    renderCampaignBadge();
    renderHiddenBanner();
    renderIdentity();
    renderAppearance();
    renderInjection();
    renderKnives();
    renderAliases();
    renderVoice();
    renderAttributes();
    if (bondsPaneModule) openBondsPane();    // the Relationships tab follows the character open
    renderVersionStrip();
    if (fullReset) {
        $modal.find('#cw-knife-input').val('');
        $modal.find('#cw-alias-input').val('');
        activatePane('identity');
    }
    // Suggestions generated for another version must not be kept for this one.
    clearKnifeSuggestions();
}

/** After a successful commit the draft matches the stores again. */
function clearDirtyFlags() {
    if (!draft || !draft.dirty) return;
    for (const key of Object.keys(draft.dirty)) draft.dirty[key] = false;
}

/**
 * Folds a half-typed knife or alias (text sitting in the input, Add not yet
 * clicked) into the draft so a save keeps it, then clears the inputs. Used
 * by every "save before switching" path; a plain discard clears them only.
 */
function pushPendingInputs() {
    if (!draft) return;
    const knife = String($modal.find('#cw-knife-input').val() || '').trim();
    if (knife) {
        draft.knives.push({ id: 'knife_' + Date.now(), text: knife, used: false });
        draft.dirty.knives = true;
    }
    $modal.find('#cw-knife-input').val('');
    if (!draft.isUser) {
        const alias = String($modal.find('#cw-alias-input').val() || '').trim();
        const lower = alias.toLowerCase();
        if (alias && lower !== String(draft.name).toLowerCase() && !draft.aliases.some(a => a.toLowerCase() === lower)) {
            draft.aliases.push(alias);
            draft.dirty.aliases = true;
        }
    }
    $modal.find('#cw-alias-input').val('');
}

/** Any edit that belongs to the version on the stage (colour and aliases are version-independent). */
function hasVersionedEdits() {
    if (!draft) return false;
    const d = draft.dirty || {};
    if (d.avatar || d.injection || d.relationship || d.knives || d.appearance || d.voice || d.with) return true;
    // A half-typed knife or alias lives only in the input until Add is
    // clicked; count it so a switch never silently drops it.
    if (String($modal.find('#cw-knife-input').val() || '').trim()) return true;
    if (String($modal.find('#cw-alias-input').val() || '').trim()) return true;
    return false;
}

/** The draft's version-independent edits, to hand to the next version's draft (see loadVersion). */
function carryOf(d) {
    return {
        color: d.color, aliases: d.aliases, attributes: d.attributes, proficiencies: d.proficiencies,
        bubbleFill: d.bubbleFill, bubbleFillColor: d.bubbleFillColor, bubbleInkColor: d.bubbleInkColor,
        pronouns: d.pronouns, linkedPersona: d.linkedPersona,
        dirty: {
            color: d.dirty.color, aliases: d.dirty.aliases, attributes: d.dirty.attributes, bubbleFill: d.dirty.bubbleFill,
            pronouns: d.dirty.pronouns, linkedPersona: d.dirty.linkedPersona,
        },
    };
}

/**
 * Puts another version of the open character on the stage. Unsaved edits
 * to the current version are saved or discarded on the user's say-so;
 * colour and alias edits (version-independent) travel along either way.
 */
async function switchVersion(versionId) {
    if (!draft) return;
    if (versionId === draft.versionId) return;
    if (hasVersionedEdits()) {
        const ok = window.confirm(t(
            'characterWorkshop.confirmSwitch',
            'You have unsaved changes to the {version} version of {name}.\n\nOK saves them before switching; Cancel discards them.',
            { version: versionLabel(draft.versionId), name: draft.name },
        ));
        if (ok) {
            // Push the pending inputs in first so they are part of the save.
            pushPendingInputs();
            commitDraft();
        } else {
            $modal.find('#cw-knife-input').val('');
            $modal.find('#cw-alias-input').val('');
        }
    }
    const carry = carryOf(draft);
    const name = draft.name;
    const isUser = draft.isUser;
    const $editor = $modal.find('.cw-editor');
    const animate = !motionDisabled();
    if (animate) {
        $editor.addClass('is-switching');
        await new Promise(resolve => setTimeout(resolve, VERSION_SWITCH_MS / 2));
        // The card may have closed or changed character while we waited.
        if (!draft || draft.name !== name || draft.isUser !== isUser) { $editor.removeClass('is-switching'); return; }
    }
    loadVersion(name, isUser, versionId, { carry });
    if (animate) {
        // Let the new content paint before sliding it back in.
        requestAnimationFrame(() => requestAnimationFrame(() => $editor.removeClass('is-switching')));
    }
    if (!isUser) {
        updateRelationshipArrows();
        scrollSelectedRelationshipIntoView();
    }
}

/** Creates a campaign version (a clone of the version on the stage) and switches to it. */
async function addVersion(campaignId) {
    if (!draft || !campaignById(campaignId)) return;
    const name = draft.name;
    const isUser = draft.isUser;
    if (hasProfile(campaignId, name, isUser)) { await switchVersion(campaignId); return; }
    // The clone is taken from the saved version, so save what is on the
    // stage first — that is what the user is looking at and expects to copy.
    // A player's card opened for the first time is not stored until its
    // first save, and only a stored card can be given a version.
    const cardMissing = isUser && !extensionSettings.userCharacters?.[name];
    if (hasVersionedEdits() || cardMissing) {
        pushPendingInputs();
        commitDraft();
    }
    const livePortrait = () => (isUser ? portraitRefKey(extensionSettings.userCharacters?.[name]?.avatar) : '');
    const livePortraitBefore = livePortrait();
    addProfile(campaignId, name, { from: draft.versionId, isUser });
    if (!hasProfile(campaignId, name, isUser)) return;
    // A new campaign version always starts with Base's voice, even when it
    // was cloned from another campaign's version (every other field copies
    // the version on the stage).
    if (draft.versionId !== BASE_VERSION) {
        const created = readVersion(campaignId, name, isUser) || {};
        const baseVoice = readVersion(BASE_VERSION, name, isUser)?.voice;
        if (baseVoice) created.voice = { ...baseVoice };
        else delete created.voice;
        writeVersion(campaignId, name, created, isUser);
    }
    saveOrWarn(saveSettings, 'settings');
    // A version of the ACTIVE campaign is live the moment it exists. Cloned
    // from another campaign's saved copy it puts that copy's portrait on the
    // card: the linked persona's avatar file follows, as after a switch.
    if (isUser && livePortrait() !== livePortraitBefore) mirrorLivePersonaAvatars([name]).catch(() => {});
    await switchVersion(campaignId);
    try { refreshRosterBadges(); } catch (e) {}
    try {
        if (window.toastr) window.toastr.success(`${versionLabel(campaignId)} version of "${name}" created — edit it and Save.`, 'Character Workshop', { timeOut: 3500 });
    } catch (e) {}
}

/** Drops a campaign version; the character falls back to Base in that campaign. */
async function removeVersion(campaignId) {
    if (!draft || !campaignId || campaignId === BASE_VERSION) return;
    const name = draft.name;
    const isUser = draft.isUser;
    if (!hasProfile(campaignId, name, isUser)) return;
    const ok = window.confirm(t(
        'characterWorkshop.confirmRemoveVersion',
        'Remove the {version} version of {name}?\n\nThe character falls back to Base in that campaign. Portrait files still used by another version are kept.',
        { version: versionLabel(campaignId), name },
    ));
    if (!ok) return;
    const wasActive = campaignId === getActiveCampaignId();
    const heldBefore = isUser ? personaFileHeldBy(name) : [];
    const candidates = removeProfile(campaignId, name, isUser);
    saveOrWarn(saveSettings, 'settings');
    deletePortraitsIfUnreferenced(candidates).catch(() => {});
    try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
    try { refreshRosterBadges(); } catch (e) {}
    // The linked persona's avatar file follows when the card's live portrait
    // went back to Base's, and when the version removed was the last one
    // keeping the file from following at all (it had no portrait of its own).
    if (isUser && (wasActive || (heldBefore.length && !personaFileHeldBy(name).length))) {
        mirrorLivePersonaAvatars([name]).catch(() => {});
    }
    if (draft.versionId === campaignId) {
        // Unsaved edits to the card's own fields (colour, pronouns, the
        // linked persona, attributes) are not the removed version's to lose.
        loadVersion(name, isUser, null, { carry: carryOf(draft) });
    } else {
        // Removing the active campaign's version while Base is on the stage
        // makes Base live again: refresh the badge and the Render button
        // without rebuilding the draft (unsaved edits stay untouched).
        draft.isLive = isLiveVersion(draft.versionId, name, isUser);
        $modal.toggleClass('cw-version-readonly-portrait', !draft.isLive && !isUser);
        renderCampaignBadge();
        renderAppearance();
        renderVoice();
        renderVersionStrip();
    }
}

/**
 * Called by campaignManager after the active campaign changed while the
 * card is open. The draft was built for a version that may no longer be
 * the live one, and a later Save would otherwise write the OLD campaign's
 * values into the new campaign's stores. Saves pending edits on request
 * (commitDraft resolves the target version at commit time, so the edits
 * land in the version they were made on), then reloads the live version.
 */
export function refreshWorkshopIfOpen() {
    if (!$modal || !$modal.hasClass('is-open') || !draft) return;
    const name = draft.name;
    // The player's card, and a switch that did not touch it: the version on
    // the stage was live and still is (the card has no version in either
    // campaign). The draft still matches the card, so it stays as it is,
    // unsaved edits included; there is nothing to ask about.
    if (draft.isUser && draft.isLive && defaultVersionFor(name, true) === draft.versionId && isLiveVersion(draft.versionId, name, true)) {
        renderCampaignBadge();
        renderVersionStrip();
        return;
    }
    if (hasVersionedEdits()) {
        const ok = window.confirm(t(
            'characterWorkshop.confirmSwitch',
            'You have unsaved changes to the {version} version of {name}.\n\nOK saves them before switching; Cancel discards them.',
            { version: versionLabel(draft.versionId), name },
        ));
        if (ok) {
            pushPendingInputs();
            commitDraft();
        }
        $modal.find('#cw-knife-input').val('');
        $modal.find('#cw-alias-input').val('');
    }
    loadVersion(name, draft.isUser, null, { carry: carryOf(draft) });
}

/**
 * Called by campaignManager after a campaign was deleted (the Lore Library
 * can sit on top of an open Workshop). Its version of the open character
 * went with it: a version on the stage is replaced by the live one, with
 * nothing offered to save (there is nowhere left to save it), and the
 * strip loses the campaign's tile either way. When the campaign was the
 * active one its deactivation has already put the live version on the
 * stage, asking first like any switch, and only the tile is left to go.
 */
export function onCampaignDeleted(campaignId) {
    if (!$modal || !$modal.hasClass('is-open') || !draft || !campaignId) return;
    if (draft.versionId !== campaignId) {
        renderCampaignBadge();
        renderVersionStrip();
        return;
    }
    const name = draft.name;
    $modal.find('#cw-knife-input').val('');
    $modal.find('#cw-alias-input').val('');
    loadVersion(name, draft.isUser, null, { carry: carryOf(draft) });
    try {
        if (window.toastr) window.toastr.info(`The version of "${name}" you had open was deleted with its campaign.`, 'Character Workshop', { timeOut: 5000 });
    } catch (e) {}
}

/** Repaints the Roster's version badges if it is open (dynamic — the roster imports nothing from here). */
async function refreshRosterBadges() {
    try {
        const roster = await import('./characterRoster.js');
        if (typeof roster.refreshRosterIfOpen === 'function') roster.refreshRosterIfOpen();
    } catch (e) {}
}

/**
 * Sets the accent to the campaign colour of the version on the stage (theme
 * highlight for Base). Set on .rpg-settings-popup-content — the element that
 * owns the --rpg-* theme tokens — so the stylesheet fallback there sees the
 * theme's highlight and the inline value beats it.
 */
function applyVersionAccent() {
    const el = $modal.find('.rpg-settings-popup-content')[0];
    if (!el) return;
    const campaign = campaignById(draft?.versionId);
    const color = campaign && typeof campaign.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(campaign.color) ? campaign.color : '';
    if (color) el.style.setProperty('--cw-accent', color);
    else el.style.removeProperty('--cw-accent');
}

/** Header pill naming the version on the stage. Hidden when there are no campaigns. */
function renderCampaignBadge() {
    const $badge = $modal.find('#cw-campaign-badge');
    if (!$badge.length) return;
    const campaigns = getCampaignsInOrder();
    // No campaign anywhere: nothing to version, and the header says where one is made.
    $modal.find('#cw-nocampaign-hint').prop('hidden', !(draft && !campaigns.length));
    if (!draft || !campaigns.length) {
        $badge.prop('hidden', true).empty();
        applyVersionAccent();
        return;
    }
    const campaign = campaignById(draft.versionId);
    const icon = campaign ? escapeHtml(campaign.icon || 'fa-folder') : 'fa-layer-group';
    const live = draft.isLive ? ` <span class="cw-campaign-badge-live" title="This is the version the chat sees right now">${escapeHtml(t('characterWorkshop.versionLive', 'Live'))}</span>` : '';
    $badge.html(`<i class="fa-solid ${icon}" aria-hidden="true"></i><span class="cw-campaign-badge-text">${escapeHtml(versionLabel(draft.versionId))}</span>${live}`)
        .prop('hidden', false)
        .attr('title', draft.isLive
            ? 'The version the chat is using'
            : 'Not the version the chat is using — switch the active campaign in the Lore Library to play this one');
    applyVersionAccent();
}

/**
 * The version strip on the stage: Base + one tile per campaign version,
 * then "+" for campaigns without one. Tiles are <div role=tab> (a button
 * cannot contain the remove button) with a roving tabindex.
 */
function renderVersionStrip() {
    const $strip = $modal.find('#cw-version-strip');
    if (!$strip.length) return;
    // A re-render destroys the focused tile; put keyboard focus back on the
    // current tile afterwards so arrow keys keep working.
    const hadFocus = typeof document !== 'undefined' && $strip[0].contains(document.activeElement);
    closeVersionAddMenu();
    const campaigns = getCampaignsInOrder();
    if (!draft || !campaigns.length) {
        $strip.prop('hidden', true).empty();
        return;
    }
    const name = draft.name;
    const isUser = draft.isUser;
    const active = getActiveCampaignId();
    const versions = [{ id: BASE_VERSION, label: versionLabel(BASE_VERSION), icon: 'fa-layer-group', color: '' }];
    const missing = [];
    for (const { id, campaign } of campaigns) {
        if (hasProfile(id, name, isUser)) versions.push({ id, label: campaign.name, icon: campaign.icon || 'fa-folder', color: campaign.color || '' });
        else missing.push({ id, label: campaign.name, icon: campaign.icon || 'fa-folder' });
    }
    const html = versions.map(v => {
        const profile = readVersion(v.id, name, isUser);
        const avatar = typeof profile?.avatar === 'string' ? profile.avatar : '';
        const isCurrent = v.id === draft.versionId;
        const isLive = isLiveVersion(v.id, name, isUser);
        const isActive = v.id !== BASE_VERSION && v.id === active;
        const classes = ['cw-version-tile', isCurrent ? 'is-current' : '', isLive ? 'is-live' : '', isActive ? 'is-active-campaign' : ''].filter(Boolean).join(' ');
        const style = v.color && /^#[0-9a-f]{3,8}$/i.test(v.color) ? ` style="--cw-tile-accent: ${escapeHtml(v.color)};"` : '';
        const thumb = avatar
            ? `<img src="${escapeHtml(avatar)}" alt="" loading="lazy" decoding="async">`
            : '<span class="cw-version-thumb-empty" aria-hidden="true">&#128100;</span>';
        const liveTag = isLive ? `<span class="cw-version-live" title="The version the chat sees right now">${escapeHtml(t('characterWorkshop.versionLive', 'Live'))}</span>` : '';
        const remove = v.id !== BASE_VERSION
            ? `<button type="button" class="cw-version-remove-x" data-version="${escapeHtml(v.id)}" title="Remove the ${escapeHtml(v.label)} version" aria-label="Remove the ${escapeHtml(v.label)} version">&times;</button>`
            : '';
        return `<div class="cw-version-slot">
            <div class="${classes}" role="tab" tabindex="${isCurrent ? '0' : '-1'}" aria-selected="${isCurrent ? 'true' : 'false'}"
                 data-version="${escapeHtml(v.id)}" title="${escapeHtml(v.label)}"${style}>
                <div class="cw-version-thumb">${thumb}</div>
                <span class="cw-version-label"><i class="fa-solid ${escapeHtml(v.icon)}" aria-hidden="true"></i> ${escapeHtml(v.label)}</span>
                ${liveTag}
            </div>
            ${remove}
        </div>`;
    }).join('');
    const add = missing.length
        ? `<button type="button" class="cw-version-add" id="cw-version-add" title="Add a campaign version of ${escapeHtml(name)}" aria-label="Add a campaign version" aria-haspopup="menu" aria-expanded="false">
                <i class="fa-solid fa-plus" aria-hidden="true"></i>
           </button>`
        : '';
    $strip.html(html + add).prop('hidden', false);
    const $menu = addMenu();
    $menu.html(missing.map(m =>
        `<button type="button" role="menuitem" class="cw-version-add-item" data-campaign="${escapeHtml(m.id)}">
            <i class="fa-solid ${escapeHtml(m.icon)}" aria-hidden="true"></i> ${escapeHtml(t('characterWorkshop.addVersionFor', 'Add {version} version', { version: m.label }))}
        </button>`).join(''));
    // Keep the current tile in view when the strip overflows.
    const cur = $strip.find('.cw-version-tile.is-current')[0];
    if (cur && typeof cur.scrollIntoView === 'function') {
        try { cur.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}
    }
    if (hadFocus && cur) {
        try { cur.focus({ preventScroll: true }); } catch (e) { try { cur.focus(); } catch (err) {} }
    }
}

/**
 * The add-version menu lives in the stage overlay, but while it is open it is
 * moved to <body> and positioned against the "+" tile in viewport
 * coordinates: every ancestor in the Workshop (popup content, split pane,
 * stage) clips its overflow, and on a phone the menu opens downward over the
 * editor — past the bottom of the popup box, where it was cut off. Looked up
 * by id so callers find it wherever it currently sits.
 */
function addMenu() {
    return $('#cw-version-add-menu');
}

let addMenuHome = null;          // { parent, next } — where the node goes back on close
let addMenuListeners = null;     // window/document listeners active while open
const ADD_MENU_TOKENS = ['--cw-accent', '--rpg-text', '--rpg-border', '--rpg-highlight'];

function placeAddMenu() {
    const menu = addMenu()[0];
    if (!menu || menu.hidden) return;
    const button = $modal ? $modal.find('#cw-version-add')[0] : null;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const vw = vv ? vv.width : window.innerWidth;
    const vh = vv ? vv.height : window.innerHeight;
    const ox = vv ? vv.offsetLeft : 0;
    const oy = vv ? vv.offsetTop : 0;
    const margin = 8;
    const gap = 4;
    const anchor = button ? button.getBoundingClientRect()
        : { left: ox + vw / 2, right: ox + vw / 2, top: oy + vh / 2, bottom: oy + vh / 2 };
    // Measure the natural size first, then cap it to the roomier side.
    menu.style.maxHeight = '';
    menu.style.left = '0px';
    menu.style.top = '0px';
    const natural = menu.offsetHeight;
    const spaceBelow = (oy + vh) - anchor.bottom - gap - margin;
    const spaceAbove = anchor.top - oy - gap - margin;
    const openDown = spaceBelow >= Math.min(natural, 160) || spaceBelow >= spaceAbove;
    menu.style.maxHeight = `${Math.max(96, Math.floor((openDown ? spaceBelow : spaceAbove)))}px`;
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    const left = Math.max(ox + margin, Math.min(anchor.right - w, ox + vw - w - margin));
    const wanted = openDown ? anchor.bottom + gap : anchor.top - gap - h;
    const top = Math.max(oy + margin, Math.min(wanted, oy + vh - h - margin));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.classList.toggle('opens-up', !openDown);
}

function openVersionAddMenu() {
    const $menu = addMenu();
    if (!$menu.length || !$menu.children().length) return;
    const menu = $menu[0];
    if (!addMenuHome) {
        addMenuHome = { parent: menu.parentNode, next: menu.nextSibling };
        // Carry the Workshop's theme tokens along: the scoped theme rules no
        // longer match once the node sits on <body>.
        const content = $modal.find('.rpg-settings-popup-content')[0];
        if (content && typeof getComputedStyle === 'function') {
            const cs = getComputedStyle(content);
            for (const token of ADD_MENU_TOKENS) {
                const value = cs.getPropertyValue(token);
                if (value) menu.style.setProperty(token, value.trim());
            }
        }
        document.body.appendChild(menu);
    }
    menu.classList.add('is-floating');
    menu.hidden = false;
    $modal.find('#cw-version-add').attr('aria-expanded', 'true');
    placeAddMenu();
    if (!addMenuListeners) {
        const reposition = () => placeAddMenu();
        const closeOnOutsideScroll = (e) => { if (!menu.contains(e.target)) closeVersionAddMenu(); };
        window.addEventListener('resize', reposition);
        window.visualViewport?.addEventListener('resize', reposition);
        window.visualViewport?.addEventListener('scroll', reposition);
        document.addEventListener('scroll', closeOnOutsideScroll, true);
        addMenuListeners = () => {
            window.removeEventListener('resize', reposition);
            window.visualViewport?.removeEventListener('resize', reposition);
            window.visualViewport?.removeEventListener('scroll', reposition);
            document.removeEventListener('scroll', closeOnOutsideScroll, true);
        };
    }
    $menu.find('button').first().trigger('focus');
}

function closeVersionAddMenu() {
    const $menu = addMenu();
    if (!$menu.length) return;
    const menu = $menu[0];
    menu.hidden = true;
    menu.classList.remove('is-floating', 'opens-up');
    menu.style.maxHeight = '';
    menu.style.left = '';
    menu.style.top = '';
    if (addMenuListeners) {
        addMenuListeners();
        addMenuListeners = null;
    }
    if (addMenuHome) {
        const { parent, next } = addMenuHome;
        addMenuHome = null;
        for (const token of ADD_MENU_TOKENS) menu.style.removeProperty(token);
        if (parent && parent.isConnected) parent.insertBefore(menu, next && next.parentNode === parent ? next : null);
    }
    if ($modal) $modal.find('#cw-version-add').attr('aria-expanded', 'false');
}

/** The portrait bar's display size; every crop is redrawn at this size as PNG. */
const PORTRAIT_W = 660;
const PORTRAIT_H = 880;

/**
 * The image Recrop portrait starts from: the file picked in this session
 * (uncropped, so a tight crop can be widened again), else the saved
 * portrait, else, for an NPC, the full-size card or portraits/ folder image
 * the bar is already showing (not its thumbnail, which would crop soft).
 */
function recropSource() {
    if (!draft) return '';
    if (draft.portraitSource) return draft.portraitSource;
    if (draft.avatarFullRes || draft.avatar) return draft.avatarFullRes || draft.avatar;
    if (!draft.isUser && draft.name) {
        try { return resolveFullPortrait(draft.name) || resolvePortrait(draft.name) || ''; } catch (e) { return ''; }
    }
    return '';
}

function syncRecropButton() {
    if (!$modal) return;
    $modal.find('#cw-portrait-recrop').prop('disabled', !recropSource());
}

/** A data URL for an image, fetching it first when it is a path. */
async function imageToDataUrl(src) {
    if (!src) throw new Error('No portrait to crop.');
    if (/^data:/i.test(src)) return src;
    const res = await fetch(src, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Couldn't load the portrait (${res.status}).`);
    return await getBase64Async(await res.blob());
}

/**
 * Opens SillyTavern's crop popup on an image (3:4, like the portrait bar's
 * own Upload Portrait), redraws the crop at portrait size and puts it on
 * stage as the draft's portrait. Shared by Upload portrait and Recrop
 * portrait. Resolves false when the user cancels or the draft changed
 * while the popup was open.
 */
async function cropPortraitOntoStage(dataUrl, { recrop = false } = {}) {
    const startDraft = draft;
    if (!startDraft) return false;
    const safeName = (startDraft.name || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const verb = recrop ? 'Recrop' : 'Crop';
    const titleHtml = startDraft.isUser
        ? `<h3>${verb} portrait for user character: ${safeName}</h3>`
        : `<h3>${verb} portrait for ${safeName}</h3>`;
    const croppedImage = await callGenericPopup(
        titleHtml,
        POPUP_TYPE.CROP,
        '',
        { cropAspect: 3 / 4, cropImage: dataUrl },
    );
    if (!croppedImage) {
        console.log(`[Dooms Tracker] Workshop: portrait ${recrop ? 'recrop' : 'crop'} cancelled`);
        return false;
    }
    if (draft !== startDraft) return false;
    // The CROP popup returns a low-res JPEG at the crop pixel size; redrawing
    // it at portrait resolution keeps it crisp in the bar and the bubbles.
    const hiResDataUrl = await upscaleImage(String(croppedImage), PORTRAIT_W, PORTRAIT_H);
    if (draft !== startDraft) return false;
    draft.avatar = hiResDataUrl;
    draft.avatarFullRes = hiResDataUrl;
    draft.dirty.avatar = true;
    // Keep what the crop was cut from, so Recrop can start from it again.
    draft.portraitSource = dataUrl;
    setStagePortrait(hiResDataUrl);
    return true;
}

/**
 * Puts a portrait on the stage with a crossfade: the new image loads on the
 * back layer, is decoded, and only then swaps to the front. A stale load
 * (tile clicked twice quickly) is ignored via stageToken. No src = the
 * placeholder. Instant under performance mode / reduced motion.
 */
function setStagePortrait(src) {
    const token = ++stageToken;
    const $a = $modal.find('#cw-stage-a');
    const $b = $modal.find('#cw-stage-b');
    const $placeholder = $modal.find('#cw-preview-placeholder');
    if (!$a.length || !$b.length) return;
    const front = $a.hasClass('is-front') ? $a : $b;
    const back = front.is($a) ? $b : $a;
    syncRecropButton();
    if (!src) {
        front.removeClass('is-front');
        back.removeClass('is-front');
        $placeholder.prop('hidden', false);
        $modal.find('.cw-stage-art').addClass('is-empty');
        // Release the decoded bitmaps once the fade has run.
        setTimeout(() => { if (stageToken === token) { $a.removeAttr('src'); $b.removeAttr('src'); } }, VERSION_SWITCH_MS + 50);
        return;
    }
    $modal.find('.cw-stage-art').removeClass('is-empty');
    // Same image already on stage: nothing to do.
    if (front.hasClass('is-front') && front.attr('src') === src) {
        $placeholder.prop('hidden', true);
        return;
    }
    const swap = () => {
        if (stageToken !== token) return;
        $placeholder.prop('hidden', true);
        back.addClass('is-front');
        front.removeClass('is-front');
    };
    const img = back[0];
    back.attr('src', src);
    if (motionDisabled() || typeof img.decode !== 'function') {
        swap();
        return;
    }
    img.decode().then(swap).catch(swap);
}


/**
 * Cancel a pending inject for this character:
 *  - clears the SillyTavern extension prompt so the AI doesn't receive the
 *    one-shot scene-direction text
 *  - disarms the portrait-attach MESSAGE_SENT listener if armed
 *  - removes the character from the present list (undoes cw-57's splice)
 *  - removes them from the pending set and broadcasts the new state
 * Leaves knownCharacters, Workshop data, and lorebook activation alone —
 * those were either pre-existing or user-chosen, and keeping them avoids
 * surprise data loss.
 */
export function cancelInject(name) {
    if (!name) return;
    const key = String(name).toLowerCase();
    const entry = pendingInjects.get(key);
    if (!entry) return;

    // Clear the extension-prompt text if this cancel is for the most
    // recently armed inject. If multiple were queued in rapid succession,
    // we optimistically clear — a subsequent GENERATION_ENDED would have
    // cleared it anyway.
    try {
        setExtensionPrompt(INJECT_SLOT, '', extension_prompt_types.IN_PROMPT, 0, false);
    } catch (e) { /* best-effort */ }
    pendingInjectClear = false;
    injectStartsToSkip = 0;

    // Disarm the portrait-attach listener if one was armed for this char.
    try { entry.disarmAttach?.(); } catch (e) {}

    // Undo the "present now" splice ONLY if we actually added it. If the
    // character was already in the live tracker (AI confirmed them on a
    // prior turn), the inject was a no-op splice and unmarking would
    // erroneously remove a legitimately-present character.
    if (entry.didSplice) {
        try { unmarkCharacterPresentNow(entry.name); } catch (e) {}
    }

    pendingInjects.delete(key);
    broadcastInjectState(entry.name, false);

    try {
        if (window.toastr) window.toastr.info(`Inject cancelled for "${entry.name}".`, 'Character Workshop', { timeOut: 3000 });
    } catch (e) {}
    console.log(`[Dooms Tracker] Workshop: inject cancelled for "${entry.name}"`);
}

/**
 * Push back against a character the AI keeps writing into the scene
 * even after the inject prompt cleared. Sends a strong one-shot
 * direction telling the AI to drop them on the next turn — useful when
 * past chat history has cemented them in context.
 *
 * Side effects:
 *  - Cancels any pending inject for this character (since you can't be
 *    both injecting and ejecting them at once).
 *  - Removes them from the present-now splice if it was added by inject.
 *  - Soft-removes them from the panel via removedCharacters so they
 *    stop showing as a card while the eject is in flight.
 *  - Sets a one-shot extension prompt under EJECT_SLOT that clears on
 *    the next generation_ended (same lifecycle as inject).
 */
export function ejectFromScene(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;

    // If they're mid-inject, cancel that first (mutually exclusive).
    if (pendingInjects.has(trimmed.toLowerCase())) {
        try { cancelInject(trimmed); } catch (e) {}
    }

    // Soft-remove so the card disappears from the panel immediately.
    try {
        const removed = getActiveRemovedCharacters();
        if (Array.isArray(removed)) {
            const lower = trimmed.toLowerCase();
            const already = removed.some(n => typeof n === 'string' && n.toLowerCase() === lower);
            if (!already) {
                removed.push(trimmed);
                saveCharacterRosterChange();
            }
        }
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: ejectFromScene soft-remove failed', e);
    }

    // Build + queue the anti-inject prompt.
    const prompt = DEFAULT_EJECT_PROMPT.replace(/\{name\}/g, trimmed);
    try {
        setExtensionPrompt(EJECT_SLOT, prompt, extension_prompt_types.IN_PROMPT, 0, false);
        pendingEjectClear = true;
        ejectStartsToSkip = 1;
        console.log(`[Dooms Tracker] Workshop: queued scene-eject for "${trimmed}"`);
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: ejectFromScene setExtensionPrompt failed', e);
    }

    try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
    try {
        if (window.toastr) {
            window.toastr.info(
                `${trimmed} will be removed from the next AI response. If they keep returning, you may also need to edit recent chat messages where they appeared.`,
                'Character Ejected',
                { timeOut: 6000 },
            );
        }
    } catch (e) {}
}

/**
 * Force-clear ALL pending injections + Doom's extension-prompt slot. Used
 * when a character appears to be getting injected every turn (clear logic
 * jammed, AI continuing the pattern even after our slot cleared, etc.).
 *
 * Wipes:
 *  - the SillyTavern extension prompt under INJECT_SLOT
 *  - pendingInjectClear / injectStartsToSkip flags
 *  - every entry in pendingInjects (with disarmAttach if armed)
 *  - the portrait-bar overlay state via broadcast (one event per entry)
 *
 * Does NOT touch knownCharacters, characterInjection (description /
 * lorebook / promptTemplate), characterColors, or any user-stored data.
 */
export function clearAllInjects() {
    let count = 0;

    try {
        setExtensionPrompt(INJECT_SLOT, '', extension_prompt_types.IN_PROMPT, 0, false);
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: clearAllInjects setExtensionPrompt failed', e);
    }
    // Also clear any pending eject — same logical bucket of "stuck
    // one-shot directions we want gone".
    try {
        setExtensionPrompt(EJECT_SLOT, '', extension_prompt_types.IN_PROMPT, 0, false);
    } catch (e) {}
    pendingInjectClear = false;
    injectStartsToSkip = 0;
    pendingEjectClear = false;
    ejectStartsToSkip = 0;

    for (const [, entry] of pendingInjects) {
        // Match cancelInject's per-character cleanup so each cancelled
        // character returns to the same place they would've been before
        // Inject was clicked: out of the Present splice (only if we
        // added it), off the INJECTING overlay, and with their attach
        // listener disarmed. Skip unmark for entries the AI had already
        // confirmed pre-inject.
        try { entry.disarmAttach?.(); } catch (e) {}
        if (entry.didSplice) {
            try { unmarkCharacterPresentNow(entry.name); } catch (e) {}
        }
        broadcastInjectState(entry.name, false);
        count++;
    }
    pendingInjects.clear();

    // Belt-and-suspenders: even if every per-character unmark above
    // already triggered a re-render, run one final pass so the panel +
    // thoughts surface settle on a clean state regardless of order.
    try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}

    try {
        if (window.toastr) {
            const msg = count > 0
                ? `Cleared ${count} pending injection${count === 1 ? '' : 's'} and wiped the inject prompt slot.`
                : 'No pending injections tracked. Inject prompt slot wiped just in case.';
            window.toastr.info(msg, 'Character Workshop', { timeOut: 4000 });
        }
    } catch (e) {}
    console.log(`[Dooms Tracker] Workshop: clearAllInjects — cleared ${count} pending`);
}

// ---------------------------------------------------------------------------

function ensureModal() {
    if ($modal && $modal.length) return true;
    $modal = $('#character-workshop-popup');
    if (!$modal.length) {
        console.warn('[Dooms Tracker] #character-workshop-popup not in DOM — template.html missing block?');
        $modal = null;
        return false;
    }
    return true;
}

/**
 * The draft of one version of a character, with the sides written for the
 * player's characters (D234): the relationship and the description kept
 * for one of them, read in their story in place of the shared ones. They
 * ride with the version, like the relationship itself. `withFor` is who
 * the Workshop's "For" switch is on: '' for everyone, else a user
 * character. A card opens on the side of whoever is played when one is
 * written for them, and on everyone otherwise.
 */
function buildDraft(name, isUser = false, versionId = null) {
    const d = buildVersionDraft(name, isUser, versionId);
    if (d.isUser) return d;
    d.with = d.isLive ? withOf(extensionSettings, name) : (cleanWith((readVersion(d.versionId, name) || {}).with) || {});
    d.withFor = sideKey(d.with, resolveActiveUserName());
    d.dirty.with = false;
    return d;
}

/** The key a user character's side is kept under in a draft's sides, whatever its case; '' when none is written. */
function sideKey(sides, player) {
    const want = String(player || '').trim().toLowerCase();
    if (!want || !sides || typeof sides !== 'object') return '';
    return Object.keys(sides).find(k => k.toLowerCase() === want) || '';
}

/** Whether the "For" switch is on one of the player's characters (D234). Never for the player's own card. */
function editingSide() {
    return !!(draft && !draft.isUser && draft.withFor);
}

/** The relationship the chips show: the side's own while the switch is on a player, else the shared one. */
function shownRelationship() {
    if (!draft) return '';
    return editingSide() ? String((draft.with[draft.withFor] || {}).relationship || '') : String(draft.relationship || '');
}

/** The description the box shows: the side's own while the switch is on a player, else the shared one. */
function shownDescription() {
    if (!draft) return '';
    return editingSide() ? String((draft.with[draft.withFor] || {}).description || '') : String(draft.injection.description || '');
}

/** Sets a field of the side the switch is on; an empty field is dropped, and a side with neither is. */
function setSideField(field, value) {
    if (!editingSide()) return;
    const side = { ...(draft.with[draft.withFor] || {}) };
    const v = String(value || '');
    if (v.trim()) side[field] = v; else delete side[field];
    if (Object.keys(side).length) draft.with[draft.withFor] = side; else delete draft.with[draft.withFor];
    draft.dirty.with = true;
}

function buildVersionDraft(name, isUser = false, versionId = null) {
    if (isUser) {
        const u = extensionSettings?.userCharacters?.[name] || {};
        // The portrait, description, knives and voice belong to the version
        // on the stage: the card itself when that version is live, else its
        // saved copy (the parked Base or an inactive campaign's). Colour,
        // pronouns and the linked persona are the card's own, the same
        // whichever version is on the stage.
        const version = versionId || defaultVersionFor(name, true);
        const live = isLiveVersion(version, name, true);
        const p = live ? u : (readVersion(version, name, true) || {});
        const inj = p.injection && typeof p.injection === 'object' ? p.injection : {};
        return {
            name,
            isUser: true,
            versionId: version,
            isLive: live,
            color: typeof u.color === 'string' ? u.color : '',
            avatar: typeof p.avatar === 'string' ? p.avatar : '',
            avatarFullRes: typeof p.avatarFullRes === 'string' ? p.avatarFullRes : '',
            pronouns: typeof u.pronouns === 'string' ? u.pronouns : '',
            linkedPersona: typeof u.linkedPersona === 'string' ? u.linkedPersona : '',
            cards: cardsOf(u),    // the character cards this one is played on (D230)
            // The Portrait prompt and the LoRAs of the player's card live on
            // its entry (D91): the generator and scene pictures read them there.
            appearance: typeof u.appearance === 'string' ? u.appearance : '',
            loras: typeof u.loras === 'string' ? u.loras : '',
            // Reuse same field names as NPC draft so render code can be shared
            relationship: '',
            injection: {
                description: typeof inj.description === 'string' ? inj.description : '',
                lorebook: typeof inj.lorebook === 'string' ? inj.lorebook : '',
                promptTemplate: typeof inj.promptTemplate === 'string' ? inj.promptTemplate : '',
                dialogue: typeof inj.dialogue === 'string' ? inj.dialogue : '',    // example lines of how they speak (D212)
            },
            knives: Array.isArray(p.knives) ? p.knives.map(k => ({ ...k })) : [],
            attributes: getSheet(extensionSettings, name, true, attributeDefs(extensionSettings, { all: true })),
            proficiencies: getProficiencies(extensionSettings, name, true),
            voice: cloneVoice(p.voice),
            // Aliases are NPC-only (a persona's name is the player's own);
            // kept on the draft so shared render code can no-op safely.
            aliases: [],
            dirty: { color: false, avatar: false, injection: false, relationship: false, pronouns: false, linkedPersona: false, cards: false, knives: false, aliases: false, voice: false, attributes: false, appearance: false, loras: false },
        };
    }
    const version = versionId || defaultVersionFor(name);
    // Live = this version IS the flat stores right now (the active
    // campaign's version, or Base when no campaign overrides the name).
    // Anything else is read from its saved copy (shadowed Base or an
    // inactive campaign's bucket) and written back there on Save.
    const live = isLiveVersion(version, name);
    const npcAliases = extensionSettings?.characterAliases?.[name];
    // Read color from the chat-aware getter so we see the same value
    // commitDraft writes (and that the PCP renders). When
    // perChatCharacterTracking is on, the global characterColors is
    // typically empty for this character — the real value lives in
    // chat_metadata.dooms_tracker.characterColors. Colour is per chat, not
    // per version; aliases are a global name mapping. Both are read the
    // same way whatever version is on the stage.
    const activeColors = getActiveCharacterColors() || {};
    const common = {
        name,
        isUser: false,
        versionId: version,
        isLive: live,
        color: activeColors[name] || '',
        bubbleFill: !!(getActiveBubbleFills() || {})[name],
        bubbleFillColor: bubbleFillEntryColor((getActiveBubbleFills() || {})[name], 'fill'),
        bubbleInkColor: bubbleFillEntryColor((getActiveBubbleFills() || {})[name], 'ink'),
        aliases: Array.isArray(npcAliases) ? npcAliases.filter(a => typeof a === 'string') : [],
        // Per name, like aliases: the same sheet whichever version is on the stage.
        attributes: getSheet(extensionSettings, name, false, attributeDefs(extensionSettings, { all: true })),
        proficiencies: getProficiencies(extensionSettings, name, false),
        dirty: { color: false, bubbleFill: false, avatar: false, injection: false, relationship: false, knives: false, aliases: false, appearance: false, loras: false, voice: false, attributes: false },
    };
    if (live) {
        const inj = extensionSettings?.characterInjection?.[name] || {};
        const npcKnives = extensionSettings?.characterKnives?.[name];
        return {
            ...common,
            avatar: extensionSettings?.npcAvatars?.[name] || '',
            avatarFullRes: extensionSettings?.npcAvatarsFullRes?.[name] || '',
            relationship: resolveCurrentRelationship(name),
            injection: {
                description: typeof inj.description === 'string' ? inj.description : '',
                lorebook: typeof inj.lorebook === 'string' ? inj.lorebook : '',
                promptTemplate: typeof inj.promptTemplate === 'string' ? inj.promptTemplate : '',
                dialogue: typeof inj.dialogue === 'string' ? inj.dialogue : '',    // example lines of how they speak (D212)
            },
            knives: Array.isArray(npcKnives) ? npcKnives.map(k => ({ ...k })) : [],
            appearance: typeof extensionSettings?.characterAppearance?.[name] === 'string' ? extensionSettings.characterAppearance[name] : '',
            loras: typeof extensionSettings?.characterLoras?.[name] === 'string' ? extensionSettings.characterLoras[name] : '',
            voice: cloneVoice(extensionSettings?.characterVoices?.[name]),
        };
    }
    // readVersion returns null for a shadowed Base that had no entry — an
    // empty version, not an error.
    const p = readVersion(version, name) || {};
    const inj = p.injection && typeof p.injection === 'object' ? p.injection : {};
    return {
        ...common,
        avatar: typeof p.avatar === 'string' ? p.avatar : '',
        avatarFullRes: typeof p.avatarFullRes === 'string' ? p.avatarFullRes : '',
        // No AI-classification fallback here: that is live tracker data,
        // which belongs to whatever version the chat is using.
        relationship: typeof p.relationship === 'string' ? p.relationship : '',
        injection: {
            description: typeof inj.description === 'string' ? inj.description : '',
            lorebook: typeof inj.lorebook === 'string' ? inj.lorebook : '',
            promptTemplate: typeof inj.promptTemplate === 'string' ? inj.promptTemplate : '',
            dialogue: typeof inj.dialogue === 'string' ? inj.dialogue : '',    // example lines of how they speak (D212)
        },
        knives: Array.isArray(p.knives) ? p.knives.map(k => ({ ...k })) : [],
        appearance: typeof p.appearance === 'string' ? p.appearance : '',
        loras: typeof p.loras === 'string' ? p.loras : '',
        voice: cloneVoice(p.voice),
    };
}

/** A stored VoiceRef copied for the draft, or null. */
function cloneVoice(ref) {
    if (!ref || typeof ref !== 'object') return null;
    if (typeof ref.id === 'string' && ref.id) return { ...ref };
    // An imported designed voice not created yet: kept so the Voice tab can offer "Create voice".
    if (ref.id === null && typeof ref.pendingDesign === 'string' && ref.pendingDesign) return { ...ref };
    return null;
}

function resolveCurrentRelationship(name) {
    // Persistent user-set override wins over the AI's per-turn classification.
    const override = extensionSettings?.characterRelationships?.[name];
    if (typeof override === 'string' && override) return override;
    // Fallback: best-effort read from the AI's volatile tracker data.
    try {
        const raw = window?.dooms_lastGeneratedData?.characterThoughts;
        if (!raw) return '';
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const list = parsed?.characters || [];
        const found = list.find(c => c?.name === name);
        return found?.relationship?.status || '';
    } catch (e) {
        return '';
    }
}

function renderTitle() {
    $modal.find('#cw-char-title').text(draft.name);
    $modal.find('#cw-user-badge').prop('hidden', !draft.isUser);
    $modal.find('#cw-modal-title').text(draft.isUser ? 'User Character Workshop' : 'Character Workshop');
    $modal.find('#cw-inject-label').text(draft.isUser ? 'Inject persona' : 'Inject into Scene');
}

/**
 * Renders the theme picker shown when Generate Knives is clicked.
 * Picking a chip starts the actual generation with that theme.
 */
function renderKnifeThemePicker() {
    const $sugg = $modal.find('#cw-knife-suggestions');
    const chips = KNIFE_THEMES.map((t, i) => `
        <button type="button" class="rpg-rel-chip cw-knife-theme-chip" data-theme-index="${i}" title="${escapeHtml(t.guidance)}">
            <span>${t.emoji}</span> ${t.label}
        </button>
    `).join('');
    $sugg.prop('hidden', false).html(`
        <p class="helper" style="margin: 0 0 6px;">What kind of knives should the AI forge?</p>
        <div class="rpg-rel-chips">${chips}</div>
    `);
}

/**
 * Renders AI-generated knife suggestions as checkbox rows so the player
 * can pick which ones to keep. Suggestions are stashed on the container's
 * data so the Keep handler can read them back by index.
 */
function renderKnifeSuggestions(suggestions) {
    const $sugg = $modal.find('#cw-knife-suggestions');
    const rows = suggestions.map((text, i) => `
        <label class="cw-knife-suggestion">
            <input type="checkbox" data-index="${i}">
            <span class="rpg-dc-knife-icon">🔪</span>
            <span class="rpg-dc-knife-text">${escapeHtml(text)}</span>
        </label>
    `).join('');
    $sugg.prop('hidden', false).html(`
        <p class="helper" style="margin: 0 0 4px;">Pick the knives worth keeping — the rest are discarded:</p>
        ${rows}
        <div class="cw-knife-sugg-actions">
            <button type="button" class="rpg-btn rpg-btn-primary" id="cw-knife-sugg-keep">
                <i class="fa-solid fa-check"></i> Keep selected
            </button>
            <button type="button" class="rpg-btn rpg-btn-ghost" id="cw-knife-sugg-discard">Discard all</button>
        </div>
    `);
    $sugg.data('suggestions', suggestions);
}

function clearKnifeSuggestions() {
    $modal.find('#cw-knife-suggestions').prop('hidden', true).empty().removeData('suggestions');
}

function renderKnives() {
    const $list = $modal.find('#cw-knives-list');
    if (!$list.length) return;
    const knives = draft?.knives || [];
    if (!knives.length) {
        $list.html('<div class="rpg-dc-knives-empty">No knives yet — story beats you add here lie in wait until the Doom Counter strikes while this character is in the scene.</div>');
        return;
    }
    $list.html(knives.map(k => `
        <div class="rpg-dc-knife-row${k.used ? ' rpg-dc-knife-used' : ''}" data-id="${escapeHtml(k.id)}">
            <span class="rpg-dc-knife-icon">🔪</span>
            <span class="rpg-dc-knife-text">${escapeHtml(k.text)}</span>
            ${k.used ? `
                <span class="rpg-dc-knife-used-badge">used</span>
                <button class="rpg-dc-knife-btn rpg-dc-knife-rearm" type="button" title="Re-arm this knife so it can be offered again"><i class="fa-solid fa-rotate-left"></i></button>
            ` : ''}
            <button class="rpg-dc-knife-btn rpg-dc-knife-delete" type="button" title="Delete knife"><i class="fa-solid fa-trash"></i></button>
        </div>
    `).join(''));
}

function isHiddenFromPanel(name) {
    try {
        const removed = getActiveRemovedCharacters();
        if (!Array.isArray(removed)) return false;
        const lower = String(name || '').toLowerCase();
        return removed.some(n => typeof n === 'string' && n.toLowerCase() === lower);
    } catch (e) { return false; }
}

function renderHiddenBanner() {
    // The hidden-from-panel banner only applies to NPCs (user characters
    // aren't added to the chat's removedCharacters list).
    if (draft?.isUser) {
        $modal.find('#cw-hidden-banner').prop('hidden', true);
        return;
    }
    const hidden = !!draft && isHiddenFromPanel(draft.name);
    $modal.find('#cw-hidden-banner').prop('hidden', !hidden);
}

function restoreCharacterToPanel() {
    if (!draft) return;
    const name = draft.name;
    try {
        const removed = getActiveRemovedCharacters();
        if (Array.isArray(removed) && removed.length) {
            const lower = String(name || '').toLowerCase();
            for (let i = removed.length - 1; i >= 0; i--) {
                if (typeof removed[i] === 'string' && removed[i].toLowerCase() === lower) {
                    removed.splice(i, 1);
                }
            }
            saveCharacterRosterChange();
        }
        clearPortraitCache();
        updatePortraitBar();
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: restoreCharacterToPanel failed', e);
    }
    renderHiddenBanner();
    try {
        if (window.toastr) window.toastr.success(`"${name}" returned to the panel.`, 'Character Workshop', { timeOut: 3000 });
    } catch (e) {}
}

function renderAliases() {
    const $tags = $modal.find('#cw-alias-tags');
    if (!$tags.length) return;
    const aliases = draft?.aliases || [];
    if (!aliases.length) {
        $tags.html('<span class="cw-alias-empty">No aliases yet.</span>');
        return;
    }
    $tags.html(aliases.map(a => `
        <span class="cw-alias-tag">${escapeHtml(a)}
            <button type="button" class="cw-alias-remove" data-alias="${escapeHtml(a)}" title="Remove alias">&times;</button>
        </span>
    `).join(''));
}

// ─── Voice tab (src/systems/ui/voicePane.js, loaded on first open) ─────────

let voicePaneModule = null;

/** Re-renders the Voice tab from the draft. No-op until the tab has been opened once. */
function renderVoice() {
    if (!voicePaneModule || !draft || !$modal) return;
    const host = $modal.find('#cw-voice-pane')[0];
    if (!host) return;
    let isCardCharacter = false;
    try { isCardCharacter = !draft.isUser && String(getContext()?.name2 || '').toLowerCase() === String(draft.name).toLowerCase(); } catch (e) {}
    const colors = getActiveCharacterColors() || {};
    const myColor = String(draft.color || colors[draft.name] || '').toLowerCase();
    const sharesColorWith = myColor
        ? Object.entries(colors).filter(([n, c]) => n !== draft.name && String(c || '').toLowerCase() === myColor).map(([n]) => n)
        : [];
    voicePaneModule.renderVoicePane(host, {
        name: draft.name,
        isUser: draft.isUser,
        isLive: draft.isLive,
        versionLabel: versionLabel(draft.versionId),
        isBase: draft.versionId === BASE_VERSION,
        voice: draft.voice,
        isCardCharacter,
        sharesColorWith,
        // For "Draft from card" in the voice designer.
        card: {
            appearance: typeof draft.appearance === 'string' ? draft.appearance : '',
            description: draft.injection?.description || '',
        },
        onChange(ref) {
            if (!draft) return;
            // A new voice keeps the character's delivery note: it describes
            // them, not the voice. Remove (null) takes the note with it.
            const keep = draft.voice && typeof draft.voice.note === 'string' && draft.voice.note.trim() ? { note: draft.voice.note } : {};
            draft.voice = ref ? { ...keep, ...ref } : null;
            draft.dirty.voice = true;
            renderVoice();
        },
        onNoteChange(note) {
            if (!draft || !draft.voice) return;
            const text = String(note || '').slice(0, 300);
            const { note: _old, ...rest } = draft.voice;
            draft.voice = text.trim() ? { ...rest, note: text } : rest;
            draft.dirty.voice = true;
        },
    });
}

async function openVoicePane() {
    if (!voicePaneModule) {
        try {
            voicePaneModule = await import('./voicePane.js');
        } catch (e) {
            console.error('[DES Workshop] Voice tab failed to load', e);
            return;
        }
    }
    renderVoice();
}

// ─── Relationships tab (src/systems/ui/bondsPane.js, loaded on first open) ──

let bondsPaneModule = null;

/** Draws the Relationships tab for the character open. Not part of the draft: it shows and changes the open chat's own. */
async function openBondsPane() {
    if (!bondsPaneModule) {
        try {
            bondsPaneModule = await import('./bondsPane.js');
        } catch (e) {
            console.error('[DES Workshop] Relationships tab failed to load', e);
            return;
        }
    }
    if (!draft || !$modal) return;
    const host = $modal.find('#cw-bonds-pane')[0];
    if (host) bondsPaneModule.renderBondsPane(host, { name: draft.name, isUser: !!draft.isUser });
}

// ─── Attributes tab (src/systems/ui/attributesPane.js, loaded on first open) ─

let attributesPaneModule = null;

/** Re-renders the Attributes tab from the draft. No-op until the tab has been opened once. */
function renderAttributes() {
    if (!attributesPaneModule || !draft || !$modal) return;
    const host = $modal.find('#cw-attributes-pane')[0];
    if (!host) return;
    attributesPaneModule.renderAttributesPane(host, {
        name: draft.name,
        isUser: draft.isUser,
        defs: attributeDefs(extensionSettings, { all: true }),
        scores: draft.attributes || {},
        proficiencies: draft.proficiencies || [],
        profBonus: attributesConfig(extensionSettings).proficiencyBonus,
        attributesOn: attributesOn(extensionSettings),
        // What "Suggest from the story" shows the game master (§11.3).
        description: draft.injection?.description || '',
        appearance: draft.appearance || '',
        onChange(scores, proficiencies) {
            if (!draft) return;
            draft.attributes = { ...scores };
            draft.proficiencies = Array.isArray(proficiencies) ? [...proficiencies] : [];
            draft.dirty.attributes = true;
        },
    });
}

async function openAttributesPane() {
    if (!attributesPaneModule) {
        try {
            attributesPaneModule = await import('./attributesPane.js');
        } catch (e) {
            console.error('[DES Workshop] Attributes tab failed to load', e);
            return;
        }
    }
    renderAttributes();
}

function renderIdentity() {
    $modal.find('#cw-name').val(draft.name);
    renderWithSwitch();    // hidden for the player's own card, and where there is nothing to choose
    if (draft.isUser) {
        renderPronounChips();
        renderLinkedPersonaSelect();
        renderPlayedCards();
        renderActiveButton();
        // Show pronouns in the preview slot in place of the relationship label
        $modal.find('#cw-preview-rel').text(draft.pronouns ? `(${draft.pronouns})` : '');
    } else {
        renderRelationshipChips();
        paintRelationship();
        // NB: the carousel's scroll position and arrow states are NOT set
        // here — this runs while the modal is still display:none, so the
        // strip has no width to measure. openCharacterWorkshop syncs them
        // once the modal is actually laid out.
    }
    $modal.find('#cw-preview-name').text(draft.name);
    applyPreviewColor(draft.color || '#e94560');
}

/**
 * Marks the chip of the relationship the "For" switch shows, and says the
 * one in effect under the portrait: a player with none of their own reads
 * the shared one (D234).
 */
function paintRelationship() {
    const shown = shownRelationship().toLowerCase();
    // Attribute-selector lookup would break on a name containing a
    // quote, and these are user-typed now — match in JS instead.
    $modal.find('#cw-rel-chips .rpg-rel-chip').each(function () {
        const $chip = $(this);
        const matches = !!shown && ($chip.attr('data-rel') || '').toLowerCase() === shown;
        $chip.toggleClass('selected', matches);
        $chip.attr('aria-checked', matches ? 'true' : 'false');
    });
    const inEffect = shownRelationship() || String(draft.relationship || '');
    $modal.find('#cw-preview-rel').text(inEffect ? `${relationshipEmojiFor(inEffect)} ${inEffect}`.trim() : '');
}

/**
 * The "For" switch (D234): who the relationship and the description on
 * show are written for. Everyone, then each of the player's characters.
 * It is drawn above both fields and is one switch; with fewer than two
 * user characters and nothing written for one, there is nothing to choose
 * and it is not drawn.
 */
function renderWithSwitch() {
    const $hosts = $modal.find('.cw-with-switch');
    if (!$hosts.length) return;
    const users = Object.keys(extensionSettings.userCharacters && typeof extensionSettings.userCharacters === 'object' ? extensionSettings.userCharacters : {});
    const choices = draft && !draft.isUser ? withChoices(users, draft.with) : [];
    if (draft && !draft.isUser && draft.withFor && !choices.some(c => c.id === draft.withFor)) draft.withFor = '';
    if (!choices.length) {
        $hosts.prop('hidden', true).empty();
        $modal.find('.cw-with-hint').prop('hidden', true).empty();
        syncDescriptionBox();
        return;
    }
    const played = String(resolveActiveUserName() || '').toLowerCase();
    const html = `<span class="cw-with-label">For</span>${choices.map(c => {
        const on = c.id === draft.withFor;
        const isPlayed = !!c.id && c.id.toLowerCase() === played;
        const title = !c.id ? 'What every story reads, unless something is written for its player'
            : `${c.written ? 'Written' : 'Nothing written'} for ${c.label}${isPlayed ? ', who this chat is played as' : ''}${c.gone ? '. No longer one of your user characters' : ''}`;
        return `<button type="button" class="cw-with-chip${on ? ' selected' : ''}${c.id && c.written ? ' is-written' : ''}${c.gone ? ' is-gone' : ''}" role="radio" aria-checked="${on ? 'true' : 'false'}" data-with="${escapeHtml(c.id)}" title="${escapeHtml(title)}">${escapeHtml(c.label)}${isPlayed ? '<span class="cw-with-played">playing</span>' : ''}</button>`;
    }).join('')}`;
    $hosts.prop('hidden', false).html(html);
    const who = draft.withFor;
    const shared = String(draft.relationship || '');
    $modal.find('#cw-with-hint-rel').prop('hidden', !who).text(who
        ? `Set for ${who} only. With no chip picked, ${who}'s story uses the one for everyone${shared ? ` (${shared})` : ''}.`
        : '');
    syncDescriptionBox();
}

/** The description box under the "For" switch: its text, and what an empty one means for a player. */
function syncDescriptionBox() {
    const $box = $modal.find('#cw-inj-description');
    if (!$box.length || !draft) return;
    if ($box.attr('data-placeholder') === undefined) $box.attr('data-placeholder', $box.attr('placeholder') || '');
    const who = editingSide() ? draft.withFor : '';
    if ($box.val() !== shownDescription()) $box.val(shownDescription());    // never rewritten under the caret
    $box.attr('placeholder', who ? `Nothing written for ${who}: their story reads the description for everyone. Write here what it should read in its place.` : $box.attr('data-placeholder'));
    const shared = String(draft.injection.description || '').trim();
    const $hint = $modal.find('#cw-with-hint-desc');
    if (!who) { $hint.prop('hidden', true).empty(); return; }
    const empty = !shownDescription().trim();
    $hint.prop('hidden', false).html(`${escapeHtml(`Read in ${who}'s story in place of the description for everyone.`)}${empty && shared ? ' <button type="button" class="cw-with-copy" id="cw-with-copy">Start from the one for everyone</button>' : ''}`);
}

/**
 * The relationship list, as configured in Settings → Workshop.
 *
 * Read through the same nested-then-flat fallback the rest of DES uses, so a
 * config saved by an older version still resolves. Falls back to the shipped
 * five only when there's no config at all — an empty object is a deliberate
 * "no relationships", not something to paper over.
 */
function getRelationshipOptions() {
    const pc = extensionSettings.trackerConfig?.presentCharacters;
    const map = pc?.relationships?.relationshipEmojis || pc?.relationshipEmojis;
    if (!map) return { 'Lover': '❤️', 'Friend': '⭐', 'Ally': '🤝', 'Enemy': '⚔️', 'Neutral': '⚖️' };
    return map;
}

/** Emoji for a relationship name, matched case-insensitively. */
function relationshipEmojiFor(name) {
    const target = String(name || '').toLowerCase();
    if (!target) return '';
    const entry = Object.entries(getRelationshipOptions())
        .find(([key]) => key.toLowerCase() === target);
    return entry ? entry[1] : '';
}

/**
 * Paints the relationship chips from config. Custom relationships land at the
 * end because insertion order is preserved by the emoji map they're added to.
 *
 * A relationship already on this character that's since been deleted from the
 * list is appended too, so opening the card doesn't silently drop a value the
 * user never asked to change.
 */
function renderRelationshipChips() {
    const $host = $modal.find('#cw-rel-chips');
    if (!$host.length) return;
    const options = getRelationshipOptions();
    const names = Object.keys(options);
    const current = shownRelationship();
    if (current && !names.some(n => n.toLowerCase() === current.toLowerCase())) {
        names.push(current);
    }
    $host.html(names.map(name => `
        <button type="button" class="rpg-rel-chip" role="radio" aria-checked="false"
                data-rel="${escapeHtml(name)}" data-emoji="${escapeHtml(options[name] || '')}"
                title="${escapeHtml(name)}"><span>${escapeHtml(options[name] || '')}</span> ${escapeHtml(name)}</button>
    `).join(''));
}

/** Greys out an arrow once the strip can't travel any further that way. */
function updateRelationshipArrows() {
    const el = $modal.find('#cw-rel-chips')[0];
    if (!el) return;
    // 1px of slack: fractional scroll widths mean the end is rarely exact.
    const atStart = el.scrollLeft <= 1;
    const atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 1;
    const overflows = el.scrollWidth > el.clientWidth + 1;
    const $arrows = $modal.find('.cw-rel-arrow');
    $arrows.toggleClass('hidden', !overflows);
    $arrows.filter('[data-dir="-1"]').prop('disabled', atStart);
    $arrows.filter('[data-dir="1"]').prop('disabled', atEnd);
}

function scrollSelectedRelationshipIntoView() {
    const el = $modal.find('#cw-rel-chips')[0];
    const chip = $modal.find('#cw-rel-chips .rpg-rel-chip.selected')[0];
    if (!el) return;
    if (!chip) { el.scrollLeft = 0; return; }
    // Centre it when possible; clamped by the browser at either end.
    el.scrollLeft = chip.offsetLeft - (el.clientWidth - chip.offsetWidth) / 2;
}

function renderPronounChips() {
    const current = (draft.pronouns || '').toLowerCase();
    const presets = ['he/him', 'she/her', 'they/them'];
    const isPreset = presets.includes(current);
    const isCustom = !!current && !isPreset;
    $modal.find('#cw-pronoun-chips .rpg-rel-chip').each(function () {
        const $chip = $(this);
        const value = ($chip.attr('data-pronouns') || '').toLowerCase();
        const matches = value === 'custom' ? isCustom : (value === current);
        $chip.toggleClass('selected', matches);
        $chip.attr('aria-checked', matches ? 'true' : 'false');
    });
    const $custom = $modal.find('#cw-pronouns-custom');
    if (isCustom) {
        $custom.val(draft.pronouns).prop('hidden', false);
    } else {
        $custom.val('').prop('hidden', true);
    }
}

/** The footer button says "Stop being active" on the character who is. */
function renderActiveButton() {
    const $btn = $modal?.find('#cw-set-active-persona');
    if (!$btn || !$btn.length || !draft) return;
    const active = !!draft.isUser && extensionSettings.activeUserCharacter === draft.name;
    $btn.html(active
        ? '<i class="fa-solid fa-user-xmark"></i> Stop being active'
        : '<i class="fa-solid fa-user-check"></i> Set as active persona');
    $btn.attr('title', active
        ? 'Let go: SillyTavern\'s personas work as normal again'
        : 'Set as active: SillyTavern\'s persona is switched to this character and kept so (one is made if none has this name), the narrator gets this Workshop description in place of the persona\'s, and they show in the Present Characters Panel');
}

function renderLinkedPersonaSelect() {
    const $sel = $modal.find('#cw-linked-persona');
    // Rebuild options from SillyTavern's persona registry. power_user.personas
    // is { avatarFilename: personaName }. Stash the avatar filename as the
    // value so we can sync ST persona switches to the active user character.
    let personas = {};
    try {
        // power_user is imported at module top from ST's power-user.js.
        // Fall through to the window reference in case some fork exposes
        // it that way, then to {} so we never crash here.
        const pu = power_user || (typeof window !== 'undefined' && window.power_user) || null;
        personas = (pu && pu.personas) || {};
    } catch (e) { personas = {}; }
    $sel.empty();
    $sel.append('<option value="">— None —</option>');
    for (const [avatarFile, personaName] of Object.entries(personas)) {
        const opt = document.createElement('option');
        opt.value = avatarFile;
        opt.textContent = personaName || avatarFile;
        $sel[0].appendChild(opt);
    }
    $sel.val(draft.linkedPersona || '');
}

/** SillyTavern's character cards as { avatar, name }, by name; the cards the scenes feature made for single scenes (D209) left out. */
function cardChoices() {
    let list = [];
    try { list = getContext().characters || []; } catch (e) { list = []; }
    const sceneCards = new Set();
    try {
        const worlds = extensionSettings.hub && extensionSettings.hub.worlds && typeof extensionSettings.hub.worlds === 'object' ? extensionSettings.hub.worlds : {};
        for (const w of Object.values(worlds)) for (const s of (w && Array.isArray(w.scenes) ? w.scenes : [])) if (s && s.ownCard && s.card) sceneCards.add(String(s.card));
    } catch (e) { /* no scenes */ }
    return list
        .filter(c => c && typeof c.avatar === 'string' && c.avatar && !sceneCards.has(c.avatar))
        .map(c => ({ avatar: c.avatar, name: String(c.name || c.avatar) }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.avatar.localeCompare(b.avatar));
}

/**
 * "Played on these character cards" (D230): the cards tied to this user
 * character as chips, and a list of the others to add from. A card tied
 * to another user character says so; adding it here moves it on Save.
 */
function renderPlayedCards() {
    const $tags = $modal.find('#cw-played-tags');
    const $add = $modal.find('#cw-played-add');
    if (!$tags.length || !$add.length || !draft || !draft.isUser) return;
    const choices = cardChoices();
    const nameOf = (avatar) => { const c = choices.find(x => x.avatar === avatar); return c ? c.name : `${avatar} (card not found)`; };
    const mine = Array.isArray(draft.cards) ? draft.cards : [];
    $tags.html(mine.length
        ? mine.map(a => `
        <span class="cw-alias-tag" title="${escapeHtml(a)}">${escapeHtml(nameOf(a))}
            <button type="button" class="cw-card-remove" data-card="${escapeHtml(a)}" title="Stop playing on this card" aria-label="Stop playing on ${escapeHtml(nameOf(a))}">&times;</button>
        </span>`).join('')
        : '<span class="cw-alias-empty">No cards yet: who is played follows the SillyTavern persona in use.</span>');
    $add.empty();
    $add.append('<option value="">Add a card&hellip;</option>');
    for (const o of cardOptions(choices, extensionSettings.userCharacters || {}, draft.name, mine)) {
        const opt = document.createElement('option');
        opt.value = o.avatar;
        opt.textContent = o.label;
        $add[0].appendChild(opt);
    }
    $add.val('');
}

function renderAppearance() {
    setStagePortrait(draft.avatar || '');
    $modal.find('#cw-appearance').val(draft.appearance || '');
    $modal.find('#cw-loras').val(draft.loras || '');
    // Rendering writes the LIVE stores (the generator stashes the current
    // portrait to history and saves), so it is only offered on the version
    // the chat is using; a saved-copy version would silently repaint the
    // live one instead.
    const $render = $modal.find('#cw-appearance-render');
    $render.prop('disabled', !draft.isUser && !draft.isLive);
    $render.attr('title', (!draft.isUser && !draft.isLive)
        ? 'Portraits render for the live version only — make this campaign active in the Lore Library first, or switch to the Live tile.'
        : 'Step 2: render a new portrait with the prompt above (or the automatic LLM prompt if the field is empty). The current portrait is kept and restorable.');
    $modal.find('#cw-bubble-fill').prop('checked', !!draft.bubbleFill);
    syncBubbleFillControls();
    const $palette = $modal.find('#cw-palette').empty();
    for (const { hex, name } of DIALOGUE_COLOR_LIST) {
        const isSelected = (draft.color || '').toLowerCase() === hex.toLowerCase();
        const $sw = $(`<button type="button" class="rpg-color-swatch${isSelected ? ' selected' : ''}"></button>`);
        $sw.css('background', hex);
        $sw.attr({
            role: 'radio',
            'aria-checked': isSelected ? 'true' : 'false',
            'aria-label': name,
            title: `${name} (${hex})`,
            'data-hex': hex,
        });
        $palette.append($sw);
    }
}

// Cache of available lorebook names; rebuilt every open so newly-created
// SillyTavern lorebooks show up without a reload. Used by the combobox
// filter to render the dropdown list.
let lorebookOptions = [];

/** The Dialogue tab (docs/long-shot-plan.md D212): the character's example lines, and how much of them a reply is sent. */
function renderDialogueCount() {
    const n = cleanDialogue(draft && draft.injection ? draft.injection.dialogue : '').length;
    const $c = $modal.find('#cw-dialogue-count');
    if (!$c.length) return;
    $c.text(!n ? 'Nothing written: nothing is sent for this character.'
        : n > DIALOGUE.perChar ? `${n.toLocaleString('en-US')} characters. The first ${DIALOGUE.perChar.toLocaleString('en-US')} are sent with a reply, cut at the end of a line.`
        : `${n.toLocaleString('en-US')} ${n === 1 ? 'character' : 'characters'}, all of it sent while they are in the scene.`);
}

function renderInjection() {
    syncDescriptionBox();    // the description for whoever the "For" switch is on (D234)
    $modal.find('#cw-inj-prompt').val(draft.injection.promptTemplate || '');
    $modal.find('#cw-dialogue').val(draft.injection.dialogue || '');
    renderDialogueCount();

    // Refresh the available lorebook list.
    try {
        lorebookOptions = getAllWorldNames() || [];
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: getAllWorldNames failed', e);
        lorebookOptions = [];
    }

    // Pre-fill the combobox input with the saved lorebook (if any).
    $modal.find('#cw-inj-lorebook').val(draft.injection.lorebook || '');
    closeLorebookCombo();

    // Sync the global "Attach portrait to message" toggle.
    $modal.find('#cw-inj-attach-portrait').prop('checked', extensionSettings?.injectAttachPortrait === true);

    // Sync the per-character Banish toggle.
    $modal.find('#cw-banish').prop('checked', isCharacterBanished(draft.name));
}

function renderLorebookComboList(filter) {
    const $list = $modal.find('#cw-inj-lorebook-list').empty();
    const needle = (filter || '').trim().toLowerCase();
    const matches = lorebookOptions.filter(n => !needle || n.toLowerCase().includes(needle));
    const saved = draft?.injection?.lorebook || '';

    // Always include "None" at the top so the user can clear without
    // selecting all the text.
    if (!needle || 'none'.includes(needle) || '— none —'.includes(needle)) {
        const $none = $('<li class="cw-combobox-none" data-value="">— None —</li>');
        if (!saved) $none.addClass('is-active');
        $list.append($none);
    }

    if (matches.length === 0 && needle) {
        $list.append('<li class="cw-combobox-empty">No lorebooks match.</li>');
    } else {
        for (const wname of matches) {
            const $li = $('<li></li>')
                .attr('data-value', wname)
                .text(wname);
            if (wname === saved) $li.addClass('is-active');
            $list.append($li);
        }
    }

    // If the saved value isn't present in the available names, surface it
    // at the bottom flagged as missing so the user can see it's stale.
    if (saved && !lorebookOptions.includes(saved) && (!needle || saved.toLowerCase().includes(needle))) {
        const $li = $('<li></li>')
            .attr('data-value', saved)
            .addClass('is-missing is-active')
            .text(`${saved} (missing)`);
        $list.append($li);
    }
}

function openLorebookCombo() {
    const $combo = $modal.find('#cw-inj-lorebook-combo');
    const $list = $modal.find('#cw-inj-lorebook-list');
    const $input = $modal.find('#cw-inj-lorebook');
    if ($combo.hasClass('is-open')) return;
    renderLorebookComboList($input.val());
    $combo.addClass('is-open');
    $list.prop('hidden', false);
    $input.attr('aria-expanded', 'true');
}

function closeLorebookCombo() {
    const $combo = $modal.find('#cw-inj-lorebook-combo');
    const $list = $modal.find('#cw-inj-lorebook-list');
    const $input = $modal.find('#cw-inj-lorebook');
    $combo.removeClass('is-open');
    $list.prop('hidden', true);
    $input.attr('aria-expanded', 'false');
}

function commitLorebookSelection(value) {
    if (!draft) return;
    draft.injection.lorebook = String(value || '').trim();
    draft.dirty.injection = true;
    $modal.find('#cw-inj-lorebook').val(draft.injection.lorebook);
    closeLorebookCombo();
}

function applyPreviewColor(hex) {
    $modal.find('#cw-preview-name').css('color', hex);
    $modal.find('#cw-preview-color-dot').css('background', hex);
    // Keep the custom-color button's preview chip in sync too.
    $modal.find('#cw-color-custom-preview').css('background', hex);
    $modal.find('#cw-color-custom-input').val(hex);
}

/**
 * Commit a new dialogue color to the draft and refresh all UI that
 * shows it (palette selection state, preview card, custom button chip).
 * Accepts any hex; if the color matches a palette swatch, that swatch
 * gets the 'selected' highlight too.
 */
function commitColorSelection(hex) {
    if (!draft || !hex) return;
    const lower = String(hex).toLowerCase();
    draft.color = lower;
    draft.dirty.color = true;
    $modal.find('.rpg-color-swatch').each(function () {
        const match = ($(this).attr('data-hex') || '').toLowerCase() === lower;
        $(this).toggleClass('selected', match);
        $(this).attr('aria-checked', match ? 'true' : 'false');
    });
    applyPreviewColor(lower);
    syncBubbleFillControls();
}

/**
 * @param {true|{fill?:string, ink?:string}|undefined} entry a stored Bubble Fill value
 * @param {'fill'|'ink'} which
 * @returns {string} the chosen colour, or '' for Auto
 */
function bubbleFillEntryColor(entry, which) {
    if (!entry || entry === true) return '';
    const v = entry[which];
    return typeof v === 'string' ? v : '';
}

/**
 * Keeps the Bubble Fill colour controls in step with the draft: the row
 * shows only while the fill is on, each swatch shows the chosen colour or
 * (dimmed) the Auto colour it would get, and Auto buttons appear only when
 * there is something to reset.
 */
function syncBubbleFillControls() {
    if (!draft || !$modal) return;
    const on = !!draft.bubbleFill && !draft.isUser;
    $modal.find('#cw-bubble-colors-row').toggle(on);
    if (!on) return;
    const autoFill = draft.color || '#888888';
    const fill = draft.bubbleFillColor || autoFill;
    const autoInk = contrastInkHex(fill) || '#ffffff';
    const ink = draft.bubbleInkColor || autoInk;
    const $fillWrap = $modal.find('#cw-bubble-fill-wrap').toggleClass('is-auto', !draft.bubbleFillColor);
    const $inkWrap = $modal.find('#cw-bubble-ink-wrap').toggleClass('is-auto', !draft.bubbleInkColor);
    $fillWrap.find('#cw-bubble-fill-color').val(toHexColor(fill));
    $inkWrap.find('#cw-bubble-ink-color').val(toHexColor(ink));
}

/**
 * A colour input only takes #rrggbb: pass hex through, read anything else
 * via the browser.
 * @param {string} css
 * @returns {string}
 */
function toHexColor(css) {
    if (/^#[0-9a-f]{6}$/i.test(css)) return css.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(css)) return ('#' + css.slice(1).split('').map(ch => ch + ch).join('')).toLowerCase();
    try {
        const probe = document.createElement('span');
        probe.style.color = css;
        document.body.appendChild(probe);
        const m = getComputedStyle(probe).color.match(/\d+/g);
        probe.remove();
        if (m && m.length >= 3) return '#' + m.slice(0, 3).map(n => Number(n).toString(16).padStart(2, '0')).join('');
    } catch (e) { /* fall through */ }
    return '#888888';
}

function activatePane(paneId) {
    $modal.find('.workshop-nav button').each(function () {
        $(this).toggleClass('active', $(this).attr('data-pane') === paneId);
    });
    $modal.find('.rpg-editor-pane').each(function () {
        $(this).toggleClass('active', $(this).attr('data-pane') === paneId);
    });
}

function bindStaticListeners() {
    // Same defense as bindExpressionHandlers — if a prior module instance
    // attached `.cw` handlers to this same DOM node, drop them before we
    // re-bind so we don't run two copies (with two different `draft`s).
    $modal.off('.cw');
    $modal.on('click.cw', '.workshop-nav button', function () {
        const pane = $(this).attr('data-pane');
        if (!pane) return;
        activatePane(pane);
        if (pane === 'voice') openVoicePane();
        if (pane === 'attributes') openAttributesPane();
        if (pane === 'bonds') openBondsPane();
        if (pane === 'expressions') {
            // Lazy-load on first activation per character — re-renders if
            // the user already has it but the character changed.
            const $panel = $modal.find('#cw-expressions-pane');
            const charName = draft?.name || '';
            if (charName && $panel.attr('data-character') !== charName) {
                $panel.attr('data-character', charName);
                renderExpressionsTab($panel, charName);
            }
        }
    });

    bindExpressionHandlers();

    $modal.on('click.cw', '#cw-close, #cw-cancel', () => closeCharacterWorkshop());

    // Phones: the secondary footer actions live in a fly-out behind "More".
    $modal.on('click.cw', '#cw-more-toggle', (e) => {
        e.stopPropagation();
        setFooterMoreOpen(!$modal.find('.cw-footer').hasClass('is-more-open'));
    });
    $modal.on('click.cw', '#cw-footer-more .rpg-btn', () => setFooterMoreOpen(false));
    $modal.on('click.cw', (e) => {
        if (!$(e.target).closest('#cw-footer-more, #cw-more-toggle').length) setFooterMoreOpen(false);
    });
    $modal.on('click.cw', '#cw-hidden-restore', () => restoreCharacterToPanel());

    // Version strip — tiles are role=tab divs with a roving tabindex.
    $modal.on('click.cw', '.cw-version-tile', function () {
        const id = $(this).attr('data-version');
        if (id) switchVersion(id);
    });
    $modal.on('keydown.cw', '#cw-version-strip', function (e) {
        const tiles = $modal.find('#cw-version-strip .cw-version-tile').toArray();
        if (!tiles.length) return;
        const focused = document.activeElement;
        let idx = tiles.indexOf(focused);
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            if (idx === -1) idx = tiles.findIndex(t => t.classList.contains('is-current'));
            if (e.key === 'ArrowRight') idx = (idx + 1) % tiles.length;
            else if (e.key === 'ArrowLeft') idx = (idx - 1 + tiles.length) % tiles.length;
            else if (e.key === 'Home') idx = 0;
            else idx = tiles.length - 1;
            tiles.forEach((t, i) => t.setAttribute('tabindex', i === idx ? '0' : '-1'));
            tiles[idx].focus();
        } else if ((e.key === 'Enter' || e.key === ' ') && focused && focused.classList.contains('cw-version-tile')) {
            e.preventDefault();
            const id = focused.getAttribute('data-version');
            if (id) switchVersion(id);
        }
    });
    $modal.on('click.cw', '.cw-version-remove-x', function (e) {
        e.stopPropagation();
        const id = $(this).attr('data-version');
        if (id) removeVersion(id);
    });
    $modal.on('click.cw', '#cw-version-add', function (e) {
        e.stopPropagation();
        if (addMenu().prop('hidden')) openVersionAddMenu();
        else closeVersionAddMenu();
    });
    // The open menu floats on <body> (see openVersionAddMenu), so its own
    // events are delegated from the document, not from the modal.
    $(document).off('.cwAddMenu');
    $(document).on('click.cwAddMenu', '#cw-version-add-menu .cw-version-add-item', function (e) {
        e.stopPropagation();
        const id = $(this).attr('data-campaign');
        closeVersionAddMenu();
        if (id) addVersion(id);
    });
    // Click anywhere else (or Escape) closes the add menu.
    $(document).on('pointerdown.cwAddMenu', function (e) {
        if (addMenu().prop('hidden') !== false) return;
        if ($(e.target).closest('#cw-version-add-menu, #cw-version-add').length === 0) closeVersionAddMenu();
    });
    $(document).on('keydown.cwAddMenu', '#cw-version-add-menu', function (e) {
        if (e.key === 'Escape') { e.stopPropagation(); closeVersionAddMenu(); $modal.find('#cw-version-add').trigger('focus'); }
    });

    // Knives — edits live on the draft and persist on Save
    $modal.on('click.cw', '#cw-knife-add', function () {
        if (!draft) return;
        const $input = $modal.find('#cw-knife-input');
        const text = String($input.val() || '').trim();
        if (!text) return;
        draft.knives.push({ id: 'knife_' + Date.now(), text, used: false });
        draft.dirty.knives = true;
        $input.val('');
        renderKnives();
    });
    $modal.on('click.cw', '#cw-knives-list .rpg-dc-knife-delete', function () {
        if (!draft) return;
        const id = $(this).closest('.rpg-dc-knife-row').data('id');
        draft.knives = draft.knives.filter(k => k.id !== id);
        draft.dirty.knives = true;
        renderKnives();
    });
    $modal.on('click.cw', '#cw-knives-list .rpg-dc-knife-rearm', function () {
        if (!draft) return;
        const id = $(this).closest('.rpg-dc-knife-row').data('id');
        draft.knives = draft.knives.map(k => k.id === id ? { ...k, used: false } : k);
        draft.dirty.knives = true;
        renderKnives();
    });
    // Aliases — other names that resolve to this card. Edits live on the
    // draft and persist on Save.
    const addAlias = () => {
        if (!draft || draft.isUser) return;
        const $input = $modal.find('#cw-alias-input');
        const alias = String($input.val() || '').trim();
        if (!alias) return;
        const lower = alias.toLowerCase();
        if (lower === String(draft.name).toLowerCase()) {
            try { if (window.toastr) window.toastr.info('That\'s already this character\'s name.', 'Character Workshop', { timeOut: 3000 }); } catch (e) {}
            return;
        }
        if (draft.aliases.some(a => a.toLowerCase() === lower)) {
            $input.val('');
            return;
        }
        draft.aliases.push(alias);
        draft.dirty.aliases = true;
        $input.val('');
        renderAliases();
    };
    $modal.on('click.cw', '#cw-alias-add', addAlias);
    $modal.on('keypress.cw', '#cw-alias-input', function (e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            addAlias();
        }
    });
    $modal.on('click.cw', '.cw-alias-remove', function () {
        if (!draft) return;
        const alias = String($(this).data('alias'));
        draft.aliases = draft.aliases.filter(a => a !== alias);
        draft.dirty.aliases = true;
        renderAliases();
    });

    // Generate Knives is a two-step flow: the button shows the theme
    // picker, and choosing a theme chip fires the actual API call.
    $modal.on('click.cw', '#cw-knife-generate', function () {
        if (!draft || _knifeGenInProgress) return;
        renderKnifeThemePicker();
    });
    $modal.on('click.cw', '.cw-knife-theme-chip', async function () {
        if (!draft || _knifeGenInProgress) return;
        const theme = KNIFE_THEMES[parseInt($(this).attr('data-theme-index'))];
        if (!theme) return;
        _knifeGenInProgress = true;
        const $btn = $modal.find('#cw-knife-generate');
        const forName = draft.name;
        // The draft object identifies the character AND the version on the
        // stage: a version switch mid-call builds a new draft, and the
        // suggestions must not land in it.
        const startDraft = draft;
        const $sugg = $modal.find('#cw-knife-suggestions');
        $btn.prop('disabled', true);
        $sugg.prop('hidden', false).html(`<div class="cw-knife-sugg-loading">Forging ${escapeHtml(theme.label.toLowerCase())} knives&hellip; (asking your AI)</div>`);
        try {
            const suggestions = await generateKnifeSuggestions(forName, {
                isUser: draft.isUser,
                count: 5,
                existingKnives: (draft.knives || []).map(k => k.text),
                theme,
                // A saved copy on the stage is written for from its own
                // description, not the live version's.
                ...(draft.isLive ? {} : {
                    description: draft.injection?.description || '',
                    ...(draft.isUser ? {} : { relationship: draft.relationship || '' }),
                }),
            });
            // Modal may have closed or switched character/version during the API call
            if (draft !== startDraft) return;
            if (!suggestions.length) throw new Error('Empty suggestion list');
            renderKnifeSuggestions(suggestions);
        } catch (e) {
            console.error('[Dooms Tracker] Workshop: knife generation failed', e);
            if (draft === startDraft) {
                $sugg.html('<div class="cw-knife-sugg-loading">Generation failed &mdash; check your API connection and try again.</div>');
            }
            try { if (window.toastr) window.toastr.error('Failed to generate knives.', 'Character Workshop', { timeOut: 4000 }); } catch (err) {}
        } finally {
            _knifeGenInProgress = false;
            $btn.prop('disabled', false);
        }
    });
    $modal.on('click.cw', '#cw-knife-sugg-keep', function () {
        if (!draft) return;
        const $sugg = $modal.find('#cw-knife-suggestions');
        const suggestions = $sugg.data('suggestions') || [];
        const picked = [];
        $sugg.find('input[type="checkbox"]:checked').each(function () {
            const idx = parseInt($(this).data('index'));
            if (suggestions[idx]) picked.push(suggestions[idx]);
        });
        if (!picked.length) {
            try { if (window.toastr) window.toastr.info('Tick at least one knife to keep, or Discard all.', 'Character Workshop', { timeOut: 3000 }); } catch (e) {}
            return;
        }
        const now = Date.now();
        picked.forEach((text, i) => draft.knives.push({ id: `knife_${now}_${i}`, text, used: false }));
        draft.dirty.knives = true;
        clearKnifeSuggestions();
        renderKnives();
    });
    $modal.on('click.cw', '#cw-knife-sugg-discard', function () {
        clearKnifeSuggestions();
    });
    $modal.on('click.cw', function (e) {
        if (e.target === this) closeCharacterWorkshop();
    });

    $modal.on('click.cw', '.rpg-color-swatch', function () {
        if (!draft) return;
        const hex = $(this).attr('data-hex');
        if (!hex) return;
        commitColorSelection(hex);
    });

    // Relationship chip click — set persistent override. Click again to clear.
    // Scoped to #cw-rel-chips so the pronoun chips below don't get hit by it.
    $modal.on('click.cw', '#cw-rel-chips .rpg-rel-chip', function () {
        if (!draft || draft.isUser) return;
        const $chip = $(this);
        const picked = String($chip.attr('data-rel') || '');
        const current = shownRelationship();
        const next = (current.toLowerCase() === picked.toLowerCase()) ? '' : picked;
        // For one of the player's characters while the "For" switch is on them (D234), else for everyone.
        if (editingSide()) {
            setSideField('relationship', next);
            renderWithSwitch();
        } else {
            draft.relationship = next;
            draft.dirty.relationship = true;
        }
        paintRelationship();
    });

    // The "For" switch (D234): who the relationship and the description on show are written for.
    $modal.on('click.cw', '.cw-with-chip', function () {
        if (!draft || draft.isUser) return;
        draft.withFor = String($(this).attr('data-with') || '');
        renderWithSwitch();
        renderRelationshipChips();
        paintRelationship();
        scrollSelectedRelationshipIntoView();
        updateRelationshipArrows();
    });
    $modal.on('click.cw', '#cw-with-copy', function (e) {
        e.preventDefault();
        if (!editingSide()) return;
        setSideField('description', String(draft.injection.description || ''));
        renderWithSwitch();
        if (window.innerWidth > 1000) $modal.find('#cw-inj-description').trigger('focus');
    });

    // Relationship carousel arrows. Scrolls by most of a screenful, leaving a
    // chip of overlap so it's obvious the strip moved rather than jumped.
    $modal.on('click.cw', '.cw-rel-arrow', function () {
        const el = $modal.find('#cw-rel-chips')[0];
        if (!el) return;
        const dir = Number($(this).attr('data-dir')) || 1;
        el.scrollBy({ left: dir * Math.max(80, el.clientWidth * 0.8), behavior: 'smooth' });
    });
    // Bound to the strip itself, not delegated: scroll doesn't bubble, so a
    // delegated handler on the modal would never fire. `.off('.cw')` on the
    // modal doesn't reach descendants either, hence the explicit off here so
    // a re-bind can't stack a second copy.
    // Covers arrow scrolls, trackpad swipes and shift+wheel alike; the smooth
    // scroll settles over several frames, so the arrow state comes from the
    // scroll events rather than a guess taken right after the click.
    $modal.find('#cw-rel-chips').off('.cw').on('scroll.cw', updateRelationshipArrows);

    // Pronoun chip click (user-mode) — picks one of the presets or reveals
    // the custom input. Click the active chip again to clear.
    $modal.on('click.cw', '#cw-pronoun-chips .rpg-rel-chip', function () {
        if (!draft || !draft.isUser) return;
        const $chip = $(this);
        const value = String($chip.attr('data-pronouns') || '');
        const current = String(draft.pronouns || '');
        const $custom = $modal.find('#cw-pronouns-custom');
        if (value === 'custom') {
            // Toggle custom mode: reveal the input; pre-fill with whatever
            // the current value is if it's already custom.
            const presets = ['he/him', 'she/her', 'they/them'];
            const wasCustom = current && !presets.includes(current.toLowerCase());
            if (wasCustom) {
                draft.pronouns = '';
                draft.dirty.pronouns = true;
                $custom.prop('hidden', true).val('');
            } else {
                $custom.prop('hidden', false).val(current && !presets.includes(current.toLowerCase()) ? current : '').trigger('focus');
            }
        } else {
            const next = current.toLowerCase() === value ? '' : value;
            draft.pronouns = next;
            draft.dirty.pronouns = true;
            $custom.prop('hidden', true).val('');
        }
        renderPronounChips();
        $modal.find('#cw-preview-rel').text(draft.pronouns ? `(${draft.pronouns})` : '');
    });

    // Custom pronoun input — saves on every keystroke
    $modal.on('input.cw', '#cw-pronouns-custom', function () {
        if (!draft || !draft.isUser) return;
        const value = String($(this).val() || '').trim();
        draft.pronouns = value;
        draft.dirty.pronouns = true;
        $modal.find('#cw-preview-rel').text(value ? `(${value})` : '');
    });

    // Linked SillyTavern persona dropdown — saves the avatar filename
    $modal.on('change.cw', '#cw-linked-persona', function () {
        if (!draft || !draft.isUser) return;
        draft.linkedPersona = String($(this).val() || '');
        draft.dirty.linkedPersona = true;
    });

    // Played on these character cards (D230): add from the list, remove by the chip's x.
    $modal.on('change.cw', '#cw-played-add', function () {
        if (!draft || !draft.isUser) return;
        const avatar = String($(this).val() || '');
        if (!avatar) return;
        if (!Array.isArray(draft.cards)) draft.cards = [];
        if (!draft.cards.includes(avatar)) { draft.cards.push(avatar); draft.dirty.cards = true; }
        renderPlayedCards();
    });
    $modal.on('click.cw', '.cw-card-remove', function () {
        if (!draft || !draft.isUser) return;
        const avatar = String($(this).attr('data-card') || '');
        draft.cards = (Array.isArray(draft.cards) ? draft.cards : []).filter(a => a !== avatar);
        draft.dirty.cards = true;
        renderPlayedCards();
    });

    // "Set as active persona" footer button. Makes this user character the
    // Workshop's active one, which puts the Workshop in charge of who the
    // player is: SillyTavern's persona is switched to match (made if there
    // is none of that name) and kept so, and the narrator gets the Workshop
    // description in place of the persona's (src/systems/integration/
    // personaSync.js). Pressed on the character already active, it lets go,
    // and SillyTavern's personas work as normal again.
    $modal.on('click.cw', '#cw-set-active-persona', function () {
        if (!draft || !draft.isUser) return;
        const name = draft.name;
        if (!extensionSettings.userCharacters?.[name]) {
            try { window.toastr?.warning('Save this character first, then set them as active.', 'Character Workshop', { timeOut: 4000 }); } catch (e) {}
            return;
        }
        const letGo = extensionSettings.activeUserCharacter === name;
        try {
            if (letGo) {
                extensionSettings.activeUserCharacter = null;
            } else {
                extensionSettings.activeUserCharacter = name;
                // Picking "Set as active" implies the user wants to see them in
                // the panel: the master toggle goes on so the card renders.
                extensionSettings.showUserInPCP = true;
                try { $('#rpg-pb-show-user').prop('checked', true); } catch (e) {}
            }
            saveSettings();
        } catch (e) {}
        renderActiveButton();
        Promise.resolve(syncPersona({ quiet: true })).then(() => {
            if (draft && draft.isUser && draft.name === name) {
                draft.linkedPersona = extensionSettings.userCharacters?.[name]?.linkedPersona || draft.linkedPersona || '';
                try { renderLinkedPersonaSelect(); } catch (e) {}
            }
        }).catch(() => {});
        try {
            if (window.toastr) window.toastr.success(letGo
                ? `"${name}" is no longer the active character. SillyTavern's personas work as normal again.`
                : `"${name}" is the active character. The persona follows them, and the narrator gets their Workshop description.`,
            'Character Workshop', { timeOut: 4000 });
        } catch (e) {}
        // Re-render the PCP so the user-card shows up with the new active.
        try { updatePortraitBar(); } catch (e) {}
    });
    window.addEventListener('dooms:active-user-changed', () => {
        try { renderActiveButton(); updatePortraitBar(); } catch (e) {}
    });

    // Custom-color dropper — opens the native color picker sheet.
    $modal.on('click.cw', '#cw-color-custom-btn', function (e) {
        e.preventDefault();
        const $input = $modal.find('#cw-color-custom-input');
        if (!$input.length) return;
        // Seed the picker with the draft's current color so it opens on it.
        if (draft?.color) $input.val(draft.color);
        $input[0].click();
    });
    $modal.on('input.cw change.cw', '#cw-color-custom-input', function () {
        if (!draft) return;
        const hex = String($(this).val() || '').toLowerCase();
        if (!/^#[0-9a-f]{6}$/.test(hex)) return;
        commitColorSelection(hex);
    });
    // Bubble Fill: this character's bubbles take the dialogue colour, the
    // words its opposite. Per character, so two who share a colour can be
    // told apart.
    $modal.on('change.cw', '#cw-bubble-fill', function () {
        if (!draft) return;
        draft.bubbleFill = $(this).prop('checked');
        draft.dirty.bubbleFill = true;
        syncBubbleFillControls();
    });
    // Either colour can be chosen outright or left on Auto (empty): the fill
    // follows the dialogue colour, the text the fill's opposite.
    $modal.on('input.cw change.cw', '#cw-bubble-fill-color', function () {
        if (!draft) return;
        draft.bubbleFillColor = String($(this).val() || '').toLowerCase();
        draft.dirty.bubbleFill = true;
        syncBubbleFillControls();
    });
    $modal.on('input.cw change.cw', '#cw-bubble-ink-color', function () {
        if (!draft) return;
        draft.bubbleInkColor = String($(this).val() || '').toLowerCase();
        draft.dirty.bubbleFill = true;
        syncBubbleFillControls();
    });
    $modal.on('click.cw', '#cw-bubble-fill-auto', function () {
        if (!draft) return;
        draft.bubbleFillColor = '';
        draft.dirty.bubbleFill = true;
        syncBubbleFillControls();
    });
    $modal.on('click.cw', '#cw-bubble-ink-auto', function () {
        if (!draft) return;
        draft.bubbleInkColor = '';
        draft.dirty.bubbleFill = true;
        syncBubbleFillControls();
    });

    $modal.on('change.cw', '#cw-portrait-file', async function () {
        if (!draft) return;
        const fileInput = this;
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        try {
            // Same 3:4 crop + upscale pipeline as the portrait bar's
            // right-click "Upload Portrait", so the images match in size.
            const dataUrl = await getBase64Async(file);
            await cropPortraitOntoStage(dataUrl);
        } catch (err) {
            console.warn('[Dooms Tracker] Workshop: portrait upload failed', err);
            try {
                if (window.toastr) window.toastr.error(
                    String(err?.message || err || 'Upload failed.'),
                    'Portrait upload',
                    { timeOut: 4000 },
                );
            } catch (e) {}
        } finally {
            // Always clear so the same file can be picked again.
            try { fileInput.value = ''; } catch (e) {}
        }
    });

    // Recrop: reframe the portrait already on stage (or the file picked
    // earlier in this session, uncropped) without picking a file again.
    $modal.on('click.cw', '#cw-portrait-recrop', async function () {
        if (!draft) return;
        const $btn = $(this);
        const source = recropSource();
        if (!source) {
            try { if (window.toastr) window.toastr.info('No portrait to recrop yet. Upload one first.', 'Character Workshop', { timeOut: 3000 }); } catch (e) {}
            return;
        }
        $btn.prop('disabled', true);
        try {
            const dataUrl = await imageToDataUrl(source);
            await cropPortraitOntoStage(dataUrl, { recrop: true });
        } catch (err) {
            console.warn('[Dooms Tracker] Workshop: portrait recrop failed', err);
            try {
                if (window.toastr) window.toastr.error(
                    String(err?.message || err || 'Recrop failed.'),
                    'Recrop portrait',
                    { timeOut: 4000 },
                );
            } catch (e) {}
        } finally {
            $btn.prop('disabled', false);
            syncRecropButton();
        }
    });

    $modal.on('input.cw change.cw', '#cw-appearance', function () {
        if (!draft) return;
        draft.appearance = String($(this).val() || '');
        draft.dirty.appearance = true;
    });
    $modal.on('input.cw change.cw', '#cw-loras', function () {
        if (!draft) return;
        draft.loras = String($(this).val() || '');
        draft.dirty.loras = true;
    });
    // Step 1 — distill the Injection description into a tag prompt. Fills the
    // Portrait prompt field only; NO image renders until the user has had a
    // chance to review/tweak and clicks Render portrait.
    $modal.on('click.cw', '#cw-appearance-from-desc', async function () {
        if (!draft) return;
        const name = draft.name;
        const description = String(draft.injection?.description || '').trim();
        if (!description) {
            try { if (window.toastr) window.toastr.info('No description to work from — fill in the Injection section\'s Description first.', 'Character Workshop', { timeOut: 4000 }); } catch (e) {}
            return;
        }
        const $btn = $(this);
        const startDraft = draft;
        $btn.prop('disabled', true);
        try {
            const gen = await import('../features/avatarGenerator.js');
            if (window.toastr) window.toastr.info(`Writing a portrait prompt from ${name}'s description…`, '', { timeOut: 4000 });
            const prompt = await gen.distillDescriptionPrompt(name, description);
            if (!prompt) {
                if (window.toastr) window.toastr.error('The LLM did not return a prompt — check your connection settings and try again.', 'Character Workshop', { timeOut: 5000 });
                return;
            }
            if (draft === startDraft) {
                draft.appearance = prompt;
                draft.dirty.appearance = true;
                $modal.find('#cw-appearance').val(prompt);
            }
            if (window.toastr) window.toastr.success('Prompt ready — tweak it if you like, then hit Render portrait.', 'Character Workshop', { timeOut: 5000 });
        } catch (e) {
            console.error('[Dooms Tracker] Workshop: prompt distillation failed', e);
            if (window.toastr) window.toastr.error('Prompt generation failed — see console for details.', 'Character Workshop', { timeOut: 4000 });
        } finally {
            $btn.prop('disabled', false);
        }
    });
    // Step 2 — render a portrait with whatever the Portrait prompt field
    // says (empty field = the automatic LLM-written prompt).
    $modal.on('click.cw', '#cw-appearance-render', async function () {
        if (!draft) return;
        if (!draft.isLive) {
            // The generator writes the live stores; see renderAppearance.
            try { if (window.toastr) window.toastr.info('Portraits render for the live version only. Make this campaign active in the Lore Library first.', 'Character Workshop', { timeOut: 5000 }); } catch (e) {}
            return;
        }
        const name = draft.name;
        const prompt = String(draft.appearance || '').trim();
        const $btn = $(this);
        const startDraft = draft;
        try {
            const gen = await import('../features/avatarGenerator.js');
            const problem = gen.imageSourceProblem();
            if (problem) {
                if (window.toastr) window.toastr.warning(`Cannot draw: ${problem}.`, 'Character Workshop', { timeOut: 6000 });
                return;
            }
            if (gen.isGenerating(name)) {
                if (window.toastr) window.toastr.info(`Already generating a portrait for ${name}.`, '', { timeOut: 3000 });
                return;
            }
            const ok = window.confirm(
                `Render a new portrait for ${name}?\n\n` +
                (prompt
                    ? `Uses the Portrait prompt field above.`
                    : `The field is empty, so the LLM writes a prompt automatically.`) +
                ` The current portrait is kept and can be restored.`
            );
            if (!ok) return;
            $btn.prop('disabled', true);
            if (window.toastr) window.toastr.info(`Generating a new portrait for ${name}…`, '', { timeOut: 4000 });
            const isUser = !!draft.isUser;    // the player's card: its own entry, never the NPC stores (D91)
            const url = prompt
                ? await gen.generateAvatarWithPrompt(name, prompt, { isUser })
                : await gen.regenerateAvatar(name, { isUser });
            if (url) {
                if (draft === startDraft) {
                    // Both sizes: Save writes avatarFullRes back, and a stale
                    // one would put the old picture over the new in the sheet.
                    draft.avatar = url;
                    draft.avatarFullRes = url;
                    renderAppearance();
                    renderVersionStrip();
                }
                try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
                if (window.toastr) window.toastr.success(`New portrait ready for ${name}.`, '', { timeOut: 3000 });
            } else if (window.toastr) {
                window.toastr.warning(`Portrait generation failed for ${name} — the image source reported an error. Settings → Image Generation → Test, and the backend's own console.`, '', { timeOut: 8000 });
            }
        } catch (e) {
            console.error('[Dooms Tracker] Workshop: portrait render failed', e);
            if (window.toastr) window.toastr.error('Portrait generation failed — see console for details.', 'Character Workshop', { timeOut: 4000 });
        } finally {
            $btn.prop('disabled', false);
        }
    });
    $modal.on('input.cw change.cw', '#cw-inj-description', function () {
        if (!draft) return;
        const value = String($(this).val() || '');
        if (editingSide()) {
            // Written for the player the "For" switch is on (D234): the shared description is left as it is.
            const wasEmpty = !shownDescription().trim();
            setSideField('description', value);
            if (wasEmpty !== !value.trim()) renderWithSwitch();    // the chip's mark and the hint follow; the box is left as typed
            return;
        }
        draft.injection.description = value;
        draft.dirty.injection = true;
    });

    $modal.on('input.cw change.cw', '#cw-inj-prompt', function () {
        if (!draft) return;
        draft.injection.promptTemplate = String($(this).val() || '');
        draft.dirty.injection = true;
    });
    // Example dialogue (D212): kept with the injection entry, so it goes wherever that goes (a version, a rename, an export).
    $modal.on('input.cw change.cw', '#cw-dialogue', function () {
        if (!draft) return;
        draft.injection.dialogue = String($(this).val() || '');
        draft.dirty.injection = true;
        renderDialogueCount();
    });
    $modal.on('click.cw', '#cw-inj-prompt-reset', function (e) {
        e.preventDefault();
        if (!draft) return;
        draft.injection.promptTemplate = DEFAULT_INJECT_PROMPT;
        draft.dirty.injection = true;
        const $prompt = $modal.find('#cw-inj-prompt');
        $prompt.val(DEFAULT_INJECT_PROMPT);
        // Only auto-focus on desktop — on mobile this triggers the virtual keyboard
        if (window.innerWidth > 1000) {
            $prompt.trigger('focus');
        }
    });

    $modal.on('click.cw', '#cw-clear-all-injects', function (e) {
        e.preventDefault();
        clearAllInjects();
    });

    $modal.on('change.cw', '#cw-banish', function () {
        if (!draft) return;
        const checked = $(this).prop('checked');
        setCharacterBanished(draft.name, !!checked);
        renderHiddenBanner();
        try {
            if (window.toastr) {
                if (checked) {
                    window.toastr.info(`"${draft.name}" is now banished — every AI generation will be told they're not in the scene.`, 'Character Workshop', { timeOut: 5000 });
                } else {
                    window.toastr.info(`"${draft.name}" is no longer banished.`, 'Character Workshop', { timeOut: 3000 });
                }
            }
        } catch (e) {}
    });

    // "Attach portrait to message" — global setting (not per-character).
    // Persisted immediately on toggle so it sticks even if the user closes
    // the Workshop with Cancel.
    $modal.on('change.cw', '#cw-inj-attach-portrait', function () {
        extensionSettings.injectAttachPortrait = $(this).prop('checked');
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] Workshop: failed to save injectAttachPortrait', e); }
    });

    // Combobox: open on focus / click, filter as the user types.
    $modal.on('focus.cw click.cw', '#cw-inj-lorebook', function () {
        openLorebookCombo();
    });
    $modal.on('input.cw', '#cw-inj-lorebook', function () {
        openLorebookCombo();
        renderLorebookComboList($(this).val());
        // Don't commit yet — only on selection or blur. But mark dirty so
        // a Save right after typing a literal name still persists.
        if (!draft) return;
        draft.injection.lorebook = String($(this).val() || '').trim();
        draft.dirty.injection = true;
    });
    $modal.on('keydown.cw', '#cw-inj-lorebook', function (e) {
        if (e.key === 'Escape') {
            e.stopPropagation();
            closeLorebookCombo();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            // Pick the first match in the current filter.
            const first = $modal.find('#cw-inj-lorebook-list li[data-value]').first();
            if (first.length) commitLorebookSelection(first.attr('data-value') || '');
        }
    });
    $modal.on('click.cw', '#cw-inj-lorebook-toggle', function (e) {
        e.preventDefault();
        if ($modal.find('#cw-inj-lorebook-combo').hasClass('is-open')) {
            closeLorebookCombo();
        } else {
            openLorebookCombo();
            // Only auto-focus on desktop (enables type-to-filter) — on mobile
            // this pops the virtual keyboard over the list the user just opened
            if (window.innerWidth > 1000) {
                $modal.find('#cw-inj-lorebook').trigger('focus');
            }
        }
    });
    $modal.on('mousedown.cw', '#cw-inj-lorebook-list li[data-value]', function (e) {
        e.preventDefault(); // keep input focus
        commitLorebookSelection($(this).attr('data-value') || '');
    });
    // Click outside the combobox closes it.
    $modal.on('click.cw', function (e) {
        if (!$modal.find('#cw-inj-lorebook-combo').hasClass('is-open')) return;
        if ($(e.target).closest('#cw-inj-lorebook-combo').length === 0) {
            closeLorebookCombo();
        }
    });

    $modal.on('click.cw', '#cw-open-expressions', () => {
        if (!draft) return;
        try {
            openExpressionFolder(draft.name);
        } catch (e) {
            console.warn('[Dooms Tracker] Workshop: openExpressionFolder failed', e);
        }
    });

    $modal.on('click.cw', '#cw-portrait-clear', () => {
        if (!draft) return;
        draft.avatar = '';
        draft.avatarFullRes = '';
        draft.portraitSource = '';
        draft.dirty.avatar = true;
        $modal.find('#cw-portrait-file').val('');
        setStagePortrait('');
    });

    $modal.on('click.cw', '#cw-save', () => {
        if (!draft) return;
        commitDraft();
        closeCharacterWorkshop();
    });

    // Copy NPC → User Characters list (NPC-only footer action)
    $modal.on('click.cw', '#cw-copy-to-users', () => {
        if (!draft || draft.isUser) return;
        commitDraft();
        copyNpcToUserCharacter(draft.name);
    });

    // Copy User Character → NPC list (user-only footer action)
    $modal.on('click.cw', '#cw-copy-to-characters', () => {
        if (!draft || !draft.isUser) return;
        commitDraft();
        copyUserToNpcCharacter(draft.name);
    });

    $modal.on('click.cw', '#cw-inject', () => {
        if (!draft) return;
        commitDraft(); // persist any pending appearance edits first
        if (draft.isUser) {
            injectUserPersona(draft.name);
        } else {
            injectIntoScene(draft.name);
        }
        closeCharacterWorkshop();
    });

    $modal.on('click.cw', '#cw-eject', () => {
        if (!draft) return;
        ejectFromScene(draft.name);
        closeCharacterWorkshop();
    });

    $modal.on('click.cw', '#cw-export', () => {
        if (!draft) return;
        try {
            exportDraft();
        } catch (e) {
            console.warn('[Dooms Tracker] Workshop: export failed', e);
            if (window.toastr) window.toastr.error('Export failed — see console for details.', 'Character Workshop');
        }
    });

    $modal.on('click.cw', '#cw-delete', () => {
        if (!draft) return;
        const name = draft.name;
        const versions = listProfileCampaigns(name, draft.isUser);
        const ok = window.confirm(versions.length
            ? t(
                'characterWorkshop.confirmDeleteVersions',
                `Delete "{name}" everywhere?\n\nThis removes the portrait, dialogue color, known-character entry, attribute sheet AND {count} campaign version(s) of this character ({campaigns}). This cannot be undone.`,
                { name, count: String(versions.length), campaigns: versions.map(versionLabel).join(', ') },
            )
            : t(
                'characterWorkshop.confirmDelete',
                `Delete "{name}" from every chat and campaign?\n\nThis removes the portrait, dialogue color, known-character entry and attribute sheet. This cannot be undone.`,
                { name },
            ));
        if (!ok) return;
        deleteCharacter(name);
        closeCharacterWorkshop();
    });
}

/** The last write queued for each persona file (see mirrorAvatarToPersonaFile). */
const personaFileWrites = new Map();

/** One write may take this long before it is given up on, so a request that never answers cannot hold the queue. */
const PERSONA_WRITE_TIMEOUT_MS = 120000;

/**
 * Mirror a freshly-uploaded user-character portrait into ST's persona
 * avatar file so the persona panel and {{user}} avatars in chat stay in
 * sync with the image the user just picked in the Workshop. Without
 * this, the Workshop saved the cropped portrait only into DES's local
 * extensionSettings.userCharacters[name].avatar (a base64 data URL) and
 * never touched the persona file on disk — so the persona manager kept
 * showing the original avatar.
 *
 * Mirrors what ST's own persona panel does on upload:
 *   1. POST /api/avatars/upload — multipart with `avatar` file +
 *      `overwrite_name` set to the persona filename (matches the key
 *      in power_user.personas).
 *   2. Cache-bust the avatar URL + thumbnail URL so any <img> tags
 *      already mounted will pick up the new bytes on next render.
 *
 * Best-effort: a failure here just leaves ST's persona file untouched —
 * the DES local copy was already saved by the caller. We log and toast
 * a warning but never throw.
 *
 * @param {string} personaFilename - exact ST persona filename (the key
 *   in power_user.personas, e.g. "Yashiro.png")
 * @param {string} dataUrl - PNG data URL produced by upscaleImage, or the
 *   URL of a portrait already on disk
 * @param {{quiet?: boolean}} [options] - quiet: no success toast (a campaign
 *   switch has its own; a failure is still shown)
 * @returns {Promise<void>} settles when this write is done; never rejects
 */
function mirrorAvatarToPersonaFile(personaFilename, dataUrl, options = {}) {
    if (!personaFilename || !dataUrl) return Promise.resolve();
    // A persona has one avatar file and several things write it (Save, a
    // campaign switch, a version being removed). They run one at a time in
    // the order they were asked for, so the file ends up holding the last
    // portrait asked for however long an earlier upload takes. A write that
    // is no longer the last one waiting when its turn comes is not run: the
    // one behind it decides what the file holds, and its own portrait may
    // be gone by then (a version removed in between takes its file along).
    const previous = personaFileWrites.get(personaFilename) || Promise.resolve();
    const tail = previous
        .then(() => (personaFileWrites.get(personaFilename) === tail
            ? writePersonaFile(personaFilename, dataUrl, options)
            : undefined))
        .catch(() => {});
    personaFileWrites.set(personaFilename, tail);
    tail.then(() => { if (personaFileWrites.get(personaFilename) === tail) personaFileWrites.delete(personaFilename); });
    return tail;
}

async function writePersonaFile(personaFilename, dataUrl, { quiet = false } = {}) {
    // Refuse to write if the user's linkedPersona points at a filename
    // that ST doesn't actually have registered. Otherwise we'd create
    // an orphaned avatar file with no corresponding persona entry.
    const personas = (power_user && power_user.personas) || {};
    if (!personas[personaFilename]) {
        console.warn(`[Dooms Tracker] Workshop: linkedPersona "${personaFilename}" not in power_user.personas — skipping mirror`);
        return;
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const signal = controller ? controller.signal : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), PERSONA_WRITE_TIMEOUT_MS) : null;
    try {
        const source = await fetch(dataUrl, { signal });
        // A portrait file that is gone answers 404 with a text body; sending
        // that on would only be refused as "not a valid image".
        if (!source.ok) throw new Error(`the portrait could not be read (HTTP ${source.status})`);
        const blob = await source.blob();
        const file = new File([blob], personaFilename, { type: blob.type || 'image/png' });
        const fd = new FormData();
        // ST's persona client uses field name `avatar` (not `file`).
        fd.append('avatar', file);
        fd.append('overwrite_name', personaFilename);
        const resp = await fetch('/api/avatars/upload', {
            method: 'POST',
            headers: getRequestHeaders({ omitContentType: true }),
            body: fd,
            signal,
        });
        if (!resp.ok) {
            const text = await resp.text().catch(() => '');
            throw new Error(text || `HTTP ${resp.status}`);
        }
        // Force already-rendered <img> tags to reload. A plain
        // fetch(url, {cache:'reload'}) only refreshes the browser's HTTP
        // cache for that URL — img elements already on the page (persona
        // panel preview, message-header user avatar, persona dropdown
        // thumbnails) won't repaint until their `src` is rewritten. So
        // walk the DOM and append a timestamp query string to every
        // matching src.
        try {
            const ts = Date.now();
            const escFilename = personaFilename.replace(/"/g, '\\"');
            const matchers = [
                `img[src*="User Avatars/${escFilename}"]`,
                `img[src*="thumbnail"][src*="${escFilename}"]`,
                // ST renders persona thumbs encoded too
                `img[src*="${encodeURIComponent(personaFilename)}"]`,
            ];
            const seen = new WeakSet();
            for (const sel of matchers) {
                document.querySelectorAll(sel).forEach((img) => {
                    if (seen.has(img)) return;
                    seen.add(img);
                    const src = img.getAttribute('src') || '';
                    if (!src) return;
                    const sep = src.includes('?') ? '&' : '?';
                    img.setAttribute('src', `${src}${sep}t=${ts}`);
                });
            }
        } catch (e) {
            console.warn('[Dooms Tracker] Workshop: persona avatar img refresh failed', e);
        }
        // Best-effort HTTP cache reload too, so any future render reads
        // the new bytes.
        try {
            await fetch(`/User Avatars/${encodeURIComponent(personaFilename)}`, { cache: 'reload', signal });
        } catch (e) {}
        try {
            const thumbUrl = getSafeThumbnailUrl('persona', personaFilename);
            if (thumbUrl) await fetch(thumbUrl, { cache: 'reload', signal });
        } catch (e) {}
        console.log(`[Dooms Tracker] Workshop: mirrored portrait to ST persona "${personaFilename}"`);
        try {
            if (!quiet && window.toastr) window.toastr.success(
                `Saved and synced "${personaFilename}" in the Persona Manager.`,
                'Persona avatar sync',
                { timeOut: 2500 },
            );
        } catch (e) {}
    } catch (err) {
        console.warn(`[Dooms Tracker] Workshop: failed to mirror portrait to ST persona "${personaFilename}":`, err);
        const reason = err?.name === 'AbortError'
            ? `no answer after ${Math.round(PERSONA_WRITE_TIMEOUT_MS / 1000)} seconds`
            : String(err?.message || err);
        try {
            // A quiet write follows a campaign switch or a version being
            // removed, not a Save: nothing was "saved locally" just now.
            if (window.toastr) window.toastr.warning(
                quiet
                    ? `Couldn't update the SillyTavern persona avatar "${personaFilename}": ${reason}`
                    : `Saved locally but couldn't update the linked SillyTavern persona avatar: ${reason}`,
                'Persona avatar sync',
                { timeOut: 4000 },
            );
        } catch (e) {}
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/**
 * The versions of a player's card that stand in the way of writing a
 * portrait into its linked persona's avatar file, by their labels ("Base",
 * a campaign's name); empty = go ahead.
 *
 * The persona has ONE avatar file and every version of the card shares it.
 * A version with no portrait of its own (none, or the persona's file itself,
 * which is what an imported persona's card holds) shows whatever that file
 * contains, so putting another version's portrait there would change that
 * version's picture too, and the persona's original picture would be gone.
 * The file is therefore written only when every version has its own
 * portrait. A card with Base alone keeps the rule Save has always had.
 * @returns {string[]}
 */
function personaFileHeldBy(name) {
    try {
        if (countVersions(name, true) <= 1) return [];
        return userVersionsWithoutOwnPortrait(name).map(versionLabel);
    } catch (e) {
        // Not being able to tell is a reason to leave the file alone.
        return ['?'];
    }
}

/**
 * After the live version of a player's card changed without a Workshop save
 * (a campaign switch, the active campaign's version being added from
 * another version or removed), or after the last version that kept the file
 * from following got a portrait of its own or went away: puts the portrait
 * now on each card into its linked SillyTavern persona's avatar file, so the
 * picture on the player's messages is the live version's. A card with no
 * linked persona or no portrait is left alone, as on Save; so is one with a
 * version that has no portrait of its own (personaFileHeldBy), and one whose
 * live portrait IS the persona's file (there is nothing to write).
 *
 * Every card is read now, when this is called, and its write queued behind
 * any other for the same file: what the file ends up holding is what the
 * card showed at the latest call.
 * @param {string[]} names - player's cards whose live version changed
 * @returns {Promise<void>} settles when the writes are done; never rejects
 */
export async function mirrorLivePersonaAvatars(names) {
    // No await before the loop: the cards are read as this is called.
    const writes = [];
    for (const name of Array.isArray(names) ? names : []) {
        const card = extensionSettings.userCharacters?.[name];
        if (!card || typeof card !== 'object') continue;
        if (!card.linkedPersona || !card.avatar) continue;
        if (isPersonaFileRef(card.avatar, card.linkedPersona)) continue;
        const heldBy = personaFileHeldBy(name);
        if (heldBy.length) {
            console.log(`[Dooms Tracker] Workshop: persona avatar of "${name}" left alone (no portrait of its own: ${heldBy.join(', ')})`);
            continue;
        }
        writes.push(mirrorAvatarToPersonaFile(card.linkedPersona, card.avatar, { quiet: true }));
    }
    await Promise.all(writes);
}

function commitDraft() {
    if (!draft) return;
    const name = draft.name;
    let changed = false;

    // A safety net: the version on the stage belongs to a campaign that no
    // longer exists (onCampaignDeleted reloads the card when that happens).
    // There is nowhere to save it; writing it would leave a version no list
    // shows, dropped at the next load.
    if (draft.versionId !== BASE_VERSION && !campaignById(draft.versionId)) {
        try {
            if (window.toastr) window.toastr.warning(`Not saved: this version of "${name}" was deleted with its campaign.`, 'Character Workshop', { timeOut: 6000 });
        } catch (e) {}
        return;
    }

    // User-character mode: write the whole entry into a single namespace.
    if (draft.isUser) {
        if (!extensionSettings.userCharacters) extensionSettings.userCharacters = {};
        const existing = extensionSettings.userCharacters[name] || {};
        const tplRaw = (draft.injection.promptTemplate || '').trim();
        const tpl = (tplRaw && tplRaw !== DEFAULT_INJECT_PROMPT.trim()) ? tplRaw : '';
        const desc = (draft.injection.description || '').trim();
        const book = (draft.injection.lorebook || '').trim();
        // The portrait, description, knives and voice go to the version on
        // the stage. Where that version lives is decided NOW, not when the
        // draft was built: the active campaign can change while the card is
        // open. Live = the card itself; otherwise its saved copy.
        const live = isLiveVersion(draft.versionId, name, true);
        // For a saved copy: what kept the persona's file from following
        // before this save, and whether the save changes the link (below).
        const heldBefore = live ? [] : personaFileHeldBy(name);
        const linkChanged = !!draft.dirty.linkedPersona;
        // The card's own fields, the same whichever campaign is active.
        extensionSettings.userCharacters[name] = {
            ...existing,
            color: draft.color || '',
            pronouns: draft.pronouns || '',
            linkedPersona: draft.linkedPersona || '',
        };
        const profile = readVersion(draft.versionId, name, true) || {};
        // The portrait is the draft's, unless it was not edited here and the
        // stored one has changed since the draft was built. That happens to
        // a fresh upload: the background migration swaps its data URL for a
        // file, and writing the draft's copy back would upload the picture
        // again and leave the first file with nothing pointing at it.
        const storedMovedOn = (key) => typeof profile[key] === 'string' && profile[key] !== (draft[key] || '');
        if (draft.dirty.avatar || !(storedMovedOn('avatar') || storedMovedOn('avatarFullRes'))) {
            profile.avatar = draft.avatar || '';
            profile.avatarFullRes = draft.avatarFullRes || draft.avatar || '';
        }
        profile.injection = { description: desc, lorebook: book, ...(tpl ? { promptTemplate: tpl } : {}) };
        profile.knives = Array.isArray(draft.knives) ? draft.knives.map(k => ({ ...k })) : [];
        if (draft.voice) profile.voice = { ...draft.voice };
        else delete profile.voice;
        writeVersion(draft.versionId, name, profile, true);
        // Portrait prompt and LoRAs (D91) stay on the card itself, the same in
        // every campaign: kept when set, dropped when blank.
        const card = extensionSettings.userCharacters[name];
        const appearance = String(draft.appearance || '').trim();
        if (appearance) card.appearance = appearance; else delete card.appearance;
        const loras = String(draft.loras || '').trim();
        if (loras) card.loras = loras; else delete card.loras;
        // The cards this one is played on (D230): a card taken here is let go by whoever had it.
        setCardsOf(extensionSettings.userCharacters, name, draft.cards);
        if (draft.dirty.attributes) setSheet(extensionSettings, name, true, draft.attributes, null, draft.proficiencies || []);
        invalidateVoices();
        saveOrWarn(saveSettings, 'settings');
        // Who is played on which card may have changed: the hub reads its anchor again, and the continuity books follow (D230).
        import('../features/hub.js').then(m => m.onHubPlayerChanged()).catch(() => { /* no hub */ });
        try { updatePortraitBar(); } catch (e) {}
        try { renderVersionStrip(); } catch (e) {}
        // Pass-2 perf: catch a just-saved data:URL avatar and migrate it to
        // the on-disk URL in the background. Idempotent + locked.
        Promise.resolve()
            .then(() => migrateAvatarsToFiles(saveSettings))
            .then((res) => {
                if (res?.migrated) {
                    try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
                }
            })
            .catch(() => {});
        // Mirror the user-character portrait into ST's persona avatar file
        // on every save when both fields are populated. We previously gated
        // this on dirty.avatar / dirty.linkedPersona, but that misses the
        // common path of "user opened the Workshop, dropdown already
        // showed the right persona from a prior save, user clicked Save
        // without changing anything" — neither flag is dirty so nothing
        // gets pushed to ST, and the persona file stays out of date if it
        // was ever written by anything other than DES. Mirror is idempotent
        // (writes the same bytes), so just always run it. If the network
        // call fails, mirrorAvatarToPersonaFile already toasts a warning.
        // Only the version the chat is using reaches the persona file: a
        // saved copy's portrait gets there when its campaign becomes active
        // (mirrorLivePersonaAvatars, after the switch).
        const heldBy = live && draft.linkedPersona && draft.avatar ? personaFileHeldBy(name) : [];
        if (!live) {
            console.log(`[Dooms Tracker] Workshop: persona mirror skipped (${versionLabel(draft.versionId)} is not the live version)`);
            // This version's portrait never goes to the file from here. But
            // the save may have given the last version in the file's way a
            // portrait of its own, or changed which persona the card is
            // linked to: then the card's LIVE portrait goes to the file.
            if ((heldBefore.length && !personaFileHeldBy(name).length) || linkChanged) {
                mirrorLivePersonaAvatars([name]).catch(() => {});
            }
        } else if (heldBy.length && isPersonaFileRef(draft.avatar, draft.linkedPersona)) {
            // The portrait being saved is the persona's own picture: there
            // is nothing to put in the file, and nothing to tell anyone.
            console.log('[Dooms Tracker] Workshop: persona mirror skipped (this version shows the persona\'s own picture)');
        } else if (heldBy.length) {
            // Another version of this card has no portrait of its own and
            // shows the persona's picture: writing this portrait into the
            // persona's file would change that version too.
            console.log(`[Dooms Tracker] Workshop: persona mirror skipped (no portrait of its own: ${heldBy.join(', ')})`);
            try {
                if (window.toastr) window.toastr.info(
                    `Saved locally. Persona file not updated: ${heldBy.join(', ')} ${heldBy.length === 1 ? 'has' : 'have'} no portrait of ${heldBy.length === 1 ? 'its' : 'their'} own and ${heldBy.length === 1 ? 'uses' : 'use'} the persona's picture, which this would replace. Give every version its own portrait to keep the persona in step.`,
                    'Persona avatar sync',
                    { timeOut: 7000 },
                );
            } catch (e) {}
        } else if (draft.linkedPersona && draft.avatar) {
            mirrorAvatarToPersonaFile(draft.linkedPersona, draft.avatar).catch(() => {});
        } else {
            // Surface why the mirror skipped so the user knows whether to
            // upload a portrait, link a persona, or both.
            const reasons = [];
            if (!draft.linkedPersona) reasons.push('no linked SillyTavern persona');
            if (!draft.avatar) reasons.push('no portrait uploaded');
            console.log(`[Dooms Tracker] Workshop: persona mirror skipped (${reasons.join(', ')})`);
            try {
                if (window.toastr) window.toastr.info(
                    `Saved locally. Persona file not updated: ${reasons.join(', ')}.`,
                    'Persona avatar sync',
                    { timeOut: 4000 },
                );
            } catch (e) {}
        }
        clearDirtyFlags();
        return;
    }

    // The dialogue colour and the Bubble Fill flag live in the same store
    // and are saved by the same saver, so either being dirty commits both.
    if (draft.dirty.color || draft.dirty.bubbleFill) {
        // Use the chat-aware getter so colors land in the right store.
        // When perChatCharacterTracking is on, characterColors live in
        // chat_metadata.dooms_tracker, NOT extensionSettings — writing
        // to extensionSettings here meant the PCP (which renders from
        // the chat-scoped map) never saw the new color.
        const colors = getActiveCharacterColors();
        if (draft.dirty.color) {
            // A MANUAL color change always overwrites the assignment (only the
            // automatic harvest is forbidden from overwriting). Remember the
            // replaced color as an alias on the known-character entry so
            // historical messages — whose font tags still use the old hex —
            // keep attributing to this character.
            const prev = colors[name] ? String(colors[name]).toLowerCase() : '';
            const next = draft.color ? String(draft.color).toLowerCase() : '';
            if (prev && prev !== next) {
                try {
                    const known = getActiveKnownCharacters();
                    if (known) {
                        if (!known[name]) known[name] = { emoji: '👤' };
                        const aliases = Array.isArray(known[name].previousColors) ? known[name].previousColors : [];
                        if (!aliases.includes(prev)) aliases.push(prev);
                        known[name].previousColors = aliases;
                    }
                } catch (e) { /* alias bookkeeping is best-effort */ }
            }
            if (draft.color) {
                colors[name] = draft.color;
            } else {
                delete colors[name];
            }
        }
        // Bubble Fill on its own used to be skipped here (the write sat
        // inside the colour branch), so the toggle never saved unless the
        // colour changed in the same visit.
        try {
            const fills = getActiveBubbleFills();
            if (!draft.bubbleFill) delete fills[name];
            else if (draft.bubbleFillColor || draft.bubbleInkColor) fills[name] = { fill: draft.bubbleFillColor || '', ink: draft.bubbleInkColor || '' };
            else fills[name] = true;
        } catch (e) { /* the fill flag is cosmetic */ }
        // Persist via the matching saver (saveChatData when per-chat,
        // saveSettings otherwise) — saveCharacterRosterChange picks
        // the right one. The trailing saveSettings() at the end of
        // commitDraft still runs for the non-per-chat fields.
        saveOrWarn(saveCharacterRosterChange, 'roster change');
        // Re-attribute existing bubbles with the updated color map.
        Promise.resolve().then(async () => {
            try {
                const { revertAllChatBubbles, applyAllChatBubbles } = await import('../rendering/chatBubbles.js');
                if (extensionSettings.chatBubbleMode && extensionSettings.chatBubbleMode !== 'off') {
                    revertAllChatBubbles();
                    applyAllChatBubbles();
                }
            } catch (e) { /* non-fatal */ }
        });
        changed = true;
    }

    // Aliases are a global name mapping — saved the same way whatever
    // version is on the stage.
    if (draft.dirty.aliases) {
        if (!extensionSettings.characterAliases) extensionSettings.characterAliases = {};
        if (Array.isArray(draft.aliases) && draft.aliases.length) {
            extensionSettings.characterAliases[name] = [...draft.aliases];
        } else {
            delete extensionSettings.characterAliases[name];
        }
        changed = true;
    }

    // Attribute scores are per name too: the sheet the dice use whichever
    // campaign is on the stage.
    if (draft.dirty.attributes) {
        setSheet(extensionSettings, name, false, draft.attributes, null, draft.proficiencies || []);
        changed = true;
    }

    // Which storage the versioned fields go to is decided NOW, not when the
    // draft was built: the active campaign can change while the card is
    // open (refreshWorkshopIfOpen saves through here), and the version the
    // draft was opened on must keep its edits wherever it lives now.
    const live = isLiveVersion(draft.versionId, name);
    // Portrait files replaced by this save — deleted at the end, and only
    // if no other version still points at them.
    const replacedPortraits = [];

    // Only persist the injection template when it actually differs from
    // the default — this keeps settings compact for unmodified characters
    // and lets us ship default-prompt changes in the future without every
    // character being pinned to the old text.
    const buildInjectionEntry = () => {
        const desc = (draft.injection.description || '').trim();
        const book = (draft.injection.lorebook || '').trim();
        const tplRaw = (draft.injection.promptTemplate || '').trim();
        const tpl = (tplRaw && tplRaw !== DEFAULT_INJECT_PROMPT.trim()) ? tplRaw : '';
        const dialogue = cleanDialogue(draft.injection.dialogue);
        if (!desc && !book && !tpl && !dialogue) return null;
        const entry = { description: desc, lorebook: book };
        if (tpl) entry.promptTemplate = tpl;
        if (dialogue) entry.dialogue = dialogue;    // example lines of how they speak (D212): kept when written, dropped when blank
        return entry;
    };

    if (live) {
        if (draft.dirty.avatar) {
            if (!extensionSettings.npcAvatars) extensionSettings.npcAvatars = {};
            if (!extensionSettings.npcAvatarsFullRes) extensionSettings.npcAvatarsFullRes = {};
            replacedPortraits.push(extensionSettings.npcAvatars[name], extensionSettings.npcAvatarsFullRes[name]);
            if (draft.avatar) {
                extensionSettings.npcAvatars[name] = draft.avatar;
                extensionSettings.npcAvatarsFullRes[name] = draft.avatarFullRes || draft.avatar;
            } else {
                delete extensionSettings.npcAvatars[name];
                delete extensionSettings.npcAvatarsFullRes[name];
            }
            changed = true;
        }

        if (draft.dirty.relationship) {
            if (!extensionSettings.characterRelationships) extensionSettings.characterRelationships = {};
            if (draft.relationship) {
                extensionSettings.characterRelationships[name] = draft.relationship;
            } else {
                delete extensionSettings.characterRelationships[name];
            }
            changed = true;
        }

        if (draft.dirty.with) {
            // The sides written for the player's characters (D234): kept when any, dropped when none.
            if (!extensionSettings.characterWith || typeof extensionSettings.characterWith !== 'object') extensionSettings.characterWith = {};
            const sides = cleanWith(draft.with);
            if (sides) extensionSettings.characterWith[name] = sides;
            else delete extensionSettings.characterWith[name];
            changed = true;
        }

        if (draft.dirty.knives) {
            if (!extensionSettings.characterKnives) extensionSettings.characterKnives = {};
            if (Array.isArray(draft.knives) && draft.knives.length) {
                extensionSettings.characterKnives[name] = draft.knives.map(k => ({ ...k }));
            } else {
                delete extensionSettings.characterKnives[name];
            }
            changed = true;
        }

        if (draft.dirty.appearance) {
            if (!extensionSettings.characterAppearance) extensionSettings.characterAppearance = {};
            const appearance = String(draft.appearance || '').trim();
            if (appearance) {
                extensionSettings.characterAppearance[name] = appearance;
            } else {
                delete extensionSettings.characterAppearance[name];
            }
            changed = true;
        }

        if (draft.dirty.loras) {
            if (!extensionSettings.characterLoras) extensionSettings.characterLoras = {};
            const loras = String(draft.loras || '').trim();
            if (loras) extensionSettings.characterLoras[name] = loras;
            else delete extensionSettings.characterLoras[name];
            changed = true;
        }

        if (draft.dirty.injection) {
            if (!extensionSettings.characterInjection) extensionSettings.characterInjection = {};
            const entry = buildInjectionEntry();
            if (entry) {
                extensionSettings.characterInjection[name] = entry;
            } else {
                delete extensionSettings.characterInjection[name];
            }
            changed = true;
        }

        if (draft.dirty.voice) {
            if (!extensionSettings.characterVoices) extensionSettings.characterVoices = {};
            if (draft.voice) extensionSettings.characterVoices[name] = { ...draft.voice };
            else delete extensionSettings.characterVoices[name];
            changed = true;
        }
    } else if (draft.dirty.avatar || draft.dirty.relationship || draft.dirty.with || draft.dirty.knives || draft.dirty.appearance || draft.dirty.loras || draft.dirty.injection || draft.dirty.voice) {
        // A saved copy (shadowed Base or an inactive campaign): merge the
        // dirty fields into the stored version and write it back whole.
        const profile = readVersion(draft.versionId, name) || {};
        if (draft.dirty.avatar) {
            replacedPortraits.push(profile.avatar, profile.avatarFullRes);
            if (draft.avatar) {
                profile.avatar = draft.avatar;
                profile.avatarFullRes = draft.avatarFullRes || draft.avatar;
            } else {
                delete profile.avatar;
                delete profile.avatarFullRes;
            }
        }
        if (draft.dirty.relationship) {
            if (draft.relationship) profile.relationship = draft.relationship;
            else delete profile.relationship;
        }
        if (draft.dirty.with) {
            const sides = cleanWith(draft.with);
            if (sides) profile.with = sides;
            else delete profile.with;
        }
        if (draft.dirty.knives) {
            if (Array.isArray(draft.knives) && draft.knives.length) profile.knives = draft.knives.map(k => ({ ...k }));
            else delete profile.knives;
        }
        if (draft.dirty.appearance) {
            const appearance = String(draft.appearance || '').trim();
            if (appearance) profile.appearance = appearance;
            else delete profile.appearance;
        }
        if (draft.dirty.loras) {
            const loras = String(draft.loras || '').trim();
            if (loras) profile.loras = loras;
            else delete profile.loras;
        }
        if (draft.dirty.injection) {
            const entry = buildInjectionEntry();
            if (entry) profile.injection = entry;
            else delete profile.injection;
        }
        if (draft.dirty.voice) {
            if (draft.voice) profile.voice = { ...draft.voice };
            else delete profile.voice;
        }
        writeVersion(draft.versionId, name, profile);
        changed = true;
    }

    if (!changed) return;
    saveSettings();
    clearDirtyFlags();
    invalidateVoices();
    // Now that the settings no longer point at the replaced files, drop
    // the ones nothing else references (a version cloned from Base shares
    // Base's file — that one stays).
    const orphanCandidates = replacedPortraits.filter(v => typeof v === 'string' && v && v !== draft.avatar && v !== draft.avatarFullRes);
    if (orphanCandidates.length) deletePortraitsIfUnreferenced(orphanCandidates).catch(() => {});
    try {
        clearPortraitCache();
        updatePortraitBar();
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: failed to refresh portrait bar after save', e);
    }
    try { renderVersionStrip(); } catch (e) {}
    try { refreshRosterBadges(); } catch (e) {}
    // Pass-2 perf: if the user just saved a data:URL portrait, the
    // boot migration's idempotent helper also handles per-save uploads.
    // Walks the four legacy maps, finds any data URL (just-saved one
    // included), uploads via /api/images/upload, and replaces with a
    // /user/images/des-portraits/... URL. No-op when nothing's pending.
    Promise.resolve()
        .then(() => migrateAvatarsToFiles(saveSettings))
        .then((res) => {
            if (res?.migrated) {
                try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
            }
        })
        .catch(() => {});
}

/**
 * Copy an NPC into the user-character namespace. Pulls color, avatar,
 * and description from the NPC's persisted state. Refuses if a user
 * character with this name already exists (to avoid silent overwrites).
 */
function copyNpcToUserCharacter(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    if (!extensionSettings.userCharacters) extensionSettings.userCharacters = {};
    if (extensionSettings.userCharacters[trimmed]) {
        try {
            if (window.toastr) window.toastr.warning(
                `A user character named "${trimmed}" already exists. Rename or delete it first.`,
                'Copy to Users',
                { timeOut: 4500 },
            );
        } catch (e) {}
        return;
    }
    // Copy the version on the stage (the draft was just committed), not
    // whatever happens to be live — they differ when a saved-copy version
    // is open.
    const fromDraft = draft && !draft.isUser && draft.name === trimmed ? draft : null;
    const color = fromDraft ? (fromDraft.color || '') : (extensionSettings.characterColors?.[trimmed] || '');
    let avatar = fromDraft ? (fromDraft.avatar || '') : (extensionSettings.npcAvatars?.[trimmed] || '');
    let avatarFullRes = fromDraft ? (fromDraft.avatarFullRes || '') : (extensionSettings.npcAvatarsFullRes?.[trimmed] || '');
    // If npcAvatars is empty (NPC's portrait comes from a SillyTavern
    // character card or the portraits/ folder), let resolvePortrait
    // find the canonical URL so the copy isn't blank.
    if (!avatar) {
        try { avatar = resolvePortrait(trimmed) || ''; } catch (e) {}
    }
    if (!avatarFullRes) avatarFullRes = avatar;
    const inj = fromDraft ? (fromDraft.injection || {}) : (extensionSettings.characterInjection?.[trimmed] || {});
    extensionSettings.userCharacters[trimmed] = {
        color,
        avatar,
        avatarFullRes,
        pronouns: '',
        linkedPersona: '',
        injection: {
            description: typeof inj.description === 'string' ? inj.description : '',
            lorebook: '',
            // Don't carry the NPC inject prompt template — user inject uses
            // a different default flow.
        },
    };
    const voiceToCopy = fromDraft ? fromDraft.voice : extensionSettings.characterVoices?.[trimmed];
    if (voiceToCopy && voiceToCopy.id) extensionSettings.userCharacters[trimmed].voice = { ...voiceToCopy };
    setSheet(extensionSettings, trimmed, true,
        fromDraft ? fromDraft.attributes : getSheet(extensionSettings, trimmed, false, attributeDefs(extensionSettings, { all: true })),
        null,
        fromDraft ? (fromDraft.proficiencies || []) : getProficiencies(extensionSettings, trimmed, false));
    saveOrWarn(saveSettings, 'settings');
    try {
        if (window.toastr) window.toastr.success(
            `Copied "${trimmed}" to User Characters.`,
            'Workshop',
            { timeOut: 3000 },
        );
    } catch (e) {}
}

/**
 * Copy a user character into the NPC namespace. Pulls color, avatar,
 * and description from the user character. Refuses if an NPC with
 * this name already exists.
 */
function copyUserToNpcCharacter(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    const npcAlready =
        extensionSettings.knownCharacters?.[trimmed] ||
        extensionSettings.characterColors?.[trimmed] ||
        extensionSettings.npcAvatars?.[trimmed];
    if (npcAlready) {
        try {
            if (window.toastr) window.toastr.warning(
                `A character named "${trimmed}" already exists. Rename or delete it first.`,
                'Copy to Characters',
                { timeOut: 4500 },
            );
        } catch (e) {}
        return;
    }
    const card = extensionSettings.userCharacters?.[trimmed] || {};
    // Copy the version on the stage (the draft was just committed), not
    // whatever happens to be on the card — they differ when a saved-copy
    // version is open. The same rule copyNpcToUserCharacter follows.
    const fromDraft = draft && draft.isUser && draft.name === trimmed ? draft : null;
    const u = fromDraft
        ? { ...card, avatar: fromDraft.avatar, avatarFullRes: fromDraft.avatarFullRes, injection: fromDraft.injection, voice: fromDraft.voice }
        : card;
    // Resolve the canonical avatar URL — u.avatar comes from a Workshop
    // upload OR persona-import; if those are blank, derive it from the
    // linkedPersona's avatar filename; if THAT's blank, ask resolvePortrait
    // (covers SillyTavern character-card auto-import + portraits/ folder).
    let avatar = u.avatar || '';
    if (!avatar && u.linkedPersona) {
        avatar = '/User%20Avatars/' + encodeURIComponent(u.linkedPersona);
    }
    if (!avatar) {
        try { avatar = resolvePortrait(trimmed) || ''; } catch (e) {}
    }
    const avatarFullRes = u.avatarFullRes || avatar;
    if (!extensionSettings.knownCharacters) extensionSettings.knownCharacters = {};
    if (!extensionSettings.npcAvatars) extensionSettings.npcAvatars = {};
    if (!extensionSettings.npcAvatarsFullRes) extensionSettings.npcAvatarsFullRes = {};
    if (!extensionSettings.characterColors) extensionSettings.characterColors = {};
    if (!extensionSettings.characterInjection) extensionSettings.characterInjection = {};
    extensionSettings.knownCharacters[trimmed] = { emoji: '👤' };
    if (u.color) {
        // Chat-aware write — extensionSettings.characterColors is the wrong
        // store when perChatCharacterTracking is on.
        try { getActiveCharacterColors()[trimmed] = u.color; } catch (e) { extensionSettings.characterColors[trimmed] = u.color; }
    }
    if (avatar) extensionSettings.npcAvatars[trimmed] = avatar;
    if (avatarFullRes) extensionSettings.npcAvatarsFullRes[trimmed] = avatarFullRes;
    const desc = typeof u.injection?.description === 'string' ? u.injection.description.trim() : '';
    if (desc) extensionSettings.characterInjection[trimmed] = { description: desc, lorebook: '' };
    if (u.voice && typeof u.voice === 'object' && typeof u.voice.id === 'string' && u.voice.id) {
        if (!extensionSettings.characterVoices) extensionSettings.characterVoices = {};
        extensionSettings.characterVoices[trimmed] = { ...u.voice };
    }
    setSheet(extensionSettings, trimmed, false, getSheet(extensionSettings, trimmed, true, attributeDefs(extensionSettings, { all: true })), null, getProficiencies(extensionSettings, trimmed, true));
    saveOrWarn(saveSettings, 'settings');
    try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
    try {
        if (window.toastr) window.toastr.success(
            `Copied "${trimmed}" to Characters.`,
            'Workshop',
            { timeOut: 3000 },
        );
    } catch (e) {}
}

function deleteCharacter(name) {
    // User character delete: only touches the userCharacters namespace
    // and clears activeUserCharacter if it was pointing at this entry.
    if (draft?.isUser) {
        const userEntry = extensionSettings.userCharacters?.[name];
        // The card's portrait and its Regenerate history, and every campaign
        // version's (and the parked Base's): collected first, the settings
        // cleared, and only the files nothing else references deleted after the save.
        const candidates = [
            ...(userEntry ? [userEntry.avatar, userEntry.avatarFullRes, ...takePortraitHistoryValues(name, { isUser: true })] : []),
            ...deleteCharacterEverywhere(name, true),
        ];
        if (extensionSettings.userCharacters) delete extensionSettings.userCharacters[name];
        deleteSheet(extensionSettings, name, true);
        if (extensionSettings.activeUserCharacter === name) {
            extensionSettings.activeUserCharacter = null;
        }
        saveOrWarn(saveSettings, 'settings');
        // A persona copied from an NPC shares the NPC's portrait file —
        // only files nothing else references are deleted.
        deletePortraitsIfUnreferenced(candidates).catch(() => {});
        try { updatePortraitBar(); } catch (e) {}
        return;
    }
    if (extensionSettings.characterColors) delete extensionSettings.characterColors[name];
    if (extensionSettings.bubbleFills) delete extensionSettings.bubbleFills[name];
    // Portrait files: collect every value first (current, full-res, the
    // history from Regenerate Portrait, every campaign version), remove all
    // the settings entries, save, and only THEN delete what is unreferenced.
    const portraitCandidates = [
        extensionSettings.npcAvatars?.[name],
        extensionSettings.npcAvatarsFullRes?.[name],
        ...takePortraitHistoryValues(name),
        ...deleteCharacterEverywhere(name),
    ];
    // Every version-backed store (portraits, injection extras, relationship,
    // knives, appearance, hero position, auto-portrait meta) — the same set
    // the campaign switch swaps. Matches characterRoster.purgeCharacter so
    // delete-from-Workshop and delete-from-Roster stay symmetric.
    removeFromLive(name);
    if (extensionSettings.knownCharacters) delete extensionSettings.knownCharacters[name];
    // Aliases too — an orphaned alias entry would keep silently renaming a
    // future, unrelated character to this deleted one.
    if (extensionSettings.characterAliases) delete extensionSettings.characterAliases[name];
    deleteSheet(extensionSettings, name, false);
    // When perChatCharacterTracking is on, knownCharacters/characterColors
    // live on chat_metadata. Without wiping those, the Roster grid (which
    // reads via the active getters) shows the character right back after
    // the toast.
    if (extensionSettings.perChatCharacterTracking) {
        const activeKnown = getActiveKnownCharacters();
        if (activeKnown) delete activeKnown[name];
        const activeColors = getActiveCharacterColors();
        if (activeColors) delete activeColors[name];
        try { delete getActiveBubbleFills()[name]; } catch (e) { /* cosmetic */ }
    }
    // Drop from removedCharacters (both stores). The chat-load orphan-adopt
    // routine in persistence.js re-creates a knownCharacters entry for any
    // name still in removedCharacters, which would resurrect a character
    // that had previously been ejected from the scene on next reload.
    // Also drop from bannedCharacters so the standing prompt doesn't keep
    // telling the AI to exclude a name that no longer exists.
    const lowerName = String(name || '').toLowerCase();
    const stripFromList = (list) => list.filter(n =>
        typeof n !== 'string' || n.toLowerCase() !== lowerName
    );
    if (Array.isArray(extensionSettings.removedCharacters)) {
        extensionSettings.removedCharacters = stripFromList(extensionSettings.removedCharacters);
    }
    if (Array.isArray(extensionSettings.bannedCharacters)) {
        extensionSettings.bannedCharacters = stripFromList(extensionSettings.bannedCharacters);
    }
    if (extensionSettings.perChatCharacterTracking) {
        const activeRemoved = getActiveRemovedCharacters();
        if (Array.isArray(activeRemoved)) {
            const filtered = stripFromList(activeRemoved);
            activeRemoved.length = 0;
            activeRemoved.push(...filtered);
        }
        const activeBanned = getActiveBannedCharacters();
        if (Array.isArray(activeBanned)) {
            const filtered = stripFromList(activeBanned);
            activeBanned.length = 0;
            activeBanned.push(...filtered);
        }
    }
    saveSettings();
    if (extensionSettings.perChatCharacterTracking) {
        saveOrWarn(saveChatData, 'chat data');
    }
    deletePortraitsIfUnreferenced(portraitCandidates).catch(() => {});
    // Re-emit the standing ban-list extension prompt so the AI stops
    // being told to exclude a name we just deleted. Without this the
    // BAN_SLOT prompt holds the stale list until CHAT_CHANGED fires.
    try { refreshBanPrompt(); } catch (e) {}
    try {
        clearPortraitCache();
        updatePortraitBar();
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: failed to refresh portrait bar after delete', e);
    }
    try { refreshRosterBadges(); } catch (e) {}
}

/**
 * Bring the character into the current chat:
 *   1. Ensure the active known-characters map has them (chat-scoped if
 *      perChatCharacterTracking is on, global otherwise) so the portrait
 *      bar renders them immediately.
 *   2. Queue a one-shot extension prompt telling the AI to incorporate
 *      the character in the next response. The prompt self-clears on
 *      GENERATION_ENDED (see initCharacterWorkshop listener).
 */
/**
 * User-character variant of injectIntoScene. Sends the player's persona
 * description as a one-shot extension prompt for the next generation,
 * and (if the global "attach portrait" toggle is on) attaches the user
 * character's portrait to the next outgoing user message for vision-
 * capable models. Skips all the NPC-only steps: roster splice, present-
 * marking, lorebook activation, relationship lacing.
 */
function injectUserPersona(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    const description = (draft?.injection?.description || '').trim();
    // OOC-framed system note. The previous "${name}: ${description}" form
    // looked structurally identical to a chat line, so group-chat models
    // could misread it as a hidden message from the user character and have
    // other characters respond to it. The bracketed [System: …] wrapper and
    // explicit "not a message" disclaimer prevent that misreading.
    const promptParts = [];
    if (description) {
        promptParts.push(`[System note — out-of-character. Not a chat message. Do not quote or reference these brackets.]\nThe user is currently roleplaying as "${trimmed}".\nPersona: ${description}\nFor the next response, address the user as "${trimmed}".`);
    }
    const prompt = promptParts.join('\n\n');
    if (prompt) {
        try {
            setExtensionPrompt(
                INJECT_SLOT,
                prompt,
                extension_prompt_types.IN_PROMPT,
                0,
                false,
            );
            pendingInjectClear = true;
            injectStartsToSkip = 1;
            console.log(`[Dooms Tracker] Workshop: queued persona-inject for "${trimmed}"`);
        } catch (e) {
            console.warn('[Dooms Tracker] Workshop: setExtensionPrompt failed', e);
        }
    }
    // Optional portrait attachment for vision-capable models — same path
    // NPCs use, just sourced from the user-character's avatar.
    let attached = false;
    if (extensionSettings?.injectAttachPortrait === true && draft?.avatar) {
        try {
            armPortraitAttach(trimmed, draft.avatar);
            attached = true;
        } catch (e) {
            console.warn('[Dooms Tracker] Workshop: portrait attach failed', e);
        }
    }
    try {
        if (window.toastr) {
            const bits = [];
            if (description) bits.push('description');
            if (attached) bits.push('portrait');
            const what = bits.length ? bits.join(' + ') : 'nothing';
            window.toastr.success(
                `Persona injected (${what}). Sends with the next reply.`,
                'Character Workshop',
                { timeOut: 3500 },
            );
        }
    } catch (e) {}
}

function injectIntoScene(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;

    // 0. Mark this character as mid-inject + broadcast BEFORE any portrait
    //    bar render. The broadcast populates portraitBar's _injectingNames
    //    Set so every subsequent updatePortraitBar() call (whether from
    //    roster mutation, mark-present, or the broadcast itself) renders
    //    the INJECTING overlay consistently. Stuffing it in late meant the
    //    early renders briefly showed a card with no overlay, and any
    //    failure in the later steps could leave the overlay missing
    //    entirely. disarmAttach is filled in at step 5 once we know
    //    whether a portrait was actually attached.
    pendingInjects.set(trimmed.toLowerCase(), { name: trimmed, disarmAttach: null, didSplice: false });
    broadcastInjectState(trimmed, true);

    // 1. Roster membership + lift any soft-remove. If the user previously
    //    right-clicked 'Send to Workshop' the name sits in removedCharacters;
    //    getCharacterList() filters those out AFTER the present-splice, so
    //    without this the injected card would never appear.
    try {
        const roster = getActiveKnownCharacters();
        if (!roster[trimmed]) {
            roster[trimmed] = { emoji: '❓' };
            saveCharacterRosterChange();
        }
        try {
            const removed = getActiveRemovedCharacters();
            if (Array.isArray(removed) && removed.length) {
                const lower = trimmed.toLowerCase();
                for (let i = removed.length - 1; i >= 0; i--) {
                    if (typeof removed[i] === 'string' && removed[i].toLowerCase() === lower) {
                        removed.splice(i, 1);
                    }
                }
                saveCharacterRosterChange();
            }
        } catch (e) { /* best-effort un-hide */ }
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: failed to add to roster before inject', e);
    }

    // 1b. Mark the character as PRESENT in the current scene immediately so
    //     the Present Characters panel highlights them right away, instead
    //     of waiting for the next AI turn to put them into characterThoughts.
    //     This calls updatePortraitBar() internally, which by now sees both
    //     the present splice AND the injecting state. Track whether the
    //     splice actually added (vs. found an existing entry) so cancel
    //     doesn't erroneously remove an AI-confirmed character.
    let didSplice = false;
    try { didSplice = markCharacterPresentNow(trimmed); } catch (e) {
        console.warn('[Dooms Tracker] Workshop: failed to mark character present', e);
    }
    {
        const entry = pendingInjects.get(trimmed.toLowerCase());
        if (entry) entry.didSplice = !!didSplice;
    }

    // 2. Resolve any persisted injection extras (description + lorebook + relationship + prompt template).
    const stored = extensionSettings?.characterInjection?.[trimmed] || {};
    // The description and the relationship are the ones written for whoever
    // is played, where there are any (D234), else the shared ones.
    const side = (draft.with && draft.with[sideKey(draft.with, resolveActiveUserName())]) || {};
    const description = (side.description || (draft.injection?.description ?? stored.description ?? '')).trim();
    const lorebook = (draft.injection?.lorebook ?? stored.lorebook ?? '').trim();
    const relationship = (side.relationship || draft.relationship || extensionSettings?.characterRelationships?.[trimmed] || '').trim();
    const promptTemplate = (draft.injection?.promptTemplate ?? stored.promptTemplate ?? '').trim();

    // 3. If a lorebook is attached and not already active, activate it so
    //    SillyTavern's WI engine pulls from it for the next generation.
    if (lorebook) {
        try {
            if (typeof isWorldActive === 'function' && !isWorldActive(lorebook)) {
                activateWorld(lorebook);
                console.log(`[Dooms Tracker] Workshop: activated lorebook "${lorebook}" for inject`);
            }
        } catch (e) {
            console.warn(`[Dooms Tracker] Workshop: failed to activate lorebook "${lorebook}"`, e);
        }
    }

    // 4. One-shot prompt
    const prompt = buildInjectPrompt(trimmed, { description, lorebook, relationship, promptTemplate });
    try {
        setExtensionPrompt(
            INJECT_SLOT,
            prompt,
            extension_prompt_types.IN_PROMPT,
            0,
            false,
        );
        pendingInjectClear = true;
        // Allow the very next GENERATION_STARTED (the one this inject is
        // intended for) to pass without clearing. Any subsequent START
        // will trigger the clear.
        injectStartsToSkip = 1;
        console.log(`[Dooms Tracker] Workshop: queued scene-inject for "${trimmed}"`);
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: setExtensionPrompt failed', e);
    }

    // 5. Optional portrait attachment for vision-capable models. Arms a
    //    one-shot MESSAGE_SENT listener that stamps extra.image on the
    //    user's next outgoing message; SillyTavern's Generate then includes
    //    that image in the request payload (multimodal APIs only).
    let attached = false;
    if (extensionSettings?.injectAttachPortrait === true && draft?.avatar) {
        const disarmAttach = armPortraitAttach(trimmed, draft.avatar);
        // Update the pending entry so cancelInject can disarm later.
        const entry = pendingInjects.get(trimmed.toLowerCase());
        if (entry) entry.disarmAttach = disarmAttach;
        attached = true;
    }

    // 6. Belt-and-suspenders: one final render after every state change is
    //    in place. Cheap, idempotent, and protects against any earlier
    //    render that may have been swallowed by a thrown handler upstream.
    try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}

    // 7. User feedback
    try {
        if (window.toastr) {
            const extras = [];
            if (relationship) extras.push(`relationship=${relationship}`);
            if (description) extras.push('description');
            if (lorebook) extras.push(`lorebook "${lorebook}"`);
            if (attached) extras.push('portrait');
            const tail = extras.length ? ` (with ${extras.join(' + ')})` : '';
            window.toastr.success(
                `${trimmed} will be brought into the scene next turn${tail}.`,
                'Character Injected',
                { timeOut: 4000 },
            );
        }
    } catch (e) {
        // toastr optional
    }
}

/**
 * Mark a character as present in the live scene by splicing them into
 * lastGeneratedData.characterThoughts (the source of truth for
 * getCharacterList() and the Present Characters panel). Persists through
 * saveChatData so the state survives a reload until the next AI turn
 * either confirms or drops the character.
 *
 * Returns true if a new entry was spliced in (so cancel/clear knows it
 * needs to undo this on revert), false if the character was already
 * present from a prior AI turn (no-op — leave them alone on cancel).
 */
function markCharacterPresentNow(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return false;

    const raw = lastGeneratedData?.characterThoughts;
    let parsed;
    try {
        parsed = (typeof raw === 'string' && raw)
            ? JSON.parse(raw)
            : (raw && typeof raw === 'object' ? raw : { characters: [] });
    } catch (e) {
        parsed = { characters: [] };
    }
    if (!parsed || typeof parsed !== 'object') parsed = { characters: [] };

    // The AI sometimes emits characterThoughts as a bare array
    //   [ {name: "X"}, ... ]
    // and sometimes as { characters: [...] } — getCharacterList() accepts
    // both, so we have to too. Pick the right list to mutate, push there,
    // then serialize in the original shape. Earlier code did
    //   if (!Array.isArray(parsed.characters)) parsed.characters = [];
    // but when `parsed` itself was the array, that assigned a non-index
    // property which JSON.stringify SILENTLY DROPS, so the new entry
    // never reached the panel and the character ended up showing as
    // absent instead of present.
    const wasArray = Array.isArray(parsed);
    let charactersArr;
    if (wasArray) {
        charactersArr = parsed;
    } else {
        if (!Array.isArray(parsed.characters)) parsed.characters = [];
        charactersArr = parsed.characters;
    }

    const lower = trimmed.toLowerCase();
    const existing = charactersArr.find(c => typeof c?.name === 'string' && c.name.toLowerCase() === lower);
    if (existing) {
        // Already in the live tracker (AI confirmed them on a prior turn).
        // Don't splice again, and signal "no undo needed" so cancel won't
        // erroneously remove a character the AI legitimately introduced.
        return false;
    }

    const rel = relationshipFor(extensionSettings, trimmed, resolveActiveUserName());    // the one for whoever is played (D234)
    charactersArr.push({
        name: trimmed,
        emoji: '🙂',
        thoughts: { content: '' },
        ...(rel ? { relationship: { status: rel } } : {}),
    });

    const serialized = JSON.stringify(wasArray ? charactersArr : parsed);
    try { updateLastGeneratedData({ characterThoughts: serialized }); }
    catch (e) { console.warn('[Dooms Tracker] Workshop: updateLastGeneratedData failed', e); }

    saveOrWarn(saveChatData, 'chat data');
    try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
    return true;
}

/**
 * Reverse of markCharacterPresentNow — removes the splice from
 * lastGeneratedData.characterThoughts so the character no longer appears
 * in the Present row. Best-effort; silent on any structural surprise.
 */
function unmarkCharacterPresentNow(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    const raw = lastGeneratedData?.characterThoughts;
    if (!raw) return;
    let parsed;
    try {
        parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (e) { return; }
    if (!parsed || typeof parsed !== 'object') return;

    // Same dual-shape handling as markCharacterPresentNow — accept either
    // a bare array or { characters: [...] }, mutate in place, serialize
    // back in the original shape so we don't silently drop entries.
    const wasArray = Array.isArray(parsed);
    let charactersArr;
    if (wasArray) {
        charactersArr = parsed;
    } else if (Array.isArray(parsed.characters)) {
        charactersArr = parsed.characters;
    } else {
        return;
    }

    const lower = trimmed.toLowerCase();
    const before = charactersArr.length;
    const filtered = charactersArr.filter(c => typeof c?.name !== 'string' || c.name.toLowerCase() !== lower);
    if (filtered.length === before) return;

    let serialized;
    if (wasArray) {
        serialized = JSON.stringify(filtered);
    } else {
        parsed.characters = filtered;
        serialized = JSON.stringify(parsed);
    }
    try { updateLastGeneratedData({ characterThoughts: serialized }); } catch (e) {}
    saveOrWarn(saveChatData, 'chat data');
    try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
}

/**
 * One-shot: when the user next sends a message, stamp the character's
 * portrait onto that message's `extra.image` so SillyTavern's Generate
 * includes the image in the outgoing request (vision-capable models).
 * Falls back silently if anything in the chain is missing.
 */
function armPortraitAttach(name, dataUrl) {
    let consumed = false;
    // Surface the queued attach in the Context Inspector — multimodal
    // image injection bypasses every text path so this is otherwise
    // invisible to the user.
    try { recordPortraitArm(name, dataUrl); } catch (e) {}
    const disarm = () => {
        if (consumed) return;
        consumed = true;
        try { eventSource.removeListener?.(event_types.MESSAGE_SENT, onSent); } catch (e) {}
        try { eventSource.off?.(event_types.MESSAGE_SENT, onSent); } catch (e) {}
        try { recordPortraitDisarm(name); } catch (e) {}
    };
    const onSent = () => {
        if (consumed) return;
        consumed = true;
        try { eventSource.removeListener?.(event_types.MESSAGE_SENT, onSent); } catch (e) {}
        try { eventSource.off?.(event_types.MESSAGE_SENT, onSent); } catch (e) {}
        try {
            const ctx = (typeof getContext === 'function') ? getContext() : null;
            const chat = ctx?.chat;
            if (!Array.isArray(chat) || chat.length === 0) {
                try { recordPortraitDisarm(name); } catch (e) {}
                return;
            }
            const last = chat[chat.length - 1];
            if (!last || last.is_user === false) {
                try { recordPortraitDisarm(name); } catch (e) {}
                return;
            }
            if (!last.extra || typeof last.extra !== 'object') last.extra = {};
            last.extra.image = dataUrl;
            last.extra.inline_image = true;
            try { recordPortraitFire(name, dataUrl, chat.length - 1); } catch (e) {}
            console.log(`[Dooms Tracker] Workshop: attached "${name}" portrait to outgoing message`);
        } catch (e) {
            console.warn('[Dooms Tracker] Workshop: portrait attach failed', e);
            try { recordPortraitDisarm(name); } catch (err) {}
        }
    };
    try {
        eventSource.on(event_types.MESSAGE_SENT, onSent);
    } catch (e) {
        console.warn('[Dooms Tracker] Workshop: failed to register MESSAGE_SENT for portrait attach', e);
    }
    // Self-disarm after 2 minutes if the user never sends a message.
    setTimeout(() => disarm(), 2 * 60 * 1000);
    return disarm;
}

function exportDraft() {
    if (!draft) return;
    const payload = {
        $schema: 'dooms-character-v1',
        name: draft.name,
        // Which version was on the stage when exported (Base or a campaign
        // name). Informational; import ignores it.
        version: versionLabel(draft.versionId),
        color: draft.color || '',
        bubbleFill: !!draft.bubbleFill,
        bubbleFillColor: draft.bubbleFillColor || '',
        bubbleInkColor: draft.bubbleInkColor || '',
        avatar: draft.avatar || '',
        avatarFullRes: draft.avatarFullRes || '',
        relationship: draft.relationship || '',
        injection: {
            description: draft.injection?.description || '',
            lorebook: draft.injection?.lorebook || '',
            promptTemplate: draft.injection?.promptTemplate || '',
            dialogue: draft.isUser ? '' : cleanDialogue(draft.injection?.dialogue),    // example lines of how they speak (D212)
        },
    };
    // The sides written for the player's characters (D234) travel by the user character's name.
    const sides = draft.isUser ? null : cleanWith(draft.with);
    if (sides) payload.with = sides;
    // Standard voices travel as-is. A designed voice belongs to one Google
    // project, so it travels as its description and is re-created on import.
    // The character's own delivery note travels with either kind.
    const voiceNote = draft.voice && typeof draft.voice.note === 'string' && draft.voice.note.trim() ? { note: draft.voice.note } : {};
    if (draft.voice && (draft.voice.source || 'stock') === 'stock') {
        payload.voice = { source: 'stock', id: draft.voice.id, ...voiceNote };
    } else if (draft.voice && draft.voice.source === 'designed') {
        const entry = draft.voice.id ? extensionSettings.voices?.customVoices?.[draft.voice.id] : null;
        const designPrompt = entry?.designPrompt || draft.voice.pendingDesign || '';
        if (designPrompt) {
            payload.voice = {
                source: 'designed',
                label: entry?.label || draft.voice.label || '',
                designPrompt,
                gender: entry?.gender || '',
                fallbackStock: draft.voice.fallbackStock || '',
                ...voiceNote,
            };
        }
    }
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const safeName = String(draft.name || 'character').replace(/[^\w.-]+/g, '_');
    const a = document.createElement('a');
    a.href = url;
    a.download = `character-${safeName}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, 100);
    if (window.toastr) {
        window.toastr.success(`Exported "${draft.name}" to character-${safeName}.json`, 'Character Workshop', { timeOut: 4000 });
    }
}

function buildInjectPrompt(name, extras) {
    const vars = {
        name: String(name || ''),
        description: String(extras?.description || ''),
        lorebook: String(extras?.lorebook || ''),
        relationship: String(extras?.relationship || ''),
    };
    const raw = (extras?.promptTemplate || '').trim();
    const template = raw || DEFAULT_INJECT_PROMPT;
    // Emit conditional blocks {?var}...{/var} only when the variable is
    // non-empty, then substitute plain {var} placeholders.
    let out = template.replace(/\{\?(\w+)\}([\s\S]*?)\{\/\1\}/g, (_, key, body) => {
        return vars[key] ? body : '';
    });
    out = out.replace(/\{(\w+)\}/g, (match, key) => {
        return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match;
    });
    // Collapse runs of 3+ newlines that empty conditional blocks can leave
    // behind so the final prompt stays tidy regardless of which vars are set.
    return out.replace(/\n{3,}/g, '\n\n');
}

function clearInjectPromptIfPending() {
    if (pendingInjectClear) {
        try {
            setExtensionPrompt(INJECT_SLOT, '', extension_prompt_types.IN_PROMPT, 0, false);
            console.log('[Dooms Tracker] Workshop: cleared scene-inject prompt');
        } catch (e) {
            console.warn('[Dooms Tracker] Workshop: failed to clear inject prompt', e);
        } finally {
            pendingInjectClear = false;
            injectStartsToSkip = 0;
            for (const [, entry] of pendingInjects) {
                broadcastInjectState(entry.name, false);
            }
            pendingInjects.clear();
        }
    }
    if (pendingEjectClear) {
        try {
            setExtensionPrompt(EJECT_SLOT, '', extension_prompt_types.IN_PROMPT, 0, false);
            console.log('[Dooms Tracker] Workshop: cleared scene-eject prompt');
        } catch (e) {
            console.warn('[Dooms Tracker] Workshop: failed to clear eject prompt', e);
        } finally {
            pendingEjectClear = false;
            ejectStartsToSkip = 0;
        }
    }
}

function onGenerationStartedForInject(type, data, dryRun) {
    // Quiet generations (autotrigger guides like GuidedGenerations thinking /
    // state / clothes), image-gen quiet calls, and ST's tokenizer dryRuns
    // must not affect the inject lifecycle — only the user's actual
    // generation should consume injectStartsToSkip or trigger a stale-inject
    // clear. Without this guard the first autotrigger's START decrements the
    // skip counter and its matching ENDED clears INJECT_SLOT before the real
    // reply runs. Mirrors injector.js:onGenerationStarted's filter.
    if (dryRun === true) return;
    if (typeof type === 'string' && type === 'quiet') return;
    if (data?.quietImage || data?.quiet_image || data?.isImageGeneration) return;
    inRealGeneration = true;
    // The generation the inject/eject is intended for should pass. After
    // that, any START means a NEW generation is happening (swipe /
    // regenerate / new turn) and we must not re-apply the old direction.
    let skippedThisCall = false;
    if (injectStartsToSkip > 0) {
        injectStartsToSkip--;
        skippedThisCall = true;
    }
    if (ejectStartsToSkip > 0) {
        ejectStartsToSkip--;
        skippedThisCall = true;
    }
    if (skippedThisCall) return;
    if (pendingInjectClear || pendingEjectClear) {
        console.log('[Dooms Tracker] Workshop: new generation starting — clearing stale inject/eject');
        clearInjectPromptIfPending();
    }
}

function onGenerationEndedForInject() {
    // Mirror the START guard: only clear when the matching START was a real
    // generation. Quiet/dryRun generations bypass us entirely so their ENDED
    // must too — otherwise an autotrigger's ENDED wipes an inject queued for
    // the user's upcoming reply.
    if (!inRealGeneration) return;
    inRealGeneration = false;
    clearInjectPromptIfPending();
}

// ─────────────────────────────────────────────
//  Expressions tab — sprite manager
//  Mirrors the Character Sheet's Expressions tab. Same labels, same
//  /api/sprites endpoints (get / upload / upload-zip / delete /
//  open-folder), same crop-then-PNG flow. Scoped to this module so
//  the Workshop doesn't need to import characterSheet.js.
// ─────────────────────────────────────────────

const EXPRESSION_LABELS = [
    'admiration', 'amusement', 'anger', 'annoyance', 'approval', 'caring',
    'confusion', 'curiosity', 'desire', 'disappointment', 'disapproval',
    'disgust', 'embarrassment', 'excitement', 'fear', 'gratitude', 'grief',
    'joy', 'love', 'nervousness', 'neutral', 'optimism', 'pride',
    'realization', 'relief', 'remorse', 'sadness', 'surprise',
];

async function _cwInvalidateSpriteCache(name) {
    try {
        const mod = await import('../integration/expressionSync.js');
        if (typeof mod.invalidateSpriteCacheFor === 'function') {
            mod.invalidateSpriteCacheFor(name);
        }
    } catch (e) { /* expressionSync is optional */ }
}

async function renderExpressionsTab($panel, characterName) {
    $panel.html('<div style="padding:20px; opacity:0.5; text-align:center;">Loading sprites…</div>');
    let existingSprites = [];
    try {
        const response = await fetch(`/api/sprites/get?name=${encodeURIComponent(characterName)}`, {
            headers: getRequestHeaders(),
        });
        if (response.ok) existingSprites = await response.json();
    } catch (err) {
        console.warn('[Dooms Tracker] Workshop expressions: fetch failed', err);
    }
    const spriteMap = new Map();
    for (const sprite of existingSprites) {
        if (sprite.label && !spriteMap.has(sprite.label)) {
            spriteMap.set(sprite.label, sprite.path);
        }
    }
    const uploadedCount = spriteMap.size;
    let html = `
        <div class="rpg-cs-expr-header">
            <span style="font-size:0.85em; opacity:0.7;">${uploadedCount} / ${EXPRESSION_LABELS.length} expressions uploaded</span>
            <div class="rpg-cs-expr-actions">
                <button class="rpg-cs-expr-upload-zip menu_button"><i class="fa-solid fa-file-zipper"></i> Upload ZIP</button>
                <button class="rpg-cs-expr-open-folder menu_button"><i class="fa-solid fa-folder-open"></i> Open Folder</button>
                ${uploadedCount > 0
                    ? `<button class="rpg-cs-expr-remove-all menu_button" title="Delete every uploaded expression sprite for this character"><i class="fa-solid fa-trash-can"></i> Remove All</button>`
                    : ''}
            </div>
        </div>
        <div class="rpg-cs-expression-grid">
    `;
    for (const label of EXPRESSION_LABELS) {
        const spritePath = spriteMap.get(label);
        const hasSprite = !!spritePath;
        html += `
            <div class="rpg-cs-expr-slot ${hasSprite ? 'rpg-cs-expr-has-sprite' : ''}">
                <div class="rpg-cs-expr-thumb">
                    ${hasSprite
                        ? `<img src="${spritePath}" alt="${label}" loading="lazy" />`
                        : '<div class="rpg-cs-expr-placeholder"><i class="fa-solid fa-image"></i></div>'
                    }
                    <div class="rpg-cs-expr-overlay">
                        <button class="rpg-cs-expr-upload" data-label="${label}" title="Upload ${label}">
                            <i class="fa-solid fa-upload"></i>
                        </button>
                        ${hasSprite ? `
                            <button class="rpg-cs-expr-delete" data-label="${label}" title="Delete ${label}">
                                <i class="fa-solid fa-trash"></i>
                            </button>
                        ` : ''}
                    </div>
                </div>
                <div class="rpg-cs-expr-label">${label}</div>
            </div>
        `;
    }
    html += '</div>';
    $panel.html(html);
}

let _cwExprHandlersBound = false;
function bindExpressionHandlers() {
    if (_cwExprHandlersBound) return;
    _cwExprHandlersBound = true;
    // Defensive: if a prior module instance bound handlers in this same
    // namespace (extension hot-reload, dev refresh of the JS bundle), they
    // would still be on `document` and run alongside ours — and they
    // closure-captured the previous module's `draft`, so they'd report the
    // wrong character. Clear the namespace before re-binding.
    $(document).off('.cwExpr');

    // Match the character-sheet selectors so we share the existing CSS
    // (.rpg-cs-expr-* rules already styled). Scope to the Workshop's
    // pane so these don't double-fire when both modals are in the DOM.
    const inWorkshop = (target) =>
        $(target).closest('#character-workshop-popup .rpg-cs-tab-content[data-tab="expressions"]').length > 0;

    // Upload single sprite
    // All expression handlers below source the character name from `draft`
    // rather than the pane's data-character attribute. The pane is reused
    // across opens and the attribute is only refreshed when the user clicks
    // the Expressions tab — uploads/deletes triggered from a still-active
    // tab after a character switch would otherwise hit the previous one.
    $(document).on('click.cwExpr', '.rpg-cs-expr-upload:not(.rpg-cs-expr-upload-zip)', function () {
        if (!inWorkshop(this)) return;
        const label = $(this).data('label');
        const $tab = $(this).closest('.rpg-cs-tab-content');
        const charName = draft?.name || '';
        if (!label || !charName) return;
        const $input = $('<input type="file" accept="image/*" style="display:none">');
        $input.on('change', async function () {
            const file = this.files && this.files[0];
            if (!file) { $input.remove(); return; }
            try {
                const dataUrl = await getBase64Async(file);
                const cropped = await callGenericPopup(
                    `<h3>Crop "${label}" expression for ${charName}</h3>`,
                    POPUP_TYPE.CROP,
                    '',
                    { cropAspect: 3 / 4, cropImage: dataUrl },
                );
                if (!cropped) return;
                const blob = await fetch(cropped).then(r => r.blob());
                const croppedFile = new File([blob], `${label}.png`, { type: 'image/png' });
                const fd = new FormData();
                fd.append('name', charName);
                fd.append('label', label);
                fd.append('avatar', croppedFile);
                fd.append('spriteName', label);
                const resp = await fetch('/api/sprites/upload', {
                    method: 'POST',
                    headers: getRequestHeaders({ omitContentType: true }),
                    body: fd,
                });
                if (resp.ok) {
                    _cwInvalidateSpriteCache(charName);
                    renderExpressionsTab($tab, charName);
                    if (window.toastr) window.toastr.success(`Uploaded ${label} expression for ${charName}`, '', { timeOut: 2000 });
                } else {
                    if (window.toastr) window.toastr.error('Upload failed.', 'Error');
                }
            } catch (err) {
                console.error('[Dooms Tracker] Workshop expressions: upload failed', err);
                if (window.toastr) window.toastr.error('Upload failed.', 'Error');
            }
            $input.remove();
        });
        $('body').append($input);
        $input.trigger('click');
    });

    // Delete single sprite
    $(document).on('click.cwExpr', '.rpg-cs-expr-delete', async function () {
        if (!inWorkshop(this)) return;
        const label = $(this).data('label');
        const $tab = $(this).closest('.rpg-cs-tab-content');
        const charName = draft?.name || '';
        if (!label || !charName) return;
        try {
            const resp = await fetch('/api/sprites/delete', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({ name: charName, label }),
            });
            if (resp.ok) {
                _cwInvalidateSpriteCache(charName);
                renderExpressionsTab($tab, charName);
                if (window.toastr) window.toastr.info(`Removed ${label} expression for ${charName}`, '', { timeOut: 2000 });
            }
        } catch (err) {
            console.error('[Dooms Tracker] Workshop expressions: delete failed', err);
        }
    });

    // Remove all sprites
    $(document).on('click.cwExpr', '.rpg-cs-expr-remove-all', async function () {
        if (!inWorkshop(this)) return;
        const $btn = $(this);
        const $tab = $btn.closest('.rpg-cs-tab-content');
        const charName = draft?.name || '';
        if (!charName) return;
        // Re-fetch the sprite list as the truth source — DOM might be stale
        // and we don't want to ask ST to delete labels that no longer exist.
        let sprites = [];
        try {
            const resp = await fetch(`/api/sprites/get?name=${encodeURIComponent(charName)}`, {
                headers: getRequestHeaders(),
            });
            if (resp.ok) sprites = await resp.json();
        } catch (err) {
            console.error('[Dooms Tracker] Workshop expressions: remove-all fetch failed', err);
            if (window.toastr) window.toastr.error('Could not read existing sprites.', 'Remove All');
            return;
        }
        const labels = sprites.map(s => s.label).filter(Boolean);
        if (labels.length === 0) {
            if (window.toastr) window.toastr.info('No sprites to remove.', '', { timeOut: 1500 });
            return;
        }
        const ok = window.confirm(
            `Remove all ${labels.length} expression sprite${labels.length === 1 ? '' : 's'} for "${charName}"?\n\nThis cannot be undone.`,
        );
        if (!ok) return;
        $btn.prop('disabled', true);
        const results = await Promise.allSettled(labels.map(label => fetch('/api/sprites/delete', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ name: charName, label }),
        }).then(r => {
            if (!r.ok) throw new Error(`HTTP ${r.status} for ${label}`);
            return label;
        })));
        const failed = results.filter(r => r.status === 'rejected');
        _cwInvalidateSpriteCache(charName);
        renderExpressionsTab($tab, charName);
        if (failed.length === 0) {
            if (window.toastr) window.toastr.success(`Removed ${labels.length} expression${labels.length === 1 ? '' : 's'} for ${charName}`, '', { timeOut: 2000 });
        } else {
            console.error('[Dooms Tracker] Workshop expressions: remove-all partial failure', failed.map(f => f.reason));
            if (window.toastr) window.toastr.warning(
                `Removed ${labels.length - failed.length}/${labels.length} expressions; ${failed.length} failed.`,
                'Remove All',
                { timeOut: 4000 },
            );
        }
    });

    // ZIP upload
    $(document).on('click.cwExpr', '.rpg-cs-expr-upload-zip', function () {
        if (!inWorkshop(this)) return;
        const $tab = $(this).closest('.rpg-cs-tab-content');
        const charName = draft?.name || '';
        if (!charName) return;
        const $input = $('<input type="file" accept=".zip" style="display:none">');
        $input.on('change', async function () {
            const file = this.files && this.files[0];
            if (!file) { $input.remove(); return; }
            const fd = new FormData();
            fd.append('name', charName);
            fd.append('avatar', file);
            try {
                const resp = await fetch('/api/sprites/upload-zip', {
                    method: 'POST',
                    headers: getRequestHeaders({ omitContentType: true }),
                    body: fd,
                });
                if (resp.ok) {
                    _cwInvalidateSpriteCache(charName);
                    renderExpressionsTab($tab, charName);
                    if (window.toastr) window.toastr.success(`Sprite pack uploaded for ${charName}`, '', { timeOut: 2000 });
                } else {
                    if (window.toastr) window.toastr.error('ZIP upload failed.', 'Error');
                }
            } catch (err) {
                console.error('[Dooms Tracker] Workshop expressions: zip upload failed', err);
                if (window.toastr) window.toastr.error('ZIP upload failed.', 'Error');
            }
            $input.remove();
        });
        $('body').append($input);
        $input.trigger('click');
    });

    // Open folder
    $(document).on('click.cwExpr', '.rpg-cs-expr-open-folder', async function () {
        if (!inWorkshop(this)) return;
        const $tab = $(this).closest('.rpg-cs-tab-content');
        const charName = draft?.name || '';
        if (!charName) return;
        try {
            const resp = await fetch('/api/sprites/open-folder', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({ name: charName }),
            });
            if (!resp.ok && resp.status === 404) {
                if (window.toastr) window.toastr.info(
                    `Expression sprites go in: data/default-user/characters/${charName}/`,
                    'Open Folder Not Available',
                    { timeOut: 6000 },
                );
            }
        } catch (err) {
            console.error('[Dooms Tracker] Workshop expressions: open folder failed', err);
            if (window.toastr) window.toastr.info(
                `Expression sprites go in: data/default-user/characters/${charName}/`,
                'Open Folder Not Available',
                { timeOut: 6000 },
            );
        }
    });
}
