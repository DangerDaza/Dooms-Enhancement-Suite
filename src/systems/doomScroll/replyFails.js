/**
 * When a reply fails: what happened, in words.
 *
 * SillyTavern says why a reply failed in a notice that is gone in a few
 * seconds, and about some failures it says nothing at all (a connection
 * that dropped while the reply was written, an error page from a tunnel,
 * a reply that came back empty). This module keeps what could be learned
 * about one reply while it was asked for, and when it ends without a reply
 * turns that into a failure: a few plain words, what the service or
 * SillyTavern itself said, and everything as it came, for the detail.
 *
 * What it is told:
 *
 *   begin(type, messages)   a reply is being asked for (src/stChat.js)
 *   sent(mine)              its request is leaving          (SillyTavern's GENERATE_AFTER_DATA)
 *   received(mine)          a reply was handed over         (SillyTavern's MESSAGE_RECEIVED)
 *   stopped(mine)           it was stopped on purpose       (SillyTavern's GENERATION_STOPPED)
 *   request()               the request itself: what answers it is noted on what this hands back (src/replyAnswers.js)
 *   end(mine, how)          SillyTavern is done with it: what it answered or threw
 *
 * and, while one is under way, every error notice SillyTavern puts on the
 * screen (src/stNotices.js, handed in as `notices`).
 *
 * Nothing is kept. A failure is about the newest message of the open chat
 * as the reply left it: `current(messages)` answers it only while the chat
 * still stands that way, and it is gone when another reply is asked for,
 * when the chat moves on, or when the page is left.
 *
 * Pure: no SillyTavern, no page.
 */

const MOST_SAID = 300;      // letters of what the service said, in the note
const MOST_RAW = 2000;      // letters of one answer, in the detail
const MOST_NOTES = 8;       // notices, answers and the like kept for one reply

const KINDS = { normal: 'A new reply', regenerate: 'The reply again (Regenerate)', swipe: 'Another version of the reply', continue: 'More of the reply (Continue)' };

