#!/usr/bin/env node
/**
 * Saved Author's Notes (src/utils/authorNotes.js): what a preset is, how
 * one goes into a chat's note and comes out, what a new chapter's note
 * starts as, the list's own moves, and the markup. (The chapter's
 * header carrying the note is in tools/hub-test.mjs and hub-flow-test.mjs.)
 *
 * Usage:  node tools/author-notes-test.mjs     (from the repo root)
 * Exit:   0 = pass, 1 = failure
 */
import { normalizeNotes, hasPreset, withPreset, withoutPreset, noteForNew, noteWhere, makeAuthorNotes, firstWords, STARTING, MAX_PRESETS, chapterNotes } from '../src/utils/authorNotes.js';
import { noteHtml } from '../src/systems/ui/authorNoteScreens.js';
import { PANELS, PANELS_START, normalizePanels, movePanel, whereIs } from '../src/systems/doomScroll/panelPrefs.js';

let failures = 0;
const check = (label, cond, extra = '') => {
    if (cond) console.log(`pass  ${label}`);
    else { console.error(`FAIL  ${label}${extra ? '\n      ' + extra : ''}`); failures++; }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const memHome = (start) => { let v = start; return { get: () => v, set: (x) => { v = x; }, peek: () => v }; };

// What is saved
check('nothing saved starts with "Do not parrot the user."', same(normalizeNotes(undefined).presets, STARTING.map(p => ({ ...p }))) && STARTING[0].text === 'Do not parrot the user.');
check('an emptied list stays empty', same(normalizeNotes({ presets: [] }).presets, []));
{
    const got = normalizeNotes({ presets: [{ id: 'an_aaaa1111', name: '', text: '  Short replies.  ', always: true }, { id: 'bad', text: 'x' }, { id: 'an_bbbb2222', text: '' }, { id: 'an_aaaa1111', text: 'again' }] }).presets;
    check('malformed presets are dropped, one with no name takes its words, an id is kept once', same(got, [{ id: 'an_aaaa1111', name: 'Short replies.', text: 'Short replies.', always: true }]), JSON.stringify(got));
}
check('a long text gives a name cut at a word', firstWords('Keep replies under three paragraphs and never speak for the user') === 'Keep replies under three paragraphs and…');

// In and out of a note
{
    const p = 'Do not parrot the user.';
    check('a preset goes into an empty note as the note', withPreset('', p) === p);
    check('into a note with words, as a line of its own at the end', withPreset('Keep it grim.', p) === `Keep it grim.\n${p}`);
    check('never twice', withPreset(`Keep it grim.\n${p}`, p) === `Keep it grim.\n${p}`);
    check('spaces round a line do not matter', hasPreset(`Keep it grim.\n  ${p}  \nMore.`, p) === true);
    check('inside another line is not the preset', hasPreset(`Keep it grim. ${p}`, p) === false);
    check('taken out, the rest is left as typed', withoutPreset(`Keep it grim.\n${p}\nMore.`, p) === 'Keep it grim.\nMore.' && withoutPreset(p, p) === '');
    check('no double gap is left behind', withoutPreset(`Top\n\n${p}\n\nBottom`, p) === 'Top\n\nBottom');
    const two = 'Line one.\nLine two.';
    const note = withPreset('Mine.', two);
    check('a preset of several lines goes in and comes out whole', hasPreset(note, two) === true && withoutPreset(note, two) === 'Mine.');
    check('a note it is not in is left alone', withoutPreset('Mine.', p) === 'Mine.');
}

// A new chapter
{
    const presets = [{ id: 'an_1111aaaa', text: 'A.', always: true }, { id: 'an_2222bbbb', text: 'B.', always: false }, { id: 'an_3333cccc', text: 'C.', always: true }];
    check("a new chapter starts with SillyTavern's default, then the presets marked Always", noteForNew(presets, 'Default.') === 'Default.\nA.\nC.');
    check('none marked Always and no default is no note', noteForNew(presets.map(p => ({ ...p, always: false })), '') === '');
    check('an Always preset the default already holds is not put in twice', noteForNew(presets, 'A.') === 'A.\nC.');
}

// The list's own moves
{
    const home = memHome(undefined);
    let n = 0;
    const notes = makeAuthorNotes({ home, random: () => ((n++ % 36) + 0.5) / 36 });
    check('the list reads the starting preset before anything is saved, and writes nothing by reading', notes.list().length === 1 && home.peek() === undefined);
    const saved = notes.save('new', { name: '', text: ' Keep replies short. ', always: true });
    check('a new preset is saved with an id, its words trimmed, a name from them, and the starting one kept', !!saved && /^an_[a-z0-9]{10}$/.test(saved.id) && saved.text === 'Keep replies short.' && saved.name === 'Keep replies short.' && saved.always === true && home.peek().presets.length === 2);
    check('a preset with no words is not saved, and says why', notes.save('new', { name: 'x', text: '  ', always: false }) === null && /Write what the preset says/.test(notes.ui().error));
    notes.reset();
    notes.save(saved.id, { name: 'Short', text: 'Keep replies short.', always: false });
    check('editing changes the one preset', notes.find(saved.id).name === 'Short' && notes.find(saved.id).always === false && notes.list().length === 2);
    notes.move(saved.id, -1);
    check('a preset moves up, and no further than the top', notes.list()[0].id === saved.id && (notes.move(saved.id, -1), notes.list()[0].id === saved.id));
    notes.setAlways(saved.id, true);
    check('Always is switched by itself', notes.find(saved.id).always === true && notes.forNew('D.') === 'D.\nKeep replies short.');
    notes.startNew('The whole note.\nTwo lines.');
    check('"Save this note as a preset" opens the form filled with the note', notes.ui().editing === 'new' && notes.ui().draft.text === 'The whole note.\nTwo lines.' && notes.ui().draft.name === 'The whole note.');
    check('the form sent saves it', !!notes.submit('new', (k) => ({ name: 'Whole', text: 'The whole note.\nTwo lines.', always: null })[k]) && notes.list().length === 3 && notes.ui().editing === '');
    check('the buttons are answered by name', notes.act('an-remove-ask', saved.id) === true && notes.ui().asking === saved.id && notes.act('an-remove-yes', saved.id) === true && notes.list().length === 2 && notes.act('something-else') === false);
    const full = memHome({ presets: Array.from({ length: MAX_PRESETS }, (x, i) => ({ id: `an_full${String(i).padStart(4, '0')}`, text: `Line ${i}.` })) });
    const many = makeAuthorNotes({ home: full });
    check(`${MAX_PRESETS} presets is the most there can be`, many.save('new', { name: '', text: 'One more.', always: false }) === null && many.list().length === MAX_PRESETS);
}

// Where SillyTavern sends it
check('where the note goes, in words', noteWhere({ note_position: 1, note_depth: 4, note_interval: 1 }) === 'sent 4 messages from the end of the chat' && noteWhere({ note_position: 1, note_depth: 0, note_interval: 3 }) === 'sent at the very end of the chat, every 3 replies' && noteWhere({ note_position: 0 }) === 'sent after the story string' && noteWhere({}) === '');
check('a frequency of 0 is said: the note is not sent', /not sent at all/.test(noteWhere({ note_position: 1, note_depth: 4, note_interval: 0 })));

// The markup
{
    const presets = [{ id: 'an_1111aaaa', name: 'Parrot <b>', text: 'Do not parrot the user.', always: true }, { id: 'an_2222bbbb', name: 'Short', text: 'Keep replies short.', always: false }];
    const ui = { editing: '', asking: '', draft: null, error: '' };
    const html = noteHtml({ note: 'Mine & yours.\nDo not parrot the user.', presets, ui, where: 'sent 4 messages from the end of the chat', chapters: true });
    check("the note's box holds the note, escaped", html.includes('data-an-note') && html.includes('Mine &amp; yours.') && html.includes('sent 4 messages from the end of the chat'));
    check('a preset in the note says so, one that is not offers Use', /aria-pressed="true"[^>]*>✓ In the note/.test(html) && /aria-pressed="false"[^>]*>Use</.test(html));
    check("names are escaped, and Always is marked", html.includes('Parrot &lt;b&gt;') && !html.includes('Parrot <b>') && (html.match(/dooms-an-tag/g) || []).length === 1);
    check('the first cannot go up, the last cannot go down', /data-action="an-up" data-id="an_1111aaaa" disabled/.test(html) && /data-action="an-down" data-id="an_2222bbbb" disabled/.test(html) && !/data-action="an-down" data-id="an_1111aaaa" disabled/.test(html));
    const none = noteHtml({ note: null, presets, ui });
    check('with no chat open there is no box and no Use, only the saved notes', !none.includes('data-an-note') && !none.includes('an-use') && none.includes('data-an-nochat') && none.includes('an-edit'));
    const editing = noteHtml({ note: '', presets, ui: { editing: 'an_2222bbbb', asking: '', draft: null, error: '' } });
    check('a preset being edited is its form, filled', /data-action="an-save" data-id="an_2222bbbb"/.test(editing) && editing.includes('Keep replies short.</textarea>'));
    check('an empty note cannot be saved as a preset', /data-action="an-keep" disabled/.test(noteHtml({ note: '  ', presets, ui })));
    const plain = noteHtml({ note: '', presets, ui: { editing: 'an_1111aaaa', asking: '', draft: null, error: '' } }) + noteHtml({ note: '', presets, ui });
    check('where there are no chapters, Always is neither offered nor marked', chapterNotes.on === false && !plain.includes('name="always"') && !plain.includes('dooms-an-tag') && !plain.includes('new chapter'));
    check('where there are chapters, the form offers it', noteHtml({ note: '', presets, ui: { editing: 'new', asking: '', draft: null, error: '' }, chapters: true }).includes('name="always"'));
    check('no presets says what a preset is', noteHtml({ note: '', presets: [], ui }).includes('No presets yet.'));
}

// Doom Scroll's side panel
check("the Author's Note is a side panel a phone can add, not one it starts with", PANELS.some(p => p.key === 'note') && whereIs(normalizePanels(PANELS_START), 'note') === '' && whereIs(movePanel(normalizePanels(PANELS_START), 'note', 'right'), 'note') === 'right' && whereIs(normalizePanels({ left: { on: true, list: ['pcp', 'note'] }, right: { on: true, list: [] } }), 'note') === 'left');

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
