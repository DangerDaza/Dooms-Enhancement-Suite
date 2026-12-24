/*
 * Doom's Enhancement Suite for SillyTavern — Character Workshop: Relationships tab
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
 * The Workshop's Relationships tab (docs/relationships-plan.md, step 2).
 * Loaded the first time the tab is opened.
 *
 * Unlike the other tabs it is not part of the Workshop's draft: a
 * relationship belongs to the chat that is open, so a feeling set here is
 * kept at once (features/bonds.js `setBondFeeling`) and the Workshop's Save
 * and Cancel have no say over it. The tab says so.
 *
 * For a character: how they feel about each person (a slider a feeling,
 * with its word, and the reasons the story gave), someone to add, and how
 * the others feel about them (read only: that is the others' own tab).
 * For the player's card: only the second, since the player's own feelings
 * are theirs to decide.
 */
import { escapeHtml, escapeAttr } from '../../utils/html.js';
import { MAX, feelingsOn, feelingWords, standingWords, saysSomething, bondKey } from '../../utils/bonds.js';
import { getBonds, isBondsOn, setBondFeeling, clearBondHand, BONDS_CHANGED_EVENT } from '../features/bonds.js';

let last = null;            // { host, ctx }
let bound = new WeakSet();
let listening = false;
/** People added to a character's tab this session who have no relationship yet: name (small letters) → [names]. */
const added = new Map();

const sameName = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

function sliderHtml(f, value, hand) {
    const min = f.two ? -MAX : 0;
    const word = feelingWords(f.id, value) || 'nothing to speak of';
    return `<div class="cw-bond-row${hand ? ' is-hand' : ''}" data-feeling="${f.id}">
            <label class="cw-bond-name">${f.label}</label>
            <input type="range" class="cw-bond-slider" min="${min}" max="${MAX}" step="1" value="${Math.round(value)}" aria-label="${f.label}" />
            <span class="cw-bond-word">${escapeHtml(word)}</span>
            ${hand ? `<button type="button" class="cw-bond-undo" data-act="unset" title="Set by hand. Click to let go: the story's own sum stands again."><i class="fa-solid fa-rotate-left" aria-hidden="true"></i></button>` : '<span class="cw-bond-undo-gap" aria-hidden="true"></span>'}
        </div>`;
}

function reasonsHtml(b) {
    if (!b || !b.reasons.length) return '';
    const rows = b.reasons.slice(-6).reverse().map(r => {
        const moves = r.deltas.filter(d => d.delta).map(d => `${d.id} ${d.delta > 0 ? '\u2191' : '\u2193'}`).join(', ') || (r.faded ? 'passed' : r.deltas.some(d => d.before) ? 'before it was set by hand' : 'no change');
        return `<li class="dooms-bond-reason${r.faded ? ' is-faded' : ''}${r.big ? ' is-big' : ''}"><span class="dooms-bond-moves">${escapeHtml(moves)}</span><span class="dooms-bond-why">${escapeHtml(r.text)}</span></li>`;
    }).join('');
    return `<ul class="dooms-bond-reasons">${rows}</ul>`;
}

function cardHtml(from, to, b, cfg) {
    const values = b ? b.values : {};
    const at = b && b.at ? b.at : {};
    const words = b ? standingWords(b, cfg) : '';
    return `<article class="cw-bond" data-from="${escapeAttr(from)}" data-to="${escapeAttr(to)}">
            <div class="cw-bond-head"><b>${escapeHtml(to)}</b><span class="dooms-bond-words">${escapeHtml(words || 'nothing settled yet')}</span></div>
            ${b && b.now ? `<p class="cw-bond-now">${escapeHtml(b.now)}</p>` : ''}
            ${feelingsOn(cfg).map(f => sliderHtml(f, values[f.id] || 0, at[f.id] !== undefined)).join('')}
            ${reasonsHtml(b)}
            ${b && b.why && b.why.length ? `<p class="cw-bond-hint cw-bond-earlier">From earlier chapters: ${escapeHtml(b.why.join('; '))}</p>` : ''}
        </article>`;
}

