#!/usr/bin/env node
/**
 * End-to-end check, in a real SillyTavern with a stand-in model, that the
 * Workshop is the boss of who the player is (src/systems/integration/
 * personaSync.js): with a user character set as active, SillyTavern's
 * persona follows it (an existing one of that name, else a new one), the
 * narrator hears the Workshop's name and description and not the persona's
 * own text, which is kept as it was; a persona that slips back in (picked
 * by SillyTavern, or locked to the chat) is put right; picking another user
 * character's persona moves the pick; and with no character active the
 * personas work as normal.
 *
 * Setup:  npm pack sillytavern@1.19.1 && tar xzf sillytavern-*.tgz && (cd package && npm install --omit=dev)
 * Usage:  ST_DIR=/path/to/package node tools/persona-sync-e2e.mjs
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
    const state = { replies: [], fallback: 'Nothing stirs.', fail: null, requests: 0, aside: '', last: '' };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', async () => {
            if (req.url.endsWith('/models')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'mock' }] })); return; }
            state.requests++;
            let asked = {};
            try { asked = JSON.parse(body || '{}'); } catch { /* not JSON */ }
            if (asked.stream) state.last = JSON.stringify(asked.messages || asked.prompt || '');
            // only a chat reply fails on request: DES's tracker request apart must not take the error meant for it
            if (state.fail && asked.stream) { const f = state.fail; state.fail = null; res.writeHead(f.status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: f.message } })); return; }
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


