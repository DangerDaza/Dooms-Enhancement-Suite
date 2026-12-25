/**
 * Cast View on the page: who is in the scene, as portrait cards beside
 * the chat (a row of faces above the message box on a narrow screen),
 * kept in step with the chat while it is written. The only Cast View
 * file that touches the page; src/castViewScreens.js is its markup and
 * src/castKeeper.js answers who is here and does what its buttons ask.
 *
 * It is one of the chapter view's tools (src/chapterView.js `tools`): a
 * button in the chapter's header, and a panel of its own inside the
 * chapter's frame. It doesn't use the tools' shared drawer: it stays up
 * beside the chat while another tool has the drawer.
 *
 * On a narrow screen the same panel is also a page of its own: a swipe
 * from the left brings it in over the chat, the whole screen, to be
 * scrolled through (`full`). It is the left of the two side pages
 * (src/sidePages.js, which does the sliding); here it is only told to
 * make itself whole (`showFull`) and that it has gone (`hideFull`). The
 * panel is not drawn a second time for it: the same element is marked
 * (`ds-side` on it, `data-cv-full` on the chapter's frame) and
 * cast-view.css lays it out as a page, where each card also says what
 * the tracker last said of its character.
 *
 * How it stays light:
 * - While a reply is written it looks at the chat a few times a second,
 *   by the clock, not on every word. It keeps no listener of its own on
 *   the chat: the chapter view's one watcher tells it (`heard`).
 * - A card that is still the same card is never drawn again: its picture,
 *   the word on it and its ring are changed in place, so a face doesn't
 *   blink when its mood changes.
 * - While someone types in the "Bring someone in" box only the list under
 *   the box is replaced, so a phone keeps its keyboard. The scene's sheet
 *   is two parts for the same reason: what the scene is like changes with
 *   every reply, and the tick boxes under it only when one is ticked.
 */

import { panelHtml, toggleHtml, cardOf, countText, wasText, detailHtml, manageHtml, manageBodyHtml, sceneHtml, sceneLabel, sceneSheetHtml, sceneFactsHtml, sceneSetupHtml } from './castViewScreens.js';

/** How often the chat is looked at while a reply is being written, in milliseconds. */
export const LIVE_EVERY = 250;

/** How many more looks follow a reply being asked for, before SillyTavern says it is writing one: it runs its own steps first. */
const LOOKS_AFTER_ASKING = 8;
/** From this width a sheet's box is typed in at once; under it a phone's keyboard would cover the sheet it had just opened. */
const WIDE = '(min-width: 1000px)';
const NOT_SAVED = 'That could not be saved. Nothing was changed; try again.';

/**
 * @param {object} deps
 * @param {object} deps.keeper  src/castKeeper.js
 * @param {object} deps.play    src/play.js
 * @param {{ get(): boolean | null, set(open: boolean): void }} [deps.place]  whether the panel is unfolded, kept for this device
 * @param {object|null} [deps.pages]  src/sidePages.js: the pages that slide in from the sides. With it, Cast View is the left one
 * @param {Window} [deps.win]
 */
