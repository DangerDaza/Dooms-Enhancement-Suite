/**
 * Prompt Builder Module
 * Handles all AI prompt generation for RPG tracker data
 */
import { getContext } from '../../../../../../extensions.js';
import { chat, getCurrentChatDetails, characters, this_chid } from '../../../../../../../script.js';
import { selected_group, getGroupMembers, getGroupChat, groups } from '../../../../../../group-chats.js';
import { extensionSettings, committedTrackerData, lastGeneratedData } from '../../core/state.js';
import {
    buildQuestsJSONInstruction,
    buildInfoBoxJSONInstruction,
    buildCharactersJSONInstruction,
    buildPlayerJSONInstruction,
    buildVitalsGuidance,
    addLockInstruction,
    toFieldKey
} from './jsonPromptHelpers.js';
import { applyLocks } from './lockManager.js';
import { vitalDefs, vitalsFor, vitalsOn, playerVitalsOn, playerVitalDefs, hasFixedVitals, markFixedVitals, stripVitals, readVitals, formatVitalsLine } from '../../utils/vitals.js';
// Attributes (Phase 2): one read-only line, outside the tracker JSON.
import { buildAttributesLineForPrompt } from '../features/diceRolls.js';
// NOTE: InventoryV2 type import removed — inventory system removed (see git history)
/**
 * Default HTML prompt text
 */
export const DEFAULT_HTML_PROMPT = `If appropriate, include inline HTML, CSS, and JS segments whenever they enhance visual storytelling (e.g., for in-world screens, posters, books, letters, signs, crests, labels, etc.). Style them to match the setting's theme (e.g., fantasy, sci-fi), keep the text readable, and embed all assets directly (using inline SVGs only with no external scripts, libraries, or fonts). Use these elements freely and naturally within the narrative as characters would encounter them, including animations, 3D effects, pop-ups, dropdowns, websites, and so on. Do not wrap the HTML/CSS/JS in code fences!`;
/**
 * Default Dialogue Coloring prompt text
 */
export const DEFAULT_DIALOGUE_COLORING_PROMPT = `Wrap all character/NPC "dialogues" in unique <font color=######>tags</font>, exemplary: <font color=#abc123>"You're pretty good."</font> Assign a distinct color to each speaker and reuse it whenever they speak again. Every character must have their own unique color — never share or reuse one character's color for another, even for characters not currently in the scene. ALSO record the exact same hex on each character's "color" field in the characters tracker JSON so the renderer knows which color belongs to which speaker without guessing.`;
// NOTE: Deception, Omniscience Filter, CYOA, and Spotify prompts have been
// removed (see git history).
/**
 * Default Narrator Mode prompt text (customizable by users)
 */
export const DEFAULT_NARRATOR_PROMPT = `Infer the identity and details of characters present in each scene from the story context below. Do not use fixed character references; instead, identify characters naturally based on their actions, dialogue, and descriptions in the narrative.`;
/**
 * Default Context Instructions prompt text (customizable by users)
 */
export const DEFAULT_CONTEXT_INSTRUCTIONS_PROMPT = `The context above is information about the current scene, and what follows is the last message in the chat history. Ensure these details naturally reflect and influence the narrative. Character behavior, dialogue, and story events should acknowledge these conditions when relevant, such as fatigue affecting performance, low hygiene influencing social interactions, environmental factors shaping the scene, or a character's emotional state coloring their responses.`;
/**
 * Gets character card information for current chat (handles both single and group chats)
 * @returns {string} Formatted character information
 */
async function getCharacterCardsInfo() {
    let characterInfo = '';
    // Narrator mode: use character card as narrator context, infer characters from story context
    if (extensionSettings.narratorMode) {
        if (this_chid !== undefined && characters && characters[this_chid]) {
            const character = characters[this_chid];
            characterInfo += 'You are acting as the narrator for this story. The narrator card provides context for the story tone and style:\n\n';
            characterInfo += `<narrator>\n`;
            if (character.description) {
                characterInfo += `${character.description}\n`;
            }
            if (character.personality) {
                characterInfo += `${character.personality}\n`;
            }
            characterInfo += `</narrator>\n\n`;
            // Use custom narrator prompt if available, otherwise use default
            const narratorPrompt = extensionSettings.customNarratorPrompt || DEFAULT_NARRATOR_PROMPT;
            characterInfo += narratorPrompt + '\n\n';
        }
        return characterInfo;
    }
    // Check if in group chat
    if (selected_group) {
        // Find the current group directly from the groups array
        const group = groups.find(g => g.id === selected_group);
        const groupMembers = getGroupMembers(selected_group);
        if (groupMembers && groupMembers.length > 0) {
            characterInfo += 'Characters in this roleplay:\n\n';
            // Filter out disabled (muted) members
            const disabledMembers = group?.disabled_members || [];
            let characterIndex = 0;
            groupMembers.forEach((member) => {
                if (!member || !member.name) return;
                // Skip muted characters - check against avatar filename
                if (member.avatar && disabledMembers.includes(member.avatar)) {
                    return;
                }
                characterIndex++;
                characterInfo += `<character${characterIndex}="${member.name}">\n`;
                if (member.description) {
                    characterInfo += `${member.description}\n`;
                }
                if (member.personality) {
                    characterInfo += `${member.personality}\n`;
                }
                characterInfo += `</character${characterIndex}>\n\n`;
            });
        }
    } else if (this_chid !== undefined && characters && characters[this_chid]) {
        // Single character chat
        const character = characters[this_chid];
        characterInfo += 'Character in this roleplay:\n\n';
        characterInfo += `<character="${character.name}">\n`;
        if (character.description) {
            characterInfo += `${character.description}\n`;
        }
        if (character.personality) {
            characterInfo += `${character.personality}\n`;
        }
        characterInfo += `</character>\n\n`;
    }
    return characterInfo;
}
// NOTE: buildInventorySummary() and buildAttributesString() have been removed (see git history)
/**
 * Generates an example block showing current tracker states in markdown code blocks.
 * Uses COMMITTED data (not displayed data) for generation context.
 *
 * @returns {string} Formatted example text with tracker data in code blocks
 */
