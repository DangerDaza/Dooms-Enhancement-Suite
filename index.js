import { getContext, renderExtensionTemplateAsync, extension_settings as st_extension_settings } from '../../../extensions.js';
import { eventSource, event_types, substituteParams, chat, saveSettingsDebounced, chat_metadata, user_avatar, getThumbnailUrl, characters, this_chid, extension_prompt_types, extension_prompt_roles, setExtensionPrompt, reloadCurrentChat, Generate, getRequestHeaders, messageFormatting } from '../../../../script.js';
import { saveChatDebounced, installChatSaveGuard } from './src/core/chatSave.js';
import { selected_group, getGroupMembers } from '../../../group-chats.js';
import { power_user } from '../../../power-user.js';
import { callGenericPopup, POPUP_TYPE, POPUP_RESULT } from '../../../popup.js';
// Core modules
import { extensionName, extensionFolderPath, getExtensionVersion, checkCodeVersion, staleScriptsAdvice } from './src/core/config.js';
import { i18n } from './src/core/i18n.js';
import {
    extensionSettings,
    lastGeneratedData,
    committedTrackerData,
    lastActionWasSwipe,
    isGenerating,
    FALLBACK_AVATAR_DATA_URI,
    setExtensionSettings,
    setLastGeneratedData,
    updateLastGeneratedData,
    setCommittedTrackerData,
    updateCommittedTrackerData,
    setLastActionWasSwipe,
    setIsGenerating,
    clearSessionAvatarPrompts,
    applyNewPlayerProfile
} from './src/core/state.js';
import { loadSettings, saveSettings, saveChatData, loadChatData, updateMessageSwipeData, setDoomKnivesEnabled } from './src/core/persistence.js';
import { SlashCommandParser } from '../../../slash-commands/SlashCommandParser.js';
import { SlashCommand } from '../../../slash-commands/SlashCommand.js';
import { topBarHidden, canHideFlyoutItem, repairFabSettings, rescuedFabSettings, knockMode, fabBoxHidden, SETTINGS_ITEM } from './src/utils/fabGuard.js';
import { mountFabMenu, mountKnock } from './src/systems/ui/fabMenu.js';
import { isTouchDevice, TOUCH_DEVICE } from './src/utils/device.js';
import { registerAllEvents } from './src/core/events.js';
import { setChatLoaders, chatLoaded, guardChatState } from './src/core/chatGuard.js';
import { registerSettingsUIInitializer, ensureSettingsUI } from './src/core/lazyUI.js';
import { ensureCss, removeCss } from './src/core/cssLoader.js';
import { onIdle } from './src/core/scheduler.js';
// Generation & Parsing modules
import {
    generateTrackerExample,
    generateTrackerInstructions,
    generateContextualSummary,
    generateRPGPromptText,
    generateSeparateUpdatePrompt
} from './src/systems/generation/promptBuilder.js';
import { parseResponse, parseQuests } from './src/systems/generation/parser.js';
import { buildRelationshipSpec } from './src/systems/generation/jsonPromptHelpers.js';
import { openEmojiPicker, closeEmojiPicker } from './src/systems/ui/emojiPicker.js';
import { updateRPGData, testExternalAPIConnection, getAvailableConnectionProfiles } from './src/systems/generation/apiClient.js';
import { onGenerationStarted, refreshDiceInjection } from './src/systems/generation/injector.js';
// Rendering modules
import { getSafeThumbnailUrl } from './src/utils/avatars.js';
import { isSyntheticTrackerMessage } from './src/utils/messageGuards.js';
import {
    updateChatThoughts
} from './src/systems/rendering/thoughts.js';
import { notifyQuestsChanged } from './src/systems/rendering/quests.js';
// UI Systems modules
import {
    applyTheme,
    applyCustomTheme,
    toggleCustomColors,
    toggleAnimations,
    updateSettingsPopupTheme,
    applyUiSetup
} from './src/systems/ui/theme.js';
import {
    SettingsModal,
    setupSettingsPopup,
    getSettingsModal
} from './src/systems/ui/modals.js';
import {
    initPromptsEditor
} from './src/systems/ui/promptsEditor.js';
import {
    initPortraitBar,
    updatePortraitBar,
    repositionPortraitBar,
    clearPortraitCache,
    applyPortraitBarSettings,
    applySideModeStyling,
    setShelfPage,
    resolveActiveUserName,
} from './src/systems/ui/portraitBar.js';
import {
    initWeatherEffects,
    updateWeatherEffect,
    toggleDynamicWeather,
    cleanupWeatherEffects
} from './src/systems/ui/weatherEffects.js';
import {
    applyChatBubbles,
    applyAllChatBubbles,
    revertAllChatBubbles,
    revertLastMessageBubbles,
    onChatBubbleModeChanged,
    applyChatBubbleSettings,
    initBubbleTtsHandlers,
    clearBubbleState,
    injectReasoningTtsButtons
} from './src/systems/rendering/chatBubbles.js';
import {
    initGlintWords,
    refreshGlintWords,
    onGlintMessageRendered,
    onGlintUserMessageRendered,
    onGlintGenerationStarted,
    onGlintGenerationEnded,
    onGlintChatChanged,
} from './src/systems/rendering/glintWords.js';
// infoPanel.js removed — banner/hud/ticker are now layout modes in sceneHeaders.js
// Lorebook Manager modules
// Feature modules
import { ensureHtmlCleaningRegex, detectConflictingRegexScripts, ensureTrackerCleaningRegex } from './src/systems/features/htmlCleaning.js';
import { ensureJsonCleaningRegex } from './src/systems/features/jsonCleaning.js';
import { DEFAULT_HTML_PROMPT } from './src/systems/generation/promptBuilder.js';
// Scene headers (inline chat rendering)
import { updateChatSceneHeaders, applySceneTrackerSettings, resetSceneHeaderCache } from './src/systems/rendering/sceneHeaders.js';
// Integration modules
import {
    commitTrackerData,
    onMessageSent,
    onMessageReceived,
    onCharacterChanged,
    onMessageSwiped,
    onMessageDeleted,
    updatePersonaAvatar,
    clearExtensionPrompts,
    onGenerationEnded,
    initHistoryInjection,
    initDoomCounterListener
} from './src/systems/integration/sillytavern.js';
import {
    initExpressionSync,
    syncExpressionFromLatestMessage,
    onExpressionSyncSettingChanged,
    onHideDefaultExpressionDisplaySettingChanged,
    clearExpressionSyncCache,
    onExpressionSyncChatChanged,
    classifyActiveUserExpression,
} from './src/systems/integration/expressionSync.js';
// Doom Counter
import { triggerDoomCounter, updateDoomCounterUI, resetCounters, isTrapTwistPending, clearTrapTwistFlag } from './src/systems/generation/doomCounter.js';
// System Log & Notification Log
import { initSystemLog, openSystemLog } from './src/systems/ui/systemLog.js';
import { initNotificationLog } from './src/systems/ui/notificationLog.js';
// Character Sheet
import { messageHasFullSheet, injectFullSheetButtons, injectFullSheetButtonForMessage, clearStatsCache } from './src/systems/ui/fullsheetButtons.js';
import { initTrackerJsonInline, syncTrackerJsonForMessage, updateTrackerJsonDropdowns } from './src/systems/rendering/trackerJsonInline.js';
// Dice (Project Short Fuse, Phase 2): the roll on a message, its card, the pending check
import { initDiceRolls, onDiceMessageSent, onDiceChatChanged, onDiceReplyRendered, onDiceToolCallsPerformed, registerDiceTool, syncRollCardForMessage, updateRollCards, refreshDiceEntryPoints, notifyDiceChanged } from './src/systems/features/diceRolls.js';
import { syncVitalCardForMessage, updateVitalCards } from './src/systems/features/vitalLimits.js';
// Inventory (Project Short Fuse, Phase 5): the per-chat store, the end-of-reply tag and the tool
import { onBondsChatMoved, onBondsMessageReceived, notifyBondsChanged } from './src/systems/features/bonds.js';
import { bondsConfig, defaultBondsConfig, FEELINGS as BOND_FEELINGS } from './src/utils/bonds.js';
import { initInventory, onInventoryChatChanged, onInventoryReplyRendered, onInventoryMessageDeleted, onInventoryToolCallsPerformed, registerInventoryTool, notifyInventoryChanged } from './src/systems/features/inventory.js';
import { defaultInventoryConfig, inventoryConfig, MIN_SLOTS as INV_MIN_SLOTS, MAX_SLOTS as INV_MAX_SLOTS } from './src/utils/inventory.js';
// Cut to a quest (Phase 5b): the player's next message ends an armed cut
import { onQuestCutMessageSent } from './src/systems/features/questCut.js';
// Live World (docs/live-world-spec.md): per-chat clocks and last-seen places, the advancer, the narrator's line
import { initLiveWorld, onWorldChatChanged, onWorldMessageReceived, onWorldMessageSent, onWorldMessageDeleted, onWorldGenerationStarted, onWorldGenerationEnded, advanceNow, describeAdvanceResult, reseedWorld, loadPack, listPackIds, getWorldState, getActivePack, getPackError, getMissingWorld, isLiveWorldOn, WORLD_CHANGED_EVENT } from './src/systems/features/liveWorld.js';
import { defaultLiveWorldConfig, liveWorldConfig } from './src/utils/liveWorld.js';
import { initCanon, onCanonChatChanged, onCanonMessageReceived, onCanonMessageDeleted, onCanonMessageSwiped, onCanonGenerationStarted, updateCanon, clearCanon, exportCanonToLorebook, canonBookName, getCanon, isCanonOn, CANON_CHANGED_EVENT } from './src/systems/features/canon.js';
import { sceneMenu, continueFresh, reopenCurrentScene, openSceneChat, initHub, onHubChatChanged, onHubPlayerChanged, onHubChatDeleted, onHubChatRenamed, onHubMessageReceived, onHubMessageDeleted, onHubGenerationStarted, hubWorldIds, cardOf, bindCard, unbindCard, makeNarratorCard, worldEntry, worldOfCard } from './src/systems/features/hub.js';
import { hubConfig, hubStatusLine } from './src/utils/hub.js';
import { onDialogueGenerationStarted, clearDialogueSlot } from './src/systems/features/exampleDialogue.js';
import { dialogueConfig } from './src/utils/exampleDialogue.js';
import { canonConfig, defaultCanonConfig, describeCanonResult, CANON_KINDS, KIND_LABELS } from './src/utils/canon.js';
import { initScenePictures, onSceneGenerationStarted, onSceneChatChanged, onSceneMessageSent, onSceneGenerationEnded, getSceneState, getSceneStatus, setSceneLoras, setSceneIdentity, illustrateNow, SCENE_CHANGED_EVENT } from './src/systems/features/scenePictures.js';
import { defaultScenePicturesConfig, scenePicturesConfig, formatLoraList, parseLoraList, progressLabel as sceneProgressLabel } from './src/utils/scenePictures.js';
import { imageGenConfig, defaultImageGenConfig, IMAGE_SOURCES, PORTRAIT_MODES, SIZE_PRESETS as IMAGE_SIZES } from './src/utils/imageGen.js';
import { testSource, listWorkflows, saveWorkflow, sourceStatus } from './src/systems/features/imageGen.js';
import { initSceneProgress } from './src/systems/ui/sceneProgress.js';
import { initMobileCompose, closeMobileCompose } from './src/systems/ui/mobileCompose.js';
import { waitForAliasDecisions } from './src/systems/features/characterAliases.js';
import {
    isVoicesEnabled,
    syncVoicesState,
    onMessageDecorated,
    onGenerationStartedVoices,
    onGenerationStoppedVoices,
    onMessageReceivedVoices,
    onUserMessageRenderedVoices,
    onMessageSentVoices,
    onMessageChangedVoices,
    onChatChangedVoices,
} from './src/systems/voices/voiceBoot.js';
import { initMobileQuickJump, refreshMobileQuickJump } from './src/systems/ui/mobileQuickJump.js';
import { startDoomScroll, chooseBubbleStyle, bubbleChoice, doomScrollOn, doomScrollUp, showDoomScroll, showSillyTavernChat, wireMobileSettings } from './src/systems/doomScroll/boot.js';
import { escapeHtml } from './src/utils/html.js';
// Vitals (Project Short Fuse): the Settings → Stats page edits the sheet
import { vitalsConfig, defaultVitalsConfig, migrateVitalsConfig, normalizeVitalDef, vitalSlug, clampVital, isHexColor, VITAL_PRESETS, EXTRA_VITAL_COLORS, MAX_VITALS, setPlayedNamesSource, parseVitalNames, normalizeRungs, evenRungs, MAX_VITAL_RUNGS, normalizeLimit } from './src/utils/vitals.js';
import { attributesConfig, migrateAttributesConfig, normalizeAttributeDef, normalizeSkills, pruneProficiencies, clampProficiency, attributeDefs, attributeSlug, ATTRIBUTE_PRESETS, DIFFICULTIES, MAX_ATTRIBUTES } from './src/utils/d20.js';
// Context Inspector — see what DES is injecting into the prompt
import { initInspector } from './src/systems/generation/inspector.js';
import { initPersonaSync } from './src/systems/integration/personaSync.js';
// ============ DEBUG: Module loaded successfully ============
console.log('[Dooms Tracker] ✅ All imports resolved successfully. Module body executing.');
/**
 * Renders a quick visibility toggle in the Scene Tracker menu for each custom
 * scene field, generated from trackerConfig.
 *
 * The built-in rows in that menu are hardcoded markup, which is why a field you
 * added in the Tracker Editor never showed up here — and why those built-ins
 * drifted out of sync with the editor once already. Generating these means the
 * two surfaces read the same source and a new field is togglable the moment
 * it exists. Safe to call repeatedly; it rebuilds the list.
 */
function renderSceneCustomFieldToggles() {
    const $host = $('#rpg-st-custom-fields');
    if (!$host.length) return;
    const fields = extensionSettings.trackerConfig?.infoBox?.customFields;
    if (!Array.isArray(fields) || !fields.length) {
        $host.empty();
        return;
    }
    const rows = fields
        .filter(f => f && f.name)
        .map(f => {
            const id = escapeHtml(String(f.id ?? f.name));
            const label = escapeHtml(`${f.icon || '✨'} ${f.name}`);
            return `
                <div class="rpg-setting-row">
                    <span class="rpg-setting-label">${label}</span>
                    <label class="rpg-toggle-switch">
                        <input type="checkbox" class="rpg-st-custom-field-toggle"
                               data-field-id="${id}" ${f.enabled ? 'checked' : ''} />
                        <span class="rpg-toggle-slider"></span>
                    </label>
                </div>`;
        })
        .join('');
    $host.html(rows);
}

/**
 * Relationship options for the Workshop settings section.
 *
 * These moved out of the Edit Trackers window's removed Present Characters
 * tab. Each row is a name the AI may choose from plus the emoji shown on the
 * portrait card. Generated from trackerConfig (rather than hardcoded markup)
 * so the list and the prompt cannot disagree about which relationships exist.
 *
 * Storage keeps BOTH the modern nested shape and the legacy flat keys in
 * step — relationshipFields is what buildCharactersJSONInstruction reads, and
 * older saves/presets still carry the flat maps.
 */
function getRelationshipConfig() {
    const pc = extensionSettings.trackerConfig?.presentCharacters;
    if (!pc) return null;
    if (!pc.relationships) pc.relationships = { enabled: true, relationshipEmojis: {} };
    if (!pc.relationships.relationshipEmojis) {
        pc.relationships.relationshipEmojis = pc.relationshipEmojis || {};
    }
    return pc;
}

/** Mirrors the emoji map out to the legacy keys the prompt/renderers read. */
function syncRelationshipConfig(pc) {
    const emojis = pc.relationships.relationshipEmojis;
    pc.relationshipEmojis = { ...emojis };
    pc.relationshipFields = Object.keys(emojis);
}

// ── Stats → Vitals (Project Short Fuse) ──
// The sheet is trackerConfig.presentCharacters.characterStats and this page
// is its only writer (the Tracker Editor tab that used to be is gone), so the
// rows here and the prompt can never disagree. Rows are generated from the
// sheet; every edit saves at once and repaints the shelf and the panel.
function getVitalsSheet() {
    const tc = extensionSettings.trackerConfig;
    if (!tc || !tc.presentCharacters) return null;
    if (!tc.presentCharacters.characterStats || typeof tc.presentCharacters.characterStats !== 'object') {
        tc.presentCharacters.characterStats = defaultVitalsConfig();
    } else {
        migrateVitalsConfig(tc);
    }
    return tc.presentCharacters.characterStats;
}
function findVitalEntry(cs, id) {
    return (cs.customStats || []).find(e => e && e.id === id) || null;
}
function uniqueVitalId(cs, base) {
    const taken = new Set((cs.customStats || []).map(e => e && e.id));
    let id = base || 'vital';
    let n = 1;
    while (taken.has(id)) { n++; id = `${base || 'vital'}_${n}`; }
    return id;
}
// The rows whose options are open (by vital id): which is the page's own
// business, so it is kept here and survives the re-render an edit causes.
const _openVitals = new Set();

const VITAL_WHO_LABELS = Object.freeze({
    all: 'Everyone',
    player: 'Your character only',
    others: 'Everyone but your character',
    named: 'Only these characters',
});

const VITAL_SHOW_LABELS = Object.freeze({
    bar: 'A bar',
    percent: 'A number (62%)',
    level: 'The level it is on',
});

/** What a row's options come to, in a few words, for the row while they are closed ('' when all are as they come). */
function vitalSummary(d) {
    const parts = [];
    if (d.who === 'player') parts.push('your character only');
    else if (d.who === 'others') parts.push('everyone but your character');
    else if (d.who === 'named') parts.push(d.names.length ? `only ${d.names.join(', ')}` : 'nobody yet (no names given)');
    if (d.show === 'percent') parts.push('shown as a number');
    else if (d.show === 'level') parts.push(d.rungs.length ? 'shown as its level' : 'shown as its level (no levels yet)');
    if (d.rungs.length) parts.push(`${d.rungs.length} ${d.rungs.length === 1 ? 'level' : 'levels'}: ${d.rungs.map(r => r.label).join(', ')}`);
    if (d.limit.when !== 'off') {
        parts.push(`at ${d.limit.at}% ${d.limit.when === 'fall' ? 'or under' : 'or over'}, ${d.limit.does === 'roll' ? `a d20 against ${d.limit.dc}` : 'the narrator is told'}`);
    }
    return parts.join(' · ');
}

const VITAL_LIMIT_WHEN_LABELS = Object.freeze({
    off: 'Nothing happens',
    rise: 'When it rises to',
    fall: 'When it falls to',
});

const VITAL_LIMIT_DOES_LABELS = Object.freeze({
    note: 'Tell the narrator',
    roll: 'Roll a d20',
});

