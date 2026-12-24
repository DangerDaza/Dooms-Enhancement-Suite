/**
 * The Atlas (docs/long-shot-plan.md D138, D142, D147): the world's map,
 * the whole screen. The sidebar (the world's name, the tabs: Places with
 * the search and the kinds, People, News, Rumours, Hooks) beside the
 * vector map; a marker opens its card (the distance from the party,
 * Travel here, what is said about the place). Opened from Atlas in the D
 * menu. Loaded on first open. The pure rendering is atlasViews.js, the
 * map atlasMap.js, the model src/utils/atlas.js.
 */
import { extensionSettings, lastGeneratedData, committedTrackerData } from '../../core/state.js';
import { ensureCss } from '../../core/cssLoader.js';
import { ensureChatState } from '../../core/chatGuard.js';
import { resolvePortrait } from './portraitBar.js';
import { pushWindow, popWindow, takesEscape } from './windowStack.js';
import { liveWorldConfig, BLANK_PACK_ID, recentChanges, publicEffects, normalizeWorldState } from '../../utils/liveWorld.js';
import { atlasModel, rememberPlaced, describeDistance, ATLAS_KINDS, ATLAS_SCALES, placeAt, unplace, addPin, removeMarker, restoreMarker, mergeInto, unmerge, editMarker, withScale, placeAll, applyTidyItem, withDrawn, moveInto, withGround, setCanon, wrapInRegion, toggleRoad, setRoadTime, describeJourney, describeLength, describeTime, travelHours, territoryAt, spotOnLand, normalizeBook, journeyGap, withWorld, describeRoad , labelSegments } from '../../utils/atlas.js';
import { worldGenState, worldGenDefaults, planWorldGen, applyWorldGen, worldReach, landsToName, applyNames } from '../../utils/atlasWorld.js';
import { randomSeed, WORLD_SHAPES } from '../../utils/worldGen.js';
import { safeImageUrl } from '../../utils/worldBoard.js';
import { getBook, setBook, proposeTidy, draftSetup, stopSetup, setupReach, draftFill, draftNames } from '../features/atlasBook.js';
import { editDraftPlace, setDraftInside, removeDraftPlace, applySetup, applyFill, fillOptions } from '../../utils/atlasSetup.js';
import { sceneFactsFrom } from '../../utils/questCut.js';
import { describeHooksResult } from '../../utils/questHooks.js';
import { recordCurrentScene, getWorldState, getActivePack, getPackError, advanceNow, describeAdvanceResult, isAdvancing, presentNamesFromTracker, isLiveWorldOn, loadPack, getPlacesRow, drawPlace, isDrawingPlace, describeDrawResult, WORLD_CHANGED_EVENT, moveChatToWorld, movedFrom, putChatWorldBack } from '../features/liveWorld.js';
import { sourceProblem } from '../features/imageGen.js';
import { startTravelCut, getPendingQuestCut, getCompletedQuests, QUESTS_DONE_CHANGED_EVENT } from '../features/questCut.js';
import { getHooks, isProposing, proposeHooks, takeHook, setHookAside, HOOKS_CHANGED_EVENT } from '../features/questHooks.js';
import { worldEmptyMessage, statusText, newsHtml, rumoursHtml, hooksHtml, doneHtml, peopleHtml, FEED_LIMITS } from './worldViews.js';
import { atlasDashHtml, dashClocks } from './atlasDashViews.js';
import { openFacePopover, closeFacePopover, isFacePopoverOpen } from './worldFace.js';
import { ATLAS_ID, ATLAS_TABS, openersLabel, openersNote, BUSY_HINT_MS, atlasShellHtml, atlasSideHtml, atlasPlacesHtml, atlasResultsHtml, atlasCardHtml, atlasStartHtml, atlasTrailHtml, atlasSetupHtml, atlasFillHtml, atlasScenesHtml, scenesRefusalText, atlasStartSceneHtml, atlasEndSceneHtml, atlasRoadHtml, roadTimeHours, atlasWorldGenHtml, worldGenFigureHtml, atlasNamesHtml , atlasSceneListHtml, atlasWaysHtml, atlasWorldHooksHtml, atlasCampaignGateHtml, atlasWorldChoiceHtml, sceneSummaryText } from './atlasViews.js';
import { isCanonOn } from '../features/canon.js';
import { isVoicesEnabled, getEngine, getEngineIfLoaded, unlockVoicesAudio } from '../voices/voiceBoot.js';
import { campaignStories, campaignOfWorld, worldBooks, setWorldBooks, addWorldBooks, campaignBookPicks, setCampaignBook, activeBookNames, lastScenePresent, sceneAway, deletePlan, scenesPlan, prepareAdopt, commitAdopt, adoptReach, stopAdopt, adoptPaused, dropAdoptRead, readAdoptLedger, isScene, isHubOn, atlasSource, setWorldBook, openSceneChat, HUB_CHANGED_EVENT, sceneStartPlan, prepareScene, commitScene, pendingStart, askOpenersAgain, cancelStart, stopStartWait, openersWanted, setOpenersWanted, openerLengthWanted, setOpenerLengthWanted, openersWarning, currentScene, prepareEnd, commitEnd, continueScene, canUndoEnd, undoEnd, startPlanFor, worldSource, worldEntry, worldNews, setNewsShared, removeWorldNews, campaignNow, campaignsDecide, campaignList, worldOfCampaign, worldsWithCampaigns, worldStories, lastStory, storyInFront, worldMap, setWorldMap, attachWorld, makeCampaignWorld, switchCampaign, makeCampaign, refreshScenes, setSceneAside, resumeScene, removeGoneScene, deleteScene, hubHooks, isHooksBusy, proposeHubHooks, setHubHookAside, chatNeedsJoin } from '../features/hub.js';
import { describeStartResult, describeEndResult, describeDeleteResult, gapOf, hubConfig, packOf, readDirection, describeDirection, openersCount, openerLength, startStepWords, elapsedWords, MAX_NOTE } from '../../utils/hub.js';

const MOVE_KEY = 'dooms-atlas-moving';

const TAB_KEY = 'dooms-atlas-tab';
const HIDDEN_KEY = 'dooms-atlas-hidden';
const FOLD_KEY = 'dooms-atlas-folded';
const FEED_KEY = 'dooms-world-feed';    // the key the Map window used: the choice made there is kept (D195)

let built = false;
let isOpen = false;
let tab = readTab();
let hidden = readHidden();
let folded = readFlag(FOLD_KEY);
let feedLimit = readFeed();
let query = '';
let result = '';
let travelling = false;
let board = null;         // the mounted map (atlasMap.js)
let boardWorld = '';      // the world the mounted map shows: another world's opens fitted
let boardView = null;     // the view kept across a close, with its world
let mountToken = 0;
let model = null;
let moving = readFlag(MOVE_KEY);    // markers can be dragged
let armed = null;         // what waits for a tap on the map: { kind: 'place', id, label } (a tray row) or { kind: 'add' } (a new marker)
let cardMode = 'view';    // the open card: 'view' | 'edit' | 'merge'
let tidy = { busy: false, items: [], error: '', asked: false };    // the clean-up pass: what it proposed, to be approved (D155)
let tidyChat = null;      // the chat the proposals are about: another chat's are dropped
let layer = '';           // the place whose map is drawn; '' for the top map (D156)
let layerWorld = '';      // the world that layer belongs to: another world opens on its top map
let roading = null;       // roads are being drawn (D164): { first: '' | the marker picked first }, or null
let setup = null;         // the set-up in hand (D159): { step, notes, reach, cost, progress, draft, error, note, world }, or null
let undoBook = null;      // the book as it was before a set-up was applied, with its world: one Undo, until the Atlas closes
let startDismissed = '';   // the world whose Start panel was waved away this session
let brokenPicture = '';   // a world's picture that would not load: the drawn land stands in

let dashPanel = '';        // the dashboard's open panel: 'clocks', 'books' or none
let dashOnNow = [];        // the lorebooks switched on now, read when the books panel opens (D242)
let dashBooksBusy = false;

function readTab() {
    try { const raw = localStorage.getItem(TAB_KEY); return ATLAS_TABS.some(t => t.id === raw) ? raw : ATLAS_TABS[0].id; } catch (e) { return ATLAS_TABS[0].id; }
}
function readHidden() {
    try { const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]'); return Array.isArray(raw) ? raw.filter(id => ATLAS_KINDS.some(k => k.id === id)) : []; } catch (e) { return []; }
}
function readFlag(key) {
    try { return localStorage.getItem(key) === '1'; } catch (e) { return false; }
}
function readFeed() {
    try { const n = Number(localStorage.getItem(FEED_KEY)); return FEED_LIMITS.includes(n) ? n : FEED_LIMITS[0]; } catch (e) { return FEED_LIMITS[0]; }
}
function keep(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* no storage */ }
}

const root = () => `#${ATLAS_ID}`;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function portraitOf(name) {
    try { return resolvePortrait(name) || ''; } catch (e) { return ''; }
}

// What the Atlas shows (D173): the chat in front, or, when that chat is a scene that has ended, the world's memory:
// the world has moved on from an ended scene, so its chat no longer says how things stand. Read anew on every draw.
let source = { kind: 'chat' };
const between = () => source.kind === 'world';
// A world shown from its memory (D194), as between scenes, whatever chat is in front; '' for the chat's own world. Which
// world that is, is the campaign's to say (D213): see campaignView. Let go when the Atlas closes.
let picked = '';
let pickedPack = null;    // its pack, loaded when it is picked
// The campaign's world (D213). The Lore Library's active campaign decides the world the Atlas shows, as it decides which
// version of a character is in play. `view` is that decision, read anew on every draw.
let view = { hub: false, on: false, gate: '', pick: '', campaign: null, world: '', front: false, stranger: false, story: '', stories: [], apart: false };    // hub: scenes are on; on: campaigns decide the world; front: the chat in front is what is shown; stranger: that chat is not part of the campaign's world
let pinned = '';          // a world asked for by name (the World Builder, Settings, "Show it"): shown in place of the campaign's until the Atlas closes
let showFront = null;     // the chat in front shown in place of the campaign's world: true (asked for: "Show this chat", an End from the D menu), false (the world asked for), null (not asked: the chat while nothing has been played in the world, D214)
let changing = false;     // the campaign's world is being chosen again (Change)
let campaignBusy = false; // a campaign is being switched to or made, a world attached
let campaignError = '';   // what that could not do, said on the panel that asked
let opening = '';         // the world being loaded to be shown
let followWait = null;    // that load, for whoever must wait for it
let justMoved = false;    // the chat in front was moved to the campaign's world in this sitting: Put it back is offered (D215)
let storyChoice = '';     // the story picked in the list, where a world has more than one (D216); '' for the chat in front's, else the one played last
let newsOpen = false;     // the world's news between its stories (D235) is unfolded under the story chooser
let deleting = '';        // the scene whose Delete was pressed and waits for "Delete scene N" or "Keep it" (D197)
let deletingNow = '';     // the scene being deleted
let removal = null;       // what deleting the scene asked about would take back (D206): { id, loading } until its log is read, then the plan
/** The pack the Atlas draws: the picked world's, else the chat's. */
const thePack = () => (picked ? pickedPack : getActivePack());
let startPlan = { ok: false, reason: '' };    // whether a scene can be started from here, and in which world (D174); read anew on every draw

/** The world's state as the Atlas draws it: the chat's, or between scenes the memory's. */
function theState() {
    if (!between()) return getWorldState();
    try { return normalizeWorldState(source.memory.stores.dooms_world); } catch (e) { return null; }
}

/** The map's book as the Atlas draws it: the chat's, or between scenes the world's own copy. */
function theBook() {
    if (!between()) return getBook();
    // Between scenes: the world's one map (D217), shared by its stories; from before it had one, the story's own copy.
    let shared = null;
    try { shared = worldMap(packOf(source.worldId)); } catch (e) { shared = null; }
    return normalizeBook(shared || source.memory.stores.dooms_atlas);
}

/** The book saved where it was read from. '' when it was; else why not, in words. */
function saveTheBook(next) {
    // A place the story named, once it is on the map, is on it for every story of the world (D217).
    let book = next;
    try { book = rememberPlaced(next, model); } catch (e) { book = next; }
    if (!between()) return setBook(book) ? '' : 'The map could not be saved: no chat is open.';
    // Between scenes the map is the world's own (D217): saved there, whatever scene of whatever story is being played.
    if (setWorldMap(packOf(source.worldId), book)) return '';
    const r = setWorldBook(source.worldId, book, { pack: picked ? pickedPack : null });    // a world that is not the player's own keeps it in its memory, as before (D173, D194)
    if (r.ok) { source = { ...source, memory: { ...source.memory, stores: { ...source.memory.stores, dooms_atlas: normalizeBook(book) } } }; return ''; }
    if (r.reason === 'scene-open') return `Chapter ${sceneNumber(r.scene.id)} is being played: the map is changed there. "Go to it" is under the world's name.`;
    return 'The map could not be saved: this world has no memory yet.';
}

/**
 * When the world last moved and when it moves next (D178). In a long chat: by the count of replies, as ever. In a
 * scene the world is held and moves when the scene ends; between scenes it has moved, and moves again with the next.
 */
function statusLine(state, cfg) {
    const full = statusText(state, cfg);
    let cur = null;
    try { cur = picked ? null : currentScene(); } catch (e) { cur = null; }    // a world shown from its memory is between scenes, whatever scene the chat in front is (D213)
    if (!cur && !between()) return full;
    const last = full.split(' · ')[0];
    if (cur && !cur.ended) return `${last} · held while chapter ${sceneNumber(cur.mark.scene)} is played: the clocks tick when it ends.`;
    return `${last} · the clocks tick when a chapter ends, and for the time that passes before the next.`;
}

const sceneNumber = (id) => { const m = /^s(\d+)$/.exec(String(id || '')); return m ? m[1] : '?'; };

function sceneFacts() {
    if (between()) { const f = source.memory.facts || {}; return { date: f.date || '', time: f.time || '', location: f.location || '', weather: f.weather || '' }; }
    try { return sceneFactsFrom(lastGeneratedData.infoBox || committedTrackerData.infoBox) || {}; } catch (e) { return {}; }
}

function playerName() {
    try { const ctx = window.SillyTavern && window.SillyTavern.getContext ? window.SillyTavern.getContext() : null; return ctx && ctx.name1 ? String(ctx.name1) : ''; } catch (e) { return ''; }
}

function chatOpen() {
    try { const ctx = window.SillyTavern && window.SillyTavern.getContext ? window.SillyTavern.getContext() : null; return !!(ctx && (ctx.characterId !== undefined && ctx.characterId !== null || ctx.groupId)); } catch (e) { return false; }
}

/** Whether nothing has been played in one of the player's own worlds: it has no story yet (D216). */
function untouched(worldId) {
    try { return worldStories(packOf(worldId)).length === 0; } catch (err) { return true; }
}

/**
 * What the campaign that is on makes the Atlas show (D213), nothing
 * changed. `gate`: 'campaign' when none is on, 'world' when the one that
 * is has no world, '' when there is something to show. `pick`: the story
 * to show from its memory; '' when the chat in front is what is shown.
 *
 * A world holds many stories (D216): each has its own scenes and its own
 * memory. `story` is the one shown: the one picked in the list; else the
 * one the chat in front belongs to (a scene of it, or the chat it began
 * from); else the one played last; else, in a world nothing has been
 * played in, the world's own beginning. `stories` is the world's list.
 *
 * The chat in front is shown (D214) when it is the story as it stands (a
 * scene of it; in an empty world, a chat of that world); when it was
 * asked for (`front`: "Show this chat", an End); and, not asked, when it
 * is an ordinary chat of another world and nothing has been played in
 * the campaign's world yet. `stranger`: a chat is in front and is not of
 * the campaign's world. `apart`: it is of that world, and of no story.
 *
 * With scenes off the Atlas is the chat's own map, as ever; so it is
 * with the Lore Library off (`on` false), where only a world asked for
 * by name is shown.
 */
function campaignView() {
    let hub = false;
    let on = false;
    try { hub = isHubOn(); on = hub && campaignsDecide(); } catch (e) { hub = false; on = false; }
    const none = { hub, on: false, gate: '', pick: '', campaign: null, world: '', front: false, stranger: false, story: '', stories: [], apart: false };
    if (!hub) return none;
    let campaign = null;
    let world = '';
    let cur = null;
    let st = null;
    let mine = '';
    if (on) { try { campaign = campaignNow(); world = campaign ? worldOfCampaign(campaign.id) : ''; } catch (e) { campaign = null; world = ''; } }
    try { cur = currentScene(); } catch (e) { cur = null; }
    try { st = getWorldState(); } catch (e) { st = null; }
    try { mine = storyInFront(); } catch (e) { mine = ''; }    // the story the chat in front belongs to
    const ofWorld = (w) => (cur ? packOf(cur.worldId) === w : !!st && st.pack === w);    // the chat in front is of that world
    // The story of a world that is shown, and whether the chat in front is that story as it stands.
    const storyOf = (w) => {
        let list = [];
        try { list = worldStories(w); } catch (e) { list = []; }
        // A world holds many campaigns (D238): shown for a campaign, the stories are that campaign's own, never a
        // neighbour's. (A world asked for by name, or with the Lore Library off, lists every story it has.)
        let own = false;
        if (on && campaign && w === world) {
            try { const ids = new Set(campaignStories(campaign.id)); list = list.filter(x => ids.has(x.id)); own = true; } catch (e) { own = false; }
        }
        const picked1 = storyChoice && packOf(storyChoice) === w && list.some(x => x.id === storyChoice) ? storyChoice : '';
        let last = '';
        try { last = own ? ((list.slice().sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0))[0] || {}).id || '') : lastStory(w); } catch (e) { last = ''; }
        return { list, story: picked1 || (mine && packOf(mine) === w ? mine : '') || last || w };
    };
    const liveIn = (story, list) => (cur ? cur.worldId === story : !!st && st.pack === packOf(story) && list.length === 0);
    const stranger = on && !!world && (!!cur || !!st) && !ofWorld(world);
    const out = { hub, on, gate: '', pick: '', campaign, world, front: false, stranger, story: '', stories: [], apart: false };
    if (showFront === true && (cur || st)) { const f = world ? storyOf(world) : { list: [], story: '' }; return { ...out, front: true, story: f.story, stories: f.list }; }
    if (pinned) { const f = storyOf(pinned); return { ...out, story: f.story, stories: f.list, pick: liveIn(f.story, f.list) ? '' : f.story }; }
    if (!on) return none;
    if (!campaign) return { ...out, gate: 'campaign', campaign: null, world: '' };
    if (!world) return { ...out, gate: 'world', world: '' };
    const f = storyOf(world);
    // Not asked either way: an ordinary chat in front, and nothing played in the campaign's world yet, is what there is to see.
    if (showFront === null && stranger && !cur && f.list.length === 0) return { ...out, front: true, story: f.story, stories: f.list };
    const apart = !stranger && !cur && !!st && !mine && f.list.length > 0;    // a chat of this world that is part of none of its stories
    return { ...out, story: f.story, stories: f.list, apart, pick: liveIn(f.story, f.list) ? '' : f.story };
}

/** The world the campaign asks for, shown: let go at once when the chat in front is the world, loaded when it is another. Called before every draw. */
function follow() {
    view = campaignView();
    if (!view.hub) return;
    if (view.gate) { picked = ''; pickedPack = null; opening = ''; return; }
    if (view.pick === picked) { if (opening && opening !== picked) opening = ''; return; }
    // Playing the chat in front as scenes is about that chat: the world shown stays under its panel until the panel is closed.
    if (setup && setup.scenes) return;
    if (!view.pick) { picked = ''; pickedPack = null; opening = ''; return; }
    if (opening === view.pick) return;    // being loaded
    if (endRunning() || (setup && (setup.step === 'busy' || setup.step === 'opening'))) return;    // something is being written: the world shown stays until it is done
    const want = view.pick;
    opening = want;
    followWait = pickWorld(want).catch(() => {}).then(() => { if (opening === want) opening = ''; });
}

/** The world in front and what the map draws of it; null while there is nothing to draw. */
function read() {
    view = campaignView();
    // Nothing is drawn while the Atlas asks for a campaign or for its world, or while the campaign's world is being loaded.
    // (A world not loaded because something is being written is not waited for: what is shown stays until that is done.)
    if (view.hub && (view.gate || (view.pick && view.pick !== picked && opening === view.pick))) {
        source = { kind: 'chat' };
        startPlan = { ok: false, reason: view.gate ? 'gate' : 'opening' };
        model = null;
        const word = view.gate === 'campaign' ? 'Pick a campaign: its world is drawn here.' : view.gate === 'world' ? `${esc(view.campaign.name)} is in no world yet: put it in one, and the world is drawn here.` : 'Opening the world…';
        return { state: null, pack: null, cfg: liveWorldConfig(extensionSettings), empty: `<p>${word}</p>`, gate: view.gate };
    }
    if (picked) {
        // A picked world (D194): its memory, whatever chat is in front. One that is gone (deleted, the hub switched off) is let go;
        // so is one whose scene is now the chat in front (Go to it, a scene resumed): that chat is the world.
        try { const cur = currentScene(); if (cur && cur.worldId === picked) { picked = ''; pickedPack = null; } } catch (e) { /* the pick stands */ }
    }
    if (picked) {
        let src = null;
        try { src = isHubOn() && pickedPack ? worldSource(picked, pickedPack) : null; } catch (e) { src = null; }
        if (src) source = src; else { picked = ''; pickedPack = null; }
    }
    if (!picked) { try { source = atlasSource(); } catch (e) { source = { kind: 'chat' }; } }
    try { startPlan = picked ? startPlanFor(picked) : sceneStartPlan(); } catch (e) { startPlan = { ok: false, reason: 'error' }; }
    const pack = thePack();
    // The memory is this chat's world's: a memory of another world (the chat's world was changed under it) is not shown over this pack.
    if (!picked && between() && !(pack && source.memory.stores.dooms_world && source.memory.stores.dooms_world.pack === pack.id)) source = { kind: 'chat' };
    const state = theState();
    const cfg = liveWorldConfig(extensionSettings);
    const empty = worldEmptyMessage({ state, pack, cfg, packError: picked ? '' : getPackError(), masterOn: !!extensionSettings.enabled });
    if (empty) { model = null; return { state, pack, cfg, empty }; }
    const world = `${state.pack || ''}|${state.name || ''}`;
    if (layerWorld !== world) { layer = ''; layerWorld = world; }
    model = atlasModel({ pack, state, player: playerName(), book: theBook(), layer });
    layer = model.layer;    // a layer that is gone (deleted, merged away) falls back to the top map
    return { state, pack, cfg, empty: '' };
}