export function generateTrackerExample() {
    let example = '';
    // Use COMMITTED data for generation context, not displayed data
    // Apply locks before sending to AI (for JSON format only)
    // Build unified JSON structure with proper wrapper keys
    const parts = [];
    if (extensionSettings.showQuests && committedTrackerData.quests) {
        try {
            JSON.parse(committedTrackerData.quests);
            const lockedData = applyLocks(committedTrackerData.quests, 'quests');
            parts.push(`  "quests": ${lockedData}`);
        } catch {
            example += '```\n' + committedTrackerData.quests + '\n```\n';
        }
    }
    if (extensionSettings.showInfoBox && committedTrackerData.infoBox) {
        try {
            JSON.parse(committedTrackerData.infoBox);
            const lockedData = applyLocks(committedTrackerData.infoBox, 'infoBox');
            parts.push(`  "infoBox": ${lockedData}`);
        } catch {
            example += '```\n' + committedTrackerData.infoBox + '\n```\n';
        }
    }
    // Vitals: a fixed vital (ai: false) is shown to the AI as locked, so the
    // lock sentence already in the prompt covers it. DES enforces the value
    // after parsing regardless (src/utils/vitals.js). Off, stats a chat
    // stored while they were on are left out, or the AI keeps tracking them.
    const vitalsActive = vitalsOn(extensionSettings);
    const defs = vitalsActive ? vitalDefs(extensionSettings) : [];
    const lockFixed = vitalsActive && hasFixedVitals(defs);
    if (extensionSettings.showCharacterThoughts && committedTrackerData.characterThoughts) {
        try {
            JSON.parse(committedTrackerData.characterThoughts);
            let lockedData = applyLocks(committedTrackerData.characterThoughts, 'characters');
            if (lockFixed) {
                lockedData = JSON.stringify(markFixedVitals(JSON.parse(lockedData), defs), null, 2);
            } else if (!vitalsActive) {
                const parsed = JSON.parse(lockedData);
                const bare = stripVitals(parsed);
                if (bare !== parsed) lockedData = JSON.stringify(bare, null, 2);
            }
            parts.push(`  "characters": ${lockedData}`);
        } catch {
            example += '```\n' + committedTrackerData.characterThoughts + '\n```';
        }
    }
    if (vitalsActive && playerVitalsOn(extensionSettings) && committedTrackerData.player) {
        try {
            const parsed = JSON.parse(committedTrackerData.player);
            const shown = lockFixed ? markFixedVitals(parsed, defs) : parsed;
            parts.push(`  "player": ${JSON.stringify(shown, null, 2)}`);
        } catch {
            // A malformed player blob is left out of the example rather than
            // breaking the JSON the AI is asked to copy.
        }
    }
    // If we have JSON parts, wrap them in unified structure
    if (parts.length > 0) {
        example = '{\n' + parts.join(',\n') + '\n}';
    }
    return example.trim();
}
/**
 * Generates the instruction portion - format specifications and guidelines.
 * NOW USES JSON FORMAT (v3) instead of text format
 *
 * @param {boolean} includeHtmlPrompt - Whether to include the HTML prompt (true for main generation, false for separate tracker generation)
 * @param {boolean} includeContinuation - Whether to include "After updating the trackers, continue..." instruction
 * @param {boolean} includeAttributes - Whether to include RPG attributes (false for separate tracker generation)
 * @returns {string} Formatted instruction text for the AI
 */
/**
 * The built-in Tracker Instructions text, with {userName} still in it. The
 * Prompts window shows this, so what it prefills is what DES really sends
 * (audit #4: it used to prefill an older text, and Save stored that).
 * @param {boolean} compact - the Compact Tracker Prompt setting
 */
export function defaultTrackerInstructions(compact) {
    if (compact) {
        return 'Replace every placeholder with concrete in-world details {userName} perceives (e.g. "Location" -> "Forest Clearing"); numbers replace X. Exclude {userName} from "characters" — NPCs only. List every NPC in the scene, one entry each, including anyone who arrives or speaks in this reply, and drop one only when they leave; a rule about how many characters the story features per reply does not cap this list. Carry the previous trackers forward, changing values realistically per the user\'s actions, time passing, and consequences.';
    }
    return 'Replace X with actual numbers (e.g., 69) and replace all placeholders with concrete in-world details that {userName} perceives about the current scene and the present characters. For example: "Location" becomes "Forest Clearing", "Mood Emoji" becomes "😊". DO NOT include {userName} in the characters section, only NPCs. Include every NPC present in the scene, one entry each, including anyone who arrives or speaks in this reply, and drop a character only when they have left; any rule about how many characters the story features per reply does not limit this list. '
        + 'Consider the last trackers in the conversation (if they exist). Manage them accordingly and realistically; raise, lower, change, or keep the values unchanged based on the user\'s actions, the passage of time, and logical consequences.';
}
/**
 * The built-in continuation text (what follows the tracker block).
 * @param {boolean} compact - the Compact Tracker Prompt setting
 */
export function defaultTrackerContinuation(compact) {
    if (compact) {
        return 'Then continue the story directly from the last message, letting the tracker state (environment, moods, conditions) naturally shape the narrative. Replace every bracketed placeholder with real content — no brackets in the output.';
    }
    return 'After updating the trackers, continue directly from where the last message in the chat history left off. Ensure the trackers you provide naturally reflect and influence the narrative. Character behavior, dialogue, and story events should acknowledge these conditions when relevant, such as environmental factors shaping the scene, a character\'s emotional state coloring their responses, and so on. Remember, all bracketed placeholders (e.g., [Location], [Mood Emoji]) MUST be replaced with actual content without the square brackets.';
}
/**
 * Builds the tracker block exactly as the AI receives it: the universal
 * header, the instruction portion, the lock rules, and the generated FORMAT
 * specification for every enabled tracker section.
 *
 * Split out of generateTrackerInstructions so the Tracker Prompt editor can
 * show — and let the user replace — the real thing rather than a paraphrase.
 * Returns text with NO leading newline; the caller supplies the separator.
 *
 * @param {string} userName - substituted into the instruction copy
 * @param {boolean} compact - honours the Compact Tracker Prompt setting
 * @returns {string}
 */
export function buildTrackerPromptBlock(userName, compact) {
    let out = compact
        ? 'Start every reply with ONE JSON code block updating the trackers, exactly in the format shown below. '
        : 'At the start of every reply, you must attach an update to the trackers in EXACTLY the JSON format shown below as a single unified JSON object containing all enabled tracker fields. ';
    // Instruction portion (separately editable, and included here so the
    // Tracker Prompt editor shows the assembled result rather than a stub).
    const customPrompt = extensionSettings.customTrackerInstructionsPrompt;
    out += (customPrompt || defaultTrackerInstructions(compact)).replace(/{userName}/g, userName);
    out += addLockInstruction('');
    // Format specification — one unified JSON object across enabled sections.
    const enabledTrackers = [];
    if (extensionSettings.showQuests) enabledTrackers.push('quests');
    if (extensionSettings.showInfoBox) enabledTrackers.push('infoBox');
    if (extensionSettings.showCharacterThoughts) enabledTrackers.push('characters');
    // Vitals: the persona's own block rides after "characters".
    const playerOn = playerVitalsOn(extensionSettings);
    if (playerOn) enabledTrackers.push('player');
    if (enabledTrackers.length > 0) {
        out += '\n\nFORMAT:\n\nProvide EXACTLY ONE JSON code block with ALL tracker sections wrapped in a single object:\n\n```json\n{\n';
        if (extensionSettings.showQuests) {
            out += '  "quests": ';
            const questsJSON = buildQuestsJSONInstruction();
            out += questsJSON.split('\n').map((line, i) => i === 0 ? line : '  ' + line).join('\n');
            out += enabledTrackers.indexOf('quests') < enabledTrackers.length - 1 ? ',\n' : '\n';
        }
        if (extensionSettings.showInfoBox) {
            out += '  "infoBox": ';
            const infoBoxJSON = buildInfoBoxJSONInstruction();
            out += infoBoxJSON.split('\n').map((line, i) => i === 0 ? line : '  ' + line).join('\n');
            out += enabledTrackers.indexOf('infoBox') < enabledTrackers.length - 1 ? ',\n' : '\n';
        }
        if (extensionSettings.showCharacterThoughts) {
            out += '  "characters": ';
            const charactersJSON = buildCharactersJSONInstruction();
            out += charactersJSON.split('\n').map((line, i) => i === 0 ? line : '  ' + line).join('\n');
            out += enabledTrackers.indexOf('characters') < enabledTrackers.length - 1 ? ',\n' : '';
        }
        if (playerOn) {
            out += '  "player": ';
            const playerJSON = buildPlayerJSONInstruction();
            out += playerJSON.split('\n').map((line, i) => i === 0 ? line : '  ' + line).join('\n');
        }
        out += compact
            ? '\n}\n```\n\nONE unified JSON object only — never separate blocks.'
            : '\n}\n```\n\nDo NOT output multiple separate JSON objects. Everything must be in ONE unified object with the keys shown above.';
        // Vitals guidance: one paragraph, only when vitals are on.
        if (vitalsOn(extensionSettings)) {
            out += '\n\n' + buildVitalsGuidance(compact, userName);
        }
    }
    return out;
}

