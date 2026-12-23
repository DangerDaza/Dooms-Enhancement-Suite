/**
 * Campaign Manager
 * Handles CRUD operations for lorebook campaigns (folders/groups) and the
 * ACTIVE campaign — the one whose books are switched on and whose character
 * versions are live in the Character Workshop.
 *
 * Campaigns are extension-only metadata stored in extensionSettings.lorebook.
 * SillyTavern still has no concept of them: activating one is expressed
 * entirely through ST's own World Info selection (lorebookAPI) plus DES's
 * flat character stores (campaignProfiles.js). Selecting a campaign:
 *   1. swaps every character the campaign overrides to that campaign's
 *      version (the base entries are parked in campaignBaseShadow),
 *   2. activates the books filed under it,
 *   3. deactivates the books the PREVIOUS switch turned on — tracked in the
 *      lorebook.campaignActivated ledger so a user's manual picks are never
 *      touched — except books flagged in lorebook.globalBooks.
 * With no active campaign everything behaves exactly as it did before
 * campaigns became a mode.
 */
import { extensionSettings, clearSessionAvatarPrompts } from '../../core/state.js';
import { saveSettings } from '../../core/persistence.js';
import { getAllWorldNames, isWorldActive, applyWorldActivation } from './lorebookAPI.js';
import {
    switchCampaignProfiles,
    deleteCampaignProfiles,
    countCampaignVersions,
    userNamesWithVersionIn,
    userVersionsWithoutOwnPortrait,
    portraitRefKey,
    renameBookEverywhere,
    forgetBook,
    getActiveCampaignId as profilesActiveId,
} from './campaignProfiles.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Books of the active campaign that are to stay off for now (D227): the
 * continuity books of a world's other stories, which the Hub names
 * (src/systems/features/hub.js). A function so the Hub can answer for the
 * chat in front at the moment of asking; null holds nothing back.
 */
let holdBack = null;

/** @param {(() => string[])|null} fn */
export function setCampaignHoldBack(fn) {
    holdBack = typeof fn === 'function' ? fn : null;
}

function heldBack() {
    try { const list = holdBack ? holdBack() : []; return new Set(Array.isArray(list) ? list : []); } catch (e) { return new Set(); }
}

/**
 * Generates a simple UUID for campaign IDs
 * @returns {string}
 */
function generateId() {
    return 'campaign_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
}

/**
 * Ensures lorebook settings are initialized
 */
function ensureLorebook() {
    if (!extensionSettings.lorebook) {
        extensionSettings.lorebook = {
            enabled: true,
            campaigns: {},
            campaignOrder: [],
            collapsedCampaigns: [],
            expandedBooks: [],
            lastActiveTab: 'all',
            lastFilter: 'all',
            lastSearch: '',
            activeCampaignId: null,
            globalBooks: [],
            campaignActivated: [],
        };
    }
    const lb = extensionSettings.lorebook;
    if (!lb.campaigns) lb.campaigns = {};
    if (!lb.campaignOrder) lb.campaignOrder = [];
    if (lb.activeCampaignId === undefined) lb.activeCampaignId = null;
    if (!Array.isArray(lb.globalBooks)) lb.globalBooks = [];
    if (!Array.isArray(lb.campaignActivated)) lb.campaignActivated = [];
}

// ─── Campaign CRUD ──────────────────────────────────────────────────────────

/**
 * Creates a new campaign
 * @param {string} name - Campaign display name
 * @param {string} [icon='fa-folder'] - Campaign icon (Font Awesome class without fa-solid prefix)
 * @param {string} [color=''] - Optional accent color hex
 * @returns {string} The new campaign ID
 */
export function createCampaign(name, icon = 'fa-folder', color = '') {
    ensureLorebook();
    const id = generateId();
    extensionSettings.lorebook.campaigns[id] = {
        id,
        name,
        icon,
        color,
        books: []
    };
    extensionSettings.lorebook.campaignOrder.push(id);
    saveSettings();
    return id;
}

/**
 * What deleting a campaign takes with it besides the folder: its character
 * versions, NPCs' and the player's own cards'. For the confirmation.
 * @returns {{characters: number, own: number}}
 */
export function getCampaignVersionCounts(id) {
    return countCampaignVersions(id);
}

