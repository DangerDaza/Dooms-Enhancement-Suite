#!/usr/bin/env node
/**
 * One world, many campaigns (D238 to D241) in a real SillyTavern, on a hub
 * shaped like a real player's from before the carry-over (two worlds with
 * two stories each, a world in no campaign): the carry-over on load, a
 * reload, the add-a-chat walk-through into a new campaign of a world that
 * already has one, and the dashboard it lands on.
 *
 * Setup:  git clone --depth 1 --branch 1.19.1 https://github.com/SillyTavern/SillyTavern.git && (cd SillyTavern && npm install --omit=dev)
 * Usage:  ST_DIR=/path/to/SillyTavern node tools/atlas-real-st.mjs [--shots DIR]
 * Exit:   0 = pass, 1 = a check failed
 */
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import http from 'node:http'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), NAME = 'Dooms-Enhancement-Suite', ST_DIR = process.env.ST_DIR;
const SHOTS = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
if (!ST_DIR) { console.error('Set ST_DIR to a SillyTavern folder (see the top of this file).'); process.exit(1); }
const KEY = `third-party/${NAME}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sparePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const answers = async (u) => { try { return (await fetch(u)).ok; } catch { return false; } };
const chromium = (() => { const require = createRequire(import.meta.url); for (const p of [process.env.NODE_PATH, '/opt/node22/lib/node_modules', '/opt/node-tools/node_modules'].filter(Boolean).flatMap(x => x.split(':'))) { try { return require(path.join(p, 'playwright')).chromium; } catch { /* next */ } } return require('playwright').chromium; })();
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name) }); };
let page = null;
let failed = 0; const check = (n, ok, d = '') => { if (!ok) failed++; console.log(`${ok ? 'pass' : 'FAIL'}  ${n}${ok || !d ? '' : ' — ' + d}`); };

const model = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => {
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"data":[{"id":"mock"}]}'); return; }
  res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'A quiet word.' } }] })); }); });
await new Promise(r => model.listen(0, '127.0.0.1', r));

const BW = 'campaign_1796409334343_bw', NC = 'campaign_1794629141956_nc', FD = 'campaign_1790000000000_fd', SC = 'campaign_1793000000000_sc';
const sc = (id, status, a, e) => ({ id, title: `Part ${id}`, status, startedAt: a, endedAt: e, chat: `Scene ${id} - x`, place: { label: 'Hask' }, recap: status === 'ended' ? 'Things happened.' : '' });
const mem = (at) => ({ v: 1, takenAt: at, scene: 's0', stores: {}, facts: { date: 'Day 42', time: 'Dusk' } });
const hub = { v: 1, worlds: {
  'starclaw-suramar-run2': { campaign: '', card: 'n.png', memory: mem(1793676337787), scenes: [sc('s1', 'ended', 1793676219358, 1793676337787), sc('s2', 'open', 1793676501503, 0)] },
  hask: { campaign: BW, card: 'n.png', memory: mem(1794519373546), scenes: [sc('s0', 'ended', 0, 1794440430370), sc('s1', 'ended', 1794464725177, 1794519373546), sc('s2', 'open', 1794521862924, 0)], continuity: { people: [], threads: [], seq: 0, book: { name: 'First Descent - Scenes Continuity', people: {}, threads: {} } } },
  'night-city-escrow': { campaign: NC, card: 'n.png', memory: mem(1795092977342), scenes: [sc('s0', 'ended', 0, 1794847107249), sc('s1', 'ended', 1795026594667, 1795092977342), sc('s2', 'open', 1795130271799, 0)] },
  'night-city-escrow~2': { campaign: '', card: 'n.png', memory: mem(1796109602664), scenes: [sc('s0', 'ended', 0, 1795638827022), sc('s1', 'ended', 1, 2), sc('s2', 'ended', 3, 4), sc('s3', 'open', 1796113334402, 0)] },
  'hask~2': { campaign: '', card: 'n.png', memory: mem(1796841787045), scenes: [sc('s0', 'ended', 0, 1796841787045), sc('s1', 'open', 1796859274180, 0)] },
}, maps: {}, news: {}, books: { hask: ['ELD - Nero', 'ELD - Mara'] } };
const pack = (id, name) => ({ id, name, places: [{ id: `${id}-centre`, label: `${name} centre` }, { id: `${id}-edge`, label: `${name} edge` }], clocks: [{ id: 'pressure', label: 'The pressure', start: 2, max: 6, stages: [] }], cast: [] });
const camp = (id, name) => ({ id, name, icon: 'fa-book', color: '#e94560', books: [] });

const port = await sparePort();
const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'des-real-'));
const st = spawn(process.execPath, ['server.js', '--port', String(port), '--dataRoot', dataRoot, '--browserLaunchEnabled', 'false', '--listen', 'false'], { cwd: ST_DIR, stdio: 'ignore' });
const url = `http://127.0.0.1:${port}`; let browser = null;
try {
  for (let i = 0; i < 240 && !await answers(url); i++) await sleep(500);
  const dest = path.join(dataRoot, 'default-user', 'extensions', NAME); await mkdir(dest, { recursive: true });
  for (const n of ['index.js', 'manifest.json', 'style.css', 'styles', 'src', 'template.html', 'settings.html', 'icons', 'icon.png', 'whatsnew.json', 'lib', 'worldpacks']) await cp(path.join(ROOT, n), path.join(dest, n), { recursive: true }).catch(() => {});
  const file = path.join(dataRoot, 'default-user', 'settings.json');
  const s = JSON.parse(await readFile(file, 'utf8'));
  s.firstRun = false; s.main_api = 'openai';
  s.oai_settings = { ...s.oai_settings, chat_completion_source: 'custom', custom_url: `http://127.0.0.1:${model.address().port}/v1`, custom_model: 'mock', stream_openai: false };
  s.power_user = { ...s.power_user, auto_connect: true };
  s.extension_settings = { ...(s.extension_settings || {}), [KEY]: { enabled: true, autoUpdate: true, liveWorld: { enabled: true, customPacks: { hask: pack('hask', 'The Eld'), 'night-city-escrow': pack('night-city-escrow', 'Night City'), 'starclaw-suramar-run2': pack('starclaw-suramar-run2', 'Starclaw Suramar') } }, hub, lorebook: { enabled: true, campaigns: { [BW]: camp(BW, 'Bloodwine'), [NC]: camp(NC, 'Nightcity'), [FD]: camp(FD, 'First Descent'), [SC]: camp(SC, 'Starclaw') }, campaignOrder: [BW, NC, FD, SC] } } };
  await writeFile(file, JSON.stringify(s, null, 4));

  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') console.log('  [page error]', m.text().slice(0, 300)); });
  const open = async () => { await page.goto(url); await page.waitForFunction(() => !document.getElementById('preloader') && window.SillyTavern, null, { timeout: 120000 }); await page.waitForSelector('#dooms-settings-fab', { state: 'attached', timeout: 60000 }); await sleep(1500); };
  await open();
  const base = `/scripts/extensions/third-party/${NAME}/src`;
  const hubNow = () => page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); const h = st.extensionSettings.hub || {}; return { enabled: st.extensionSettings.enabled, lw: !!(st.extensionSettings.liveWorld || {}).enabled, carried: h.campaignsCarried, campaigns: h.campaigns, stories: Object.fromEntries(Object.entries(h.worlds || {}).map(([k, w]) => [k, [w.campaign || '', (w.scenes || []).length]])), kept: st.extensionSettings.hubLinksBeforeCampaigns || null }; }, base);
  // touch the hub the way the extension does
  await page.evaluate(async (b) => { const f = await import(`${b}/systems/features/hub.js`); try { f.worldCampaigns('hask'); } catch (e) { console.error('worldCampaigns', String(e)); } }, base);
  let h = await hubNow();
  console.log('  after first load:', JSON.stringify(h));
  check('the extension is on with Live World, in a real SillyTavern', h.enabled === true && h.lw === true);
  check('the carry-over ran: both Eld stories in Bloodwine, both Night City stories in Nightcity, Starclaw in none', h.carried === 1 && h.stories.hask[0] === BW && h.stories['hask~2'][0] === BW && h.stories['night-city-escrow'][0] === NC && h.stories['night-city-escrow~2'][0] === NC && h.stories['starclaw-suramar-run2'][0] === '');
  check('each campaign is said to sit in its world', h.campaigns && h.campaigns[BW] && h.campaigns[BW].world === 'hask' && h.campaigns[NC].world === 'night-city-escrow');
  check('no chapter was lost: 2, 3, 3, 4, 2', JSON.stringify(Object.values(h.stories).map(x => x[1])) === '[2,3,3,4,2]');
  check('the links as they were are kept beside', !!h.kept && JSON.stringify(h.kept.worlds || h.kept).includes(BW), JSON.stringify(h.kept));
  await page.evaluate(async () => { const c = SillyTavern.getContext(); c.saveSettingsDebounced(); }); await sleep(2500);
  const disk = JSON.parse(await readFile(file, 'utf8')).extension_settings[KEY];
  check('and it is all in settings.json on disk', disk.hub.campaignsCarried === 1 && !!disk.hubLinksBeforeCampaigns && disk.hub.worlds['hask~2'].campaign === BW, JSON.stringify([disk.hub.campaignsCarried, !!disk.hubLinksBeforeCampaigns]));
  const first = JSON.stringify(h);
  await open();
  await page.evaluate(async (b) => { const f = await import(`${b}/systems/features/hub.js`); f.worldCampaigns('hask'); }, base);
  h = await hubNow();
  check('loaded again: nothing changes a second time', JSON.stringify(h) === first, JSON.stringify(h));

  // a chat that is in no world
  await page.evaluate(async () => { const c = SillyTavern.getContext(); const fd = new FormData(); fd.append('ch_name', 'Miros narrator'); fd.append('first_mes', 'The harbour of Miros is loud.'); fd.append('description', 'A narrator.'); fd.append('avatar', new Blob([], { type: 'image/png' }), ''); await fetch('/api/characters/create', { method: 'POST', headers: { 'X-CSRF-Token': c.getRequestHeaders()['X-CSRF-Token'] }, body: fd }); await c.getCharacters(); await c.selectCharacterById(c.characters.findIndex(x => x.name === 'Miros narrator')); });
  await page.waitForFunction(() => SillyTavern.getContext().chat.length > 0); await sleep(1500);
  // the world's lorebooks are real books of SillyTavern's
  await page.evaluate(async () => { const c = SillyTavern.getContext(); for (const name of ['ELD - Nero', 'ELD - Mara']) await fetch('/api/worldinfo/edit', { method: 'POST', headers: c.getRequestHeaders(), body: JSON.stringify({ name, data: { entries: {} } }) }); if (c.updateWorldInfoList) await c.updateWorldInfoList(); });
  await page.evaluate(async (b) => { const a = await import(`${b}/systems/ui/atlas.js`); a.openAtlas(); }, base);
  await page.waitForSelector('#dooms-atlas-join', { timeout: 15000 }).catch(() => {});
  const joinText = async () => page.evaluate(() => (document.querySelector('#dooms-atlas-join') || { innerText: '' }).innerText.replace(/\s+/g, ' ').trim());
  let t = await joinText();
  check('Atlas in a chat that is in no world asks whether to add it', /not part of the Atlas system yet/.test(t), t.slice(0, 200));
  await shot('1-ask.png');
  const press = async (sel) => { await page.click(`#dooms-atlas-join ${sel}`); await sleep(500); };
  const acts = () => page.evaluate(() => [...document.querySelectorAll('#dooms-atlas-join [data-join]')].map(b => `${b.getAttribute('data-join')}${b.getAttribute('data-id') ? '=' + b.getAttribute('data-id') : ''}|${b.innerText.replace(/\s+/g, ' ').trim().slice(0, 40)}`));
  console.log('  ask:', JSON.stringify(await acts()));
  await press('[data-join="go:how"]');
  console.log('  how:', JSON.stringify(await acts())); await shot('2-how.png');
  await press('[data-join="go:worlds"]');
  const worlds = await acts(); console.log('  worlds:', JSON.stringify(worlds)); await shot('3-worlds.png');
  check('the worlds to pick from are the three real ones, by name', ['The Eld', 'Night City', 'Starclaw Suramar'].every(n => worlds.some(w => w.includes(n))), JSON.stringify(worlds));
  await page.click('#dooms-atlas-join [data-join="world"][data-id="hask"]').catch(async () => { await page.click('#dooms-atlas-join [data-join="world"]'); }); await sleep(500);
  t = await joinText(); console.log('  camp:', t.slice(0, 260)); await shot('4-campaign.png');
  await page.fill('#dooms-atlas-join [data-join-input="camp-name"]', 'Miros');
  await page.fill('#dooms-atlas-join [data-join-input="camp-desc"]', 'A drunk who would be king.');
  await press('[data-join="camp-next"]');
  t = await joinText(); console.log('  world books:', t.slice(0, 220)); await shot('4b-world-books.png');
  check('a world with lorebooks of its own offers them to the new campaign first', /Which of The Eld's lorebooks does this campaign use\?/.test(t) && /ELD - Nero/.test(t) && /ELD - Mara/.test(t), t.slice(0, 200));
  await press('[data-join="wbook"][data-id="ELD - Nero"]');
  await press('[data-join="wbooks-next"]');
  t = await joinText(); console.log('  books:', t.slice(0, 200)); await shot('5-books.png');
  await press('[data-join="books:no"]'); await sleep(2500);
  t = await joinText(); console.log('  done:', t.slice(0, 200)); await shot('6-ready.png');
  await press('[data-join="go:ready"]'); t = await joinText(); await shot('6b-ready.png');
  check('it ends on "You\'re ready to go", with one button', /ready to go/.test(t) && (await acts()).filter(a => !/^(close|back)/.test(a)).length === 1, JSON.stringify(await acts()));
  h = await hubNow();
  const lib = await page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); const l = st.extensionSettings.lorebook; return { camps: Object.values(l.campaigns).map(c => c.name), active: (Object.values(l.campaigns).find(c => c.id === l.activeCampaignId) || {}).name || l.activeCampaignId || null }; }, base);
  const miros = Object.entries(h.campaigns || {}).find(([id]) => ![BW, NC].includes(id));
  console.log('  after joining:', JSON.stringify(h.campaigns), JSON.stringify(lib));
  check('Miros is a new campaign in The Eld, beside Bloodwine, which is still there', !!miros && miros[1].world === 'hask' && h.campaigns[BW].world === 'hask' && lib.camps.includes('Miros') && lib.camps.includes('Bloodwine'));
  check('the two Eld stories are still Bloodwine\'s, with every chapter', h.stories.hask[0] === BW && h.stories['hask~2'][0] === BW && h.stories.hask[1] === 3 && h.stories['hask~2'][1] === 2);
  await press('[data-join="great"]'); await sleep(2500);
  const atlas = await page.evaluate(() => { const a = document.getElementById('dooms-atlas'); if (!a) return null; const tabs = [...a.querySelectorAll('.dooms-atlas-tab')].map(x => x.innerText.trim() + (x.classList.contains('is-active') ? '*' : '')); const d = a.querySelector('.dooms-dash'); return { tabs, dash: d ? d.innerText.replace(/\s+/g, ' ').trim() : '', title: (a.querySelector('.dooms-atlas-title') || {}).innerText || '', scene: /\bscenes?\b/i.test(a.querySelector('.dooms-atlas-side').innerText) ? (a.querySelector('.dooms-atlas-side').innerText.match(/.{0,40}\bscenes?\b.{0,40}/i) || [''])[0] : '' }; });
  console.log('  atlas:', JSON.stringify(atlas)); await shot('7-dashboard.png');
  const plan = await page.evaluate(async (b) => { const f = await import(`${b}/systems/features/hub.js`); const p = f.scenesPlan(); return { ok: p.ok, reason: p.reason || '', world: p.world && p.world.id, story: p.story && p.story.id, campaign: p.campaign && p.campaign.name }; }, base);
  console.log('  plan for reading this chat:', JSON.stringify(plan));
  check('the dashboard is about the new chat: it offers to read it and start chapter 1, and shows nobody else\'s chapter', !!atlas && /Start chapter 1: read this chat first/.test(atlas.dash) && !/is being played/.test(atlas.dash) && !/Chapters \d+ so far/.test(atlas.dash), atlas ? atlas.dash : '');
  check('reading it would begin a story of its own in The Eld, in Miros', plan.ok && plan.world === 'hask' && plan.campaign === 'Miros', JSON.stringify(plan));
  check('Great! closes it and the Atlas opens on the dashboard of The Eld', !!atlas && atlas.tabs[0] === 'Home*' && /What's changed in the world/i.test(atlas.dash), JSON.stringify(atlas));
  check('the sidebar says chapter, never scene', !!atlas && !atlas.scene, atlas ? atlas.scene : '');
  if (atlas) {
    await page.click('#dooms-atlas .dooms-dash [data-act="dash-clocks"]'); await sleep(600);
    const cl = await page.evaluate(() => (document.querySelector('#dooms-atlas .dooms-dash-panel') || { innerText: '' }).innerText.replace(/\s+/g, ' '));
    check('Clocks shows the world\'s clock', /The pressure/.test(cl), cl);
    await page.click('#dooms-atlas .dooms-dash [data-act="tab"][data-tab="places"]'); await sleep(800);
    const pl = await page.evaluate(() => [(document.querySelector('#dooms-atlas .dooms-atlas-tab.is-active') || {}).innerText, document.querySelector('#dooms-atlas .dooms-atlas-body').innerText.replace(/\s+/g, ' ').slice(0, 160)]);
    check('Map leads to the places', /Places/.test(pl[0] || ''), JSON.stringify(pl)); await shot('8-places.png');
  }
  if (atlas) {
    await page.click('#dooms-atlas .dooms-atlas-tab[data-tab="home"]'); await sleep(500);
    await page.click('#dooms-atlas .dooms-dash [data-act="dash-books"]'); await sleep(1200);
    const books = () => page.evaluate(() => [...document.querySelectorAll('#dooms-atlas .dooms-dash-book')].map(b => `${b.innerText.trim()}:${b.getAttribute('aria-pressed')}`));
    let bl = await books(); await shot('9-world-books.png');
    check('World lorebooks on the dashboard: the one ticked in the walk-through is Miros\'s, the other is not', JSON.stringify(bl) === '["ELD - Nero:true","ELD - Mara:false"]', JSON.stringify(bl));
    await page.click('#dooms-atlas .dooms-dash-book[data-name="ELD - Mara"]'); await sleep(2500);
    bl = await books();
    const onNow = await page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); const l = st.extensionSettings.lorebook; const c = Object.values(l.campaigns).find(x => x.name === 'Miros'); const bw = Object.values(l.campaigns).find(x => x.name === 'Bloodwine'); const sel = [...document.querySelectorAll('#world_info option:checked')].map(o => o.textContent); return { miros: c.books, bloodwine: bw.books, on: sel }; }, base);
    console.log('  after ticking ELD - Mara:', JSON.stringify(onNow));
    check('ticking another files it with Miros only, and SillyTavern has both switched on', JSON.stringify(bl) === '["ELD - Nero:true","ELD - Mara:true"]' && onNow.miros.includes('ELD - Mara') && onNow.miros.includes('ELD - Nero') && !onNow.bloodwine.includes('ELD - Mara') && onNow.on.includes('ELD - Mara') && onNow.on.includes('ELD - Nero'), JSON.stringify([bl, onNow]));
  }
  // The chat in front is a chapter of Bloodwine's while Miros is the campaign picked (it has no story in The Eld yet):
  // nothing of that chapter is listed, ended or started under Miros's name.
  {
    const look = async (mark) => page.evaluate(async ({ b, mark }) => {
      const a = await import(`${b}/systems/ui/atlas.js`); const c = SillyTavern.getContext();
      a.closeAtlas();
      if (mark) c.chatMetadata.dooms_hub = mark; else delete c.chatMetadata.dooms_hub;
      a.openAtlas(); await new Promise(r => setTimeout(r, 1500));
      const el = document.getElementById('dooms-atlas'); if (!el) return null;
      const text = el.innerText.replace(/\s+/g, ' ');
      return { tabs: [...el.querySelectorAll('.dooms-atlas-tab')].map(x => x.innerText.trim()), text, dash: (el.querySelector('.dooms-dash') || { innerText: '' }).innerText.replace(/\s+/g, ' '), acts: [...el.querySelectorAll('[data-act]')].map(x => x.getAttribute('data-act')) };
    }, { b: base, mark });
    const theirs = await look({ v: 1, world: 'hask~2', scene: 's1', title: 'Part s1' });
    console.log('  a Bloodwine chapter in front, Miros picked:', JSON.stringify(theirs && { tabs: theirs.tabs, dash: theirs.dash.slice(0, 400) }));
    await shot('10-another-campaigns-chapter.png');
    check('a Bloodwine chapter in front while Miros is picked: the Atlas says whose chapter it is', !!theirs && /is a chapter of Bloodwine, not of Miros/.test(theirs.text), theirs ? theirs.text.slice(0, 300) : '');
    check('and offers none of it under Miros: no Chapters tab, no End chapter, no Undo, no Start, no chapter count', !!theirs && !theirs.tabs.includes('Chapters') && !/End chapter/.test(theirs.text) && !/Chapters \d+ so far/.test(theirs.text) && !/is being played/.test(theirs.text) && !theirs.acts.some(x => /^(end-scene|start-scene|undo-end|scene-end|dash-start)$/.test(x)), theirs ? JSON.stringify([theirs.tabs, theirs.acts]) : '');
    const back = await look(null);
    check('with that mark gone the dashboard is the new chat\'s again', !!back && /Start chapter 1: read this chat first/.test(back.dash), back ? back.dash.slice(0, 200) : '');
  }
  // The chat carries The Eld already and is no story yet; the campaign that is on sits in no world (D244): the walk-through
  // comes up, not the old panel, and puts that campaign in the world picked. "Not now" opens the Atlas as it was.
  {
    const arm = async (id, name) => page.evaluate(async ({ b, id, name }) => {
      const a = await import(`${b}/systems/ui/atlas.js`); const st = await import(`${b}/core/state.js`); const l = st.extensionSettings.lorebook;
      a.closeAtlas();
      l.campaigns[id] = { id, name, icon: 'fa-book', color: '#e94560', books: [] }; if (Array.isArray(l.campaignOrder)) l.campaignOrder.push(id);
      l.activeCampaignId = id;
      a.openAtlas(); await new Promise(r => setTimeout(r, 1500));
    }, { b: base, id, name });
    await arm('campaign_later', 'Later');
    t = await joinText(); await shot('11-held-ask.png');
    check('a chat that carries a world, with the campaign that is on in no world: the walk-through asks, and names the campaign', /not part of the Atlas system yet/.test(t) && /Later is the campaign that is on, and it is in no world yet/.test(t), t.slice(0, 300));
    await press('[data-join="go:how"]'); await press('[data-join="go:worlds"]');
    await page.click('#dooms-atlas-join [data-join="world"][data-id="hask"]'); await sleep(500);
    t = await joinText(); await shot('12-held-put.png');
    check('picking a world offers to put that campaign in it, and says the campaigns there stay', /Put Later in The Eld\?/.test(t) && /The campaigns already in The Eld stay as they are/.test(t), t.slice(0, 300));
    await press('[data-join="use-held"]'); await sleep(2500);
    t = await joinText(); h = await hubNow();
    check('it is put there: Later is a campaign in The Eld, beside Bloodwine and Miros, and no story moved', /Later is a campaign in The Eld/.test(t) && h.campaigns.campaign_later && h.campaigns.campaign_later.world === 'hask' && h.campaigns[BW].world === 'hask' && Object.values(h.campaigns).filter(c => c.world === 'hask').length === 3 && h.stories.hask[0] === BW && h.stories['hask~2'][0] === BW, JSON.stringify([t.slice(0, 120), h.campaigns]));
    await press('[data-join="go:ready"]'); await press('[data-join="great"]'); await sleep(1500);
    await arm('campaign_maybe', 'Maybe');
    await press('[data-join="close"]'); await sleep(1500);
    const gate = await page.evaluate(() => { const a = document.getElementById('dooms-atlas'); const g = a && a.querySelector('.dooms-atlas-gate'); return g ? g.innerText.replace(/\s+/g, ' ') : ''; });
    await shot('13-not-now-gate.png');
    check('Not now opens the Atlas as it was, and its panel says only what is true', /Maybe is in no world yet/i.test(gate) && /shares it with the other campaigns there/.test(gate) && /in it too, and stay/.test(gate) && !/without one/.test(gate) && !/has one world/.test(gate), gate.slice(0, 500));
    await page.evaluate(async (b) => { const st = await import(`${b}/core/state.js`); const l = st.extensionSettings.lorebook; delete l.campaigns.campaign_maybe; l.activeCampaignId = 'campaign_later'; }, base);
  }
  await page.evaluate(async () => SillyTavern.getContext().saveSettingsDebounced()); await sleep(2000);
  await open(); h = await hubNow();
  check('after another reload everything is as it was left', !!h.campaigns[BW] && Object.keys(h.campaigns).length === 4 && h.stories.hask[0] === BW, JSON.stringify(h.campaigns));
  check('no errors on the page', errors.length === 0, errors.slice(0, 4).join(' | '));
} catch (e) { failed++; console.log('CRASH', String(e && e.stack || e).slice(0, 900)); }
finally { if (browser) await browser.close(); st.kill(); model.close(); }
console.log(failed ? `${failed} failure(s)` : 'all pass'); process.exit(failed ? 1 : 0);