async function main() {
    const model = await standIn();
    const port = await sparePort();
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'des-persona-'));
    const st = spawn(process.execPath, ['server.js', '--port', String(port), '--dataRoot', dataRoot, '--browserLaunchEnabled', 'false', '--listen', 'false'], { cwd: ST_DIR, stdio: 'ignore' });
    const url = `http://127.0.0.1:${port}`;
    let browser = null;
    try {
        for (let i = 0; i < 240 && !await answers(url); i++) await sleep(500);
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
        let lockedSeen = false;
        page.on('console', (m) => { if (m.text().includes('Using locked persona dazia.png')) lockedSeen = true; });
        page.on('console', (m) => { const t = m.text(); if (/Persona sync|initPersonaSync/.test(t) || m.type() === 'error') console.log('  [page]', m.type(), t.slice(0, 300)); });
        await page.goto(url);
        await page.waitForFunction(() => !document.getElementById('preloader') && window.SillyTavern, null, { timeout: 120000 });
        await page.waitForSelector('#dooms-settings-fab', { state: 'attached', timeout: 60000 });
        for (let i = 0; i < 40 && await page.evaluate(() => SillyTavern.getContext().onlineStatus === 'no_connection'); i++) {
            if (i === 6) await page.evaluate(() => document.getElementById('api_button_openai')?.click());
            await sleep(250);
        }
        await page.evaluate(() => document.getElementById('dooms-whats-new')?.remove());

        // A character to talk to.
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

        // Two personas of SillyTavern's own, each with text: "Dazia" in use, and a "Jack" nobody linked.
        await page.evaluate(async () => {
            const p = await import('/scripts/personas.js');
            const c = SillyTavern.getContext();
            for (const [id, name, text] of [['dazia.png', 'Dazia', 'PERSONA-DAZIA-TEXT'], ['jack-st.png', 'Jack', 'PERSONA-JACK-TEXT']]) {
                const blob = await (await fetch('img/user-default.png')).blob();
                const fd = new FormData(); fd.append('avatar', new File([blob], 'a.png', { type: 'image/png' })); fd.append('overwrite_name', id);
                await fetch('/api/avatars/upload', { method: 'POST', headers: c.getRequestHeaders({ omitContentType: true }), body: fd });
                await p.initPersona(id, name, text, '');
            }
            await p.getUserAvatars(false);
            await p.setUserAvatar('dazia.png');
        });
        assert.equal(await page.evaluate(() => SillyTavern.getContext().name1), 'Dazia');

        const base = `/scripts/extensions/third-party/${NAME}/src`;
        const state = () => page.evaluate(async (b) => {
            const p = await import('/scripts/personas.js');
            const { power_user } = await import('/scripts/power-user.js');
            const { extensionSettings } = await import(`${b}/core/state.js`);
            return { name1: SillyTavern.getContext().name1, avatar: p.user_avatar, text: power_user.persona_description, personas: { ...power_user.personas }, saved: Object.fromEntries(Object.entries(power_user.persona_descriptions).map(([k, v]) => [k, v.description])), users: JSON.parse(JSON.stringify(extensionSettings.userCharacters || {})), active: extensionSettings.activeUserCharacter };
        }, base);
        const pick = (name) => page.evaluate(async ({ b, name }) => {
            const { extensionSettings } = await import(`${b}/core/state.js`);
            extensionSettings.activeUserCharacter = name;
            const { syncPersona } = await import(`${b}/systems/integration/personaSync.js`);
            await syncPersona({ quiet: true });
        }, { b: base, name });
        const send = async (words, reply) => {
            model.state.replies.push(reply);
            const before = await page.evaluate(() => SillyTavern.getContext().chat.length);
            await page.evaluate(async (w) => { const c = SillyTavern.getContext(); document.getElementById('send_textarea').value = w; document.getElementById('send_but').click(); }, words);
            await page.waitForFunction((n) => SillyTavern.getContext().chat.length >= n + 2 && !document.querySelector('#mes_stop:not([style*="none"])') , before, { timeout: 20000 });
            await sleep(400);
            return model.state.last;
        };

        // Workshop characters: Jack (his Workshop description) and Eli (linked to the Dazia persona, not active).
        await page.evaluate(async (b) => {
            const { extensionSettings } = await import(`${b}/core/state.js`);
            extensionSettings.userCharacters = {
                Jack: { color: '#3fa9f5', pronouns: 'he/him', linkedPersona: '', injection: { description: 'WORKSHOP-JACK-DESCRIPTION' } },
                Nova: { color: '#aa66ff', linkedPersona: '', injection: { description: 'WORKSHOP-NOVA-DESCRIPTION' } },
            };
        }, base);

        // 1. Jack is set as active: the persona of his name is used, and linked.
        await pick('Jack');
        let s = await state();
        assert.equal(s.name1, 'Jack', 'the chat\'s name is the Workshop character\'s');
        assert.equal(s.avatar, 'jack-st.png', 'the existing persona of that name is used');
        assert.equal(s.users.Jack.linkedPersona, 'jack-st.png', 'and the Workshop links it');
        console.log('ok  set as active: the persona follows, by name');

        // 2. A reply: the narrator hears Jack and his Workshop description, not the persona's own text.
        let sent = await send('I shake off my coat.', 'Rain on the shutters.');
        assert.ok(sent.includes('WORKSHOP-JACK-DESCRIPTION'), 'the Workshop description is sent');
        assert.ok(sent.includes('The user plays Jack (he/him).'), 'with the name and pronouns');
        assert.ok(!sent.includes('PERSONA-JACK-TEXT'), 'the persona\'s own text is not sent');
        assert.ok(!sent.includes('PERSONA-DAZIA-TEXT'), 'nor another persona\'s');
        s = await state();
        assert.equal(s.text, 'PERSONA-JACK-TEXT', 'the persona\'s text is back once the reply is sent');
        assert.equal(s.saved['jack-st.png'], 'PERSONA-JACK-TEXT', 'and its saved text never changed');
        assert.equal(s.saved['dazia.png'], 'PERSONA-DAZIA-TEXT');
        assert.equal(await page.evaluate(() => SillyTavern.getContext().chat.at(-2).name), 'Jack', 'the player\'s message is Jack\'s');
        console.log('ok  the narrator hears the Workshop, the persona\'s text kept');

        // 3. A persona slipping back in is put right: SillyTavern switching, and a persona locked to the chat.
        await page.evaluate(async () => { const p = await import('/scripts/personas.js'); await p.setUserAvatar('dazia.png'); });
        await page.waitForFunction(() => SillyTavern.getContext().name1 === 'Jack', null, { timeout: 5000 });
        await page.evaluate(async () => {
            const c = SillyTavern.getContext();
            c.chatMetadata.persona = 'dazia.png';
            await c.saveMetadata();
            const id = c.getCurrentChatId();
            await c.executeSlashCommandsWithOptions('/newchat');
            await new Promise(r => setTimeout(r, 800));
            await c.openCharacterChat(id);
        });
        await sleep(1500);
        assert.ok(lockedSeen, 'SillyTavern picked the chat\'s locked persona (so the test is real)');
        s = await state();
        assert.equal(s.name1, 'Jack', 'a chat locked to another persona opens as Jack');
        sent = await send('I look around.', 'Nothing stirs.');
        assert.ok(!sent.includes('PERSONA-DAZIA-TEXT') && sent.includes('WORKSHOP-JACK-DESCRIPTION'), 'and the narrator still hears Jack');
        console.log('ok  a persona slipping back in is put right');

        // 4. No persona of that name: one is made, with only the name and picture.
        await pick('Nova');
        s = await state();
        const novaId = s.users.Nova.linkedPersona;
        assert.ok(novaId && s.personas[novaId] === 'Nova', 'a persona named Nova is made and linked');
        assert.equal(s.avatar, novaId);
        assert.equal(s.saved[novaId], '', 'with no text of its own');
        const files = await page.evaluate(async () => (await fetch('/api/avatars/get', { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders() })).json());
        assert.ok(files.includes(novaId), 'and its picture file is there');
        console.log('ok  a persona is made when none has the name');

        // 5. Picking another user character's persona in SillyTavern moves the pick to them.
        await page.evaluate(async () => { const p = await import('/scripts/personas.js'); await p.setUserAvatar('jack-st.png'); });
        await page.waitForFunction(async (b) => (await import(`${b}/core/state.js`)).extensionSettings.activeUserCharacter === 'Jack', base, { timeout: 5000 });
        assert.equal((await state()).name1, 'Jack');
        console.log('ok  picking another user character\'s persona moves the pick');

        // 6. Let go: personas work as normal again, and their own text is sent.
        await pick(null);
        await page.evaluate(async () => { const p = await import('/scripts/personas.js'); await p.setUserAvatar('dazia.png'); });
        await sleep(300);
        s = await state();
        assert.equal(s.name1, 'Dazia', 'with nobody active, a persona picked stays picked');
        sent = await send('Hello.', 'Hi.');
        assert.ok(sent.includes('PERSONA-DAZIA-TEXT'), 'and its own text is sent');
        assert.ok(!sent.includes('The user plays'), 'with no Workshop note');
        console.log('ok  with nobody active, personas work as normal');

        assert.deepEqual(errors, [], 'no page errors');
        console.log('\nall passed');
    } finally {
        await browser?.close().catch(() => {});
        st.kill();
        model.close();
        await rm(dataRoot, { recursive: true, force: true }).catch(() => {});
    }
}

main().catch((e) => { console.error('FAIL', e?.message || e); process.exit(1); });