/**
 * Deletes a campaign. Books inside become unfiled. If it was the active
 * campaign it is deactivated first (its books turned off, characters back
 * on their Base versions); its saved character versions (NPCs' and the
 * player's own cards') are dropped and any portrait files only they
 * referenced are removed from disk. An open Workshop is told, and a
 * player's card whose version here was all that kept its persona's avatar
 * file from following gets the file brought in step.
 * @param {string} id - Campaign ID to delete
 * @returns {Promise<boolean>} True if deleted
 */
export async function deleteCampaign(id) {
    ensureLorebook();
    if (!extensionSettings.lorebook.campaigns[id]) return false;

    // The player's cards with a version here, and the portrait each shows
    // now. Their linked personas' avatar files are brought in step once, at
    // the end, judged against the versions that are left: the deactivation
    // below would still see this campaign's.
    const livePortrait = (name) => portraitRefKey(extensionSettings.userCharacters?.[name]?.avatar);
    const playerCards = userNamesWithVersionIn(id).map(name => [name, livePortrait(name)]);
    // Those whose version here has no portrait of its own. Such a version
    // keeps the file from being written at all (it shows whatever the file
    // holds); with it gone the file can follow the card again.
    const released = new Set(playerCards.map(([name]) => name).filter(name => {
        try { return userVersionsWithoutOwnPortrait(name).includes(id); } catch (e) { return false; }
    }));

    if (getActiveCampaignId() === id) {
        await setActiveCampaign(null, { silent: true, mirrorPersonas: false });
    }
    const orphanCandidates = deleteCampaignProfiles(id);

    delete extensionSettings.lorebook.campaigns[id];

    // Remove from order array
    const orderIdx = extensionSettings.lorebook.campaignOrder.indexOf(id);
    if (orderIdx !== -1) {
        extensionSettings.lorebook.campaignOrder.splice(orderIdx, 1);
    }

    // Remove from collapsed list
    const collIdx = (extensionSettings.lorebook.collapsedCampaigns || []).indexOf(id);
    if (collIdx !== -1) {
        extensionSettings.lorebook.collapsedCampaigns.splice(collIdx, 1);
    }

    saveSettings();
    try {
        // The Lore Library can sit on top of an open Workshop: the
        // campaign's tile goes, and its version if that is on the stage.
        const workshop = await import('../ui/characterWorkshop.js');
        if (typeof workshop.onCampaignDeleted === 'function') workshop.onCampaignDeleted(id);
    } catch (e) { /* the Workshop may not be loadable here */ }
    mirrorPersonasInBackground(playerCards
        .filter(([name, before]) => released.has(name) || livePortrait(name) !== before)
        .map(([name]) => name));
    if (orphanCandidates.length) {
        try {
            const { deletePortraitsIfUnreferenced } = await import('../../utils/avatars.js');
            await deletePortraitsIfUnreferenced(orphanCandidates);
        } catch (e) { /* disk cleanup is best-effort */ }
    }
    return true;
}

/**
 * Puts the portrait now on these player's cards into their linked
 * SillyTavern personas' avatar files (the Workshop decides which may be
 * written, and does the same on Save). A mirror only, and not waited for:
 * the caller's work is done whether or not it lands, and an upload on a
 * slow link must not hold the Lore Library. Writes to one file are queued in
 * the order they are asked for, so an earlier upload never lands on top of
 * a later one.
 * @param {string[]} names
 */
function mirrorPersonasInBackground(names) {
    if (!Array.isArray(names) || !names.length || extensionSettings.enabled === false) return;
    import('../ui/characterWorkshop.js')
        .then(workshop => (typeof workshop.mirrorLivePersonaAvatars === 'function' ? workshop.mirrorLivePersonaAvatars(names) : null))
        .catch(() => { /* the Workshop may not be loadable here; nothing to undo */ });
}

/**
 * Renames a campaign
 * @param {string} id - Campaign ID
 * @param {string} newName - New display name
 */
export function renameCampaign(id, newName) {
    ensureLorebook();
    const campaign = extensionSettings.lorebook.campaigns[id];
    if (campaign) {
        campaign.name = newName;
        saveSettings();
    }
}

/**
 * Updates a campaign's icon
 * @param {string} id - Campaign ID
 * @param {string} icon - New icon/emoji
 */
export function updateCampaignIcon(id, icon) {
    ensureLorebook();
    const campaign = extensionSettings.lorebook.campaigns[id];
    if (campaign) {
        campaign.icon = icon;
        saveSettings();
    }
}

