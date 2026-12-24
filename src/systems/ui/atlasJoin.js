/**
 * Adding a chat to the Atlas (docs/long-shot-plan.md D239): the window
 * Atlas opens in a chat that is part of no world yet. The steps and their
 * markup are src/utils/atlasJoin.js; what each step does is
 * src/systems/features/hub.js (joinChat, makeWorld). When it is done, the
 * Atlas itself opens on the chat's world.
 */
import { extensionSettings } from '../../core/state.js';
import { ensureCss } from '../../core/cssLoader.js';
import { pushWindow, popWindow, takesEscape } from './windowStack.js';
import { joinState, goTo, goBack, joinStepHtml, joinShellHtml, joinDescribePrompt, readDescription } from '../../utils/atlasJoin.js';
import { joinWorlds, joinChat, campaignStoryNames, activeBookNames, writeShort, campaignAwaitingWorld } from '../features/hub.js';

const ROOT = 'dooms-atlas-join';
let J = null;              // the walk-through's state; null while closed
let books = [];            // the lorebooks on now, read when the walk-through opens
let onDone = null;         // what opens once the chat is added (the Atlas)
let onNotNow = null;       // what opens when the question is turned down, for a chat that already carries a world (D244)

const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

function workshopNames() {
    const out = [];
    for (const src of [extensionSettings.userCharacters, extensionSettings.knownCharacters]) {
        if (src && typeof src === 'object') for (const n of Object.keys(src)) if (n && !out.some(x => sameName(x, n))) out.push(n);
    }
    return out.sort((a, b) => a.localeCompare(b));
}

function campaignNames() {
    const lb = extensionSettings.lorebook;
    const all = lb && lb.campaigns && typeof lb.campaigns === 'object' ? lb.campaigns : {};
    return Object.values(all).map(c => (c && c.name) || '');
}

function data() {
    let worlds = [];
    try { worlds = joinWorlds(); } catch (e) { worlds = []; }
    return { worlds, books, chars: workshopNames(), storiesOf: (id) => { try { return campaignStoryNames(id); } catch (e) { return []; } } };
}

function el() { return document.getElementById(ROOT); }

function draw() {
    const root = el();
    if (!root || !J) return;
    if (!J.at) { closeJoin(); return; }
    root.innerHTML = joinShellHtml(joinStepHtml(J, data()));
    const first = root.querySelector('input, textarea, .dooms-join-btn.is-primary, button');
    if (first) try { first.focus({ preventScroll: true }); } catch (e) { /* focus is a courtesy */ }
}

function set(next) { J = next; draw(); }

async function run(fn) {
    if (J.busy) return;
    J = { ...J, busy: true, error: '' };
    draw();
    try { await fn(); } catch (e) { J = { ...J, error: String(e && e.message || e) }; }
    J = { ...J, busy: false };
    draw();
}

const WHY = {
    'no-name': 'Give it a name first.',
    taken: 'A campaign of that name is there already. Pick another name, or use the one that is there.',
    'other-world': 'That campaign sits in another world.',
    'no-world': 'That world could not be found.',
    'no-campaign': 'That campaign could not be found.',
    busy: 'The Atlas is busy with a chapter. Try again in a moment.',
    changed: 'The chat changed while it was being added. Open it again and try once more.',
    'not-needed': 'This chat is part of a world already.',
};

async function finish(plan, then) {
    const r = await joinChat(plan);
    if (!r.ok) { J = { ...J, error: [WHY[r.reason] || 'The chat could not be added.', r.error || ''].filter(Boolean).join(' ') }; return; }
    J = goTo(J, then);
}

function campaignPlan() {
    const c = J.camp;
    return { name: c.name, emblem: c.emblem, colour: c.colour, desc: c.desc, books: c.books === 'yes', picks: J.world ? [...(c.picks || [])] : [] };
}

