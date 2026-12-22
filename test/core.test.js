import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo, who, NOW } from './helpers.js';
import { checkScript, matchOption, yesNo, step, priceReply } from '../src/talk.js';
import { dashboard, cleanPhone } from '../src/core.js';

const say = async (n, clock, phone, ...texts) => { for (const t of texts) { clock.t += 60e3; await n.receive(phone, t); } };

test('a storm lead at night is texted at once, asked the right questions and booked', async () => {
  const { n, clock, outbox } = await demo();
  clock.t = Date.parse('2026-12-19T03:30:00Z'); // Friday 10:30 PM in Toronto, in quiet hours
  const { lead: l } = await n.addLead({ name: 'Nina Cole', phone: '(416) 555-0199', texts: 'yes', message: 'Leak over the kitchen' }, { source: 'Website form' });
  assert.equal(l.phone, '+14165550199');
  assert.equal(l.stage, 'q', 'a new lead is texted even in quiet hours');
  assert.match(outbox.at(-1).body, /^Hi Nina, this is Ridgeline Roofing\. Thanks for reaching out\. We can help\. What do you need help with\?\n1\) Repair\n2\) Replacement\n3\) Insurance claim$/);
  assert.equal(outbox.at(-1).cfg.token, 'tok', 'the sealed token is opened to send');
  await say(n, clock, '+14165550199', 'insurance');
  assert.match(outbox.at(-1).body, /^Is any water getting inside\? Reply YES or NO\.$/);
  await say(n, clock, '+14165550199', 'yes it is dripping');
  assert.match(l.urgent, /water/);
  assert.match(outbox.at(-1).body, /^Have you contacted your insurer yet\?/, 'the roof-age question is skipped for a claim');
  await say(n, clock, '+14165550199', 'not yet');
  assert.match(outbox.at(-1).body, /address/);
  await say(n, clock, '+14165550199', '3 Elm St, Toronto');
  assert.equal(l.address, '3 Elm St, Toronto');
  assert.equal(l.stage, 'pick');
  assert.match(outbox.at(-1).body, /Which time works\?\n1\) Sat 3 PM\n2\) Mon 8 AM\n3\) Another time$/);
  await say(n, clock, '+14165550199', 'monday 8am');
  assert.equal(l.stage, 'booked');
  assert.match(outbox.at(-1).body, /^Booked: roof inspection, Monday December 21 at 8 AM\. Mike will text when they're on the way\.$/);
  assert.deepEqual(l.answers, { type: 'Insurance claim', leak: 'Yes', insurer: 'No', address: '3 Elm St, Toronto' });
  assert.equal(n.free().includes(l.inspection.start), false, 'the time is taken');
  const nina = () => outbox.filter((m) => m.to === '+14165550199');
  const sent = nina().length;
  clock.t = Date.parse('2026-12-20T23:05:00Z'); // Sunday 6:05 PM
  await n.tick();
  assert.match(nina().at(-1).body, /^Reminder: your roof inspection with Ridgeline Roofing is Monday December 21 at 8 AM/);
  await n.tick();
  assert.equal(nina().length, sent + 1, 'the day-before reminder goes once');
  clock.t = Date.parse('2026-12-21T11:05:00Z'); // 6:05 AM, 2 hours before, but in quiet hours
  await n.tick();
  assert.equal(nina().length, sent + 1, 'no text at 6 AM');
});

