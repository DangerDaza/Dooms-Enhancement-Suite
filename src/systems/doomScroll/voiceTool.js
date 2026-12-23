/*
 * Doom's Enhancement Suite for SillyTavern — Doom Scroll: reading a message aloud
 * Copyright (C) 2026 Jordan (DangerDaza)
 *
 * This file is part of Doom's Enhancement Suite and is licensed under the
 * GNU Affero General Public License v3.0 or later. If you redistribute this
 * file or a modified version of it, you must keep this notice intact, state
 * your changes, and release your version under the same license.
 *
 * See the LICENSE file in the project root for the full terms and for
 * additional copyright notices.
 *
 * https://github.com/DangerDaza/Dooms-Enhancement-Suite
 */

/**
 * DES's Voices in Doom Scroll. DES reads a message aloud with its own voice
 * engine (src/systems/voices/), from a bullhorn it puts on each message of
 * SillyTavern's own chat. Doom Scroll hides that chat, so this tool puts
 * the same button on each of Doom Scroll's messages (`footHtml`), and marks
 * the message being read. Reading a new reply by itself needs nothing here:
 * DES's engine does it from SillyTavern's own chat, which is still drawn
 * underneath.
 *
 * Only while Voices are on (Settings → Voices). Pressed again while its
 * message is being read, the button stops it, as DES's bullhorn does.
 *
 * Written for DES; nothing here came from Dooms World Engine.
 */

import { isVoicesEnabled, getEngine } from '../voices/voiceBoot.js';

const LOG = '[Doom Scroll] read aloud';

export function makeVoiceTool({ doc = globalThis.document, log = console }) {
    let redraw = null;
    let frame = null;
    let reading = false;

    let current = -1;          // the message being read now, by its number, or -1

    async function refreshSpeaking() {
        try {
            const player = await import('../voices/player.js');
            const job = player.getCurrentJob ? player.getCurrentJob() : null;
            const id = job && Number.isFinite(job.messageId) && player.isPlaying() ? job.messageId : -1;
            if (id === current) return;
            current = id;
        } catch (err) { log.warn(LOG, err); return; }
        if (frame) {
            frame.querySelectorAll('.ds-msg.ds-speaking').forEach(el => el.classList.remove('ds-speaking'));
            if (current >= 0) {
                const el = frame.querySelector(`.ds-msg[data-i="${current}"]`);
                if (el) el.classList.add('ds-speaking');
            }
        }
        if (redraw) redraw();
    }

    const onState = () => { refreshSpeaking(); };

    return {
        name: 'read-aloud',
        mount(f, now, c = {}) {
            frame = f;
            reading = !!c.reading;
            redraw = c.redraw || null;
            doc.addEventListener('dooms:voices-state', onState);
            refreshSpeaking();
        },
        unmount() {
            doc.removeEventListener('dooms:voices-state', onState);
            frame = null;
            redraw = null;
        },
        footHtml({ i, kind, reading: finished }) {
            if (finished || reading || kind === 'system' || !isVoicesEnabled()) return '';
            const on = current === Number(i);
            const label = on ? 'Stop reading' : 'Read aloud';
            return `<button type="button" class="ds-tool ds-voice${on ? ' ds-voice-on' : ''}" data-action="voice-read" data-i="${Number(i)}" aria-label="${label}" title="${label}">${on ? '\u25A0' : '\uD83D\uDD0A'}</button>`;
        },
        click(action, btn) {
            if (action !== 'voice-read') return false;
            const i = Number(btn && btn.dataset ? btn.dataset.i : NaN);
            if (!Number.isFinite(i)) return true;
            getEngine().then(engine => engine.speakMessage(i)).catch(err => log.warn(LOG, err));
            return true;
        },
    };
}
