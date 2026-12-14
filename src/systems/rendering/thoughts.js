/*
 * Doom's Enhancement Suite for SillyTavern — Character thoughts / card rendering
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
 * Character Thoughts Rendering Module
 * Inline thought dropdowns in chat, and the edit helpers the portrait bar uses
 */
import { getContext } from '../../../../../../extensions.js';
import {
    extensionSettings,
    lastGeneratedData,
    committedTrackerData
} from '../../core/state.js';
import { saveChatData } from '../../core/persistence.js';
import { parseTrackerJson } from '../../utils/trackerParse.js';
import { hasPendingAliasDecision } from '../features/characterAliases.js';
import { lastReplyIndex } from '../generation/trackerRecovery.js';
import { vitalsOn, vitalDefs, vitalsConfig, findVitalDef, clampVital, readVitals, toStatsArray, resolveVitals, vitalColor } from '../../utils/vitals.js';

/**
 * Converts a field name to snake_case for use as JSON key
 * Example: "Test Tracker" -> "test_tracker"
 * @param {string} name - Field name to convert
 * @returns {string} snake_case version
 */
function toSnakeCase(name) {
    return name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}
/**
 * Updates a specific character field in Present Characters data and re-renders.
 * Works with the new multi-line format.
 *
 * @param {string} characterName - Name of the character to update
 * @param {string} field - Field to update (emoji, name, custom field name, Relationship, stat name)
 * @param {string} value - New value for the field
 */
/**
 * Vitals: sets one of the persona's values by hand. Writes the "player"
 * block on display and committed data and into the last assistant message's
 * swipe store, the way updateCharacterField does for an NPC, and saves the
 * chat. Vitals with no value yet are filled from the sheet's start values.
 * @param {string} vitalName - sheet name (case-insensitive) or id
 * @param {number|string} value - 0–100; '80%' is fine
 * @returns {number|null} the stored value, or null when nothing was written
 */
