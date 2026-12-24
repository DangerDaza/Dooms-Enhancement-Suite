/**
 * Relationships, the pure part (src/utils/bonds.js): reading a reply's
 * hidden note, adding the reasons up, and the texts the game master reads.
 * Run: node tools/bonds-test.mjs
 */
import * as B from '../src/utils/bonds.js';

let failed = 0;
function check(name, ok, detail = '') {
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
}
const cfg = B.bondsConfig({ bonds: { enabled: true } });
const people = [{ name: 'Jack', player: true }, { name: 'Mara Voss', aliases: ['Red'] }, { name: 'Tobias' }, { name: 'Mara Lind' }];
const resolve = B.makeResolver(people);
const run = (texts, opts = {}) => {
    const c = opts.cfg || cfg;
    const replies = texts.map((t, i) => ({ index: i, changes: B.settleChanges(B.parseBondNotes(t), { resolve, cfg: c }).kept }));
    return B.computeBonds(replies, { start: opts.start || {}, cfg: c });
};
const get = (bonds, a, b) => bonds.get(B.bondKey(a, b));

// config
check('off by default, attraction off', !B.bondsConfig({}).enabled && !B.bondsConfig({}).feelings.attraction && B.bondsConfig({}).feelings.trust);
check('config values held in range', B.bondsConfig({ bonds: { step: 99, bigStep: 0, maxChars: 5 } }).step === 3 && B.bondsConfig({ bonds: { step: 3, bigStep: 1 } }).bigStep === 3 && B.bondsConfig({ bonds: { maxChars: 5 } }).maxChars === 300);

// parsing
const note = 'She turned away.\n<!--bonds\nMara Voss -> Jack: trust -1, resentment +1 | he lied to her about the ledger\n-->';
const p1 = B.parseBondNotes(note);
check('a comment note is read', p1.length === 1 && p1[0].from === 'Mara Voss' && p1[0].to === 'Jack' && p1[0].deltas.length === 2 && p1[0].deltas[0].delta === -1 && p1[0].reason.startsWith('he lied'), JSON.stringify(p1));
check('the note is taken out of the text', B.stripBondNotes(note) === 'She turned away.');
check('tag form and bracket form', B.parseBondNotes('<bonds>\nTobias → Jack: respect +1 | Jack held the line\n</bonds>').length === 1 && B.parseBondNotes('[BONDS: Tobias => Jack: respect +1 | Jack held the line]').length === 1);
check('no reason, no change', B.parseBondNotes('<!--bonds\nTobias -> Jack: respect +1\n-->').length === 0);
check('unknown feeling is nothing', B.parseBondNotes('<!--bonds\nTobias -> Jack: hunger +1 | lunch\n-->').length === 0);
check('synonyms and the opposite word', (() => { const d = B.parseBondLine('Tobias -> Jack: distrust +1, anger +1 | caught him out').deltas; return d[0].id === 'trust' && d[0].delta === -1 && d[1].id === 'resentment' && d[1].delta === 1; })());
check('big and passing flags', B.parseBondLine('Tobias -> Jack: trust -2 | sold him out | big').big === true && B.parseBondLine('Tobias -> Jack: resentment +1 | snapped at him | passing').passing === true);
check('a note not closed (cut off) is still read', B.parseBondNotes('Text\n<!--bonds\nTobias -> Jack: trust +1 | kept his word').length === 1);
check('at most MAX_CHANGES a reply', B.parseBondNotes('<!--bonds\n' + Array.from({ length: 20 }, (_, i) => `Tobias -> Jack: trust +1 | reason ${i}`).join('\n') + '\n-->').length === B.MAX_CHANGES);
check('ordinary text mentioning bonds is nothing', B.parseBondNotes('Their bonds held: trust +1 between them.').length === 0);

// who
check('alias, first name when only one carries it', resolve('red').name === 'Mara Voss' && resolve('tobias').name === 'Tobias' && resolve('Mara') === null && resolve('Voss').name === 'Mara Voss' && resolve('Nobody') === null);
const settled = B.settleChanges(B.parseBondNotes('<!--bonds\nJack -> Tobias: trust +1 | player feeling\nTobias -> Tobias: trust +1 | self\nGhost -> Jack: trust +1 | unknown\nTobias -> Jack: trust +5 | too big a step\nTobias -> Jack: attraction +1 | off\n-->'), { resolve, cfg });
check('player, self, unknown and off feelings dropped; step held', settled.kept.length === 1 && settled.kept[0].deltas[0].delta === 1 && settled.dropped.length === 4, JSON.stringify(settled));

