/*
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll: DES's characters as its cast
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
 * DES's characters in the shape cast.js reads. Pure.
 *
 * DES keeps characters by name, and the tracker can leave one character
 * under two spellings: "Siffa" from the Workshop and "siffa" as the
 * narrator wrote it in a reply's tracker block, each with a dialogue
 * colour of its own. The narrator then colours Siffa's lines with the
 * colour it gave "siffa". Here the two are one character, drawn under the
 * spelling with a capital in it, and every colour either spelling has (or
 * had: DES keeps a replaced colour in `previousColors`) is hers, so a line
 * marked by colour alone still finds her (Dazia, 24 Dec 2026: lines shown
 * as "Unknown" with no picture).
 */

const HEX = /^#[0-9a-f]{6}$/i;
const keyOf = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const hexOf = (v) => (typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : '');

/**
 * @param {object} stores
 * @param {object} [stores.colors]   name → dialogue colour
 * @param {object} [stores.known]    name → what DES knows ({ previousColors? })
 * @param {object} [stores.fills]    name → filled bubble
 * @param {object} [stores.aliases]  name → other names
 * @param {object} [stores.users]    name → a player character ({ color?, avatar? })
 * @param {(name: string) => string} [stores.portrait]  a name's picture
 * @returns {{ characters: { id: string, name: string, aliases: string[], color: string, colors: string[], bubble: { fill: boolean }, portrait: string, pictureOf: () => string }[] }}
 *   `color` is the character's own colour; `colors` the others their lines may be written in.
 */
export function desLibrary({ colors = {}, known = {}, fills = {}, aliases = {}, users = {}, portrait = () => '' } = {}) {
    const spellings = new Map();    // key → every way DES writes the name
    for (const n of [...Object.keys(known || {}), ...Object.keys(colors || {}), ...Object.keys(aliases || {}), ...Object.keys(users || {})]) {
        const k = keyOf(n);
        if (!k) continue;
        if (!spellings.has(k)) spellings.set(k, []);
        if (!spellings.get(k).includes(n)) spellings.get(k).push(n);
    }
    const characters = [];
    for (const [k, all] of spellings) {
        const first = all.find(n => String(n).trim() !== k) || all[0];    // the spelling with a capital in it is the one a person wrote
        const ways = [first, ...all.filter(n => n !== first)];
        const name = String(first).trim();
        const seen = [];
        const add = (v) => { const h = hexOf(v); if (h && !seen.includes(h)) seen.push(h); };
        for (const n of ways) { add(colors[n]); add(users[n] && users[n].color); }
        for (const n of ways) for (const old of (known[n] && Array.isArray(known[n].previousColors) ? known[n].previousColors : [])) add(old);
        const other = [];
        for (const n of ways) for (const a of (Array.isArray(aliases[n]) ? aliases[n] : [])) if (typeof a === 'string' && !other.includes(a)) other.push(a);
        characters.push({
            id: name,
            name,
            aliases: other,
            color: seen[0] || '',
            colors: seen.slice(1),
            bubble: { fill: ways.some(n => !!fills[n]) },
            portrait: '',
            pictureOf: () => { for (const n of ways) { const p = portrait(n); if (p) return p; } return ''; },
        });
    }
    return { characters };
}