/** What is said that names a place: the street's lines and the latest changes with its name in them. */
function saidAbout(marker, { state, pack, cfg }) {
    const low = String(marker.label || '').toLowerCase();
    if (!low || !state || !pack) return { rumours: [], news: [] };
    const names = (text) => String(text || '').toLowerCase().includes(low);
    let rumours = [];
    let news = [];
    try { rumours = publicEffects(state, pack).filter(x => names(x.text) || ((pack.clocks.find(c => c.id === x.id) || {}).place === marker.id)).map(x => x.text); } catch (e) { rumours = []; }
    try { news = recentChanges(state, pack, { limit: 50, spoilerFree: !!cfg.spoilerFree }).filter(c => names(c.text)).map(c => c.text); } catch (e) { news = []; }
    return { rumours, news };
}

function cardFor(marker) {
    const ctx = read();
    if (!model) return '';
    const m = model.markers.find(x => x.id === marker.id) || marker;
    const said = cardMode === 'view' ? saidAbout(m, ctx) : { rumours: [], news: [] };
    const pending = getPendingQuestCut();
    const others = model.all.filter(x => x.id !== m.id).map(x => ({ id: x.id, label: x.label, layerLabel: x.layerLabel, inside: x.inside })).sort((a, b) => a.label.localeCompare(b.label));
    return atlasCardHtml({
        marker: m, mode: cardMode, others,
        distance: describeDistance(model, model.party, m.id),
        canTravel: isLiveWorldOn() && chatOpen() && !between(),    // between scenes there is no chat to travel in: a scene is started instead
        travelling: travelling || !!(pending && pending.kind === 'travel'),
        rumours: said.rumours, news: said.news, portraits: portraitOf,
        canStart: startPlan.ok, sceneNo: startPlan.ok ? startPlan.number : 0,
        draw: drawFor(m),
    });
}

/**
 * Whether a place's picture can be drawn from its card (D195, the old Map
 * window's Draw): a place the story has been to in the chat in front (the
 * picture is described from the scenes there). Not between scenes, where
 * there is no chat to read. null when there is nothing to draw from.
 */
function drawFor(m) {
    if (between() || cardMode !== 'view') return null;
    let row = null;
    try {
        // The place itself; else the room of it the story was last in (the map folds "House - Bedroom" into the house; the row is newest first).
        const rows = getPlacesRow();
        const low = String(m.label || '').toLowerCase();
        row = rows.find(p => p.id === m.id) || rows.find(p => { const first = labelSegments(p.label)[0]; return !!first && first.toLowerCase() === low; }) || null;
    } catch (e) { row = null; }
    if (!row) return null;
    let busy = '';
    let problem = '';
    try { busy = isDrawingPlace() || ''; } catch (e) { busy = ''; }
    try { problem = sourceProblem() || ''; } catch (e) { problem = ''; }
    return { id: row.id, drawn: !!row.drawn, busy: !!busy, mine: busy === row.id, problem };
}

/** A road's card (D165): the places it joins, what it is as drawn, its set time. */
function roadCardFor(route) {
    if (!model) return '';
    const r = model.routes.find(x => (x.a === route.a && x.b === route.b) || (x.a === route.b && x.b === route.a)) || route;
    const scale = model.measure.scale;
    return atlasRoadHtml({
        a: { id: r.a, label: labelOf(r.a) }, b: { id: r.b, label: labelOf(r.b) },
        drawn: describeRoad(model, r.a, r.b),    // on a generated world the ground under the road counts (D185)
        hours: r.hours || 0,
        unit: scale === 'world' || scale === 'region' ? 'days' : 'minutes',
    });
}

/** The world's own picture, when it has one that loads (D154). */
function pictureOf(pack) {
    const m = pack && pack.map;
    if (layer || !m || !m.image || m.image === brokenPicture || theBook().drawn) return null;    // the picture is the top map's; a place's own map is drawn
    const image = safeImageUrl(m.image);
    return image && m.width > 0 && m.height > 0 ? { image, width: m.width, height: m.height } : null;
}

/** The book changed: saved with the chat, everything drawn again. */
function commit(next, word = '') {
    const refused = saveTheBook(next);
    if (refused) { result = refused; render(); return false; }
    result = word;
    render();
    return true;
}

/** The word across the top of the map while something waits for a tap. */
function setHint(text) {
    const $h = $(`${root()} .dooms-atlas-hint`);
    $h.prop('hidden', !text).text(text || '');
}

/** A phone's width (D196): the sidebar and the map take turns at the whole screen there. */
function isPhone() {
    try { return !!(window.matchMedia && window.matchMedia('(max-width: 720px)').matches); } catch (e) { return false; }
}

/**
 * The window the size of the screen, by hand where the stylesheet did not
 * manage it (D196). A fixed window is laid out against the screen unless
 * something above it has taken that place (a transform, a filter): then
 * "the whole screen" in the stylesheet is that thing's box, which on a
 * phone has been seen short. Measured after it is shown; left alone when
 * it already covers the screen.
 */
function fitToScreen() {
    const el = document.querySelector(root());
    if (!el || !isOpen) return;
    for (const p of ['left', 'top', 'width', 'height']) el.style.removeProperty(p);
    const vw = window.innerWidth, vh = window.innerHeight;
    if (!(vw > 0 && vh > 0)) return;
    const r = el.getBoundingClientRect();
    if (Math.abs(r.left) < 2 && Math.abs(r.top) < 2 && Math.abs(r.width - vw) < 3 && Math.abs(r.height - vh) < 3) return;
    el.style.left = `${Math.round(-r.left)}px`;
    el.style.top = `${Math.round(-r.top)}px`;
    el.style.width = `${vw}px`;
    el.style.height = `${vh}px`;
}

function arm(next) {
    armed = next;
    if (armed && isPhone() && !folded) setFolded(true);    // what waits for a tap on the map needs the map in sight
    setHint(!armed ? '' : armed.kind === 'add' ? 'Tap the map where the new marker goes. Esc cancels.' : `Tap the map where ${armed.label} goes. Esc cancels.`);
    $(root()).toggleClass('is-armed', !!armed);
    $(`${root()} .dooms-atlas-tool[data-act="add"]`).toggleClass('is-on', !!armed && armed.kind === 'add');
    $(`${root()} .dooms-atlas-tray-row`).each(function () { $(this).toggleClass('is-armed', !!armed && armed.kind === 'place' && this.getAttribute('data-id') === armed.id); });
}

/** Roads on or off (D164). On: what waited for a tap is let go, the cards close, and a click on a marker picks it. */
function setRoading(on) {
    roading = on ? { first: '' } : null;
    if (on) { arm(null); if (board) board.closeCard(); }
    if (board) board.update({ picking: !!roading, picked: '' });
    $(`${root()} .dooms-atlas-tool[data-act="roads"]`).toggleClass('is-on', !!roading);
    $(root()).toggleClass('is-roading', !!roading);
    setHint(roading ? 'Roads: click a place, then another, to join them. Click two joined places to take their road away. Esc ends.' : '');
}

/** A marker picked while roads are drawn: the first is held; the second makes or takes away the road between the two. */
function pickForRoad(id) {
    if (!roading || !model) return;
    if (!roading.first || roading.first === id) { roading = { first: roading.first === id ? '' : id }; if (board) board.update({ picked: roading.first }); return; }
    const a = roading.first;
    const had = model.routes.some(r => (r.a === a && r.b === id) || (r.a === id && r.b === a));
    roading = { first: '' };
    if (board) board.update({ picked: '' });
    commit(toggleRoad(theBook(), a, id, model), had ? `The road between ${labelOf(a)} and ${labelOf(id)} is gone.` : `A road joins ${labelOf(a)} and ${labelOf(id)}.`);
    setHint('Roads: click a place, then another, to join them. Click two joined places to take their road away. Esc ends.');
}

/** The region whose land a spot of the shown map is on, or '' (D166). */
function landAt(at) {
    return model ? territoryAt(model, at.x, at.y) : '';
}

/**
 * A spot on a region's land, as it is on that region's own map (D168): the same spot while the land lies there as
 * it does here, and the matching spot of the land when it is laid wider, or elsewhere, to hold its places.
 */
function spotInside(into, at) {
    const inner = atlasModel({ pack: thePack(), state: theState(), player: playerName(), book: theBook(), layer: into });
    return inner.layer === into ? spotOnLand(inner.realm, at) : at;
}

/** A place put down at a spot of the shown map: on it, or, when the spot is on a region's land and the place is no region itself, inside that region. */
function putDown(id, at) {
    const item = model ? [...model.tray, ...model.markers].find(x => x.id === id) : null;
    const into = item && item.kind === 'region' ? '' : landAt(at);
    commit(placeAt(theBook(), id, into ? spotInside(into, at) : at, into || layer), into ? `${labelOf(id)} is inside ${labelOf(into)} now: click its land to enter it.` : '');
}

/** The map tapped: what was waiting lands there. */
function tapped(at) {
    if (!armed) return;
    const a = armed;
    arm(null);
    if (a.kind === 'place') { putDown(a.id, at); return; }
    const into = landAt(at);
    const spot = into ? spotInside(into, at) : at;
    const made = addPin(theBook(), { label: 'New place', x: spot.x, y: spot.y, layer: into || layer });
    if (!commit(made.book, into ? `The new place is inside ${labelOf(into)}: this is its map.` : '')) return;
    if (into) setLayer(into);    // put down on a region's land, it is inside that region: its map is shown, the new marker open on its name
    if (!board) return;
    board.open(made.id);    // opening closes any other card, which sets the mode back to reading
    cardMode = 'edit';      // the new marker opens on its name
    board.redrawCard();
}

/** The world whose scenes the Atlas lists (D193): the picked one, the scene in front's, or the chat's own when it is played as scenes. '' when none. */
function hubWorld() {
    try {
        if (!isHubOn()) return '';
        if (picked) return picked;
        const cur = currentScene();
        if (cur) return cur.worldId;
        return storyInFront();    // the story this chat began (D216); '' for a chat that is part of none
    } catch (e) { return ''; }
}

/** Why a scene cannot be started from here, in words; '' when one can. */
function whyNoStart() {
    if (startPlan.ok) return '';
    const sc = startPlan.scene;
    if (startPlan.reason === 'scene-open') return `${sc ? `Chapter ${sceneNumber(sc.id)}${sc.title ? ` (${sc.title})` : ''}` : 'A chapter'} is open: end it or set it aside first.`;
    if (startPlan.reason === 'not-scenes') return 'This chat\'s world is not played as chapters yet: Play as chapters, at the foot, begins it from here.';
    if (startPlan.reason === 'no-card') return 'This world has no narrator card yet: pick one in Settings → Live World → The Hub.';
    if (startPlan.reason === 'off') return 'Chapters are off: Settings → Live World → The Hub switches them on.';
    return describeStartResult(startPlan);
}

/**
 * The campaign the story shown belongs to, when that is not the campaign picked (D238): the campaign picked has no
 * story in the world yet, and what is in front (a chapter being played, or the story played last) is a neighbour's.
 * Its chapters are then not listed, ended or started under the picked campaign's name. Null when they are the same.
 */
function otherCampaign() {
    try {
        const shown = hubWorld();
        const c = shown && view.on && view.campaign ? campaignOfWorld(shown) : null;
        return c && c.id !== view.campaign.id ? c : null;
    } catch (e) { return null; }
}

/** That, in words. */
function otherWords(theirs) {
    let here = false;
    try { here = !picked && !!currentScene(); } catch (e) { here = false; }
    const mine = view.campaign ? view.campaign.name : 'This campaign';
    return here
        ? `The chat that is open is a chapter of ${theirs.name}, not of ${mine}. Pick ${theirs.name} above to see its chapters, or open ${mine}'s own chat and press Atlas there.`
        : `${mine} has no story here yet. Open the chat it is played in and press Atlas: its first chapter starts from there.`;
}

/** The campaign whose ticks the dashboard's lorebooks show (D242): the active one when it sits in the world shown, else none. */
function dashCampaign(pack) {
    try { return pack && view.on && view.campaign && view.world === pack.id ? view.campaign : null; } catch (e) { return null; }
}

/** The world's lorebooks for the dashboard (D242). */
function dashBooks(pack) {
    if (!pack) return null;
    try {
        const c = dashCampaign(pack);
        const list = c ? campaignBookPicks(c.id).books : worldBooks(pack.id).map(name => ({ name, on: false }));
        const listed = new Set(list.map(b => b.name));
        return { campaign: c ? c.name : '', list, onNow: dashOnNow.filter(n => !listed.has(n)).length, busy: dashBooksBusy };
    } catch (e) { return null; }
}

function tabBody({ state, pack, cfg }) {
    // The dashboard (D240): the time, what has changed, the chapter being played, and the ways on from there.
    if (tab === 'home') {
        const shown = hubWorld();
        // The story shown is another campaign's (this campaign has none in the world yet, and no chat of its own is in
        // front): its chapters are not this campaign's to end, start or list.
        const theirs = otherCampaign();
        const other = !!theirs;
        const id = other ? '' : shown;
        const entry = id ? worldEntry(id) : null;
        let cur = null;
        try { cur = other ? null : currentScene(); } catch (e) { cur = null; }
        const here = !picked && cur && !cur.ended ? { id: cur.mark.scene, number: sceneNumber(cur.mark.scene), title: (cur.scene && cur.scene.title) || '', here: true } : null;
        const away = !here && !other && between() && source.open ? { id: source.open.id, number: sceneNumber(source.open.id), title: source.open.title || '', here: false } : null;
        let changes = [];
        try { changes = state && pack ? recentChanges(state, pack, { limit: 5, spoilerFree: !!cfg.spoilerFree }) : []; } catch (e) { changes = []; }
        let undo = null;
        try { const c = picked || other ? null : canUndoEnd(); if (c && c.ok) undo = { number: sceneNumber(c.scene) }; } catch (e) { undo = null; }
        const story = view.stories && view.stories.length > 1 ? (view.stories.find(x => x.id === id) || { name: '' }).name : '';
        return atlasDashHtml({ facts: sceneFacts(), changes, clocks: dashClocks(pack, state), open: here || away, chapters: entry ? entry.scenes.length : null, places: model ? model.markers.length + (Array.isArray(model.tray) ? model.tray.length : 0) : 0, start: other ? { ok: false, why: otherWords(theirs) } : { ok: startPlan.ok, number: startPlan.number, why: startPlan.ok ? '' : whyNoStart() }, undo, read: !other && !id && adoptHere(), story, canAdvance: !other && !between(), advancing: isAdvancing(), world: (pack && pack.name) || '', panel: dashPanel, books: dashBooks(pack) });
    }
    // Every line of News and Rumours and every face of People is a way into a scene while one can be started (D193).
    if (tab === 'people') return atlasWaysHtml({ kind: 'person', on: startPlan.ok, number: startPlan.number, body: peopleHtml({ state, pack, portraits: portraitOf, present: between() ? [] : presentNamesFromTracker(), sceneText: sceneFacts().location || '' }) });
    if (tab === 'news') return atlasWaysHtml({ kind: 'news', on: startPlan.ok, number: startPlan.number, body: newsHtml({ state, pack, cfg, feed: feedLimit }) });
    if (tab === 'rumours') return atlasWaysHtml({ kind: 'rumour', on: startPlan.ok, number: startPlan.number, body: rumoursHtml({ state, pack, cfg }) });
    if (tab === 'scenes') {
        const id = hubWorld();
        const entry = id ? worldEntry(id) : null;
        let front = '';
        try { const cur = currentScene(); if (cur && cur.worldId === id) front = cur.mark.scene; } catch (e) { front = ''; }
        return atlasSceneListHtml({ scenes: entry ? entry.scenes : [], plan: startPlan, why: whyNoStart(), front, deleting, busy: deletingNow, removal, plot: entry ? entry.plot : '' });
    }
    // Under the hooks, the quests completed in this chat (the old Map window's own panel; the owner kept it, 2026-11-10).
    if (tab === 'hooks') {
        // Between scenes the round is the world's own, in its memory (D193): asked for there, played as a scene, set aside there.
        if (between()) { const st = source.memory.stores; return atlasWorldHooksHtml({ hooks: hubHooks(source.worldId), busy: isHooksBusy(source.worldId), sceneOpen: !!source.open, canStart: startPlan.ok, why: whyNoStart() }) + doneHtml({ done: Array.isArray(st.dooms_quests_done) ? st.dooms_quests_done : [] }); }
        return hooksHtml({ hooks: getHooks(), busy: isProposing() }) + doneHtml({ done: getCompletedQuests() });
    }
    return atlasPlacesHtml({ markers: model ? model.markers : [], tray: model ? model.tray : [], deleted: model ? model.deleted : [], query, hidden, armed: armed && armed.kind === 'place' ? armed.id : '', scale: model ? model.measure.scale : 'town', tidy, all: model ? model.all : [], layer, layerLabel: model ? model.layerLabel : '', ground: model ? model.ground : 'country', world: model ? model.world : null, toName: model && model.world ? landsToName(model).length : 0 });
}

/** A world of the player's own by its id: its name, the campaign it is attached to, how many scenes it has. */
function worldRow(id) {
    let list = [];
    try { list = worldsWithCampaigns(); } catch (e) { list = []; }
    return list.find(w => w.id === id) || { id, name: id, campaign: '', campaignName: '', scenes: 0 };
}

/** The world the chat in front is of, when it is one of the player's own: a scene's world, else the chat's own. Null when it has none. */
function frontWorld() {
    let cur = null;
    try { cur = currentScene(); } catch (e) { cur = null; }
    let id = cur ? packOf(cur.worldId) : '';
    if (!id) { try { const st = getWorldState(); id = st && st.pack && st.pack !== BLANK_PACK_ID ? String(st.pack) : ''; } catch (e) { id = ''; } }
    let list = [];
    try { list = worldsWithCampaigns(); } catch (e) { list = []; }
    const w = id ? list.find(x => x.id === id) : null;
    return w ? { world: { id: w.id, name: w.name }, campaign: w.campaign ? { id: w.campaign, name: w.campaignName } : null, scene: cur ? sceneNumber(cur.mark.scene) : '' } : null;
}

/**
 * The word under the campaign when the chat in front and the world shown
 * are not the same thing (D213, D214): the chat in front is not part of
 * the campaign's world (an ordinary chat of its own, a scene of another
 * world), or the world shown is not the campaign's (one asked for by
 * name). It says which is shown, and offers the other and what puts the
 * mix-up right: this chat as where the world begins, the campaign that
 * world belongs to, the world made this campaign's.
 */
function mixup() {
    if (!view.on || view.gate) return null;
    const now = view.campaign;
    const mine = now && view.world ? worldRow(view.world) : null;
    const front = frontWorld();    // the world of the chat in front, when it is one of the player's own
    const toWorld = now ? (mine ? { act: 'pin-drop', label: `Show ${mine.name}` } : { act: 'pin-drop', label: `Give ${now.name} a world` }) : { act: 'pin-drop', label: 'Pick a campaign' };
    const fixes = (other) => {
        const out = [];
        if (other.campaign && (!now || other.campaign !== now.id)) out.push({ act: 'campaign-switch', id: other.campaign, label: `Switch to ${other.campaignName}`, title: `${other.campaignName} becomes the active campaign: its lorebooks on, its versions of the characters in play` });
        if (!other.campaign && now) out.push({ act: 'world-use', id: other.id, label: `Make it ${now.name}'s world`, title: mine ? `${mine.name} keeps its chapters and its memory, and is in no campaign afterwards` : '' });
        return out;
    };
    const whose = (other) => (other.campaign ? `${other.campaignName}'s world` : 'in no campaign');
    // A chat that carries a world it should not have (it was begun while that one was the world for new chats) is moved
    // to the campaign's (D215). Not a scene: a scene is its world's.
    const move = (other) => (mine && !(front && front.scene) ? [{ act: 'chat-move', label: `Move this chat to ${mine.name}`, primary: !other, title: other ? `This chat's world becomes ${mine.name}. What it carries of ${other.name} (its clocks, where its people were, its news) is left behind. It can be put back.` : `This chat's world becomes ${mine.name}: the places it has been to are kept.` }] : []);
    // Just moved: the way back, while the Atlas is open.
    if (justMoved && !view.stranger) {
        const m = movedFrom();
        let began = '';
        try { began = storyInFront(); } catch (e) { began = ''; }
        // Not once the chat has begun a story: its world is that story's then.
        if (m && !began) {
            const next = view.apart ? ` It is not part of a story of ${mine ? mine.name : 'this world'} yet: Play as chapters, at the foot, begins one of its own from it.` : '';
            return { text: `${m.blank ? `This chat was moved into ${mine ? mine.name : 'this world'}.` : `This chat was moved here from ${m.name}.`}${next}`, actions: [{ act: 'chat-move-undo', label: m.blank ? 'Put it back' : `Put it back in ${m.name}` }] };
        }
    }
    const against = now ? (mine ? `not ${now.name}'s world (${mine.name})` : `and ${now.name} has no world yet`) : 'and no campaign is on';

    // The chat in front is what is shown.
    if (view.front) {
        if (!now) return { text: 'This is the chat in front. No campaign is on.', actions: [toWorld] };
        if (!mine) return { text: `This is the chat in front. ${now.name} has no world yet.`, actions: [toWorld] };
        if (!view.stranger) return { text: `This is the chat in front as it stands, not ${mine.name} as its chapters left it.`, actions: [toWorld] };
        if (front) {
            const other = worldRow(front.world.id);
            return { text: `This is the chat in front: ${front.scene ? `chapter ${front.scene} of ` : 'it is in '}${other.name}, ${whose(other)}, ${against}.`, actions: [...move(other), ...fixes(other), toWorld] };
        }
        // A chat with no world of the player's own.
        return { text: `This is the chat in front. It is not part of ${mine.name} yet.`, actions: [...move(null), toWorld] };
    }
    // A world asked for by name is what is shown.
    if (pinned) {
        const other = worldRow(pinned);
        if (now && other.id === view.world) return null;
        return { text: `Showing ${other.name}, ${whose(other)}, ${against}.`, actions: [...fixes(other), toWorld] };
    }
    // The campaign's world is shown; the chat in front is of it, and is part of none of its stories (D216).
    if (view.apart && mine) {
        const shownStory = view.stories.find(x => x.id === view.story);
        return { text: `The chat in front is in ${mine.name} and is not part of ${view.stories.length > 1 && shownStory ? `this story (${shownStory.name})` : 'its story'}. Play as chapters, at the foot, begins a story of its own from it.`, actions: [{ act: 'front-show', label: 'Show this chat', title: 'The chat in front as it stands: its own map, people and news' }] };
    }
    // The campaign's world is shown, and the chat in front is not part of it.
    if (!view.stranger || !mine) return null;
    const show = { act: 'front-show', label: 'Show this chat', title: 'The chat in front as it stands: its own map, people and news' };
    if (front) {
        const other = worldRow(front.world.id);
        return { text: `The chat in front is ${front.scene ? `chapter ${front.scene} of ` : 'in '}${other.name}, ${whose(other)}, not this world.`, actions: [...move(other), ...fixes(other), show] };
    }
    return { text: `The chat in front is not part of ${mine.name}.`, actions: [...move(null), show] };
}

