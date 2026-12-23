/**
 * The Workshop is the boss of who the player is (src/utils/personaPick.js
 * says why). While a user character is picked in the Workshop:
 *
 *   1. SillyTavern's persona is switched to one of the same name: the one
 *      the character is linked to, else any of that name, else a new one
 *      made with the character's name and picture. The link is set to it.
 *   2. That is checked again when a chat opens, before every reply, and
 *      whenever the persona changes, so a persona locked to a chat or tied
 *      to a card can't slip back in. Picking another user character's
 *      persona in SillyTavern moves the Workshop's pick to them.
 *   3. The persona's own description is held back while a reply is put
 *      together and put back the moment it is sent. It is never changed:
 *      SillyTavern keeps it in persona_descriptions, which nothing here
 *      writes. The Workshop description goes in its place (PLAYER_SLOT).
 *   4. With no character picked, nothing here does anything.
 *
 * SillyTavern's persona functions are reached by a dynamic import, so an
 * older SillyTavern without one of them loses only this, not DES.
 */
import { eventSource, event_types, getRequestHeaders, saveSettingsDebounced, extension_prompt_types } from '../../../../../../../script.js';
import { power_user } from '../../../../../../power-user.js';
import { extensionSettings } from '../../core/state.js';
import { saveSettings } from '../../core/persistence.js';
import { desSetExtensionPrompt } from '../generation/inspector.js';
import { workshopInCharge, personaFor, userOfPersona, newPersonaId, playerNoteText } from '../../utils/personaPick.js';

export const PLAYER_SLOT = 'dooms_workshop_player';
const PERSONAS_MODULE = '../../../../../../personas.js';
const DEFAULT_AVATAR = 'img/user-default.png';

let personasMod = null;
async function personas() {
    if (personasMod) return personasMod;
    try { personasMod = await import(PERSONAS_MODULE); } catch (e) {
        console.warn('[Dooms Tracker] Persona sync: SillyTavern\'s personas module could not be loaded', e);
        personasMod = null;
    }
    return personasMod;
}

const currentAvatar = () => (personasMod && typeof personasMod.user_avatar === 'string' ? personasMod.user_avatar : '');

let switching = false;      // our own switch is under way: its PERSONA_CHANGED is ours
let syncing = null;         // the sync running now, so two never overlap
let warned = '';            // the last failure said, so it is said once
let held = null;            // { avatar, text } while the persona's text is held back

function toast(kind, text) {
    try { window.toastr?.[kind]?.(text, 'Character Workshop', { timeOut: 5000 }); } catch (e) { /* no toastr */ }
}

/** Upload a picture as a persona's avatar file under the given name. */
async function uploadAvatar(url, avatarId) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`picture not found (${res.status})`);
    const blob = await res.blob();
    const form = new FormData();
    form.append('avatar', new File([blob], 'avatar.png', { type: blob.type || 'image/png' }));
    form.append('overwrite_name', avatarId);
    const up = await fetch('/api/avatars/upload', {
        method: 'POST',
        headers: getRequestHeaders({ omitContentType: true }),
        cache: 'no-cache',
        body: form,
    });
    if (!up.ok) throw new Error(`upload refused (${up.status})`);
}

/** Make a persona with only the character's name and picture. Answers its id. */
async function makePersona(mod, name, entry) {
    const avatarId = newPersonaId(name);
    const picture = (entry && (entry.avatarFullRes || entry.avatar)) || '';
    try {
        await uploadAvatar(picture || DEFAULT_AVATAR, avatarId);
    } catch (e) {
        if (!picture) throw e;
        await uploadAvatar(DEFAULT_AVATAR, avatarId);
    }
    if (typeof mod.initPersona === 'function') {
        await mod.initPersona(avatarId, name, '', 'Made by the DES Workshop');
    } else {
        power_user.personas[avatarId] = name;
        power_user.persona_descriptions[avatarId] = { description: '', position: 0, title: 'Made by the DES Workshop' };
        saveSettingsDebounced();
    }
    try { await mod.getUserAvatars?.(false); } catch (e) { /* the list refreshes when it is next opened */ }
    return avatarId;
}

/** The player note in the prompt: the Workshop description, or nothing. */
function writePlayerNote(name) {
    const text = name ? playerNoteText(name, extensionSettings.userCharacters?.[name]) : '';
    try { desSetExtensionPrompt(PLAYER_SLOT, text, extension_prompt_types.IN_PROMPT, 0, false); } catch (e) { /* older SillyTavern */ }
}

