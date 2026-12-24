/**
 * The Atlas's views (docs/long-shot-plan.md D142, D146, D147, D151): pure
 * HTML from the model. The window's shell (the sidebar, the stage the map
 * mounts in, the tools), the sidebar's head, tabs and Places tab (the
 * tray of what is not on the map yet, the search, the kinds with their
 * counts, the list, what was deleted), a marker, a region's name, the
 * card a marker opens (as it reads, being edited, being merged). No DOM,
 * no SillyTavern: tools/atlas-browser-test.mjs renders them in a headless
 * browser; src/systems/ui/atlas.js puts them on the page and acts on them.
 */
import { escapeHtml } from '../../utils/html.js';
import { kindOf, kindCounts, filterMarkers, ATLAS_KINDS, ATLAS_SCALES, ATLAS_GROUNDS } from '../../utils/atlas.js';
import { safeImageUrl } from '../../utils/worldBoard.js';
import { draftRows, draftChain, FILL_COUNTS } from '../../utils/atlasSetup.js';
import { GAPS, MAX_NOTE, MAX_WRAP, MAX_PLOT, OPENERS, MAX_OPENERS, OPENER_LENGTHS, openerLength, openersCount, countWord, startStepWords, elapsedWords } from '../../utils/hub.js';
import { WORLD_SHAPES, WORLD_SIZES, WORLD_REGIONS } from '../../utils/worldGen.js';

export const ATLAS_ID = 'dooms-atlas';

/** The sidebar's tabs, in order. */
export const ATLAS_TABS = Object.freeze([
    { id: 'home', label: 'Home', icon: 'fa-gauge' },    // what the Atlas opens on (D240)
    { id: 'places', label: 'Places', icon: 'fa-location-dot' },
    { id: 'people', label: 'People', icon: 'fa-users' },
    { id: 'news', label: 'News', icon: 'fa-newspaper' },
    { id: 'rumours', label: 'Rumours', icon: 'fa-comments' },
    { id: 'hooks', label: 'Hooks', icon: 'fa-signs-post' },
    { id: 'scenes', label: 'Chapters', icon: 'fa-clapperboard' },    // shown for a world that is played as scenes (D193)
]);

const e = escapeHtml;
const attr = (v) => escapeHtml(String(v ?? ''));
const MAX_FACES = 3;