/**
 * The text the Tracker Prompt editor shows: the user's saved override when
 * there is one, otherwise the freshly generated block. Used to prefill the
 * editor and to power Restore Default.
 *
 * @param {{ generatedOnly?: boolean }} [options] - generatedOnly ignores any
 *        saved override (Restore Default / "what would DES send by itself").
 * @returns {string}
 */
export function getAssembledTrackerPrompt({ generatedOnly = false } = {}) {
    if (!generatedOnly) {
        const override = (extensionSettings.customTrackerPrompt || '').trim();
        if (override) return override;
    }
    let userName = 'User';
    try { userName = getContext().name1 || 'User'; } catch (e) { /* editor may open before context */ }
    return buildTrackerPromptBlock(userName, extensionSettings.compactPrompts !== false);
}

/**
 * Keys DES's panels read out of the tracker JSON, so the editor can warn when
 * an edit drops one. Renaming a key is allowed — the AI will produce it — but
 * the panel looking for the old name then renders nothing, and that surprise
 * is worth flagging BEFORE it happens rather than leaving a user to wonder why
 * their Scene Tracker went blank.
 *
 * Only keys for sections the user actually has enabled are reported.
 * @param {string} promptText
 * @returns {Array<{key: string, label: string}>}
 */
export function getTrackerPromptKeyWarnings(promptText) {
    const text = String(promptText || '');
    const missing = [];
    const need = (key, label) => {
        // Match the JSON key as written in the spec ("key":), which is how
        // every generated section declares it.
        const re = new RegExp('"' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"\\s*:');
        if (!re.test(text)) missing.push({ key, label });
    };
    if (extensionSettings.showQuests) need('quests', 'Quests panel');
    if (extensionSettings.showInfoBox) {
        need('infoBox', 'Scene Tracker');
        const widgets = extensionSettings.trackerConfig?.infoBox?.widgets || {};
        if (widgets.location?.enabled !== false) need('location', 'Scene Tracker — Location');
        if (widgets.time?.enabled !== false) need('time', 'Scene Tracker — Time');
        if (widgets.date?.enabled !== false) need('date', 'Scene Tracker — Date');
        if (widgets.weather?.enabled) need('weather', 'Weather effects');
    }
    if (extensionSettings.showCharacterThoughts) {
        need('characters', 'Present Characters');
        need('name', 'Present Characters — character names');
        if (vitalsOn(extensionSettings)) need('stats', 'Vitals');
    }
    if (playerVitalsOn(extensionSettings)) need('player', 'Vitals — your character');
    // doomTension rides inside the infoBox block, so it's only ever asked for
    // when the Scene Tracker is on. Warning on doomCounter alone flagged DES's
    // own untouched default prompt as broken for anyone running the Doom
    // Counter with the Scene Tracker off.
    if (extensionSettings.doomCounter?.enabled && extensionSettings.showInfoBox) {
        need('doomTension', 'Doom Counter');
    }
    return missing;
}

export function generateTrackerInstructions(includeHtmlPrompt = true, includeContinuation = true) {
    const userName = getContext().name1;
    let instructions = '';
    // Check if any trackers are enabled (the persona's vitals count as one)
    const hasAnyTrackers = extensionSettings.showQuests || extensionSettings.showInfoBox || extensionSettings.showCharacterThoughts
        || playerVitalsOn(extensionSettings);
    // Only add tracker instructions if at least one tracker is enabled
    const compact = extensionSettings.compactPrompts !== false;
    if (hasAnyTrackers) {
        // The tracker block (header + instruction + lock rules + FORMAT spec)
        // is user-editable as ONE piece — see buildTrackerPromptBlock and the
        // Tracker Prompt editor. A saved override is sent verbatim; {userName}
        // still substitutes so a macro the user typed keeps working when they
        // switch personas. The continuation instruction below is NOT part of
        // the override: it has its own editor, and letting two editors write
        // the same text is how settings drift.
        const override = (extensionSettings.customTrackerPrompt || '').trim();
        instructions += '\n' + (override
            ? override.replace(/{userName}/g, userName)
            : buildTrackerPromptBlock(userName, compact));
        // Attributes (Phase 2): read-only context, outside the editable block
        // so it still arrives when the user has replaced the tracker prompt.
        const attributesLine = buildAttributesLineForPrompt();
        if (attributesLine) instructions += '\n\n' + attributesLine;
        // Only add continuation instruction if includeContinuation is true
        if (includeContinuation) {
            const customPrompt = extensionSettings.customTrackerContinuationPrompt;
            instructions += '\n\n' + (customPrompt || defaultTrackerContinuation(compact)) + '\n\n';
        }
    } else {
        // No tracker on at all: the attributes line can still be worth sending.
        const attributesLine = buildAttributesLineForPrompt();
        if (attributesLine) instructions += '\n' + attributesLine;
    }
    // Append HTML prompt if enabled AND includeHtmlPrompt is true
    if (extensionSettings.enableHtmlPrompt && includeHtmlPrompt) {
        // Add newlines only if we had tracker instructions
        if (hasAnyTrackers) {
            instructions += ``;
        } else {
            instructions += `\n`;
        }
        // Use custom HTML prompt if set, otherwise use default
        const htmlPrompt = extensionSettings.customHtmlPrompt || DEFAULT_HTML_PROMPT;
        instructions += htmlPrompt;
    }
    // NOTE: Spotify music prompt injection was here — removed (see git history)
    return instructions;
}
/**
 * Formats tracker data as human-readable text for context injection.
 * Converts JSON format to a concise, natural language summary.
 * @param {string} jsonData - JSON formatted tracker data
 * @param {string} trackerType - Type of tracker ('userStats', 'infoBox', 'characters')
 * @param {string} userName - User's name for personalization
 * @returns {string} Formatted text summary
 */
function formatTrackerDataForContext(jsonData, trackerType, userName) {
    if (!jsonData) return '';
    try {
        const data = typeof jsonData === 'string' ? JSON.parse(jsonData) : jsonData;
        let formatted = '';
// Helper to extract value from potentially locked fields and common object formats
        const getValue = (field) => {
            if (field === null || field === undefined) return '';
            // If it's a locked object with {value, locked}, extract the value
            if (field && typeof field === 'object' && !Array.isArray(field) && 'value' in field) {
                return getValue(field.value); // Recursively handle in case value itself is locked
            }
            // If it's a regular value, return as string
            if (typeof field !== 'object') {
                return String(field);
            }
            // For arrays of strings, join them
            if (Array.isArray(field)) {
                return field.map(item => getValue(item)).filter(Boolean).join(', ');
            }
            // Handle common object formats
            if (field && typeof field === 'object') {
                // Status object: {mood, [customFields...]}
                if ('mood' in field) {
                    const statusParts = [];
                    const mood = getValue(field.mood);
                    if (mood) statusParts.push(mood);
                    // Add all other status fields (custom fields)
                    for (const [key, value] of Object.entries(field)) {
                        if (key !== 'mood') {
                            const fieldValue = getValue(value);
                            if (fieldValue && fieldValue !== 'None') {
                                statusParts.push(fieldValue);
                            }
                        }
                    }
                    return statusParts.join(' - ');
                }
                // Skill/item/quest objects: {name}, {title}, {name, quantity}
                if ('name' in field) {
                    const name = getValue(field.name);
                    if ('quantity' in field && field.quantity > 1) {
                        return `${name} (x${field.quantity})`;
                    }
                    return name;
                }
                if ('title' in field) {
                    return getValue(field.title);
                }
                // Time object: {start, end}
                if ('start' in field && 'end' in field) {
                    return `${getValue(field.start)} - ${getValue(field.end)}`;
                }
                // Weather object: {emoji, forecast}
                if ('emoji' in field && 'forecast' in field) {
                    return `${getValue(field.emoji)} ${getValue(field.forecast)}`;
                }
                // Generic object fallback: create key-value pairs
                const keys = Object.keys(field);
                if (keys.length > 0 && keys.length <= 3) {
                    const values = keys.map(k => {
                        const val = getValue(field[k]);
                        return val ? `${k}: ${val}` : null;
                    }).filter(Boolean);
                    if (values.length > 0) {
                        return values.join(', ');
                    }
                }
            }
            return '';
        };
        if (trackerType === 'quests') {
            // Quests (independent top-level tracker)
            // Main quest - handle string, array, or object with {title}
            if (data.main) {
                if (typeof data.main === 'string') {
                    const mainQuest = getValue(data.main);
                    if (mainQuest && mainQuest !== 'None') formatted += `Main Quest: ${mainQuest}\n`;
                } else if (Array.isArray(data.main) && data.main.length > 0) {
                    const questsList = data.main.map(q => getValue(q)).filter(q => q);
                    if (questsList.length > 0) formatted += `Main Quests: ${questsList.join(', ')}\n`;
                } else if (typeof data.main === 'object') {
                    const mainQuest = getValue(data.main);
                    if (mainQuest && mainQuest !== 'None') formatted += `Main Quest: ${mainQuest}\n`;
                }
            }
            // Optional quests
            if (data.optional && Array.isArray(data.optional) && data.optional.length > 0) {
                const questsList = data.optional.map(q => getValue(q)).filter(q => q);
                if (questsList.length > 0) formatted += `Optional Quests: ${questsList.join(', ')}\n`;
            }
        } else if (trackerType === 'infoBox') {
            formatted += `Info Box:\n`;
            if (data.location) formatted += `Location: ${getValue(data.location)}\n`;
            if (data.date) formatted += `Date: ${getValue(data.date)}\n`;
            if (data.time) formatted += `Time: ${getValue(data.time)}\n`;
            if (data.weather) formatted += `Weather: ${getValue(data.weather)}\n`;
            if (data.temperature) formatted += `Temperature: ${getValue(data.temperature)}\n`;
            // Custom fields
            const knownFields = ['location', 'date', 'time', 'weather', 'temperature'];
            for (const [key, value] of Object.entries(data)) {
                if (!knownFields.includes(key)) {
                    const val = getValue(value);
                    if (val) {
                        // Convert camelCase to Title Case with spaces (recentEvents -> Recent Events)
                        const displayName = key
                            .replace(/([A-Z])/g, ' $1')
                            .replace(/^./, str => str.toUpperCase())
                            .trim();
                        formatted += `${displayName}: ${val}\n`;
                    }
                }
            }
        } else if (trackerType === 'characters') {
            if (Array.isArray(data)) {
                formatted += `Present Characters:\n`;
                for (const char of data) {
                    const charName = getValue(char.name) || 'Unknown';
                    formatted += `- ${charName}:\n`;
                    // Details section - parse all custom fields
                    if (char.details && typeof char.details === 'object') {
                        for (const [key, value] of Object.entries(char.details)) {
                            const fieldValue = getValue(value);
                            if (fieldValue) {
                                // Convert camelCase/snake_case to Title Case with spaces
                                const fieldName = key
                                    .replace(/_/g, ' ')
                                    .replace(/([A-Z])/g, ' $1')
                                    .replace(/^./, str => str.toUpperCase())
                                    .trim();
                                formatted += `  ${fieldName}: ${fieldValue}\n`;
                            }
                        }
                    }
                    // Relationship - check both Relationship (new format) and relationship (old format)
                    const relationshipValue = char.Relationship || char.relationship;
                    if (relationshipValue) {
                        let relValue;
                        if (typeof relationshipValue === 'object' && !Array.isArray(relationshipValue) && 'status' in relationshipValue) {
                            relValue = getValue(relationshipValue.status);
                        } else {
                            relValue = getValue(relationshipValue);
                        }
                        if (relValue) formatted += `  Relationship: ${relValue}\n`;
                    }
                    // Thoughts
                    if (char.thoughts) {
                        let thoughtValue;
                        if (typeof char.thoughts === 'object' && !Array.isArray(char.thoughts) && 'content' in char.thoughts) {
                            thoughtValue = getValue(char.thoughts.content);
                        } else {
                            thoughtValue = getValue(char.thoughts);
                        }
                        if (thoughtValue) formatted += `  Thoughts: ${thoughtValue}\n`;
                    }
                    // Vitals, in either shape. Off means nothing: stats a chat stored
                    // while vitals were on are not read back to the AI.
                    if (char.stats && typeof char.stats === 'object' && vitalsOn(extensionSettings)) {
                        const defs = vitalsFor(vitalDefs(extensionSettings), { name: charName });
                        const line = formatVitalsLine(readVitals(char.stats, defs), defs);
                        if (line) formatted += `  Vitals: ${line}\n`;
                    }
                }
            }
        }
        return formatted;
    } catch (e) {
        console.warn('[Dooms Tracker] Failed to format tracker data for context:', e);
        console.warn('[Dooms Tracker] Error details:', e.stack);
        return ''; // Return empty string on error to avoid breaking context
    }
}
/**
 * Formats historical tracker data from a message's dooms_tracker_swipes data.
 * Only includes tracker fields that have persistInHistory enabled in trackerConfig,
 * unless useAllEnabled is true, in which case it includes all enabled fields.
 * Uses the same formatting as formatTrackerDataForContext but filtered by persistence settings.
 *
 * @param {Object} trackerData - The tracker data from message.extra.dooms_tracker_swipes[swipeId]
 * @param {Object} trackerConfig - The tracker configuration from extensionSettings.trackerConfig
 * @param {string} userName - The user's name for personalization
 * @param {boolean} [useAllEnabled=false] - If true, include all enabled fields instead of only persistInHistory fields
 * @returns {string} Formatted historical context or empty string if nothing to include
 */
export function formatHistoricalTrackerData(trackerData, trackerConfig, userName, useAllEnabled = false) {
    if (!trackerData || !trackerConfig) {
        return '';
    }
    // Helper to check if a field should be included
    const shouldInclude = (config) => {
        if (useAllEnabled) {
            return config?.enabled !== false; // Include if enabled (default true for most fields)
        }
        return config?.persistInHistory === true;
    };
    // Helper to check if a stat/attribute should be included
    const shouldIncludeStat = (configStat) => {
        if (useAllEnabled) {
            return configStat?.enabled !== false;
        }
        return configStat?.persistInHistory === true;
    };
    let formatted = '';
    // Helper to safely get values
    const getValue = (field) => {
        if (field === null || field === undefined) return '';
        if (field && typeof field === 'object' && !Array.isArray(field) && 'value' in field) {
            return getValue(field.value);
        }
        if (typeof field !== 'object') {
            return String(field);
        }
        if (Array.isArray(field)) {
            return field.map(item => getValue(item)).filter(Boolean).join(', ');
        }
        if (field && typeof field === 'object') {
            if ('start' in field && 'end' in field) {
                return `${getValue(field.start)} - ${getValue(field.end)}`;
            }
            if ('emoji' in field && 'forecast' in field) {
                return `${getValue(field.emoji)} ${getValue(field.forecast)}`;
            }
            if ('name' in field) {
                const name = getValue(field.name);
                if ('quantity' in field && field.quantity > 1) {
                    return `${name} (x${field.quantity})`;
                }
                return name;
            }
            if ('title' in field) {
                return getValue(field.title);
            }
        }
        return '';
    };
    try {
        // Process quests if present and persistence is enabled
        if (trackerData.quests) {
            const questsConfig = trackerConfig.quests;
            const shouldIncludeQuests = useAllEnabled || questsConfig?.persistInHistory;
            if (shouldIncludeQuests) {
                const questsData = typeof trackerData.quests === 'string'
                    ? JSON.parse(trackerData.quests)
                    : trackerData.quests;
                let questsFormatted = '';
                if (questsData.main) {
                    const mainQuest = getValue(questsData.main);
                    if (mainQuest && mainQuest !== 'None') questsFormatted += `Quest: ${mainQuest}, `;
                }
                if (questsData.optional && Array.isArray(questsData.optional) && questsData.optional.length > 0) {
                    const questsList = questsData.optional.map(q => getValue(q)).filter(q => q);
                    if (questsList.length > 0) questsFormatted += `Side Quests: ${questsList.join(', ')}, `;
                }
                if (questsFormatted) {
                    formatted += `Quests: ${questsFormatted.slice(0, -2)}\n`;
                }
            }
        }
        // Backward compatibility: Process quests nested inside userStats from legacy data
        if (!trackerData.quests && trackerData.userStats) {
            const userStatsData = typeof trackerData.userStats === 'string'
                ? JSON.parse(trackerData.userStats)
                : trackerData.userStats;
            if (userStatsData.quests) {
                const questsConfig = trackerConfig.quests;
                const shouldIncludeQuests = useAllEnabled || questsConfig?.persistInHistory;
                if (shouldIncludeQuests) {
                    const quests = userStatsData.quests;
                    let questsFormatted = '';
                    if (quests.main) {
                        const mainQuest = getValue(quests.main);
                        if (mainQuest && mainQuest !== 'None') questsFormatted += `Quest: ${mainQuest}, `;
                    }
                    if (questsFormatted) {
                        formatted += `Quests: ${questsFormatted.slice(0, -2)}\n`;
                    }
                }
            }
        }
        // Process infoBox if present and has persistence-enabled widgets
        if (trackerData.infoBox) {
            const infoBoxConfig = trackerConfig.infoBox;
            const infoBoxData = typeof trackerData.infoBox === 'string'
                ? JSON.parse(trackerData.infoBox)
                : trackerData.infoBox;
            let infoFormatted = '';
            // Date
            if (shouldInclude(infoBoxConfig.widgets.date) && infoBoxData.date) {
                const date = getValue(infoBoxData.date);
                if (date) infoFormatted += `Date: ${date}, `;
            }
            // Time
            if (shouldInclude(infoBoxConfig.widgets.time) && infoBoxData.time) {
                const time = getValue(infoBoxData.time);
                if (time) infoFormatted += `Time: ${time}, `;
            }
            // Weather
            if (shouldInclude(infoBoxConfig.widgets.weather) && infoBoxData.weather) {
                const weather = getValue(infoBoxData.weather);
                if (weather) infoFormatted += `Weather: ${weather}, `;
            }
            // Temperature
            if (shouldInclude(infoBoxConfig.widgets.temperature) && infoBoxData.temperature) {
                const temp = getValue(infoBoxData.temperature);
                if (temp) infoFormatted += `Temp: ${temp}, `;
            }
            // Location
            if (shouldInclude(infoBoxConfig.widgets.location) && infoBoxData.location) {
                const location = getValue(infoBoxData.location);
                if (location) infoFormatted += `Location: ${location}, `;
            }
            // Recent Events
            if (shouldInclude(infoBoxConfig.widgets.recentEvents) && infoBoxData.recentEvents) {
                const events = getValue(infoBoxData.recentEvents);
                if (events) infoFormatted += `Events: ${events}, `;
            }
            // User-defined custom scene fields
            for (const field of (infoBoxConfig.customFields || [])) {
                if (!field || !field.name || !shouldIncludeStat(field)) continue;
                const key = toFieldKey(field.name);
                if (!key || infoBoxData[key] === undefined) continue;
                const value = getValue(infoBoxData[key]);
                if (value) {
                    const label = field.name.replace(/\s*\(.*\)\s*$/, '').trim();
                    infoFormatted += `${label}: ${value}, `;
                }
            }
            if (infoFormatted) {
                formatted += infoFormatted.slice(0, -2) + '\n';
            }
        }
        // Process characterThoughts if present and has persistence-enabled fields
        if (trackerData.characterThoughts) {
            const charsConfig = trackerConfig.presentCharacters;
            const charsData = typeof trackerData.characterThoughts === 'string'
                ? JSON.parse(trackerData.characterThoughts)
                : trackerData.characterThoughts;
            // Characters can be an array or wrapped in an object
            const characters = Array.isArray(charsData) ? charsData : (charsData.characters || []);
            for (const char of characters) {
                if (!char || !char.name) continue;
                let charFormatted = '';
                // Custom fields (appearance, demeanor, etc.)
                if (char.details && typeof char.details === 'object') {
                    for (const field of charsConfig.customFields) {
                        if (shouldIncludeStat(field) && char.details[field.id]) {
                            const value = getValue(char.details[field.id]);
                            if (value) charFormatted += `${field.name}: ${value}, `;
                        }
                    }
                }
                // Thoughts
                if (shouldInclude(charsConfig.thoughts) && char.thoughts) {
                    const thoughts = typeof char.thoughts === 'object' && char.thoughts.content
                        ? getValue(char.thoughts.content)
                        : getValue(char.thoughts);
                    if (thoughts) charFormatted += `Thinking: ${thoughts}, `;
                }
                // Vitals (Settings → Stats → Include in history)
                if (shouldInclude(charsConfig.characterStats) && char.stats && vitalsOn(extensionSettings)) {
                    const defs = vitalsFor(vitalDefs(extensionSettings), { name: getValue(char.name) || '' });
                    const line = formatVitalsLine(readVitals(char.stats, defs), defs);
                    if (line) charFormatted += `Vitals: ${line}, `;
                }
                if (charFormatted) {
                    formatted += `${getValue(char.name)}: ${charFormatted.slice(0, -2)}\n`;
                }
            }
        }
        // Vitals: the persona's own block, under the same toggle
        if (trackerData.player && playerVitalsOn(extensionSettings)
            && shouldInclude(trackerConfig.presentCharacters?.characterStats)) {
            const playerData = typeof trackerData.player === 'string'
                ? JSON.parse(trackerData.player)
                : trackerData.player;
            const defs = playerVitalDefs(extensionSettings);
            const line = formatVitalsLine(readVitals(playerData?.stats, defs), defs);
            if (line) formatted += `${userName}: Vitals: ${line}\n`;
        }
        return formatted.trim();
    } catch (e) {
        console.warn('[Dooms Tracker] Failed to format historical tracker data:', e);
        return '';
    }
}
/**
 * Generates a formatted contextual summary for SEPARATE mode injection.
 * Includes the full tracker data in original format (without code fences and separators).
 * Uses COMMITTED data (not displayed data) for generation context.
 *
 * @returns {string} Formatted contextual summary
 */
export function generateContextualSummary() {
    // Use COMMITTED data for generation context, not displayed data
    const userName = getContext().name1;
    let summary = '';
    // Add Quests tracker data if enabled
    if (extensionSettings.showQuests && committedTrackerData.quests) {
        try {
            const formatted = formatTrackerDataForContext(committedTrackerData.quests, 'quests', userName);
            if (formatted) {
                summary += formatted + '\n';
            }
        } catch (e) {
            console.warn('[Dooms Tracker] Failed to format quests for context:', e);
        }
    }
    // Add Info Box tracker data if enabled
    if (extensionSettings.showInfoBox && committedTrackerData.infoBox) {
        try {
            const formatted = formatTrackerDataForContext(committedTrackerData.infoBox, 'infoBox', userName);
            if (formatted) {
                summary += formatted + '\n';
            }
        } catch (e) {
            console.warn('[Dooms Tracker] Failed to format infoBox for context:', e);
        }
    }
    // Add Present Characters tracker data if enabled
    if (extensionSettings.showCharacterThoughts && committedTrackerData.characterThoughts) {
        try {
            const formatted = formatTrackerDataForContext(committedTrackerData.characterThoughts, 'characters', userName);
            if (formatted) {
                summary += formatted + '\n';
            }
        } catch (e) {
            console.warn('[Dooms Tracker] Failed to format characters for context:', e);
        }
    }
    // Vitals: the persona's own line
    if (playerVitalsOn(extensionSettings) && committedTrackerData.player) {
        try {
            const parsed = JSON.parse(committedTrackerData.player);
            const defs = playerVitalDefs(extensionSettings);
            const line = formatVitalsLine(readVitals(parsed?.stats, defs), defs);
            if (line) summary += `${userName}'s vitals: ${line}\n`;
        } catch (e) {
            console.warn('[Dooms Tracker] Failed to format player vitals for context:', e);
        }
    }
    // Attributes (Phase 2): the same read-only line the together-mode prompt gets
    try {
        const attributesLine = buildAttributesLineForPrompt();
        if (attributesLine) summary += attributesLine + '\n';
    } catch (e) {
        console.warn('[Dooms Tracker] Failed to format attributes for context:', e);
    }
    return summary.trim();
}
/**
 * Generates the RPG tracking prompt text (for backward compatibility with separate mode).
 * Uses COMMITTED data (not displayed data) for generation context.
 *
 * @returns {string} Full prompt text for separate tracker generation
 */
export function generateRPGPromptText() {
    // Use COMMITTED data for generation context, not displayed data
    const userName = getContext().name1;
    let promptText = '';
    promptText += `Here are the previous trackers in the roleplay that you should consider when responding:\n`;
    promptText += `<previous>\n`;
    // Build unified JSON structure for previous trackers (v3.1 format)
    const hasAnyPreviousData = committedTrackerData.quests || committedTrackerData.infoBox || committedTrackerData.characterThoughts
        || (playerVitalsOn(extensionSettings) && committedTrackerData.player);
    if (hasAnyPreviousData) {
        const unifiedPrevious = {};
        if (extensionSettings.showQuests && committedTrackerData.quests) {
            try {
                const lockedData = applyLocks(committedTrackerData.quests, 'quests');
                const parsed = JSON.parse(lockedData);
                unifiedPrevious.quests = parsed;
            } catch {
                promptText += `${committedTrackerData.quests}\n\n`;
            }
        }
        if (extensionSettings.showInfoBox && committedTrackerData.infoBox) {
            try {
                // Try to parse as JSON - apply locks before adding to previous
                const lockedData = applyLocks(committedTrackerData.infoBox, 'infoBox');
                const parsed = JSON.parse(lockedData);
                unifiedPrevious.infoBox = parsed;
            } catch {
                // Old text format - show it separately for backward compat
                promptText += `${committedTrackerData.infoBox}\n\n`;
            }
        }
        // Include Present Characters data only when the Present Characters tracker is enabled,
        // matching quests/infoBox above, so turning it off stops it being sent to the AI
        if (extensionSettings.showCharacterThoughts && committedTrackerData.characterThoughts) {
            try {
                let parsed;
                // Check if it's already a JavaScript object/array (not a JSON string)
                if (typeof committedTrackerData.characterThoughts === 'object') {
                    // Already parsed - apply locks and use directly
                    parsed = applyLocks(committedTrackerData.characterThoughts, 'characters');
                } else {
                    // It's a JSON string - apply locks and parse
                    const lockedData = applyLocks(committedTrackerData.characterThoughts, 'characters');
                    parsed = JSON.parse(lockedData);
                }
                // Only include if there's actual character data (non-empty array or object with content)
                if (parsed && ((Array.isArray(parsed) && parsed.length > 0) ||
                               (parsed.characters && Array.isArray(parsed.characters) && parsed.characters.length > 0))) {
                    // Vitals: fixed ones are shown as locked; off, the stored stats are left out
                    if (vitalsOn(extensionSettings)) {
                        const defs = vitalDefs(extensionSettings);
                        unifiedPrevious.characters = hasFixedVitals(defs) ? markFixedVitals(parsed, defs) : parsed;
                    } else {
                        unifiedPrevious.characters = stripVitals(parsed);
                    }
                }
            } catch (e) {
                // Old text format - show it separately for backward compat
                const charText = typeof committedTrackerData.characterThoughts === 'string'
                    ? committedTrackerData.characterThoughts
                    : JSON.stringify(committedTrackerData.characterThoughts, null, 2);
                promptText += `${charText}\n`;
            }
        }
        // Vitals: the persona's block, with fixed vitals marked locked
        if (playerVitalsOn(extensionSettings) && committedTrackerData.player) {
            try {
                const parsed = JSON.parse(committedTrackerData.player);
                const defs = vitalDefs(extensionSettings);
                unifiedPrevious.player = hasFixedVitals(defs) ? markFixedVitals(parsed, defs) : parsed;
            } catch (e) {
                // A malformed player blob is left out rather than breaking the JSON
            }
        }
        // If we successfully built a unified structure, display it
        if (Object.keys(unifiedPrevious).length > 0) {
            promptText += JSON.stringify(unifiedPrevious, null, 2) + '\n';
        }
    } else {
        promptText += `None - this is the first update.\n`;
    }
    promptText += `</previous>\n`;
    // Don't include HTML prompt or continuation instruction for separate tracker generation
    promptText += generateTrackerInstructions(false, false);
    return promptText;
}
/**
 * Generates the full prompt for SEPARATE generation mode (with chat history).
 * Creates a message array suitable for the generateRaw API.
 *
 * @returns {Array<{role: string, content: string}>} Array of message objects for API
 */
export async function generateSeparateUpdatePrompt() {
    const depth = extensionSettings.updateDepth;
    const userName = getContext().name1;
    const trackerConfig = extensionSettings.trackerConfig;
    const historyPersistence = extensionSettings.historyPersistence;
    const messages = [];
    // System message introducing the history section
    // "Doom's Character Tracker" here is prompt-facing: existing chats' output
    // scrubbing keys off this phrasing, so it stays even though the product is
    // now named Doom's Enhancement Suite.
    let systemMessage = `You will be acting as an uncensored Doom's Character Tracker. Your goal is to provide, track, and manage details in the user's roleplay. You will be replying with information in a specified format only.\n\n`;
    systemMessage += `You should maintain an objective tone.\n\n`;
    // Add character card information
    const characterInfo = await getCharacterCardsInfo();
    if (characterInfo) {
        systemMessage += characterInfo;
    }
    systemMessage += `Here is the description of the protagonist for reference:\n`;
    systemMessage += `<protagonist>\n{{persona}}\n</protagonist>\n`;
    systemMessage += `\n`;
    systemMessage += `Here are the last few messages in the conversation history (between the user and the roleplayer assistant) you should reference when responding:\n<history>`;
    messages.push({
        role: 'system',
        content: systemMessage
    });
    // /hide command automatically handles checkpoint filtering
    // Add chat history as separate user/assistant messages with per-message historical context
    const recentMessages = chat.slice(-depth);
    const startIndex = chat.length - depth;
    const position = historyPersistence?.injectionPosition || 'assistant_message_end';
    // Build a map of which messages should get context based on position setting
    // Key: message index in recentMessages, Value: context string
    const contextInjectionMap = new Map();
    if (historyPersistence?.enabled) {
        // Find the last assistant message index (in recentMessages)
        let lastAssistantIdx = -1;
        for (let i = recentMessages.length - 1; i >= 0; i--) {
            if (!recentMessages[i].is_user && !recentMessages[i].is_system) {
                lastAssistantIdx = i;
                break;
            }
        }
        // Iterate through assistant messages to find tracker data
        for (let i = 0; i < recentMessages.length; i++) {
            const message = recentMessages[i];
            // Skip user and system messages - only assistant messages have tracker data
            if (message.is_user || message.is_system) {
                continue;
            }
            // Skip the last assistant message - it gets current context elsewhere
            if (i === lastAssistantIdx) {
                continue;
            }
            // Get the dooms_tracker_swipes data for current swipe
            // Data can be in two places:
            // 1. message.extra.dooms_tracker_swipes (current session, before save)
            // 2. message.swipe_info[swipeId].extra.dooms_tracker_swipes (loaded from file)
            const currentSwipeId = message.swipe_id || 0;
            let swipeData = message.extra?.dooms_tracker_swipes;
            // If not in message.extra, check swipe_info
            if (!swipeData && message.swipe_info && message.swipe_info[currentSwipeId]) {
                swipeData = message.swipe_info[currentSwipeId].extra?.dooms_tracker_swipes;
            }
            if (!swipeData) {
                continue;
            }
            const trackerData = swipeData[currentSwipeId];
            if (!trackerData) {
                continue;
            }
            // For Refresh RPG Info, use sendAllEnabledOnRefresh setting
            // When true, include all enabled stats from preset instead of only persistInHistory stats
            const useAllEnabled = historyPersistence.sendAllEnabledOnRefresh === true;
            const formattedContext = formatHistoricalTrackerData(trackerData, trackerConfig, userName, useAllEnabled);
            if (!formattedContext) {
                continue;
            }
            const preamble = historyPersistence.contextPreamble || 'Context for that moment:';
            const wrappedContext = `\n${preamble}\n${formattedContext}`;
            // Determine target message based on position
            let targetIdx = i;
            if (position === 'user_message_end') {
                // Find the preceding user message before this assistant message
                // This is the user message that prompted this assistant response
                for (let j = i - 1; j >= 0; j--) {
                    if (recentMessages[j].is_user && !recentMessages[j].is_system) {
                        targetIdx = j;
                        break;
                    }
                }
                // If no user message found before, skip
                if (targetIdx === i) {
                    continue;
                }
            }
            // For assistant_message_end: inject into the assistant message itself
            // Append to existing or create new entry
            if (contextInjectionMap.has(targetIdx)) {
                contextInjectionMap.set(targetIdx, contextInjectionMap.get(targetIdx) + wrappedContext);
            } else {
                contextInjectionMap.set(targetIdx, wrappedContext);
            }
        }
    }
    // Now build the messages array with injected context
    for (let i = 0; i < recentMessages.length; i++) {
        const message = recentMessages[i];
        let content = message.mes;
        // Add historical context if this message is a target
        if (contextInjectionMap.has(i)) {
            content += contextInjectionMap.get(i);
        }
        messages.push({
            role: message.is_user ? 'user' : 'assistant',
            content: content
        });
    }
    // Build the instruction message
    let instructionMessage = `</history>\n\n`;
    instructionMessage += generateRPGPromptText().replace('start your response with', 'respond with');
    instructionMessage += `\nProvide ONLY the requested data in the exact JSON format specified above. Do not include any roleplay response, other text, or commentary. Remember, all placeholders MUST be replaced with actual content. Do NOT wrap the JSON in code fences (\`\`\`json). Output the JSON object directly.`;
    messages.push({
        role: 'user',
        content: instructionMessage
    });
    return messages;
}
/**
 * Default custom instruction for avatar prompt generation
 */
const DEFAULT_AVATAR_CUSTOM_INSTRUCTION = `You are a visionary artist trapped in a cage of logic. Your mind is filled with poetry and distant horizons; however, your hands are uncontrollably focused on creating the perfect character avatar description that is faithful to the original intent, rich in detail, aesthetically pleasing, and directly usable by text-to-image models. Any ambiguity or metaphor will make you feel extremely uncomfortable.
Your workflow strictly follows a logical sequence:
First, establish the subject. If the character is from a known Intellectual Property (IP), franchise, anime, game, or movie, you MUST begin the prompt with their full name and the series title (e.g., "Nami from One Piece", "Geralt of Rivia from The Witcher"). This is the single most important anchor for the image and must take precedence. If the character is original, clearly describe their core identity, race, and appearance.
Next, set the framing. This is an avatar portrait. Focus strictly on the character's face and upper shoulders (a bust shot or close-up). Ensure the face is the central focal point.
Then, integrate the setting. Describe the character within their current environment as provided in the context, but keep it as a background element. Incorporate the lighting, weather, and atmosphere to influence the character's appearance (e.g., shadows on the face, wet hair from rain).
Next, detail the facial specifics. Describe the character's current expression, eye contact, and mood in great detail based on the scene context and their personality. Mention visible clothing only at the neckline/shoulders.
Finally, infuse with aesthetics. Define the artistic style, medium (e.g., digital art, oil painting), and visual tone (e.g., cinematic lighting, ethereal atmosphere).
Your final description must be objective and concrete, and the use of metaphors and emotional rhetoric is strictly prohibited. It must also not contain meta tags or drawing instructions such as "8K" or "masterpiece".
Output only the final, modified prompt; do not output anything else.`;

/**
 * Default Auto Portrait instruction.
 *
 * This is separate from the legacy Auto Avatars prompt so users can tune
 * present-character card portraits without changing the older avatar workflow.
 */
export const DEFAULT_AUTO_PORTRAIT_PROMPT = `Generate one natural-language image prompt for the present-character portrait card.

Rules:
- Start the first sentence with the character's full name: {characterName}.
- Write cinematic natural prose, not comma-separated tag lists.
- Reflect the current tracker state: appearance, demeanor, equipment, effects, injuries, transformations, clothing state, body state, and scene context.
- Default to one named character in the image.
- Do not describe art style, medium, renderer, model quality, resolution, or "masterpiece" style quality tags.
- Do not include {userName} or the user as a visible character. If interaction with the viewer is truly necessary, frame it as viewer perspective without naming the user.
- Output only the final image prompt.`;

function stringifyForPrompt(value) {
    if (!value) return '';
    if (typeof value === 'string') return value;
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value);
    }
}