/**
 * Updates a campaign's color
 * @param {string} id - Campaign ID
 * @param {string} color - New color hex string
 */
export function updateCampaignColor(id, color) {
    ensureLorebook();
    const campaign = extensionSettings.lorebook.campaigns[id];
    if (campaign) {
        campaign.color = color;
        saveSettings();
    }
}

// ─── Active campaign ────────────────────────────────────────────────────────

/**
 * @returns {string|null} The active campaign's ID, or null
 */
export function getActiveCampaignId() {
    return profilesActiveId();
}

/**
 * @returns {{id: string, campaign: Object}|null} The active campaign, or null
 */
export function getActiveCampaign() {
    ensureLorebook();
    const id = getActiveCampaignId();
    const campaign = id ? extensionSettings.lorebook.campaigns[id] : null;
    return campaign ? { id, campaign } : null;
}

// Switches are serialized: a second click while the first is still awaiting
// ST's World Info update would interleave two reconciles and corrupt the
// ledger. Every setActiveCampaign call queues behind the previous one.
let switchChain = Promise.resolve();
let switchesPending = 0;

/** True while a campaign switch is in flight (UI can disable its controls). */
export function isSwitching() {
    return switchesPending > 0;
}

/**
 * Makes a campaign active (or none, with null). Swaps character versions
 * (NPCs' and the player's cards'), turns the campaign's books on, turns the
 * previous campaign's books off (ledger-tracked, globals exempt), saves,
 * repaints every surface that shows character identity, and starts putting
 * a player's changed portrait into its linked SillyTavern persona's avatar
 * file (in the background: the switch does not wait for the upload).
 * @param {string|null} campaignId
 * @param {{silent?: boolean, mirrorPersonas?: boolean}} [options] - silent: no
 *   toast; mirrorPersonas false: leave the persona avatar files to the caller
 *   (deleteCampaign does them once the campaign's versions are gone)
 * @returns {Promise<boolean>} True if the active campaign changed
 */
export function setActiveCampaign(campaignId, options = {}) {
    switchesPending++;
    const run = switchChain
        .then(() => doSetActiveCampaign(campaignId, options))
        .finally(() => { switchesPending--; });
    // Keep the chain alive even when one switch throws.
    switchChain = run.catch(() => {});
    return run;
}

/**
 * Runs a book-activation task after any in-flight switch instead of
 * interleaving with it (every such task awaits ST's World Info update and
 * writes a ledger). Auto-link (autoLink.js) and the Lore Library's
 * post-edit reconcile both go through here.
 * @param {() => Promise<any>} task
 */
export function queueBookTask(task) {
    const run = switchChain.then(() => task());
    switchChain = run.catch(() => {});
    return run;
}

/** Runs reconcileActiveCampaignBooks after any in-flight switch. */
export function queueReconcile() {
    return queueBookTask(() => reconcileActiveCampaignBooks());
}

async function doSetActiveCampaign(campaignId, { silent = false, mirrorPersonas = true } = {}) {
    ensureLorebook();
    const lb = extensionSettings.lorebook;
    const next = campaignId && lb.campaigns[campaignId] ? campaignId : null;
    const prev = getActiveCampaignId();
    if (prev === next) return false;

    // The player's cards either campaign has a version of, with the portrait
    // each shows now — to tell afterwards whose picture the switch changed.
    const livePortrait = (name) => portraitRefKey(extensionSettings.userCharacters?.[name]?.avatar);
    const playerPortraitsBefore = userNamesWithVersionIn(prev, next).map(name => [name, livePortrait(name)]);

    // 1 + 2. Character versions: bank the outgoing campaign, restore the base
    //        entries it hid, park the ones the incoming campaign overrides and
    //        apply its versions. Synchronous and pure.
    switchCampaignProfiles(prev, next);
    lb.activeCampaignId = next;
    // Persist the swapped stores before ST's own World Info change handler
    // (fired by the book step) schedules its save — on a fresh session that
    // save could otherwise serialize the pre-load blob. Idempotent.
    saveSettings();

    // 3. Books.
    const { turnedOn, turnedOff } = await reconcileActiveCampaignBooks();

    saveSettings();
    await repaintAfterCampaignSwitch();
    // The campaign decides the world the Atlas shows and the scene the D menu leads back to (D213): whoever shows those hears of it.
    try { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('dooms:campaign-changed', { detail: { from: prev, to: next } })); } catch (e) { /* no window */ }

    // 4. A player's card that now shows another portrait: its linked
    //    SillyTavern persona's avatar file follows, so the picture on the
    //    player's messages is the live version's (the Workshop does this on
    //    Save). A mirror only: the switch is done whether or not it lands.
    if (mirrorPersonas) {
        mirrorPersonasInBackground(playerPortraitsBefore.filter(([name, before]) => livePortrait(name) !== before).map(([name]) => name));
    }

    if (!silent) {
        try {
            const name = next ? lb.campaigns[next].name : null;
            const detail = `${turnedOn} book${turnedOn === 1 ? '' : 's'} on, ${turnedOff} off`;
            if (window.toastr) {
                window.toastr.info(
                    name ? `${name} is now the active campaign — ${detail}.` : `No active campaign — ${detail}.`,
                    'Lore Library',
                    { timeOut: 3500 },
                );
            }
        } catch (e) {}
    }
    return true;
}