async function describe(kind) {
    const isWorld = kind === 'world';
    const name = isWorld ? J.fresh.name : J.camp.name;
    const world = J.world ? J.world.name : J.fresh.name;
    const notes = isWorld ? J.fresh.desc : J.camp.desc;
    const r = await writeShort(joinDescribePrompt({ kind, name, world, notes }));
    const text = r.ok ? readDescription(r.text) : '';
    if (!text) { J = { ...J, error: r.reason === 'busy' ? 'Another request is being answered. Try again in a moment.' : 'Nothing came back. Try again, or write it yourself.' }; return; }
    J = isWorld ? { ...J, fresh: { ...J.fresh, desc: text } } : { ...J, camp: { ...J.camp, desc: text } };
}

function onClick(ev) {
    const b = ev.target.closest('[data-join]');
    if (!b || !J || b.disabled) return;
    const act = b.dataset.join;
    const id = b.dataset.id || '';
    const worlds = data().worlds;
    if (act === 'back') return set(goBack(J));
    if (act === 'close') { const after = onNotNow; closeJoin(); if (typeof after === 'function') after(); return; }
    if (act.startsWith('go:')) return set(goTo(J, act.slice(3)));
    if (act === 'world' || act === 'alt-world') {
        const w = worlds.find(x => x.id === id);
        if (!w) return;
        return set(goTo({ ...J, world: { id: w.id, name: w.name } }, act === 'world' ? 'camp' : 'alt-camp'));
    }
    if (act === 'emblem') return set({ ...J, camp: { ...J.camp, emblem: id } });
    if (act === 'colour') return set({ ...J, camp: { ...J.camp, colour: id } });
    if (act === 'wicon') return set({ ...J, fresh: { ...J.fresh, icon: id } });
    if (act === 'info') return set({ ...J, fresh: { ...J.fresh, info: !J.fresh.info } });
    if (act === 'wchar') { const on = J.fresh.chars.includes(id); return set({ ...J, fresh: { ...J.fresh, chars: on ? J.fresh.chars.filter(n => n !== id) : [...J.fresh.chars, id] } }); }
    if (act === 'write-camp') return run(() => describe('campaign'));
    if (act === 'write-world') return run(() => describe('world'));
    if (act === 'fresh-next') {
        const n = J.fresh.name.trim();
        if (!n) return set({ ...J, error: 'Give the world a name first.' });
        if (worlds.some(w => sameName(w.name, n))) return set({ ...J, error: 'You have a world of that name already. Go back and pick it, or name this one differently.' });
        return set(goTo({ ...J, world: null, used: null }, 'camp'));
    }
    if (act === 'camp-next') {
        const n = J.camp.name.trim();
        if (!n) return set({ ...J, error: 'Give the campaign a name first.' });
        if (campaignNames().some(x => sameName(x, n))) return set({ ...J, error: WHY.taken });
        // A world that has lorebooks of its own offers them first (D242); a new world has none yet.
        const w = J.world ? worlds.find(x => x.id === J.world.id) : null;
        const offered = w && Array.isArray(w.books) ? w.books : [];
        return set(goTo({ ...J, used: null, camp: { ...J.camp, picks: (J.camp.picks || []).filter(n => offered.includes(n)) } }, offered.length ? 'world-books' : 'books'));
    }
    if (act === 'wbook') { const on = J.camp.picks.includes(id); return set({ ...J, camp: { ...J.camp, picks: on ? J.camp.picks.filter(n => n !== id) : [...J.camp.picks, id] } }); }
    if (act === 'wbooks-all') { const w = J.world ? worlds.find(x => x.id === J.world.id) : null; const offered = w && Array.isArray(w.books) ? w.books : []; return set({ ...J, camp: { ...J.camp, picks: J.camp.picks.length === offered.length ? [] : [...offered] } }); }
    if (act === 'wbooks-next') return set(goTo(J, 'books'));
    if (act === 'books:yes' || act === 'books:no') {
        J = { ...J, camp: { ...J.camp, books: act === 'books:yes' ? 'yes' : 'no' } };
        const world = J.world ? { id: J.world.id } : { fresh: { name: J.fresh.name, description: J.fresh.desc, icon: J.fresh.icon, cast: J.fresh.chars } };
        return run(() => finish({ world, campaign: campaignPlan() }, 'done'));
    }
    if (act === 'use-held') {
        // The campaign that is on, put in the world picked (or the new one), with this chat (D244).
        if (!J.held) return;
        const world = J.world ? { id: J.world.id } : { fresh: { name: J.fresh.name, description: J.fresh.desc, icon: J.fresh.icon, cast: J.fresh.chars } };
        J = { ...J, used: { id: J.held.id, name: J.held.name }, camp: { ...J.camp, books: '' } };
        return run(() => finish({ world, campaign: { id: J.held.id } }, 'done'));
    }
    if (act === 'use-camp') {
        const w = worlds.find(x => J.world && x.id === J.world.id);
        const c = w ? w.campaigns.find(x => x.id === id) : null;
        if (!c) return;
        J = { ...J, used: { id: c.id, name: c.name }, camp: { ...J.camp, books: '' } };
        return run(() => finish({ world: { id: J.world.id }, campaign: { id: c.id } }, 'done'));
    }
    if (act === 'alt-camp') {
        const w = worlds.find(x => J.world && x.id === J.world.id);
        const c = w ? w.campaigns.find(x => x.id === id) : null;
        if (!c) return;
        return set(goTo({ ...J, alt: { ...J.alt, camp: { id: c.id, name: c.name } } }, 'alt-name'));
    }
    if (act === 'alt-go') {
        const n = J.alt.name.trim();
        if (!n) return set({ ...J, error: 'Give this storyline a name first.' });
        return run(() => finish({ world: { id: J.world.id }, campaign: { id: J.alt.camp.id }, story: n }, 'alt-og'));
    }
    if (act === 'great') {
        const then = onDone;
        closeJoin();
        if (typeof then === 'function') then();
    }
}

