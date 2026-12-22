// The demo: a roofing company the week after a storm, with leads texted back at night,
// inspections booked and estimates followed up. Used by the in-browser demo on GitHub Pages,
// the tests and the screenshots. All made up, and nothing is sent.

export const DEMO_NOW = Date.parse('2026-12-16T15:05:00Z'); // a Wednesday, 10:05 in Toronto
const T = (iso) => Date.parse(iso);
const DAY = 86400e3;

/** clock is { t }, the same clock the Shingle instance reads. */
export async function demoSetup(n, clock) {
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
