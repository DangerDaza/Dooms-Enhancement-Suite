#!/usr/bin/env node
/**
 * Relationships flow test (docs/relationships-plan.md): the chat read as it
 * stands (a swipe, an edit and a deletion each change the sum by themselves),
 * who is tracked, the Workshop's word as a start, and the two prompt texts.
 *
 * Usage:  node tools/bonds-flow-test.mjs     (from the repo root)
 * Exit:   0 = pass, 1 = failure
 *
 * Same sandbox as tools/inventory-flow-test.mjs.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { buildSandbox } from './sandbox.mjs';

const { SANDBOX, DES } = buildSandbox();
if (!existsSync(`${DES}/src/systems/features/bonds.js`)) {
    console.error('FAIL: sandbox missing after load-check — cannot run.');
    process.exit(1);
}

globalThis.__DES_CHAT__ = [];
globalThis.__DES_CHAT_METADATA__ = {};
const scriptStub = `${SANDBOX}/script.js`;
writeFileSync(scriptStub, readFileSync(scriptStub, 'utf8')
    .replace('export const chat_metadata = anything;', 'export const chat_metadata = globalThis.__DES_CHAT_METADATA__;')
    .replace('export const chat = anything;', 'export const chat = globalThis.__DES_CHAT__;'));
const extStub = `${SANDBOX}/scripts/extensions.js`;
writeFileSync(extStub, readFileSync(extStub, 'utf8')
    .replace('export const getContext = anything;', 'export const getContext = () => globalThis.__DES_CTX__;'));

const anything = new Proxy(function () {}, {
    get(t, p) {
        if (p === Symbol.toPrimitive) return () => 'stub';
        if (p === 'then') return undefined;
        if (p === Symbol.iterator) return function* () {};
        return anything;
    },
    apply() { return anything; },
    construct() { return {}; },
});
globalThis.__DES_ANYTHING__ = anything;
globalThis.__DES_CTX__ = new Proxy(
    { chat: globalThis.__DES_CHAT__, chat_metadata: globalThis.__DES_CHAT_METADATA__, name1: 'Jordan', chatId: 'test-chat', user_avatar: '' },
    { get: (t, p) => (p in t ? t[p] : anything) },
);
globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.document = anything;
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
Object.defineProperty(globalThis, 'navigator', {
    value: { hardwareConcurrency: 8, maxTouchPoints: 0 }, configurable: true,
});
globalThis.jQuery = anything;
globalThis.$ = anything;
globalThis.toastr = anything;
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });

const chat = globalThis.__DES_CHAT__;
const meta = globalThis.__DES_CHAT_METADATA__;

const state = await import(`${DES}/src/core/state.js`);
const { extensionSettings, lastGeneratedData } = state;
const bonds = await import(`${DES}/src/systems/features/bonds.js`);
const { bondKey } = await import(`${DES}/src/utils/bonds.js`);

let failures = 0;
const check = (label, cond, extra = '') => {
    if (cond) { console.log(`pass  ${label}`); }
    else { console.error(`FAIL  ${label}${extra ? '\n      ' + extra : ''}`); failures++; }
};
const user = (mes) => ({ is_user: true, mes, extra: {} });
const ai = (mes) => ({ is_user: false, mes, swipe_id: 0, swipes: [mes], extra: {} });
const note = (...lines) => `\n<!--bonds\n${lines.join('\n')}\n-->`;
const trust = () => (bonds.getBonds().bonds.get(bondKey('Mara', 'Jordan')) || { values: {} }).values.trust || 0;

extensionSettings.enabled = true;
extensionSettings.knownCharacters = { Mara: { emoji: '🗡️' }, Tobias: { emoji: '🛡️' }, Old: {} };
extensionSettings.removedCharacters = ['Old'];
extensionSettings.characterAliases = { Mara: ['Red'] };
lastGeneratedData.characterThoughts = JSON.stringify({ characters: [{ name: 'Mara', thoughts: 'He is hiding something.' }, { name: 'Tobias', thoughts: 'Not in the scene. Off-scene at the docks.' }] });

// off
check('off: nothing is told or asked', bonds.buildBondsLineForGeneration() === '' && bonds.buildBondsRulesForGeneration() === '' && !bonds.isBondsOn());
extensionSettings.bonds = { enabled: true };
check('on', bonds.isBondsOn());

const people = bonds.bondsPeople();
check('who is tracked: the player, the tracker\'s and the roster\'s, less the removed', people.map(p => p.name).join() === 'Jordan,Mara,Tobias' && people[0].player && people[1].here && !people[2].here, JSON.stringify(people));

const rules = bonds.buildBondsRulesForGeneration();
check('the rules name who is here, not who is away', rules.includes('Mara -> Jordan:') && !rules.includes('Tobias'), rules);
check('nothing to tell yet', bonds.buildBondsLineForGeneration() === '');

chat.push(user('I slide the ledger away.'));
chat.push(ai(`Mara watches.${note('Red -> Jordan: trust -1 | he hid the ledger from her')}`));
check('a reply\'s note counts, by alias', trust() === -1);
check('the line under the reply', bonds.bondChangesOfReply(1).length === 1 && bonds.bondChangesOfReply(0).length === 0);
const line = bonds.buildBondsLineForGeneration();
check('the narrator is told, in words with the reason', /Mara \u2192 Jordan: wary\. Why: he hid the ledger from her\./.test(line), line);

chat.push(user('I tell her the truth.'));
chat.push(ai(`She nods.${note('Mara -> Jordan: trust +1, respect +1 | he owned up without being asked', 'Tobias -> Mara: resentment +1 | she left him at the docks')}`));
check('reasons add up', trust() === 0 && bonds.getBonds().bonds.get(bondKey('Mara', 'Jordan')).values.respect === 1);
check('someone away is kept but not told', bonds.getBonds().bonds.has(bondKey('Tobias', 'Mara')) && !bonds.buildBondsLineForGeneration().includes('Tobias'));

// a swipe to another version: the text shown is what counts
const last = chat[3];
last.swipes.push(`She scoffs.${note('Mara -> Jordan: trust -1 | too late for the truth')}`);
last.swipe_id = 1; last.mes = last.swipes[1];
check('a swipe shows another version: its note counts instead', trust() === -2 && !bonds.getBonds().bonds.has(bondKey('Tobias', 'Mara')));
// a swipe asked for and not yet written
last.swipe_id = 2;
check('a swipe not yet written counts for nothing', trust() === -1);
last.swipe_id = 0; last.mes = last.swipes[0];
check('back to the first version', trust() === 0);
// an edit
last.mes = 'She nods.';
check('an edit that takes the note out takes the change out', trust() === -1);
// a deletion
chat.length = 1;
check('a deleted reply takes its change with it', trust() === 0 && bonds.buildBondsLineForGeneration() === '');

// the Workshop's word as a start
extensionSettings.characterRelationships = { Mara: 'Friend' };
check('the Workshop\'s word is where they start', trust() === 5, String(trust()));
chat.push(ai(`x${note('Mara -> Jordan: trust -1 | he lied')}`));
check('and the story moves it from there', trust() === 4);
check('the player\'s own feelings are never kept', (() => { chat.push(ai(`y${note('Jordan -> Mara: trust +1 | she helped')}`)); return !bonds.getBonds().bonds.has(bondKey('Jordan', 'Mara')); })());

// a tool's record and the player's own message are not replies
chat.push({ is_user: true, mes: `z${note('Mara -> Jordan: trust -1 | typed by the player')}`, extra: {} });
check('a note in the player\'s own message counts for nothing', trust() === 4);

// by hand: a feeling set as of now; what was said before no longer moves it, what comes after does
check('set by hand', bonds.setBondFeeling('Mara', 'Jordan', 'trust', 8) && trust() === 8, String(trust()));
check('kept on the chat', meta.dooms_bonds && meta.dooms_bonds.start[bondKey('Mara', 'Jordan')].values.trust === 8 && meta.dooms_bonds.start[bondKey('Mara', 'Jordan')].at.trust === chat.length - 1, JSON.stringify(meta.dooms_bonds));
check('the Workshop word still fills in the feelings not set', bonds.getBonds().bonds.get(bondKey('Mara', 'Jordan')).values.affection === 5);
chat.push(ai(`w${note('Mara -> Jordan: trust -1 | he broke his word')}`));
check('the story moves it on from there', trust() === 7, String(trust()));
check('a feeling set to nothing stays nothing', bonds.setBondFeeling('Mara', 'Jordan', 'affection', 0) && !bonds.getBonds().bonds.get(bondKey('Mara', 'Jordan')).values.affection);
check('letting go: the story\'s own sum stands again', bonds.clearBondHand('Mara', 'Jordan', 'trust') && trust() === 3 && bonds.clearBondHand('Mara', 'Jordan') && bonds.getBonds().bonds.get(bondKey('Mara', 'Jordan')).values.affection === 5 && !meta.dooms_bonds.start[bondKey('Mara', 'Jordan')], `${trust()} ${JSON.stringify(meta.dooms_bonds)}`);
check('nobody with themselves, no unknown feeling', !bonds.setBondFeeling('Mara', 'mara', 'trust', 3) && !bonds.setBondFeeling('Mara', 'Jordan', 'hunger', 3));

// the read-back: one request, a sentence for each pair with something new; feelings untouched
let asked = null;
bonds.__setBondsTransport(async (prompt) => { asked = prompt; return 'Mara -> Jordan: Mara has stopped taking his word for anything and is waiting for him to prove himself.'; });
const before = trust();
const rb = await bonds.runBondsReadBack();
check('a read-back writes the sentence', rb.ok && rb.wrote === 1 && bonds.getBonds().bonds.get(bondKey('Mara', 'Jordan')).now.startsWith('Mara has stopped'), JSON.stringify(rb));
check('it was shown the pair and the story, without the hidden notes', asked && asked.user.includes('Mara -> Jordan:') && !asked.user.includes('<!--bonds'), asked && asked.user);
check('feelings are not touched', trust() === before);
check('the narrator is told the sentence', bonds.buildBondsLineForGeneration().includes('Mara has stopped taking his word for anything'));
check('nothing new: nothing asked', (await bonds.runBondsReadBack()).wrote === 0);
bonds.__setBondsTransport(async () => 'I cannot help with that.');
chat.push(ai(`v${note('Mara -> Jordan: respect +1 | he stood up to the captain')}`));
const bad = await bonds.runBondsReadBack();
check('an answer that can\'t be read writes nothing', !bad.ok && bad.reason === 'unreadable' && bonds.getBonds().bonds.get(bondKey('Mara', 'Jordan')).now.startsWith('Mara has stopped'));
bonds.__setBondsTransport(async () => { chat.push(user('meanwhile')); return 'Mara -> Jordan: Something written for a chat that has moved on since.'; });
check('the chat moved while it was read: nothing written', (await bonds.runBondsReadBack()).reason === 'changed');
chat.length = 2;
check('the chat cut back past the sentence: it is left out', !bonds.getBonds().bonds.get(bondKey('Mara', 'Jordan')).now);
bonds.__setBondsTransport(null);

// End scene: the sum folded for the next scene's chat; a carried start is not topped up by the Workshop's word again
chat.push(ai(`u${note('Mara -> Jordan: trust -1 | he sold her out')}`));
const carried = bonds.bondsForCarry();
const ce = carried.start[bondKey('Mara', 'Jordan')];
check('what End scene carries', ce && ce.carried === true && ce.values.trust === trust() && ce.why.includes('he sold her out'), JSON.stringify(ce));
const keptChat = chat.splice(0, chat.length);
const keptMeta = meta.dooms_bonds;
meta.dooms_bonds = JSON.parse(JSON.stringify(carried));
check('the next scene\'s chat starts where the last one stood', trust() === ce.values.trust && bonds.getBonds().bonds.get(bondKey('Mara', 'Jordan')).values.affection === ce.values.affection, `${trust()} vs ${ce.values.trust}`);
check('and the narrator is told why from the scene before', bonds.buildBondsLineForGeneration().includes('he sold her out'), bonds.buildBondsLineForGeneration());
chat.push(...keptChat); meta.dooms_bonds = keptMeta;

extensionSettings.bonds.tellTheAI = false;
check('"Tell the AI" off: nothing told, changes still asked for', bonds.buildBondsLineForGeneration() === '' && bonds.buildBondsRulesForGeneration() !== '');
extensionSettings.bonds.tellTheAI = true; extensionSettings.bonds.aiChanges = false;
check('"records changes" off: told, not asked', bonds.buildBondsLineForGeneration() !== '' && bonds.buildBondsRulesForGeneration() === '');
extensionSettings.enabled = false;
check('DES off: nothing', bonds.buildBondsLineForGeneration() === '' && !bonds.isBondsOn());

console.log(failures ? `\n${failures} FAILED` : '\nAll passed');
process.exit(failures ? 1 : 0);
