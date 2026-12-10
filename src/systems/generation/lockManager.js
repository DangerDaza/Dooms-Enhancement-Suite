/**
 * Lock Manager
 * The per-item lock feature was removed (audit #109). What is left strips any
 * "locked" keys the AI copies back into its tracker JSON: fixed vitals are
 * still shown to the AI with "locked": true (src/utils/vitals.js), and the
 * model sometimes echoes the marker.
 */
import { repairJSON } from '../../utils/jsonRepair.js';
/**
 * Remove locks from tracker data received from AI.
 * Strips "locked": true from all items to clean up the data.
 *
 * @param {string} trackerData - JSON string of tracker data
 * @returns {string} Tracker data with locks removed
 */
export function removeLocks(trackerData) {
    if (!trackerData) return trackerData;
    // Try to parse as JSON
    const parsed = repairJSON(trackerData);
    if (!parsed) {
        // Not JSON format, return as-is
        return trackerData;
    }
    // Recursively remove all "locked" properties
    const cleaned = removeLockedProperties(parsed);
    return JSON.stringify(cleaned, null, 2);
}
/**
 * Recursively remove "locked" properties from an object
 * @param {*} obj - Object to clean
 * @returns {*} Object with locked properties removed
 */
function removeLockedProperties(obj) {
    if (Array.isArray(obj)) {
        return obj.map(item => removeLockedProperties(item));
    } else if (obj !== null && typeof obj === 'object') {
        const cleaned = {};
        for (const key in obj) {
            if (key !== 'locked') {
                cleaned[key] = removeLockedProperties(obj[key]);
            }
        }
        return cleaned;
    }
    return obj;
}
