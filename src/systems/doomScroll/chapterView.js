/**
 * The chapter view on the page: SillyTavern's chat drawn as Cast Chat
 * (narration and each speaker's lines) and kept in step with it, and the
 * message box.
 *
 * How it stays light:
 * - It draws from SillyTavern's own list of messages and keeps no copy of
 *   their text beyond what is on the page.
 * - While a reply is being written it looks at the newest message once a
 *   frame, and replaces only the block of it that changed. Nothing else on
 *   the page is touched.
 * - Any other change (a message sent, deleted, edited, swiped) is one pass
 *   over the drawn messages that rewrites only those that differ.
 * - Only the latest messages are drawn; "Show earlier" adds more, and a long
 *   sitting lets the oldest go again.
 * - It never moves the page while a finger is on it, and follows new text
 *   only while the reader is at the bottom.
 * - Off the page (another screen, or the app closed) it listens to nothing.
 *
 * In DES every chat is SillyTavern's open chat, drawn and written to as it
 * is. Unmarked text goes under the name SillyTavern keeps on the message;
 * a line marked with a speaker (a say tag, or a colour as DES's prompt asks
 * for) is drawn as that speaker's, found among the characters DES knows.
 * (Copied from Dooms World Engine's chapter view: see docs/from-dwe.md.
 * `reading` is always null here; the finished-chapter code it guards is
 * left in so the file stays close to the one it was copied from.)
 *
 * Tools. Another part of DES that lives in this view (Cast View, and in
 * time the scene headers, thoughts and dice) is handed to makeChapterView as a
 * tool: a small object, every member optional.
 *
 *   name                          a short word of its own; it names the tool's drawer
 *   footHtml({ i, kind, reading })
 *                                 its button for one message, drawn among that message's own buttons: `i` is the
 *                                 message's place in the chat, `kind` is 'own', 'note' or 'reply'. What it answers
 *                                 may change (a button that says Stop while its message is read aloud): the tool
 *                                 then asks for a look with `ctx.redraw()`
 *   moreHtml({ i, kind, reading })
 *                                 its buttons behind one message's ⋯, after Edit and Delete: asked for only while
 *                                 that message's ⋯ is open, and never in a finished chapter
 *   headHtml(play, { reading })   its button or buttons for the header. They are drawn before ⋯, in the order
 *                                 the tools were given. One that opens the drawer carries the class ds-ch-tool
 *                                 and data-drawer="<name>", and is marked aria-expanded while that drawer is open
 *   mount(frame, play, ctx)       the view is on the page. `frame` is its .ds-chapter element and `ctx` is
 *                                 { reading, chat, drawer, redraw }: whether a finished chapter is being read, the
 *                                 chat being shown (SillyTavern's open one, or the finished chapter's: `messages()`),
 *                                 the drawer (below), and `redraw()`, which has the messages' buttons looked at
 *                                 again on the next frame
 *   renew(play)                   the chapter in play was read again
 *   unmount()                     the view is leaving the page; its elements go with it
 *   click(action, btn), submit(action, form), change(input)
 *                                 for any action that doesn't start with `chapter-`; answer true when it was the tool's
 *   escape()                      Escape was pressed; answer true when the tool had something of its own to undo
 *   heard(what, ...details)       the chat changed: SillyTavern's event name, as `st.chat.watch` gives it (a reply
 *                                 arrived, a message was edited, swiped or deleted), and whatever SillyTavern said
 *                                 with it (the kind of reply that is starting). Never for each word of a reply
 *                                 still being written
 *   outgoing(text)                the player is sending `text`; answers the text to hand SillyTavern in its place
 *   sent(taken)                   afterwards: whether SillyTavern took the message
 *   drawerClosed()                the tool's drawer was closed (✕, Escape, or another tool opened it)
 *
 * The drawer is one panel shared by every tool, so two never fight for the
 * screen: `drawer.open(name, title)` opens it for a tool, closing whichever
 * tool had it, and answers the element to draw into; `drawer.close()`,
 * `drawer.owner()` (the name of the tool that has it, or '') and
 * `drawer.body()` (that element while it is open, or null) are the rest.
 * Its shell (title, close button, where it sits) is in chapter.css, as is
 * the look of a header button (ds-ch-tool, and ds-ch-tool-count for a
 * small number on it).
 */

import { chapterFrame, messageHtml, editHtml, partsOf, footHtml, kindOf, ownLook, thoughtsOf, versionsOf, sendingHtml, shownText, readProgress, LOOKS, normalizeLook } from './chapterScreens.js';
import { makeCast, makePresence } from './cast.js';
import { failNoteHtml, unsentText } from './replyFailScreens.js';