export function updatePlayerVital(vitalName, value) {
    const defs = vitalsOn(extensionSettings) ? vitalDefs(extensionSettings) : [];
    const def = findVitalDef(defs, vitalName);
    const v = clampVital(value);
    if (!def || v === null) return null;
    let parsed = null;
    try {
        parsed = typeof lastGeneratedData.player === 'string' ? JSON.parse(lastGeneratedData.player) : lastGeneratedData.player;
    } catch (e) {
        parsed = null;
    }
    const base = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    const map = readVitals(base.stats, defs);
    map[def.name] = v;
    base.stats = toStatsArray(resolveVitals(map, map, defs), defs);
    lastGeneratedData.player = JSON.stringify(base);
    committedTrackerData.player = lastGeneratedData.player;
    const chat = getContext().chat;
    if (chat && chat.length > 0) {
        for (let i = chat.length - 1; i >= 0; i--) {
            const message = chat[i];
            if (!message.is_user) {
                const swipeId = message.swipe_id || 0;
                if (message.extra?.dooms_tracker_swipes?.[swipeId]) {
                    message.extra.dooms_tracker_swipes[swipeId].player = lastGeneratedData.player;
                }
                break;
            }
        }
    }
    saveChatData();
    return v;
}
export function updateCharacterField(characterName, field, value) {
    // Initialize if it doesn't exist
    if (!lastGeneratedData.characterThoughts) {
        lastGeneratedData.characterThoughts = 'Present Characters\n---\n';
    }
    const presentCharsConfig = extensionSettings.trackerConfig?.presentCharacters;
    const enabledFields = presentCharsConfig?.customFields?.filter(f => f && f.enabled && f.name) || [];
    const enabledCharStats = vitalsOn(extensionSettings) ? vitalDefs(extensionSettings) : [];
    // Get relationship emoji mappings from config
    const relationshipEmojis = presentCharsConfig?.relationshipEmojis || {
        'Enemy': '⚔️',
        'Neutral': '⚖️',
        'Friend': '⭐',
        'Lover': '❤️'
    };
    // Create reverse mapping (emoji → name)
    const emojiToRelationship = {};
    for (const [name, emoji] of Object.entries(relationshipEmojis)) {
        emojiToRelationship[emoji] = name;
    }
    // Check if data is in JSON format
    let isJSON = false;
    let parsedData = null;
    try {
        parsedData = typeof lastGeneratedData.characterThoughts === 'string'
            ? JSON.parse(lastGeneratedData.characterThoughts)
            : lastGeneratedData.characterThoughts;
        if (Array.isArray(parsedData) || (parsedData && parsedData.characters)) {
            isJSON = true;
        }
    } catch (e) {
        // Not JSON, continue with text format
    }
    // Handle JSON format
    if (isJSON) {
        const charactersArray = Array.isArray(parsedData) ? parsedData : (parsedData.characters || []);
        const charIndex = charactersArray.findIndex(c =>
            c.name && c.name.toLowerCase() === characterName.toLowerCase()
        );
        if (charIndex !== -1) {
            const char = charactersArray[charIndex];
            // Update the appropriate field
            if (field === 'name') {
                char.name = value;
            } else if (field === 'emoji') {
                char.emoji = value;
            } else if (field === 'Relationship') {
                // Store relationship in the correct nested format
                // Remove old flat format if it exists
                if (char.Relationship) {
                    delete char.Relationship;
                }
                // First check if it's an emoji → convert to text
                let relationshipValue;
                if (emojiToRelationship[value]) {
                    relationshipValue = emojiToRelationship[value];
                } else {
                    // It's text - find matching relationship name (case-insensitive)
                    const matchingRelationship = Object.keys(relationshipEmojis).find(
                        name => name.toLowerCase() === value.toLowerCase()
                    );
                    relationshipValue = matchingRelationship || value;
                }
                // Store in the correct nested format
                char.relationship = { status: relationshipValue };
            } else if (field.toLowerCase() === 'thoughts' || field === (presentCharsConfig?.thoughts?.name || 'Thoughts')) {
                if (!char.thoughts) char.thoughts = {};
                char.thoughts.content = value;
            } else {
                // Check if it's a character stat
                const isStatField = enabledCharStats.findIndex(s => s.name === field) !== -1;
                if (isStatField) {
                    let numValue = parseInt(value.replace('%', '').trim());
                    if (isNaN(numValue)) numValue = 0;
                    numValue = Math.max(0, Math.min(100, numValue));
                    // Handle both array format (from LLM) and object format
                    if (Array.isArray(char.stats)) {
                        // Array format: [{name: "Health", value: 80}]
                        const statIndex = char.stats.findIndex(s => s.name === field);
                        if (statIndex !== -1) {
                            char.stats[statIndex].value = numValue;
                        } else {
                            // Stat not found in array - add it
                            char.stats.push({ name: field, value: numValue });
                        }
                    } else {
                        // Object format: {Health: 80} or undefined
                        if (!char.stats) char.stats = {};
                        char.stats[field] = numValue;
                    }
                } else {
                    // It's a custom detail field - store in details object
                    if (!char.details) char.details = {};
                    char.details[field] = value;
                    // Clean up snake_case version if it exists (from AI generation)
                    const fieldKey = toSnakeCase(field);
                    if (fieldKey !== field && char.details[fieldKey] !== undefined) {
                        delete char.details[fieldKey];
                    }
                    // Clean up old root-level field if it exists (from v2 format)
                    if (char[field] !== undefined && field !== 'name' && field !== 'emoji') {
                        delete char[field];
                    }
                    if (char[fieldKey] !== undefined && fieldKey !== 'name' && fieldKey !== 'emoji') {
                        delete char[fieldKey];
                    }
                }
            }
            // Clean up ALL duplicate snake_case fields in details (not just the edited field)
            // This prevents duplicates from AI-generated data
            if (char.details) {
                for (const customField of enabledFields) {
                    const fieldName = customField.name;
                    const snakeCaseKey = toSnakeCase(fieldName);
                    // If both versions exist, keep the properly-cased one and remove snake_case
                    if (snakeCaseKey !== fieldName &&
                        char.details[fieldName] !== undefined &&
                        char.details[snakeCaseKey] !== undefined) {
                        delete char.details[snakeCaseKey];
                    }
                }
            }
        }
        // Save back to lastGeneratedData as JSON string (consistent with infoBox and userStats)
        lastGeneratedData.characterThoughts = JSON.stringify(Array.isArray(parsedData) ? charactersArray : { ...parsedData, characters: charactersArray }, null, 2);
        committedTrackerData.characterThoughts = lastGeneratedData.characterThoughts;
        // Update in chat metadata
        const chat = getContext().chat;
        if (chat && chat.length > 0) {
            for (let i = chat.length - 1; i >= 0; i--) {
                const message = chat[i];
                if (!message.is_user) {
                    if (message.extra && message.extra.dooms_tracker_swipes) {
                        const swipeId = message.swipe_id || 0;
                        if (message.extra.dooms_tracker_swipes[swipeId]) {
                            message.extra.dooms_tracker_swipes[swipeId].characterThoughts = lastGeneratedData.characterThoughts;
                        }
                    }
                    break;
                }
            }
        }
        saveChatData();
        // The portrait shelf draws from the same data (vitals bars, back face);
        // it listens for this rather than importing us, which would be a cycle.
        try {
            window.dispatchEvent(new CustomEvent('dooms:tracker-edited', { detail: { character: characterName, field } }));
        } catch (e) { /* no window */ }
        // Update chat thought overlays if editing thoughts
        const thoughtsFieldName = presentCharsConfig?.thoughts?.name || 'Thoughts';
        const isEditingThoughts = field === thoughtsFieldName || field === 'thoughts';
        if (isEditingThoughts && extensionSettings.showThoughtsInChat) {
            updateChatThoughts();
        }
        return; // Exit early for JSON format
    }
    // Continue with text format handling below
    const lines = lastGeneratedData.characterThoughts.split('\n');
    let characterFound = false;
    let inTargetCharacter = false;
    let characterStartIndex = -1;
    let characterEndIndex = -1;
    // Find the character block
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (line.startsWith('- ')) {
            const name = line.substring(2).trim();
            if (name.toLowerCase() === characterName.toLowerCase()) {
                characterFound = true;
                inTargetCharacter = true;
                characterStartIndex = i;
            } else if (inTargetCharacter) {
                characterEndIndex = i;
                break;
            }
        }
    }
    if (characterFound && characterEndIndex === -1) {
        characterEndIndex = lines.length;
    }
    if (characterFound) {
        // Check if we're updating a character stat
        const isStatField = enabledCharStats.findIndex(s => s.name === field) !== -1;
        let statsLineExists = false;
        let statsLineIndex = -1;
        // Get the configured thoughts field name
        const thoughtsFieldName = presentCharsConfig?.thoughts?.name || 'Thoughts';
        const isThoughtsField = field.toLowerCase() === 'thoughts' || field === thoughtsFieldName;
        // Track if field was found and updated
        let fieldUpdated = false;
        // First pass: check if Stats line exists and update other fields
        for (let i = characterStartIndex; i < characterEndIndex; i++) {
            const line = lines[i].trim();
            if (line.startsWith('Stats:')) {
                statsLineExists = true;
                statsLineIndex = i;
                continue; // Skip to next line
            }
            // Check for name update
            if (field === 'name' && line.startsWith('- ')) {
                lines[i] = `- ${value}`;
                fieldUpdated = true;
                continue;
            }
            // Check for Relationship field
            if (field === 'Relationship' && line.startsWith('Relationship:')) {
                const emojiToRelationship = { '⚔️': 'Enemy', '⚖️': 'Neutral', '⭐': 'Friend', '❤️': 'Lover' };
                const relationshipValue = emojiToRelationship[value] || value;
                lines[i] = `Relationship: ${relationshipValue}`;
                fieldUpdated = true;
                continue;
            }
            // Check for Thoughts field
            if (isThoughtsField && line.startsWith(thoughtsFieldName + ':')) {
                lines[i] = `  ${thoughtsFieldName}: ${value}`;
                fieldUpdated = true;
                continue;
            }
            // Check for v3 text format standalone field lines (e.g., "Appearance: ...", "Demeanor: ...")
            if (line.startsWith(field + ':')) {
                lines[i] = `  ${field}: ${value}`;
                fieldUpdated = true;
                // Don't break - update ALL instances of this field (in case of duplicates from previous bugs)
            }
        }
        // Handle stat updates
        if (isStatField) {
            // Clean the value: remove % if present, parse as integer, clamp 0-100
            let cleanValue = value.replace('%', '').trim();
            let numValue = parseInt(cleanValue);
            if (isNaN(numValue)) {
                numValue = 0;
            }
            numValue = Math.max(0, Math.min(100, numValue));
            if (statsLineExists) {
                // Update existing Stats line
                const line = lines[statsLineIndex];
                const statsContent = line.substring(line.indexOf(':') + 1).trim();
                const statParts = statsContent.split('|').map(p => p.trim());
                let statFound = false;
                for (let j = 0; j < statParts.length; j++) {
                    if (statParts[j].startsWith(field + ':')) {
                        statParts[j] = `${field}: ${numValue}%`;
                        statFound = true;
                        break;
                    }
                }
                // If stat wasn't found in existing parts, add it
                if (!statFound) {
                    statParts.push(`${field}: ${numValue}%`);
                }
                lines[statsLineIndex] = `Stats: ${statParts.join(' | ')}`;
            } else {
                // Create new Stats line with all enabled stats (defaulting to 0% except the one being edited)
                const statsParts = enabledCharStats.map(s => {
                    if (s.name === field) {
                        return `${s.name}: ${numValue}%`;
                    }
                    return `${s.name}: 0%`;
                });
                const newStatsLine = `Stats: ${statsParts.join(' | ')}`;
                // Insert before Thoughts line or at end of character block
                let insertIndex = characterEndIndex;
                for (let i = characterStartIndex; i < characterEndIndex; i++) {
                    const line = lines[i].trim();
                    const thoughtsFieldName = presentCharsConfig?.thoughts?.name || 'Thoughts';
                    if (line.startsWith(thoughtsFieldName + ':')) {
                        insertIndex = i;
                        break;
                    }
                }
                lines.splice(insertIndex, 0, newStatsLine);
                characterEndIndex++; // Adjust end index since we inserted a line
            }
        }
    } else {
        // Create new character block (v3 text format only)
        const dividerIndex = lines.findIndex(line => line.includes('---'));
        if (dividerIndex >= 0) {
            const newCharacterLines = [`- ${characterName}`];
            // Add custom detail fields as standalone lines
            for (const customField of enabledFields) {
                if (field === customField.name) {
                    newCharacterLines.push(`  ${customField.name}: ${value}`);
                } else {
                    newCharacterLines.push(`  ${customField.name}: `);
                }
            }
            // Add Relationship field if enabled
            if (presentCharsConfig?.relationshipFields?.length > 0) {
                const emojiToRelationship = { '⚔️': 'Enemy', '⚖️': 'Neutral', '⭐': 'Friend', '❤️': 'Lover' };
                const relationshipValue = field === 'Relationship' ? (emojiToRelationship[value] || value) : 'Neutral';
                newCharacterLines.push(`  Relationship: ${relationshipValue}`);
            }
            // Add Stats if enabled
            if (enabledCharStats.length > 0) {
                const statsParts = enabledCharStats.map(s => {
                    if (field === s.name) {
                        // Clean the value: remove % if present, parse as integer, clamp 0-100
                        let cleanValue = value.replace('%', '').trim();
                        let numValue = parseInt(cleanValue);
                        if (isNaN(numValue)) {
                            numValue = 0;
                        }
                        numValue = Math.max(0, Math.min(100, numValue));
                        return `${s.name}: ${numValue}%`;
                    }
                    return `${s.name}: 0%`;
                });
                newCharacterLines.push(`  Stats: ${statsParts.join(' | ')}`);
            }
            lines.splice(dividerIndex + 1, 0, ...newCharacterLines);
        }
    }
    lastGeneratedData.characterThoughts = lines.join('\n');
    committedTrackerData.characterThoughts = lines.join('\n');
    const chat = getContext().chat;
    if (chat && chat.length > 0) {
        for (let i = chat.length - 1; i >= 0; i--) {
            const message = chat[i];
            if (!message.is_user) {
                if (message.extra && message.extra.dooms_tracker_swipes) {
                    const swipeId = message.swipe_id || 0;
                    if (message.extra.dooms_tracker_swipes[swipeId]) {
                        message.extra.dooms_tracker_swipes[swipeId].characterThoughts = lines.join('\n');
                    }
                }
                break;
            }
        }
    }
    saveChatData();
    // Don't re-render to avoid overwriting user edits while they're still editing
    // The changes are already saved to lastGeneratedData and committedTrackerData
    // Re-rendering would cause the display to reset and lose focus
    // Only update chat thought overlays if editing thoughts field
    const thoughtsFieldName = presentCharsConfig?.thoughts?.name || 'Thoughts';
    const isEditingThoughts = field === thoughtsFieldName || field === 'thoughts';
    if (isEditingThoughts && extensionSettings.showThoughtsInChat) {
        // Update chat thought bubbles when thoughts are edited
        updateChatThoughts();
    }
}
/**
 * Updates or removes thought overlays in the chat.
 * Creates floating thought bubbles positioned near character avatars.
 */