/** The campaign at the head of the sidebar (D213); null with scenes off, where the Atlas is the chat's own map. */
function campaignHead() {
    if (!view.on) return null;
    let list = [];
    try { list = campaignList(); } catch (e) { list = []; }
    const mine = view.campaign && view.world ? worldRow(view.world) : null;
    // The world's news between its stories (D235), seen from the story shown: where it has more than one.
    let news = null;
    if (view.world && view.stories.length > 1) {
        // The list stays as the player left it, unfolded or not, when the sidebar is drawn again.
        try { const el = $(`${root()} .dooms-atlas-news-list`); if (el.length) newsOpen = !!el.prop('open'); } catch (e) { /* as it was */ }
        try { news = { ...worldNews(view.story || view.world), open: newsOpen }; } catch (e) { news = null; }
    }
    return { list, now: view.campaign, world: mine ? { id: mine.id, name: mine.name } : null, busy: campaignBusy, notice: mixup(), stories: view.stories, story: view.story, news };
}

/** What the Atlas asks for in place of the tabs (D213): a campaign, the campaign's world, or that world chosen again. '' when it asks for nothing. */
function gateHtml() {
    if (!view.on) return '';
    if (view.gate === 'campaign') {
        let list = [];
        try { list = campaignList(); } catch (e) { list = []; }
        return atlasCampaignGateHtml({ campaigns: list, front: frontWorld(), busy: campaignBusy, error: campaignError, chat: chatOpen() });
    }
    if (view.gate !== 'world' && !(changing && view.campaign)) return '';
    let list = [];
    try { list = worldsWithCampaigns(); } catch (e) { list = []; }
    const current = view.world ? worldRow(view.world) : null;
    let adopt = false;
    try { const plan = scenesPlan(); adopt = !!plan.ok && !!plan.world && plan.world.made; } catch (e) { adopt = false; }
    return atlasWorldChoiceHtml({ campaign: view.campaign, current: current ? { id: current.id, name: current.name } : null, worlds: list, adopt, busy: campaignBusy, error: campaignError, chat: chatOpen() });
}

/**
 * Whether Play as scenes is offered (D172): the chat in front is no scene
 * and can be where the world shown begins. Shown as itself, any such chat
 * can (what stands in the way is said on the panel). With the campaign's
 * world shown from its memory (D213), only a chat that would be played
 * into that world: one of that world, or any while nothing has been
 * played in it; not a chat of another world, which would only be refused.
 */
function adoptHere() {
    try {
        if (!isHubOn() || isScene() || !chatOpen()) return false;
        if (!picked) return true;
        if (packOf(picked) !== view.world) return false;
        // The chat would begin a story of its own in the world shown, or is the chat this story began from (D216): no
        // other story is touched by it.
        const plan = scenesPlan();
        return !!plan.ok && !!plan.world && plan.world.id === packOf(picked);
    } catch (e) { return false; }
}

function renderSide(ctx) {
    const $side = $(`${root()} .dooms-atlas-side`);
    if (!$side.length) return;
    const { state, pack, cfg, empty } = ctx;
    const scroll = $(`${root()} .dooms-atlas-body`).scrollTop() || 0;
    const typed = $(`${root()} .dooms-atlas-gate-name`).val();    // a name being typed is kept across a draw
    const blank = !!pack && pack.id === BLANK_PACK_ID;
    const theirs = empty ? null : otherCampaign();    // the story in front is another campaign's (D238): nothing of it is offered under this one
    const hub = theirs ? '' : hubWorld();
    if (tab === 'scenes' && !hub) tab = ATLAS_TABS[0].id;    // the world in front has no scenes to list
    if (changing && (!view.on || !view.campaign || view.gate)) changing = false;    // nothing to change: the campaign went, or it has no world to change from
    const gate = gateHtml();
    $side.html(atlasSideHtml({
        scenesTab: !!hub,
        campaign: campaignHead(),
        gate,
        name: gate && !changing ? 'The Atlas' : (state && state.name) || (pack && pack.name) || 'The Atlas',
        facts: theirs ? {} : sceneFacts(),
        tab,
        body: empty ? '' : tabBody(ctx),
        status: empty ? '' : theirs ? otherWords(theirs) : `${statusLine(state, cfg)}${cfg.spoilerFree ? ' Spoiler-free.' : ''}`,
        result,
        canAdvance: !empty && !theirs && !between(),
        advancing: isAdvancing(),
        editLabel: blank ? 'Make this a world' : 'Edit this world',
        scenes: !empty && !theirs && adoptHere(),
        ending: picked || theirs ? null : (() => { try { const cur = currentScene(); return cur && !cur.ended ? { number: sceneNumber(cur.mark.scene) } : null; } catch (e) { return null; } })(),
        between: between() ? { open: source.open && !theirs ? { id: source.open.id, number: sceneNumber(source.open.id), title: source.open.title || '' } : null, picked: !!picked, fresh: !!picked && !(source.memory.takenAt > 0) } : null,
        // The last End can be put back, all of it, until the next scene starts (D190).
        undoEnd: picked || theirs ? null : (() => { try { const c = canUndoEnd(); if (!c.ok) return null; const cur = currentScene(); const found = cur && cur.scene && Array.isArray(cur.scene.conflicts) ? cur.scene.conflicts.length : 0; return { number: sceneNumber(c.scene), conflicts: found }; } catch (e) { return null; } })(),
    }));
    if (typed) $(`${root()} .dooms-atlas-gate-name`).val(typed);
    // Between scenes (D173) there is no chat for the AI to read or to act in: what needs one waits for a scene.
    if (between()) $(`${root()} .dooms-atlas-side`).find('[data-act="setup"], [data-act="fill"], [data-act="tidy"], [data-act="names"]').prop('disabled', true).attr('title', 'Between chapters: this needs a chapter being played');
    $(`${root()} .dooms-atlas-body`).scrollTop(scroll);
    $(`${root()} [data-act="edit"]`).prop('disabled', !state || !pack);
    if (undoBook && undoBook.world === worldKey()) $(`${root()} .dooms-atlas-foot-actions`).append(`<button type="button" class="dooms-atlas-btn" data-act="setup-undo" title="Put the map back as it was before the ${undoBook.what === 'world' ? 'world was made' : 'set-up was applied'}"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> <span>${undoBook.what === 'world' ? 'Undo world gen' : 'Undo set-up'}</span></button>`);
}

function setScale({ px, length, unit }) {
    const $s = $(`${root()} .dooms-atlas-scale`);
    if (!px || !length) { $s.hide(); return; }
    $s.show();
    $s.find('.dooms-atlas-scale-bar').css('width', `${px}px`);
    let words = `${length} ${unit === 'mi' ? (length === 1 ? 'mile' : 'miles') : unit === 'league' ? (length === 1 ? 'league' : 'leagues') : 'km'}`;
    if (unit === 'mi' && length < 0.2) words = `${Math.round(length * 5280 / 10) * 10} feet`;      // a town's map reads in feet
    if (unit === 'km' && length < 1) words = `${Math.round(length * 1000)} m`;
    $s.find('.dooms-atlas-scale-text').text(words);
}

function unmount({ keepView = true } = {}) {
    if (!board) return;
    try { boardView = keepView ? { world: boardWorld, ...board.view() } : null; board.destroy(); } catch (e) { /* the frame is gone already */ }
    board = null;
}

async function mount(ctx) {
    const host = document.querySelector(`${root()} .dooms-atlas-map`);
    if (!host || !model) return;
    const token = ++mountToken;
    const world = ctx.state ? `${ctx.state.pack || ''}|${ctx.state.name || ''}` : '';
    let mod;
    try {
        mod = await import('./atlasMap.js');
        await ensureCss('leaflet', mod.LEAFLET_CSS);
    } catch (e) {
        $(`${root()} .dooms-atlas-empty`).prop('hidden', false).html(`<p>The map could not load: ${e && e.message ? String(e.message).replace(/[<>&]/g, '') : 'unknown error'}</p>`);
        return;
    }
    if (token !== mountToken || !isOpen || !model || !document.body.contains(host)) return;
    const made = await mod.mountAtlasMap(host, {
        model, picture: pictureOf(ctx.pack), hidden, query, moving, portraits: portraitOf, card: cardFor, road: roadCardFor,
        view: boardView && boardView.world === world ? boardView : null,
        on: {
            scale: setScale,
            open: () => { /* the card's mode was set by whoever opened it */ },
            close: () => { closeFacePopover(); cardMode = 'view'; },
            drop: (id, at) => { arm(null); putDown(id, at); },    // what is dropped on a map belongs to it; on a region's land, to that region
            enter: (id) => enter(id),
            pick: (id) => pickForRoad(id),
            tap: tapped,
            move: (id, at) => commit(placeAt(theBook(), id, at)),
            pictureError: () => { brokenPicture = ctx.pack && ctx.pack.map ? ctx.pack.map.image : ''; result = 'The world\'s picture could not be loaded; the drawn map stands in.'; setTimeout(render, 0); },
        },
    });
    if (token !== mountToken || !isOpen) { try { made.destroy(); } catch (e) { /* gone */ } return; }
    board = made;
    boardWorld = world;
    boardView = null;
}

/** Everything drawn again from the world in front: the sidebar, the map (mounted, or its model replaced), the empty word. */
function render() {
    if (!isOpen) return;
    follow();    // the campaign's world, before anything is read (D213)
    const ctx = read();
    if (setup && !setup.taking && setup.world !== worldKey()) { setup = null; renderSetup(); }
    if (undoBook && undoBook.world !== worldKey()) undoBook = null;
    if (tidyChat !== null && tidyChat !== worldKey()) { tidy = { busy: false, items: [], error: '', asked: false }; tidyChat = null; }    // another chat's proposals are not this one's
    renderSide(ctx);
    const $empty = $(`${root()} .dooms-atlas-empty`);
    if (ctx.empty || !model) {
        unmount({ keepView: false });
        $empty.prop('hidden', false).html(ctx.empty || '<p>There is no world to draw.</p>');
        $(`${root()} .dooms-atlas-scale`).hide();
        return;
    }
    $empty.prop('hidden', true).empty();
    const world = `${ctx.state.pack || ''}|${ctx.state.name || ''}`;
    if (board && boardWorld !== world) unmount({ keepView: false });
    if (board) board.update({ model, picture: pictureOf(ctx.pack), hidden, query, moving });
    else mount(ctx);
    // An empty map says how it is made: nothing lands on it by itself (D151). The panel until it is waved away, then a line.
    const bare = model.markers.length === 0;
    const waiting = model.tray.filter(t => t.here !== false).length;
    // A region's own map is not empty: its land is there to be seen (D168), so no panel is laid over it, only the line.
    const showStart = bare && !model.realm && !model.world && !armed && !setup && startDismissed !== `${world}|${layer}`;    // nor over a generated world: its land is there to be seen (D184)
    $(`${root()} .dooms-atlas-start`).prop('hidden', !showStart).html(showStart ? atlasStartHtml({ waiting, loose: model.tray.length - waiting, picture: !!pictureOf(ctx.pack), layerLabel: model.layerLabel }) : '');
    $(`${root()} .dooms-atlas-trail`).prop('hidden', !layer).html(atlasTrailHtml({ world: (ctx.state && ctx.state.name) || (ctx.pack && ctx.pack.name) || 'The world', trail: model.trail }));
    // On a phone with the sidebar put away its foot is out of sight (D196): what an action answered is said over the map instead.
    const said = isPhone() && folded && !setup ? result : '';
    if (roading) { /* the roads' own word stays */ } else if (!armed) setHint((bare && !showStart ? (model.world ? (model.tray.length ? 'The land is made. Drag a region or a place from the list on the left onto it, or press Place all: a region holds the land around where it stands.' : 'The land is made. The pin button above adds a place; a region put on the land holds the land around it.') : model.realm ? `Nothing stands in ${model.layerLabel} yet. ${model.tray.length ? 'Drag a place from the list on the left onto its land, or add one with the pin button above.' : 'The pin button above adds a place to its land.'}` : model.tray.length ? 'Drag a place from the list on the left onto the map, or press Place all.' : 'The pin button above adds a place by hand.') : '') || said);
    // The picture tool shows for a world that has a picture, lit while the picture is the map.
    const hasPicture = !!(ctx.pack && ctx.pack.map && ctx.pack.map.image && ctx.pack.map.image !== brokenPicture);
    $(root()).toggleClass('has-picture', hasPicture);
    $(`${root()} .dooms-atlas-tool[data-act="base"]`).toggleClass('is-on', hasPicture && !theBook().drawn);
    $(root()).toggleClass('is-armed', !!armed);
    $(`${root()} .dooms-atlas-tool[data-act="move"]`).toggleClass('is-on', moving);
}

/** The search typed: the list and the markers follow; the box keeps its caret (the sidebar is not drawn again). */
function searched() {
    $(`${root()} .dooms-atlas-results`).html(atlasResultsHtml({ markers: model ? model.markers : [], query, hidden, all: model ? model.all : [], layer }));
    if (board) board.update({ query });
}

function setHidden(next) {
    hidden = next;
    keep(HIDDEN_KEY, JSON.stringify(hidden));
    render();
}

function showMarker(id) {
    if (!board || !model) return;
    const m = model.markers.find(x => x.id === id);
    if (!m) return;
    if (hidden.includes(m.kind)) { hidden = hidden.filter(k => k !== m.kind); keep(HIDDEN_KEY, JSON.stringify(hidden)); render(); }
    cardMode = 'view';
    board.show(id);
    if (isPhone()) setFolded(true);    // the sidebar is the whole screen there: it makes way for the place shown
}

/** The set-up's panel drawn (or put away). */
function renderSetup() {
    const $p = $(`${root()} .dooms-atlas-setup`);
    if (!setup || !setup.start || setup.step !== 'pick') stopListening();    // an opening being read belongs to the pick that is going away (D207)
    $(root()).toggleClass('has-sheet', !!setup);    // on a phone the sidebar makes way for a sheet (D196)
    if (!setup) { $p.prop('hidden', true).empty(); return; }
    const scroll = $p.find('.dooms-atlas-setup-list').scrollTop() || 0;
    $p.prop('hidden', false).html(setup.gen ? atlasWorldGenHtml(setup) : setup.naming ? atlasNamesHtml(setup) : setup.end ? atlasEndSceneHtml(setup) : setup.start ? atlasStartSceneHtml({ ...setup, voices: voicesOn(), listening: listeningIndex() }) : setup.scenes ? atlasScenesHtml(setup) : setup.fill ? atlasFillHtml({ ...setup, step: setup.step }) : atlasSetupHtml({ ...setup, onMap: model ? model.all.length : 0 }));
    $p.find('.dooms-atlas-setup-list').scrollTop(scroll);
    // A read with a bar a request (D198): the one being asked for is kept in view in a long list.
    const now = $p.find('.dooms-atlas-pass.is-run, .dooms-atlas-pass.is-retry, .dooms-atlas-pass.is-failed')[0];
    const box = now ? now.parentElement : null;
    if (box && box.scrollHeight > box.clientHeight) box.scrollTop = Math.max(0, now.offsetTop - box.offsetTop - box.clientHeight / 2);
}

// ─── World gen (D182): the land made first ──────────────────────────────────

/** The top map's model, whatever map is shown: World gen is the top map's. */
function topModel() {
    if (model && !model.layer) return model;
    return atlasModel({ pack: thePack(), state: theState(), player: playerName(), book: theBook(), layer: '' });
}

/** The world the panel's choices would make, and its size in words; nothing is changed. */
function planOf(choices) {
    const top = topModel();
    const plan = planWorldGen(theBook(), top, choices);
    // A generated world's map reads at a world's scale unless the player chose another for the top map (D187).
    const unit = top.measure.per / ATLAS_SCALES[top.measure.scale].per;    // what a mile is in the world's unit
    const measure = theBook().scale ? top.measure : { per: ATLAS_SCALES.world.per * unit, unit: top.measure.unit };
    return { plan, reach: plan ? worldReach(plan.spec, measure) : '' };
}

/** The panel opened on the world the map has, or on a first roll for a map with none. */
function openWorldGen() {
    if (!model) return;
    if (board) board.closeCard();
    arm(null);
    if (roading) setRoading(false);
    if (layer) setLayer('');
    const book = theBook();
    const top = topModel();
    const d = worldGenDefaults(book, top);
    const choices = { shape: d.shape, size: d.size, seed: d.seed || randomSeed(), regions: d.regions, mode: d.mode };
    setup = { gen: true, ...choices, state: worldGenState(book, top), ...planOf(choices), error: '', world: worldKey() };
    $(`${root()} .dooms-atlas-start`).prop('hidden', true);
    renderSetup();
}

/**
 * The panel's choices read from the page, and the world they make drawn again: the picture and its line only, so the
 * choices keep the focus and a click on a button that follows a typed seed is not lost to a redraw.
 */
function readWorldGen({ roll = false } = {}) {
    if (!setup || !setup.gen) return;
    const $p = $(`${root()} .dooms-atlas-setup`);
    if (roll) $p.find('.dooms-atlas-wg-seed').val(randomSeed());
    const choices = {
        shape: String($p.find('input[name="dooms-atlas-wg-shape"]:checked').val() || setup.shape),
        size: String($p.find('input[name="dooms-atlas-wg-size"]:checked').val() || setup.size),
        seed: String($p.find('.dooms-atlas-wg-seed').val() ?? setup.seed).trim(),
        regions: Math.max(0, Math.min(24, Math.round(Number($p.find('.dooms-atlas-wg-regions').val())) || 0)),
        mode: String($p.find('input[name="dooms-atlas-wg-mode"]:checked').val() || setup.mode),
    };
    const error = choices.seed ? '' : 'A world needs a seed: type one, or press Roll again.';
    setup = { ...setup, ...choices, ...planOf(choices), error };
    if (!$p.find('.dooms-atlas-worldgen-preview').length) { renderSetup(); return; }
    $p.find('.dooms-atlas-worldgen-preview').html(worldGenFigureHtml(setup));
    $p.find('.dooms-atlas-worldgen-error').html(error ? $('<p class="dooms-atlas-setup-error" role="alert"></p>').text(error) : '');
    $p.find('[data-act="worldgen-apply"]').prop('disabled', !setup.plan);
}

/** The world put under the map as the panel shows it. One Undo puts the map back. */
function applyWorld() {
    if (!setup || !setup.gen || setup.world !== worldKey()) return;
    readWorldGen();    // what the page holds now: a seed typed and not yet left is read too
    const before = theBook();
    const r = applyWorldGen(before, topModel(), { shape: setup.shape, size: setup.size, seed: setup.seed, regions: setup.regions, mode: setup.mode });
    if (!r) { setup = { ...setup, error: 'A world needs a seed: type one, or press Roll again.' }; renderSetup(); return; }
    const shape = (WORLD_SHAPES.find(sh => sh.id === setup.shape) || { label: 'The world' }).label;
    const hadPicture = !!pictureOf(thePack());    // a world with a picture of its own (D154): the generated one is the drawn map's
    setup = null;
    layer = '';
    renderSetup();
    const n = r.added.length;
    const word = [
        `${shape} is made.`,
        n ? `${n} ${n === 1 ? 'region stands' : 'regions stand'} on it under ${n === 1 ? 'a plain name' : 'plain names'}, not canon: "Name the lands" in the list asks the AI for ${n === 1 ? 'a name' : 'names'}, or rename ${n === 1 ? 'it' : 'them'} from ${n === 1 ? 'its card' : 'their cards'}.` : '',
        r.unplaced ? `${r.unplaced} ${r.unplaced === 1 ? 'thing waits' : 'things wait'} in the list to be put down again: drag ${r.unplaced === 1 ? 'it' : 'each'} onto the land, or press Place all.` : '',
        'Turn on moving (the arrows above the map) to drag a region: its borders follow.',
        hadPicture ? 'The world\'s own picture is put away for the drawn map; the picture button above brings it back.' : '',
    ].filter(Boolean).join(' ');
    if (!commit(hadPicture ? withDrawn(r.book, true) : r.book, word)) return;
    undoBook = { world: worldKey(), book: before, what: 'world' };
    render();
    if (board) board.fit();
}

