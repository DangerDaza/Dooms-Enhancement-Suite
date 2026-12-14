/**
 * JSON Repair Utilities
 * Handles parsing and repairing malformed JSON from AI responses
 */
/**
 * Repairs malformed JSON from AI responses
 * Handles common AI mistakes like trailing commas, missing commas, wrong quotes, etc.
 *
 * @param {string} jsonString - Potentially malformed JSON string
 * @param {Object} [options]
 * @param {boolean} [options.allowFunctionEval=true] Whether the last-resort
 *   repair may run the cleaned string through the Function constructor. This
 *   executes the string as code, so callers handling untrusted/injectable AI
 *   output should pass `false` to stay parse-only.
 * @returns {object|null} Repaired JSON object or null if repair fails
 */
export function repairJSON(jsonString, { allowFunctionEval = true } = {}) {
    if (typeof jsonString !== 'string') {
        console.warn('[RPG JSON Repair] Invalid input type:', typeof jsonString);
        return null;
    }
    let cleaned = jsonString.trim();
    if (!cleaned) {
        return null;
    }
    // Remove markdown code fences
    cleaned = cleaned.replace(/```json\s*/gi, '');
    cleaned = cleaned.replace(/```\s*/g, '');
    // Remove thinking tags (model's internal reasoning)
    cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '');
    cleaned = cleaned.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '');
    // Fix common JSON errors:
    // 1. Trailing commas before closing brackets
    cleaned = cleaned.replace(/,(\s*[}\]])/g, '$1');
    // 2. Missing commas between properties - DISABLED because it corrupts valid JSON
    // Modern AI models send properly formatted JSON, so this aggressive repair is not needed
    // cleaned = cleaned.replace(/("\s*:\s*(?:"[^"]*"|[^,}\]]+))(\s+")/g, '$1,$2');
    // 3. Single quotes to double quotes - DISABLED because it corrupts apostrophes in text
    // Apostrophes in strings like "Zandik's Office" would become "Zandik"s Office" (invalid JSON)
    // Modern AI models already use double quotes for JSON strings
    // cleaned = cleaned.replace(/'/g, '"');
    // 4. Unquoted keys - DISABLED because it corrupts valid JSON string values
    // The AI models already send properly quoted JSON, so this is not needed
    // cleaned = cleaned.replace(/(\{|,)\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":');
    // 5. Remove JavaScript comments
    cleaned = cleaned.replace(/\/\/.*$/gm, '');
    cleaned = cleaned.replace(/\/\*[\s\S]*?\*\//g, '');
    // Attempt 1: Standard JSON.parse
    try {
        return JSON.parse(cleaned);
    } catch (e) {
    }
    // Attempt 2: Extract JSON object between first { and last }
    const objectMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objectMatch) {
        try {
            return JSON.parse(objectMatch[0]);
        } catch (e) {
            // Silent fail, try next method
        }
    }
    // Attempt 3: Try to extract JSON array between first [ and last ]
    const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrayMatch) {
        try {
            return JSON.parse(arrayMatch[0]);
        } catch (e) {
            // Silent fail, try next method
        }
    }
    // Attempt 4: Use Function constructor (safer than eval, still controlled)
    // Only as last resort for trusted AI output; callers can opt out.
    if (!allowFunctionEval) {
        return null;
    }
    try {
        const fn = new Function(`"use strict"; return (${cleaned});`);
        const result = fn();
        // Validate it's actually an object or array
        if (result && (typeof result === 'object')) {
            return result;
        }
    } catch (e) {
        console.error('[RPG JSON Repair] ✗ All repair attempts failed:', e.message);
    }
    return null;
}
