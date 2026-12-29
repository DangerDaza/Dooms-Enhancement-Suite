#!/usr/bin/env node
/**
 * The Workshop is the boss of who the player is: the pure half
 * (src/utils/personaPick.js). Who is in charge, which persona fits a
 * Workshop character, whose a persona is, a new persona's file name, and
 * what the narrator is told in place of the persona's description. Then the
 * one-time letting go of a pick saved before 3.2.2 (core/persistence.js).
 *
 * Usage:  node tools/persona-sync-test.mjs     (from the repo root)
 * Exit:   0 = pass, 1 = failure
 */
import { workshopInCharge, personaFor, userOfPersona, newPersonaId, playerNoteText } from '../src/utils/personaPick.js';
import { buildSandbox } from './sandbox.mjs';

let failures = 0;
function check(name, ok, detail = '') {
    if (ok) console.log(`pass  ${name}`);
    else { failures++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

console.log('\n§1 who is in charge');
const users = { Jack: { linkedPersona: 'jack.png', pronouns: 'he/him', injection: { description: 'A tired courier.' } }, Eli: { linkedPersona: 'old.png' } };
check('the hand pick, when it exists', workshopInCharge({ userCharacters: users, activeUserCharacter: 'Jack' }) === 'Jack');
check('nobody when nothing is picked, even with one user character', workshopInCharge({ userCharacters: { Jack: {} }, activeUserCharacter: null }) === '');
check('nobody when the pick was deleted', workshopInCharge({ userCharacters: users, activeUserCharacter: 'Gone' }) === '');
check('nobody on empty or broken settings', workshopInCharge(null) === '' && workshopInCharge({ userCharacters: [] , activeUserCharacter: 'Jack' }) === '');

console.log('\n§2 which persona fits');
const personas = { 'jack.png': 'Jack', 'other-jack.png': ' jack ', 'old.png': 'Eli the Old', 'me.png': 'Dazia' };
check('the linked one when its name matches', personaFor({ name: 'Jack', personas, linked: 'jack.png', current: 'other-jack.png' }) === 'jack.png');
check('the one in use when the link does not fit', personaFor({ name: 'Jack', personas, linked: 'old.png', current: 'other-jack.png' }) === 'other-jack.png');
check('any of the same name, capitals and spaces aside', personaFor({ name: 'JACK', personas, current: 'me.png' }) === 'jack.png');
check('a linked persona of another name never fits', personaFor({ name: 'Eli', personas, linked: 'old.png' }) === '');
check('a link to a persona that is gone never fits', personaFor({ name: 'Jack', personas: { 'me.png': 'Dazia' }, linked: 'jack.png' }) === '');
check('none for an empty name', personaFor({ name: '  ', personas }) === '');

console.log('\n§3 whose a persona is');
check('by link first', userOfPersona(users, personas, 'old.png') === 'Eli');
check('else by name', userOfPersona(users, personas, 'other-jack.png') === 'Jack');
check('nobody\'s', userOfPersona(users, personas, 'me.png') === '' && userOfPersona(users, personas, '') === '');

console.log('\n§4 a new persona\'s file name');
check('time then plain letters', newPersonaId('Jack O\'Neil', 123) === '123-JackONeil.png');
check('a name with no plain letters still gets one', newPersonaId('ミク', 5) === '5-player.png');

console.log('\n§5 what the narrator is told');
check('name, pronouns and description', playerNoteText('Jack', users.Jack) === 'The user plays Jack (he/him).\nAbout Jack:\nA tired courier.');
check('the name alone when there is nothing else', playerNoteText('Eli', users.Eli) === 'The user plays Eli.');
check('nothing for no name', playerNoteText('', users.Jack) === '');

console.log('\n§6 an old pick is let go once');
const { DES } = buildSandbox();
const { letGoOldPersonaPick } = await import(`${DES}/src/core/persistence.js`);
const { extensionSettings: fresh } = await import(`${DES}/src/core/state.js`);
const load = (saved) => { const s = { ...fresh, ...structuredClone(saved) }; return { s, changed: letGoOldPersonaPick(saved, s) }; };
const old = load({ userCharacters: users, activeUserCharacter: 'Jack' });
check('a pick saved before the update goes', old.changed && old.s.activeUserCharacter === null);
check('the user characters stay as they were', JSON.stringify(old.s.userCharacters) === JSON.stringify(users));
old.s.activeUserCharacter = 'Eli';
const next = load(old.s);
check('a pick made after it stays', !next.changed && next.s.activeUserCharacter === 'Eli');
const first = load({ ...fresh, userCharacters: users, activeUserCharacter: 'Jack' });
check('a fresh install\'s first pick stays', !first.changed && first.s.activeUserCharacter === 'Jack');

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