/** The generated world taken away: the map draws its land around its places again. One Undo brings it back. */
function removeWorld() {
    if (!setup || !setup.gen) return;
    const before = theBook();
    setup = null;
    renderSetup();
    if (!commit(withWorld(before, null), 'The generated world is gone: the map draws its land around your regions and places again. They are all kept.')) return;
    undoBook = { world: worldKey(), book: before, what: 'world' };
    render();
    if (board) board.fit();
}

// ─── Naming the lands (D186) ────────────────────────────────────────────────

function openNames() {
    if (!model || between()) return;
    if (board) board.closeCard();
    arm(null);
    if (layer) setLayer('');
    setup = { naming: true, step: 'ask', count: landsToName(topModel()).length, wish: '', names: [], error: '', world: worldKey() };
    renderSetup();
}

async function runNames() {
    if (!setup || !setup.naming) return;
    const world = setup.world;
    const wish = setup.step === 'ask' ? String($(`${root()} .dooms-atlas-names-wish`).val() || '') : setup.wish;
    setup = { ...setup, step: 'busy', wish, error: '' };
    renderSetup();
    const r = await draftNames({ model: topModel(), world: (theState() || {}).name || '', wish });
    if (!setup || !setup.naming || setup.world !== world || worldKey() !== world) return;    // closed, or the chat changed while the AI read
    setup = r.ok ? { ...setup, step: 'review', names: r.names, error: '' } : { ...setup, step: 'ask', error: r.error || 'The names could not be asked for.' };
    renderSetup();
}

function applyNamesNow() {
    if (!setup || !setup.naming || !setup.names.length || setup.world !== worldKey()) return;
    const names = setup.names;
    setup = null;
    renderSetup();
    commit(applyNames(theBook(), names), `${names.length} ${names.length === 1 ? 'land is' : 'lands are'} named. They are still not canon (a dashed border): open one by its badge to rename it, make it canon or delete it.`);
}

// ─── One Undo of the last End (D190) ────────────────────────────────────────

/** The last End put back, all of it: from the End sheet once the scene is ended, or from the sidebar's foot until the next scene starts. */
async function undoEndNow() {
    const can = canUndoEnd();
    if (!can.ok) { result = 'There is no End to undo: the next chapter has started, or this is not that chapter\'s chat.'; if (setup && setup.end) { setup = null; renderSetup(); } render(); return; }
    if (setup && setup.end) { setup = { ...setup, undoing: true }; renderSetup(); }
    const r = await undoEnd();
    setup = setup && setup.end ? null : setup;
    renderSetup();
    result = r.ok
        ? `The End of chapter ${sceneNumber(r.scene)} is undone: the chapter is open again, and the record, the world, where people stand, the threads and the ledger are as they were before it.${r.book === 'failed' ? ' The continuity book could not be put back: look it over in the Lore Library.' : ''}`
        : r.reason === 'busy' ? 'A reply is still being written. Try again when it is done.' : `The End could not be undone (${r.error || r.reason || 'unknown'}).`;
    render();
}

// ─── Where the people stand and the threads, on a record's sheet (D188) ────

/**
 * What the sheet holds of the continuity now, read from the page: the people as corrected (one whose line was
 * emptied or crossed out is left as they stood), the new threads as corrected, and the threads still ticked as
 * settled. Null when the sheet showed none (the record said nothing of either): End then keeps what the record said.
 */
function readContinuityFields(shown) {
    if (!shown) return null;
    const $p = $(`${root()} .dooms-atlas-setup`);
    const people = [];
    $p.find('.dooms-atlas-cont-person').each(function () { const name = String(this.getAttribute('data-name') || ''); const now = String($(this).find('.dooms-atlas-cont-now').val() || '').trim(); if (name && now) people.push({ name, now }); });
    const opened = [];
    $p.find('.dooms-atlas-cont-thread.is-new').each(function () { const text = String($(this).find('.dooms-atlas-cont-thread-text').val() || '').trim(); if (text) opened.push({ key: String(this.getAttribute('data-key') || ''), text }); });
    const closed = [];
    $p.find('.dooms-atlas-cont-closed:checked').each(function () { closed.push(String($(this).val() || '')); });
    return { people, opened, closed };
}

/** The sheet's continuity as the page has it, in the shape the sheet is drawn from (so a redraw keeps what was typed). */
function continuityShown(shown, read) {
    if (!shown || !read) return shown;
    const was = (name) => (shown.people.find(p => p.name === name) || { was: '' }).was;
    const closed = new Set(read.closed);
    return { ...shown, people: read.people.map(p => ({ ...p, was: was(p.name) })), opened: read.opened, closed: shown.closed.filter(t => closed.has(t.id)), open: shown.open + shown.closed.filter(t => !closed.has(t.id)).length };
}

/** What End (or Play as scenes) is handed: the people, the new threads' texts, the ids of the threads settled. */
const continuityChange = (read) => (read ? { people: read.people, opened: read.opened.map(t => t.text), closed: read.closed } : undefined);

// ─── Starting a scene from a place (D174) ───────────────────────────────────

/** The sheet opened for a marker: who the world last saw there ticked, the time counted from the journey on the map. */
/** The places a scene can open at, for the sheet's Where (D193): every place on any map by its name, with the map it is on. */
function placesForStart() {
    if (!model) return [];
    return model.all.map(x => ({ id: x.id, label: x.label, where: x.layerLabel || '' })).sort((p, q) => p.label.localeCompare(q.label));
}

/** The people the sheet offers: everyone the world knows, those last seen at the place first. */
function peopleFor(placeId, { worldId = '', seed = null } = {}) {
    const state = theState();
    const m = placeId && model ? model.all.find(x => x.id === placeId) : null;
    const here = new Set(m ? m.people || [] : []);
    const list = Object.keys((state && state.known) || {}).map(name => ({ name, here: here.has(name), last: false }));
    // Who the tracker had present when the scene before stopped (D211): marked, and listed though the world does not know them yet.
    let last = [];
    try { last = worldId ? lastScenePresent(worldId, seed) : []; } catch (e) { last = []; }
    for (const n of last) {
        const row = list.find(p => p.name.toLowerCase() === String(n).toLowerCase());
        if (row) row.last = true; else list.push({ name: String(n), here: false, last: true });
    }
    const rank = (p) => (p.last ? 0 : p.here ? 1 : 2);
    return list.sort((p, q) => rank(p) - rank(q) || p.name.localeCompare(q.name));
}

/** What the map says of the way to a place on the map in front, and the time that way takes: nothing for a place on another map. */
function wayTo(placeId) {
    const m = placeId && model ? model.markers.find(x => x.id === placeId) : null;
    const from = m && model.party && model.party !== m.id ? model.markers.find(x => x.id === model.party) : null;
    const journey = from ? describeJourney(model, from.id, m.id) : '';
    // The party on this map: the time is the journey's. Elsewhere, or already here: the setting's own.
    const gap = from ? journeyGap(model, from.id, m.id) : m && m.player ? gapOf('now') : gapOf(hubConfig(extensionSettings).gap);
    return { from, journey, gap };
}

/**
 * The sheet a scene is started from (D174, D193). `id` is a marker of the
 * map in front (a place's own card): the place is that one. Without it
 * the sheet has a Where to choose: opened from a person (`seed.kind`
 * 'person', with `place` where they were last seen), a rumour, a line of
 * news, a hook, an earlier scene to go on from, or nothing at all.
 */
function openSceneStart({ id = '', seed = null, place = null, cast = null, note = '' } = {}) {
    if (!model || !startPlan.ok) return;
    const m = id ? model.markers.find(x => x.id === id) : null;
    if (id && !m) return;
    if (board) board.closeCard();
    closeFacePopover();
    arm(null);
    const known = (pid) => (pid ? model.all.find(x => x.id === pid) : null);
    const at = m ? { id: m.id, label: m.label }
        : place && place.id && known(place.id) ? { id: place.id, label: known(place.id).label }
        : place && place.label ? { id: '', label: String(place.label) }
        : { id: '', label: '' };
    const sd = seed && typeof seed === 'object' ? seed : null;
    const people = peopleFor(at.id, { worldId: startPlan.worldId, seed: sd });
    const way = wayTo(at.id);
    const asked = Array.isArray(cast) ? cast.map(n => String(n || '').trim()).filter(Boolean) : [];
    setup = {
        start: true, step: 'form', worldId: startPlan.worldId, sceneNo: startPlan.number, card: startPlan.card, newCard: !!startPlan.newCard,
        // Ticked to begin with: who the tracker had present when the scene before stopped (D211), and who was last seen at the place.
        place: at, people, cast: asked.length ? asked.filter(n => people.some(p => p.name === n)) : people.filter(p => p.here || p.last).map(p => p.name),
        extra: asked.filter(n => !people.some(p => p.name === n)).join(', '),
        places: m ? null : placesForStart(), whereNew: !at.id && at.label ? at.label : '',
        seed: sd, from: sd && sd.kind && !['place', 'anywhere'].includes(sd.kind) ? { kind: sd.kind, label: sd.label || '' } : null,
        gap: way.gap, journey: way.journey,
        seedText: sd && sd.text ? String(sd.text) : (way.from && way.journey ? `The party came here from ${way.from.label}: ${way.journey}.` : ''),
        // What was typed before and never started with is still here (D220): a sheet that had to be left, or a page
        // loaded again, does not cost the player their words. Words handed in (the End sheet's) take their place.
        note: String(note || '') || draftOf(startPlan.worldId), kept: !String(note || '') && !!draftOf(startPlan.worldId),
        error: '', pending: null, world: worldKey(), detailsOpen: false, count: openersWanted(), length: openerLengthWanted(), busy: null,
    };
    if (String(note || '')) keepDraft(startPlan.worldId, String(note));
    setup = { ...setup, readLine: describeDirection(directionOf(setup.note)), warn: openersWarning({ count: setup.count, length: setup.length }) };
    $(`${root()} .dooms-atlas-start`).prop('hidden', true);
    renderSetup();
}

/**
 * What the player's words for the scene say of where, who and when (D218),
 * read against the places the sheet can open in and the people the world
 * knows. Where the sheet was opened from a place's own card, the place is
 * that card's and is not read out of the words.
 */
function directionOf(text) {
    if (!setup || !setup.start) return { place: null, people: [], gap: null };
    const d = readDirection(text, { places: setup.places || [], people: (setup.people || []).map(p => p.name) });
    return setup.places ? d : { ...d, place: null };
}

// What the player typed for the next scene, kept in this browser until a scene is started with it (D220): the story it
// is for, and the words. One draft at a time.
const DRAFT_KEY = 'dooms_atlas_scene_draft';
function draftOf(worldId) {
    try {
        const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
        return d && typeof d === 'object' && d.world === String(worldId || '') && typeof d.note === 'string' ? d.note.slice(0, MAX_NOTE) : '';
    } catch (e) { return ''; }
}
function keepDraft(worldId, note) {
    try {
        const text = String(note || '').slice(0, MAX_NOTE);
        if (text.trim()) localStorage.setItem(DRAFT_KEY, JSON.stringify({ world: String(worldId || ''), note: text, at: Date.now() }));
        else localStorage.removeItem(DRAFT_KEY);
    } catch (e) { /* no storage: the words live as long as the sheet */ }
}

/** The box typed in: its count, and what was read of it, without the sheet being drawn again (the caret stays). */
function sceneNoteTyped(el) {
    if (!setup || !setup.start || setup.step !== 'form') return;
    const text = String(el.value || '');
    const line = describeDirection(directionOf(text));
    keepDraft(setup.worldId, text);
    setup = { ...setup, note: text, readLine: line };
    const $p = $(`${root()} .dooms-atlas-setup`);
    $p.find('.dooms-atlas-scene-count').text(`${text.length.toLocaleString('en-US')} / ${Number(el.getAttribute('maxlength') || 2000).toLocaleString('en-US')}`);
    $p.find('.dooms-atlas-scene-read').prop('hidden', !line).find('span').text(line);
}

/** A detail changed: the line that stands for them while they are folded says so. */
function sceneDetailsChanged() {
    if (!setup || !setup.start || setup.step !== 'form') return;
    const f = readSceneForm();
    $(`${root()} .dooms-atlas-scene-summary`).text(sceneSummaryText({ place: f.place, places: setup.places, whereNew: f.whereNew, cast: f.cast.filter(n => setup.people.some(p => p.name === n)), extra: f.extra, gap: f.gap }));
}

/** A person as a way in (D193): the sheet with them ticked, at the place they were last seen. */
function startWithPerson(name) {
    const who = String(name || '').trim();
    if (!who || !model) return;
    const m = model.all.find(x => (x.people || []).includes(who));
    openSceneStart({ seed: { kind: 'person', label: who, text: '' }, place: m ? { id: m.id, label: m.label } : null, cast: [who] });
}

/** A line of News or of Rumours as a way in (D193): what it says is what brings the party; a rumour opens at the place its clock stands at. */
function startFromLine(kind, text, index = -1) {
    const said = String(text || '').trim();
    if (!said) return;
    let place = null;
    if (kind === 'rumour') {
        // The line carries its place in the list, never the clock's name: spoiler-free keeps that out of the page.
        try {
            const pack = thePack();
            const effect = publicEffects(theState(), pack)[index];
            const clock = effect ? pack.clocks.find(c => c.id === effect.id) : null;
            if (clock && clock.place) place = { id: clock.place, label: '' };
        } catch (e) { place = null; }
    }
    openSceneStart({ seed: { kind, label: '', text: said }, place });
}

/** What the sheet holds now, read from the page. */
function readSceneForm() {
    const $p = $(`${root()} .dooms-atlas-setup`);
    const cast = [];
    $p.find('input[name="dooms-atlas-cast"]:checked').each(function () { cast.push(String($(this).val() || '')); });
    const extra = String($p.find('.dooms-atlas-scene-who').val() || '');
    for (const n of extra.split(',')) { const t = n.trim(); if (t && !cast.some(c => c.toLowerCase() === t.toLowerCase())) cast.push(t); }
    const gap = gapOf(String($p.find('input[name="dooms-atlas-gap"]:checked').val() || 'now'), String($p.find('.dooms-atlas-scene-when').val() || ''));
    // Where: the place's own card gives it; else what the sheet's Where says (a place of a map, one typed in, or where the story left off).
    let place = setup && setup.place ? setup.place : { id: '', label: '' };
    let whereNew = '';
    if (setup && setup.places) {
        const sel = String($p.find('.dooms-atlas-scene-where').val() || '');
        if (sel === '__new__') { whereNew = String($p.find('.dooms-atlas-scene-where-new').val() || '').trim(); place = { id: '', label: whereNew }; }
        else if (sel) { const x = setup.places.find(y => y.id === sel); place = { id: sel, label: x ? x.label : sel }; }
        else place = { id: '', label: '' };
    }
    const note = String($p.find('.dooms-atlas-scene-note').val() || '').trim();
    // What brings the party there is the sheet's own (a rumour, the news, a way on the map): it has no box (D218).
    return { cast, extra, gap, place, whereNew, seedText: setup && setup.seedText ? String(setup.seedText) : '', note, readLine: describeDirection(directionOf(note)), detailsOpen: !!$p.find('.dooms-atlas-scene-details').prop('open'), count: openersCount($p.find('.dooms-atlas-scene-openers').val() || (setup && setup.count)), length: openerLength($p.find('.dooms-atlas-scene-length').val() || (setup && setup.length)) };
}

/** Another place chosen in the sheet's Where: who was last seen there is ticked, and the way there is the map's when it can tell. What was typed stays. */
function sceneWhereChanged() {
    if (!setup || !setup.start || setup.step !== 'form' || !setup.places) return;
    const f = readSceneForm();
    const people = peopleFor(f.place.id, { worldId: setup.worldId, seed: setup.seed });
    const way = wayTo(f.place.id);
    const moved = f.place.id !== setup.place.id;
    // Another place: who was ticked only for being at the old one is let go, who is at the new one is ticked; the people
    // of the scene before stay as they were ticked (D211), wherever the scene opens.
    const wasOnlyHere = (n) => { const old = setup.people.find(p => p.name === n) || {}; return !!old.here && !old.last; };
    const cast = moved ? [...new Set([...f.cast.filter(n => people.some(p => p.name === n) && !wasOnlyHere(n)), ...people.filter(p => p.here).map(p => p.name)])] : f.cast.filter(n => people.some(p => p.name === n));
    setup = { ...setup, ...f, people, cast, journey: way.journey, gap: moved && way.from ? way.gap : f.gap };
    renderSetup();
    const $new = $(`${root()} .dooms-atlas-scene-where-new`);
    if ($new.length && !$new.prop('hidden')) $new.trigger('focus');
}

// ─── While a Start waits (D220) ─────────────────────────────────────────────
//
// The sheet waited behind one line and a bar that stood still, with no way
// out: a request that never came back held it for good. It now says the
// step it is at and how long it has waited, and Stop goes back to what
// was there before, with what was typed.

let startRun = 0;          // which wait is the one in front: an answer that comes back to another is let go
let busyClock = null;

/** The step the engine says it is at, shown on the sheet that waits. */
function busyStep(run, at) {
    if (run !== startRun || !setup || !setup.start || setup.step !== 'busy') return;
    setup = { ...setup, busy: { ...(setup.busy || {}), ...at } };
    $(`${root()} .dooms-atlas-busy-step`).text(startStepWords({ step: setup.busy.step, words: setup.busy.words, count: setup.busy.count || setup.count }));
}

/** The time waited, counted on the sheet a second at a time, without it being drawn again. */
function tickBusy() {
    const el = setup && setup.start && setup.step === 'busy' ? document.querySelector(`${root()} .dooms-atlas-busy-time`) : null;
    if (!el) { if (busyClock) { clearInterval(busyClock); busyClock = null; } return; }
    const waited = Date.now() - (Number(el.getAttribute('data-since')) || Date.now());
    el.textContent = elapsedWords(waited);
    if (waited >= BUSY_HINT_MS) $(`${root()} .dooms-atlas-busy-hint`).prop('hidden', false);
}
function startBusyClock() {
    if (busyClock) clearInterval(busyClock);
    busyClock = setInterval(tickBusy, 1000);
}

/**
 * Whether the openings chosen will fit in the answer the connection gives
 * (D225), said under the choosers as they are changed, on the sheet and
 * beside Ask again, without the sheet being drawn again.
 */
function syncOpenersWarn() {
    if (!setup || !setup.start || (setup.step !== 'form' && setup.step !== 'pick')) return;
    const $p = $(`${root()} .dooms-atlas-setup`);
    const again = setup.step === 'pick';
    const warn = openersWarning({ count: openersCount($p.find(again ? '.dooms-atlas-again-count' : '.dooms-atlas-scene-openers').val() || setup.count), length: openerLength($p.find(again ? '.dooms-atlas-again-length' : '.dooms-atlas-scene-length').val() || setup.length) });
    setup = { ...setup, warn };
    $p.find('.dooms-atlas-openers-warn').prop('hidden', !warn).find('span').text(warn);
}

/** Stop, on the sheet that waits: back to the sheet as it was typed, or to the openings there were. The request is given up on. */
function stopWaiting() {
    if (!setup || !setup.start || setup.step !== 'busy') return;
    startRun++;
    const again = !!(setup.busy && setup.busy.again);
    if (again) stopStartWait(); else cancelStart();
    setup = { ...setup, step: again ? 'pick' : 'form', busy: null, pending: again ? (pendingStart() || setup.pending) : null, error: again ? 'Stopped. The openings from before are still here.' : 'Stopped. Nothing was started, and your words are kept.' };
    renderSetup();
    if (again && setup.own) $(`${root()} .dooms-atlas-scene-own`).val(setup.own);    // an opening of the player's own, half written, stays
}

/** The openings asked for, as many as chosen (D221); the sheet shows them to pick from. Nothing is started yet. */
async function writeOpenings() {
    if (!setup || !setup.start || setup.step !== 'form') return;
    const f = readSceneForm();
    const run = ++startRun;
    setOpenersWanted(f.count);    // the number chosen is the one offered next time, and the length (D224)
    setOpenerLengthWanted(f.length);
    // The people ticked and the ones typed in are kept apart on the sheet, so a step back shows them as they were entered.
    setup = { ...setup, ...f, cast: f.cast.filter(n => setup.people.some(p => p.name === n)), step: 'busy', error: '', kept: false, busy: { step: 'world', words: '', count: f.count, since: Date.now(), again: false } };
    renderSetup();
    startBusyClock();
    // What the scene comes from rides with it (a hook played is taken as its quest); its text is the player's to change.
    // The player's own words come first (D218): the place of the map they name, the people they name and the time they
    // say has passed take the place of what the details say. The sheet keeps the details as they were entered.
    const d = directionOf(f.note);
    const place = d.place || f.place;
    const cast = [...f.cast, ...d.people.filter(n => !f.cast.some(c => c.toLowerCase() === n.toLowerCase()))];
    const gap = d.gap ? gapOf(d.gap.id, d.gap.words) : f.gap;
    const seed = setup.seed ? { ...setup.seed, text: f.seedText } : place.id ? { kind: 'place', id: place.id, label: place.label, text: f.seedText } : { kind: 'anywhere', label: '', text: f.seedText };
    let p;
    try {
        p = await prepareScene({ worldId: setup.worldId, seed, place: place.id || place.label ? place : null, cast, gap, note: f.note, count: f.count, length: f.length, onStep: (at) => busyStep(run, at) });
    } catch (e) {
        p = { ok: false, reason: 'error', error: String(e && e.message || e) };    // the engine answers and does not throw; whatever else goes wrong lands here
    }
    if (run !== startRun) return;    // stopped meanwhile: the sheet is where Stop put it
    if (!setup || !setup.start) { cancelStart(); return; }    // the sheet was closed meanwhile
    if (!p.ok) { setup = { ...setup, step: 'form', busy: null, error: describeStartResult(p) }; renderSetup(); return; }
    setup = { ...setup, step: 'pick', busy: null, chosen: 0, pending: pendingStart() || p, error: p.errors && p.errors.length ? p.errors.join(' ') : '', warn: openersWarning({ count: f.count, length: f.length }) };
    renderSetup();
}