export function updateChatThoughts() {
    const _debug = extensionSettings.debugMode;
    if (_debug) console.log('[Dooms Tracker] ======== updateChatThoughts called ========');
    // Remove any existing inline thought dropdowns from previous renders,
    // remembering which ones the user had expanded so a re-insert (e.g. the
    // post-decoration refresh after each message) doesn't collapse them.
    const openThoughtCharacters = new Set();
    $('.dooms-inline-thought[open]').each(function () {
        const character = $(this).attr('data-character');
        if (character) openThoughtCharacters.add(character);
    });
    $('.dooms-inline-thought').remove();
    // If extension is disabled, thoughts in chat are disabled, or no thoughts, just return
    if (!extensionSettings.enabled || !extensionSettings.showThoughtsInChat || !lastGeneratedData.characterThoughts) {
        if (_debug) console.log('[Dooms Tracker] Inline thoughts skipped - enabled:', extensionSettings.enabled, 'showThoughtsInChat:', extensionSettings.showThoughtsInChat, 'hasData:', !!lastGeneratedData.characterThoughts);
        return;
    }
    // Parse the Present Characters data to get thoughts. Names with an open
    // duplicate-decision popup are held back (same rule as the PCP/panel) —
    // covers both the JSON and legacy-text parse paths in one place.
    const thoughtsArray = parseThoughtsArray().filter(t => !hasPendingAliasDecision(t.name));
    if (_debug) {
        console.log('[Dooms Tracker] Parsed thoughts array:', thoughtsArray.length, 'thoughts');
        thoughtsArray.forEach(t => console.log('[Dooms Tracker]   -', t.name, ':', t.thought?.substring(0, 50) + '...'));
    }
    // If no thoughts parsed, return
    if (thoughtsArray.length === 0) {
        if (_debug) console.log('[Dooms Tracker] No thoughts parsed, returning');
        return;
    }
    // The chat's last reply, not its last non-user message: a system message
    // after the reply (SillyTavern's "Tool calls" record, a DES scene picture)
    // used to become the target as soon as it rendered, and the thoughts moved
    // off the reply into it, where nobody looked (field report: "thoughts
    // disappearing", a chat with a picture after every reply). The chat array
    // decides; the screen is only addressed by mesid.
    let $targetMessage = null;
    try {
        const at = lastReplyIndex(getContext().chat);
        if (at >= 0) {
            const $byId = $(`#chat .mes[mesid="${at}"]`);
            if ($byId.length) $targetMessage = $byId;
        }
    } catch (e) { $targetMessage = null; }
    if (!$targetMessage) {
        // No chat to ask (or the message is not on screen): the last message
        // on screen that is neither the player's nor a system message.
        const $messages = $('#chat .mes');
        for (let i = $messages.length - 1; i >= 0; i--) {
            const $message = $messages.eq(i);
            if ($message.attr('is_user') !== 'true' && $message.attr('is_system') !== 'true') {
                $targetMessage = $message;
                break;
            }
        }
    }
    if (!$targetMessage) {
        if (_debug) console.log('[Dooms Tracker] No target message found for inline thoughts');
        return;
    }
    if (_debug) console.log('[Dooms Tracker] Target message found, inserting inline thought dropdowns...');
    // Insert inline thought dropdowns into the message
    insertInlineThoughts($targetMessage, thoughtsArray, openThoughtCharacters);
}
/**
 * Parses character thoughts from lastGeneratedData into a simple array.
 * @returns {Array<{name: string, emoji: string, thought: string}>}
 */
