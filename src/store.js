// Your settings, script and leads with their texts, kept in one JSON file (or in memory, for
// the demo).
import { checkScript } from './talk.js';
import { DEFAULT_HOURS } from './slots.js';

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const DEFAULT_FOLLOWUPS = [
  { days: 2, text: 'Hi {first_name}, it\'s {company}. Any questions on the estimate for your roof? Happy to go through it.' },
  { days: 5, text: 'Hi {first_name}, we can still hold a start date for your roof. Want us to pencil one in?' },
  { days: 10, text: 'Hi {first_name}, last check-in on your roof estimate. Should we put you on the schedule? Reply YES or NO.' },
];
export const defaultSettings = () => ({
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

export class Store {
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
export async function fileStore(dir, opts = {}) {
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