function onInput(ev) {
    const t = ev.target;
    if (!J || !t || !t.dataset || !t.dataset.joinInput) return;
    const v = t.value;
    switch (t.dataset.joinInput) {
    case 'camp-name': J = { ...J, camp: { ...J.camp, name: v } }; break;
    case 'camp-desc': J = { ...J, camp: { ...J.camp, desc: v } }; break;
    case 'world-name': J = { ...J, fresh: { ...J.fresh, name: v } }; break;
    case 'world-desc': J = { ...J, fresh: { ...J.fresh, desc: v } }; break;
    case 'alt-name': J = { ...J, alt: { ...J.alt, name: v } }; break;
    default: break;
    }
}

function onKey(ev) {
    if (!J || !takesEscape('atlas-join', ev)) return;
    ev.preventDefault();
    if (J.busy) return;
    set(goBack(J));
}

/**
 * The walk-through opened (D239). `then` is called when the person
 * presses Great! at the end: the Atlas opens on the chat's world.
 */
export async function openJoin({ then = null, notNow = null } = {}) {
    try { await ensureCss('atlas-join'); } catch (e) { /* the sheet failed to load: the window still opens */ }
    try { books = await activeBookNames(); } catch (e) { books = []; }
    onDone = then;
    onNotNow = notNow;
    let held = null;
    try { held = campaignAwaitingWorld(); } catch (e) { held = null; }
    J = joinState({ held });
    let root = el();
    if (!root) {
        root = document.createElement('div');
        root.id = ROOT;
        root.addEventListener('click', onClick);
        root.addEventListener('input', onInput);
        document.body.appendChild(root);
        document.addEventListener('keydown', onKey, true);
    }
    pushWindow('atlas-join');
    draw();
}

export function closeJoin() {
    J = null;
    onDone = null;
    onNotNow = null;
    popWindow('atlas-join');
    const root = el();
    if (root) root.innerHTML = '';
}

export function isJoinOpen() {
    return !!J;
}