function parseThoughtsArray() {
    let thoughtsArray = [];
    const thoughtsConfig = extensionSettings.trackerConfig?.presentCharacters?.thoughts;
    const thoughtsLabel = thoughtsConfig?.name || 'Thoughts';
    // Try JSON format first (memoized shared parse: read-only result)
    try {
        const parsed = parseTrackerJson(lastGeneratedData.characterThoughts);
        const charactersArray = Array.isArray(parsed) ? parsed : (parsed.characters || []);
        if (charactersArray.length > 0) {
            const offScene = /\b(not\s+(currently\s+)?(in|at|present|in\s+the)\s+(the\s+)?(scene|area|room|location|vicinity))\b|\b(off[\s-]?scene)\b|\b(not\s+present)\b|\b(absent)\b|\b(away\s+from\s+(the\s+)?scene)\b/i;
            thoughtsArray = charactersArray
                .filter(char => char.thoughts && char.thoughts.content && !offScene.test(char.thoughts.content))
                .map(char => ({
                    name: (char.name || ''),
                    emoji: char.emoji || '👤',
                    thought: char.thoughts.content
                }));
            if (extensionSettings.debugMode) console.log('[Dooms Tracker] Parsed JSON format thoughts:', thoughtsArray.length);
        }
    } catch (e) {
        if (extensionSettings.debugMode) console.log('[Dooms Tracker] Not JSON format, falling back to text parsing');
    }
    // If JSON parsing failed or returned empty, try text format
    if (thoughtsArray.length === 0 && lastGeneratedData.characterThoughts) {
        const lines = lastGeneratedData.characterThoughts.split('\n');
        let currentCharName = null;
        let currentCharEmoji = null;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line ||
                line.includes('Present Characters') ||
                line.includes('---') ||
                line.startsWith('```') ||
                line.trim() === '- …' ||
                line.includes('(Repeat the format')) {
                continue;
            }
            if (line.startsWith('- ')) {
                const name = line.substring(2).trim();
                if (name && name.toLowerCase() !== 'unavailable') {
                    currentCharName = name;
                    currentCharEmoji = null;
                } else {
                    currentCharName = null;
                    currentCharEmoji = null;
                }
            } else if (line.startsWith('Details:') && currentCharName) {
                const detailsContent = line.substring(line.indexOf(':') + 1).trim();
                const parts = detailsContent.split('|').map(p => p.trim());
                if (parts.length > 0) {
                    currentCharEmoji = parts[0];
                }
            } else if (line.startsWith(thoughtsLabel + ':') && currentCharName && currentCharEmoji) {
                const thoughtContent = line.substring(thoughtsLabel.length + 1).trim();
                if (thoughtContent) {
                    thoughtsArray.push({
                        name: currentCharName,
                        emoji: currentCharEmoji,
                        thought: thoughtContent
                    });
                }
            }
        }
    }
    return thoughtsArray;
}
/**
 * Inserts inline collapsible thought dropdowns into a chat message.
 * For each character with a thought, finds their dialogue in the message
 * and appends a <details> dropdown right after it.
 *
 * @param {jQuery} $message - The message element to insert thoughts into
 * @param {Array<{name: string, emoji: string, thought: string}>} thoughtsArray
 * @param {Set<string>} [openCharacters] - Lowercased character names whose dropdowns should start expanded
 */
