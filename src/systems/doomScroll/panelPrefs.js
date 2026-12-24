/*
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll: which side panels go where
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
 * The side panels on a phone (Dazia, 23 Dec 2026: make the mobile panels
 * "their own entity that people can put whatever they want inside of. the
 * current option we can just call PCP Side panel"; "swipe throughable, so
 * one right swipe is one panel and you can keep swiping"; "Yes both sides,
 * but you should have the option to disable a side and just make it the
 * doom menu").
 *
 * The choice is `doomScroll.panels` in DES's settings:
 *   { left: { on, list: [key…] }, right: { on, list: [key…] } }
 * `on` false makes that side's swipe open the Doom button's menu instead.
 * A panel is on one side at most; the order of `list` is the order the
 * swipes go through. Pure: no SillyTavern, no page.
 *
 * Written for DES; nothing here came from Dooms World Engine.
 */

/** Every panel there is, in the order the settings list them. `left`: it can only be on the left. */
export const PANELS = [
    { key: 'pcp', name: 'PCP Side panel', about: "Who is here and what the scene is like (Cast View as a whole page)", left: true },
    { key: 'tracker', name: 'Tracker', about: "The tracker display for each reply, newest first: scroll down for earlier ones. While on, the chat leaves it out" },
    { key: 'thoughts', name: 'Thoughts', about: "Every character's thoughts for each reply, newest first: scroll down for earlier ones" },
    { key: 'quests', name: 'Quests', about: 'The main quest and the optional ones, edited in place' },
    { key: 'inventory', name: 'Inventory', about: 'The pack and the party pouch (while the inventory is on)' },
    { key: 'bonds', name: 'Relationships', about: 'How each character stands with each other one, with the reasons (while relationships are on)' },
    { key: 'note', name: "Author's Note", about: "This chat's Author's Note and your saved notes, to put in or take out with a tap" },
];

const KEYS = new Set(PANELS.map(p => p.key));
const LEFT_ONLY = new Set(PANELS.filter(p => p.left).map(p => p.key));

/** What a phone starts with: the PCP Side panel on the left; the tracker, thoughts, quests, inventory and relationships on the right. The Author's Note panel is there to be added. */
export const PANELS_START = { left: { on: true, list: ['pcp'] }, right: { on: true, list: ['tracker', 'thoughts', 'quests', 'inventory', 'bonds'] } };

/** Panels that were renamed: a saved choice of the old name is the new one ('scene' was the Tracker panel's first form). */
const RENAMED = { scene: 'tracker' };

/** Reads the choice, dropping anything malformed: unknown panels, a panel twice, a left-only one on the right. */
export function normalizePanels(raw) {
    const v = raw && typeof raw === 'object' ? raw : PANELS_START;
    const seen = new Set();
    const sideOf = (s) => {
        const got = v[s] && typeof v[s] === 'object' ? v[s] : PANELS_START[s];
        const list = [];
        for (const was of Array.isArray(got.list) ? got.list : []) {
            const k = RENAMED[was] || was;
            if (!KEYS.has(k) || seen.has(k) || (s === 'right' && LEFT_ONLY.has(k))) continue;
            seen.add(k);
            list.push(k);
        }
        return { on: got.on !== false, list };
    };
    const left = sideOf('left');
    const right = sideOf('right');
    return { left, right };
}

/** Where a panel is: 'left', 'right', or '' for nowhere. */
export function whereIs(prefs, key) {
    if (prefs.left.list.includes(key)) return 'left';
    if (prefs.right.list.includes(key)) return 'right';
    return '';
}

/** Moves a panel to a side ('' takes it off both), at the end of that side's list. */
export function movePanel(prefs, key, to) {
    if (!KEYS.has(key) || (to === 'right' && LEFT_ONLY.has(key))) return prefs;
    const out = { left: { ...prefs.left, list: prefs.left.list.filter(k => k !== key) }, right: { ...prefs.right, list: prefs.right.list.filter(k => k !== key) } };
    if (to === 'left' || to === 'right') out[to].list.push(key);
    return out;
}

/** Moves a panel one place earlier (`by` -1) or later (+1) on its side. */
export function shiftPanel(prefs, key, by) {
    const s = whereIs(prefs, key);
    if (!s) return prefs;
    const list = prefs[s].list.slice();
    const i = list.indexOf(key);
    const j = i + (by < 0 ? -1 : 1);
    if (j < 0 || j >= list.length) return prefs;
    [list[i], list[j]] = [list[j], list[i]];
    return { ...prefs, [s]: { ...prefs[s], list } };
}

/** Whether a panel can be swiped to: on a side that holds panels. */
export function inUse(prefs, key) {
    const s = whereIs(prefs, key);
    return !!s && prefs[s].on;
}
