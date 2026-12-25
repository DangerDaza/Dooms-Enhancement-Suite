#!/usr/bin/env node
/**
 * End-to-end check of vitals (Settings → Stats) in a real SillyTavern, with a
 * stand-in model: in SillyTavern's own chat and with Doom Scroll on.
 *
 * Checks, both ways: a fixed vital keeps its value whatever the reply says
 * (an NPC's and the persona's); a vital the reply skips is carried, not reset;
 * a value set by hand is stored and is what the next prompt shows; a new
 * version (swipe) is built from the committed values and each version keeps
 * its own; the values come back after a reload; vitals off leaves nothing of
 * them in the prompt. Then Cast View with Doom Scroll on, on a computer and on
 * a phone: bars on the cards, a row each on a character's sheet, a number
 * changed there, Escape, and the whole-screen page.
 *
 * Setup:  npm pack sillytavern@1.19.1 && tar xzf sillytavern-*.tgz && (cd package && npm install --omit=dev)
 * Usage:  ST_DIR=/path/to/package node tools/vitals-e2e.mjs [--shots DIR]
 * Exit:   0 = pass, 1 = a check failed
 */
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import http from 'node:http'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAME = 'Dooms-Enhancement-Suite';
const ST_DIR = process.env.ST_DIR;
if (!ST_DIR) { console.error('Set ST_DIR to a SillyTavern folder (see the top of this file).'); process.exit(1); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sparePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const answers = async (u) => { try { return (await fetch(u)).ok; } catch { return false; } };
function standIn() {
  const state = { replies: [], fallback: 'Nothing stirs.', asides: [], aside: '', log: [] };
  const server = http.createServer((req, res) => { let body = ''; req.on('data', c => body += c); req.on('end', async () => {
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'mock' }] })); return; }
    let asked = {}; try { asked = JSON.parse(body || '{}'); } catch {}
    state.log.push(asked);
    if (!asked.stream) { const a = state.asides.length ? state.asides.shift() : state.aside; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: a || '' } }] })); return; }
    const text = state.replies.length ? state.replies.shift() : state.fallback;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (let i = 0; i < text.length; i += 40) { res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 40) } }] })}\n\n`); await sleep(8); }
    res.write('data: [DONE]\n\n'); res.end(); }); });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ state, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() })));
}
async function start({ viewport = { width: 1280, height: 860 }, touch = false } = {}) {
  const model = await standIn(); const port = await sparePort();
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'des-vt-'));
  const st = spawn(process.execPath, ['server.js', '--port', String(port), '--dataRoot', dataRoot, '--browserLaunchEnabled', 'false', '--listen', 'false'], { cwd: ST_DIR, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 240 && !await answers(url); i++) await sleep(500);
  const dest = path.join(dataRoot, 'default-user', 'extensions', NAME); await mkdir(dest, { recursive: true });
  for (const n of ['index.js', 'manifest.json', 'style.css', 'styles', 'src', 'template.html', 'settings.html', 'icons', 'icon.png', 'whatsnew.json']) await cp(path.join(ROOT, n), path.join(dest, n), { recursive: true }).catch(() => {});
  const file = path.join(dataRoot, 'default-user', 'settings.json'); const s = JSON.parse(await readFile(file, 'utf8'));
  s.firstRun = false; s.main_api = 'openai'; s.oai_settings = { ...s.oai_settings, chat_completion_source: 'custom', custom_url: model.url, custom_model: 'mock', stream_openai: true }; s.power_user = { ...s.power_user, auto_connect: true };
  await writeFile(file, JSON.stringify(s, null, 4));
  const chromium = findChromium();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => { errors.push(String(e)); });
  const open = async () => { await page.goto(url); await page.waitForFunction(() => !document.getElementById('preloader') && window.SillyTavern, null, { timeout: 120000 }); await page.waitForSelector('#dooms-settings-fab', { state: 'attached', timeout: 60000 });
    for (let i = 0; i < 40 && await page.evaluate(() => SillyTavern.getContext().onlineStatus === 'no_connection'); i++) { if (i === 6) await page.evaluate(() => document.getElementById('api_button_openai')?.click()); await sleep(250); }
    await sleep(800); await page.evaluate(() => document.getElementById('dooms-whats-new')?.remove()); };
  await open();
  await page.evaluate(async () => { const c = SillyTavern.getContext(); const fd = new FormData(); fd.append('ch_name', 'Storyteller'); fd.append('first_mes', 'The tavern is quiet.'); fd.append('description', 'A narrator.'); fd.append('avatar', new Blob([], { type: 'image/png' }), '');
    await fetch('/api/characters/create', { method: 'POST', headers: { 'X-CSRF-Token': c.getRequestHeaders()['X-CSRF-Token'] }, body: fd }); await c.getCharacters(); await c.selectCharacterById(c.characters.findIndex(x => x.name === 'Storyteller')); });
  await page.waitForFunction(() => SillyTavern.getContext().chat.length > 0);
  const base = `/scripts/extensions/third-party/${NAME}/src`;
  const stop = async () => { await browser.close(); st.kill(); model.close(); };
  return { page, model, base, errors, open, stop, url };
}

const SHOTS = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
function findChromium() {
    const require = createRequire(import.meta.url);
    for (const p of [process.env.NODE_PATH, '/opt/node22/lib/node_modules', '/opt/node-tools/node_modules'].filter(Boolean).flatMap(x => x.split(':'))) {
        try { return require(path.join(p, 'playwright')).chromium; } catch { /* next */ }
    }
    return require('playwright').chromium;
}
let failed = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
const S = (o) => Object.entries(o).map(([name, value]) => ({ name, value }));

/** Fixed vitals, carried values, hand edits, versions, a reload and vitals off: in SillyTavern's own chat, or with Doom Scroll on. */
async function keeping(DS) {
  console.log(DS ? '\n── with Doom Scroll on' : '\n── in SillyTavern\'s own chat');
  const { page, model, base, stop, open, errors } = await start();
  const tracker = (chars, player) => '```json\n' + JSON.stringify({ infoBox: { date: { value: 'Monday' }, time: { start: '9pm', end: '9pm' }, location: { value: 'Tavern' }, weather: { emoji: '🌧', forecast: 'rain' }, temperature: { value: 10, unit: 'C' }, recentEvents: ['arrived'] }, characters: chars, ...(player ? { player } : {}) }, null, 1) + '\n```\n\n';
  const ch = (name, stats, extra = {}) => ({ name, emoji: '🙂', color: '#3fa9f5', details: { appearance: 'cloak', demeanor: 'calm' }, relationship: { status: 'Friend' }, stats, thoughts: { content: 'Hm.' }, ...extra });
  const idle = async (n) => { await page.waitForFunction((n) => SillyTavern.getContext().chat.length >= n && !SillyTavern.getContext().streamingProcessor?.isStopped === false || (SillyTavern.getContext().chat.length >= n && getComputedStyle(document.getElementById('mes_stop')).display === 'none'), n, { timeout: 20000 }); await sleep(1500); };
  const send = async (text, reply) => { model.state.replies.push(reply); const n = await page.evaluate(() => SillyTavern.getContext().chat.length);
    if (DS) { await page.fill('#ds-root .ds-ch-box', text); await page.click('#ds-root .ds-ch-send'); } else { await page.fill('#send_textarea', text); await page.click('#send_but'); }
    await idle(n + 2); };
  const state = () => page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); const v = await import(`${b}/utils/vitals.js`); const defs = v.vitalDefs(st.extensionSettings); const rd = (d) => { const o = {}; for (const c of (JSON.parse(d.characterThoughts || '[]').characters || JSON.parse(d.characterThoughts || '[]'))) o[c.name] = v.formatVitalsLine(v.readVitals(c.stats, defs), defs); o.__player = d.player ? v.formatVitalsLine(v.readVitals(JSON.parse(d.player).stats, defs), defs) : null; return o; }; return { last: rd(st.lastGeneratedData), com: rd(st.committedTrackerData) }; }, base);
  const prompt = () => model.state.log.filter(a => a.stream).pop().messages.map(m => m.content).join('\n');
  try {
    await page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); const p = await import(`${b}/core/persistence.js`); const s = st.extensionSettings; const cs = s.trackerConfig.presentCharacters.characterStats; cs.enabled = true; cs.customStats.find(x => x.id === 'morale').ai = false; s.showUserInPCP = true; s.userCharacters = s.userCharacters || {}; s.userCharacters.Jack = s.userCharacters.Jack || {}; p.saveSettings(); }, base);
    if (DS) { await page.evaluate(async (b) => { (await import(`${b}/systems/doomScroll/boot.js`)).chooseBubbleStyle('doomscroll'); }, base); await page.waitForSelector('#ds-root .ds-chapter'); await sleep(1500); await page.evaluate(() => document.getElementById('dooms-whats-new')?.remove()); }
    await send('I shake off my coat.', tracker([ch('Mara', S({ Health: 80, Energy: 60, Satiety: 50, Stamina: 60, Morale: 40, Sanity: 90, Arousal: 0 }))], { stats: S({ Health: 90, Energy: 70, Satiety: 60, Stamina: 80, Morale: 66, Sanity: 95, Arousal: 5 }) }) + '<font color=#3fa9f5>"You came back,"</font> Mara says.');
    let s;
    // reply 2: AI changes fixed Morale for both, omits player's Energy
    await send('I sit.', tracker([ch('Mara', S({ Health: 75, Energy: 55, Satiety: 45, Stamina: 55, Morale: 5, Sanity: 90, Arousal: 3 }))], { stats: S({ Health: 85, Morale: 1 }) }) + 'Mara nods.');
    s = await state();
    ok(/Morale 40%/.test(s.last.Mara), 'NPC fixed vital held');
    ok(/Morale 66%/.test(s.last.__player), 'persona fixed vital held: ' + s.last.__player);
    ok(/Energy 70%/.test(s.last.__player), 'persona vital the AI skipped is carried, not reset');
    let p = prompt(); ok(/Here are the previous|previous/i.test(p) && /"value": 70/.test(p), 'prompt showed the persona previous values (70)');
    // edit by hand: Mara Health -> 33, persona Health -> 44 (via the modules the card click uses)
    await page.evaluate(async (b) => { const t = await import(`${b}/systems/rendering/thoughts.js`); t.updateCharacterField('Mara', 'Health', '33'); t.updatePlayerVital('Health', 44); }, base); await sleep(800);
    s = await state(); ok(/Health 33%/.test(s.last.Mara) && /Health 33%/.test(s.com.Mara), 'hand edit of NPC vital stored: ' + s.last.Mara); ok(/Health 44%/.test(s.last.__player), 'hand edit of persona vital stored');
    // reply 3: check prompt carries edits; then swipe
    await send('I wait.', tracker([ch('Mara', S({ Health: 30, Energy: 50, Satiety: 40, Stamina: 50, Morale: 40, Sanity: 90, Arousal: 3 }))], { stats: S({ Health: 40, Energy: 65, Satiety: 55, Stamina: 75, Morale: 66, Sanity: 95, Arousal: 5 }) }) + 'Time passes.');
    p = prompt(); ok(/"value": 33/.test(p) && /"value": 44/.test(p), 'next prompt shows the hand-edited values');
    // swipe: new version
    model.state.replies.push(tracker([ch('Mara', S({ Health: 10, Energy: 10, Satiety: 10, Stamina: 10, Morale: 99, Sanity: 10, Arousal: 10 }))], { stats: S({ Health: 11, Energy: 11, Satiety: 11, Stamina: 11, Morale: 11, Sanity: 11, Arousal: 11 }) }) + 'Another telling.');
    if (DS) await page.click('#ds-root .ds-msg-reply:last-child [data-action="chapter-swipe"][data-way="right"]'); else await page.evaluate(() => document.querySelector('#chat .mes:last-child .swipe_right').click());
    await sleep(4000);
    s = await state();
    p = prompt(); ok(/"value": 33/.test(p) && !/"value": 30,?\n/.test(p.split('FORMAT')[0]), 'swipe built from the committed values (33), not the replaced reply (30)');
    ok(/Health 10%/.test(s.last.Mara) && /Morale 40%/.test(s.last.Mara), 'swipe: new values shown, fixed held'); ok(/Health 11%.*Morale 66%/.test(s.last.__player), 'swipe: persona values, fixed held: ' + s.last.__player);
    if (DS) await page.click('#ds-root .ds-msg-reply:last-child [data-action="chapter-swipe"][data-way="left"]'); else await page.evaluate(() => document.querySelector('#chat .mes:last-child .swipe_left').click());
    await sleep(2000); s = await state(); ok(/Health 30%/.test(s.last.Mara) && /Health 40%/.test(s.last.__player), 'back to the first version: its values return: ' + s.last.Mara + ' / ' + s.last.__player);
    // reload
    await page.evaluate(async () => { await SillyTavern.getContext().saveChat(); }); await sleep(500);
    await open(); await page.evaluate(async () => { const c = SillyTavern.getContext(); if (c.characterId === undefined) await c.selectCharacterById(c.characters.findIndex(x => x.name === 'Storyteller')); }); await sleep(3000);
    s = await state();
    ok(/Health 30%/.test(s.last.Mara || '') && /Health 40%/.test(s.last.__player || ''), 'after a reload the values are back');
    // vitals off
    await page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); st.extensionSettings.trackerConfig.presentCharacters.characterStats.enabled = false; (await import(`${b}/core/persistence.js`)).saveSettings(); }, base);
    await send('I leave.', tracker([ch('Mara', undefined)]) + 'Gone.');
    p = prompt(); ok(!/"stats"/.test(p) && !/VITALS/.test(p) && !/"player"/.test(p), 'vitals off: nothing about them in the prompt');
    ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  } finally { await stop(); }
}

/** Cast View with Doom Scroll on: the bars, the sheet, a number changed by hand. */
async function castView(PHONE) {
  console.log(PHONE ? '\n── Cast View on a phone' : '\n── Cast View on a computer');
  const { page, model, base, stop, errors } = await start(PHONE ? { viewport: { width: 390, height: 800 }, touch: true } : {});
  const tracker = (chars, player) => '```json\n' + JSON.stringify({ infoBox: { date: { value: 'Monday' }, time: { start: '9pm', end: '9pm' }, location: { value: 'Tavern' }, weather: { emoji: '🌧', forecast: 'rain' }, temperature: { value: 10, unit: 'C' }, recentEvents: ['arrived'] }, characters: chars, ...(player ? { player } : {}) }, null, 1) + '\n```\n\n';
  const ch = (name, stats, color) => ({ name, emoji: '🙂', color, details: { appearance: 'A grey travelling cloak', demeanor: 'calm' }, relationship: { status: 'Friend' }, stats, thoughts: { content: 'He looks tired.' } });
  const tag = PHONE ? 'phone' : 'desktop';
  try {
    await page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); const p = await import(`${b}/core/persistence.js`); const s = st.extensionSettings; const cs = s.trackerConfig.presentCharacters.characterStats; cs.enabled = true; s.showUserInPCP = true; s.userCharacters = s.userCharacters || {}; s.userCharacters.Jack = s.userCharacters.Jack || {}; p.saveSettings();
      (await import(`${b}/systems/doomScroll/boot.js`)).chooseBubbleStyle('doomscroll'); }, base);
    await page.waitForSelector('#ds-root .ds-chapter'); await sleep(1500); await page.evaluate(() => document.getElementById('dooms-whats-new')?.remove());
    model.state.replies.push(tracker([ch('Mara', S({ Health: 80, Energy: 20, Satiety: 50, Stamina: 60, Morale: 40, Sanity: 90, Arousal: 0 }), '#3fa9f5'), ch('Brom', S({ Health: 15, Energy: 70, Satiety: 90, Stamina: 60, Morale: 80, Sanity: 90, Arousal: 0 }), '#e0a030')], { stats: S({ Health: 90, Energy: 70, Satiety: 60, Stamina: 80, Morale: 66, Sanity: 95, Arousal: 5 }) }) + '<font color=#3fa9f5>"You came back,"</font> Mara says.\n\n<font color=#e0a030>"Barely,"</font> Brom grunts.');
    await page.fill('#ds-root .ds-ch-box', 'I shake off my coat.'); await page.click('#ds-root .ds-ch-send');
    await page.waitForFunction(() => SillyTavern.getContext().chat.length >= 3 && getComputedStyle(document.getElementById('mes_stop')).display === 'none'); await sleep(2500);
    const strips = await page.evaluate(() => [...document.querySelectorAll('#ds-root .ds-cv-card')].map(c => `${c.dataset.key}: ${c.querySelector('.ds-cv-vitals-in')?.title || 'none'} bars=${c.querySelectorAll('.ds-cv-vital').length} low=${c.querySelectorAll('.ds-cv-vital-low').length}`));
    ok(strips.some(s => /Mara: Health 80%.*bars=3 low=1/.test(s)), 'Mara card carries three bars, one low');
    ok(strips.some(s => /Jack: Health 90%/.test(s)), 'the persona card carries its bars');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/vitals-cast-view-${tag}-cards.png` });
    await page.evaluate(() => [...document.querySelectorAll('#ds-root .ds-cv-card')].find(c => c.dataset.key === 'Mara').click()); await sleep(600);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/vitals-cast-view-${tag}-sheet.png` });
    await page.click('#ds-root .ds-cv-vital-val[data-vital="Health"]'); await page.waitForSelector('#ds-root .ds-cv-vital-input'); if (SHOTS) await page.screenshot({ path: `${SHOTS}/vitals-cast-view-${tag}-edit.png` });
    await page.fill('#ds-root .ds-cv-vital-input', '250'); await page.keyboard.press('Enter'); await sleep(1200);
    let v = await page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); return { h: JSON.parse(st.lastGeneratedData.characterThoughts).find?.(c => c.name === 'Mara')?.stats?.[0] ?? JSON.parse(st.lastGeneratedData.characterThoughts).characters.find(c => c.name === 'Mara').stats[0], sheet: document.querySelector('#ds-root .ds-cv-vital-val[data-vital="Health"]')?.textContent, card: [...document.querySelectorAll('#ds-root .ds-cv-card')].find(c => c.dataset.key === 'Mara').querySelector('.ds-cv-vitals-in').title, stored: JSON.stringify(SillyTavern.getContext().chat[2].extra.dooms_tracker_swipes[0].characterThoughts).includes('\\"value\\":100') || JSON.stringify(SillyTavern.getContext().chat[2].extra.dooms_tracker_swipes[0].characterThoughts).includes('100') }; }, base);  ok(v.h.value === 100 && v.sheet === '100%' && /Health 100%/.test(v.card), 'typing 250 for Mara Health saves 100, sheet and card follow');
    // escape leaves it
    await page.click('#ds-root .ds-cv-vital-val[data-vital="Energy"]'); await page.fill('#ds-root .ds-cv-vital-input', '99'); await page.keyboard.press('Escape'); await sleep(500);
    ok(await page.evaluate(() => document.querySelector('#ds-root .ds-cv-vital-val[data-vital="Energy"]')?.textContent === '20%' && !!document.querySelector('#ds-root .ds-cv-sheet-in')), 'Escape leaves the value and the sheet as they were');
    // persona
    await page.evaluate(() => document.querySelector('#ds-root [data-action="cast-sheet-close"]').click()); await sleep(300);
    await page.evaluate(() => [...document.querySelectorAll('#ds-root .ds-cv-card')].find(c => c.dataset.key === 'Jack').click()); await sleep(500);
    await page.click('#ds-root .ds-cv-vital-val[data-vital="Morale"]'); await page.fill('#ds-root .ds-cv-vital-input', '12'); await page.keyboard.press('Enter'); await sleep(1200);
    v = await page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); return { p: st.lastGeneratedData.player, c: st.committedTrackerData.player, sheet: document.querySelector('#ds-root .ds-cv-vital-val[data-vital="Morale"]')?.textContent, cls: document.querySelector('#ds-root .ds-cv-vital-val[data-vital="Morale"]')?.closest('.ds-cv-vital-row').className }; }, base);
    ok(/"Morale","value":12/.test(v.p) && v.p === v.c && v.sheet === '12%' && /low/.test(v.cls), 'persona Morale set to 12 by hand, shown low');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/vitals-cast-view-${tag}-persona.png` });
    // next prompt shows them
    model.state.replies.push(tracker([ch('Mara', S({ Health: 95, Energy: 25, Satiety: 45, Stamina: 60, Morale: 40, Sanity: 90, Arousal: 0 }), '#3fa9f5')], { stats: S({ Health: 88, Energy: 70, Satiety: 60, Stamina: 80, Morale: 15, Sanity: 95, Arousal: 5 }) }) + 'Brom leaves.');
    await page.evaluate(() => document.querySelector('#ds-root [data-action="cast-sheet-close"]')?.click());
    await page.fill('#ds-root .ds-ch-box', 'I sit.'); await page.click('#ds-root .ds-ch-send');
    await page.waitForFunction(() => SillyTavern.getContext().chat.length >= 5 && getComputedStyle(document.getElementById('mes_stop')).display === 'none'); await sleep(2500);
    const p = model.state.log.filter(a => a.stream).pop().messages.map(m => m.content).join('\n');
    ok(/"value": 100/.test(p) && /"value": 12/.test(p), 'the next prompt shows the values set by hand');
    const after = await page.evaluate(() => [...document.querySelectorAll('#ds-root .ds-cv-card')].map(c => `${c.dataset.key}@${c.parentElement.className.includes('was') ? 'was' : 'here'}: ${c.querySelector('.ds-cv-vitals-in')?.title || 'none'}`));  ok(after.some(s => /Mara@here: Health 95%/.test(s)) && after.some(s => /Jack@here: Health 88%.*Morale 15%/.test(s)), 'a new reply moves the bars in place');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/vitals-cast-view-${tag}-after.png` });
    if (PHONE) { // whole-screen Cast View page: open by evaluating pages? try swipe from left edge via the D menu... use the cast toggle
      const cdp = await page.context().newCDPSession(page); const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
      await send('touchStart', [{ x: 4, y: 400, id: 1 }]); for (let i = 1; i <= 10; i++) { await sleep(22); await send('touchMove', [{ x: 4 + i * 30, y: 400, id: 1 }]); } await sleep(140); await send('touchEnd', []); await sleep(900);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/vitals-cast-view-${tag}-fullpage.png` });
      ok(await page.evaluate(() => !!document.querySelector('.ds-cv.ds-side .ds-cv-here .ds-cv-vital') && !!document.querySelector('.ds-cv.ds-side .ds-cv-here .ds-cv-told-row')), 'the whole-screen Cast View page draws, with bars and what the tracker said');
    }
    // vitals off: bars gone
    await page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); st.extensionSettings.trackerConfig.presentCharacters.characterStats.enabled = false; window.dispatchEvent(new Event('dooms:present-changed')); }, base); await sleep(600);
    ok(await page.evaluate(() => document.querySelectorAll('#ds-root .ds-cv-vital').length === 0), 'vitals off: no bars');
    ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  } finally { await stop(); }
}

await keeping(false);
await keeping(true);
await castView(false);
await castView(true);
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll vitals end-to-end checks pass');
process.exit(failed ? 1 : 0);
