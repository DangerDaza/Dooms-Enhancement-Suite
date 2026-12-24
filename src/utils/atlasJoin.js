/**
 * Adding a chat to the Atlas (docs/long-shot-plan.md D239), the pure
 * half: the steps, the way back through them, and each step's markup.
 * The walk-through is Dazia's own (2026-12-23): Atlas in a chat that is
 * part of no world asks whether to add it; then an existing world, a new
 * one, or an alternate story of a campaign that is going already; a new
 * campaign (name, emblem, colour, description, the lorebooks on now); and
 * "You're ready to go" with one button. Back always goes to the step that
 * came before it (Dazia's rule): `goTo` and `goBack` keep that.
 */
import { escapeHtml } from './html.js';

const e = (s) => escapeHtml(String(s ?? ''));
const attr = (s) => e(s).replace(/"/g, '&quot;');

/** The steps, by id. */
export const JOIN_STEPS = ['ask', 'how', 'worlds', 'camp', 'pick-camp', 'world-books', 'books', 'done', 'fresh', 'alt-world', 'alt-camp', 'alt-name', 'alt-og', 'ready'];

/** The emblems a campaign can carry (Font Awesome, which DES already loads). */
export const JOIN_EMBLEMS = ['crown', 'dragon', 'skull', 'wine-glass', 'moon', 'shield-halved', 'khanda', 'dungeon', 'feather', 'fire', 'gem', 'hat-wizard'];

/** The colours a campaign can take (the Lore Library keeps one for each campaign). */
export const JOIN_COLOURS = ['#e94560', '#f2c14e', '#4fb286', '#4f8fe0', '#9b6bd6', '#c9c9d1'];

/** The icons a new world can carry. */
export const JOIN_WORLD_ICONS = ['earth-europe', 'city', 'mountain-sun', 'tree', 'water', 'moon', 'sun', 'dragon', 'rocket', 'skull', 'dungeon', 'snowflake'];

/** A fresh walk-through. */
export function joinState({ held = null } = {}) {
    return {
        at: 'ask', hist: [],
        held: held && held.id ? { id: String(held.id), name: String(held.name || held.id) } : null,    // the campaign that is on and sits in no world yet (D244)
        world: null,                                                            // { id, name }: the world picked
        fresh: { name: '', desc: '', icon: 'earth-europe', chars: [], info: false },
        camp: { name: '', emblem: 'crown', colour: JOIN_COLOURS[0], desc: '', books: '', picks: [] },    // picks: the world's own lorebooks ticked for it (D242)
        used: null,                                                             // { id, name }: a campaign already in the world, picked in place of a new one
        alt: { camp: null, name: '' },                                          // the campaign an alternate story joins, and the story's name
        busy: false, error: '',
    };
}

/** The step `to`, the one before kept to go back to. */
export function goTo(state, to) {
    if (!JOIN_STEPS.includes(to) || to === state.at) return { ...state, error: '' };
    return { ...state, hist: [...state.hist, state.at], at: to, error: '' };
}

/** Back to the step that came before; '' when there is none (the walk-through closes). */
export function goBack(state) {
    if (!state.hist.length) return { ...state, at: '' };
    return { ...state, at: state.hist[state.hist.length - 1], hist: state.hist.slice(0, -1), error: '' };
}

const btn = (act, label, { primary = false, id = '', icon = '', off = false, title = '' } = {}) =>
    `<button type="button" class="dooms-join-btn${primary ? ' is-primary' : ''}" data-join="${attr(act)}"${id ? ` data-id="${attr(id)}"` : ''}${title ? ` title="${attr(title)}"` : ''}${off ? ' disabled' : ''}>${icon ? `<i class="fa-solid fa-${attr(icon)}" aria-hidden="true"></i> ` : ''}${e(label)}</button>`;
const banner = (act, icon, title, text) => `<button type="button" class="dooms-join-banner" data-join="${attr(act)}"><i class="fa-solid fa-${attr(icon)}" aria-hidden="true"></i><b>${e(title)}</b><span>${e(text)}</span></button>`;
const back = (off) => btn('back', 'Back', { icon: 'chevron-left', off });
const cancel = (off) => btn('close', 'Cancel', { off });
const acts = (...b) => `<div class="dooms-join-acts">${b.filter(Boolean).join('')}</div>`;
const errorLine = (s) => (s.error ? `<p class="dooms-join-error" role="alert">${e(s.error)}</p>` : '');
const worldCard = (w, act) => `<button type="button" class="dooms-join-world" data-join="${act}" data-id="${attr(w.id)}">
    <span class="dooms-join-orb" aria-hidden="true"><i class="fa-solid fa-earth-europe"></i></span>
    <span><b>${e(w.name)}</b><small>${w.campaigns.length ? e(w.campaigns.map(c => c.name).join(', ')) : 'No campaigns yet'}</small><small>${w.stories} ${w.stories === 1 ? 'story' : 'stories'}, ${w.scenes} ${w.scenes === 1 ? 'chapter' : 'chapters'}</small></span></button>`;
const OG = '<span class="dooms-join-og" title="The first story of this campaign">OG</span>';

/** The text of the "i" on the new world step: what the Atlas is. */
export const ATLAS_ABOUT = 'The Atlas keeps your stories in worlds. A world is the place: its map, its places, its clocks and its people. Inside a world sit campaigns: each keeps its own characters, lorebooks and chapters. A campaign can hold more than one story when a chat goes another way. Each chapter is a chat of its own, and the Atlas remembers what happened between them.';

/**
 * One step's markup.
 * @param {object} s  the walk-through's state
 * @param {{ worlds: object[], books: string[], chars: string[], storiesOf: (campaignId: string) => string[] }} data
 */
export function joinStepHtml(s, data) {
    const off = s.busy;
    const worlds = Array.isArray(data.worlds) ? data.worlds : [];
    const world = s.world ? worlds.find(w => w.id === s.world.id) || { ...s.world, campaigns: [], stories: 0, scenes: 0 } : null;
    switch (s.at) {
    case 'ask':
        return `<h2>This chat isn't part of the Atlas yet</h2><p>It looks like this chat is not part of the Atlas system yet. Would you like to add it?</p>${s.held ? `<p class="dooms-join-muted">${e(s.held.name)} is the campaign that is on, and it is in no world yet. You can put it in a world on the way.</p>` : ''}${acts(btn('go:how', 'Yes, add it', { primary: true }), btn('close', 'Not now'))}`;
    case 'how':
        return `<h2>Where should this chat go?</h2><p>Do you want to add this chat to an existing world? Or would you rather start fresh?</p>
<div class="dooms-join-banners">
${banner('go:worlds', 'earth-europe', 'Add it to an existing world', 'Pick one of your worlds. This chat starts a new campaign there, with its map and places.')}
${banner('go:fresh', 'seedling', 'Start fresh', 'Make a new world that begins with this chat, then its first campaign.')}
${banner('go:alt-world', 'code-branch', 'Alternate story', 'Put this chat in a campaign that is going already, as another way its story went.')}
</div>${acts(back(off), cancel(off))}`;
    case 'worlds':
        return `<h2>Which world is this chat in?</h2><p class="dooms-join-muted">All of your worlds. Pick one to add a campaign to it.</p>
<div class="dooms-join-worlds">${worlds.length ? worlds.map(w => worldCard(w, 'world')).join('') : '<p class="dooms-join-muted">You have no worlds yet. Go back and start fresh.</p>'}</div>${acts(back(off), cancel(off))}`;
    case 'camp': {
        const c = s.camp;
        const has = world && world.campaigns.length;
        const where = world ? world.name : s.fresh.name || 'the new world';
        const heldBox = s.held ? `<h2>Put ${e(s.held.name)} in ${e(where)}?</h2>
<p class="dooms-join-muted">${e(s.held.name)} is the campaign that is on now, and it is in no world yet. It keeps its lorebooks and its characters. ${world && world.campaigns.length ? `The campaigns already in ${e(world.name)} stay as they are.` : ''}</p>
${acts(btn('use-held', `Put ${s.held.name} in ${where}`, { primary: true, icon: 'flag', off }))}
<p class="dooms-join-muted" style="margin-top:14px">Or make another campaign for this chat:</p>` : '';
        return `${heldBox}<${s.held ? 'h3' : 'h2'}>A new campaign in ${e(where)}</${s.held ? 'h3' : 'h2'}>
<p class="dooms-join-muted">The world keeps its map and places. The campaign keeps its own characters, lorebooks, stories and chapters, and each campaign keeps its own version of every character.</p>
<label class="dooms-join-field"><span>Name</span><input data-join-input="camp-name" maxlength="80" placeholder="For example: Miros" value="${attr(c.name)}"></label>
<div class="dooms-join-field"><span>Emblem</span><div class="dooms-join-picks">${JOIN_EMBLEMS.map(i => `<button type="button" class="dooms-join-pick${c.emblem === i ? ' is-on' : ''}" data-join="emblem" data-id="${i}" aria-label="${i}" aria-pressed="${c.emblem === i}"><i class="fa-solid fa-${i}"></i></button>`).join('')}</div></div>
<div class="dooms-join-field"><span>Colour</span><div class="dooms-join-picks">${JOIN_COLOURS.map(k => `<button type="button" class="dooms-join-pick is-swatch${c.colour === k ? ' is-on' : ''}" data-join="colour" data-id="${k}" aria-label="${k}" aria-pressed="${c.colour === k}" style="background:${k}"></button>`).join('')}</div></div>
<label class="dooms-join-field"><span>Description</span><textarea data-join-input="camp-desc" rows="4" placeholder="What this campaign is about. Write your own, or let DES write one.">${e(c.desc)}</textarea></label>
${acts(btn('write-camp', 'Write it for me', { icon: 'wand-magic-sparkles', off }))}
${has ? `<p class="dooms-join-muted" style="margin-top:10px"><button type="button" class="dooms-join-link" data-join="go:pick-camp">Or use a campaign that's already in ${e(world.name)}</button></p>` : ''}
${errorLine(s)}${acts(back(off), btn('camp-next', 'Next', { primary: !s.held, icon: 'chevron-right', off }))}`;
    }
    case 'pick-camp':
        return `<h2>Campaigns already in ${e(world ? world.name : '')}</h2><p class="dooms-join-muted">This chat joins the campaign you pick.</p>
<div class="dooms-join-rows">${(world ? world.campaigns : []).map(c => `<button type="button" class="dooms-join-row" data-join="use-camp" data-id="${attr(c.id)}"><i class="fa-solid fa-flag" aria-hidden="true"></i><span>${e(c.name)}</span><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>`).join('')}</div>
${errorLine(s)}${acts(back(off), btn('go:camp', 'Make a new one instead', { off }))}`;
    case 'world-books': {
        // The world's own lorebooks (D242): every campaign in the world may use them, and each ticks the ones it does.
        const offered = world && Array.isArray(world.books) ? world.books : [];
        const picks = Array.isArray(s.camp.picks) ? s.camp.picks : [];
        return `<h2>Which of ${e(world ? world.name : 'the world')}'s lorebooks does this campaign use?</h2><p class="dooms-join-muted">These belong to the world, so every campaign in it can pick from them. The ones you tick switch on whenever ${e(s.camp.name || 'this campaign')} is the active campaign. You can change this later from the Atlas.</p>
<div class="dooms-join-chips">${offered.map(n => `<button type="button" class="dooms-join-chip${picks.includes(n) ? ' is-on' : ''}" data-join="wbook" data-id="${attr(n)}" aria-pressed="${picks.includes(n)}"${off ? ' disabled' : ''}>${e(n)}</button>`).join('')}</div>
<p class="dooms-join-muted">${picks.length} of ${offered.length} ticked.</p>
${errorLine(s)}${acts(btn('wbooks-next', 'Next', { primary: true, icon: 'chevron-right', off }), btn('wbooks-all', picks.length === offered.length ? 'Untick all' : 'Tick all', { off }), back(off))}`;
    }
    case 'books': {
        const books = Array.isArray(data.books) ? data.books : [];
        return `<h2>Attach the lorebooks that are on now?</h2><p>Do you want to attach all lorebooks currently active to this campaign?</p>
${books.length ? `<ul class="dooms-join-list">${books.map(b => `<li>${e(b)}</li>`).join('')}</ul>` : '<p class="dooms-join-muted">No lorebooks are on right now.</p>'}
<p class="dooms-join-muted">Yes saves this list with the campaign, and those books switch on by themselves whenever it's the active campaign.</p>
${errorLine(s)}${acts(btn('books:yes', 'Yes, attach them', { primary: true, icon: 'check', off: off || !books.length }), btn('books:no', 'No, finish without them', { off }), back(off))}`;
    }
    case 'fresh': {
        const f = s.fresh;
        const chars = Array.isArray(data.chars) ? data.chars : [];
        return `<div class="dooms-join-head"><h2>Make a new world</h2><button type="button" class="dooms-join-info" data-join="info" aria-expanded="${f.info}" aria-label="What is the Atlas?">i</button></div>
${f.info ? `<div class="dooms-join-about"><b>What is the Atlas?</b><p>${e(ATLAS_ABOUT)}</p></div>` : ''}
<label class="dooms-join-field"><span>Name</span><input data-join-input="world-name" maxlength="60" placeholder="For example: The Eld" value="${attr(f.name)}"></label>
<label class="dooms-join-field"><span>Description</span><textarea data-join-input="world-desc" rows="3" placeholder="What kind of place it is.">${e(f.desc)}</textarea></label>
${acts(btn('write-world', 'Write it for me', { icon: 'wand-magic-sparkles', off }))}
<div class="dooms-join-field"><span>Icon</span><div class="dooms-join-picks">${JOIN_WORLD_ICONS.map(i => `<button type="button" class="dooms-join-pick${f.icon === i ? ' is-on' : ''}" data-join="wicon" data-id="${i}" aria-label="${i}" aria-pressed="${f.icon === i}"><i class="fa-solid fa-${i}"></i></button>`).join('')}</div></div>
<div class="dooms-join-field"><span>Workshop characters who belong here (optional)</span><div class="dooms-join-chips">${chars.length ? chars.map(n => `<button type="button" class="dooms-join-chip${f.chars.includes(n) ? ' is-on' : ''}" data-join="wchar" data-id="${attr(n)}" aria-pressed="${f.chars.includes(n)}">${e(n)}</button>`).join('') : '<span class="dooms-join-muted">No Workshop characters yet.</span>'}</div></div>
<p class="dooms-join-muted">Places, clocks, cast and the generated ground can be set up later from the world's dashboard.</p>
${errorLine(s)}${acts(back(off), btn('fresh-next', 'Next: the campaign', { primary: true, icon: 'chevron-right', off }))}`;
    }
    case 'done': {
        const name = s.used ? s.used.name : s.camp.name;
        return `<div class="dooms-join-mark"><i class="fa-solid fa-${attr(s.used ? 'flag' : s.camp.emblem)}" aria-hidden="true"></i></div><h2>${e(name || 'The campaign')} is a campaign in ${e(world ? world.name : s.fresh.name)}</h2>
<p>${s.used ? 'This chat is part of it now.' : 'This chat is its first story.'} ${s.camp.books === 'yes' ? 'The lorebooks are attached and switch on whenever it is the active campaign.' : s.camp.books === 'no' ? (!s.used && Array.isArray(s.camp.picks) && s.camp.picks.length ? `It uses ${s.camp.picks.length} of the world's lorebooks.` : 'No lorebooks are attached yet.') : ''}</p>${acts(btn('go:ready', 'Next', { primary: true, icon: 'chevron-right' }))}`;
    }
    case 'alt-world': {
        const going = worlds.filter(w => w.campaigns.length);
        return `<h2>Which world is the campaign in?</h2><p class="dooms-join-muted">Only worlds with a campaign going are listed.</p>
<div class="dooms-join-worlds">${going.length ? going.map(w => worldCard(w, 'alt-world')).join('') : '<p class="dooms-join-muted">None of your worlds has a campaign yet.</p>'}</div>${acts(back(off), cancel(off))}`;
    }
    case 'alt-camp':
        return `<h2>Which campaign in ${e(world ? world.name : '')}?</h2><p class="dooms-join-muted">This chat becomes another storyline of the campaign you pick.</p>
<div class="dooms-join-rows">${(world ? world.campaigns : []).map(c => { const st = typeof data.storiesOf === 'function' ? data.storiesOf(c.id) : []; return `<button type="button" class="dooms-join-row" data-join="alt-camp" data-id="${attr(c.id)}"><i class="fa-solid fa-flag" aria-hidden="true"></i><span>${e(c.name)}<small>${st.length ? st.map((n, i) => (i === 0 ? `${e(n)} ${OG}` : e(n))).join(', ') : 'No stories yet'}</small></span><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>`; }).join('')}</div>${acts(back(off), cancel(off))}`;
    case 'alt-name':
        return `<h2>Name this storyline</h2><p class="dooms-join-muted">It sits beside ${e(s.alt.camp ? s.alt.camp.name : 'the campaign')}'s other stories. The first story is marked ${OG}.</p>
<label class="dooms-join-field"><span>Name</span><input data-join-input="alt-name" maxlength="80" placeholder="For example: Eli Vega's story" value="${attr(s.alt.name)}"></label>
<div class="dooms-join-two"><div><b>Shared by every story of the campaign</b><ul class="dooms-join-list"><li>The lorebooks the campaign switches on, from the ${OG} story</li><li>The map and every place on it</li><li>The clocks (what they are)</li><li>The cast in the World Builder</li></ul></div>
<div><b>Its own</b><ul class="dooms-join-list"><li>Its chapters</li><li>Its date and time, and where everyone is</li><li>How far each clock has run</li><li>Quests, inventory and the ledger</li><li>Its continuity book and its narrator card</li></ul></div></div>
${errorLine(s)}${acts(back(off), btn('alt-go', 'Add it', { primary: true, icon: 'chevron-right', off }))}`;
    case 'alt-og':
        return `<div class="dooms-join-mark">${OG}</div><h2>It shares the OG's lorebooks</h2><p>${e(s.alt.name || 'This story')} shares the lorebooks of ${e(s.alt.camp ? s.alt.camp.name : 'the campaign')}'s OG story: whenever the campaign is active, the same books switch on.</p>${acts(btn('go:ready', 'Got it', { primary: true }))}`;
    case 'ready':
        return `<div class="dooms-join-mark"><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i></div><h2>You're ready to go</h2><p>You can now use the Atlas to set up this world's map or start a new chapter.</p>${acts(btn('great', 'Great!', { primary: true }))}`;
    default:
        return '';
    }
}

/** The whole window around a step. */
export function joinShellHtml(inner) {
    return `<div class="dooms-join-veil" role="dialog" aria-modal="true" aria-label="Add this chat to the Atlas"><div class="dooms-join-card">${inner}</div></div>`;
}

/** What the model is asked for a description ("Write it for me"): of a campaign in a world, or of a new world. */
export function joinDescribePrompt({ kind = 'campaign', name = '', world = '', notes = '', recent = '' } = {}) {
    const what = kind === 'world'
        ? `a world for a roleplay story named "${name || 'unnamed'}"`
        : `a campaign named "${name || 'unnamed'}" set in the world ${world || 'of the story'}`;
    return {
        system: 'You write short descriptions for a roleplay app. Answer with the description only: two to four sentences, plain prose, no heading, no list, no names of real people.',
        user: `Write a description of ${what}.${notes ? `\nWhat is typed so far: ${notes}` : ''}${recent ? `\nThe chat so far, for flavour:\n${recent}` : ''}`,
    };
}

/** The model's answer made into a description: quotes, headings and labels taken off, cut to 1,000 characters. */
export function readDescription(text) {
    let t = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    t = t.replace(/^#+\s.*\n/, '').replace(/^(description|summary)\s*:\s*/i, '').replace(/^["“]|["”]$/g, '').trim();
    return t.slice(0, 1000);
}
