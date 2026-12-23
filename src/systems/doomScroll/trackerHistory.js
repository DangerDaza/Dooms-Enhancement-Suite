/*
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll: the trackers and thoughts of earlier replies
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
 * DES keeps each reply's tracker on the reply itself, one per version
 * (`extra.dooms_tracker_swipes[swipe]`, or the same under `swipe_info` for a
 * chat read from its file). This reads them back, newest first, for the
 * Tracker and Thoughts side panels (panels.js), which scroll back through
 * them (Dazia, 23 Dec 2026: "you should be able to scroll back to previous
 * trackers and toughts"). Pure: handed the chat and the live tracker.
 *
 * Written for DES; nothing here came from Dooms World Engine.
 */

/** The tracker a reply carries for the version shown, or null. */
export function trackerOf(m) {
    if (!m || m.is_user || m.is_system) return null;
    const swipe = m.swipe_id || 0;
    let data = m.extra && m.extra.dooms_tracker_swipes ? m.extra.dooms_tracker_swipes[swipe] : null;
    if (!data && m.swipe_info && m.swipe_info[swipe] && m.swipe_info[swipe].extra && m.swipe_info[swipe].extra.dooms_tracker_swipes) {
        data = m.swipe_info[swipe].extra.dooms_tracker_swipes[swipe];
    }
    return data && typeof data === 'object' ? data : null;
}

/**
 * Every reply's tracker, newest first: `[{ i, tracker }]`. The newest reply
 * that has none stored yet takes the live one (DES writes it a moment after).
 * @param {object[]} chat
 * @param {object|null} live   { infoBox, characterThoughts, quests }
 */
export function historyOf(chat, live = null) {
    const out = [];
    const list = Array.isArray(chat) ? chat : [];
    let newest = true;
    for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (!m || m.is_user || m.is_system) continue;
        let tracker = trackerOf(m);
        if (!tracker && newest && live && (live.infoBox || live.characterThoughts)) tracker = live;
        newest = false;
        if (tracker && (tracker.infoBox || tracker.characterThoughts)) out.push({ i, tracker });
    }
    return out;
}

/** How many replies there are, and how many carry a tracker: to say plainly when older ones have none. */
export function coverage(chat) {
    const list = Array.isArray(chat) ? chat : [];
    let replies = 0;
    let kept = 0;
    for (const m of list) {
        if (!m || m.is_user || m.is_system) continue;
        replies++;
        if (trackerOf(m)) kept++;
    }
    return { replies, kept };
}

/** The characters' thoughts in a tracker, as `[{ name, emoji, thought }]`. `parse` is DES's parseTrackerJson. */
export function thoughtsIn(tracker, parse) {
    const raw = tracker ? tracker.characterThoughts : null;
    if (!raw) return [];
    let parsed = null;
    try { parsed = parse(raw); } catch { parsed = null; }
    const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.characters) ? parsed.characters : []);
    return list
        .filter(c => c && c.name && String(c.name).toLowerCase() !== 'unavailable')
        .map(c => {
            const t = c.thoughts;
            const thought = typeof t === 'string' ? t : (t && typeof t.content === 'string' ? t.content : '');
            return { name: String(c.name), emoji: typeof c.emoji === 'string' ? c.emoji : '', thought: thought.trim() };
        })
        .filter(c => c.thought);
}
