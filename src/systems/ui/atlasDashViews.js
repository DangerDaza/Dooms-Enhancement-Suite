/**
 * The world's dashboard (docs/long-shot-plan.md D240): what the Atlas opens
 * on once a chat is part of a world, as Dazia drew it (2026-12-23): the
 * time and the weather, what has changed in the world, the chapter being
 * played with End chapter, the ways to the chapters, the map and the
 * clocks, and Start a chapter. Everything else of the Atlas is one step
 * in, under named sections. Pure: the data in, the markup out; every
 * button carries a `data-act` the Atlas already answers.
 */
import { escapeHtml } from '../../utils/html.js';

const e = (s) => escapeHtml(String(s ?? ''));
const attr = (s) => e(s).replace(/"/g, '&quot;');
const btn = (act, label, { icon = '', primary = false, extra = '', title = '', off = false } = {}) =>
    `<button type="button" class="dooms-atlas-btn${primary ? ' is-primary' : ''}" data-act="${attr(act)}"${extra}${title ? ` title="${attr(title)}"` : ''}${off ? ' disabled' : ''}>${icon ? `<i class="fa-solid ${attr(icon)}" aria-hidden="true"></i> ` : ''}<span>${e(label)}</span></button>`;

/** A world's visible clocks, as they stand: [{ label, value, max }]. */
export function dashClocks(pack, state) {
    const defs = pack && Array.isArray(pack.clocks) ? pack.clocks : [];
    const now = state && state.clocks && typeof state.clocks === 'object' ? state.clocks : {};
    return defs.filter(c => c && !c.hidden).map(c => {
        const v = Number.isInteger(now[c.id]) ? now[c.id] : c.start;
        return { label: c.label || c.id, value: Math.max(0, Math.min(v, c.max)), max: c.max };
    });
}

/**
 * The dashboard's markup.
 * @param {{ facts?: object, changes?: { text: string, gameDate?: string }[], clocks?: { label: string, value: number, max: number }[],
 *   open?: { id: string, number: string|number, title?: string, here: boolean }|null, chapters?: number|null (null: the world has no chapters to list yet, so no way to them), places?: number,
 *   start?: { ok: boolean, number?: number, why?: string }, undo?: { number: string|number }|null, read?: boolean, story?: string,
 *   canAdvance?: boolean, advancing?: boolean, world?: string, panel?: string }} d
 */
export function atlasDashHtml(d = {}) {
    const f = d.facts || {};
    const when = [f.date, f.time].filter(Boolean).join(', ');
    const changes = Array.isArray(d.changes) ? d.changes.slice(0, 5) : [];
    const clocks = Array.isArray(d.clocks) ? d.clocks : [];
    const start = d.start || { ok: false };
    const open = d.open || null;
    const now = `<div class="dooms-dash-tile is-now"><span class="dooms-dash-label">Now${d.story ? ` in ${e(d.story)}` : ''}</span><b>${when ? e(when) : 'No date yet'}</b><span>${[f.weather, f.location].filter(Boolean).map(e).join(' · ') || 'No weather or place in the tracker yet'}</span></div>`;
    const changed = `<div class="dooms-dash-tile"><span class="dooms-dash-label">What's changed in the world</span>${changes.length ? `<ul>${changes.map(c => `<li>${e(c.text)}${c.gameDate ? ` <small>(${e(c.gameDate)})</small>` : ''}</li>`).join('')}</ul>` : '<span class="dooms-dash-muted">Nothing has changed yet.</span>'}</div>`;
    const bar = open
        ? `<div class="dooms-dash-open" role="status"><span><i class="fa-solid fa-circle-play" aria-hidden="true"></i> Chapter ${e(open.number)}${open.title ? `, <b>${e(open.title)}</b>,` : ''} is being played.</span><span class="dooms-dash-acts">${open.here ? '' : btn('scene-go', 'Go to it', { extra: ` data-id="${attr(open.id)}"` })}${open.here ? btn('end-scene', `End chapter ${open.number}`, { icon: 'fa-flag-checkered', primary: true, title: 'Write the record of this chapter and remember it; the next one starts fresh' }) : ''}</span></div>`
        : '';
    const panel = d.panel === 'clocks'
        ? `<div class="dooms-dash-panel"><h3>Clocks</h3>${clocks.length ? clocks.map(c => `<div class="dooms-dash-clock"><span>${e(c.label)}</span><span class="dooms-dash-segs" aria-label="${c.value} of ${c.max}">${Array.from({ length: c.max }, (_, i) => `<i class="${i < c.value ? 'is-on' : ''}"></i>`).join('')}</span><small>${c.value}/${c.max}</small></div>`).join('') : '<p class="dooms-dash-muted">This world has no clocks yet. Add them under World setup.</p>'}</div>`
        : '';
    const big = `<div class="dooms-dash-big">
        ${d.chapters == null ? '' : `<button type="button" class="dooms-dash-tilebtn" data-act="tab" data-tab="scenes"><i class="fa-solid fa-book" aria-hidden="true"></i><b>Chapters</b><span>${Number(d.chapters) || 0} so far</span></button>`}
        <button type="button" class="dooms-dash-tilebtn" data-act="tab" data-tab="places"><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i><b>Map</b><span>${Number(d.places) || 0} places</span></button>
        <button type="button" class="dooms-dash-tilebtn${d.panel === 'clocks' ? ' is-on' : ''}" data-act="dash-clocks" aria-expanded="${d.panel === 'clocks'}"><i class="fa-solid fa-clock" aria-hidden="true"></i><b>Clocks</b><span>${clocks.length} running</span></button>
    </div>`;
    const startRow = open && open.here ? '' : `<div class="dooms-dash-acts">${d.read
        ? btn('scenes', 'Start chapter 1: read this chat first', { icon: 'fa-feather', primary: true, title: 'Reads the chat so far into the story, then the first chapter can start' })
        : start.ok ? btn('scene-new', `Start chapter ${start.number || ''}`.trim(), { icon: 'fa-plus', primary: true }) : `<span class="dooms-dash-muted">${e(start.why || '')}</span>`}</div>`;
    const undo = d.undo ? `<p>${btn('end-undo', `Undo the End of chapter ${d.undo.number}`, { icon: 'fa-rotate-left' })}</p>` : '';
    const more = `<div class="dooms-dash-more">
        ${btn('tab', 'People', { icon: 'fa-users', extra: ' data-tab="people"' })}
        ${btn('tab', 'World news', { icon: 'fa-newspaper', extra: ' data-tab="news"' })}
        ${btn('tab', 'Rumours', { icon: 'fa-comments', extra: ' data-tab="rumours"' })}
        ${btn('tab', 'Hooks', { icon: 'fa-signs-post', extra: ' data-tab="hooks"' })}
        ${btn('advance', d.advancing ? 'Advancing…' : 'Move the world on now', { icon: 'fa-forward', off: !d.canAdvance || d.advancing, title: 'The people, the clocks and the news move on, without playing a chapter' })}
        ${btn('edit', 'World setup', { icon: 'fa-pen', title: `Places, clocks, cast and the generated ground of ${d.world || 'this world'}: shared by every campaign in it` })}
    </div>`;
    return `<div class="dooms-dash">${bar}<div class="dooms-dash-tiles">${now}${changed}</div>${big}${panel}${startRow}${undo}<h3 class="dooms-dash-h">More</h3>${more}</div>`;
}
