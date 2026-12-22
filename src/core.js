// Shingle: new leads and the first text, the questions and the inspection booking, estimates
// and their follow-ups, reminders, reports and the dashboard's routes (shared by the server and
// the in-browser demo).
import { newId, newSecret, sealer } from './crypto.js';
import { InputError } from './store.js';
import { checkHours, freeSlots, pickOffer, label, local, at, feed } from './slots.js';
import { checkScript, step, opening, fill, STOP } from './talk.js';

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (s, max = 2000) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const NUDGE_HOURS = 2, GIVE_UP_HOURS = 72, QUIET_AFTER_DAYS = 7;
export const STAGES = { queued: 'Waiting to text', q: 'Answering', pick: 'Picking a time', booked: 'Inspection booked', estimate: 'Estimate sent', handoff: 'Needs you', won: 'Won', lost: 'Lost', no_reply: 'No reply', stopped: 'Replied STOP', paused: 'You took over', no_text: 'Call them' };
/** The columns of the pipeline. */
export const COLUMNS = [
  ['new', 'New', ['queued', 'q', 'pick', 'no_text', 'no_reply']],
  ['booked', 'Inspection booked', ['booked']],
  ['estimate', 'Estimate sent', ['estimate']],
  ['won', 'Won', ['won']],
  ['lost', 'Lost', ['lost', 'stopped']],
];

/** Phone numbers as +15551234567. A number without a country code gets +1. */
export function cleanPhone(s) {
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

export class Shingle {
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
export async function dashboard(n, method, path, body = {}) {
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
