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
 * The bullhorn in the corner of each row of a reply ("Read from here",
 * drawn by chapterScreens.js) is answered here too: it reads from that row
 * to the end of its message, as the one on DES's own chat bubbles does, and
 * the row being read is lit, as a bubble of DES's own chat is. While DES's Voices are off it hands the words
 * to SillyTavern's own TTS, as that bullhorn does; with neither on, the
 * bullhorns are not shown (`ds-voices` on the frame shows them).
 *
 * Written for DES; nothing here came from Dooms World Engine.
 */

import { isVoicesEnabled, getEngine, unlockVoicesAudio } from '../voices/voiceBoot.js';

const LOG = '[Doom Scroll] read aloud';

/** The rows of a message that can be read: a spoken line or the narrator's words, not a roll, code or the model's own HTML. */
const READABLE = '.ds-row.ds-say, .ds-row.ds-nar:not(.ds-nar-bare):not(.ds-nar-code):not(.ds-nar-html)';

/**
 * What to read when a row's bullhorn is pressed: that row and the ones
 * after it in its message, as the voice engine's raw segments. `idx` is the
 * row's place among the message's rows. Pure but for reading the page.
 * @returns {{ i: number, from: number, lines: { speaker: string|null, kind: string, text: string, idx: number }[] } | null}
 */
export function linesFrom(row) {
    const msg = row && row.closest ? row.closest('.ds-msg') : null;
    const body = msg ? msg.querySelector('.ds-msg-body') : null;
    const i = msg ? Number(msg.dataset.i) : NaN;
    if (!body || !Number.isFinite(i) || i < 0) return null;
    const rows = Array.from(body.children);
    const from = rows.indexOf(row);
    if (from < 0) return null;
    const lines = [];
    rows.forEach((el, idx) => {
        if (idx < from || !el.matches(READABLE)) return;
        const txt = el.querySelector('.ds-txt');
        const said = el.classList.contains('ds-say');
        lines.push({ speaker: said ? (el.getAttribute('data-say') || null) : null, kind: said ? 'dialogue' : 'narration', text: txt ? txt.textContent : '', idx });
    });
    return { i, from, lines };
}

/**
 * Which of several rows is being spoken, when they went to the voice service
 * as one request (rows that land on one voice do, so the reading has no gaps
 * in it): the one the sound has reached, taking each row's share of the
 * sound to be its share of the words. `lengths` are the rows' text lengths,
 * `part` how far through the sound it is, 0 to 1. Pure.
 */
export function rowAt(lengths, part) {
    const total = lengths.reduce((n, l) => n + Math.max(0, l), 0);
    if (!(total > 0) || !(part > 0)) return 0;
    const reached = Math.min(1, part) * total;
    let sum = 0;
    for (let n = 0; n < lengths.length; n++) { sum += Math.max(0, lengths[n]); if (reached < sum) return n; }
    return lengths.length - 1;
}

/** Whether SillyTavern's own TTS extension is switched on (what the bullhorns use while DES's Voices are off). */
function stTtsOn() {
    try {
        const st = globalThis.SillyTavern && globalThis.SillyTavern.getContext ? globalThis.SillyTavern.getContext() : null;
        return !!(st && st.extensionSettings && st.extensionSettings.tts && st.extensionSettings.tts.enabled);
    } catch { return false; }
}

