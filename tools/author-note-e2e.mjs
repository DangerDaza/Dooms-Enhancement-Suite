#!/usr/bin/env node
/**
 * End-to-end check of saved Author's Notes in a real SillyTavern, with a
 * stand-in model (the same setup as tools/doom-scroll-e2e.mjs).
 *
 * Checks: the Doom button's menu opens the Author's Note window over
 * SillyTavern's own chat screen; what is typed is SillyTavern's own
 * Author's Note for the chat (its metadata and its panel's box); a saved
 * note goes in with a tap and comes out with another; the note is in what
 * the model is asked; a note is saved as a preset and is there in another
 * chat and after a reload; the window works over Doom Scroll; on a phone
 * the Author's Note side panel does the same.
 *
 * Setup:  npm pack sillytavern@1.19.1 && tar xzf sillytavern-*.tgz && (cd package && npm install --omit=dev)
 * Usage:  ST_DIR=/path/to/package node tools/author-note-e2e.mjs [--shots DIR]
 * Exit:   0 = pass, 1 = a check failed
 */
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAME = 'Dooms-Enhancement-Suite';
const ST_DIR = process.env.ST_DIR;
const SHOTS = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
if (!ST_DIR) { console.error('Set ST_DIR to a SillyTavern folder (see the top of this file).'); process.exit(1); }

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sparePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const answers = async (url) => { try { return (await fetch(url)).ok; } catch { return false; } };

function chromium() {
    const require = createRequire(import.meta.url);
    for (const p of [process.env.NODE_PATH, '/opt/node22/lib/node_modules', '/opt/node-tools/node_modules'].filter(Boolean).flatMap(x => x.split(':'))) {
        try { return require(path.join(p, 'playwright')).chromium; } catch { /* next */ }
    }
    return require('playwright').chromium;
}