export function makeCastView({ keeper, play, place = null, pages = null, win = globalThis.window, log = console }) {
    let unfolded = true;
    const folds = place || { get: () => unfolded, set: (v) => { unfolded = v; } };
    const isOpen = () => folds.get() !== false;

    let frame = null;        // the chapter's frame while this is on it
    let aside = null;
    let el = null;
    let chat = null;         // the chat being shown
    let reading = null;      // the finished chapter's record while one is read
    let sheet = null;        // null | { kind: 'detail', key } | { kind: 'manage', find } | { kind: 'scene' }
    let sheetHtml = '';
    let bodyHtml = '';
    let sceneDrawn = null;   // what stands in the scene's button
    let factsDrawn = '';     // the two parts of the scene's sheet
    let setupDrawn = '';
    let wasOpen = false;     // those here earlier are unfolded
    let error = '';
    let busy = false;        // something asked for is being saved
    let drawn = false;       // the cards have been drawn once: a card added later is an arrival
    let seen = 0;            // how many messages the chat had when the cards were last drawn
    let frameAsk = 0;
    let timer = 0;
    let owed = 0;            // looks still to come after a reply was asked for
    let readList = null;
    let full = false;        // the panel is the whole-screen page just now
    const toldOn = new WeakMap();    // card → what it says the tracker said, as it was last drawn

    const fromHtml = (html) => { const t = aside.ownerDocument.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
    const record = () => reading || play.current();

    /** Who is here, for what is on the page: the chapter in play, or the finished one being read. */
    function listNow() {
        if (!reading) return keeper.list();
        if (!readList) readList = keeper.listRead(reading, typeof chat.all === 'function' ? chat.all() : chat.messages());
        return readList;
    }

    // ─── Drawing ────────────────────────────────────────────────────────────

    function patch(node, c) {
        const img = node.querySelector('img');
        if (img && img.getAttribute('src') !== c.picture) img.setAttribute('src', c.picture);
        const tag = node.querySelector('.ds-cv-tag');
        if (tag.textContent !== c.tag) { tag.textContent = c.tag; tag.hidden = !c.tag; }
        node.classList.toggle('ds-cv-speaking', c.speaking);
        node.classList.toggle('ds-cv-arriving', c.arriving);
        const label = `${c.name}${c.tag ? `, ${c.tag.toLowerCase()}` : ''}`;
        if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
        const bars = node.querySelector('.ds-cv-vitals');
        if (bars && bars.innerHTML !== c.vitals) bars.innerHTML = c.vitals;
        if ((toldOn.get(node) || '') !== c.told) {
            const told = node.querySelector('.ds-cv-told');
            if (told) told.innerHTML = c.told;
            toldOn.set(node, c.told);
        }
    }

    /** Brings a row of cards up to the list: adds, moves, changes and drops only what differs. */
    function reconcile(holder, cards, { arrivals = false } = {}) {
        const have = new Map();
        for (const node of holder.children) have.set(node.dataset.key, node);
        let at = holder.firstElementChild;
        for (const c of cards) {
            let node = have.get(c.key);
            have.delete(c.key);
            if (node && node.dataset.sig !== c.sig) {
                const fresh = fromHtml(c.html);
                node.replaceWith(fresh);
                if (at === node) at = fresh;
                node = fresh;
                toldOn.set(node, c.told);
            } else if (!node) {
                node = fromHtml(c.html);
                toldOn.set(node, c.told);
                if (arrivals) node.classList.add('ds-cv-new');
            } else patch(node, c);
            node.dataset.sig = c.sig;
            if (node === at) at = at.nextElementSibling; else holder.insertBefore(node, at);
        }
        for (const node of have.values()) node.remove();
    }

    function whereOf(list, key) {
        for (const [where, entries] of [['here', list.here], ['was', list.earlier], ['hidden', list.hidden]]) {
            const e = entries.find(x => x.key === key);
            if (e) return { e, where };
        }
        return null;
    }

    /** Replaces the tick boxes of the scene's sheet, and puts the key focus back on the one that had it. */
    function swapSetup(html) {
        const part = el.sheet.querySelector('.ds-cv-scene-setup');
        if (!part) return;
        const had = part.contains(aside.ownerDocument.activeElement) ? aside.ownerDocument.activeElement : null;
        const mark = had && had.matches('input[data-action]') ? [had.dataset.action, had.dataset.kind || '', had.value] : null;
        part.innerHTML = html;
        if (!mark) return;
        const again = [...part.querySelectorAll('input[data-action]')].find(i => i.dataset.action === mark[0] && (i.dataset.kind || '') === mark[1] && i.value === mark[2]);
        if (again) again.focus({ preventScroll: true });
    }

    function setError(line) {
        if (!line) return;
        if ((line.firstElementChild ? line.firstElementChild.textContent : '') === error) return;
        line.innerHTML = error ? '<p class="ds-error" role="alert"></p>' : '';
        if (error) line.firstElementChild.textContent = error;
    }

    function drawSheet(list) {
        const current = record();
        const library = current ? current.library : null;
        const fields = keeper.fields();
        let found = null;
        if (sheet && sheet.kind === 'detail') {
            found = whereOf(list, sheet.key);
            if (!found) sheet = null;    // they are no longer anywhere on the list (the Workshop lost them, the message was deleted)
        }
        if (!sheet) {
            if (!el.sheet.hidden) { el.sheet.hidden = true; el.sheet.innerHTML = ''; }
            sheetHtml = '';
            bodyHtml = '';
        } else if (sheet.kind === 'detail') {
            const html = detailHtml(found.e, { where: found.where, library, fields, reading: !!reading, error, busy });
            if (html !== sheetHtml) { el.sheet.innerHTML = html; sheetHtml = html; bodyHtml = ''; }
            el.sheet.hidden = false;
        } else if (sheet.kind === 'scene') {
            const o = { from: keeper.from(), reading: !!reading, error };
            const facts = sceneFactsHtml(list.scene, fields, o);
            const setup = reading ? '' : sceneSetupHtml(fields, o);
            if (!el.sheet.querySelector('.ds-cv-scene-sheet')) { el.sheet.innerHTML = sceneSheetHtml(list.scene, fields, o); factsDrawn = facts; setupDrawn = setup; } else {
                if (facts !== factsDrawn) { el.sheet.querySelector('.ds-cv-scene-facts').innerHTML = facts; factsDrawn = facts; }
                if (setup !== setupDrawn) { swapSetup(setup); setupDrawn = setup; }
                setError(el.sheet.querySelector('.ds-cv-error'));
            }
            sheetHtml = '';
            bodyHtml = '';
            el.sheet.hidden = false;
        } else {
            const o = { library, query: sheet.find, error, busy };
            const body = manageBodyHtml(list, o);
            if (!el.sheet.querySelector('.ds-cv-manage')) { el.sheet.innerHTML = manageHtml(list, o); bodyHtml = body; } else {
                if (body !== bodyHtml) { el.sheet.querySelector('.ds-cv-manage-body').innerHTML = body; bodyHtml = body; }
                setError(el.sheet.querySelector('.ds-cv-error'));
            }
            sheetHtml = '';
            el.sheet.hidden = false;
        }
        const chosen = sheet && sheet.kind === 'detail' ? sheet.key : '';
        for (const node of aside.querySelectorAll('.ds-cv-card[aria-current]')) if (node.dataset.key !== chosen) node.removeAttribute('aria-current');
        if (chosen) for (const node of aside.querySelectorAll('.ds-cv-card')) if (node.dataset.key === chosen) node.setAttribute('aria-current', 'true');
        for (const btn of aside.querySelectorAll('[data-action="cast-manage"]')) btn.setAttribute('aria-expanded', sheet && sheet.kind === 'manage' ? 'true' : 'false');
        el.scene.setAttribute('aria-expanded', sheet && sheet.kind === 'scene' ? 'true' : 'false');
        aside.classList.toggle('ds-cv-sheet-open', !!sheet);
    }

    function draw() {
        if (!aside) return;
        const list = listNow();
        if (!list) return;
        const count = countText(list, !!reading);
        if (el.count.textContent !== count) el.count.textContent = count;
        const fields = keeper.fields();
        const scene = sceneHtml(list.scene, fields, { from: keeper.from(), reading: !!reading });
        if (scene !== sceneDrawn) {
            el.scene.innerHTML = scene;
            el.scene.setAttribute('aria-label', sceneLabel(list.scene, fields));
            el.scene.classList.toggle('ds-cv-scene-empty', !el.scene.querySelector('.ds-cv-fact'));
            sceneDrawn = scene;
        }
        if (el.badge) {
            const n = String(list.here.length);
            if (el.badge.textContent !== n) el.badge.textContent = n;
            el.badge.hidden = !list.here.length;
        }
        // someone arrives with a new message, a reply being written, or "Bring in"; a whole chat loading at once is not an arrival
        const n = reading ? 0 : chat.messages().length;
        const told = full ? fields.person : null;    // only the whole-screen page has room for what the tracker said of each
        reconcile(el.here, list.here.map(e => cardOf(e, { told })), { arrivals: drawn && Math.abs(n - seen) <= 1 });
        seen = n;
        const was = list.earlier;
        el.wasToggle.hidden = !was.length;
        if (was.length) {
            const text = wasText(was.length);
            if (el.wasToggle.textContent !== text) el.wasToggle.textContent = text;
            el.wasToggle.setAttribute('aria-expanded', wasOpen ? 'true' : 'false');
        }
        el.was.hidden = !was.length || !wasOpen;
        reconcile(el.was, el.was.hidden ? [] : was.map(e => cardOf(e)));
        drawSheet(list);
        drawn = true;
    }

    /** Looks at the chat again on the next frame; while a reply is written, again a moment later. */
    function wake() {
        if (!aside || frameAsk) return;
        frameAsk = win.requestAnimationFrame(() => {
            frameAsk = 0;
            try { draw(); } catch (err) { log.error('[Doom Scroll] Cast View', err); }
            if (chat && (chat.busy() || owed > 0)) later();
        });
    }
    function later() {
        if (!aside || timer) return;
        timer = win.setTimeout(() => { timer = 0; if (owed > 0) owed--; wake(); }, LIVE_EVERY);
    }

    // ─── What the person does ──────────────────────────────────────────────

    function setFolded(open) {
        folds.set(open);
        if (!frame) return;
        frame.dataset.cv = open ? 'open' : 'closed';
        const btn = frame.querySelector('.ds-cv-toggle');
        if (btn) { btn.setAttribute('aria-expanded', open ? 'true' : 'false'); btn.title = open ? 'Hide Cast View' : 'Show Cast View'; }
        if (!open) { sheet = null; error = ''; }
        draw();
    }

    function openSheet(next) {
        sheet = next;
        error = '';
        draw();
        if (next && next.kind === 'manage' && win.matchMedia && win.matchMedia(WIDE).matches) {
            const box = el.sheet.querySelector('.ds-cv-find');
            if (box) box.focus();
        }
    }

    /** Runs something the keeper saves, showing that it is being done and whether it worked. */
    async function run(fn, after) {
        if (busy || reading) return;
        busy = true;
        error = '';
        const was = sheet;    // a sheet opened while this was being saved stays open
        draw();
        let ok = false;
        try { ok = await fn(); } catch (err) { log.error('[Doom Scroll] Cast View', err); }
        busy = false;
        if (!aside) return;
        if (ok) { if (sheet === was) after(ok); } else error = NOT_SAVED;
        draw();
    }

    let vitalEdit = null;    // the way out of a vital's box that is being typed in, for Escape

    /**
     * A vital's number on a sheet becomes a box to type in: Enter or leaving
     * the box saves it (0 to 100), Escape leaves it as it was.
     */
    function editVital(btn) {
        if (busy || reading || typeof keeper.setVital !== 'function') return;
        const key = btn.dataset.key || '';
        const vital = btn.dataset.vital || '';
        const box = win.document.createElement('input');
        box.type = 'number'; box.min = '0'; box.max = '100'; box.step = '1'; box.inputMode = 'numeric';
        box.className = 'ds-cv-vital-input';
        box.setAttribute('aria-label', `${vital}, 0 to 100`);
        box.value = String(parseInt(btn.textContent, 10) || 0);
        let done = false;
        const finish = (save) => {
            if (done) return;
            done = true;
            if (vitalEdit === finish) vitalEdit = null;
            const typed = box.value.trim();
            if (box.isConnected) box.replaceWith(btn);
            if (!save || typed === '' || `${Number(typed)}%` === btn.textContent.trim()) return;
            run(() => keeper.setVital(key, vital, typed), () => {});
        };
        box.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); finish(true); }
            else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); }
        });
        box.addEventListener('blur', () => finish(true));
        vitalEdit = finish;
        btn.replaceWith(box);
        box.focus();
        box.select();
    }

    function click(action, btn) {
        if (!aside || !action.startsWith('cast-')) return false;
        const key = btn.dataset.key || '';
        switch (action) {
            case 'cast-toggle': setFolded(!isOpen()); break;
            case 'cast-card': openSheet(sheet && sheet.kind === 'detail' && sheet.key === key ? null : { kind: 'detail', key }); break;
            case 'cast-sheet-close': openSheet(null); break;
            case 'cast-full-close': if (pages) pages.close(); break;
            case 'cast-manage': openSheet(sheet && sheet.kind === 'manage' ? null : { kind: 'manage', find: '' }); break;
            case 'cast-scene': openSheet(sheet && sheet.kind === 'scene' ? null : { kind: 'scene' }); break;
            case 'cast-earlier': wasOpen = !wasOpen; draw(); break;
            case 'cast-bring': {
                const id = btn.dataset.id || '';
                const fromDetail = !!sheet && sheet.kind === 'detail';
                run(() => keeper.bring(id), () => { sheet = fromDetail ? { kind: 'detail', key: id } : null; });
                break;
            }
            case 'cast-hide': run(() => keeper.hide(key), () => { sheet = null; }); break;
            case 'cast-show': run(() => keeper.show(key), () => {}); break;
            case 'cast-workshop': keeper.workshop(key); break;    // DES's Workshop opens over everything; the sheet stays where it was
            case 'cast-vital': editVital(btn); break;
            case 'cast-tracker-setup': keeper.setup(); break;
            default: return false;
        }
        return true;
    }

    // What the tracker keeps is chosen in DES's tracker editor (`cast-tracker-setup`), so the scene's sheet has no tick boxes here.
    const change = () => false;
    const submit = () => false;

    /** Typing in the "Bring someone in" box narrows the list under it. */
    function onInput(e) {
        const box = e.target.closest && e.target.closest('.ds-cv-find');
        if (!box || !sheet || sheet.kind !== 'manage') return;
        sheet.find = box.value;
        draw();
    }

    /** Escape closes the sheet, then the whole-screen page. False: there was nothing of Cast View's to close. */
    function escape() {
        if (vitalEdit) { vitalEdit(false); return true; }    // Escape in a vital's box leaves the value, and the sheet stays
        if (!aside) return false;
        if (sheet) { openSheet(null); return true; }
        if (full && pages) { pages.close(); return true; }
        return false;
    }

    // ─── The whole screen ──────────────────────────────────────────────────

    /** The page is about to slide in (src/sidePages.js): the panel becomes it, with what the tracker said on each card. */
    function showFull() {
        if (!aside || full) return;
        full = true;
        frame.dataset.cvFull = '';
        aside.classList.add('ds-side');
        aside.dataset.side = 'left';
        draw();
    }

    /** The page has gone from the screen: the panel is the row above the message box again. */
    function hideFull() {
        if (!aside || !full) return;
        full = false;
        delete frame.dataset.cvFull;
        aside.classList.remove('ds-side');
        delete aside.dataset.side;
        sheet = null;    // a sheet that was up on the page does not come down onto the row
        error = '';
        draw();
    }

    /** What src/sidePages.js is handed for the left side. */
    const page = { get el() { return aside; }, ready: () => !!aside, show: showFull, hide: hideFull };

    // ─── On and off the page ───────────────────────────────────────────────

    /**
     * Marks the frame while the message box has the key focus, so the
     * sheet can move the row out of a phone keyboard's way. A mark and not
     * `:has(:focus)` in the sheet: a `:has` on the whole chapter is looked
     * at again for every piece of a reply as it is drawn, which made a
     * phone several times slower at laying the page out.
     */
    function onFocus(event) {
        if (!frame || !event.target || !event.target.matches || !event.target.matches('.ds-ch-box')) return;
        if (event.type === 'focusin') frame.dataset.cvTyping = ''; else delete frame.dataset.cvTyping;
    }

    function unmount() {
        if (!aside) return;
        if (pages) pages.drop('pcp', page);
        full = false;
        if (frame) delete frame.dataset.cvFull;
        if (frameAsk) win.cancelAnimationFrame(frameAsk);
        if (timer) win.clearTimeout(timer);
        frameAsk = 0;
        timer = 0;
        owed = 0;
        aside.removeEventListener('input', onInput);
        if (frame) { frame.removeEventListener('focusin', onFocus); frame.removeEventListener('focusout', onFocus); delete frame.dataset.cvTyping; }
        aside.remove();
        if (frame) delete frame.dataset.cv;
        frame = null;
        aside = null;
        el = null;
        chat = null;
        reading = null;
        readList = null;
        sheet = null;
        sheetHtml = '';
        bodyHtml = '';
        sceneDrawn = null;
        factsDrawn = '';
        setupDrawn = '';
        error = '';
        busy = false;
        drawn = false;
        seen = 0;
    }

    /**
     * Puts the panel into a chapter's frame.
     * @param {Element} target   the chapter's frame (.ds-chapter)
     * @param {object} current   the chapter shown: the one in play, or a finished one's record
     * @param {object} o
     * @param {boolean} [o.reading]  a finished chapter, only read
     * @param {object} o.chat        the chat being shown: SillyTavern's open one, or the finished chapter's (src/readChat.js)
     */
    function mount(target, current, { reading: finished = false, chat: shown } = {}) {
        unmount();
        const main = target.querySelector('.ds-ch-main');
        if (!main || !shown) return;
        frame = target;
        chat = shown;
        reading = finished ? current : null;
        main.insertAdjacentHTML('beforeend', panelHtml({ reading: !!reading }));
        aside = main.querySelector('.ds-cv');
        el = {
            count: aside.querySelector('.ds-cv-count'), here: aside.querySelector('.ds-cv-here'), was: aside.querySelector('.ds-cv-was'),
            wasToggle: aside.querySelector('.ds-cv-was-toggle'), sheet: aside.querySelector('.ds-cv-sheet'), badge: frame.querySelector('.ds-cv-toggle .ds-cv-badge'),
            scene: aside.querySelector('.ds-cv-scene'),
        };
        frame.dataset.cv = isOpen() ? 'open' : 'closed';
        aside.addEventListener('input', onInput);
        frame.addEventListener('focusin', onFocus);
        frame.addEventListener('focusout', onFocus);
        if (pages) pages.put('pcp', page);
        draw();
        if (!reading && chat.busy()) later();
    }

    keeper.onChange(() => { readList = null; wake(); });

    return {
        name: 'cast',
        /** The button for the chapter's header. */
        headHtml: () => toggleHtml(isOpen()),
        mount,
        unmount,
        click,
        submit,
        change,
        /** The chapter in play was read again: the library, the players or what is kept on the chapter may differ. */
        renew: () => wake(),
        escape,
        /**
         * The chat changed (the chapter view's one watcher says so; this tool keeps none of its own). While a
         * reply is written nothing is heard for its words, so the panel looks again by the clock for as long
         * as SillyTavern is busy, and for a moment after a reply is asked for, before it says that it is.
         */
        heard(what) {
            if (!aside || reading) return;
            if (what === 'GENERATION_STARTED') owed = LOOKS_AFTER_ASKING;
            wake();
        },
        mounted: () => !!aside,
        /** Whether the panel is the whole-screen page just now. */
        full: () => full,
    };
}
