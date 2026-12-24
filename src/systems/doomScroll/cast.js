/**
 * The cast of a chapter, for drawing it: who a spoken line belongs to and
 * how it looks in Cast Chat (name, picture, colours). Pure.
 *
 * A speaker marked by name is found by that name: a character's name or
 * one of their aliases, the chapter's player characters first. When no one
 * has that name, a single character whose first name it is will do; two
 * such characters and nobody is picked.
 *
 * A speaker marked only by colour is found among the characters present
 * in the chapter (its players and everyone its text has named): the one
 * whose colour it is. Two present characters with one colour, or a colour
 * nobody has, and the line stays nameless rather than guessed. A character
 * may have other colours besides their own (`colors`, DES's tracker: see
 * desLibrary.js); a line in one of those is theirs too.
 *
 * A speaker marked by name and by colour both is found by the name, and a
 * character the Workshop knows keeps their own colour whatever colour the
 * line was written in: the Workshop is where a colour is chosen. The
 * colour as written is used for someone the Workshop doesn't know.
 *
 * A speaker the library doesn't know still gets a line of their own, with
 * a steady colour worked out from the name. Until worlds have their own cast, the
 * whole library is searched.
 */


/** Colours for speakers with none of their own; chosen to read on dark and light themes alike. */
export const SPARE_COLORS = Object.freeze([
    '#e0707c', '#e39a52', '#cfae3c', '#86bd5c', '#43b79c', '#4ba6d6',
    '#7590f5', '#a583ee', '#d374c2', '#ee8b62', '#5cbcc0', '#aab65a',
]);

