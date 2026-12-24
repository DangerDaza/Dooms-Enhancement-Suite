/**
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll: the tracker's block stays off the page
 *
 * When the tracker rides inside a reply ("together" mode), the model writes
 * its data as a fenced block in the reply itself, and DES leaves that block
 * in the saved message on purpose. In SillyTavern's own chat a Regex script
 * that DES registers (src/systems/features/jsonCleaning.js) hides it as the
 * message is drawn. Doom Scroll draws messages itself, so that script never
 * runs for it, and the block has to be taken out here. Pure.
 *
 * Only the tracker's block goes: a fence marked json, a fence whose body is
 * the tracker's JSON, or DES's older text blocks (Stats, Info Box, Present
 * Characters). Any other code block in a reply is still drawn.
 */

const FENCE_OPEN = /```([^\n`]*)\n?/g;
const TRACKER_KEY = /"(?:quests|infoBox|characterThoughts|characters|player|stats)"\s*:/;
const OLD_TEXT_BLOCK = /^\s*(?:Stats|Info Box|Present Characters)\s*\n\s*---/i;

/** Whether a fence with this label and body is the tracker's. `open`: it hasn't closed, so the body may be only its start. */
function isTrackers(label, body, open) {
    const lang = label.trim().toLowerCase();
    if (lang === 'json') return true;
    if (lang && lang !== 'markdown') return false;
    const start = body.trimStart();
    if (OLD_TEXT_BLOCK.test(body)) return true;
    if (open && !start) return true;    // the fence has only just opened: held back until it shows what it is
    if (!/^[{[]/.test(start)) return false;
    return TRACKER_KEY.test(start) || (open && start.length < 200);    // too little written yet to tell: held back while it grows
}

/** Where the JSON value that starts a text ends (the index after it), or -1 when it never closes. */
function jsonEnd(text) {
    let depth = 0;
    let quoted = false;
    let seen = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '\\') i++;
            else if (c === '"') quoted = false;
            continue;
        }
        if (c === '"') quoted = true;
        else if (c === '{' || c === '[') { depth++; seen = true; }
        else if (c === '}' || c === ']') { depth--; if (seen && depth <= 0) return i + 1; }
        else if (!seen && !/\s/.test(c)) return -1;
    }
    return -1;
}

/**
 * A reply's text without the tracker's block.
 * @param {string} text
 * @param {{ streaming?: boolean }} [opt]  `streaming`: the reply is still being written
 * @returns {string}
 */
export function withoutTrackerBlock(text, { streaming = false } = {}) {
    const src = String(text ?? '');
    if (!src.includes('```')) return src;
    let out = '';
    let at = 0;
    FENCE_OPEN.lastIndex = 0;
    for (let m = FENCE_OPEN.exec(src); m; m = FENCE_OPEN.exec(src)) {
        const bodyAt = m.index + m[0].length;
        const close = src.indexOf('```', bodyAt);
        if (close >= 0) {
            const end = close + 3;
            if (isTrackers(m[1], src.slice(bodyAt, close), false)) {
                out += src.slice(at, m.index);
                at = end;
            }
            FENCE_OPEN.lastIndex = end;
            continue;
        }
        // The fence never closed: the reply is still being written, or the model forgot the closing marks.
        const rest = src.slice(bodyAt);
        const labelOpen = streaming && !m[0].endsWith('\n') && 'json'.startsWith(m[1].trim().toLowerCase());    // "```js" may yet become "```json"
        if (labelOpen || isTrackers(m[1], rest, streaming)) {
            out += src.slice(at, m.index);
            const stop = streaming ? -1 : jsonEnd(rest);    // a finished reply: only the data goes, the story after it stays
            at = stop < 0 ? src.length : bodyAt + stop;
        }
        break;
    }
    out += src.slice(at);
    return out.replace(/^\s*\n/, '').replace(/\n{3,}/g, '\n\n');
}
