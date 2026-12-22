// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing the Meta access tokens, with WebCrypto, so the same
// code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (the Twilio token) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`shingle-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Shingle doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Shingle couldn\'t open a saved token. Was SHINGLE_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["http"] = (function () {
// JSON (or text) over HTTP for Twilio and your calendar: waits and tries again when a platform
// says to slow down, and turns errors into plain words.

class SourceError extends Error {
  constructor(message, { status = 502, code = 'SOURCE', retryable = false } = {}) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

async function request(f, url, { method = 'GET', headers = {}, body, label = 'The platform', tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), explain = () => '', raw = false } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { method, headers, body }); } catch (e) {
      if (i < tries - 1) { await sleep(1000 * (i + 1)); continue; }
      throw new SourceError(`Couldn't reach ${label}: ${e.message}`, { code: 'NETWORK', retryable: true });
    }
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      await sleep(Math.min(Number(res.headers.get('retry-after')) || 2 ** i * 2, 60) * 1000);
      continue;
    }
    const text = await res.text();
    if (raw && res.ok) return text;
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = (typeof err === 'string' ? err : err?.message) ?? data?.error_description ?? '';
    const own = explain(res.status, data, msg);
    if (own) throw new SourceError(own, { status: res.status === 401 ? 401 : 502, code: res.status === 401 ? 'AUTH' : 'SOURCE' });
    if (res.status === 401) throw new SourceError(`${label} didn't accept the sign-in. Connect it again under Connections.`, { status: 401, code: 'AUTH' });
    throw new SourceError(`${label} said: ${res.status}${msg ? ` ${msg}` : ''}`, { retryable: res.status >= 500 });
  }
}

return { SourceError, request };
})();
mods["slots"] = (function () {
// Free inspection times: your inspection hours, minus inspections already booked, and an iCal
// feed of the inspections Shingle books, to add to the calendar you already use.

const pad = (n) => String(n).padStart(2, '0');
const fmts = new Map();
function fmt(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }));
  return fmts.get(tz);
}
function validZone(tz) { try { fmt(tz); return true; } catch { return false; } }

/** The wall clock in a time zone. */
function local(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
/** The moment a wall-clock date and time happens in a time zone. */
function at(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const l = local(guess, tz);
    const [ly, lm, ld] = l.date.split('-').map(Number);
    guess += want - Date.UTC(ly, lm - 1, ld, l.hour, l.minute);
  }
  return guess;
}
const addDay = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

const DEFAULT_HOURS = { tz: 'UTC', days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00', length: 15, buffer: 0, noticeHours: 2, horizonDays: 10 };

function checkHours(h = {}) {
  const out = { ...DEFAULT_HOURS, ...h };
  if (!validZone(out.tz)) throw new Error(`"${out.tz}" isn't a time zone. Use one like America/Toronto or Europe/London.`);
  for (const k of ['from', 'to']) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(out[k])) throw new Error('Write times as HH:MM, such as 09:00.');
  if (mins(out.to) <= mins(out.from)) throw new Error('The day has to end after it starts.');
  out.days = [...new Set((out.days ?? []).map(Number))].filter((d) => d >= 0 && d <= 6).sort();
  if (!out.days.length) throw new Error('Choose at least one day for inspections.');
  for (const [k, lo, hi] of [['length', 5, 240], ['buffer', 0, 120], ['noticeHours', 0, 168], ['horizonDays', 1, 60]]) {
    const n = Number(out[k]);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`Choose ${k} from ${lo} to ${hi}.`);
    out[k] = n;
  }
  return out;
}

/** Every free start time, as ms, from now. busy is a list of { start, end } in ms. */
function freeSlots(hours, busy, now, { max = 200 } = {}) {
  const h = checkHours(hours);
  const step = Math.max(h.length, 15);
  const earliest = now + h.noticeHours * 3600e3;
  const out = [];
  const today = local(now, h.tz).date;
  for (let i = 0; i <= h.horizonDays && out.length < max; i++) {
    const date = addDay(today, i);
    const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (!h.days.includes(wd)) continue;
    for (let m = mins(h.from); m + h.length <= mins(h.to); m += step) {
      const start = at(date, `${pad(Math.floor(m / 60))}:${pad(m % 60)}`, h.tz);
      const end = start + h.length * 60e3;
      if (start < earliest) continue;
      const pad0 = h.buffer * 60e3;
      if (busy.some((b) => start < b.end + pad0 && end > b.start - pad0)) continue;
      out.push(start);
    }
  }
  return out;
}

/** A few times to offer: the first free one, then the first that's at least 3 hours later, and so on. */
function pickOffer(free, count = 2, { after = 0 } = {}) {
  const list = free.filter((t) => t > after);
  const out = [];
  for (const t of list) {
    if (out.length >= count) break;
    if (!out.length || t - out[out.length - 1] >= 3 * 3600e3) out.push(t);
  }
  for (const t of list) { if (out.length >= count) break; if (!out.includes(t)) out.push(t); }
  return out.sort((a, b) => a - b);
}

/** "Thu 2:30 PM" in the business's time zone. */
function label(ms, tz, { long = false } = {}) {
  const o = long ? { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz } : { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz };
  return new Intl.DateTimeFormat('en-US', o).format(new Date(ms)).replace(/:00(?= [AP]M)/, '').replace(',', '');
}

/* ------------------------------------------------------------ iCal */

const icsStamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const fold = (l) => { const out = []; let s = l; while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); } out.push(s); return out.join('\r\n'); };

