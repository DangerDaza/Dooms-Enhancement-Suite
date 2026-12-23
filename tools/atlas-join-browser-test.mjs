#!/usr/bin/env node
/**
 * Adding a chat to the Atlas (docs/long-shot-plan.md D239), in a real
 * browser: every step of the walk-through drawn with its sheet at desk
 * and phone size, nothing wider than the screen, every button at least
 * 40px tall, and Back on every step that has a step before it.
 *
 * Usage:  node tools/atlas-join-browser-test.mjs [--shots [--out=dir]]
 * Exit:   0 = all pass (or skipped with no Playwright), 1 = a failure
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv.includes('--shots');
const shotArg = process.argv.find(a => a.startsWith('--out='));
let shotDir = '';
if (shots) { shotDir = shotArg ? shotArg.slice(6) : mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'des-join-')); mkdirSync(shotDir, { recursive: true }); }

function loadPlaywright() {
    const require = createRequire(import.meta.url);
    for (const spec of ['playwright', '/opt/node-tools/node_modules/playwright']) {
        try { return require(spec); } catch (e) { /* next */ }
    }
    return null;
}
const pw = loadPlaywright();
if (!pw) { console.log('atlas-join-browser-test: skipped (no Playwright with Chromium on this machine)'); process.exit(0); }

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
const harness = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/styles/atlas-join.css">
<style>html, body { margin: 0; background: #222; font-family: sans-serif; }</style></head>
<body><div id="dooms-atlas-join"></div>
<script type="module">
import { joinState, joinStepHtml, joinShellHtml, JOIN_STEPS } from '/src/utils/atlasJoin.js';
const data = { worlds: [{ id: 'hask', name: 'The Eld', campaigns: [{ id: 'fd', name: 'First Descent' }, { id: 'bw', name: 'Bloodwine' }], stories: 2, scenes: 3 }, { id: 'nc', name: 'Night City', campaigns: [{ id: 'nc', name: 'Nightcity' }], stories: 2, scenes: 5 }, { id: 'ss', name: 'Starclaw Suramar', campaigns: [], stories: 1, scenes: 2 }],
  books: ['MR - Miros', 'MR - Ottla', 'MR - Andros'], chars: ['Andros', 'Ottla', 'Morzan Redfall', 'Raeth Flameveil'], storiesOf: (id) => id === 'nc' ? ["Jack's story", "Eli Vega's story"] : ['Raeth Flameveil'] };
window.steps = JOIN_STEPS;
window.show = (at) => {
  const s = { ...joinState(), at, hist: at === 'ask' ? [] : ['ask'], world: { id: 'hask', name: 'The Eld' }, alt: { camp: { id: 'nc', name: 'Nightcity' }, name: "Eli Vega's story" }, camp: { ...joinState().camp, name: 'Miros', books: 'yes' }, fresh: { ...joinState().fresh, info: at === 'fresh' } };
  document.getElementById('dooms-atlas-join').innerHTML = joinShellHtml(joinStepHtml(s, data));
};
window.ready = true;
</script></body></html>`;

const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/join.html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(harness); return; }
    const file = normalize(join(repo, decodeURIComponent(url.pathname)));
    if (!file.startsWith(repo)) { res.writeHead(403); res.end(); return; }
    try { const body = await readFile(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }); res.end(body); } catch (e) { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let failed = 0;
const check = (name, ok, detail = '') => { if (ok) console.log(`pass  ${name}`); else { failed++; console.log(`FAIL  ${name}`); if (detail) console.log(`      ${detail}`); } };

const browser = await pw.chromium.launch();
try {
    for (const [label, viewport] of [['desk', { width: 1200, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
        const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
        const errors = [];
        page.on('pageerror', (err) => errors.push(String(err)));
        await page.goto(`http://127.0.0.1:${port}/join.html`);
        await page.waitForFunction(() => window.ready === true);
        const steps = await page.evaluate(() => window.steps);
        for (const at of steps) {
            await page.evaluate((a) => window.show(a), at);
            const m = await page.evaluate(() => {
                const card = document.querySelector('.dooms-join-card');
                const r = card.getBoundingClientRect();
                const small = [...card.querySelectorAll('button')].filter(b => !b.classList.contains('dooms-join-link') && b.getBoundingClientRect().height < 40).map(b => b.textContent.trim() || b.getAttribute('aria-label'));
                return { wide: document.documentElement.scrollWidth > innerWidth, right: r.right <= innerWidth + 0.5, small, back: !!card.querySelector('[data-join="back"]'), heading: !!card.querySelector('h2') };
            });
            check(`${label}: "${at}" fits the screen and every button can be pressed`, !m.wide && m.right && !m.small.length && m.heading, JSON.stringify(m));
            const needsBack = !['ask', 'done', 'alt-og', 'ready'].includes(at);
            check(`${label}: "${at}" ${needsBack ? 'has' : 'needs no'} Back`, m.back === needsBack, JSON.stringify(m));
            if (shotDir) await page.screenshot({ path: join(shotDir, `join-${label}-${at}.png`) });
        }
        check(`${label}: no page errors`, !errors.length, errors.join(' | '));
        await page.close();
    }
} finally {
    await browser.close();
    server.close();
}
if (shotDir) console.log(`pictures in ${shotDir}`);
console.log(failed ? `\n${failed} FAILED` : '\nall pass');
process.exit(failed ? 1 : 0);