function insertInlineThoughts($message, thoughtsArray, openCharacters) {
    const _debug = extensionSettings.debugMode;
    const $mesText = $message.find('.mes_text');
    if (!$mesText.length) {
        if (_debug) console.log('[Dooms Tracker] No .mes_text found in target message');
        return;
    }
    if (_debug) console.log('[Dooms Tracker] .mes_text found, HTML length:', $mesText.html().length);
    // Build a map of character name (lowercase) -> thought data
    const thoughtsMap = {};
    for (const t of thoughtsArray) {
        thoughtsMap[t.name.toLowerCase()] = t;
    }
    if (_debug) console.log('[Dooms Tracker] Thoughts map keys:', Object.keys(thoughtsMap));
    // Append all character thought dropdowns at the bottom of the message
    let insertedCount = 0;
    for (const [nameLower, thoughtData] of Object.entries(thoughtsMap)) {
        const $dropdown = createThoughtDropdown(thoughtData);
        if (openCharacters && openCharacters.has(nameLower)) {
            $dropdown.attr('open', '');
        }
        $mesText.append($dropdown);
        insertedCount++;
    }
    if (_debug) console.log('[Dooms Tracker] Inserted', insertedCount, 'inline thought dropdowns at end of message');
}
/**
 * Creates a single inline thought dropdown element.
 * @param {{name: string, emoji: string, thought: string}} thoughtData
 * @returns {jQuery} The dropdown element
 */
function createThoughtDropdown(thoughtData) {
    const $dropdown = $(`
        <details class="dooms-inline-thought" data-character="${thoughtData.name.toLowerCase()}">
            <summary class="dooms-inline-thought-summary">
                <span class="dooms-thought-icon">💭</span>
                <span class="dooms-thought-name">${thoughtData.emoji} ${thoughtData.name}'s thoughts</span>
                <button class="dooms-thought-tts" title="Read thoughts aloud"><i class="fa-solid fa-bullhorn"></i></button>
            </summary>
            <div class="dooms-inline-thought-content">
                ${thoughtData.thought}
            </div>
        </details>
    `);
    return $dropdown;
}