/**
 * Brings ST's active World Info selection in line with the active campaign:
 * every book filed under it is on, every book the previous switch left on
 * that is no longer wanted is off (unless flagged global), and the ledger
 * records what this call left on. The ledger is "the campaign's books", so a
 * campaign really is a mode: switching away turns its non-global books off
 * even if the user had switched one of them on by hand beforehand — while
 * books outside the campaign (manual picks, imports) are never touched.
 * Safe to call whenever a campaign's book list changes; with nothing active
 * it only releases the ledger. A book the Hub holds back (another story's
 * continuity, D227) is not wanted, so the ledger turns it off.
 * @returns {Promise<{turnedOn: number, turnedOff: number}>}
 */
export async function reconcileActiveCampaignBooks() {
    ensureLorebook();
    const lb = extensionSettings.lorebook;
    const active = getActiveCampaignId();
    const existing = new Set(getAllWorldNames());
    const globals = new Set(lb.globalBooks);
    const held = active ? heldBack() : new Set();
    const wanted = active
        ? (lb.campaigns[active]?.books || []).filter(b => existing.has(b) && !held.has(b))
        : [];
    const wantedSet = new Set(wanted);
    // A book auto-link switched on for a character still in the chat's cast
    // (autoLink.js, lorebook.autoLinked) belongs to that feature, not to us.
    const autoLinked = new Set(Array.isArray(lb.autoLinked) ? lb.autoLinked : []);
    const deactivate = lb.campaignActivated.filter(name =>
        !wantedSet.has(name) && !globals.has(name) && !autoLinked.has(name) && isWorldActive(name));
    const activate = wanted.filter(name => !isWorldActive(name));
    let turnedOn = 0;
    let turnedOff = 0;
    try {
        const result = await applyWorldActivation({ activate, deactivate });
        turnedOn = result.activated.length;
        turnedOff = result.deactivated.length;
    } catch (e) {
        console.warn('[Dooms Tracker] Campaign: World Info update failed', e);
    }
    lb.campaignActivated = [...wanted];
    return { turnedOn, turnedOff };
}

/**
 * Repaints every surface that renders character identity after the flat
 * stores were swapped. Dynamic imports: the render stack sits above this
 * module in the import graph. Mirrors characterAliases.repaintAliasSurfaces.
 */
export async function repaintAfterCampaignSwitch() {
    // LLM-written portrait prompts were derived from the previous campaign's
    // descriptions; a regeneration must not reuse them for the new versions.
    try { clearSessionAvatarPrompts(); } catch (e) {}
    // The data switch always happens; the DOM work is pointless (and can
    // resurrect panels) while the extension is disabled.
    if (extensionSettings.enabled === false) return;
    try {
        const { clearPortraitCache, updatePortraitBar } = await import('../ui/portraitBar.js');
        clearPortraitCache();
        updatePortraitBar();
    } catch (e) { /* portrait bar may not be initialised */ }
    try {
        const { updateChatThoughts } = await import('../rendering/thoughts.js');
        setTimeout(() => { try { updateChatThoughts(); } catch (e) {} }, 250);
    } catch (e) {}
    try {
        const mode = extensionSettings.chatBubbleMode;
        if (typeof document !== 'undefined' && mode && mode !== 'off') {
            const { revertAllChatBubbles, applyAllChatBubbles } = await import('../rendering/chatBubbles.js');
            revertAllChatBubbles();
            applyAllChatBubbles();
        }
    } catch (e) { /* bubbles are best-effort */ }
    try {
        const roster = await import('../ui/characterRoster.js');
        if (typeof roster.refreshRosterIfOpen === 'function') roster.refreshRosterIfOpen();
    } catch (e) {}
    try {
        // The Character Sheet reads the hero art and its position only when
        // it opens; an open sheet would keep showing the previous version and
        // a drag would write into the new one. Close it.
        if (typeof document !== 'undefined') {
            const sheet = document.getElementById('rpg-character-sheet-popup');
            if (sheet && sheet.style.display !== 'none' && sheet.style.display !== '') sheet.style.display = 'none';
        }
    } catch (e) {}
    try {
        const workshop = await import('../ui/characterWorkshop.js');
        if (typeof workshop.refreshWorkshopIfOpen === 'function') workshop.refreshWorkshopIfOpen();
    } catch (e) {}
}

