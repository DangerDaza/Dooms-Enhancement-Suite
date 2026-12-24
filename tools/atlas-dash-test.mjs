// The world's dashboard (D240): its markup, from the facts handed to it.
//   node tools/atlas-dash-test.mjs
import { atlasDashHtml, dashClocks } from '../src/systems/ui/atlasDashViews.js';
let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${ok || !extra ? '' : ` — ${extra}`}`); };
const acts = (h) => [...h.matchAll(/data-act="([^"]+)"(?: data-tab="([^"]+)")?/g)].map(m => m[2] ? `${m[1]}:${m[2]}` : m[1]);

const clocks = dashClocks({ clocks: [{ id: 'a', label: 'Siege', start: 1, max: 6 }, { id: 'b', label: 'Secret', start: 0, max: 4, hidden: true }, { id: 'c', label: 'Plague', start: 2, max: 4 }] }, { clocks: { a: 9 } });
check('clocks: hidden ones left out, progress read from the story and held to the clock', JSON.stringify(clocks) === JSON.stringify([{ label: 'Siege', value: 6, max: 6 }, { label: 'Plague', value: 2, max: 4 }]), JSON.stringify(clocks));
check('clocks: no pack, no clocks', dashClocks(null, null).length === 0);

const base = { facts: { date: '3rd of Frost', time: 'Dusk', weather: 'Snow', location: 'Hask' }, changes: [{ text: 'The gate <fell>', gameDate: 'Frost 2' }], clocks, chapters: 4, places: 15, start: { ok: true, number: 5 }, canAdvance: true, world: 'The Eld' };
let h = atlasDashHtml(base);
check('between chapters: the time, the weather, what changed, and Start chapter 5', h.includes('3rd of Frost, Dusk') && h.includes('Snow · Hask') && h.includes('Start chapter 5') && !h.includes('is being played'));
check('what the story wrote is escaped', h.includes('The gate &lt;fell&gt;') && !h.includes('<fell>'));
check('the ways on: chapters, map, clocks, start, and everything the sidebar had', JSON.stringify(acts(h)) === JSON.stringify(['tab:scenes', 'tab:places', 'dash-clocks', 'scene-new', 'tab:people', 'tab:news', 'tab:rumours', 'tab:hooks', 'advance', 'dash-books', 'edit']), acts(h).join(' '));
check('the counts are said', h.includes('4 so far') && h.includes('15 places') && h.includes('2 running'));
check('the clocks stay folded until asked for', !h.includes('dooms-dash-panel'));
h = atlasDashHtml({ ...base, panel: 'clocks' });
check('the clocks, opened: each with its bar', h.includes('dooms-dash-panel') && h.includes('Siege') && h.includes('6/6') && (h.match(/class="is-on"/g) || []).length === 8);
h = atlasDashHtml({ ...base, open: { id: 's5', number: '5', title: 'The Gate', here: true }, start: { ok: false, why: 'x' }, canAdvance: false });
check('a chapter being played here: End chapter, no Start, the world is not moved on by hand', h.includes('Chapter 5, <b>The Gate</b>, is being played') && acts(h).includes('end-scene') && !acts(h).includes('scene-new') && !acts(h).includes('scene-go') && /data-act="advance"[^>]* disabled/.test(h));
h = atlasDashHtml({ ...base, open: { id: 's5', number: '5', here: false }, start: { ok: false, why: 'Chapter 5 is open: end it or set it aside first.' } });
check('a chapter open in another chat: Go to it, and why none can start', acts(h).includes('scene-go') && h.includes('data-id="s5"') && !acts(h).includes('end-scene') && h.includes('end it or set it aside first'));
h = atlasDashHtml({ ...base, read: true, chapters: null, start: { ok: false } });
check('a chat not read yet: the first Start reads it, and there is no chapter list to go to', acts(h).includes('scenes') && h.includes('read this chat first') && !acts(h).includes('tab:scenes'));
h = atlasDashHtml({ ...base, undo: { number: 4 }, story: 'Raeth' });
check('Undo the End, and whose story the time is', acts(h).includes('end-undo') && h.includes('Undo the End of chapter 4') && h.includes('Now in Raeth'));
// The world's lorebooks (D242).
const bk = { campaign: 'Miros', list: [{ name: 'ELD - Nero <b>', on: true }, { name: 'ELD - Mara', on: false }], onNow: 3 };
h = atlasDashHtml({ ...base, books: bk });
check('the world\'s lorebooks stay folded until asked for', !h.includes('dooms-dash-books') && acts(h).includes('dash-books'));
h = atlasDashHtml({ ...base, books: bk, panel: 'books' });
check('opened: each book with its tick for the campaign in front, a way off the list, and the books on now to add', (h.match(/data-act="dash-book"/g) || []).length === 2 && (h.match(/data-act="dash-book-drop"/g) || []).length === 2 && /data-name="ELD - Nero &lt;b&gt;" aria-pressed="true"/.test(h) && /data-name="ELD - Mara" aria-pressed="false"/.test(h) && h.includes('whenever Miros is the active campaign') && h.includes('that are on now (3)') && !h.includes('Nero <b>'));
h = atlasDashHtml({ ...base, books: { campaign: '', list: bk.list.map(b => ({ ...b, on: false })), onNow: 0 }, panel: 'books' });
check('with no campaign in front nothing can be ticked, and with nothing on there is nothing to add', (h.match(/data-act="dash-book"[^>]* disabled/g) || []).length === 2 && /data-act="dash-books-add"[^>]* disabled/.test(h) && h.includes('Pick a campaign'));
h = atlasDashHtml({ ...base, books: { campaign: 'Miros', list: [], onNow: 1 }, panel: 'books' });
check('a world with none says so', h.includes('no lorebooks of its own yet'));
h = atlasDashHtml({});
check('nothing known: it still draws, in words', h.includes('No date yet') && h.includes('Nothing has changed yet.'));
console.log(failed ? `${failed} failure(s)` : 'all pass');
process.exit(failed ? 1 : 0);
