// Your request-an-inspection page: a plain HTML form that works without JavaScript.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function shell(title, inner, company = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/quote.css"></head><body><main class="ap">${inner}</main><footer class="ap-foot">${esc(company)}</footer></body></html>`;
}

export function quotePage(v, { values = {}, error = '', source = '' } = {}) {
  const val = (k) => esc(values[k] ?? '');
  return shell(`Book a roof inspection with ${v.company}`, `
<header><p class="co">${esc(v.company)}</p><h1>Book a free roof inspection</h1><p class="where">Tell us what's going on. We'll text you in a minute to find a time.</p></header>
<form method="post" action="/quote" class="card">
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<label for="f-name">Your name<input id="f-name" name="name" autocomplete="name" required maxlength="100" value="${val('name')}"></label>
<label for="f-phone">Mobile number<input id="f-phone" name="phone" type="tel" autocomplete="tel" required maxlength="30" value="${val('phone')}"></label>
<label for="f-address">Address of the property <span class="hint">Optional</span><input id="f-address" name="address" autocomplete="street-address" maxlength="200" value="${val('address')}"></label>
<label for="f-message">What's happening with the roof? <span class="hint">Optional</span><textarea id="f-message" name="message" rows="3" maxlength="1000">${val('message')}</textarea></label>
<label class="check"><input type="checkbox" name="texts" value="yes"${values.texts === 'yes' ? ' checked' : ''}> Text me about my roof: a few questions and an inspection time. Message and data rates may apply. Reply STOP to stop.</label>
<label class="hp" aria-hidden="true">Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label>
${source ? `<input type="hidden" name="source" value="${esc(source.slice(0, 60))}">` : ''}
<button type="submit">Request an inspection</button>
<p class="fine">Without the box ticked, ${esc(v.company)} will call you instead.</p>
</form>`, v.company);
}

export function thanks(v, l) {
  return shell('Thanks', `<header><p class="co">${esc(v.company)}</p><h1>Thanks, ${esc(String(l.name).split(' ')[0])}</h1></header><div class="card"><p>${l.smsOk ? 'We\'re texting you now. Answer a few quick questions and you can pick an inspection time.' : `${esc(v.company)} will call you soon.`}</p></div>`, v.company);
}