export function makeVoiceTool({ doc = globalThis.document, log = console }) {
    let redraw = null;
    let frame = null;
    let reading = false;

    let current = -1;          // the message being read now, by its number, or -1
    let rows = '';             // the rows of it being read now, as "3,4", when a row's bullhorn began the reading

    /** Shows the rows' bullhorns only while something can read them. */
    function showBullhorns() {
        if (frame) frame.classList.toggle('ds-voices', !reading && (isVoicesEnabled() || stTtsOn()));
    }

    let audio = null;          // DES's voices play through one audio element; its clock says which row of several is being spoken
    const onTime = () => { if (rows.includes(',')) light(); };

    /** Lights the one row being spoken. Of rows read as one request, the one the sound has reached (rowAt). */
    function light() {
        if (!frame) return;
        let on = null;
        const body = current >= 0 && rows ? frame.querySelector(`.ds-msg[data-i="${current}"] .ds-msg-body`) : null;
        if (body) {
            const els = rows.split(',').map(n => body.children[Number(n)]).filter(Boolean);
            if (els.length > 1) {
                if (!audio) { audio = doc.getElementById('dooms-tts-audio'); if (audio) audio.addEventListener('timeupdate', onTime); }
                const part = audio && audio.duration > 0 && Number.isFinite(audio.duration) ? audio.currentTime / audio.duration : 0;
                on = els[rowAt(els.map(el => { const t = el.querySelector('.ds-txt'); return t ? t.textContent.trim().length : 0; }), part)];
            } else on = els[0] || null;
        }
        frame.querySelectorAll('.ds-row.ds-row-speaking').forEach(el => { if (el !== on) el.classList.remove('ds-row-speaking'); });
        if (on) on.classList.add('ds-row-speaking');
    }

    async function refreshSpeaking() {
        try {
            const player = await import('../voices/player.js');
            const job = player.getCurrentJob ? player.getCurrentJob() : null;
            const id = job && Number.isFinite(job.messageId) && player.isPlaying() ? job.messageId : -1;
            const seg = id >= 0 && job.view === 'doom-scroll' && Number.isInteger(job.at) ? job.segments[job.at] : null;
            const at = seg && Array.isArray(seg.idxs) ? seg.idxs.join(',') : '';
            showBullhorns();
            if (id === current && at === rows) return;
            const same = id === current;
            current = id;
            rows = at;
            if (same) { light(); return; }    // the next line of the same message: only the lit row moves
        } catch (err) { log.warn(LOG, err); return; }
        if (frame) {
            frame.querySelectorAll('.ds-msg.ds-speaking').forEach(el => el.classList.remove('ds-speaking'));
            if (current >= 0) {
                const el = frame.querySelector(`.ds-msg[data-i="${current}"]`);
                if (el) el.classList.add('ds-speaking');
            }
            light();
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
            if (audio) { audio.removeEventListener('timeupdate', onTime); audio = null; }
            if (frame) frame.classList.remove('ds-voices');
            frame = null;
            redraw = null;
        },
        footHtml({ i, kind, reading: finished }) {
            showBullhorns();
            if (finished || reading || kind === 'system' || !isVoicesEnabled()) return '';
            const on = current === Number(i);
            const label = on ? 'Stop reading' : 'Read aloud';
            return `<button type="button" class="ds-tool ds-voice${on ? ' ds-voice-on' : ''}" data-action="voice-read" data-i="${Number(i)}" aria-label="${label}" title="${label}">${on ? '\u25A0' : '\uD83D\uDD0A'}</button>`;
        },
        click(action, btn) {
            if (action === 'voice-from') {
                const found = linesFrom(btn && btn.closest ? btn.closest('.ds-row') : null);
                if (!found || !found.lines.length) return true;
                if (isVoicesEnabled()) {
                    unlockVoicesAudio();
                    getEngine().then(engine => engine.speakLines(found.i, found.lines, found.from)).catch(err => log.warn(LOG, err));
                } else {
                    // DES's Voices are off: SillyTavern's own TTS reads it, in the voice it has for the chat, as the old bubbles' bullhorn does
                    const text = found.lines.map(l => String(l.text || '').trim()).filter(Boolean).join('\n');
                    Promise.all([import('../rendering/chatBubbles.js'), import('../../../../../../../scripts/slash-commands.js')])
                        .then(([bubbles, st]) => st.executeSlashCommandsOnChatInput(`/speak ${bubbles.escapeForSpeak(text)}`, { quiet: true }))
                        .catch(err => { log.warn(LOG, err); if (globalThis.toastr) globalThis.toastr.info('TTS is not available. Make sure a TTS extension is enabled.', "Doom's Tracker"); });
                }
                return true;
            }
            if (action !== 'voice-read') return false;
            const i = Number(btn && btn.dataset ? btn.dataset.i : NaN);
            if (!Number.isFinite(i)) return true;
            getEngine().then(engine => engine.speakMessage(i)).catch(err => log.warn(LOG, err));
            return true;
        },
    };
}