/** The scene started with one of the openings, or the player's own: its chat is written and opened, and the Atlas makes way for it. */
/** Whether Voices is switched on, so that an opening can be heard. */
const voicesOn = () => { try { return isVoicesEnabled(); } catch (e) { return false; } };
/** Which opening of the pick in front is being read, or -1. */
function listeningIndex() {
    try {
        const engine = getEngineIfLoaded();
        const key = engine && typeof engine.speakingTextKey === 'function' ? engine.speakingTextKey() : '';
        const p = pendingStart();
        const mine = p ? `opening:${p.token}:` : '';
        const i = mine && key.startsWith(mine) ? Number(key.slice(mine.length)) : NaN;
        return Number.isInteger(i) && i >= 0 ? i : -1;
    } catch (e) { return -1; }
}

/** The key Voices knows an opening by while it reads it: the Start it belongs to and which of its openings it is. */
const openingKey = (i) => { const p = pendingStart(); return `opening:${p ? p.token : 0}:${i}`; };

/**
 * An opening read aloud with Voices (D207), as a message of the chat is:
 * speech in dialogue colours in its speaker's voice (the people of the
 * opening count as present), the rest in the Narrator's. Pressed again
 * for the one being read, it stops; another one takes its place.
 */
function listenToOpening(i) {
    const pending = pendingStart();
    const o = pending && Array.isArray(pending.openers) ? pending.openers[i] : null;
    if (!setup || !setup.start || setup.step !== 'pick' || !o) return;
    try { unlockVoicesAudio(); } catch (e) { /* the browser allows sound after a press either way */ }
    const present = [...(Array.isArray(o.who) ? o.who : []), ...(Array.isArray(pending.cast) ? pending.cast : [])];
    getEngine().then((engine) => {
        // No voice service set up: said every time Listen is pressed, here (the engine says it once in a session, and a button that does nothing is no answer).
        if (typeof engine.canSpeak === 'function' && !engine.canSpeak()) { try { toastr.info('No voice service is connected yet. Settings \u2192 Voices sets one up.', 'Listen', { timeOut: 6000 }); } catch (err) { /* no notices */ } return; }
        engine.speakText(o.text, { key: openingKey(i), present, name: (pending.card && pending.card.name) || '' });
        syncListening();
    })
        .catch((e) => { try { toastr.warning('Voices could not start.', 'Listen', { timeOut: 5000 }); } catch (err) { /* no notices */ } console.error('[Dooms Tracker] Listen failed:', e); });
}

/** The Listen buttons brought up to what is being read, in place: the sheet is not drawn again (what was typed and scrolled stays). */
function syncListening() {
    const engine = getEngineIfLoaded();
    const key = engine && typeof engine.speakingTextKey === 'function' ? engine.speakingTextKey() : '';
    $(`${root()} .dooms-atlas-listen`).each(function () {
        const on = !!key && key === openingKey(Number(this.getAttribute('data-choice')) || 0);
        this.classList.toggle('is-on', on);
        this.setAttribute('aria-pressed', on ? 'true' : 'false');
        const icon = this.querySelector('i');
        if (icon) { icon.classList.toggle('fa-stop', on); icon.classList.toggle('fa-volume-high', !on); }
        const label = this.querySelector('span');
        if (label) label.textContent = on ? 'Stop' : 'Listen';
    });
}

/** An opening being read is stopped: the sheet it is on is going away, or its openings are being replaced. */
function stopListening() {
    try { const engine = getEngineIfLoaded(); if (engine && typeof engine.stopText === 'function') engine.stopText(); } catch (e) { /* nothing was playing */ }
}

async function openWith(choice, ownText = '') {
    const pending = pendingStart();
    if (!setup || !setup.start || setup.step !== 'pick' || !pending) return;
    stopListening();
    const keep = setup;
    setup = { ...setup, step: 'opening', error: '' };
    renderSetup();
    let r;
    try { r = await commitScene(pending.token, { choice, ownText }); } catch (e) { r = { ok: false, reason: 'error', error: String(e && e.message || e) }; }
    if (!r.ok) { if (setup && setup.start) { setup = { ...keep, step: 'pick', error: describeStartResult(r) }; renderSetup(); } return; }
    keepDraft(keep.worldId, '');    // the scene is started with them (D220)
    setup = null;
    renderSetup();
    closeAtlas();
}

async function askOpeningsAgain() {
    const pending = pendingStart();
    if (!setup || !setup.start || setup.step !== 'pick' || !pending) return;
    const own = String($(`${root()} .dooms-atlas-scene-own`).val() || '');
    // As many as before, or the number chosen beside the button (D221); kept as the number offered next time.
    const count = setOpenersWanted(openersCount($(`${root()} .dooms-atlas-again-count`).val() || pending.count));
    const length = setOpenerLengthWanted(openerLength($(`${root()} .dooms-atlas-again-length`).val() || pending.length));    // and as long (D224)
    const run = ++startRun;
    setup = { ...setup, step: 'busy', error: '', count, length, own, busy: { step: 'openers', words: '', count, since: Date.now(), again: true } };
    renderSetup();
    startBusyClock();
    let r;
    try { r = await askOpenersAgain(pending.token, { count, length, onStep: (at) => busyStep(run, at) }); } catch (e) { r = { ok: false, reason: 'error', error: String(e && e.message || e) }; }
    if (run !== startRun) { if (own) $(`${root()} .dooms-atlas-scene-own`).val(own); return; }    // stopped meanwhile: the openings from before are shown
    if (!setup || !setup.start) return;
    const why = r.ok ? ((r.errors || []).join(' ')) : r.reason === 'timeout' ? `${r.error || 'The request did not answer in time'}. The openings from before are still here.` : (r.errors ? r.errors.join(' ') : describeStartResult(r));
    setup = { ...setup, step: 'pick', busy: null, chosen: r.ok ? 0 : (setup.chosen || 0), pending: pendingStart() || setup.pending, error: why, warn: openersWarning({ count, length }) };
    renderSetup();
    if (own) $(`${root()} .dooms-atlas-scene-own`).val(own);
}

// ─── Ending the scene in front (D176) ───────────────────────────────────────

const endRunning = () => !!(setup && setup.end && (setup.busy || setup.going || Object.values(setup.states || {}).includes('running')));

// The End sheet's loading bar (its record can take minutes): what it is on, how long it has run, and a Stop.
let endStop = null;         // gives up the record being written: the Stop on the sheet, or Keep playing while it is written
let endClock = null;        // ticks the time shown beside the step

/** The time beside the step, kept up once a second while the record is written; only that text changes, not the sheet. */
function tickEndClock() {
    if (endClock) { clearInterval(endClock); endClock = null; }
    endClock = setInterval(() => {
        if (!setup || !setup.end || !setup.busy) { clearInterval(endClock); endClock = null; return; }
        const $t = $(`${root()} .dooms-atlas-end-elapsed`);
        const since = Number($t.attr('data-since')) || 0;
        if (since) $t.text(elapsedWords(Date.now() - since));
    }, 1000);
}

/** The record written (prepareEnd) with the sheet's bar kept up as it goes, and Stop able to give it up. */
async function prepareWithBar({ wrap = '' } = {}) {
    let fire = () => {};
    const stop = new Promise(r => { fire = r; });
    endStop = () => { fire(true); endStop = null; };
    setup = { ...setup, phase: null, passes: null, since: Date.now(), stopping: false };
    renderSetup();
    tickEndClock();
    try {
        return await prepareEnd({ wrap, stop, onStep: (g) => { if (setup && setup.end && setup.busy) { setup = { ...setup, phase: g, passes: Array.isArray(g.states) ? g.states : null }; renderSetup(); } } });
    } finally {
        endStop = null;
        if (setup && setup.end) setup = { ...setup, stopping: false };
    }
}

/** Stop pressed while the record is written: the requests are let go, and the sheet says so once prepareEnd answers. */
function stopEndPrep() {
    if (!endStop || !setup || !setup.end || !setup.busy) return;
    endStop();
    setup = { ...setup, stopping: true };
    renderSetup();
}

/** The End sheet opened: the record of the scene is written (one to four requests) and shown to be corrected. Nothing is ended yet. */
async function openEndScene() {
    if (board) board.closeCard();
    arm(null);
    const cur = currentScene();
    if (!cur) { result = 'This chat is not a chapter, so there is nothing to end.'; render(); return; }
    setup = { end: true, prep: { scene: cur.scene, mark: cur.mark }, busy: true, states: {}, result: null, error: '', world: worldKey(), wrap: '', wrapIn: '', next: '' };
    $(`${root()} .dooms-atlas-start`).prop('hidden', true);
    renderSetup();
    const p = await prepareWithBar();
    if (!setup || !setup.end) return;    // the sheet was closed meanwhile
    if (!p.ok && p.reason === 'stopped') { setup = null; renderSetup(); result = describeEndResult(p); render(); return; }    // Stop: the scene stays open
    if (!p.ok) { setup = { ...setup, prep: null, busy: false, error: describeEndResult(p) }; renderSetup(); return; }
    setup = { ...setup, prep: p, busy: false };
    renderSetup();
}

/** The line beside "Write the record again with this": whether what is typed is in the record yet. Set as it is typed. */
function syncWrapRow() {
    if (!setup || !setup.end) return;
    const text = String(setup.wrap || '').trim();
    const inRecord = !!text && text === String(setup.wrapIn || '').trim();
    const $p = $(`${root()} .dooms-atlas-setup`);
    $p.find('[data-act="end-rewrap"]').prop('disabled', !text || inRecord || endRunning());
    $p.find('.dooms-atlas-end-wrap-note').text(inRecord ? 'The record below was written with it.' : 'Not in the record yet: ending the chapter writes it in first.');
}

/**
 * The record written again with how the player says the scene ended
 * (D219): one request, and the sheet shows the record, where people
 * stand and the threads as they come out of it. False when it could not be.
 */
async function rewriteRecord() {
    if (!setup || !setup.end || !setup.prep || endRunning()) return false;
    const wrap = String(setup.wrap || '').trim();
    if (!wrap) return true;
    setup = { ...setup, busy: true, error: '', passes: null };
    const p = await prepareWithBar({ wrap });
    if (!setup || !setup.end) return false;
    if (!p.ok && p.reason === 'stopped') { setup = { ...setup, busy: false, error: 'Stopped. The record as it was stands; End chapter writes your words in first.' }; renderSetup(); return false; }
    if (!p.ok) { setup = { ...setup, busy: false, error: describeEndResult(p) }; renderSetup(); return false; }
    if (p.error) { setup = { ...setup, busy: false, error: `The record could not be written again with it (${p.error}). The record as it was stands; End chapter keeps your words with the chapter all the same.`, wrapIn: wrap }; renderSetup(); return false; }
    setup = { ...setup, prep: p, busy: false, wrapIn: wrap };
    renderSetup();
    return true;
}

/** The scene ended: the record kept, the ledger read, the chat's stores made the world's memory, the world moved on. Each part's state is shown as it runs. */
async function endSceneGo({ thenContinue = false, thenNext = false } = {}) {
    if (!setup || !setup.end || !setup.prep || endRunning()) return;
    // How the player says it ended (D219) is written into the record before the scene is ended with it.
    const wrap = String(setup.wrap || '').trim();
    if (wrap && wrap !== String(setup.wrapIn || '').trim() && !(await rewriteRecord())) return;
    if (!setup || !setup.end || !setup.prep) return;
    const $p = $(`${root()} .dooms-atlas-setup`);
    const recap = String($p.find('.dooms-atlas-end-recap').val() || '').trim();
    // The overarching plot as left in its box (D236); with no box on the sheet, what the record wrote.
    const $plot = $p.find('.dooms-atlas-end-plot');
    const plot = $plot.length ? String($plot.val() || '').trim() : undefined;
    const skipCanon = $p.find('.dooms-atlas-end-skip-canon').is(':checked');
    const skipWorld = thenContinue || $p.find('.dooms-atlas-end-skip-world').is(':checked');    // going straight on, no time passes: the world is not moved (D181)
    const replaceMemory = $p.find('.dooms-atlas-end-replace').is(':checked');
    const cont = readContinuityFields(setup.prep.continuity);    // where the people stand and the threads, as corrected on the sheet (D188)
    // The phrases ticked on the sheet are the ones held against the next scenes (D179); with no count on the sheet, End chooses by itself.
    const counted = setup.prep.style && Array.isArray(setup.prep.style.phrases) ? setup.prep.style.phrases : null;
    const bans = counted ? [] : null;
    if (counted) $p.find('.dooms-atlas-end-ban:checked').each(function () { bans.push({ phrase: String($(this).val() || ''), kind: this.getAttribute('data-kind') === 'address' ? 'address' : 'phrase', count: Number(this.getAttribute('data-count')) || 0 }); });
    const chosen = new Set((bans || []).map(b => b.phrase));
    // What the scene sends out to the world's other stories (D235): the events left ticked, and one of the player's own.
    const newsPrep = setup.prep.news && Array.isArray(setup.prep.news.events) ? setup.prep.news : null;
    const newsOn = new Set();
    $p.find('.dooms-atlas-end-news:checked').each(function () { newsOn.add(Number($(this).val())); });
    const newsOwn = String($p.find('.dooms-atlas-end-news-own').val() || '').trim();
    const news = newsPrep ? [...newsPrep.events.filter((x, i) => newsOn.has(i)).map(x => ({ about: x.about, text: x.text })), ...(newsOwn ? [{ about: '', text: newsOwn }] : [])] : undefined;
    const keep = !!setup.prep.stale && !replaceMemory;
    const steps = setup.prep.steps || {};
    const states = { recap: recap ? 'ok' : 'skipped', canon: steps.canon ? (skipCanon ? 'skipped' : 'waiting') : 'off', world: steps.world ? (keep ? 'kept' : skipWorld ? 'skipped' : 'waiting') : 'off', snapshot: keep ? 'kept' : 'waiting', book: 'waiting' };
    setup = { ...setup, prep: { ...setup.prep, recap, ...(plot !== undefined ? { plot } : {}), continuity: continuityShown(setup.prep.continuity, cont), ...(newsPrep ? { news: { ...newsPrep, events: newsPrep.events.map((x, i) => ({ ...x, off: !newsOn.has(i) })), own: newsOwn } } : {}), ...(counted ? { style: { ...setup.prep.style, phrases: counted.map(h => ({ ...h, ticked: chosen.has(h.phrase) })) } } : {}) }, states, error: '' };
    renderSetup();
    const onStep = (name, state) => { if (setup && setup.end) { setup = { ...setup, states: { ...setup.states, [name]: state } }; renderSetup(); } };
    const r = await commitEnd({ recap, skipRecap: !recap, skipCanon, skipWorld, replaceMemory, onStep, bans, continuity: continuityChange(cont), conflicts: Array.isArray(setup.prep.conflicts) ? setup.prep.conflicts : undefined, wrap, news, plot });
    if (!setup || !setup.end) return;
    if (!r.ok) { setup = { ...setup, states: { ...setup.states, snapshot: 'failed' }, error: describeEndResult(r) }; renderSetup(); return; }
    setup = { ...setup, result: r, states: { ...setup.states, canon: r.canon === 'ok' ? 'ok' : r.canon === 'failed' ? 'failed' : setup.states.canon, world: ['ok', 'failed', 'kept', 'skipped'].includes(r.world) ? r.world : setup.states.world, snapshot: r.snapshot === 'kept' ? 'kept' : 'ok', book: r.book === 'ok' ? 'ok' : r.book === 'failed' ? 'failed' : 'off' }, prep: { ...setup.prep, book: r.bookResult && r.bookResult.name ? r.bookResult.name : setup.prep.book } };
    result = describeEndResult(r);
    setup = { ...setup, canUndo: !thenContinue && canUndoEnd().ok };    // one Undo puts the End back, all of it (D190)
    render();    // the chat in front is an ended scene now: the map shows the world as it stands
    renderSetup();
    // End and start the next scene (D218): the Start sheet with what was typed for it; with words, its openings at once.
    if (thenNext) {
        const note = String(setup.next || '').trim();
        setup = null;
        renderSetup();
        render();
        if (!startPlan.ok) { result = `The chapter is ended. ${whyNoStart()}`; render(); return; }
        openSceneStart({ note });
        if (note && setup && setup.start) await writeOpenings();
        return;
    }
    if (!thenContinue) return;
    // End and continue here (D181): the next scene opened straight on from this one, its first opening taken as it comes.
    setup = { ...setup, error: '', going: 'Writing how the next chapter opens…' };
    renderSetup();
    const c = await continueScene({ onStep: (word) => { if (setup && setup.end) { setup = { ...setup, going: word }; renderSetup(); } } });
    if (!setup || !setup.end) return;
    if (!c.ok) { setup = { ...setup, going: '', error: c.reason === 'openers' ? 'The chapter is ended, but no opening came back for the next one. Open a place on the map and press Start chapter here.' : `The chapter is ended, but the next one could not be opened (${c.reason}). Open a place on the map and press Start chapter here.` }; renderSetup(); return; }
    setup = null;
    renderSetup();
    closeAtlas();    // the next scene's chat is in front
}

// ─── Playing the story as scenes (D172) ─────────────────────────────────────

/** The panel opened: what playing this chat as scenes would do, or why it cannot be. Nothing is asked for yet. */
function openScenes() {
    if (board) board.closeCard();
    arm(null);
    const reach = adoptReach();
    let canon = false;
    try { canon = isCanonOn(); } catch (e) { /* Canon is not loaded */ }
    setup = { scenes: true, step: 'ask', plan: scenesPlan(), recap: '', error: '', replace: false, result: null, messages: reach.messages, world: worldKey(), reach, mode: 'parts', progress: null, stopping: false, read: null, canon, ledger: null, wantLedger: false, withLedger: canon, change: null };
    // A read of this chat's record that stopped part-way (a request failed, or Stop) is shown where it stood, to carry on from (D198).
    const paused = setup.plan.ok ? adoptPaused() : null;
    if (paused && paused.part === 'record') setup = { ...setup, step: 'paused', mode: paused.pages === 1 && reach.pages > 1 ? 'once' : 'parts', withLedger: !!paused.ledger, progress: { ...paused, reason: paused.states.includes('failed') ? 'pass' : 'stopped' } };
    else dropAdoptRead();
    $(`${root()} .dooms-atlas-start`).prop('hidden', true);
    renderSetup();
}

/** A read's progress on the panel: which request is being asked for, and how each one stands. */
const scenesStep = (p) => { if (setup && setup.scenes && setup.step === 'busy') { setup = { ...setup, progress: { ...p, taking: false } }; renderSetup(); } };
/** Whether the chat is more than one request reads, so that how much to read is asked (the view's own rule). */
const scenesChoice = () => !!(setup && setup.reach && (setup.reach.pages > 1 || setup.reach.messages > 40));

/**
 * The record of the chat so far asked for; the panel shows it for the
 * player to read and correct. A chat longer than one request reads is
 * read whole, a bar a request (D198), unless only its last stretch was
 * asked for. `resume` takes up a read that stopped part-way, `skip` goes
 * on without the request it stopped at.
 */
async function prepareScenes({ resume = false, skip = false } = {}) {
    if (!setup || !setup.scenes) return;
    const picked = String($(`${root()} .dooms-atlas-scenes-reach:checked`).val() || '');
    // How much is read: the whole chat a part at a time, the whole of it in one request, or its last stretch only (as before D198).
    const mode = !scenesChoice() ? 'recent' : resume ? (setup.mode === 'once' ? 'once' : 'parts') : (picked === 'once' || picked === 'recent' || picked === 'parts' ? picked : setup.mode);
    const whole = mode !== 'recent';
    const before = resume && setup.progress && setup.progress.part === 'record' ? setup.progress : null;
    // The ledger filled from the same requests (D208): ticked on the panel, where Canon is on; a read taken up again goes on as it began.
    const $with = $(`${root()} .dooms-atlas-scenes-with-ledger`);
    const withLedger = resume ? !!setup.withLedger : ($with.length ? $with.is(':checked') : !!setup.withLedger);
    const both = whole && setup.canon && withLedger;
    setup = { ...setup, step: 'busy', error: '', mode: scenesChoice() ? mode : setup.mode, withLedger, stopping: false, ledger: null, progress: whole ? { part: 'record', ledger: both, page: before ? before.page : 1, pages: before ? before.pages : mode === 'once' ? 1 : setup.reach.pages, states: before ? before.states.map(x => (x === 'failed' ? 'wait' : x)) : [] } : null };
    renderSetup();
    const r = whole ? await prepareAdopt({ whole: true, once: mode === 'once', onStep: scenesStep, resume, skip, ledger: both }) : await prepareAdopt();
    if (!setup || !setup.scenes) return;    // the panel was closed meanwhile
    if (!r.ok && (r.reason === 'pass' || r.reason === 'stopped')) { setup = { ...setup, step: 'paused', stopping: false, progress: { part: 'record', ledger: !!r.ledger, page: r.page, pages: r.pages, states: r.states, error: r.error, reason: r.reason } }; renderSetup(); return; }
    if (!r.ok) { setup = { ...setup, step: 'ask', stopping: false, progress: null, plan: r.reason === 'busy' || r.reason === 'changed' ? setup.plan : r, error: r.reason === 'busy' || r.reason === 'changed' ? scenesRefusalText(r) : '' }; renderSetup(); return; }
    setup = { ...setup, step: 'review', stopping: false, progress: null, plan: r.plan, recap: r.recap, messages: r.messages, continuity: r.continuity || null, read: { whole: !!r.whole, pages: r.pages || 0, skipped: r.skipped || 0, capped: !!r.capped },
        // The ledger as the read left it (D208): filled from the same requests, with the parts it got nothing from to be read again for it
        // (ticked); or not asked for, and then the read of its own is offered and left unticked, since it was turned down a moment ago.
        ledger: r.ledger ? { merged: true, pages: r.ledger.pages, read: r.ledger.read, missed: r.ledger.missed.slice(), skipped: r.ledger.skipped, added: r.ledger.added } : null,
        wantLedger: !!(r.ledger && r.ledger.missed.length),
        error: r.error ? `The record could not be written (${r.error}). Write a few lines yourself, or leave it empty.` : '' };
    renderSetup();
}