// ─── Global books ───────────────────────────────────────────────────────────

/**
 * Whether a book is exempt from campaign switching (never turned off by a switch).
 * @param {string} worldName
 * @returns {boolean}
 */
export function isGlobalBook(worldName) {
    return (extensionSettings.lorebook?.globalBooks || []).includes(worldName);
}

/**
 * Flips a book's global flag.
 * @param {string} worldName
 * @returns {boolean} The new state
 */
export function toggleGlobalBook(worldName) {
    ensureLorebook();
    const list = extensionSettings.lorebook.globalBooks;
    const idx = list.indexOf(worldName);
    if (idx === -1) list.push(worldName);
    else list.splice(idx, 1);
    saveSettings();
    return idx === -1;
}

/**
 * Keeps campaign folders, the global list and the ledger pointing at a book
 * that was renamed. Call alongside lorebookAPI.renameWorld.
 */
export function onWorldRenamed(oldName, newName) {
    ensureLorebook();
    renameBookEverywhere(oldName, newName);
    saveSettings();
    // A world whose continuity book this is follows the name (long-shot-plan D189).
    import('../features/hub.js').then(m => m.onHubBookRenamed(oldName, newName)).catch(() => {});
}

/**
 * Drops every reference to a deleted book. Call alongside lorebookAPI.deleteWorld.
 */
export function onWorldDeleted(worldName) {
    ensureLorebook();
    forgetBook(worldName);
    saveSettings();
    // A world whose continuity book this was forgets it; its continuity stays (long-shot-plan D189).
    import('../features/hub.js').then(m => m.onHubBookDeleted(worldName)).catch(() => {});
}

/**
 * Files a copy of a book where the original is: the same campaign folder,
 * or Unfiled when the original is. The copy is never made global, whatever
 * the original is. Call alongside lorebookAPI.duplicateWorld; when the
 * folder is the active campaign's, follow up with a reconcile so the copy
 * is on like the campaign's other books.
 * @returns {string|null} The campaign id the copy was filed under, or null
 */
export function onWorldDuplicated(originalName, copyName) {
    ensureLorebook();
    const home = getCampaignForBook(originalName);
    if (!home) return null;
    addBookToCampaign(home.id, copyName);
    return home.id;
}

// ─── Book Assignment ────────────────────────────────────────────────────────

/**
 * Adds a WI file to a campaign. If it's already in another campaign, removes it first.
 * When the target (or source) campaign is the active one, the caller should
 * follow up with reconcileActiveCampaignBooks() so the book's activation
 * matches its new home.
 * @param {string} campaignId - Target campaign ID
 * @param {string} worldName - WI filename to assign
 */
export function addBookToCampaign(campaignId, worldName) {
    ensureLorebook();
    // A caller that resolved no book (an empty jQuery lookup yields
    // undefined) must not file "undefined" in a folder.
    if (typeof worldName !== 'string' || !worldName) return;

    // Remove from any existing campaign first
    for (const campaign of Object.values(extensionSettings.lorebook.campaigns)) {
        const idx = campaign.books.indexOf(worldName);
        if (idx !== -1) {
            campaign.books.splice(idx, 1);
        }
    }

    // Add to target campaign
    const target = extensionSettings.lorebook.campaigns[campaignId];
    if (target) {
        if (!target.books.includes(worldName)) {
            target.books.push(worldName);
        }
        saveSettings();
    }
}