/** The rows for a vital's mark (D233): when it is reached and what reaching it does. */
function vitalLimitHtml(d) {
    const l = d.limit;
    const options = (labels, current) => Object.entries(labels).map(([value, label]) =>
        `<option value="${escapeHtml(value)}"${current === value ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
    let html = `<div class="rpg-vital-detail">
            <span class="rpg-vital-detail-label">At a mark</span>
            <select class="rpg-vital-limit rpg-accordion-select" data-key="when" title="When the mark is reached">${options(VITAL_LIMIT_WHEN_LABELS, l.when)}</select>`;
    if (l.when === 'off') return `${html}
        </div>`;
    html += `
            <label class="rpg-vital-field" title="The mark, 0 to 100"><input type="number" class="rpg-vital-limit" data-key="at" min="0" max="100" value="${l.at}" /><span>%</span></label>
            <select class="rpg-vital-limit rpg-accordion-select" data-key="does" title="What reaching it does">${options(VITAL_LIMIT_DOES_LABELS, l.does)}</select>
        </div>`;
    if (l.does !== 'roll') {
        return `${html}
        <div class="rpg-vital-detail rpg-vital-detail-sub">
            <input type="text" class="rpg-vital-limit rpg-vital-limit-text" data-key="note" value="${escapeHtml(l.note)}" maxlength="300" placeholder="What the narrator is told when it gets there" title="Told to the narrator once, in the prompt of the next reply" />
        </div>`;
    }
    // The attribute whose modifier rides on the die, offered while attributes are on.
    const attrsOn = attributesConfig(extensionSettings).enabled;
    const attrs = attrsOn ? attributeDefs(extensionSettings) : [];
    const attrLabels = { '': 'A bare d20' };
    for (const a of attrs) attrLabels[a.id] = `${a.name} save`;
    if (l.attr && !attrLabels[l.attr]) attrLabels[l.attr] = `${l.attr} (not on the sheet: a bare d20)`;
    const attrSelect = attrs.length || l.attr
        ? `<select class="rpg-vital-limit rpg-accordion-select" data-key="attr" title="An attribute whose modifier, and save proficiency, ride on the die">${options(attrLabels, l.attr)}</select>` : '';
    const toField = (key, value) => `<label class="rpg-vital-field" title="The value the vital is left at afterwards. Empty leaves it where it is."><span>then set to</span><input type="number" class="rpg-vital-limit" data-key="${key}" min="0" max="100" value="${value === null ? '' : value}" placeholder="-" /><span>%</span></label>`;
    return `${html}
        <div class="rpg-vital-detail rpg-vital-detail-sub">
            <label class="rpg-vital-field" title="What the d20 (and the modifier, with an attribute) has to reach"><span>DC</span><input type="number" class="rpg-vital-limit" data-key="dc" min="1" max="40" value="${l.dc}" /></label>
            ${attrSelect}
        </div>
        <div class="rpg-vital-detail rpg-vital-detail-sub">
            <span class="rpg-vital-limit-side is-pass">Passed</span>
            <input type="text" class="rpg-vital-limit rpg-vital-limit-text" data-key="pass" value="${escapeHtml(l.pass)}" maxlength="300" placeholder="What the narrator is told on a pass" />
            ${toField('passTo', l.passTo)}
        </div>
        <div class="rpg-vital-detail rpg-vital-detail-sub">
            <span class="rpg-vital-limit-side is-fail">Failed</span>
            <input type="text" class="rpg-vital-limit rpg-vital-limit-text" data-key="fail" value="${escapeHtml(l.fail)}" maxlength="300" placeholder="What the narrator is told on a failure" />
            ${toField('failTo', l.failTo)}
        </div>`;
}

/** The options under a vital's row: who it is for (D231), how it is shown, what it measures and its levels (D232), its mark (D233). */
function vitalDetailsHtml(d) {
    const options = (labels, current) => Object.entries(labels).map(([value, label]) =>
        `<option value="${value}"${current === value ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
    const rungRows = d.rungs.map((r, i) => `<div class="rpg-vital-rung" data-rung="${i}">
                <label class="rpg-vital-field" title="The value this level starts at"><span>From</span><input type="number" class="rpg-vital-rung-at" min="0" max="100" value="${r.at}" /></label>
                <input type="text" class="rpg-vital-rung-label" value="${escapeHtml(r.label)}" maxlength="30" placeholder="Name" title="The level's name: what the card shows" />
                <input type="text" class="rpg-vital-rung-note" value="${escapeHtml(r.note)}" maxlength="200" placeholder="What it means (told to the AI)" title="What this level means, told to the AI" />
                <button type="button" class="rpg-ws-rel-remove rpg-vital-rung-remove" title="Remove this level"><i class="fa-solid fa-xmark"></i></button>
            </div>`).join('');
    const levelHint = d.show === 'level' && !d.rungs.length
        ? '<p class="rpg-vital-detail-hint">It has no levels yet, so the cards show the number until it does.</p>' : '';
    return `<div class="rpg-vital-details">
        <div class="rpg-vital-detail">
            <span class="rpg-vital-detail-label">For</span>
            <select class="rpg-vital-who rpg-accordion-select" title="Who carries this vital">${options(VITAL_WHO_LABELS, d.who)}</select>
            <input type="text" class="rpg-vital-names${d.who === 'named' ? '' : ' is-hidden'}" value="${escapeHtml(d.names.join(', '))}" maxlength="400" placeholder="Roxy, Eli Vega" title="Names, separated by commas. A name your character goes by counts as your character." />
        </div>
        <div class="rpg-vital-detail">
            <span class="rpg-vital-detail-label">Shown as</span>
            <select class="rpg-vital-show rpg-accordion-select" title="What the cards make of the value">${options(VITAL_SHOW_LABELS, d.show)}</select>
        </div>
        ${levelHint}
        <div class="rpg-vital-detail">
            <span class="rpg-vital-detail-label">Measures</span>
            <input type="text" class="rpg-vital-about" value="${escapeHtml(d.about)}" maxlength="240" placeholder="What it measures and what moves it (told to the AI)" title="One line told to the AI: what this vital measures, what raises it and what lowers it" />
        </div>
        <div class="rpg-vital-detail rpg-vital-detail-top">
            <span class="rpg-vital-detail-label">Levels</span>
            <div class="rpg-vital-rungs">
                ${rungRows}
                <div class="rpg-vital-rung-actions">
                    <button type="button" class="rpg-vital-rung-add rpg-accordion-action-btn"${d.rungs.length >= MAX_VITAL_RUNGS ? ' disabled' : ''}><i class="fa-solid fa-plus"></i> Add a level</button>
                    ${d.rungs.length > 1 ? '<button type="button" class="rpg-vital-rung-even rpg-accordion-action-btn" title="Start the levels at even steps from 0 to 100, in their order">Space evenly</button>' : ''}
                </div>
            </div>
        </div>
        ${vitalLimitHtml(d)}
        <p class="rpg-vital-detail-hint">A vital for named characters shows on their cards only, and the AI is asked for it only for them; a first name is enough. The value is 0 to 100 whatever it is shown as: a level is the name for a stretch of it, starting at <b>From</b>, and the AI is told the levels and what each means. A mark is reached when a reply carries the value to it: the narrator is told once, in the next reply, and a roll is made on the spot and is final.</p>
    </div>`;
}

function renderVitalsSettings() {
    const $list = $('#rpg-vitals-list');
    if (!$list.length) return;
    const cs = getVitalsSheet();
    if (!cs) {
        $list.html('<p class="rpg-note-text">Tracker settings are still loading.</p>');
        return;
    }
    const cfg = vitalsConfig(extensionSettings);
    $('#rpg-vitals-enabled').prop('checked', cfg.enabled);
    $('.rpg-vitals-sub').toggleClass('is-off', !cfg.enabled);
    $('#rpg-vitals-player').prop('checked', cfg.player.enabled);
    $('#rpg-vitals-show-cards').prop('checked', cfg.showOnCards);
    $('#rpg-vitals-max-bars').val(cfg.maxBars);
    $('#rpg-vitals-low-at').val(cfg.lowAt);
    $('#rpg-vitals-persist').prop('checked', cfg.persistInHistory);
    const list = Array.isArray(cs.customStats) ? cs.customStats : [];
    const rows = list.map((raw, i) => {
        const d = normalizeVitalDef(raw, i);
        const id = escapeHtml(d.id);
        const open = _openVitals.has(d.id);
        const summary = vitalSummary(d);
        return `<div class="rpg-vital-row${d.enabled ? '' : ' is-off'}${open ? ' is-open' : ''}" data-vital="${id}">
            <label class="rpg-toggle-switch rpg-vital-switch" title="On or off">
                <input type="checkbox" class="rpg-vital-enabled"${d.enabled ? ' checked' : ''} />
                <span class="rpg-toggle-slider"></span>
            </label>
            <input type="text" class="rpg-vital-icon" value="${escapeHtml(d.icon)}" maxlength="4" placeholder="🙂" title="Icon (click to pick)" />
            <input type="text" class="rpg-vital-name" value="${escapeHtml(d.name)}" maxlength="40" placeholder="Name" title="Name (what the AI sees)" />
            <input type="color" class="rpg-vital-color rpg-color-swatch" value="${escapeHtml(d.color)}" title="Bar colour" />
            <label class="rpg-vital-field" title="The value a character starts at"><span>Start</span><input type="number" class="rpg-vital-start" min="0" max="100" value="${d.start}" /></label>
            <label class="rpg-vital-field rpg-vital-ai-field" title="Let the AI move this vital. Off, it only changes when you edit it on a card."><input type="checkbox" class="rpg-vital-ai"${d.ai ? ' checked' : ''} /><span>AI</span></label>
            <span class="rpg-vital-order">
                <button type="button" class="rpg-vital-move" data-dir="-1" title="Move up"${i === 0 ? ' disabled' : ''}><i class="fa-solid fa-chevron-up"></i></button>
                <button type="button" class="rpg-vital-move" data-dir="1" title="Move down"${i === list.length - 1 ? ' disabled' : ''}><i class="fa-solid fa-chevron-down"></i></button>
            </span>
            <button type="button" class="rpg-vital-more${summary ? ' has-custom' : ''}" title="${open ? 'Close the options' : 'Options: who it is for, how it is shown, its levels, its mark'}" aria-expanded="${open ? 'true' : 'false'}"><i class="fa-solid fa-sliders"></i></button>
            <button type="button" class="rpg-ws-rel-remove rpg-vital-remove" title="Remove this vital"><i class="fa-solid fa-trash"></i></button>
            ${open ? vitalDetailsHtml(d) : (summary ? `<div class="rpg-vital-summary">${escapeHtml(summary.charAt(0).toUpperCase() + summary.slice(1))}</div>` : '')}
        </div>`;
    });
    $list.html(rows.join('') || '<p class="rpg-note-text">No vitals yet. Add one, or pick a preset below.</p>');
    const have = new Set(list.map(e => e && e.id));
    const chips = VITAL_PRESETS.filter(p => !have.has(p.id)).map(p =>
        `<button type="button" class="rpg-vital-chip" data-preset="${escapeHtml(p.id)}" title="Add ${escapeHtml(p.name)}">${escapeHtml(p.icon)} ${escapeHtml(p.name)}</button>`);
    $('#rpg-vitals-chips').html(chips.join(''));
    $('#rpg-vitals-add').prop('disabled', list.length >= MAX_VITALS);
}

// ── Stats → Attributes & checks (Project Short Fuse, Phase 2) ──
// extensionSettings.attributes is the rules block and this page is its only
// writer. Rows come from the list; every edit saves at once, and the d20
// button, the chip and the FAB item follow the master switch.
function getAttributesRules() {
    migrateAttributesConfig(extensionSettings);
    return extensionSettings.attributes;
}
function findAttrEntry(a, id) {
    return (a.list || []).find(e => e && e.id === id) || null;
}
function uniqueAttrId(a, base) {
    const taken = new Set((a.list || []).map(e => e && e.id));
    let id = base || 'attr';
    let n = 1;
    while (taken.has(id)) { n++; id = `${base || 'attr'}_${n}`; }
    return id;
}
/** The inventory rules block in settings, made to exist (Stats → Inventory writes straight to it). */
function getInventoryRules() {
    if (!extensionSettings.inventory || typeof extensionSettings.inventory !== 'object') extensionSettings.inventory = defaultInventoryConfig();
    const inv = extensionSettings.inventory;
    if (!inv.aiChanges || typeof inv.aiChanges !== 'object') inv.aiChanges = { ...defaultInventoryConfig().aiChanges };
    return inv;
}

/** Stats → Inventory: the switches and slot counts from settings, dependent rows dimmed under their master. */
function renderInventorySettings() {
    if (!$('#rpg-inv-enabled').length) return;
    const cfg = inventoryConfig(extensionSettings);
    $('#rpg-inv-enabled').prop('checked', cfg.enabled);
    $('.rpg-inv-sub').toggleClass('is-off', !cfg.enabled);
    $('#rpg-inv-pack-slots').val(cfg.packSlots);
    $('#rpg-inv-pouch-slots').val(cfg.pouchSlots);
    $('#rpg-inv-tell').prop('checked', cfg.tellTheAI);
    $('#rpg-inv-changes').prop('checked', cfg.aiChanges.enabled);
    $('#rpg-inv-changes-tag').prop('checked', cfg.aiChanges.endOfReply);
    $('#rpg-inv-changes-tool').prop('checked', cfg.aiChanges.tool);
    $('.rpg-inv-changes-sub').toggleClass('is-off', !cfg.aiChanges.enabled);
    $('#rpg-inv-notify').prop('checked', cfg.notify);
}

/** The relationships rules block in settings, made to exist (Stats → Relationships writes straight to it). */
function getBondsRules() {
    if (!extensionSettings.bonds || typeof extensionSettings.bonds !== 'object') extensionSettings.bonds = defaultBondsConfig();
    const b = extensionSettings.bonds;
    if (!b.feelings || typeof b.feelings !== 'object') b.feelings = { ...defaultBondsConfig().feelings };
    return b;
}

/** Stats → Relationships: the switches from settings, dependent rows dimmed under their master. */
function renderBondsSettings() {
    if (!$('#rpg-bonds-enabled').length) return;
    const cfg = bondsConfig(extensionSettings);
    $('#rpg-bonds-enabled').prop('checked', cfg.enabled);
    $('.rpg-bonds-sub').toggleClass('is-off', !cfg.enabled);
    $('#rpg-bonds-tell').prop('checked', cfg.tellTheAI);
    $('#rpg-bonds-changes').prop('checked', cfg.aiChanges);
    $('#rpg-bonds-chips').prop('checked', cfg.chips);
    $('#rpg-bonds-pace').val(String(cfg.step));
    $('#rpg-bonds-read').prop('checked', cfg.readBack);
    $('#rpg-bonds-read-every').val(cfg.readEvery);
    $('.rpg-bonds-read-sub').toggleClass('is-off', !cfg.readBack);
    $('#rpg-bonds-fade').val(cfg.fadeAfter);
    $('#rpg-bonds-feelings').html(BOND_FEELINGS.map(f => `<label class="rpg-bonds-feeling"><input type="checkbox" data-bond-feeling="${f.id}"${cfg.feelings[f.id] ? ' checked' : ''} /> ${f.label}</label>`).join(''));
}

/** The Image Generation rules block in settings, made to exist (docs/image-gen-plan.md). */
function getImageGenRules() {
    if (!extensionSettings.imageGen || typeof extensionSettings.imageGen !== 'object') extensionSettings.imageGen = defaultImageGenConfig();
    const g = extensionSettings.imageGen;
    if (!g.comfy || typeof g.comfy !== 'object') g.comfy = defaultImageGenConfig().comfy;
    if (!g.portraits || typeof g.portraits !== 'object') g.portraits = defaultImageGenConfig().portraits;
    if (!g.places || typeof g.places !== 'object') g.places = defaultImageGenConfig().places;
    return g;
}
/** The Scene pictures rules block in settings, made to exist. */
function getSceneRules() {
    if (!extensionSettings.scenePictures || typeof extensionSettings.scenePictures !== 'object') extensionSettings.scenePictures = defaultScenePicturesConfig();
    return extensionSettings.scenePictures;
}
/** Settings → Image Generation: the source, the ComfyUI connection, the portrait rule, then the Scene pictures group. */
function renderImageGenSettings() {
    if (!$('#rpg-img-source').length) return;
    const g = imageGenConfig(extensionSettings);
    if (!$('#rpg-img-source option').length) $('#rpg-img-source').html(IMAGE_SOURCES.map(o => `<option value="${o.id}" title="${escapeHtml(o.hint)}">${escapeHtml(o.label)}</option>`).join(''));
    $('#rpg-img-source').val(g.source);
    $('#rpg-img-url').val(g.comfy.url);
    renderSceneWorkflowPick(g.comfy.workflow);
    $('#rpg-img-steps').val(g.comfy.steps);
    $('#rpg-img-cfg').val(g.comfy.cfg);
    $('#rpg-img-sampler').val(g.comfy.sampler);
    $('#rpg-img-scheduler').val(g.comfy.scheduler);
    $('#rpg-img-model').val(g.comfy.model);
    $('#rpg-img-clip').val(g.comfy.clip);
    $('#rpg-img-vae').val(g.comfy.vae);
    $('#rpg-img-timeout').val(g.comfy.timeoutSec);
    if (!$('#rpg-img-portrait-mode option').length) $('#rpg-img-portrait-mode').html(PORTRAIT_MODES.map(m => `<option value="${m.id}">${escapeHtml(m.label)}</option>`).join(''));
    $('#rpg-img-portrait-mode').val(g.portraits.mode);
    if (!$('#rpg-img-portrait-size option').length) $('#rpg-img-portrait-size').html(IMAGE_SIZES.map(p => `<option value="${p.id}">${escapeHtml(p.label)}</option>`).join(''));
    $('#rpg-img-portrait-size').val(g.portraits.size);
    $('#rpg-img-portrait-preamble').val(g.portraits.preamble);
    $('#rpg-img-portrait-negative').val(g.portraits.negative);
    $('#rpg-img-portrait-notify').prop('checked', g.portraits.notify);
    if (!$('#rpg-img-portrait-loras').is(':focus')) $('#rpg-img-portrait-loras').val(formatLoraList(g.portraits.loras));
    $('#rpg-img-place-auto').prop('checked', g.places.auto);
    if (!$('#rpg-img-place-size option').length) $('#rpg-img-place-size').html(IMAGE_SIZES.map(p => `<option value="${p.id}">${escapeHtml(p.label)}</option>`).join(''));
    $('#rpg-img-place-size').val(g.places.size);
    $('#rpg-img-place-preamble').val(g.places.preamble);
    $('#rpg-img-place-negative').val(g.places.negative);
    renderImageStatus();
    renderScenePicturesSettings();
}
/** The source's status line and what the source choice dims or shows; follows every change. */
function renderImageStatus() {
    if (!$('#rpg-img-status').length) return;
    const g = imageGenConfig(extensionSettings);
    $('.rpg-img-comfy').toggleClass('is-off', g.source !== 'comfy');
    $('#rpg-img-st-note').toggle(g.source === 'sillytavern');
    $('.rpg-img-portraits').toggleClass('is-off', g.portraits.mode === 'off');
    try { $('#rpg-img-status').text(sourceStatus()); } catch (e) { $('#rpg-img-status').text(''); }
}
/** Settings → Image Generation → Scene pictures: the switch and fields, then this chat's part and the status. */
function renderScenePicturesSettings() {
    if (!$('#rpg-scene-enabled').length) return;
    const cfg = scenePicturesConfig(extensionSettings);
    $('#rpg-scene-enabled').prop('checked', cfg.enabled);
    $('.rpg-scene-sub').toggleClass('is-off', !cfg.enabled);
    $('#rpg-scene-every').val(cfg.every);
    $('#rpg-scene-window').val(cfg.window);
    $('#rpg-scene-notify').prop('checked', cfg.notify);
    if (!$('#rpg-scene-size option').length) $('#rpg-scene-size').html(IMAGE_SIZES.map(p => `<option value="${p.id}">${escapeHtml(p.label)}</option>`).join(''));
    $('#rpg-scene-size').val(cfg.size);
    $('#rpg-scene-narrator').val(cfg.narrator);
    $('#rpg-scene-preamble').val(cfg.preamble);
    $('#rpg-scene-negative').val(cfg.negative);
    $('#rpg-scene-guide').val(cfg.guide);
    renderSceneChatFields();
    renderSceneStatus();
}
/** The workflow select: the chosen name always an option, the store's names once fetched (Test or the refresh button). */
function renderSceneWorkflowPick(chosen, names = null) {
    const $sel = $('#rpg-img-workflow');
    if (!$sel.length) return;
    const list = Array.isArray(names) ? names : ($sel.data('names') || []);
    if (Array.isArray(names)) $sel.data('names', names);
    const all = [...new Set([...(chosen ? [chosen] : []), ...list])];
    $sel.html(['<option value="">(none chosen)</option>', ...all.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`)].join(''));
    $sel.val(chosen || '');
}
/** This chat's LoRAs and identity notes; not touched while one of them has the focus. */
function renderSceneChatFields() {
    if (!$('#rpg-scene-loras').length) return;
    const s = getSceneState();
    if (!$('#rpg-scene-loras').is(':focus')) $('#rpg-scene-loras').val(formatLoraList(s.loras));
    if (!$('#rpg-scene-identity').is(':focus')) $('#rpg-scene-identity').val(s.identity || '');
}
/** The status line alone: it follows every change without touching the fields the user may be editing. */
function renderSceneStatus() {
    if (!$('#rpg-scene-status').length) return;
    const st = getSceneStatus();
    let status;
    if (!extensionSettings.enabled) status = 'Doom\'s Enhancement Suite is off; scene pictures are made only while it is on.';
    else if (!st.enabled) status = 'Off. Nothing is read, written or sent.';
    else if (!st.chatBound) status = 'Open a chat first.';
    else {
        const left = Math.max(0, st.every - st.sinceLast);
        const when = st.running ? `A picture is being made now${(() => { const l = sceneProgressLabel({ ...st.progress, now: Date.now() }).text; return l ? ` (${l.replace(/^Scene picture: /, '')})` : ''; })()}.` : st.armed ? 'A picture is due; it is made once the reply is done.' : `${left} of your turn${left === 1 ? '' : 's'} to the next picture${st.retryNext ? ' (the last run failed; the next turn tries again)' : ''}.`;
        const last = st.last ? (st.last.ok ? ` Last picture ${new Date(st.last.at).toLocaleTimeString()}.` : ` The last run failed: ${st.last.error}.`) : '';
        status = `This chat: ${when}${last}`;
    }
    $('#rpg-scene-status').text(status);
}
/** The Live World rules block in settings, made to exist. */
function getWorldRules() {
    if (!extensionSettings.liveWorld || typeof extensionSettings.liveWorld !== 'object') extensionSettings.liveWorld = defaultLiveWorldConfig();
    if (!extensionSettings.liveWorld.customPacks || typeof extensionSettings.liveWorld.customPacks !== 'object') extensionSettings.liveWorld.customPacks = {};
    return extensionSettings.liveWorld;
}

/** Settings → Live World: the switches, the pack list and this chat's status. */
function renderLiveWorldSettings() {
    if (!$('#rpg-world-enabled').length) return;
    const cfg = liveWorldConfig(extensionSettings);
    $('#rpg-world-enabled').prop('checked', cfg.enabled);
    $('.rpg-world-sub').toggleClass('is-off', !cfg.enabled);
    $('#rpg-world-every').val(cfg.every);
    $('#rpg-world-step').val(cfg.maxStep);
    $('#rpg-world-recent').val(cfg.recentMessages);
    $('#rpg-world-spoiler').prop('checked', cfg.spoilerFree);
    $('#rpg-world-inject').prop('checked', cfg.inject);
    $('.rpg-world-inject-sub').toggleClass('is-off', !cfg.inject);
    $('#rpg-world-depth').val(cfg.depth);
    $('#rpg-world-role').val(cfg.role);
    $('#rpg-world-debug').prop('checked', cfg.debug);
    renderLiveWorldStatus();
    try { renderHubSettings(); } catch (e) { console.warn('[Dooms Tracker] Hub settings failed to render', e); }
}

/** The status line alone: it follows every world change without touching the fields the user may be editing. */
function renderLiveWorldStatus() {
    if (!$('#rpg-world-status').length) return;
    const cfg = liveWorldConfig(extensionSettings);
    const s = getWorldState();
    const pack = getActivePack();
    let status;
    if (!extensionSettings.enabled) status = 'Doom\'s Enhancement Suite is off; Live World runs only while it is on.';
    else if (!cfg.enabled) status = 'Off. Nothing is read, written or sent.';
    else if (getPackError()) status = `This chat has no world: ${getPackError()}`;
    else if (!s || !pack) status = 'This chat has no world yet (open a chat, or re-seed).';
    else {
        const known = Object.values(s.known).filter(t => t === 'known').length;
        const last = s.last && s.last.ok ? `last advanced ${s.last.gameDate ? `on ${s.last.gameDate}` : 'once'}${s.last.elapsed ? ` (${s.last.elapsed} passed)` : ''}` : 'not advanced yet';
        const next = Math.max(0, cfg.every - s.sinceLast);
        const err = s.lastError;
        const errText = !err ? '' : err.kind === 'error' ? ` The last advance failed: ${err.error || 'the request did not complete'}; it runs again on the next reply.` : ` Last attempt discarded: ${cfg.spoilerFree ? 'the reply broke a rule (the System Log has the detail)' : err.error}`;
        status = `This chat: ${pack.name}, ${pack.clocks.length} clock${pack.clocks.length === 1 ? '' : 's'}, ${known} known character${known === 1 ? '' : 's'}; ${last}; next run in ${s.retryNext ? 'the next reply (retry)' : `${next} repl${next === 1 ? 'y' : 'ies'}`}.${errText}`;
    }
    const missing = getMissingWorld();
    if (missing && s && pack) status = `The world "${missing}" is not here (removed, or not imported yet): this chat goes on in the blank world, its clocks kept for the world's return. ${status}`;
    $('#rpg-world-status').text(status);
}

/** Settings → Live World → The Hub: the world, its narrator card, the status, the switch (docs/hub-plan.md D127). */
function renderHubSettings() {
    if (!$('#rpg-hub-world').length) return;
    const ids = hubWorldIds();
    const $world = $('#rpg-hub-world');
    const chosen = String($world.attr('data-world') || $world.val() || '');
    const worldId = ids.includes(chosen) ? chosen : (ids[0] || '');
    $world.html(ids.length ? ids.map(id => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`).join('') : '<option value="">No world of your own yet (the World Builder makes one)</option>').val(worldId).attr('data-world', worldId);
    ids.forEach(id => loadPack(id).then(r => { if (r.ok) $(`#rpg-hub-world option[value="${id.replace(/"/g, '\\"')}"]`).text(r.pack.name); }).catch(() => {}));
    const $card = $('#rpg-hub-card');
    let chars = [];
    try { chars = (getContext().characters || []).map((c, i) => ({ i, name: String(c && c.name || ''), avatar: String(c && c.avatar || '') })).filter(c => c.avatar); } catch (e) { chars = []; }
    const bound = worldId ? (cardOf(worldId) || null) : null;
    $card.html([`<option value="">${worldId ? '— no narrator card —' : '—'}</option>`, ...chars.map(c => { const other = worldOfCard(c.avatar); const taken = other && other !== worldId; return `<option value="${escapeHtml(c.avatar)}"${taken ? ' disabled' : ''}>${escapeHtml(c.name)}${taken ? ` (narrates ${escapeHtml(other)})` : ''}</option>`; })].join('')).val(bound ? bound.avatar : '');
    $('#rpg-hub-make, #rpg-hub-open, #rpg-hub-start').prop('disabled', !worldId);
    $('#rpg-hub-start').prop('disabled', !worldId || !bound);
    $('#rpg-hub-style-law').prop('checked', hubConfig(extensionSettings).styleLaw);
    $('#rpg-hub-nudge').val(hubConfig(extensionSettings).nudgeAt);
    $('#rpg-hub-strip').prop('checked', hubConfig(extensionSettings).strip);
    $('#rpg-hub-scene-cards').prop('checked', hubConfig(extensionSettings).sceneCards);
    renderHubStatus();
}

function renderHubStatus() {
    if (!$('#rpg-hub-status').length) return;
    const worldId = String($('#rpg-hub-world').val() || '');
    if (!worldId) { $('#rpg-hub-status').text('Build a world of your own in the World Builder, then pick its narrator card here.'); return; }
    const card = cardOf(worldId);
    const name = String($('#rpg-hub-world option:selected').text() || worldId);
    $('#rpg-hub-status').text(hubStatusLine({ worldName: name, entry: worldEntry(worldId), cardName: card ? card.name : '', sceneCards: hubConfig(extensionSettings).sceneCards }));
}

/** The Canon rules block in settings, made to exist. */
function getCanonRules() {
    if (!extensionSettings.canon || typeof extensionSettings.canon !== 'object') extensionSettings.canon = defaultCanonConfig();
    return extensionSettings.canon;
}

/** Settings → Canon: the switch, the cadence, the block, this chat's status. */
function renderCanonSettings() {
    if (!$('#rpg-canon-enabled').length) return;
    const cfg = canonConfig(extensionSettings);
    $('#rpg-canon-enabled').prop('checked', cfg.enabled);
    $('.rpg-canon-sub').toggleClass('is-off', !cfg.enabled);
    $('#rpg-canon-every').val(cfg.every);
    $('#rpg-canon-recent').val(cfg.recentMessages);
    $('#rpg-canon-inject').prop('checked', cfg.inject);
    $('.rpg-canon-inject-sub').toggleClass('is-off', !cfg.enabled || !cfg.inject);
    $('#rpg-canon-depth').val(cfg.depth);
    $('#rpg-canon-role').val(cfg.role);
    $('#rpg-canon-max').val(cfg.maxChars);
    $('#rpg-canon-debug').prop('checked', cfg.debug);
    renderCanonStatus();
}

/** The status line alone: it follows every ledger change without touching the fields the user may be editing. */
function renderCanonStatus() {
    if (!$('#rpg-canon-status').length) return;
    const cfg = canonConfig(extensionSettings);
    const s = getCanon();
    let status;
    if (!extensionSettings.enabled) status = 'Doom\'s Enhancement Suite is off; Canon runs only while it is on.';
    else if (!cfg.enabled) status = 'Off. Nothing is read, written or sent.';
    else if (!s) status = 'This chat has no ledger yet (open a chat).';
    else {
        const counts = CANON_KINDS.map(k => ({ k, n: s.entries.filter(e => e.kind === k).length })).filter(x => x.n).map(x => `${x.n} ${KIND_LABELS[x.k].toLowerCase()}`);
        const pinned = s.entries.filter(e => e.pinned).length;
        const last = s.last && s.last.ok ? `last run ${s.last.gameDate ? `on ${s.last.gameDate}` : 'once'} (${s.last.added} added or changed, ${s.last.dropped} dropped)` : 'not run yet';
        const next = Math.max(0, cfg.every - s.sinceLast);
        const err = s.lastError ? (s.lastError.kind === 'error' ? ` The last run failed: ${s.lastError.error || 'the request did not complete'}; it runs again on the next reply.` : ` Last attempt discarded: ${s.lastError.error}; it runs again on the next reply.`) : '';
        status = `This chat: ${s.entries.length} line${s.entries.length === 1 ? '' : 's'}${counts.length ? ` (${counts.join(', ')})` : ''}${pinned ? `, ${pinned} pinned` : ''}; ${last}; next run in ${s.retryNext ? 'the next reply (retry)' : `${next} repl${next === 1 ? 'y' : 'ies'}`}.${err}`;
    }
    $('#rpg-canon-status').text(status);
}

function renderAttributesSettings() {
    const $list = $('#rpg-attr-list');
    if (!$list.length) return;
    const a = getAttributesRules();
    const cfg = attributesConfig(extensionSettings);
    $('#rpg-attr-enabled').prop('checked', cfg.enabled);
    $('.rpg-attr-sub').toggleClass('is-off', !cfg.enabled);
    $('#rpg-attr-send').val(cfg.sendToAI);
    $('#rpg-attr-ai-rates').prop('checked', cfg.aiRatesDifficulty);
    $('#rpg-attr-context').val(cfg.contextMessages);
    $('#rpg-attr-override').prop('checked', cfg.allowOverride);
    $('#rpg-attr-criticals').prop('checked', cfg.criticals);
    $('#rpg-attr-prof').val(cfg.proficiencyBonus);
    $('#rpg-attr-notify').prop('checked', cfg.notify);
    $('#rpg-attr-send-tier').prop('checked', cfg.sendTier);
    $('#rpg-attr-suggest-new').prop('checked', cfg.suggestNewSheets);
    $('#rpg-attr-calls').prop('checked', cfg.aiCalls.enabled);
    $('#rpg-attr-calls-tag').prop('checked', cfg.aiCalls.endOfReply);
    $('#rpg-attr-calls-tool').prop('checked', cfg.aiCalls.tool);
    $('#rpg-attr-calls-npcs').prop('checked', cfg.aiCalls.npcs);
    $('#rpg-attr-calls-freq').val(cfg.aiCalls.frequency);
    $('.rpg-attr-calls-sub').toggleClass('is-off', !cfg.aiCalls.enabled);
    $('#rpg-attr-default-diff')
        .html(DIFFICULTIES.map(d => `<option value="${d.id}">${escapeHtml(d.label)} (DC ${cfg.difficulty[d.id]})</option>`).join(''))
        .val(cfg.defaultDifficulty);
    $('#rpg-attr-dcs').html(DIFFICULTIES.map(d =>
        `<label class="rpg-attr-dc-field"><span>${escapeHtml(d.label)}</span><input type="number" class="rpg-attr-dc" data-diff="${d.id}" min="1" max="40" value="${cfg.difficulty[d.id]}" /></label>`).join(''));
    const list = Array.isArray(a.list) ? a.list : [];
    const rows = list.map((raw, i) => {
        const d = normalizeAttributeDef(raw);
        const id = escapeHtml(d.id);
        return `<div class="rpg-vital-row rpg-attr-row${d.enabled ? '' : ' is-off'}" data-attr="${id}">
            <label class="rpg-toggle-switch rpg-vital-switch" title="On or off">
                <input type="checkbox" class="rpg-attr-enabled"${d.enabled ? ' checked' : ''} />
                <span class="rpg-toggle-slider"></span>
            </label>
            <input type="text" class="rpg-attr-name" value="${escapeHtml(d.name)}" maxlength="32" placeholder="Name" title="Name (what the AI sees)" />
            <input type="text" class="rpg-attr-abbr" value="${escapeHtml(d.abbr)}" maxlength="5" placeholder="ABBR" title="Short form (the popover and the roll line)" />
            <input type="text" class="rpg-attr-skills" value="${escapeHtml((d.skills || []).join(', '))}" maxlength="400" placeholder="Skills, comma-separated" title="The skills offered under this attribute, comma-separated. Removing one drops its proficiencies." />
            <span class="rpg-vital-order">
                <button type="button" class="rpg-attr-move" data-dir="-1" title="Move up"${i === 0 ? ' disabled' : ''}><i class="fa-solid fa-chevron-up"></i></button>
                <button type="button" class="rpg-attr-move" data-dir="1" title="Move down"${i === list.length - 1 ? ' disabled' : ''}><i class="fa-solid fa-chevron-down"></i></button>
            </span>
            <button type="button" class="rpg-ws-rel-remove rpg-attr-remove" title="Remove this attribute (every character's score for it goes with it)"><i class="fa-solid fa-trash"></i></button>
        </div>`;
    });
    $list.html(rows.join('') || '<p class="rpg-note-text">No attributes yet. Add one, or pick a preset below.</p>');
    const have = new Set(list.map(e => e && e.id));
    const chips = ATTRIBUTE_PRESETS.filter(p => !have.has(p.id)).map(p =>
        `<button type="button" class="rpg-vital-chip rpg-attr-chip" data-preset="${escapeHtml(p.id)}" title="Add ${escapeHtml(p.name)}">${escapeHtml(p.abbr)} ${escapeHtml(p.name)}</button>`);
    $('#rpg-attr-chips').html(chips.join(''));
    $('#rpg-attr-add').prop('disabled', list.length >= MAX_ATTRIBUTES);
}

/** Settings → Workshop → Example dialogue (docs/long-shot-plan.md D212): the switch, the depth, whose voice the block takes. */
function renderWorkshopDialogueSettings() {
    if (!$('#rpg-ws-dialogue-enabled').length) return;
    const c = dialogueConfig(extensionSettings);
    $('#rpg-ws-dialogue-enabled').prop('checked', c.enabled);
    $('#rpg-ws-dialogue-depth').val(c.depth);
    $('#rpg-ws-dialogue-role').val(c.role);
    $('.rpg-ws-dialogue-sub').toggleClass('is-off', !c.enabled);
}

function renderWorkshopRelationships() {
    const $host = $('#rpg-ws-relationship-list');
    if (!$host.length) return;
    // The picker is body-appended and positioned against one of these rows,
    // so rebuilding the list would leave it anchored to a detached input.
    closeEmojiPicker();
    const pc = getRelationshipConfig();
    if (!pc) { $host.empty(); return; }
    const emojis = pc.relationships.relationshipEmojis || {};
    $('#rpg-ws-relationships-enabled').prop('checked', pc.relationships.enabled !== false);
    renderWorkshopDialogueSettings();
    const rows = Object.entries(emojis).map(([name, emoji]) => `
        <div class="rpg-ws-rel-row" data-relationship="${escapeHtml(name)}">
            <input type="text" class="rpg-ws-rel-name" value="${escapeHtml(name)}"
                   data-relationship="${escapeHtml(name)}" placeholder="Relationship" />
            <input type="text" class="rpg-ws-rel-emoji" value="${escapeHtml(emoji)}"
                   data-relationship="${escapeHtml(name)}" maxlength="4" placeholder="🙂" />
            <button type="button" class="rpg-ws-rel-remove" data-relationship="${escapeHtml(name)}"
                    title="Remove"><i class="fa-solid fa-trash"></i></button>
        </div>`).join('');
    $host.html(rows || '<p class="rpg-note-text">No relationships yet — add one below.</p>');
    $('#rpg-ws-relationship-prompt').val(pc.relationships.prompt || '');
    renderWorkshopRelationshipPreview();
}

/**
 * Shows the exact `relationship.status` spec the AI will receive.
 * Built by the emitter itself (buildRelationshipSpec) rather than
 * reassembled here, so the preview cannot drift from what's actually sent.
 */
function renderWorkshopRelationshipPreview() {
    const $out = $('#rpg-ws-relationship-preview');
    if (!$out.length) return;
    const pc = getRelationshipConfig();
    if (!pc || pc.relationships.enabled === false) {
        $out.text('nothing — relationship tracking is off');
        return;
    }
    $out.text(`"relationship": {"status": "${buildRelationshipSpec(pc)}"}`);
}

function updatePortraitEnhancementSettingsVisibility() {
    const enabled = extensionSettings.syncExpressionsToPresentCharacters === true;
    $('#rpg-expression-options').toggle(enabled);
    $('#rpg-expression-sprite-options').toggle(enabled);
    $('#rpg-expression-batch-row').toggle(enabled && (extensionSettings.expressionClassifierApi || 'local') === 'llm');
}
/**
 * Adds the extension settings to the Extensions tab.
 */
async function addExtensionSettings() {
    // Initialize log captures early so they catch all init messages
    try { initSystemLog(); } catch (e) { console.error('[Dooms Tracker] initSystemLog() FAILED:', e); }
    // Context Inspector — must register its GENERATION_STARTED handler before
    // any other DES generation listener so per-gen records bracket every
    // slot write that follows.
    try { initInspector(); } catch (e) { console.error('[Dooms Tracker] initInspector() FAILED:', e); }
    try { initDiceRolls(); } catch (e) { console.error('[Dooms Tracker] initDiceRolls() FAILED:', e); }
    try { initInventory(); } catch (e) { console.error('[Dooms Tracker] initInventory() FAILED:', e); }
    try { initLiveWorld(); } catch (e) { console.error('[Dooms Tracker] initLiveWorld() FAILED:', e); }
    try { initCanon(); } catch (e) { console.error('[Dooms Tracker] initCanon() FAILED:', e); }
    try { initHub(); } catch (e) { console.error('[Dooms Tracker] initHub() FAILED:', e); }
    try { initScenePictures(); } catch (e) { console.error('[Dooms Tracker] initScenePictures() FAILED:', e); }
    try { initSceneProgress(); } catch (e) { console.error('[Dooms Tracker] initSceneProgress() FAILED:', e); }
    try { registerDesCommands(); } catch (e) { console.error('[Dooms Tracker] registerDesCommands() FAILED:', e); }
    try { initNotificationLog(); } catch (e) { console.error('[Dooms Tracker] initNotificationLog() FAILED:', e); }
    try { initMobileQuickJump(); } catch (e) { console.error('[Dooms Tracker] initMobileQuickJump() FAILED:', e); }
    console.log('[Dooms Tracker] addExtensionSettings() called');
    // Load the HTML template for the settings
    const settingsHtml = await renderExtensionTemplateAsync(extensionName, 'settings');
    console.log('[Dooms Tracker] Settings HTML loaded, length =', settingsHtml?.length || 0);
    $('#extensions_settings2').append(settingsHtml);
    console.log('[Dooms Tracker] Settings HTML appended');
    // Set up the enable/disable toggle
    $('#rpg-extension-enabled').prop('checked', extensionSettings.enabled).on('change', async function () {
        const wasEnabled = extensionSettings.enabled;
        extensionSettings.enabled = $(this).prop('checked');
        saveSettings();
        try { applyHideStTopBar(); } catch (e) { /* not mounted yet */ }    // off: SillyTavern's top bar comes back (D58)
        if (!extensionSettings.enabled && wasEnabled) {
            // Disabling extension - remove UI elements
            clearExtensionPrompts();
            updateChatThoughts(); // Remove thought bubbles
            updateChatSceneHeaders(); // Remove scene headers (handles enabled check internally)
            clearExpressionSyncCache();
            onHideDefaultExpressionDisplaySettingChanged(extensionSettings.hideDefaultExpressionDisplay);
            refreshGlintWords(); // unwraps every glint while DES is off
            onWorldChatChanged().catch(() => {}); // Live World: the world and its line go with the switch
            try { onHubChatChanged(); } catch (e) { /* the hub forgets the chat in front */ }
        } else if (extensionSettings.enabled && !wasEnabled) {
            // Enabling extension - initialize UI
            await initUI();
            loadChatData(); // Load chat data for current chat
            updateChatThoughts(); // Create thought bubbles if data exists
            onHideDefaultExpressionDisplaySettingChanged(extensionSettings.hideDefaultExpressionDisplay);
            refreshGlintWords();
            if (extensionSettings.syncExpressionsToPresentCharacters) {
                initExpressionSync();
                syncExpressionFromLatestMessage();
            }
            onWorldChatChanged().catch(() => {}); // Live World: the chat's world comes back with the switch
            try { onHubChatChanged(); } catch (e) { /* the hub reads the chat in front */ }
        }
    });
    // Set up "Open Settings" button in the extension dropdown
    $('#dooms-open-settings-btn').on('click', function () {
        ensureSettingsUI().then(() => {
            const modal = getSettingsModal();
            if (modal) {
                modal.open();
            } else {
                $('#rpg-settings-popup').show();
            }
        }).catch(() => {});
    });
    // "Star on GitHub" button in the extension dropdown
    $('#dooms-whats-new-btn').on('click', function () {
        // Manual view — works on any device; the desktop-only rule applies
        // to the AUTOMATIC popup, not a deliberate request.
        import('./src/systems/ui/whatsNew.js')
            .then(({ showWhatsNew }) => showWhatsNew())
            .catch((e) => console.warn("[Dooms Tracker] What's New failed:", e));
    });
    $('#dooms-github-star-btn').on('click', function () {
        window.open('https://github.com/DangerDaza/Dooms-Enhancement-Suite', '_blank', 'noopener,noreferrer');
    });
    fetch('https://api.github.com/repos/DangerDaza/Dooms-Enhancement-Suite', { headers: { 'Accept': 'application/vnd.github+json' } })
        .then(res => res.ok ? res.json() : null)
        .then(data => {
            if (data && typeof data.stargazers_count === 'number') {
                $('#dooms-github-star-btn .dooms-github-star-count').text(data.stargazers_count.toLocaleString());
            }
        })
        .catch(() => { });
    // Populate version from manifest.json so the dropdown always reflects the current release
    getExtensionVersion().then(v => {
        if (v) $('#dooms-version-display').text(`v${v}`);
    });
}
/**
 * Populates the Connection Profile dropdown from the Connection Manager extension.
 */
function populateConnectionProfileDropdown() {
    const $select = $('#rpg-connection-profile');
    if (!$select.length) return;

    const currentValue = extensionSettings.connectionProfile || '';
    $select.empty();
    $select.append('<option value="">Use Current</option>');

    const profiles = getAvailableConnectionProfiles();
    for (const name of profiles) {
        $select.append($('<option>').val(name).text(name));
    }

    // Restore saved value; if saved profile no longer exists, reset
    if (currentValue && profiles.includes(currentValue)) {
        $select.val(currentValue);
    } else if (currentValue && !profiles.includes(currentValue)) {
        extensionSettings.connectionProfile = '';
        saveSettings();
        $select.val('');
    }
}
/**
 * Shows/hides UI elements based on the current generation mode.
 * Together: hides manual update button, auto-update toggle, external API settings
 * Separate: shows manual update + auto-update, hides external API settings
 * External: shows manual update + auto-update + external API settings
 */
function updateGenerationModeUI() {
    const mode = extensionSettings.generationMode || 'together';
    const hint = mode === 'together'
        ? 'Asks for the last reply\'s tracker data again, the way a skipped block is fetched.'
        : 'Runs the tracker request now.';
    $('#rpg-manual-update-hint').text(hint).show();
    if (mode === 'together') {
        // The block rides inside the reply; Refresh asks for it separately
        // when a reply skipped it, and the switch does the same by itself.
        $('#rpg-manual-update').show();
        $('#rpg-auto-update-container').hide();
        $('#rpg-recover-tracker-container').show();
        $('#rpg-external-api-settings').slideUp(200);
    } else if (mode === 'separate') {
        $('#rpg-manual-update').show();
        $('#rpg-auto-update-container').show();
        $('#rpg-recover-tracker-container').hide();
        $('#rpg-external-api-settings').slideUp(200);
    } else if (mode === 'external') {
        $('#rpg-manual-update').show();
        $('#rpg-auto-update-container').show();
        $('#rpg-recover-tracker-container').hide();
        $('#rpg-external-api-settings').slideDown(200);
    }
}
/** The user character being played (src/utils/activeUser.js, D226); null when none is. */
function resolveActiveUserCharacterName() {
    return resolveActiveUserName();
}

// The names the player goes by, for a vital meant for one character (D231):
// the user character being played and the persona's own name. Asked each
// time, so a change of chat, card or persona needs no telling.
setPlayedNamesSource(() => {
    let persona = '';
    try { persona = String(getContext().name1 || ''); } catch (e) { persona = ''; }
    return [resolveActiveUserName(), persona];
});

/**
 * If "Show User in PCP" is on AND the active user character has a color,
 * return that color (it overrides chatBubbleSettings.userDialogColor).
 * Returns null otherwise.
 */
function getOverridingUserDialogColor() {
    const s = extensionSettings;
    if (!s || !s.showUserInPCP) return null;
    const name = resolveActiveUserCharacterName();
    if (!name) return null;
    const entry = s.userCharacters && s.userCharacters[name];
    return (entry && entry.color) ? entry.color : null;
}

/**
 * Toggle the User Dialog color picker between editable and "controlled
 * by user character settings" modes. No-ops gracefully if the picker
 * isn't present (e.g. a build that hasn't shipped the picker yet).
 */
function updateUserDialogOverrideUI() {
    const $picker = $('#rpg-cb-user-color');
    if (!$picker.length) return;
    const $row = $picker.closest('.rpg-setting-row');
    const overrideColor = getOverridingUserDialogColor();
    if (overrideColor) {
        $picker.prop('disabled', true).val(overrideColor);
        let $note = $row.find('.rpg-cb-user-override-note');
        if (!$note.length) {
            $note = $('<span class="rpg-cb-user-override-note rpg-setting-hint" style="display:block; margin-top:4px; font-style: italic; color: var(--rpg-highlight, #e94560); opacity: 0.85;"><i class="fa-solid fa-link"></i> Controlled by user character settings</span>');
            $row.append($note);
        }
        $note.show();
    } else {
        $picker.prop('disabled', false);
        $row.find('.rpg-cb-user-override-note').hide();
    }
}

/**
 * Populates the Update-section branch dropdown by mirroring SillyTavern's
 * own "Switch branch" button flow:
 *   1. POST /api/extensions/version — read current branch + remoteUrl
 *   2. If the response includes a branches list, use it directly.
 *      Otherwise pull branches from GitHub via the response's remoteUrl.
 *   3. Cache for the lifetime of the page so reopening the settings doesn't
 *      re-hit the network. Falls back to ["main"] on total failure.
 */
let _branchListPromise = null;
function populateUpdateBranchDropdownOnce() {
    const $sel = $('#rpg-update-branch');
    if (!$sel.length) return;
    if ($sel.data('populated')) return;
    if (_branchListPromise) {
        _branchListPromise.then((info) => fillBranchDropdown(info)).catch(() => {});
        return;
    }
    _branchListPromise = (async () => {
        const isUserExt = (import.meta.url || '').includes('/data/');
        const bareName = extensionName.replace(/^third-party\//, '');
        let currentBranch = '';
        let remoteUrl = '';
        let branches = [];
        // 1. Ask SillyTavern for its view of this extension's git state.
        try {
            const resp = await fetch('/api/extensions/version', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({ extensionName: bareName, global: !isUserExt }),
            });
            if (resp.ok) {
                const data = await resp.json().catch(() => ({}));
                currentBranch = String(data?.currentBranchName || data?.currentBranch || '').trim();
                remoteUrl = String(data?.remoteUrl || data?.remote || '').trim();
                if (Array.isArray(data?.branches)) {
                    branches = data.branches.map(b => typeof b === 'string' ? b : String(b?.name || '')).filter(Boolean);
                }
            }
        } catch (e) { /* fall through to manifest+GitHub */ }
        // 2. If we don't have a branches list yet, fetch from GitHub. Pull
        //    the repo slug from remoteUrl (preferred, matches what ST sees)
        //    or from manifest.homePage as a fallback.
        if (!branches.length) {
            let repoSlug = '';
            const fromRemote = remoteUrl.match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?\/?$/);
            if (fromRemote) repoSlug = fromRemote[1];
            if (!repoSlug) {
                try {
                    const manifestResp = await fetch(`/${extensionFolderPath}/manifest.json`, { cache: 'no-cache' });
                    if (manifestResp.ok) {
                        const manifest = await manifestResp.json();
                        const m = String(manifest.homePage || '').match(/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/);
                        if (m) repoSlug = m[1];
                        if (!remoteUrl) remoteUrl = manifest.homePage || '';
                    }
                } catch (e) { /* keep fallback */ }
            }
            if (!repoSlug) repoSlug = 'DangerDaza/Dooms-Enhancement-Suite';
            try {
                const ghResp = await fetch(`https://api.github.com/repos/${repoSlug}/branches?per_page=100`, {
                    headers: { 'Accept': 'application/vnd.github+json' },
                });
                if (ghResp.ok) {
                    const data = await ghResp.json();
                    if (Array.isArray(data)) {
                        branches = data.map(b => String(b?.name || '')).filter(Boolean);
                    }
                }
            } catch (e) { /* fall through to ["main"] */ }
        }
        if (!branches.length) branches = ['main'];
        return { branches, currentBranch, remoteUrl };
    })();
    _branchListPromise
        .then((info) => fillBranchDropdown(info))
        .catch((err) => {
            console.warn('[Dooms Tracker] Failed to populate branch dropdown:', err);
            fillBranchDropdown({ branches: ['main'], currentBranch: '', remoteUrl: '' });
        });
}

function fillBranchDropdown({ branches, currentBranch, remoteUrl }) {
    const $sel = $('#rpg-update-branch');
    if (!$sel.length) return;
    // No whitelist — expose every branch the API returned. Sort: current
    // branch first (so users instantly see what they're on), then main /
    // master next as the canonical release lines, then every other branch
    // alphabetical.
    const ordered = [...branches].sort((a, b) => {
        if (currentBranch) {
            if (a === currentBranch) return -1;
            if (b === currentBranch) return 1;
        }
        const wa = a === 'main' ? 0 : a === 'master' ? 1 : 2;
        const wb = b === 'main' ? 0 : b === 'master' ? 1 : 2;
        return wa !== wb ? wa - wb : a.localeCompare(b);
    });
    const previous = String($sel.val() || '');
    $sel.empty();
    for (const name of ordered) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = (currentBranch && name === currentBranch) ? `${name} (current)` : name;
        $sel[0].appendChild(opt);
    }
    if (previous && ordered.includes(previous)) {
        $sel.val(previous);
    } else if (currentBranch && ordered.includes(currentBranch)) {
        $sel.val(currentBranch);
    } else {
        $sel.val(ordered[0] || '');
    }
    $sel.data('populated', true);
    $sel.data('currentBranch', currentBranch || '');
    $sel.data('remoteUrl', remoteUrl || '');
}

/**
 * Populates all Chat Bubbles & Info Panel settings controls from saved state.
 */
function loadChatBubbleSettingsUI() {
    const cbs = extensionSettings.chatBubbleSettings || {};
    // Refresh the User Dialog override indicator (paired with the
    // "Show User in PCP" toggle and the active user character's color).
    try { updateUserDialogOverrideUI(); } catch (e) {}

    // Mode selectors
    $('#rpg-cb-bubble-mode').val(bubbleChoice());
    $('#rpg-cb-badge').text(bubbleChoice() === 'off' ? 'off' : bubbleChoice() === 'doomscroll' ? 'Doom Scroll' : bubbleChoice());

    // Toggles
    $('#rpg-cb-show-avatars').prop('checked', cbs.showAvatars !== false);
    $('#rpg-cb-skip-styled-divs').prop('checked', cbs.skipStyledDivs !== false);
    $('#rpg-cb-show-author-names').prop('checked', cbs.showAuthorNames !== false);
    $('#rpg-cb-show-narrator-label').prop('checked', cbs.showNarratorLabel !== false);
    $('#rpg-cb-narrator-italic').prop('checked', cbs.narratorItalic !== false);
    $('#rpg-cb-hide-st-avatar').prop('checked', cbs.hideStAvatar === true);

    // Bubble colors
    $('#rpg-cb-narrator-color').val(cbs.narratorTextColor || '#999999');
    $('#rpg-cb-unknown-color').val(cbs.unknownSpeakerColor || '#aaaaaa');
    $('#rpg-cb-accent-color').val(cbs.accentColor || '#e94560');
    $('#rpg-cb-bg-tint').val(cbs.backgroundTint || '#1a1a2e');

    // Bubble sliders
    $('#rpg-cb-bg-opacity').val(cbs.backgroundOpacity ?? 5);
    $('#rpg-cb-bg-opacity-value').text((cbs.backgroundOpacity ?? 5) + '%');
    $('#rpg-cb-font-size').val(cbs.fontSize ?? 92);
    $('#rpg-cb-font-size-value').text((cbs.fontSize ?? 92) + '%');
    $('#rpg-cb-avatar-size').val(cbs.avatarSize ?? 40);
    $('#rpg-cb-avatar-size-value').text((cbs.avatarSize ?? 40) + 'px');
    $('#rpg-cb-border-radius').val(cbs.borderRadius ?? 6);
    $('#rpg-cb-border-radius-value').text((cbs.borderRadius ?? 6) + 'px');
    $('#rpg-cb-spacing').val(cbs.spacing ?? 12);
    $('#rpg-cb-spacing-value').text((cbs.spacing ?? 12) + 'px');
}

/**
 * Applies performance mode: a body class the particle engine checks, plus a
 * kill-stylesheet (styles/perf-mode.css) that strips DES animations, blur,
 * and transitions. The stylesheet only exists in the DOM while the mode is
 * on, so its selectors cost nothing when the mode is off.
 */
function applyPerformanceMode() {
    const on = !!extensionSettings.performanceMode;
    document.body.classList.toggle('dooms-perf-mode', on);
    if (on) ensureCss('perf-mode').catch(() => { });
    else removeCss('perf-mode');
    // Particle engines check the body class in _shouldRun() but only
    // re-evaluate on events — without this, turning perf mode OFF leaves
    // the weather canvas stopped (blank) until a tab switch or resize.
    try { window.dispatchEvent(new CustomEvent('dooms:perf-mode-changed')); } catch (e) { }
}

/**
 * Hides/shows SillyTavern's top bar based on the FAB setting. Module-scope
 * because it must apply at startup, before the settings binder has run.
 */
/** One-shot flag letting a failed Lore Library load fall through to ST's native World Info drawer. */
let _wiInterceptBypassOnce = false;

function applyHideStTopBar() {
    // Only while the Doom button stands in for the bar (D58): the extension off, or the button hidden, brings it back.
    const shouldHide = topBarHidden(extensionSettings);
    document.body.classList.toggle('dooms-hide-st-topbar', shouldHide);
    // Also hide TopInfoBar extension
    $('#extensionTopBar').toggle(!shouldHide);
}

let deviceKindWatched = false;
/** The button is looked at again when the device's main pointer changes (a tablet's keyboard and trackpad put on or taken off). */
function watchDeviceKind() {
    if (deviceKindWatched || !window.matchMedia) return;
    deviceKindWatched = true;
    try {
        const kind = window.matchMedia(TOUCH_DEVICE);
        const again = () => { try { applyFabVisibility(); if (window.__doomsFabKnock) window.__doomsFabKnock.sync(); } catch (e) { /* not mounted yet */ } };
        if (kind.addEventListener) kind.addEventListener('change', again); else if (kind.addListener) kind.addListener(again);
    } catch (e) { /* no media queries: the button simply shows */ }
}

/**
 * The Doom button itself follows Settings → Doom Button → Show the Doom button (D58).
 * Hidden means hidden whatever else styles the button: the class carries the
 * stylesheet rule, and an inline display: none !important outranks any rule a
 * stylesheet can hold (a Custom CSS line pinning the D in place with !important
 * at ID strength, a second, older copy of the extension loaded beside this one).
 * Every Doom button element on the page is covered, not only the first.
 */
function applyFabVisibility() {
    // Only a phone or tablet hides it. The settings are shared between devices, and on a computer there is no swipe
    // to reach the menu by, so there the button always shows (src/utils/device.js). On a phone its box stays on the
    // page where the knock opens its fly-out with no button (D201): the list hangs in the box.
    const hidden = fabBoxHidden(extensionSettings) && isTouchDevice();
    watchDeviceKind();
    document.querySelectorAll('#dooms-settings-fab, .dooms-settings-fab').forEach((fab) => {
        fab.classList.toggle('is-hidden', hidden);
        if (hidden) {
            fab.style.setProperty('display', 'none', 'important');
            fab.setAttribute('aria-hidden', 'true');
        } else {
            fab.style.removeProperty('display');
            fab.removeAttribute('aria-hidden');
        }
    });
}

/**
 * /des opens Doom's Settings from the chat box; /des reset brings back
 * SillyTavern's top bar, the Doom button and its fly-out (D58): the way
 * in that no setting can take away.
 */
function registerDesCommands() {
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'des',
        callback: async (args, value) => {
            const what = String(value || '').trim().toLowerCase();
            if (what === 'reset') {
                extensionSettings.enabled = true;
                extensionSettings.fab = rescuedFabSettings(extensionSettings);
                delete extensionSettings.fabPosition;
                saveSettings();
                try { applyHideStTopBar(); applyFabVisibility(); if (window.__doomsFabKnock) window.__doomsFabKnock.sync(); $('#rpg-fab-knock').val('off'); } catch (e) { /* not mounted yet */ }
                const fab = document.getElementById('dooms-settings-fab');
                if (fab) { fab.style.left = ''; fab.style.top = ''; fab.style.right = ''; fab.style.bottom = ''; }
                $('#rpg-extension-enabled').prop('checked', true);
                if (typeof window.__doomsFabPopulateToggles === 'function') window.__doomsFabPopulateToggles();
                return "Doom's Enhancement Suite: the top bar, the Doom button and its fly-out are back.";
            }
            try {
                await ensureSettingsUI();
                const modal = getSettingsModal();
                if (modal) modal.open(); else $('#rpg-settings-popup').show();
            } catch (e) {
                return `The settings could not open: ${e && e.message ? e.message : e}`;
            }
            return '';
        },
        helpString: "Opens Doom's Enhancement Suite settings. <code>/des reset</code> brings back SillyTavern's top bar, the Doom button and its fly-out when your way in has been hidden.",
        returns: 'nothing, or one line after reset',
    }));
}

/**
 * Loads template.html (the settings popup + every DES modal — none of it is
 * needed for normal chat rendering) and runs all template-dependent setup.
 * Invoked lazily through ensureSettingsUI() the first time a DES modal is
 * opened, instead of spending the ~165KB HTML parse and ~800 control
 * bindings/populations at startup.
 */
/**
 * Tracks how far loadSettingsTemplate got, so the lazyUI retry path (a
 * failed load clears its cached promise) never appends the template or
 * binds handlers a second time — that would duplicate every modal ID and
 * double-fire delegated handlers (e.g. accordion headers toggling twice
 * per click). Only the not-yet-completed stages re-run on retry.
 */
let _settingsTemplateAppended = false;
let _settingsUiBound = false;

async function loadSettingsTemplate() {
    console.log('[Dooms Tracker] Loading deferred settings UI...');
    if (!_settingsTemplateAppended) {
        // Modal styles split out of style.css — must be in place before the
        // template is appended so the popup never flashes unstyled. Fetch
        // CSS and template in parallel; await both before the append.
        const cssReady = ensureCss('modals');
        const templateHtml = await renderExtensionTemplateAsync(extensionName, 'template');
        await cssReady;
        console.log('[Dooms Tracker] Template loaded, length =', templateHtml?.length || 0);
        // Append panel to body - positioning handled by CSS
        $('body').append(templateHtml);
        _settingsTemplateAppended = true;
        console.log('[Dooms Tracker] Template appended to body');
    }
    // The modal-only modules (lorebook cluster, character sheet/workshop/
    // roster, tracker editor — ~9,000 lines) are dynamic imports so their
    // code never downloads or parses unless a DES modal is opened.
    const [lorebookMod, lorebookModalMod, characterSheetMod, workshopMod, rosterMod, trackerEditorMod] = await Promise.all([
        import('./src/systems/rendering/lorebook.js'),
        import('./src/systems/ui/lorebookModal.js'),
        import('./src/systems/ui/characterSheet.js'),
        import('./src/systems/ui/characterWorkshop.js'),
        import('./src/systems/ui/characterRoster.js'),
        import('./src/systems/ui/trackerEditor.js'),
    ]);
    // Lorebook Manager init
    try { lorebookMod.initLorebookEventDelegation(); } catch (e) { console.error('[Dooms Tracker] initLorebookEventDelegation() FAILED:', e); }
    try { lorebookModalMod.setupLorebookModal(); } catch (e) { console.error('[Dooms Tracker] setupLorebookModal() FAILED:', e); }
    // Re-apply translations to the entire body to catch all new elements from the template
    i18n.applyTranslations(document.body);
    if (!_settingsUiBound) {
        bindSettingsUI();
        _settingsUiBound = true;
    }
    try { characterSheetMod.initCharacterSheet(); console.log('[Dooms Tracker] initCharacterSheet() OK'); } catch (e) { console.error('[Dooms Tracker] initCharacterSheet() FAILED:', e); }
    try { workshopMod.initCharacterWorkshop(); console.log('[Dooms Tracker] initCharacterWorkshop() OK'); } catch (e) { console.error('[Dooms Tracker] initCharacterWorkshop() FAILED:', e); }
    try { rosterMod.initCharacterRoster(); console.log('[Dooms Tracker] initCharacterRoster() OK'); } catch (e) { console.error('[Dooms Tracker] initCharacterRoster() FAILED:', e); }
    try { setupSettingsPopup(); console.log('[Dooms Tracker] setupSettingsPopup() OK'); } catch (e) { console.error('[Dooms Tracker] setupSettingsPopup() FAILED:', e); }
    try { trackerEditorMod.initTrackerEditor(); console.log('[Dooms Tracker] initTrackerEditor() OK'); } catch (e) { console.error('[Dooms Tracker] initTrackerEditor() FAILED:', e); }
    try { initPromptsEditor(); console.log('[Dooms Tracker] initPromptsEditor() OK'); } catch (e) { console.error('[Dooms Tracker] initPromptsEditor() FAILED:', e); }
    try {
        const { initInspectorModal } = await import('./src/systems/ui/inspectorModal.js');
        initInspectorModal();
        console.log('[Dooms Tracker] initInspectorModal() OK');
    } catch (e) { console.error('[Dooms Tracker] initInspectorModal() FAILED:', e); }
    // The FAB was built at startup; now that the popup exists, fill its
    // per-button toggle list and stamp the current theme on the modal.
    if (typeof window.__doomsFabPopulateToggles === 'function') window.__doomsFabPopulateToggles();
    try { updateSettingsPopupTheme(getSettingsModal()); } catch (_) { }
    // Custom-colors section visibility depends on the current theme; the
    // eager call at startup ran before the popup existed.
    try { toggleCustomColors(); } catch (_) { }
    console.log('[Dooms Tracker] Deferred settings UI ready');
}

/**
 * Binds and populates every control in the settings popup. Extracted
 * verbatim from initUI(); runs once, after template.html is appended.
 */
function bindSettingsUI() {
    // ── Accordion toggle behavior ──
    // Use delegated handler so it doesn't block other delegated handlers (like prompts editor)
    $(document).on('click', '.rpg-accordion-header', function () {
        // In the rail layout the Settings window's headers are page titles.
        if ($(this).closest('#rpg-settings-popup.dooms-rail').length) return;
        const $section = $(this).closest('.rpg-accordion-section');
        $('.rpg-accordion-section').not($section).removeClass('rpg-accordion-open');
        $section.toggleClass('rpg-accordion-open');
    });
    // ── Generation settings ──
    $('#rpg-generation-mode').on('change', function () {
        extensionSettings.generationMode = String($(this).val());
        saveSettings();
        updateGenerationModeUI();
    });
    $('#rpg-toggle-auto-update').on('change', function () {
        extensionSettings.autoUpdate = $(this).prop('checked');
        saveSettings();
    });
    $('#rpg-toggle-recover-tracker').on('change', function () {
        extensionSettings.recoverMissingTracker = $(this).prop('checked');
        saveSettings();
    });
    $('#rpg-update-depth').on('change', function () {
        const value = $(this).val();
        extensionSettings.updateDepth = parseInt(String(value));
        saveSettings();
    });
    $('#rpg-manual-update').on('click', async function () {
        const $btn = $(this);
        const originalHtml = $btn.html();
        $btn.html('<i class="fa-solid fa-spinner fa-spin"></i> Generating...').prop('disabled', true);
        try {
            await updateRPGData({ force: true });
            updateChatSceneHeaders();
            updatePortraitBar();
            updateChatThoughts();
            updateTrackerJsonDropdowns();
        } finally {
            $btn.html(originalHtml).prop('disabled', false);
        }
    });
    // ── Display settings ──
    $('#rpg-toggle-info-box').on('change', function () {
        extensionSettings.showInfoBox = $(this).prop('checked');
        saveSettings();
        updateChatSceneHeaders();
    });
    $('#rpg-toggle-performance-mode').on('change', function () {
        extensionSettings.performanceMode = $(this).prop('checked');
        saveSettings();
        applyPerformanceMode();
    });
    $('#rpg-toggle-mobile-quick-jump').on('change', function () {
        extensionSettings.mobileQuickJumpEnabled = $(this).prop('checked');
        saveSettings();
        refreshMobileQuickJump();
    });
    $('#rpg-toggle-mobile-compose').on('change', function () {
        extensionSettings.mobileComposeOverlay = $(this).prop('checked');
        saveSettings();
        if (!extensionSettings.mobileComposeOverlay) closeMobileCompose();
    });
    // Show the release notes on demand, whatever the seen version, the
    // opt-out or the screen size: the user asked for them.
    $('#rpg-show-whats-new').on('click', async function () {
        try {
            const { showWhatsNew } = await import('./src/systems/ui/whatsNew.js');
            await showWhatsNew();
        } catch (e) {
            console.warn('[Dooms Tracker] What\'s New could not be shown:', e);
        }
    });
    $('#rpg-toggle-whats-new').on('change', function () {
        extensionSettings.whatsNewOptOut = !$(this).prop('checked');
        saveSettings();
    });
    $('#rpg-toggle-compact-prompts').on('change', function () {
        extensionSettings.compactPrompts = $(this).prop('checked');
        saveSettings();
    });
    $('#rpg-restore-defaults').on('click', async function () {
        const confirmed = await callGenericPopup(
            'Restore the default Doom\'s Enhancement Suite setup?<br><br>' +
            '<b>On:</b> Scene Tracker, Present Characters, Dialogue Coloring, Discord chat bubbles, centered D button.<br>' +
            '<b>Off:</b> everything else.<br><br>' +
            'Your characters, colors, avatars, presets, and lorebook organization are kept. The page will reload.',
            POPUP_TYPE.CONFIRM
        );
        if (confirmed !== POPUP_RESULT.AFFIRMATIVE) return;
        applyNewPlayerProfile();
        saveSettings();
        toastr.success('Defaults restored — reloading...', "Doom's Enhancement Suite", { timeOut: 2500 });
        // saveSettings() only schedules SillyTavern's ~1s debounced POST; a
        // reload before it flushes silently cancels the restore. 2.5s gives
        // the trailing debounce + request comfortable room.
        setTimeout(() => location.reload(), 2500);
    });
    $('#rpg-toggle-thoughts').on('change', function () {
        extensionSettings.showCharacterThoughts = $(this).prop('checked');
        saveSettings();
        updateChatSceneHeaders();
        updatePortraitBar();
    });
    $('#rpg-toggle-quests').on('change', function () {
        extensionSettings.showQuests = $(this).prop('checked');
        saveSettings();
        updateChatSceneHeaders();
    });
    // Lock Icons toggle removed — lock UI disabled until wired into scene tracker
    $('#rpg-toggle-portrait-bar').on('change', function () {
        const on = $(this).prop('checked');
        extensionSettings.showPortraitBar = on;
        saveSettings();
        updatePortraitBar();
        $('#rpg-pb-badge').text(on ? 'on' : 'off');
        // Workshop/Roster are part of PCP — track the live toggle.
        $('#rpg-open-character-roster').toggle(on);
        $('#dooms-pb-open-roster').toggle(on);
    });
    $('#rpg-portrait-alignment').on('change', function () {
        extensionSettings.portraitAlignment = $(this).val();
        saveSettings();
        updatePortraitBar();
    });
    $('#rpg-portrait-position').on('change', function () {
        extensionSettings.portraitPosition = $(this).val();
        saveSettings();
        repositionPortraitBar();
        // Show side-only options only when a side mode is active.
        const isSide = $(this).val() === 'left' || $(this).val() === 'right';
        $('#rpg-pb-side-options').toggle(isSide);
        relabelPortraitAlignmentOptions(isSide);
    });
    $('#rpg-pb-side-columns').on('change', function () {
        const cols = parseInt($(this).val(), 10);
        extensionSettings.portraitSideColumns = (cols >= 1 && cols <= 2) ? cols : 1;
        saveSettings();
        try { applySideModeStyling(); } catch (e) { }
    });
    $('#rpg-pb-side-height').on('change', function () {
        const val = $(this).val();
        extensionSettings.portraitSideHeight = (val === 'full') ? 'full' : 'auto';
        saveSettings();
        try { applySideModeStyling(); } catch (e) { }
    });

    /**
     * Contextual labels for the Alignment dropdown.
     * Horizontal position (above / below / top): "Inline (Left)" / "Centered"
     * Side position (left / right): "Top" / "Bottom"
     * Underlying values stay 'left' / 'center' so settings persist across mode changes.
     */
    function relabelPortraitAlignmentOptions(isSide) {
        const $left = $('#rpg-portrait-alignment option[value="left"]');
        const $center = $('#rpg-portrait-alignment option[value="center"]');
        if (isSide) {
            $left.text('Top');
            $center.text('Bottom');
        } else {
            $left.text('Inline (Left)');
            $center.text('Centered');
        }
    }
    window.__doomsRelabelAlignment = relabelPortraitAlignmentOptions;

    // ── Portrait Bar customization ──
    const _pbSettings = () => {
        if (!extensionSettings.portraitBarSettings) extensionSettings.portraitBarSettings = {};
        return extensionSettings.portraitBarSettings;
    };
    const _savePb = () => { saveSettings(); applyPortraitBarSettings(); };

    // Layout toggles
    $('#rpg-pb-show-header').on('change', function () { _pbSettings().showHeader = $(this).prop('checked'); _savePb(); });
    $('#rpg-pb-show-absent').on('change', function () { _pbSettings().showAbsentCharacters = $(this).prop('checked'); _savePb(); updatePortraitBar(); });
    $('#rpg-pb-show-user').on('change', function () {
        extensionSettings.showUserInPCP = $(this).prop('checked');
        saveSettings();
        try { updatePortraitBar(); } catch (e) {}
        // Also re-paint the bubble settings indicator (toggle drives whether
        // the user-character color overrides chatBubbleSettings.userDialogColor).
        try { updateUserDialogOverrideUI(); } catch (e) {}
    });
    $('#rpg-pb-show-arrows').on('change', function () { _pbSettings().showScrollArrows = $(this).prop('checked'); _savePb(); });
    $('#rpg-pb-auto-import').on('change', function () { extensionSettings.portraitAutoImport = $(this).prop('checked'); saveSettings(); });

    // Export portraits as individual image downloads
    $('#rpg-export-portraits').on('click', async function () {
        const avatars = extensionSettings.npcAvatars || {};
        const fullRes = extensionSettings.npcAvatarsFullRes || {};
        const names = Object.keys({ ...avatars, ...fullRes });
        if (names.length === 0) {
            toastr.info('No uploaded portraits to export.', '', { timeOut: 2000 });
            return;
        }
        let exported = 0;
        for (const name of names) {
            // Prefer full-res, fall back to cropped
            const dataUri = fullRes[name] || avatars[name];
            if (!dataUri) continue;
            try {
                // Extract mime type and extension
                const match = dataUri.match(/^data:image\/(\w+);base64,/);
                const ext = match ? match[1].replace('jpeg', 'jpg') : 'png';
                // Convert base64 to blob
                const byteString = atob(dataUri.split(',')[1]);
                const ab = new ArrayBuffer(byteString.length);
                const ia = new Uint8Array(ab);
                for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
                const blob = new Blob([ab], { type: match ? `image/${match[1]}` : 'image/png' });
                // Trigger download
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${name.replace(/[^a-zA-Z0-9_-]/g, '_')}.${ext}`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
                exported++;
                // Small delay between downloads so browser doesn't block them
                if (names.length > 1) await new Promise(r => setTimeout(r, 300));
            } catch (e) {
                console.error(`[Dooms Tracker] Failed to export portrait for ${name}:`, e);
            }
        }
        toastr.success(`Exported ${exported} portrait${exported !== 1 ? 's' : ''}.`, '', { timeOut: 3000 });
    });

    $('#rpg-pb-sync-expressions').on('change', function () {
        extensionSettings.syncExpressionsToPresentCharacters = $(this).prop('checked');
        saveSettings();
        onExpressionSyncSettingChanged(extensionSettings.syncExpressionsToPresentCharacters);
        updatePortraitEnhancementSettingsVisibility();
    });
    $('#rpg-expression-classifier-api').on('change', function () {
        extensionSettings.expressionClassifierApi = $(this).val();
        saveSettings();
        updatePortraitEnhancementSettingsVisibility();
    });
    $('#rpg-expression-batch-mode').on('change', function () {
        extensionSettings.expressionBatchMode = $(this).prop('checked');
        saveSettings();
    });
    $('#rpg-pb-hide-default-expressions').on('change', function () {
        extensionSettings.hideDefaultExpressionDisplay = $(this).prop('checked');
        saveSettings();
        onHideDefaultExpressionDisplaySettingChanged(extensionSettings.hideDefaultExpressionDisplay);
    });
    $('#rpg-pb-show-expression-in-tooltip').on('change', function () {
        extensionSettings.showExpressionInTooltip = $(this).prop('checked');
        saveSettings();
        // Rebuild cards so the new title attr takes effect immediately.
        try { updatePortraitBar(); } catch (e) { console.warn('[Dooms Tracker] updatePortraitBar() after tooltip toggle failed:', e); }
    });
    // Subsection info popup (DES Settings → Expressions). Click the (i) button
    // to toggle the help card; click anywhere else or press Esc to dismiss.
    $(document).on('click', '#rpg-expressions-info-btn', function (e) {
        e.preventDefault(); e.stopPropagation();
        const $popup = $('#rpg-expressions-info-popup');
        const open = $popup.prop('hidden');
        if (open) {
            // Switch to position:fixed anchored to the button so the popup
            // escapes any clipping by the accordion-body or other ancestor
            // overflow rules. Right-align under the button; clamp to viewport.
            const rect = this.getBoundingClientRect();
            const popupWidth = Math.min(420, window.innerWidth - 16);
            const rightOffset = Math.max(8, window.innerWidth - rect.right);
            $popup.css({
                position: 'fixed',
                top: (rect.bottom + 6) + 'px',
                right: rightOffset + 'px',
                left: 'auto',
                width: popupWidth + 'px',
                'max-height': 'calc(100vh - ' + (rect.bottom + 24) + 'px)',
                'overflow-y': 'auto',
                'z-index': 1000,
            });
        }
        $popup.prop('hidden', !open);
        $(this).attr('aria-expanded', open ? 'true' : 'false');
    });
    // Popup body clicks shouldn't bubble — when the info popup is rendered
    // inside a <summary> (collapsible subsection header), the click would
    // otherwise toggle the surrounding <details>.
    $(document).on('click', '#rpg-expressions-info-popup', function (e) {
        e.stopPropagation();
    });
    $(document).on('click', function (e) {
        const $popup = $('#rpg-expressions-info-popup');
        if (!$popup.length || $popup.prop('hidden')) return;
        if ($(e.target).closest('#rpg-expressions-info-popup, #rpg-expressions-info-btn').length) return;
        $popup.prop('hidden', true);
        $('#rpg-expressions-info-btn').attr('aria-expanded', 'false');
    });
    $(document).on('keydown', function (e) {
        if (e.key !== 'Escape') return;
        const $popup = $('#rpg-expressions-info-popup');
        if (!$popup.length || $popup.prop('hidden')) return;
        $popup.prop('hidden', true);
        $('#rpg-expressions-info-btn').attr('aria-expanded', 'false');
    });

    // Card size sliders
    $('#rpg-pb-card-width').on('input', function () {
        const v = parseInt($(this).val());
        _pbSettings().cardWidth = v;
        $('#rpg-pb-card-width-value').text(v + 'px');
        _savePb();
    });
    $('#rpg-pb-card-height').on('input', function () {
        const v = parseInt($(this).val());
        _pbSettings().cardHeight = v;
        $('#rpg-pb-card-height-value').text(v + 'px');
        _savePb();
    });
    $('#rpg-pb-card-gap').on('input', function () {
        const v = parseInt($(this).val());
        _pbSettings().cardGap = v;
        $('#rpg-pb-card-gap-value').text(v + 'px');
        _savePb();
    });
    $('#rpg-pb-card-radius').on('input', function () {
        const v = parseInt($(this).val());
        _pbSettings().cardBorderRadius = v;
        $('#rpg-pb-card-radius-value').text(v + 'px');
        _savePb();
    });

    // Restore card size defaults
    $('#rpg-pb-reset-card-size').on('click', function () {
        const s = _pbSettings();
        s.cardWidth = 110;
        s.cardHeight = 150;
        s.cardGap = 8;
        s.cardBorderRadius = 8;
        $('#rpg-pb-card-width').val(110);
        $('#rpg-pb-card-width-value').text('110px');
        $('#rpg-pb-card-height').val(150);
        $('#rpg-pb-card-height-value').text('150px');
        $('#rpg-pb-card-gap').val(8);
        $('#rpg-pb-card-gap-value').text('8px');
        $('#rpg-pb-card-radius').val(8);
        $('#rpg-pb-card-radius-value').text('8px');
        _savePb();
    });

    // Color pickers
    $('#rpg-pb-bar-bg-color').on('input', function () { _pbSettings().barBackground = $(this).val(); _savePb(); });
    $('#rpg-pb-header-color').on('input', function () { _pbSettings().headerColor = $(this).val(); _savePb(); });
    $('#rpg-pb-card-border-color').on('input', function () { _pbSettings().cardBorderColor = $(this).val(); _savePb(); });
    $('#rpg-pb-hover-glow-color').on('input', function () { _pbSettings().hoverGlowColor = $(this).val(); _savePb(); });
    $('#rpg-pb-speaking-color').on('input', function () { _pbSettings().speakingPulseColor = $(this).val(); _savePb(); });

    // Opacity/intensity sliders
    $('#rpg-pb-bar-bg-opacity').on('input', function () {
        const v = parseInt($(this).val());
        _pbSettings().barBackgroundOpacity = v;
        $('#rpg-pb-bar-bg-opacity-value').text(v + '%');
        _savePb();
    });
    $('#rpg-pb-card-border-opacity').on('input', function () {
        const v = parseInt($(this).val());
        _pbSettings().cardBorderOpacity = v;
        $('#rpg-pb-card-border-opacity-value').text(v + '%');
        _savePb();
    });
    $('#rpg-pb-hover-glow-intensity').on('input', function () {
        const v = parseInt($(this).val());
        _pbSettings().hoverGlowIntensity = v;
        $('#rpg-pb-hover-glow-intensity-value').text(v + 'px');
        _savePb();
    });
    $('#rpg-pb-name-opacity').on('input', function () {
        const v = parseInt($(this).val());
        _pbSettings().nameOverlayOpacity = v;
        $('#rpg-pb-name-opacity-value').text(v + '%');
        _savePb();
    });
    $('#rpg-pb-absent-opacity').on('input', function () {
        const v = parseInt($(this).val());
        _pbSettings().absentOpacity = v;
        $('#rpg-pb-absent-opacity-value').text(v + '%');
        _savePb();
    });
    // ── Scene Tracker customization ──
    const _stSettings = () => {
        if (!extensionSettings.sceneTracker) extensionSettings.sceneTracker = {};
        return extensionSettings.sceneTracker;
    };
    // saveSettings + applySceneTrackerSettings are cheap (debounced save +
    // style-attr updates on existing headers = live preview), but
    // updateChatSceneHeaders is a full rebuild — during a slider/color drag
    // the input event fires per frame, so the rebuild is debounced.
    let _stRebuildTimer = null;
    const _saveSt = () => {
        saveSettings();
        applySceneTrackerSettings();
        clearTimeout(_stRebuildTimer);
        _stRebuildTimer = setTimeout(() => updateChatSceneHeaders(), 150);
    };

    /**
     * Shows/hides the color pickers and theme-controlled notice in the
     * Scene Tracker → Colors section based on the themeControlled toggle state.
     */
    function _updateStThemeControlledUI(controlled) {
        if (controlled) {
            $('#rpg-st-colors-group').hide();
            $('#rpg-st-theme-msg').show();
        } else {
            $('#rpg-st-colors-group').show();
            $('#rpg-st-theme-msg').hide();
        }
    }

    // Scene Tracker toggle and infoBox widget enabled flag are the same concept.
    // Syncing both ensures the AI generates the field AND the tracker bar displays it.
    // Also mirrors the Tracker Editor checkbox when its modal is open —
    // .prop('checked') does not fire change events, so no sync loop.
    const _editorCheckboxIds = {
        time: '#rpg-widget-time',
        date: '#rpg-widget-date',
        location: '#rpg-widget-location',
        recentEvents: '#rpg-widget-events',
        weather: '#rpg-widget-weather',
        moonPhase: '#rpg-widget-moonphase',
        tension: '#rpg-widget-tension',
        timeSinceRest: '#rpg-widget-timesincerest',
        conditions: '#rpg-widget-conditions',
        terrain: '#rpg-widget-terrain',
    };
    const _syncWidgetField = (widgetKey, checked) => {
        const widgets = extensionSettings.trackerConfig?.infoBox?.widgets;
        if (widgets) {
            if (!widgets[widgetKey]) widgets[widgetKey] = { enabled: false, persistInHistory: false };
            widgets[widgetKey].enabled = checked;
        }
        if (_editorCheckboxIds[widgetKey]) $(_editorCheckboxIds[widgetKey]).prop('checked', checked);
    };
    // Custom scene fields get quick toggles here too, generated from config.
    // The built-in rows above are hardcoded markup, which is exactly why a
    // custom field could never appear in this menu (and why the built-in
    // toggles drifted from the Tracker Editor once already) — these are built
    // from the same trackerConfig the editor writes, so they cannot disagree.
    // A custom field has ONE switch (field.enabled) rather than the built-ins'
    // separate show-flag + widget-flag pair.
    // Saving the Tracker Editor can add/remove/rename custom fields — rebuild
    // the quick-toggle list so a new field shows up with the built-in ones
    // right away rather than after a reload.
    window.addEventListener('dooms:tracker-config-saved', () => {
        try { renderSceneCustomFieldToggles(); } catch (e) { /* non-fatal */ }
        try { renderWorkshopRelationships(); } catch (e) { /* non-fatal */ }
        try { renderVitalsSettings(); } catch (e) { /* non-fatal */ }
        try { renderAttributesSettings(); } catch (e) { /* non-fatal */ }
    });

    // ── Workshop → Relationships ──
    // Writes straight to extensionSettings (no snapshot/Cancel transaction
    // here, unlike the Edit Trackers modal), so each edit saves immediately.
    const _saveRel = (pc) => {
        syncRelationshipConfig(pc);
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] relationship save failed', e); }
        try { renderWorkshopRelationshipPreview(); } catch (e) { /* non-fatal */ }
        try { clearPortraitCache(); updatePortraitBar(); } catch (e) {}
    };
    // Example dialogue of the characters in play (docs/long-shot-plan.md D212).
    const _dialogueRules = () => { if (!extensionSettings.exampleDialogue || typeof extensionSettings.exampleDialogue !== 'object') extensionSettings.exampleDialogue = {}; return extensionSettings.exampleDialogue; };
    $(document).on('change', '#rpg-ws-dialogue-enabled', function () {
        _dialogueRules().enabled = $(this).prop('checked');
        if (!_dialogueRules().enabled) clearDialogueSlot();
        saveSettings();
        renderWorkshopDialogueSettings();
    });
    $(document).on('change', '#rpg-ws-dialogue-depth', function () { _dialogueRules().depth = Number($(this).val()); saveSettings(); renderWorkshopDialogueSettings(); });
    $(document).on('change', '#rpg-ws-dialogue-role', function () { _dialogueRules().role = String($(this).val() || 'system'); saveSettings(); renderWorkshopDialogueSettings(); });
    $(document).on('change', '#rpg-ws-relationships-enabled', function () {
        const pc = getRelationshipConfig();
        if (!pc) return;
        pc.relationships.enabled = $(this).prop('checked');
        _saveRel(pc);
    });
    $(document).on('click', '#rpg-ws-add-relationship', function () {
        const pc = getRelationshipConfig();
        if (!pc) return;
        const emojis = pc.relationships.relationshipEmojis;
        let name = 'New Relationship';
        let n = 1;
        while (emojis[name]) { n++; name = `New Relationship ${n}`; }
        emojis[name] = '🙂';
        _saveRel(pc);
        renderWorkshopRelationships();
    });
    $(document).on('click', '.rpg-ws-rel-remove', function () {
        const pc = getRelationshipConfig();
        if (!pc) return;
        delete pc.relationships.relationshipEmojis[String($(this).data('relationship'))];
        _saveRel(pc);
        renderWorkshopRelationships();
    });
    // Renaming rebuilds the map in place so the row order the user sees is
    // preserved — reinserting the key would send it to the end of the list.
    $(document).on('blur', '.rpg-ws-rel-name', function () {
        const pc = getRelationshipConfig();
        if (!pc) return;
        const oldName = String($(this).data('relationship'));
        const newName = String($(this).val() || '').trim();
        if (!newName || newName === oldName) { renderWorkshopRelationships(); return; }
        const emojis = pc.relationships.relationshipEmojis;
        if (emojis[newName] !== undefined) { renderWorkshopRelationships(); return; } // name taken
        const rebuilt = {};
        for (const [k, v] of Object.entries(emojis)) rebuilt[k === oldName ? newName : k] = v;
        pc.relationships.relationshipEmojis = rebuilt;
        _saveRel(pc);
        renderWorkshopRelationships();
    });
    $(document).on('blur', '.rpg-ws-rel-emoji', function () {
        const pc = getRelationshipConfig();
        if (!pc) return;
        const name = String($(this).data('relationship'));
        if (pc.relationships.relationshipEmojis[name] === undefined) return;
        pc.relationships.relationshipEmojis[name] = String($(this).val() || '').trim() || '🙂';
        _saveRel(pc);
    });
    // Clicking the emoji field opens the picker; typing into it still works,
    // so an emoji outside the curated set can be pasted in as before.
    $(document).on('click', '.rpg-ws-rel-emoji', function () {
        const input = this;
        const name = String($(input).data('relationship'));
        openEmojiPicker(input, (emoji) => {
            const pc = getRelationshipConfig();
            if (!pc || pc.relationships.relationshipEmojis[name] === undefined) return;
            pc.relationships.relationshipEmojis[name] = emoji || '🙂';
            $(input).val(pc.relationships.relationshipEmojis[name]);
            _saveRel(pc);
        });
    });
    // ── Stats → Vitals ──
    // Same shape as the relationships above: straight to extensionSettings,
    // saved at once, the shelf and the panel repainted.
    const _saveVitals = ({ rerender = true } = {}) => {
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] vitals save failed', e); }
        if (rerender) renderVitalsSettings();
        try { updatePortraitBar(); } catch (e) { /* non-fatal */ }
        try { updateVitalCards(); } catch (e) { /* no chat open */ }    // the boxes under the replies follow the sheet (D233)
    };
    const _vitalFromRow = (el) => {
        const cs = getVitalsSheet();
        if (!cs) return { cs: null, entry: null };
        const id = String($(el).closest('.rpg-vital-row').data('vital') || '');
        return { cs, entry: findVitalEntry(cs, id) };
    };
    $(document).on('change', '#rpg-vitals-enabled', function () {
        const cs = getVitalsSheet();
        if (!cs) return;
        cs.enabled = $(this).prop('checked');
        $('.rpg-vitals-sub').toggleClass('is-off', !cs.enabled);
        _saveVitals({ rerender: false });
    });
    $(document).on('change', '#rpg-vitals-player', function () {
        const cs = getVitalsSheet();
        if (!cs) return;
        if (!cs.player || typeof cs.player !== 'object') cs.player = {};
        cs.player.enabled = $(this).prop('checked');
        _saveVitals({ rerender: false });
    });
    $(document).on('change', '#rpg-vitals-show-cards', function () {
        const cs = getVitalsSheet();
        if (!cs) return;
        cs.showOnCards = $(this).prop('checked');
        _saveVitals({ rerender: false });
    });
    $(document).on('change', '#rpg-vitals-persist', function () {
        const cs = getVitalsSheet();
        if (!cs) return;
        cs.persistInHistory = $(this).prop('checked');
        _saveVitals({ rerender: false });
    });
    $(document).on('change', '#rpg-vitals-max-bars', function () {
        const cs = getVitalsSheet();
        if (!cs) return;
        const n = parseInt($(this).val(), 10);
        cs.maxBars = Number.isFinite(n) ? Math.min(6, Math.max(1, n)) : 3;
        $(this).val(cs.maxBars);
        _saveVitals({ rerender: false });
    });
    $(document).on('change', '#rpg-vitals-low-at', function () {
        const cs = getVitalsSheet();
        if (!cs) return;
        cs.lowAt = clampVital($(this).val()) ?? 25;
        $(this).val(cs.lowAt);
        _saveVitals({ rerender: false });
    });
    $(document).on('click', '#rpg-vitals-add', function () {
        const cs = getVitalsSheet();
        if (!cs) return;
        if (!Array.isArray(cs.customStats)) cs.customStats = [];
        if (cs.customStats.length >= MAX_VITALS) return;
        const names = new Set(cs.customStats.map(e => String(e?.name || '').toLowerCase()));
        let name = 'New Vital';
        let n = 1;
        while (names.has(name.toLowerCase())) { n++; name = `New Vital ${n}`; }
        const id = uniqueVitalId(cs, vitalSlug(name));
        cs.customStats.push({
            id, name, enabled: true,
            color: EXTRA_VITAL_COLORS[cs.customStats.length % EXTRA_VITAL_COLORS.length],
            icon: '', start: 100, ai: true,
        });
        _saveVitals();
        $(`#rpg-vitals-list .rpg-vital-row[data-vital="${id}"] .rpg-vital-name`).trigger('focus').trigger('select');
    });
    $(document).on('click', '.rpg-vital-chip', function () {
        const cs = getVitalsSheet();
        if (!cs) return;
        if (!Array.isArray(cs.customStats)) cs.customStats = [];
        const preset = VITAL_PRESETS.find(p => p.id === String($(this).data('preset')));
        if (!preset || findVitalEntry(cs, preset.id) || cs.customStats.length >= MAX_VITALS) return;
        cs.customStats.push({ ...preset, enabled: true, ai: true });
        _saveVitals();
    });
    $(document).on('click', '.rpg-vital-remove', function () {
        const { cs, entry } = _vitalFromRow(this);
        if (!entry) return;
        cs.customStats = cs.customStats.filter(e => e !== entry);
        _openVitals.delete(entry.id);
        _saveVitals();
    });
    // The options under a row (D231): who the vital is for.
    $(document).on('click', '.rpg-vital-more', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        if (_openVitals.has(entry.id)) _openVitals.delete(entry.id); else _openVitals.add(entry.id);
        renderVitalsSettings();
    });
    $(document).on('change', '.rpg-vital-who', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        const who = String($(this).val() || 'all');
        if (who === 'all') delete entry.who; else entry.who = who;
        _saveVitals();
        if (who === 'named') $(`#rpg-vitals-list .rpg-vital-row[data-vital="${entry.id}"] .rpg-vital-names`).trigger('focus');
    });
    $(document).on('change', '.rpg-vital-names', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        const names = parseVitalNames($(this).val());
        if (names.length) entry.names = names; else delete entry.names;
        $(this).val(names.join(', '));
        _saveVitals({ rerender: false });
    });
    // How it is shown, what it measures and its levels (D232).
    $(document).on('change', '.rpg-vital-show', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        const show = String($(this).val() || 'bar');
        if (show === 'bar') delete entry.show; else entry.show = show;
        _saveVitals();
    });
    $(document).on('change', '.rpg-vital-about', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        const about = String($(this).val() || '').replace(/\s+/g, ' ').trim().slice(0, 240);
        if (about) entry.about = about; else delete entry.about;
        $(this).val(about);
        _saveVitals({ rerender: false });
    });
    // A level is found by where it sits in the list, which is kept in
    // order and safe on every write, so the rows and the list agree.
    const _rungFromRow = (el) => {
        const { entry } = _vitalFromRow(el);
        if (!entry) return { entry: null, rungs: [], i: -1 };
        const rungs = normalizeRungs(entry.rungs);
        const i = parseInt($(el).closest('.rpg-vital-rung').attr('data-rung'), 10);
        return { entry, rungs, i: Number.isInteger(i) && i >= 0 && i < rungs.length ? i : -1 };
    };
    const _setRungs = (entry, rungs) => {
        const safe = normalizeRungs(rungs);
        if (safe.length) entry.rungs = safe; else delete entry.rungs;
        _saveVitals();
    };
    $(document).on('click', '.rpg-vital-rung-add', function () {
        const { entry, rungs } = _rungFromRow(this);
        if (!entry || rungs.length >= MAX_VITAL_RUNGS) return;
        // Halfway between the last level and the top; the first starts at 0.
        const last = rungs.length ? rungs[rungs.length - 1].at : -1;
        let at = last < 0 ? 0 : Math.min(100, last + Math.max(1, Math.round((100 - last) / 2)));
        const taken = new Set(rungs.map(r => r.at));
        while (taken.has(at) && at > 0) at--;
        if (taken.has(at)) return;
        const names = new Set(rungs.map(r => r.label.toLowerCase()));
        let n = rungs.length + 1;
        while (names.has(`level ${n}`)) n++;
        _setRungs(entry, [...rungs, { at, label: `Level ${n}`, note: '' }]);
        const $row = $(`#rpg-vitals-list .rpg-vital-row[data-vital="${entry.id}"] .rpg-vital-rung`).filter(function () { return Number($(this).find('.rpg-vital-rung-at').val()) === at; });
        $row.find('.rpg-vital-rung-label').trigger('focus').trigger('select');
    });
    $(document).on('click', '.rpg-vital-rung-even', function () {
        const { entry, rungs } = _rungFromRow(this);
        if (!entry || rungs.length < 2) return;
        const even = evenRungs(rungs.map(r => r.label));
        _setRungs(entry, even.map((r, i) => ({ ...r, note: rungs[i] ? rungs[i].note : '' })));
    });
    $(document).on('click', '.rpg-vital-rung-remove', function () {
        const { entry, rungs, i } = _rungFromRow(this);
        if (!entry || i < 0) return;
        _setRungs(entry, rungs.filter((_, k) => k !== i));
    });
    $(document).on('change', '.rpg-vital-rung-at', function () {
        const { entry, rungs, i } = _rungFromRow(this);
        if (!entry || i < 0) return;
        const at = clampVital($(this).val());
        if (at === null || at === rungs[i].at) { renderVitalsSettings(); return; }
        if (rungs.some((r, k) => k !== i && r.at === at)) {
            try { toastr.warning(`Another level already starts at ${at}.`, 'Vitals'); } catch (e) { /* no toastr */ }
            renderVitalsSettings();
            return;
        }
        rungs[i] = { ...rungs[i], at };
        _setRungs(entry, rungs);
    });
    $(document).on('change', '.rpg-vital-rung-label', function () {
        const { entry, rungs, i } = _rungFromRow(this);
        if (!entry || i < 0) return;
        const label = String($(this).val() || '').replace(/\s+/g, ' ').trim().slice(0, 30);
        if (!label || label === rungs[i].label) { renderVitalsSettings(); return; }
        rungs[i] = { ...rungs[i], label };
        entry.rungs = normalizeRungs(rungs);
        $(this).val(label);
        _saveVitals({ rerender: false });
    });
    // A vital's mark (D233): every field of it is one handler, the field
    // named on the control. The mark is kept whole and safe; one that says
    // nothing is not kept at all.
    $(document).on('change', '.rpg-vital-limit', function () {
        const { entry } = _vitalFromRow(this);
        const key = String($(this).attr('data-key') || '');
        if (!entry || !key) return;
        const before = normalizeLimit(entry.limit);
        const raw = { ...before };
        let value = $(this).val();
        if (key === 'passTo' || key === 'failTo') value = String(value ?? '').trim() === '' ? null : value;
        raw[key] = value;
        // A mark still where its direction put it follows a change of direction: the top for a rise, the bottom for a fall.
        if (key === 'when' && before.at === (before.when === 'fall' ? 0 : 100)) delete raw.at;
        const safe = normalizeLimit(raw);
        if (JSON.stringify(safe) === JSON.stringify(normalizeLimit(null))) delete entry.limit; else entry.limit = safe;
        const redraw = key === 'when' || key === 'does';
        if (!redraw) $(this).val(safe[key] === null ? '' : safe[key]);
        _saveVitals({ rerender: redraw });
    });
    $(document).on('change', '.rpg-vital-rung-note', function () {
        const { entry, rungs, i } = _rungFromRow(this);
        if (!entry || i < 0) return;
        rungs[i] = { ...rungs[i], note: String($(this).val() || '') };
        entry.rungs = normalizeRungs(rungs);
        $(this).val(entry.rungs[i] ? entry.rungs[i].note : '');
        _saveVitals({ rerender: false });
    });
    $(document).on('click', '.rpg-vital-move', function () {
        const { cs, entry } = _vitalFromRow(this);
        if (!entry) return;
        const dir = parseInt($(this).data('dir'), 10) || 0;
        const i = cs.customStats.indexOf(entry);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= cs.customStats.length) return;
        cs.customStats.splice(i, 1);
        cs.customStats.splice(j, 0, entry);
        _saveVitals();
    });
    $(document).on('change', '.rpg-vital-enabled', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        entry.enabled = $(this).prop('checked');
        _saveVitals();
    });
    $(document).on('change', '.rpg-vital-ai', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        entry.ai = $(this).prop('checked');
        _saveVitals({ rerender: false });
    });
    $(document).on('input', '.rpg-vital-color', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        const v = String($(this).val() || '').toLowerCase();
        if (!isHexColor(v)) return;
        entry.color = v;
        _saveVitals({ rerender: false });
    });
    $(document).on('change', '.rpg-vital-start', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        const v = clampVital($(this).val());
        if (v === null) { renderVitalsSettings(); return; }
        entry.start = v;
        $(this).val(v);
        _saveVitals({ rerender: false });
    });
    // Renaming: the name is what the AI sees and what every card and swipe
    // stores the value under, so it stays unique (case-insensitively).
    $(document).on('blur', '.rpg-vital-name', function () {
        const { cs, entry } = _vitalFromRow(this);
        if (!entry) return;
        const name = String($(this).val() || '').trim().slice(0, 40);
        if (!name || name === entry.name) { renderVitalsSettings(); return; }
        const clash = cs.customStats.some(e => e !== entry && String(e?.name || '').toLowerCase() === name.toLowerCase());
        if (clash) {
            try { toastr.warning(`There is already a vital called "${name}".`, 'Vitals'); } catch (e) { /* no toastr */ }
            renderVitalsSettings();
            return;
        }
        entry.name = name;
        _saveVitals();
    });
    $(document).on('blur', '.rpg-vital-icon', function () {
        const { entry } = _vitalFromRow(this);
        if (!entry) return;
        entry.icon = String($(this).val() || '').trim().slice(0, 4);
        _saveVitals({ rerender: false });
    });
    // Clicking the icon field opens the picker; typing or pasting still works.
    $(document).on('click', '.rpg-vital-icon', function () {
        const input = this;
        openEmojiPicker(input, (emoji) => {
            const { entry } = _vitalFromRow(input);
            if (!entry) return;
            entry.icon = String(emoji || '').slice(0, 4);
            $(input).val(entry.icon);
            _saveVitals({ rerender: false });
        });
    });

    // ── Stats → Attributes & checks ──
    // Same shape as the vitals above: straight to extensionSettings.attributes,
    // saved at once, then the d20 button, the chip and the popover told.
    const _saveAttrs = ({ rerender = true } = {}) => {
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] attributes save failed', e); }
        if (rerender) renderAttributesSettings();
        try { refreshDiceEntryPoints(); notifyDiceChanged({ reason: 'settings' }); registerDiceTool(); } catch (e) { /* non-fatal */ }
    };
    // Sheets keep nothing for an attribute or skill that is gone.
    const _pruneSheets = () => {
        const store = extensionSettings.characterAttributes;
        if (!store || typeof store !== 'object') return;
        const defs = attributeDefs(extensionSettings, { all: true });
        const ids = new Set(defs.map(d => d.id));
        for (const key of Object.keys(store)) {
            const sheet = store[key];
            if (!sheet || typeof sheet !== 'object') { delete store[key]; continue; }
            for (const k of Object.keys(sheet)) {
                if (k !== '_prof' && !ids.has(k)) delete sheet[k];
            }
            if (Array.isArray(sheet._prof)) {
                const kept = pruneProficiencies(sheet._prof, defs);
                if (kept.length) sheet._prof = kept; else delete sheet._prof;
            } else if (sheet._prof !== undefined) {
                delete sheet._prof;
            }
            if (!Object.keys(sheet).length) delete store[key];
        }
    };
    const _attrFromRow = (el) => {
        const a = getAttributesRules();
        const id = String($(el).closest('.rpg-attr-row').data('attr') || '');
        return { a, entry: findAttrEntry(a, id) };
    };
    // Stats beta: Report a problem builds the report from the settings and
    // both logs, copies it, and opens a prefilled GitHub issue. The module
    // loads on the first press.
    $(document).on('click', '#rpg-stats-report', async function () {
        const $btn = $(this);
        $btn.prop('disabled', true);
        // The module saves the file and copies the report while this tab
        // still has focus (a clipboard write needs it), then opens the issue
        // inside the click's activation window.
        try {
            const mod = await import('./src/systems/features/betaReport.js');
            await mod.openBetaReport();
        } catch (e) {
            console.error('[Dooms Tracker] Beta report failed', e);
            toastr.error('Could not build the report. The System Log (Settings → Tools) has the error.', "Doom's Enhancement Suite");
        } finally {
            $btn.prop('disabled', false);
        }
    });
    $(document).on('change', '#rpg-attr-enabled', function () {
        getAttributesRules().enabled = $(this).prop('checked');
        $('.rpg-attr-sub').toggleClass('is-off', !$(this).prop('checked'));
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-send', function () {
        getAttributesRules().sendToAI = String($(this).val());
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-ai-rates', function () {
        getAttributesRules().aiRatesDifficulty = $(this).prop('checked');
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-override', function () {
        getAttributesRules().allowOverride = $(this).prop('checked');
        _saveAttrs({ rerender: false });
        try { updateRollCards(); } catch (e) { /* no chat open */ }    // the ✎ on the roll boxes follows the switch
    });
    $(document).on('change', '#rpg-attr-criticals', function () {
        getAttributesRules().criticals = $(this).prop('checked');
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-default-diff', function () {
        getAttributesRules().defaultDifficulty = String($(this).val());
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-context', function () {
        const a = getAttributesRules();
        const n = parseInt($(this).val(), 10);
        a.contextMessages = Number.isFinite(n) ? Math.min(30, Math.max(1, n)) : 6;
        $(this).val(a.contextMessages);
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '.rpg-attr-dc', function () {
        const a = getAttributesRules();
        const id = String($(this).data('diff') || '');
        const def = DIFFICULTIES.find(d => d.id === id);
        if (!def) return;
        if (!a.difficulty || typeof a.difficulty !== 'object') a.difficulty = {};
        const n = parseInt($(this).val(), 10);
        a.difficulty[id] = Number.isFinite(n) ? Math.min(40, Math.max(1, n)) : def.dc;
        // The default-difficulty options carry the DCs, so repaint.
        _saveAttrs();
    });
    $(document).on('click', '#rpg-attr-add', function () {
        const a = getAttributesRules();
        if (!Array.isArray(a.list)) a.list = [];
        if (a.list.length >= MAX_ATTRIBUTES) return;
        const names = new Set(a.list.map(e => String(e?.name || '').toLowerCase()));
        let name = 'New Attribute';
        let n = 1;
        while (names.has(name.toLowerCase())) { n++; name = `New Attribute ${n}`; }
        const id = uniqueAttrId(a, attributeSlug(name));
        a.list.push({ id, name, abbr: name.slice(0, 3).toUpperCase(), enabled: true });
        _saveAttrs();
        $(`#rpg-attr-list .rpg-attr-row[data-attr="${id}"] .rpg-attr-name`).trigger('focus').trigger('select');
    });
    $(document).on('click', '.rpg-attr-chip', function () {
        const a = getAttributesRules();
        if (!Array.isArray(a.list)) a.list = [];
        const preset = ATTRIBUTE_PRESETS.find(p => p.id === String($(this).data('preset')));
        if (!preset || findAttrEntry(a, preset.id) || a.list.length >= MAX_ATTRIBUTES) return;
        a.list.push({ ...preset, enabled: true });
        _saveAttrs();
    });
    $(document).on('click', '.rpg-attr-remove', function () {
        const { a, entry } = _attrFromRow(this);
        if (!entry) return;
        a.list = a.list.filter(e => e !== entry);
        _pruneSheets();
        _saveAttrs();
    });
    $(document).on('click', '.rpg-attr-move', function () {
        const { a, entry } = _attrFromRow(this);
        if (!entry) return;
        const dir = parseInt($(this).data('dir'), 10) || 0;
        const i = a.list.indexOf(entry);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= a.list.length) return;
        a.list.splice(i, 1);
        a.list.splice(j, 0, entry);
        _saveAttrs();
    });
    $(document).on('change', '.rpg-attr-enabled', function () {
        const { entry } = _attrFromRow(this);
        if (!entry) return;
        entry.enabled = $(this).prop('checked');
        _saveAttrs();
    });
    // Renaming: the name is what the AI sees, so it stays unique
    // (case-insensitively). The id, which the sheets are keyed by, never
    // changes, so every character keeps their score.
    $(document).on('blur', '.rpg-attr-name', function () {
        const { a, entry } = _attrFromRow(this);
        if (!entry) return;
        const name = String($(this).val() || '').trim().slice(0, 32);
        if (!name || name === entry.name) { renderAttributesSettings(); return; }
        const clash = a.list.some(e => e !== entry && String(e?.name || '').toLowerCase() === name.toLowerCase());
        if (clash) {
            try { toastr.warning(`There is already an attribute called "${name}".`, 'Attributes'); } catch (e) { /* no toastr */ }
            renderAttributesSettings();
            return;
        }
        entry.name = name;
        _saveAttrs();
    });
    // The game master's own calls (Phase 3).
    const _aiCalls = () => {
        const a = getAttributesRules();
        if (!a.aiCalls || typeof a.aiCalls !== 'object') a.aiCalls = {};
        return a.aiCalls;
    };
    $(document).on('change', '#rpg-attr-calls', function () {
        _aiCalls().enabled = $(this).prop('checked');
        $('.rpg-attr-calls-sub').toggleClass('is-off', !$(this).prop('checked'));
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-calls-tag', function () {
        _aiCalls().endOfReply = $(this).prop('checked');
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-calls-tool', function () {
        _aiCalls().tool = $(this).prop('checked');
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-calls-npcs', function () {
        _aiCalls().npcs = $(this).prop('checked');
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-calls-freq', function () {
        _aiCalls().frequency = String($(this).val());
        _saveAttrs({ rerender: false });
    });
    // ── Stats → Inventory ──
    // Straight to extensionSettings.inventory, saved at once; then the tool
    // re-registered (its description carries the slot counts) and the shelf told.
    const _saveInv = () => {
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] inventory settings save failed', e); }
        try { registerInventoryTool(); notifyInventoryChanged({ reason: 'settings' }); } catch (e) { /* non-fatal */ }
    };
    const _clampSlots = (v, dflt) => {
        const n = Math.round(Number(v));
        return Number.isFinite(n) ? Math.min(INV_MAX_SLOTS, Math.max(INV_MIN_SLOTS, n)) : dflt;
    };
    $(document).on('change', '#rpg-inv-enabled', function () {
        getInventoryRules().enabled = $(this).prop('checked');
        $('.rpg-inv-sub').toggleClass('is-off', !$(this).prop('checked'));
        _saveInv();
    });
    $(document).on('change', '#rpg-inv-pack-slots', function () {
        const inv = getInventoryRules();
        inv.packSlots = _clampSlots($(this).val(), inv.packSlots);
        $(this).val(inv.packSlots);
        _saveInv();
    });
    $(document).on('change', '#rpg-inv-pouch-slots', function () {
        const inv = getInventoryRules();
        inv.pouchSlots = _clampSlots($(this).val(), inv.pouchSlots);
        $(this).val(inv.pouchSlots);
        _saveInv();
    });
    $(document).on('change', '#rpg-inv-tell', function () {
        getInventoryRules().tellTheAI = $(this).prop('checked');
        _saveInv();
    });
    $(document).on('change', '#rpg-inv-changes', function () {
        getInventoryRules().aiChanges.enabled = $(this).prop('checked');
        $('.rpg-inv-changes-sub').toggleClass('is-off', !$(this).prop('checked'));
        _saveInv();
    });
    $(document).on('change', '#rpg-inv-changes-tag', function () {
        getInventoryRules().aiChanges.endOfReply = $(this).prop('checked');
        _saveInv();
    });
    $(document).on('change', '#rpg-inv-changes-tool', function () {
        getInventoryRules().aiChanges.tool = $(this).prop('checked');
        _saveInv();
    });
    $(document).on('change', '#rpg-inv-notify', function () {
        getInventoryRules().notify = $(this).prop('checked');
        _saveInv();
    });
    // ── Stats → Relationships ──
    // Straight to extensionSettings.bonds, saved at once; then the next
    // prompt's slots and whatever shows relationships are brought in line.
    const _saveBonds = () => {
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] relationships settings save failed', e); }
        try { refreshDiceInjection(); updatePortraitBar(); notifyBondsChanged({ source: 'settings' }); } catch (e) { /* non-fatal */ }
    };
    $(document).on('change', '#rpg-bonds-enabled', function () {
        getBondsRules().enabled = $(this).prop('checked');
        $('.rpg-bonds-sub').toggleClass('is-off', !$(this).prop('checked'));
        _saveBonds();
    });
    $(document).on('change', '#rpg-bonds-tell', function () { getBondsRules().tellTheAI = $(this).prop('checked'); _saveBonds(); });
    $(document).on('change', '#rpg-bonds-changes', function () { getBondsRules().aiChanges = $(this).prop('checked'); _saveBonds(); });
    $(document).on('change', '#rpg-bonds-pace', function () {
        const step = Math.min(3, Math.max(1, Math.round(Number($(this).val())) || 1));
        const b = getBondsRules();
        b.step = step;
        b.bigStep = step === 1 ? 2 : step === 2 ? 3 : 5;
        _saveBonds();
    });
    $(document).on('change', '#rpg-bonds-fade', function () {
        const b = getBondsRules();
        const n = Math.round(Number($(this).val()));
        b.fadeAfter = Number.isFinite(n) ? Math.min(500, Math.max(1, n)) : bondsConfig(extensionSettings).fadeAfter;
        $(this).val(b.fadeAfter);
        _saveBonds();
    });
    $(document).on('change', '#rpg-bonds-read', function () {
        getBondsRules().readBack = $(this).prop('checked');
        $('.rpg-bonds-read-sub').toggleClass('is-off', !$(this).prop('checked'));
        _saveBonds();
    });
    $(document).on('change', '#rpg-bonds-read-every', function () {
        const b = getBondsRules();
        const n = Math.round(Number($(this).val()));
        b.readEvery = Number.isFinite(n) ? Math.min(200, Math.max(3, n)) : bondsConfig(extensionSettings).readEvery;
        $(this).val(b.readEvery);
        _saveBonds();
    });
    $(document).on('change', '#rpg-bonds-chips', function () { getBondsRules().chips = $(this).prop('checked'); _saveBonds(); });
    $(document).on('change', '#rpg-bonds-feelings [data-bond-feeling]', function () {
        getBondsRules().feelings[$(this).attr('data-bond-feeling')] = $(this).prop('checked');
        _saveBonds();
    });
    // ── Live World ──
    const _saveWorld = ({ reload = false } = {}) => {
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] Live World settings save failed', e); }
        if (reload) onWorldChatChanged().catch(e => console.warn('[Dooms Tracker] Live World reload failed', e)).then(() => renderLiveWorldSettings());
        else renderLiveWorldSettings();
    };
    const _clampWorld = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    $(document).on('change', '#rpg-world-enabled', function () {
        getWorldRules().enabled = $(this).prop('checked');
        $('.rpg-world-sub').toggleClass('is-off', !$(this).prop('checked'));
        _saveWorld({ reload: true });
        try { updatePortraitBar(); } catch (e) { /* the shelf's Map page (D56) follows the switch */ }
    });
    $(document).on('change', '#rpg-world-every', function () {
        const w = getWorldRules(); w.every = _clampWorld($(this).val(), 1, 50, 6); $(this).val(w.every); _saveWorld();
    });
    $(document).on('change', '#rpg-world-step', function () {
        const w = getWorldRules(); w.maxStep = _clampWorld($(this).val(), 1, 6, 1); $(this).val(w.maxStep); _saveWorld();
    });
    $(document).on('change', '#rpg-world-recent', function () {
        const w = getWorldRules(); w.recentMessages = _clampWorld($(this).val(), 2, 40, 12); $(this).val(w.recentMessages); _saveWorld();
    });
    $(document).on('change', '#rpg-world-spoiler', function () { getWorldRules().spoilerFree = $(this).prop('checked'); _saveWorld(); });
    $(document).on('change', '#rpg-world-inject', function () {
        getWorldRules().inject = $(this).prop('checked');
        $('.rpg-world-inject-sub').toggleClass('is-off', !$(this).prop('checked'));
        _saveWorld();
    });
    $(document).on('change', '#rpg-world-depth', function () {
        const w = getWorldRules(); w.depth = _clampWorld($(this).val(), 0, 20, 2); $(this).val(w.depth); _saveWorld();
    });
    $(document).on('change', '#rpg-world-role', function () { getWorldRules().role = String($(this).val() || 'system'); _saveWorld(); });
    $(document).on('change', '#rpg-world-debug', function () { getWorldRules().debug = $(this).prop('checked'); _saveWorld(); });
    // ── The Hub (docs/hub-plan.md D127) ──
    const _hubRules = () => { if (!extensionSettings.hub || typeof extensionSettings.hub !== 'object') extensionSettings.hub = {}; return extensionSettings.hub; };
    $(document).on('change', '#rpg-hub-world', function () { $(this).attr('data-world', String($(this).val() || '')); renderHubSettings(); });
    $(document).on('change', '#rpg-hub-card', function () {
        const worldId = String($('#rpg-hub-world').val() || '');
        const avatar = String($(this).val() || '');
        if (!worldId) return;
        const r = avatar ? bindCard(worldId, avatar) : { ok: unbindCard(worldId) || true };
        if (!r.ok) toastr.warning(r.reason === 'bound-elsewhere' ? `That card already narrates "${r.world}".` : `The card could not be bound (${r.reason}).`, 'The Hub', { timeOut: 5000 });
        renderHubSettings();
    });
    $(document).on('click', '#rpg-hub-make', async function () {
        const worldId = String($('#rpg-hub-world').val() || '');
        if (!worldId) return;
        const $b = $(this);
        $b.prop('disabled', true);
        try {
            const r = await makeNarratorCard(worldId);
            if (r.ok) toastr.success(`"${r.name}" narrates this world now.`, 'The Hub', { timeOut: 4000 });
            else toastr.warning(`The card could not be made: ${r.error || r.reason}`, 'The Hub', { timeOut: 7000 });
        } finally {
            $b.prop('disabled', false);
            renderHubSettings();
        }
    });
    // The world's scenes are the Atlas's (docs/long-shot-plan.md D193–D195): it opens on the world chosen above, whatever chat is in front.
    $(document).on('click', '#rpg-hub-open', function () {
        const worldId = String($('#rpg-hub-world').val() || '');
        import('./src/systems/ui/atlas.js').then(m => m.openAtlas({ worldId, tab: 'scenes' })).catch(err => console.error('[Dooms Tracker] The Atlas failed to load:', err));
    });
    $(document).on('click', '#rpg-hub-start', function () {
        const worldId = String($('#rpg-hub-world').val() || '');
        import('./src/systems/ui/atlas.js').then(m => m.openAtlas({ worldId, tab: 'scenes', start: true })).catch(err => console.error('[Dooms Tracker] The Atlas failed to load:', err));
    });
    // The count of repeated phrases at a scene's end (docs/long-shot-plan.md D179): off until switched on (D180).
    $(document).on('change', '#rpg-hub-style-law', function () { _hubRules().styleLaw = $(this).prop('checked'); saveSettings(); });
    // The length from which a scene's strip suggests a fresh chat (docs/long-shot-plan.md D181); the field shows what is in force (0 to 500).
    // The strip above a scene's chat (docs/long-shot-plan.md D200): off, the scene's options are in the Doom button's menu.
    $(document).on('change', '#rpg-hub-strip', function () { _hubRules().strip = $(this).prop('checked'); saveSettings(); onHubChatChanged(); });
    // A narrator card of its own for every scene (docs/long-shot-plan.md D209), or every scene a chat on the world's one card (D114).
    $(document).on('change', '#rpg-hub-scene-cards', function () { _hubRules().sceneCards = $(this).prop('checked'); saveSettings(); renderHubStatus(); window.dispatchEvent(new CustomEvent('dooms:hub-changed', { detail: { source: 'rules' } })); });
    $(document).on('change', '#rpg-hub-nudge', function () { _hubRules().nudgeAt = Number($(this).val()); $(this).val(hubConfig(extensionSettings).nudgeAt); saveSettings(); onHubChatChanged(); });
    window.addEventListener('dooms:hub-changed', () => { try { renderHubStatus(); } catch (e) { /* not mounted */ } });
    $(document).on('click', '#rpg-world-builder', function () {
        import('./src/systems/ui/worldBuilder.js').then(m => m.openWorldBuilder()).catch(err => console.error('[Dooms Tracker] World Builder failed to load:', err));
    });
    $(document).on('click', '#rpg-world-dashboard', function () {
        import('./src/systems/ui/atlas.js').then(m => m.openAtlas()).catch(err => console.error('[Dooms Tracker] The Atlas failed to load:', err));
    });
    $(document).on('click', '#rpg-world-advance', async function () {
        const $b = $(this);
        $b.prop('disabled', true);
        try {
            const r = await advanceNow({ reason: 'settings' });
            const text = describeAdvanceResult(r, { spoilerFree: liveWorldConfig(extensionSettings).spoilerFree });
            if (r.ok) toastr.success(text, 'Live World', { timeOut: 3000 });
            else toastr.warning(text, 'Live World', { timeOut: 7000 });
        } finally {
            $b.prop('disabled', false);
            renderLiveWorldStatus();    // not the full render: a value being typed in a field would be reset
        }
    });
    $(document).on('click', '#rpg-world-reseed', async function () {
        if (!isLiveWorldOn()) { toastr.info('Switch Live World on first.', 'Live World', { timeOut: 3000 }); return; }
        if (!getContext().chatId) { toastr.info('Open a chat first.', 'Live World', { timeOut: 3000 }); return; }
        const confirmed = await callGenericPopup('Throw this chat\'s world away and start it again as its world is built? The clocks, the last-seen places and the log of this chat are lost.', POPUP_TYPE.CONFIRM);
        if (confirmed !== POPUP_RESULT.AFFIRMATIVE) return;
        const r = await reseedWorld();
        if (!r.ok) toastr.warning(`The world was kept: ${r.error || 'the chosen pack could not be loaded.'}`, 'Live World', { timeOut: 7000 });
        renderLiveWorldSettings();
    });
    window.addEventListener(WORLD_CHANGED_EVENT, (ev) => {
        try {
            // a world saved, removed or chosen in the builder: the list of worlds; anything else: the status line alone
            if (ev && ev.detail && ev.detail.source === 'world') renderLiveWorldSettings(); else renderLiveWorldStatus();
        } catch (e) { /* non-fatal */ }
    });
    // ── Canon (docs/hooks-canon-plan.md D105–D112): the ledger's cadence and the block ──
    const _saveCanon = ({ reload = false } = {}) => {
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] Canon settings save failed', e); }
        if (reload) { try { onCanonChatChanged(); } catch (e) { console.warn('[Dooms Tracker] Canon reload failed', e); } }
        renderCanonSettings();
    };
    $(document).on('change', '#rpg-canon-enabled', function () {
        getCanonRules().enabled = $(this).prop('checked');
        _saveCanon({ reload: true });
        try { updatePortraitBar(); } catch (e) { /* the shelf's Canon page follows the switch */ }
    });
    $(document).on('change', '#rpg-canon-every', function () { const c = getCanonRules(); c.every = _clampWorld($(this).val(), 1, 50, 8); $(this).val(c.every); _saveCanon(); });
    $(document).on('change', '#rpg-canon-recent', function () { const c = getCanonRules(); c.recentMessages = _clampWorld($(this).val(), 4, 60, 16); $(this).val(c.recentMessages); _saveCanon(); });
    $(document).on('change', '#rpg-canon-inject', function () { getCanonRules().inject = $(this).prop('checked'); _saveCanon(); });
    $(document).on('change', '#rpg-canon-depth', function () { const c = getCanonRules(); c.depth = _clampWorld($(this).val(), 0, 20, 3); $(this).val(c.depth); _saveCanon(); });
    $(document).on('change', '#rpg-canon-role', function () { getCanonRules().role = String($(this).val() || 'system'); _saveCanon(); });
    $(document).on('change', '#rpg-canon-max', function () { const c = getCanonRules(); c.maxChars = _clampWorld($(this).val(), 300, 6000, 1500); $(this).val(c.maxChars); _saveCanon(); });
    $(document).on('change', '#rpg-canon-debug', function () { getCanonRules().debug = $(this).prop('checked'); _saveCanon(); });
    $(document).on('click', '#rpg-canon-open', function () {
        if (!isCanonOn()) { toastr.info('Switch Canon on first.', 'Canon', { timeOut: 3000 }); return; }
        try { setShelfPage('canon'); } catch (e) { console.warn('[Dooms Tracker] the shelf could not open the Canon page', e); }
    });
    $(document).on('click', '#rpg-canon-update', async function () {
        const $b = $(this);
        $b.prop('disabled', true);
        try {
            const r = await updateCanon({ reason: 'manual' });
            const text = describeCanonResult(r);
            if (r.ok) toastr.success(text, 'Canon', { timeOut: 3000 }); else toastr.warning(text, 'Canon', { timeOut: 7000 });
        } finally {
            $b.prop('disabled', false);
            renderCanonStatus();
        }
    });
    $(document).on('click', '#rpg-canon-export', async function () {
        if (!isCanonOn()) { toastr.info('Switch Canon on first.', 'Canon', { timeOut: 3000 }); return; }
        const $b = $(this);
        $b.prop('disabled', true);
        try {
            const r = await exportCanonToLorebook();
            if (r.ok) toastr.success(`${r.written} line${r.written === 1 ? '' : 's'} written to the lorebook "${r.book}".`, 'Canon', { timeOut: 5000 });
            else toastr.warning(`Not exported: ${r.error}`, 'Canon', { timeOut: 7000 });
        } finally { $b.prop('disabled', false); }
    });
    $(document).on('click', '#rpg-canon-clear', async function () {
        if (!isCanonOn()) { toastr.info('Switch Canon on first.', 'Canon', { timeOut: 3000 }); return; }
        const confirmed = await callGenericPopup('Empty this chat\'s canon? Every line goes, yours included; the lorebook, if you exported one, is not touched.', POPUP_TYPE.CONFIRM);
        if (confirmed !== POPUP_RESULT.AFFIRMATIVE) return;
        if (clearCanon()) toastr.info('The ledger is empty.', 'Canon', { timeOut: 3000 });
        renderCanonStatus();
    });
    window.addEventListener(CANON_CHANGED_EVENT, () => { try { renderCanonStatus(); } catch (e) { /* non-fatal */ } });
    // ── Image Generation (docs/image-gen-plan.md): the source, the ComfyUI connection, the portrait rule ──
    const _saveImage = () => {
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] Image Generation settings save failed', e); }
        renderImageStatus();
        renderSceneStatus();
    };
    const _imgNum = (v, lo, hi, d, round = true) => { const n = round ? Math.round(Number(v)) : Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    $(document).on('change', '#rpg-img-source', function () {
        const id = String($(this).val() || 'sillytavern');
        getImageGenRules().source = IMAGE_SOURCES.some(o => o.id === id) ? id : 'sillytavern';
        _saveImage();
    });
    $(document).on('change', '#rpg-img-url', function () { getImageGenRules().comfy.url = String($(this).val() || '').trim().replace(/\/+$/, ''); $(this).val(imageGenConfig(extensionSettings).comfy.url); _saveImage(); });
    $(document).on('change', '#rpg-img-workflow', function () { getImageGenRules().comfy.workflow = String($(this).val() || '').trim(); _saveImage(); });
    $(document).on('click', '#rpg-img-workflow-refresh', async function () {
        try { renderSceneWorkflowPick(imageGenConfig(extensionSettings).comfy.workflow, await listWorkflows()); }
        catch (e) { toastr.error(`The workflow list did not come: ${e && e.message ? e.message : e}`, 'Image Generation', { timeOut: 6000 }); }
    });
    $(document).on('click', '#rpg-img-workflow-save', async function () {
        const text = String($('#rpg-img-workflow-paste').val() || '').trim();
        const name = String($('#rpg-img-workflow-name').val() || '').trim().replace(/[^\w .-]+/g, '') || 'DES Scene Moss';
        if (!text) { toastr.info('Paste the workflow JSON first.', 'Image Generation', { timeOut: 3000 }); return; }
        try {
            const file = await saveWorkflow(name.endsWith('.json') ? name : `${name}.json`, text);
            getImageGenRules().comfy.workflow = file;
            $('#rpg-img-workflow-paste').val('');
            renderSceneWorkflowPick(file, await listWorkflows().catch(() => null));
            _saveImage();
            toastr.success(`Saved as "${file}" and chosen.`, 'Image Generation', { timeOut: 4000 });
        } catch (e) {
            toastr.error(`Not saved: ${e && e.message ? e.message : e}`, 'Image Generation', { timeOut: 8000 });
        }
    });
    $(document).on('change', '#rpg-img-steps', function () { const r = getImageGenRules().comfy; r.steps = _imgNum($(this).val(), 1, 100, 25); $(this).val(r.steps); _saveImage(); });
    $(document).on('change', '#rpg-img-cfg', function () { const r = getImageGenRules().comfy; r.cfg = _imgNum($(this).val(), 0, 20, 2.5, false); $(this).val(r.cfg); _saveImage(); });
    $(document).on('change', '#rpg-img-sampler', function () { const r = getImageGenRules().comfy; r.sampler = String($(this).val() || '').trim() || 'er_sde'; $(this).val(r.sampler); _saveImage(); });
    $(document).on('change', '#rpg-img-scheduler', function () { const r = getImageGenRules().comfy; r.scheduler = String($(this).val() || '').trim() || 'simple'; $(this).val(r.scheduler); _saveImage(); });
    $(document).on('change', '#rpg-img-model', function () { getImageGenRules().comfy.model = String($(this).val() || '').trim(); _saveImage(); });
    $(document).on('change', '#rpg-img-clip', function () { getImageGenRules().comfy.clip = String($(this).val() || '').trim(); _saveImage(); });
    $(document).on('change', '#rpg-img-vae', function () { getImageGenRules().comfy.vae = String($(this).val() || '').trim(); _saveImage(); });
    $(document).on('change', '#rpg-img-timeout', function () { const r = getImageGenRules().comfy; r.timeoutSec = _imgNum($(this).val(), 20, 900, 180); $(this).val(r.timeoutSec); _saveImage(); });
    $(document).on('change', '#rpg-img-portrait-mode', function () {
        const id = String($(this).val() || 'off');
        getImageGenRules().portraits.mode = PORTRAIT_MODES.some(m => m.id === id) ? id : 'off';
        _saveImage();
    });
    $(document).on('change', '#rpg-img-portrait-size', function () { getImageGenRules().portraits.size = String($(this).val() || 'square'); _saveImage(); });
    $(document).on('change', '#rpg-img-portrait-preamble', function () { getImageGenRules().portraits.preamble = String($(this).val() || ''); _saveImage(); });
    $(document).on('change', '#rpg-img-portrait-negative', function () { getImageGenRules().portraits.negative = String($(this).val() || ''); _saveImage(); });
    $(document).on('change', '#rpg-img-portrait-notify', function () { getImageGenRules().portraits.notify = $(this).prop('checked'); _saveImage(); });
    $(document).on('change', '#rpg-img-portrait-loras', function () { const r = getImageGenRules().portraits; r.loras = parseLoraList($(this).val()); $(this).val(formatLoraList(r.loras)); _saveImage(); });
    $(document).on('change', '#rpg-img-place-auto', function () { getImageGenRules().places.auto = $(this).prop('checked'); _saveImage(); });
    $(document).on('change', '#rpg-img-place-size', function () { getImageGenRules().places.size = String($(this).val() || 'square'); _saveImage(); });
    $(document).on('change', '#rpg-img-place-preamble', function () { getImageGenRules().places.preamble = String($(this).val() || ''); _saveImage(); });
    $(document).on('change', '#rpg-img-place-negative', function () { getImageGenRules().places.negative = String($(this).val() || ''); _saveImage(); });
    $(document).on('click', '#rpg-img-test', async function () {
        const $b = $(this);
        $b.prop('disabled', true);
        try {
            const r = await testSource();
            if (Array.isArray(r.workflows) && r.workflows.length) renderSceneWorkflowPick(imageGenConfig(extensionSettings).comfy.workflow, r.workflows);
            toastr[r.ok ? 'success' : 'warning'](r.line, 'Image Generation', { timeOut: 10000 });
        } catch (e) {
            toastr.error(`No answer: ${e && e.message ? e.message : e}`, 'Image Generation', { timeOut: 10000 });
        } finally {
            $b.prop('disabled', false);
            renderImageStatus();
        }
    });
    // ── Scene pictures (the group on the Image Generation page) ──
    const _saveScene = () => {
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] Scene pictures settings save failed', e); }
        renderSceneStatus();
    };
    const _sceneNum = _imgNum;
    $(document).on('change', '#rpg-scene-enabled', function () {
        getSceneRules().enabled = $(this).prop('checked');
        $('.rpg-scene-sub').toggleClass('is-off', !$(this).prop('checked'));
        _saveScene();
    });
    $(document).on('change', '#rpg-scene-every', function () { const r = getSceneRules(); r.every = _sceneNum($(this).val(), 1, 50, 5); $(this).val(r.every); _saveScene(); });
    $(document).on('change', '#rpg-scene-window', function () { const r = getSceneRules(); r.window = _sceneNum($(this).val(), 2, 40, 12); $(this).val(r.window); _saveScene(); });
    $(document).on('change', '#rpg-scene-notify', function () { getSceneRules().notify = $(this).prop('checked'); _saveScene(); });
    $(document).on('change', '#rpg-scene-size', function () { getSceneRules().size = String($(this).val() || 'portrait'); _saveScene(); });
    $(document).on('change', '#rpg-scene-narrator', function () { getSceneRules().narrator = String($(this).val() || '').trim() || 'Narrator'; $(this).val(getSceneRules().narrator); _saveScene(); });
    $(document).on('change', '#rpg-scene-preamble', function () { getSceneRules().preamble = String($(this).val() || ''); _saveScene(); });
    $(document).on('change', '#rpg-scene-negative', function () { getSceneRules().negative = String($(this).val() || ''); _saveScene(); });
    $(document).on('change', '#rpg-scene-guide', function () { getSceneRules().guide = String($(this).val() || ''); _saveScene(); });
    // This chat's part (chat_metadata), saved with the chat.
    $(document).on('change', '#rpg-scene-loras', function () { setSceneLoras(parseLoraList($(this).val())); $(this).val(formatLoraList(getSceneState().loras)); try { saveChatDebounced(); } catch (e) { /* the next save carries it */ } });
    $(document).on('change', '#rpg-scene-identity', function () { setSceneIdentity(String($(this).val() || '')); try { saveChatDebounced(); } catch (e) { /* the next save carries it */ } });
    $(document).on('click', '#rpg-scene-now', async function () {
        const $b = $(this);
        $b.prop('disabled', true);
        try {
            const r = await illustrateNow({ reason: 'manual' });
            if (!r.ok && r.reason !== 'error') toastr.info({ off: 'Doom\'s Enhancement Suite is off.', disabled: 'Switch Scene pictures on first.', 'no-chat': 'Open a chat first.', running: 'A picture is already being made.', busy: 'The chat is busy; try again in a moment.', stale: 'The chat changed meanwhile.' }[r.reason] || `No picture: ${r.reason}`, 'Scene pictures', { timeOut: 4000 });
        } finally {
            $b.prop('disabled', false);
            renderSceneStatus();
        }
    });
    window.addEventListener(SCENE_CHANGED_EVENT, () => { try { renderSceneChatFields(); renderSceneStatus(); } catch (e) { /* non-fatal */ } });
    $(document).on('change', '#rpg-attr-notify', function () {
        getAttributesRules().notify = $(this).prop('checked');
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-send-tier', function () {
        getAttributesRules().sendTier = $(this).prop('checked');
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-suggest-new', function () {
        getAttributesRules().suggestNewSheets = $(this).prop('checked');
        _saveAttrs({ rerender: false });
    });
    $(document).on('change', '#rpg-attr-prof', function () {
        const a = getAttributesRules();
        a.proficiencyBonus = clampProficiency($(this).val());
        $(this).val(a.proficiencyBonus);
        _saveAttrs({ rerender: false });
    });
    $(document).on('blur', '.rpg-attr-skills', function () {
        const { entry } = _attrFromRow(this);
        if (!entry) return;
        const skills = normalizeSkills(String($(this).val() || '').split(','));
        if (skills.join('\u0000') === (entry.skills || []).join('\u0000')) { $(this).val(skills.join(', ')); return; }
        entry.skills = skills;
        _pruneSheets();
        _saveAttrs();
    });
    $(document).on('blur', '.rpg-attr-abbr', function () {
        const { entry } = _attrFromRow(this);
        if (!entry) return;
        const abbr = String($(this).val() || '').trim().toUpperCase().slice(0, 5)
            || String(entry.name || '').slice(0, 3).toUpperCase();
        if (abbr === entry.abbr) { $(this).val(abbr); return; }
        entry.abbr = abbr;
        _saveAttrs();
    });

    // Wording override. Empty string is meaningful (= use the bare option
    // list), so it's stored as '' rather than deleted. This one skips the
    // _saveRel repaint: the wording only ever reaches the prompt, so there's
    // nothing on screen to redraw, and repainting per keystroke would flicker
    // the portrait bar while typing. saveSettings is debounced internally.
    $(document).on('input', '#rpg-ws-relationship-prompt', function () {
        const pc = getRelationshipConfig();
        if (!pc) return;
        pc.relationships.prompt = String($(this).val() || '');
        try { saveSettings(); } catch (e) { console.warn('[Dooms Tracker] relationship save failed', e); }
        renderWorkshopRelationshipPreview();
    });

    $(document).on('change', '.rpg-st-custom-field-toggle', function () {
        const key = String($(this).data('fieldId') || '');
        const fields = extensionSettings.trackerConfig?.infoBox?.customFields;
        if (!Array.isArray(fields)) return;
        // Same id-or-name fallback the toggle was rendered with; matching on
        // id alone left fields that carry no id (imported presets) with a
        // toggle that flipped visually and did nothing.
        const field = fields.find(f => f && String(f.id ?? f.name) === key);
        if (!field) return;
        field.enabled = $(this).prop('checked');
        _saveSt();
        try { resetSceneHeaderCache(); updateChatSceneHeaders(); } catch (e) { /* non-fatal */ }
    });

    // Visibility toggles. showCharacters/showQuest have no infoBox widget
    // equivalent (their data comes from other trackers), so they don't sync.
    const _stToggles = [
        ['#rpg-st-show-time', 'showTime', 'time'],
        ['#rpg-st-show-date', 'showDate', 'date'],
        ['#rpg-st-show-location', 'showLocation', 'location'],
        ['#rpg-st-show-characters', 'showCharacters', null],
        ['#rpg-st-show-quest', 'showQuest', null],
        ['#rpg-st-show-events', 'showRecentEvents', 'recentEvents'],
        ['#rpg-st-show-moonphase', 'showMoonPhase', 'moonPhase'],
        ['#rpg-st-show-tension', 'showTension', 'tension'],
        ['#rpg-st-show-timesincerest', 'showTimeSinceRest', 'timeSinceRest'],
        ['#rpg-st-show-conditions', 'showConditions', 'conditions'],
        ['#rpg-st-show-terrain', 'showTerrain', 'terrain'],
        ['#rpg-st-show-weather', 'showWeather', 'weather'],
    ];
    for (const [selector, showKey, widgetKey] of _stToggles) {
        $(selector).on('change', function () {
            const v = $(this).prop('checked');
            _stSettings()[showKey] = v;
            if (widgetKey) _syncWidgetField(widgetKey, v);
            _saveSt();
        });
    }
    // Layout
    $('#rpg-st-layout').on('change', function () {
        _stSettings().layout = $(this).val();
        _saveSt();
        // Layout change requires full DOM rebuild (different HTML structures)
        resetSceneHeaderCache();
        updateChatSceneHeaders();
    });

    // Sizing sliders
    $('#rpg-st-font-size').on('input', function () {
        const v = parseInt($(this).val());
        _stSettings().fontSize = v;
        $('#rpg-st-font-size-value').text(v + '%');
        _saveSt();
    });
    $('#rpg-st-border-radius').on('input', function () {
        const v = parseInt($(this).val());
        _stSettings().borderRadius = v;
        $('#rpg-st-border-radius-value').text(v + 'px');
        _saveSt();
    });
    $('#rpg-st-padding').on('input', function () {
        const v = parseInt($(this).val());
        _stSettings().padding = v;
        $('#rpg-st-padding-value').text(v + 'px');
        _saveSt();
    });
    $('#rpg-st-border-width').on('input', function () {
        const v = parseInt($(this).val());
        _stSettings().borderWidth = v;
        $('#rpg-st-border-width-value').text(v + 'px');
        _saveSt();
    });

    // Color pickers
    $('#rpg-st-bg-color').on('input', function () { _stSettings().bgColor = $(this).val(); _saveSt(); });
    $('#rpg-st-border-color').on('input', function () { _stSettings().borderColor = $(this).val(); _saveSt(); });
    $('#rpg-st-accent-color').on('input', function () { _stSettings().accentColor = $(this).val(); _saveSt(); });
    $('#rpg-st-label-color').on('input', function () { _stSettings().labelColor = $(this).val(); _saveSt(); });
    $('#rpg-st-text-color').on('input', function () { _stSettings().textColor = $(this).val(); _saveSt(); });
    $('#rpg-st-badge-color').on('input', function () { _stSettings().charBadgeBg = $(this).val(); _saveSt(); });
    $('#rpg-st-quest-color').on('input', function () { _stSettings().questIconColor = $(this).val(); _saveSt(); });
    $('#rpg-st-quest-text-color').on('input', function () { _stSettings().questTextColor = $(this).val(); _saveSt(); });
    $('#rpg-st-events-color').on('input', function () { _stSettings().eventsTextColor = $(this).val(); _saveSt(); });

    // Opacity sliders
    $('#rpg-st-bg-opacity').on('input', function () {
        const v = parseInt($(this).val());
        _stSettings().bgOpacity = v;
        $('#rpg-st-bg-opacity-value').text(v + '%');
        _saveSt();
    });
    $('#rpg-st-border-opacity').on('input', function () {
        const v = parseInt($(this).val());
        _stSettings().borderOpacity = v;
        $('#rpg-st-border-opacity-value').text(v + '%');
        _saveSt();
    });
    $('#rpg-st-badge-opacity').on('input', function () {
        const v = parseInt($(this).val());
        _stSettings().charBadgeOpacity = v;
        $('#rpg-st-badge-opacity-value').text(v + '%');
        _saveSt();
    });

    // Reset defaults
    $('#rpg-st-reset').on('click', function () {
        const defaults = {
            showTime: true, showDate: true, showLocation: true,
            showCharacters: true, showQuest: true, showRecentEvents: true,
            layout: 'grid',
            bgColor: '#e94560', bgOpacity: 8,
            borderColor: '#e94560', borderOpacity: 15,
            accentColor: '#e94560', labelColor: '#888888', textColor: '#d0d0d0',
            charBadgeBg: '#e94560', charBadgeOpacity: 12,
            questIconColor: '#f0c040', eventsTextColor: '#999999',
            fontSize: 82, borderRadius: 8, padding: 10, borderWidth: 3,
            themeControlled: false,
        };
        extensionSettings.sceneTracker = { ...defaults };
        $('#rpg-st-theme-controlled').prop('checked', false);
        _updateStThemeControlledUI(false);
        // Update all inputs
        $('#rpg-st-show-time').prop('checked', true);
        $('#rpg-st-show-date').prop('checked', true);
        $('#rpg-st-show-location').prop('checked', true);
        $('#rpg-st-show-characters').prop('checked', true);
        $('#rpg-st-show-quest').prop('checked', true);
        $('#rpg-st-show-events').prop('checked', true);
        $('#rpg-st-show-moonphase').prop('checked', false);
        $('#rpg-st-show-tension').prop('checked', false);
        $('#rpg-st-show-timesincerest').prop('checked', false);
        $('#rpg-st-show-conditions').prop('checked', false);
        $('#rpg-st-show-terrain').prop('checked', false);
        $('#rpg-st-layout').val('grid');
        $('#rpg-st-font-size').val(82); $('#rpg-st-font-size-value').text('82%');
        $('#rpg-st-border-radius').val(8); $('#rpg-st-border-radius-value').text('8px');
        $('#rpg-st-padding').val(10); $('#rpg-st-padding-value').text('10px');
        $('#rpg-st-border-width').val(3); $('#rpg-st-border-width-value').text('3px');
        $('#rpg-st-bg-color').val('#e94560');
        $('#rpg-st-bg-opacity').val(8); $('#rpg-st-bg-opacity-value').text('8%');
        $('#rpg-st-border-color').val('#e94560');
        $('#rpg-st-border-opacity').val(15); $('#rpg-st-border-opacity-value').text('15%');
        $('#rpg-st-accent-color').val('#e94560');
        $('#rpg-st-label-color').val('#888888');
        $('#rpg-st-text-color').val('#d0d0d0');
        $('#rpg-st-badge-color').val('#e94560');
        $('#rpg-st-badge-opacity').val(12); $('#rpg-st-badge-opacity-value').text('12%');
        $('#rpg-st-quest-color').val('#f0c040');
        $('#rpg-st-quest-text-color').val('#f0c040');
        $('#rpg-st-events-color').val('#999999');
        _saveSt();
        updateChatSceneHeaders();
    });

    // ── Bunny Mo Integration ──
    // No toggle — integration is always on. injectFullSheetButtons fires
    // per-message in the CHARACTER_MESSAGE_RENDERED handler, plus once at
    // boot below to catch existing chat messages on first load.
    setTimeout(() => injectFullSheetButtons(), 100);

    // ── Doom Counter customization ──
    // ── Inline Banners ──
    const _ibSettings = () => {
        if (!extensionSettings.inlineBanners) extensionSettings.inlineBanners = {};
        return extensionSettings.inlineBanners;
    };

    $('#rpg-ib-toggle').on('change', function () {
        _ibSettings().enabled = $(this).prop('checked');
        $('#rpg-ib-badge').text($(this).prop('checked') ? 'on' : 'off');
        $('#rpg-ib-options').toggle($(this).prop('checked'));
        saveSettings();
        updateChatSceneHeaders();
    });

    $('#rpg-ib-style').on('change', function () {
        _ibSettings().style = $(this).val();
        saveSettings();
        updateChatSceneHeaders();
    });

    // ── Doom Counter ──
    const _dcSettings = () => {
        if (!extensionSettings.doomCounter) extensionSettings.doomCounter = {};
        return extensionSettings.doomCounter;
    };

    $('#rpg-toggle-doom-counter').on('change', function () {
        _dcSettings().enabled = $(this).prop('checked');
        saveSettings();
        $('#rpg-dc-badge').text($(this).prop('checked') ? 'on' : 'off');
        $('#rpg-dc-options').toggle($(this).prop('checked'));
        updateDoomCounterUI();
    });

    $('#rpg-dc-ceiling').on('input', function () {
        const v = parseInt($(this).val());
        _dcSettings().lowTensionCeiling = v;
        $('#rpg-dc-ceiling-value').text(`1-${v}`);
        saveSettings();
    });

    $('#rpg-dc-threshold').on('input', function () {
        const v = parseInt($(this).val());
        _dcSettings().lowTensionThreshold = v;
        $('#rpg-dc-threshold-value').text(v);
        $('#rpg-dc-streak-max').text(v);
        saveSettings();
    });

    $('#rpg-dc-countdown').on('input', function () {
        const v = parseInt($(this).val());
        _dcSettings().countdownLength = v;
        $('#rpg-dc-countdown-value').text(v);
        saveSettings();
    });

    $('#rpg-dc-choices').on('change', function () {
        _dcSettings().twistChoiceCount = parseInt($(this).val());
        saveSettings();
    });

    $('#rpg-dc-trap-mode').on('change', function () {
        _dcSettings().trapMode = $(this).prop('checked');
        saveSettings();
        updateDoomCounterUI();
        updateChatSceneHeaders();
    });

    // ── Advanced section toggle ──
    $('.rpg-dc-advanced-toggle').on('click', function () {
        const $body = $('.rpg-dc-advanced-body');
        const $chevron = $(this).find('.rpg-dc-advanced-chevron');
        $body.slideToggle(200);
        $chevron.toggleClass('fa-chevron-down fa-chevron-up');
    });

    // ── Advanced: Context Messages ──
    $('#rpg-dc-context-messages').on('input', function () {
        const v = parseInt($(this).val());
        _dcSettings().twistContextMessages = v;
        $('#rpg-dc-context-messages-value').text(v);
        saveSettings();
    });

    // ── Advanced: Message Truncation ──
    $('#rpg-dc-msg-truncation').on('input', function () {
        const v = parseInt($(this).val());
        _dcSettings().twistMessageTruncation = v;
        $('#rpg-dc-msg-truncation-value').text(v);
        saveSettings();
    });

    // ── Advanced: Twist Injection Depth ──
    $('#rpg-dc-injection-depth').on('input', function () {
        const v = parseInt($(this).val());
        _dcSettings().twistInjectionDepth = v;
        $('#rpg-dc-injection-depth-value').text(v);
        saveSettings();
    });

    $('#rpg-dc-debug-display').on('change', function () {
        const isDebug = $(this).prop('checked');
        _dcSettings().debugDisplay = isDebug;
        saveSettings();
        updateChatSceneHeaders();
        // Expand threshold slider range to 0 in debug mode for quick testing
        const $slider = $('#rpg-dc-threshold');
        if (isDebug) {
            $slider.attr('min', 0);
        } else {
            $slider.attr('min', 3);
            // Clamp value back up if it was set below 3
            const cur = parseInt($slider.val());
            if (cur < 3) {
                $slider.val(3);
                _dcSettings().lowTensionThreshold = 3;
                $('#rpg-dc-threshold-value').text(3);
                $('#rpg-dc-streak-max').text(3);
                saveSettings();
            }
        }
    });

    $('#rpg-dc-trigger-now').on('click', function () {
        triggerDoomCounter().catch(err => console.error('[Doom Counter] Manual trigger failed:', err));
    });

    $('#rpg-dc-reset').on('click', function () {
        resetCounters();
        saveChatData();
        updateDoomCounterUI();
        toastr.info('Doom Counter reset.', '', { timeOut: 2000 });
    });

    // ── Knives (per-chat toggle; the knives themselves live on character
    //    cards in the Character Workshop) ──
    $('#rpg-dc-knives-enabled').on('change', function () {
        setDoomKnivesEnabled($(this).prop('checked'));
    });

    // NOTE: Name Ban handlers removed — feature superseded by Character
    // Aliases (Character Workshop → Identity → Aliases).

    // ── Chat Bubbles & Info Panel customization ──
    const _cbSettings = () => {
        if (!extensionSettings.chatBubbleSettings) extensionSettings.chatBubbleSettings = {};
        return extensionSettings.chatBubbleSettings;
    };
    const _saveCb = () => { saveSettings(); applyChatBubbleSettings(); };
    const _saveCbRerender = () => { _saveCb(); revertAllChatBubbles(); applyAllChatBubbles(); };

    // Bubble mode selector
    $('#rpg-cb-bubble-mode').on('change', function () {
        const oldMode = extensionSettings.chatBubbleMode;
        // Doom Scroll is a choice in this list but its own setting (src/systems/doomScroll/boot.js): while it is on, the older bubbles are off.
        const newMode = chooseBubbleStyle($(this).val());
        if (newMode !== oldMode) onChatBubbleModeChanged(oldMode, newMode);
        $('#rpg-cb-badge').text(bubbleChoice() === 'off' ? 'off' : bubbleChoice() === 'doomscroll' ? 'Doom Scroll' : bubbleChoice());
    });

    // Bubble appearance toggles
    $('#rpg-cb-show-avatars').on('change', function () {
        _cbSettings().showAvatars = $(this).prop('checked');
        _saveCb();
        const show = $(this).prop('checked');
        document.querySelectorAll('.dooms-bubbles').forEach(el => {
            el.classList.toggle('dooms-bubbles--no-avatars', !show);
        });
    });
    $('#rpg-cb-skip-styled-divs').on('change', function () {
        _cbSettings().skipStyledDivs = $(this).prop('checked');
        _saveCbRerender();
    });
    $('#rpg-cb-show-author-names').on('change', function () { _cbSettings().showAuthorNames = $(this).prop('checked'); _saveCbRerender(); });
    $('#rpg-cb-show-narrator-label').on('change', function () { _cbSettings().showNarratorLabel = $(this).prop('checked'); _saveCbRerender(); });
    $('#rpg-cb-narrator-italic').on('change', function () { _cbSettings().narratorItalic = $(this).prop('checked'); _saveCb(); });
    $('#rpg-cb-hide-st-avatar').on('change', function () {
        _cbSettings().hideStAvatar = $(this).prop('checked');
        _saveCb();
        document.body.classList.toggle('dooms-hide-st-avatar', $(this).prop('checked'));
    });

    // Bubble color pickers
    $('#rpg-cb-narrator-color').on('input', function () { _cbSettings().narratorTextColor = $(this).val(); _saveCb(); });
    $('#rpg-cb-unknown-color').on('input', function () { _cbSettings().unknownSpeakerColor = $(this).val(); _saveCb(); });
    $('#rpg-cb-accent-color').on('input', function () { _cbSettings().accentColor = $(this).val(); _saveCb(); });
    $('#rpg-cb-bg-tint').on('input', function () { _cbSettings().backgroundTint = $(this).val(); _saveCb(); });

    // Bubble opacity/sizing sliders
    $('#rpg-cb-bg-opacity').on('input', function () {
        const v = parseInt($(this).val());
        _cbSettings().backgroundOpacity = v;
        $('#rpg-cb-bg-opacity-value').text(v + '%');
        _saveCb();
    });
    $('#rpg-cb-font-size').on('input', function () {
        const v = parseInt($(this).val());
        _cbSettings().fontSize = v;
        $('#rpg-cb-font-size-value').text(v + '%');
        _saveCb();
    });
    $('#rpg-cb-avatar-size').on('input', function () {
        const v = parseInt($(this).val());
        _cbSettings().avatarSize = v;
        $('#rpg-cb-avatar-size-value').text(v + 'px');
        _saveCb();
    });
    $('#rpg-cb-border-radius').on('input', function () {
        const v = parseInt($(this).val());
        _cbSettings().borderRadius = v;
        $('#rpg-cb-border-radius-value').text(v + 'px');
        _saveCb();
    });
    $('#rpg-cb-spacing').on('input', function () {
        const v = parseInt($(this).val());
        _cbSettings().spacing = v;
        $('#rpg-cb-spacing-value').text(v + 'px');
        _saveCb();
    });

    // Reset defaults button (Chat Bubbles only)
    $('#rpg-cb-reset').on('click', function () {
        extensionSettings.chatBubbleSettings = {
            narratorTextColor: '#999999',
            unknownSpeakerColor: '#aaaaaa',
            accentColor: '#e94560',
            backgroundTint: '#1a1a2e',
            backgroundOpacity: 5,
            fontSize: 92,
            avatarSize: 40,
            borderRadius: 6,
            spacing: 12,
            showAvatars: true,
            skipStyledDivs: true,
            showAuthorNames: true,
            showNarratorLabel: true,
            narratorItalic: true,
            hideStAvatar: false,
        };
        document.body.classList.remove('dooms-hide-st-avatar');
        // Update all inputs to defaults
        loadChatBubbleSettingsUI();
        _saveCb();
        revertAllChatBubbles();
        applyAllChatBubbles();
    });


    $('#rpg-toggle-thoughts-in-chat').on('change', function () {
        extensionSettings.showThoughtsInChat = $(this).prop('checked');
        saveSettings();
        updateChatThoughts();
    });

    $('#rpg-toggle-tracker-json-in-chat').on('change', function () {
        extensionSettings.showTrackerJsonInChat = $(this).prop('checked');
        saveSettings();
        // Sync-style sweep adds or removes the dropdowns immediately.
        updateTrackerJsonDropdowns();
    });
    // ── Feature pill toggles ──
    $('#rpg-toggle-html-prompt').on('change', function () {
        extensionSettings.enableHtmlPrompt = $(this).prop('checked');
        saveSettings();
    });
    $('#rpg-toggle-dialogue-coloring').on('change', function () {
        extensionSettings.enableDialogueColoring = $(this).prop('checked');
        saveSettings();
    });
    $('#rpg-toggle-dynamic-weather').on('change', function () {
        extensionSettings.enableDynamicWeather = $(this).prop('checked');
        saveSettings();
        toggleDynamicWeather(extensionSettings.enableDynamicWeather);
    });
    $('#rpg-toggle-narrator').on('change', function () {
        extensionSettings.narratorMode = $(this).prop('checked');
        saveSettings();
    });
    $('#rpg-skip-guided-mode').on('change', function () {
        extensionSettings.skipInjectionsForGuided = String($(this).val());
        saveSettings();
    });
    // Connection Profile dropdown
    $('#rpg-connection-profile').on('change', function () {
        extensionSettings.connectionProfile = String($(this).val());
        saveSettings();
    });
    // ── History Persistence settings ──
    $('#rpg-toggle-history-persistence').on('change', function () {
        if (!extensionSettings.historyPersistence) {
            extensionSettings.historyPersistence = { enabled: false, messageCount: 5, injectionPosition: 'assistant_message_end', sendAllEnabledOnRefresh: false };
        }
        extensionSettings.historyPersistence.enabled = $(this).prop('checked');
        saveSettings();
    });
    $('#rpg-history-message-count').on('change', function () {
        if (!extensionSettings.historyPersistence) {
            extensionSettings.historyPersistence = { enabled: false, messageCount: 5, injectionPosition: 'assistant_message_end', sendAllEnabledOnRefresh: false };
        }
        extensionSettings.historyPersistence.messageCount = parseInt(String($(this).val()));
        saveSettings();
    });
    $('#rpg-history-injection-position').on('change', function () {
        if (!extensionSettings.historyPersistence) {
            extensionSettings.historyPersistence = { enabled: false, messageCount: 5, injectionPosition: 'assistant_message_end', sendAllEnabledOnRefresh: false };
        }
        extensionSettings.historyPersistence.injectionPosition = String($(this).val());
        saveSettings();
    });
    $('#rpg-toggle-send-all-on-refresh').on('change', function () {
        if (!extensionSettings.historyPersistence) {
            extensionSettings.historyPersistence = { enabled: false, messageCount: 5, injectionPosition: 'assistant_message_end', sendAllEnabledOnRefresh: false };
        }
        extensionSettings.historyPersistence.sendAllEnabledOnRefresh = $(this).prop('checked');
        saveSettings();
    });
    // ── Lorebook Manager settings ──
    $('#rpg-toggle-lorebook').on('change', async function () {
        if (!extensionSettings.lorebook) {
            extensionSettings.lorebook = { enabled: true, campaigns: {}, campaignOrder: [], collapsedCampaigns: [], expandedBooks: [], lastActiveTab: 'all', lastFilter: 'all', lastSearch: '' };
        }
        extensionSettings.lorebook.enabled = $(this).prop('checked');
        $('#rpg-lb-badge').text($(this).prop('checked') ? 'on' : 'off');
        saveSettings();
        // Turning the Lore Library off while a campaign is active would leave
        // the character stores swapped with no UI to switch them back.
        if (!extensionSettings.lorebook.enabled && extensionSettings.lorebook.activeCampaignId) {
            try {
                const { setActiveCampaign } = await import('./src/systems/lorebook/campaignManager.js');
                await setActiveCampaign(null);
            } catch (e) {
                console.warn('[Dooms Tracker] could not deactivate the campaign', e);
            }
        }
    });
    // Auto-link books by character name (autoLink.js). Turning it on runs a
    // sync straight away so matching books for the current cast light up.
    $('#rpg-toggle-lorebook-autolink').on('change', async function () {
        if (!extensionSettings.lorebook) {
            extensionSettings.lorebook = { enabled: true, campaigns: {}, campaignOrder: [], collapsedCampaigns: [], expandedBooks: [], lastActiveTab: 'all', lastFilter: 'all', lastSearch: '' };
        }
        extensionSettings.lorebook.autoLinkByName = $(this).prop('checked');
        saveSettings();
        if (extensionSettings.lorebook.autoLinkByName) {
            try {
                const { syncAutoLinkedLorebooks } = await import('./src/systems/lorebook/autoLink.js');
                await syncAutoLinkedLorebooks();
            } catch (e) {
                console.warn('[DES AutoLink] sync failed', e);
            }
        }
    });
    $('#rpg-open-lorebook').on('click', async function () {
        const { getLorebookModal } = await import('./src/systems/ui/lorebookModal.js');
        const modal = getLorebookModal();
        if (modal) modal.open();
    });
    // ── Theme selection ──
    $('#rpg-theme-select').on('change', function () {
        const theme = String($(this).val());
        extensionSettings.theme = theme;
        saveSettings();
        applyTheme();
        toggleCustomColors();
        updateSettingsPopupTheme(getSettingsModal());
        updateChatThoughts();
        // Update badge
        $('#rpg-theme-badge').text(theme);
        // Re-render scene tracker if theme-controlled colors are active
        if (extensionSettings.sceneTracker?.themeControlled) {
            applySceneTrackerSettings();
            updateChatSceneHeaders();
        }
    });
    // ── UI setup (shapes and type; colours still come from the theme) ──
    $('#rpg-ui-setup-select').on('change', function () {
        extensionSettings.uiSetup = String($(this).val());
        saveSettings();
        applyTheme();
    });
    // ── Setup background (a SillyTavern background painted for the setup) ──
    $('#rpg-toggle-setup-background').on('change', function () {
        extensionSettings.uiSetupBackground = $(this).prop('checked');
        saveSettings();
        applyTheme();
    });
    // ── Enhanced composer (SillyTavern's message box re-hosted in two tiers) ──
    $('#rpg-toggle-ui-composer').on('change', function () {
        extensionSettings.uiComposer = $(this).prop('checked');
        saveSettings();
        applyTheme();
    });
    // ── Settings window layout: rail or strip ──
    $('#rpg-settings-layout-select').on('change', async function () {
        extensionSettings.settingsLayout = String($(this).val());
        saveSettings();
        const { applySettingsLayout } = await import('./src/systems/ui/settingsRail.js');
        applySettingsLayout();
    });
    // ── Animations toggle ──
    $('#rpg-toggle-animations').on('change', function () {
        extensionSettings.enableAnimations = $(this).prop('checked');
        saveSettings();
        toggleAnimations();
    });
    // ── Theme Controls Scene Tracker toggle ──
    $('#rpg-st-theme-controlled').on('change', function () {
        const controlled = $(this).prop('checked');
        extensionSettings.sceneTracker.themeControlled = controlled;
        saveSettings();
        _updateStThemeControlledUI(controlled);
        applySceneTrackerSettings();
        updateChatSceneHeaders();
    });
    // Custom color pickers
    $('#rpg-custom-bg').on('change', function () {
        extensionSettings.customColors.bg = String($(this).val());
        saveSettings();
        if (extensionSettings.theme === 'custom') {
            applyCustomTheme();
            applyUiSetup(); // the UI setup and its background read the custom palette too
            updateSettingsPopupTheme(getSettingsModal()); // Update popup theme instantly
            updateChatThoughts(); // Update thought bubbles
        }
    });
    $('#rpg-custom-bg-opacity').on('input', function () {
        const opacity = Number($(this).val());
        extensionSettings.customColors.bgOpacity = opacity;
        $('#rpg-custom-bg-opacity-value').text(opacity + '%');
        if (extensionSettings.theme === 'custom') {
            applyCustomTheme();
            applyUiSetup(); // the UI setup and its background read the custom palette too
            updateSettingsPopupTheme(getSettingsModal());
            updateChatThoughts();
        }
    }).on('change', function () {
        saveSettings();
    });
    $('#rpg-custom-accent').on('change', function () {
        extensionSettings.customColors.accent = String($(this).val());
        saveSettings();
        if (extensionSettings.theme === 'custom') {
            applyCustomTheme();
            applyUiSetup(); // the UI setup and its background read the custom palette too
            updateSettingsPopupTheme(getSettingsModal()); // Update popup theme instantly
            updateChatThoughts(); // Update thought bubbles
        }
    });
    $('#rpg-custom-accent-opacity').on('input', function () {
        const opacity = Number($(this).val());
        extensionSettings.customColors.accentOpacity = opacity;
        $('#rpg-custom-accent-opacity-value').text(opacity + '%');
        if (extensionSettings.theme === 'custom') {
            applyCustomTheme();
            applyUiSetup(); // the UI setup and its background read the custom palette too
            updateSettingsPopupTheme(getSettingsModal());
            updateChatThoughts();
        }
    }).on('change', function () {
        saveSettings();
    });
    $('#rpg-custom-text').on('change', function () {
        extensionSettings.customColors.text = String($(this).val());
        saveSettings();
        if (extensionSettings.theme === 'custom') {
            applyCustomTheme();
            applyUiSetup(); // the UI setup and its background read the custom palette too
            updateSettingsPopupTheme(getSettingsModal()); // Update popup theme instantly
            updateChatThoughts(); // Update thought bubbles
        }
    });
    $('#rpg-custom-text-opacity').on('input', function () {
        const opacity = Number($(this).val());
        extensionSettings.customColors.textOpacity = opacity;
        $('#rpg-custom-text-opacity-value').text(opacity + '%');
        if (extensionSettings.theme === 'custom') {
            applyCustomTheme();
            applyUiSetup(); // the UI setup and its background read the custom palette too
            updateSettingsPopupTheme(getSettingsModal());
            updateChatThoughts();
        }
    }).on('change', function () {
        saveSettings();
    });
    $('#rpg-custom-highlight').on('change', function () {
        extensionSettings.customColors.highlight = String($(this).val());
        saveSettings();
        if (extensionSettings.theme === 'custom') {
            applyCustomTheme();
            applyUiSetup(); // the UI setup and its background read the custom palette too
            updateSettingsPopupTheme(getSettingsModal()); // Update popup theme instantly
            updateChatThoughts(); // Update thought bubbles
        }
    });
    $('#rpg-custom-highlight-opacity').on('input', function () {
        const opacity = Number($(this).val());
        extensionSettings.customColors.highlightOpacity = opacity;
        $('#rpg-custom-highlight-opacity-value').text(opacity + '%');
        if (extensionSettings.theme === 'custom') {
            applyCustomTheme();
            applyUiSetup(); // the UI setup and its background read the custom palette too
            updateSettingsPopupTheme(getSettingsModal());
            updateChatThoughts();
        }
    }).on('change', function () {
        saveSettings();
    });
    // External API settings event handlers
    $('#rpg-external-base-url').on('change', function () {
        if (!extensionSettings.externalApiSettings) {
            extensionSettings.externalApiSettings = {
                baseUrl: '', apiKey: '', model: '', maxTokens: 8192, temperature: 0.7
            };
        }
        extensionSettings.externalApiSettings.baseUrl = String($(this).val()).trim();
        saveSettings();
    });
    $('#rpg-external-api-key').on('change', function () {
        // Securely store API key in localStorage instead of shared extension settings
        const apiKey = String($(this).val()).trim();
        localStorage.setItem('dooms_tracker_external_api_key', apiKey);
        // Ensure the externalApiSettings object exists, but don't store the key in it
        if (!extensionSettings.externalApiSettings) {
            extensionSettings.externalApiSettings = {
                baseUrl: '', model: '', maxTokens: 8192, temperature: 0.7
            };
            saveSettings();
        }
    });
    $('#rpg-external-model').on('change', function () {
        if (!extensionSettings.externalApiSettings) {
            extensionSettings.externalApiSettings = {
                baseUrl: '', apiKey: '', model: '', maxTokens: 8192, temperature: 0.7
            };
        }
        extensionSettings.externalApiSettings.model = String($(this).val()).trim();
        saveSettings();
    });
    $('#rpg-external-max-tokens').on('change', function () {
        if (!extensionSettings.externalApiSettings) {
            extensionSettings.externalApiSettings = {
                baseUrl: '', apiKey: '', model: '', maxTokens: 8192, temperature: 0.7
            };
        }
        extensionSettings.externalApiSettings.maxTokens = parseInt(String($(this).val()));
        saveSettings();
    });
    $('#rpg-external-temperature').on('change', function () {
        if (!extensionSettings.externalApiSettings) {
            extensionSettings.externalApiSettings = {
                baseUrl: '', apiKey: '', model: '', maxTokens: 8192, temperature: 0.7
            };
        }
        extensionSettings.externalApiSettings.temperature = parseFloat(String($(this).val()));
        saveSettings();
    });
    $('#rpg-toggle-api-key-visibility').on('click', function () {
        const $input = $('#rpg-external-api-key');
        const type = $input.attr('type') === 'password' ? 'text' : 'password';
        $input.attr('type', type);
        $(this).find('i').toggleClass('fa-eye fa-eye-slash');
    });
    $('#rpg-test-external-api').on('click', async function () {
        const $result = $('#rpg-external-api-test-result');
        const $btn = $(this);
        const originalText = $btn.html();
        $btn.html('<i class="fa-solid fa-spinner fa-spin"></i> Testing...').prop('disabled', true);
        $result.hide().removeClass('rpg-success-message rpg-error-message');
        try {
            const result = await testExternalAPIConnection();
            if (result.success) {
                $result.addClass('rpg-success-message')
                    .html(`<i class="fa-solid fa-check-circle"></i> ${result.message}`)
                    .slideDown();
                toastr.success(result.message);
            } else {
                $result.addClass('rpg-error-message')
                    .html(`<i class="fa-solid fa-exclamation-circle"></i> ${result.message}`)
                    .slideDown();
                toastr.error(result.message);
            }
        } catch (error) {
            $result.addClass('rpg-error-message')
                .html(`<i class="fa-solid fa-exclamation-circle"></i> Error: ${error.message}`)
                .slideDown();
        } finally {
            $btn.html(originalText).prop('disabled', false);
        }
    });
    // ── Initialize UI state ──
    // Stats → Vitals (rows generated from the sheet)
    try { renderVitalsSettings(); } catch (e) { console.warn('[Dooms Tracker] Vitals settings failed to render', e); }
    try { renderAttributesSettings(); } catch (e) { console.warn('[Dooms Tracker] Attributes settings failed to render', e); }
    try { renderInventorySettings(); } catch (e) { console.warn('[Dooms Tracker] Inventory settings failed to render', e); }
    try { renderBondsSettings(); } catch (e) { console.warn('[Dooms Tracker] Relationships settings failed to render', e); }
    try { renderLiveWorldSettings(); } catch (e) { console.warn('[Dooms Tracker] Live World settings failed to render', e); }
    try { renderCanonSettings(); } catch (e) { console.warn('[Dooms Tracker] Canon settings failed to render', e); }
    try { renderImageGenSettings(); } catch (e) { console.warn('[Dooms Tracker] Image Generation settings failed to render', e); }
    // Generation
    $('#rpg-generation-mode').val(extensionSettings.generationMode || 'together');
    $('#rpg-toggle-auto-update').prop('checked', extensionSettings.autoUpdate);
    $('#rpg-toggle-recover-tracker').prop('checked', extensionSettings.recoverMissingTracker !== false);
    $('#rpg-update-depth').val(extensionSettings.updateDepth);
    $('#rpg-toggle-narrator').prop('checked', extensionSettings.narratorMode);
    $('#rpg-skip-guided-mode').val(extensionSettings.skipInjectionsForGuided);
    populateConnectionProfileDropdown();
    updateGenerationModeUI();
    // Display
    $('#rpg-toggle-info-box').prop('checked', extensionSettings.showInfoBox);
    $('#rpg-toggle-performance-mode').prop('checked', !!extensionSettings.performanceMode);
    $('#rpg-toggle-mobile-quick-jump').prop('checked', extensionSettings.mobileQuickJumpEnabled !== false);
    $('#rpg-toggle-mobile-compose').prop('checked', !!extensionSettings.mobileComposeOverlay);
    $('#rpg-toggle-whats-new').prop('checked', !extensionSettings.whatsNewOptOut);
    $('#rpg-toggle-compact-prompts').prop('checked', extensionSettings.compactPrompts !== false);
    $('#rpg-toggle-thoughts').prop('checked', extensionSettings.showCharacterThoughts);
    $('#rpg-toggle-quests').prop('checked', extensionSettings.showQuests);
    // Lock Icons toggle removed — lock UI disabled until wired into scene tracker
    $('#rpg-toggle-portrait-bar').prop('checked', extensionSettings.showPortraitBar ?? true);
    $('#rpg-portrait-alignment').val(extensionSettings.portraitAlignment || 'left');
    $('#rpg-portrait-position').val(extensionSettings.portraitPosition || 'above');
    // Side-mode subordinate settings
    $('#rpg-pb-side-columns').val(String(extensionSettings.portraitSideColumns || 1));
    $('#rpg-pb-side-height').val(extensionSettings.portraitSideHeight === 'full' ? 'full' : 'auto');
    {
        const sideOpen = extensionSettings.portraitPosition === 'left' || extensionSettings.portraitPosition === 'right';
        $('#rpg-pb-side-options').toggle(sideOpen);
        try { applySideModeStyling(); } catch (e) { }
        // Relabel the alignment dropdown so side mode shows Top/Bottom.
        try { (window.__doomsRelabelAlignment || (() => { }))(sideOpen); } catch (e) { }
    }
    // Portrait Bar customization
    const pb = extensionSettings.portraitBarSettings || {};
    $('#rpg-pb-badge').text((extensionSettings.showPortraitBar ?? true) ? 'on' : 'off');
    $('#rpg-pb-show-header').prop('checked', pb.showHeader !== false);
    $('#rpg-pb-show-absent').prop('checked', pb.showAbsentCharacters !== false);
    $('#rpg-pb-show-user').prop('checked', extensionSettings.showUserInPCP === true);
    $('#rpg-pb-show-arrows').prop('checked', pb.showScrollArrows !== false);
    $('#rpg-pb-auto-import').prop('checked', extensionSettings.portraitAutoImport !== false);
    $('#rpg-pb-sync-expressions').prop('checked', extensionSettings.syncExpressionsToPresentCharacters === true);
    $('#rpg-expression-classifier-api').val(extensionSettings.expressionClassifierApi || 'local');
    $('#rpg-expression-batch-mode').prop('checked', extensionSettings.expressionBatchMode !== false);
    updatePortraitEnhancementSettingsVisibility();
    $('#rpg-pb-hide-default-expressions').prop('checked', extensionSettings.hideDefaultExpressionDisplay === true);
    $('#rpg-pb-show-expression-in-tooltip').prop('checked', extensionSettings.showExpressionInTooltip === true);
    // Hide the 'Open Character Roster' settings button when PCP is off —
    // the Workshop is part of the Present Characters Panel feature set.
    $('#rpg-open-character-roster').toggle(extensionSettings.showPortraitBar !== false);
    // Per-chat character tracking is always on now; force the setting
    // and the (hidden) toggle to true so legacy users with it off are
    // migrated and any code reading the toggle still gets a truthy value.
    if (extensionSettings.perChatCharacterTracking !== true) {
        extensionSettings.perChatCharacterTracking = true;
        try { saveSettings(); } catch (e) {}
    }
    $('#rpg-pb-card-width').val(pb.cardWidth ?? 110);
    $('#rpg-pb-card-width-value').text((pb.cardWidth ?? 110) + 'px');
    $('#rpg-pb-card-height').val(pb.cardHeight ?? 150);
    $('#rpg-pb-card-height-value').text((pb.cardHeight ?? 150) + 'px');
    $('#rpg-pb-card-gap').val(pb.cardGap ?? 8);
    $('#rpg-pb-card-gap-value').text((pb.cardGap ?? 8) + 'px');
    $('#rpg-pb-card-radius').val(pb.cardBorderRadius ?? 8);
    $('#rpg-pb-card-radius-value').text((pb.cardBorderRadius ?? 8) + 'px');
    $('#rpg-pb-bar-bg-color').val(pb.barBackground || '#000000');
    $('#rpg-pb-bar-bg-opacity').val(pb.barBackgroundOpacity ?? 20);
    $('#rpg-pb-bar-bg-opacity-value').text((pb.barBackgroundOpacity ?? 20) + '%');
    $('#rpg-pb-header-color').val(pb.headerColor || '#e94560');
    $('#rpg-pb-card-border-color').val(pb.cardBorderColor || '#ffffff');
    $('#rpg-pb-card-border-opacity').val(pb.cardBorderOpacity ?? 6);
    $('#rpg-pb-card-border-opacity-value').text((pb.cardBorderOpacity ?? 6) + '%');
    $('#rpg-pb-hover-glow-color').val(pb.hoverGlowColor || '#e94560');
    $('#rpg-pb-hover-glow-intensity').val(pb.hoverGlowIntensity ?? 12);
    $('#rpg-pb-hover-glow-intensity-value').text((pb.hoverGlowIntensity ?? 12) + 'px');
    $('#rpg-pb-speaking-color').val(pb.speakingPulseColor || '#e94560');
    $('#rpg-pb-name-opacity').val(pb.nameOverlayOpacity ?? 85);
    $('#rpg-pb-name-opacity-value').text((pb.nameOverlayOpacity ?? 85) + '%');
    $('#rpg-pb-absent-opacity').val(pb.absentOpacity ?? 45);
    $('#rpg-pb-absent-opacity-value').text((pb.absentOpacity ?? 45) + '%');
    applyPortraitBarSettings();
    $('#rpg-toggle-thoughts-in-chat').prop('checked', extensionSettings.showThoughtsInChat);
    $('#rpg-toggle-tracker-json-in-chat').prop('checked', !!extensionSettings.showTrackerJsonInChat);
    // Scene Tracker customization
    const st = extensionSettings.sceneTracker || {};
    $('#rpg-st-show-time').prop('checked', st.showTime !== false);
    $('#rpg-st-show-date').prop('checked', st.showDate !== false);
    $('#rpg-st-show-location').prop('checked', st.showLocation !== false);
    $('#rpg-st-show-characters').prop('checked', st.showCharacters !== false);
    $('#rpg-st-show-quest').prop('checked', st.showQuest !== false);
    $('#rpg-st-show-events').prop('checked', st.showRecentEvents !== false);
    $('#rpg-st-show-moonphase').prop('checked', st.showMoonPhase === true);
    $('#rpg-st-show-tension').prop('checked', st.showTension === true);
    $('#rpg-st-show-timesincerest').prop('checked', st.showTimeSinceRest === true);
    $('#rpg-st-show-conditions').prop('checked', st.showConditions === true);
    $('#rpg-st-show-terrain').prop('checked', st.showTerrain === true);
    $('#rpg-st-show-weather').prop('checked', st.showWeather === true);
    renderSceneCustomFieldToggles();
    renderWorkshopRelationships();
    $('#rpg-st-layout').val(st.layout || 'grid');
    $('#rpg-st-font-size').val(st.fontSize ?? 82);
    $('#rpg-st-font-size-value').text((st.fontSize ?? 82) + '%');
    $('#rpg-st-border-radius').val(st.borderRadius ?? 8);
    $('#rpg-st-border-radius-value').text((st.borderRadius ?? 8) + 'px');
    $('#rpg-st-padding').val(st.padding ?? 10);
    $('#rpg-st-padding-value').text((st.padding ?? 10) + 'px');
    $('#rpg-st-border-width').val(st.borderWidth ?? 3);
    $('#rpg-st-border-width-value').text((st.borderWidth ?? 3) + 'px');
    $('#rpg-st-bg-color').val(st.bgColor || '#e94560');
    $('#rpg-st-bg-opacity').val(st.bgOpacity ?? 8);
    $('#rpg-st-bg-opacity-value').text((st.bgOpacity ?? 8) + '%');
    $('#rpg-st-border-color').val(st.borderColor || '#e94560');
    $('#rpg-st-border-opacity').val(st.borderOpacity ?? 15);
    $('#rpg-st-border-opacity-value').text((st.borderOpacity ?? 15) + '%');
    $('#rpg-st-accent-color').val(st.accentColor || '#e94560');
    $('#rpg-st-label-color').val(st.labelColor || '#888888');
    $('#rpg-st-text-color').val(st.textColor || '#d0d0d0');
    $('#rpg-st-badge-color').val(st.charBadgeBg || '#e94560');
    $('#rpg-st-badge-opacity').val(st.charBadgeOpacity ?? 12);
    $('#rpg-st-badge-opacity-value').text((st.charBadgeOpacity ?? 12) + '%');
    $('#rpg-st-quest-color').val(st.questIconColor || '#f0c040');
    $('#rpg-st-quest-text-color').val(st.questTextColor || st.questIconColor || '#f0c040');
    $('#rpg-st-events-color').val(st.eventsTextColor || '#999999');
    applySceneTrackerSettings();
    // Feature pills
    $('#rpg-toggle-html-prompt').prop('checked', extensionSettings.enableHtmlPrompt);
    $('#rpg-toggle-dialogue-coloring').prop('checked', extensionSettings.enableDialogueColoring);
    $('#rpg-toggle-dynamic-weather').prop('checked', extensionSettings.enableDynamicWeather ?? true);
    // Theme
    $('#rpg-theme-select').val(extensionSettings.theme);
    $('#rpg-ui-setup-select').val(extensionSettings.uiSetup || 'classic');
    $('#rpg-settings-layout-select').val(extensionSettings.settingsLayout || 'rail');
    $('#rpg-toggle-setup-background').prop('checked', extensionSettings.uiSetupBackground !== false);
    $('#rpg-toggle-ui-composer').prop('checked', extensionSettings.uiComposer !== false);
    $('#rpg-theme-badge').text(extensionSettings.theme || 'default');
    $('#rpg-toggle-animations').prop('checked', extensionSettings.enableAnimations ?? true);
    // Theme Controls Scene Tracker
    const _tcst = extensionSettings.sceneTracker?.themeControlled ?? false;
    $('#rpg-st-theme-controlled').prop('checked', _tcst);
    _updateStThemeControlledUI(_tcst);
    // Custom colors
    $('#rpg-custom-bg').val(extensionSettings.customColors.bg);
    $('#rpg-custom-bg-opacity').val(extensionSettings.customColors.bgOpacity ?? 100);
    $('#rpg-custom-bg-opacity-value').text((extensionSettings.customColors.bgOpacity ?? 100) + '%');
    $('#rpg-custom-accent').val(extensionSettings.customColors.accent);
    $('#rpg-custom-accent-opacity').val(extensionSettings.customColors.accentOpacity ?? 100);
    $('#rpg-custom-accent-opacity-value').text((extensionSettings.customColors.accentOpacity ?? 100) + '%');
    $('#rpg-custom-text').val(extensionSettings.customColors.text);
    $('#rpg-custom-text-opacity').val(extensionSettings.customColors.textOpacity ?? 100);
    $('#rpg-custom-text-opacity-value').text((extensionSettings.customColors.textOpacity ?? 100) + '%');
    $('#rpg-custom-highlight').val(extensionSettings.customColors.highlight);
    $('#rpg-custom-highlight-opacity').val(extensionSettings.customColors.highlightOpacity ?? 100);
    $('#rpg-custom-highlight-opacity-value').text((extensionSettings.customColors.highlightOpacity ?? 100) + '%');
    // External API
    if (extensionSettings.externalApiSettings) {
        $('#rpg-external-base-url').val(extensionSettings.externalApiSettings.baseUrl || '');
        const storedApiKey = localStorage.getItem('dooms_tracker_external_api_key') || '';
        $('#rpg-external-api-key').val(storedApiKey);
        $('#rpg-external-model').val(extensionSettings.externalApiSettings.model || '');
        $('#rpg-external-max-tokens').val(extensionSettings.externalApiSettings.maxTokens || 8192);
        $('#rpg-external-temperature').val(extensionSettings.externalApiSettings.temperature ?? 0.7);
    }
    // History Persistence
    const hp = extensionSettings.historyPersistence || {};
    $('#rpg-toggle-history-persistence').prop('checked', hp.enabled || false);
    $('#rpg-history-message-count').val(hp.messageCount ?? 5);
    $('#rpg-history-injection-position').val(hp.injectionPosition || 'assistant_message_end');
    $('#rpg-toggle-send-all-on-refresh').prop('checked', hp.sendAllEnabledOnRefresh || false);
    // Lorebook Manager
    const lbEnabled = extensionSettings.lorebook?.enabled ?? true;
    $('#rpg-toggle-lorebook').prop('checked', lbEnabled);
    $('#rpg-lb-badge').text(lbEnabled ? 'on' : 'off');
    $('#rpg-toggle-lorebook-autolink').prop('checked', extensionSettings.lorebook?.autoLinkByName !== false);
    // Bunny Mo Integration — always on, no toggle/badge to initialize.

    // Inline Banners
    const ib = extensionSettings.inlineBanners || {};
    $('#rpg-ib-toggle').prop('checked', ib.enabled || false);
    $('#rpg-ib-badge').text(ib.enabled ? 'on' : 'off');
    $('#rpg-ib-options').toggle(ib.enabled || false);
    $('#rpg-ib-style').val(ib.style || 'cinematic');

    // Doom Counter
    const dc = extensionSettings.doomCounter || {};
    $('#rpg-toggle-doom-counter').prop('checked', dc.enabled || false);
    $('#rpg-dc-badge').text(dc.enabled ? 'on' : 'off');
    $('#rpg-dc-options').toggle(dc.enabled || false);
    $('#rpg-dc-ceiling').val(dc.lowTensionCeiling || 4);
    $('#rpg-dc-ceiling-value').text(`1-${dc.lowTensionCeiling || 4}`);
    $('#rpg-dc-threshold').attr('min', dc.debugDisplay ? 0 : 3).val(dc.lowTensionThreshold || 5);
    $('#rpg-dc-threshold-value').text(dc.lowTensionThreshold || 5);
    $('#rpg-dc-streak-max').text(dc.lowTensionThreshold || 5);
    $('#rpg-dc-countdown').val(dc.countdownLength || 3);
    $('#rpg-dc-countdown-value').text(dc.countdownLength || 3);
    $('#rpg-dc-choices').val(dc.twistChoiceCount || 3);
    $('#rpg-dc-context-messages').val(dc.twistContextMessages || 15);
    $('#rpg-dc-context-messages-value').text(dc.twistContextMessages || 15);
    $('#rpg-dc-msg-truncation').val(dc.twistMessageTruncation || 1200);
    $('#rpg-dc-msg-truncation-value').text(dc.twistMessageTruncation || 1200);
    $('#rpg-dc-injection-depth').val(dc.twistInjectionDepth || 0);
    $('#rpg-dc-injection-depth-value').text(dc.twistInjectionDepth || 0);
    $('#rpg-dc-trap-mode').prop('checked', dc.trapMode || false);
    $('#rpg-dc-debug-display').prop('checked', dc.debugDisplay || false);
    updateDoomCounterUI();
    // (Doom Counter toast listener is registered eagerly in initUI — it must
    // work before the settings UI has ever been opened.)

    // NOTE: Name Ban settings init removed — feature superseded by Character Aliases.

    // ── Doom Button (FAB) ──
    if (!extensionSettings.fab || typeof extensionSettings.fab !== 'object') {
        extensionSettings.fab = { bypassFlyout: false, hiddenButtons: [] };
    }
    if (typeof extensionSettings.fab.hidden !== 'boolean') extensionSettings.fab.hidden = false;
    // There is always a way in (D58): the bar hides only while the button shows, the button hides only while the bar shows.
    const syncDoomButtonRows = () => {
        $('#rpg-toggle-fab-shown').prop('checked', !extensionSettings.fab.hidden);
        $('#rpg-toggle-hide-st-topbar').prop('checked', !!extensionSettings.fab.hideStTopBar).prop('disabled', !!extensionSettings.fab.hidden)
            .closest('.rpg-setting-row').toggleClass('is-off', !!extensionSettings.fab.hidden);
        if (typeof window.__doomsFabPopulateToggles === 'function') window.__doomsFabPopulateToggles();
    };
    wireMobileSettings($);    // the Mobile tab: Doom Scroll's gestures and the phone's Back
    $('#rpg-toggle-fab-bypass').prop('checked', !!extensionSettings.fab.bypassFlyout);
    $('#rpg-toggle-fab-bypass').off('change.fab').on('change.fab', function () {
        extensionSettings.fab.bypassFlyout = $(this).prop('checked');
        saveSettings();
        onHubChatChanged();    // with no fly-out to hold a scene's options, the bar above its chat shows (D200)
    });
    // The knock (docs/long-shot-plan.md D201): what three quick taps on the screen do. Changed, it is drawn at once:
    // the button put away comes back, or leaves the screen for good where the taps open its fly-out.
    $('#rpg-fab-knock').val(knockMode({ ...extensionSettings, enabled: true }));
    $('#rpg-fab-knock').off('change.fab').on('change.fab', function () {
        const want = String($(this).val() || 'off');
        extensionSettings.fab.knock = want === 'menu' || want === 'button' ? want : 'off';
        saveSettings();
        applyFabVisibility();
        if (window.__doomsFabKnock) window.__doomsFabKnock.sync();
        onHubChatChanged();
        if (extensionSettings.fab.knock === 'menu') toastr.info(isTouchDevice() ? 'The Doom button is off the screen. Triple-tap anywhere to open its menu at the left edge. Typing /des in the message box always opens these settings.' : 'On your phone or tablet the Doom button is now off the screen and three taps open its menu. On this computer the button stays.', "Doom's Enhancement Suite", { timeOut: 9000 });
    });
    $('#rpg-toggle-fab-shown').off('change.fab').on('change.fab', function () {
        extensionSettings.fab.hidden = !$(this).prop('checked');
        if (extensionSettings.fab.hidden && extensionSettings.fab.hideStTopBar) {
            extensionSettings.fab.hideStTopBar = false;
            toastr.info('SillyTavern\'s top bar is back: it is your way to these settings while the Doom button is hidden.', "Doom's Enhancement Suite", { timeOut: 6000 });
        }
        applyFabVisibility();
        applyHideStTopBar();
        saveSettings();
        syncDoomButtonRows();
        onHubChatChanged();    // with no Doom button to hold a scene's options, the bar above its chat shows (D200)
    });
    $('#rpg-toggle-hide-st-topbar').off('change.fab').on('change.fab', function () {
        const want = $(this).prop('checked');
        if (want && extensionSettings.fab.hidden) {
            $(this).prop('checked', false);
            toastr.warning('Show the Doom button first: with the button and the top bar both gone there is no way back to these settings.', "Doom's Enhancement Suite", { timeOut: 7000 });
            return;
        }
        extensionSettings.fab.hideStTopBar = want;
        if (want && (extensionSettings.fab.hiddenButtons || []).includes(SETTINGS_ITEM)) {
            extensionSettings.fab.hiddenButtons = extensionSettings.fab.hiddenButtons.filter(x => x !== SETTINGS_ITEM);    // the fly-out keeps the way in
        }
        applyHideStTopBar();
        saveSettings();
        syncDoomButtonRows();
    });
    applyHideStTopBar();
    applyFabVisibility();
    // Per-button toggles populate dynamically (top bar may not exist yet
    // on first call). Re-populate on every settings open so the list is fresh.
    syncDoomButtonRows();
    $(document).off('change.fabToggle', '#rpg-fab-menu-toggles input[data-fab-toggle-id]');
    $(document).on('change.fabToggle', '#rpg-fab-menu-toggles input[data-fab-toggle-id]', function () {
        const id = $(this).attr('data-fab-toggle-id');
        const enabled = $(this).prop('checked');
        if (!enabled && !canHideFlyoutItem(extensionSettings, id)) {
            $(this).prop('checked', true);
            toastr.warning("Doom's Settings stays in the fly-out while SillyTavern's top bar is hidden: it is your way back to these settings.", "Doom's Enhancement Suite", { timeOut: 7000 });
            return;
        }
        const hidden = new Set(extensionSettings.fab.hiddenButtons || []);
        if (enabled) hidden.delete(id); else hidden.add(id);
        extensionSettings.fab.hiddenButtons = Array.from(hidden);
        saveSettings();
    });
    $('#rpg-fab-reset-position').off('click.fab').on('click.fab', function () {
        delete extensionSettings.fabPosition;
        saveSettings();
        const fab = document.getElementById('dooms-settings-fab');
        if (fab) {
            fab.style.left = '';
            fab.style.top = '';
            fab.style.right = '';
            fab.style.bottom = '';
        }
    });

    // ── Update extension (calls SillyTavern's /api/extensions/update) ──
    getExtensionVersion().then(v => {
        if (v) {
            $('#rpg-current-version').text(`Currently v${v}.`);
            $('#rpg-tools-version-badge').text(`v${v}`);
        }
    });
    // Fetch branches from GitHub and populate the dropdown. Best-effort —
    // failures fall back to a static "main" entry.
    populateUpdateBranchDropdownOnce();
    // Update Extension button — git pull on the currently checked-out
    // branch only. Branch switching is handled by the separate Switch &
    // Reload button below; mixing the two into one button left users
    // confused about whether picking a different branch in the dropdown
    // before clicking Update would actually switch (it used to, but
    // hiding that behavior behind the same button as "pull current"
    // wasn't discoverable).
    $('#rpg-update-extension').off('click.upd').on('click.upd', async function () {
        const $btn = $(this);
        if ($btn.prop('disabled')) return;
        const $status = $('#rpg-update-status');
        const originalHtml = $btn.html();
        $btn.prop('disabled', true).html('<i class="fa-solid fa-spinner fa-spin"></i> Updating…');
        $status.html('<span style="opacity:0.8;">Contacting SillyTavern…</span>');
        try {
            const isUserExt = (import.meta.url || '').includes('/data/');
            // SillyTavern's update endpoint adds "third-party/" itself, so
            // strip it from extensionName before posting (otherwise the
            // server resolves to .../third-party/third-partyFoo).
            const bareName = extensionName.replace(/^third-party\//, '');
            const resp = await fetch('/api/extensions/update', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({ extensionName: bareName, global: !isUserExt }),
            });
            if (!resp.ok) {
                const text = await resp.text().catch(() => '');
                throw new Error(text || `HTTP ${resp.status}`);
            }
            const result = await resp.json().catch(() => ({}));
            if (result.isUpToDate) {
                $status.html('<i class="fa-solid fa-check" style="color:var(--rpg-highlight,#e94560);"></i> Already up to date.');
            } else {
                const sha = result.shortCommitHash ? ` (${result.shortCommitHash})` : '';
                $status.html(`<i class="fa-solid fa-check" style="color:var(--rpg-highlight,#e94560);"></i> Updated${sha}. <strong>Reload SillyTavern</strong> to apply.`);
            }
        } catch (err) {
            console.error('[Dooms Tracker] Update failed:', err);
            $status.html(`<i class="fa-solid fa-triangle-exclamation" style="color:#e94560;"></i> Update failed: ${err.message || err}`);
        } finally {
            $btn.prop('disabled', false).html(originalHtml);
        }
    });

    // Switch & Reload button — checks out whatever branch is selected in
    // the dropdown via /api/extensions/switch (the same endpoint ST's
    // own "Switch branch" button uses), then reloads the page so the
    // freshly-checked-out JS actually executes. Without the auto-reload
    // users were ending up on the new branch on disk but still running
    // the old extension code in the browser — leading to "I switched
    // and it says I'm still on main" reports.
    $('#rpg-switch-branch').off('click.swb').on('click.swb', async function () {
        const $btn = $(this);
        if ($btn.prop('disabled')) return;
        const $status = $('#rpg-update-status');
        const $sel = $('#rpg-update-branch');
        const originalHtml = $btn.html();
        const selectedBranch = String($sel.val() || '').trim();
        const currentBranch = String($sel.data('currentBranch') || '').trim();
        if (!selectedBranch) {
            $status.html('<span style="opacity:0.8;">Pick a branch first.</span>');
            return;
        }
        if (currentBranch && selectedBranch === currentBranch) {
            $status.html(`<span style="opacity:0.8;">Already on <code>${selectedBranch}</code>. Use Update Extension to pull the latest commit.</span>`);
            return;
        }
        const ok = window.confirm(
            `Switch Doom's Enhancement Suite to the "${selectedBranch}" branch?\n\n` +
            `SillyTavern will reload after switching. Your settings, characters, and chats won't be affected — only the extension's code is replaced.`
        );
        if (!ok) {
            $status.html('<span style="opacity:0.8;">Switch cancelled.</span>');
            return;
        }
        $btn.prop('disabled', true).html('<i class="fa-solid fa-spinner fa-spin"></i> Switching…');
        try {
            const isUserExt = (import.meta.url || '').includes('/data/');
            const bareName = extensionName.replace(/^third-party\//, '');
            // Step 1: pull on the current branch so freshly-pushed
            // remote branches are fetched into local refs (best-effort —
            // a stale upstream shouldn't block the user from switching).
            $status.html('<span style="opacity:0.8;">Fetching latest refs…</span>');
            try {
                await fetch('/api/extensions/update', {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify({ extensionName: bareName, global: !isUserExt }),
                });
            } catch (e) { /* best-effort */ }
            // Step 2: checkout the target branch via /api/extensions/switch.
            // First attempt with the bare branch name (works when a local
            // tracking branch already exists from a prior switch). If ST
            // responds with "does not exist locally" (typical for branches
            // the user has never switched to before — e.g. blades-in-the-
            // dark on a fresh main install), retry with the `origin/`
            // prefix, which tells ST to create a local tracking branch
            // from the remote ref. This mirrors ST's own "Switch branch"
            // button which always passes the remote-prefixed form.
            $status.html(`<span style="opacity:0.8;">Switching to <code>${selectedBranch}</code>…</span>`);
            const trySwitch = async (branchName) => fetch('/api/extensions/switch', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({ extensionName: bareName, branch: branchName, global: !isUserExt }),
            });
            let switchResp = await trySwitch(selectedBranch);
            if (!switchResp.ok) {
                const firstErr = await switchResp.text().catch(() => '');
                // Heuristic: if ST tells us the local branch doesn't
                // exist, retry with origin/ prefix. Match liberally —
                // ST's exact wording can vary across versions.
                if (/does not exist|not found|unknown branch/i.test(firstErr)) {
                    $status.html(`<span style="opacity:0.8;">Creating local tracking branch for <code>${selectedBranch}</code>…</span>`);
                    switchResp = await trySwitch(`origin/${selectedBranch}`);
                }
                if (!switchResp.ok) {
                    const finalErr = await switchResp.text().catch(() => firstErr);
                    throw new Error(finalErr || `HTTP ${switchResp.status}`);
                }
            }
            // Step 3: pull on the new branch to land on its HEAD.
            try {
                await fetch('/api/extensions/update', {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify({ extensionName: bareName, global: !isUserExt }),
                });
            } catch (e) { /* best-effort */ }
            $sel.data('currentBranch', selectedBranch);
            $status.html(`<i class="fa-solid fa-check" style="color:var(--rpg-highlight,#e94560);"></i> Switched to <code>${selectedBranch}</code>. Reloading…`);
            $btn.html('<i class="fa-solid fa-rotate fa-spin"></i> Reloading…');
            // Brief delay so the success state is visible before the
            // page disappears, then hard-reload to bring up the new
            // branch's JS. location.reload(true) is deprecated; the
            // bare reload() in modern browsers does a normal reload
            // which is enough since switch wrote new files to disk.
            setTimeout(() => { try { window.location.reload(); } catch (e) { /* fallback */ } }, 1200);
        } catch (err) {
            console.error('[Dooms Tracker] Branch switch failed:', err);
            // SillyTavern answers a refused checkout with a bare 500; the
            // reason (almost always a local edit inside the extension
            // folder that the checkout would overwrite) is only in the
            // server console. Say so, instead of "Internal Server Error".
            const raw = String(err.message || err || '');
            const text = /internal server error|^HTTP 5\d\d$/i.test(raw.trim())
                ? 'SillyTavern refused the checkout. The usual cause is a file edited inside the extension folder that the switch would overwrite; the server console names it. Commit or stash that change there (or discard it), then switch again.'
                : raw;
            $status.html(`<i class="fa-solid fa-triangle-exclamation" style="color:#e94560;"></i> Switch failed: ${escapeHtml(text)}`);
            $btn.prop('disabled', false).html(originalHtml);
        }
    });

    // Chat Bubbles & Info Panel
    loadChatBubbleSettingsUI();
    applyChatBubbleSettings();

    // Voices accordion (binders live with the feature)
    import('./src/systems/ui/voicesSettingsUI.js')
        .then(m => m.bindVoicesSettingsUI())
        .catch(e => console.error('[DES Voices] settings UI failed to load', e));

    // Glint Words (Theme page)
    import('./src/systems/ui/glintSettingsUI.js')
        .then(m => m.bindGlintSettingsUI())
        .catch(e => console.error('[Dooms Tracker] Glint Words settings failed to load', e));
}