async function runSync({ quiet = false } = {}) {
    const name = workshopInCharge(extensionSettings);
    writePlayerNote(name);
    if (!name) return;
    const mod = await personas();
    if (!mod || typeof mod.setUserAvatar !== 'function') return;
    const entry = extensionSettings.userCharacters[name];
    const map = power_user?.personas || {};
    let avatar = personaFor({ name, personas: map, linked: entry.linkedPersona || '', current: currentAvatar() });
    try {
        if (!avatar) {
            avatar = await makePersona(mod, name, entry);
            toast('info', `Made a SillyTavern persona for "${name}" so the narrator hears the Workshop's character.`);
        }
        if (entry.linkedPersona !== avatar) {
            entry.linkedPersona = avatar;
            saveSettings();
        }
        if (currentAvatar() !== avatar) {
            const was = currentAvatar();
            switching = true;
            try { await mod.setUserAvatar(avatar, { toastPersonaNameChange: false }); } finally { switching = false; }
            if (!quiet && was) {
                const wasName = map[was] || was;
                toast('info', `Kept "${name}" as your persona (the Workshop's active character) in place of "${wasName}".`);
            }
        }
        warned = '';
    } catch (e) {
        console.warn('[Dooms Tracker] Persona sync failed', e);
        const said = `Couldn't switch SillyTavern's persona to "${name}": ${e?.message || e}. The narrator still gets the Workshop description.`;
        if (warned !== said) { warned = said; toast('warning', said); }
    }
}

/** Bring SillyTavern's persona in line with the Workshop. Safe to call any time. */
export function syncPersona(opts = {}) {
    if (syncing) return syncing.then(() => runSync(opts));
    syncing = runSync(opts).finally(() => { syncing = null; });
    return syncing;
}

/** Hold the persona's own description back from the reply being put together. */
function holdPersonaText() {
    putPersonaTextBack();
    if (!workshopInCharge(extensionSettings) || !power_user) return;
    const text = power_user.persona_description;
    if (!text) return;
    held = { avatar: currentAvatar(), text };
    power_user.persona_description = '';
}

/** Put the persona's own description back, as SillyTavern keeps it. */
function putPersonaTextBack() {
    if (!held || !power_user) return;
    const { avatar, text } = held;
    held = null;
    if (avatar !== currentAvatar()) return;          // SillyTavern loaded another persona's text since
    if (power_user.persona_description) return;      // something put text there since
    const kept = power_user.persona_descriptions?.[avatar]?.description;
    power_user.persona_description = typeof kept === 'string' ? kept : text;
}

async function onGenerationStarted() {
    await syncPersona({ quiet: true });
    holdPersonaText();
}

async function onPersonaChanged(avatar) {
    if (switching) return;
    const name = workshopInCharge(extensionSettings);
    if (!name) return;
    const other = userOfPersona(extensionSettings.userCharacters, power_user?.personas, avatar);
    if (other && other !== name) {
        const before = extensionSettings.activeUserCharacter;
        extensionSettings.activeUserCharacter = other;
        if (workshopInCharge(extensionSettings) !== other) {
            // The story says who is played here (a tied card, or the
            // story's player), and that outranks the hand pick: put the
            // pick back and the persona with it.
            extensionSettings.activeUserCharacter = before;
            await syncPersona({ quiet: false });
            return;
        }
        saveSettings();
        writePlayerNote(other);
        toast('info', `"${other}" is now the Workshop's active character.`);
        try { window.dispatchEvent(new CustomEvent('dooms:active-user-changed', { detail: { name: other } })); } catch (e) { /* no window */ }
        return;
    }
    if (other === name) return;
    // Picked by hand in the Personas panel: say what was done. Switched by
    // SillyTavern itself (a chat's locked persona): put right quietly.
    const byHand = typeof personasMod?.isPersonaPanelOpen === 'function' && personasMod.isPersonaPanelOpen();
    await syncPersona({ quiet: !byHand });
}

let started = false;
export function initPersonaSync() {
    if (started) return;
    started = true;
    const first = (ev, fn) => {
        if (!ev) return;
        if (typeof eventSource.makeFirst === 'function') eventSource.makeFirst(ev, fn); else eventSource.on(ev, fn);
    };
    // Before DES's own GENERATION_STARTED work, which reads the name.
    first(event_types.GENERATION_STARTED, onGenerationStarted);
    for (const ev of [event_types.GENERATE_AFTER_DATA, event_types.GENERATION_ENDED, event_types.GENERATION_STOPPED]) {
        if (ev) eventSource.on(ev, putPersonaTextBack);
    }
    // SillyTavern picks a chat's locked or connected persona in its own
    // CHAT_CHANGED listener, which is registered before any extension's.
    eventSource.on(event_types.CHAT_CHANGED, () => { putPersonaTextBack(); syncPersona({ quiet: true }); });
    if (event_types.PERSONA_CHANGED) eventSource.on(event_types.PERSONA_CHANGED, onPersonaChanged);
    if (event_types.APP_READY) eventSource.on(event_types.APP_READY, () => syncPersona({ quiet: true }));
    syncPersona({ quiet: true });
}