/** The stand-in model: streams each reply in `replies` a few letters at a time; `fail` answers the next one with an error. */
function standIn() {
    const state = { replies: [], fallback: 'Nothing stirs.', fail: null, requests: 0, aside: '', asked: [] };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', async () => {
            if (req.url.endsWith('/models')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'mock' }] })); return; }
            state.requests++;
            let asked = {};
            try { asked = JSON.parse(body || '{}'); } catch { /* not JSON */ }
            // only a chat reply fails on request: DES's tracker request apart must not take the error meant for it
            if (state.fail && asked.stream) { const f = state.fail; state.fail = null; res.writeHead(f.status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: f.message } })); return; }
            if (asked.stream) state.asked.push(JSON.stringify(asked.messages || asked));
            if (!asked.stream) {    // a request outside the chat (DES asking for its tracker data apart): answered apart, never taking a queued reply
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: state.aside || '' } }] }));
                return;
            }
            const text = state.replies.length ? state.replies.shift() : state.fallback;
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            for (let i = 0; i < text.length; i += 6) {
                res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 6) } }] })}\n\n`);
                await sleep(25);
            }
            res.write('data: [DONE]\n\n');
            res.end();
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ state, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() })));
}

/**
 * A finger: touch events sent through the browser itself (Chromium's Input.dispatchTouchEvent), not made up in the
 * page, so its own scrolling, late clicks and touch-action take part. From Dooms World Engine's test/support/touch.mjs
 * (see docs/from-dwe.md). A finger rests a moment before it lifts: lifted while still moving fast, it is a fling, and
 * for about half a second after one the browser sends no click for a tap.
 */
async function makeFinger(page) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    async function drag(x0, y0, x1, y1, { steps = 10, ms = 22, rest = 140 } = {}) {
        await send('touchStart', [{ x: x0, y: y0, id: 1 }]);
        for (let i = 1; i <= steps; i++) {
            await page.waitForTimeout(ms);
            await send('touchMove', [{ x: Math.round(x0 + (x1 - x0) * i / steps), y: Math.round(y0 + (y1 - y0) * i / steps), id: 1 }]);
        }
        if (rest) await page.waitForTimeout(rest);
        await send('touchEnd', []);
    }
    async function tap(x, y, { held = 30 } = {}) {
        await send('touchStart', [{ x, y, id: 1 }]);
        await page.waitForTimeout(held);
        await send('touchEnd', []);
    }
    async function knock(x, y) {
        for (let i = 0; i < 3; i++) { await tap(x, y); if (i < 2) await page.waitForTimeout(70); }
    }
    return { drag, tap, knock };
}


async function main() {
    const model = await standIn();
    const port = await sparePort();
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'des-an-'));
    const st = spawn(process.execPath, ['server.js', '--port', String(port), '--dataRoot', dataRoot, '--browserLaunchEnabled', 'false', '--listen', 'false'], { cwd: ST_DIR, stdio: 'ignore' });
    const url = `http://127.0.0.1:${port}`;
    let browser = null;
    try {
        for (let i = 0; i < 240 && !await answers(url); i++) await sleep(500);
        const dest = path.join(dataRoot, 'default-user', 'extensions', NAME);
        await mkdir(dest, { recursive: true });
        for (const name of ['index.js', 'manifest.json', 'style.css', 'styles', 'src', 'lib', 'worldpacks', 'template.html', 'settings.html', 'icons', 'icon.png', 'whatsnew.json']) await cp(path.join(ROOT, name), path.join(dest, name), { recursive: true }).catch(() => {});
        const file = path.join(dataRoot, 'default-user', 'settings.json');
        const settings = JSON.parse(await readFile(file, 'utf8'));
        settings.firstRun = false;
        settings.main_api = 'openai';
        settings.oai_settings = { ...settings.oai_settings, chat_completion_source: 'custom', custom_url: model.url, custom_model: 'mock', stream_openai: true };
        settings.power_user = { ...settings.power_user, auto_connect: true };
        await writeFile(file, JSON.stringify(settings, null, 4));

        browser = await chromium().launch();
        const errors = [];
        const ready = async (pg) => {
            pg.on('pageerror', (e) => errors.push(String(e)));
            pg.on('console', (m) => { const t = m.text(); if (/Author's Note/.test(t) || (m.type() === 'error' && !/favicon|404/.test(t))) console.log('  [page]', m.type(), t.slice(0, 400)); });
            await pg.goto(url);
            await pg.waitForFunction(() => !document.getElementById('preloader') && window.SillyTavern, null, { timeout: 120000 });
            await pg.waitForSelector('#dooms-settings-fab', { state: 'attached', timeout: 60000 });
            await sleep(1500);
            await pg.evaluate(() => document.getElementById('dooms-whats-new')?.remove());
        };
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: SHOTS ? 2 : 1 });
        await ready(page);
        for (let i = 0; i < 40 && await page.evaluate(() => SillyTavern.getContext().onlineStatus === 'no_connection'); i++) {
            if (i === 6) await page.evaluate(() => document.getElementById('api_button_openai')?.click());
            await sleep(250);
        }
        await page.evaluate(async () => {
            const c = SillyTavern.getContext();
            const fd = new FormData();
            fd.append('ch_name', 'Storyteller'); fd.append('first_mes', 'The tavern is quiet.'); fd.append('description', 'A narrator.');
            fd.append('avatar', new Blob([], { type: 'image/png' }), '');
            await fetch('/api/characters/create', { method: 'POST', headers: { 'X-CSRF-Token': c.getRequestHeaders()['X-CSRF-Token'] }, body: fd });
            await c.getCharacters();
            await c.selectCharacterById(c.characters.findIndex(x => x.name === 'Storyteller'));
        });
        await page.waitForFunction(() => SillyTavern.getContext().chat.length > 0);
        await sleep(800);
        await page.evaluate(() => document.getElementById('dooms-whats-new')?.remove());

        const note = (pg) => pg.evaluate(() => ({ meta: SillyTavern.getContext().chatMetadata.note_prompt ?? '', box: document.getElementById('extension_floating_prompt')?.value ?? null }));
        const openFromMenu = async (pg) => {
            await pg.evaluate(() => document.getElementById('dooms-fab-settings').click());
            await pg.waitForSelector('#dooms-settings-fab .dooms-fab-menu.open [data-action="author-note"]', { timeout: 5000 });
            await pg.evaluate(() => document.querySelector('#dooms-settings-fab [data-action="author-note"]').click());
            await pg.waitForSelector('#dooms-author-note .dooms-an [data-an-note]', { timeout: 10000 });
        };
        const W = '#dooms-author-note';

        // Over SillyTavern's own chat screen: the menu's line opens the window, with the starting preset.
        await openFromMenu(page);
        assert.equal(await page.locator(`${W} .dooms-an-preset`).count(), 1, 'the list starts with one saved note');
        assert.match(await page.locator(`${W} .dooms-an-preset`).innerText(), /Do not parrot the user\./);
        assert.equal(await page.inputValue(`${W} [data-an-note]`), '', 'a new chat has no note');
        console.log("ok  the Doom button's menu opens the window over SillyTavern's own chat");

        // Typing is SillyTavern's own Author's Note: its metadata and its panel's box.
        await page.fill(`${W} [data-an-note]`, 'Keep it grim.');
        await page.waitForFunction(() => SillyTavern.getContext().chatMetadata.note_prompt === 'Keep it grim.', null, { timeout: 5000 });
        assert.deepEqual(await note(page), { meta: 'Keep it grim.', box: 'Keep it grim.' }, "what is typed is in the chat's metadata and in SillyTavern's own box");
        // A saved note goes in as its own line, and comes back out.
        await page.click(`${W} [data-action="an-use"]`);
        assert.deepEqual(await note(page), { meta: 'Keep it grim.\nDo not parrot the user.', box: 'Keep it grim.\nDo not parrot the user.' });
        assert.match(await page.locator(`${W} [data-action="an-use"]`).innerText(), /In the note/);
        assert.equal(await page.inputValue(`${W} [data-an-note]`), 'Keep it grim.\nDo not parrot the user.');
        await page.click(`${W} [data-action="an-use"]`);
        assert.deepEqual(await note(page), { meta: 'Keep it grim.', box: 'Keep it grim.' }, 'a second tap takes the line out and leaves the rest');
        await page.click(`${W} [data-action="an-use"]`);
        console.log('ok  typing and Use write SillyTavern\'s own Author\'s Note; a second tap takes the line out');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'author-note-window-desktop.png') });

        // Save this note as a preset; mark another Always; the order buttons.
        await page.click(`${W} [data-action="an-keep"]`);
        await page.waitForSelector(`${W} form[data-action="an-save"]`);
        assert.equal(await page.inputValue(`${W} form textarea[name="text"]`), 'Keep it grim.\nDo not parrot the user.');
        await page.fill(`${W} form input[name="name"]`, 'Grim and no parrot');
        await page.click(`${W} form button[type="submit"]`);
        await page.waitForFunction(() => document.querySelectorAll('#dooms-author-note .dooms-an-preset').length === 2);
        await page.click(`${W} [data-action="an-new"]`);
        await page.fill(`${W} form textarea[name="text"]`, 'Keep replies under three paragraphs.');
        // "Put it in every new chapter" is offered only where this DES has chapters (Long Shot); elsewhere it is left out.
        const chapters = await page.evaluate(async (b) => (await import(`${b}/utils/authorNotes.js`)).chapterNotes.on, `/scripts/extensions/third-party/${NAME}/src`);
        assert.equal(await page.locator(`${W} form input[name="always"]`).count(), chapters ? 1 : 0, 'Always is offered only where there are chapters');
        console.log(`  this DES has ${chapters ? 'chapters: Always is offered' : 'no chapters: Always is left out'}`);
        await page.keyboard.press('Escape');    // Escape puts the form away first, not the window
        assert.equal(await page.locator(`${W} form`).count(), 0);
        assert.equal(await page.locator(W).count(), 1, 'Escape put the form away and left the window');
        await page.click(`${W} [data-action="an-new"]`);
        await page.fill(`${W} form textarea[name="text"]`, 'Keep replies under three paragraphs.');
        if (chapters) await page.check(`${W} form input[name="always"]`);
        await page.click(`${W} form button[type="submit"]`);
        await page.waitForFunction(() => document.querySelectorAll('#dooms-author-note .dooms-an-preset').length === 3);
        assert.equal(await page.locator(`${W} .dooms-an-tag`).count(), chapters ? 1 : 0, 'the one marked Always says so');
        await page.click(`${W} .dooms-an-preset:nth-child(3) [data-action="an-up"]`);
        assert.match(await page.locator(`${W} .dooms-an-preset:nth-child(2)`).innerText(), /under three paragraphs/);
        const saved = await page.evaluate(async (b) => (await import(`${b}/core/state.js`)).extensionSettings.authorNotes, `/scripts/extensions/third-party/${NAME}/src`);
        assert.equal(saved.presets.length, 3);
        assert.equal(saved.presets[1].always, chapters);
        console.log('ok  a note saved as a preset, another added, the order changed; all kept in DES\'s settings');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'author-note-saved-desktop.png') });
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('dooms-author-note'));

        // The note is in what the model is asked.
        model.state.replies.push('Rain hammers the shutters.');
        await page.fill('#send_textarea', 'I shake off my coat.');
        await page.click('#send_but');
        await page.waitForFunction(() => SillyTavern.getContext().chat.length >= 3 && !document.querySelector('#send_but')?.matches('.displayNone') || SillyTavern.getContext().chat.length >= 3, null, { timeout: 20000 });
        await sleep(1500);
        const asked = model.state.asked.join('\n');
        assert.ok(asked.includes('Keep it grim.') && asked.includes('Do not parrot the user.'), 'the model is sent the note');
        console.log('ok  the note is in what the model is asked');

        // Another chat: no note of its own, the saved notes there.
        await page.evaluate(async () => { await SillyTavern.getContext().executeSlashCommandsWithOptions('/newchat'); });
        await page.waitForFunction(() => SillyTavern.getContext().chat.length === 1, null, { timeout: 15000 });
        await sleep(800);
        await openFromMenu(page);
        assert.equal(await page.inputValue(`${W} [data-an-note]`), '', "the new chat's note is its own, and empty");
        assert.equal(await page.locator(`${W} .dooms-an-preset`).count(), 3, 'the saved notes are there in the new chat');
        await page.click(`${W} .dooms-an-preset:nth-child(2) [data-action="an-use"]`);
        assert.deepEqual(await note(page), { meta: 'Keep replies under three paragraphs.', box: 'Keep replies under three paragraphs.' });
        console.log('ok  another chat has its own note and the same saved notes');

        // Typed, then the window closed at once: what was typed is written as it closes.
        await page.fill(`${W} [data-an-note]`, 'Keep replies under three paragraphs.\nNo modern slang.');
        await page.click(`${W} [data-an-close]`);
        await page.waitForFunction(() => !document.getElementById('dooms-author-note'));
        assert.equal((await note(page)).meta, 'Keep replies under three paragraphs.\nNo modern slang.', 'closing writes what was typed');
        console.log('ok  closing the window writes what was being typed');

        // Over Doom Scroll.
        const base = `/scripts/extensions/third-party/${NAME}/src`;
        await page.evaluate(async (b) => { (await import(`${b}/systems/doomScroll/boot.js`)).chooseBubbleStyle('doomscroll'); }, base);
        await page.waitForSelector('#ds-root .ds-chapter', { timeout: 15000 });
        await sleep(800);
        await openFromMenu(page);
        assert.equal(await page.inputValue(`${W} [data-an-note]`), 'Keep replies under three paragraphs.\nNo modern slang.');
        assert.match(await page.locator(`${W} .dooms-an-preset:nth-child(2) [data-action="an-use"]`).innerText(), /In the note/);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'author-note-over-doom-scroll-desktop.png') });
        await page.mouse.click(20, 400);    // the dim band round the window
        await page.waitForFunction(() => !document.getElementById('dooms-author-note'));
        console.log('ok  the window opens over Doom Scroll, and a click outside closes it');

        // A phone: after a reload the saved notes are still there; the side panel does the same as the window.
        await page.evaluate(async (b) => {
            const { extensionSettings } = await import(`${b}/core/state.js`);
            extensionSettings.doomScroll.panels = { left: { on: true, list: ['pcp'] }, right: { on: true, list: ['note', 'tracker'] } };
            (await import(`${b}/core/persistence.js`)).saveSettings();
            await SillyTavern.getContext().saveChat?.();
        }, base);
        await sleep(2000);
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        await ready(phone);
        await phone.evaluate(async () => {
            const c = SillyTavern.getContext();
            const i = c.characters.findIndex((x) => x.name === 'Storyteller');
            if (String(c.characterId) !== String(i)) await c.selectCharacterById(i);
        });
        await phone.waitForSelector('#ds-root .ds-chapter', { timeout: 20000 });
        await sleep(1500);
        await phone.evaluate(() => document.getElementById('dooms-whats-new')?.remove());
        const finger = await makeFinger(phone);
        const box = await phone.evaluate(() => { const r = document.querySelector('#ds-root .ds-ch-scroll').getBoundingClientRect(); return { y: Math.round(r.top + r.height * 0.7), right: Math.round(r.right) }; });
        await finger.drag(box.right - 30, box.y, box.right - 300, box.y);
        const P = '#ds-root .ds-panel[data-panel="note"]';
        await phone.waitForSelector(`${P}[data-slide="open"] .dooms-an [data-an-note]`, { timeout: 10000 });
        await sleep(500);
        assert.equal(await phone.locator(`${P} .dooms-an-preset`).count(), 3, 'the saved notes are there after a reload');
        const phoneNote = await phone.inputValue(`${P} [data-an-note]`);
        console.log('  phone: the open chat\'s note reads', JSON.stringify(phoneNote));
        await phone.fill(`${P} [data-an-note]`, 'From the phone.');
        await phone.waitForFunction(() => SillyTavern.getContext().chatMetadata.note_prompt === 'From the phone.', null, { timeout: 5000 });
        await phone.locator(`${P} .dooms-an-preset:nth-child(1) [data-action="an-use"]`).tap();
        await phone.waitForFunction(() => SillyTavern.getContext().chatMetadata.note_prompt === 'From the phone.\nDo not parrot the user.', null, { timeout: 5000 });
        assert.equal((await note(phone)).box, 'From the phone.\nDo not parrot the user.');
        const wide = await phone.evaluate(() => { const p = document.querySelector('#ds-root .ds-panel[data-panel="note"] .ds-panel-body'); return p.scrollWidth - p.clientWidth; });
        assert.ok(wide <= 0, `the panel can't be scrolled sideways (${wide})`);
        if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'author-note-panel-phone.png') });
        console.log("ok  phone: the Author's Note side panel shows the note and the saved notes, and writes the same note");

        // The window on a phone fills the screen.
        await phone.locator(`${P} [data-action="panel-close"]`).tap();
        await sleep(500);
        await openFromMenu(phone);
        assert.equal(await phone.inputValue(`${W} [data-an-note]`), 'From the phone.\nDo not parrot the user.');
        const card = await phone.evaluate(() => { const r = document.querySelector('#dooms-author-note .dooms-an-card').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; });
        assert.ok(card.w >= 389 && card.h >= 800, `the window fills a phone's screen (${JSON.stringify(card)})`);
        if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'author-note-window-phone.png') });
        console.log('ok  phone: the window fills the screen');

        assert.deepEqual(errors, [], 'no page errors');
        console.log('\nall passed');
    } finally {
        if (browser) await browser.close().catch(() => {});
        st.kill();
        model.close();
        await rm(dataRoot, { recursive: true, force: true }).catch(() => {});
    }
}

main().catch((e) => { console.error('\nFAIL', e); process.exit(1); });