/** Text on one line, without the colour codes a server's console message can carry. */
const oneLine = (text) => String(text ?? '').replace(/\u001b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').trim();
const cut = (text, most) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

/** Text that says nothing: none at all, or only the dots SillyTavern puts in a reply before its first word. */
export const saysNothing = (text) => !String(text ?? '').replace(/[.…\s]/g, '');

/** 'own' (the player wrote it), 'note' (never sent to the model), 'reply', or 'none' for no message. */
const kindOfMessage = (m) => (!m ? 'none' : m.is_user ? 'own' : m.is_system ? 'note' : 'reply');

const parsed = (body) => {
    const text = String(body ?? '').trim();
    if (text[0] !== '{' && text[0] !== '[') return null;
    try { const data = JSON.parse(text); return data && typeof data === 'object' ? data : null; } catch { return null; }
};

/** Whether an answer's body is an error written as JSON, which is how SillyTavern's server passes one on (sometimes under status 200). */
export function saysError(body) {
    const data = parsed(body);
    return !!data && !Array.isArray(data) && (!!data.error || !!data.quota_error || (!!data.detail && !!data.detail.error));
}

/**
 * What an answer's body says went wrong, as one line: the message inside
 * an error written as JSON, the title of an error page, or the text
 * itself. '' when it says nothing that can be read.
 */
export function saidIn(body) {
    const text = String(body ?? '').trim();
    if (!text) return '';
    const data = parsed(text);
    if (data && !Array.isArray(data)) {
        const e = data.error ?? (data.detail && data.detail.error) ?? null;
        const inner = typeof e === 'string' ? e : e && typeof e === 'object' ? (e.message || e.code || e.type) : '';
        const said = inner || (typeof data.message === 'string' ? data.message : '') || (typeof data.response === 'string' ? data.response : '') || (typeof data.detail === 'string' ? data.detail : '');
        return cut(oneLine(typeof said === 'string' || typeof said === 'number' ? String(said) : ''), MOST_SAID);
    }
    if (data) return '';
    if (/<(!doctype|html|head|body|title|h1)\b/i.test(text)) {    // an error page: its title says what it is
        const title = /<title[^>]*>([^<]*)</i.exec(text) || /<h1[^>]*>([^<]*)</i.exec(text);
        return cut(oneLine(title ? title[1] : ''), MOST_SAID);
    }
    return cut(oneLine(text), MOST_SAID);
}

/** Whether one of SillyTavern's error notices is about the chat not being saved: something else that went wrong meanwhile. */
const aboutSaving = (n) => /could not be saved|\bsav(e|ed|ing)\b/i.test(`${n.title} ${n.text}`);

/**
 * Whether one of SillyTavern's error notices is about the reply's request:
 * headed with an API's name, as a generation error or as its own server
 * not answering, or not headed at all. A notice about something else is
 * kept for the detail and explains nothing: read as the cause, "the chat
 * could not be saved" would be blamed on the model's service.
 */
const aboutReply = (n) => (n.title ? /\bAPI\b|generation|server cannot be reached/i.test(n.title) : !aboutSaving(n));

const isPage = (body) => /<(!doctype|html|head|body|title|h1)\b/i.test(String(body ?? ''));

/** An answer that is an error: any status that is not a success, or an error written as JSON. */
const isBad = (a) => !!a && (!(a.status >= 200 && a.status < 300) || saysError(a.body));

/** What went wrong, from the status and the words that came with it: a short name for it. In order: the first that fits. */
const SORTS = [
    ['stale', (s, t) => /csrf/.test(t)],
    ['credit', (s, t) => s === 402 || /insufficient|out of credits?|quota|billing|payment required/.test(t)],
    ['rate', (s, t) => s === 429 || /rate.?limit|too many requests/.test(t)],
    ['key', (s, t) => s === 401 || s === 403 || /api.?key|unauthori[sz]ed|no auth|credentials|forbidden|permission denied/.test(t)],
    ['model', (s, t) => s === 404 || /model\b.{0,60}(not found|does not exist|doesn't exist|not available|unavailable|not supported)|no endpoints? found|unknown model|invalid model/.test(t)],
    ['size', (s, t) => s === 413 || /context (length|window|size)|maximum context|too many tokens|token limit|prompt is too long|request too large|reduce the length/.test(t)],
    ['filter', (s, t) => /moderation|content.?filter|safety|prohibited|blocked|content policy|violat/.test(t)],
    ['busy', (s, t) => s === 503 || s === 529 || /overload|at capacity|temporarily unavailable|service unavailable|try again later/.test(t)],
    ['slow', (s, t) => s === 408 || s === 504 || s === 522 || s === 524 || /timed? ?out|timeout/.test(t)],
    ['unreached', (s, t) => /socket hang up|econn|enotfound|eai_again|fetch failed|getaddrinfo|network error/.test(t)],
    ['theirs', (s) => s >= 500],
    ['asked', (s) => s === 400 || s === 422],
];

const WORDS = {
    credit: 'The model\'s service says the account is out of credit, or over its quota.',
    rate: 'The model\'s service says too many requests were sent, or the limit for now is used up. Wait a little before sending again.',
    key: 'The model\'s service didn\'t accept the API key, or the key isn\'t allowed to use this model. The key is under the plug icon in SillyTavern\'s bar at the top.',
    model: 'The model\'s service couldn\'t find what was asked for. Most often the chosen model\'s name or the service\'s address is wrong: both are under the plug icon in SillyTavern\'s bar at the top.',
    size: 'The request was too big for the model. Lower the context size in SillyTavern, or the space Dooms World Engine may use (Settings, then Narrator).',
    filter: 'The model\'s service refused to write this: its content filter stopped the reply.',
    busy: 'The model\'s service is overloaded right now. It is usually back in a moment.',
    slow: 'The model\'s service took too long to answer, and the wait was given up.',
    unreached: 'SillyTavern couldn\'t reach the model\'s service: the connection between the two failed. Check that the service is running and that its address is right.',
    theirs: 'The model\'s service had a problem of its own. It often clears by itself.',
    asked: 'The model\'s service turned the request down as it was written.',
    said: 'The model\'s service answered with an error.',
    // Not the service's doing, or not known to be.
    stale: 'SillyTavern no longer accepts requests from this page: it was restarted, or the sign-in ran out. Reload the page, then send again.',
    between: 'Something between this device and SillyTavern, such as a tunnel or a proxy, answered in SillyTavern\'s place with an error. SillyTavern may be stopped, or may have taken longer than the tunnel waits.',
    noServer: 'SillyTavern\'s server didn\'t answer. Check that SillyTavern is still running, and that this device can still reach it.',
    dropped: 'The request didn\'t get through to SillyTavern: the connection dropped. Check that this device can still reach it.',
    lostAway: 'The connection to SillyTavern was lost and didn\'t come back within five minutes. Check that SillyTavern is still running, and that this device can still reach it.',
    lostGone: 'SillyTavern no longer has this reply. It was most likely restarted while the reply was being written.',
    lostLong: 'The reply ran for longer than Dooms World Engine\'s server part keeps one going, and was ended.',
    lostBig: 'The reply grew larger than Dooms World Engine\'s server part keeps, and was ended.',
    lostCut: 'The reply was cut off on SillyTavern\'s side while it was being written. Most often its connection to the model\'s service dropped.',
    lost: 'The reply was lost on its way from SillyTavern.',
    cut: 'It stopped before it was finished, and nothing said why. Most often the connection to SillyTavern dropped for a moment: a phone that locked, or a network or tunnel that blinked.',
    cutAway: 'The connection to SillyTavern dropped while the reply was being written, and the chat could not be saved either. Check that this device can still reach SillyTavern, then ask again.',
    empty: 'The model sent back nothing. Some services do that when their content filter stops a reply, or when they are overloaded.',
    partial: 'While it was being written, SillyTavern reported an error.',
    notTaken: 'SillyTavern didn\'t take it, and gave no reason.',
    unknown: 'SillyTavern couldn\'t get a reply, and gave no reason.',
};

/** The short name for what went wrong (a key of WORDS), from a status and the words that came with it; '' when neither says. */
export function sortOf(status, said) {
    const s = Number(status) || 0;
    const t = String(said || '').toLowerCase();
    for (const [name, fits] of SORTS) if (fits(s, t)) return name;
    return '';
}

/** The statuses an error page from a tunnel or a proxy comes with. */
const BETWEEN = [401, 403, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530];

const sortOfLost = (reason) => (/unreachable/.test(reason) ? 'lostAway' : /gone|closed/.test(reason) ? 'lostGone' : /too-long/.test(reason) ? 'lostLong' : /too-big/.test(reason) ? 'lostBig' : /cut/.test(reason) ? 'lostCut' : 'lost');

/** What was thrown, as text: an error's name and message, or an answer SillyTavern threw as it came. */
function thrownText(error) {
    if (!error) return '';
    if (typeof error === 'string') return error;
    if (error instanceof Error || (typeof error.message === 'string' && typeof error.name === 'string')) return `${error.name || 'Error'}: ${error.message}`;
    try { return JSON.stringify(error); } catch { return String(error); }
}

/** What a thrown thing says that a person could use: not SillyTavern's bare "Got response status 500", which the answer itself says better. */
function thrownSaid(error) {
    if (!error) return '';
    const inner = error.error && typeof error.error === 'object' && typeof error.error.message === 'string' ? error.error.message : '';    // an answer SillyTavern threw as it came
    const said = inner || (typeof error.message === 'string' ? error.message : typeof error === 'string' ? error : '');
    return /^got response status \d+$/i.test(said.trim()) ? '' : cut(oneLine(said), MOST_SAID);
}

/** The first words over a failure: what became of the reply. */
function headOf(kind, type, last) {
    if (kind === 'unsent') return 'Your message was not sent.';
    if (kind === 'empty') return 'The reply came back empty.';
    if (kind === 'partial') return 'This reply may be cut short.';
    if (last.kind !== 'reply') return 'No reply came.';
    if (last.wrote) return saysNothing(last.text) ? 'No reply came.' : 'The reply broke off part way.';
    return type === 'continue' ? 'The reply was not carried on.' : type === 'swipe' ? 'No new version was written.' : 'No reply came.';
}

/**
 * How a reply failed, from everything learned about it, or null when it
 * did not fail.
 * @param {object} seen
 * @param {string} [seen.type]      SillyTavern's word for what was asked: 'normal', 'regenerate', 'swipe' or 'continue'
 * @param {*} [seen.result]         what SillyTavern answered: something for a reply it finished, nothing otherwise
 * @param {*} [seen.error]          what it threw
 * @param {boolean} [seen.taken]    false: it never took the player's message
 * @param {boolean} [seen.sent]     the request left for the model
 * @param {boolean} [seen.received] SillyTavern handed a reply over
 * @param {boolean} [seen.stopped]  it was stopped on purpose (the player's Stop, or the dice at a roll)
 * @param {{ status: number, statusText?: string, body?: string }[]} [seen.answers]  what the request was answered
 * @param {string[]} [seen.dropped] the request itself failed (no answer at all)
 * @param {string[]} [seen.lost]    Dooms World Engine's server part lost the reply
 * @param {{ title: string, text: string }[]} [seen.notices]  the error notices SillyTavern showed meanwhile
 * @param {{ kind: string, text: string, wrote: boolean }} [seen.last]  the newest message as the reply left it; `wrote`: this reply put something new in it
 * @returns {{ kind: string, head: string, why: string, said: string, by: string, raw: string } | null}
 *   `kind`: 'unsent' (the message never left), 'failed', 'empty' or 'partial'
 */
export function whyFailed(seen) {
    const { type = 'normal', result = null, error = null, taken = true, sent = false, received = false, stopped = false, answers = [], dropped = [], lost = [], notices = [] } = seen || {};
    const last = (seen && seen.last) || { kind: 'none', text: '', wrote: false };
    if (stopped) return null;
    // SillyTavern answers with the reply when it finished one, and with nothing when it didn't. Its swipe answers
    // nothing either way: a new version was finished when a reply was handed over.
    const finished = !error && (type === 'swipe' ? received : result != null);
    const bad = answers.filter(isBad);
    const wroteReply = last.kind === 'reply' && last.wrote;
    const reported = notices.some(n => n && /\bAPI\b/.test(n.title));    // SillyTavern's notices about a reply's request are headed with the API's name
    let kind = '';
    if (!taken) kind = 'unsent';
    else if (error) kind = 'failed';
    else if (!finished) kind = sent ? 'failed' : '';    // nothing asked of the model (a slash command, no connection, a version only shown): nothing failed
    else if (wroteReply && saysNothing(last.text)) kind = 'empty';
    else if (wroteReply && reported) kind = 'partial';
    if (!kind) return null;

    // What the service or SillyTavern itself said, the nearest to the cause first.
    const answer = bad[0] || null;
    const fromAnswer = answer ? saidIn(answer.body) : '';
    const told = notices.filter(n => n && (kind === 'unsent' ? !aboutSaving(n) : aboutReply(n)));
    const notice = told.find(n => n.text) || null;
    const fromNotice = notice ? cut(oneLine(notice.text), MOST_SAID) : '';
    const fromThrown = thrownSaid(error);
    const said = fromAnswer || fromNotice || fromThrown;
    const by = fromAnswer ? 'The answer' : 'SillyTavern';
    const status = answer ? answer.status : 0;

    let sort = '';
    if (lost.length) sort = sortOfLost(lost.join(' '));
    else if (answer && /csrf/i.test(String(answer.body).slice(0, MOST_RAW))) sort = 'stale';
    else if (answer && isPage(answer.body) && BETWEEN.includes(status)) sort = 'between';    // SillyTavern passes a service's error on as JSON: an error page came from something on the way
    else if (/server unreachable|cannot be reached/i.test(`${fromThrown} ${notices.map(n => `${n.title} ${n.text}`).join(' ')}`)) sort = 'noServer';
    else if (!answer && dropped.length) sort = 'dropped';
    else sort = sortOf(status, said) || (said ? 'said' : '');
    if (!sort) sort = kind === 'unsent' ? 'notTaken' : kind === 'empty' ? 'empty' : kind === 'partial' ? 'partial' : sent && !error ? (notices.some(n => n && aboutSaving(n)) ? 'cutAway' : 'cut') : 'unknown';
    if (kind === 'partial' && sort !== 'partial') sort = 'partial';    // the reply is there: only that an error was reported, and what it said

    const lines = [`Asked for: ${KINDS[type] || type}.`];
    for (const a of answers.slice(0, MOST_NOTES)) {
        lines.push(`The request was answered: ${a.status}${a.statusText ? ` ${a.statusText}` : ''}`);
        if (a.body) lines.push(cut(String(a.body).trim(), MOST_RAW));
    }
    for (const d of dropped.slice(0, MOST_NOTES)) lines.push(`The request itself failed: ${d}`);
    for (const l of lost.slice(0, MOST_NOTES)) lines.push(`Dooms World Engine's server part lost the reply: ${l}`);
    for (const n of notices.slice(0, MOST_NOTES)) lines.push(`SillyTavern's notice: ${[n.title, n.text].filter(Boolean).join(': ')}`);
    if (error) lines.push(`SillyTavern stopped with: ${cut(thrownText(error), MOST_RAW)}`);
    if (!error && !finished && taken) lines.push(sent ? 'SillyTavern ended the reply without finishing it, and without an error.' : 'SillyTavern ended without asking the model.');
    if (!taken) lines.push('SillyTavern left the message in its box: it was never added to the chat.');

    return { kind, head: headOf(kind, type, last), why: WORDS[sort], said, by, raw: lines.join('\n') };
}

/**
 * @param {object} [deps]
 * @param {{ listen(fn: (notice: { title: string, text: string }) => void): () => void }} [deps.notices]  SillyTavern's error notices while a reply is asked for (src/stNotices.js)
 */
export function makeFailWatch({ notices = null } = {}) {
    let open = null;        // the reply being asked for: what has been learned about it
    let failure = null;     // { seen, n, last, version }: the last reply's, with the chat as it left it
    const hearers = new Set();

    const tell = () => { for (const fn of [...hearers]) { try { fn(); } catch { /* a listener's own trouble */ } } };
    const room = (list) => list.length < MOST_NOTES;
    const quiet = (mine) => { if (mine.unhear) { const stop = mine.unhear; mine.unhear = null; try { stop(); } catch { /* the page is going */ } } };

    /** What a late note does: one that arrives after the reply ended still belongs to it, and the note on the page is drawn again. */
    const noted = (mine) => { if (failure && failure.seen === mine) { failure.why = undefined; tell(); } };

    return {
        /**
         * A reply is being asked for. Whatever the last one left is let go.
         * @param {string} type  SillyTavern's word for it
         * @param {object[]} messages  the chat as it stands
         * @returns {object} this reply, to hand to `sent`, `stopped` and `end`
         */
        begin(type, messages = []) {
            if (open) quiet(open);
            failure = null;
            const n = messages.length;
            const last = n ? messages[n - 1] : null;
            const mine = {
                type: String(type || 'normal'), sent: false, received: false, stopped: false, expecting: false, answers: [], dropped: [], lost: [], notices: [],
                before: { n, last, text: last ? String(last.mes ?? '') : '', version: last ? last.swipe_id : undefined }, unhear: null,
            };
            if (notices) { try { mine.unhear = notices.listen((notice) => { if (room(mine.notices)) mine.notices.push({ title: String(notice.title || ''), text: String(notice.text || '') }); }); } catch { mine.unhear = null; } }
            open = mine;
            return mine;
        },

        /** Its request is leaving for the model: the next request for a reply is this one's. */
        sent(mine) { if (mine) { mine.sent = true; mine.expecting = true; } },

        /** SillyTavern handed a reply over. */
        received(mine) { if (mine) mine.received = true; },

        /** It was stopped on purpose. */
        stopped(mine) { if (mine) mine.stopped = true; },

        /**
         * A request for a reply is leaving the page. Answers where to note
         * what becomes of it, or null when no reply asked for here is waiting
         * for its request (a question asked outside the chat, say).
         */
        request() {
            const mine = open && open.expecting ? open : null;
            if (!mine) return null;
            mine.expecting = false;
            return {
                answered(answer) { if (room(mine.answers)) { mine.answers.push({ status: Number(answer.status) || 0, statusText: String(answer.statusText || ''), body: String(answer.body || '') }); noted(mine); } },
                dropped(err) { if (room(mine.dropped)) { mine.dropped.push(thrownText(err)); noted(mine); } },
                lost(reason, detail = '') { if (room(mine.lost)) { mine.lost.push([reason, detail].filter(Boolean).join(': ')); noted(mine); } },
            };
        },

        /**
         * SillyTavern is done with the reply.
         * @param {object} mine
         * @param {object} how
         * @param {*} [how.result]   what it answered
         * @param {*} [how.error]    what it threw
         * @param {boolean} [how.taken]  false: the player's message was never taken
         * @param {object[]} [how.messages]  the chat as it stands now
         */
        end(mine, { result = null, error = null, taken = true, messages = [] } = {}) {
            if (!mine) return;
            quiet(mine);
            if (open !== mine) return;    // another reply was asked for meanwhile: this one's end says nothing about the chat as it is
            open = null;
            const n = messages.length;
            const last = n ? messages[n - 1] : null;
            const text = last ? String(last.mes ?? '') : '';
            const b = mine.before;
            mine.result = result;
            mine.error = error;
            mine.taken = taken;
            mine.last = { kind: kindOfMessage(last), text, wrote: !!last && (last !== b.last || text !== b.text || last.swipe_id !== b.version) };
            failure = { seen: mine, n, last, version: last ? last.swipe_id : undefined, why: undefined };
            if (!whyFailed(mine)) failure = null;
            tell();
        },

        /**
         * How the last reply failed, while the chat still stands as it left
         * it; null otherwise. With the failure come `type` (what was asked),
         * and `after`, `wrote` and `empty`: what the newest message is, whether
         * that reply put anything in it, and whether what is there says nothing.
         */
        current(messages = []) {
            if (!failure) return null;
            const n = messages.length;
            const last = n ? messages[n - 1] : null;
            if (n !== failure.n || last !== failure.last || (last && last.swipe_id !== failure.version)) { failure = null; return null; }
            if (failure.why === undefined) {
                const why = whyFailed(failure.seen);
                failure.why = why ? { ...why, type: failure.seen.type, after: failure.seen.last.kind, wrote: failure.seen.last.wrote, empty: saysNothing(failure.seen.last.text) } : null;
            }
            return failure.why;
        },

        /** The person put the note away. */
        forget() { if (failure) { failure = null; tell(); } },

        /** Calls fn when there is a failure to show, or the one shown has more to say or is gone. Answers what stops it. */
        onChange(fn) { hearers.add(fn); return () => hearers.delete(fn); },
    };
}
