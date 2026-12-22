/* Shingle's dashboard: the pipeline of leads and their texts, the questions it asks, estimate
   follow-ups and price ranges, reports and settings. On GitHub Pages (or with #demo) it runs a
   demo: the same code, with a made-up roofing company. You can send a lead in and answer as the
   homeowner, and nothing is sent. */
(function () {
  'use strict';
  var E = window.ShingleEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('shingle-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('shingle-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, clock = null;
  var ui = { busy: false, slots: null };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts) { return el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function sel(options, value) { return el('select', {}, options.map(function (o) { return el('option', { value: o[0], selected: o[0] === value, text: o[1] }); })); }
  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function nowMs() { return DEMO ? clock.t : Date.now(); }
  function when(iso) {
    var d = new Date(iso), s = Math.round((nowMs() - d.getTime()) / 1000);
    var t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Toronto' });
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    return d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/Toronto' }) + ' ' + t;
  }
  function stageBadge(a) { return el('span', { class: 'stage ' + a.stage, text: S.stages[a.stage] || a.stage }); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Shingle': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.data.leads) S = r.data;
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); var msg = typeof done === 'function' ? done(r) : done || r.message; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    clock = { t: E.sim.DEMO_NOW };
    var store = new E.store.Store({ now: function () { return clock.t; } });
    D = await E.core.Shingle.create({ store: store, now: function () { return clock.t; }, secret: 'demo-secret', publicUrl: '', demo: true });
    await E.sim.demoSetup(D, clock);
    S = D.state();
    setInterval(function () { clock.t += 1000; }, 1000);
  }

  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'leads').split('/');
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === v[0]); });
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    main.appendChild(v[0] === 'leads' && v[1] ? leadPage(v[1]) : v[0] === 'script' ? scriptPage() : v[0] === 'followups' ? followupsPage() : v[0] === 'reports' ? reportsPage() : v[0] === 'settings' ? settingsPage() : v[0] === 'logs' ? logsPage() : leadsPage());
    if (keep && $(keep)) $(keep).focus();
  }

  function card(l) {
    var last = l.messages[l.messages.length - 1];
    var line = l.needsYou ? l.needsYou : l.stage === 'booked' && l.inspectionLabel ? 'Inspection ' + l.inspectionLabel : l.estimate && l.stage === 'estimate' ? money(l.estimate.amount) + ' · sent ' + when(l.estimate.sentAt) : l.stage === 'won' && l.estimate ? money(l.estimate.amount) : last ? (last.dir === 'in' ? '“' + last.text + '”' : 'Sent: ' + last.text.split('\n')[0]) : '';
    return el('a', { class: 'lead' + (l.needsYou ? ' needs' : '') + (l.urgent && ['won', 'lost'].indexOf(l.stage) < 0 ? ' urgent' : ''), href: '#/leads/' + l.id }, [
      el('div', { class: 'row' }, [el('b', { text: l.name }), l.answers.type ? el('span', { class: 'tag', text: l.answers.type }) : null]),
      el('span', { class: 'meta', text: l.source + ' · ' + when(l.createdAt) }),
      l.urgent && ['won', 'lost'].indexOf(l.stage) < 0 ? el('span', { class: 'urgent-text', text: 'Water getting in' }) : null,
      line ? el('span', { class: 'line', text: line }) : null,
    ]);
  }
  function leadsPage() {
    var needs = S.leads.filter(function (l) { return l.needsYou && ['won', 'lost', 'stopped'].indexOf(l.stage) < 0; });
    var cols = S.columns.map(function (c) { return { key: c[0], title: c[1], items: S.leads.filter(function (l) { return c[2].indexOf(l.stage) >= 0 || (c[0] === 'new' && ['handoff', 'paused'].indexOf(l.stage) >= 0 && !l.estimate && !(l.inspection && l.inspection.status === 'booked')) || (c[0] === 'booked' && ['handoff', 'paused'].indexOf(l.stage) >= 0 && !l.estimate && l.inspection && l.inspection.status === 'booked') || (c[0] === 'estimate' && ['handoff', 'paused'].indexOf(l.stage) >= 0 && l.estimate); }) }; });
    var r = S.report;
    return el('div', {}, [
      head('Leads', !DEMO ? [el('a', { class: 'btn', href: '#/leads/new', text: 'Add a phone lead' })] : []),
      !S.textReady ? el('div', { class: 'card warn' }, ['Texts can\'t go out yet. ', el('a', { href: '#/settings', text: 'Connect Twilio' }), ' first.']) : null,
      el('div', { class: 'figures card' }, [
        el('div', {}, [el('b', { text: r.medianFirst === null ? '–' : r.medianFirst < 10 ? 'Under 10s' : r.medianFirst < 60 ? r.medianFirst + 's' : Math.round(r.medianFirst / 60) + ' min' }), el('span', { text: 'From form to first text' })]),
        el('div', {}, [el('b', { text: String(r.booked) }), el('span', { text: 'Inspections booked' })]),
        el('div', {}, [el('b', { text: money(r.open) }), el('span', { text: 'In estimates out now' })]),
        el('div', {}, [el('b', { text: money(r.wonValue) }), el('span', { text: 'Won' })]),
      ]),
      DEMO ? tryCard() : null,
      needs.length ? el('div', { class: 'card list' }, [el('h2', { text: 'Needs you (' + needs.length + ')' })].concat(needs.map(function (l) { return el('a', { class: 'app-row needs', href: '#/leads/' + l.id }, [el('div', { class: 'who' }, [el('b', { text: l.name }), el('span', { class: 'meta', text: l.source + ' · ' + when(l.createdAt) })]), el('div', { class: 'last', text: l.needsYou }), stageBadge(l)]); }))) : null,
      el('div', { class: 'board' }, cols.map(function (c) { return el('div', { class: 'col' }, [el('h3', {}, [c.title, el('span', { class: 'count', text: String(c.items.length) })])].concat(c.items.map(card))); })),
    ]);
  }
  function tryCard() {
    var name = el('input', { placeholder: 'Your name', value: 'Riley Demo' }), msg = el('input', { placeholder: 'What\'s happening with the roof', value: 'Wind took some shingles off' });
    return el('form', { class: 'card try', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/demo/lead', { name: name.value, message: msg.value, phone: '+1416555' + String(1000 + Math.floor(Math.random() * 8999)) }).then(function (r) { if (r) location.hash = '#/leads/' + r.lead; }); } }, [
      el('h2', { text: 'Try it as a homeowner' }), el('p', { class: 'meta', text: 'Send the quote form, then answer the texts yourself on the next screen. Nothing is sent anywhere.' }),
      el('div', { class: 'inline' }, [name, msg, el('button', { class: 'btn primary', type: 'submit', text: 'Send the form' })]),
    ]);
  }
  function newLeadPage() {
    var f = { name: el('input', { placeholder: 'Name' }), phone: el('input', { placeholder: 'Mobile number' }), address: el('input', { placeholder: 'Address (optional)' }), message: el('textarea', { rows: 2, placeholder: 'What they said on the phone' }), ok: el('input', { type: 'checkbox' }) };
    return el('div', {}, [head('Add a phone lead', [el('a', { class: 'btn', href: '#/leads', text: 'All leads' })]),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/leads', { name: f.name.value, phone: f.phone.value, address: f.address.value, message: f.message.value, texts: f.ok.checked }).then(function (r) { if (r) location.hash = '#/leads/' + r.lead; }); } }, [
        el('div', { class: 'two-col' }, [f.name, f.phone]), f.address, f.message,
        el('label', { class: 'check' }, [f.ok, 'They agreed on the call to get texts about their roof']),
        el('p', { class: 'meta', text: 'With the box ticked, Shingle texts them its questions now. Without it, they stay on your list to call.' }),
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Add' })]),
      ])]);
  }

  function leadPage(id) {
    if (id === 'new') return newLeadPage();
    var l = S.leads.filter(function (x) { return x.id === id; })[0];
    if (!l) return el('div', {}, [head('Lead'), el('div', { class: 'card', text: 'This lead isn\'t here any more.' })]);
    var box = el('textarea', { id: 'reply', rows: 2, placeholder: 'Text ' + l.name.split(' ')[0] + ' yourself' });
    var as = el('input', { id: 'as-them', placeholder: 'Type their reply, such as 1 or yes' });
    var slot = el('select', {}, (ui.slots || []).map(function (s) { return el('option', { value: String(s.start), text: s.label }); }));
    var amount = el('input', { placeholder: 'Total, such as 14800', class: 'w140' }), note = el('input', { placeholder: 'What it covers (optional)' });
    var notes = el('textarea', { rows: 3, value: l.notes, placeholder: 'Notes for your team' });
    var qs = S.settings.script.questions.filter(function (q) { return l.answers[q.id] !== undefined || !q.when || q.when.indexOf(l.answers.type) >= 0; });
    var open = ['won', 'lost', 'stopped'].indexOf(l.stage) < 0;
    var chat = el('div', { class: 'chat' }, l.messages.map(function (m) { return el('div', { class: 'bubble ' + m.dir + (m.status === 'failed' ? ' failed' : '') }, [el('span', { class: 'by', text: (m.dir === 'in' ? l.name.split(' ')[0] : m.by) + ' · ' + when(m.at) + (m.status === 'failed' ? ' · not sent: ' + m.error : '') }), m.text]); }));
    setTimeout(function () { chat.scrollTop = chat.scrollHeight; }, 0);
    var fu = l.estimate ? S.settings.followups.map(function (f) { var d = l.estimate.done.filter(function (x) { return x.key === 'd' + f.days; })[0]; return el('li', {}, ['Day ' + f.days + ': ', d ? (d.skipped ? 'skipped (too late to send)' : 'sent ' + when(d.at)) : l.stage === 'estimate' ? 'waiting' : 'stopped']); }) : [];
    return el('div', {}, [
      head(l.name, [el('a', { class: 'btn', href: '#/leads', text: 'All leads' })]),
      l.needsYou ? el('div', { class: 'card needs-box' }, [el('b', { text: 'Needs you: ' }), l.needsYou]) : null,
      el('div', { class: 'two-col top' }, [
        el('div', { class: 'stack' }, [
          el('div', { class: 'card' }, [
            el('div', { class: 'row' }, [el('div', {}, [el('b', { class: 'big', text: l.answers.type || 'Roof' }), el('div', { class: 'meta', text: l.source + ' · ' + when(l.createdAt) })]), stageBadge(l)]),
            el('p', { class: 'meta', text: l.phone + (l.email ? ' · ' + l.email : '') + ' · ' + (l.smsOk ? 'agreed to texts ' + when(l.consentAt) : 'didn\'t agree to texts') }),
            l.address ? el('p', { text: l.address }) : null,
            l.urgent && open ? el('p', { class: 'urgent-text', text: l.urgent }) : null,
            l.message ? el('p', { class: 'pre quote', text: l.message }) : null,
            l.inspection ? el('p', {}, [el('b', { text: (l.inspection.status === 'booked' ? 'Inspection: ' : l.inspection.status === 'done' ? 'Inspected: ' : 'Cancelled: ') + l.inspectionLabel }), ' with ' + S.settings.inspector]) : null,
            el('h3', { text: 'Answers' }),
            el('dl', { class: 'answers' }, qs.map(function (q) { var v = l.answers[q.id]; return el('div', {}, [el('dt', { text: q.text }), el('dd', { text: v === undefined ? (q.id === 'address' && l.address ? l.address : 'Not answered yet') : v })]); })),
          ]),
          l.estimate ? el('div', { class: 'card' }, [el('h3', { text: 'Estimate: ' + money(l.estimate.amount) }), el('p', { class: 'meta', text: 'Sent ' + when(l.estimate.sentAt) + (l.estimate.note ? ' · ' + l.estimate.note : '') }), el('ul', { class: 'plain fu' }, fu)]) : null,
          el('div', { class: 'card stack' }, [
            !l.estimate && open ? el('form', { class: 'stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/leads/' + l.id + '/estimate', { amount: amount.value, note: note.value }); } }, [el('h3', { text: 'Sent them an estimate?' }), el('div', { class: 'inline' }, [amount, note, el('button', { class: 'btn primary', type: 'submit', text: 'Start follow-ups' })]), el('p', { class: 'meta', text: 'Shingle texts on ' + S.settings.followups.map(function (f) { return 'day ' + f.days; }).join(', ') + ' after, and stops when they reply.' })]) : null,
            el('div', { class: 'acts' }, [
              open ? el('button', { class: 'btn small', type: 'button', text: 'Won', onclick: function () { act('POST', '/api/leads/' + l.id + '/outcome', { outcome: 'won' }); } }) : null,
              open ? el('button', { class: 'btn small', type: 'button', text: 'Lost', onclick: function () { act('POST', '/api/leads/' + l.id + '/outcome', { outcome: 'lost' }); } }) : null,
              l.stage === 'paused' ? el('button', { class: 'btn small', type: 'button', text: 'Hand back to Shingle', onclick: function () { act('POST', '/api/leads/' + l.id + '/resume', {}); } }) : open && l.smsOk ? el('button', { class: 'btn small', type: 'button', text: 'Take over', onclick: function () { act('POST', '/api/leads/' + l.id + '/takeover', {}); } }) : null,
              l.inspection && l.inspection.status === 'booked' ? el('button', { class: 'btn small danger', type: 'button', text: 'Cancel the inspection', onclick: function () { if (window.confirm('Cancel this inspection? Shingle won\'t text them, so let them know.')) act('POST', '/api/leads/' + l.id + '/cancel', {}); } }) : null,
              el('button', { class: 'btn small danger', type: 'button', text: 'Delete', onclick: function () { if (window.confirm('Delete ' + l.name + ' and their texts? This can\'t be undone.')) act('DELETE', '/api/leads/' + l.id).then(function (r) { if (r) location.hash = '#/leads'; }); } }),
            ]),
            open && !(l.inspection && l.inspection.status === 'booked') && !l.estimate ? (ui.slots ? el('div', { class: 'inline' }, [slot, el('button', { class: 'btn primary', type: 'button', text: l.smsOk ? 'Book and text them' : 'Book', onclick: function () { act('POST', '/api/leads/' + l.id + '/book', { start: Number(slot.value) }, function (r) { ui.slots = null; return r.message; }); } })]) : el('div', {}, [el('button', { class: 'btn', type: 'button', text: 'Book an inspection yourself', onclick: async function () { try { ui.slots = (await call('GET', '/api/slots')).slots; render(); } catch (e) { toast(e.message); } } })])) : null,
            el('form', { class: 'stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/leads/' + l.id + '/notes', { notes: notes.value }); } }, [notes, el('div', {}, [el('button', { class: 'btn small', type: 'submit', text: 'Save notes' })])]),
          ]),
        ]),
        el('div', { class: 'card phone' }, [
          el('h3', { text: 'Texts' }), chat,
          l.smsOk && l.stage !== 'stopped' ? el('form', { class: 'stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/leads/' + l.id + '/text', { text: box.value }); } }, [box, el('p', { class: 'meta', text: 'Sending a text yourself takes over: Shingle stops texting them until you hand back.' }), el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: DEMO ? 'Send (demo, nothing goes)' : 'Send' })])]) : el('p', { class: 'meta', text: l.stage === 'stopped' ? 'They replied STOP, so no more texts go to them.' : 'They didn\'t agree to texts. Call them.' }),
          DEMO && l.smsOk && l.stage !== 'stopped' ? el('form', { class: 'as', onsubmit: function (e) { e.preventDefault(); if (!as.value.trim()) return; clock.t += 60e3; act('POST', '/api/demo/reply', { lead: l.id, text: as.value }, ''); } }, [el('span', { class: 'meta', text: 'Demo: reply as ' + l.name.split(' ')[0] }), el('div', { class: 'inline' }, [as, el('button', { class: 'btn', type: 'submit', text: 'Reply' })])]) : null,
        ]),
      ]),
    ]);
  }

  function scriptPage() {
    var sc = S.settings.script;
    var types = sc.questions[0].options;
    var qrows = sc.questions.slice(1).map(function (q) { return qRow(q, types); });
    var qbox = el('div', { class: 'stack wide' }, qrows.map(function (r) { return r.node; }));
    var add = el('button', { class: 'btn small', type: 'button', text: 'Add a question', onclick: function () { var r = qRow({ text: '', kind: 'yesno' }, types); qrows.push(r); qbox.appendChild(r.node); } });
    var typeBox = el('textarea', { rows: 3, value: types.join('\n') });
    var texts = {};
    [['intro', 'First text, before the first question', 'Use {first_name} and {company}.'], ['offer', 'Before the inspection times'], ['booked', 'Booked', 'Needs {when}. {inspector} is who inspects.'], ['nudge', 'Nudge, 2 hours after the first text if there\'s no reply'], ['remind', 'Inspection reminder'], ['price', 'When they ask about price and you have no range for it'], ['handoff', 'When a person needs to answer'], ['bot', 'If they ask if it\'s a bot']].forEach(function (x) { texts[x[0]] = { label: x[1], hint: x[2], input: el('textarea', { rows: 2, value: sc[x[0]] }) }; });
    var words = el('input', { value: sc.handoffWords.join(', ') });
    return el('div', {}, [head('Questions and texts'),
      el('form', { class: 'card stack wide', onsubmit: function (e) {
        e.preventDefault();
        var s = { questions: [{ id: 'type', kind: 'choice', text: sc.questions[0].text, options: typeBox.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean) }].concat(qrows.filter(function (r) { return r.alive(); }).map(function (r) { return r.value(); })), handoffWords: words.value };
        Object.keys(texts).forEach(function (k) { s[k] = texts[k].input.value; });
        act('POST', '/api/settings', { script: s });
      } }, [
        el('p', { class: 'meta', text: 'The first text greets them and asks what kind of job it is. Each question after that can be asked for some kinds of job only. A question about the address is skipped when the form already gave one.' }),
        field('Kinds of job, one a line', typeBox, 'The first question\'s answers'),
        el('h2', { text: 'Questions' }), qbox, el('div', {}, [add]),
        field('Words that go straight to a person', words, 'Comma-separated, such as warranty claim, lawyer'),
        el('h2', { text: 'Texts' }),
      ].concat(Object.keys(texts).map(function (k) { return field(texts[k].label, texts[k].input, texts[k].hint); })).concat([el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })])])),
    ]);
  }
  function qRow(q, types) {
    var text = el('input', { value: q.text, placeholder: 'Question' });
    var kind = sel([['yesno', 'Yes or no'], ['choice', 'Choose one'], ['text', 'Their own words']], q.kind);
    var urgent = el('input', { type: 'checkbox', checked: q.urgent === 'yes' });
    var opts = el('textarea', { rows: 3, value: (q.options || []).join('\n'), placeholder: 'One answer a line' });
    var when = types.map(function (t) { return { t: t, box: el('input', { type: 'checkbox', checked: !q.when || q.when.indexOf(t) >= 0 }) }; });
    var dead = false;
    var urgentLabel = el('label', { class: 'check' }, [urgent, 'A yes means it\'s urgent (shown in red)']);
    var node = el('div', { class: 'qrow' }, [
      el('div', { class: 'inline' }, [text, kind, el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: function () { dead = true; node.remove(); } })]),
      opts, urgentLabel,
      el('div', { class: 'inline' }, [el('span', { class: 'meta', text: 'Ask for:' })].concat(when.map(function (w) { return el('label', { class: 'check' }, [w.box, w.t]); }))),
    ]);
    var sync = function () { urgentLabel.hidden = kind.value !== 'yesno'; opts.hidden = kind.value !== 'choice'; };
    kind.addEventListener('change', sync); sync();
    return { node: node, alive: function () { return !dead; }, value: function () { var w = when.filter(function (x) { return x.box.checked; }).map(function (x) { return x.t; }); return { id: q.id, text: text.value, kind: kind.value, urgent: urgent.checked ? 'yes' : undefined, skipIfKnown: q.skipIfKnown, when: w.length === when.length ? undefined : w, options: opts.value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean) }; } };
  }

  function followupsPage() {
    var s = S.settings;
    var rows = s.followups.map(function (f) { return fuRow(f); });
    var list = el('div', { class: 'stack wide' }, rows.map(function (r) { return r.node; }));
    var on = el('input', { type: 'checkbox', checked: s.prices.on });
    var types = s.script.questions[0].options;
    var ranges = types.map(function (t) { return { t: t, input: el('input', { value: s.prices.ranges[t] || '', placeholder: 'Leave empty to give no number' }) }; });
    return el('div', {}, [head('Follow-ups and prices'),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { followups: rows.filter(function (r) { return r.alive(); }).map(function (r) { return r.value(); }) }); } }, [
        el('h2', { text: 'Estimate follow-ups' }),
        el('p', { class: 'meta', text: 'When you mark an estimate as sent, Shingle texts these on the days after it. Any reply stops them and puts the lead in front of you. Use {first_name}, {company} and {amount}.' }),
        list, el('div', { class: 'acts' }, [el('button', { class: 'btn small', type: 'button', text: 'Add a follow-up', onclick: function () { var r = fuRow({ days: 14, text: '' }); rows.push(r); list.appendChild(r.node); } }), el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      ]),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); var r = {}; ranges.forEach(function (x) { r[x.t] = x.input.value; }); act('POST', '/api/settings', { prices: { on: on.checked, ranges: r } }); } }, [
        el('h2', { text: 'Price questions' }),
        el('p', { class: 'meta', text: 'Off, Shingle answers every price question with: "' + s.script.price + '" On, it gives the range you write here for that kind of job, and never any other number.' }),
        el('label', { class: 'check' }, [on, 'Give these ranges when asked']),
      ].concat(ranges.map(function (x) { return field(x.t, x.input); })).concat([el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })])])),
    ]);
  }
  function fuRow(f) {
    var days = el('input', { value: String(f.days), class: 'w90' }), text = el('textarea', { rows: 2, value: f.text });
    var dead = false;
    var node = el('div', { class: 'qrow' }, [el('div', { class: 'inline' }, ['Day', days, 'after the estimate', el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: function () { dead = true; node.remove(); } })]), text]);
    return { node: node, alive: function () { return !dead; }, value: function () { return { days: Number(days.value), text: text.value }; } };
  }

  function reportsPage() {
    var r = S.report;
    return el('div', {}, [head('Reports'),
      el('div', { class: 'figures card' }, [
        el('div', {}, [el('b', { text: String(r.leads) }), el('span', { text: 'Leads' })]),
        el('div', {}, [el('b', { text: r.afterHours + '%' }), el('span', { text: 'Came in after hours' })]),
        el('div', {}, [el('b', { text: r.leads ? Math.round((r.booked / r.leads) * 100) + '%' : '–' }), el('span', { text: 'Booked an inspection' })]),
        el('div', {}, [el('b', { text: r.estimates ? Math.round((r.won / r.estimates) * 100) + '%' : '–' }), el('span', { text: 'Estimates won' })]),
      ]),
      el('div', { class: 'card table-wrap' }, [el('table', {}, [
        el('thead', {}, [el('tr', {}, ['Source', 'Leads', 'Inspections', 'Estimates', 'Won', 'Won value'].map(function (h, i) { return el('th', { class: i ? 'num' : '', text: h }); }))]),
        el('tbody', {}, r.sources.map(function (x) { return el('tr', {}, [el('td', { text: x.source }), el('td', { class: 'num', text: String(x.leads) }), el('td', { class: 'num', text: String(x.booked) }), el('td', { class: 'num', text: String(x.estimates) }), el('td', { class: 'num', text: String(x.won) }), el('td', { class: 'num', text: money(x.value) })]); })),
      ])]),
      el('p', { class: 'meta', text: 'After hours means before 8 AM, after 6 PM or on a Sunday.' }),
    ]);
  }

  function settingsPage() {
    var s = S.settings, h = s.hours;
    var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var company = el('input', { value: s.company }), inspector = el('input', { value: s.inspector });
    var f = { tz: el('input', { value: h.tz }), from: el('input', { value: h.from, class: 'w90' }), to: el('input', { value: h.to, class: 'w90' }), length: el('input', { value: String(h.length), class: 'w90' }), buffer: el('input', { value: String(h.buffer), class: 'w90' }), notice: el('input', { value: String(h.noticeHours), class: 'w90' }), days: DAYS.map(function (d, i) { return el('input', { type: 'checkbox', checked: h.days.indexOf(i) >= 0 }); }) };
    var q = { on: el('input', { type: 'checkbox', checked: s.quiet.on }), from: el('input', { value: s.quiet.from, class: 'w90' }), to: el('input', { value: s.quiet.to, class: 'w90' }), fresh: el('input', { type: 'checkbox', checked: s.quiet.answerNew !== false }) };
    var r = { day: el('input', { type: 'checkbox', checked: s.reminders.dayBefore }), hours: el('input', { value: String(s.reminders.hoursBefore), class: 'w90' }) };
    var t = { sid: el('input', { value: s.twilio.sid, placeholder: 'AC…' }), token: el('input', { type: 'password', autocomplete: 'off', placeholder: s.twilio.tokenSet ? 'Saved. Paste a new one to change it.' : 'Auth token' }), from: el('input', { value: s.twilio.from, placeholder: '+14165550100' }) };
    var dummy = function (p) { return DEMO ? 'https://<your Shingle>' + p : null; };
    return el('div', {}, [head('Settings'),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); var days = []; f.days.forEach(function (x, i) { if (x.checked) days.push(i); }); act('POST', '/api/settings', { company: company.value, inspector: inspector.value, hours: { tz: f.tz.value, from: f.from.value, to: f.to.value, length: Number(f.length.value), buffer: Number(f.buffer.value), noticeHours: Number(f.notice.value), days: days }, quiet: { on: q.on.checked, from: q.from.value, to: q.to.value, answerNew: q.fresh.checked }, reminders: { dayBefore: r.day.checked, hoursBefore: Number(r.hours.value) } }); } }, [
        el('h2', { text: 'Your company and inspections' }),
        el('div', { class: 'two-col' }, [field('Company name', company, 'Used in every text'), field('Who inspects', inspector, 'A first name, such as Mike')]),
        el('div', { class: 'inline days' }, DAYS.map(function (d, i) { return el('label', { class: 'check' }, [f.days[i], d]); })),
        el('div', { class: 'inline' }, [field('Inspections from', f.from), field('To', f.to), field('Minutes each', f.length), field('Travel gap', f.buffer), field('Notice, hours', f.notice), field('Time zone', f.tz)]),
        el('label', { class: 'check' }, [q.on, 'Quiet hours: no nudges, reminders or follow-ups between']), el('div', { class: 'inline' }, [q.from, 'and', q.to]),
        el('label', { class: 'check' }, [q.fresh, 'Still text a new lead at once, even in quiet hours, because they\'re waiting for it']),
        el('label', { class: 'check' }, [r.day, 'Remind them at 6 PM the day before the inspection']), el('div', { class: 'inline' }, ['And', r.hours, 'hours before (0 for none)']),
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      ]),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { twilio: { sid: t.sid.value, token: t.token.value || undefined, from: t.from.value } }); } }, [
        el('div', { class: 'row' }, [el('h2', { text: 'Twilio' }), el('span', { class: 'stage ' + (S.textReady ? 'booked' : 'stopped'), text: S.textReady ? 'Ready' : 'Not set up' })]),
        el('p', { class: 'meta', text: 'Texts go through your own Twilio number. In the US and Canada, register it for business texting (A2P 10DLC, or verify a toll-free number) first, or carriers may block your texts.' }),
        el('div', { class: 'inline' }, [field('Account SID', t.sid), field('Auth token', t.token), field('From', t.from, 'A number, or a messaging service SID')]),
        el('p', { class: 'meta' }, ['In Twilio, set your number\'s "A message comes in" webhook to ', el('code', { text: dummy('/twilio/sms') || S.smsUrl }), ' (HTTP POST).']),
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      ]),
      el('div', { class: 'card stack' }, [el('h2', { text: 'Lead sources' }),
        el('p', {}, ['Your own form: ', el('code', { text: dummy('/quote') || S.quoteUrl }), '. Link to it from your site and ads. Add ?source=flyer (or any name) to see where leads come from.']),
        el('p', {}, ['Anything else that can send a webhook, such as Facebook lead ads through Zapier or Make, can send leads as JSON to ', el('code', { text: dummy('/hooks/lead/<key>') || S.hookUrl }), '. Send name, phone, and optionally address, message and source. Send sms_consent: true only when the form asked them to agree to texts.']),
        el('p', {}, ['Leads who phone you: add them under Leads.']),
        el('p', {}, ['Subscribe to your inspections in Google Calendar or Outlook: ', el('code', { text: dummy('/calendar/<key>.ics') || S.feedUrl })]),
      ]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta', text: when(l.at) }), el('td', { text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shingle': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { ui.slots = null; render(); $('main').focus(); });
  async function start() {
    try {
      if (DEMO) await demoSetup(); else { await call('GET', '/api/state'); setInterval(function () { if (!ui.busy && document.visibilityState === 'visible' && !document.activeElement.matches('input, textarea, select')) call('GET', '/api/state').then(render).catch(function () {}); }, 20000); }
      render();
    } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
