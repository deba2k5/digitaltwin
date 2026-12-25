import { PENDING, client, day, esc, headline, link } from './cloud.js';
const main = document.getElementById('main'), out = document.getElementById('out'), $ = s => main.querySelector(s);
let sb, view = 'in';
const pending = () => { try { return JSON.parse(sessionStorage.getItem(PENDING)); } catch { return null; } };
const say = (el, text, err = true) => { el.hidden = false; el.className = 'msg' + (err ? ' err' : ''); el.textContent = text; };
const ERR = { invalid_credentials: 'Wrong email or password.', email_not_confirmed: 'Open the link in the email we sent you, then sign in.', user_already_exists: 'That email already has an account. Sign in instead.', email_exists: 'That email already has an account. Sign in instead.', weak_password: 'Choose a longer or less common password.', over_email_send_rate_limit: 'Too many emails were sent. Try again in an hour.', email_address_not_authorized: 'Twinge cannot send email to this address yet.', signup_disabled: 'New accounts are closed for now.', same_password: 'Choose a password you have not used before.' };
const why = e => ERR[e.code] || (e.message === 'Failed to fetch' ? 'No connection. Check your internet and try again.' : e.message || 'Something went wrong. Try again.');
// Runs one form or button at a time and shows any error beside it.
async function run(btn, msg, f) { btn.disabled = true; msg.hidden = true; try { await f(); } catch (e) { say(msg, why(e)); } finally { btn.disabled = false; } }
const ok = r => { if (r.error) throw r.error; return r.data; };