/** What the review holds, read off the panel before it is drawn again: the record, the ticks, where the people stand. */
function keepReview() {
    if (!setup || !setup.scenes || setup.step !== 'review') return;
    const $p = $(`${root()} .dooms-atlas-setup`);
    const cont = readContinuityFields(setup.continuity);
    const $ledger = $p.find('.dooms-atlas-scenes-ledger');
    setup = { ...setup, recap: String($p.find('.dooms-atlas-scenes-recap').val() ?? setup.recap), replace: $p.find('.dooms-atlas-scenes-replace').is(':checked'), wantLedger: $ledger.length ? $ledger.is(':checked') : setup.wantLedger, continuity: continuityShown(setup.continuity, cont), change: continuityChange(cont) || null };
}

/**
 * The whole chat read into its ledger (D198), a bar a request, before the
 * chat is taken. True when it is read (or was already); false when it
 * stopped part-way and the panel waits for what to do about it.
 */
async function readScenesLedger({ skip = false } = {}) {
    if (!setup || !setup.scenes) return false;
    const before = setup.progress && setup.progress.part === 'ledger' ? setup.progress : null;
    // Filled with the record already (D208): only the parts it got nothing from are read, the others stand as done.
    const had = setup.ledger && setup.ledger.merged ? setup.ledger : null;
    setup = { ...setup, step: 'busy', error: '', stopping: false, progress: { part: 'ledger', page: before ? before.page : 1, pages: before ? before.pages : setup.mode === 'once' ? 1 : setup.reach.pages, states: before ? before.states.map(x => (x === 'failed' ? 'wait' : x)) : [] } };
    renderSetup();
    const r = await readAdoptLedger({ once: setup.mode === 'once', onStep: scenesStep, resume: true, skip, only: had ? had.missed : null });
    if (!setup || !setup.scenes) return false;
    if (r.ok) {
        const ledger = had
            ? { ...had, read: had.read + had.missed.filter(k => r.states[k] === 'done').length, missed: [], added: had.added + r.added }
            : { partial: false, pages: r.pages, read: r.pages - r.skipped, skipped: r.skipped, added: r.added };
        setup = { ...setup, stopping: false, ledger, progress: { part: 'ledger', page: r.pages, pages: r.pages, states: r.states } };
        return true;
    }
    if (r.reason === 'pass' || r.reason === 'stopped') { setup = { ...setup, step: 'paused', stopping: false, progress: { part: 'ledger', page: r.page, pages: r.pages, states: r.states, error: r.error, reason: r.reason, added: r.added || 0 } }; renderSetup(); return false; }
    setup = { ...setup, step: 'review', stopping: false, progress: null, error: r.reason === 'canon-off' ? 'Canon is off, so there is no ledger to read the chat into.' : scenesRefusalText(r) };
    renderSetup();
    return false;
}

/** The chat taken: the world made or found, the chat carried over, its stores the world's memory. */
async function takeScenes() {
    if (!setup || !setup.scenes) return;
    const wasBusy = setup.step === 'busy';
    if (wasBusy) { setup = { ...setup, progress: { ...(setup.progress || {}), taking: true } }; renderSetup(); }
    // The chat is carried over to its world while it is taken (a new world is made, the chat moved onto it): the panel
    // is this chat's, and stays through that.
    setup = { ...setup, taking: true };
    const r = await commitAdopt({ recap: setup.recap, replace: setup.replace, continuity: setup.change });
    if (!setup || !setup.scenes) return;
    setup = { ...setup, taking: false };
    if (!r.ok) { setup = { ...setup, step: 'review', progress: null, error: r.reason === 'has-memory' ? 'Tick the box to replace what it remembers.' : scenesRefusalText(r) }; renderSetup(); return; }
    result = `${r.worldName} is played as chapters now.`;
    justMoved = false;   // the chat has begun a story: its world is that story's
    showFront = null;    // the chat is part of the world now: what is shown is the campaign's to say again
    // The chat is on the world now (a new one, when one was made for it): the panel is keyed to the world as it is before
    // anything is drawn again, or the draw would take it for another world's and drop it.
    setup = { ...setup, step: 'done', result: r, error: '', progress: null, world: worldKey() };
    render();    // the name, the map and the lists are read again
    if (setup && setup.scenes) { setup = { ...setup, world: worldKey() }; renderSetup(); }
}

/** Play as scenes pressed: the ledger reads the whole chat first when that was ticked, then the chat is taken. */
async function commitScenes() {
    if (!setup || !setup.scenes || setup.step !== 'review') return;
    keepReview();
    // The ledger's own read: the whole chat where it was not filled with the record, else the parts that gave it nothing (D208).
    const owed = !setup.ledger || (setup.ledger.merged && setup.ledger.missed.length > 0);
    if (setup.wantLedger && setup.canon && owed && !(await readScenesLedger())) return;
    await takeScenes();
}

/** A read that stopped part-way taken up again: at the request it stopped at, or past it. */
async function resumeScenes({ skip = false } = {}) {
    if (!setup || !setup.scenes || setup.step !== 'paused' || !setup.progress) return;
    if (setup.progress.part !== 'ledger') { await prepareScenes({ resume: true, skip }); return; }
    if (await readScenesLedger({ skip })) await takeScenes();
}

/** The ledger's read given up part-way: the chat is taken with its ledger as far as it got. */
async function takeScenesNow() {
    if (!setup || !setup.scenes || setup.step !== 'paused' || !setup.progress || setup.progress.part !== 'ledger') return;
    const g = setup.progress;
    const had = setup.ledger && setup.ledger.merged ? setup.ledger : null;
    dropAdoptRead();
    setup = { ...setup, step: 'busy', ledger: had
        ? { ...had, read: had.read + had.missed.filter(k => g.states[k] === 'done').length, missed: [], added: had.added + (g.added || 0) }
        : { partial: true, pages: g.pages, read: g.states.filter(x => x === 'done').length, skipped: g.states.filter(x => x === 'skipped').length, added: g.added || 0 } };
    await takeScenes();
}

function openSetup() {
    if (board) board.closeCard();
    arm(null);
    let cost = { messages: 0, parts: 0, skipped: 0 };
    try { cost = setupReach(); } catch (e) { /* no chat */ }
    setup = { step: 'notes', notes: setup && setup.notes ? setup.notes : '', reach: 'recent', cost, progress: { done: 0, total: 1, word: '' }, draft: null, error: '', note: '', world: worldKey() };
    $(`${root()} .dooms-atlas-start`).prop('hidden', true);
    renderSetup();
}

/** Fill out this map (D160): the panel opened on what the player wants more of. */
function openFill() {
    if (!model) return;
    if (board) board.closeCard();
    arm(null);
    const fo = fillOptions(model);
    setup = { fill: true, step: 'ask', options: fo.options, what: fo.options[0], homeNeeded: fo.home, homeHolds: model.markers.filter(m => m.kind !== 'region').length + model.tray.filter(t => t.here !== false && t.kind !== 'region').length, home: '', wish: '', count: 8, places: [], error: '', world: worldKey(), layer, mapLabel: model.layerLabel || (theState() || {}).name || 'this map' };
    $(`${root()} .dooms-atlas-start`).prop('hidden', true);
    renderSetup();
}

async function runFill() {
    if (!setup || !setup.fill || !model) return;
    const world = setup.world;
    const asking = setup.step === 'ask';
    const wish = asking ? String($(`${root()} .dooms-atlas-fill-wish`).val() || '') : setup.wish;
    const count = asking ? Number($(`${root()} .dooms-atlas-fill-count`).val()) || 8 : setup.count;
    const picked = asking ? String($(`${root()} input[name="dooms-atlas-fill-what"]:checked`).val() || '') : '';
    const what = picked && setup.options.includes(picked) ? picked : setup.what;
    setup = { ...setup, step: 'busy', wish, count, what, error: '' };
    renderSetup();
    const r = await draftFill({ model, world: (theState() || {}).name || '', wish, count, what });
    if (!setup || !setup.fill || setup.world !== world || worldKey() !== world) return;    // closed, or the chat changed while the AI wrote
    setup = r.ok ? { ...setup, step: 'review', places: r.places, home: r.home || '', error: '' } : { ...setup, step: 'ask', error: r.error || 'The suggestions could not be asked for.' };
    renderSetup();
}

function applyFillNow() {
    if (!setup || !setup.fill || !setup.places.length || setup.world !== worldKey() || !model) return;
    if (setup.layer !== layer) { setup = { ...setup, error: 'The map shown is not the one these were suggested for. Cancel, and fill out this map again.' }; renderSetup(); return; }
    const regions = setup.what === 'regions';
    const home = regions && setup.homeNeeded ? (String($(`${root()} .dooms-atlas-fill-home`).val() || '').trim() || setup.home || 'The Heartland') : '';
    const r = applyFill(theBook(), model, setup.places, { home });
    const n = r.ids.length;
    setup = null;
    renderSetup();
    const word = regions
        ? `${n} ${n === 1 ? 'region' : 'regions'} added${home ? ` around ${home}. The places that were on this map are inside ${home} now: click its land to enter it` : ''}. They are not canon (a dashed border): open one by its badge to edit it, make it canon or delete it.`
        : `${n} ${n === 1 ? 'place' : 'places'} added, marked as not canon (a dashed ring). Open one to edit it, make it canon or delete it.`;
    if (commit(r.book, word) && board) board.fit();
}

async function runSetup() {
    if (!setup || !model) return;
    const world = setup.world;
    const notes = String($(`${root()} .dooms-atlas-setup-notes`).val() || '');
    const reach = String($(`${root()} input[name="dooms-atlas-reach"]:checked`).val() || 'recent') === 'full' ? 'full' : 'recent';
    setup = { ...setup, step: 'busy', notes, reach, error: '', progress: { done: 0, total: reach === 'full' ? setup.cost.parts + 1 : 1, word: reach === 'full' ? 'Reading the chat…' : 'Drafting the places' } };
    renderSetup();
    // The draft is asked for from the top map's model: every place on every map is in its list whatever map is shown.
    const r = await draftSetup({ notes, reach, model, world: (theState() || {}).name || '', onProgress: (p) => { if (setup && setup.step === 'busy') { setup = { ...setup, progress: p }; renderSetup(); } } });
    if (!setup || setup.world !== world || worldKey() !== world) return;    // closed, or the chat changed while the AI read
    if (!r.ok) { setup = { ...setup, step: 'notes', error: r.reason === 'stopped' ? '' : (r.error || 'The draft could not be made.') }; renderSetup(); return; }
    const missed = reach === 'full' ? setup.cost.parts - r.parts : 0;
    setup = { ...setup, step: 'review', draft: r.draft, error: '', note: [missed > 0 ? `${missed} ${missed === 1 ? 'part' : 'parts'} of the chat could not be read and ${missed === 1 ? 'was' : 'were'} left out.` : '', r.skipped ? `The oldest ${r.skipped} messages were left out: the chat is longer than can be read.` : ''].filter(Boolean).join(' ') };
    renderSetup();
}

function applyDraft() {
    if (!setup || !setup.draft || setup.world !== worldKey()) return;
    const before = theBook();
    const r = applySetup(setup.draft, before);
    undoBook = { world: worldKey(), book: before };
    setup = null;
    layer = '';
    startDismissed = '';
    renderSetup();
    if (!commit(r.book, `The world is set up: ${r.placed} ${r.placed === 1 ? 'place' : 'places'} on ${r.placed === 1 ? 'its map' : 'their maps'}${r.merged ? `, ${r.merged} old ${r.merged === 1 ? 'entry' : 'entries'} merged in` : ''}${r.dropped ? `, ${r.dropped} deleted` : ''}. Double-click a place to enter it; turn on moving to drag things where they belong.`)) return;
    if (board) board.fit();
}

/** Another map shown (D156): the place's own, or '' for the top map. The cards and what waited for a tap are let go; the new map is fitted. */
function setLayer(id) {
    if (roading) setRoading(false);
    if (board) board.closeCard();
    arm(null);
    cardMode = 'view';
    layer = String(id || '');
    result = '';
    render();
    if (board) board.fit();
}

/** A place entered: its own map. */
function enter(id) {
    if (!model || !model.all.some(x => x.id === id)) return;
    setLayer(id);
}

/** A place shown wherever it is: its map first, then the marker. */
function showAnywhere(id) {
    const m = model ? model.all.find(x => x.id === id) : null;
    if (!m || !m.placed) return false;
    if (m.layer !== layer) setLayer(m.layer);
    showMarker(id);
    return true;
}

/** A person's card by their face: where they have been, Show the place, and a scene with them while one can be started (D193). Of the world shown, not only the chat's. */
function openFace(anchor, name) {
    return openFacePopover(anchor, name, { onBoard: showPlaceOf, onStart: startPlan.ok ? startWithPerson : null, startLabel: startPlan.ok ? `Start chapter ${startPlan.number} with them` : '', state: theState(), pack: thePack() });
}

// ─── The campaign and its world (D213) ──────────────────────────────────────

/** Whether something is being written that a change of campaign or of its world would cut across; said when it is. */
function midWrite() {
    if (!(endRunning() || (setup && (setup.step === 'busy' || setup.step === 'opening')))) return false;
    result = 'Something is being written: wait for it to finish first.';
    render();
    return true;
}

/** What was open over the map belongs to the world that was shown: let go before another is. */
function clearOverMap() {
    if (setup) { if (setup.start) cancelStart(); setup = null; renderSetup(); }
    if (roading) setRoading(false);
    if (board) board.closeCard();
    closeFacePopover();
    arm(null);
    deleting = '';
}

/** The Lore Library switched to a campaign, as its own switch does it; the Atlas then shows that campaign's world. */
async function switchTo(id) {
    if (!id || campaignBusy) { render(); return; }
    if (midWrite()) return;
    campaignBusy = true;
    campaignError = '';
    render();
    let r;
    try { r = await switchCampaign(id); } catch (e) { r = { ok: false, reason: 'error', error: String(e && e.message || e) }; }
    campaignBusy = false;
    if (!isOpen) return;
    if (!r.ok) { campaignError = `The campaign could not be switched to${r.error ? ` (${r.error})` : ''}.`; result = campaignError; render(); return; }
    clearOverMap();
    pinned = '';
    showFront = null;
    storyChoice = '';
    changing = false;
    layer = '';
    const c = view.on ? campaignNow() : null;
    result = c ? `${c.name} is the active campaign.` : '';
    render();
    if (followWait) await followWait;
}

/** A campaign made in the Lore Library and switched to; with `worldId`, that world is its world. */
async function newCampaign(name, { worldId = '' } = {}) {
    if (campaignBusy) return;
    if (midWrite()) return;
    campaignBusy = true;
    campaignError = '';
    render();
    let r;
    try { r = await makeCampaign(name, { worldId }); } catch (e) { r = { ok: false, reason: 'error', error: String(e && e.message || e) }; }
    campaignBusy = false;
    if (!isOpen) return;
    if (!r.ok) {
        campaignError = r.reason === 'no-name' ? 'Give the campaign a name first.'
            : r.reason === 'taken' ? 'There is a campaign of that name already: switch to it in the list above.'
            : `The campaign could not be made${r.error ? ` (${r.error})` : ''}.`;
        render();
        return;
    }
    $(`${root()} .dooms-atlas-gate-name`).val('');
    pinned = '';
    showFront = null;
    storyChoice = '';
    changing = false;
    result = `${r.name} is made, and is the active campaign.`;
    render();
    if (followWait) await followWait;
}

/** The campaign's world set to one of the player's worlds; '' leaves the campaign without one. The world it had keeps its scenes and its memory. */
async function useWorld(worldId) {
    const c = view.campaign;
    if (!c || campaignBusy) return;
    if (midWrite()) return;
    const had = view.world ? worldRow(view.world) : null;
    const next = worldId ? worldRow(worldId) : null;
    campaignBusy = true;
    campaignError = '';
    render();
    let r;
    try { r = await attachWorld(c.id, worldId); } catch (e) { r = { ok: false, reason: 'error' }; }
    campaignBusy = false;
    if (!isOpen) return;
    if (!r.ok) {
        campaignError = r.reason === 'busy' ? 'A chapter is being ended or read: wait for it to finish first.'
            : r.reason === 'no-world' ? 'That world is gone.'
            : 'The world could not be changed.';
        render();
        return;
    }
    clearOverMap();
    pinned = '';
    showFront = null;
    storyChoice = '';
    changing = false;
    layer = '';
    const left = r.was && had ? ` ${had.name} stays as it is.` : '';
    result = next ? `${c.name} is a campaign in ${next.name} now.${left}` : `${c.name} is in no world now.${left}`;
    render();
    if (followWait) await followWait;
}