const HEX = /^#[0-9a-f]{6}$/i;
const keyOf = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The same name always lands on the same spare colour. */
export function spareColor(name) {
    let h = 0;
    for (const ch of keyOf(name)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return SPARE_COLORS[h % SPARE_COLORS.length];
}

/** A character's dialogue colour: their own from the Workshop, or a steady spare one. */
export const colorOf = (character) => (character.color || spareColor(character.name)).toLowerCase();

/**
 * The colour of the words on a line filled with `hex`: the fill's opposite
 * hue, kept strong, light on a dark fill and dark on a light one. Blue
 * gives a warm yellow, red gives cyan. (How DES picks it; part of the look
 * brought over from there.)
 */
export function inkOn(hex) {
    if (!HEX.test(hex || '')) return '#ffffff';
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const spread = max - min;
    let hue = 0;
    let strength = 0;
    if (spread) {
        strength = (max + min) / 2 > 0.5 ? spread / (2 - max - min) : spread / (max + min);
        hue = (max === r ? (g - b) / spread + (g < b ? 6 : 0) : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4) * 60;
    }
    const linear = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    return `hsl(${Math.round((hue + 180) % 360)} ${Math.round(Math.max(strength * 100, 65))}% ${luminance < 0.36 ? 88 : 16}%)`;
}

/**
 * Finds which library characters a text names: by name or alias, whole
 * words only, any letter case. Returns a function from text to a Set of
 * character ids, so a long chat is read once per message, not once per
 * character.
 *
 * With `sameCase`, a name counts only when its first letter is written as
 * the Workshop writes it: "Hope" is the character, "I hope so" is not.
 * Among a few hundred characters some are bound to be called Will, Hope or
 * Rose, so anything that acts on who was named asks for this.
 */
export function makeNameScanner(library, { sameCase = false } = {}) {
    const owner = new Map();    // name, lower case → { id, first: its first letter as written }
    for (const c of (library && library.characters) || []) {
        for (const n of [c.name, ...(c.aliases || [])]) {
            const k = keyOf(n);
            if (k.length >= 2 && !owner.has(k)) owner.set(k, { id: c.id, first: String(n).trim().charAt(0) });
        }
    }
    if (!owner.size) return () => new Set();
    const names = [...owner.keys()].sort((a, b) => b.length - a.length).map(k => escapeRegExp(k).replace(/ /g, '\\s+'));
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
    return (text) => {
        const found = new Set();
        for (const m of String(text ?? '').matchAll(pattern)) {
            const hit = owner.get(keyOf(m[0]));
            if (hit && (!sameCase || m[0].charAt(0) === hit.first)) found.add(hit.id);
        }
        return found;
    };
}

/**
 * Which library characters a chapter's text has named so far. Remembers
 * what each message named, so a long chat is read once and afterwards only
 * its new or changed messages are.
 * @returns {(library: object, texts: string[], messages: object[]) => object[]}
 */
export function makePresence() {
    let scan = null;
    let scannedFor = null;
    let seen = new WeakMap();    // message → { text, ids }
    return (library, texts = [], messages = []) => {
        if (!library) return [];
        if (library !== scannedFor) { scan = makeNameScanner(library); scannedFor = library; seen = new WeakMap(); }
        const ids = new Set();
        for (const t of texts) for (const id of scan(t)) ids.add(id);
        for (const m of messages) {
            if (!m || typeof m.mes !== 'string') continue;
            let hit = seen.get(m);
            if (!hit || hit.text !== m.mes) { hit = { text: m.mes, ids: scan(m.mes) }; seen.set(m, hit); }
            for (const id of hit.ids) ids.add(id);
        }
        return library.characters.filter(c => ids.has(c.id));
    };
}

/**
 * @param {{ characters: object[] } | null} library
 * @param {object[]} [players]  the chapter's player characters
 * @param {object[]} [present]  the other characters the chapter's text has named
 */
export function makeCast(library, players = [], present = []) {
    const everyone = [...players, ...((library && library.characters) || []).filter(c => !players.some(p => p.id === c.id))];
    const byName = new Map();
    const byFirst = new Map();
    for (const c of everyone) {
        for (const n of [c.name, ...(c.aliases || [])]) {
            const k = keyOf(n);
            if (k && !byName.has(k)) byName.set(k, c);
        }
        const first = keyOf(c.name).split(' ')[0];
        if (first) byFirst.set(first, byFirst.has(first) ? null : c);    // null: more than one, so nobody
    }
    const here = [...players, ...present.filter(c => !players.some(p => p.id === c.id))];
    const byColor = new Map();
    for (const c of here) byColor.set(colorOf(c), byColor.has(colorOf(c)) ? null : c);
    // A character's other colours (`colors`: what DES's tracker has also written them in) find them too, but never take a colour that is someone's own
    const own = new Set(byColor.keys());
    const others = new Map();
    for (const c of here) {
        for (const hex of Array.isArray(c.colors) ? c.colors : []) {
            const k = String(hex || '').toLowerCase();
            if (!HEX.test(k) || own.has(k) || k === colorOf(c)) continue;
            others.set(k, others.has(k) && others.get(k) !== c ? null : c);
        }
    }
    for (const [k, c] of others) byColor.set(k, c);

    /** The character a name belongs to, or null. */
    function find(name) {
        const k = keyOf(name);
        return (k && (byName.get(k) || byFirst.get(k))) || null;
    }

    /** The present character a colour belongs to, or null. */
    const findByColor = (hex) => byColor.get(String(hex || '').toLowerCase()) || null;

    /**
     * How a speaker's line is drawn.
     * @param {{ name?: string, color?: string, mood?: string }} speaker  as the message marked them
     * @returns {{ id: string, name: string, color: string, fill: string, ink: string, picture: string, initial: string }}
     *   `name` is '' when only a colour is known. `fill` and `ink` are '' for a line that isn't filled.
     */
    function lookOf({ name = '', color = '', mood = '' } = {}) {
        const said = String(name ?? '').replace(/\s+/g, ' ').trim();
        const marked = HEX.test(color) ? color.toLowerCase() : '';
        const c = said ? find(said) : findByColor(marked);
        const shown = (c && c.name) || said;
        const tint = c ? colorOf(c) : (marked || spareColor(shown || 'someone'));    // a known character's own colour; the colour as written for anyone else
        const bubble = (c && c.bubble) || {};
        const fill = bubble.fill ? (bubble.fillColor || tint) : '';
        // DES works out a character's picture, mood picture included, itself (index.js `libraryFromDes`): `pictureOf` when it has one.
        const file = c ? ((typeof c.pictureOf === 'function' ? c.pictureOf(mood) : '') || c.portrait || '') : '';
        return {
            id: c ? c.id : '',
            name: shown,
            color: tint,
            fill,
            ink: fill ? (bubble.inkColor || inkOn(fill)) : '',
            picture: String(file || ''),
            initial: (shown || '?').charAt(0).toUpperCase(),
        };
    }

    return { find, findByColor, lookOf, players, present: here };
}