/** The name over a message's unmarked text: whoever SillyTavern says wrote it. */
export const tellerOf = (m) => String((m && m.name) || '').replace(/\s+/g, ' ').trim().slice(0, 80);

export const PAGE = 30;      // messages drawn on entering, and more with each "Show earlier"
export const MOST = 150;     // past this many drawn, the oldest are let go while the newest are being read
export const KEEP = 60;
const NEAR = 8;              // this close to the bottom, in pixels, counts as reading the newest
const RECAST_EVERY = 30;     // frames between looks at who a streaming reply has named (only while lines are written in a speaker's colour)

const NOT_CONNECTED = 'SillyTavern isn\'t connected to a model, so nobody can reply. Connect under the plug icon in SillyTavern\'s bar at the top, then send again. Your message is still in the box.';
const NOT_TAKEN = 'SillyTavern didn\'t take the message, so nothing was sent. It is back in the box. SillyTavern\'s own notice says why.';
const BUSY = 'Wait for the reply to finish, or press Stop, before changing a message.';
const NOT_CONNECTED_AGAIN = 'SillyTavern isn\'t connected to a model, so nobody can reply. Connect under the plug icon in SillyTavern\'s bar at the top, then try again.';

const blankUi = () => ({ editing: -1, confirming: -1, open: -1 });

/**
 * @param {object} deps
 * @param {object} deps.st    { chat, userName } (index.js; `chat` is src/systems/doomScroll/stChat.js)
 * @param {() => void} [deps.ownScreen]  puts SillyTavern's own chat screen back (the options' button)
 * @param {{ get(): string, set(look: string): void }} [deps.look]  where the chosen look of Cast Chat is kept ('rows' or 'cards'); kept here when left out
 * @param {object[]} [deps.tools]  the parts of the app that live in this view (see the top of this file)
 * @param {Window} [deps.win]
 */
