#!/usr/bin/env node
/**
 * Doom Scroll: a line marked by colour alone finds its speaker when DES
 * holds the character under two spellings with a colour each
 * (src/systems/doomScroll/desLibrary.js, cast.js). Pure; no sandbox needed.
 *
 * Usage:  node tools/doom-scroll-speakers-test.mjs     (from the repo root)
 * Exit:   0 = pass, 1 = failure
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(join(here, '..', 'src', 'systems', 'doomScroll', f)).href);
const { desLibrary } = await load('desLibrary.js');
const { makeCast, makePresence } = await load('cast.js');
const { partsOf } = await load('chapterScreens.js');

let failures = 0;
const check = (label, cond, extra = '') => {
    if (cond) console.log(`pass  ${label}`);
    else { console.error(`FAIL  ${label}${extra ? '\n      ' + extra : ''}`); failures++; }
};

// The stores as a chat had them (24 Dec 2026): the Workshop's spelling first, then the tracker's own in small letters
const stores = {
    known: { Melis: {}, Ember: {}, Ottla: {}, Rasha: {}, Siffa: {}, siffa: {}, ember: { previousColors: ['#4a7ba7'] }, ottla: {}, rasha: {} },
    colors: { Andros: '#e07b39', Melis: '#2ecc71', Ember: '#d62828', Ottla: '#2ec4b6', Rasha: '#f4a300', Siffa: '#9b8cff', siffa: '#1abc9c', ember: '#d35400', ottla: '#9b59b6', rasha: '#f0c040' },
    fills: { ottla: true },
    aliases: { Siffa: ['Wind'], siffa: ['Wind', 'Sif'] },
    users: { Andros: { color: '#e07b39' } },
    portrait: (n) => (n === 'Siffa' ? '/siffa.png' : n === 'ottla' ? '/ottla.png' : ''),
};
const library = desLibrary(stores);
const by = (n) => library.characters.find(c => c.name === n);

check('one character for two spellings', library.characters.filter(c => c.name.toLowerCase() === 'siffa').length === 1);
check('the spelling with a capital is the name', !!by('Siffa') && !by('siffa'));
check('her own colour is the first spelling\'s', by('Siffa').color === '#9b8cff');
check('the other spelling\'s colour is kept', by('Siffa').colors.includes('#1abc9c'));
check('a replaced colour is kept', by('Ember').colors.includes('#4a7ba7') && by('Ember').colors.includes('#d35400'));
check('aliases of both, once each', by('Siffa').aliases.join() === 'Wind,Sif');
check('a fill on either spelling counts', by('Ottla').bubble.fill === true && by('Siffa').bubble.fill === false);
check('a picture under either spelling', by('Siffa').pictureOf() === '/siffa.png' && by('Ottla').pictureOf() === '/ottla.png');
check('a name only in small letters stays as written', desLibrary({ known: { mara: {} } }).characters[0].name === 'mara');
check('nothing known: nobody', desLibrary().characters.length === 0);

const REPLY = 'Siffa\'s bare feet come to rest on the planks.\n<font color=#1abc9c>"You took the bet."</font> Melis rests her forearms on the jetty. <font color=#2ecc71>"Collect faster, wind."</font>\nOttla\'s tail swishes. <font color=#9b59b6>"Oh! A stair."</font> Rasha\'s ears come forward. <font color=#F0C040>"A stair beats the wind."</font> Ember shifts. <font color=#d35400>"Stone stair."</font> A guard calls out. <font color=#123456>"Halt!"</font>';
const m = { mes: REPLY, is_user: false, name: 'Narrator' };
const players = library.characters.filter(c => c.name === 'Andros');
const cast = makeCast(library, players, makePresence()(library, [], [m]));
const said = partsOf(m, cast).filter(p => p.kind === 'speech');
const names = said.map(p => (/ds-row-name">([^<]*)</.exec(p.html) || [])[1]);
check('each line under its speaker', names.join() === 'Siffa,Melis,Ottla,Rasha,Ember,Unknown', names.join());
check('her picture is on the line', said[0].html.includes('/siffa.png'));
check('drawn in her own colour', said[0].html.includes('--ds-char:#9b8cff'));
check('a colour nobody has stays nameless', said[5].html.includes('ds-say-unknown'));

// Another colour never takes a line from the character whose own colour it is
const two = { characters: [
    { id: 'A', name: 'Ada', aliases: [], color: '#111111', colors: ['#222222', '#333333'], bubble: {} },
    { id: 'B', name: 'Bea', aliases: [], color: '#222222', colors: ['#333333'], bubble: {} },
] };
const c2 = makeCast(two, [], two.characters);
check('someone\'s own colour stays theirs', c2.findByColor('#222222').name === 'Bea');
check('another colour two share is nobody\'s', c2.findByColor('#333333') === null);
check('a library without other colours works as before', makeCast({ characters: [{ id: 'A', name: 'Ada', aliases: [], color: '#111111', bubble: {} }] }, [], [{ id: 'A', name: 'Ada', aliases: [], color: '#111111', bubble: {} }]).findByColor('#111111').name === 'Ada');

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