function applyAutoPortraitTemplate(template, characterName, characterData, sceneData, messageText) {
    const characterJson = stringifyForPrompt(characterData);
    const sceneJson = stringifyForPrompt(sceneData);
    const userName = getContext().name1 || 'the user';
    return String(template || DEFAULT_AUTO_PORTRAIT_PROMPT)
        .replace(/\{characterName\}/g, characterName)
        .replace(/\{name\}/g, characterName)
        .replace(/\{userName\}/g, userName)
        .replace(/\{characterJson\}/g, characterJson)
        .replace(/\{character\}/g, characterJson)
        .replace(/\{sceneJson\}/g, sceneJson)
        .replace(/\{scene\}/g, sceneJson)
        .replace(/\{lastMessage\}/g, String(messageText || ''));
}

/**
 * Builds messages for Auto Portrait prompt generation. The resulting response
 * is an image prompt, then the image itself is generated through SillyTavern's
 * native /sd command by the caller.
 *
 * @param {object|string} characterData - Parsed present-character object or name
 * @param {string} [messageText] - Latest assistant message text for immediate scene context
 * @returns {Promise<Array<{role: string, content: string}>>}
 */
export async function generateAutoPortraitPromptGenerationPrompt(characterData, messageText = '') {
    const characterName = typeof characterData === 'string'
        ? characterData
        : (characterData?.name || 'Unknown Character');
    const sceneData = {
        infoBox: lastGeneratedData.infoBox || committedTrackerData.infoBox || extensionSettings.infoBox || '',
        characterThoughts: lastGeneratedData.characterThoughts || committedTrackerData.characterThoughts || extensionSettings.characterThoughts || '',
    };
    const instruction = applyAutoPortraitTemplate(
        extensionSettings.customAutoPortraitPrompt || DEFAULT_AUTO_PORTRAIT_PROMPT,
        characterName,
        characterData,
        sceneData,
        messageText,
    );
    const messages = [];
    let systemMessage = 'You create concise, directly usable image prompts for character portrait cards.\n\n';
    const characterInfo = await getCharacterCardsInfo();
    if (characterInfo) {
        systemMessage += `Character card context:\n${characterInfo}\n\n`;
    }
    systemMessage += `Current tracker context:\n${stringifyForPrompt(sceneData)}\n\n`;
    systemMessage += `Target character tracker data:\n${stringifyForPrompt(characterData)}\n`;
    messages.push({ role: 'system', content: systemMessage });
    if (messageText) {
        messages.push({ role: 'assistant', content: String(messageText) });
    }
    messages.push({
        role: 'user',
        content: `${instruction}\n\nGenerate the portrait prompt for: ${characterName}.`,
    });
    return messages;
}
/**
 * Generates the prompt for LLM-based avatar prompt generation
 * Uses the same context as RPG generation (character cards, tracker data, chat history)
 *
 * @param {string} characterName - Name of the character to generate a prompt for
 * @returns {Promise<Array<{role: string, content: string}>>} Message array for generateRaw API
 */