/** An iCal feed of bookings. */
function feed(name, bookings, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shingle//Inspections//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(name)}`];
  for (const b of bookings) {
    lines.push('BEGIN:VEVENT', `UID:${b.id}@shingle`, `DTSTAMP:${icsStamp(now)}`, `DTSTART:${icsStamp(b.start)}`, `DTEND:${icsStamp(b.end)}`, `SUMMARY:${icsText(b.title)}`, `DESCRIPTION:${icsText(b.notes)}`, b.status === 'cancelled' ? 'STATUS:CANCELLED' : 'STATUS:CONFIRMED', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

return { validZone, local, at, DEFAULT_HOURS, checkHours, freeSlots, pickOffer, label, feed };
})();
mods["talk"] = (function () {
// How Shingle texts a new lead: the questions it asks, and how it reads the answers.
// Shingle doesn't write its own messages. Every text it sends comes from your script. It
// works out what a homeowner meant with plain rules (a number, yes or no, a word from an
// answer, a time) and passes anything it doesn't understand to a person. It gives a price
// only if you've turned on price ranges and written one for that kind of job.

const DEFAULT_SCRIPT = {
  intro: 'Hi {first_name}, this is {company}. Thanks for reaching out. We can help.',
  questions: [
    { id: 'type', text: 'What do you need help with?', kind: 'choice', options: ['Repair', 'Replacement', 'Insurance claim'] },
    { id: 'leak', text: 'Is any water getting inside?', kind: 'yesno', when: ['Repair', 'Insurance claim'], urgent: 'yes' },
    { id: 'age', text: 'How old is the roof?', kind: 'choice', options: ['Under 10 years', '10 to 20 years', 'Over 20 years', 'Not sure'], when: ['Repair', 'Replacement'] },
    { id: 'insurer', text: 'Have you contacted your insurer yet?', kind: 'yesno', when: ['Insurance claim'] },
    { id: 'address', text: 'What\'s the address of the property?', kind: 'text', skipIfKnown: true },
  ],
  offer: 'Thanks, {first_name}. We can come out for a free inspection. Which time works?',
  booked: 'Booked: roof inspection, {when}. {inspector} will text when they\'re on the way.',
  nudge: 'Hi {first_name}, just checking you saw this. Reply 1, 2 or 3 and we\'ll get your inspection booked.',
  confused: 'Sorry, I didn\'t catch that. Reply with the number:',
  handoff: 'Thanks. Someone from {company} will reply here shortly.',
  handoffWords: ['complaint', 'lawyer', 'warranty claim', 'commercial', 'emergency tarp'],
  price: 'We give an exact price after the free inspection.',
  bot: 'This is {company}\'s automated assistant. A person reads every conversation. Answer the question and we\'ll book your inspection, or ask anything and someone will reply.',
  noTimes: 'Thanks, {first_name}. We\'ll text you shortly to find an inspection time.',
  remind: 'Reminder: your roof inspection with {company} is {when}. Reply here if you need to change it.',
};

const KINDS = ['yesno', 'choice', 'text'];
const clean = (s, max = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function checkScript(input = {}) {
  const s = { ...DEFAULT_SCRIPT, ...input };
  const out = {};
  for (const k of ['intro', 'offer', 'booked', 'nudge', 'confused', 'handoff', 'price', 'bot', 'noTimes', 'remind']) out[k] = clean(s[k], 480) || DEFAULT_SCRIPT[k];
  if (!out.booked.includes('{when}')) throw new Error('The booked text needs {when} in it, so they know the time.');
  out.questions = (s.questions ?? []).slice(0, 8).map((q, i) => {
    const kind = KINDS.includes(q.kind) ? q.kind : q.options?.length ? 'choice' : 'text';
    const text = clean(q.text, 300);
    if (!text) throw new Error(`Question ${i + 1} needs words.`);
    const o = { id: String(q.id || `q${i + 1}`).replace(/[^\w-]/g, '').slice(0, 30) || `q${i + 1}`, text, kind };
    if (kind === 'choice') {
      o.options = (q.options ?? []).map((x) => clean(typeof x === 'string' ? x : x.label, 60)).filter(Boolean).slice(0, 6);
      if (o.options.length < 2) throw new Error(`Question ${i + 1} needs at least two answers to choose from.`);
    }
    const when = (Array.isArray(q.when) ? q.when : String(q.when ?? '').split(',')).map((w) => clean(w, 60)).filter(Boolean);
    if (when.length) o.when = when;
    if (kind === 'yesno' && ['yes', 'no'].includes(q.urgent)) o.urgent = q.urgent;
    if (q.skipIfKnown) o.skipIfKnown = true;
    return o;
  });
  if (!out.questions.length) throw new Error('Add at least one question.');
  if (out.questions[0].id !== 'type' || out.questions[0].kind !== 'choice') throw new Error('The first question asks what kind of job it is, with answers to choose from.');
  out.handoffWords = (Array.isArray(s.handoffWords) ? s.handoffWords : String(s.handoffWords ?? '').split(',')).map((w) => clean(w, 40).toLowerCase()).filter(Boolean).slice(0, 50);
  return out;
}

const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
const norm = (s) => String(s ?? '').toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}:'$ ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const YES = /^(y|ya|yes|yeah|yep|yup|sure|ok|okay|sounds good|please|definitely|absolutely|of course|i have|i did|it is|go ahead)\b/;
const NO = /^(n|no|nope|nah|not really|not yet|i haven't|i havent|i don't|i dont|i do not|it's not|its not|it isn't)\b/;
const STOP = /^(stop|stopall|unsubscribe|cancel|end|quit)$/;
const BOT = /\b(are you|is this|am i talking to) (a |an )?(bot|robot|ai|automated|real person|human|person|computer)\b|\b(bot|ai)\?/;
const THANKS = /^(thanks|thank you|thx|ty|great|perfect|awesome|cool|ok|okay|see you|👍|🙏)\b/;
const PRICE = /\b(how much|cost|costs|price|pricing|quote|ballpark|estimate for|what would it run)\b/;
const ORD = { first: 1, '1st': 1, one: 1, second: 2, '2nd': 2, two: 2, third: 3, '3rd': 3, three: 3, fourth: 4, '4th': 4, four: 4 };
const OTHER = /\b(none|neither|other|another|different|later|next week|doesn't work|doesnt work|can't make|cant make|busy)\b/;

function yesNo(text) { const t = norm(text); return NO.test(t) ? 'no' : YES.test(t) ? 'yes' : null; }

/** Which option a reply means, by number, ordinal or the option's words. Returns an index or -1. */
function matchOption(text, labels) {
  const t = norm(text);
  if (!t) return -1;
  const num = t.match(/^(\d)\b(?![:.]?\d| ?(am|pm))/);
  if (num && Number(num[1]) >= 1 && Number(num[1]) <= labels.length) return Number(num[1]) - 1;
  const ord = t.match(/^(the )?(first|1st|one|second|2nd|two|third|3rd|three|fourth|4th|four)( one)?$/);
  if (ord && ORD[ord[2]] <= labels.length) return ORD[ord[2]] - 1;
  const L = labels.map(norm);
  const i = L.indexOf(t);
  if (i >= 0) return i;
  const pick = (test) => { const h = L.map((l, k) => (test(l) ? k : -1)).filter((k) => k >= 0); return h.length === 1 ? h[0] : h.length ? -2 : -1; };
  for (const test of [(l) => l.length >= 2 && ` ${t} `.includes(` ${l} `), (l) => t.length >= 3 && l.includes(t), (l) => l.split(' ').some((w) => w.length >= 5 && ` ${t} `.includes(` ${w} `))]) {
    const k = pick(test);
    if (k >= 0) return k;
    if (k === -2) return -1;
  }
  return -1;
}

/** Which offered time a reply means. labelOf gives "Tue 10 AM". */
function matchTime(text, times, labelOf) {
  const i = matchOption(text, times.map(labelOf));
  if (i >= 0) return times[i];
  const t = norm(text);
  const m = t.match(/\b(\d{1,2})(?::|\.| )?(\d{2})?\s*(am|pm)?\b/);
  if (!m) return null;
  const hits = times.filter((x) => {
    const l = norm(labelOf(x));
    const lm = l.match(/(\d{1,2})(?::(\d{2}))? (am|pm)/);
    if (!lm) return false;
    const day = t.match(/\b(mon|tue|wed|thu|fri|sat|sun)/);
    return Number(lm[1]) === Number(m[1]) && (m[2] ?? '00') === (lm[2] ?? '00') && (!m[3] || m[3] === lm[3]) && (!day || l.startsWith(day[1]));
  });
  return hits.length === 1 ? hits[0] : null;
}

const list = (labels) => labels.map((l, i) => `${i + 1}) ${l}`).join('\n');

/** The questions that apply, given the answers so far and what's already known. */
function applies(q, answers, known = {}) {
  if (q.when && !q.when.includes(answers.type)) return false;
  if (q.skipIfKnown && known[q.id]) return false;
  return true;
}
function ask(q) {
  if (q.kind === 'choice') return `${q.text}\n${list(q.options)}`;
  if (q.kind === 'yesno') return `${q.text} Reply YES or NO.`;
  return q.text;
}
function nextQ(script, from, answers, known) {
  for (let i = from; i < script.questions.length; i++) if (applies(script.questions[i], answers, known)) return i;
  return -1;
}

/** The first text: the greeting and the first question, in one message. */
function opening(script, vars) { return `${fill(script.intro, vars)} ${ask(script.questions[0])}`; }

/** What a homeowner asked about price gets: an approved range, or the price text. */
function priceReply(script, prices, answers, vars) {
  const type = answers?.type;
  const range = prices?.on && type ? prices.ranges?.[type] : null;
  return range ? `For a ${type.toLowerCase()}, most of our jobs come to ${range}. We give an exact price after the free inspection.` : fill(script.price, vars);
}

/**
 * One step of a conversation: what Shingle texts back.
 * conv: { stage, q, answers, offered, rounds, retries }
 * ctx: { vars, known, prices, offerTimes(after) => [ms], label(ms), longLabel(ms) }
 * Returns { replies: [text], patch, book?, needsYou?, urgent?, event? }.
 */
function step(script, conv, text, ctx) {
  const vars = { ...ctx.vars };
  const say = (t) => fill(t, vars);
  const t = norm(text);
  const stage = conv.stage ?? 'q';
  const out = { replies: [], patch: {} };
  if (['stopped', 'handoff', 'paused', 'won', 'lost'].includes(stage)) return out;
  if (STOP.test(t)) return { replies: [], patch: { stage: 'stopped' }, event: 'stopped' }; // the carrier or Twilio sends the opt-out confirmation
  const giveUp = (why) => ({ replies: [say(script.handoff)], patch: { stage: 'handoff' }, needsYou: why, event: 'handoff' });
  const words = script.handoffWords.find((w) => ` ${t} `.includes(` ${w} `) || (w.includes(' ') && t.includes(w)));
  if (words && ['q', 'pick', 'invited'].includes(stage)) return { ...giveUp(`They mentioned "${words}".`) };
  if (BOT.test(t)) return { replies: [say(script.bot)], patch: {} };

  const answers = { ...(conv.answers ?? {}) };
  const offer = (after = 0) => {
    const times = ctx.offerTimes(after);
    if (!times.length) return { replies: [say(script.noTimes)], patch: { stage: 'handoff' }, needsYou: 'There were no free inspection times to offer.', event: 'handoff' };
    return { replies: [`${say(script.offer)}\n${list([...times.map(ctx.label), 'Another time'])}`], patch: { stage: 'pick', offered: times, retries: 0 } };
  };

  if (stage === 'q' || stage === 'invited') {
    const i = conv.q ?? 0;
    const q = script.questions[i];
    // A price question gets the approved range (or "after the inspection"), then the question again.
    if (PRICE.test(t) && !(q.kind === 'text' && t.length > 25)) return { replies: [priceReply(script, ctx.prices, answers, vars), ask(q)], patch: {} };
    let value;
    const retry = (msg) => ((conv.retries ?? 0) >= 1 ? giveUp(`Shingle didn't understand the answer to "${q.text}".`) : { replies: [msg], patch: { retries: (conv.retries ?? 0) + 1 } });
    if (q.kind === 'yesno') {
      const yn = yesNo(text);
      if (!yn) return retry('Please reply YES or NO.');
      value = yn === 'yes' ? 'Yes' : 'No';
    } else if (q.kind === 'choice') {
      const k = matchOption(text, q.options);
      if (k < 0) return retry(`${say(script.confused)}\n${list(q.options)}`);
      value = q.options[k];
    } else {
      value = String(text).trim().slice(0, 300);
      if (!value) return out;
    }
    answers[q.id] = value;
    const urgent = q.urgent && value.toLowerCase() === q.urgent ? `${q.text} ${value}.` : null;
    const n = nextQ(script, i + 1, answers, ctx.known ?? {});
    if (n >= 0) return { replies: [ask(script.questions[n])], patch: { stage: 'q', q: n, answers, retries: 0 }, urgent, event: i === 0 ? 'started' : undefined };
    const r = offer();
    r.patch = { ...r.patch, answers };
    r.urgent = urgent;
    r.event = r.event ?? 'qualified';
    return r;
  }

  if (stage === 'pick') {
    const times = conv.offered ?? [];
    if (PRICE.test(t)) return { replies: [priceReply(script, ctx.prices, answers, vars), `Which time works for the inspection?\n${list([...times.map(ctx.label), 'Another time'])}`], patch: {} };
    const k = matchOption(text, [...times.map(ctx.label), 'Another time']);
    const chosen = k >= 0 && k < times.length ? times[k] : k === times.length ? null : matchTime(text, times, ctx.label);
    if (chosen) { vars.when = ctx.longLabel(chosen); return { replies: [say(script.booked)], patch: { stage: 'booked', retries: 0 }, book: chosen, event: 'booked' }; }
    if (k === times.length || OTHER.test(t)) {
      if ((conv.rounds ?? 0) >= 2) return giveUp('None of the offered inspection times worked.');
      const r = offer(Math.max(...times) + 1);
      r.patch.rounds = (conv.rounds ?? 0) + 1;
      return r;
    }
    if ((conv.retries ?? 0) >= 1) return giveUp('Shingle couldn\'t tell which time they meant.');
    return { replies: [`${say(script.confused)}\n${list([...times.map(ctx.label), 'Another time'])}`], patch: { retries: (conv.retries ?? 0) + 1 } };
  }

  // After the estimate: a yes or no is recorded for you to confirm. Anything else goes to a person.
  if (stage === 'estimate') {
    const yn = yesNo(text);
    if (yn === 'yes' && t.split(' ').length <= 6) return { replies: [], patch: { stage: 'handoff', estimateAnswer: 'yes' }, needsYou: 'They said yes to the estimate. Call to schedule the job.', event: 'estimate_yes' };
    if (yn === 'no' && t.split(' ').length <= 6) return { replies: [], patch: { stage: 'handoff', estimateAnswer: 'no' }, needsYou: 'They said no to the estimate. Mark it lost, or call to ask why.', event: 'estimate_no' };
    return { replies: [], patch: { stage: 'handoff' }, needsYou: 'They replied about the estimate. Read it and reply.', event: 'handoff' };
  }

  // After booking, thanks needs nothing, and anything else goes to a person.
  if (THANKS.test(t) && t.split(' ').length <= 4) return out;
  return giveUp('They wrote again after booking their inspection.');
}

return { DEFAULT_SCRIPT, checkScript, fill, STOP, PRICE, yesNo, matchOption, matchTime, applies, opening, priceReply, step };
})();
mods["store"] = (function () {
// Your settings, script and leads with their texts, kept in one JSON file (or in memory, for
// the demo).
const { checkScript } = mods["talk"];
const { DEFAULT_HOURS } = mods["slots"];

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const DEFAULT_FOLLOWUPS = [
  { days: 2, text: 'Hi {first_name}, it\'s {company}. Any questions on the estimate for your roof? Happy to go through it.' },
  { days: 5, text: 'Hi {first_name}, we can still hold a start date for your roof. Want us to pencil one in?' },
  { days: 10, text: 'Hi {first_name}, last check-in on your roof estimate. Should we put you on the schedule? Reply YES or NO.' },
];
const defaultSettings = () => ({
  company: 'Your company',
  inspector: 'Our inspector',
  hours: { ...DEFAULT_HOURS, from: '08:00', to: '17:00', days: [1, 2, 3, 4, 5, 6], length: 60, buffer: 30, noticeHours: 12, horizonDays: 7, tz: 'America/Toronto' },
  quiet: { on: true, from: '21:00', to: '08:00', answerNew: true },
  reminders: { dayBefore: true, hoursBefore: 2 },
  twilio: { sid: '', token: null, from: '' },
  script: checkScript({}),
  prices: { on: false, ranges: { Repair: '', Replacement: '', 'Insurance claim': '' } },
  followups: DEFAULT_FOLLOWUPS.map((f) => ({ ...f })),
});

class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: defaultSettings(), leads: [], logs: [], hookKey: null, feedKey: null, ...(saved ?? {}) };
  }
  save() { this.persist?.save(this.data); }
  iso() { return new Date(this.now()).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  lead(id) { return this.find('leads', id, 'lead'); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in shingle.json in a folder. Writes are gathered for a second. */
async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'shingle.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}

return { InputError, DEFAULT_FOLLOWUPS, defaultSettings, Store, fileStore };
})();
mods["core"] = (function () {
// Shingle: new leads and the first text, the questions and the inspection booking, estimates
// and their follow-ups, reminders, reports and the dashboard's routes (shared by the server and
// the in-browser demo).
const { newId, newSecret, sealer } = mods["crypto"];
const { InputError } = mods["store"];
const { checkHours, freeSlots, pickOffer, label, local, at, feed } = mods["slots"];
const { checkScript, step, opening, fill, STOP } = mods["talk"];

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (s, max = 2000) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const NUDGE_HOURS = 2, GIVE_UP_HOURS = 72, QUIET_AFTER_DAYS = 7;
const STAGES = { queued: 'Waiting to text', q: 'Answering', pick: 'Picking a time', booked: 'Inspection booked', estimate: 'Estimate sent', handoff: 'Needs you', won: 'Won', lost: 'Lost', no_reply: 'No reply', stopped: 'Replied STOP', paused: 'You took over', no_text: 'Call them' };
/** The columns of the pipeline. */
const COLUMNS = [
  ['new', 'New', ['queued', 'q', 'pick', 'no_text', 'no_reply']],
  ['booked', 'Inspection booked', ['booked']],
  ['estimate', 'Estimate sent', ['estimate']],
  ['won', 'Won', ['won']],
  ['lost', 'Lost', ['lost', 'stopped']],
];

/** Phone numbers as +15551234567. A number without a country code gets +1. */
function cleanPhone(s) {
  const raw = String(s ?? '').trim();
  if (!raw) return '';
  const d = raw.replace(/[^\d]/g, '');
  if (raw.startsWith('+')) return d.length >= 8 && d.length <= 15 ? `+${d}` : null;
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith('1')) return `+${d}`;
  return null;
}
const first = (name) => String(name ?? '').trim().split(/\s+/)[0] || 'there';
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

class Shingle {
  constructor({ store, now = () => Date.now(), log = () => {}, publicUrl = '', send = null, demo = false }) {
    Object.assign(this, { store, now, logger: log, publicUrl: publicUrl.replace(/\/$/, ''), sender: send, demo });
  }
  static async create(opts) {
    const n = new Shingle(opts);
    n.box = await sealer(opts.secret);
    if (!n.data.hookKey) n.data.hookKey = newSecret(18);
    if (!n.data.feedKey) n.data.feedKey = newSecret(18);
    n.store.save();
    return n;
  }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  get tz() { return this.settings.hours.tz; }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }
  textReady() { const t = this.settings.twilio; return this.demo || Boolean(t.sid && t.token && t.from); }

  /* ------------------------------------------------------------ settings */
  async saveSettings(b) {
    const s = this.settings;
    if ('company' in b) s.company = clean(b.company, 80) || 'Your company';
    if ('inspector' in b) s.inspector = clean(b.inspector, 80) || 'Our inspector';
    if (b.hours) { try { s.hours = checkHours({ ...s.hours, ...b.hours }); } catch (e) { throw new InputError(e.message); } }
    if (b.quiet) {
      const q = { on: Boolean(b.quiet.on), from: String(b.quiet.from ?? s.quiet.from), to: String(b.quiet.to ?? s.quiet.to), answerNew: b.quiet.answerNew !== false };
      if (![q.from, q.to].every((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x))) throw new InputError('Write quiet hours as HH:MM, such as 21:00.');
      s.quiet = q;
    }
    if (b.reminders) {
      const h = Number(b.reminders.hoursBefore);
      if (!(Number.isInteger(h) && h >= 0 && h <= 12)) throw new InputError('Choose 0 to 12 hours for the reminder on the day (0 turns it off).');
      s.reminders = { dayBefore: Boolean(b.reminders.dayBefore), hoursBefore: h };
    }
    if (b.script) { try { s.script = checkScript({ ...s.script, ...b.script }); } catch (e) { throw new InputError(e.message); } }
    if (b.prices) {
      const types = s.script.questions[0].options;
      const ranges = {};
      for (const t of types) {
        const r = clean(b.prices.ranges?.[t] ?? s.prices.ranges[t] ?? '', 60);
        if (r && !/\d/.test(r)) throw new InputError(`Write the range for ${t} with numbers, such as $400 to $1,200.`);
        ranges[t] = r;
      }
      if (b.prices.on && !Object.values(ranges).some(Boolean)) throw new InputError('Write at least one range, or leave price answers off.');
      s.prices = { on: Boolean(b.prices.on), ranges };
    }
    if (b.followups) {
      const list = b.followups.slice(0, 6).map((f) => ({ days: Number(f.days), text: cleanBlock(f.text, 480) })).filter((f) => f.text);
      for (const f of list) if (!(Number.isInteger(f.days) && f.days >= 1 && f.days <= 60)) throw new InputError('Send each follow-up 1 to 60 days after the estimate.');
      s.followups = list.sort((x, y) => x.days - y.days);
    }
    if (b.twilio) {
      const t = b.twilio;
      const sid = clean(t.sid ?? s.twilio.sid, 64);
      if (sid && !/^AC[0-9a-f]{32}$/i.test(sid)) throw new InputError('Your Twilio account SID starts with AC and has 34 characters.');
      const from = clean(t.from ?? s.twilio.from, 40);
      if (from && !/^(\+\d{8,15}|MG[0-9a-f]{32})$/i.test(from)) throw new InputError('Write the from number like +14165550100, or paste a messaging service SID (it starts with MG).');
      s.twilio = { ...s.twilio, sid, from };
      if (t.token) s.twilio.token = await this.box.seal({ v: String(t.token).trim() });
    }
    this.store.save();
  }
  async twilioToken() { return this.settings.twilio.token ? (await this.box.open(this.settings.twilio.token)).v : null; }

  /* ------------------------------------------------------------ leads */
  vars(l) {
    return { first_name: first(l.name), name: l.name, company: this.settings.company, inspector: this.settings.inspector, when: l.inspection ? this.longLabel(l.inspection.start) : '', amount: l.estimate ? money(l.estimate.amount) : '' };
  }
  longLabel(ms) { return label(ms, this.tz, { long: true }); }
  quietNow() {
    const q = this.settings.quiet;
    if (!q.on) return false;
    const l = local(this.now(), this.tz);
    const m = l.hour * 60 + l.minute;
    const [f, t] = [q.from, q.to].map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3)));
    return f > t ? m >= f || m < t : m >= f && m < t;
  }
  quietEnds() {
    const q = this.settings.quiet;
    const l = local(this.now(), this.tz);
    let ms = at(l.date, q.to, this.tz);
    if (ms <= this.now()) ms = at(new Date(Date.parse(`${l.date}T12:00:00Z`) + 86400e3).toISOString().slice(0, 10), q.to, this.tz);
    return ms;
  }

  /** A new lead, from your quote page, a lead source's webhook or typed in from a phone call. */
  async addLead(b, { source = 'added by hand' } = {}) {
    const name = clean(b.name, 100);
    if (!name) throw new InputError('Please give your name.');
    const phone = cleanPhone(b.phone);
    if (phone === null || !phone) throw new InputError('Please give a mobile number we can text, with its area code.');
    const smsOk = b.texts === true || b.texts === 'yes';
    const dup = this.data.leads.find((x) => x.phone === phone && !['won', 'lost', 'stopped'].includes(x.stage));
    if (dup) {
      if (b.message) dup.notes = cleanBlock(`${dup.notes ? `${dup.notes}\n` : ''}${clean(b.message, 1000)}`, 4000);
      this.store.save();
      return { lead: dup, duplicate: true };
    }
    const l = { id: newId('ld_'), name, phone, email: clean(b.email, 200), address: clean(b.address, 200), message: cleanBlock(b.message, 1000), source: clean(b.source, 60) || source, createdAt: this.store.iso(), smsOk, consentAt: smsOk ? this.store.iso() : null, stage: smsOk ? 'queued' : 'no_text', answers: {}, messages: [], needsYou: smsOk ? null : 'They didn\'t agree to texts. Call them.', urgent: null, inspection: null, reminded: {}, estimate: null, notes: '' };
    this.data.leads.unshift(l);
    this.store.save();
    this.log('ok', `New lead: ${name} (${l.source}).`);
    if (l.stage === 'queued') await this.firstText(l);
    return { lead: l };
  }
  async firstText(l) {
    // Someone who just sent a form is waiting, so the first text goes at any hour unless you
    // turned that off. Nudges, reminders and follow-ups always wait for quiet hours to end.
    const fresh = this.now() - Date.parse(l.createdAt) < 30 * 60e3 && this.settings.quiet.answerNew !== false;
    if (this.quietNow() && !fresh) { l.sendAt = this.quietEnds(); this.store.save(); return false; }
    if (!this.textReady()) return false;
    l.stage = 'q';
    l.q = 0;
    l.textedAt = this.store.iso();
    l.sendAt = null;
    await this.text(l, opening(this.settings.script, this.vars(l)));
    return true;
  }
  async text(l, body, { by = 'Shingle' } = {}) {
    if (!l.smsOk || l.stage === 'stopped') return null;
    const msg = { at: this.store.iso(), dir: 'out', text: body, by, status: this.demo ? 'demo' : 'sent' };
    l.messages.push(msg);
    if (!this.demo) {
      try {
        const t = this.settings.twilio;
        await this.sender.text({ sid: t.sid, token: await this.twilioToken(), from: t.from }, { to: l.phone, body });
      } catch (e) {
        msg.status = 'failed';
        msg.error = e.message;
        if (/STOP/.test(e.message)) l.stage = 'stopped';
        this.log('warn', `Couldn't text ${l.name}: ${e.message}`);
      }
    }
    this.store.save();
    return msg;
  }
  /** A text from a homeowner. */
  async receive(from, body) {
    const phone = cleanPhone(from);
    const mine = this.data.leads.filter((x) => x.phone === phone);
    const l = mine.find((x) => !['stopped', 'no_text', 'won', 'lost'].includes(x.stage)) ?? mine[0];
    if (!l) { this.log('warn', 'A text came from a number that isn\'t a lead. Nothing was sent back.'); return null; }
    const text = String(body ?? '').slice(0, 1600);
    l.messages.push({ at: this.store.iso(), dir: 'in', text });
    l.lastIn = this.store.iso();
    if (STOP.test(text.trim().toLowerCase())) { l.stage = 'stopped'; l.needsYou = null; this.log('ok', `${l.name} replied STOP. No more texts go to them.`); this.store.save(); return l; }
    if (['won', 'lost'].includes(l.stage)) { l.needsYou = 'They texted. Read it and reply.'; this.store.save(); return l; }
    if (l.stage === 'queued') { l.stage = 'q'; l.q = 0; l.textedAt = this.store.iso(); l.sendAt = null; }
    if (l.stage === 'no_reply') { l.stage = l.estimate ? 'estimate' : l.offered ? 'pick' : 'q'; l.needsYou = null; }
    const s = this.settings;
    const r = step(s.script, { stage: l.stage, q: l.q, answers: l.answers, offered: l.offered, rounds: l.rounds, retries: l.retries }, text, {
      vars: this.vars(l), known: { address: l.address }, prices: s.prices, label: (ms) => label(ms, this.tz), longLabel: (ms) => this.longLabel(ms),
      offerTimes: (after) => pickOffer(this.free(), 2, { after }),
    });
    Object.assign(l, r.patch);
    if (r.patch.answers?.address && !l.address) l.address = r.patch.answers.address;
    if (r.urgent) { l.urgent = r.urgent; this.log('ok', `${l.name}: ${r.urgent}`); }
    if (r.book) {
      if (!this.free().includes(r.book)) { l.stage = 'handoff'; r.replies = ['Sorry, that time was just taken. We\'ll text you another.']; r.needsYou = 'The time they picked was taken a moment before.'; }
      else this.book(l, r.book);
    }
    if (r.needsYou) l.needsYou = r.needsYou;
    else if (!r.replies.length && ['paused', 'handoff'].includes(l.stage)) l.needsYou = 'They texted. Read it and reply.';
    for (const t of r.replies) await this.text(l, t);
    if (r.event && r.event !== 'started') this.log('ok', `${l.name}: ${STAGES[l.stage] ?? l.stage}${r.needsYou ? ` (${r.needsYou})` : ''}.`);
    this.store.save();
    return l;
  }
  book(l, start) {
    const h = this.settings.hours;
    l.inspection = { start, end: start + h.length * 60e3, status: 'booked', at: this.store.iso() };
    l.reminded = {};
    l.stage = 'booked';
    this.store.save();
  }
  /** Free inspection times. */
  free() {
    const busy = this.data.leads.filter((x) => x.inspection?.status === 'booked').map((x) => ({ start: x.inspection.start, end: x.inspection.end }));
    return freeSlots(this.settings.hours, busy, this.now(), { max: 80 });
  }
  takeOver(id, on) {
    const l = this.store.lead(id);
    if (on) { if (l.stage !== 'paused') l.resume = l.stage; l.stage = 'paused'; } else { l.stage = ['q', 'pick', 'booked', 'estimate'].includes(l.resume) ? l.resume : l.estimate ? 'estimate' : l.inspection?.status === 'booked' ? 'booked' : 'q'; }
    l.needsYou = null;
    this.store.save();
  }
  async sendByHand(id, body) {
    const l = this.store.lead(id);
    const text = cleanBlock(body, 480);
    if (!text) throw new InputError('Write the text.');
    if (!l.smsOk) throw new InputError(`${l.name} didn't agree to texts. Call them.`);
    if (l.stage === 'stopped') throw new InputError(`${l.name} replied STOP, so Shingle won't text them.`);
    if (!this.textReady()) throw new InputError('Set up Twilio in Settings first.');
    if (!['paused', 'won', 'lost'].includes(l.stage)) { l.resume = l.stage; l.stage = 'paused'; }
    l.needsYou = null;
    const m = await this.text(l, text, { by: 'You' });
    if (m?.status === 'failed') throw new InputError(`It didn't send: ${m.error}`, 502);
  }
  async bookByHand(id, start) {
    const l = this.store.lead(id);
    if (!this.free().includes(start)) throw new InputError('That time isn\'t free any more. Pick another.');
    this.book(l, start);
    l.needsYou = null;
    if (l.smsOk) await this.text(l, fill(this.settings.script.booked, this.vars(l)), { by: 'You' });
  }
  cancelInspection(id) {
    const l = this.store.lead(id);
    if (!l.inspection || l.inspection.status !== 'booked') throw new InputError('There\'s no inspection booked.');
    l.inspection.status = 'cancelled';
    l.stage = 'handoff';
    l.needsYou = 'Inspection cancelled. Let them know and find another time.';
    this.store.save();
  }
  /** You sent an estimate: Shingle follows up on the schedule in Settings until they answer. */
  sendEstimate(id, b) {
    const l = this.store.lead(id);
    const amount = Number(String(b.amount ?? '').replace(/[$,\s]/g, ''));
    if (!(amount > 0 && amount < 10e6)) throw new InputError('Write the estimate\'s total, such as 14800.');
    l.estimate = { amount, sentAt: this.store.iso(), note: clean(b.note, 200), done: [] };
    if (l.inspection?.status === 'booked') l.inspection.status = 'done';
    if (!['stopped', 'no_text'].includes(l.stage)) l.stage = 'estimate';
    l.needsYou = null;
    this.log('ok', `Estimate of ${money(amount)} sent to ${l.name}. Follow-ups are on.`);
    this.store.save();
  }
  setOutcome(id, b) {
    const l = this.store.lead(id);
    if (!['won', 'lost'].includes(b.outcome)) throw new InputError('Choose won or lost.');
    l.stage = b.outcome;
    l.outcomeAt = this.store.iso();
    if (b.reason) l.lostReason = clean(b.reason, 120);
    l.needsYou = null;
    this.log('ok', `${l.name}: ${b.outcome}${l.estimate ? ` (${money(l.estimate.amount)})` : ''}.`);
    this.store.save();
  }
  saveNotes(id, b) { const l = this.store.lead(id); l.notes = cleanBlock(b.notes, 4000); if ('address' in b) l.address = clean(b.address, 200); this.store.save(); }
  remove(id) {
    const l = this.store.lead(id);
    this.data.leads = this.data.leads.filter((x) => x !== l);
    this.log('ok', 'A lead and their texts were deleted.');
    this.store.save();
  }

  /** Every minute: first texts held for quiet hours, one nudge, reminders and estimate follow-ups. */
  async tick() {
    const r = { texted: 0, nudged: 0, reminded: 0, followed: 0 };
    const now = this.now();
    const s = this.settings;
    for (const l of this.data.leads) {
      if (l.stage === 'queued' && (!l.sendAt || l.sendAt <= now) && !this.quietNow()) { if (await this.firstText(l)) r.texted++; continue; }
      if (['q', 'pick'].includes(l.stage) && !l.lastIn && l.textedAt) {
        const h = (now - Date.parse(l.textedAt)) / 3600e3;
        if (h >= GIVE_UP_HOURS) { l.stage = 'no_reply'; l.needsYou = 'No reply to the texts. Call them.'; this.store.save(); continue; }
        if (h >= NUDGE_HOURS && !l.nudgedAt && !this.quietNow()) { l.nudgedAt = this.store.iso(); await this.text(l, fill(s.script.nudge, this.vars(l))); r.nudged++; }
      }
      if (l.inspection?.status === 'booked' && l.stage === 'booked' && l.inspection.start > now) {
        const due = [];
        if (s.reminders.dayBefore) { const d = local(l.inspection.start, this.tz).date; const prev = new Date(Date.parse(`${d}T12:00:00Z`) - 86400e3).toISOString().slice(0, 10); due.push(['day', at(prev, '18:00', this.tz)]); }
        if (s.reminders.hoursBefore) due.push(['hours', l.inspection.start - s.reminders.hoursBefore * 3600e3]);
        for (const [k, when] of due) {
          if (l.reminded[k] || when > now || when < Date.parse(l.inspection.at)) continue;
          if (now - when > 3 * 3600e3) { l.reminded[k] = 'skipped'; continue; } // too late to be useful
          if (this.quietNow()) continue; // a reminder that falls in quiet hours waits, and is dropped if it's no longer useful
          l.reminded[k] = this.store.iso();
          await this.text(l, fill(s.script.remind, this.vars(l)));
          r.reminded++;
        }
      }
      if (l.stage === 'estimate' && l.estimate) {
        const sent = Date.parse(l.estimate.sentAt);
        if (l.lastIn && Date.parse(l.lastIn) > sent) continue; // any reply stops the follow-ups
        for (const f of s.followups) {
          const key = `d${f.days}`;
          const when = sent + f.days * 86400e3;
          if (l.estimate.done.some((d) => d.key === key) || when > now) continue;
          if (now - when > 2 * 86400e3) { l.estimate.done.push({ key, at: this.store.iso(), skipped: true }); continue; } // too late: skip, don't pile up
          if (this.quietNow()) break;
          l.estimate.done.push({ key, at: this.store.iso() });
          await this.text(l, fill(f.text, this.vars(l)));
          r.followed++;
          break; // one a tick, so two never go together
        }
        const last = s.followups.length ? sent + s.followups[s.followups.length - 1].days * 86400e3 : sent;
        if (!l.needsYou && now - last > QUIET_AFTER_DAYS * 86400e3) l.needsYou = 'No answer on the estimate. Call them, or mark it lost.';
      }
    }
    this.store.save();
    return r;
  }

  /* ------------------------------------------------------------ reports and state */
  report() {
    const leads = this.data.leads;
    const firsts = leads.map((l) => { const o = l.messages.find((m) => m.dir === 'out' && m.by === 'Shingle'); return o ? (Date.parse(o.at) - Date.parse(l.createdAt)) / 1000 : null; }).filter((x) => x !== null).sort((x, y) => x - y);
    const after = leads.filter((l) => { const t = local(Date.parse(l.createdAt), this.tz); return t.weekday === 0 || t.hour < 8 || t.hour >= 18; }).length;
    const sources = {};
    for (const l of leads) {
      const x = (sources[l.source] ??= { source: l.source, leads: 0, booked: 0, estimates: 0, won: 0, value: 0 });
      x.leads++;
      if (l.inspection) x.booked++;
      if (l.estimate) x.estimates++;
      if (l.stage === 'won') { x.won++; x.value += l.estimate?.amount ?? 0; }
    }
    const sent = leads.filter((l) => l.estimate);
    return {
      leads: leads.length, booked: leads.filter((l) => l.inspection).length, estimates: sent.length, won: leads.filter((l) => l.stage === 'won').length,
      wonValue: leads.filter((l) => l.stage === 'won').reduce((a, l) => a + (l.estimate?.amount ?? 0), 0),
      open: sent.filter((l) => l.stage === 'estimate').reduce((a, l) => a + l.estimate.amount, 0),
      medianFirst: firsts.length ? Math.round(firsts[Math.floor(firsts.length / 2)]) : null,
      afterHours: leads.length ? Math.round((after / leads.length) * 100) : 0,
      sources: Object.values(sources).sort((a, b) => b.leads - a.leads),
    };
  }
  calendar(key) {
    if (!key || key !== this.data.feedKey) throw new InputError('Not found.', 404);
    const list = this.data.leads.filter((l) => l.inspection).map((l) => ({ id: l.id, start: l.inspection.start, end: l.inspection.end, status: l.inspection.status, title: `Roof inspection: ${l.name}${l.answers.type ? ` (${l.answers.type.toLowerCase()})` : ''}`, notes: `${l.phone}${l.address ? `\n${l.address}` : ''}\n${Object.entries(l.answers).map(([k, v]) => `${k}: ${v}`).join('\n')}` }));
    return feed(`${this.settings.company} inspections`, list, this.now());
  }
  state() {
    const s = this.settings;
    return {
      demo: this.demo,
      settings: { company: s.company, inspector: s.inspector, hours: s.hours, quiet: s.quiet, reminders: s.reminders, script: s.script, prices: s.prices, followups: s.followups, twilio: { sid: s.twilio.sid, from: s.twilio.from, tokenSet: Boolean(s.twilio.token) } },
      textReady: this.textReady(), publicUrl: this.publicUrl, stages: STAGES, columns: COLUMNS,
      hookUrl: `${this.publicUrl}/hooks/lead/${this.data.hookKey}`, smsUrl: `${this.publicUrl}/twilio/sms`, feedUrl: `${this.publicUrl}/calendar/${this.data.feedKey}.ics`, quoteUrl: `${this.publicUrl}/quote`,
      leads: this.data.leads.map((l) => ({ ...l, inspectionLabel: l.inspection ? this.longLabel(l.inspection.start) : null })),
      report: this.report(), logs: this.data.logs.slice(0, 200),
    };
  }
}