function render() {
    if (!last || !last.host || !last.host.isConnected) return;
    const { host, ctx } = last;
    const name = String(ctx.name || '').trim();
    const head = '<h4>&#128149; Relationships <span class="rpg-accordion-badge rpg-beta-badge">Beta</span></h4>';
    if (!isBondsOn()) {
        host.innerHTML = `${head}<p class="cw-bond-hint">Relationships are off. Settings \u2192 Stats \u2192 Relationships switches them on.</p>`;
        return;
    }
    const { bonds, people, player, cfg } = getBonds();
    const note = '<p class="cw-bond-hint">A relationship belongs to the chat that is open, and is built from what happens in it. What you set here is kept at once (Save and Cancel below do not touch it) and the story moves it on from there.</p>';
    const all = [...bonds.values()];
    const toward = all.filter(b => sameName(b.to, name) && saysSomething(b, cfg));
    const towardHtml = toward.length
        ? `<ul class="cw-bond-toward">${toward.map(b => `<li><b>${escapeHtml(b.from)}</b> <span class="dooms-bond-words">${escapeHtml(standingWords(b, cfg) || 'nothing settled yet')}</span></li>`).join('')}</ul>`
        : '<p class="cw-bond-hint">Nobody yet.</p>';
    const isPlayer = !!ctx.isUser || sameName(name, player);
    if (isPlayer) {
        const other = ctx.isUser && player && !sameName(name, player) ? `<p class="cw-bond-hint">In this chat you are playing ${escapeHtml(player)}, so what is below is about ${escapeHtml(name)} only where the story has them as a character.</p>` : '';
        host.innerHTML = `${head}${note}${other}<div class="cw-bond-section-title">How the others feel about ${escapeHtml(name)}</div>${towardHtml}<p class="cw-bond-hint">To change one, open that character's own Relationships tab. Your own character's feelings are not tracked: they are yours to decide.</p>`;
        return;
    }
    const mine = all.filter(b => sameName(b.from, name));
    const extra = (added.get(name.toLowerCase()) || []).filter(n => !mine.some(b => sameName(b.to, n)));
    const order = (b) => (sameName(b.to, player) ? 0 : 1);
    mine.sort((a, b) => order(a) - order(b) || a.to.localeCompare(b.to));
    const cards = [...mine.map(b => cardHtml(name, b.to, b, cfg)), ...extra.map(n => cardHtml(name, n, null, cfg))].join('');
    const taken = new Set([...mine.map(b => b.to.toLowerCase()), ...extra.map(n => n.toLowerCase()), name.toLowerCase()]);
    const others = people.filter(p => !taken.has(p.name.toLowerCase()));
    const adder = others.length
        ? `<div class="cw-bond-add"><select class="rpg-select cw-bond-add-pick" aria-label="Add someone"><option value="">Add someone\u2026</option>${others.map(p => `<option value="${escapeAttr(p.name)}">${escapeHtml(p.name)}${p.player ? ' (you)' : ''}</option>`).join('')}</select></div>`
        : '';
    host.innerHTML = `${head}${note}
        <div class="cw-bond-section-title">How ${escapeHtml(name)} feels about\u2026</div>
        ${cards || '<p class="cw-bond-hint">Nobody yet. The story adds people as things happen, or add someone below and set where they start.</p>'}
        ${adder}
        <div class="cw-bond-section-title">How the others feel about ${escapeHtml(name)}</div>
        ${towardHtml}`;
}

function bindOnce(host) {
    if (bound.has(host)) return;
    bound.add(host);
    // The word follows the slider while it is dragged; the value is kept when it is let go.
    host.addEventListener('input', (e) => {
        const t = e.target;
        if (!t.classList || !t.classList.contains('cw-bond-slider')) return;
        const row = t.closest('.cw-bond-row');
        const word = row && row.querySelector('.cw-bond-word');
        if (word) word.textContent = feelingWords(row.dataset.feeling, Number(t.value)) || 'nothing to speak of';
    });
    host.addEventListener('change', (e) => {
        const t = e.target;
        if (t.classList && t.classList.contains('cw-bond-slider')) {
            const card = t.closest('.cw-bond');
            const row = t.closest('.cw-bond-row');
            if (card && row) setBondFeeling(card.dataset.from, card.dataset.to, row.dataset.feeling, Number(t.value));
            return;
        }
        if (t.classList && t.classList.contains('cw-bond-add-pick') && t.value && last) {
            const key = String(last.ctx.name || '').toLowerCase();
            added.set(key, [...(added.get(key) || []), t.value]);
            render();
        }
    });
    host.addEventListener('click', (e) => {
        const btn = e.target.closest ? e.target.closest('[data-act="unset"]') : null;
        if (!btn) return;
        const card = btn.closest('.cw-bond');
        const row = btn.closest('.cw-bond-row');
        if (card && row) clearBondHand(card.dataset.from, card.dataset.to, row.dataset.feeling);
    });
}

/**
 * @param {HTMLElement} host  #cw-bonds-pane
 * @param {{ name: string, isUser: boolean }} ctx
 */
export function renderBondsPane(host, ctx) {
    if (!host) return;
    last = { host, ctx: { ...ctx } };
    bindOnce(host);
    if (!listening) {
        listening = true;
        try { window.addEventListener(BONDS_CHANGED_EVENT, () => render()); } catch (e) { /* no window */ }
    }
    render();
}

/** For tests: the key a pair is kept under. */
export const keyOf = bondKey;