function signedOut() {
  out.hidden = true; const up = view === 'up', lost = view === 'lost';
  main.innerHTML = `<section><h1>${up ? 'Create a shop account' : lost ? 'Reset your password' : 'Sign in'}</h1><p>${pending() ? 'Your test result is ready. It will be saved once you are signed in.' : 'Save test reports, print QR stickers and record what each repair found.'}</p></section>
<form><label>Email<input name="email" type="email" autocomplete="email" required></label>${lost ? '' : `<label>Password${up ? '<small>At least 8 characters</small>' : ''}<input name="password" type="password" autocomplete="${up ? 'new' : 'current'}-password" minlength="${up ? 8 : 1}" required></label>`}<p class="msg" role="status" hidden></p><button class="btn">${up ? 'Create account' : lost ? 'Send reset link' : 'Sign in'}</button></form>
<div>${up || lost ? '<button class="link" data-v="in">I have an account</button>' : '<button class="link" data-v="up">Create a shop account</button><br><button class="link" data-v="lost">Forgot password</button>'}</div>`;
  main.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { view = b.dataset.v; signedOut(); });
  $('form').onsubmit = e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)), msg = $('.msg'), here = location.origin + location.pathname; run($('.btn'), msg, async () => {
    if (lost) { ok(await sb.auth.resetPasswordForEmail(d.email, { redirectTo: here })); say(msg, 'If that email has an account, a reset link is on its way.', false); }
    else if (up) { const r = ok(await sb.auth.signUp({ ...d, options: { emailRedirectTo: here } })); if (r.session) await home(); else say(msg, 'Check your email and open the link to finish. Then come back here and sign in.', false); }
    else { ok(await sb.auth.signInWithPassword(d)); await home(); }
  }); };
}
function newPassword() {
  main.innerHTML = `<h1>Choose a new password</h1><form><label>New password<small>At least 8 characters</small><input name="password" type="password" autocomplete="new-password" minlength="8" required></label><p class="msg" role="status" hidden></p><button class="btn">Save password</button></form>`;
  $('form').onsubmit = e => { e.preventDefault(); run($('.btn'), $('.msg'), async () => { ok(await sb.auth.updateUser({ password: e.target.password.value })); view = 'in'; await home(); }); };
}
function shopForm(p) {
  main.innerHTML = `<section><h1>${p ? 'Shop details' : 'Name your shop'}</h1><p>Buyers see this name on every report you save.</p></section><form><label>Shop name<input name="shop" maxlength="80" required autocomplete="organization" value="${esc(p?.shop)}"></label><label>City<input name="city" maxlength="60" autocomplete="address-level2" value="${esc(p?.city)}"></label><p class="msg" role="status" hidden></p><button class="btn">Save</button></form>`;
  $('form').onsubmit = e => { e.preventDefault(); const f = e.target; run($('.btn'), $('.msg'), async () => { const row = { shop: f.shop.value.trim(), city: f.city.value.trim() || null }, { user } = ok(await sb.auth.getUser()); ok(p ? await sb.from('profiles').update(row).eq('id', user.id) : await sb.from('profiles').insert(row)); await home(); }); };
}
const VERDICT = { right: 'Twinge was right', wrong: 'Twinge blamed the wrong thing', missed: 'Twinge missed a fault' };
async function home() {
  const [p, reports] = await Promise.all([sb.from('profiles').select('shop,city').maybeSingle().then(ok), sb.from('reports').select('id,code,device,passed,faults,notes,created_at,findings(verdict,actual,cost)').order('created_at', { ascending: false }).limit(200).then(ok)]);
  out.hidden = false; if (!p) return shopForm(null);
  const w = pending(), one = r => [r.findings].flat()[0], found = reports.map(one).filter(Boolean), right = found.filter(f => f.verdict === 'right').length;
  main.innerHTML = `<section><h1>${esc(p.shop)}</h1><p class="soft">${esc(p.city || '')}</p></section>
${w ? `<section class="card" id="new"><h2>Save this test</h2><form><label>Laptop or device<small>Brand and model, as a buyer would know it</small><input name="device" maxlength="100" required value="${esc(w.device)}"></label><p class="msg" role="status" hidden></p><div class="row"><button class="btn">Save report</button><button type="button" class="btn two" id="drop">Discard</button></div></form></section>` : ''}
<section><h2>Accuracy so far</h2><p>${found.length ? `Twinge was right on ${right} of ${found.length} repaired or inspected device${found.length === 1 ? '' : 's'}.` : 'No repairs recorded yet. After a technician opens a device, record what was really wrong.'}</p></section>
<section><h2>Reports</h2>${reports.length ? `<ul class="reports">${reports.map((r, i) => { const [h, c] = headline(r), f = one(r); return `<li data-i="${i}"><div class="top"><a href="report.html?r=${esc(r.code)}">${esc(r.device)}</a><span class="soft">${esc(day(r.created_at))}</span></div><p class="${c}">${h}</p>${f ? `<p>${VERDICT[f.verdict]}${f.actual ? `: ${esc(f.actual)}` : ''}${f.cost != null ? `. Repair cost ₹${Number(f.cost).toLocaleString('en-IN')}` : ''}</p>` : ''}<div class="row"><button class="btn two" data-a="find">${f ? 'Change repair result' : 'What was actually wrong?'}</button><button class="btn two" data-a="del">Delete</button></div></li>`; }).join('')}</ul>` : '<p>No reports yet. Run a test, then press Save report.</p><div class="row"><a class="btn" href="./">Test a device</a></div>'}</section>
<section><h2>Account</h2><p class="msg" id="accmsg" role="status" hidden></p><div class="row"><button class="btn two" id="shop">Edit shop details</button><button class="btn two" id="kill">Delete account</button></div></section>`;
  if (w) {
    $('#new form').onsubmit = e => { e.preventDefault(); run($('#new .btn'), $('#new .msg'), async () => { const r = ok(await sb.from('reports').insert({ device: e.target.device.value.trim(), source: w.source, config: w.config, checks: w.checks }).select('code').single()); sessionStorage.removeItem(PENDING); location.href = `report.html?r=${r.code}`; }); };
    $('#drop').onclick = () => { sessionStorage.removeItem(PENDING); home(); };
  }
  $('#shop').onclick = () => shopForm(p);
  // Two presses, not a browser dialog, before anything is deleted.
  const twice = (b, text, f) => { if (b.dataset.sure) return f(); b.dataset.sure = 1; b.textContent = text; };
  $('#kill').onclick = e => twice(e.target, `Delete account and ${reports.length} report${reports.length === 1 ? '' : 's'} for good`, () => run(e.target, $('#accmsg'), async () => { ok(await sb.rpc('delete_account')); await sb.auth.signOut({ scope: 'local' }); signedOut(); }));
  main.querySelectorAll('.reports [data-a]').forEach(b => b.onclick = () => {
    const li = b.closest('li'), r = reports[li.dataset.i]; if (b.dataset.a === 'del') return twice(b, 'Delete for good, QR stops working', () => run(b, $('#accmsg'), async () => { ok(await sb.from('reports').delete().eq('id', r.id)); await home(); }));
    if (li.querySelector('form')) return li.querySelector('form').remove(); const f = one(r) || {};
    li.insertAdjacentHTML('beforeend', `<form><label>Was Twinge right?<select name="verdict" required><option value="">Choose one</option>${Object.entries(VERDICT).map(([k, v]) => `<option value="${k}"${f.verdict === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label><label>What was actually wrong?<small>For example: fan bearing worn, or nothing wrong</small><input name="actual" maxlength="300" value="${esc(f.actual)}"></label><label>Repair cost in rupees<input name="cost" type="number" min="0" max="1000000" step="1" inputmode="numeric" value="${esc(f.cost)}"></label><p class="msg" role="status" hidden></p><button class="btn">Save repair result</button></form>`);
    const form = li.querySelector('form'); form.verdict.focus(); form.onsubmit = e => { e.preventDefault(); run(form.querySelector('.btn'), form.querySelector('.msg'), async () => { ok(await sb.from('findings').upsert({ report_id: r.id, verdict: form.verdict.value, actual: form.actual.value.trim() || null, cost: form.cost.value === '' ? null : Number(form.cost.value) }, { onConflict: 'report_id' })); await home(); }); };
  });
}
const crash = e => { main.innerHTML = `<h1>Your account could not be loaded</h1><p>${esc(why(e))}</p><div class="row"><button class="btn">Try again</button></div>`; $('.btn').onclick = () => location.reload(); };
out.onclick = async () => { await sb.auth.signOut({ scope: 'local' }); view = 'in'; signedOut(); };
(async () => {
  sb = await client(); let recover = /type=recovery/.test(location.hash); sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') { recover = true; setTimeout(newPassword); } });
  const { data } = await sb.auth.getSession(); if (recover && data.session) newPassword(); else if (data.session) await home(); else signedOut();
})().catch(crash);