/** The dashboard's routes. */
async function dashboard(n, method, path, body = {}) {
  let m;
  const ok = (data, status = 200) => ({ status, data });
  const st = (extra = {}) => ok({ ...n.state(), ...extra });
  try {
    if (path === '/api/state' && method === 'GET') return st();
    if (path === '/api/settings' && method === 'POST') { await n.saveSettings(body); return st({ message: 'Saved.' }); }
    if (path === '/api/leads' && method === 'POST') { const r = await n.addLead(body, { source: 'Phone call' }); return st({ lead: r.lead.id, message: r.duplicate ? 'They\'re already a lead, so the message was added to their notes.' : r.lead.stage === 'queued' ? 'Added. The first text goes when quiet hours end.' : r.lead.stage === 'q' ? 'Added and texted.' : 'Added.' }); }
    if ((m = path.match(/^\/api\/leads\/(ld_[a-z0-9]+)$/)) && method === 'DELETE') { n.remove(m[1]); return st({ message: 'Deleted, with their texts.' }); }
    if ((m = path.match(/^\/api\/leads\/(ld_[a-z0-9]+)\/(takeover|resume|text|book|cancel|estimate|outcome|notes)$/)) && method === 'POST') {
      if (m[2] === 'takeover' || m[2] === 'resume') { n.takeOver(m[1], m[2] === 'takeover'); return st({ message: m[2] === 'takeover' ? 'Shingle won\'t text them until you hand back.' : 'Shingle is back on.' }); }
      if (m[2] === 'text') { await n.sendByHand(m[1], body.text); return st({ message: n.demo ? 'In the demo nothing is sent.' : 'Sent.' }); }
      if (m[2] === 'book') { await n.bookByHand(m[1], Number(body.start)); return st({ message: 'Booked, and they were texted the time.' }); }
      if (m[2] === 'cancel') { n.cancelInspection(m[1]); return st({ message: 'Inspection cancelled. Shingle didn\'t text them, so let them know.' }); }
      if (m[2] === 'estimate') { n.sendEstimate(m[1], body); return st({ message: `Follow-ups are on: ${n.settings.followups.map((f) => `day ${f.days}`).join(', ')}. They stop when the homeowner replies.` }); }
      if (m[2] === 'notes') { n.saveNotes(m[1], body); return st({ message: 'Saved.' }); }
      n.setOutcome(m[1], body); return st({ message: 'Saved.' });
    }
    if (path === '/api/slots' && method === 'GET') return ok({ slots: n.free().slice(0, 30).map((ms) => ({ start: ms, label: label(ms, n.tz, { long: true }) })) });
    if (path === '/api/demo/reply' && method === 'POST' && n.demo) { const l = n.store.lead(body.lead); await n.receive(l.phone, body.text); return st(); }
    if (path === '/api/demo/lead' && method === 'POST' && n.demo) { const r = await n.addLead({ ...body, texts: 'yes' }, { source: 'Website form' }); return st({ lead: r.lead.id, message: 'A new lead, texted in seconds. Answer as them on the right.' }); }
    if (path === '/api/tick' && method === 'POST') { const r = await n.tick(); return st({ message: `${r.texted} first texts, ${r.nudged} nudges, ${r.reminded} reminders, ${r.followed} estimate follow-ups.` }); }
    return null;
  } catch (e) {
    if (e instanceof InputError) return { status: e.status ?? 400, data: { error: e.message } };
    throw e;
  }
}

