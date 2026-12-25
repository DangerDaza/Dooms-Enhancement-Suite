/**
 * SillyTavern's open chat, for the chapter view: its messages, what
 * changes them, and what a player does to them. Part of the one object
 * the rest of the code gets from src/sillytavern.js (as `st.chat`).
 *
 * The messages are SillyTavern's own array, never a copy, so a reply is
 * processed once (by SillyTavern) and only drawn here. Everything a player
 * does goes through SillyTavern's own functions, so its prompt building,
 * slash commands, saving and events all happen as they do in its own chat
 * screen. That screen is still there underneath, hidden; SillyTavern keeps
 * it in step by itself.
 */

/** The SillyTavern events after which the chat may look different. */
const WATCHED = [
    'CHAT_CHANGED', 'MESSAGE_SENT', 'MESSAGE_RECEIVED', 'MESSAGE_EDITED', 'MESSAGE_UPDATED', 'MESSAGE_DELETED',
    'MESSAGE_SWIPED', 'MESSAGE_SWIPE_DELETED', 'USER_MESSAGE_RENDERED', 'CHARACTER_MESSAGE_RENDERED',
    'GENERATION_STARTED', 'GENERATION_ENDED', 'GENERATION_STOPPED', 'STREAM_TOKEN_RECEIVED',
    'TOOL_CALLS_PERFORMED', 'TOOL_CALLS_RENDERED',
];

/**
 * @param {() => object} ctx  SillyTavern.getContext
 * @param {object} [opt]
 * @param {Document} [opt.doc]
 * @param {object} [opt.fails]  the watch that works out why a reply failed (src/replyFails.js `makeFailWatch`); without it nothing is said of one
 */
