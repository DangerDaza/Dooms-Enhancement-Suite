#!/usr/bin/env node
/**
 * End-to-end check of Doom Scroll in a real SillyTavern, with a stand-in model.
 *
 * Starts SillyTavern from ST_DIR on a spare port with throwaway data, installs
 * this repo as a user extension, points SillyTavern at a small OpenAI-style
 * stand-in on this machine (no key, nothing leaves the computer), turns Doom
 * Scroll on, and checks: SillyTavern's chat area is hidden and Doom Scroll
 * stands under its top bar; a reply streams in live, with a coloured line drawn
 * as the speaker's row in the colour DES keeps for them; Regenerate and the
 * version arrows work; a failed reply says why; the Doom button's menu leads to
 * SillyTavern's own chat and back; turning Doom Scroll off gives the chat back.
 *
 * Setup:  npm pack sillytavern@1.19.1 && tar xzf sillytavern-*.tgz && (cd package && npm install --omit=dev)
 * Usage:  ST_DIR=/path/to/package node tools/doom-scroll-e2e.mjs [--shots DIR]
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
    const state = { replies: [], fallback: 'Nothing stirs.', fail: null, requests: 0, aside: '' };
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
            if (!asked.stream) {    // a request outside the chat (DES asking for its tracker data apart): answered apart, never taking a queued reply
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: state.aside || '' } }] }));
                return;
            }
            state.last = asked;    // the newest chat request, as SillyTavern sent it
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

async function sideways(pg) {
    return pg.evaluate(() => {
        const sc = document.querySelector('#ds-root .ds-ch-scroll');
        const lim = sc ? sc.getBoundingClientRect().right + 1 : innerWidth;
        const over = sc ? [...sc.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > lim; }).slice(0, 6).map((e) => `${e.tagName}.${String(e.className).slice(0, 50)} ${Math.round(e.getBoundingClientRect().right)}>${Math.round(lim)}`) : [];
        const wide = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 0.5 && getComputedStyle(e).display !== 'none'; }).slice(0, 10).map((e) => `${e.tagName}#${e.id}.${String(e.className).slice(0, 40)} ${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)} ${getComputedStyle(e).position}`);
        const root = document.getElementById('ds-root');
        return { root: root ? root.scrollWidth - root.clientWidth : 0, page: document.documentElement.scrollWidth - innerWidth, body: document.body.scrollWidth - innerWidth, chat: sc ? sc.scrollWidth - sc.clientWidth : 0, over, wide };
    });
}

async function main() {
    const model = await standIn();
    const port = await sparePort();
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'des-ds-'));
    const st = spawn(process.execPath, ['server.js', '--port', String(port), '--dataRoot', dataRoot, '--browserLaunchEnabled', 'false', '--listen', 'false'], { cwd: ST_DIR, stdio: 'ignore' });
    const url = `http://127.0.0.1:${port}`;
    let browser = null;
    try {
        for (let i = 0; i < 240 && !await answers(url); i++) await sleep(500);
        // Install this repo as a user extension, and point SillyTavern at the stand-in.
        const dest = path.join(dataRoot, 'default-user', 'extensions', NAME);
        await mkdir(dest, { recursive: true });
        for (const name of ['index.js', 'manifest.json', 'style.css', 'styles', 'src', 'template.html', 'settings.html', 'icons', 'icon.png', 'whatsnew.json']) await cp(path.join(ROOT, name), path.join(dest, name), { recursive: true }).catch(() => {});
        const file = path.join(dataRoot, 'default-user', 'settings.json');
        const settings = JSON.parse(await readFile(file, 'utf8'));
        settings.firstRun = false;
        settings.main_api = 'openai';
        settings.oai_settings = { ...settings.oai_settings, chat_completion_source: 'custom', custom_url: model.url, custom_model: 'mock', stream_openai: true };
        settings.power_user = { ...settings.power_user, auto_connect: true };
        await writeFile(file, JSON.stringify(settings, null, 4));

        browser = await chromium().launch();
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (m) => { const t = m.text(); if (/Doom Scroll|ds-|doomScroll/.test(t) || m.type() === 'error') console.log('  [page]', m.type(), t.slice(0, 400)); });
        await page.goto(url);
        await page.waitForFunction(() => !document.getElementById('preloader') && window.SillyTavern, null, { timeout: 120000 });
        await page.waitForSelector('#dooms-settings-fab', { state: 'attached', timeout: 60000 });
        for (let i = 0; i < 40 && await page.evaluate(() => SillyTavern.getContext().onlineStatus === 'no_connection'); i++) {
            if (i === 6) await page.evaluate(() => document.getElementById('api_button_openai')?.click());
            await sleep(250);
        }

        // A character to talk to, and a colour DES knows for one speaker.
        await page.evaluate(async () => {
            const c = SillyTavern.getContext();
            const fd = new FormData();
            fd.append('ch_name', 'Storyteller'); fd.append('first_mes', 'The tavern is quiet.'); fd.append('description', 'A narrator.');
            fd.append('avatar', new Blob([], { type: 'image/png' }), '');
            await fetch('/api/characters/create', { method: 'POST', headers: { 'X-CSRF-Token': c.getRequestHeaders()['X-CSRF-Token'] }, body: fd });
            await c.getCharacters();
        });
        await page.evaluate(async () => {
            const c = SillyTavern.getContext();
            const i = c.characters.findIndex(x => x.name === 'Storyteller');
            await c.selectCharacterById(i);
        });
        await page.waitForFunction(() => SillyTavern.getContext().chat.length > 0);

        const base = `/scripts/extensions/third-party/${NAME}/src`;
        await page.evaluate(async (b) => {
            const { getActiveCharacterColors } = await import(`${b}/core/persistence.js`);
            getActiveCharacterColors().Mara = '#3fa9f5';
            const boot = await import(`${b}/systems/doomScroll/boot.js`);
            boot.chooseBubbleStyle('doomscroll');
        }, base);

        // Up, under SillyTavern's bar, with SillyTavern's chat area hidden.
        await page.waitForSelector('#ds-root .ds-chapter', { timeout: 15000 });
        await sleep(1500);
        await page.evaluate(() => document.getElementById('dooms-whats-new')?.remove());    // DES's release notes, shown on a first start
        assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('sheld')).display), 'none', 'SillyTavern\'s chat area is hidden');
        assert.ok(await page.evaluate(() => document.body.classList.contains('ds-under')), 'Doom Scroll stands under SillyTavern\'s top bar');
        assert.equal(await page.locator('#ds-root .ds-msg').count(), 1, 'the greeting is drawn');
        assert.match(await page.locator('#ds-root .ds-msg').first().innerText(), /The tavern is quiet/);
        console.log('ok  up, with the greeting');

        // A reply streams in live: a line in Mara's colour is hers.
        model.state.replies.push('Rain hammers the shutters.\n\n<font color=#3fa9f5>"You came back,"</font> Mara says.\n\nThe fire cracks.');
        await page.fill('#ds-root .ds-ch-box', 'I shake off my coat.');
        await page.click('#ds-root .ds-ch-send');
        await page.waitForSelector('#ds-root .ds-chapter .ds-ch-list.ds-ch-busy', { timeout: 10000 }).catch(async (e) => {
            console.log('debug', await page.evaluate(() => ({ root: !!document.getElementById('ds-root'), rootLen: document.getElementById('ds-root')?.innerHTML.length, rootHead: document.getElementById('ds-root')?.innerHTML.slice(0, 300), body: document.body.className, box: document.querySelector('#ds-root .ds-ch-box')?.value, msgs: [...document.querySelectorAll('#ds-root .ds-msg')].map((m) => m.className + ': ' + m.innerText.slice(0, 80)), chat: SillyTavern.getContext().chat.length, toasts: document.getElementById('toast-container')?.innerText })));
            throw e;
        });
        const sawPart = await page.waitForFunction(() => {
            const t = document.querySelector('#ds-root .ds-msg-reply:last-child')?.innerText || '';
            return t.includes('Rain') && !t.includes('The fire cracks') ? t : false;
        }, null, { timeout: 10000, polling: 20 }).then(() => true).catch(() => false);
        assert.ok(sawPart, 'the reply shows while it is still being written');
        await page.waitForFunction(() => !document.querySelector('#ds-root .ds-ch-list.ds-ch-busy') && (document.querySelector('#ds-root .ds-msg-reply:last-child')?.innerText || '').includes('The fire cracks'), null, { timeout: 15000 });
        const say = page.locator('#ds-root .ds-msg-reply:last-child .ds-say');
        assert.equal(await say.count(), 1, 'one spoken line');
        assert.equal(await say.locator('.ds-row-name').innerText(), 'Mara');
        assert.match(await say.getAttribute('style'), /--ds-char:#3fa9f5/);
        assert.equal(await page.locator('#ds-root .ds-msg-own').count(), 1, 'the player\'s own message is drawn');
        console.log('ok  a reply streams in live, Mara in her colour');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'doom-scroll-desktop.png') });

        // Regenerate, then the version arrows.
        model.state.replies.push('A second telling.');
        await page.click('#ds-root .ds-msg-reply:last-child [data-action="chapter-regenerate"]');
        await page.waitForFunction(() => (document.querySelector('#ds-root .ds-msg-reply:last-child')?.innerText || '').includes('A second telling') && !document.querySelector('.ds-ch-busy'), null, { timeout: 15000 });
        // A new version by the right arrow, then back to the one before by the left.
        model.state.replies.push('A third telling.');
        await page.click('#ds-root .ds-msg-reply:last-child [data-action="chapter-swipe"][data-way="right"]');
        await page.waitForFunction(() => (document.querySelector('#ds-root .ds-msg-reply:last-child')?.innerText || '').includes('A third telling') && !document.querySelector('.ds-ch-busy'), null, { timeout: 15000 });
        await page.click('#ds-root .ds-msg-reply:last-child [data-action="chapter-swipe"][data-way="left"]');
        await page.waitForFunction(() => (document.querySelector('#ds-root .ds-msg-reply:last-child')?.innerText || '').includes('A second telling'), null, { timeout: 10000 });
        console.log('ok  regenerate and the version arrows');

        // A failed reply says why.
        model.state.fail = { status: 500, message: 'The stand-in model is down for the test' };
        await page.fill('#ds-root .ds-ch-box', 'Hello?');
        await page.click('#ds-root .ds-ch-send');
        await page.waitForSelector('#ds-root .ds-ch-failed .ds-fail', { timeout: 15000 });
        console.log('ok  a failed reply says so:', (await page.locator('#ds-root .ds-ch-failed .ds-fail').innerText()).split('\n')[0]);
        await page.click('#ds-root [data-action="chapter-fail-dismiss"]').catch(() => {});

        // Cast View: DES's tracker says who is here and what the scene is like.
        await page.evaluate(async (b) => {
            const { lastGeneratedData } = await import(`${b}/core/state.js`);
            const { getActiveKnownCharacters } = await import(`${b}/core/persistence.js`);
            getActiveKnownCharacters().Tobin = { emoji: '🧔' };
            lastGeneratedData.characterThoughts = JSON.stringify({ characters: [{ name: 'Mara', emoji: '🗡️', thoughts: { content: 'He came back. Good.' }, relationship: 'Friend', details: { appearance: 'Wet cloak, a scar on one cheek' } }] });
            lastGeneratedData.infoBox = JSON.stringify({ location: { value: 'The Drowned Lantern' }, time: { start: '21:00', end: '21:30' }, weather: { emoji: '🌧️', forecast: 'Heavy rain' } });
            (await import(`${b}/systems/ui/portraitBar.js`)).updatePortraitBar();
        }, base);
        await page.waitForSelector('#ds-root .ds-cv-here .ds-cv-card[data-key="Mara"]', { timeout: 10000 });
        assert.match(await page.locator('#ds-root .ds-cv-scene').innerText(), /Drowned Lantern/);
        await page.click('#ds-root .ds-cv-here .ds-cv-card[data-key="Mara"]');
        await page.waitForSelector('#ds-root .ds-cv-detail');
        assert.match(await page.locator('#ds-root .ds-cv-detail').innerText(), /He came back\. Good\./);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cast-view-desktop.png') });
        await page.click('#ds-root .ds-cv-detail [data-action="cast-hide"]');
        await page.waitForFunction(() => !document.querySelector('#ds-root .ds-cv-here .ds-cv-card[data-key="Mara"]'));
        await page.click('#ds-root .ds-cv-add');
        await page.click('#ds-root .ds-cv-manage [data-action="cast-show"][data-key="Mara"]');
        await page.waitForSelector('#ds-root .ds-cv-here .ds-cv-card[data-key="Mara"]');
        await page.click('#ds-root .ds-cv-manage [data-action="cast-bring"][data-id="Tobin"]');
        await page.waitForSelector('#ds-root .ds-cv-here .ds-cv-card.ds-cv-arriving[data-key="Tobin"]');
        const told = await page.evaluate(() => SillyTavern.getContext().extensionPrompts?.dooms_scroll_arrivals?.value || '');
        assert.match(told, /Tobin has just arrived/, 'the narrator is told who was brought in');
        model.state.replies.push('Tobin shoulders through the door.');
        await page.fill('#ds-root .ds-ch-box', 'I wave Tobin over.');
        await page.click('#ds-root .ds-ch-send');
        await page.waitForFunction(() => !(SillyTavern.getContext().extensionPrompts?.dooms_scroll_arrivals?.value), null, { timeout: 15000 });
        console.log('ok  Cast View: the scene, a card\'s details, hide and show again, bring someone in');

        // DES's own extras in Doom Scroll: a roll's box before the reply it answers, the scene header after the newest reply.
        await page.evaluate(async (b) => {
            const c = SillyTavern.getContext();
            const user = [...c.chat].reverse().find((m) => m.is_user);
            user.extra = user.extra || {};
            user.extra.dooms_roll = { who: 'User', isUser: true, attribute: 'STR', attributeName: 'Strength', skill: '', kept: 17, rolls: [17], advantage: 'none', mod: 2, prof: 0, total: 19, dc: 15, success: true, critical: null, margin: 4, difficultyLabel: 'Medium' };
            window.dispatchEvent(new CustomEvent('dooms:dice-changed'));
        }, base);
        await page.waitForFunction(() => document.querySelector('#ds-root .ds-ch-stop').hidden, null, { timeout: 15000 });    // the reply has finished
        await page.waitForSelector('#ds-root .ds-msg-reply:last-child .ds-msg-before .dooms-roll-card', { timeout: 5000 });
        await page.waitForSelector('#ds-root .ds-msg-reply:last-child .ds-msg-after .dooms-scene-header', { timeout: 5000 });
        const headerShown = await page.locator('#ds-root .ds-msg-reply:last-child .ds-msg-after .dooms-scene-header, #ds-root .ds-msg-reply:last-child .ds-msg-after .dooms-info-banner').count();
        assert.ok(headerShown >= 1, 'the scene header is under the newest reply');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'doom-scroll-extras.png') });
        console.log('ok  DES extras: a roll\'s box and the scene header');

        // The die of that roll can be changed from Doom Scroll, as on SillyTavern's chat (Let me change the ruling on).
        const rollCard = '#ds-root .ds-msg-reply:last-child .ds-msg-before .dooms-roll-card';
        assert.equal(await page.locator(`${rollCard} .dooms-roll-die-btn`).count(), 0, 'with the stats off the die is plain text');
        await page.evaluate(async (b) => {
            const { extensionSettings } = await import(`${b}/core/state.js`);
            const { migrateAttributesConfig } = await import(`${b}/utils/d20.js`);
            migrateAttributesConfig(extensionSettings);
            extensionSettings.attributes.enabled = true;
            extensionSettings.attributes.allowOverride = true;
            window.dispatchEvent(new CustomEvent('dooms:dice-changed'));
        }, base);
        const keptNow = () => page.evaluate(() => [...SillyTavern.getContext().chat].reverse().find((m) => m.is_user).extra.dooms_roll.kept);
        await page.locator(`${rollCard} .dooms-roll-die-btn`).click();
        await page.waitForSelector(`${rollCard} .dooms-roll-step-up`, { timeout: 5000 });
        if (SHOTS) await page.locator(rollCard).screenshot({ path: path.join(SHOTS, 'doom-scroll-die-open.png') });
        await page.locator(`${rollCard} .dooms-roll-step-up`).click();
        await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.trim() === '18', `${rollCard} .dooms-roll-die-btn`, { timeout: 5000 });
        assert.equal(await keptNow(), 18, '▲ raised the die by one on the message');
        await page.locator(`${rollCard} .dooms-roll-step-down`).click();
        await page.locator(`${rollCard} .dooms-roll-step-down`).click();
        await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.trim() === '16', `${rollCard} .dooms-roll-die-btn`, { timeout: 5000 });
        assert.equal(await keptNow(), 16, '▼ lowered it');
        assert.ok(await page.locator(`${rollCard}.is-set .dooms-roll-set-note`).count(), 'the box says the result was set, and what the die first showed');
        await page.locator(`${rollCard} .dooms-roll-die-btn`).click();    // done: the arrows go, and the reply can be regenerated with the new result
        await page.waitForFunction((sel) => !document.querySelector(sel), `${rollCard} .dooms-roll-step-up`, { timeout: 5000 });
        const ask = page.locator('dialog.popup[open]', { hasText: 'The die now shows 16' });
        await ask.waitFor({ timeout: 5000 });
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'doom-scroll-die-regenerate.png') });
        await ask.locator('.popup-button-cancel').click();
        await ask.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
        assert.ok(await page.locator(`${rollCard} .dooms-roll-regen`).count(), 'Regenerate the reply stays on the box');
        console.log('ok  DES extras: the die is changed from Doom Scroll');

        // Long Shot's vital boxes (D233): a mark a reply reached shows under its words, as on SillyTavern's chat.
        await page.evaluate(async (b) => {
            const { extensionSettings } = await import(`${b}/core/state.js`);
            extensionSettings.trackerConfig = extensionSettings.trackerConfig || {};
            extensionSettings.trackerConfig.presentCharacters = extensionSettings.trackerConfig.presentCharacters || {};
            extensionSettings.trackerConfig.presentCharacters.characterStats = { enabled: true, customStats: [{ name: 'Health', enabled: true, limit: { when: 'fall', at: 0, does: 'note', note: 'Mara is down.' } }] };
            const c = SillyTavern.getContext();
            const reply = [...c.chat].reverse().find((m) => !m.is_user && !m.is_system);
            reply.extra = reply.extra || {};
            reply.extra.dooms_vital_events = { [reply.swipe_id || 0]: [{ who: 'Mara', vital: 'Health', when: 'fall', value: 0, does: 'note', text: 'Mara is down.', icon: '❤️' }] };
            window.dispatchEvent(new CustomEvent('dooms:present-changed'));
        }, base);
        await page.waitForSelector('#ds-root .ds-msg-reply:last-child .ds-msg-after .dooms-vital-card', { timeout: 5000 });
        console.log('ok  Long Shot\'s vital box under the reply');
        // Read aloud: with DES's Voices on, each message carries the Read aloud button.
        await page.evaluate(async (b) => {
            const { extensionSettings } = await import(`${b}/core/state.js`);
            extensionSettings.voices = { ...(extensionSettings.voices || {}), enabled: true };
            window.dispatchEvent(new CustomEvent('dooms:dice-changed'));    // anything that has the messages looked at again
        }, base);
        await page.waitForSelector('#ds-root .ds-msg-reply:last-child .ds-voice[data-action="voice-read"]', { timeout: 5000 });
        // Read from here: each row of a reply that can be read carries a bullhorn in its corner, and it reads from that row to the end of its message.
        await page.evaluate(() => {
            const c = SillyTavern.getContext();
            const reply = [...c.chat].reverse().find((m) => !m.is_user && !m.is_system);
            reply.mes = 'Rain hammers the shutters.\n\n<font color=#3fa9f5>"You came back,"</font>\n\nThe fire cracks.\n\n<font color=#3fa9f5>"Sit."</font>';
            if (Array.isArray(reply.swipes) && Number.isInteger(reply.swipe_id)) reply.swipes[reply.swipe_id] = reply.mes;
            window.dispatchEvent(new CustomEvent('dooms:dice-changed'));
        });
        await page.waitForSelector('#ds-root .ds-voices .ds-msg-reply .ds-row.ds-say .ds-row-voice[data-action="voice-from"]', { state: 'attached', timeout: 5000 });
        const fromHere = await page.evaluate(async (b) => {
            const { linesFrom } = await import(`${b}/systems/doomScroll/voiceTool.js`);
            const msg = [...document.querySelectorAll('#ds-root .ds-msg-reply')].find((el) => el.querySelector('.ds-row.ds-say') && el.querySelectorAll('.ds-msg-body > .ds-row').length >= 3);
            const rows = [...msg.querySelectorAll('.ds-msg-body > .ds-row')];
            const said = rows.findIndex((el) => el.classList.contains('ds-say'));
            const found = linesFrom(rows[said]);
            return { said, total: rows.length, found, shown: rows[said].querySelector('.ds-row-name')?.textContent || '', horns: rows.filter((el) => el.querySelector('.ds-row-voice')).length, own: document.querySelectorAll('#ds-root .ds-msg-own .ds-row-voice').length, i: Number(msg.dataset.i) };
        }, base);
        assert.ok(fromHere.said >= 1, 'a spoken row stands after some narration');
        assert.equal(fromHere.found.from, fromHere.said, 'reading starts at the row pressed');
        assert.equal(fromHere.found.lines.length, fromHere.total - fromHere.said, 'and goes to the end of the message, leaving out what came before');
        assert.equal(fromHere.found.lines[0].kind, 'dialogue');
        assert.equal(fromHere.found.lines[0].speaker || 'Unknown', fromHere.shown, 'the spoken row is read as the speaker named on it (the narrator reads a speaker nobody knows)');
        assert.ok(fromHere.found.lines.slice(1).some((l) => l.kind === 'narration' && l.speaker === null), 'narration after it is the narrator\'s');
        assert.equal(fromHere.horns, fromHere.total, 'every row of the reply has its bullhorn');
        assert.equal(fromHere.own, 0, 'the player\'s own message has none');
        await page.evaluate(() => document.querySelectorAll('#toast-container > *').forEach((t) => t.remove()));    // the test's own pop-ups, out of the picture
        await page.locator(`#ds-root .ds-msg[data-i="${fromHere.i}"] .ds-row.ds-say`).first().hover();
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'doom-scroll-read-from-here.png') });
        // Pressed, it reads: a stand-in answers for Google (nothing leaves this computer), the first row lit is the one pressed, and a second press stops it.
        const asked = [];
        await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
            const req = route.request();
            const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
            if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
            let text = '';
            try { text = JSON.parse(req.postData()).contents[0].parts[0].text; } catch { /* a request with no line in it */ }
            asked.push(text);
            const pcm = Buffer.alloc(24000 * 2 * 3).toString('base64');    // three seconds of silence
            return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm } }] } }] }) });
        });
        await page.evaluate(async (b) => { const { extensionSettings } = await import(`${b}/core/state.js`); extensionSettings.voices.googleApiKey = 'stand-in-key'; }, base);
        const horn = page.locator(`#ds-root .ds-msg[data-i="${fromHere.i}"] .ds-msg-body > .ds-row`).nth(fromHere.said).locator('.ds-row-voice');
        await horn.click();
        await page.waitForSelector('#ds-root .ds-row.ds-row-speaking', { timeout: 15000 });
        const lit = await page.evaluate((i) => [...document.querySelectorAll(`#ds-root .ds-msg[data-i="${i}"] .ds-msg-body > .ds-row`)].map((el, n) => (el.classList.contains('ds-row-speaking') ? n : -1)).filter((n) => n >= 0), fromHere.i);
        assert.deepEqual(lit, [fromHere.said], 'only the row pressed is lit at first, though the rows after it share its voice and its request');
        const ring = await page.evaluate(() => { const el = document.querySelector('#ds-root .ds-row.ds-row-speaking'); return { shadow: getComputedStyle(el).boxShadow, line: getComputedStyle(el.querySelector('.ds-row-text')).textDecorationLine }; });
        assert.ok(ring.shadow.includes('inset') && ring.line === 'none', 'the row is ringed, as a bubble of DES\'s chat is, and its words are not underlined');
        const litNext = await page.evaluate(async ({ b, i }) => {
            const { rowAt } = await import(`${b}/systems/doomScroll/voiceTool.js`);
            const audio = document.getElementById('dooms-tts-audio');
            audio.currentTime = audio.duration * 0.87;    // nearly through the sound: the last row's turn
            await new Promise((r) => setTimeout(r, 120));
            const rows = [...document.querySelectorAll(`#ds-root .ds-msg[data-i="${i}"] .ds-msg-body > .ds-row`)];
            const lit = rows.map((el, n) => (el.classList.contains('ds-row-speaking') ? n : -1)).filter((n) => n >= 0);
            audio.currentTime = 0;    // back to the start, so the sound is still going when it is stopped below
            return { lit, last: rows.length - 1, pure: [rowAt([10, 30, 10], 0), rowAt([10, 30, 10], 0.5), rowAt([10, 30, 10], 0.9), rowAt([10, 30, 10], 1), rowAt([], 0.5)] };
        }, { b: base, i: fromHere.i });
        assert.deepEqual(litNext.pure, [0, 1, 2, 2, 0], 'each row\'s share of the sound is its share of the words');
        assert.deepEqual(litNext.lit, [litNext.last], 'as the sound goes on, the lit row moves with it, one at a time');
        assert.ok(asked.length && !asked.join(' ').includes('Rain hammers'), 'what stood before the row pressed is not read');
        assert.ok(asked.join(' ').includes('You came back'), 'the row pressed is read');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'doom-scroll-read-from-here-reading.png') });
        await horn.click();
        await page.waitForFunction(() => !document.querySelector('#ds-root .ds-row-speaking'), null, { timeout: 5000 });
        await page.unroute('https://generativelanguage.googleapis.com/**');
        await page.evaluate(async (b) => { const { extensionSettings } = await import(`${b}/core/state.js`); extensionSettings.voices.googleApiKey = ''; }, base);
        console.log('ok  read from here: a bullhorn on each row of a reply reads from that row to the end of the message');

        await page.evaluate(async (b) => { const { extensionSettings } = await import(`${b}/core/state.js`); extensionSettings.voices.enabled = false; window.dispatchEvent(new CustomEvent('dooms:dice-changed')); }, base);
        await page.waitForFunction(() => !document.querySelector('#ds-root .ds-voice'), null, { timeout: 5000 });
        await page.waitForFunction(() => !document.querySelector('#ds-root .ds-voices'), null, { timeout: 5000 });    // and the rows' bullhorns are hidden with it
        console.log('ok  read aloud: the button is there while Voices are on, and gone when off');

        // Delete takes the message and every message under it, after a question that says how many.
        for (const line of ['I bar the door.', 'I sit by the fire.']) {
            const had = await page.evaluate(() => SillyTavern.getContext().chat.length);
            await page.fill('#ds-root .ds-ch-box', line);
            await page.click('#ds-root .ds-ch-send');
            await page.waitForFunction((n) => SillyTavern.getContext().chat.length >= n + 2 && !document.querySelector('#ds-root .ds-ch-busy') && document.querySelector('#ds-root .ds-ch-stop')?.hidden !== false, had, { timeout: 20000 });
        }
        await page.waitForTimeout(600);    // DES's tracker request apart has its turn
        const cut = await page.evaluate(() => {
            const c = SillyTavern.getContext();
            window.__dsDeleted = [];
            c.eventSource.on(c.eventTypes.MESSAGE_DELETED, (n) => { window.__dsDeleted.push(n); });
            return { n: c.chat.length, at: c.chat.length - 4, text: c.chat[c.chat.length - 4].mes };
        });
        assert.equal(cut.text, 'I bar the door.', 'the message to delete has three under it');
        const doomed = page.locator(`#ds-root .ds-msg:has([data-action="chapter-tools"][data-i="${cut.at}"])`);
        await doomed.locator('[data-action="chapter-tools"]').click();
        await doomed.locator('[data-action="chapter-delete-ask"]').click();
        assert.equal((await page.locator('#ds-root .ds-confirm').innerText()).trim(), 'Delete this message and the 3 below it?');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'delete-below-desktop.png') });
        await page.locator('#ds-root [data-action="chapter-delete-no"]').click();
        assert.equal(await page.evaluate(() => SillyTavern.getContext().chat.length), cut.n, 'Keep deletes nothing');
        await doomed.locator('[data-action="chapter-tools"]').click();
        await doomed.locator('[data-action="chapter-delete-ask"]').click();
        await page.locator('#ds-root [data-action="chapter-delete-yes"]').click();
        await page.waitForFunction((n) => SillyTavern.getContext().chat.length === n && !document.querySelector('#ds-root .ds-ch-busy'), cut.at, { timeout: 10000 });
        await page.waitForFunction((n) => document.querySelectorAll('#ds-root .ds-msg [data-action="chapter-tools"]').length === n, cut.at, { timeout: 5000 });
        const gone = await page.evaluate(() => {
            const c = SillyTavern.getContext();
            const own = [...document.querySelectorAll('#chat .mes[mesid]')];
            return { texts: c.chat.map(m => m.mes), told: window.__dsDeleted, own: own.map(e => Number(e.getAttribute('mesid'))), lastMarked: own.length ? own[own.length - 1].classList.contains('last_mes') : null, marked: document.querySelectorAll('#chat .mes.last_mes').length };
        });
        assert.ok(!gone.texts.includes('I bar the door.') && !gone.texts.includes('I sit by the fire.'), 'the message and those under it are gone');
        assert.deepEqual(gone.told, [cut.at], 'everything that listens is told once, with the chat\'s new length');
        assert.deepEqual(gone.own, Array.from({ length: cut.at }, (_, k) => k), 'SillyTavern\'s own screen lost the same messages');
        assert.ok(gone.lastMarked && gone.marked === 1, 'SillyTavern\'s own screen marks its new last message');
        // The newest message alone: the plain question, and only it goes.
        const tail = page.locator('#ds-root .ds-msg').filter({ has: page.locator(`[data-action="chapter-tools"][data-i="${cut.at - 1}"]`) });
        const tailText = await page.evaluate(() => SillyTavern.getContext().chat.at(-1).mes);
        await tail.locator('[data-action="chapter-tools"]').click();
        await tail.locator('[data-action="chapter-delete-ask"]').click();
        assert.equal((await page.locator('#ds-root .ds-confirm').innerText()).trim(), 'Delete this message?');
        await page.locator('#ds-root [data-action="chapter-delete-no"]').click();
        assert.equal(await page.evaluate(() => SillyTavern.getContext().chat.at(-1).mes), tailText);
        // What was cut stays cut after the chat is read from the file again.
        await page.evaluate(() => SillyTavern.getContext().reloadCurrentChat());
        await page.waitForFunction((n) => SillyTavern.getContext().chat.length === n, cut.at, { timeout: 10000 });
        await page.waitForSelector('#ds-root .ds-chapter');
        // A delete winds DES's tracker back to what the remaining replies hold, which here is nothing (the scene above was only put in memory): put it back for the steps below.
        await page.evaluate(async (b) => {
            const { lastGeneratedData } = await import(`${b}/core/state.js`);
            lastGeneratedData.characterThoughts = JSON.stringify({ characters: [{ name: 'Mara', emoji: '🗡️', thoughts: { content: 'He came back. Good.' }, relationship: 'Friend', details: { appearance: 'Wet cloak, a scar on one cheek' } }] });
            lastGeneratedData.infoBox = JSON.stringify({ location: { value: 'The Drowned Lantern' }, time: { start: '21:00', end: '21:30' }, weather: { emoji: '🌧️', forecast: 'Heavy rain' } });
            (await import(`${b}/systems/ui/portraitBar.js`)).updatePortraitBar();
            (await import(`${b}/core/persistence.js`)).saveChatData({ immediate: true });    // the phone below reads the chat from its file
            await SillyTavern.getContext().saveChat();
        }, base);
        await page.waitForSelector('#ds-root .ds-cv-here .ds-cv-card[data-key="Mara"]', { timeout: 10000 });
        console.log('ok  delete takes the message and everything under it, after saying how many');
        // Relationships (docs/relationships-plan.md): the narrator is asked for the hidden note, a reply's note is kept
        // out of sight and counted, the next request tells how the two stand, and another version of the reply undoes it.
        const sentText = () => JSON.stringify((model.state.last || {}).messages || []);
        const bondOf = () => page.evaluate(async (b) => {
            const { getBonds } = await import(`${b}/systems/features/bonds.js`);
            const { bondKey } = await import(`${b}/utils/bonds.js`);
            const g = getBonds();
            const bond = g.bonds.get(bondKey('Mara', g.player));
            return { player: g.player, values: bond ? bond.values : null, reasons: bond ? bond.reasons.map(r => r.text) : [] };
        }, base);
        await page.evaluate(async (b) => {
            const { extensionSettings, lastGeneratedData } = await import(`${b}/core/state.js`);
            extensionSettings.bonds = { enabled: true };
            lastGeneratedData.characterThoughts = JSON.stringify({ characters: [{ name: 'Mara', emoji: '🗡️', thoughts: { content: 'He is hiding something.' } }, { name: 'Tobin', emoji: '🧔', thoughts: { content: 'Ale first.' } }] });
            (await import(`${b}/systems/ui/portraitBar.js`)).updatePortraitBar();
        }, base);
        model.state.replies.push('Mara\'s eyes follow the ledger as it vanishes under your coat.\n\n<!--bonds\nMara -> User: trust -1 | he hid the ledger from her\nMara -> Tobin: respect +1 | Tobin stood his ground\n-->');
        await page.fill('#ds-root .ds-ch-box', 'I slide the ledger under my coat.');
        await page.click('#ds-root .ds-ch-send');
        await page.waitForFunction(() => (document.querySelector('#ds-root .ds-msg-reply:last-child')?.innerText || '').includes('vanishes under your coat') && document.querySelector('#ds-root .ds-ch-stop').hidden, null, { timeout: 20000 });
        assert.match(sentText(), /RELATIONSHIP CHANGES/, 'the narrator is asked to record changes');
        assert.match(sentText(), /<!--bonds/, 'and shown the form of the note');
        assert.doesNotMatch(sentText(), /\[RELATIONSHIPS: how the people/, 'nothing is told while there is nothing to tell');
        await page.waitForSelector('#ds-root .ds-msg-reply:last-child .ds-msg-after .dooms-bond-chip', { timeout: 5000 });
        const words = await page.locator('#ds-root .ds-msg-reply:last-child .ds-msg-text, #ds-root .ds-msg-reply:last-child .ds-row-text').allInnerTexts();
        assert.doesNotMatch(words.join('\n'), /bonds|trust -1/, 'the note is not shown as the reply\'s words in Doom Scroll');
        assert.match(await page.locator('#ds-root .ds-msg-reply:last-child .dooms-bond-chips').innerText(), /Mara \u2192 .+: trust \u2193 \(he hid the ledger from her\)/);
        assert.doesNotMatch(await page.evaluate(() => document.querySelector('#chat .mes:last-child .mes_text')?.textContent || ''), /bonds|hid the ledger/, 'nor on SillyTavern\'s own chat');
        let bond = await bondOf();
        assert.equal(bond.values.trust, -1, 'the change is counted');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'relationships-chip.png') });
        const shelfHtml = await page.evaluate(async (b) => (await import(`${b}/systems/ui/shelfPages.js`)).bondsPageHtml(), base);
        assert.match(shelfHtml, /he hid the ledger from her/, 'the Relationships page lists the reason');
        assert.match(shelfHtml, /Tobin stood his ground/);
        // the next request tells the narrator how they stand
        model.state.replies.push('She says nothing.');
        await page.fill('#ds-root .ds-ch-box', 'I smile at her.');
        await page.click('#ds-root .ds-ch-send');
        await page.waitForFunction(() => (document.querySelector('#ds-root .ds-msg-reply:last-child')?.innerText || '').includes('She says nothing') && document.querySelector('#ds-root .ds-ch-stop').hidden, null, { timeout: 20000 });
        assert.match(sentText(), /\[RELATIONSHIPS: how the people/, 'the narrator is told how the people in the scene stand');
        assert.ok(sentText().includes(`Mara \u2192 ${bond.player}: wary. Why: he hid the ledger from her.`), 'in words, with the reason');
        // another version of the reply that carried the note: what it changed goes with it
        await page.evaluate(async () => { const c = SillyTavern.getContext(); await c.deleteLastMessage(); await c.deleteLastMessage(); });
        model.state.replies.push('Mara looks away, uninterested.');
        await page.click('#ds-root .ds-msg-reply:last-child [data-action="chapter-swipe"][data-way="right"]');
        await page.waitForFunction(() => (document.querySelector('#ds-root .ds-msg-reply:last-child')?.innerText || '').includes('uninterested') && document.querySelector('#ds-root .ds-ch-stop').hidden, null, { timeout: 20000 });
        bond = await bondOf();
        assert.equal(bond.values, null, 'a new version without the note leaves nothing behind');
        assert.equal(await page.locator('#ds-root .ds-msg-reply:last-child .dooms-bond-chip').count(), 0);
        await page.click('#ds-root .ds-msg-reply:last-child [data-action="chapter-swipe"][data-way="left"]');
        await page.waitForFunction(() => (document.querySelector('#ds-root .ds-msg-reply:last-child')?.innerText || '').includes('vanishes under your coat'), null, { timeout: 10000 });
        bond = await bondOf();
        assert.equal(bond.values.trust, -1, 'and back on the version that has it, it counts again');
        // The Workshop's Relationships tab: Mara's feelings about each person as sliders; one set by hand is kept at once.
        await page.evaluate(async (b) => { await (await import(`${b}/core/lazyUI.js`)).ensureSettingsUI(); (await import(`${b}/systems/ui/characterWorkshop.js`)).openCharacterWorkshop('Mara'); }, base);
        await page.click('#character-workshop-popup .workshop-nav button[data-pane="bonds"]');
        const card = page.locator(`#cw-bonds-pane .cw-bond[data-to="${bond.player}"]`);
        await card.waitFor({ timeout: 10000 });
        assert.match(await card.innerText(), /wary[\s\S]*he hid the ledger from her/);
        await card.locator('.cw-bond-row[data-feeling="respect"] .cw-bond-slider').evaluate((el) => { el.value = '5'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
        await page.waitForSelector(`#cw-bonds-pane .cw-bond[data-to="${bond.player}"] .cw-bond-row.is-hand[data-feeling="respect"]`, { timeout: 5000 });
        bond = await bondOf();
        assert.equal(bond.values.respect, 5, 'a feeling set in the Workshop is kept at once');
        assert.match(await page.locator(`#cw-bonds-pane .cw-bond[data-to="${bond.player}"] .cw-bond-row[data-feeling="respect"] .cw-bond-word`).innerText(), /respect/);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'relationships-workshop.png') });
        await page.click(`#cw-bonds-pane .cw-bond[data-to="${bond.player}"] .cw-bond-row[data-feeling="respect"] [data-act="unset"]`);
        await page.waitForFunction(() => !document.querySelector('#cw-bonds-pane .cw-bond-row.is-hand'), null, { timeout: 5000 });
        bond = await bondOf();
        assert.ok(!bond.values.respect, 'and let go again');
        await page.evaluate(async (b) => (await import(`${b}/systems/ui/characterWorkshop.js`)).closeCharacterWorkshop(), base);
        console.log('ok  relationships: the Workshop tab sets a feeling by hand and lets it go');
        // The read-back: one quiet request outside the chat writes how the pair stands now.
        model.state.aside = `Mara -> ${bond.player}: Mara no longer takes his word for anything and is watching what he does with that ledger.`;
        const readBack = await page.evaluate(async (b) => (await import(`${b}/systems/features/bonds.js`)).runBondsReadBack(), base);
        model.state.aside = '';
        assert.ok(readBack.ok && readBack.wrote === 1, `the read-back wrote a sentence: ${JSON.stringify(readBack)}`);
        const nowHtml = await page.evaluate(async (b) => (await import(`${b}/systems/ui/shelfPages.js`)).bondsPageHtml(), base);
        assert.match(nowHtml, /Mara no longer takes his word for anything/, 'the Relationships page shows the sentence');
        console.log('ok  relationships: a read-back writes how a pair stands now');
        // off again, and who is here put back as the steps after this one expect (the swipes above loaded each version's own, empty, tracker)
        await page.evaluate(async (b) => {
            const { extensionSettings, lastGeneratedData } = await import(`${b}/core/state.js`);
            extensionSettings.bonds.enabled = false;
            lastGeneratedData.characterThoughts = JSON.stringify({ characters: [{ name: 'Mara', emoji: '🗡️', thoughts: { content: 'He came back. Good.' }, relationship: 'Friend' }] });
            (await import(`${b}/systems/ui/portraitBar.js`)).updatePortraitBar();
        }, base);
        console.log('ok  relationships: asked for, hidden, counted, told, undone by another version');

        // The Doom button's menu: to SillyTavern's own chat, and back.
        await page.click('#dooms-settings-fab', { position: { x: 10, y: 10 } });
        await page.click('.dooms-fab-menu-item[data-action="doom-scroll-own"]');
        await page.waitForFunction(() => !document.querySelector('#ds-root .ds-chapter') && getComputedStyle(document.getElementById('sheld')).display !== 'none');
        await page.click('#dooms-settings-fab', { position: { x: 10, y: 10 } });
        assert.match(await page.locator('.dooms-fab-menu-item[data-action="doom-scroll-own"]').innerText(), /Show Doom Scroll/);
        await page.click('.dooms-fab-menu-item[data-action="doom-scroll-own"]');
        await page.waitForSelector('#ds-root .ds-chapter');
        console.log('ok  the Doom button leads to SillyTavern\'s chat and back');

        // On a computer the Doom button shows even when "Show the Doom button" is off (a choice a phone made, shared through the settings).
        await page.evaluate(() => document.getElementById('dooms-fab-settings').click());
        await page.waitForSelector('#dooms-settings-fab .dooms-fab-menu.open [data-action="des-settings"]', { timeout: 3000 });
        await page.evaluate(() => document.querySelector('#dooms-settings-fab [data-action="des-settings"]').click());
        await page.waitForSelector('#rpg-toggle-fab-shown', { state: 'attached', timeout: 15000 });
        const setShown = (pg, on) => pg.evaluate((v) => { const box = document.getElementById('rpg-toggle-fab-shown'); box.checked = v; box.dispatchEvent(new Event('change', { bubbles: true })); }, on);
        const fabShows = (pg) => pg.evaluate(() => { const f = document.getElementById('dooms-settings-fab'); return !!f && getComputedStyle(f).display !== 'none'; });
        await setShown(page, false);
        assert.equal(await fabShows(page), true, 'a computer keeps the Doom button whatever the setting says');
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(await fabShows(page), true, 'and in a narrow window too');
        await page.setViewportSize({ width: 1280, height: 860 });
        await setShown(page, true);
        // Long Shot's triple tap (D201) is a phone's too: "Opens the menu, no button" and "Hides or shows the button" leave a computer its button.
        const setKnock = (pg, v) => pg.evaluate((want) => { const box = document.getElementById('rpg-fab-knock'); box.value = want; box.dispatchEvent(new Event('change', { bubbles: true })); if (window.__doomsFabKnock) window.__doomsFabKnock.sync(); }, v);
        const buttonSeen = (pg) => pg.evaluate(() => { const f = document.getElementById('dooms-settings-fab'); const b = f && f.querySelector('.dooms-fab-btn'); return !!b && getComputedStyle(f).display !== 'none' && getComputedStyle(b).visibility !== 'hidden' && !f.classList.contains('dooms-fab-knocked'); });
        await setKnock(page, 'menu');
        assert.equal(await buttonSeen(page), true, 'a computer keeps the Doom button with the triple tap set to "no button"');
        await setShown(page, false);
        assert.equal(await buttonSeen(page), true, 'and with "Show the Doom button" off as well');
        await setShown(page, true);
        await setKnock(page, 'button');
        await page.mouse.click(640, 500); await page.mouse.click(640, 500); await page.mouse.click(640, 500);
        await sleep(300);
        assert.equal(await buttonSeen(page), true, 'three clicks of a mouse do not put the button away');
        await setKnock(page, 'off');
        await page.evaluate(() => document.getElementById('rpg-close-settings')?.click());
        await sleep(300);
        console.log('ok  a computer always has the Doom button');

        // /des reset typed in Doom Scroll's own box is run, not sent to the story; so is the line pasted into the browser's console.
        const fabNow = () => page.evaluate(() => { const f = SillyTavern.getContext().extensionSettings; const d = Object.values(f).find(x => x && x.fab && 'hidden' in x.fab); return { hidden: d.fab.hidden, n: SillyTavern.getContext().chat.length }; });
        const hideIt = () => page.evaluate(() => { const f = SillyTavern.getContext().extensionSettings; const d = Object.values(f).find(x => x && x.fab && 'hidden' in x.fab); d.fab.hidden = true; });
        const before = await fabNow();
        const placed = await page.evaluate(() => { const d = Object.values(SillyTavern.getContext().extensionSettings).find(x => x && x.fab && 'hidden' in x.fab); return d.fabPosition || null; });
        await hideIt();
        await page.fill('#ds-root .ds-ch-box', '/des reset');
        await page.click('#ds-root .ds-ch-send');
        await page.waitForFunction(() => { const f = SillyTavern.getContext().extensionSettings; const d = Object.values(f).find(x => x && x.fab && 'hidden' in x.fab); return d.fab.hidden === false; }, null, { timeout: 8000 });
        assert.equal((await fabNow()).n, before.n, '/des reset added nothing to the chat');
        await hideIt();
        await page.evaluate(() => SillyTavern.getContext().executeSlashCommandsWithOptions('/des reset'));
        assert.equal((await fabNow()).hidden, false, 'the console line brings the button back');
        assert.equal(await fabShows(page), true);
        // The reset also puts the button back in its starting spot; the rest of this run expects it where it was.
        await page.evaluate((pos) => { const c = SillyTavern.getContext(); const d = Object.values(c.extensionSettings).find(x => x && x.fab && 'hidden' in x.fab); if (pos) d.fabPosition = pos; c.saveSettingsDebounced(); }, placed);
        console.log('  the button was placed at', JSON.stringify(placed));
        console.log('ok  /des reset works from Doom Scroll\'s box and from the console');

        // Phone size.
        await page.setViewportSize({ width: 390, height: 844 });
        await sleep(300);
        const wide = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, over: [...document.querySelectorAll('#ds-root, #ds-root *')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > 391 && r.width > 0 && getComputedStyle(e).visibility !== 'hidden'; }).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${String(e.className).slice(0, 60)} ${Math.round(e.getBoundingClientRect().right)}`) }));
        assert.ok(wide.over.length === 0, `nothing of Doom Scroll runs off the side on a phone: ${JSON.stringify(wide)}`);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'doom-scroll-phone.png') });
        assert.ok(await page.locator('#ds-root .ds-cv-here .ds-cv-card').count() >= 1, 'Cast View is a row of faces on a phone');
        const side1 = await sideways(page);
        console.log('  sideways (phone size):', JSON.stringify(side1));
        assert.ok(side1.chat <= 0 && side1.root <= 0, `Doom Scroll can't be scrolled sideways: ${JSON.stringify(side1)}`);
        console.log('ok  fits a phone');

        // DES's theme and UI setup reach it: the cyberpunk theme under Grimoire, then Arcade.
        for (const [theme, setup] of [['cyberpunk', 'grimoire'], ['fantasy', 'arcade']]) {
            const accent = await page.evaluate(async ([b, theme, setup]) => {
                const { extensionSettings } = await import(`${b}/core/state.js`);
                extensionSettings.theme = theme;
                extensionSettings.uiSetup = setup;
                (await import(`${b}/systems/ui/theme.js`)).applyTheme();
                await new Promise((r) => setTimeout(r, 400));
                return document.getElementById('ds-root').style.getPropertyValue('--ds-theme-accent');
            }, [base, theme, setup]);
            assert.ok(accent, `the ${theme} theme's accent is on Doom Scroll`);
            if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `doom-scroll-phone-${theme}-${setup}.png`) });
        }
        await page.setViewportSize({ width: 1280, height: 860 });
        await sleep(300);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'doom-scroll-desktop-fantasy-arcade.png') });
        console.log('ok  follows DES\'s theme and UI setup');

        // A phone, with a real finger: the triple tap, the swipes and the Back button (the Mobile tab).
        await page.evaluate(() => SillyTavern.getContext().saveSettingsDebounced?.());
        await sleep(1500);
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        phone.on('pageerror', (e) => errors.push(String(e)));
        await phone.goto(url);
        await phone.waitForFunction(() => !document.getElementById('preloader') && window.SillyTavern, null, { timeout: 120000 });
        await phone.evaluate(async (b) => {
            const c = SillyTavern.getContext();
            const i = c.characters.findIndex((x) => x.name === 'Storyteller');
            if (c.characterId !== String(i)) await c.selectCharacterById(i);
            (await import(`${b}/systems/doomScroll/boot.js`)).chooseBubbleStyle('doomscroll');
        }, base);
        await phone.waitForSelector('#ds-root .ds-chapter', { timeout: 20000 });
        await sleep(1500);
        await phone.evaluate(() => document.getElementById('dooms-whats-new')?.remove());
        const finger = await makeFinger(phone);
        const box = await phone.evaluate(() => { const r = document.querySelector('#ds-root .ds-ch-scroll').getBoundingClientRect(); return { x: Math.round(r.left + 90), y: Math.round(r.top + r.height * 0.7), left: Math.round(r.left), right: Math.round(r.right) }; });    // clear of the Doom button, which starts in the middle

        await finger.knock(box.x, box.y);
        await phone.waitForFunction(() => document.body.classList.contains('ds-clear'), null, { timeout: 3000 });
        await sleep(500);
        if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'doom-scroll-phone-cleared.png') });
        await finger.knock(box.x, box.y);
        await phone.waitForFunction(() => !document.body.classList.contains('ds-clear'), null, { timeout: 3000 });
        console.log('ok  phone: three taps clear the view, three more bring it back');
        if (SHOTS) {    // the rows' bullhorns on a phone, where they are always there (nothing can be pointed at)
            await phone.evaluate(async (b) => { const { extensionSettings } = await import(`${b}/core/state.js`); extensionSettings.voices.enabled = true; window.dispatchEvent(new CustomEvent('dooms:dice-changed')); }, base);
            await phone.waitForSelector('#ds-root .ds-voices .ds-row-voice', { timeout: 5000 });
            await phone.evaluate(() => document.querySelectorAll('#toast-container > *').forEach((t) => t.remove()));
            await phone.screenshot({ path: path.join(SHOTS, 'doom-scroll-read-from-here-phone.png') });
            await phone.evaluate(async (b) => { const { extensionSettings } = await import(`${b}/core/state.js`); extensionSettings.voices.enabled = false; window.dispatchEvent(new CustomEvent('dooms:dice-changed')); }, base);
            await phone.waitForFunction(() => !document.querySelector('#ds-root .ds-voices'), null, { timeout: 5000 });
        }
        const side2 = await sideways(phone);
        console.log('  sideways (phone):', JSON.stringify(side2));
        assert.ok(side2.chat <= 0 && side2.root <= 0 && side2.page <= 0, `Doom Scroll can't be scrolled sideways on a phone: ${JSON.stringify(side2)}`);

        await sleep(600);
        await finger.drag(box.left + 30, box.y, box.left + 300, box.y);
        await phone.waitForSelector('#ds-root .ds-cv[data-slide="open"]', { timeout: 3000 });
        await sleep(400);
        if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'cast-view-phone-page.png') });
        await finger.drag(box.right - 30, box.y, box.right - 300, box.y);
        await phone.waitForFunction(() => !document.querySelector('#ds-root .ds-cv[data-slide]'), null, { timeout: 3000 });
        console.log('ok  phone: a swipe from the left brings Cast View in as a page, and back out');

        // Each reply keeps its own tracker (as DES saves it): two replies, two entries in the Tracker and Thoughts panels.
        await phone.evaluate(() => {
            const c = SillyTavern.getContext();
            const replies = c.chat.map((m, i) => [m, i]).filter(([m]) => !m.is_user && !m.is_system).slice(-2);
            const put = (m, place, time, thought) => { m.extra = m.extra || {}; m.extra.dooms_tracker_swipes = { [m.swipe_id || 0]: { infoBox: JSON.stringify({ location: { value: place }, time: { start: time } }), characterThoughts: JSON.stringify({ characters: [{ name: 'Mara', emoji: '🗡️', thoughts: { content: thought } }] }) } }; };
            put(replies[0][0], 'The Old Pier', '20:00', 'Where has he been?');
            put(replies[1][0], 'The Drowned Lantern', '21:00', 'He came back. Good.');
        });
        // The side panels: a swipe from the right brings its first panel, going on the same way the next, the swipe back puts them away one by one.
        await sleep(600);
        assert.ok(await phone.locator('#ds-root .ds-ch-messages .dooms-scene-header').count() === 0, 'with the Tracker panel on, the chat leaves the tracker display out');
        await finger.drag(box.right - 30, box.y, box.right - 300, box.y);
        await phone.waitForSelector('#ds-root .ds-panel[data-panel="tracker"][data-slide="open"]', { timeout: 3000 });
        await sleep(400);
        assert.equal(await phone.locator('#ds-root .ds-panel[data-panel="tracker"] .ds-hist').count(), 2, 'one tracker for each reply');
        assert.match(await phone.locator('#ds-root .ds-panel[data-panel="tracker"] .ds-hist').first().innerText(), /Drowned Lantern/);
        assert.match(await phone.locator('#ds-root .ds-panel[data-panel="tracker"] .ds-hist').nth(1).innerText(), /Old Pier/);
        if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'doom-scroll-phone-panel-tracker.png') });
        await finger.drag(box.right - 30, box.y, box.right - 300, box.y);
        await phone.waitForSelector('#ds-root .ds-panel[data-panel="thoughts"][data-slide="open"]', { timeout: 3000 });
        await sleep(400);
        assert.match(await phone.locator('#ds-root .ds-panel[data-panel="thoughts"]').innerText(), /He came back\. Good\.[\s\S]*Where has he been\?/);
        if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'doom-scroll-phone-panel-thoughts.png') });
        await finger.drag(box.right - 30, box.y, box.right - 300, box.y);
        await phone.waitForSelector('#ds-root .ds-panel[data-panel="quests"][data-slide="open"]', { timeout: 3000 });
        await sleep(400);
        assert.match(await phone.locator('#ds-root .ds-panel[data-panel="quests"] .ds-panel-where').innerText(), /3 of 5/);
        assert.ok(await phone.locator('#ds-root .ds-panel[data-panel="quests"] .dooms-pb-page-quests').count() === 1, 'the Quests panel shows the shelf\'s quests');
        if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'doom-scroll-phone-panel-quests.png') });
        // two more swipes: the Inventory, then Relationships, the last panel, with what the newest reply's note changed
        await phone.evaluate(async (b) => {
            const { extensionSettings } = await import(`${b}/core/state.js`);
            extensionSettings.bonds = { enabled: true };
            const c = SillyTavern.getContext();
            const reply = [...c.chat].reverse().find((m) => !m.is_user && !m.is_system);
            reply.mes += '\n<!--bonds\nMara -> User: affection +1 | he came back when he said he would\n-->';
        }, base);
        await finger.drag(box.right - 30, box.y, box.right - 300, box.y);
        await phone.waitForSelector('#ds-root .ds-panel[data-panel="inventory"][data-slide="open"]', { timeout: 3000 });
        await sleep(400);
        await finger.drag(box.right - 30, box.y, box.right - 300, box.y);
        await phone.waitForSelector('#ds-root .ds-panel[data-panel="bonds"][data-slide="open"]', { timeout: 3000 });
        await sleep(400);
        assert.match(await phone.locator('#ds-root .ds-panel[data-panel="bonds"] .ds-panel-where').innerText(), /5 of 5/);
        assert.match(await phone.locator('#ds-root .ds-panel[data-panel="bonds"] .dooms-pb-page-bonds').innerText(), /Mara\s*\u2192\s*User[\s\S]*wary, some fondness[\s\S]*he came back when he said he would/);
        const bondsWide = await phone.evaluate(() => { const p = document.querySelector('#ds-root .ds-panel[data-panel="bonds"]'); return [...p.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).length; });
        assert.equal(bondsWide, 0, 'nothing on the Relationships panel runs off the side');
        if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'doom-scroll-phone-panel-relationships.png') });
        await phone.evaluate(async (b) => {
            const { extensionSettings } = await import(`${b}/core/state.js`);
            extensionSettings.bonds.enabled = false;
            const c = SillyTavern.getContext();
            const reply = [...c.chat].reverse().find((m) => !m.is_user && !m.is_system);
            reply.mes = reply.mes.replace(/\n<!--bonds[\s\S]*$/, '');
        }, base);
        for (const back of ['inventory', 'quests']) {
            await finger.drag(box.left + 30, box.y, box.left + 300, box.y);
            await phone.waitForSelector(`#ds-root .ds-panel[data-panel="${back}"][data-slide="open"]`, { timeout: 3000 });
            await sleep(300);
        }
        await finger.drag(box.left + 30, box.y, box.left + 300, box.y);
        await phone.waitForFunction(() => !document.querySelector('#ds-root .ds-panel[data-panel="quests"][data-slide]') && document.querySelector('#ds-root .ds-panel[data-panel="thoughts"][data-slide="open"]'), null, { timeout: 3000 });
        await sleep(300);
        await finger.drag(box.left + 30, box.y, box.left + 300, box.y);
        await phone.waitForFunction(() => !document.querySelector('#ds-root .ds-panel[data-panel="thoughts"][data-slide]'), null, { timeout: 3000 });
        await sleep(300);
        await finger.drag(box.left + 30, box.y, box.left + 300, box.y);
        await phone.waitForFunction(() => !document.querySelector('#ds-root .ds-side[data-slide]'), null, { timeout: 3000 });
        console.log('ok  phone: a swipe from the right goes through its panels, and back out one at a time');

        // Settings › Mobile lists the panels, and its choices are kept.
        await phone.evaluate(() => document.getElementById('dooms-fab-settings').click());
        await phone.waitForSelector('#dooms-settings-fab .dooms-fab-menu.open [data-action="des-settings"]', { timeout: 3000 });
        await phone.evaluate(() => document.querySelector('#dooms-settings-fab [data-action="des-settings"]').click());
        await phone.waitForFunction(() => document.querySelectorAll('#rpg-mobile-panels .ds-panel-setup-row').length === 7, null, { timeout: 15000 });
        await phone.evaluate(() => { const sel = document.querySelector('#rpg-mobile-panels .ds-panel-setup-side[data-panel="quests"]'); sel.value = 'left'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
        const moved = await phone.evaluate(async (b) => (await import(`${b}/systems/doomScroll/index.js`)).panelPrefs.get(), base);
        if (SHOTS) { await phone.evaluate(() => document.getElementById('rpg-mobile-panels').scrollIntoView({ block: 'center' })); await sleep(300); await phone.screenshot({ path: path.join(SHOTS, 'doom-scroll-phone-panel-settings.png') }); }
        assert.deepEqual(moved.left.list, ['pcp', 'quests'], 'a panel moved to the left in Settings goes there');
        // On a phone, "Show the Doom button" off does hide it.
        await setShown(phone, false);
        assert.equal(await fabShows(phone), false, 'a phone hides the Doom button when asked');
        await setShown(phone, true);
        assert.equal(await fabShows(phone), true);
        await phone.evaluate(() => { const sel = document.querySelector('#rpg-mobile-panels .ds-panel-setup-side[data-panel="quests"]'); sel.value = 'right'; sel.dispatchEvent(new Event('change', { bubbles: true })); document.getElementById('rpg-close-settings')?.click(); });
        await sleep(500);
        console.log('ok  Settings › Mobile: which side holds which panel');

        // A side switched to the Doom menu opens the menu instead.
        await phone.evaluate(async (b) => { const m = await import(`${b}/systems/doomScroll/index.js`); const p = m.panelPrefs.get(); m.panelPrefs.set({ ...p, right: { ...p.right, on: false } }); }, base);
        await sleep(600);
        await finger.drag(box.right - 30, box.y, box.right - 300, box.y);
        await phone.waitForSelector('#dooms-settings-fab .dooms-fab-menu.open', { timeout: 3000 });
        if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'doom-scroll-phone-fab.png') });
        console.log('ok  phone: with the right side set to the Doom menu, a swipe from the right opens it');

        // Back: the menu closes, and with nothing open it stays in Doom Scroll.
        await finger.tap(box.x, box.y);    // a touch first: a browser lets a page add steps to its history only then
        await sleep(400);
        if (!await phone.locator('#dooms-settings-fab .dooms-fab-menu.open').count()) {
            await sleep(900);    // the menu stays quiet for a moment after it is put away
            await finger.drag(box.right - 30, box.y, box.right - 300, box.y);
            await phone.waitForSelector('#dooms-settings-fab .dooms-fab-menu.open', { timeout: 3000 });
        }
        await phone.goBack({ timeout: 3000 }).catch(() => {});
        await phone.waitForFunction(() => !document.querySelector('#dooms-settings-fab .dooms-fab-menu.open'), null, { timeout: 3000 });
        await phone.goBack({ timeout: 3000 }).catch(() => {});
        await sleep(500);
        assert.ok(await phone.locator('#ds-root .ds-chapter').count() === 1, 'Back with nothing open stays in Doom Scroll');
        console.log('ok  phone: Back closes the menu, then stays');

        // A swipe up from the bottom strip opens the Doom button's menu, even starting on a card in a full row of faces.
        await phone.evaluate(() => { const sc = document.querySelector('#ds-root .ds-cv:not(.ds-side) .ds-cv-scroll'); const pad = document.createElement('div'); pad.style.cssText = 'flex:none;width:1400px;height:8px'; sc.appendChild(pad); });    // the row holds more than it shows, as a full one does
        assert.ok(await phone.evaluate(() => { const sc = document.querySelector('#ds-root .ds-cv:not(.ds-side) .ds-cv-scroll'); return sc.scrollWidth > sc.clientWidth + 1; }), 'the row of faces scrolls sideways, as a full one does');
        const row = await phone.evaluate(() => { const r = document.querySelector('#ds-root .ds-cv:not(.ds-side) .ds-cv-card').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });
        await sleep(600);
        await finger.drag(row.x, row.y, row.x, row.y - 160, { steps: 8, ms: 18, rest: 40 });
        await phone.waitForSelector('#dooms-settings-fab .dooms-fab-menu.open', { timeout: 3000 });
        await phone.evaluate(() => document.getElementById('dooms-fab-settings').click());
        await phone.waitForFunction(() => !document.querySelector('#dooms-settings-fab .dooms-fab-menu.open'), null, { timeout: 3000 });
        console.log('ok  phone: a swipe up from the bottom opens the Doom button\'s menu');

        // Long Shot's triple tap set to "Opens the menu, no button" (D201): on a phone the button is gone, and in Doom Scroll
        // there is still a way in: three taps open the menu.
        await phone.evaluate(async (b) => {
            const { extensionSettings } = await import(`${b}/core/state.js`);
            extensionSettings.fab = { ...(extensionSettings.fab || {}), knock: 'menu' };
            window.__doomsFabKnock.sync();
        }, base);
        const probe = await phone.evaluate(() => { const f = document.getElementById('dooms-settings-fab'); return { nobutton: f.classList.contains('dooms-fab-nobutton') }; });
        assert.equal(probe.nobutton, true, 'a phone has no button with the triple tap set to the menu');
        await sleep(1200);
        await finger.knock(box.x, box.y);
        await sleep(600);
        const after = await phone.evaluate(() => ({ menu: !!document.querySelector('#dooms-settings-fab .dooms-fab-menu.open'), clear: document.body.classList.contains('ds-clear') }));
        assert.equal(after.menu, true, 'three taps open the Doom menu in Doom Scroll when there is no button');
        assert.ok(await phone.locator('#dooms-settings-fab .dooms-fab-menu.open [data-action="des-settings"]').count() === 1, "and Doom's Settings is in it");
        await phone.evaluate(() => document.getElementById('dooms-fab-settings').click());
        await phone.waitForFunction(() => !document.querySelector('#dooms-settings-fab .dooms-fab-menu.open'), null, { timeout: 3000 });
        await sleep(900);
        await finger.drag(row.x, row.y, row.x, row.y - 160, { steps: 8, ms: 18, rest: 40 });
        await phone.waitForSelector('#dooms-settings-fab .dooms-fab-menu.open', { timeout: 3000 });    // the swipe up opens it with no button too
        await phone.evaluate(async (b) => {
            document.getElementById('dooms-fab-settings').click();
            const { extensionSettings } = await import(`${b}/core/state.js`);
            extensionSettings.fab.knock = 'off';
            window.__doomsFabKnock.sync();
            document.body.classList.remove('ds-clear');
        }, base);
        console.log('ok  phone: with no button, three taps still open the Doom menu');
        await phone.close();

        // Off again: SillyTavern's chat comes back.
        await page.evaluate(async (b) => { (await import(`${b}/systems/doomScroll/boot.js`)).chooseBubbleStyle('off'); }, base);
        await page.waitForFunction(() => !document.getElementById('ds-root') && getComputedStyle(document.getElementById('sheld')).display !== 'none');
        console.log('ok  turned off, SillyTavern\'s chat is back');

        const ours = errors.filter(e => /doomScroll|Doom Scroll|ds-/.test(e));
        assert.deepEqual(ours, [], 'no page errors from Doom Scroll');
        console.log('PASS');
    } finally {
        if (browser) await browser.close();
        model.close();
        st.kill();
        await sleep(300);
        await rm(dataRoot, { recursive: true, force: true }).catch(() => {});
    }
}

main().catch((err) => { console.error('FAIL', err); process.exit(1); });
