#!/usr/bin/env node
/**
 * Doom Scroll: the tracker's block in a reply stays off the page
 * (src/systems/doomScroll/trackerBlock.js). Pure; no sandbox needed.
 *
 * Usage:  node tools/doom-scroll-tracker-block-test.mjs     (from the repo root)
 * Exit:   0 = pass, 1 = failure
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const { withoutTrackerBlock: cut } = await import(pathToFileURL(join(here, '..', 'src', 'systems', 'doomScroll', 'trackerBlock.js')).href);

let failures = 0;
const check = (label, cond, extra = '') => {
    if (cond) console.log(`pass  ${label}`);
    else { console.error(`FAIL  ${label}${extra ? '\n      ' + extra : ''}`); failures++; }
};

const DATA = '{\n "quests": {"main": {"title": "Take the throne"}},\n "infoBox": {"date": {"value": "Day 2"}, "note": "a ``` } in a string"},\n "characterThoughts": []\n}'.replace(' ``` ', ' ');
const STORY = 'The draft at your ear goes warm.\n<font color=#1abc9c>"Trust, is it?"</font>';

check('block first, story after', cut('```json\n' + DATA + '\n```\n' + STORY) === STORY, cut('```json\n' + DATA + '\n```\n' + STORY));
check('story first, block after', cut(STORY + '\n\n```json\n' + DATA + '\n```').trim() === STORY);
check('block in the middle', cut('One.\n\n```json\n' + DATA + '\n```\n\nTwo.') === 'One.\n\nTwo.');
check('unmarked fence holding tracker data', cut('```\n' + DATA + '\n```\n' + STORY) === STORY);
check('older text block', cut('```\nStats\n---\nHealth: 90\n```\n' + STORY) === STORY);
check('no fence: untouched', cut(STORY) === STORY);
const CODE = 'He types:\n```js\nconsole.log({ a: 1 });\n```\nand waits.';
check('another code block stays', cut(CODE) === CODE);
const LIST = 'A note:\n```\n[1, 2, 3]\n```';
check('unmarked JSON that is not the tracker stays', cut(LIST) === LIST);
check('both: tracker goes, code stays', cut('```json\n' + DATA + '\n```\n' + CODE) === CODE);

// While the reply is being written
check('streaming: fence just opened', cut('```', { streaming: true }) === '');
check('streaming: label half written', cut('```js', { streaming: true }) === '');
check('streaming: half a block', cut('```json\n{\n "quests": {"main"', { streaming: true }) === '');
check('streaming: unmarked, only a brace so far', cut('```\n{\n "que', { streaming: true }) === '');
check('streaming: story, then half a block', cut(STORY + '\n```json\n{"quests"', { streaming: true }).trim() === STORY);
check('streaming: a js block being written is shown', cut('Look:\n```js\nconst a', { streaming: true }) === 'Look:\n```js\nconst a');
check('streaming: closed block, story growing', cut('```json\n' + DATA + '\n```\nThe dra', { streaming: true }) === 'The dra');

// A finished reply whose model forgot the closing marks
check('unclosed: data goes, story after it stays', cut('```json\n' + DATA + '\n' + STORY).trim() === STORY, cut('```json\n' + DATA + '\n' + STORY));
check('unclosed and cut short: the half block goes', cut(STORY + '\n```json\n{"quests": {"main"').trim() === STORY);

if (failures) { console.error(`\n${failures} failed`); process.exit(1); }
console.log('\nAll passed');