export function makeStChat(ctx, { doc = globalThis.document, log = console, fails = null } = {}) {
    let running = 0;    // things started here that SillyTavern hasn't finished
    const box = () => doc.getElementById('send_textarea');
    const messages = () => { const list = ctx().chat; return Array.isArray(list) ? list : []; };

    const track = async (fn) => {
        running++;
        try { return await fn(); } finally { running--; }
    };

    /**
     * Asks SillyTavern for a reply, and tells the failure watch what became
     * of it: that its request left, that a reply was handed over, that it
     * was stopped on purpose, and what SillyTavern answered or threw at the
     * end. SillyTavern says a reply has "ended" whether it worked or not, so
     * these are the only signs there are. It listens only while the reply
     * is asked for, and changes nothing: what `ask` answers or throws is
     * answered or thrown here.
     * @param {string} type  SillyTavern's word for what is asked: 'normal', 'regenerate', 'continue' or 'swipe'
     * @param {() => Promise<any>} ask
     * @param {() => boolean} [taken]  asked at the end: false when SillyTavern never took the player's message
     */
    const asked = (type, ask, taken = () => true) => track(async () => {
        if (!fails) return ask();
        const c = ctx();
        const mine = fails.begin(type, messages());
        const hooks = [];
        const hear = (name, fn) => {
            const event = c.eventTypes && c.eventTypes[name];
            if (!event) return;
            c.eventSource.on(event, fn);
            hooks.push([event, fn]);
        };
        hear('GENERATE_AFTER_DATA', (_data, dryRun) => { if (!dryRun) fails.sent(mine); });    // a dry run only puts the prompt together
        hear('MESSAGE_RECEIVED', () => { fails.received(mine); });
        hear('GENERATION_STOPPED', () => { fails.stopped(mine); });
        let result;
        let error = null;
        let threw = false;
        try { result = await ask(); } catch (err) { threw = true; error = err ?? new Error('SillyTavern stopped without saying why'); }
        for (const [event, fn] of hooks) ctx().eventSource.removeListener(event, fn);
        try { fails.end(mine, { result, error, taken: taken(), messages: messages() }); } catch (err) { log.error('[Doom Scroll] working out why a reply failed', err); }
        if (threw) throw error;
        return result;
    });
    /** Whether SillyTavern's own chat screen holds this message (it draws only the latest ones). */
    const drawnBySillyTavern = (i) => !!doc.querySelector(`#chat .mes[mesid="${Number(i)}"]`);

    return {
        /** SillyTavern's own list of messages. Read it, never keep or change it. */
        messages,

        /** Whether a reply is being made, or something started here is still running. */
        busy: () => running > 0 || doc.body.dataset.generating === 'true',

        /** Whether SillyTavern is writing a reply right now: its newest message may be half there. */
        writing: () => doc.body.dataset.generating === 'true',

        /** Whether SillyTavern is connected to a model. */
        connected: () => ctx().onlineStatus !== 'no_connection',

        /** Whether Enter should send (SillyTavern's own setting; on phones it usually makes a new line). */
        sendsOnEnter() {
            try { return !!ctx().shouldSendOnEnter(); } catch { return false; }
        },

        /**
         * Calls fn(what, ...details) after anything that may change the chat.
         * `what` is SillyTavern's event name, such as 'MESSAGE_RECEIVED'.
         * When fn answers a promise, SillyTavern waits for it before it
         * goes on, as it does for any listener. `only` names the events to
         * hear when not all of them are wanted: a part that works while
         * the chapter view is off the page should not be called for every
         * token of a reply.
         * @param {(what: string, ...details: any[]) => any} fn
         * @param {{ only?: string[] }} [opt]
         * @returns {() => void} stop watching
         */
        watch(fn, { only = null } = {}) {
            const c = ctx();
            const hooks = [];
            for (const what of only ? WATCHED.filter(w => only.includes(w)) : WATCHED) {
                const type = c.eventTypes && c.eventTypes[what];
                if (!type) continue;
                const failed = (err) => { log.error('[Doom Scroll] after a change to the chat', err); };
                const hook = (...details) => {
                    try {
                        const done = fn(what, ...details);
                        return done && typeof done.then === 'function' ? done.catch(failed) : done;
                    } catch (err) { failed(err); return undefined; }
                };
                c.eventSource.on(type, hook);
                hooks.push([type, hook]);
            }
            return () => { for (const [type, hook] of hooks) ctx().eventSource.removeListener(type, hook); };
        },

        /**
         * Sends what the player wrote and asks for the reply, as SillyTavern's
         * own Send does: the text goes into its message box and it takes it
         * from there (so slash commands work too). With no text it only asks
         * for a reply. Resolves when SillyTavern is done with it: true, or false
         * when SillyTavern never took the text (it is then given back). Done is
         * not the same as answered: whether the reply failed, and why, is
         * `failure()`.
         */
        async send(text) {
            const input = box();
            if (!input) throw new Error('SillyTavern\'s message box was not found');
            // A slash command is run, not sent: `generate` would hand it to the model as the player's words. `/des` and
            // `/des reset` are the way back to the settings when the Doom button and the top bar are both gone.
            if (/^\/\S/.test(String(text || '').trim()) && typeof ctx().executeSlashCommandsWithOptions === 'function') {
                try {
                    const done = await ctx().executeSlashCommandsWithOptions(String(text).trim());
                    const said = done && typeof done.pipe === 'string' ? done.pipe.trim() : '';
                    if (said && globalThis.toastr) globalThis.toastr.info(said);
                } catch (err) {
                    log.warn('[Doom Scroll] the command did not run', err);
                    if (globalThis.toastr) globalThis.toastr.error(String(err && err.message ? err.message : err), 'That command did not run');
                }
                return true;
            }
            input.value = text;
            const left = () => !!text && input.value === text;    // SillyTavern empties its box when it takes what is in it
            try {
                await asked('normal', () => ctx().generate('normal'), () => !left());
            } catch (err) {
                log.warn('[Doom Scroll] the reply did not finish', err);    // why is kept for `failure()`
            }
            const stays = left();
            if (stays) input.value = '';
            return !stays;
        },

        /**
         * How the last reply asked for here failed, or null: when it did
         * not fail, was stopped on purpose, or the chat has moved on since.
         * `{ kind, head, why, said, by, raw, type, after, wrote, empty }`,
         * as src/replyFails.js sets out. Nothing of it is kept anywhere.
         */
        failure: () => (fails ? fails.current(messages()) : null),

        /** Lets the failure go: the person put its note away. */
        forgetFailure() { if (fails) fails.forget(); },

        /** Calls fn when there is a failure to show, when the one shown has more to say, or when it is gone. Answers what stops it. */
        onFailure: (fn) => (fails ? fails.onChange(fn) : () => {}),

        /** Stops the reply being made. */
        stop() { ctx().stopGeneration(); },

        /** Asks for the last reply again, in place of the one there. */
        regenerate: () => asked('regenerate', () => ctx().generate('regenerate')),

        /** Asks for the last reply to carry on from where it ends. */
        continueReply: () => asked('continue', () => ctx().generate('continue')),

        /** Whether this SillyTavern can swipe from outside its own chat screen. */
        canSwipe: () => { const s = ctx().swipe; return !!(s && typeof s.to === 'function'); },

        /**
         * Shows the last message's next or previous version; past the last
         * version, SillyTavern makes a new one. Without its slide animation,
         * which nobody would see.
         * @param {'left' | 'right'} direction
         */
        swipe(direction) {
            const s = ctx().swipe;
            if (!s || typeof s.to !== 'function') return Promise.resolve();
            return asked('swipe', () => s.to(null, direction, { forceDuration: 0 }));
        },

        /** Changes a message's text, as SillyTavern's own edit does. */
        async edit(i, text) {
            const c = ctx();
            const m = c.chat[i];
            if (!m) return false;
            const next = typeof c.substituteParams === 'function' ? c.substituteParams(text) : text;
            m.mes = next;
            if (Array.isArray(m.swipes) && Number.isInteger(m.swipe_id) && m.swipe_id >= 0 && m.swipe_id < m.swipes.length) m.swipes[m.swipe_id] = next;
            if (m.extra && typeof m.extra === 'object') delete m.extra.display_text;
            if (c.chatMetadata) c.chatMetadata.tainted = true;
            await c.eventSource.emit(c.eventTypes.MESSAGE_EDITED, i);
            if (drawnBySillyTavern(i)) c.updateMessageBlock(i, c.chat[i]);
            await c.eventSource.emit(c.eventTypes.MESSAGE_UPDATED, i);
            await c.saveChat();
            return true;
        },

        /**
         * Puts a message's text right without it counting as the player's
         * edit: no edit events, and names in braces are left as written. For
         * a reply SillyTavern is still handing over (src/dicePlay.js rolls
         * its calls then). The text is changed before this first waits, so
         * with `save: false` SillyTavern's own save, which follows, keeps it.
         */
        async rewrite(i, text, { save = true } = {}) {
            const c = ctx();
            const m = c.chat[i];
            if (!m) return false;
            m.mes = text;
            if (Array.isArray(m.swipes) && Number.isInteger(m.swipe_id) && m.swipe_id >= 0 && m.swipe_id < m.swipes.length) m.swipes[m.swipe_id] = text;
            if (m.extra && typeof m.extra === 'object') delete m.extra.display_text;
            if (drawnBySillyTavern(i)) c.updateMessageBlock(i, m);
            if (save) await c.saveChat();
            return true;
        },

        /**
         * Deletes one message. SillyTavern's own delete does it when its chat
         * screen holds the message; an older one is taken out of the list,
         * saved, and the chat read again so SillyTavern's screen matches.
         */
        async remove(i) {
            const c = ctx();
            if (!c.chat[i]) return false;
            if (drawnBySillyTavern(i) && typeof c.deleteMessage === 'function') { await track(() => c.deleteMessage(i)); return true; }
            await track(async () => {
                c.chat.splice(i, 1);
                if (c.chatMetadata) c.chatMetadata.tainted = true;
                await c.saveChat();
                await c.reloadCurrentChat();
            });
            return true;
        },

        /**
         * Deletes a message and every message under it, as SillyTavern's own
         * "Delete messages" does: the chat is cut short there, everything that
         * listens is told once (MESSAGE_DELETED, with the chat's new length,
         * so the tracker, the inventory and the rest follow the chat as it now
         * stands), and it is saved. A reply's own tool-call records just over
         * it go with it, as in SillyTavern's delete. SillyTavern's hidden
         * screen loses the same messages; when it is left with none of a chat
         * that still has some, the chat is read again so it shows the latest.
         */
        async removeFrom(i) {
            const c = ctx();
            const list = c.chat;
            if (!Array.isArray(list) || !list[i]) return false;
            if (i === list.length - 1) return this.remove(i);
            let from = i;
            if (!list[i].is_user && !list[i].is_system) {
                while (from > 0 && list[from - 1] && list[from - 1].is_system && list[from - 1].extra && Array.isArray(list[from - 1].extra.tool_invocations)) from--;
            }
            await track(async () => {
                const screen = doc.getElementById('chat');
                if (screen) for (const el of [...screen.querySelectorAll('.mes[mesid]')]) if (Number(el.getAttribute('mesid')) >= from) el.remove();
                list.length = from;
                if (c.chatMetadata) c.chatMetadata.tainted = true;
                await c.saveChat();
                await c.eventSource.emit(c.eventTypes.MESSAGE_DELETED, list.length);
                const left = screen ? [...screen.querySelectorAll('.mes[mesid]')] : [];
                if (screen && !left.length && list.length) { await c.reloadCurrentChat(); return; }
                for (const el of left) el.classList.remove('last_mes');
                if (left.length) left[left.length - 1].classList.add('last_mes');
                const s = c.swipe;
                if (s && typeof s.refresh === 'function') { try { s.refresh(); } catch (err) { log.warn('[Doom Scroll] the swipe buttons were not set again', err); } }
                await c.saveChat();    // what the listeners wound back is kept too
            });
            return true;
        },
    };
}