// adding up
const down = '<!--bonds\nTobias -> Jack: trust -1 | he lied\n-->';
const up = '<!--bonds\nTobias -> Jack: trust +1 | he kept his word\n-->';
check('reasons add up, one-way', get(run([up, up, 'nothing', down]), 'Tobias', 'Jack').values.trust === 1 && !get(run([up]), 'Jack', 'Tobias'));
check('a reply removed takes its change with it', get(run([up, up]), 'Tobias', 'Jack').values.trust === 2 && get(run([up]), 'Tobias', 'Jack').values.trust === 1);
check('a strong feeling moves half a step on a small moment', get(run(Array(8).fill(up)), 'Tobias', 'Jack').values.trust === 7, String(get(run(Array(8).fill(up)), 'Tobias', 'Jack').values.trust));
check('but falls a whole step', get(run([...Array(6).fill(up), down]), 'Tobias', 'Jack').values.trust === 5);
check('a big moment moves two', get(run(['<!--bonds\nTobias -> Jack: trust -2 | sold him out | big\n-->']), 'Tobias', 'Jack').values.trust === -2);
check('never past the ends; one-sided feelings never below zero', get(run(Array(40).fill(up)), 'Tobias', 'Jack').values.trust === 10 && !get(run(['<!--bonds\nTobias -> Jack: fear -1 | relief\n-->']), 'Tobias', 'Jack').values.fear);
const passing = '<!--bonds\nTobias -> Jack: resentment +1 | snapped at him | passing\n-->';
const short = B.bondsConfig({ bonds: { enabled: true, fadeAfter: 3 } });
check('a passing reason fades', get(run([passing, 'a', 'b'], { cfg: short }), 'Tobias', 'Jack').values.resentment === 1 && !get(run([passing, 'a', 'b', 'c'], { cfg: short }), 'Tobias', 'Jack').values.resentment && get(run([passing, 'a', 'b', 'c'], { cfg: short }), 'Tobias', 'Jack').reasons[0].faded);
const start = B.normalizeStart({ x: { from: 'Tobias', to: 'Jack', values: { trust: 5, bogus: 3, fear: -4 } }, y: { from: 'A', to: 'A', values: { trust: 1 } } });
check('a start is made safe and counted', Object.keys(start).length === 1 && get(run([down], { start }), 'Tobias', 'Jack').values.trust === 4 && !('fear' in start[B.bondKey('Tobias', 'Jack')].values));
check('the Workshop words', B.startFromWord('Lover').affection === 8 && B.startFromWord('enemy').trust === -6 && B.startFromWord('Rival') === null);

// words and prompt
check('words by strength', B.feelingWords('trust', 2) === 'some trust' && B.feelingWords('trust', -5) === 'distrustful' && B.feelingWords('fear', 9) === 'terrified' && B.feelingWords('trust', 0.5) === '');
const bonds = run([up, '<!--bonds\nMara Voss -> Tobias: resentment +1 | he took the credit\n-->', '<!--bonds\nMara Lind -> Jack: affection +1 | he walked her home\n-->']);
const block = B.buildBondsBlock(bonds, { present: ['Jack', 'Tobias', 'Mara Voss'], player: 'Jack', cfg });
check('only pairs both in the scene are told', block.told === 2 && block.text.includes('Tobias \u2192 Jack') && block.text.includes('Mara Voss \u2192 Tobias') && !block.text.includes('Mara Lind'), block.text);
check('toward the player first, in words with the reason', block.text.indexOf('Tobias \u2192 Jack') < block.text.indexOf('Mara Voss \u2192 Tobias') && /some trust\. Why: he kept his word\./.test(block.text) && !/\d/.test(block.text.split('\n').slice(1).join('')));
check('nothing to say, nothing sent', B.buildBondsBlock(run(['x']), { present: ['Jack', 'Tobias'], player: 'Jack', cfg }).text === '');
const many = run(Array.from({ length: 30 }, (_, i) => `<!--bonds\nTobias -> Jack: trust +1 | a rather long reason number ${i} that goes on for a while to fill the line\nMara Voss -> Jack: trust +1 | another long reason ${i} to fill things up nicely here\nMara Lind -> Jack: trust +1 | yet another long reason ${i} to fill\n-->`));
const tight = B.bondsConfig({ bonds: { enabled: true, maxChars: 700 } });
const capped = B.buildBondsBlock(many, { present: ['Jack', 'Tobias', 'Mara Voss', 'Mara Lind'], player: 'Jack', cfg: tight });
check('the block keeps to its size', capped.text.length <= 700 && capped.left >= 1 && capped.told >= 1, `${capped.text.length} ${capped.left}`);
const rules = B.buildBondsRules({ people: ['Tobias', 'Mara Voss'], player: 'Jack', cfg });
check('the rules name the form, the people and the feelings on', rules.includes('<!--bonds') && rules.includes('Tobias -> Mara Voss:') && rules.includes('resentment') && !rules.includes('attraction') && rules.includes('still follows as usual'));
check('no rules with nobody to record', B.buildBondsRules({ people: [], player: 'Jack', cfg }) === '');
check('a change described', B.describeChange(settled.kept[0]) === 'Tobias \u2192 Jack: trust \u2191 (too big a step)', B.describeChange(settled.kept[0]));