/** The chat in front moved to the campaign's world (D215): a chat that carries a world it should not have. */
async function moveChat() {
    if (!view.campaign || !view.world || campaignBusy) return;
    if (midWrite()) return;
    const to = worldRow(view.world);
    campaignBusy = true;
    render();
    let r;
    try { r = await moveChatToWorld(view.world); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    campaignBusy = false;
    if (!isOpen) return;
    if (!r.ok) { result = `The chat could not be moved: ${r.error || 'its world could not be loaded'}`; render(); return; }
    clearOverMap();
    pinned = '';
    showFront = null;
    storyChoice = '';
    changing = false;
    layer = '';
    justMoved = true;
    result = `This chat is in ${to.name} now.${r.fresh ? ` What it carried of ${r.fromName} was left behind.` : ''}`;
    render();
    if (followWait) await followWait;
}

/** The chat's world put back as it was before it was moved. */
async function putChatBack() {
    if (campaignBusy) return;
    if (midWrite()) return;
    campaignBusy = true;
    render();
    let r;
    try { r = await putChatWorldBack(); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    campaignBusy = false;
    if (!isOpen) return;
    justMoved = false;
    clearOverMap();
    showFront = null;
    layer = '';
    result = r.ok ? `This chat is back in ${r.name}.` : `It could not be put back: ${r.error || 'its world could not be loaded'}`;
    render();
    if (followWait) await followWait;
}

/** A new world made for the campaign that is on, and attached to it. */
async function makeWorldForCampaign() {
    const c = view.campaign;
    if (!c || campaignBusy) return;
    if (midWrite()) return;
    const had = view.world ? worldRow(view.world) : null;
    campaignBusy = true;
    campaignError = '';
    render();
    let r;
    try { r = await makeCampaignWorld(c.id); } catch (e) { r = { ok: false, reason: 'error', errors: [String(e && e.message || e)] }; }
    campaignBusy = false;
    if (!isOpen) return;
    if (!r.ok) { campaignError = `The world could not be made${Array.isArray(r.errors) && r.errors.length ? ` (${r.errors.join(' ')})` : ''}.`; render(); return; }
    clearOverMap();
    pinned = '';
    showFront = null;
    storyChoice = '';
    changing = false;
    layer = '';
    result = `${r.name} is made, and ${c.name} is a campaign in it.${r.was && had ? ` ${had.name} stays as it is.` : ''} Its first chapter starts from the Chapters tab.`;
    render();
    if (followWait) await followWait;
}

let pickToken = 0;
/**
 * A world shown from its memory (D194), as between scenes, whatever chat
 * is in front; '' for the chat's own. A scene of it is started from here.
 * What was open over the map is let go. Which world is the campaign's to
 * say (D213): `follow` calls this.
 */
async function pickWorld(id) {
    const next = String(id || '');
    if (endRunning() || (setup && (setup.step === 'busy' || setup.step === 'opening'))) { render(); return; }    // something is being written: the choice goes back to what it was
    const token = ++pickToken;
    let pack = null;
    if (next) {
        let r = null;
        try { r = await loadPack(packOf(next)); } catch (e) { r = null; }    // a story's pack is its world's (D216)
        if (token !== pickToken || !isOpen) return;
        if (!r || !r.ok || !r.pack) { result = 'That world could not be loaded.'; render(); return; }
        pack = r.pack;
    }
    if (setup) { if (setup.start) cancelStart(); setup = null; renderSetup(); }
    if (roading) setRoading(false);
    if (board) board.closeCard();
    closeFacePopover();
    arm(null);
    picked = next;
    pickedPack = pack;
    deleting = '';
    layer = '';
    result = '';
    render();
    if (next) { try { await refreshScenes(next); } catch (e) { /* the list stands as it is */ } }
}

/** A character's place shown on the map: the face popover's Show the place. */
function showPlaceOf(name) {
    closeFacePopover();
    if (!model) return;
    const m = model.all.find(x => (x.people || []).includes(name));
    if (!m || !m.placed) { result = `${name} is nowhere on a map yet.`; render(); return; }
    result = '';
    showAnywhere(m.id);
}

/** The chat's world, as a key: what a kept view and a clean-up's proposals belong to. */
function worldKey() {
    const st = theState();
    return st ? `${st.pack || ''}|${st.name || ''}` : '';
}

function labelOf(id) {
    const m = model ? [...model.all, ...model.deleted].find(x => x.id === id) : null;
    return m ? m.label : 'The place';
}

function setFolded(v) {
    folded = !!v;
    keep(FOLD_KEY, folded ? '1' : '0');
    $(root()).toggleClass('is-folded', folded);
    if (board) setTimeout(() => { if (board) board.size(); }, 0);
}

async function travel(id) {
    if (!model || travelling) return;
    const m = model.markers.find(x => x.id === id);
    if (!m || m.player) return;
    const when = String($(`${root()} .dooms-atlas-when`).val() || '');
    travelling = true;
    if (board) board.update({});
    try {
        const ok = await startTravelCut({ place: m.label, placeId: m.id, when, journey: describeJourney(model, model.party, m.id) });    // how long the map says it takes, told to the story (D165)
        if (ok) { closeAtlas(); return; }
        result = 'The journey could not be asked for; the System Log has the error.';
    } catch (e) {
        result = `Failed: ${e && e.message ? e.message : e}`;
    } finally {
        travelling = false;
    }
    render();
}

function build() {
    if (built) return;
    built = true;
    $('body').append(atlasShellHtml());
    $(root()).toggleClass('is-folded', folded);
    $(document).on('click', `${root()} [data-act]`, async function (ev) {
        const act = this.getAttribute('data-act');
        try {
            if (act === 'close') { closeAtlas(); return; }
            if (act === 'fold') { setFolded(!folded); return; }
            if (act === 'fit') { if (board) board.fit(); return; }
            if (act === 'party') { if (!(model && model.partyId && showAnywhere(model.partyId))) { result = 'The party is nowhere on a map yet.'; render(); } return; }
            if (act === 'layer') { setLayer(this.getAttribute('data-id') || ''); return; }
            if (act === 'enter') { ev.stopPropagation(); enter(this.getAttribute('data-id') || ''); return; }
            if (act === 'dash-books') {
                dashPanel = dashPanel === 'books' ? '' : 'books';
                render();
                if (dashPanel === 'books') { try { const el = document.querySelector(`${root()} .dooms-dash-panel`); if (el) el.scrollIntoView({ block: 'nearest' }); } catch (e) { /* it is there to scroll to */ } }
                if (dashPanel === 'books') activeBookNames().then(n => { dashOnNow = Array.isArray(n) ? n : []; if (dashPanel === 'books') render(); }).catch(() => {});
                return;
            }
            if (act === 'dash-book' || act === 'dash-book-drop' || act === 'dash-books-add') {
                const p = thePack();
                const name = this.getAttribute('data-name') || '';
                if (!p || dashBooksBusy) return;
                if (act === 'dash-book-drop') { setWorldBooks(p.id, worldBooks(p.id).filter(n => n !== name)); render(); return; }
                if (act === 'dash-books-add') { addWorldBooks(p.id, dashOnNow); render(); return; }
                const c = dashCampaign(p);
                if (!c) return;
                const on = this.getAttribute('aria-pressed') !== 'true';
                dashBooksBusy = true; render();
                setCampaignBook(c.id, name, on).then(r => { if (!r.ok) result = 'That lorebook could not be changed for the campaign.'; }).catch(() => {}).then(() => { dashBooksBusy = false; render(); });
                return;
            }
            if (act === 'dash-clocks') { dashPanel = dashPanel === 'clocks' ? '' : 'clocks'; render(); return; }
            if (act === 'tab') { closeFacePopover(); deleting = ''; const next = this.getAttribute('data-tab') || ''; if (next !== tab) { tab = ATLAS_TABS.some(t => t.id === next) ? next : ATLAS_TABS[0].id; keep(TAB_KEY, tab); render(); } return; }
            if (act === 'kind') { const k = this.getAttribute('data-kind') || ''; setHidden(hidden.includes(k) ? hidden.filter(x => x !== k) : [...hidden, k]); return; }
            if (act === 'kinds-on') { setHidden([]); return; }
            if (act === 'kinds-off') { setHidden(ATLAS_KINDS.map(k => k.id)); return; }
            if (act === 'goto') { if (this.hasAttribute('data-layer')) showAnywhere(this.getAttribute('data-id') || ''); else showMarker(this.getAttribute('data-id') || ''); return; }
            // The markers (D145, D151): placed, made, moved, edited, merged, taken off, deleted, brought back.
            const id = this.getAttribute('data-id') || '';
            if (act === 'arm') { const t = model ? model.tray.find(x => x.id === id) : null; arm(t && !(armed && armed.kind === 'place' && armed.id === id) ? { kind: 'place', id, label: t.label } : null); return; }
            if (act === 'roads') { setRoading(!roading); return; }
            if (act === 'add') { if (roading) setRoading(false); arm(armed && armed.kind === 'add' ? null : { kind: 'add' }); $(`${root()} .dooms-atlas-start`).prop('hidden', true); return; }
            // A person or a new thread crossed off a record's sheet (D188): the row goes; what else was typed stays.
            if (act === 'cont-drop') { $(this).closest('li').remove(); return; }
            // World gen (D182) and the names of its lands (D186).
            if (act === 'worldgen') { openWorldGen(); return; }
            if (act === 'worldgen-roll') { readWorldGen({ roll: true }); return; }
            if (act === 'worldgen-apply') { applyWorld(); return; }
            if (act === 'worldgen-remove') { removeWorld(); return; }
            if (act === 'names') { openNames(); return; }
            if (act === 'names-draft' || act === 'names-again') { await runNames(); return; }
            if (act === 'names-remove') { if (setup && setup.naming) { const nid = this.getAttribute('data-id') || ''; setup = { ...setup, names: setup.names.filter(n => n.id !== nid) }; renderSetup(); } return; }
            if (act === 'names-apply') { applyNamesNow(); return; }
            // Setting up the world (D159).
            if (act === 'setup') { openSetup(); return; }
            if (act === 'scene-go') {
                const id = this.getAttribute('data-id') || '';
                if (!between() || !id) return;
                const r = await openSceneChat(source.worldId, id);
                if (!r.ok) { result = 'That chapter\'s chat could not be opened.'; render(); }
                return;    // opened, the chat change draws the Atlas again from the scene
            }
            if (act === 'scenes') { openScenes(); return; }
            // The campaign and its world (D213).
            if (act === 'campaign-switch') { await switchTo(this.getAttribute('data-id') || ''); return; }
            if (act === 'campaign-new') { await newCampaign(String($(`${root()} .dooms-atlas-gate-name`).val() || '')); return; }
            if (act === 'campaign-make') { await newCampaign(this.getAttribute('data-name') || '', { worldId: this.getAttribute('data-id') || '' }); return; }
            if (act === 'front-show') { showFront = true; pinned = ''; campaignError = ''; clearOverMap(); layer = ''; render(); return; }
            // Back to the campaign's own: a world asked for by name is let go; from the chat in front, the world is asked for.
            if (act === 'pin-drop') { if (pinned) pinned = ''; else showFront = false; changing = false; clearOverMap(); layer = ''; render(); if (followWait) await followWait; return; }
            if (act === 'chat-move') { await moveChat(); return; }
            if (act === 'chat-move-undo') { await putChatBack(); return; }
            if (act === 'world-change') { changing = true; campaignError = ''; if (folded && isPhone()) setFolded(false); render(); return; }
            // An event taken out of the world's news by hand (D235): it reaches no story it has not reached yet.
            if (act === 'news-remove') { if (view.world && !midWrite()) { try { removeWorldNews(view.world, this.getAttribute('data-id') || ''); } catch (e) { /* as it was */ } render(); } return; }
            if (act === 'world-keep') { changing = false; campaignError = ''; render(); return; }
            if (act === 'world-use') { await useWorld(this.getAttribute('data-id') || ''); return; }
            if (act === 'world-detach') { await useWorld(''); return; }
            if (act === 'world-make') { await makeWorldForCampaign(); return; }
            if (act === 'scenes-prepare') { await prepareScenes(); return; }
            // Written again: a chat that is asked how much to read goes back to that question (a whole read is many requests).
            if (act === 'scenes-again') { if (setup && setup.scenes && scenesChoice()) { dropAdoptRead(); setup = { ...setup, step: 'ask', error: '', progress: null, ledger: null }; renderSetup(); } else await prepareScenes(); return; }
            if (act === 'scenes-go') { await commitScenes(); return; }
            if (act === 'scenes-stop') { if (setup && setup.scenes && setup.step === 'busy') { stopAdopt(); setup = { ...setup, stopping: true }; renderSetup(); } return; }
            if (act === 'scenes-retry') { await resumeScenes(); return; }
            if (act === 'scenes-skip') { await resumeScenes({ skip: true }); return; }
            if (act === 'scenes-go-now') { await takeScenesNow(); return; }
            if (act === 'scenes-back') { if (setup && setup.scenes && setup.step === 'paused') { setup = { ...setup, step: 'review', error: '' }; renderSetup(); } return; }
            if (act === 'scenes-drop') { if (setup && setup.scenes && setup.step === 'paused') { dropAdoptRead(); setup = { ...setup, step: 'ask', error: '', progress: null }; renderSetup(); } return; }

            if (act === 'end-stop') { stopEndPrep(); return; }
            // Keep playing while the record is written gives it up: nothing is left asking the model in the background.
            if (act === 'setup-close' && setup && setup.end && setup.busy && !setup.going && endStop) { endStop(); setup = null; renderSetup(); render(); return; }
            if (act === 'setup-close') { if (endRunning()) return; if (setup && setup.start) cancelStart(); setup = null; renderSetup(); render(); return; }
            if (act === 'end-scene') { await openEndScene(); return; }
            if (act === 'end-go') { await endSceneGo(); return; }
            if (act === 'end-undo') { await undoEndNow(); return; }
            if (act === 'end-rewrap') { await rewriteRecord(); return; }
            if (act === 'end-next') { await endSceneGo({ thenNext: true }); return; }
            if (act === 'end-continue') { await endSceneGo({ thenContinue: true }); return; }
            if (act === 'scene-start') { ev.stopPropagation(); openSceneStart({ id: this.getAttribute('data-id') || '' }); return; }
            // The Scenes tab (D193): a scene started from the sheet alone, and what can be done with each scene of the world.
            if (act === 'scene-new') { openSceneStart({}); return; }
            const sid = this.getAttribute('data-id') || '';
            if (act === 'sc-resume' || act === 'sc-open') {
                const world = hubWorld();
                const r = act === 'sc-resume' ? await resumeScene(world, sid) : await openSceneChat(world, sid);
                if (r.ok) {
                    closeAtlas();
                    // A chat that came up with nothing in it is said, not left to be read as a blank screen (D202).
                    if (r.empty) { try { toastr.warning('This chapter\'s chat opened with no messages in it. If it had some, SillyTavern keeps copies of chats in its backups folder (data, your user, backups).', 'Chapter', { timeOut: 15000 }); } catch (e) { /* no notices */ } }
                } else { result = describeStartResult(r); render(); }
                return;
            }
            if (act === 'sc-end') {
                // A scene whose chat is not in front is opened first: End reads the chat. The Atlas then shows that chat's world.
                const world = hubWorld();
                let cur = null;
                try { cur = currentScene(); } catch (e) { cur = null; }
                if (!cur || cur.worldId !== world || cur.mark.scene !== sid) {
                    const r = await resumeScene(world, sid);
                    if (!r.ok) { result = describeStartResult(r); render(); return; }
                    picked = ''; pickedPack = null;
                    render();
                }
                await openEndScene();
                return;
            }
            // Delete (D197): asked for, then confirmed on the scene's own row; the record and the chat go together.
            if (act === 'sc-delete') {
                deleting = sid;
                removal = { id: sid, loading: true };
                render();
                // What deleting it would take back is read from the scene's log before the question is put (D206).
                let p = null;
                try { p = await deletePlan(hubWorld(), sid); } catch (e) { p = { ok: true, kind: 'ended', log: false, undone: 0, kept: 0, areas: [] }; }
                if (deleting === sid) { removal = { id: sid, loading: false, ...p }; render(); }
                return;
            }
            if (act === 'sc-delete-no') { deleting = ''; removal = null; render(); return; }
            if (act === 'sc-delete-go') {
                if (deletingNow) return;
                const world = hubWorld();
                deleting = '';
                removal = null;
                deletingNow = sid;
                result = '';
                render();
                let r = null;
                try { r = await deleteScene(world, sid); } catch (e) { r = { ok: false, reason: 'error', error: String(e && e.message || e) }; }
                deletingNow = '';
                // The scene in front was deleted and another chat is open in its place: the Atlas stays on the world whose scene it was.
                if (r && r.ok && r.opened) { try { await pickWorld(world); } catch (e) { /* the chat's own world is shown */ } }
                result = describeDeleteResult(r);
                render();
                return;
            }
            if (act === 'sc-aside') { result = setSceneAside(hubWorld(), sid) ? 'Set aside: nothing of it is remembered until it is ended. Another chapter can be started.' : 'That chapter could not be set aside.'; render(); return; }
            if (act === 'sc-remove') { removeGoneScene(hubWorld(), sid); render(); return; }
            if (act === 'sc-continue') {
                const entry = worldEntry(hubWorld());
                const sc = entry ? entry.scenes.find(x => x.id === sid) : null;
                if (sc) openSceneStart({ seed: { kind: 'scene', id: sc.id, label: `chapter ${sceneNumber(sc.id)}${sc.title ? `, ${sc.title}` : ''}`, text: sc.recap ? `The chapter before: ${sc.recap}` : '' }, place: sc.place && (sc.place.id || sc.place.label) ? { id: sc.place.id || '', label: sc.place.label || '' } : null, cast: sc.cast });
                return;
            }
            // Hooks between scenes (D193): the round in the world's memory.
            if (act === 'hooks-offer') {
                if (!between()) return;
                result = 'Asking the world for hooks…';
                render();
                try { result = describeHooksResult(await proposeHubHooks(source.worldId)); } catch (e) { result = `Failed: ${e && e.message ? e.message : e}`; }
                render();
                return;
            }
            if (act === 'hook-play') {
                if (!between()) return;
                const h = hubHooks(source.worldId).proposed.find(x => x.id === this.getAttribute('data-hook'));
                if (h) openSceneStart({ seed: { kind: 'hook', id: h.id, label: h.title, text: h.text } });
                return;
            }
            if (act === 'hook-drop') { if (between()) { result = setHubHookAside(source.worldId, this.getAttribute('data-hook')) ? 'Set aside; it will not be offered again.' : 'That hook could not be set aside.'; render(); } return; }
            if (act === 'scene-write') { await writeOpenings(); return; }
            if (act === 'scene-stop') { stopWaiting(); return; }
            // One Start for the three openings (D207): the one marked is shown first, the others are its swipes.
            if (act === 'scene-pick') { const marked = Number($(`${root()} .dooms-atlas-opener-pick:checked`).val()); await openWith(Number.isInteger(marked) && marked >= 0 ? marked : 0); return; }
            if (act === 'scene-listen') { listenToOpening(Number(this.getAttribute('data-choice')) || 0); return; }
            if (act === 'scene-own') {
                const own = String($(`${root()} .dooms-atlas-scene-own`).val() || '').trim();
                if (!own) { if (setup && setup.start) { setup = { ...setup, error: 'Write the opening first, or pick one above.' }; renderSetup(); } return; }
                await openWith(0, own);
                return;
            }
            if (act === 'scene-again') { stopListening(); await askOpeningsAgain(); return; }
            if (act === 'scene-back') { stopListening(); cancelStart(); if (setup && setup.start) { setup = { ...setup, step: 'form', pending: null, error: '' }; renderSetup(); } return; }
            if (act === 'setup-draft') { await runSetup(); return; }
            if (act === 'setup-stop') { stopSetup(); if (setup) { setup = { ...setup, progress: { ...setup.progress, word: 'Stopping after this part…' } }; renderSetup(); } return; }
            if (act === 'setup-back') { if (setup) { setup = { ...setup, step: 'notes', error: '' }; renderSetup(); } return; }
            if (act === 'setup-remove') { if (setup && setup.draft) { setup = { ...setup, draft: removeDraftPlace(setup.draft, this.getAttribute('data-key') || '') }; renderSetup(); } return; }
            if (act === 'setup-apply') { applyDraft(); return; }
            // Filling out a map (D160).
            if (act === 'fill') { openFill(); return; }
            if (act === 'fill-draft' || act === 'fill-again') { await runFill(); return; }
            if (act === 'fill-remove') { if (setup && setup.fill) { const k = this.getAttribute('data-key') || ''; setup = { ...setup, places: setup.places.filter(p => p.key !== k).map(p => ({ ...p, near: p.near.filter(r => r.key !== k) })) }; renderSetup(); } return; }
            if (act === 'fill-apply') { applyFillNow(); return; }
            if (act === 'group') {
                if (!model) return;
                const r = wrapInRegion(theBook(), model, { label: 'New region' });
                if (!commit(r.book, `${r.moved} ${r.moved === 1 ? 'place is' : 'places are'} inside a new region now. Name it; click its land to enter it. Fill out this map adds its neighbours.`)) return;
                if (board) { board.fit(); board.open(r.id); cardMode = 'edit'; board.redrawCard(); }    // the new region opens on its name
                return;
            }
            // A road's own card (D165): its travel time set or cleared, or the road taken away.
            if (act === 'road-save' || act === 'road-remove') {
                ev.stopPropagation();
                const $c = $(this).closest('.dooms-atlas-card');
                const ra = String($c.attr('data-a') || ''), rb = String($c.attr('data-b') || '');
                if (!ra || !rb || !model) return;
                if (board) board.closeCard();
                if (act === 'road-remove') { commit(toggleRoad(theBook(), ra, rb, model), `The road between ${labelOf(ra)} and ${labelOf(rb)} is gone.`); return; }
                const hours = roadTimeHours($c.find('[data-field="amount"]').val(), String($c.find('[data-field="unit"]').val() || 'days'));
                commit(setRoadTime(theBook(), ra, rb, hours), hours > 0 ? `The road between ${labelOf(ra)} and ${labelOf(rb)} takes ${describeTime(hours).replace(/^about /, '')} now, however it is drawn.` : `The road between ${labelOf(ra)} and ${labelOf(rb)} goes by its length again.`);
                return;
            }
            if (act === 'canon') { ev.stopPropagation(); commit(setCanon(theBook(), this.getAttribute('data-id') || '', true)); return; }
            if (act === 'setup-undo') { if (undoBook && undoBook.world === worldKey()) { const b = undoBook.book; const what = undoBook.what === 'world' ? 'world gen' : 'set-up'; undoBook = null; layer = ''; commit(b, `The ${what} is undone: the map is as it was.`); if (board) board.fit(); } return; }
            if (act === 'start-dismiss') { startDismissed = `${worldKey()}|${layer}`; render(); return; }
            if (act === 'base') { const b = theBook(); commit(withDrawn(b, !b.drawn), b.drawn ? 'The world\'s picture is the map again.' : 'The drawn map is showing; the picture is kept and the same button brings it back.'); if (board) board.fit(); return; }
            if (act === 'move') { moving = !moving; keep(MOVE_KEY, moving ? '1' : '0'); result = moving ? 'Moving is on: drag a marker to where it belongs.' : ''; render(); return; }
            if (act === 'place-all') { if (model) commit(placeAll(theBook(), model), 'Everything is on the map. Turn on moving (the arrows above the map) to drag a marker to where it belongs.'); if (isPhone() && !folded) setFolded(true); if (board) board.fit(); return; }
            if (act === 'delete') { ev.stopPropagation(); const label = labelOf(id); if (board) board.closeCard(); commit(removeMarker(theBook(), id), `${label} is deleted. It is under Deleted at the foot of Places if you want it back.`); return; }
            if (act === 'restore') { commit(restoreMarker(theBook(), id), 'Brought back: it waits in the list to be placed.'); return; }
            if (act === 'unplace') { ev.stopPropagation(); if (board) board.closeCard(); commit(unplace(theBook(), id)); return; }
            if (act === 'unmerge') { ev.stopPropagation(); commit(unmerge(theBook(), id), 'Split off: it waits in the list to be placed.'); return; }
            // The clean-up pass (D155): asked for, then each proposal done or passed over.
            if (act === 'tidy') {
                if (!model || tidy.busy) return;
                const world = worldKey();
                tidy = { busy: true, items: [], error: '', asked: true };
                tidyChat = world;
                render();
                const r = await proposeTidy(model, { world: (theState() || {}).name || '' });
                if (tidyChat !== world) return;    // the chat changed while the AI read
                tidy = { busy: false, items: r.ok ? r.items : [], error: r.ok ? '' : (r.error || 'The clean-up could not be asked for.'), asked: true };
                render();
                return;
            }
            if (act === 'tidy-yes' || act === 'tidy-no') {
                const i = Number(this.getAttribute('data-i'));
                const item = tidy.items[i];
                if (!item) return;
                tidy = { ...tidy, items: tidy.items.filter((_, k) => k !== i) };
                if (act === 'tidy-yes') commit(applyTidyItem(theBook(), item), item.kind === 'merge' ? `${item.label} is merged into ${item.toLabel}.` : `${item.label} is deleted.`);
                else render();
                return;
            }
            if (act === 'tidy-all') { let b = theBook(); const n = tidy.items.length; for (const item of tidy.items) b = applyTidyItem(b, item); tidy = { ...tidy, items: [], asked: false }; commit(b, `${n} done. Anything deleted is under Deleted at the foot of Places.`); return; }
            if (act === 'tidy-none') { tidy = { ...tidy, items: [], asked: false }; render(); return; }
            if (act === 'card-edit' || act === 'card-merge' || act === 'card-move' || act === 'card-view') { ev.stopPropagation(); cardMode = act === 'card-edit' ? 'edit' : act === 'card-merge' ? 'merge' : act === 'card-move' ? 'move' : 'view'; if (board) board.redrawCard(); return; }
            if (act === 'move-go') {
                ev.stopPropagation();
                const to = String($(this).closest('.dooms-atlas-card').find('[data-field="layer"]').val() || '');
                const label = labelOf(id);
                cardMode = 'view';
                if (board) board.closeCard();
                commit(moveInto(theBook(), id, to), to ? `${label} is inside ${labelOf(to)} now: enter ${labelOf(to)} to place it.` : `${label} is on the top map's list now.`);
                return;
            }
            if (act === 'edit-save') {
                ev.stopPropagation();
                const $c = $(this).closest('.dooms-atlas-card');
                cardMode = 'view';
                commit(editMarker(theBook(), id, { label: String($c.find('[data-field="label"]').val() || ''), kind: String($c.find('[data-field="kind"]').val() || ''), note: String($c.find('[data-field="note"]').val() || '') }));
                return;
            }
            if (act === 'merge-go') {
                ev.stopPropagation();
                const to = String($(this).closest('.dooms-atlas-card').find('[data-field="target"]').val() || '');
                if (!to) return;
                const label = labelOf(id);
                cardMode = 'view';
                if (board) board.closeCard();
                commit(mergeInto(theBook(), id, to), `${label} is merged into ${labelOf(to)}.`);
                return;
            }
            if (act === 'travel') { ev.stopPropagation(); await travel(this.getAttribute('data-id') || ''); return; }
            if (act === 'draw') {
                // The place's picture (D195): the card follows the run, and the picture is on it when it lands.
                ev.stopPropagation();
                const pid = this.getAttribute('data-place') || this.getAttribute('data-id') || '';
                if (!pid || isDrawingPlace()) return;
                const label = labelOf(this.getAttribute('data-id') || pid);
                result = `Drawing ${label}…`;
                const pending = drawPlace(pid, { reason: 'manual' });
                render();
                if (board) board.update({});
                try { result = describeDrawResult(await pending, label); } catch (e) { result = `The picture failed: ${e && e.message ? e.message : e}`; }
                render();
                if (board) board.update({});
                return;
            }
            if (act === 'person') { ev.stopPropagation(); openFace(this, this.getAttribute('data-name') || ''); return; }
            if (act === 'advance') {
                const pending = advanceNow({ reason: 'atlas' });    // takes the running flag before its first await: the render keeps the button disabled
                result = 'Advancing…';
                render();
                try { result = describeAdvanceResult(await pending, { spoilerFree: liveWorldConfig(extensionSettings).spoilerFree }); } catch (e) { result = `Failed: ${e && e.message ? e.message : e}`; }
                render();
                return;
            }
            if (act === 'edit') {
                const s = theState();
                const pack = thePack();
                if (!s || !pack) return;
                const fromChat = pack.id === BLANK_PACK_ID;
                closeAtlas();    // the builder is a window of the settings shell, which sits under the Atlas
                import('./worldBuilder.js').then(m => m.openWorldBuilder(fromChat ? { fromChat: true } : { id: s.pack })).catch(err => console.error('[Dooms Tracker] World Builder failed to load:', err));
                return;
            }
            // Hooks in the chat in front (docs/hooks-canon-plan.md D104): asked for, taken, cut to, set aside.
            if (act === 'hooks-propose') {
                result = 'Asking the world for hooks…';
                render();
                try { result = describeHooksResult(await proposeHooks({ reason: 'atlas' })); } catch (e) { result = `Failed: ${e && e.message ? e.message : e}`; }
                render();
                return;
            }
            if (act === 'hook-take' || act === 'hook-cut') {
                const cut = act === 'hook-cut';
                const r = await takeHook(this.getAttribute('data-hook'), { cut });
                if (!r.ok) { result = r.reason === 'no-hook' ? 'That hook is no longer on offer.' : `Failed: ${r.error || r.reason}`; render(); return; }
                if (cut && r.cut) { closeAtlas(); return; }
                result = cut ? `"${r.quest}" is on the shelf's Quests page; the cut could not be asked for.` : `Taken: "${r.quest}" is on the shelf's Quests page.`;
                render();
                return;
            }
            if (act === 'hook-aside') { setHookAside(this.getAttribute('data-hook')); result = 'Set aside; it will not be offered again.'; render(); return; }
        } catch (e) {
            result = `Failed: ${e && e.message ? e.message : e}`;
            render();
        }
    });
    // A tray row dragged: its id rides the drag, and the map hears the drop.
    document.addEventListener('dragstart', (ev) => {
        const row = ev.target && ev.target.closest ? ev.target.closest(`${root()} .dooms-atlas-tray-row[data-id]`) : null;
        if (!row || !ev.dataTransfer) return;
        ev.dataTransfer.setData('text/plain', row.getAttribute('data-id') || '');
        ev.dataTransfer.effectAllowed = 'move';
    });
    // The review's own fields: a name typed (kept without drawing the list again, so the caret stays), a kind, what a place is inside of.
    $(document).on('change', `${root()} .dooms-atlas-setup-row [data-field]`, function () {
        if (!setup || !setup.draft) return;
        const key = String($(this).closest('.dooms-atlas-setup-row').attr('data-key') || '');
        const field = this.getAttribute('data-field');
        const value = String($(this).val() || '');
        if (field === 'inside') { setup = { ...setup, draft: setDraftInside(setup.draft, key, value) }; renderSetup(); return; }
        setup = { ...setup, draft: editDraftPlace(setup.draft, key, field === 'name' ? { name: value } : { kind: value }) };
        if (field === 'kind') renderSetup();
    });
    $(document).on('change', `${root()} .dooms-atlas-fill-row [data-field]`, function () {
        if (!setup || !setup.fill) return;
        const key = String($(this).closest('.dooms-atlas-fill-row').attr('data-key') || '');
        const field = this.getAttribute('data-field');
        const value = String($(this).val() || '').trim();
        if (!value) return;
        setup = { ...setup, places: setup.places.map(p => (p.key === key ? { ...p, [field === 'name' ? 'name' : 'kind']: value } : p)) };
    });
    // World gen's choices (D182): any of them changed draws the world they make again. The seed is read when it is left or Enter is pressed.
    $(document).on('change', `${root()} input[name="dooms-atlas-wg-shape"], ${root()} input[name="dooms-atlas-wg-size"], ${root()} input[name="dooms-atlas-wg-mode"], ${root()} .dooms-atlas-wg-regions, ${root()} .dooms-atlas-wg-seed`, function () { readWorldGen(); });
    // A name changed in the list of names to check (kept without drawing the list again, so the caret stays).
    $(document).on('change', `${root()} .dooms-atlas-name-row [data-field="name"]`, function () {
        if (!setup || !setup.naming) return;
        const nid = String($(this).closest('.dooms-atlas-name-row').attr('data-id') || '');
        const value = String($(this).val() || '').trim();
        if (value) setup = { ...setup, names: setup.names.map(n => (n.id === nid ? { ...n, name: value } : n)) };
    });
    // The tick that a world's memory may be replaced lights Play as scenes; what was typed in the record is kept.
    // Only the chat's last stretch asked for: there are no requests of a whole read for the ledger to be filled from (D208).
    $(document).on('change', `${root()} .dooms-atlas-scenes-reach`, function () {
        const recent = String($(`${root()} .dooms-atlas-scenes-reach:checked`).val() || '') === 'recent';
        $(`${root()} .dooms-atlas-scenes-with-ledger`).prop('disabled', recent).closest('.dooms-atlas-check').toggleClass('is-off', recent);
    });
    $(document).on('change', `${root()} .dooms-atlas-scenes-replace`, function () {
        if (!setup || !setup.scenes) return;
        keepReview();
        setup = { ...setup, error: '' };
        renderSetup();
    });
    $(document).on('change', `${root()} .dooms-atlas-ground-select`, function () { commit(withGround(theBook(), String($(this).val() || ''), layer)); });
    // The wheel over a select that has the focus steps its value in some browsers: the sidebar scrolled past one would change the map's scale unasked.
    document.addEventListener('wheel', (ev) => { const t = ev.target; if (t && t.matches && t.matches(`${root()} .dooms-atlas-scale-pick select`) && document.activeElement === t) t.blur(); }, { capture: true, passive: true });
    $(document).on('change', `${root()} .dooms-atlas-scale-select:not(.dooms-atlas-fill-count)`, function () { commit(withScale(theBook(), String($(this).val() || ''), layer)); });
    $(document).on('input', `${root()} .dooms-atlas-query`, function () { query = String($(this).val() || ''); searched(); });
    $(document).on('keydown', `${root()} .dooms-atlas-query`, function (ev) {
        if (ev.key !== 'Enter') return;
        const first = document.querySelector(`${root()} .dooms-atlas-results [data-act="goto"]`);    // Enter goes to the first match
        if (first) showMarker(first.getAttribute('data-id') || '');
    });
    $(document).on('change', `${root()} .dooms-map-feed`, function () { const n = Number($(this).val()); feedLimit = FEED_LIMITS.includes(n) ? n : FEED_LIMITS[0]; keep(FEED_KEY, String(feedLimit)); render(); });
    $(document).on('click', `${root()} .dooms-world-card[data-name], ${root()} .dooms-world-token-btn[data-name]`, function () {
        openFace(this, String($(this).attr('data-name') || ''));
    });
    // Every line of News and of Rumours is a way into a scene while one can be started (D193).
    $(document).on('click', `${root()} .dooms-atlas-ways[data-way="news"] .dooms-map-changes li, ${root()} .dooms-atlas-ways[data-way="rumour"] .dooms-world-effects li`, function () {
        const way = this.closest('.dooms-atlas-ways');
        const kind = way && way.getAttribute('data-way') === 'rumour' ? 'rumour' : 'news';
        const i = this.getAttribute('data-i');
        startFromLine(kind, this.textContent, i === null ? -1 : Number(i));
    });
    $(document).on('change', `${root()} .dooms-atlas-scene-where`, function () { sceneWhereChanged(); });
    // What happens next (D218): what was read of the words as they are typed; the folded details' line as they change.
    $(document).on('input', `${root()} .dooms-atlas-scene-note`, function () { sceneNoteTyped(this); });
    // How many openings to write (D221): the button and the line under it say the number, and it is the one offered next time.
    $(document).on('change', `${root()} .dooms-atlas-scene-openers`, function () {
        if (!setup || !setup.start || setup.step !== 'form') return;
        const n = setOpenersWanted(openersCount($(this).val()));
        setup = { ...setup, count: n };
        $(`${root()} .is-start-form [data-act="scene-write"]`).attr('title', `${openersLabel(n)}, then you pick the one the chapter opens with`);
        $(`${root()} .dooms-atlas-scene-howmany`).text(openersNote(n));
        syncOpenersWarn();
    });
    // How long each opening is (D224): kept as it is chosen, for the next Start.
    $(document).on('change', `${root()} .dooms-atlas-scene-length`, function () {
        if (!setup || !setup.start || setup.step !== 'form') return;
        setup = { ...setup, length: setOpenerLengthWanted(openerLength($(this).val())) };
        syncOpenersWarn();
    });
    // Beside Ask again: whether what is chosen there will fit (D225).
    $(document).on('change', `${root()} .dooms-atlas-again-count, ${root()} .dooms-atlas-again-length`, function () {
        if (!setup || !setup.start || setup.step !== 'pick') return;
        syncOpenersWarn();
    });
    $(document).on('change input', `${root()} .dooms-atlas-scene-fields input, ${root()} .dooms-atlas-scene-fields select`, function () { if (!$(this).hasClass('dooms-atlas-scene-where')) sceneDetailsChanged(); });
    // How it ended (D219) and what happens next, on the End sheet: kept as they are typed, the sheet not drawn again.
    $(document).on('input', `${root()} .dooms-atlas-end-wrap`, function () { if (!setup || !setup.end) return; setup = { ...setup, wrap: String($(this).val() || '') }; syncWrapRow(); });
    $(document).on('input', `${root()} .dooms-atlas-end-next`, function () { if (setup && setup.end) setup = { ...setup, next: String($(this).val() || '') }; });
    // The opening marked to be shown first (D207): kept, and shown on the cards in place (what was typed below stays).
    $(document).on('change', `${root()} .dooms-atlas-opener-pick`, function () {
        const i = Number($(this).val()) || 0;
        if (setup && setup.start) setup = { ...setup, chosen: i };
        let nth = 1;    // the others follow the marked one in their order: swipes 2 and 3, as they will be in the chat
        $(`${root()} .dooms-atlas-opener`).each(function () {
            const mine = Number(this.getAttribute('data-choice')) || 0;
            this.classList.toggle('is-chosen', mine === i);
            const tag = this.querySelector('.dooms-atlas-opener-tag');
            if (tag) tag.textContent = mine === i ? 'shown first' : `swipe ${++nth}`;
        });
    });
    // A press anywhere on an opening marks it, not only on its title (its Listen button is its own).
    $(document).on('click', `${root()} .dooms-atlas-opener`, function (ev) {
        if ($(ev.target).closest('button, label, input, a').length) return;
        const radio = this.querySelector('.dooms-atlas-opener-pick');
        if (radio && !radio.checked) { radio.checked = true; $(radio).trigger('change'); }
    });
    // Voices says when a reading starts or ends: the Listen buttons follow.
    document.addEventListener('dooms:voices-state', () => { if (isOpen && setup && setup.start && setup.step === 'pick') syncListening(); });
    $(document).on('change', `${root()} .dooms-atlas-campaign-select`, function () { switchTo(String($(this).val() || '')); });
    // Another story of the world (D216): shown from its memory, or as its scene stands when that is the chat in front.
    // Whether the world's stories share their events (D235).
    $(document).on('change', `${root()} .dooms-atlas-news-toggle`, function () { if (view.world && !midWrite()) { try { setNewsShared(view.world, this.checked === true); } catch (e) { /* as it was */ } } render(); });
    $(document).on('change', `${root()} .dooms-atlas-story-select`, async function () { if (midWrite()) return; storyChoice = String($(this).val() || ''); showFront = false; clearOverMap(); layer = ''; render(); if (followWait) await followWait; });
    $(document).on('keydown', `${root()} .dooms-atlas-gate-name`, function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); newCampaign(String($(this).val() || '')); } });
    $(document).on('input', `${root()} .dooms-atlas-gate-name`, function () { if (campaignError) { campaignError = ''; $(`${root()} .dooms-atlas-gate-error`).remove(); } });
    // The Lore Library switched campaign (its own switch, or the Atlas's): the world shown follows (D213).
    window.addEventListener('dooms:campaign-changed', () => { if (isOpen && !campaignBusy) render(); });
    $(document).on('keydown', (ev) => {
        if (!isOpen || isFacePopoverOpen() || !takesEscape('atlas', ev)) return;
        if (setup) { if (setup.step === 'busy' || setup.step === 'opening' || endRunning()) return; if (setup.start) cancelStart(); setup = null; renderSetup(); render(); return; }    // the set-up's panel closes first (not while it reads)
        if (roading) { setRoading(false); render(); return; }    // drawing roads ends first
        if (armed) { arm(null); render(); return; }    // what waited for a tap is let go first
        if (board && (board.opened() || board.popupOpen())) { board.closeCard(); return; }    // a card on top (a marker's, a road's) closes first
        closeAtlas();
    });
    window.addEventListener(WORLD_CHANGED_EVENT, () => { if (isOpen) render(); });
    window.addEventListener(HOOKS_CHANGED_EVENT, () => { if (isOpen && tab === 'hooks') render(); });
    window.addEventListener(QUESTS_DONE_CHANGED_EVENT, () => { if (isOpen && tab === 'hooks') render(); });
    // A scene ended, started or set aside while the Atlas is open changes what it shows; its own map edits (source 'map') are drawn already.
    window.addEventListener(HUB_CHANGED_EVENT, (ev) => {
        if (!isOpen) return;
        const src = ev && ev.detail ? ev.detail.source : '';
        if (src !== 'map') render();
    });
    window.addEventListener('resize', () => { if (!isOpen) return; fitToScreen(); if (board) board.size(); });
}

