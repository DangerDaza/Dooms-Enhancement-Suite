/**
 * Quests: keeps the tracker data in step with extensionSettings.quests and
 * tells the portrait bar when quests change. (The old side-panel quest view
 * that used to live here was removed in Clean House; it drew into an element
 * no template has had since the panel went.)
 */
import { extensionSettings, committedTrackerData, lastGeneratedData } from '../../core/state.js';
/**
 * Syncs the current extensionSettings.quests to committedTrackerData.quests
 * This ensures quest changes made via UI are reflected in the data sent to AI
 */
export function syncQuestsToCommittedData() {
    const questsData = extensionSettings.quests || { main: 'None', optional: [] };
    const questsJSON = JSON.stringify(questsData, null, 2);
    committedTrackerData.quests = questsJSON;
    lastGeneratedData.quests = questsJSON;
}
/**
 * Tells listeners (the portrait bar) that quest data may have changed.
 * Same condition the old renderQuests() had: only while Quests is on.
 */
export function notifyQuestsChanged() {
    if (!extensionSettings.showQuests) return;
    try { window.dispatchEvent(new CustomEvent('dooms:quests-rendered')); } catch (e) { /* no window */ }
}