/** Two letters for a name, for a face without a portrait. */
export function initialsOf(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** The compass in the map's corner: a drawing, no more. */
const COMPASS = '<svg class="dooms-atlas-compass" viewBox="-50 -50 100 100" aria-hidden="true"><circle r="34" fill="none" stroke="currentColor" stroke-width="1"/><circle r="29" fill="none" stroke="currentColor" stroke-width="0.5" stroke-dasharray="1 3"/><path d="M0 -46 L7 -7 L46 0 L7 7 L0 46 L-7 7 L-46 0 L-7 -7 Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M0 -46 L7 -7 L0 0 Z M46 0 L7 7 L0 0 Z M0 46 L-7 7 L0 0 Z M-46 0 L-7 -7 L0 0 Z" fill="currentColor"/><path d="M22 -22 L5 -5 M22 22 L5 5 M-22 22 L-5 5 M-22 -22 L-5 -5" stroke="currentColor" stroke-width="1"/><text y="-36" text-anchor="middle" font-size="0" fill="currentColor">N</text></svg>';

/** The window's shell: the sidebar, the stage with the map's frame, the tools, the word across the top while something waits for a click, the scale. The controller fills the sidebar. */
export function atlasShellHtml() {
    const tool = (act, icon, title, extra = '') => `<button type="button" class="dooms-atlas-tool${extra}" data-act="${act}" title="${attr(title)}" aria-label="${attr(title)}"><i class="fa-solid ${icon}" aria-hidden="true"></i></button>`;
    return `<div id="${ATLAS_ID}" class="dooms-atlas" role="dialog" aria-modal="true" aria-label="The Atlas" style="display: none;">
        <aside class="dooms-atlas-side" aria-label="The world"></aside>
        <div class="dooms-atlas-stage">
            <div class="dooms-atlas-map" aria-label="The map"></div>
            <div class="dooms-atlas-paper" aria-hidden="true"></div>
            ${COMPASS}
            <div class="dooms-atlas-empty" hidden></div>
            <div class="dooms-atlas-start" hidden></div>
            <div class="dooms-atlas-setup" role="dialog" aria-label="Set up this world" hidden></div>
            <nav class="dooms-atlas-trail" aria-label="Where this map is" hidden></nav>
            <p class="dooms-atlas-hint" role="status" hidden></p>
            <div class="dooms-atlas-tools">
                ${tool('fold', 'fa-bars', 'Hide or show the sidebar')}
                ${tool('add', 'fa-map-pin', 'Add a marker: click this, then the map', ' is-edit')}
                ${tool('roads', 'fa-road', 'Roads: while this is on, click two places to join them with a road, or two joined places to take their road away', ' is-edit')}
                ${tool('move', 'fa-up-down-left-right', 'Move markers: while this is on, drag a marker to where it belongs', ' is-edit')}
                ${tool('base', 'fa-image', 'Switch between this world\'s picture and the drawn map', ' is-base')}
                ${tool('party', 'fa-location-crosshairs', 'Find the party')}
                ${tool('fit', 'fa-expand', 'The whole map')}
                ${tool('close', 'fa-xmark', 'Close (Esc)', ' is-close')}
            </div>
            <div class="dooms-atlas-scale" aria-hidden="true"><span class="dooms-atlas-scale-bar"></span><span class="dooms-atlas-scale-text"></span></div>
        </div>
    </div>`;
}

/**
 * The trail across the top of a map inside a place (D156): the world,
 * then each place down to the one whose map this is; every step but the
 * last goes back out to that map.
 * @param {object} o
 * @param {string} o.world   the world's name
 * @param {Array<{id:string,label:string}>} o.trail  from the top map down to this layer
 */
export function atlasTrailHtml({ world = 'The world', trail = [] } = {}) {
    if (!trail.length) return '';
    const steps = [{ id: '', label: world || 'The world' }, ...trail];
    const up = steps[steps.length - 2];
    return `<button type="button" class="dooms-atlas-trail-up" data-act="layer" data-id="${attr(up.id)}" title="Back out to ${attr(up.label)}" aria-label="Back out to ${attr(up.label)}"><i class="fa-solid fa-arrow-turn-up" aria-hidden="true"></i></button>`
        + steps.map((st, i) => (i === steps.length - 1
            ? `<span class="dooms-atlas-trail-here" aria-current="page">${e(st.label)}</span>`
            : `<button type="button" class="dooms-atlas-trail-step" data-act="layer" data-id="${attr(st.id)}" title="The map of ${attr(st.label)}">${e(st.label)}</button><i class="fa-solid fa-chevron-right dooms-atlas-trail-sep" aria-hidden="true"></i>`)).join('');
}

/**
 * The panel in the middle of a map with nothing on it (D151): how the map
 * is made. The drawn map is not generated up front: the land draws itself
 * around the places as they are put down.
 * @param {object} o
 * @param {number} o.waiting   the places in the tray
 * @param {boolean} o.picture  the world's own picture is showing
 */
export function atlasStartHtml({ waiting = 0, loose = 0, picture = false, layerLabel = '' } = {}) {
    const lead = picture
        ? 'This world\'s picture is the map. Put the places on it.'
        : layerLabel
            ? `This is the map inside ${e(layerLabel)}. It draws itself around the places you put here.`
            : 'The map draws itself around your places: land appears wherever you put one, and the paths join them.';
    const how = waiting
        ? `<p>${waiting === 1 ? 'One place is' : `${waiting} places are`} waiting in the list on the left.</p>
           <div class="dooms-atlas-start-actions">
               <button type="button" class="dooms-atlas-btn is-primary" data-act="place-all"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> <span>Place ${waiting === 1 ? 'it' : `all ${waiting}`} for me</span></button>
               <button type="button" class="dooms-atlas-btn" data-act="start-dismiss"><i class="fa-solid fa-hand-pointer" aria-hidden="true"></i> <span>I'll place them myself</span></button>
           </div>
           <p class="dooms-atlas-start-note">Placed for you, they land at free spots and you drag them to where they belong (the arrows button, top right). Placing them yourself: drag a place from the list onto the map.</p>`
        : `<p>${layerLabel ? (loose ? `Nothing is inside ${e(layerLabel)} yet. Drag a place from the list on the left onto this map to put it in here, or add one by hand.` : `Nothing is inside ${e(layerLabel)} yet.`) : 'This world has no places yet. They appear in the list on the left as the story names them.'}</p>
           <div class="dooms-atlas-start-actions">
               <button type="button" class="dooms-atlas-btn is-primary" data-act="add"><i class="fa-solid fa-map-pin" aria-hidden="true"></i> <span>Add a place by hand</span></button>
               <button type="button" class="dooms-atlas-btn" data-act="start-dismiss">Not now</button>
           </div>`;
    const setup = layerLabel ? '' : `<div class="dooms-atlas-start-setup"><button type="button" class="dooms-atlas-btn is-primary" data-act="worldgen"><i class="fa-solid fa-earth-europe" aria-hidden="true"></i> <span>Generate a world</span></button><p class="dooms-atlas-start-note">The land first: sea and coasts, mountains, rivers and lakes, forests, deserts, snow and marsh, made here in a moment. Then you put your regions and places on it.</p><button type="button" class="dooms-atlas-btn is-primary" data-act="setup"><i class="fa-solid fa-compass-drafting" aria-hidden="true"></i> <span>Set up this world</span></button><p class="dooms-atlas-start-note">The AI drafts the places from your notes, the lore and the chat: what is inside what, placed for you. You check it first.</p><p class="dooms-atlas-start-or">or do it by hand:</p></div>`;
    return `<div class="dooms-atlas-start-card"><h3>${layerLabel ? `Inside ${e(layerLabel)}` : 'Start your map'}</h3><p>${lead}</p>${setup}${how}</div>`;
}

/**
 * Setting up a world's map (D143, D159), a panel over the map in three
 * steps: the player's notes and how much of the chat to read; the reading
 * and the drafting, with how far it is; the draft as a tree to correct,
 * and Apply.
 * @param {object} o
 * @param {'notes'|'busy'|'review'} o.step
 * @param {string} o.notes
 * @param {'recent'|'full'} o.reach
 * @param {{ messages: number, parts: number, skipped: number }} o.cost  what the whole chat would take to read
 * @param {{ done: number, total: number, word: string }} o.progress
 * @param {object|null} o.draft   parseSetup's draft
 * @param {string} o.error
 * @param {number} o.onMap        the markers and tray places the map has now (Apply replaces the map)
 * @param {string} o.note         a word above the review (parts that could not be read, messages left out)
 */
export function atlasSetupHtml({ step = 'notes', notes = '', reach = 'recent', cost = { messages: 0, parts: 0, skipped: 0 }, progress = { done: 0, total: 1, word: '' }, draft = null, error = '', onMap = 0, note = '' } = {}) {
    const err = error ? `<p class="dooms-atlas-setup-error" role="alert">${e(error)}</p>` : '';
    if (step === 'busy') {
        const pct = Math.max(4, Math.min(100, Math.round(100 * (progress.done + 0.5) / Math.max(1, progress.total))));
        return `<div class="dooms-atlas-setup-card is-busy">
            <h3>Setting up the world</h3>
            <p>${e(progress.word || 'Working…')}</p>
            <div class="dooms-atlas-setup-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width: ${pct}%"></span></div>
            <p class="dooms-atlas-start-note">Nothing on your map changes until you press Apply at the end.</p>
            <div class="dooms-atlas-setup-actions"><button type="button" class="dooms-atlas-btn" data-act="setup-stop">Stop</button></div>
        </div>`;
    }
    if (step === 'review' && draft) {
        const rows = draftRows(draft);
        const kinds = (cur) => ATLAS_KINDS.map(k => `<option value="${k.id}"${k.id === cur ? ' selected' : ''}>${e(k.label)}</option>`).join('');
        const insides = (p) => [`<option value=""${p.inside ? '' : ' selected'}>The top map</option>`, ...draft.places.filter(o => o.key !== p.key && !draftChain(draft, o.key).includes(p.key)).map(o => `<option value="${attr(o.key)}"${o.key === p.inside ? ' selected' : ''}>${e(o.name)}</option>`)].join('');
        const row = (p) => `<li class="dooms-atlas-setup-row${p.guess ? ' is-guess' : ''}" data-key="${attr(p.key)}" style="--depth: ${Math.min(5, p.depth)}">
                <span class="dooms-atlas-setup-name">
                    <input type="text" class="dooms-atlas-input" data-field="name" maxlength="80" value="${attr(p.name)}" aria-label="Name" />
                    ${p.guess ? '<span class="dooms-atlas-setup-guess" title="Nothing in your notes, the lore or the chat says this: the AI added it">guessed</span>' : ''}
                    ${p.was.length ? `<span class="dooms-atlas-setup-was" title="${attr(`Takes over: ${p.was.map(k => k.label).join(', ')}`)}">${p.was.length} merged in</span>` : ''}
                </span>
                <select class="dooms-atlas-input" data-field="kind" aria-label="Kind">${kinds(p.kind)}</select>
                <select class="dooms-atlas-input" data-field="inside" aria-label="Inside" title="Whose map this place is on">${insides(p)}</select>
                <button type="button" class="dooms-atlas-icon-btn" data-act="setup-remove" data-key="${attr(p.key)}" title="Leave ${attr(p.name)} out" aria-label="Leave ${attr(p.name)} out"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
            </li>`;
        const guesses = draft.places.filter(p => p.guess).length;
        return `<div class="dooms-atlas-setup-card is-review">
            <h3>Check the draft</h3>
            <p>${draft.places.length} ${draft.places.length === 1 ? 'place' : 'places'}${guesses ? `, ${guesses} of them guessed (marked)` : ''}. Fix a name, change what a place is inside of, or leave one out. Notes and positions can be changed on the map afterwards.</p>
            ${note ? `<p class="dooms-atlas-start-note">${e(note)}</p>` : ''}
            ${err}
            <div class="dooms-atlas-setup-head"><span>Place</span><span>Kind</span><span>Inside</span><span></span></div>
            <ul class="dooms-atlas-setup-list">${rows.map(row).join('')}</ul>
            ${draft.drop.length ? `<p class="dooms-atlas-start-note">Not places, to be deleted: ${e(draft.drop.map(k => k.label).join(', '))}.</p>` : ''}
            <p class="dooms-atlas-setup-warn"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Apply replaces the map this chat has now${onMap ? ` (${onMap} ${onMap === 1 ? 'place' : 'places'})` : ''}: every marker, where it was put, and what was merged or deleted. One Undo is kept until you close the Atlas.</p>
            <div class="dooms-atlas-setup-actions">
                <button type="button" class="dooms-atlas-btn is-primary" data-act="setup-apply"${draft.places.length ? '' : ' disabled'}><i class="fa-solid fa-check" aria-hidden="true"></i> <span>Apply: replace the map</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="setup-back"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> <span>Back to my notes</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="setup-close">Cancel</button>
            </div>
        </div>`;
    }
    const requests = cost.parts + 1;
    return `<div class="dooms-atlas-setup-card">
        <h3>Set up this world</h3>
        <p>First, what matters to you. The AI drafts the world's places around this, then you check the draft before anything changes.</p>
        <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">Your notes (optional, and they outrank the lore and the chat)</span>
            <textarea class="dooms-atlas-input dooms-atlas-setup-notes" maxlength="3000" rows="7" placeholder="The places that matter, and what is inside what: &quot;Hask is a landlocked city. The house on the lane and the temple are in Hask. The black stair is a dungeon under the temple with many levels.&quot;&#10;Who is where. What must be true. What to leave out.">${e(notes)}</textarea></label>
        <fieldset class="dooms-atlas-setup-reach">
            <legend class="dooms-atlas-card-label">How much of the chat to read</legend>
            <label><input type="radio" name="dooms-atlas-reach" value="recent"${reach === 'full' ? '' : ' checked'} /> <span><strong>The recent chapters</strong> · one request. Good for a new chat, or when the lore and your notes carry the world.</span></label>
            <label><input type="radio" name="dooms-atlas-reach" value="full"${reach === 'full' ? ' checked' : ''} /> <span><strong>The whole chat</strong> · ${cost.messages} ${cost.messages === 1 ? 'message' : 'messages'}, ${requests} ${requests === 1 ? 'request' : 'requests'}. Finds every place the story has named; slower, and it costs that many requests.${cost.skipped ? ` The chat is longer than can be read: the oldest ${cost.skipped} messages are left out.` : ''}</span></label>
        </fieldset>
        ${err}
        <div class="dooms-atlas-setup-actions">
            <button type="button" class="dooms-atlas-btn is-primary" data-act="setup-draft"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> <span>Draft the world</span></button>
            <button type="button" class="dooms-atlas-btn" data-act="setup-close">Cancel</button>
        </div>
    </div>`;
}

/**
 * Starting a scene from the map (D174), a panel over it in two steps:
 * who is there, when, and what brings the party; then three ways the
 * scene could open, to pick one of or to write over.
 * @param {object} o
 * @param {'form'|'busy'|'pick'|'opening'} o.step
 * @param {{ id: string, label: string }} o.place
 * @param {number} o.sceneNo
 * @param {Array<{ name: string, here: boolean }>} o.people   the people the world knows; `here` when last seen at the place
 * @param {string[]} o.cast          the names ticked
 * @param {{ id: string, words: string }} o.gap
 * @param {string} o.journey         what the map says of the way there ('' when the party is there or it cannot tell)
 * @param {object|null} o.pending    pendingStart(): the openers and when the scene opens
 * @param {Array<{ id: string, label: string, where?: string }>|null} o.places
 *   the places to choose from when the scene is not started from a place's own card (D193): a person, a rumour, a
 *   line of news, a hook, a scene to go on from, or nothing at all; null when the place is given and not to be changed
 * @param {string} o.whereNew        a place typed in that is not on any map yet
 * @param {{ kind: string, label?: string }|null} o.from   what the scene is started from, said under the title
 */
export function atlasStartSceneHtml({ step = 'form', place = { id: '', label: '' }, sceneNo = 0, people = [], cast = [], extra = '', gap = { id: 'now', words: '' }, journey = '', seedText = '', note = '', error = '', pending = null, card = '', places = null, whereNew = '', from = null, chosen = 0, voices = false, listening = -1, newCard = false, readLine = '', detailsOpen = false, count = OPENERS, length = 'narrator', busy = null, kept = false, warn = '' } = {}) {
    const known = !!(place && place.label);
    const where = known ? place.label : (pending && pending.place && pending.place.label) || 'here';
    const title = `${sceneNo ? `Chapter ${sceneNo}` : 'A chapter'}${known ? ` at ${e(where)}` : ''}`;
    const err = error ? `<p class="dooms-atlas-setup-error" role="alert">${e(error)}</p>` : '';
    // While the sheet waits (D220): the step it is at, in words, and how long it has waited; the bar moves and measures
    // nothing (it stood at a fixed 60%, which read as stuck). Stop goes back with what was typed.
    if (step === 'busy' || step === 'opening') {
        const at = busy && typeof busy === 'object' ? busy : {};
        const since = Number(at.since) || 0;
        const words = startStepWords({ step: step === 'opening' ? 'opening' : (at.step || 'openers'), words: at.words || '', count: at.count || count });
        return `<div class="dooms-atlas-setup-card is-busy is-scene"><h3>${title}</h3>
            <p class="dooms-atlas-busy-step" role="status" aria-live="polite">${e(words)}</p>
            <div class="dooms-atlas-setup-bar is-waiting" role="progressbar" aria-label="${step === 'busy' ? 'Working on the openings' : 'Opening the chapter'}"><span></span></div>
            ${step === 'busy' ? `<p class="dooms-atlas-start-note dooms-atlas-busy-line"><span class="dooms-atlas-busy-time" data-since="${since}">${elapsedWords(since ? Date.now() - since : 0)}</span><span class="dooms-atlas-busy-hint"${since && Date.now() - since >= BUSY_HINT_MS ? '' : ' hidden'}> · A slow model can take a few minutes. Stop goes back with ${at.again ? 'the openings you had' : 'your words kept'}.</span></p>
            <div class="dooms-atlas-setup-actions"><button type="button" class="dooms-atlas-btn" data-act="scene-stop"><i class="fa-solid fa-stop" aria-hidden="true"></i> <span>Stop</span></button></div>` : ''}
        </div>`;
    }
    if (step === 'pick') {
        const p = pending && typeof pending === 'object' ? pending : { openers: [], when: null };
        const when = p.when ? [p.when.date, p.when.time].filter(Boolean).join(', ') : '';
        // The three openings are the swipes of the scene's first message (D207): one of them is shown first, which is all
        // there is to choose, so there is one Start and a mark on the one to show. Each can be heard where Voices is on.
        const list = Array.isArray(p.openers) ? p.openers : [];
        const first = Math.min(Math.max(0, chosen | 0), Math.max(0, list.length - 1));
        // The one marked is the first swipe; the others follow it in their order, so they are numbered from 2 as they will be in the chat.
        let nth = 1;
        const openers = list.map((o, i) => `<li class="dooms-atlas-opener${i === first ? ' is-chosen' : ''}" data-choice="${i}">
                <label class="dooms-atlas-opener-head"><input type="radio" name="dooms-atlas-opener" class="dooms-atlas-opener-pick" value="${i}"${i === first ? ' checked' : ''} />
                    <h4>${e(o.title || `Opening ${i + 1}`)}</h4>
                    <span class="dooms-atlas-opener-tag">${i === first ? 'shown first' : `swipe ${++nth}`}</span></label>
                <p>${e(o.text)}</p>
                ${voices ? `<button type="button" class="dooms-atlas-btn dooms-atlas-listen${listening === i ? ' is-on' : ''}" data-act="scene-listen" data-choice="${i}" aria-pressed="${listening === i ? 'true' : 'false'}" title="Read this opening aloud with Voices"><i class="fa-solid ${listening === i ? 'fa-stop' : 'fa-volume-high'}" aria-hidden="true"></i> <span>${listening === i ? 'Stop' : 'Listen'}</span></button>` : ''}
            </li>`).join('');
        return `<div class="dooms-atlas-setup-card is-review is-scene">
            <h3>How does ${sceneNo ? `chapter ${sceneNo}` : 'the chapter'} open?</h3>
            <p>${e(where)}${when ? ` · ${e(when)}` : ''}. ${list.length > 1 ? `All ${countWord(list.length)} are swipes of the chapter's first message. Mark the one to show first.` : ''}</p>
            ${newCard ? `<p class="dooms-atlas-start-note dooms-atlas-card-line"><i class="fa-solid fa-id-card" aria-hidden="true"></i> Starting makes a new narrator card for this chapter${list.length ? `, with ${list.length === 1 ? 'this opening as its greeting' : 'these openings as its greetings'}` : ''}. It is blank otherwise: no other card's text is sent in this chapter.</p>` : ''}
            ${tailLine(p.tail)}
            ${newsInLine(p.news)}
            ${loreLine(p.lore)}
            ${voiceLine(p.lore)}
            ${contLine(p.continuity)}
            ${err}
            <ul class="dooms-atlas-openers">${openers || '<li class="dooms-atlas-none">No opening was written. Write your own below, or ask again.</li>'}</ul>
            <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">Or write the opening yourself</span>
                <textarea class="dooms-atlas-input dooms-atlas-scene-own" maxlength="4000" placeholder="The first message of the chapter, in the narrator's voice."></textarea></label>
            ${openersRow({ count: p.count || list.length || count, length: p.length || length, again: true })}
            ${openersWarnLine(warn)}
            <div class="dooms-atlas-setup-actions">
                ${list.length ? `<button type="button" class="dooms-atlas-btn is-primary" data-act="scene-pick"><i class="fa-solid fa-play" aria-hidden="true"></i> <span>Start with this one</span></button>` : ''}
                <button type="button" class="dooms-atlas-btn" data-act="scene-own"><i class="fa-solid fa-pen" aria-hidden="true"></i> <span>Open with mine</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="scene-again"><i class="fa-solid fa-rotate" aria-hidden="true"></i> <span>Ask again</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="scene-back">Back</button>
            </div>
            <p class="dooms-atlas-start-note">The chapter opens in a chat of its own${list.length > 1 ? ', with the other openings as swipes' : ''}.</p>
        </div>`;
    }
    const ticked = new Set(cast);
    const who = people.length
        ? `<div class="dooms-atlas-cast">${people.map(p => `<label class="dooms-atlas-cast-one${p.here ? ' is-here' : ''}${p.last ? ' is-last' : ''}"><input type="checkbox" name="dooms-atlas-cast" value="${attr(p.name)}"${ticked.has(p.name) ? ' checked' : ''} /> <span>${e(p.name)}</span>${p.last ? '<span class="dooms-atlas-cast-here dooms-atlas-cast-last" title="The tracker had them present when the chapter before stopped">last chapter</span>' : ''}${p.here ? '<span class="dooms-atlas-cast-here" title="Last seen here">here</span>' : ''}</label>`).join('')}</div>${people.some(p => p.last) ? '<p class="dooms-atlas-start-note dooms-atlas-cast-note">Ticked to begin with: whoever the tracker had present when the last chapter stopped, and whoever was last seen here.</p>' : ''}`
        : '<p class="dooms-atlas-none">The world knows no one yet. Name who is there below.</p>';
    const gaps = [...GAPS.filter(g => g.id !== 'when'), { id: 'when', label: 'In my words' }].map(g => `<label><input type="radio" name="dooms-atlas-gap" value="${g.id}"${g.id === gap.id ? ' checked' : ''} /> <span>${e(g.label)}</span></label>`).join('');
    const choose = Array.isArray(places);
    const listed = choose && place && place.id && places.some(x => x.id === place.id);
    const fresh = choose && !listed && !!(whereNew || (place && !place.id && place.label));
    const whereField = choose ? `<fieldset class="dooms-atlas-scene-field"><legend class="dooms-atlas-card-label">Where</legend>
            <select class="dooms-atlas-input dooms-atlas-scene-where" aria-label="Where the chapter opens">
                <option value=""${!listed && !fresh ? ' selected' : ''}>Where the story left off</option>
                ${places.map(x => `<option value="${attr(x.id)}"${listed && x.id === place.id ? ' selected' : ''}>${e(x.label)}${x.where ? ` (${e(x.where)})` : ''}</option>`).join('')}
                <option value="__new__"${fresh ? ' selected' : ''}>Somewhere new…</option>
            </select>
            <input type="text" class="dooms-atlas-input dooms-atlas-scene-where-new" maxlength="80" value="${attr(fresh ? (whereNew || place.label || '') : '')}" placeholder="Its name" aria-label="A place that is on no map yet"${fresh ? '' : ' hidden'} />
        </fieldset>` : '';
    // What the player says happens next comes first (D218): it is the main word on the scene, and outranks the details
    // folded under it. What brought the party there, where the sheet was opened from a rumour, the news or a way on the
    // map, is said under it and sent as before.
    const typed = String(note || '');
    // Laid out as the walk-through's Start a chapter (D245): what happens next leads (D218), then where, when and who in
    // plain sight, since they are what the player came to choose; only the openings' number and length are folded away.
    const start = `Start ${sceneNo ? `chapter ${sceneNo}` : 'a chapter'}`;
    return `<div class="dooms-atlas-setup-card is-scene is-start-form">
        <h3>${start}${known ? ` at ${e(where)}` : ''}</h3>
        <p>A fresh chat: you choose what happens, where, who and when. The openings are written from this.</p>
        ${sceneFromLine(from)}
        ${seedText ? `<p class="dooms-atlas-start-note dooms-atlas-scene-seedline"><i class="fa-solid fa-quote-left" aria-hidden="true"></i> ${e(seedText)}</p>` : ''}
        <label class="dooms-atlas-field dooms-atlas-scene-next"><span class="dooms-atlas-card-label">What happens next</span>
            <textarea class="dooms-atlas-input dooms-atlas-scene-note" maxlength="${MAX_NOTE}" rows="6" placeholder="Say it as you would tell a friend: where the party goes, who is there, how much time has passed, what you want out of the chapter.">${e(typed)}</textarea>
            <span class="dooms-atlas-scene-count" aria-live="off">${typed.length.toLocaleString('en-US')} / ${MAX_NOTE.toLocaleString('en-US')}</span></label>
        ${kept && typed ? '<p class="dooms-atlas-start-note dooms-atlas-scene-kept"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> Your words from before, kept until a chapter is started with them.</p>' : ''}
        <p class="dooms-atlas-start-note dooms-atlas-scene-read"${readLine ? '' : ' hidden'}><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> From your words: <span>${e(readLine)}</span></p>
        <div class="dooms-atlas-scene-fields">
            <div class="dooms-atlas-scene-grid">
                ${whereField}
                <fieldset class="dooms-atlas-scene-field"><legend class="dooms-atlas-card-label">When, counted from the last chapter</legend>
                    <div class="dooms-atlas-gaps">${gaps}</div>
                    <input type="text" class="dooms-atlas-input dooms-atlas-scene-when" maxlength="80" value="${attr(gap.id === 'when' ? gap.words : '')}" placeholder="In my words: three days later, at the turn of the season…" aria-label="When, in your words" />
                    ${journey ? `<p class="dooms-atlas-start-note"><i class="fa-solid fa-route" aria-hidden="true"></i> The map puts the way here at ${e(journey)}.</p>` : ''}
                </fieldset>
            </div>
            <fieldset class="dooms-atlas-scene-field"><legend class="dooms-atlas-card-label">Who is there</legend>
                ${who}
                <input type="text" class="dooms-atlas-input dooms-atlas-scene-who" maxlength="200" value="${attr(extra)}" placeholder="Someone else, separated by commas" aria-label="Someone else who is there" />
            </fieldset>
            <p class="dooms-atlas-start-note">These are for what your words leave unsaid. Where your words say otherwise, your words are followed.</p>
        </div>
        <details class="dooms-atlas-scene-details"${detailsOpen ? ' open' : ''}>
            <summary><span class="dooms-atlas-card-label">Details</span> <span class="dooms-atlas-scene-osum">How many openings to choose from, and how long each is</span></summary>
            ${openersRow({ count, length })}
            <p class="dooms-atlas-start-note dooms-atlas-scene-howmany">${e(openersNote(count))}</p>
            <p class="dooms-atlas-start-note">${newCard ? 'This chapter gets a narrator card of its own, with its openings as the card\'s greetings.' : `This chapter opens${card ? ` with ${e(card)}` : ' on the story\'s narrator card'}.`} It is told what happened before and who is in it.</p>
        </details>
        ${err}
        ${openersWarnLine(warn)}
        <div class="dooms-atlas-setup-actions">
            <button type="button" class="dooms-atlas-btn is-primary" data-act="scene-write" title="${attr(openersLabel(count))}, then you pick the one the chapter opens with"><i class="fa-solid fa-feather" aria-hidden="true"></i> <span>${e(start)}</span></button>
            <button type="button" class="dooms-atlas-btn" data-act="setup-close">Not now</button>
        </div>
    </div>`;
}

/** How long the sheet waits before it says a slow model can take minutes (D220). */
export const BUSY_HINT_MS = 45000;

/**
 * How many openings are written (D221) and how long each is (D224), on a
 * row of their own above the buttons: one to six, and a size or as the
 * narrator writes. The last choice of each is kept. On the openings'
 * sheet (`again`) they are what Ask again asks for.
 */
function openersRow({ count = OPENERS, length = 'narrator', again = false } = {}) {
    const n = openersCount(count);
    const len = openerLength(length);
    return `<div class="dooms-atlas-openers-row">${again ? '<span class="dooms-atlas-card-label dooms-atlas-openers-for">Ask again for</span>' : ''}
            <label class="dooms-atlas-openers-pick"><span class="dooms-atlas-card-label">Openings</span>
                <select class="dooms-atlas-input ${again ? 'dooms-atlas-again-count' : 'dooms-atlas-scene-openers'}" aria-label="${again ? 'How many openings to ask for again' : 'How many openings to write'}">${Array.from({ length: MAX_OPENERS }, (_, i) => `<option value="${i + 1}"${i + 1 === n ? ' selected' : ''}>${i + 1}</option>`).join('')}</select></label>
            <label class="dooms-atlas-openers-pick"><span class="dooms-atlas-card-label">Length</span>
                <select class="dooms-atlas-input ${again ? 'dooms-atlas-again-length' : 'dooms-atlas-scene-length'}" aria-label="${again ? 'How long each opening is when asked again' : 'How long each opening is'}">${OPENER_LENGTHS.map(x => `<option value="${x.id}"${x.id === len ? ' selected' : ''}${x.words ? ` title="${attr(x.words)}"` : ''}>${e(x.label)}</option>`).join('')}</select></label>
        </div>`;
}

/** Said under the choosers when the openings chosen will not fit in the answer the connection gives (D225); there and empty otherwise, to be filled as they are changed. */
const openersWarnLine = (warn) => `<p class="dooms-atlas-start-note dooms-atlas-openers-warn" role="status"${warn ? '' : ' hidden'}><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> <span>${e(warn || '')}</span></p>`;

/** The Write button's words for a number of openings. */
export const openersLabel = (count) => { const n = openersCount(count); return n === 1 ? 'Write the opening' : `Write ${countWord(n)} openings`; };
/** The line under it. */
export const openersNote = (count) => { const n = openersCount(count); return n === 1 ? 'One request writes how the chapter could open. Nothing is started until you take it.' : `One request writes ${countWord(n)} ways the chapter could open. Nothing is started until you pick one.`; };

/**
 * The Start sheet's details in a line, for when they are folded (D218):
 * where, who and when as they are set. "Where the story left off · Isabella, Rogue · days later".
 */
export function sceneSummaryText({ place = null, places = null, whereNew = '', cast = [], extra = '', gap = null } = {}) {
    const choose = Array.isArray(places);
    const where = whereNew || (place && place.label) || (choose ? 'Where the story left off' : 'here');
    const names = [...(Array.isArray(cast) ? cast : []), ...String(extra || '').split(',').map(x => x.trim()).filter(Boolean)];
    const who = names.length ? (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')) : 'no one else';
    const g = gap && typeof gap === 'object' ? gap : { id: 'now', words: '' };
    const when = g.id === 'when' ? (g.words || 'in your words') : ((GAPS.find(x => x.id === g.id) || { label: 'Right after' }).label || '').toLowerCase();
    return [where, who, when].filter(Boolean).join(' · ');
}

const sceneNoOf = (id) => String(id || '').replace(/^s/, '');
/** What a scene is started from (D193), said under the sheet's title: '' for a place's own card or nothing at all. */
function sceneFromLine(from) {
    const f = from && typeof from === 'object' ? from : null;
    if (!f) return '';
    const label = f.label ? e(f.label) : '';
    const text = f.kind === 'person' ? `With ${label || 'someone'}: the sheet opens where they were last seen.`
        : f.kind === 'rumour' ? 'From a rumour: it is what brings the party there.'
        : f.kind === 'news' ? 'From the news: it is what brings the party there.'
        : f.kind === 'hook' ? `From the hook${label ? ` “${label}”` : ''}: the chapter takes it as a quest.`
        : f.kind === 'scene' ? `Going on from ${label || 'an earlier chapter'}: the same place and the same people, to change as you like.`
        : '';
    return text ? `<p class="dooms-atlas-scene-from"><i class="fa-solid fa-arrow-right-to-bracket" aria-hidden="true"></i> ${text}</p>` : '';
}

/**
 * The Scenes tab (D193): the world's scenes, the one being played first,
 * then those set aside, then the ended ones, newest first; each with what
 * can be done with it. At the top, a scene started from nothing but the
 * sheet, or why one cannot be.
 * @param {object} o
 * @param {object[]} o.scenes  the world's scene records
 * @param {{ ok: boolean, number?: number }} o.plan  whether a scene can be started
 * @param {string} o.why       why not, in words ('' when one can)
 * @param {string} o.front     the id of the scene whose chat is in front ('' when none is)
 * @param {string} o.deleting  the id of the scene whose Delete was pressed and waits to be confirmed (D197)
 * @param {string} o.busy      the id of the scene being deleted now
 */
export function atlasSceneListHtml({ scenes = [], plan = { ok: false }, why = '', front = '', deleting = '', busy = '', removal = null, plot = '' } = {}) {
    const list = Array.isArray(scenes) ? scenes : [];
    const can = !!(plan && plan.ok);
    const top = can
        ? `<button type="button" class="dooms-atlas-btn is-primary" data-act="scene-new" title="A fresh chat: you choose where, who and when"><i class="fa-solid fa-play" aria-hidden="true"></i> <span>Start chapter ${e(plan.number || '')}</span></button><p class="dooms-atlas-start-note">Or start one from a place's card on the map, a face in People, a line of News or Rumours, or a hook.</p>`
        : `<p class="dooms-atlas-start-note">${e(why || 'A chapter cannot be started from here.')}</p>`;
    if (!list.length) return `<div class="dooms-atlas-scenes"><div class="dooms-atlas-scenes-top">${top}</div><p class="dooms-atlas-none">No chapter has been played in this world yet. A chapter is a fresh chat that knows what happened before; when it ends, the world remembers it.</p></div>`;
    const order = [...list.filter(s => s.status === 'open'), ...list.filter(s => s.status === 'aside').reverse(), ...list.filter(s => s.status === 'ended').reverse()];
    const btn = (act, id, icon, label, title = '', off = false, cls = '') => `<button type="button" class="dooms-atlas-btn${cls}" data-act="${act}" data-id="${attr(id)}"${title ? ` title="${attr(title)}"` : ''}${off ? ' disabled' : ''}><i class="fa-solid ${icon}" aria-hidden="true"></i> <span>${e(label)}</span></button>`;
    // Delete (D197, D206). A scene that never ended: the world remembers nothing of it, so its record and its chat go. One
    // the world remembers (ended, or ended once and reopened): what its End changed is taken back with it, as far as its log
    // says and it still stands. Scene 0 is the chat the scenes began from and is not deleted.
    const remembered = (s) => s.status === 'ended' || s.reopened;
    // A scene whose chat is gone has Remove (its record goes); one of those the world remembers and that has its log is deleted, so its changes go too.
    const deletable = (s) => s.id !== 's0' && (!s.gone || (remembered(s) && !!s.log));
    const del = (s) => btn('sc-delete', s.id, 'fa-trash', 'Delete', remembered(s) ? 'Delete this chapter and its chat, and take back what it changed in the world' : 'Delete this chapter and its chat. Nothing of it was remembered, so nothing else changes.', !!busy, ' is-danger');
    // What is asked before a scene is deleted. For one the world remembers, the plan says how much of what it changed
    // would be taken back and how much stays; until the plan is read, that it is being read.
    const ask = (s) => {
        const n = e(sceneNoOf(s.id));
        const here = !!front && s.id === front;
        // A scene with a card of its own (D209): the card goes with it, and so does anything else on that card.
        const r0 = removal && removal.id === s.id && removal.card ? removal.card : null;
        const others = r0 && r0.others ? ` ${r0.others} other ${r0.others === 1 ? 'chat' : 'chats'} on that card ${r0.others === 1 ? 'goes' : 'go'} with it.` : '';
        const chatLine = s.ownCard && !s.gone ? `Its narrator card and its chat are removed from SillyTavern${here ? ', and another chapter opens in its place' : ''}.${others || (r0 ? '' : ' Any other chat on that card goes with it.')}`
            : s.gone ? 'Its chat is gone already.' : `The chat is removed from SillyTavern${here ? ', and another chat opens in its place' : ''}.`;
        if (!remembered(s)) return `Delete chapter ${n} and its chat? ${chatLine} Nothing of this chapter was remembered, so the world stays as it is. This cannot be undone.`;
        const r = removal && removal.id === s.id ? removal : null;
        if (!r || r.loading) return `Reading what chapter ${n} changed in the world…`;
        if (!r.log) return `Delete chapter ${n} and its chat? ${chatLine} This chapter ended before a log of what it changed was kept, so the world keeps what happened in it: only its record and its chat go. This cannot be undone.`;
        if (!r.undone && !r.kept) return `Delete chapter ${n} and its chat? ${chatLine} Its End changed nothing in the world, so there is nothing to take back. This cannot be undone.`;
        const where = Array.isArray(r.areas) && r.areas.length ? ` (${r.areas.map(e).join(', ')})` : '';
        const back = r.undone ? `${r.undone} ${r.undone === 1 ? 'thing' : 'things'} it changed in the world${where} ${r.undone === 1 ? 'is' : 'are'} taken back` : `Nothing it changed in the world${where} can be taken back`;
        const stay = r.kept ? `${r.undone ? '; ' : ': '}${r.kept} ${r.kept === 1 ? 'stays as it is' : 'stay as they are'}, because a later chapter or you changed ${r.kept === 1 ? 'it' : 'them'} again` : '';
        return `Delete chapter ${n} and take back what it changed? ${chatLine} ${back}${stay}. This cannot be undone.`;
    };
    const waiting = (s) => remembered(s) && (!removal || removal.id !== s.id || removal.loading);
    const items = order.map(s => {
        const here = !!front && s.id === front;
        const tag = s.gone ? 'chat gone' : s.status === 'open' ? (here ? 'being played' : 'open') : s.status === 'aside' ? 'set aside' : 'ended';
        const when = [s.startDate ? `from ${s.startDate}` : '', s.endDate ? `to ${s.endDate}` : ''].filter(Boolean).join(' ');
        const meta = [s.place && s.place.label ? s.place.label : '', s.cast && s.cast.length ? s.cast.join(', ') : '', when].filter(Boolean).join(' · ');
        const against = Array.isArray(s.conflicts) ? s.conflicts.length : 0;
        const acts = [];
        if (s.gone && deletable(s)) acts.push(del(s));
        else if (s.gone) acts.push(btn('sc-remove', s.id, 'fa-trash', 'Remove', 'Its chat is gone; the record can go too'));
        else if (s.status === 'open') {
            if (!here) acts.push(btn('sc-resume', s.id, 'fa-arrow-right-to-bracket', 'Go to it', 'Opens its chat'));
            acts.push(btn('sc-end', s.id, 'fa-flag-checkered', 'End chapter', here ? 'Write the record of this chapter and remember it' : 'Opens its chat and ends it'));
            acts.push(btn('sc-aside', s.id, 'fa-pause', 'Set aside', 'Leave it for later: nothing is remembered until it is ended, and another chapter can be started'));
            if (deletable(s)) acts.push(del(s));
        } else if (s.status === 'aside') {
            acts.push(btn('sc-resume', s.id, 'fa-arrow-right-to-bracket', 'Resume', 'It is the open chapter again, and its chat opens'));
            acts.push(btn('sc-end', s.id, 'fa-flag-checkered', 'End chapter', 'Opens its chat and ends it'));
            if (deletable(s)) acts.push(del(s));
        } else {
            acts.push(btn('sc-open', s.id, 'fa-comments', 'Open the chat', here ? 'It is the chat in front' : 'Read it again', here));
            acts.push(btn('sc-continue', s.id, 'fa-forward', 'Go on from here', can ? 'A new chapter at the same place with the same people' : (why || 'A chapter cannot be started now'), !can));
            if (deletable(s)) acts.push(del(s));
        }
        return `<li class="dooms-atlas-scene is-${attr(s.status)}${s.gone ? ' is-gone' : ''}${here ? ' is-front' : ''}" data-id="${attr(s.id)}">
            <div class="dooms-atlas-scene-head"><span class="dooms-atlas-scene-no">Chapter ${e(sceneNoOf(s.id))}</span><span class="dooms-atlas-scene-title">${e(s.title || 'Untitled')}</span><span class="dooms-atlas-scene-tag">${e(tag)}</span>${s.reopened ? '<span class="dooms-atlas-scene-tag">reopened</span>' : ''}${against ? `<span class="dooms-atlas-scene-tag is-against" title="What its record found against what was established">${against} against canon</span>` : ''}</div>
            ${meta ? `<div class="dooms-atlas-scene-meta">${e(meta)}</div>` : ''}
            ${s.status === 'ended' ? `<p class="dooms-atlas-scene-recap">${s.recap ? e(s.recap) : '<span class="dooms-atlas-none">No record was kept.</span>'}</p>` : ''}
            ${deleting === s.id && deletable(s)
        ? `<div class="dooms-atlas-scene-confirm" role="alertdialog" aria-label="Delete chapter ${attr(sceneNoOf(s.id))}?">
                <p>${ask(s)}</p>
                <div class="dooms-atlas-scene-actions">${waiting(s) ? '' : btn('sc-delete-go', s.id, 'fa-trash', `Delete chapter ${sceneNoOf(s.id)}`, '', false, ' is-danger is-sure')}${btn('sc-delete-no', s.id, 'fa-xmark', 'Keep it')}</div>
            </div>`
        : busy === s.id ? '<p class="dooms-atlas-scene-confirm" role="status">Deleting…</p>'
        : `<div class="dooms-atlas-scene-actions">${acts.join('')}</div>`}
        </li>`;
    });
    // The overarching plot as the last End left it (D236): read here, edited on the End sheet.
    const arc = String(plot || '').trim()
        ? `<details class="dooms-atlas-scenes-plot"><summary class="dooms-atlas-card-label">Overarching plot</summary><p>${e(plot)}</p><p class="dooms-atlas-start-note">Written when a chapter ends, and edited on the End sheet. Every chapter is told it.</p></details>`
        : '';
    return `<div class="dooms-atlas-scenes"><div class="dooms-atlas-scenes-top">${top}</div>${arc}<ul class="dooms-atlas-scene-list">${items.join('')}</ul></div>`;
}

/**
 * A tab's lines as ways into a scene (D193): each line of News and of
 * Rumours, each face of People, clicked, opens the sheet with it. Only
 * while a scene can be started; else the tab's own body, as it was.
 * @param {'news'|'rumour'|'person'} kind
 */
export function atlasWaysHtml({ kind = 'news', body = '', on = false, number = 0 } = {}) {
    if (!on) return body;
    const hint = kind === 'person' ? `A face is a way in: its card has Start a chapter with them${number ? ` (chapter ${number})` : ''}.` : `A line is a way in: click one to start${number ? ` chapter ${number}` : ' a chapter'} from it.`;
    return `<div class="dooms-atlas-ways" data-way="${attr(kind)}">${body}<p class="dooms-atlas-start-note"><i class="fa-solid fa-play" aria-hidden="true"></i> ${e(hint)}</p></div>`;
}

/**
 * Hooks between scenes (D193): the round on offer in the world's memory,
 * each to play as a scene (it becomes that scene's quest) or to set aside;
 * Offer hooks asks for a round over the memory. While a scene is being
 * played its chat holds the live round, so the memory's is only read.
 */
export function atlasWorldHooksHtml({ hooks = null, busy = false, sceneOpen = false, canStart = false, why = '' } = {}) {
    const h = hooks && typeof hooks === 'object' ? hooks : { proposed: [], taken: [], aside: [], last: null };
    const proposed = Array.isArray(h.proposed) ? h.proposed : [];
    const takenAll = Array.isArray(h.taken) ? h.taken : [];
    const held = sceneOpen ? ' disabled title="A chapter is being played: its hooks are in its own chat until it ends or is set aside"' : '';
    const cards = proposed.map(x => `<article class="dooms-map-hook" data-hook="${attr(x.id)}">
        <div class="dooms-map-hook-title">${e(x.title)}</div>
        <p class="dooms-map-hook-text">${e(x.text)}</p>
        ${x.grounds ? `<div class="dooms-world-muted dooms-map-hook-from">From: ${e(x.grounds)}</div>` : ''}
        <div class="dooms-map-hook-actions">
            <button type="button" class="rpg-accordion-action-btn" data-act="hook-play" data-hook="${attr(x.id)}"${canStart ? ' title="The sheet opens with this hook; the chapter takes it as a quest"' : ` disabled title="${attr(why || 'A chapter cannot be started now')}"`}><i class="fa-solid fa-play" aria-hidden="true"></i> Play as a chapter</button>
            <button type="button" class="rpg-accordion-action-btn" data-act="hook-drop" data-hook="${attr(x.id)}"${held || ' title="Set aside: not offered again"'}><i class="fa-solid fa-xmark" aria-hidden="true"></i> Not this one</button>
        </div>
    </article>`).join('');
    const taken = takenAll.slice().reverse().slice(0, 10);
    const failed = h.last && !h.last.ok && h.last.error ? `<p class="dooms-world-error">The last round failed: ${e(h.last.error)}</p>` : '';
    return `<section class="dooms-map-hooks">
        <div class="dooms-inv-head"><span class="dooms-inv-label">🪝 Hooks</span><span class="dooms-inv-fill" title="Hooks played">${takenAll.length}</span></div>
        <p class="dooms-world-muted dooms-map-hook-hint">What the world offers to do next, from its clocks, its rumours and who was last seen where, as the world stands between chapters. Play as a chapter opens the sheet with the hook, and the chapter takes it as a quest.</p>
        <div class="dooms-map-hook-list">${cards || `<p class="dooms-world-muted">${busy ? 'Asking the world…' : 'No hooks on offer yet.'}</p>`}</div>
        <div class="dooms-map-hook-foot">
            <button type="button" class="rpg-accordion-action-btn" data-act="hooks-offer"${busy || sceneOpen ? ' disabled' : ''}${sceneOpen ? ' title="A chapter is being played: its hooks are in its own chat until it ends or is set aside"' : ''}><i class="fa-solid ${busy ? 'fa-spinner fa-spin' : 'fa-signs-post'}" aria-hidden="true"></i> ${busy ? 'Asking…' : (proposed.length ? 'Offer others' : 'Offer hooks')}</button>
            ${failed}
        </div>
        ${taken.length ? `<details class="dooms-map-hook-taken"><summary>Played${takenAll.length > taken.length ? `, the last ${taken.length}` : ''}</summary><ul class="dooms-map-done-list">${taken.map(t => `<li><span class="dooms-map-done-text">${e(t.title)}</span></li>`).join('')}</ul></details>` : ''}
    </section>`;
}
const listOf = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** Whose lorebook entries the openings were written with, and who had none (D177); '' when no lorebook was read. */
/** What the openings were told of how things stand (D188): whose standing, and how many open threads. */
function contLine(c) {
    const k = c && typeof c === 'object' ? c : null;
    const stand = k && Array.isArray(k.stand) ? k.stand : [];
    const threads = k && Number.isFinite(k.threads) ? k.threads : 0;
    if (!stand.length && !threads) return '';
    const parts = [stand.length ? `where ${e(listOf(stand))} ${stand.length === 1 ? 'stands' : 'stand'} now` : '', threads ? `${threads} open ${threads === 1 ? 'thread' : 'threads'}` : ''].filter(Boolean);
    return `<p class="dooms-atlas-start-note"><i class="fa-solid fa-link" aria-hidden="true"></i> Told ${parts.join(' and ')}, as the chapters before left them.</p>`;
}

/**
 * The news of the world's other stories that reaches this scene (D235):
 * each event with the story it came from and its date, and how many
 * clocks caught up; and what is not told yet, because it is dated after
 * this scene or waits its turn.
 */
function newsInLine(n) {
    const k = n && typeof n === 'object' ? n : null;
    if (!k) return '';
    const events = Array.isArray(k.events) ? k.events.filter(x => x && x.text) : [];
    const clocks = Number(k.clocks) > 0 ? Math.floor(Number(k.clocks)) : 0;
    const later = Number(k.later) > 0 ? Math.floor(Number(k.later)) : 0;
    const waiting = Number(k.waiting) > 0 ? Math.floor(Number(k.waiting)) : 0;
    const from = [...new Set(events.map(x => String(x.from || '').trim()).filter(Boolean))];
    const what = [events.length ? `${events.length} ${events.length === 1 ? 'event' : 'events'}` : '', clocks ? `${clocks === 1 ? 'a clock' : `${clocks} clocks`} caught up` : ''].filter(Boolean).join(' and ');
    const arrives = what
        ? `<details class="dooms-atlas-news-in"${events.length ? '' : ' open'}><summary class="dooms-atlas-start-note"><i class="fa-solid fa-tower-broadcast" aria-hidden="true"></i> News ${from.length ? `from ${e(listOf(from))}` : 'from the world\'s other stories'} reaches this chapter: ${what}.</summary>
                ${events.length ? `<ul class="dooms-atlas-news-items">${events.map(x => `<li>${e(x.text)}${x.date ? ` <span class="dooms-atlas-news-meta">${e(x.date)}</span>` : ''}</li>`).join('')}</ul>` : ''}
                <p class="dooms-atlas-start-note">The openings were told it, the chapter's brief says it, and starting the chapter writes it into this story's ledger. It happened elsewhere: this story's player was not there.</p></details>`
        : '';
    const held = [later ? `${later} ${later === 1 ? 'piece of news is' : 'pieces of news are'} dated after this chapter and ${later === 1 ? 'waits' : 'wait'} until the story reaches ${later === 1 ? 'it' : 'them'}` : '', waiting ? `${waiting} more ${waiting === 1 ? 'waits' : 'wait'} for the next chapter` : ''].filter(Boolean);
    return `${arrives}${held.length ? `<p class="dooms-atlas-start-note dooms-atlas-news-held"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i> From the world's other stories: ${held.join('; ')}.</p>` : ''}`;
}

/** Which of the scene before's own lines the openings were shown (D205), or that they had only its record. */
function tailLine(t) {
    const k = t && typeof t === 'object' ? t : null;
    if (!k) return '';
    // When the scene before stopped, as the openings were told it (D210): the tracker of its last message, else the world's memory.
    const th = k.then && typeof k.then === 'object' ? k.then : null;
    const at = th ? [th.date, th.time, th.weather].map(x => String(x || '').trim()).filter(Boolean) : [];
    // Whom the openings were told of as the tracker had them then (D211).
    const who = th && Array.isArray(th.people) ? th.people.map(x => String(x || '').trim()).filter(Boolean) : [];
    const told = who.length ? `The openings were told how the tracker had ${e(who.length === 1 ? who[0] : `${who.slice(0, -1).join(', ')} and ${who[who.length - 1]}`)} then.` : '';
    const stopped = at.length ? `<p class="dooms-atlas-start-note dooms-atlas-then-line"><i class="fa-solid fa-clock" aria-hidden="true"></i> ${k.right ? 'Opens at the moment it stopped' : 'Counted on from where it stopped'}, by ${th.fromTracker ? 'the tracker of its last message' : 'the world\'s memory'}: ${e(at.join(' · '))}.${told ? ` ${told}` : ''}</p>`
        : told ? `<p class="dooms-atlas-start-note dooms-atlas-then-line"><i class="fa-solid fa-clock" aria-hidden="true"></i> ${told}</p>` : '';
    const of = k.scene ? (k.scene === 's0' ? 'the chat before the chapters' : `chapter ${sceneNoOf(k.scene)}`) : 'the chapter before';
    if (k.messages > 0) return `<p class="dooms-atlas-start-note dooms-atlas-tail-line"><i class="fa-solid fa-quote-left" aria-hidden="true"></i> Shown the last ${k.messages} ${k.messages === 1 ? 'message' : 'messages'} of ${of} as ${k.messages === 1 ? 'it was' : 'they were'} played${k.right ? ', to carry straight on from' : ', to know how things were left'}.</p>${stopped}`;
    return k.scene ? `<p class="dooms-atlas-start-note dooms-atlas-tail-line"><i class="fa-solid fa-quote-left" aria-hidden="true"></i> The messages of ${of} could not be read, so these are written from its record alone and may not pick up where it stopped.</p>${stopped}` : stopped;
}

/** Whose example dialogue from the Workshop the openings were given (D212). */
function voiceLine(lore) {
    const v = lore && typeof lore === 'object' && Array.isArray(lore.voices) ? lore.voices.map(x => String(x || '').trim()).filter(Boolean) : [];
    return v.length ? `<p class="dooms-atlas-start-note dooms-atlas-voice-line"><i class="fa-solid fa-comment-dots" aria-hidden="true"></i> Written with the example dialogue of ${e(listOf(v))} from the Workshop.</p>` : '';
}

function loreLine(lore) {
    const l = lore && typeof lore === 'object' ? lore : null;
    if (!l) return '';
    // Someone out of the lorebooks was asked for (D223): who the openings were given, or that there was no one to give.
    const fresh = Array.isArray(l.fresh) ? l.fresh.map(x => String(x || '').trim()).filter(Boolean) : null;
    const asked = fresh
        ? `<p class="dooms-atlas-start-note dooms-atlas-fresh-line"><i class="fa-solid fa-user-plus" aria-hidden="true"></i> ${fresh.length
            ? `Your words ask for someone out of the lorebooks, so the openings were given ${fresh.length === 1 ? 'an entry' : `${fresh.length} entries`} the story has not touched${l.unmet > fresh.length ? ` (of ${l.unmet})` : ''}: ${e(fresh.join(', '))}. Whoever is in the opening shown first joins the chapter's people. Ask again draws ${l.unmet > fresh.length ? 'others' : 'on the same ones'}.`
            : 'Your words ask for someone out of the lorebooks, but no entry the story has not touched was found in the lorebooks of this story.'}</p>`
        : '';
    if (!Array.isArray(l.books) || !l.books.length) return asked;
    const found = Array.isArray(l.found) ? l.found : [];
    const missing = Array.isArray(l.missing) ? l.missing : [];
    const parts = [];
    if (found.length) parts.push(`Written with the lorebook ${found.length === 1 ? 'entry' : 'entries'} of ${e(listOf(found))}${l.standing ? " and the story's standing notes" : ''}.`);
    else if (l.standing) parts.push("Written with the story's standing notes.");
    if (missing.length) parts.push(`No entry was found for ${e(listOf(missing))}: the opening has only a line about ${missing.length === 1 ? 'them' : 'each'}. An entry whose title begins with the name, or that has the name among its keywords, is found.`);
    return `${parts.length ? `<p class="dooms-atlas-start-note"><i class="fa-solid fa-book" aria-hidden="true"></i> ${parts.join(' ')}</p>` : ''}${asked}`;
}

/**
 * What the scene's record found the scene to contradict (D190): each
 * with what the scene says, what was established and where. Shown on the
 * End sheet before the scene is ended and after; nothing when it found
 * none. `checked` says what the record was given to check against.
 * @param {Array<{ scene: string, established: string, source: string }>} list
 * @param {{ ledger: boolean, notes: string[], standing: boolean }|null} checked
 */
export function conflictsHtml(list, { done = false, checked = null } = {}) {
    const found = Array.isArray(list) ? list.filter(c => c && c.scene && c.established) : [];
    if (!found.length) return '';
    const row = (c) => `<li class="dooms-atlas-conflict">
            <p><span class="dooms-atlas-cont-tag">the chapter</span> ${e(c.scene)}</p>
            <p><span class="dooms-atlas-cont-tag">established</span> ${e(c.established)}${c.source ? ` <span class="dooms-atlas-conflict-source">(${e(c.source)})</span>` : ''}</p>
        </li>`;
    const k = checked && typeof checked === 'object' ? checked : null;
    const against = k ? [k.ledger ? 'the ledger' : '', Array.isArray(k.notes) && k.notes.length ? `the lorebook ${k.notes.length === 1 ? 'entry' : 'entries'} of ${e(listOf(k.notes))}` : '', k.standing ? 'the story\'s standing notes' : '', 'where each person stood'].filter(Boolean) : [];
    return `<fieldset class="dooms-atlas-scene-field dooms-atlas-conflicts" role="group">
            <legend class="dooms-atlas-card-label"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Against what was established · ${found.length}</legend>
            <ul class="dooms-atlas-cont-list">${found.map(row).join('')}</ul>
            <p class="dooms-atlas-start-note">${done
                ? 'These are kept with the chapter. If one is a slip, Undo puts the End back, all of it: put it right in the chat or on the sheet and end again. If the story has moved on, change the lorebook entry or the ledger to match.'
                : 'What was played stands unless you change it. If one is a slip: press Not now and put it right in the chat, or correct the record or a line above. If the story has moved on: end the chapter, and change the lorebook entry or the ledger to match. Ending keeps this list with the chapter, and one Undo puts the End back.'}${against.length ? ` Checked against ${against.join(', ')}.` : ''}</p>
        </fieldset>`;
}

/**
 * The overarching plot on the End sheet (D236): the story's plot so far and
 * where it is heading, as the record wrote it from the plot the last End
 * left. Edited here, what is left in the box is what the story keeps.
 */
function plotFieldHtml(prep, { busy = false, done = false } = {}) {
    if (!prep) return '';
    const text = typeof prep.plot === 'string' ? prep.plot : '';
    const kept = !busy && !prep.plotNew && !!text;    // the record wrote none: the box holds the plot as it stood
    return `<label class="dooms-atlas-field dooms-atlas-end-plot-field"><span class="dooms-atlas-card-label">Overarching plot${busy ? ' (being written…)' : ''}</span>
            <textarea class="dooms-atlas-input dooms-atlas-setup-notes dooms-atlas-end-plot" maxlength="${MAX_PLOT}" rows="5" placeholder="${busy ? 'The plot of the story is being written…' : 'The plot of the whole story so far, and where it is heading. Every chapter after this one is told it.'}"${done || busy ? ' readonly' : ''}>${busy ? '' : e(text)}</textarea></label>
        ${kept && !done ? '<p class="dooms-atlas-start-note dooms-atlas-end-plot-note">The record did not write the plot again this time: this is how it stood after the last chapter.</p>' : ''}`;
}

/**
 * Where the people stand and the threads, on a record's sheet (D188):
 * what the record's request said of each person it spoke of, the threads
 * it opened and the ones it settled, each to be corrected or left out
 * before it is kept. Nothing when the record said nothing of either.
 * @param {{ people: Array<{ name: string, now: string, was: string }>, opened: Array<{ key: string, text: string }>, closed: Array<{ id: string, text: string }>, open: number }|null} c  draftChanges()
 * @param {object} o
 * @param {boolean} o.locked  the sheet is running or done: nothing can be changed
 * @param {string} o.next     who is told: "the next scene" or "the first scene"
 * @param {string} o.book     the world's continuity lorebook, when it has one (D189)
 */
export function continuityFieldsHtml(c, { locked = false, next = 'the next chapter', book = '' } = {}) {
    const k = c && typeof c === 'object' ? c : null;
    const people = k && Array.isArray(k.people) ? k.people : [];
    const opened = k && Array.isArray(k.opened) ? k.opened : [];
    const closed = k && Array.isArray(k.closed) ? k.closed : [];
    const open = k && Number.isFinite(k.open) ? k.open : 0;
    if (!people.length && !opened.length && !closed.length) return '';
    const off = locked ? ' disabled' : '';
    const ro = locked ? ' readonly' : '';
    const person = (p) => `<li class="dooms-atlas-cont-person" data-name="${attr(p.name)}">
            <label class="dooms-atlas-cont-row"><span class="dooms-atlas-cont-name">${e(p.name)}</span>
                <textarea class="dooms-atlas-input dooms-atlas-cont-now" maxlength="320" rows="2" aria-label="Where ${attr(p.name)} stands now"${ro}>${e(p.now)}</textarea></label>
            ${locked ? '' : `<button type="button" class="dooms-atlas-icon-btn" data-act="cont-drop" title="Leave ${attr(p.name)} ${p.was ? 'as they stood before' : 'out'}" aria-label="Leave ${attr(p.name)} ${p.was ? 'as they stood before' : 'out'}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`}
            ${p.was ? `<p class="dooms-atlas-fill-note dooms-atlas-cont-was">Before: ${e(p.was)}</p>` : ''}
        </li>`;
    const fresh = (t) => `<li class="dooms-atlas-cont-thread is-new" data-key="${attr(t.key)}">
            <span class="dooms-atlas-cont-tag">new</span>
            <input type="text" class="dooms-atlas-input dooms-atlas-cont-thread-text" maxlength="180" value="${attr(t.text)}" aria-label="A thread left open"${ro} />
            ${locked ? '' : '<button type="button" class="dooms-atlas-icon-btn" data-act="cont-drop" title="Not a thread: leave it out" aria-label="Leave this thread out"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>'}
        </li>`;
    const settled = (t) => `<li class="dooms-atlas-cont-thread is-closed"><label class="dooms-atlas-check"><input type="checkbox" class="dooms-atlas-cont-closed" value="${attr(t.id)}" checked${off} /> <span><span class="dooms-atlas-cont-tag">settled</span> ${e(t.text)}</span></label></li>`;
    const threadCount = opened.length + closed.length;
    return `${people.length ? `<fieldset class="dooms-atlas-scene-field dooms-atlas-cont">
            <legend class="dooms-atlas-card-label">Where they stand now</legend>
            <ul class="dooms-atlas-cont-list dooms-atlas-cont-people">${people.map(person).join('')}</ul>
            <p class="dooms-atlas-start-note">${e(next.charAt(0).toUpperCase() + next.slice(1))} is told this of whoever is in it. Correct what is wrong; the cross leaves someone as they stood before. ${book ? `Each is an entry in the lorebook <strong>${e(book)}</strong>, keyed by the name: what you change there is taken as how things stand.` : 'They are written to a lorebook of the world\'s own in your Lore Library, an entry a person, where you can read and change them.'}</p>
        </fieldset>` : ''}
        ${threadCount || open ? `<fieldset class="dooms-atlas-scene-field dooms-atlas-cont">
            <legend class="dooms-atlas-card-label">Threads</legend>
            ${threadCount ? `<ul class="dooms-atlas-cont-list dooms-atlas-cont-threads">${opened.map(fresh).join('')}${closed.map(settled).join('')}</ul>` : ''}
            <p class="dooms-atlas-start-note">${opened.length ? 'A new thread is something left unsettled that the story should come back to. ' : ''}${closed.length ? 'Untick one that is not settled after all: it stays open. ' : ''}${open ? `${open} ${open === 1 ? 'other thread stays' : 'other threads stay'} open from before.` : ''}</p>
        </fieldset>` : ''}`;
}

/**
 * What a scene sends out to the world's other stories (D235), on the End
 * sheet: each event the record listed, ticked; unticked, it is not sent.
 * One of the player's own can be added. Nothing where the world's stories
 * do not share their events (`news` is null).
 * @param {{ events: Array<{ about: string, text: string, off?: boolean }>, to: string[], own?: string }|null} news  prepareEnd()'s
 * @param {object} o
 * @param {boolean} o.locked  the sheet is running: nothing can be changed
 * @param {boolean} o.done    the scene is ended
 * @param {{ events: number, clocks: number }|null} o.sent  commitEnd()'s word on what went out
 */
export function worldNewsFieldHtml(news, { locked = false, done = false, sent = null } = {}) {
    const k = news && typeof news === 'object' ? news : null;
    if (!k) return '';
    const events = Array.isArray(k.events) ? k.events.filter(x => x && x.text) : [];
    const to = Array.isArray(k.to) ? k.to.map(x => String(x || '').trim()).filter(Boolean) : [];
    const whom = to.length ? e(listOf(to)) : 'the world\'s other stories';
    const off = locked || done ? ' disabled' : '';
    const rows = events.map((x, i) => `<li><label class="dooms-atlas-check"><input type="checkbox" class="dooms-atlas-end-news" value="${i}"${x.off ? '' : ' checked'}${off} /> <span>${e(x.text)}${x.about ? ` <span class="dooms-atlas-news-meta">${e(x.about)}</span>` : ''}</span></label></li>`).join('');
    const own = String(k.own || '');
    const ownField = done && !own ? '' : `<input type="text" class="dooms-atlas-input dooms-atlas-end-news-own" maxlength="150" value="${attr(own)}" placeholder="Something else the world would hear of, in one sentence" aria-label="Another world event, in your own words"${locked || done ? ' readonly' : ''} />`;
    const n = sent && Number(sent.events) > 0 ? Math.floor(Number(sent.events)) : 0;
    const c = sent && Number(sent.clocks) > 0 ? Math.floor(Number(sent.clocks)) : 0;
    const note = done
        ? (n || c ? `Sent out: ${[n ? `${n} ${n === 1 ? 'event' : 'events'}` : '', c ? `${c === 1 ? 'a clock move' : `${c} clock moves`}` : ''].filter(Boolean).join(' and ')}. ${to.length === 1 ? `${whom} hears` : `${whom} hear`} of it at the first chapter started on or after this chapter's date. One Undo takes it back with the End.` : 'Nothing was sent out.')
        : `This world has more than one story. The ticked lines reach ${whom} as news, at the first chapter started there on or after this chapter's date, with how this chapter moved the world's clocks. Untick what the wider world would not know. Where people stand and the threads stay this story's own.`;
    return `<fieldset class="dooms-atlas-scene-field dooms-atlas-world-news" role="group">
            <legend class="dooms-atlas-card-label"><i class="fa-solid fa-tower-broadcast" aria-hidden="true"></i> News for ${whom}</legend>
            ${rows ? `<ul class="dooms-atlas-cont-list dooms-atlas-news-out">${rows}</ul>` : `<p class="dooms-atlas-none">${done ? 'No world event was listed.' : 'The record found nothing in this chapter that would be news elsewhere.'}</p>`}
            ${ownField}
            <p class="dooms-atlas-start-note">${note}</p>
        </fieldset>`;
}

/**
 * A bar for every request of a read that takes several (D198): the ones
 * done full, the one being asked for moving, the ones to come empty, one
 * that failed or was skipped marked so. A request does not say how far
 * along it is, so the one in hand moves without claiming a share.
 * @param {string[]} states  wait | run | retry | done | failed | skipped, in order
 */
export function atlasPassesHtml(states, { noun = 'Request' } = {}) {
    const word = { wait: 'waiting', run: 'reading…', retry: 'trying again…', done: 'done', failed: 'failed', skipped: 'skipped' };
    const list = (Array.isArray(states) && states.length ? states : ['run']).map(st => (word[st] ? st : 'wait'));
    return `<ol class="dooms-atlas-passes" data-count="${list.length}">${list.map((st, i) => `<li class="dooms-atlas-pass is-${st}">
        <span class="dooms-atlas-pass-n">${i + 1}</span>
        <span class="dooms-atlas-pass-bar" role="progressbar" aria-label="${attr(noun)} ${i + 1} of ${list.length}: ${word[st]}" aria-valuemin="0" aria-valuemax="100"${st === 'run' || st === 'retry' ? '' : ` aria-valuenow="${st === 'done' ? 100 : 0}"`}><span></span></span>
        <span class="dooms-atlas-pass-word">${word[st]}</span>
    </li>`).join('')}</ol>`;
}

/**
 * Ending a scene from the Atlas (D176), a panel over the map: the record
 * of the scene to read and correct, what ending it will do (each part
 * can be left out), and each part's state while it runs.
 * @param {object} o
 * @param {object|null} o.prep     prepareEnd(): the recap, the scene, its dates, the parts that are on, whether the world has moved past it
 * @param {boolean} o.busy         the record is being written
 * @param {Object<string,string>} o.states  recap | canon | world | snapshot -> waiting | running | ok | failed | skipped | off | kept
 * @param {object|null} o.result   commitEnd()'s answer once it has run
 */
/** What the End sheet is doing while its record is written, in words: the step prepareEnd() last said it was on. */
export function endPhaseText(phase) {
    const p = phase && typeof phase === 'object' ? phase : {};
    if (p.phase === 'idle') return 'Waiting for the reply being written to finish';
    if (p.phase === 'book') return 'Reading the continuity book';
    if (p.phase === 'lore') return p.of > 0 ? `Reading the lorebooks (${Math.min(p.n || 1, p.of)} of ${p.of})` : 'Reading the lorebooks';
    if (p.phase === 'record') return p.pages > 1 ? `Writing the record, part ${p.page} of ${p.pages}: the model is reading the chapter` : 'Writing the record: the model is reading the chapter';
    return 'Getting ready';
}

/**
 * The End sheet's loading bar while the record is written: which step it is
 * on, how long it has been going and a Stop that gives the whole thing up.
 * Long scenes, several lorebooks and a world shared by several stories can
 * take minutes; the sheet says so rather than looking frozen.
 */
export function endProgressHtml({ phase = null, passes = null, since = 0, now = Date.now(), stopping = false } = {}) {
    const record = Array.isArray(passes) && passes.length;
    return `<div class="dooms-atlas-end-progress" role="status" aria-live="polite">
        <p class="dooms-atlas-end-phase"><span class="dooms-atlas-end-phase-text">${e(stopping ? 'Stopping' : endPhaseText(phase))}…</span> <span class="dooms-atlas-end-elapsed" data-since="${Number(since) || 0}">${since ? elapsedWords(now - since) : ''}</span></p>
        ${record ? atlasPassesHtml(passes) : '<span class="dooms-atlas-pass-bar is-run" role="progressbar" aria-label="Working" aria-valuemin="0" aria-valuemax="100"><span></span></span>'}
        <p class="dooms-atlas-end-progress-row"><span class="dooms-atlas-start-note">This can take a few minutes on a long chapter. Nothing is ended until you press one of the End buttons.</span> <button type="button" class="dooms-atlas-btn" data-act="end-stop"${stopping ? ' disabled' : ''} title="Give up on writing the record; the chapter stays open"><i class="fa-solid fa-stop" aria-hidden="true"></i> <span>Stop</span></button></p>
    </div>`;
}

export function atlasEndSceneHtml({ prep = null, busy = false, states = {}, result = null, error = '', going = '', canUndo = false, undoing = false, passes = null, phase = null, since = 0, stopping = false, wrap = '', wrapIn = '', next = '' } = {}) {
    const scene = prep && (prep.scene || prep.mark) ? (prep.scene || prep.mark) : null;
    const title = scene ? `chapter ${e(sceneNoOf(scene.id || scene.scene))}${scene.title ? `: ${e(scene.title)}` : ''}` : 'this chapter';
    const when = prep && (prep.from || prep.to) ? `From ${e(prep.from || '?')} to ${e(prep.to || 'now')}.` : '';
    const running = Object.values(states).includes('running');
    const done = !!(result && result.ok);
    const word = { waiting: 'waiting', running: 'running…', ok: 'done', failed: 'failed', skipped: 'left out', off: 'off', kept: 'kept as it was' };
    const started = running || done || Object.values(states).some(x => x === 'failed' || x === 'ok');    // End was pressed: each part that runs shows a bar (D198)
    const part = (key, label, hint, on, skipClass) => {
        const st = states[key] || (on ? 'waiting' : 'off');
        return `<li class="dooms-atlas-part is-${attr(st)}">
            <span class="dooms-atlas-part-label"><strong>${e(label)}</strong> <span>${e(hint)}</span></span>
            ${skipClass && on && !done && !running ? `<label class="dooms-atlas-part-skip"><input type="checkbox" class="${attr(skipClass)}" /> leave out</label>` : ''}
            ${started && (st === 'waiting' || st === 'running' || st === 'ok' || st === 'failed') ? `<span class="dooms-atlas-pass-bar dooms-atlas-part-bar is-${st === 'ok' ? 'done' : st === 'running' ? 'run' : st === 'failed' ? 'failed' : 'wait'}" aria-hidden="true"><span></span></span>` : ''}
            <span class="dooms-atlas-part-state">${e(word[st] || st)}</span>
        </li>`;
    };
    const canonOn = !!(prep && prep.steps && prep.steps.canon);
    const worldOn = !!(prep && prep.steps && prep.steps.world);
    // The continuity book (D189) is written when the world has one, or when this scene gives it something to keep.
    const k = prep && prep.continuity ? prep.continuity : null;
    const bookOn = !!(prep && (prep.book || (k && ((k.people || []).length || (k.opened || []).length || (k.closed || []).length))));
    const stale = prep && prep.stale && !done
        ? `<div class="dooms-atlas-stale"><p class="dooms-atlas-setup-error" role="alert">This chapter began before a later one ended, so the world remembers more than it does. Ending it keeps the world's memory as it is: the record is kept and the ledger reads the chapter, and nothing of the later chapter is lost.</p>
            <label class="dooms-atlas-check"><input type="checkbox" class="dooms-atlas-end-replace" /> <span>Replace the world's memory with this chapter's instead</span></label></div>`
        : '';
    // The style law (D179): what the narration leaned on in this scene, counted. The ticked phrases are held against the next scenes.
    const counted = prep && prep.style && Array.isArray(prep.style.phrases) ? prep.style.phrases : [];
    const habits = counted.length
        ? `<fieldset class="dooms-atlas-scene-field dooms-atlas-habits-field"><legend class="dooms-atlas-card-label">Phrases the narration leaned on (${prep.style.messages} ${prep.style.messages === 1 ? 'message' : 'messages'} counted)</legend>
            <div class="dooms-atlas-habits">${counted.map(h => `<label class="dooms-atlas-habit"><input type="checkbox" class="dooms-atlas-end-ban" value="${attr(h.phrase)}" data-kind="${attr(h.kind)}" data-count="${attr(h.count)}"${h.ticked ? ' checked' : ''}${done || running ? ' disabled' : ''} /> <span>“${e(h.phrase)}”</span><span class="dooms-atlas-habit-count">${e(h.count)}×${h.kind === 'address' ? ' · said to someone' : ''}</span></label>`).join('')}</div>
            <p class="dooms-atlas-start-note">The ticked ones are held against the next chapters: the narrator is told not to use them. One that stops turning up drops off the list by itself.</p>
        </fieldset>`
        : '';
    // How the player says the scene ended (D219), where the chat stops short of it: the record is written again with it,
    // and the ledger, where people stand, the threads and the next scene follow it.
    const wrapText = String(wrap || '');
    const wrapped = !!wrapText.trim() && wrapText.trim() === String(wrapIn || '').trim();
    const locked = done || running || busy;
    const wrapField = done && !wrapText.trim() ? '' : `<label class="dooms-atlas-field dooms-atlas-end-wrap-field"><span class="dooms-atlas-card-label">How it ended (optional)</span>
            <textarea class="dooms-atlas-input dooms-atlas-end-wrap" maxlength="${MAX_WRAP}" rows="3" placeholder="If the chat stops short of the end, say how it ended: what was settled, where everyone went, a loose thread tied off. The record, where people stand and the next chapter follow it."${locked ? ' readonly' : ''}>${e(wrapText)}</textarea></label>
        ${done ? '' : `<p class="dooms-atlas-end-wrap-row"><button type="button" class="dooms-atlas-btn" data-act="end-rewrap"${locked || !wrapText.trim() || wrapped ? ' disabled' : ''} title="One request: the record below, where people stand and the threads are written again with how you say it ended"><i class="fa-solid fa-pen-nib" aria-hidden="true"></i> <span>Write the record again with this</span></button> <span class="dooms-atlas-start-note dooms-atlas-end-wrap-note">${wrapped ? 'The record below was written with it.' : 'Not in the record yet: ending the chapter writes it in first.'}</span></p>`}`;
    // What happens next (D218): ending a scene and starting the next is one step.
    const nextText = String(next || '');
    const nextField = done ? '' : `<label class="dooms-atlas-field dooms-atlas-end-next-field"><span class="dooms-atlas-card-label">What happens next (optional)</span>
            <textarea class="dooms-atlas-input dooms-atlas-end-next" maxlength="${MAX_NOTE}" rows="4" placeholder="For the next chapter: where the party goes, who is there, how much time has passed, what you want out of it. End and start the next chapter writes its openings from this."${running || busy ? ' readonly' : ''}>${e(nextText)}</textarea></label>`;
    return `<div class="dooms-atlas-setup-card is-scene is-end">
        <h3>End ${title}</h3>
        ${when ? `<p>${when}</p>` : ''}
        <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">What happened${busy ? ' (being written…)' : ''}</span>
            <textarea class="dooms-atlas-input dooms-atlas-setup-notes dooms-atlas-end-recap" maxlength="1500" placeholder="${busy ? 'The record of the chapter is being written…' : 'What happened in this chapter, in a few lines. The next chapter is told this.'}"${done || busy ? ' readonly' : ''}>${prep && prep.recap ? e(prep.recap) : ''}</textarea></label>
        ${plotFieldHtml(prep, { busy, done })}
        ${wrapField}
        ${nextField}
        ${prep && prep.before && !busy ? '<p class="dooms-atlas-start-note dooms-atlas-end-before"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i> Written knowing what you said had happened before this chapter opened. The ledger is told it too.</p>' : ''}
        ${busy ? endProgressHtml({ phase, passes, since, stopping }) : ''}
        ${prep && prep.error ? `<p class="dooms-atlas-setup-error" role="alert">The record could not be written (${e(prep.error)}). Write it yourself, or end without one.</p>` : ''}
        ${continuityFieldsHtml(prep && prep.continuity, { locked: done || running || busy, book: prep && prep.book ? prep.book : '' })}
        ${conflictsHtml(prep && prep.conflicts, { done, checked: prep && prep.checked })}
        ${busy ? '' : worldNewsFieldHtml(prep && prep.news, { locked: running, done, sent: result && result.news ? result.news : null })}
        ${stale}
        ${habits}
        <ul class="dooms-atlas-parts">
            ${part('recap', 'The record', 'kept with the chapter', true, '')}
            ${part('canon', 'The ledger', canonOn ? (prep && prep.canonDone ? 'already read for the last reply' : 'Canon reads the whole chapter') : 'Canon is off', canonOn, 'dooms-atlas-end-skip-canon')}
            ${part('world', 'The world', worldOn ? 'the clocks tick and people move, by the time the chapter took' : 'Live World has no world here', worldOn, 'dooms-atlas-end-skip-world')}
            ${part('snapshot', 'The memory', 'everything this chat knows, with the map, kept for the next chapter', true, '')}
            ${bookOn ? part('book', 'The book', `where people stand and the open threads, written to ${prep.book ? `the lorebook ${prep.book}` : 'a lorebook of the world\'s own'}`, true, '') : ''}
        </ul>
        ${done ? `<p class="dooms-atlas-end-done"><i class="fa-solid fa-check" aria-hidden="true"></i> The chapter is ended and remembered. ${going ? e(going) : 'The map shows the world as it stands now: open a place to start the next chapter.'}</p>` : ''}
        ${error ? `<p class="dooms-atlas-setup-error" role="alert">${e(error)}</p>` : ''}
        <div class="dooms-atlas-setup-actions">
            ${done
                ? `<button type="button" class="dooms-atlas-btn is-primary" data-act="setup-close"${going || undoing ? ' disabled' : ''}><i class="fa-solid fa-map" aria-hidden="true"></i> <span>To the map</span></button>
                   ${canUndo && !going ? `<button type="button" class="dooms-atlas-btn" data-act="end-undo"${undoing ? ' disabled' : ''} title="Put the End back, all of it: the chapter is open again, and the record, the world, where people stand, the threads, the ledger and the continuity book are as they were before it"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> <span>${undoing ? 'Undoing…' : 'Undo this End'}</span></button>` : ''}`
                : `<button type="button" class="dooms-atlas-btn is-primary" data-act="end-next"${busy || running || !prep ? ' disabled' : ''} title="End it with this record, then start the next chapter: its openings are written from What happens next, or the sheet opens for you to say"><i class="fa-solid fa-forward" aria-hidden="true"></i> <span>End and start the next chapter</span></button>
                   <button type="button" class="dooms-atlas-btn" data-act="end-continue"${busy || running || !prep || (prep && prep.stale) ? ' disabled' : ''} title="End it with this record and go straight on in a fresh chat: the same place, the same people, no time passed, so the world is not moved"><i class="fa-solid fa-forward-step" aria-hidden="true"></i> <span>End and continue here</span></button>
                   <button type="button" class="dooms-atlas-btn" data-act="end-go"${busy || running || !prep ? ' disabled' : ''} title="End it with this record and stop there: the next chapter is started later, from the Atlas"><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i> <span>${running ? 'Ending…' : 'Only end it'}</span></button>
                   <button type="button" class="dooms-atlas-btn" data-act="setup-close"${running ? ' disabled' : ''}>Not now</button>`}
        </div>
        ${done ? '' : '<p class="dooms-atlas-start-note">After it ends, Undo End puts all of it back, until the next chapter starts.</p>'}
    </div>`;
}

/**
 * The strip across the top of a scene's chat (hub-plan D121, D176, D181):
 * the scene's number, its place and date and how long it has run; the
 * Atlas, Continue fresh and End scene; ended: the Atlas, Continue fresh
 * and Reopen. From the length the player set, the strip says a fresh
 * chat is worth it and Continue fresh is lit. While a handover runs the
 * strip says what is being done and nothing can be pressed. Drawn with
 * the strip's own classes (style.css).
 * @param {{ mark: object, scene?: object|null, ended: boolean, count?: number, long?: boolean, busy?: string, note?: string }} o
 */
export function atlasStripHtml({ mark = null, scene = null, ended = false, count = 0, long = false, busy = '', note = '' } = {}) {
    const id = (scene && scene.id) || (mark && mark.scene) || '';
    const title = (scene && scene.title) || (mark && mark.title) || '';
    const place = mark && mark.place && mark.place.label ? mark.place.label : (scene && scene.place ? scene.place.label : '');
    const date = mark && mark.startDate ? mark.startDate : (scene && scene.startDate ? scene.startDate : '');
    const length = !ended && count > 0 ? `${count} ${count === 1 ? 'message' : 'messages'}` : '';
    const text = busy || [`Chapter ${sceneNoOf(id)}${title ? `: ${title}` : ''}`, ended ? 'ended' : place, ended ? (mark && mark.endDate ? mark.endDate : '') : date, length].filter(Boolean).join(' · ');
    const off = busy ? ' disabled' : '';
    const atlas = `<button type="button" class="rpg-accordion-action-btn" data-act="atlas" title="${ended ? 'The world as it stands now: start the next chapter from the map' : 'The map of this chapter\'s world'}"${off}><i class="fa-solid fa-map" aria-hidden="true"></i> Atlas</button>`;
    const fresh = `<button type="button" class="rpg-accordion-action-btn${long && !busy ? ' is-nudged' : ''}" data-act="continue" title="${ended ? 'Start the next chapter straight on from this one: the same place, the same people, no time passed' : 'End this chapter and go straight on in a fresh chat: the same place, the same people, no time passed'}"${off}><i class="fa-solid fa-forward-step" aria-hidden="true"></i> Continue fresh</button>`;
    const actions = ended
        ? `${atlas}${fresh}<button type="button" class="rpg-accordion-action-btn" data-act="reopen" title="Play on; ending it again replaces its record and the memory"${off}><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Reopen</button>`
        : `${atlas}${fresh}<button type="button" class="rpg-accordion-action-btn" data-act="end" title="Write the record of this chapter and remember it"${off}><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i> End chapter</button>`;
    const nudge = long && !busy ? '<span class="dooms-strip-nudge">a good place to go on in a fresh chat</span>' : '';
    return `<div class="dooms-strip-text"><i class="fa-solid ${busy ? 'fa-hourglass-half' : 'fa-clapperboard'}" aria-hidden="true"></i><span>${e(text)}</span>${nudge}</div><div class="dooms-strip-actions">${actions}</div>${note ? `<div class="dooms-strip-note" role="status">${e(note)}</div>` : ''}`;
}

/** Why a chat cannot be played as scenes, in words (D172). */
export function scenesRefusalText(plan) {
    const p = plan && typeof plan === 'object' ? plan : {};
    if (p.reason === 'group') return 'Chapters are played with one narrator card, and this is a group chat.';
    if (p.reason === 'no-chat') return 'Open a chat first: its story so far is what the chapters begin from.';
    if (p.reason === 'no-world') return 'This chat has no world yet. Switch Live World on for it and send a message, then come back.';
    if (p.reason === 'no-card') return 'This chat has no character card to narrate the chapters.';
    if (p.reason === 'scene') return 'This chat is a chapter already. End it from the strip above the chat; the next one starts from where it stopped.';
    if (p.reason === 'off') return 'Live World is off. Chapters are played on a living world: switch it on in Settings, under Live World.';
    if (p.reason === 'busy') return 'A reply is still being written. Try again when it is done.';
    if (p.reason === 'changed') return 'The chat changed while this was being prepared. Nothing was changed; start again.';
    if (p.reason === 'running') return 'This is already being done.';
    if (p.reason === 'bound-elsewhere') return `${(p.card && p.card.name) || 'This chat\'s card'} already narrates another world (${p.boundTo || 'one of yours'}), and a card narrates one world. Open this story with a card of its own, or free the card in Settings, under Live World, The Hub.`;
    // The campaign decides the world (D213): a chat of another world is not played into this campaign's.
    if (p.reason === 'other-campaign') return `This chat's world, ${(p.world && p.world.name) || 'its own'}, is ${(p.theirs && p.theirs.name) || 'another campaign'}'s world, and ${(p.campaign && p.campaign.name) || 'another campaign'} is the campaign that is on. Switch to ${(p.theirs && p.theirs.name) || 'its campaign'} at the top of the Atlas, then play it as chapters there.`;
    if (p.reason === 'other-world') return `This chat's world is ${(p.world && p.world.name) || 'its own'}, and ${(p.campaign && p.campaign.name) || 'the campaign'}'s world is ${(p.other && p.other.name) || 'another'}. If ${(p.world && p.world.name) || 'this one'} should be ${(p.campaign && p.campaign.name) || 'the campaign'}'s world, press Change beside the world's name at the top of the Atlas.`;
    if (p.reason === 'backup') return `A copy of this chat could not be saved first (${(Array.isArray(p.errors) ? p.errors.join(' ') : '') || 'SillyTavern refused the file'}), so nothing was changed.`;
    if (p.reason === 'world' || p.reason === 'error') return `It could not be done: ${(Array.isArray(p.errors) ? p.errors.join(' ') : '') || 'the world could not be made'}.`;
    return 'This chat cannot be played as chapters.';
}

/**
 * Playing a story as scenes (D172), a panel over the map: what it will
 * do; the record of the chat so far, written for the player to read and
 * correct; then the word that it is done.
 * @param {object} o
 * @param {'ask'|'busy'|'review'|'done'} o.step
 * @param {object} o.plan      scenesPlan(): the world, the campaign, the card, whether a memory is replaced
 * @param {string} o.recap     the record of the chat so far
 * @param {string} o.error     why the record could not be written, or why the last try failed
 * @param {boolean} o.replace  the player ticked that the memory may be replaced
 * @param {object|null} o.result  commitAdopt()'s answer, for the last step
 */
export function atlasScenesHtml({ step = 'ask', plan = null, recap = '', error = '', replace = false, result = null, messages = 0, continuity = null, reach = null, mode = 'parts', progress = null, stopping = false, read = null, canon = false, ledger = null, wantLedger = false, withLedger = false } = {}) {
    const p = plan && typeof plan === 'object' ? plan : { ok: false, reason: '' };
    const close = '<button type="button" class="dooms-atlas-btn" data-act="setup-close">Not now</button>';
    if (!p.ok && step !== 'done') return `<div class="dooms-atlas-setup-card is-scenes"><h3>Play this story as chapters</h3><p class="dooms-atlas-setup-error" role="alert">${e(scenesRefusalText(p))}</p><div class="dooms-atlas-setup-actions"><button type="button" class="dooms-atlas-btn" data-act="setup-close">Close</button></div></div>`;
    const world = (p.world && p.world.name) || 'this world';
    const err = error ? `<p class="dooms-atlas-setup-error" role="alert">${e(error)}</p>` : '';
    const requests = (n) => `${n} ${n === 1 ? 'request' : 'requests'}`;
    // How much there is to read (D198): a chat longer than one request reads is offered whole, a bar a request.
    const r = reach && typeof reach === 'object' ? reach : { messages: 0, pages: 0, capped: false, tokens: 0 };
    const choice = r.pages > 1 || r.messages > 40;
    const g = progress && typeof progress === 'object' ? progress : null;
    const ofLedger = !!(g && g.part === 'ledger');
    const facts = (n) => `${n} ${n === 1 ? 'fact' : 'facts'}`;
    const parts = (n) => `${n} ${n === 1 ? 'part' : 'parts'}`;
    // Filled from the record's own requests (D208): what was added, and how many parts it holds nothing from (their answer had the
    // record and no ledger that could be used, or they were skipped).
    const missed = ledger && typeof ledger === 'object' && ledger.merged && Array.isArray(ledger.missed) ? ledger.missed.length : 0;
    const ledgerLine = ledger && typeof ledger === 'object' && ledger.merged
        ? `The ledger was filled from the same requests: ${facts(ledger.added)} added.${missed ? ` ${missed === ledger.pages ? (missed === 1 ? 'The answer held' : 'None of the answers held') : `${missed} of the ${ledger.pages} answers held`} ${missed === ledger.pages && missed > 1 ? 'anything' : 'nothing'} the ledger could use.` : ledger.read < ledger.pages ? ` It holds nothing from ${ledger.pages - ledger.read} of the ${parts(ledger.pages)} of the chat.` : ''}`
        : ledger && typeof ledger === 'object'
        ? (ledger.partial
            ? `The ledger read ${ledger.read} of ${ledger.pages} parts of the chat${ledger.added ? ` (${ledger.added} ${ledger.added === 1 ? 'fact' : 'facts'} added)` : ''}.`
            : `The ledger has read the whole chat: ${ledger.added} ${ledger.added === 1 ? 'fact' : 'facts'} added${ledger.skipped ? `, ${ledger.skipped} ${ledger.skipped === 1 ? 'part' : 'parts'} skipped` : ''}.`)
        : '';
    if (step === 'busy') {
        const many = !!(g && g.pages > 1);
        const again = !!(g && Array.isArray(g.states) && g.states.includes('retry'));
        const line = g && g.taking ? 'Taking the chat…'
            : stopping ? 'Stopping after this request…'
            : again ? `Request ${g.page} of ${g.pages} did not come back right. Waiting a moment, then trying it once more.`
            : ofLedger ? (many ? `Reading the chat into the ledger: request ${g.page} of ${g.pages}.` : 'Reading the chat into the ledger…')
            : many && g.ledger ? `Reading the chat for the record and the ledger: request ${g.page} of ${g.pages}.`
            : g && g.ledger ? 'Reading the chat for the record and the ledger…'
            : many ? `Reading the chat: request ${g.page} of ${g.pages}.`
            : 'Writing the record of the chat so far…';
        return `<div class="dooms-atlas-setup-card is-busy is-scenes">
            <h3>Reading ${e(world)}'s story</h3>
            <p class="dooms-atlas-passes-line" role="status">${line}</p>
            ${atlasPassesHtml(g ? g.states : null)}
            ${many ? `<p class="dooms-atlas-start-note">The requests go one at a time, each after the one before it has come back. One that fails is tried once more after a wait; if it fails again the read waits there, with what was read before it kept.</p>
            <div class="dooms-atlas-setup-actions"><button type="button" class="dooms-atlas-btn" data-act="scenes-stop"${stopping || g.taking ? ' disabled' : ''}><i class="fa-solid fa-stop" aria-hidden="true"></i> <span>Stop</span></button></div>` : ''}
        </div>`;
    }
    if (step === 'paused' && g) {
        const failed = g.reason !== 'stopped';
        return `<div class="dooms-atlas-setup-card is-scenes is-paused">
            <h3>Reading ${e(world)}'s story</h3>
            <p class="${failed ? 'dooms-atlas-setup-error' : 'dooms-atlas-passes-line'}" role="${failed ? 'alert' : 'status'}">${failed ? `Request ${g.page} of ${g.pages} failed${g.error ? `: ${e(g.error)}` : '.'}` : `Stopped before request ${g.page} of ${g.pages}.`}</p>
            ${atlasPassesHtml(g.states)}
            <p class="dooms-atlas-start-note">What was read before it is kept${ofLedger ? ' in the ledger' : g.ledger ? ', and the ledger has the facts of those parts' : ''}. ${failed ? 'Trying again asks for that request only. Skipping it' : 'Carrying on takes the read up from there. Skipping that request'} goes on without that part of the chat: ${ofLedger ? 'the ledger will not hold what it established.' : g.ledger ? 'neither the record nor the ledger will cover it.' : 'the record will not cover it.'}</p>
            ${err}
            <div class="dooms-atlas-setup-actions">
                <button type="button" class="dooms-atlas-btn is-primary" data-act="scenes-retry"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> <span>${failed ? 'Try it again' : 'Carry on'}</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="scenes-skip"><i class="fa-solid fa-forward" aria-hidden="true"></i> <span>Skip this part</span></button>
                ${ofLedger ? `<button type="button" class="dooms-atlas-btn" data-act="scenes-go-now"><i class="fa-solid fa-clapperboard" aria-hidden="true"></i> <span>Play as chapters without the rest</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="scenes-back">Back to the record</button>` : '<button type="button" class="dooms-atlas-btn" data-act="scenes-drop">Start over</button>'}
                ${close}
            </div>
        </div>`;
    }
    if (step === 'done') {
        const d = result && typeof result === 'object' ? result : {};
        return `<div class="dooms-atlas-setup-card is-scenes">
            <h3><i class="fa-solid fa-check" aria-hidden="true"></i> The story so far is remembered</h3>
            <p>${d.replaced ? 'Its memory is this chat as it stands now.' : 'This chat as it stands is its memory, and is kept as chapter 0.'} ${d.sceneCards ? 'Every chapter gets a narrator card of its own' : `${e(d.card || 'The card')} narrates its chapters`}, and each chapter opens on your map.</p>
            <p>This chat is unchanged otherwise and can go on being played. A chapter starts in a chat of its own and is told what happened here.</p>
            ${d.backup ? `<p class="dooms-atlas-start-note"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> A copy of the chat as it was is saved beside it as <strong>${e(d.backup)}</strong>.</p>` : ''}
            ${d.book ? `<p class="dooms-atlas-start-note"><i class="fa-solid fa-book" aria-hidden="true"></i> Where its people stand and what is left open are kept in the lorebook <strong>${e(d.book)}</strong>, in your Lore Library: an entry a person, yours to read and change.</p>` : ''}
            ${ledgerLine ? `<p class="dooms-atlas-start-note dooms-atlas-scenes-ledger-line"><i class="fa-solid fa-scroll" aria-hidden="true"></i> ${ledgerLine}</p>` : ''}
            <p>To start the first chapter, open a place on the map and press <strong>Start chapter 1 here</strong>.</p>
            <div class="dooms-atlas-setup-actions">
                <button type="button" class="dooms-atlas-btn is-primary" data-act="setup-close"><i class="fa-solid fa-map" aria-hidden="true"></i> <span>To the map</span></button>
            </div>
        </div>`;
    }
    const made = p.world && p.world.made;
    const warn = p.replaces ? `<p class="dooms-atlas-setup-error" role="alert">${e(world)} is already played as chapters${p.scenes ? ` (${p.scenes} played)` : ''}. Taking this chat replaces what it remembers with this chat as it stands; the chapters already played stay in its list.</p>` : '';
    if (step === 'review') {
        const w = read && typeof read === 'object' ? read : null;
        const from = !w || !choice ? ''
            : w.whole ? `Written from the whole chat: ${r.messages} messages in ${w.pages === 1 ? 'one request' : requests(w.pages)}.${w.skipped ? ` ${w.skipped} ${w.skipped === 1 ? 'part was skipped, so the record does not cover it.' : 'parts were skipped, so the record does not cover them.'}` : ''}${w.capped ? ' The chat is longer than is read: the read began part-way in.' : ''}`
            : 'Written from the last stretch of the chat only.';
        // The ledger (D198): Canon's own, read from the chat's start before the chat is taken, when asked for.
        const ledgerPart = ledgerLine ? `<p class="dooms-atlas-start-note dooms-atlas-scenes-ledger-line"><i class="fa-solid fa-scroll" aria-hidden="true"></i> ${ledgerLine}</p>${missed && canon ? `
                <label class="dooms-atlas-check"><input type="checkbox" class="dooms-atlas-scenes-ledger"${wantLedger ? ' checked' : ''} /> <span>Read ${missed === 1 ? 'that part' : `those ${missed} parts`} again for the ledger alone first (${requests(missed)} more)</span></label>
                <p class="dooms-atlas-start-note">An answer that was cut short, or that came back without its ledger, still gave its part of the record. Read again for the ledger alone, the answer is shorter.</p>` : ''}`
            : canon && r.pages >= 1 ? `<label class="dooms-atlas-check"><input type="checkbox" class="dooms-atlas-scenes-ledger"${wantLedger ? ' checked' : ''} /> <span>Read the whole chat into the ledger first (${requests(mode === 'once' ? 1 : r.pages)} more)</span></label>
                <p class="dooms-atlas-start-note">The ledger is Canon's list of what the story has established. As you played, it read only the latest messages every few replies; this reads the chat from its start, ${mode === 'once' ? 'in one request as the record was' : 'one request at a time with a bar for each'}, so the chapters are told what it holds.</p>`
            : !canon && choice ? '<p class="dooms-atlas-start-note dooms-atlas-scenes-nocanon">Canon is off, so this chat has no ledger of facts to read the chat into. The record above and where its people stand are what the chapters are told.</p>'
            : '';
        return `<div class="dooms-atlas-setup-card is-scenes">
            <h3>Check the story so far</h3>
            <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">What has happened so far (the first chapter is told this)</span>
                <textarea class="dooms-atlas-input dooms-atlas-setup-notes dooms-atlas-scenes-recap" maxlength="1500" placeholder="A few lines on where the story stands. It can be left empty.">${e(recap)}</textarea></label>
            ${from ? `<p class="dooms-atlas-start-note dooms-atlas-scenes-from">${from}</p>` : ''}
            ${continuityFieldsHtml(continuity, { next: 'the first chapter' })}
            ${ledgerPart}
            ${err}
            ${warn}
            ${p.replaces ? `<label class="dooms-atlas-check"><input type="checkbox" class="dooms-atlas-scenes-replace"${replace ? ' checked' : ''} /> <span>Replace what ${e(world)} remembers with this chat</span></label>` : ''}
            <div class="dooms-atlas-setup-actions">
                <button type="button" class="dooms-atlas-btn is-primary" data-act="scenes-go"${p.replaces && !replace ? ' disabled' : ''}><i class="fa-solid fa-clapperboard" aria-hidden="true"></i> <span>Start chapter 1</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="scenes-again"><i class="fa-solid fa-rotate" aria-hidden="true"></i> <span>${choice ? 'Read it again' : 'Write it again'}</span></button>
                ${close}
            </div>
        </div>`;
    }
    const worldLine = made
        ? `A world named <strong>${e(world)}</strong> is made for ${p.campaign ? `the campaign ${e(p.campaign.name)}` : 'this chat'}. It has no places of its own: your map and the places the story has named stay exactly as they are.`
        : p.story && p.story.made && p.story.others > 0 ? `<strong>${e(world)}</strong> is the world. This chat begins a story of its own there: the ${p.story.others === 1 ? 'story' : `${p.story.others} stories`} already played in ${e(world)} ${p.story.others === 1 ? 'is' : 'are'} not touched, and nothing of ${p.story.others === 1 ? 'it' : 'them'} is carried into this one.`
        : p.campaign && !p.replaces ? `<strong>${e(world)}</strong> is this story's world already.` : `<strong>${e(world)}</strong> is the world.`;
    const pick = choice ? `<fieldset class="dooms-atlas-scene-field dooms-atlas-scenes-reach-field">
            <legend class="dooms-atlas-card-label">How much of the chat the record is written from</legend>
            <label class="dooms-atlas-check"><input type="radio" name="dooms-atlas-scenes-reach" class="dooms-atlas-scenes-reach" value="parts"${mode !== 'once' && mode !== 'recent' ? ' checked' : ''} /> <span><strong>The whole chat, a part at a time</strong>: ${r.messages} messages in ${requests(r.pages)}, sent one after another, never together</span></label>
            ${r.pages > 1 ? `<label class="dooms-atlas-check"><input type="radio" name="dooms-atlas-scenes-reach" class="dooms-atlas-scenes-reach" value="once"${mode === 'once' ? ' checked' : ''} /> <span><strong>The whole chat in one request</strong>: about ${Number(r.tokens || 0).toLocaleString('en-US')} tokens at once, for a model that reads that much. If it cannot, the request fails and nothing is lost.</span></label>` : ''}
            <label class="dooms-atlas-check"><input type="radio" name="dooms-atlas-scenes-reach" class="dooms-atlas-scenes-reach" value="recent"${mode === 'recent' ? ' checked' : ''} /> <span><strong>Only its last stretch</strong>: one request, the last forty messages at most</span></label>
            ${r.capped ? `<p class="dooms-atlas-start-note">This chat is longer than ${requests(r.pages)} read: the whole-chat read begins part-way in, that many parts from its end.</p>` : ''}
        </fieldset>
        ${canon ? `<label class="dooms-atlas-check dooms-atlas-scenes-with-ledger-row${mode === 'recent' ? ' is-off' : ''}"><input type="checkbox" class="dooms-atlas-scenes-with-ledger"${withLedger ? ' checked' : ''}${mode === 'recent' ? ' disabled' : ''} /> <span><strong>Fill the ledger from the same requests</strong>: no second read of the chat</span></label>
        <p class="dooms-atlas-start-note">The ledger is Canon's list of what the story has established. Ticked, each request of a whole-chat read is asked for the facts of its part as well as the record, and they are written to the ledger as it goes. Unticked, the record is read alone, and the ledger can be read afterwards in as many requests again.</p>` : ''}` : '';
    return `<div class="dooms-atlas-setup-card is-scenes">
        <h3>Before chapter 1: read the story so far</h3>
        <p>A story played as chapters is many short chats instead of one long one. Every chapter starts fresh, on your map, knowing what happened before it.</p>
        <ul class="dooms-atlas-scenes-list">
            <li>${worldLine}</li>
            <li>${p.sceneCards ? 'Every chapter gets a narrator card of its own, with its openings as the card\'s greetings.' : `<strong>${e((p.card && p.card.name) || 'This chat\'s card')}</strong> narrates its chapters.`}</li>
            <li>This chat as it stands becomes its memory: the tracker, the inventory, the quests, the world, the canon, the hooks and the map.</li>
            <li>This chat is kept as chapter 0 and stays an ordinary chat you can go on playing.</li>
            <li>A copy of the chat as it is now is saved beside it first. If the copy cannot be saved, nothing is changed.</li>
        </ul>
        ${pick}
        ${warn}
        ${err}
        <div class="dooms-atlas-setup-actions">
            <button type="button" class="dooms-atlas-btn is-primary" data-act="scenes-prepare"><i class="fa-solid fa-feather" aria-hidden="true"></i> <span>Write the record of this chat so far</span></button>
            ${close}
        </div>
        <p class="dooms-atlas-start-note">${choice
        ? `Each request on the tracker's connection reads one part of the chat, oldest first, and carries on from the one before: a few lines on where the story stands, where the people in it stand and what it has left open${canon ? ', and with the box above ticked the facts that part established' : ''}. Only one request is ever out at a time. There is a bar for each request, the read can be stopped and taken up again, and you read and correct what it wrote before anything is changed.`
        : `One request on the tracker's connection reads the last forty messages${messages ? ` of ${messages}` : ''} and writes a few lines on where the story stands, where the people in it stand and what it has left open. You read and correct them before anything is changed.`}</p>
    </div>`;
}

// ─── World gen (D182): the panel, its picture, the names ───────────────────

const two = (n) => Math.round(n * 100) / 100;
const ringPath = (pts) => `M${pts.map(p => `${two(p[0])},${two(p[1])}`).join('L')}Z`;
const shapePath = (parts) => parts.map(part => part.map(ringPath).join('')).join('');
const LAND_TINTS = Object.freeze(['#d9c08a', '#c3cd96', '#e0b79a', '#c9c3ae', '#d6d195', '#cdb694', '#bfd0b0', '#e3cfa0', '#c0c890', '#dcc0a8', '#cfd6b4', '#e6c896']);

/**
 * A planned world as a small picture (D182): the sea, the land, each
 * region's land in a tint of its own with its name, the forests, lakes
 * and peaks, and a dot for every place that keeps its spot. An SVG in
 * the world's own units; the sheet's stylesheet colours it.
 * @param {object} plan  planWorldGen()
 */
export function worldPreviewSvg(plan) {
    if (!plan || !plan.world) return '';
    const w = plan.world;
    const b = w.bounds;
    const font = two((b.maxX - b.minX) / 46);
    const lands = plan.lands.map((l, i) => `<path class="dooms-wg-land${l.added ? ' is-added' : ''}" fill="${LAND_TINTS[i % LAND_TINTS.length]}" fill-rule="evenodd" d="${shapePath(l.parts)}"/>`).join('');
    const peaks = w.peaks.map(p => `<path class="dooms-wg-peak${p.snowy ? ' is-capped' : ''}" d="M${p.lines[0].map(q => `${two(q[0])},${two(q[1])}`).join('L')}"/>`).join('');
    const rivers = (w.rivers || []).map(r => `<path class="dooms-wg-river${r.big ? ' is-big' : ''}" d="M${r.points.map(q => `${two(q[0])},${two(q[1])}`).join('L')}"/>`).join('');
    const clime = (list, name) => (list && list.length ? `<path class="dooms-wg-clime is-${name}" fill-rule="evenodd" d="${shapePath(list)}"/>` : '');
    const names = plan.lands.map(l => `<text class="dooms-wg-name${l.added ? ' is-added' : ''}" x="${two(l.x)}" y="${two(l.y + font * 1.25)}" font-size="${font}" text-anchor="middle">${e(l.label)}</text>`).join('');
    const dots = [
        ...plan.lands.map(l => `<circle class="dooms-wg-region${l.added ? ' is-added' : ''}" cx="${two(l.x)}" cy="${two(l.y)}" r="${two(font * 0.3)}"/>`),
        ...plan.kept.filter(k => !k.region).map(k => `<circle class="dooms-wg-place" cx="${two(k.x)}" cy="${two(k.y)}" r="${two(font * 0.22)}"><title>${e(k.label)}</title></circle>`),
    ].join('');
    return `<svg class="dooms-atlas-worldgen-map" viewBox="${two(b.minX)} ${two(b.minY)} ${two(b.maxX - b.minX)} ${two(b.maxY - b.minY)}" role="img" aria-label="The world these choices make" preserveAspectRatio="xMidYMid meet">
        <path class="dooms-wg-shallows" fill-rule="evenodd" d="${shapePath(w.coasts)}"/>
        <path class="dooms-wg-wild" fill-rule="evenodd" d="${shapePath(w.coasts)}"/>
        ${lands}
        ${clime(w.deserts, 'desert')}${clime(w.snows, 'snow')}${clime(w.swamps, 'swamp')}
        <path class="dooms-wg-forest" fill-rule="evenodd" d="${shapePath(w.forests)}"/>
        ${rivers}
        <path class="dooms-wg-lake" fill-rule="evenodd" d="${shapePath(w.lakes)}"/>
        ${peaks}
        <path class="dooms-wg-coast" fill-rule="evenodd" d="${shapePath(w.coasts)}"/>
        ${dots}${names}
    </svg>`;
}

/**
 * The picture in World gen's panel with the line under it: the world the
 * choices make, its landmasses, its size at the map's scale, its regions.
 * Drawn again by itself when a choice changes, so the choices keep the
 * focus and a click on a button is not lost to a redraw.
 */
export function worldGenFigureHtml({ plan = null, reach = '' } = {}) {
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const added = plan ? plan.added.length : 0;
    const caption = plan
        ? `${count(plan.world.masses.length, 'landmass', 'landmasses')} · ${e(reach)} · ${count(plan.lands.length, 'region', 'regions')}${added && plan.lands.length > added ? ` (${added} new)` : ''}${plan.unplaced ? ` · ${count(plan.unplaced, 'thing waits', 'things wait')} to be put down again` : ''}`
        : 'Type a seed, or press Roll again.';
    return `${plan ? worldPreviewSvg(plan) : '<div class="dooms-atlas-worldgen-none">No world yet</div>'}<figcaption>${caption}</figcaption>`;
}

/**
 * World gen's panel (D182): the shape, the size, how many regions to add,
 * the seed with Roll again, what becomes of the things already on the
 * map (kept where they are, or back to the list), and the world those
 * choices make, drawn beside them. Nothing changes until Use this world.
 * @param {object} o
 * @param {{ had: boolean, regions: number, places: number, waitingRegions: number, standIns: number }} o.state  what stands on the map (worldGenState)
 * @param {object|null} o.plan   planWorldGen() for the choices
 * @param {string} o.reach       the world's size in words ("about 960 by 660 miles")
 */
export function atlasWorldGenHtml({ shape = 'pangea', size = 'medium', seed = '', regions = WORLD_REGIONS.default, mode = 'keep', state = {}, plan = null, reach = '', error = '' } = {}) {
    const st = { had: false, regions: 0, places: 0, waitingRegions: 0, standIns: 0, ...state };
    const err = error ? `<p class="dooms-atlas-setup-error" role="alert">${e(error)}</p>` : '';
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const shapes = WORLD_SHAPES.map(sh => `<label><input type="radio" name="dooms-atlas-wg-shape" value="${sh.id}"${sh.id === shape ? ' checked' : ''} /> <span><strong>${e(sh.label)}</strong> · ${e(sh.hint)}</span></label>`).join('');
    const sizes = Object.entries(WORLD_SIZES).map(([id, sz]) => `<label><input type="radio" name="dooms-atlas-wg-size" value="${id}"${id === size ? ' checked' : ''} /> <span>${e(sz.label)}</span></label>`).join('');
    const onMap = st.regions + st.places;
    const what = [st.regions ? count(st.regions, 'region', 'regions') : '', st.places ? count(st.places, 'place', 'places') : ''].filter(Boolean).join(' and ');
    const modes = onMap ? `<fieldset class="dooms-atlas-setup-reach"><legend class="dooms-atlas-card-label">What is on this map now</legend>
            <label><input type="radio" name="dooms-atlas-wg-mode" value="keep"${mode !== 'clean' ? ' checked' : ''} /> <span><strong>Build the world around it</strong> · The ${what} on this map ${onMap === 1 ? 'keeps its spot' : 'keep their spots'}: land is made under ${onMap === 1 ? 'it' : 'each'}${st.regions ? `, and ${st.regions === 1 ? 'the region holds' : 'each region holds'} the land about it` : ''}.</span></label>
            <label><input type="radio" name="dooms-atlas-wg-mode" value="clean"${mode === 'clean' ? ' checked' : ''} /> <span><strong>Start clean</strong> · ${onMap === 1 ? 'It goes' : 'They go'} back to the list on the left, to be put down again on the new world. What is inside a region stays inside it.</span></label>
        </fieldset>` : '';
    const own = st.regions + st.waitingRegions;
    return `<div class="dooms-atlas-setup-card is-worldgen">
        <h3>${st.had ? 'Change the world' : 'Generate a world'}</h3>
        <p>The land first: sea and coasts, mountains, rivers and lakes, forests, deserts, snow and marsh, made here in a moment from a seed, with no AI request. Your regions and places are then put on it. A region holds the land around where it stands, its borders tending along the mountains and the rivers: move a region and its borders follow.</p>
        <div class="dooms-atlas-worldgen">
            <div class="dooms-atlas-worldgen-form">
                <fieldset class="dooms-atlas-setup-reach"><legend class="dooms-atlas-card-label">Shape</legend>${shapes}</fieldset>
                <fieldset class="dooms-atlas-worldgen-sizes"><legend class="dooms-atlas-card-label">Size</legend>${sizes}</fieldset>
                <label class="dooms-atlas-field dooms-atlas-worldgen-count"><span class="dooms-atlas-card-label">Regions to add</span>
                    <input type="number" class="dooms-atlas-input dooms-atlas-wg-regions" min="${WORLD_REGIONS.min}" max="${WORLD_REGIONS.max}" step="1" value="${attr(regions)}" aria-label="Regions to add" /></label>
                <p class="dooms-atlas-start-note">${own ? `Your ${count(own, 'region keeps its name', 'regions keep their names')}. ` : ''}New regions come under plain names ("Northern Highlands") and are not canon: you rename them, or the AI names them from your lore after.${st.standIns ? ` The ${count(st.standIns, 'region', 'regions')} the last world gen added that nobody named or filled ${st.standIns === 1 ? 'is' : 'are'} replaced.` : ''}</p>
                <div class="dooms-atlas-worldgen-seed">
                    <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">Seed</span>
                        <input type="text" class="dooms-atlas-input dooms-atlas-wg-seed" maxlength="40" value="${attr(seed)}" autocomplete="off" spellcheck="false" aria-label="Seed" /></label>
                    <button type="button" class="dooms-atlas-btn" data-act="worldgen-roll" title="Another world of the same shape and size"><i class="fa-solid fa-dice" aria-hidden="true"></i> <span>Roll again</span></button>
                </div>
                <p class="dooms-atlas-start-note">The same seed makes the same world, on any machine.</p>
                ${modes}
            </div>
            <figure class="dooms-atlas-worldgen-preview">${worldGenFigureHtml({ plan, reach })}</figure>
        </div>
        <div class="dooms-atlas-worldgen-error">${err}</div>
        <div class="dooms-atlas-setup-actions">
            <button type="button" class="dooms-atlas-btn is-primary" data-act="worldgen-apply"${plan ? '' : ' disabled'}><i class="fa-solid fa-check" aria-hidden="true"></i> <span>Use this world</span></button>
            ${st.had ? '<button type="button" class="dooms-atlas-btn" data-act="worldgen-remove" title="Take the generated world away: the map draws its land around its places again. Your regions and places are kept."><i class="fa-solid fa-eraser" aria-hidden="true"></i> <span>Remove the world</span></button>' : ''}
            <button type="button" class="dooms-atlas-btn" data-act="setup-close">Cancel</button>
        </div>
    </div>`;
}

/**
 * Naming the lands (D186): asked for, being asked, and the names to
 * check: each beside the plain name it replaces, to be changed or left
 * out before any is used.
 * @param {object} o
 * @param {'ask'|'busy'|'review'} o.step
 * @param {number} o.count   the lands that still carry a plain name
 * @param {Array<{ id: string, was: string, name: string, note: string }>} o.names
 */
export function atlasNamesHtml({ step = 'ask', count = 0, wish = '', names = [], error = '' } = {}) {
    const err = error ? `<p class="dooms-atlas-setup-error" role="alert">${e(error)}</p>` : '';
    const lands = count === 1 ? 'land' : 'lands';
    if (step === 'busy') return `<div class="dooms-atlas-setup-card is-busy"><h3>Naming the lands</h3><p>Asking for ${count === 1 ? 'a name' : `${count} names`} that fit the world…</p><div class="dooms-atlas-setup-bar" role="progressbar"><span style="width: 55%"></span></div><p class="dooms-atlas-start-note">Nothing is renamed until you press Use these names.</p></div>`;
    if (step === 'review') {
        const row = (n) => `<li class="dooms-atlas-fill-row is-region dooms-atlas-name-row" data-id="${attr(n.id)}">
                <input type="text" class="dooms-atlas-input" data-field="name" maxlength="80" value="${attr(n.name)}" aria-label="Name for ${attr(n.was)}" />
                <button type="button" class="dooms-atlas-icon-btn" data-act="names-remove" data-id="${attr(n.id)}" title="Leave ${attr(n.was)} as it is" aria-label="Leave ${attr(n.was)} as it is"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
                <p class="dooms-atlas-fill-note"><span class="dooms-atlas-name-was">was ${e(n.was)}</span>${n.note ? ` · ${e(n.note)}` : ''}</p>
            </li>`;
        return `<div class="dooms-atlas-setup-card is-review">
            <h3>Names for the lands</h3>
            <p>${names.length} ${names.length === 1 ? 'name' : 'names'} to check. Change what you like, leave out what does not fit. The lands stay <strong>not canon</strong> (a dashed border) until you make them so; any of them can be renamed later from its card.</p>
            ${err}
            <ul class="dooms-atlas-setup-list">${names.map(row).join('')}</ul>
            <div class="dooms-atlas-setup-actions">
                <button type="button" class="dooms-atlas-btn is-primary" data-act="names-apply"${names.length ? '' : ' disabled'}><i class="fa-solid fa-check" aria-hidden="true"></i> <span>Use ${names.length === 1 ? 'this name' : `these ${names.length} names`}</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="names-again"><i class="fa-solid fa-rotate" aria-hidden="true"></i> <span>Ask again</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="setup-close">Cancel</button>
            </div>
        </div>`;
    }
    return `<div class="dooms-atlas-setup-card">
        <h3>Name the lands</h3>
        <p>${count} ${lands} of this world still ${count === 1 ? 'carries' : 'carry'} a plain name. One request on the tracker's connection names ${count === 1 ? 'it' : 'them'} from the world's lore and the card: each name to fit the land's ground, where it lies and what it borders. You check the names before any is used.</p>
        <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">What should the names be like? (optional)</span>
            <textarea class="dooms-atlas-input dooms-atlas-names-wish" maxlength="600" rows="3" placeholder="&quot;Old Norse sounding.&quot; &quot;The north is the Empire's; the south is free cities.&quot; Leave empty to go by the lore.">${e(wish)}</textarea></label>
        ${err}
        <div class="dooms-atlas-setup-actions">
            <button type="button" class="dooms-atlas-btn is-primary" data-act="names-draft"${count ? '' : ' disabled'}><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> <span>Suggest names</span></button>
            <button type="button" class="dooms-atlas-btn" data-act="setup-close">Cancel</button>
        </div>
    </div>`;
}

/**
 * Filling out a map (D160, D166), in the set-up's panel: what to add
 * (places on this map, or regions around it), what the player wants more
 * of and how many; the wait; the suggestions to keep or leave out.
 * @param {object} o
 * @param {'ask'|'busy'|'review'} o.step
 * @param {string} o.mapLabel   the map being filled ("Hask", or the world's name for the top map)
 * @param {string[]} o.options  what this map can be filled with: 'places', 'regions' (fillOptions)
 * @param {'places'|'regions'} o.what
 * @param {boolean} o.homeNeeded  regions here means the map's own places go inside a home region first
 * @param {string} o.home       that region's name, as drafted (the review lets the player change it)
 * @param {number} o.homeHolds  how many places go inside it
 * @param {string} o.wish
 * @param {number} o.count
 * @param {Array} o.places      parseFill's places
 * @param {string} o.error
 */
export function atlasFillHtml({ step = 'ask', mapLabel = 'this map', options = ['places'], what = 'places', homeNeeded = false, home = '', homeHolds = 0, wish = '', count = 8, places = [], error = '' } = {}) {
    const err = error ? `<p class="dooms-atlas-setup-error" role="alert">${e(error)}</p>` : '';
    const regions = what === 'regions';
    const noun = (n) => (regions ? (n === 1 ? 'region' : 'regions') : (n === 1 ? 'place' : 'places'));
    if (step === 'busy') return `<div class="dooms-atlas-setup-card is-busy"><h3>Filling out ${e(mapLabel)}</h3><p>${regions ? 'Asking for the lands that lie around…' : 'Asking for places that belong here…'}</p><div class="dooms-atlas-setup-bar" role="progressbar"><span style="width: 55%"></span></div><p class="dooms-atlas-start-note">Nothing is added until you press Add.</p></div>`;
    if (step === 'review') {
        const kinds = (cur) => ATLAS_KINDS.filter(k => k.id !== 'region').map(k => `<option value="${k.id}"${k.id === cur ? ' selected' : ''}>${e(k.label)}</option>`).join('');
        const row = (p) => `<li class="dooms-atlas-fill-row${regions ? ' is-region' : ''}" data-key="${attr(p.key)}">
                <input type="text" class="dooms-atlas-input" data-field="name" maxlength="80" value="${attr(p.name)}" aria-label="Name" />
                ${regions ? '' : `<select class="dooms-atlas-input" data-field="kind" aria-label="Kind">${kinds(p.kind)}</select>`}
                <button type="button" class="dooms-atlas-icon-btn" data-act="fill-remove" data-key="${attr(p.key)}" title="Leave ${attr(p.name)} out" aria-label="Leave ${attr(p.name)} out"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
                <p class="dooms-atlas-fill-note">${e(p.note)}</p>
            </li>`;
        const homeRow = regions && homeNeeded ? `<label class="dooms-atlas-field dooms-atlas-fill-home-row"><span class="dooms-atlas-card-label">The region ${homeHolds === 1 ? 'the place' : `the ${homeHolds} places`} on this map ${homeHolds === 1 ? 'goes' : 'go'} inside (rename it as you like)</span>
                <input type="text" class="dooms-atlas-input dooms-atlas-fill-home" maxlength="80" value="${attr(home)}" aria-label="The home region's name" /></label>` : '';
        return `<div class="dooms-atlas-setup-card is-review">
            <h3>${regions ? `Regions around ${e(homeNeeded ? (home || 'these places') : mapLabel)}` : `Suggestions for ${e(mapLabel)}`}</h3>
            <p>${places.length} ${noun(places.length)} the story has not named. Keep what fits, rename it, leave the rest out. They go on the map marked as <strong>not canon</strong> (a dashed ${regions ? 'border' : 'ring'}): yours to edit, make canon or delete later${regions ? ', and each one borders its neighbours' : ', and nothing already on the map moves'}.</p>
            ${err}
            ${homeRow}
            <ul class="dooms-atlas-setup-list">${places.map(row).join('')}</ul>
            <div class="dooms-atlas-setup-actions">
                <button type="button" class="dooms-atlas-btn is-primary" data-act="fill-apply"${places.length ? '' : ' disabled'}><i class="fa-solid fa-check" aria-hidden="true"></i> <span>Add ${places.length === 1 ? 'it' : `these ${places.length}`} to the map</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="fill-again"><i class="fa-solid fa-rotate" aria-hidden="true"></i> <span>Ask again</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="setup-close">Cancel</button>
            </div>
        </div>`;
    }
    const choice = (id, title, text) => `<label><input type="radio" name="dooms-atlas-fill-what" value="${id}"${id === what ? ' checked' : ''} /> <span><strong>${title}</strong> · ${text}</span></label>`;
    const regionText = `lands with borders that lie around ${homeNeeded ? 'this one' : 'the ones here'}, each bordering its neighbours.${homeNeeded ? ` The ${homeHolds === 1 ? 'place' : `${homeHolds} places`} on this map ${homeHolds === 1 ? 'goes' : 'go'} inside a region of ${homeHolds === 1 ? 'its' : 'their'} own first (the AI names it; you can rename it), and this map becomes the map of the regions.` : ''}`;
    const whatField = options.length > 1
        ? `<fieldset class="dooms-atlas-setup-reach"><legend class="dooms-atlas-card-label">What to add</legend>
            ${options.includes('places') ? choice('places', 'Places on this map', 'towns, landmarks, wilds and the like, around the ones already here.') : ''}
            ${options.includes('regions') ? choice('regions', 'Neighbouring regions', regionText) : ''}
        </fieldset>`
        : (options[0] === 'regions' ? `<p class="dooms-atlas-start-note">This is a map of regions: what is added are ${regionText}</p>` : '');
    return `<div class="dooms-atlas-setup-card">
        <h3>Fill out ${e(mapLabel)}</h3>
        <p>The AI adds what plausibly belongs here, around what is already on the map, so there is more to explore. They are suggestions the story has not named: you check them first, and they go on the map marked as not canon.</p>
        ${whatField}
        <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">What do you want more of? (optional)</span>
            <textarea class="dooms-atlas-input dooms-atlas-fill-wish" maxlength="600" rows="3" placeholder="&quot;A rough quarter to the east with a fighting pit.&quot; &quot;Cold uplands to the north, a marsh to the south.&quot; Leave empty for a bit of everything.">${e(wish)}</textarea></label>
        <label class="dooms-atlas-scale-pick">How many <select class="dooms-atlas-fill-count dooms-atlas-scale-select" aria-label="How many to add">${FILL_COUNTS.map(n => `<option value="${n}"${n === Number(count) ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
        ${err}
        <div class="dooms-atlas-setup-actions">
            <button type="button" class="dooms-atlas-btn is-primary" data-act="fill-draft"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> <span>Suggest</span></button>
            <button type="button" class="dooms-atlas-btn" data-act="setup-close">Cancel</button>
        </div>
    </div>`;
}

/** A kind's switch: the icon, the name, the count; struck through while off. */
function kindHtml(k, off) {
    return `<button type="button" class="dooms-atlas-kind kind-${attr(k.id)}${off ? ' is-off' : ''}" data-act="kind" data-kind="${attr(k.id)}" aria-pressed="${off ? 'false' : 'true'}" title="${off ? 'Show' : 'Hide'} ${attr(k.label.toLowerCase())}">
        <span class="dooms-atlas-kind-icon"><i class="fa-solid ${attr(k.icon)}" aria-hidden="true"></i></span>
        <span class="dooms-atlas-kind-label">${e(k.label)}</span>
        <span class="dooms-atlas-kind-count">${k.count}</span>
    </button>`;
}

const hereChip = '<span class="dooms-atlas-here" title="The party is here">You are here</span>';
const peopleChip = (m) => (m.people && m.people.length ? `<span class="dooms-atlas-row-people" title="${attr(m.people.join(', '))}"><i class="fa-solid fa-user" aria-hidden="true"></i> ${m.people.length}</span>` : '');

/**
 * The tray (D145): what is not on the map yet. A row is dragged onto the
 * map, or tapped and then the map is tapped (`armed` is the row waiting
 * for that tap); its bin deletes it for good. Place all puts every one
 * where the layout proposes.
 */
export function atlasTrayHtml({ tray = [], armed = '', layerLabel = '' } = {}) {
    if (!tray.length) return '';
    const row = (m) => {
        const k = kindOf(m.kind);
        const rooms = m.rooms && m.rooms.length ? ` title="${attr(`${m.label}: ${m.rooms.join(', ')}`)}"` : ` title="${attr(m.label)}"`;
        return `<li class="dooms-atlas-tray-row kind-${attr(m.kind)}${armed === m.id ? ' is-armed' : ''}" draggable="true" data-id="${attr(m.id)}">
            <button type="button" class="dooms-atlas-row" data-act="arm" data-id="${attr(m.id)}"${rooms}>
                <i class="fa-solid ${attr(k.icon)}" aria-hidden="true"></i><span class="dooms-atlas-row-name">${e(m.label)}</span>${m.player ? hereChip : ''}${m.holds ? `<span class="dooms-atlas-row-people" title="${m.holds} ${m.holds === 1 ? 'place' : 'places'} inside"><i class="fa-solid fa-door-open" aria-hidden="true"></i> ${m.holds}</span>` : ''}${peopleChip(m)}
            </button>
            <button type="button" class="dooms-atlas-icon-btn" data-act="delete" data-id="${attr(m.id)}" title="Delete ${attr(m.label)}: it will not come back when the story names it again" aria-label="Delete ${attr(m.label)}"><i class="fa-solid fa-trash-can" aria-hidden="true"></i></button>
        </li>`;
    };
    const here = tray.filter(m => m.here !== false);
    const loose = tray.filter(m => m.here === false);
    return `<section class="dooms-atlas-tray" aria-label="Not on the map yet">
        ${here.length ? `<div class="dooms-atlas-tray-head">
            <span class="dooms-atlas-group-head">${layerLabel ? `In ${e(layerLabel)}, not placed` : 'Not on the map yet'} · ${here.length}</span>
            <button type="button" class="dooms-atlas-link" data-act="place-all" title="Put every one of these on the map at a free spot; you can move them after">Place all</button>
        </div>` : ''}
        <p class="dooms-atlas-tray-help">Drag a place onto the map, or tap it and then tap the map.</p>
        ${here.length ? `<ul>${here.map(row).join('')}</ul>` : ''}
        ${loose.length ? `<div class="dooms-atlas-tray-head"><span class="dooms-atlas-group-head">On no map yet · ${loose.length}</span></div><p class="dooms-atlas-tray-help">Put one on this map and it belongs ${layerLabel ? `inside ${e(layerLabel)}` : 'here'}.</p><ul>${loose.map(row).join('')}</ul>` : ''}
    </section>`;
}

/**
 * The list under the kinds: the markers the search and the switches
 * leave, under their regions, each a way to its spot on the map.
 */
export function atlasResultsHtml({ markers = [], query = '', hidden = [], all = [], layer = '' } = {}) {
    const shown = filterMarkers(markers, { query, hidden });
    // A search reaches the other maps too (D156): a match there goes to its map.
    const far = query ? filterMarkers(all.filter(m => m.placed && m.layer !== layer), { query }) : [];
    if (!shown.length && !far.length) return `<p class="dooms-atlas-none">${query ? 'Nothing on any map matches.' : (markers.length ? 'Every kind is switched off.' : 'Nothing is on this map yet.')}</p>`;
    const row = (m, elsewhere) => {
        const k = kindOf(m.kind);
        return `<li><button type="button" class="dooms-atlas-row kind-${attr(m.kind)}${m.visited || elsewhere ? ' is-visited' : ''}" data-act="goto" data-id="${attr(m.id)}"${elsewhere ? ` data-layer="${attr(m.layer)}"` : ''} title="Show ${attr(m.label)} on ${elsewhere ? `the map of ${attr(m.layerLabel || 'the world')}` : 'the map'}">
            <i class="fa-solid ${attr(k.icon)}" aria-hidden="true"></i><span class="dooms-atlas-row-name${m.loose ? ' is-loose' : ''}"${m.loose ? ' title="Not canon"' : ''}>${e(m.label)}</span>${m.player ? hereChip : ''}${m.holds ? `<span class="dooms-atlas-row-people" title="${m.holds} ${m.holds === 1 ? 'place' : 'places'} inside"><i class="fa-solid fa-door-open" aria-hidden="true"></i> ${m.holds}</span>` : ''}${elsewhere ? `<span class="dooms-atlas-row-people">${e(m.layerLabel || 'top map')}</span>` : peopleChip(m)}
        </button></li>`;
    };
    return `${shown.length ? `<section class="dooms-atlas-group"><ul>${shown.map(m => row(m, false)).join('')}</ul></section>` : ''}${far.length ? `<section class="dooms-atlas-group"><span class="dooms-atlas-group-head">On other maps</span><ul>${far.map(m => row(m, true)).join('')}</ul></section>` : ''}`;
}

/**
 * The clean-up pass (D155): the button that asks for it, and what it
 * proposed, each to be approved or passed over.
 * @param {{ busy: boolean, items: Array, error: string, asked: boolean }|null} tidy
 */
export function atlasTidyHtml(tidy, { count = 0, canGroup = false, top = false, world = null, toName = 0 } = {}) {
    const t = tidy || { busy: false, items: [], error: '', asked: false };
    // World gen (D182) is the top map's: the land made first, before anything is put on it. Naming its lands (D186) is one request.
    const gen = top ? `<button type="button" class="dooms-atlas-btn" data-act="worldgen" title="${world ? 'Make the world again: another shape, another seed, or take it away. Your regions and places are kept.' : 'Make the land first: sea and coasts, mountains, rivers and lakes, forests, deserts, snow and marsh, from a seed, in a moment and with no AI request. Then your regions and places are put on it.'}"><i class="fa-solid fa-earth-europe" aria-hidden="true"></i> <span>${world ? 'Change the world' : 'Generate a world'}</span></button>` : '';
    const names = top && world && toName ? `<button type="button" class="dooms-atlas-btn" data-act="names" title="Ask the AI to name the ${toName === 1 ? 'land' : `${toName} lands`} that still ${toName === 1 ? 'has' : 'have'} a plain name, from the world's lore, each to fit its ground and its neighbours. You check the names first."><i class="fa-solid fa-signature" aria-hidden="true"></i> <span>Name the lands · ${toName}</span></button>` : '';
    const setup = `${gen}${names}<button type="button" class="dooms-atlas-btn" data-act="setup" title="Draft this world's places with the AI, from your notes, the lore and the chat: what is inside what, placed for you. You check the draft first; applying it replaces this chat's map."><i class="fa-solid fa-compass-drafting" aria-hidden="true"></i> <span>Set up this world</span></button>`;
    const fill = `<button type="button" class="dooms-atlas-btn" data-act="fill" title="Add places that plausibly belong on this map, around the ones already here. You check them first; they go on the map marked as not canon, and nothing already there moves."><i class="fa-solid fa-seedling" aria-hidden="true"></i> <span>Fill out this map</span></button>`;
    const group = canGroup ? `<button type="button" class="dooms-atlas-btn" data-act="group" title="Put the places on this map inside a new region that stands where they stood: a land with borders you can click to enter. Each place keeps its spot, on the region's own map. Regions already here stay as its neighbours."><i class="fa-solid fa-object-group" aria-hidden="true"></i> <span>Group into a region</span></button>` : '';
    if (count < 2 && !t.items.length) return `<section class="dooms-atlas-tidy"><div class="dooms-atlas-tidy-buttons">${setup}${fill}${group}</div></section>`;
    const item = (x, i) => `<li class="dooms-atlas-tidy-item is-${attr(x.kind)}">
            <span class="dooms-atlas-tidy-text">${x.kind === 'merge' ? `Merge <strong>${e(x.label)}</strong> into <strong>${e(x.toLabel)}</strong>` : `Delete <strong>${e(x.label)}</strong>`}${x.why ? `<span class="dooms-atlas-tidy-why">${e(x.why)}</span>` : ''}</span>
            <button type="button" class="dooms-atlas-icon-btn is-yes" data-act="tidy-yes" data-i="${i}" title="Do it" aria-label="Do it"><i class="fa-solid fa-check" aria-hidden="true"></i></button>
            <button type="button" class="dooms-atlas-icon-btn" data-act="tidy-no" data-i="${i}" title="Leave it as it is" aria-label="Leave it as it is"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        </li>`;
    const body = t.items.length
        ? `<ul>${t.items.map(item).join('')}</ul><div class="dooms-atlas-tidy-all"><button type="button" class="dooms-atlas-link" data-act="tidy-all">Do all ${t.items.length}</button><button type="button" class="dooms-atlas-link" data-act="tidy-none">Leave them all</button></div>`
        : (t.error ? `<p class="dooms-atlas-none is-error">${e(t.error)}</p>` : (t.asked && !t.busy ? '<p class="dooms-atlas-none">Nothing to tidy: no duplicates were found.</p>' : ''));
    return `<section class="dooms-atlas-tidy" aria-label="Set up and clean up the places">
        <div class="dooms-atlas-tidy-buttons">${setup}${fill}${group}<button type="button" class="dooms-atlas-btn" data-act="tidy"${t.busy ? ' disabled' : ''} title="Ask the AI to look over the places for duplicates and things that are not places. It only proposes: you approve each one."><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> <span>${t.busy ? 'Looking them over…' : 'Clean up with AI'}</span></button></div>
        ${body}
    </section>`;
}

/** What was deleted, folded away: each can be brought back. */
function deletedHtml(deleted) {
    if (!deleted.length) return '';
    return `<details class="dooms-atlas-deleted"><summary>Deleted · ${deleted.length}</summary><ul>${deleted.map(d => `<li><span class="dooms-atlas-row-name">${e(d.label)}</span><button type="button" class="dooms-atlas-link" data-act="restore" data-id="${attr(d.id)}">Restore</button></li>`).join('')}</ul></details>`;
}

/** The Places tab: the tray, the search, Show all and Hide all, the visited count, the kinds, the list, the scale, what was deleted. */
export function atlasPlacesHtml({ markers = [], tray = [], deleted = [], query = '', hidden = [], armed = '', scale = 'town', tidy = null, all = [], layer = '', layerLabel = '', ground = 'country', world = null, toName = 0 } = {}) {
    const counts = kindCounts(markers);
    const off = new Set(hidden);
    const visited = markers.filter(m => m.visited).length;
    const scales = Object.entries(ATLAS_SCALES).map(([id, s]) => `<option value="${id}"${id === scale ? ' selected' : ''}>${e(s.label)}</option>`).join('');
    return `${atlasTrayHtml({ tray, armed, layerLabel })}
        ${atlasTidyHtml(tidy, { count: all.length || markers.length + tray.length, canGroup: markers.some(m => m.kind !== 'region'), top: !layer, world, toName })}
        ${markers.some(m => m.kind === 'region') && markers.some(m => m.kind !== 'region') ? '<p class="dooms-atlas-mixed"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> This map has regions and places side by side. <strong>Group into a region</strong> puts the places inside a land of their own, so every land borders its neighbours and no place is left between them.</p>' : ''}
        <div class="dooms-atlas-search">
            <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
            <input type="search" class="dooms-atlas-query" placeholder="Search every map" aria-label="Search places and people on every map" value="${attr(query)}" autocomplete="off" />
        </div>
        <div class="dooms-atlas-switches">
            <button type="button" class="dooms-atlas-link" data-act="kinds-on">Show all</button>
            <button type="button" class="dooms-atlas-link" data-act="kinds-off">Hide all</button>
            <span class="dooms-atlas-visited" title="Places on the map the story has been to">${markers.length ? `Visited ${visited} of ${markers.length}` : ''}</span>
        </div>
        <div class="dooms-atlas-kinds">${counts.map(k => kindHtml(k, off.has(k.id))).join('')}</div>
        <div class="dooms-atlas-results">${atlasResultsHtml({ markers, query, hidden, all, layer })}</div>
        <label class="dooms-atlas-scale-pick" title="How far apart the places on this map are: it sets its distances and travel times. Every map has its own.">This map is of <select class="dooms-atlas-scale-select" aria-label="What this map is of">${scales}</select></label>
        ${world
        ? `<p class="dooms-atlas-scale-pick dooms-atlas-world-line" title="This map is drawn on a generated world: its land, sea, mountains, rivers, lakes, forests and climates come from the seed.">The ground is a generated world: ${e((WORLD_SHAPES.find(sh => sh.id === world.shape) || { label: 'a world' }).label)}, seed <code>${e(world.seed)}</code>. <button type="button" class="dooms-atlas-link" data-act="worldgen">Change</button></p>`
        : `<label class="dooms-atlas-scale-pick" title="What the empty space of this map is. Every map has its own.">The ground is <select class="dooms-atlas-ground-select" aria-label="What the empty space of this map is">${ATLAS_GROUNDS.map(g => `<option value="${g.id}"${g.id === ground ? ' selected' : ''}>${e(g.label)}</option>`).join('')}</select></label>`}
        ${deletedHtml(deleted)}`;
}

/**
 * The campaign at the head of the sidebar (D213): the Lore Library's
 * active campaign, switched here as it is there; the world it is attached
 * to, with the way to change it; and a word when what is shown, or the
 * chat in front, is another world's.
 * @param {{ list: Array<{ id: string, name: string, world: object|null }>, now: { id: string, name: string }|null, world: { id: string, name: string }|null, busy?: boolean, notice?: { text: string, actions: Array<{ act: string, id?: string, label: string, title?: string }> }|null }|null} c
 */
export function atlasCampaignRowHtml(c) {
    if (!c) return '';
    const list = Array.isArray(c.list) ? c.list : [];
    const now = c.now || null;
    const off = c.busy ? ' disabled' : '';
    const options = `${now ? '' : '<option value="" selected disabled>No campaign is on</option>'}${list.map(x => `<option value="${attr(x.id)}"${now && x.id === now.id ? ' selected' : ''}>${e(x.name || x.id)}${x.world ? '' : ' (no world yet)'}</option>`).join('')}`;
    const select = list.length
        ? `<label class="dooms-atlas-world-pick" title="The Lore Library's active campaign. The Atlas shows its world, the way your characters follow it. Switching here switches it everywhere: its lorebooks, and its versions of the characters."><span class="dooms-atlas-card-label">Campaign</span>
                <select class="dooms-atlas-campaign-select" aria-label="The Lore Library's active campaign"${off}>${options}</select></label>`
        : '';
    const world = now && c.world
        ? `<p class="dooms-atlas-campaign-world"><span class="dooms-atlas-card-label">World</span> <span class="dooms-atlas-campaign-world-name">${e(c.world.name)}</span> <button type="button" class="dooms-atlas-link" data-act="world-change" title="Point ${attr(now.name)} at another world of yours, in case of a mix-up. The world it has now keeps its chapters and its memory."${off}>Change</button></p>`
        : '';
    // The world's stories (D216), where it has more than one: each has its own scenes and its own memory.
    const stories = Array.isArray(c.stories) ? c.stories : [];
    const story = now && c.world && stories.length > 1
        ? `<label class="dooms-atlas-world-pick" title="This world has more than one story. Each has its own chapters, its own date, people, news, quests and ledger; they share the world as it is built. The Atlas shows the story of the chat in front, else the one played last."><span class="dooms-atlas-card-label">Story</span>
                <select class="dooms-atlas-story-select" aria-label="Which story of this world the Atlas shows"${off}>${stories.map(x => `<option value="${attr(x.id)}"${x.id === c.story ? ' selected' : ''}>${e(x.name)}${x.open ? ' · being played' : ''}</option>`).join('')}</select></label>`
        : '';
    // Whether the world's stories share their events (D235), and what has been sent out: where it has more than one story.
    const share = story ? worldNewsRowHtml(c.news, { off: !!c.busy }) : '';
    const n = c.notice && c.notice.text ? c.notice : null;
    const acts = n && Array.isArray(n.actions) ? n.actions : [];
    const notice = n
        ? `<div class="dooms-atlas-between dooms-atlas-mixup" role="status"><p><i class="fa-solid fa-circle-info" aria-hidden="true"></i> <span>${e(n.text)}</span></p>${acts.length ? `<p class="dooms-atlas-mixup-acts">${acts.map(a => `<button type="button" class="${a.primary || a.act === 'scenes' ? 'dooms-atlas-btn is-primary' : 'dooms-atlas-btn'}" data-act="${attr(a.act)}"${a.id ? ` data-id="${attr(a.id)}"` : ''}${a.title ? ` title="${attr(a.title)}"` : ''}${off}>${e(a.label)}</button>`).join('')}</p>` : ''}</div>`
        : '';
    return `${select}${world}${story}${share}${notice}`;
}

/**
 * A world's news between its stories (D235), under the story chooser:
 * the switch, and the events kept, each with where it came from, its
 * date, whom it has reached, and a way to take it out.
 * @param {{ shared: boolean, events: Array<{ id: string, text: string, date: string, from: string, reached: string[], waiting: string[] }>, clocks: number, due: number, later: number, open?: boolean }|null} news  worldNews(), and whether the list is unfolded
 */
export function worldNewsRowHtml(news, { off = false } = {}) {
    const k = news && typeof news === 'object' ? news : null;
    if (!k) return '';
    const events = Array.isArray(k.events) ? k.events : [];
    const dis = off ? ' disabled' : '';
    const reach = (x) => [x.reached && x.reached.length ? `reached ${e(listOf(x.reached))}` : '', x.waiting && x.waiting.length ? `not yet ${e(listOf(x.waiting))}` : ''].filter(Boolean).join(', ');
    const rows = events.map(x => `<li class="dooms-atlas-news-item" data-id="${attr(x.id)}">
            <span class="dooms-atlas-news-text">${e(x.text)}</span>
            <span class="dooms-atlas-news-meta">${[`from ${e(x.from)}`, x.date ? e(x.date) : '', reach(x)].filter(Boolean).join(' · ')}</span>
            <button type="button" class="dooms-atlas-icon-btn" data-act="news-remove" data-id="${attr(x.id)}" title="Take this out of the world's news: it reaches no story it has not reached yet" aria-label="Take this out of the world's news"${dis}><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        </li>`).join('');
    const counts = [`${events.length} ${events.length === 1 ? 'event' : 'events'}`, k.clocks ? `${k.clocks} clock ${k.clocks === 1 ? 'move' : 'moves'}` : '', k.due ? `${k.due} due to this story's next chapter` : '', k.later ? `${k.later} still ahead of this story's date` : ''].filter(Boolean).join(' · ');
    return `<div class="dooms-atlas-news-share">
            <label class="dooms-atlas-check" title="What a chapter does that the wider world would hear of (a death, a fire, a place closed) reaches the world's other stories as news, with how it moved the world's clocks, once their date has come to it. Where people stand, relationships and threads stay each story's own. Off, the stories know nothing of each other."><input type="checkbox" class="dooms-atlas-news-toggle"${k.shared ? ' checked' : ''}${dis} /> <span>Stories share world events</span></label>
            ${events.length || k.clocks ? `<details class="dooms-atlas-news-list"${k.open ? ' open' : ''}><summary>World news · ${counts}</summary>${rows ? `<ul class="dooms-atlas-news-items">${rows}</ul>` : ''}</details>` : ''}
        </div>`;
}

const scenesWord = (n) => (n > 0 ? `${n} chapter${n === 1 ? '' : 's'}` : 'no chapters yet');

/**
 * With no campaign on (D213), in place of the tabs: the Atlas asks for
 * one. The campaigns to switch to, a new one to make, and what the chat
 * in front belongs to.
 * @param {object} o
 * @param {Array<{ id: string, name: string, world: { id: string, name: string }|null }>} o.campaigns
 * @param {{ world: { id: string, name: string }, campaign: { id: string, name: string }|null, scene: string }|null} [o.front]  the world the chat in front is of
 * @param {boolean} [o.chat]   a chat is open: its own map can be shown without a campaign
 */
export function atlasCampaignGateHtml({ campaigns = [], front = null, busy = false, error = '', chat = false } = {}) {
    const list = Array.isArray(campaigns) ? campaigns : [];
    const off = busy ? ' disabled' : '';
    let mine = '';
    if (front && front.world) {
        const what = `${front.scene ? `chapter ${e(front.scene)} of ` : 'in '}<strong>${e(front.world.name)}</strong>`;
        mine = front.campaign
            ? `<p class="dooms-atlas-gate-front">The chat in front is ${what}, <strong>${e(front.campaign.name)}</strong>'s world. <button type="button" class="dooms-atlas-btn is-primary" data-act="campaign-switch" data-id="${attr(front.campaign.id)}"${off}>Switch to ${e(front.campaign.name)}</button></p>`
            : `<p class="dooms-atlas-gate-front">The chat in front is ${what}, which is in no campaign yet. Switch to the campaign it belongs to and choose it as that campaign's world, or: <button type="button" class="dooms-atlas-btn" data-act="campaign-make" data-id="${attr(front.world.id)}" data-name="${attr(front.world.name)}" title="A new campaign named ${attr(front.world.name)}, with this world as its world"${off}>Make a campaign for it</button></p>`;
    }
    const rows = list.map(c => `<li class="dooms-atlas-gate-row">
                <div class="dooms-atlas-gate-what"><strong>${e(c.name || c.id)}</strong><span>${c.world ? `World: ${e(c.world.name)}` : 'No world yet'}</span></div>
                <button type="button" class="dooms-atlas-btn" data-act="campaign-switch" data-id="${attr(c.id)}"${off}>Switch to it</button>
            </li>`).join('');
    return `<section class="dooms-atlas-gate" aria-label="Pick a campaign">
            <h3>Pick a campaign</h3>
            <p>The Atlas shows the world of the Lore Library's active campaign, the way your characters follow it. No campaign is on.</p>
            ${mine}
            ${list.length ? `<ul class="dooms-atlas-gate-list">${rows}</ul>` : '<p class="dooms-atlas-none">There are no campaigns yet. Make the first one here; the Lore Library keeps its lorebooks and its characters.</p>'}
            <div class="dooms-atlas-gate-new">
                <input type="text" class="dooms-atlas-gate-name" maxlength="80" placeholder="A new campaign's name" aria-label="A new campaign's name"${off}>
                <button type="button" class="dooms-atlas-btn" data-act="campaign-new"${off}><i class="fa-solid fa-plus" aria-hidden="true"></i> <span>Make it</span></button>
            </div>
            ${error ? `<p class="dooms-atlas-gate-error" role="alert">${e(error)}</p>` : ''}
            ${busy ? '<p class="dooms-atlas-gate-busy" role="status"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Switching…</p>' : ''}
            ${chat ? `<p class="dooms-atlas-gate-foot"><button type="button" class="dooms-atlas-link" data-act="front-show" title="The map of the chat in front, as it was before campaigns decided the world"${off}>Show this chat's map without a campaign</button></p>` : ''}
        </section>`;
}

/**
 * A campaign's world chosen (D213), in place of the tabs: asked for when
 * the campaign has none, and opened from Change when it has one (a
 * mix-up put right). A new world, the chat in front as where it begins,
 * or one of the player's worlds: each said with the campaign it is in.
 * @param {object} o
 * @param {{ id: string, name: string }} o.campaign
 * @param {{ id: string, name: string }|null} [o.current]   the world the campaign has, when it is being changed
 * @param {Array<{ id: string, name: string, campaign: string, campaignName: string, scenes: number }>} o.worlds
 * @param {boolean} [o.adopt]   the chat in front can be played as scenes: it is where the world begins
 */
export function atlasWorldChoiceHtml({ campaign = null, current = null, worlds = [], adopt = false, busy = false, error = '', chat = false } = {}) {
    const c = campaign || { id: '', name: 'This campaign' };
    const list = Array.isArray(worlds) ? worlds : [];
    const off = busy ? ' disabled' : '';
    const rows = list.map(w => {
        const here = !!current && w.id === current.id;
        // A world holds many campaigns (D238): using it here takes it from nobody.
        const others = (Array.isArray(w.campaigns) ? w.campaigns : (w.campaign ? [{ id: w.campaign, name: w.campaignName }] : [])).filter(x => x && x.id !== c.id).map(x => x.name || 'another campaign');
        const where = here ? `${e(c.name)} is in it now`
            : others.length ? `${e(others.join(', '))} ${others.length > 1 ? 'are' : 'is'} in it too, and ${others.length > 1 ? 'stay' : 'stays'}`
            : 'no campaign in it yet';
        return `<li class="dooms-atlas-gate-row${here ? ' is-current' : ''}">
                <div class="dooms-atlas-gate-what"><strong>${e(w.name || w.id)}</strong><span>${w.stories > 1 ? `${w.stories} stories, ` : ''}${scenesWord(w.scenes)} · ${where}</span></div>
                ${here ? '<span class="dooms-atlas-gate-tag">In use</span>' : `<button type="button" class="dooms-atlas-btn" data-act="world-use" data-id="${attr(w.id)}"${off}>Use this world</button>`}
            </li>`;
    }).join('');
    return `<section class="dooms-atlas-gate" aria-label="${attr(current ? `Change ${c.name}'s world` : `${c.name} has no world yet`)}">
            <h3>${current ? `Move ${e(c.name)} to another world` : `${e(c.name)} is in no world yet`}</h3>
            <p>${current
        ? `${e(c.name)} is a campaign in <strong>${e(current.name)}</strong>. Pick the world it should be in instead. ${e(current.name)} and the other campaigns in it stay as they are.`
        : `A campaign sits in one world and shares it with the other campaigns there. The map and the places are the world's; the stories, the chapters and what they remember are the campaign's own. Put ${e(c.name)} in one.`}</p>
            <div class="dooms-atlas-gate-actions">
                <button type="button" class="dooms-atlas-btn${current ? '' : ' is-primary'}" data-act="world-make" title="An empty world of your own named ${attr(c.name)}. It begins with its first chapter."${off}><i class="fa-solid fa-earth-europe" aria-hidden="true"></i> <span>Make a new world for ${e(c.name)}</span></button>
                ${adopt && !current ? `<button type="button" class="dooms-atlas-btn" data-act="scenes" title="Play this chat as chapters: its story so far is where ${attr(c.name)}'s world begins"${off}><i class="fa-solid fa-clapperboard" aria-hidden="true"></i> <span>Begin it from this chat</span></button>` : ''}
            </div>
            ${list.length ? `<h4 class="dooms-atlas-gate-head">${current ? 'Your worlds' : 'Or use a world you have'}</h4><ul class="dooms-atlas-gate-list">${rows}</ul>` : ''}
            ${error ? `<p class="dooms-atlas-gate-error" role="alert">${e(error)}</p>` : ''}
            ${busy ? '<p class="dooms-atlas-gate-busy" role="status"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Working…</p>' : ''}
            ${!current && chat ? `<p class="dooms-atlas-gate-foot"><button type="button" class="dooms-atlas-link" data-act="front-show" title="The chat in front as it stands: its own map, people and news"${off}>Show this chat's map for now</button></p>` : ''}
            ${current ? `<p class="dooms-atlas-gate-foot"><button type="button" class="dooms-atlas-btn" data-act="world-keep"${off}>Keep ${e(current.name)}</button> <button type="button" class="dooms-atlas-link" data-act="world-detach" title="${attr(c.name)} is in no world afterwards; ${attr(current.name)} stays as it is"${off}>Take ${e(c.name)} out of ${e(current.name)}</button></p>` : ''}
        </section>`;
}

/**
 * The sidebar: the world's name with the date and the place, the tabs,
 * the tab's body (`body` is the tab's HTML: Places from atlasPlacesHtml,
 * the others from Live World's own views), the foot. `campaign` is the
 * Lore Library's campaign at its head (D213); with `gate` (the HTML of
 * what the Atlas asks for) there are no tabs: a campaign, or its world,
 * is chosen first.
 */
export function atlasSideHtml({ name = 'The world', facts = {}, tab = 'places', body = '', status = '', result = '', canAdvance = false, advancing = false, editLabel = 'Edit this world', scenes = false, between = null, ending = null, undoEnd = null, scenesTab = false, campaign = null, gate = '' } = {}) {
    const shown = ATLAS_TABS.filter(t => t.id !== 'scenes' || scenesTab);
    const active = shown.some(t => t.id === tab) ? tab : shown[0].id;
    const when = [facts.date, facts.time].filter(Boolean).join(', ');
    const betweenText = between
        ? (between.picked
            ? (between.fresh ? 'No chapter of this world has ended yet: this is where it begins.' : 'This world as it stands between chapters, whatever chat is open.')
            : 'Between chapters: the world as it stands now, not as this chat left it.')
        : '';
    const tabs = shown.map(t => `<button type="button" class="dooms-atlas-tab${t.id === active ? ' is-active' : ''}" data-act="tab" data-tab="${t.id}" role="tab" aria-selected="${t.id === active ? 'true' : 'false'}" title="${attr(t.label)}"><i class="fa-solid ${t.icon}" aria-hidden="true"></i><span>${e(t.label)}</span></button>`).join('');
    // On a phone the sidebar is the whole screen (D196): the head carries the way to the map and the way out. Hidden on a wider screen, where the map's own tools are in sight.
    const headTools = `<div class="dooms-atlas-head-tools">
                <button type="button" class="dooms-atlas-tool" data-act="fold" title="Show the map" aria-label="Show the map"><i class="fa-solid fa-map" aria-hidden="true"></i></button>
                <button type="button" class="dooms-atlas-tool is-close" data-act="close" title="Close the Atlas" aria-label="Close the Atlas"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
            </div>`;
    if (gate) {
        return `<header class="dooms-atlas-head">
            ${headTools}
            <h2 class="dooms-atlas-title">${e(name || 'The Atlas')}</h2>
            ${atlasCampaignRowHtml(campaign)}
        </header>
        <div class="dooms-atlas-body is-gate">${gate}</div>
        <footer class="dooms-atlas-foot">
            <p class="dooms-atlas-result" role="status">${e(result)}</p>
        </footer>`;
    }
    return `<header class="dooms-atlas-head">
            ${headTools}
            <h2 class="dooms-atlas-title">${e(name || 'The world')}</h2>
            <p class="dooms-atlas-sub">${when ? e(when) : 'No date in the tracker yet'}${facts.weather ? ` · ${e(facts.weather)}` : ''}</p>
            ${facts.location ? `<p class="dooms-atlas-sub is-place"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${e(facts.location)}</p>` : ''}
            ${atlasCampaignRowHtml(campaign)}
            ${between ? `<p class="dooms-atlas-between" role="status"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i> <span>${betweenText}${between.open ? ` Chapter ${e(between.open.number)}${between.open.title ? ` (${e(between.open.title)})` : ''} is being played, and the map is changed there.` : ''}</span>${between.open ? ` <button type="button" class="dooms-atlas-link" data-act="scene-go" data-id="${attr(between.open.id)}">Go to it</button>` : ''}</p>` : ''}
        </header>
        <nav class="dooms-atlas-tabs" role="tablist" aria-label="The world">${tabs}</nav>
        <div class="dooms-atlas-body" role="tabpanel" data-tab="${active}">${body}</div>
        <footer class="dooms-atlas-foot">
            <p class="dooms-atlas-status">${status}</p>
            <p class="dooms-atlas-result" role="status">${e(result)}</p>
            <div class="dooms-atlas-foot-actions">
                <button type="button" class="dooms-atlas-btn" data-act="advance"${canAdvance && !advancing ? '' : ' disabled'} title="Move the world on now: the people, the clocks, the news"><i class="fa-solid fa-forward" aria-hidden="true"></i> <span>${advancing ? 'Advancing…' : 'Advance now'}</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="edit" title="Open this chat's world in the World Builder"><i class="fa-solid fa-pen" aria-hidden="true"></i> <span>${e(editLabel)}</span></button>
                ${ending ? `<button type="button" class="dooms-atlas-btn" data-act="end-scene" title="Write the record of this chapter and remember it; the next one starts from the map"><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i> <span>End chapter ${e(ending.number || '')}</span></button>` : ''}
                ${scenes ? '<button type="button" class="dooms-atlas-btn" data-act="scenes" title="Play this story as many short chats that each start fresh and know what happened before"><i class="fa-solid fa-clapperboard" aria-hidden="true"></i> <span>Play as chapters</span></button>' : ''}
                ${undoEnd ? `<button type="button" class="dooms-atlas-btn" data-act="end-undo" title="Put the End of chapter ${attr(undoEnd.number || '')} back, all of it: the chapter is open again, and the record, the world, where people stand, the threads, the ledger and the continuity book are as they were before it. Offered until the next chapter starts."><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> <span>Undo End of chapter ${e(undoEnd.number || '')}${undoEnd.conflicts ? ` · ${undoEnd.conflicts} against canon` : ''}</span></button>` : ''}
            </div>
        </footer>`;
}

/** A marker's HTML: the pin with its kind's icon, the party's flag, the faces of the people there, the weather, the name under it. */
export function atlasMarkerHtml(m, { portraits = () => '' } = {}) {
    const k = kindOf(m.kind);
    const names = Array.isArray(m.people) ? m.people : [];
    const faces = names.length
        ? `<span class="dooms-atlas-faces">${names.slice(0, MAX_FACES).map(n => { const p = safeImageUrl(portraits(n)); return p ? `<span class="dooms-atlas-face has-picture" title="${attr(n)}" style="background-image: url('${attr(p)}')"></span>` : `<span class="dooms-atlas-face" title="${attr(n)}">${e(initialsOf(n))}</span>`; }).join('')}${names.length > MAX_FACES ? `<span class="dooms-atlas-face is-more" title="${attr(names.slice(MAX_FACES).join(', '))}">+${names.length - MAX_FACES}</span>` : ''}</span>`
        : '';
    const weather = m.weather && m.weather.emoji ? `<span class="dooms-atlas-weather" title="${attr(m.weather.text)}">${e(m.weather.emoji)}</span>` : '';
    const party = m.player ? '<span class="dooms-atlas-party" title="The party is here"><i class="fa-solid fa-flag" aria-hidden="true"></i></span>' : '';
    if (m.territory) return `<span class="dooms-atlas-standard" title="${attr(m.label)}: its card"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></span>${party}${faces}${weather}<span class="dooms-atlas-label">${e(m.label)}</span>`;
    const holds = m.holds ? `<span class="dooms-atlas-holds" title="${m.holds} ${m.holds === 1 ? 'place' : 'places'} inside: double-click to enter"><i class="fa-solid fa-door-open" aria-hidden="true"></i>${m.holds}</span>` : '';
    return `<span class="dooms-atlas-pin"><i class="fa-solid ${attr(k.icon)}" aria-hidden="true"></i></span>${party}${faces}${weather}${holds}<span class="dooms-atlas-label">${e(m.label)}</span>`;
}

/** A marker's classes: its kind, whether it was visited, whether the party is there. */
export function atlasMarkerClass(m) {
    return ['dooms-atlas-marker', `kind-${m.kind}`, m.visited ? 'is-visited' : '', m.player ? 'is-player' : '', m.holds ? 'is-layer' : '', m.loose ? 'is-loose' : '', m.territory ? 'is-territory' : '', m.picked ? 'is-picked' : ''].filter(Boolean).join(' ');
}

/** A region's name, written across its land. */
export function atlasRegionHtml(r) {
    return `<span class="dooms-atlas-region-name">${e(r.label)}</span>`;
}

/** A neighbouring region's name on the border shared with it (D168): turned the way the border runs, set on the neighbour's side of it. */
export function atlasBeyondHtml(n) {
    const turn = Number.isFinite(n.angle) ? Math.round(n.angle * 10) / 10 : 0;
    return `<span class="dooms-atlas-beyond-name" style="--turn:${turn}deg;--side:${n.side < 0 ? -1 : 1}" title="Go to ${e(n.label)}">${e(n.label)}</span>`;
}

/**
 * The card a marker opens (D142, D151): the place, its kind and where it
 * is, its note, its rooms and other names, who is there, the weather, how
 * far the party is; Travel here; the rumours and the news that name it;
 * and what can be done to the marker: edit it, merge it into another,
 * take it off the map, delete it.
 * @param {object} o
 * @param {object} o.marker
 * @param {'view'|'edit'|'merge'|'move'} o.mode
 * @param {Array<{id:string,label:string,layerLabel?:string,inside?:string[]}>} o.others  every other place: what it can be merged into, or moved into (not one that is inside it)
 * @param {string} o.distance     "3 miles, about an hour on foot", or ''
 * @param {boolean} o.canTravel   Live World is on and a chat is open
 * @param {boolean} o.travelling  a journey is being asked for
 * @param {string[]} o.rumours    what the street says that names the place
 * @param {string[]} o.news       the changes that name the place
 * @param {Function} o.portraits  name -> a portrait URL or ''
 */
export function atlasCardHtml({ marker = null, mode = 'view', others = [], distance = '', canTravel = false, travelling = false, rumours = [], news = [], portraits = () => '', canStart = false, sceneNo = 0, draw = null } = {}) {
    const m = marker;
    if (!m) return '';
    const k = kindOf(m.kind);
    const id = attr(m.id);
    const head = `<header class="dooms-atlas-card-head">
            <span class="dooms-atlas-pin"><i class="fa-solid ${attr(k.icon)}" aria-hidden="true"></i></span>
            <div>
                <h3 class="dooms-atlas-card-title">${e(m.label)}</h3>
                <p class="dooms-atlas-card-kind">${e(k.label)}${m.holds ? ` · ${m.holds} ${m.holds === 1 ? 'place' : 'places'} inside` : ''}${m.visited ? ' · visited' : ''}</p>
            </div>
        </header>`;
    if (mode === 'edit') {
        const kinds = ATLAS_KINDS.map(x => `<option value="${x.id}"${x.id === m.kind ? ' selected' : ''}>${e(x.id === 'region' ? 'Region (a land with borders)' : x.label)}</option>`).join('');
        return `<article class="dooms-atlas-card is-editing kind-${attr(m.kind)}" data-id="${id}">
            <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">Name</span><input type="text" class="dooms-atlas-input" data-field="label" maxlength="80" value="${attr(m.label)}" /></label>
            <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">Kind</span><select class="dooms-atlas-input" data-field="kind">${kinds}</select></label>
            <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">Note</span><textarea class="dooms-atlas-input" data-field="note" maxlength="300" rows="3" placeholder="A sentence about the place">${e(m.note || '')}</textarea></label>
            <div class="dooms-atlas-card-actions">
                <button type="button" class="dooms-atlas-btn is-primary" data-act="edit-save" data-id="${id}"><i class="fa-solid fa-check" aria-hidden="true"></i> <span>Save</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="card-view" data-id="${id}">Cancel</button>
            </div>
        </article>`;
    }
    if (mode === 'merge') {
        const options = others.map(o => `<option value="${attr(o.id)}">${e(o.label)}</option>`).join('');
        return `<article class="dooms-atlas-card is-editing kind-${attr(m.kind)}" data-id="${id}">
            ${head}
            <p class="dooms-atlas-card-note">Merge this into another place: this marker goes, and its names, its rooms, its people and its visits count at the other one from now on.</p>
            ${others.length
                ? `<label class="dooms-atlas-field"><span class="dooms-atlas-card-label">Merge into</span><select class="dooms-atlas-input" data-field="target">${options}</select></label>
                   <div class="dooms-atlas-card-actions">
                       <button type="button" class="dooms-atlas-btn is-primary" data-act="merge-go" data-id="${id}"><i class="fa-solid fa-code-merge" aria-hidden="true"></i> <span>Merge</span></button>
                       <button type="button" class="dooms-atlas-btn" data-act="card-view" data-id="${id}">Cancel</button>
                   </div>`
                : `<p class="dooms-atlas-card-note">There is no other place to merge it into yet.</p><div class="dooms-atlas-card-actions"><button type="button" class="dooms-atlas-btn" data-act="card-view" data-id="${id}">Back</button></div>`}
        </article>`;
    }
    if (mode === 'move') {
        const options = [`<option value="">The top map</option>`, ...others.filter(o => !(o.inside || []).includes(m.id)).map(o => `<option value="${attr(o.id)}">${e(o.label)}${o.layerLabel ? ` (in ${e(o.layerLabel)})` : ''}</option>`)].join('');
        return `<article class="dooms-atlas-card is-editing kind-${attr(m.kind)}" data-id="${id}">
            ${head}
            <p class="dooms-atlas-card-note">Move this onto another place's map: a house into its city, a level into its dungeon. It leaves this map and waits in that one's list to be placed.</p>
            <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">Move into</span><select class="dooms-atlas-input" data-field="layer">${options}</select></label>
            <div class="dooms-atlas-card-actions">
                <button type="button" class="dooms-atlas-btn is-primary" data-act="move-go" data-id="${id}"><i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i> <span>Move</span></button>
                <button type="button" class="dooms-atlas-btn" data-act="card-view" data-id="${id}">Cancel</button>
            </div>
        </article>`;
    }
    const picture = safeImageUrl(m.image);
    const people = (m.people || []).length
        ? `<div class="dooms-atlas-card-people"><span class="dooms-atlas-card-label">Here</span>${m.people.map(n => { const p = safeImageUrl(portraits(n)); return `<button type="button" class="dooms-atlas-chip" data-act="person" data-name="${attr(n)}" title="${attr(n)}: where they have been">${p ? `<span class="dooms-atlas-face has-picture" style="background-image: url('${attr(p)}')"></span>` : `<span class="dooms-atlas-face">${e(initialsOf(n))}</span>`}<span>${e(n)}</span></button>`; }).join('')}</div>`
        : '';
    const list = (label, items) => (items.length ? `<div class="dooms-atlas-card-list"><span class="dooms-atlas-card-label">${label}</span><ul>${items.slice(0, 4).map(t => `<li>${e(t)}</li>`).join('')}</ul></div>` : '');
    const rooms = (m.rooms || []).length ? `<p class="dooms-atlas-card-rooms"><span class="dooms-atlas-card-label">Inside</span>${e(m.rooms.join(' · '))}</p>` : '';
    const names = (m.names || []).length
        ? `<div class="dooms-atlas-card-names"><span class="dooms-atlas-card-label">Also called</span>${m.names.map(n => `<span class="dooms-atlas-chip is-name">${e(n.label)}<button type="button" class="dooms-atlas-chip-x" data-act="unmerge" data-id="${attr(n.id)}" title="Split ${attr(n.label)} off again" aria-label="Split ${attr(n.label)} off again">&times;</button></span>`).join('')}</div>`
        : '';
    const where = m.player
        ? `<p class="dooms-atlas-card-where is-here"><i class="fa-solid fa-flag" aria-hidden="true"></i> ${m.partyInside ? 'The party is inside' : 'You are here'}</p>`
        : (distance ? `<p class="dooms-atlas-card-where"><i class="fa-solid fa-route" aria-hidden="true"></i> ${e(distance)}</p>` : '');
    const travel = m.player || (canStart && !canTravel)    // the party is here already; or between scenes, where a scene is how one goes anywhere
        ? ''
        : `<div class="dooms-atlas-card-travel">
            <input type="text" class="dooms-atlas-when" maxlength="80" placeholder="arriving when… (optional)" aria-label="Arriving when" />
            <button type="button" class="dooms-atlas-btn is-primary" data-act="travel" data-id="${id}"${canTravel && !travelling ? '' : ' disabled'} title="${canTravel ? 'The next reply montages the road, then the arrival' : 'Travel needs Live World on and a chat open'}"><i class="fa-solid fa-person-walking" aria-hidden="true"></i> <span>${travelling ? 'Setting out…' : 'Travel here'}</span></button>
        </div>`;
    // A world played as scenes (D174): a scene is started here, in a chat of its own. Between scenes it is the way to go anywhere.
    const start = canStart ? `<div class="dooms-atlas-card-scene"><button type="button" class="dooms-atlas-btn${canTravel && !m.player ? '' : ' is-primary'}" data-act="scene-start" data-id="${id}" title="A fresh chat that opens here, knowing what happened before"><i class="fa-solid fa-clapperboard" aria-hidden="true"></i> <span>Start ${sceneNo ? `chapter ${sceneNo}` : 'a chapter'} here</span></button></div>` : '';
    const tool = (act, icon, label, title) => `<button type="button" class="dooms-atlas-card-tool" data-act="${act}" data-id="${id}" title="${attr(title)}"><i class="fa-solid ${icon}" aria-hidden="true"></i><span>${label}</span></button>`;
    // The place's picture drawn, or drawn again (D195): for a place the story has been to in this chat, through Settings → Image Generation.
    // `draw` is null where there is nothing to draw from; else { id (the place visited: this one, or a room of it), drawn, busy (a picture is being made), mine (this one), problem }.
    const d = draw && typeof draw === 'object' ? draw : null;
    const drawTool = d ? `<button type="button" class="dooms-atlas-card-tool" data-act="draw" data-id="${id}" data-place="${attr(d.id || m.id)}"${d.busy || d.problem ? ' disabled' : ''} title="${attr(d.problem ? `Cannot draw: ${d.problem}` : d.drawn ? 'Draw it again: the AI describes the place afresh from the chapters there and the picture is replaced' : 'The AI describes the place from the chapters there and its picture is drawn (Settings → Image Generation)')}"><i class="fa-solid ${d.mine ? 'fa-spinner fa-spin' : 'fa-image'}" aria-hidden="true"></i><span>${d.mine ? 'Drawing…' : d.drawn ? 'Redraw' : 'Draw'}</span></button>` : '';
    return `<article class="dooms-atlas-card kind-${attr(m.kind)}" data-id="${id}">
        ${picture ? `<div class="dooms-atlas-card-picture" style="background-image: url('${attr(picture)}')"></div>` : ''}
        ${head}
        ${m.note ? `<p class="dooms-atlas-card-note">${e(m.note)}</p>` : ''}
        ${m.loose ? `<p class="dooms-atlas-card-loose"><span><i class="fa-regular fa-circle-question" aria-hidden="true"></i> Not canon: the AI added this and the story has not named it. Edit it to suit, or delete it.</span><button type="button" class="dooms-atlas-btn" data-act="canon" data-id="${id}" title="It is part of the story now: the mark comes off">Make it canon</button></p>` : ''}
        ${rooms}
        ${names}
        ${m.weather && (m.weather.text || m.weather.emoji) ? `<p class="dooms-atlas-card-weather">${e(m.weather.emoji)} ${e(m.weather.text)}</p>` : ''}
        ${where}
        ${people}
        ${list('Rumours', rumours)}
        ${list('Lately', news)}
        ${travel}
        ${start}
        <button type="button" class="dooms-atlas-btn dooms-atlas-enter" data-act="enter" data-id="${id}" title="Open the map inside ${attr(m.label)}: its own places, at its own scale. Double-clicking the marker does the same."><i class="fa-solid fa-door-open" aria-hidden="true"></i> <span>${m.holds ? `Enter (${m.holds} ${m.holds === 1 ? 'place' : 'places'} inside)` : 'Enter: give it a map of its own'}</span></button>
        <div class="dooms-atlas-card-tools">
            ${tool('card-edit', 'fa-pen', 'Edit', 'Change the name, the kind or the note')}
            ${drawTool}
            ${tool('card-merge', 'fa-code-merge', 'Merge', 'Merge this into another place')}
            ${tool('card-move', 'fa-right-to-bracket', 'Move', 'Move it onto another place\'s map: a house into its city')}
            ${tool('unplace', 'fa-arrow-right-from-bracket', 'Take off', 'Take it off the map: it waits in the tray again')}
            ${tool('delete', 'fa-trash-can', 'Delete', 'Delete it for good: it will not come back when the story names it again')}
        </div>
    </article>`;
}

/** A set time in hours as the figure and the unit a road's card shows: days from a day up, hours from an hour, else minutes. */
export function roadTimeParts(hours) {
    if (!(hours > 0)) return { amount: '', unit: '' };
    const trim = (n) => String(Math.round(n * 100) / 100);
    if (hours >= 8) return { amount: trim(hours / 8), unit: 'days' };
    if (hours >= 1) return { amount: trim(hours), unit: 'hours' };
    return { amount: trim(hours * 60), unit: 'minutes' };
}

/** A figure and a unit as hours of travel (a day is eight of them); 0 for nothing usable. */
export function roadTimeHours(amount, unit) {
    const n = Number(String(amount ?? '').replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) return 0;
    return unit === 'days' ? n * 8 : unit === 'minutes' ? n / 60 : n;
}

/**
 * A road's card (D165): the two places it joins, what it is as drawn, and
 * the travel time the player can give it; Save and Remove.
 * @param {object} o
 * @param {{id:string,label:string}} o.a
 * @param {{id:string,label:string}} o.b
 * @param {string} o.drawn      "83 miles, about 3.5 days on foot": the road by its length
 * @param {number} o.hours      the set time in hours, or 0
 * @param {string} o.unit       the unit offered when none is set ('days' | 'hours' | 'minutes')
 */
export function atlasRoadHtml({ a = { id: '', label: '' }, b = { id: '', label: '' }, drawn = '', hours = 0, unit = 'days' } = {}) {
    const set = roadTimeParts(hours);
    const u = set.unit || unit;
    const opt = (id, label) => `<option value="${id}"${id === u ? ' selected' : ''}>${label}</option>`;
    return `<article class="dooms-atlas-card is-road" data-a="${attr(a.id)}" data-b="${attr(b.id)}">
        <header class="dooms-atlas-card-head">
            <span class="dooms-atlas-pin is-road"><i class="fa-solid fa-road" aria-hidden="true"></i></span>
            <div>
                <h3 class="dooms-atlas-card-title">Road</h3>
                <p class="dooms-atlas-card-kind">${e(a.label)} <i class="fa-solid fa-arrows-left-right" aria-hidden="true"></i> ${e(b.label)}</p>
            </div>
        </header>
        <p class="dooms-atlas-card-note">${hours > 0 ? `Set to ${e(describeSet(hours))}. ` : ''}As drawn: ${e(drawn)}.</p>
        <label class="dooms-atlas-field"><span class="dooms-atlas-card-label">Travel time on this road</span>
            <span class="dooms-atlas-road-time">
                <input type="number" class="dooms-atlas-input" data-field="amount" min="0" step="any" inputmode="decimal" placeholder="by its length" value="${attr(set.amount)}" aria-label="How long" />
                <select class="dooms-atlas-input" data-field="unit" aria-label="Unit">${opt('minutes', 'minutes')}${opt('hours', 'hours')}${opt('days', 'days')}</select>
            </span></label>
        <p class="dooms-atlas-card-hint">A set time is what the card and Travel here go by, however far apart the two places are drawn. Leave it empty to go by the road's length.</p>
        <div class="dooms-atlas-card-actions">
            <button type="button" class="dooms-atlas-btn is-primary" data-act="road-save"><i class="fa-solid fa-check" aria-hidden="true"></i> <span>Save</span></button>
            <button type="button" class="dooms-atlas-btn" data-act="road-remove"><i class="fa-solid fa-trash-can" aria-hidden="true"></i> <span>Remove road</span></button>
        </div>
    </article>`;
}

/** A set time in words: "2 days", "half a day", "3 hours", "20 minutes". */
function describeSet(hours) {
    const p = roadTimeParts(hours);
    const n = Number(p.amount);
    if (p.unit === 'days' && n === 0.5) return 'half a day';
    const one = { days: 'day', hours: 'hour', minutes: 'minute' }[p.unit];
    return `${p.amount} ${n === 1 ? one : `${one}s`}`;
}

/** The scale bar's figures at a zoom: the round length that fits `maxPx`, its width and its words. `perPx` is world units in one screen pixel. */
export function scaleBarFor(perPx, maxPx = 120) {
    if (!(perPx > 0)) return { px: 0, length: 0 };
    const max = perPx * maxPx;
    const pow = Math.pow(10, Math.floor(Math.log10(max)));
    const length = [5, 2, 1].map(n => n * pow).find(n => n <= max) || pow;
    return { px: Math.round(length / perPx), length: Number(length.toPrecision(3)) };
}