/**
 * Opens the Atlas (building it the first time) and keeps it current while
 * open. `place` opens it on that place's card; `name` on the place that
 * character stands at. The world shown is the active campaign's (D213);
 * `worldId` asks for another by name (the World Builder, Settings), and
 * `front` for the chat in front whatever the campaign (an End).
 */
export async function openAtlas({ place = '', name = '', worldId = '', tab: openTab = '', start = false, front = false, ask = true } = {}) {
    // A chat that is part of no world yet is asked to be added first (D239); once added, the Atlas opens on its world.
    if (!worldId && !start && ask) {
        let join = false;
        try { join = chatNeedsJoin(); } catch (e) { join = false; }
        // "Not now" on a chat that carries a world already (its campaign sits in none yet, D244) opens the Atlas as it was: nothing it offers is lost.
        let has = false;
        try { has = join && !!getWorldState() && !!frontWorld(); } catch (e) { has = false; }
        if (join) { const m = await import('./atlasJoin.js'); await m.openJoin({ then: () => { openAtlas({ place, name, tab: openTab, front }); }, notNow: has ? () => { openAtlas({ place, name, tab: openTab, front, ask: false }); } : null }); return; }
    }
    try { await ensureCss('atlas'); } catch (e) { /* the sheet failed to load: the window still opens */ }
    // What the Atlas reads is the chat in front's: where the extension is still holding another chat's, it is loaded first (D215).
    let stale = false;
    try { stale = (await ensureChatState()).reloaded; } catch (e) { stale = false; }
    build();
    isOpen = true;
    pushWindow('atlas');
    result = stale ? 'The extension was still holding the chat you had open before. It has been loaded again for this chat.' : '';
    justMoved = false;
    storyChoice = '';
    picked = '';
    pickedPack = null;
    pinned = '';
    showFront = null;
    storyChoice = '';
    changing = false;
    campaignBusy = false;
    campaignError = '';
    opening = '';
    followWait = null;
    tab = openTab && ATLAS_TABS.some(t => t.id === openTab) ? openTab : 'home';    // the dashboard (D240), unless a tab was asked for this once
    dashPanel = '';
    try { recordCurrentScene(); } catch (e) { /* the map stays as it is */ }    // the place the chat stands in, if no reply recorded it
    // A world asked for by name is shown whatever the campaign, with a word when it is not the campaign's (D213); so is the
    // chat in front when it is a scene and the Atlas was opened to end it.
    try {
        if (isHubOn()) {
            const decide = campaignsDecide();
            const c = decide ? campaignNow() : null;
            const mine = c ? worldOfCampaign(c.id) : '';
            const all = worldsWithCampaigns();
            // A world asked for by name, or one of its stories by its id (D216).
            const askedPack = worldId ? packOf(worldId) : '';
            if (worldId && worldId !== askedPack) storyChoice = worldId;
            if (askedPack && askedPack !== mine && all.some(w => w.id === askedPack)) pinned = askedPack;
            else if (front && !worldId) { const cur = currentScene(); showFront = cur && cur.worldId !== mine ? true : null; }
            // With the Lore Library off no campaign says which world: with no chat in front (SillyTavern's home screen, D203)
            // the Atlas opens on the world whose scene is being played, or on the only world there is.
            else if (!decide && !worldId && !getWorldState()) { const away = sceneAway(); pinned = away ? away.worldId : all.length === 1 ? all[0].id : ''; }
        }
    } catch (e) { pinned = ''; showFront = null; }
    $(root()).addClass('is-open').css('display', 'flex');    // shown before the render, so the map's frame has its size when Leaflet fits it
    fitToScreen();
    render();
    if (followWait) await followWait;    // the campaign's world, loaded
    if (!isOpen) return;
    // What the Atlas asks for is in the sidebar: on a phone it is brought into sight.
    if (view.gate && folded && isPhone()) setFolded(false);
    // The records against the card's chats (D128): a chat deleted outside is marked gone, one the list lost is brought back.
    { const w = hubWorld(); if (w && !picked) refreshScenes(w).catch(() => {}); }
    // Opened to start a scene (Settings → Start a scene): the sheet at once, or the reason there can be none.
    if (start && isOpen && !view.gate) { if (startPlan.ok) openSceneStart({}); else { result = whyNoStart(); render(); } }
    if (place || name) {
        const wait = (n) => { if (!isOpen) return; if (board) { if (name) showPlaceOf(name); else showMarker(place); } else if (n > 0) setTimeout(() => wait(n - 1), 60); };
        wait(40);
    }
}

/** The Atlas opened on the End sheet of the scene in front (the strip above the chat, the D menu's End scene). */
export async function openAtlasEnd() {
    await openAtlas({ front: true });    // the scene in front is the one ended, whatever the campaign's world (D213)
    await openEndScene();
}

export function closeAtlas() {
    isOpen = false;
    popWindow('atlas');
    closeFacePopover();
    unmount();    // the view is kept with its world: the Atlas opened again shows the map where it was left
    armed = null;
    roading = null;
    cardMode = 'view';
    if (setup && setup.step === 'busy') { stopSetup(); if (setup.scenes) stopAdopt(); }    // a read in hand stops after its request; what it read is kept to carry on from
    stopListening();
    setup = null;
    undoBook = null;
    picked = '';         // the Atlas opens on the campaign's world again
    pickedPack = null;
    pinned = '';
    showFront = null;
    storyChoice = '';
    changing = false;
    campaignBusy = false;
    campaignError = '';
    opening = '';
    followWait = null;
    justMoved = false;
    storyChoice = '';
    deleting = '';
    pickToken++;
    $(`${root()} .dooms-atlas-setup`).prop('hidden', true).empty();
    $(root()).removeClass('is-open is-armed is-roading has-sheet').css('display', 'none');
    $(`${root()} .dooms-atlas-tool[data-act="roads"]`).removeClass('is-on');
}

export function isAtlasOpen() {
    return isOpen;
}