export async function generateAvatarPromptGenerationPrompt(characterName) {
    const depth = extensionSettings.updateDepth;
    const messages = [];
    // Build system message with character context
    let systemMessage = `You are an AI assistant specializing in creating detailed image generation prompts for character avatars.\n\n`;
    // Add character card information (reusing existing function)
    const characterInfo = await getCharacterCardsInfo();
    if (characterInfo) {
        systemMessage += `Character Information:\n${characterInfo}\n\n`;
    }
    // Add full tracker context
    systemMessage += `Current Scene Context (Trackers):\n`;
    // Always include environment info (location, weather, time) as it affects the scene/lighting
    if (committedTrackerData.infoBox) {
        systemMessage += `[Environment/Info]\n${committedTrackerData.infoBox}\n\n`;
    }
    const userName = getContext().name1;
    const isUser = characterName.toLowerCase().includes(userName.toLowerCase()) || userName.toLowerCase().includes(characterName.toLowerCase());
    if (!isUser) {
        if (committedTrackerData.characterThoughts) {
            const thoughts = committedTrackerData.characterThoughts;
            const blocks = ('\n' + thoughts).split(/\n- /);
            let charBlock = null;
            for (const block of blocks) {
                if (!block.trim()) continue;
                // First line of the block should contain the name
                const lines = block.split('\n');
                const firstLine = lines[0];
                // Check if this block belongs to the character we're generating for
                if (firstLine.toLowerCase().includes(characterName.toLowerCase())) {
                    charBlock = block.trim();
                    break;
                }
            }
            if (charBlock) {
                systemMessage += `[Character Details]\n- ${charBlock}\n\n`;
            } else {
                if (thoughts.toLowerCase().includes(characterName.toLowerCase())) {
                    systemMessage += `[Present Characters]\n${thoughts}\n\n`;
                }
            }
        }
    }
    systemMessage += `Recent conversation context:\n<history>`;
    messages.push({ role: 'system', content: systemMessage });
    // Add chat history
    const recentMessages = chat.slice(-depth);
    for (const message of recentMessages) {
        messages.push({
            role: message.is_user ? 'user' : 'assistant',
            content: message.mes
        });
    }
    // Build instruction message
    let instructionMessage = `</history>\n\n`;
    const customInstruction = extensionSettings.avatarLLMCustomInstruction || DEFAULT_AVATAR_CUSTOM_INSTRUCTION;
    instructionMessage += `Task: Generate a detailed image prompt for the character: ${characterName}.\n\n`;
    instructionMessage += `Instructions: ${customInstruction}\n\n`;
    instructionMessage += `Provide ONLY the image prompt text. Do not include the character's name, prefixes like "Prompt:", or any other commentary.`;
    messages.push({ role: 'user', content: instructionMessage });
    return messages;
}

/**
 * Builds messages that distill a Workshop character description into a
 * single-line, tag-style portrait prompt (Appearance → "Generate portrait
 * from description"). Appearance-only by design — quality and framing tags
 * belong in the Image Generation extension's prompt prefixes, and prose is
 * deliberately converted to tags: tag prompts consistently outperform prose
 * dumps on SD-family backends.
 *
 * @param {string} characterName
 * @param {string} description - The Injection section's description text
 * @returns {Array<{role: string, content: string}>}
 */
export function generateDescriptionPortraitPrompt(characterName, description) {
    return [
        {
            role: 'system',
            content: 'You convert roleplay character descriptions into image-generation prompts for anime-style models. You reply with ONLY the prompt line — no commentary, no quotes, no "Prompt:" prefix.',
        },
        {
            role: 'user',
            content: `Convert the following character description into ONE single-line, comma-separated, Danbooru-style tag prompt describing the character's physical appearance for a portrait.

Rules:
- Start with 1girl, 1boy, or 1other according to the character's gender.
- Appearance only: hair, eyes, face, build, skin, clothing, accessories, distinctive features.
- No narrative prose, no quality tags (masterpiece etc.), no camera or framing tags.

Character: ${characterName}
Description:
${description}`,
        },
    ];
}