test('an address already given isn\'t asked again, and a lead with no texts consent is for a call', async () => {
  const { n, clock, outbox } = await demo();
  const { lead: l } = await n.addLead({ name: 'Al Fay', phone: '4165550170', address: '1 Bay St', texts: 'yes' });
  await say(n, clock, '+14165550170', '2', 'over 20');
  assert.equal(l.stage, 'pick', 'straight to times');
  const before = outbox.length;
  const { lead: m } = await n.addLead({ name: 'Bea', phone: '4165550171' });
  assert.equal(m.stage, 'no_text');
  assert.match(m.needsYou, /Call them/);
  assert.equal(outbox.length, before);
  await assert.rejects(n.sendByHand(m.id, 'hi'), /didn't agree to texts/);
  const again = await n.addLead({ name: 'Al Fay', phone: '416 555 0170', texts: 'yes', message: 'Also the gutters' });
  assert.equal(again.duplicate, true);
  assert.match(l.notes, /gutters/);
});

test('prices: only a range you approved, otherwise "after the inspection"', async () => {
  const s = checkScript({});
  const vars = { company: 'X' };
  assert.equal(priceReply(s, { on: false, ranges: { Repair: '$350 to $1,200' } }, { type: 'Repair' }, vars), 'We give an exact price after the free inspection.');
  assert.match(priceReply(s, { on: true, ranges: { Repair: '$350 to $1,200' } }, { type: 'Repair' }, vars), /most of our jobs come to \$350 to \$1,200/);
  assert.equal(priceReply(s, { on: true, ranges: { Repair: '$350 to $1,200', Replacement: '' } }, { type: 'Replacement' }, vars), 'We give an exact price after the free inspection.', 'no range written, no number');
  assert.equal(priceReply(s, { on: true, ranges: { Repair: '$350' } }, {}, vars), 'We give an exact price after the free inspection.', 'before we know the job, no number');
  const { n } = await demo({ demo: true });
  const tara = who(n, 'Tara Nguyen');
  assert.ok(tara.messages.some((m) => /\$350 to \$1,200/.test(m.text)));
  await assert.rejects(n.saveSettings({ prices: { on: true, ranges: { Repair: '', Replacement: '', 'Insurance claim': '' } } }), /at least one range/);
  await assert.rejects(n.saveSettings({ prices: { on: true, ranges: { Repair: 'cheap' } } }), /with numbers/);
});

test('estimate follow-ups go on schedule, outside quiet hours, and stop when they reply', async () => {
  const { n, clock, outbox } = await demo();
  const { lead: l } = await n.addLead({ name: 'Cal Ortiz', phone: '4165550180', address: '5 Oak Ave', texts: 'yes' });
  await say(n, clock, '+14165550180', '2', '3', '1');
  assert.equal(l.stage, 'booked');
  clock.t = l.inspection.end + 3600e3;
  const r = await dashboard(n, 'POST', `/api/leads/${l.id}/estimate`, { amount: '$14,800' });
  assert.match(r.data.message, /day 2, day 5, day 10/);
  assert.equal(l.estimate.amount, 14800);
  assert.equal(l.inspection.status, 'done');
  const mine = () => outbox.filter((m) => m.to === l.phone);
  const start = mine().length;
  const sent = Date.parse(l.estimate.sentAt);
  for (let h = 1; h <= 4.5 * 24; h++) { clock.t = sent + h * 3600e3; await n.tick(); }
  assert.equal(mine().length, start + 1, 'day 2 only');
  assert.match(mine().at(-1).body, /Any questions on the estimate/);
  for (let h = 4.5 * 24; h <= 6 * 24; h++) { clock.t = sent + h * 3600e3; await n.tick(); }
  assert.equal(mine().length, start + 2, 'day 5');
  assert.equal(n.quietNow(), false);
  await say(n, clock, '+14165550180', 'Can we do it in March instead?');
  assert.equal(l.stage, 'handoff');
  assert.match(l.needsYou, /replied about the estimate/);
  for (let h = 6 * 24; h <= 14 * 24; h++) { clock.t = sent + h * 3600e3; await n.tick(); }
  assert.equal(mine().length, start + 2, 'no more follow-ups after a reply');
  n.setOutcome(l.id, { outcome: 'won' });
  assert.equal(l.stage, 'won');
  assert.equal(n.report().won, 2, 'with the demo company\'s one win');
});

test('a yes or no to the estimate is recorded for you; STOP ends texts', async () => {
  const { n, clock } = await demo();
  const { lead: l } = await n.addLead({ name: 'Dee', phone: '4165550181', address: '7 Pine', texts: 'yes' });
  await say(n, clock, '+14165550181', '1', 'no', '1', '1');
  n.sendEstimate(l.id, { amount: 900 });
  await say(n, clock, '+14165550181', 'Yes');
  assert.equal(l.estimateAnswer, 'yes');
  assert.match(l.needsYou, /said yes to the estimate/);
  await say(n, clock, '+14165550181', 'STOP');
  assert.equal(l.stage, 'stopped');
  await assert.rejects(n.sendByHand(l.id, 'hello'), /replied STOP/);
});

test('reading replies, and handing over to a person', () => {
  const s = checkScript({});
  assert.equal(matchOption('the roof is over 20 years', s.questions[2].options), 2);
  assert.equal(matchOption('its an insurance claim', s.questions[0].options), 2);
  assert.equal(matchOption('2', s.questions[0].options), 1);
  assert.equal(matchOption('years', s.questions[2].options), -1, 'a word in every answer means nothing');
  assert.equal(yesNo('Not yet'), 'no');
  assert.equal(yesNo('yes, a small leak'), 'yes');
  const ctx = { vars: { company: 'X', first_name: 'A' }, prices: { on: false }, offerTimes: () => [], label: String, longLabel: String };
  const r = step(s, { stage: 'q', q: 0 }, 'This is about a warranty claim on your work', ctx);
  assert.equal(r.patch.stage, 'handoff');
  assert.match(r.needsYou, /warranty claim/);
  const bot = step(s, { stage: 'q', q: 0 }, 'is this a bot?', ctx);
  assert.match(bot.replies[0], /automated assistant/);
  assert.throws(() => checkScript({ questions: [{ text: 'Age?', kind: 'text' }] }), /first question asks what kind of job/);
  assert.throws(() => checkScript({ booked: 'See you then' }), /\{when\}/);
  assert.equal(cleanPhone('+44 20 7946 0958'), '+442079460958');
  assert.equal(cleanPhone('12'), null);
});

test('the demo: a week after a storm', async () => {
  const { n } = await demo({ demo: true });
  const r = n.report();
  assert.equal(r.leads, 9);
  assert.equal(r.won, 1);
  assert.equal(r.wonValue, 16200);
  assert.equal(r.open, 24400);
  assert.equal(who(n, 'Jordan Miller').stage, 'booked');
  assert.equal(who(n, 'Mona Haddad').stage, 'no_text');
  assert.match(who(n, 'Raj Patel').urgent, /water/);
  assert.equal(NOW, n.now());
  const st = await dashboard(n, 'GET', '/api/state');
  assert.equal(st.data.columns.length, 5);
});