/**
 * Removes a WI file from a campaign (book becomes unfiled)
 * @param {string} campaignId - Campaign ID
 * @param {string} worldName - WI filename to remove
 */
export function removeBookFromCampaign(campaignId, worldName) {
    ensureLorebook();
    if (typeof worldName !== 'string' || !worldName) return;
    const campaign = extensionSettings.lorebook.campaigns[campaignId];
    if (campaign) {
        const idx = campaign.books.indexOf(worldName);
        if (idx !== -1) {
            campaign.books.splice(idx, 1);
            saveSettings();
        }
    }
}

/**
 * Moves a book between campaigns
 * @param {string} fromId - Source campaign ID (or null for unfiled)
 * @param {string} toId - Target campaign ID
 * @param {string} worldName - WI filename
 */
export function moveBookBetweenCampaigns(fromId, toId, worldName) {
    ensureLorebook();
    if (fromId) {
        removeBookFromCampaign(fromId, worldName);
    }
    addBookToCampaign(toId, worldName);
}

// ─── Queries ────────────────────────────────────────────────────────────────

/**
 * Returns all lorebooks not assigned to any campaign
 * @returns {string[]} Array of unfiled WI filenames
 */
export function getUnfiledBooks() {
    ensureLorebook();
    const allNames = getAllWorldNames();
    const assignedSet = new Set();
    for (const campaign of Object.values(extensionSettings.lorebook.campaigns)) {
        for (const book of campaign.books) {
            assignedSet.add(book);
        }
    }
    return allNames.filter(name => !assignedSet.has(name));
}

/**
 * Finds which campaign contains a given book
 * @param {string} worldName - WI filename
 * @returns {{id: string, campaign: Object}|null} Campaign info or null if unfiled
 */
export function getCampaignForBook(worldName) {
    ensureLorebook();
    for (const [id, campaign] of Object.entries(extensionSettings.lorebook.campaigns)) {
        if (campaign.books.includes(worldName)) {
            return { id, campaign };
        }
    }
    return null;
}

/**
 * Returns campaigns in display order
 * @returns {Array<{id: string, campaign: Object}>}
 */
export function getCampaignsInOrder() {
    ensureLorebook();
    const campaigns = extensionSettings.lorebook.campaigns;
    const order = extensionSettings.lorebook.campaignOrder || [];

    // Start with ordered campaigns
    const result = [];
    for (const id of order) {
        if (campaigns[id]) {
            result.push({ id, campaign: campaigns[id] });
        }
    }

    // Add any campaigns not in the order array (shouldn't happen but be safe)
    for (const [id, campaign] of Object.entries(campaigns)) {
        if (!order.includes(id)) {
            result.push({ id, campaign });
        }
    }

    return result;
}


// ─── UI State ───────────────────────────────────────────────────────────────

/**
 * Checks if a campaign is collapsed in the UI
 * @param {string} id - Campaign ID
 * @returns {boolean}
 */
export function isCampaignCollapsed(id) {
    return (extensionSettings.lorebook?.collapsedCampaigns || []).includes(id);
}

/**
 * Toggles a campaign's collapsed state
 * @param {string} id - Campaign ID
 */
export function toggleCampaignCollapsed(id) {
    ensureLorebook();
    if (!extensionSettings.lorebook.collapsedCampaigns) {
        extensionSettings.lorebook.collapsedCampaigns = [];
    }
    const idx = extensionSettings.lorebook.collapsedCampaigns.indexOf(id);
    if (idx !== -1) {
        extensionSettings.lorebook.collapsedCampaigns.splice(idx, 1);
    } else {
        extensionSettings.lorebook.collapsedCampaigns.push(id);
    }
    saveSettings();
}



/**
 * Sets the last active tab
 * @param {string} tab - Tab identifier
 */
export function setLastActiveTab(tab) {
    ensureLorebook();
    extensionSettings.lorebook.lastActiveTab = tab;
    saveSettings();
}

/**
 * Sets the last filter
 * @param {string} filter - Filter value ('all', 'active', 'inactive')
 */
export function setLastFilter(filter) {
    ensureLorebook();
    extensionSettings.lorebook.lastFilter = filter;
    saveSettings();
}

/**
 * Sets the last search query
 * @param {string} search - Search string
 */
export function setLastSearch(search) {
    ensureLorebook();
    extensionSettings.lorebook.lastSearch = search;
    // Don't save on every keystroke — caller can debounce
}