// the read-back
const rb = run([up, '<!--bonds\nMara Voss -> Tobias: resentment +1 | he took the credit\n-->']);
const pairs = B.readBackPairs(rb, cfg);
check('the read-back asks about pairs with something new', pairs.length === 2 && pairs[0].from === 'Mara Voss');
const rp = B.buildReadBackPrompt({ pairs, recent: 'Jack: hello', cfg });
check('what it asks', rp.system.includes('First -> Second: sentence') && rp.user.includes('Tobias -> Jack: some trust. Reasons, oldest first: he kept his word.') && rp.user.includes('Jack: hello'), rp.user);
const read = B.parseReadBack('Here you go:\n1. **Tobias** -> Jack: "Tobias has started to rely on Jack and wants to prove worth it."\nGhost -> Jack: someone not asked about at all here\nMara Voss → Tobias: ok\n', pairs);
check('its answer read: asked pairs only, a real sentence only', read.length === 1 && read[0].from === 'Tobias' && read[0].now.startsWith('Tobias has started') && !read[0].now.includes('"'), JSON.stringify(read));
check('due after enough replies', B.readBackDue([1, 3, 5, 7], 2, 3) && !B.readBackDue([1, 3, 5, 7], 4, 3));
const withNow = B.normalizeStart({ a: { from: 'Tobias', to: 'Jack', values: {}, now: 'Tobias has started to rely on Jack.', nowAt: 0 } });
const told = B.buildBondsBlock(run([up, up], { start: withNow }), { present: ['Jack', 'Tobias'], player: 'Jack', cfg }).text;
check('the sentence is told, with only what happened since', told.includes('Tobias \u2192 Jack: some trust. Tobias has started to rely on Jack. Since: he kept his word.'), told);
check('a sentence written past the chat\'s end is left out', !B.computeBonds([], { start: B.normalizeStart({ a: { from: 'Tobias', to: 'Jack', values: {}, now: 'Tobias relies on Jack now.', nowAt: 9 } }), cfg, length: 5 }).get(B.bondKey('Tobias', 'Jack')).now);

// into the next scene
const scene = run([up, up, '<!--bonds\nTobias -> Jack: respect +2 | Jack took the blade meant for him | big\n-->', passing], { start: withNow });
const folded = B.foldBonds(scene, cfg);
const fe = folded.start[B.bondKey('Tobias', 'Jack')];
check('End scene folds the sum into a start', fe.values.trust === 2 && fe.values.respect === 2 && fe.carried === true && fe.now.startsWith('Tobias has started') && fe.nowAt === 0 && !fe.at, JSON.stringify(fe));
check('with the reasons that last, not the passing one', fe.why.length === 3 && fe.why.includes('Jack took the blade meant for him') && !fe.why.includes('snapped at him'), JSON.stringify(fe.why));
const next = B.computeBonds([{ index: 1, changes: B.settleChanges(B.parseBondNotes(down), { resolve, cfg }).kept }], { start: B.normalizeStart(folded.start), cfg, length: 2 });
const nb = get(next, 'Tobias', 'Jack');
check('the next scene starts from it and moves on', nb.values.trust === 1 && nb.values.respect === 2 && nb.carried === true && nb.why.length === 3);
const foldedNoNow = B.foldBonds(run([up, '<!--bonds\nTobias -> Jack: respect +2 | Jack took the blade meant for him | big\n-->']), cfg);
const toldNext = B.buildBondsBlock(B.computeBonds([], { start: B.normalizeStart(foldedNoNow.start), cfg, length: 1 }), { present: ['Jack', 'Tobias'], player: 'Jack', cfg }).text;
check('the narrator is still told why, from the scenes before', toldNext.includes('Why: he kept his word; Jack took the blade meant for him.'), toldNext);
check('folding twice keeps what was carried', B.foldBonds(next, cfg).start[B.bondKey('Tobias', 'Jack')].why.includes('he lied'));
check('a store sealed for another chat keeps nothing tied to a message', (() => { const sealed = B.sealBonds({ v: 1, readAt: 9, start: { a: { from: 'Tobias', to: 'Jack', values: { trust: 4 }, at: { trust: 7 }, now: 'Tobias relies on Jack now.', nowAt: 7 } } }); const e = Object.values(sealed.start)[0]; return e.values.trust === 4 && !e.at && e.nowAt === 0 && !('readAt' in sealed); })());

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
