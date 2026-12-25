import { WORD, client, day, esc, headline, link } from './cloud.js';
import qrcode from './qr.js';
const main = document.getElementById('main'), code = new URLSearchParams(location.search).get('r') || '';
const fail = (h, p) => main.innerHTML = `<h1>${h}</h1><p>${p}</p><div class="row"><a class="btn" href="./">Test a device</a></div>`;
const list = v => Array.isArray(v) ? v : [];
async function load() {
  if (!/^[0-9a-f]{12}$/.test(code)) return fail('No such report', 'Check the code on the sticker and try again.');
  const { data: r, error } = await (await client()).rpc('get_report', { p_code: code });
  if (error) return fail('The report could not be loaded', 'Check your connection and reload the page.');
  if (!r) return fail('No such report', 'The code is wrong, or the shop deleted this report.');
  const [head, cls] = headline(r), order = ['bad', 'note', 'ok', 'unknown'], by = r.shop ? `${r.shop}${r.city ? ', ' + r.city : ''}` : 'a Twinge user', q = qrcode(0, 'M'); q.addData(link(r.code)); q.make();
  const skipped = list(r.checks).filter(x => x.status === 'unknown').length, miss = skipped ? `${skipped} could not be checked.` : '';
  document.title = `${r.device}: ${head}`;
  main.innerHTML = `<section><p class="soft">Tested ${esc(day(r.created_at))}. Saved by ${esc(by)}.</p><h1>${esc(r.device)}</h1><h2 class="${cls}">${head}</h2><p>${r.passed} of ${r.passed + r.faults + r.notes} checks passed. ${miss}${r.source === 'browser' ? '' : ' Run with the Twinge program on the computer itself.'}</p></section>
<p class="msg">This shows what the test found on that day. Twinge has not inspected this device, and the report is not a warranty. Before you buy, compare the configuration below with the device, then <a href="./">run the test yourself</a>.</p>
<section><h2>Checks</h2><ul class="checks">${list(r.checks).slice().sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status)).map(x => `<li><b>${esc(x.name)}</b><span class="${esc(x.status)}">${esc(WORD[x.status])}</span><p>${esc(x.text)}</p>${x.fix && x.status !== 'unknown' ? `<p class="fix">${esc(x.fix)}</p>` : ''}</li>`).join('')}</ul></section>
<section><h2>Configuration</h2>${list(r.config).map(g => `<h3>${esc(g?.[0])}</h3><dl>${list(g?.[1]).map(x => `<dt>${esc(x?.[0])}</dt><dd>${esc(x?.[1])}</dd>`).join('')}</dl>`).join('')}</section>
<section id="stick"><h2>Sticker</h2><div id="sticker">${q.createSvgTag({ scalable: true, margin: 2 })}<div><b>${esc(r.device)}</b><p>${head}<br>${miss ? miss + '<br>' : ''}Tested ${esc(day(r.created_at))}<br>Scan for the full Twinge report<br>${esc(r.code)}</p></div></div><div class="row"><button class="btn" id="print">Print sticker</button><button class="btn two" id="copy">Copy link</button></div></section>`;
  document.getElementById('print').onclick = () => print();
  document.getElementById('copy').onclick = async e => { try { await navigator.clipboard.writeText(link(r.code)); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy was blocked'; } };
}
load().catch(() => fail('The report could not be loaded', 'Check your connection and reload the page.'));