export function makeChapterView({ st, look = null, tools = [], ownScreen = () => {}, win = globalThis.window, log = console }) {
    const chat = st.chat;        // SillyTavern's open chat
    const reading = null;        // DWE reads finished chapters here; DES has none, so nothing is ever only read
    const presence = makePresence();    // who the chat's text has named
    let chosenLook = LOOKS[0];
    const looks = look || { get: () => chosenLook, set: (v) => { chosenLook = v; } };
    const drafts = new Map();    // chat key → what was left in the message box

    let root = null;             // the app's element while this view is on it
    let el = null;               // this view's own elements
    let now = null;              // the open chat being shown (index.js `openChat`)
    let cast = null;
    let castVersion = 0;
    let presentKey = '';         // who the cast was last made with, to know when it is out of date
    let sinceCast = 0;           // frames since the cast was last checked while a reply streams
    let first = 0;               // the place in the chat of the first drawn message
    let items = [];              // one per drawn message, in order
    let ui = blankUi();
    let frame = 0;               // the waiting animation frame, or 0
    let changed = false;         // something other than the newest message's text may differ
    let stuck = true;            // following the newest text
    let holding = false;         // a finger is on the list
    let lastTop = 0;             // where the list was scrolled to when last looked at
    let wasBusy = false;
    let sending = null;          // { text, from } while a sent message waits for SillyTavern to take it
    let stopWatching = null;
    let stopFailures = null;     // ends hearing of a failed reply (st.chat.onFailure)
    let failed = null;           // the last reply's failure, while its note is under the newest message (src/replyFails.js)
    let failedHtml = '';         // that note as it was last put on the page
    let offersAgain = false;     // nothing is being written and no note is up: the newest message, when it is the player's own, offers "Send again"
    let sizeWatch = null;

    const growsByHand = !(win.CSS && win.CSS.supports && win.CSS.supports('field-sizing', 'content'));
    const q = (sel) => root.querySelector(sel);
    const fromHtml = (html) => { const t = root.ownerDocument.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

    // ─── Tools and their drawer ─────────────────────────────────────────────

    let drawerOwner = '';        // the name of the tool whose drawer is open, or ''

    /** The tools that take part. */
    const toolsHere = () => tools;

    /** Calls fn with each tool. One tool failing never stops the view or the other tools. */
    function eachTool(fn) {
        for (const tool of toolsHere()) {
            try { fn(tool); } catch (err) { log.error('[Doom Scroll] a chapter tool failed', err); }
        }
    }

    /** Offers something to each tool in turn until one says it was theirs. */
    function someTool(method, ...args) {
        for (const tool of toolsHere()) {
            if (typeof tool[method] !== 'function') continue;
            try { if (tool[method](...args)) return true; } catch (err) { log.error('[Doom Scroll] a chapter tool failed', err); return true; }
        }
        return false;
    }

    const markDrawerButtons = () => { for (const b of root.querySelectorAll('.ds-ch-head [data-drawer]')) b.setAttribute('aria-expanded', b.dataset.drawer === drawerOwner ? 'true' : 'false'); };

    function closeDrawer() {
        if (!root || !drawerOwner) return false;
        const name = drawerOwner;
        const had = el.drawer.contains(root.ownerDocument.activeElement);
        drawerOwner = '';
        el.drawer.hidden = true;
        el.drawerBody.innerHTML = '';
        delete el.drawer.dataset.tool;
        el.frame.classList.remove('ds-ch-drawer-open');
        markDrawerButtons();
        eachTool((tool) => { if (tool.name === name && tool.drawerClosed) tool.drawerClosed(); });
        if (had) { const btn = root.querySelector(`.ds-ch-head [data-drawer="${name}"]`); if (btn) btn.focus(); }    // back to the button that opened it
        follow();
        return true;
    }

    const drawer = {
        open(name, title = '') {
            if (!root || !name) return null;
            if (drawerOwner && drawerOwner !== name) closeDrawer();
            const fresh = drawerOwner !== name;
            drawerOwner = name;
            el.drawerTitle.textContent = title;
            el.drawer.setAttribute('aria-label', title);
            el.drawer.dataset.tool = name;
            el.drawer.hidden = false;
            el.frame.classList.add('ds-ch-drawer-open');
            markDrawerButtons();
            if (fresh) { el.drawerBody.innerHTML = ''; el.drawerBody.scrollTop = 0; el.drawer.focus({ preventScroll: true }); }
            follow();
            return el.drawerBody;
        },
        close: () => closeDrawer(),
        owner: () => drawerOwner,
        body: () => (root && drawerOwner ? el.drawerBody : null),
    };

    // ─── The cast ───────────────────────────────────────────────────────────

    const idsOf = (list) => list.map(c => c.id).join(' ');

    /** Who the chat's text has named so far: the cast its coloured lines are matched against. */
    const presentHere = () => presence(now.library, [], chat.messages());

    /** Whose a message's unmarked text is: the message's own name, as SillyTavern keeps it. */
    const teller = (m) => tellerOf(m);

    function castFrom(current) {
        now = current;
        const present = presentHere();
        presentKey = idsOf(present);
        cast = makeCast(now.library, now.players, present);
        castVersion++;
    }

    /**
     * With lines written in a speaker's colour, whose colour is whose depends on who
     * the text has named so far. Keeps the cast up with that; answers whether
     * it changed.
     */
    function recast() {
        sinceCast = 0;
        const present = presentHere();    // a chat may hold marks of either kind, so who it names is always kept up
        const key = idsOf(present);
        if (key === presentKey) return false;
        presentKey = key;
        cast = makeCast(now.library, now.players, present);
        castVersion++;
        return true;
    }

    // ─── Drawing ────────────────────────────────────────────────────────────

    /** What a message's own element depends on: change it and the whole element is made again. */
    function shapeOf(m, i) {
        if (ui.editing === i) return 'editing';
        const kind = kindOf(m);
        if (kind !== 'own') return `${kind}|${thoughtsOf(m) ? 't' : ''}`;
        const look = ownLook(m, cast);
        return `own|${look.name}|${look.color}|${look.picture}`;
    }

    /** The buttons the tools put on one message, as markup. */
    function toolFeet(i, kind) {
        let html = '';
        eachTool((tool) => { if (tool.footHtml) html += tool.footHtml({ i, kind, reading: !!reading }) || ''; });
        return html;
    }

    /** What the tools put behind one message's ⋯, as markup. */
    function toolMore(i, kind) {
        let html = '';
        eachTool((tool) => { if (tool.moreHtml) html += tool.moreHtml({ i, kind, reading: !!reading }) || ''; });
        return html;
    }

    /**
     * What the tools put before and after one message's words (DES's extras: a roll's box, the scene header), as
     * markup. A tool's `extrasHtml({ i, kind, m, last, streaming })` answers `{ before, after }`, either ''.
     */
    function toolExtras(i, m, n, streaming) {
        const out = { before: '', after: '' };
        if (reading) return out;
        const kind = kindOf(m);
        eachTool((tool) => {
            if (!tool.extrasHtml) return;
            const got = tool.extrasHtml({ i, kind, m, last: i === n - 1, streaming }) || {};
            out.before += got.before || '';
            out.after += got.after || '';
        });
        return out;
    }

    const footState = (i, m, n) => ({ i, kind: kindOf(m), last: i === n - 1, open: ui.open === i, confirming: ui.confirming === i, below: n - 1 - i, canSwipe: chat.canSwipe(), versions: versionsOf(m), locked: !!reading, tools: toolFeet(i, kindOf(m)), more: ui.open === i && !reading ? toolMore(i, kindOf(m)) : '', again: offersAgain && i === n - 1 });

    /** A drawn message's record, with what was last put on the page for it. */
    function stamp(item, m, i, parts, streaming, foot) {
        item.m = m;
        item.i = i;
        item.shape = shapeOf(m, i);
        item.text = shownText(m);
        item.version = m.swipe_id;
        item.versions = Array.isArray(m.swipes) ? m.swipes.length : 0;
        item.thoughts = thoughtsOf(m);
        item.streaming = streaming;
        item.cast = castVersion;
        item.parts = parts ? parts.map(p => ({ key: p.key, text: p.text })) : [];
        item.foot = foot;
        return item;
    }

    function build(m, i, n, streaming) {
        if (ui.editing === i) return stamp({ el: fromHtml(editHtml(m, i)) }, m, i, null, streaming, '');
        const parts = partsOf(m, cast, { streaming, teller: teller(m) });
        const state = footState(i, m, n);
        const extras = toolExtras(i, m, n, streaming);
        const item = stamp({ el: fromHtml(messageHtml(m, i, cast, { ...state, streaming, parts, ...extras })) }, m, i, parts, streaming, footHtml(state));
        item.extras = extras;
        return item;
    }

    /** Puts a message's blocks on the page, touching only those that differ from what is there. */
    function drawParts(item, parts) {
        const body = item.el.classList.contains('ds-msg-body') ? item.el : item.el.querySelector('.ds-msg-body');
        const before = item.parts;
        for (let k = 0; k < parts.length; k++) {
            const p = parts[k];
            if (k >= before.length) { body.insertAdjacentHTML('beforeend', p.html); continue; }
            const node = body.children[k];
            if (before[k].key !== p.key) node.outerHTML = p.html;
            else if (before[k].text !== p.text) (node.classList.contains('ds-txt') ? node : node.querySelector('.ds-txt')).innerHTML = p.text;
        }
        while (body.children.length > parts.length) body.lastElementChild.remove();
        item.parts = parts.map(p => ({ key: p.key, text: p.text }));
    }

    /** Brings one drawn message up to date. Answers whether anything on the page changed. */
    function refresh(item, m, i, n, streaming, { footToo = true } = {}) {
        if (item.m !== m || item.i !== i || item.shape !== shapeOf(m, i)) {
            const next = build(m, i, n, streaming);
            item.el.replaceWith(next.el);
            Object.assign(item, next);
            return true;
        }
        if (ui.editing === i) return false;    // the edit box is the player's; leave it be
        let touched = false;
        const text = shownText(m);
        const versions = Array.isArray(m.swipes) ? m.swipes.length : 0;
        if (item.text !== text || item.streaming !== streaming || item.version !== m.swipe_id || item.versions !== versions || item.cast !== castVersion) {
            drawParts(item, partsOf(m, cast, { streaming, teller: teller(m) }));
            item.text = text;
            item.streaming = streaming;
            item.version = m.swipe_id;
            item.versions = versions;
            item.cast = castVersion;
            touched = true;
        }
        const thoughts = thoughtsOf(m);
        if (item.thoughts !== thoughts) {
            const box = item.el.querySelector('.ds-thoughts-text');
            if (box) box.textContent = thoughts;
            item.thoughts = thoughts;
            touched = true;
        }
        if (footToo && kindOf(m) !== 'own') {
            const extras = toolExtras(i, m, n, streaming);
            const was = item.extras || { before: '', after: '' };
            for (const where of ['before', 'after']) {
                if (was[where] === extras[where]) continue;
                const holder = item.el.querySelector(`:scope > .ds-msg-${where}`);
                if (holder) holder.innerHTML = extras[where];
                touched = true;
            }
            item.extras = extras;
        }
        if (footToo) {
            const foot = footHtml(footState(i, m, n));
            if (item.foot !== foot) {
                const holder = item.el.querySelector('.ds-msg-foot');
                if (holder) holder.innerHTML = foot;
                item.foot = foot;
                touched = true;
            }
        }
        return touched;
    }

    /** Whether the newest message is a reply still being written. */
    const writing = (list, busy) => busy && list.length > 0 && !list[list.length - 1].is_user;

    /**
     * How the last reply failed, when it did and the chat still stands as it
     * left it (src/replyFails.js, through `st.chat.failure`). A finished
     * chapter has no replies to fail.
     */
    const failureNow = () => (!reading && typeof chat.failure === 'function' ? chat.failure() : null);

    /** One pass over the drawn messages: add, drop and rewrite whatever differs from SillyTavern's list. */
    function reconcile() {
        recast();
        const list = chat.messages();
        const n = list.length;
        const busy = chat.busy();
        // A reply that failed leaves a note under the newest message. A message that was never sent is told of over
        // the message box instead (`send`), where its words are again.
        const fail = busy || sending ? null : failureNow();
        failed = fail && fail.kind !== 'unsent' ? fail : null;
        offersAgain = !reading && !busy && !sending && !failed;
        if (first > n) first = Math.max(0, n - PAGE);
        if (sending && list.slice(sending.from).some(m => m.is_user)) el.sending.innerHTML = '';    // SillyTavern has the message now; it is drawn from the list
        const want = n - first;
        const live = writing(list, busy);
        for (let k = 0; k < want; k++) {
            const i = first + k;
            const streaming = live && i === n - 1;
            if (k < items.length) refresh(items[k], list[i], i, n, streaming);
            else { const item = build(list[i], i, n, streaming); el.messages.appendChild(item.el); items.push(item); }
        }
        while (items.length > want) items.pop().el.remove();
        if (!reading && stuck && !holding && items.length > MOST) {
            for (const gone of items.splice(0, items.length - KEEP)) gone.el.remove();
            first = n - items.length;
        }
        el.earlier.hidden = first === 0;
        el.none.hidden = n > 0 || busy || !!sending;
        el.waiting.hidden = !(busy || sending) || live;
        if (el.failed) {
            const note = failed ? failNoteHtml(failed, { canSwipe: chat.canSwipe() }) : '';
            if (note !== failedHtml) { el.failed.innerHTML = note; failedHtml = note; }    // only when it differs, so its Details stay open while they are read
        }
        if (reading) {
            const more = chat.hasMore();
            el.later.hidden = !more;
            el.shown.hidden = !more;
            if (more) el.shown.textContent = readProgress(n, chat.total());
        }
        if (busy !== wasBusy) {
            el.send.hidden = busy;
            el.stop.hidden = !busy;
            el.list.classList.toggle('ds-ch-busy', busy);
            wasBusy = busy;
        }
    }

    const follow = () => { if (el && !reading && stuck && !holding) { el.scroll.scrollTop = el.scroll.scrollHeight; lastTop = el.scroll.scrollTop; } };    // a chapter being read stays where its reader is

    function tick() {
        frame = 0;
        if (!root) return;
        const list = chat.messages();
        const n = list.length;
        const busy = chat.busy();
        const newest = items[items.length - 1];
        const sameShape = !changed && busy === wasBusy && n - first === items.length && (!newest || newest.m === list[n - 1]);
        changed = false;
        if (!sameShape || (busy && ++sinceCast >= RECAST_EVERY && recast())) { reconcile(); follow(); } else if (newest && refresh(newest, list[n - 1], n - 1, n, writing(list, busy), { footToo: false })) follow();
        if (busy || sending) frame = win.requestAnimationFrame(tick);
    }

    /** Brings the page up to date now: for what the player just pressed, which should answer at once. */
    function redraw() {
        changed = false;
        reconcile();
        follow();
    }

    /** Asks for a look at the chat on the next frame. `all`: more than the newest message's text may differ. */
    function wake(all = true) {
        if (all) changed = true;
        if (root && !frame) frame = win.requestAnimationFrame(tick);
    }

    // ─── The reader's place ────────────────────────────────────────────────

    /**
     * The reader lets go of the newest text only by moving up themselves,
     * and takes it up again by reaching the bottom. Text growing below them
     * is neither.
     */
    function onScroll() {
        if (!el || holding) return;    // a scroll the browser reports late, after the view has left the page, is nobody's
        const s = el.scroll;
        if (s.scrollHeight - s.scrollTop - s.clientHeight <= NEAR) stuck = true;
        else if (s.scrollTop < lastTop - 1) stuck = false;
        lastTop = s.scrollTop;
        el.latest.hidden = stuck || !!reading;
    }
    const onTouchStart = () => { holding = true; };
    const onTouchEnd = () => { holding = false; onScroll(); };

    /** On phones whose keyboard covers the page instead of shrinking it, makes room for the keyboard. */
    function fit() {
        const vv = win.visualViewport;
        if (!root || !vv) return;
        const covered = win.innerHeight - vv.height - vv.offsetTop;
        root.style.setProperty('--ds-keyboard', covered > 60 ? `${Math.round(covered)}px` : '0px');
        follow();
    }

    /** Where the browser can't size the message box to its text by itself, this does. */
    function grow() {
        el.box.style.height = 'auto';
        if (el.box.value) el.box.style.height = `${el.box.scrollHeight + 2}px`;
    }
    const setBox = (text) => { el.box.value = text; if (growsByHand) grow(); };

    function showError(text) {
        el.error.textContent = text;
        el.error.hidden = !text;
    }

    // ─── What the player does ──────────────────────────────────────────────

    async function send() {
        if (reading || chat.busy() || sending) return;
        const text = el.box.value;
        showError('');
        if (!chat.connected()) { showError(NOT_CONNECTED); return; }
        const chapterId = now.key;
        let out = text;    // what SillyTavern is handed: the player's words, and whatever a tool rides on them (a roll)
        eachTool((tool) => { if (tool.outgoing) { const next = tool.outgoing(out); if (typeof next === 'string') out = next; } });
        sending = { text, from: chat.messages().length };
        setBox('');
        if (out.trim()) el.sending.innerHTML = sendingHtml(out, st.userName(), cast);
        ui = blankUi();
        stuck = true;
        el.latest.hidden = true;
        follow();
        wake();
        let taken = false;
        try { taken = await chat.send(out); } catch (err) { log.error('[Doom Scroll] sending failed', err); }
        sending = null;
        eachTool((tool) => { if (tool.sent) tool.sent(taken); });
        if (!root || !now || now.key !== chapterId) {    // the view moved on while the reply was written
            if (!taken) drafts.set(chapterId, text);
            return;
        }
        el.sending.innerHTML = '';
        if (!taken) {
            setBox(text);
            const fail = failureNow();
            showError(fail && fail.kind === 'unsent' ? unsentText(fail) : NOT_TAKEN);
        }
        wake();
    }

    /** Runs something SillyTavern does to the chat, and keeps the page in step while it runs. */
    async function act(fn, { toBottom = false } = {}) {
        if (reading) return;
        if (chat.busy() || sending) { showError(BUSY); return; }
        showError('');
        ui = blankUi();
        if (toBottom) { stuck = true; el.latest.hidden = true; }
        const done = fn();
        wake();
        try { await done; } catch (err) {
            log.error('[Doom Scroll] the chapter view', err);
            if (!failureNow()) showError('That didn\'t work. Nothing was changed; try again.');    // a reply that failed says so itself, under the newest message
        }
        wake();
    }

    /**
     * Asks again for a reply that failed, or that the newest message never
     * got. `how` is what the failed reply left to do (src/replyFailScreens.js
     * `waysOf`). The player's message is in the chat already and is never
     * added a second time: asking for a reply with nothing in the box is
     * SillyTavern's own way of asking for one.
     */
    function retry(how) {
        if (reading) return;
        if (!chat.connected()) { showError(NOT_CONNECTED_AGAIN); return; }
        const ask = how === 'continue' ? () => chat.continueReply()
            : how === 'regenerate' ? () => chat.regenerate()
                : how === 'swipe' ? () => chat.swipe('right')
                    : () => chat.send('');
        act(ask, { toBottom: true });
    }

    function showEarlier() {
        const s = el.scroll;
        const height = s.scrollHeight;
        const top = s.scrollTop;
        const list = chat.messages();
        const from = Math.max(0, first - PAGE);
        const added = [];
        const holder = root.ownerDocument.createDocumentFragment();
        for (let i = from; i < first && i < list.length; i++) {
            const item = build(list[i], i, list.length, false);
            holder.appendChild(item.el);
            added.push(item);
        }
        el.messages.prepend(holder);
        items = [...added, ...items];
        first = from;
        el.earlier.hidden = first === 0;
        s.scrollTop = top + (s.scrollHeight - height);    // what was being read stays where it was
        lastTop = s.scrollTop;
        onScroll();
    }

    function openEdit(i) {
        if (reading) return;
        if (chat.busy() || sending) { showError(BUSY); return; }
        showError('');
        ui = { ...blankUi(), editing: i };
        reconcile();
        const box = root.querySelector('.ds-ch-editbox');
        if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
    }

    function click(action, btn) {
        if (!root) return false;
        if (!action.startsWith('chapter-')) return someTool('click', action, btn);
        if (action === 'chapter-drawer-close') { closeDrawer(); return true; }
        const i = Number(btn.dataset.i);
        switch (action) {
            case 'chapter-own-screen': ownScreen(); break;
            case 'chapter-stop': chat.stop(); wake(); break;
            case 'chapter-latest': stuck = true; el.latest.hidden = true; follow(); break;
            case 'chapter-earlier': showEarlier(); break;
            case 'chapter-options': {
                if (!el.options) break;
                const open = el.options.hidden;
                el.options.hidden = !open;
                btn.setAttribute('aria-expanded', open ? 'true' : 'false');
                break;
            }
            case 'chapter-tools': ui = { ...blankUi(), open: ui.open === i ? -1 : i }; redraw(); break;
            case 'chapter-edit': openEdit(i); break;
            case 'chapter-edit-cancel': ui = blankUi(); redraw(); break;
            case 'chapter-delete-ask': ui = { ...blankUi(), confirming: i }; redraw(); break;
            case 'chapter-delete-no': ui = blankUi(); redraw(); break;
            case 'chapter-delete-yes': act(() => (typeof chat.removeFrom === 'function' ? chat.removeFrom(i) : chat.remove(i))); break;    // the message and every message under it
            case 'chapter-regenerate': act(() => chat.regenerate(), { toBottom: true }); break;
            case 'chapter-continue': act(() => chat.continueReply(), { toBottom: true }); break;
            case 'chapter-swipe': act(() => chat.swipe(btn.dataset.way === 'left' ? 'left' : 'right'), { toBottom: true }); break;
            case 'chapter-again': retry('again'); break;
            case 'chapter-retry': retry(btn.dataset.how || 'again'); break;
            case 'chapter-fail-dismiss': if (typeof chat.forgetFailure === 'function') chat.forgetFailure(); redraw(); break;
            default: return false;
        }
        return true;
    }

    function submit(action, form) {
        if (!root) return false;
        if (!action.startsWith('chapter-')) return someTool('submit', action, form);
        if (reading) return true;
        if (action === 'chapter-send') send();
        else if (action === 'chapter-edit-save') {
            const i = Number(form.dataset.i);
            const text = String(new FormData(form).get('text') ?? '');
            act(() => chat.edit(i, text));
        } else return false;
        return true;
    }

    /** Rows or cards, chosen in DES's settings: only the styles differ, so nothing is drawn again. */
    function setLook(value) {
        const chosen = normalizeLook(value);
        looks.set(chosen);
        if (el && el.frame) { for (const one of LOOKS) el.frame.classList.toggle(`ds-look-${one}`, one === chosen); follow(); }
    }

    /** A choice in the options changed. */
    function change(input) {
        if (!root) return false;
        if (someTool('change', input)) return true;
        if (!input.checked) return false;
        if (input.dataset.action === 'chapter-look') {
            const chosen = normalizeLook(input.value);
            looks.set(chosen);
            for (const one of LOOKS) el.frame.classList.toggle(`ds-look-${one}`, one === chosen);    // only the styles differ: nothing is drawn again
            follow();
            return true;
        }
        return false;
    }

    function onKey(e) {
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !chat.sendsOnEnter()) return;
        e.preventDefault();
        send();
    }

    /**
     * The phone's Back (src/phoneBack.js) closes the nearest thing that is open here: a tool's page or sheet,
     * the drawer, an edit, a question, the options. It never stops a reply. False: nothing was open.
     */
    function back() {
        if (!root) return false;
        if (someTool('escape')) return true;
        if (closeDrawer()) return true;
        if (ui.editing >= 0 || ui.confirming >= 0 || ui.open >= 0) { ui = blankUi(); redraw(); return true; }
        return false;
    }

    /** Escape here undoes the nearest thing: what Back closes, then a reply being written. False: nothing to undo. */
    function escape() {
        if (!root) return false;
        if (back()) return true;
        if (chat.busy()) { chat.stop(); wake(); return true; }
        return !!el.box && root.ownerDocument.activeElement === el.box;    // Escape while writing never closes the app
    }

    // ─── On and off the page ───────────────────────────────────────────────

    /** Takes up the open chat again, with the characters as DES knows them now (`current` from index.js `openChat`). */
    function renew(current) {
        if (!root) return;
        if (!current) { if (recast()) wake(); return; }    // only who the chat names may have changed
        castFrom(current);
        eachTool((tool) => { if (tool.renew) tool.renew(now); });
        wake();
    }

    function unmount() {
        if (!root) return;
        eachTool((tool) => { if (tool.unmount) tool.unmount(); });
        drawerOwner = '';
        if (now && el && el.box) drafts.set(now.key, el.box.value);
        if (frame) win.cancelAnimationFrame(frame);
        frame = 0;
        if (stopWatching) stopWatching();
        if (stopFailures) stopFailures();
        if (sizeWatch) sizeWatch.disconnect();
        if (win.visualViewport) { win.visualViewport.removeEventListener('resize', fit); win.visualViewport.removeEventListener('scroll', fit); }
        if (el && el.scroll) {    // the browser may still have a scroll to report for a list that is about to go
            el.scroll.removeEventListener('scroll', onScroll);
            el.scroll.removeEventListener('touchstart', onTouchStart);
            el.scroll.removeEventListener('touchend', onTouchEnd);
            el.scroll.removeEventListener('touchcancel', onTouchEnd);
        }
        root.querySelector('.ds-chapter')?.remove();
        root.classList.remove('ds-root-chapter');
        root.style.removeProperty('--ds-keyboard');
        root = null;
        el = null;
        now = null;
        items = [];
        stopWatching = null;
        stopFailures = null;
        failed = null;
        failedHtml = '';
        sizeWatch = null;
    }

    /**
     * Shows SillyTavern's open chat on the given element.
     * @param {Element} target
     * @param {{ key: string, name: string, file: string, library: object, players: object[] }} current  index.js `openChat`
     */
    function mount(target, current) {
        if (!current) { unmount(); return false; }
        if (root === target && now && now.key === current.key && target.querySelector('.ds-chapter')) { renew(current); return true; }
        unmount();
        root = target;
        castFrom(current);
        ui = blankUi();
        root.classList.add('ds-root-chapter');
        let heads = '';
        eachTool((tool) => { if (tool.headHtml) heads += tool.headHtml(now, { reading: !!reading }) || ''; });
        root.innerHTML = chapterFrame(now, { draft: drafts.get(now.key) || '', look: normalizeLook(looks.get()), tools: heads });
        el = {
            frame: q('.ds-chapter'), scroll: q('.ds-ch-scroll'), list: q('.ds-ch-list'), messages: q('.ds-ch-messages'), earlier: q('.ds-ch-earlier'), none: q('.ds-ch-none'),
            sending: q('.ds-ch-sending'), waiting: q('.ds-ch-waiting'), failed: q('.ds-ch-failed'), latest: q('.ds-ch-latest'), error: q('.ds-ch-error'),
            box: q('.ds-ch-box'), send: q('.ds-ch-send'), stop: q('.ds-ch-stop'), options: q('.ds-ch-options'), menu: q('.ds-ch-menu'),
            later: q('.ds-ch-later'), shown: q('.ds-ch-shown'),
            drawer: q('.ds-ch-drawer'), drawerTitle: q('.ds-ch-drawer-title'), drawerBody: q('.ds-ch-drawer-body'),
        };
        drawerOwner = '';
        first = Math.max(0, chat.messages().length - PAGE);
        items = [];
        stuck = !reading;
        holding = false;
        lastTop = 0;
        wasBusy = false;
        changed = false;
        failed = null;
        failedHtml = '';
        reconcile();
        follow();
        el.scroll.addEventListener('scroll', onScroll, { passive: true });
        el.scroll.addEventListener('touchstart', onTouchStart, { passive: true });
        el.scroll.addEventListener('touchend', onTouchEnd, { passive: true });
        el.scroll.addEventListener('touchcancel', onTouchEnd, { passive: true });
        if (el.box) {
            el.box.addEventListener('keydown', onKey);
            if (growsByHand) { el.box.addEventListener('input', grow); grow(); }
        }
        stopWatching = chat.watch((what, ...details) => {
            const whole = what !== 'STREAM_TOKEN_RECEIVED';
            wake(whole);
            if (whole) eachTool((tool) => { if (tool.heard) tool.heard(what, ...details); });
        });
        // A failed reply's note may have more to say a moment after the reply ended (what the request was answered is read late).
        if (!reading && typeof chat.onFailure === 'function') stopFailures = chat.onFailure(() => wake());
        if (el.failed) el.failed.addEventListener('toggle', follow, true);    // its Details, opened at the end of the chat, are brought into view (a toggle does not bubble: heard on its way down)
        if (win.ResizeObserver) { sizeWatch = new win.ResizeObserver(follow); sizeWatch.observe(el.scroll); }
        if (win.visualViewport) { win.visualViewport.addEventListener('resize', fit); win.visualViewport.addEventListener('scroll', fit); fit(); }
        if (chat.busy()) wake();
        const ctx = { reading: !!reading, chat, drawer, redraw: () => wake() };
        eachTool((tool) => { if (tool.mount) tool.mount(el.frame, now, ctx); });
        return true;
    }

    return {
        mount,
        unmount,
        /** The characters DES knows changed, or the chat's text named someone new. */
        renew,
        mounted: () => !!root,
        /** The key of the chat on the page, or ''. */
        chatKey: () => (now ? now.key : ''),
        click,
        submit,
        change,
        escape,
        back,
        setLook,
    };
}
