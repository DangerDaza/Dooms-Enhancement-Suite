/**
 * The Workshop is the boss of who the player is (Dazia, 23 Dec 2026: "It
 * really pisses me off when I have an active character set in the workshop
 * and the god damn persona is fucking shit up in the back ground"; both the
 * name and the description went wrong).
 *
 * While a user character is picked in the Workshop ("Set as active
 * persona"), SillyTavern's persona is made to match it: the name the chat
 * uses ({{user}}, name1) is the Workshop character's, the persona's own
 * description is held back from the prompt, and the Workshop description
 * goes in its place. With no character picked, personas work as they always
 * have. src/systems/integration/personaSync.js does the work; this file is
 * the pure half. tools/persona-sync-test.mjs.
 */

import { inChargeUser } from './activeUser.js';

const norm = (v) => String(v ?? '').trim().toLowerCase();
const asMap = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/**
 * The user character the Workshop has in charge: tied to the story's
 * card, the story's player, or picked by hand (src/utils/activeUser.js,
 * inChargeUser); '' when none is.
 */
export function workshopInCharge(settings, anchor = undefined) {
    const s = asMap(settings);
    const pin = typeof s.activeUserCharacter === 'string' ? s.activeUserCharacter : '';
    return inChargeUser({ userCharacters: asMap(s.userCharacters), pin, ...(anchor || {}) });
}

/**
 * Which SillyTavern persona to use for a Workshop character. Only a persona
 * of the same name will do (capitals and spaces at the ends aside), because
 * the name is what the narrator hears. In order: the persona it is linked
 * to, the one in use now, any other of that name. '' means none fits and
 * one should be made.
 * @param {{ name: string, personas: Record<string,string>, linked?: string, current?: string }} p
 */
export function personaFor({ name, personas, linked = '', current = '' } = {}) {
    const want = norm(name);
    if (!want) return '';
    const map = asMap(personas);
    const fits = (avatar) => !!avatar && Object.prototype.hasOwnProperty.call(map, avatar) && norm(map[avatar]) === want;
    if (fits(linked)) return linked;
    if (fits(current)) return current;
    return Object.keys(map).find(fits) || '';
}

/**
 * The user character a persona belongs to, by its link or else its name;
 * '' when it is nobody's. Used when the player picks a persona in
 * SillyTavern while the Workshop is in charge: picking another user
 * character's persona moves the Workshop's pick to them.
 */
export function userOfPersona(userCharacters, personas, avatar) {
    const map = asMap(userCharacters);
    if (!avatar) return '';
    for (const [name, entry] of Object.entries(map)) {
        if (entry && entry.linkedPersona === avatar) return name;
    }
    const personaName = norm(asMap(personas)[avatar]);
    if (!personaName) return '';
    return Object.keys(map).find(n => norm(n) === personaName) || '';
}

/**
 * A file name for a persona made for a Workshop character, shaped as
 * SillyTavern shapes its own (time, then the name's plain letters).
 */
export function newPersonaId(name, now = Date.now()) {
    const plain = String(name ?? '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 40) || 'player';
    return `${now}-${plain}.png`;
}

/**
 * What the narrator is told about the player character in place of the
 * persona's description: their name, pronouns, and Workshop description.
 */
export function playerNoteText(name, entry) {
    const who = String(name ?? '').trim();
    if (!who) return '';
    const e = asMap(entry);
    const pronouns = typeof e.pronouns === 'string' ? e.pronouns.trim() : '';
    const description = typeof e.injection?.description === 'string' ? e.injection.description.trim() : '';
    const lines = [`The user plays ${who}${pronouns ? ` (${pronouns})` : ''}.`];
    if (description) lines.push(`About ${who}:\n${description}`);
    return lines.join('\n');
}
