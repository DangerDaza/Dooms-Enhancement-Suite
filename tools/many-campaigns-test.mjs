#!/usr/bin/env node
/**
 * One world, many campaigns (D238), the pure parts: the carry-over from one
 * campaign per world, on a hub shaped like a real one (two worlds with two
 * stories each, a world in no campaign), and the readers after it.
 *
 * Usage:  node tools/many-campaigns-test.mjs   (from the repo root)
 * Exit:   0 = all pass, 1 = a failure
 */
import {
    normalizeHub, normalizeWorldEntry, normalizeScene, carryCampaigns, storyCampaignOf, campaignWorldId, campaignsInWorld, campaignStoryIds, worldsByCampaign,
} from '../src/utils/hub.js';

let failed = 0;
const check = (name, ok, detail = '') => { if (ok) console.log(`pass  ${name}`); else { failed++; console.log(`FAIL  ${name}`); if (detail) console.log(`      ${detail}`); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const sc = (id, extra = {}) => normalizeScene({ id, title: id, status: 'ended', chat: `${id}.jsonl`, place: { label: '' }, startedAt: 10, endedAt: 20, ...extra });
const story = (o) => normalizeWorldEntry(o);
const mem = (at) => ({ v: 1, takenAt: at, scene: 's0', stores: {}, facts: {} });

// Shaped like a player's hub before the carry-over: The Eld (hask) in Bloodwine with two stories, the second naming no
// campaign; Night City in Nightcity with two; Starclaw Suramar in none. The ids of the campaigns are the Lore Library's.
const BW = 'campaign_1796409334343_bw';
const FD = 'campaign_1790000000000_fd';
const NC = 'campaign_1794000000000_nc';
const SC = 'campaign_1793000000000_sc';
const MR = 'campaign_1797622588572_mr';
const OLD_ELD = 'campaign_1789102640276_lzxaxj';
const rawHub = {
    v: 1,
    worlds: {
        hask: story({ campaign: BW, memory: mem(100), scenes: [sc('s0', { chat: 'Morzan - first' }), sc('s1')], continuity: { people: [], threads: [], seq: 0, book: { name: 'First Descent - Scenes Continuity', people: {}, threads: null } } }),
        'hask~2': story({ memory: mem(300), scenes: [sc('s0', { chat: 'Raeth - first' }), sc('s1')], continuity: { people: [], threads: [], seq: 0, book: { name: 'Bloodwine (Raeth Flameveil)', people: {}, threads: null } } }),
        'night-city-escrow': story({ campaign: NC, memory: mem(50), scenes: [sc('s0', { chat: 'Jack' })] }),
        'night-city-escrow~2': story({ memory: mem(60), scenes: [sc('s0', { chat: 'Eli' })] }),
        'starclaw-suramar-run2': story({ memory: mem(70), scenes: [sc('s0', { chat: 'Starclaw' })] }),
    },
    maps: {},
    news: {},
};
const settingsWith = (hub) => ({
    liveWorld: { customPacks: { hask: '{"name":"The Eld"}', 'night-city-escrow': '{"name":"Night City"}', 'starclaw-suramar-run2': '{"name":"Starclaw Suramar"}' } },
    lorebook: { enabled: true, activeCampaignId: MR, campaignOrder: [OLD_ELD, FD, SC, NC, BW, MR], campaigns: { [OLD_ELD]: { name: 'The Eld', books: ['ELD - Akitsu'] }, [FD]: { name: 'First Descent', books: [] }, [SC]: { name: 'Starclaw', books: [] }, [NC]: { name: 'Nightcity', books: [] }, [BW]: { name: 'Bloodwine', books: [] }, [MR]: { name: 'Miros', books: [] } } },
    hub,
});

console.log('the carry-over (D238)');
{
    const raw = JSON.parse(JSON.stringify(rawHub));
    const r = carryCampaigns(raw);
    const w = r.hub.worlds;
    check('each story of a world takes the campaign its world had; a story that named one keeps it', r.changed && storyCampaignOf(w, 'hask') === BW && storyCampaignOf(w, 'hask~2') === BW && storyCampaignOf(w, 'night-city-escrow') === NC && storyCampaignOf(w, 'night-city-escrow~2') === NC);
    check('a world in no campaign stays in none', storyCampaignOf(w, 'starclaw-suramar-run2') === '');
    check('each campaign is said to sit in the world it had', same(r.hub.campaigns, { [BW]: { world: 'hask' }, [NC]: { world: 'night-city-escrow' } }), JSON.stringify(r.hub.campaigns));
    check('what the links were is handed back, to keep', same(r.before, { worlds: { hask: BW, 'night-city-escrow': NC }, campaigns: {} }), JSON.stringify(r.before));
    check('nothing else of a story changes: scenes, memory and its continuity book are as they were', same({ ...w.hask, campaign: '' }, { ...raw.worlds.hask, campaign: '' }) && same({ ...w['hask~2'], campaign: '' }, raw.worlds['hask~2']));
    check('the hub handed in is not changed', raw.worlds['hask~2'].campaign === '' && raw.campaigns === undefined);
    const again = carryCampaigns(r.hub);
    check('run a second time it changes nothing', again.changed === false && again.hub === r.hub && again.before === null);
    const kept = normalizeHub(r.hub);
    check('the carried hub is kept as it is when made safe, marked as carried', kept.campaignsCarried === 1 && same(kept.campaigns, r.hub.campaigns) && kept.worlds['hask~2'].campaign === BW);
    check('a hub made safe before any carry-over is not marked', normalizeHub(rawHub).campaignsCarried === 0 && same(normalizeHub(rawHub).campaigns, {}));
    check('a broken campaign link is dropped when made safe', same(normalizeHub({ campaigns: { a: { world: 'x' }, b: 'no', c: { world: '' } } }).campaigns, { a: { world: 'x' } }));
    // Two worlds that named one campaign (from before one campaign, one world): it sits in the one most played.
    const two = carryCampaigns({ worlds: { a: story({ campaign: 'c', memory: mem(5), scenes: [sc('s0')] }), b: story({ campaign: 'c', memory: mem(9), scenes: [sc('s0'), sc('s1'), sc('s2')] }) } });
    check('two worlds that named one campaign: it sits in the one most played, and each world\'s stories keep it', two.hub.campaigns.c.world === 'b' && two.hub.worlds.a.campaign === 'c');
    check('an empty or missing hub is carried without a fuss', carryCampaigns(null).changed === true && same(carryCampaigns(undefined).hub.campaigns, {}));
}

console.log('\nreading a hub with many campaigns in a world (D238)');
{
    let hub = carryCampaigns(JSON.parse(JSON.stringify(rawHub))).hub;
    // What the player then asked for: Morzan's story into First Descent, Miros into The Eld, Starclaw into its campaign.
    hub = { ...hub, worlds: { ...hub.worlds, hask: { ...hub.worlds.hask, campaign: FD } }, campaigns: { ...hub.campaigns, [FD]: { world: 'hask' }, [MR]: { world: 'hask' }, [SC]: { world: 'starclaw-suramar-run2' } } };
    const settings = settingsWith(hub);
    check('a world holds every campaign that sits in it, in the Lore Library\'s order', same(campaignsInWorld(settings, 'hask').map(c => c.name), ['First Descent', 'Bloodwine', 'Miros']));
    check('a campaign\'s world is the one it sits in', campaignWorldId(settings, BW) === 'hask' && campaignWorldId(settings, MR) === 'hask' && campaignWorldId(settings, FD) === 'hask' && campaignWorldId(settings, NC) === 'night-city-escrow');
    check('the old campaign named after the world sits in none: nothing points at it', campaignWorldId(settings, OLD_ELD) === '' && !campaignsInWorld(settings, 'hask').some(c => c.id === OLD_ELD));
    check('a campaign\'s stories are its own, never another\'s of the same world', same(campaignStoryIds(settings, FD), ['hask']) && same(campaignStoryIds(settings, BW), ['hask~2']) && same(campaignStoryIds(settings, MR), []) && same(campaignStoryIds(settings, NC), ['night-city-escrow', 'night-city-escrow~2']));
    const list = worldsByCampaign(settings);
    const eld = list.find(x => x.id === 'hask');
    check('the list of worlds names every campaign in each, and the first story\'s as its first', eld.campaign === FD && same(eld.campaigns.map(c => c.id), [FD, BW, MR]) && eld.stories === 2, JSON.stringify(eld));
    check('a campaign sitting in a world with no story of its own yet still counts as there', list.find(x => x.id === 'starclaw-suramar-run2').campaigns.length === 1);
    // A campaign whose world is no longer the player's sits in none.
    const lost = settingsWith({ ...hub, campaigns: { ...hub.campaigns, [MR]: { world: 'gone-world' } } });
    check('a campaign whose world is gone sits in none', campaignWorldId(lost, MR) === '');
    // A hub not carried over yet reads the same as one that was.
    const fresh = settingsWith(JSON.parse(JSON.stringify(rawHub)));
    check('a hub not carried over yet is read as if it were', campaignWorldId(fresh, BW) === 'hask' && same(campaignStoryIds(fresh, BW), ['hask', 'hask~2']) && same(campaignsInWorld(fresh, 'hask').map(c => c.id), [BW]));
}

console.log(failed ? `\n${failed} FAILED` : '\nall pass');
process.exit(failed ? 1 : 0);
