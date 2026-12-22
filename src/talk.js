// How Shingle texts a new lead: the questions it asks, and how it reads the answers.
// Shingle doesn't write its own messages. Every text it sends comes from your script. It
// works out what a homeowner meant with plain rules (a number, yes or no, a word from an
// answer, a time) and passes anything it doesn't understand to a person. It gives a price
// only if you've turned on price ranges and written one for that kind of job.

export const DEFAULT_SCRIPT = {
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

export function checkScript(input = {}) {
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

export const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
const norm = (s) => String(s ?? '').toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}:'$ ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const YES = /^(y|ya|yes|yeah|yep|yup|sure|ok|okay|sounds good|please|definitely|absolutely|of course|i have|i did|it is|go ahead)\b/;
const NO = /^(n|no|nope|nah|not really|not yet|i haven't|i havent|i don't|i dont|i do not|it's not|its not|it isn't)\b/;
export const STOP = /^(stop|stopall|unsubscribe|cancel|end|quit)$/;
const BOT = /\b(are you|is this|am i talking to) (a |an )?(bot|robot|ai|automated|real person|human|person|computer)\b|\b(bot|ai)\?/;
const THANKS = /^(thanks|thank you|thx|ty|great|perfect|awesome|cool|ok|okay|see you|👍|🙏)\b/;
export const PRICE = /\b(how much|cost|costs|price|pricing|quote|ballpark|estimate for|what would it run)\b/;
const ORD = { first: 1, '1st': 1, one: 1, second: 2, '2nd': 2, two: 2, third: 3, '3rd': 3, three: 3, fourth: 4, '4th': 4, four: 4 };
const OTHER = /\b(none|neither|other|another|different|later|next week|doesn't work|doesnt work|can't make|cant make|busy)\b/;

export function yesNo(text) { const t = norm(text); return NO.test(t) ? 'no' : YES.test(t) ? 'yes' : null; }

/** Which option a reply means, by number, ordinal or the option's words. Returns an index or -1. */
export function matchOption(text, labels) {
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
export function matchTime(text, times, labelOf) {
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
export function applies(q, answers, known = {}) {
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
export function opening(script, vars) { return `${fill(script.intro, vars)} ${ask(script.questions[0])}`; }

/** What a homeowner asked about price gets: an approved range, or the price text. */
export function priceReply(script, prices, answers, vars) {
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
export function step(script, conv, text, ctx) {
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