return { STAGES, COLUMNS, cleanPhone, Shingle, dashboard };
})();
mods["sim"] = (function () {
// The demo: a roofing company the week after a storm, with leads texted back at night,
// inspections booked and estimates followed up. Used by the in-browser demo on GitHub Pages,
// the tests and the screenshots. All made up, and nothing is sent.

const DEMO_NOW = Date.parse('2026-12-16T15:05:00Z'); // a Wednesday, 10:05 in Toronto
const T = (iso) => Date.parse(iso);
const DAY = 86400e3;

/** clock is { t }, the same clock the Shingle instance reads. */
async function demoSetup(n, clock) {
  const start = clock.t;
  clock.t = T('2026-11-20T15:00:00Z');
  await n.saveSettings({
    company: 'Ridgeline Roofing', inspector: 'Mike',
    hours: { tz: 'America/Toronto', days: [1, 2, 3, 4, 5, 6], from: '08:00', to: '17:00', length: 60, buffer: 30, noticeHours: 16, horizonDays: 7 },
    prices: { on: true, ranges: { Repair: '$350 to $1,200', Replacement: '', 'Insurance claim': '' } },
  });
  const runTo = async (ms) => { while (clock.t < ms) { clock.t = Math.min(ms, clock.t + 6 * 3600e3); await n.tick(); } };
  const story = async (when, who, replies, then) => {
    await runTo(T(when));
    clock.t = T(when);
    const { lead: l } = await n.addLead({ texts: 'yes', ...who });
    if (l.stage === 'queued') { clock.t = l.sendAt; await n.tick(); }
    for (const [mins, text] of replies) { clock.t += mins * 60e3; await n.receive(l.phone, text); }
    if (then) await then(l);
    return l;
  };
  const estimate = async (l, daysAfter, amount, note) => { await runTo(l.inspection.start + daysAfter * DAY); n.sendEstimate(l.id, { amount, note }); };

  await story('2026-11-24T23:40:00Z', { name: 'Anna Novak', phone: '+14165550188', address: '14 Glenview Ave, Toronto', source: 'Google Ads', message: 'Roof is 25 years old, getting quotes for a new one.' }, [[3, '2'], [2, '3'], [2, '1']], async (l) => {
    await estimate(l, 1, 16200, 'Full replacement, architectural shingles');
    await runTo(Date.parse(l.estimate.sentAt) + 3 * DAY);
    await n.receive(l.phone, 'We\'d like to go ahead. When can you start?');
    clock.t += 2 * 3600e3;
    n.setOutcome(l.id, { outcome: 'won' });
  });
  await story('2026-11-27T14:20:00Z', { name: 'Kevin Brooks', phone: '+16475550123', address: '402 Davenport Rd, Toronto', source: 'Website form' }, [[4, 'replacement'], [3, 'not sure'], [2, '2']], async (l) => {
    await estimate(l, 1, 12400, 'Replacement and new eavestroughs');
    await runTo(Date.parse(l.estimate.sentAt) + 6 * DAY);
    await n.receive(l.phone, 'No thanks, we went with someone else');
    clock.t += 3600e3;
    n.setOutcome(l.id, { outcome: 'lost', reason: 'Went with another roofer' });
  });
  await story('2026-12-07T16:05:00Z', { name: 'Diego Ruiz', phone: '+14375550172', address: '77 Bloor St W, Toronto', source: 'Google Ads' }, [[6, 'Replacement'], [1, 'over 20 years'], [2, '1']], async (l) => {
    await estimate(l, 1, 9600, 'Replacement, 3-tab shingles');
  });
  await story('2026-12-10T21:15:00Z', { name: 'Linda Chen', phone: '+16475550156', address: '9 Rosedale Heights Dr, Toronto', source: 'Facebook ads' }, [[2, 'Replacement please'], [3, '10 to 20 years'], [4, '2']], async (l) => {
    await estimate(l, 1, 14800, 'Replacement with ice and water shield');
  });
  // Storm night: three forms in an evening.
  await story('2026-12-16T00:02:00Z', { name: 'Jordan Miller', phone: '+14165550131', source: 'Website form', message: 'Storm last night took some shingles off the back. Can someone look at it?' }, [[1, '3'], [1, 'Yes, a small leak in the bedroom ceiling'], [1, 'Yes'], [1, '58 Wychwood Ave, Toronto'], [2, '1']]);
  await story('2026-12-16T01:30:00Z', { name: 'Tara Nguyen', phone: '+16475550147', source: 'Google Ads', message: 'Some shingles in the yard after the wind' }, [[3, 'repair'], [2, 'How much for a repair roughly?'], [2, 'no'], [1, 'under 10']]);
  await story('2026-12-16T02:10:00Z', { name: 'Raj Patel', phone: '+14375550164', source: 'Facebook ads', address: '21 Manor Rd E, Toronto' }, [[5, 'Insurance claim'], [2, 'yes water is coming in']]);
  await runTo(T('2026-12-16T14:30:00Z'));
  await n.addLead({ name: 'Mona Haddad', phone: '416-555-0109', source: 'Phone call', message: 'Called while the office was closed. Wants a replacement quote.' });

  await story('2026-12-16T14:48:00Z', { name: 'Sam Okafor', phone: '+14165550177', source: 'Website form', message: 'Flashing came loose around the chimney' }, []);
  await runTo(start);
  clock.t = start;
  await n.tick();
  n.log('ok', 'Demo set up: Ridgeline Roofing, with 9 leads.');
}

return { DEMO_NOW, demoSetup };
})();
window.ShingleEngine = mods;
})();
