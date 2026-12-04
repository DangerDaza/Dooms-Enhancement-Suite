/**
 * The scene chat save guard (docs/long-shot-plan.md D237): pure rules.
 *
 * SillyTavern can write an empty chat over a full one. When its chat load
 * fails partway (getChat()'s catch), it finds the chat empty and saves it
 * at once, a header with no messages and no `integrity`, and the server
 * takes it over any file. A scene chat of 1 to 4 MB was lost that way on
 * a SillyTavern start (twice). Every load that gets through sets
 * `chat_metadata.integrity` before anything else can save, so a save
 * without it comes from a chat that never loaded.
 *
 * These rules decide, from a save request's body and the hub's record,
 * whether a save is let through; src/core/chatSave.js applies them.
 */

const strip = (v) => String(v || '').replace(/\.jsonl$/i, '').toLowerCase();

/** The messages a chat holds that are messages (not the header). */
export function countMessages(list) {
    if (!Array.isArray(list)) return 0;
    let n = 0;
    for (const m of list) if (m && typeof m === 'object' && typeof m.mes === 'string') n++;
    return n;
}

/** Whether a chat's metadata is from a load that got through (SillyTavern sets `integrity` on every one). */
export function loadedWhole(meta) {
    return !!(meta && typeof meta === 'object' && typeof meta.integrity === 'string' && meta.integrity);
}

/**
 * A /api/chats/save body read: the card, the file, the header and the
 * messages. Null for a body that is not a plain JSON chat save (a
 * compressed body is a large one, which an empty save never is).
 */
export function readSaveBody(body) {
    if (typeof body !== 'string' || body.length > 200000) return null;
    let data;
    try { data = JSON.parse(body); } catch (e) { return null; }
    if (!data || typeof data !== 'object' || !Array.isArray(data.chat)) return null;
    const [header, ...rest] = data.chat;
    return {
        avatar: String(data.avatar_url || ''),
        file: String(data.file_name || ''),
        force: data.force === true,
        meta: header && typeof header === 'object' && header.chat_metadata && typeof header.chat_metadata === 'object' ? header.chat_metadata : {},
        messages: countMessages(rest),
    };
}

/**
 * The hub's record of the scene whose chat this is, on this card: the
 * scene's own card where it has one, else its world's narrator. Null
 * when the chat is no scene's, or its chat is gone.
 */
export function sceneForChat(hub, avatar, file) {
    const key = strip(file);
    const card = String(avatar || '');
    if (!key || !card || !hub || typeof hub !== 'object' || !hub.worlds || typeof hub.worlds !== 'object') return null;
    for (const [worldId, e] of Object.entries(hub.worlds)) {
        if (!e || !Array.isArray(e.scenes)) continue;
        for (const s of e.scenes) {
            if (!s || s.gone || strip(s.chat) !== key) continue;
            if ((s.card || e.card || '') !== card) continue;
            return { worldId, scene: s };
        }
    }
    return null;
}

/**
 * Whether a save goes through. A save of a scene's chat that did not come
 * from a whole load is refused when it holds one message or none, or
 * fewer than the scene was last seen with; once a whole load has been
 * seen this session (so SillyTavern sets `integrity`), any such save is.
 * DES's own direct writes (force) and saves of any other chat pass.
 * @returns {{ ok: boolean, why?: string, scene?: object, worldId?: string, known?: number, messages?: number }}
 */
export function saveVerdict(save, hub, { integritySeen = false } = {}) {
    if (!save || save.force) return { ok: true };
    if (loadedWhole(save.meta)) return { ok: true };
    const found = sceneForChat(hub, save.avatar, save.file);
    if (!found) return { ok: true };
    const known = Number.isFinite(found.scene.messages) ? found.scene.messages : 0;
    const base = { scene: found.scene, worldId: found.worldId, known, messages: save.messages };
    if (save.messages <= 1) return { ok: false, why: 'empty', ...base };
    if (known > save.messages) return { ok: false, why: 'shorter', ...base };
    if (integritySeen) return { ok: false, why: 'not-loaded', ...base };
    return { ok: true };
}

/**
 * Whether a DES save of the chat in front is to be skipped: the chat has
 * no messages and its metadata is not from a whole load, which is a chat
 * being opened (SillyTavern has emptied it and not filled it yet) or one
 * whose load failed. Saving then writes an empty chat over the file.
 */
export function unsafeToSave(list, meta) {
    return countMessages(list) === 0 && !loadedWhole(meta);
}