/**
 * Initializes the UI for the extension.
 */
async function initUI() {
    console.log('[Dooms Tracker] initUI() called');
    // Initialize i18n
    await i18n.init();
    console.log('[Dooms Tracker] i18n initialized');
    // Only initialize UI if extension is enabled
    if (!extensionSettings.enabled) {
        console.log('[Dooms Tracker] Extension disabled - skipping UI initialization');
        return;
    }
    console.log('[Dooms Tracker] Extension is enabled');
    // The settings popup and all other DES modals (template.html) load
    // lazily on first open — see loadSettingsTemplate().
    registerSettingsUIInitializer(loadSettingsTemplate);
    // Translate the eager UI (settings dropdown, FAB) now; the deferred
    // template re-applies translations when it loads.
    i18n.applyTranslations(document.body);
    // Ticker click delegation — expand/collapse
    // Uses $(document) delegation since the ticker is appended to <body> (position:fixed)
    $(document).on('click', '.dooms-info-ticker', function () {
        $(this).closest('.dooms-info-ticker-wrapper').toggleClass('expanded');
    });
    // ── Intercept ST's native World Info button ──
    $('#WI-SP-button .drawer-toggle').on('click.rpgLorebook', function (e) {
        // One-shot bypass: set when the Lore Library failed to load so the
        // re-triggered click reaches ST's native drawer handler.
        if (_wiInterceptBypassOnce) {
            _wiInterceptBypassOnce = false;
            return;
        }
        // Only intercept if lorebook manager is enabled
        if (!extensionSettings.lorebook?.enabled) return; // let ST handle it normally

        // Prevent ST's doNavbarIconClick from firing
        e.stopImmediatePropagation();
        e.preventDefault();

        // If the WI drawer is already open, close it first
        const $drawer = $('#WorldInfo');
        const $icon = $('#WIDrawerIcon');
        if ($drawer.hasClass('openDrawer')) {
            $icon.removeClass('openIcon').addClass('closedIcon');
            $drawer.removeClass('openDrawer').addClass('closedDrawer');
        }

        // Open our Lorebook Manager modal (loads the deferred settings UI first)
        ensureSettingsUI().then(async () => {
            const { getLorebookModal } = await import('./src/systems/ui/lorebookModal.js');
            const modal = getLorebookModal();
            if (modal) modal.open();
        }).catch((err) => {
            // The native drawer toggle was already suppressed above — if the
            // deferred UI can't load, the user must not be stranded without
            // ANY World Info access. Surface the failure and re-trigger the
            // click with a one-shot bypass so ST's native drawer opens.
            console.error('[Dooms Tracker] Lore Library failed to load:', err);
            try { toastr.error('Lore Library failed to load — opening native World Info.', "Doom's Enhancement Suite"); } catch (e) { }
            _wiInterceptBypassOnce = true;
            $(this).trigger('click');
        });
    });
    // Global appliers that used to run with the (now-deferred) settings
    // binder: bubble CSS settings, ST top-bar visibility, the doom-counter
    // trigger listener, and fullsheet import buttons on the initial chat.
    try { applyChatBubbleSettings(); } catch (e) { console.error('[Dooms Tracker] applyChatBubbleSettings() FAILED:', e); }
    try {
        // A stored Doom button shape that would leave no way into the settings is repaired before the bar is hidden (D58).
        const repaired = repairFabSettings(extensionSettings);
        if (repaired.changed) {
            extensionSettings.fab = repaired.fab;
            saveSettings();
            console.warn('[Dooms Tracker] Doom button settings repaired: ' + repaired.why.join('; '));
        }
    } catch (e) { console.error('[Dooms Tracker] repairFabSettings() FAILED:', e); }
    try { applyHideStTopBar(); } catch (e) { console.error('[Dooms Tracker] applyHideStTopBar() FAILED:', e); }
    try { applyPerformanceMode(); } catch (e) { console.error('[Dooms Tracker] applyPerformanceMode() FAILED:', e); }
    try { initDoomCounterListener(); } catch (e) { console.error('[Dooms Tracker] initDoomCounterListener() FAILED:', e); }
    setTimeout(() => { try { injectFullSheetButtons(); } catch (_) { } }, 100);
    if (extensionSettings.chatBubbleSettings?.hideStAvatar) {
        document.body.classList.add('dooms-hide-st-avatar');
    }
    // Early builds of this branch offered the UI setups as themes; move such
    // a saved value onto the setup axis so the colour theme stays valid.
    if (['grimoire', 'console', 'lumen', 'arcade', 'inked'].includes(extensionSettings.theme)) {
        extensionSettings.uiSetup = extensionSettings.theme;
        extensionSettings.theme = 'default';
        saveSettings();
    }
    applyTheme();
    toggleCustomColors();
    toggleAnimations();
    // Render initial data if available (still needed to populate state for scene headers)
    console.log('[Dooms Tracker] About to render initial data...');
    try { notifyQuestsChanged(); } catch (e) { console.error('[Dooms Tracker] notifyQuestsChanged() FAILED:', e); }
    try { updateChatSceneHeaders(); console.log('[Dooms Tracker] updateChatSceneHeaders() OK'); } catch (e) { console.error('[Dooms Tracker] updateChatSceneHeaders() FAILED:', e); }
    // Info panel is now a scene tracker layout mode — no separate updateInfoPanel() needed
    try { initPortraitBar(); console.log('[Dooms Tracker] initPortraitBar() OK'); } catch (e) { console.error('[Dooms Tracker] initPortraitBar() FAILED:', e); }
    try { initExpressionSync(); console.log('[Dooms Tracker] initExpressionSync() OK'); } catch (e) { console.error('[Dooms Tracker] initExpressionSync() FAILED:', e); }
    try { initWeatherEffects(); console.log('[Dooms Tracker] initWeatherEffects() OK'); } catch (e) { console.error('[Dooms Tracker] initWeatherEffects() FAILED:', e); }
    // Add settings button as a fixed-position element on <body> so it's
    // always accessible even when the portrait bar is hidden
    if ($('#dooms-settings-fab').length === 0) {
        // Initialize FAB-specific settings shape
        if (!extensionSettings.fab || typeof extensionSettings.fab !== 'object') {
            extensionSettings.fab = { bypassFlyout: false, hiddenButtons: [] };
        }
        if (!Array.isArray(extensionSettings.fab.hiddenButtons)) {
            extensionSettings.fab.hiddenButtons = [];
        }
        if (typeof extensionSettings.fab.bypassFlyout !== 'boolean') {
            extensionSettings.fab.bypassFlyout = false;
        }
        const fabHtml = `
            <div id="dooms-settings-fab" class="dooms-settings-fab" title="Doom's Tracker Settings (right-click to move)">
                <button id="dooms-fab-settings" class="dooms-fab-btn" title="Settings">
                    <span class="doom-icon"></span>
                </button>
            </div>
        `;
        $('body').append(fabHtml);
        applyFabVisibility();
        // A Doom button that arrives later (an older copy of the extension loaded beside this one) follows the switch too.
        try {
            new MutationObserver((records) => {
                if (!(extensionSettings.fab && extensionSettings.fab.hidden === true)) return;
                const arrived = records.some(r => Array.from(r.addedNodes).some(n => n.nodeType === 1 && (n.id === 'dooms-settings-fab' || n.classList.contains('dooms-settings-fab'))));
                if (arrived) applyFabVisibility();
            }).observe(document.body, { childList: true });
        } catch (e) { /* no observer, no harm: the switch still covers every button present when it is used */ }
        const fabEl = document.getElementById('dooms-settings-fab');
        let suppressClick = false;
        const openSettingsDirect = () => {
            ensureSettingsUI().then(() => {
                const modal = getSettingsModal();
                if (modal) { modal.open(); } else { $('#rpg-settings-popup').show(); }
            }).catch(() => {});
        };
        const clampPosition = (left, top) => {
            // Fall back to 40px (the FAB's CSS size) only if offsetWidth
            // is 0 — happens if called before layout.
            const w = fabEl.offsetWidth || 40;
            const h = fabEl.offsetHeight || 40;
            return {
                left: Math.max(0, Math.min(window.innerWidth - w, left)),
                top: Math.max(0, Math.min(window.innerHeight - h, top)),
            };
        };
        const applySavedPosition = () => {
            const pos = extensionSettings.fabPosition;
            if (pos === 'center') {
                // New-player default: centered on screen (drag to move;
                // dragging stores concrete coords and replaces the sentinel).
                const w = fabEl.offsetWidth || 40;
                const h = fabEl.offsetHeight || 40;
                fabEl.style.left = Math.round((window.innerWidth - w) / 2) + 'px';
                fabEl.style.top = Math.round((window.innerHeight - h) / 2) + 'px';
                fabEl.style.right = 'auto';
                fabEl.style.bottom = 'auto';
                return;
            }
            if (pos && typeof pos.left === 'number' && typeof pos.top === 'number') {
                const c = clampPosition(pos.left, pos.top);
                fabEl.style.left = c.left + 'px';
                fabEl.style.top = c.top + 'px';
                fabEl.style.right = 'auto';
                fabEl.style.bottom = 'auto';
            }
        };
        applySavedPosition();
        // Re-clamp if the viewport shrinks below the saved position
        window.addEventListener('resize', applySavedPosition);
        // Fly-out menu: DES Settings + each button from SillyTavern's top bar.
        // Built dynamically so the menu always reflects whatever the host UI shows.
        // The list itself (src/systems/ui/fabMenu.js) is mounted below, once its entries are defined.
        // Returns every possible flyout entry (without filtering). Used for
        // both the live menu and the settings panel toggle list. Doom's
        // Settings is appended LAST so it ends up at the bottom of the
        // upward-opening fly-out — i.e. closest to the D button.
        const buildAllMenuItems = () => {
            const items = [];
            $('#top-settings-holder .drawer-icon').each(function () {
                const $icon = $(this);
                const label = ($icon.attr('title') || $icon.attr('aria-label') || 'Untitled').trim();
                const rawClass = ($icon.attr('class') || '');
                const iconClass = rawClass.split(/\s+/)
                    .filter(c => c.startsWith('fa-'))
                    .join(' ') || 'fa-solid fa-square';
                items.push({
                    id: $icon.attr('id') || label.toLowerCase().replace(/\s+/g, '-'),
                    label,
                    iconClass,
                    action: () => { $icon.trigger('click'); },
                });
            });

            items.push({
                id: 'character-roster',
                label: 'Workshop',
                iconClass: 'fa-solid fa-users-rectangle',
                action: () => {
                    // The roster listener registers when the deferred settings
                    // UI loads, so make sure that's done before dispatching.
                    ensureSettingsUI().then(() => {
                        try {
                            window.dispatchEvent(new CustomEvent('dooms:open-roster'));
                        } catch (e) {
                            const $btn = $('#rpg-open-character-roster');
                            if ($btn.length) $btn.trigger('click');
                        }
                    }).catch(() => {});
                },
            });
            // (Roll a check left the fly-out on 2026-10-29: the player's card
            // menu and the chip by the message box keep it.)
            // The Atlas (docs/long-shot-plan.md D138, D147): the world's map, the whole screen, and the window of a
            // world's scenes. Listed whatever Live World's switch says: the window itself says when Live World is
            // off, and the entry sits in the hide-toggles below like the rest. The Map and Hub entries went with
            // their windows (D195): what they had is in the Atlas.
            items.push({
                id: 'atlas',
                label: 'Atlas',
                iconClass: 'fa-solid fa-earth-europe',
                action: () => {
                    import('./src/systems/ui/atlas.js')
                        .then(m => m.openAtlas())
                        .catch(err => console.error('[Dooms Tracker] The Atlas failed to load:', err));
                },
            });
            // The scene in front (docs/long-shot-plan.md D200): one entry, there while the chat is a scene, that opens
            // to which scene it is and what is done with one: Continue fresh, End scene (Reopen once it has ended).
            // With no scene in front and one being played elsewhere (D203), the entry is the way back to it.
            // It took End scene's place (docs/hub-plan.md D127) and the strip's above the chat, so the fly-out is
            // no longer for it and the chat has nothing above it.
            items.push({
                id: 'scene',
                label: 'Chapter (while a chapter is open)',
                iconClass: 'fa-solid fa-clapperboard',
                show: () => { try { return !!sceneMenu(); } catch (e) { return false; } },
                live: () => { const m = sceneMenu(); return m ? { label: m.label, lit: m.long || !!m.note || !!m.away } : {}; },
                children: () => {
                    const m = sceneMenu();
                    if (!m) return [{ note: 'This chat is not a chapter.' }];
                    const run = (id) => {
                        // The scene being played is not the chat in front (docs/long-shot-plan.md D203): its chat is opened.
                        if (id === 'goto') {
                            openSceneChat(m.worldId, m.sceneId)
                                .then(r => { if (!r.ok) toastr.warning(r.reason === 'chat-gone' ? "That chapter's chat file is not there any more, so it was not opened." : `The chapter's chat could not be opened (${r.error || r.reason || 'unknown'}).`, 'Chapter', { timeOut: 10000 }); else if (r.empty) toastr.warning("This chapter's chat opened with no messages in it.", 'Chapter', { timeOut: 10000 }); })
                                .catch(err => console.error('[Dooms Tracker] The chapter could not be opened:', err));
                            return;
                        }
                        if (id === 'continue') { continueFresh().catch(err => console.error('[Dooms Tracker] Continue fresh failed:', err)); return; }
                        if (id === 'reopen') { reopenCurrentScene().catch(err => console.error('[Dooms Tracker] Reopen failed:', err)); return; }
                        import('./src/systems/ui/atlas.js')
                            .then(mod => mod.openAtlasEnd())
                            .catch(err => console.error('[Dooms Tracker] The Atlas failed to load:', err));
                    };
                    return [
                        { note: m.line, sub: m.where },
                        ...(m.nudge ? [{ note: m.nudge }] : []),
                        ...(m.note ? [{ note: m.note, warn: true }] : []),
                        ...m.items.map(it => ({ id: `scene-${it.id}`, label: it.label, iconClass: it.icon, title: it.title, disabled: it.off, lit: it.lit, action: () => run(it.id) })),
                    ];
                },
            });
            // Saved Author's Notes (src/systems/ui/authorNote.js; Dazia, 24 Dec 2026): this chat's own Author's Note and
            // the saved ones to put in it, in a window over whichever chat screen is up. Loaded on the first press.
            items.push({
                id: 'author-note',
                label: "Author's Note",
                iconClass: 'fa-solid fa-note-sticky',
                action: () => {
                    import('./src/systems/ui/authorNote.js')
                        .then(m => m.openAuthorNote())
                        .catch(err => console.error("[Dooms Tracker] The Author's Note window failed to load:", err));
                },
            });
            // Doom Scroll (src/systems/doomScroll/): the way out to SillyTavern's own chat screen, and back. Never hidden:
            // it is the way out when Doom Scroll itself is what broke.
            if (doomScrollOn()) {
                items.push(doomScrollUp()
                    ? { id: 'doom-scroll-own', label: "Show SillyTavern's chat", iconClass: 'fa-solid fa-comments', action: showSillyTavernChat }
                    : { id: 'doom-scroll-own', label: 'Show Doom Scroll', iconClass: 'fa-solid fa-scroll', action: showDoomScroll });
            }
            items.push({
                id: 'des-settings',
                label: "Doom's Settings",
                iconClass: 'fa-solid fa-gear',
                action: openSettingsDirect,
            });

            return items;
        };
        // The entries of the live fly-out: the ones not switched off, an entry that has its moment only then
        // (the scene's), each with what it says now.
        const buildMenuItems = () => {
            const hidden = new Set(extensionSettings.fab.hiddenButtons || []);
            return buildAllMenuItems()
                .filter(i => i.id === 'doom-scroll-own' || (!hidden.has(i.id) && (typeof i.show !== 'function' || i.show())))
                .map(i => (typeof i.live === 'function' ? { ...i, ...i.live() } : i));
        };
        const fabMenu = mountFabMenu(fabEl, { items: buildMenuItems });
        // The knock (docs/long-shot-plan.md D201): three quick taps on the screen put the button away and bring it
        // back, or, with no button on the screen at all, open its fly-out at the screen's left edge. Put away, its
        // fly-out closes; the first time ever, a line says how it comes back.
        window.__doomsFabKnock = mountKnock(fabEl, {
            // The knock is a phone's or tablet's alone: on a computer it does nothing, so "no button" and "put away" never
            // leave a computer without the Doom button (the settings are shared between devices; src/utils/device.js).
            mode: () => (isTouchDevice() ? knockMode(extensionSettings) : 'off'),
            menu: fabMenu,
            onChange: (hidden) => {
                if (!hidden) return;
                fabMenu.close();
                if (extensionSettings.fab.knockSeen === true) return;
                extensionSettings.fab.knockSeen = true;
                saveSettings();
                try { toastr.info('The Doom button is put away. Triple-tap anywhere on the screen to bring it back.', '', { timeOut: 5000 }); } catch (e) { /* no notices */ }
            },
        });
        // Settings panel: list every entry as an enable/disable row
        const populateFabSettingsToggles = () => {
            const $container = $('#rpg-fab-menu-toggles');
            if (!$container.length) return;
            const items = buildAllMenuItems();
            $container.empty();
            for (const item of items) {
                const hidden = (extensionSettings.fab.hiddenButtons || []).includes(item.id);
                const $row = $('<div class="rpg-setting-row"></div>');
                const $label = $('<div class="rpg-setting-label-group"></div>')
                    .append($('<span class="rpg-setting-label"></span>')
                        .append($('<i></i>').attr('class', item.iconClass).css({ marginRight: '8px', opacity: 0.85 }))
                        .append(document.createTextNode(item.label)));
                const locked = !canHideFlyoutItem(extensionSettings, item.id);
                const $toggle = $('<label class="rpg-toggle-switch"></label>')
                    .attr('title', locked ? "Stays while SillyTavern's top bar is hidden: it is your way back to these settings." : '')
                    .append($('<input type="checkbox">').prop('checked', !hidden || locked).prop('disabled', locked).attr('data-fab-toggle-id', item.id))
                    .append($('<span class="rpg-toggle-slider"></span>'));
                $row.append($label).append($toggle);
                $container.append($row);
            }
        };
        // Expose for the settings UI binder below
        window.__doomsFabPopulateToggles = populateFabSettingsToggles;
        $('#dooms-fab-settings').on('click', function (e) {
            if (suppressClick) {
                suppressClick = false;
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            if (extensionSettings.fab.bypassFlyout) {
                if (fabMenu.isOpen()) fabMenu.close();
                openSettingsDirect();
                return;
            }
            if (fabMenu.isOpen()) fabMenu.close();
            else fabMenu.open();
        });
        // Right-click context menu: Move / Reset
        const closeContextMenu = () => {
            $('.dooms-fab-context-menu').remove();
            $(document).off('mousedown.fabctx keydown.fabctx');
        };
        const showContextMenu = (x, y) => {
            closeContextMenu();
            const hasCustom = !!extensionSettings.fabPosition;
            const $menu = $(`
                <div class="dooms-fab-context-menu" role="menu">
                    <button type="button" class="dooms-fab-context-item" data-action="move">
                        <i class="fa-solid fa-arrows-up-down-left-right"></i><span>Move button</span>
                    </button>
                    ${hasCustom ? `
                    <button type="button" class="dooms-fab-context-item" data-action="reset">
                        <i class="fa-solid fa-rotate-left"></i><span>Reset to bottom-left</span>
                    </button>` : ''}
                </div>
            `);
            $('body').append($menu);
            const m = $menu[0];
            m.style.left = x + 'px';
            m.style.top = y + 'px';
            const rect = m.getBoundingClientRect();
            if (rect.right > window.innerWidth) m.style.left = Math.max(0, window.innerWidth - rect.width - 8) + 'px';
            if (rect.bottom > window.innerHeight) m.style.top = Math.max(0, window.innerHeight - rect.height - 8) + 'px';
            $menu.on('click', '.dooms-fab-context-item', function (ev) {
                ev.stopPropagation();
                const action = $(this).data('action');
                closeContextMenu();
                if (action === 'move') startMoveMode();
                else if (action === 'reset') resetPosition();
            });
            // Defer outside-click binding so the opening contextmenu event doesn't immediately dismiss it
            setTimeout(() => {
                $(document).on('mousedown.fabctx', function (ev) {
                    if (!$(ev.target).closest('.dooms-fab-context-menu').length) closeContextMenu();
                });
                $(document).on('keydown.fabctx', function (ev) {
                    if (ev.key === 'Escape') closeContextMenu();
                });
            }, 0);
        };
        $('#dooms-settings-fab').on('contextmenu', function (e) {
            e.preventDefault();
            e.stopPropagation();
            showContextMenu(e.clientX, e.clientY);
        });
        const resetPosition = () => {
            delete extensionSettings.fabPosition;
            saveSettings();
            fabEl.style.left = '';
            fabEl.style.top = '';
            fabEl.style.right = '';
            fabEl.style.bottom = '';
        };
        // Move mode: arm one drag session, persist position on release.
        const startMoveMode = () => {
            // Re-entry guard — bail if move mode is already armed so the
            // pointerdown / keydown listeners don't accumulate.
            if (fabEl.classList.contains('dooms-fab-moving')) return;
            fabEl.classList.add('dooms-fab-moving');
            let dragging = false, moved = false;
            let startX = 0, startY = 0, startLeft = 0, startTop = 0, activePointerId = null;
            const onPointerDown = (ev) => {
                if (ev.button !== 0 && ev.pointerType === 'mouse') return;
                ev.preventDefault();
                ev.stopPropagation();
                dragging = true;
                moved = false;
                activePointerId = ev.pointerId;
                try { fabEl.setPointerCapture(ev.pointerId); } catch (_) { }
                const rect = fabEl.getBoundingClientRect();
                startX = ev.clientX;
                startY = ev.clientY;
                startLeft = rect.left;
                startTop = rect.top;
                fabEl.style.left = startLeft + 'px';
                fabEl.style.top = startTop + 'px';
                fabEl.style.right = 'auto';
                fabEl.style.bottom = 'auto';
                fabEl.classList.add('dooms-fab-dragging');
                fabEl.addEventListener('pointermove', onPointerMove);
                fabEl.addEventListener('pointerup', onPointerUp);
                fabEl.addEventListener('pointercancel', onPointerUp);
            };
            const onPointerMove = (ev) => {
                if (!dragging || ev.pointerId !== activePointerId) return;
                const dx = ev.clientX - startX;
                const dy = ev.clientY - startY;
                if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
                const c = clampPosition(startLeft + dx, startTop + dy);
                fabEl.style.left = c.left + 'px';
                fabEl.style.top = c.top + 'px';
            };
            const onPointerUp = (ev) => {
                if (!dragging || ev.pointerId !== activePointerId) return;
                dragging = false;
                try { fabEl.releasePointerCapture(ev.pointerId); } catch (_) { }
                fabEl.removeEventListener('pointermove', onPointerMove);
                fabEl.removeEventListener('pointerup', onPointerUp);
                fabEl.removeEventListener('pointercancel', onPointerUp);
                fabEl.removeEventListener('pointerdown', onPointerDown);
                document.removeEventListener('keydown', onEsc);
                fabEl.classList.remove('dooms-fab-moving');
                fabEl.classList.remove('dooms-fab-dragging');
                if (moved) {
                    const left = parseFloat(fabEl.style.left) || 0;
                    const top = parseFloat(fabEl.style.top) || 0;
                    extensionSettings.fabPosition = { left, top };
                    saveSettings();
                }
                // Suppress the click that follows pointerup so move-mode
                // never accidentally opens the flyout.
                suppressClick = true;
            };
            const onEsc = (ev) => {
                if (ev.key !== 'Escape') return;
                fabEl.removeEventListener('pointerdown', onPointerDown);
                document.removeEventListener('keydown', onEsc);
                fabEl.classList.remove('dooms-fab-moving');
            };
            fabEl.addEventListener('pointerdown', onPointerDown);
            document.addEventListener('keydown', onEsc);
        };
        // Now that the FAB is built and __doomsFabPopulateToggles exists,
        // populate the settings panel's per-button toggle list. The settings
        // init code earlier in initUI() ran before this, so the placeholder
        // is still showing — refresh it.
        populateFabSettingsToggles();
        // applyTheme() ran before the FAB existed, so stamp the theme now.
        try { applyTheme(); } catch (_) { }
    }
    try { initBubbleTtsHandlers(); console.log('[Dooms Tracker] initBubbleTtsHandlers() OK'); } catch (e) { console.error('[Dooms Tracker] initBubbleTtsHandlers() FAILED:', e); }
    try { initGlintWords(); } catch (e) { console.error('[Dooms Tracker] initGlintWords() FAILED:', e); }
    console.log('[Dooms Tracker] initUI() rendering complete');
}
/**
 * Main initialization function.
 */
jQuery(async () => {
    try {
        console.log('[Dooms Tracker] jQuery ready - Starting initialization...');
        console.log('[Dooms Tracker] extensionName:', extensionName);
        console.log('[Dooms Tracker] extensionSettings.enabled:', extensionSettings.enabled);
        // Load settings with validation
        try {
            console.log('[Dooms Tracker] Loading settings...');
            loadSettings();
            console.log('[Dooms Tracker] Settings loaded OK. enabled =', extensionSettings.enabled);
        } catch (error) {
            console.error('[Dooms Tracker] Settings load failed, continuing with defaults:', error);
        }
        // The scene chat save guard (D237), before SillyTavern opens the last chat: an empty save of a scene's chat
        // after a failed load is refused before it reaches the server.
        try { installChatSaveGuard(); } catch (error) { console.error('[Dooms Tracker] The chat save guard could not be installed:', error); }
        // Initialize i18n early for the settings panel
        await i18n.init();
        // Add extension settings to Extensions tab
        try {
            await addExtensionSettings();
        } catch (error) {
            console.error('[Dooms Tracker] Failed to add extension settings tab:', error);
            // Don't throw - extension can still work without settings tab
        }
        // Initialize UI
        try {
            console.log('[Dooms Tracker] About to call initUI()...');
            await initUI();
            console.log('[Dooms Tracker] initUI() completed OK');
            try { startDoomScroll(); } catch (e) { console.error('[Doom Scroll] start failed:', e); }
        } catch (error) {
            console.error('[Dooms Tracker] UI initialization failed:', error);
            console.error('[Dooms Tracker] UI error stack:', error.stack);
            throw error; // This is critical - can't continue without UI
        }
        // Mobile keyboard resize fix — when the on-screen keyboard opens/closes
        // the viewport height changes and CSS transitions try to smoothly animate
        // viewport-relative properties, causing a slow "rubber-band" effect.
        // We kill ALL transitions during the resize and hold the kill long enough
        // for the keyboard animation + browser reflow to fully complete.
        try {
            let vkTimer;
            let vkActive = false;
            const killTransitions = () => {
                // Apply the class synchronously on the FIRST fire so transitions
                // are killed before the browser can start a transitioning layout.
                // Subsequent fires during the same keyboard animation are no-ops
                // (classList.add is idempotent and vkActive skips the timer reset).
                if (!vkActive) {
                    vkActive = true;
                    document.body.classList.add('dooms-vk-resizing');
                }
                clearTimeout(vkTimer);
                // 600ms covers the keyboard animation (~300-400ms) plus one
                // full reflow cycle.  We only re-enable after a full rAF so the
                // browser has actually painted the new layout before transitions
                // can kick in again.
                vkTimer = setTimeout(() => {
                    requestAnimationFrame(() => {
                        vkActive = false;
                        document.body.classList.remove('dooms-vk-resizing');
                    });
                }, 600);
            };
            // visualViewport fires during the keyboard animation itself
            if (window.visualViewport) {
                window.visualViewport.addEventListener('resize', killTransitions);
            }
            // window resize fires as a fallback / when visualViewport isn't available
            window.addEventListener('resize', killTransitions);

            // ── Force textarea into view on keyboard open ──
            // On mobile, the #chat flex child (100s of messages) can take seconds
            // to reflow when #sheld shrinks.  Belt-and-suspenders: after the
            // keyboard animation settles, explicitly scroll the focused textarea
            // into view so users can type immediately.
            const $textarea = document.getElementById('send_textarea');
            if ($textarea && window.innerWidth <= 1000) {
                $textarea.addEventListener('focus', () => {
                    setTimeout(() => {
                        $textarea.scrollIntoView({ behavior: 'instant', block: 'end' });
                    }, 350);
                });
            }
        } catch (error) {
            console.error('[Dooms Tracker] Viewport resize listener failed:', error);
        }
        // Mobile keyboard dismissal — prevent virtual keyboard from appearing
        // when tapping buttons, tabs, or other non-input elements while an
        // input/contenteditable is focused. Blurs the active editable element
        // so the keyboard is dismissed on any non-input tap.
        try {
            if (window.innerWidth <= 1000) {
                document.addEventListener('touchend', function (e) {
                    const target = e.target;
                    // Don't blur if the user tapped an editable element (they want to type)
                    if (target.isContentEditable ||
                        target.tagName === 'INPUT' ||
                        target.tagName === 'TEXTAREA' ||
                        target.tagName === 'SELECT') {
                        return;
                    }
                    // If something editable is currently focused, blur it to dismiss keyboard
                    const active = document.activeElement;
                    if (active && (
                        active.isContentEditable ||
                        active.tagName === 'INPUT' ||
                        active.tagName === 'TEXTAREA'
                    )) {
                        active.blur();
                    }
                }, { passive: true });
            }
        } catch (error) {
            console.error('[Dooms Tracker] Mobile keyboard dismissal setup failed:', error);
        }
        // Load chat-specific data for current chat
        try {
            loadChatData();
            // Re-render sidebar panels immediately (don't depend on #chat DOM)
            try { notifyQuestsChanged(); } catch (e) { console.error('[Dooms Tracker] Post-load notifyQuestsChanged() FAILED:', e); }
            try { updatePortraitBar(); } catch (e) { console.error('[Dooms Tracker] Post-load updatePortraitBar() FAILED:', e); }
            console.log('[Dooms Tracker] Post-loadChatData sidebar re-render complete');
            // Note: DOM-dependent renders (scene headers, info panel, thoughts in chat)
            // will be handled by the CHAT_CHANGED event handler when SillyTavern finishes
            // loading and rendering the chat messages.
        } catch (error) {
            console.error('[Dooms Tracker] Chat data load failed, using defaults:', error);
        }
        // Import the HTML cleaning regex if needed
        try {
            await ensureHtmlCleaningRegex(st_extension_settings, saveSettingsDebounced);
        } catch (error) {
            console.error('[Dooms Tracker] HTML regex import failed:', error);
            // Non-critical - continue without it
        }
        // Import the tracker cleaning regex (removes old together mode JSON from prompts)
        try {
            await ensureTrackerCleaningRegex(st_extension_settings, saveSettingsDebounced);
        } catch (error) {
            console.error('[Dooms Tracker] Tracker cleaning regex import failed:', error);
            // Non-critical - continue without it
        }
        // Import the JSON cleaning regex to clean up JSON in messages
        // This cleans historical messages when displayed
        try {
            await ensureJsonCleaningRegex(st_extension_settings, saveSettingsDebounced);
        } catch (error) {
            console.error('[Dooms Tracker] JSON cleaning regex setup failed:', error);
            // Non-critical - continue without it
        }
        // Detect conflicting regex scripts from old manual formatters
        try {
            const conflicts = detectConflictingRegexScripts(st_extension_settings);
            if (conflicts.length > 0) {
                // Show user-friendly warning (non-blocking)
                // toastr.warning(
                //     `Found ${conflicts.length} old RPG formatting regex script(s). These may conflict with the extension. Check console for details.`,
                //     'Dooms Tracker Warning',
                //     { timeOut: 8000 }
                // );
            }
        } catch (error) {
            console.error('[Dooms Tracker] Conflict detection failed:', error);
            // Non-critical - continue anyway
        }
        // Initialize history injection event listeners
        // This must be done before event registration so listeners are ready
        try {
            initHistoryInjection();
        } catch (error) {
            console.error('[Dooms Tracker] History injection init failed:', error);
            // Non-critical - continue without it
        }
        // Inline Tracker Data dropdowns (delegated handlers; render paths are
        // gated on the showTrackerJsonInChat toggle, so init is always safe)
        try {
            initTrackerJsonInline();
        } catch (error) {
            console.error('[Dooms Tracker] Tracker Data dropdowns init failed:', error);
        }
        // Mobile compose overlay (delegated focusin; gated on its toggle)
        try {
            initMobileCompose();
        } catch (error) {
            console.error('[Dooms Tracker] Mobile compose init failed:', error);
        }
        // Register all event listeners
        try {
            // ── Named handlers for everything that used to be ad-hoc
            // eventSource.on() subscriptions. All registration now goes through
            // registerAllEvents so unregisterAllEvents can tear everything down.

            // Re-populate connection profile dropdown when profiles are created/deleted/updated
            const onConnectionProfilesChanged = () => populateConnectionProfileDropdown();

            // TTS compatibility: remove any stale display_text that prior versions
            // may have saved to chat messages.  SillyTavern uses display_text for
            // RENDERING as well as TTS, so setting it to a font-stripped copy was
            // causing dialogue colors to disappear on chat reload.
            //
            // Instead of display_text we now auto-enable the TTS regex filter to
            // strip <font> tags at narration time only, keeping colors in the UI.
            const onChatChangedTtsCleanup = () => {
                // Clean up stale display_text from ALL messages so SillyTavern
                // renders from msg.mes (which contains the <font> colour tags).
                // Prior versions set display_text to a font-stripped copy for TTS,
                // but SillyTavern also uses display_text for RENDERING — causing
                // dialogue colours to vanish on reload.
                //
                // Chunked into batches via requestAnimationFrame to avoid blocking
                // the main thread on large chats (perf fix).
                const CHUNK_SIZE = 50;
                let cursor = 0;
                const affectedIds = [];

                function processChunk() {
                    const end = Math.min(cursor + CHUNK_SIZE, chat.length);
                    for (let i = cursor; i < end; i++) {
                        const msg = chat[i];
                        if (!msg || msg.is_user || !msg.extra) continue;
                        if (msg.extra.display_text !== undefined) {
                            delete msg.extra.display_text;
                            if (msg.mes && /<font\s/i.test(msg.mes)) {
                                affectedIds.push(i);
                            }
                        }
                    }
                    cursor = end;
                    if (cursor < chat.length) {
                        requestAnimationFrame(processChunk);
                    } else {
                        // All messages scanned — re-render affected ones in chunks too
                        if (affectedIds.length > 0) {
                            console.log(`[Dooms Tracker] Re-rendering ${affectedIds.length} messages to restore dialogue colours`);
                            let renderCursor = 0;
                            function renderChunk() {
                                const renderEnd = Math.min(renderCursor + CHUNK_SIZE, affectedIds.length);
                                for (let j = renderCursor; j < renderEnd; j++) {
                                    const id = affectedIds[j];
                                    const msg = chat[id];
                                    const mesEl = document.querySelector(`#chat .mes[mesid="${id}"] .mes_text`);
                                    if (mesEl && msg) {
                                        mesEl.innerHTML = messageFormatting(
                                            msg.mes, msg.name, msg.is_system, msg.is_user, id, {}, false
                                        );
                                    }
                                }
                                renderCursor = renderEnd;
                                if (renderCursor < affectedIds.length) {
                                    requestAnimationFrame(renderChunk);
                                }
                            }
                            requestAnimationFrame(renderChunk);
                        }
                    }
                }
                if (chat.length > 0) {
                    requestAnimationFrame(processChunk);
                }
                // Auto-configure TTS regex to strip <font> tags at narration time.
                // This keeps colours visible in the chat while giving TTS clean text.
                // Not needed while DES voices read the chat (DES strips tags itself).
                if (extensionSettings.enableDialogueColoring && st_extension_settings?.tts && !isVoicesEnabled()) {
                    const fontRegex = '/<\\/?font[^>]*>/gi';
                    const pattern = st_extension_settings.tts.regex_pattern;
                    if (!pattern) {
                        st_extension_settings.tts.apply_regex = true;
                        $('#tts_apply_regex').prop('checked', true);
                        st_extension_settings.tts.regex_pattern = fontRegex;
                        $('#tts_regex_pattern').val(fontRegex);
                        console.log('[Dooms Tracker] Set TTS regex to strip <font> tags for dialogue coloring');
                    } else if (!pattern.includes('font')) {
                        // The user wrote their own pattern — never overwrite it.
                        console.log('[Dooms Tracker] Your SillyTavern TTS regex doesn\'t strip <font> tags; add |<\\/?font[^>]*> to it if TTS reads colour tags aloud.');
                    } else if (!st_extension_settings.tts.apply_regex) {
                        st_extension_settings.tts.apply_regex = true;
                        $('#tts_apply_regex').prop('checked', true);
                    }
                }
            };
            // ── Chat Bubbles: revert last message before Continue ──
            // When the user hits "Continue", SillyTavern reads/modifies .mes_text
            // to stream new content. If bubbles are active, .mes_text contains
            // bubble-wrapped HTML with <font> tags already stripped by
            // stripFontColors(). Reverting to the stored original (which still
            // has <font> tags) ensures SillyTavern sees clean HTML.
            // IMPORTANT: Only revert for 'continue' — normal generations create a
            // NEW message element and never touch the old one, so reverting would
            // leave the previous message without bubbles.
            const onGenerationStartedContinueRevert = (type) => {
                if (type !== 'continue') return;
                if (!extensionSettings.enabled) return;
                if (!extensionSettings.chatBubbleMode || extensionSettings.chatBubbleMode === 'off') return;
                revertLastMessageBubbles();
            };

            // ── Inline character thoughts: re-insert after .mes_text rewrites ──
            // The dropdowns are appended to .mes_text, but the render/decoration
            // pipeline rewrites that element after they go in: ST's final
            // formatting pass, colored-dialogues' ~600ms debounced recolor, and
            // the 800ms bubble pass. Anything inserted earlier (e.g. at
            // MESSAGE_RECEIVED+100ms) is destroyed with no re-insertion, so the
            // thoughts vanished on every new message until the user toggled the
            // setting off/on. Debounced so bursts (chat load, multiple events
            // for one message) collapse into a single pass after the last write.
            // (scheduler.js onIdle is not usable here: requestIdleCallback may
            // fire well before `timeout`, but this needs a minimum-delay floor.)
            let inlineThoughtsRefreshTimer = null;
            const scheduleInlineThoughtsRefresh = (delay = 900) => {
                // Feature off → nothing to re-insert; don't arm a timer that
                // would just run updateChatThoughts's global teardown for nothing.
                if (!extensionSettings.showThoughtsInChat) return;
                if (inlineThoughtsRefreshTimer) clearTimeout(inlineThoughtsRefreshTimer);
                inlineThoughtsRefreshTimer = setTimeout(() => {
                    inlineThoughtsRefreshTimer = null;
                    updateChatThoughts();
                }, delay);
            };
            // A pending refresh must not survive a chat switch: with the timer
            // unguarded, a message rendered <900ms before switching could paint
            // the OLD chat's thoughts into the new chat (lastGeneratedData is
            // only overwritten when the new chat has saved tracker data). Same
            // failure class as the tryRenderChat cancellation in 2.2.0.
            const cancelInlineThoughtsRefresh = () => {
                if (inlineThoughtsRefreshTimer) {
                    clearTimeout(inlineThoughtsRefreshTimer);
                    inlineThoughtsRefreshTimer = null;
                }
            };
            // ── Chat Bubbles: apply per-character bubbles to messages ──
            const onCharacterMessageRenderedDecorations = (messageId, type) => {
                if (!extensionSettings.enabled) return;
                // Skip GG's synthetic tracker/note messages — they get
                // is_user=false but their .mes is HTML, not real model
                // output. Bubble styling on the <details> markup mangles
                // GG's tracker UI.
                const guardIdx = parseInt(messageId, 10);
                const guardMsg = (Array.isArray(chat) && Number.isFinite(guardIdx)) ? chat[guardIdx] : null;
                if (isSyntheticTrackerMessage(guardMsg)) return;
                const messageElement = document.querySelector(`#chat .mes[mesid="${messageId}"]`);

                // Inject reasoning TTS button into the thinking panel
                if (messageElement) {
                    injectReasoningTtsButtons(messageElement);
                }

                // Apply chat bubbles if active, then hand the decorated message
                // to DES voices (auto-read must see the same colours and
                // bubbles the user sees — docs/google-tts-voices-plan.md D4).
                const bubblesOn = !!extensionSettings.chatBubbleMode && extensionSettings.chatBubbleMode !== 'off';
                const voicesOn = isVoicesEnabled();
                if (messageElement && bubblesOn) {
                    const mesText = messageElement.querySelector('.mes_text');
                    if (mesText) {
                        // Clear stale bubble data — content was just (re)rendered.
                        // Without this, applyChatBubbles sees the old style attribute
                        // and early-returns, skipping bubble re-application.
                        clearBubbleState(mesText);
                    }
                }
                if (messageElement && (bubblesOn || voicesOn)) {
                    // Wait for colored-dialogues to finish adding <font color> tags
                    // (it uses a 600ms debounce on CHARACTER_MESSAGE_RENDERED).
                    // Also hold for any open duplicate-character decision —
                    // attributing dialogue before the user answers bakes the
                    // wrong speaker onto bubbles when they pick "same character".
                    setTimeout(async () => {
                        await waitForAliasDecisions();
                        const freshEl = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
                        if (bubblesOn && freshEl) applyChatBubbles(freshEl, extensionSettings.chatBubbleMode);
                        onMessageDecorated(messageId, type);
                    }, 800);
                }
                // Update scene tracker (new data may be available after message render)
                setTimeout(() => updateChatSceneHeaders(), 100);
                // Re-insert inline character thoughts once the decoration
                // pipeline (recolor ~600ms, bubbles 800ms) has stopped
                // rewriting .mes_text — see scheduleInlineThoughtsRefresh.
                scheduleInlineThoughtsRefresh();
                // Show trap mode notification on the message that received the silent twist
                if (isTrapTwistPending() && messageElement) {
                    clearTrapTwistFlag();
                    const $mes = $(messageElement);
                    if (!$mes.find('.dooms-dc-trap-badge').length) {
                        $mes.find('.mes_block').append(`
                            <div class="dooms-dc-trap-badge" title="A hidden plot twist was woven into this response by the Doom Counter's Trap Mode">
                                <i class="fa-solid fa-skull"></i> Trap triggered
                            </div>
                        `);
                    }
                }
                const renderedMessage = chat[messageId];
                if (renderedMessage && !renderedMessage.is_user && !renderedMessage.is_system) {
                    // Add fullsheet import button if message contains fullsheet data
                    injectFullSheetButtonForMessage(messageId);
                    // Inline Tracker Data dropdown (optional, default off)
                    syncTrackerJsonForMessage(messageId);
                }
            };
            // ── Fullsheet import button click handler (delegated) ──
            $(document).on('click', '.dooms-import-fullsheet-btn', function (e) {
                e.stopPropagation();
                const messageId = $(this).closest('.mes').attr('mesid');
                if (messageId !== undefined) {
                    // Sheet popup + parser live in the deferred settings UI
                    ensureSettingsUI().then(async () => {
                        const { importFullSheetFromMessage } = await import('./src/systems/ui/characterSheet.js');
                        importFullSheetFromMessage(parseInt(messageId));
                    }).catch((err) => {
                        // A silently swallowed failure here makes the button a
                        // dead click — surface it (see 11ad1b1 regression).
                        console.error('[Dooms Tracker] Fullsheet import failed to load:', err);
                        if (window.toastr) toastr.error('Character sheet module failed to load. Try opening the DES settings once, then click again.', '', { timeOut: 5000 });
                    });
                }
            });
            const onUserMessageRenderedDecorations = (messageId) => {
                if (!extensionSettings.enabled) return;
                // Skip synthetic tracker/note messages other extensions inject
                // into chat (currently GuidedGenerations). They re-emit
                // USER_MESSAGE_RENDERED but the message body is HTML/tracker
                // markup — running chat-bubble styling or the user-expression
                // classifier on it produces garbage and a sprite swap to
                // whatever the classifier guesses from GG's <details> tags.
                const guardIdx = parseInt(messageId, 10);
                const guardMsg = (Array.isArray(chat) && Number.isFinite(guardIdx)) ? chat[guardIdx] : null;
                if (isSyntheticTrackerMessage(guardMsg)) return;
                // Chat bubbles styling
                if (extensionSettings.chatBubbleMode && extensionSettings.chatBubbleMode !== 'off') {
                    const messageElement = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
                    if (messageElement) {
                        applyChatBubbles(messageElement, extensionSettings.chatBubbleMode);
                    }
                }
                // User-character expression classification — same flow {{char}}
                // gets after each AI reply, but on the user's outgoing text.
                // Gated by syncExpressionsToPresentCharacters and a configured
                // active user character with a sprite folder; otherwise no-op.
                if (extensionSettings.syncExpressionsToPresentCharacters) {
                    try {
                        const text = guardMsg && guardMsg.is_user ? (guardMsg.mes || '') : '';
                        if (text) {
                            classifyActiveUserExpression(text)
                                .then(() => updatePortraitBar())
                                .catch(err => console.error('[DES] User expression classify failed:', err));
                        }
                    } catch (e) {}
                }
            };
            const onChatChangedDecorations = () => {
                // Always cancel a pending inline-thoughts refresh from the
                // previous chat, even when the extension is disabled.
                cancelInlineThoughtsRefresh();
                // Close the character-sheet popup: it renders one chat's data,
                // and its notes editors write through the LIVE chat_metadata
                // binding — leaving it open across a chat switch would save
                // the old chat's notes into the new chat. Plain DOM hide so
                // the lazy characterSheet module isn't loaded just for this.
                $('#rpg-character-sheet-popup').css('display', 'none').removeAttr('data-cs-character');
                if (!extensionSettings.enabled) return;
                // Apply chat bubbles if active
                if (extensionSettings.chatBubbleMode && extensionSettings.chatBubbleMode !== 'off') {
                    // Delay to let SillyTavern finish rendering all messages
                    setTimeout(() => applyAllChatBubbles(), 150);
                }
                // Inject reasoning TTS buttons into all messages (deferred to idle)
                (window.requestIdleCallback || requestAnimationFrame)(() => injectReasoningTtsButtons());
                // Re-attach expression sync / native expression visibility after chat DOM rebuilds.
                setTimeout(() => onExpressionSyncChatChanged(), 0);
                // Inject fullsheet import buttons on existing messages
                setTimeout(() => injectFullSheetButtons(), 200);
                // Inline Tracker Data dropdowns on existing messages
                setTimeout(() => updateTrackerJsonDropdowns(), 200);
            };
            // MESSAGE_UPDATED fires after the DOM is re-rendered with the edited content.
            // CHARACTER_MESSAGE_RENDERED does NOT fire on edits.
            // We need to re-apply chat bubbles AND re-insert inline thoughts.
            const onMessageUpdatedDecorations = (messageId) => {
                if (!extensionSettings.enabled) return;

                // Re-apply chat bubbles if active
                if (extensionSettings.chatBubbleMode && extensionSettings.chatBubbleMode !== 'off') {
                    const messageElement = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
                    if (messageElement) {
                        const mesText = messageElement.querySelector('.mes_text');
                        if (mesText) {
                            // Clear stale original HTML since the content was just edited
                            clearBubbleState(mesText);
                        }
                        // Wait for colored-dialogues to finish recoloring.
                        // Same gate + re-query as the render/swipe paths: an
                        // edit while a duplicate-decision popup is open must
                        // not bake pre-decision attribution onto the bubbles,
                        // and the element can be replaced under us meanwhile.
                        setTimeout(async () => {
                            await waitForAliasDecisions();
                            const freshEl = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
                            if (freshEl) applyChatBubbles(freshEl, extensionSettings.chatBubbleMode);
                        }, 800);
                    }
                }

                // Re-insert inline character thoughts (editing replaces .mes_text
                // contents, destroying any previously appended thought elements)
                setTimeout(() => updateChatThoughts(), 100);
                // A sheet pasted in via edit needs an import button too —
                // CHARACTER_MESSAGE_RENDERED doesn't fire for edits.
                injectFullSheetButtonForMessage(messageId);
                syncTrackerJsonForMessage(messageId);
            };
            // MESSAGE_DELETED does not fire the same render/update hooks as swipes or edits.
            // Two things to do when a message is removed:
            //   1. Roll the tracker panels (quests / info / thoughts / portrait /
            //      weather / scene header) back to the new last assistant message's
            //      stored swipe data, so DES isn't showing context that referred to
            //      a turn the user just deleted. Also resets committedTrackerData so
            //      the next generation runs with the correct prior state.
            //   2. Reset transient expression-sync state so the observer doesn't keep
            //      attributing later ST expression changes to the speaker of the
            //      deleted message.
            const onMessageDeletedDecorations = () => {
                if (!extensionSettings.enabled) return;
                try { onMessageDeleted(); } catch (e) {
                    console.warn('[Dooms Tracker] onMessageDeleted failed:', e);
                }
                clearExpressionSyncCache();
                setTimeout(() => onExpressionSyncChatChanged(), 0);
            };
            // MESSAGE_SWIPED fires when the user navigates between swipe variants.
            // SillyTavern replaces .mes_text with the new swipe content, destroying
            // any bubble DOM we previously rendered.  CHARACTER_MESSAGE_RENDERED does
            // NOT fire for existing swipes, so we must re-apply bubbles here.
            // We wait 800ms because colored-dialogues recolors on swipe with a 600ms
            // debounce, and we need the <font color> tags in place before parsing.
            const onMessageSwipedBubbles = (messageIndex) => {
                if (!extensionSettings.enabled) return;
                // onMessageSwiped re-inserts inline thoughts immediately, but the
                // ~600ms recolor pass rewrites .mes_text after that and destroys
                // them — schedule a post-pipeline re-insert (bubbles on or off).
                scheduleInlineThoughtsRefresh();
                if (!extensionSettings.chatBubbleMode || extensionSettings.chatBubbleMode === 'off') return;

                const messageElement = document.querySelector(`#chat .mes[mesid="${messageIndex}"]`);
                if (!messageElement) return;

                const mesText = messageElement.querySelector('.mes_text');
                if (mesText) {
                    // Clear stale bubble data — the swipe has new content
                    clearBubbleState(mesText);
                }
                // Delay to let colored-dialogues finish recoloring (600ms debounce + processing).
                // Re-query the DOM element inside setTimeout because a failed swipe causes ST
                // to "swipe back" and re-render the message, replacing the DOM node entirely.
                // Using the stale reference captured above would apply bubbles to a detached node.
                setTimeout(async () => {
                    await waitForAliasDecisions();
                    const freshEl = document.querySelector(`#chat .mes[mesid="${messageIndex}"]`);
                    if (freshEl) applyChatBubbles(freshEl, extensionSettings.chatBubbleMode);
                }, 800);
            };
            // "Show more messages" clones fresh message elements and emits only
            // MORE_MESSAGES_LOADED — without this, a sheet above the fold in a
            // >chat_truncation chat never gets a button. The sweep memoizes
            // detection by message text, so re-sweeps are cheap. (The swipe
            // path registers injectFullSheetButtonForMessage directly — it
            // carries its own enabled guard.)
            const onMoreMessagesLoadedFullsheet = () => {
                setTimeout(() => {
                    injectFullSheetButtons();
                    updateTrackerJsonDropdowns();
                }, 100);
            };
            // GENERATION_STOPPED safety net — when a generation is aborted (e.g. failed
            // swipe), ST may re-render the last message without firing MESSAGE_SWIPED or
            // CHARACTER_MESSAGE_RENDERED. Re-apply bubbles to the last message if missing.
            const onGenerationStoppedBubbleSafetyNet = () => {
                if (!extensionSettings.enabled) return;
                if (!extensionSettings.chatBubbleMode || extensionSettings.chatBubbleMode === 'off') return;
                setTimeout(async () => {
                    await waitForAliasDecisions();
                    const lastMes = document.querySelector('#chat .mes:last-child');
                    if (!lastMes) return;
                    const mesText = lastMes.querySelector('.mes_text');
                    if (mesText && !mesText.getAttribute('data-dooms-bubbles-applied')) {
                        applyChatBubbles(lastMes, extensionSettings.chatBubbleMode);
                    }
                }, 1200);
            };

            // Single tracked registration point. Array order preserves the
            // original relative registration order within each event type.
            // The chat-change handlers, in the order SillyTavern calls them. Kept as a list so that they can be run again
            // when the extension's data turns out to be another chat's (src/core/chatGuard.js, D215).
            const chatLoaders = [onCharacterChanged, updatePersonaAvatar, clearSessionAvatarPrompts, clearPortraitCache, clearExpressionSyncCache, clearStatsCache, onChatChangedTtsCleanup, onChatChangedDecorations, onDiceChatChanged, updateVitalCards, onInventoryChatChanged, onBondsChatMoved, onWorldChatChanged, onCanonChatChanged, onHubChatChanged, onSceneChatChanged, refreshMobileQuickJump, onChatChangedVoices, onGlintChatChanged];
            setChatLoaders(chatLoaders);
            registerAllEvents({
                // onDiceMessageSent rolls and attaches; refreshDiceInjection then
                // sets the verdict slot while SillyTavern is still awaiting this
                // event, before it builds the prompt (GENERATION_STARTED already
                // fired, before the sent message existed).
                // guardChatState first in both: a message is rolled for, and a reply written from, the chat in front's data (D215).
                [event_types.MESSAGE_SENT]: [guardChatState, onDiceMessageSent, onQuestCutMessageSent, refreshDiceInjection, onMessageSent, onWorldMessageSent, onMessageSentVoices, onSceneMessageSent],
                // onSceneGenerationStarted first: a regenerate takes DES's scene
                // pictures off the end of the chat before anything here looks at
                // the last message, and before SillyTavern picks what it replaces.
                [event_types.GENERATION_STARTED]: [guardChatState, onSceneGenerationStarted, onGenerationStarted, onWorldGenerationStarted, onCanonGenerationStarted, onDialogueGenerationStarted, onHubGenerationStarted, onGenerationStartedContinueRevert, onGenerationStartedVoices, onGlintGenerationStarted],
                [event_types.MESSAGE_RECEIVED]: [onMessageReceived, onWorldMessageReceived, onCanonMessageReceived, onHubMessageReceived, onMessageReceivedVoices, onBondsMessageReceived],
                [event_types.GENERATION_STOPPED]: [onGenerationEnded, onGenerationStoppedBubbleSafetyNet, onGenerationStoppedVoices, onGlintGenerationEnded, onWorldGenerationEnded, onSceneGenerationEnded],
                [event_types.GENERATION_ENDED]: [onGenerationEnded, onGlintGenerationEnded, onWorldGenerationEnded, onSceneGenerationEnded],
                // chatLoaded last: the handlers before it have run for the chat in front (src/core/chatGuard.js, D215).
                [event_types.CHAT_CHANGED]: [...chatLoaders, chatLoaded],
                [event_types.MESSAGE_SWIPED]: [onMessageSwiped, onCanonMessageSwiped, onMessageSwipedBubbles, injectFullSheetButtonForMessage, syncTrackerJsonForMessage, onMessageChangedVoices, onDiceReplyRendered, onInventoryReplyRendered, syncRollCardForMessage, syncVitalCardForMessage, onBondsChatMoved],
                [event_types.USER_MESSAGE_RENDERED]: [updatePersonaAvatar, onUserMessageRenderedDecorations, onUserMessageRenderedVoices, onGlintUserMessageRendered],
                [event_types.SETTINGS_UPDATED]: [updatePersonaAvatar, onHubPlayerChanged],    // the persona in use may be another: who is played, and the continuity books that follow (D230)
                // onDiceReplyRendered reads a game-master call from the reply and
                // decorates its tag; it runs after the bubble decorations so it
                // sees the final markup, and before the roll box sync.
                [event_types.CHARACTER_MESSAGE_RENDERED]: [onCharacterMessageRenderedDecorations, onDiceReplyRendered, onInventoryReplyRendered, syncRollCardForMessage, syncVitalCardForMessage, onGlintMessageRendered, onBondsChatMoved],
                [event_types.MESSAGE_UPDATED]: [onMessageUpdatedDecorations, onDiceReplyRendered, onInventoryReplyRendered, syncRollCardForMessage, syncVitalCardForMessage, onBondsChatMoved],
                // Regenerate deletes the last reply after GENERATION_STARTED has
                // set the slots, so the inventory it put back must be re-injected
                // here, before the prompt is built (wrapped: the event's argument
                // is a number, not the options object).
                [event_types.MESSAGE_DELETED]: [onMessageDeletedDecorations, onMessageChangedVoices, updateRollCards, updateVitalCards, onInventoryMessageDeleted, onWorldMessageDeleted, onCanonMessageDeleted, onHubMessageDeleted, () => refreshDiceInjection(), onBondsChatMoved],
                [event_types.CONNECTION_PROFILE_CREATED]: onConnectionProfilesChanged,
                [event_types.CONNECTION_PROFILE_DELETED]: onConnectionProfilesChanged,
                [event_types.CONNECTION_PROFILE_UPDATED]: onConnectionProfilesChanged,
                // Guarded: MORE_MESSAGES_LOADED doesn't exist on some older ST
                // builds; a spread of {} registers nothing there.
                ...(event_types.MORE_MESSAGES_LOADED
                    ? { [event_types.MORE_MESSAGES_LOADED]: [onMoreMessagesLoadedFullsheet, updateRollCards, updateVitalCards] }
                    : {}),
                // A scene's chat deleted in SillyTavern marks its record (docs/hub-plan.md D128); older builds have no such event.
                ...(event_types.CHAT_DELETED
                    ? { [event_types.CHAT_DELETED]: [onHubChatDeleted] }
                    : {}),
                ...(event_types.CHAT_RENAMED
                    ? { [event_types.CHAT_RENAMED]: [onHubChatRenamed] }
                    : {}),
                // The dice tool's rolls and the inventory tool's outcomes ride on SillyTavern's tool-call messages.
                ...(event_types.TOOL_CALLS_PERFORMED
                    ? { [event_types.TOOL_CALLS_PERFORMED]: [onDiceToolCallsPerformed, onInventoryToolCallsPerformed] }
                    : {}),
            });
        } catch (error) {
            console.error('[Dooms Tracker] Event registration failed:', error);
            throw error; // This is critical - can't continue without events
        }
        // If CHAT_CHANGED already fired while we were initializing (e.g. while the
        // loading intro was playing), our handlers weren't registered in time and the
        // initial render never happened. Trigger it now as a safety net.
        if (chat && chat.length > 0) {
            onCharacterChanged();
        }
        if (getContext().chatId) {    // a chat with no greeting has no messages yet but still has a world
            chatLoaded();    // what is loaded here is for the chat that was open as the extension started (D215)
            onWorldChatChanged().catch(err => console.warn('[Dooms Tracker] Live World: the first chat did not load', err));
            try { onSceneChatChanged(); } catch (err) { console.warn('[Dooms Tracker] Scene pictures: the first chat did not load', err); }
            try { onHubChatChanged(); } catch (err) { console.warn('[Dooms Tracker] Hub: the first chat did not load', err); }
        }
        // DES voices: pause SillyTavern's own auto-read if voices are on.
        syncVoicesState();
        // The Workshop's active character keeps SillyTavern's persona in step.
        try { initPersonaSync(); } catch (e) { console.error('[Dooms Tracker] initPersonaSync() FAILED:', e); }
        console.log('[Dooms Tracker] ✅ Extension loaded successfully.');
        // A browser (or a CDN in front of the host) can keep an older copy of the scripts after an update:
        // new settings then render from the fresh template and do nothing. Say so, once, with the fix.
        checkCodeVersion().then((skew) => {
            if (!skew) return;
            const advice = staleScriptsAdvice();
            console.warn(`[Dooms Tracker] This browser is running DES ${skew.loaded} but the server has ${skew.server}: a cached copy of the scripts. ${advice} If this keeps appearing, the host is caching old files.`);
            try { toastr.warning(`This browser is running DES ${skew.loaded}; the server has ${skew.server}. ${advice}`, "Doom's Enhancement Suite", { timeOut: 20000 }); } catch (e) { /* no toastr, the console has it */ }
        }).catch(() => {});
        // ── What's New screen (desktop, once per release, opt-out) ──
        // The gate is three cheap checks; the module, its CSS, and the
        // release-notes JSON only load when it will actually display.
        // Scheduled to idle so it never competes with startup rendering.
        onIdle('whatsNew', () => {
            if (extensionSettings.whatsNewOptOut) return;
            // Desktop only — but "Request desktop site" on a phone renders a
            // 980px layout viewport, which the >1000px mobile breakpoint just
            // misses. Treat >=980 as desktop so desktop-view users see it too.
            if (window.innerWidth < 980) return;
            getExtensionVersion().then(async (v) => {
                if (!v || v === extensionSettings.whatsNewSeenVersion) return;
                try {
                    const { showWhatsNew } = await import('./src/systems/ui/whatsNew.js');
                    await showWhatsNew();
                } catch (e) {
                    console.warn('[Dooms Tracker] What\'s New screen failed:', e);
                }
            }).catch(() => {});
        }, 3000);
    } catch (error) {
        console.error('[Dooms Tracker] ❌ Critical initialization failure:', error);
        console.error('[Dooms Tracker] Error details:', error.message, error.stack);
        // Show user-friendly error message
        toastr.error(
            'Dooms Tracker failed to initialize. Check console for details. Please try refreshing the page or resetting extension settings.',
            'Dooms Tracker Error',
            { timeOut: 10000 }
        );
    }
});
