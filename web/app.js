// Laptop digital twin, page side.
// live: readings from the agent on this laptop. device: what the browser itself can tell and test. replay: a simulated run.
import { identify, scan } from './scan.js';
import { screenTest, touchTest } from './checks.js';
const $ = i => document.getElementById(i);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const n0 = (v, u = '') => v == null ? 'not reported' : Math.round(v).toLocaleString('en') + u;
const n1 = (v, u = '') => v == null ? 'not reported' : v.toFixed(1) + u;
const PARTS = { gpu: 'GPU', cpu: 'CPU', cooling: 'Cooling', ram: 'Memory', disk: 'Drive', battery: 'Battery' };
let mode = 'device', id = null, timer = 0, busy = null, results = null, speed = [], st = null, hist = [], pick = 'gpu', live = false, scene3d = null, replay = null, scen = 'healthy', frame = 0;

function setHTML(el, html) { if (el._h !== html) { el._h = html; el.innerHTML = html; } }
function ago(s) { s = Math.max(0, s); return s < 90 ? `${Math.round(s)} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${Math.round(s / 3600)} hours`; }

function lines(s) {
  const g = s.gpu || {}, b = s.battery;
  return {
    gpu: g.name || g.temp != null ? `${n0(g.temp, ' °C')} · ${n0(g.util, '%')} load` : 'none found',
    cpu: `${n0(s.cpu.temp, ' °C')} · ${n0(s.cpu.util, '%')} load`,
    cooling: s.fans.length ? s.fans.map(f => n0(f.rpm)).join(' / ') + ' rpm' : 'fan speed not reported',
    ram: `${n1(s.ram.used)} of ${n0(s.ram.total, ' GB')}`,
    disk: `${n0(s.disk.total - s.disk.used, ' GB')} free`,
    battery: b ? `${n0(b.pct, '%')}${b.plugged ? ', plugged in' : ''}` : 'none found',
  };
}
function twinText(k) {
  const o = st.twin[k] || {}, N = PARTS[k];
  if (o.state === 'learning') return o.needs_load ? `Needs a wider range of load to finish learning. Run a game or a heavy task for 10 minutes.` : `Learning how hot this ${N} normally runs: ${Math.round(o.progress * 100)}%. Use the laptop as usual.`;
  if (o.state === 'no sensor') return `No ${N} temperature sensor found.${k === 'cpu' ? ' On Windows, run LibreHardwareMonitor with its web server on.' : ''}`;
  if (o.state?.startsWith('sensor')) return `This temperature sensor does not follow load, so it is not used to judge faults.`;
  if (o.state === 'settling') return 'Waiting 4 minutes for heat to settle before judging.';
  if (o.state === 'new load level') return st.faults.length ? 'This load level is new to the twin. It is judged from the nearest known level while a fault is open.' : 'This load level is new to the twin. It is learning it now.';
  return '';
}
function detail(s) {
  const c = (v, l) => `<div>${esc(v)}<small>${esc(l)}</small></div>`, w = v => v ? `<div class="wide">${esc(v)}</div>` : '';
  const g = s.gpu || {}, o = st.twin[pick] || {}, b = s.battery || {};
  const heat = o.expected != null ? c(`${o.smooth >= 0 ? '+' : '−'}${Math.abs(o.smooth).toFixed(1)} °C`, 'against expected') + (o.extra != null ? c(`${o.extra >= 0 ? '+' : '−'}${Math.abs(o.extra * 100).toFixed(0)}%`, 'thermal resistance') : '') : '';
  if (pick === 'gpu') return heat + c(n1(g.power, ' W'), g.power_limit ? `power, limit ${n0(g.power_limit, ' W')}` : 'power') + c(n0(g.clock, ' MHz'), 'core clock') +
    c(g.mem_total ? `${n1(g.mem_used / 1024)} of ${n0(g.mem_total / 1024, ' GB')}` : 'not reported', 'GPU memory') + c(n0(g.slow, ' °C'), 'temperature limit') + w(twinText('gpu'));
  if (pick === 'cpu') return heat + c(s.cpu.power != null ? n1(s.cpu.power, ' W') : n0(s.cpu.util, '%'), s.cpu.power != null ? 'power' : 'load') + c(n0(s.cpu.clock, ' MHz'), 'clock') + w(twinText('cpu'));
  if (pick === 'cooling') return s.fans.map(f => c(n0(f.rpm, ' rpm'), f.name)).join('') + ['gpu', 'cpu'].filter(k => st.twin[k].at_top != null).map(k => c(n0(st.twin[k].at_top, ' °C'), `${PARTS[k]} forecast at its heaviest load`)).join('') + (s.fans.length ? '' : w('Many laptops hide fan speed. Airflow faults are still found from temperature.'));
  if (pick === 'ram') return s.top.slice().sort((a, b) => b.mem - a.mem).slice(0, 6).map(p => c(n1(p.mem / 1000, ' GB'), p.name)).join('');
  if (pick === 'disk') return c(s.disk.health || 'not reported', 'drive health') + c(`${n0(s.disk.used)} of ${n0(s.disk.total, ' GB')}`, 'used') + c(n1(s.disk.read, ' MB/s'), 'reading') + c(n1(s.disk.write, ' MB/s'), 'writing');
  return c(b.design ? n0(b.full / b.design * 100, '%') : 'not reported', 'of original capacity') + c(n0(b.cycles), 'charge cycles');
}
function show() {
  const s = st.s, F = st.faults, top = F[0];
  const learning = ['gpu', 'cpu'].some(k => st.twin[k].state === 'learning');
  const cfg = st.info?.config;
  $('host').textContent = cfg?.device || st.info?.host || 'Device digital twin'; $('spec').textContent = specLine(cfg);
  $('mode').textContent = st.mode === 'live' ? 'Live readings from this laptop' : st.mode === 'demo' ? 'Simulated laptop, live detector, 10× speed' : 'Simulated readings, recorded from the real detector';
  $('ramp').hidden = false; $('parts').hidden = false;
  if (!busy && !results) $('title').textContent = top ? top.title : learning ? 'Learning what is normal' : 'Running as it should';
  if (!busy && !results) { meter(learning && !top ? 0 : st.health); setHTML($('health'), learning && !top ? '–<small>health, still learning</small>' : `${st.health}<small>health of 100</small>`); }
  if (!busy && !results) $('sum').textContent = top ? '' : learning ? twinText(st.twin.gpu.state === 'learning' ? 'gpu' : 'cpu') : 'Temperatures match what this load normally gives.';
  if (!busy && !results && !top && !learning && !['gpu', 'cpu'].some(k => st.twin[k].judged)) $('sum').textContent = twinText('gpu') || twinText('cpu');
  $('faults').hidden = !!(busy || results);
  setHTML($('faults'), F.map((f, i) => `<li>${i ? `<h3 class="${f.level}">${esc(f.title)}</h3>` : ''}<small class="${f.level}">${f.level === 'critical' ? 'Critical' : f.level === 'warning' ? 'Warning' : 'Note'}, for ${ago(st.t - f.since)}</small><p>${esc(f.why)}</p><p><strong>${esc(f.fix)}</strong></p></li>`).join(''));
  const L = lines(s);
  for (const k in PARTS) {
    let b = $('p-' + k);
    if (!b) { b = document.createElement('button'); b.id = 'p-' + k; b.innerHTML = '<b></b><i></i><span></span>'; b.onclick = () => choose(k); $('parts').append(b); }
    b.children[0].textContent = PARTS[k]; b.children[1].textContent = L[k];
    const bad = F.find(f => f.asset === k), tw = st.twin[k]?.state;
    const idle = tw === 'no sensor' ? 'No sensor' : tw === 'learning' ? 'Learning' : k === 'battery' && !s.battery ? '' : k === 'disk' && !s.disk.health ? 'Space only' : k === 'cooling' && learning ? 'Learning' : '';
    const known = !(idle || (k === 'battery' && !s.battery));
    b.children[2].textContent = bad ? (bad.level === 'note' ? 'Note' : 'Fault') : known ? 'OK' : idle;
    b.children[2].style.color = bad ? `var(--${bad.level === 'critical' ? 'hot' : 'warn'})` : known ? 'var(--ok)' : 'var(--soft)';
    b.setAttribute('aria-pressed', k === pick);
  }
  setHTML($('detail'), detail(s)); showConfig(cfg);
  chart(); scene3d?.update({ ...st, busy: !!busy, kind: st.mode === 'live' ? cfg?.kind : 'laptop' });
}
function choose(k) { pick = k; if (st) show(); }

function meter(v, cls) { const i = $('meter').firstChild; i.style.width = v + '%'; i.style.background = cls || (v >= 90 ? 'var(--ok)' : v >= 60 ? 'var(--warn)' : 'var(--hot)'); }
function specLine(cfg) {
  if (!cfg) return 'Reading this device';
  const get = (g, ...ks) => { const G = cfg.groups.find(x => x[0] === g)?.[1] || []; for (const k of ks) { const v = G.find(r => r[0] === k); if (v) return v[1]; } };
  const gpu = get('Graphics', 'Monitored GPU', 'GPU this browser uses'), vm = get('Graphics', 'Memory'), ram = get('Memory', 'Installed'), th = get('Processor', 'Threads');
  return [gpu && gpu + (vm ? `, ${vm}` : ''), get('Processor', 'CPU') || (th && `${th} threads`), ram && `${ram} memory`, get('System', 'System') || get('Computer', 'System')].filter(Boolean).join(' · ');
}
function showConfig(cfg, note = '') {
  $('config').hidden = !cfg || !!busy;
  if (cfg) setHTML($('config'), `<h2>Configuration</h2>${cfg.groups.map(([g, rows]) => `<h3>${esc(g)}</h3><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`).join('')}${note}`);
}

// ---- this device, seen by the browser alone
function deviceState() {
  const b = id.battery;
  return { t: Date.now() / 1000, mode: 'device', kind: id.kind, busy: !!busy, info: { device: id.device }, twin: { gpu: {}, cpu: {} }, faults: [],
    s: { gpu: { name: id.gpu.name, temp: null, util: busy?.gpu || 0 }, cpu: { temp: null, util: busy?.cpu || 0 }, fans: [], ram: null, top: [], battery: b ? { pct: b.level * 100 } : null } };
}
function showDevice() {
  const plugged = id.kind === 'desktop' || id.kind === 'tv', cfg = { device: id.device, groups: id.config.filter(g => !(plugged && g[0] === 'Battery')) };
  $('host').textContent = id.device; $('spec').textContent = specLine(cfg);
  $('mode').textContent = 'Generic model, details from this device'; $('more').hidden = !!busy; $('mTouch').hidden = !id.touch;
  $('ramp').hidden = $('parts').hidden = true; $('faults').hidden = true;
  if (!busy && !results) {
    $('title').textContent = id.gpu.name || 'GPU name hidden by this browser'; setHTML($('health'), ''); meter(0);
    $('sum').textContent = `Press Find faults to load the GPU and processor for about ${pocket() ? 25 : 40} seconds and check their answers and speed. Keep this tab in view.`;
  }
  const other = id.gpu.kind === 'integrated' && /Windows|Linux/.test(id.device) ? '<p>This is the GPU the browser was given. If your laptop also has an NVIDIA or AMD GPU, open Windows Settings, System, Display, Graphics, set this browser to High performance and restart it.</p>' : '';
  const names = { laptop: 'Laptop', desktop: 'Desktop PC', tablet: 'Tablet', phone: 'Phone', tv: 'TV' };
  showConfig(cfg, `<label for="kind">Wrong shape? Show this device as</label><select id="kind">${Object.entries(names).map(([k, v]) => `<option value="${k}"${k === id.kind ? ' selected' : ''}>${v}</option>`).join('')}</select>` + other + (pocket() ? '<p>Browsers do not share temperature, battery wear or storage health. Look for battery health in the device settings.</p>' : '<p>A web page cannot read the exact model, GPU memory, temperatures or fans. The Laptop Twin agent, run on the computer itself, shows all of these.</p>'));
  setHTML($('detail'), [[id.gpu.kind === 'dedicated' ? 'Dedicated' : id.gpu.kind === 'integrated' ? 'Integrated' : id.gpu.kind === 'software' ? 'Not in use' : 'Unknown', 'graphics type'], [navigator.hardwareConcurrency || '–', 'processor threads'], [navigator.deviceMemory ? navigator.deviceMemory + ' GB+' : 'Hidden', 'memory'], plugged ? [`${screen.width} × ${screen.height}`, 'screen'] : [id.battery ? Math.round(id.battery.level * 100) + '%' : 'Hidden', 'battery']].map(([v, l]) => `<div>${esc(v)}<small>${esc(l)}</small></div>`).join(''));
  chart(); scene3d?.update(deviceState());
}
const pocket = () => ['phone', 'tablet', 'tv'].includes(id?.kind);
function speedChart() {
  const svg = $('chart'), W = svg.clientWidth, H = svg.clientHeight;
  const idle = speed.length < 2; $('trace').classList.toggle('idle', idle);
  setHTML($('tracehead'), idle ? 'What Find faults checks' : 'Speed under load <span>as a share of the speed at the start</span>');
  if (idle) { setHTML(svg, [`GPU, ${pocket() ? 14 : 24} seconds: right pixels, steady speed, no crash`, `Processor, ${pocket() ? 10 : 14} seconds: right answers, steady speed`, pocket() ? 'By hand: screen colours and touch' : 'With the agent: heat, fans, drive, battery, error logs'].map((t, i) => `<text x="0" y="${26 + i * 30}" style="font-size:16px">${t}</text>`).join('')); return; }
  const y = v => 8 + (120 - Math.min(120, v)) / 80 * (H - 30), x = p => 44 + p * (W - 150);
  const d = k => speed.filter(p => p[0] === k).map((p, i) => `${i ? 'L' : 'M'}${x(p[1]).toFixed(1)} ${y(Math.max(40, p[2])).toFixed(1)}`).join('');
  const end = (k, n, c) => { const p = speed.filter(q => q[0] === k).pop(); return p ? `<path d="${d(k)}" fill="none" stroke="${c}" stroke-width="2.5"/><text x="${x(p[1]) + 6}" y="${y(Math.max(40, p[2])) - 8}" style="fill:${c};font-weight:600">${n} ${Math.round(p[2])}%</text>` : ''; };
  setHTML(svg, [40, 60, 80, 100, 120].map(v => `<text x="0" y="${y(v) + 5}">${v}%</text><path d="M44 ${y(v)}H${W}" stroke="var(--rule)"/>`).join('') + end('gpu', 'GPU', 'var(--hot)') + end('cpu', 'Processor', 'var(--ok)'));
}
const WORD = { ok: 'Pass', note: 'Look at this', bad: 'Fault', unknown: 'Not checked' };
function refresh() { if (mode === 'device') showDevice(); else if (st) show(); }
async function find() {
  if (busy) { busy.cancel = true; return; }
  if (mode === 'replay') setMode('device');
  busy = { gpu: 0, cpu: 0 }; const hand = (results || []).filter(r => r.group === 'Screen'); results = null; $('more').hidden = true; speed = []; $('scan').hidden = true; $('find').textContent = 'Stop test'; $('tDevice').disabled = $('tReplay').disabled = true; setHTML($('health'), '0%');
  refresh();
  try {
    results = await scan({ id, live, state: () => live ? st : null, cancelled: () => busy.cancel, progress: (p, text, v) => {
      const g = /GPU/.test(text), c = /thread/.test(text); busy.gpu = g ? 95 : 0; busy.cpu = c ? 100 : 0; if (v) speed.push([g ? 'gpu' : 'cpu', p, v]);
      $('title').textContent = text; $('sum').textContent = pocket() ? 'Keep this page open. The device may get warm.' : 'Keep this tab in view. The fans may get louder.'; setHTML($('health'), `${Math.round(p * 100)}%`); meter(p * 100, 'var(--mark)'); if (mode === 'device') showDevice();
    } });
  } catch (e) { console.error(e); results = [{ group: 'Test', name: 'Fault scan', status: 'unknown', text: 'The test itself failed: ' + e.message, fix: 'Reload the page and try again.' }]; }
  if (results && hand.length) results.push(...hand);
  busy = null; $('more').hidden = false; $('find').textContent = 'Find faults'; $('tDevice').disabled = $('tReplay').disabled = false;
  if (results) showResults(); refresh();
}
function showResults() {
  const n = k => results.filter(r => r.status === k).length, bad = n('bad'), note = n('note'), done = results.length - n('unknown'), many = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
  $('title').textContent = bad ? `${many(bad, 'fault')} found` : note ? `No faults, ${many(note, 'thing')} to look at` : 'No faults found';
  $('sum').textContent = `${n('ok')} of ${done} checks passed.${n('unknown') ? ` ${n('unknown')} could not be checked.` : ''}`;
  setHTML($('health'), `${n('ok')}/${done}<small>checks passed</small>`); meter(done ? n('ok') / done * 100 : 0, bad ? 'var(--hot)' : note ? 'var(--warn)' : 'var(--ok)');
  const li = r => `<li><b>${esc(r.name)}</b><span class="${r.status === 'note' ? 'noted' : r.status}">${WORD[r.status]}</span><p>${esc(r.text)}</p>${r.fix ? `<p class="fix">${esc(r.fix)}</p>` : ''}</li>`;
  const groups = [['Needs attention', results.filter(r => r.status === 'bad').concat(results.filter(r => r.status === 'note'))], ['Passed', results.filter(r => r.status === 'ok')], ['Not checked', results.filter(r => r.status === 'unknown')]];
  setHTML($('scanlist'), groups.filter(g => g[1].length).map(([h, rs]) => `<h3>${h}</h3><ul>${rs.map(li).join('')}</ul>`).join('')); $('scan').hidden = false; document.querySelector('aside').scrollTop = 0;
}
$('find').onclick = $('again').onclick = find;
const byHand = f => async () => { const r = await f(); if (!r) return; results = (results || []).filter(x => x.name !== r.name).concat(r); showResults(); refresh(); };
$('mScreen').onclick = byHand(screenTest); $('mTouch').onclick = byHand(touchTest);
$('config').onchange = e => { if (e.target.id !== 'kind') return; id.kind = e.target.value; try { localStorage.kind = id.kind; } catch { } showDevice(); };
$('close').onclick = () => { results = null; $('scan').hidden = true; refresh(); };
$('copy').onclick = async e => {
  const text = [`${$('host').textContent}: ${$('spec').textContent}`, new Date().toLocaleString(), $('title').textContent, '', ...results.map(r => `[${WORD[r.status]}] ${r.name}: ${r.text} ${r.fix}`.trim())].join('\n');
  try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy was blocked'; } setTimeout(() => e.target.textContent = 'Copy report', 2000);
};
function setMode(m) {
  mode = m; $('tDevice').setAttribute('aria-pressed', m === 'device'); $('tReplay').setAttribute('aria-pressed', m === 'replay'); clearInterval(timer); results = null; $('scan').hidden = true; $('tests').hidden = m !== 'replay'; $('more').hidden = m === 'replay';
  if (m === 'replay') { frame = START; hist = replay.runs[scen].slice(0, frame).map(point); tick(); timer = setInterval(tick, 667); } else showDevice();
}
$('tDevice').onclick = () => setMode('device');
$('tReplay').onclick = async () => { if (!replay) { $('tReplay').disabled = true; try { replay = await (await fetch('replay.json')).json(); } finally { $('tReplay').disabled = false; } testButtons(replay.names, 'Pick a fault. It starts two simulated minutes in; playback is 15× speed.'); } setMode('replay'); };

function chart() {
  if (mode === 'device' || busy || results) return speedChart();
  const cpu = pick === 'cpu', m = cpu ? 3 : 1, svg = $('chart'), W = svg.clientWidth, H = svg.clientHeight;
  $('trace').classList.remove('idle'); const o = st.twin[cpu ? 'cpu' : 'gpu'];
  setHTML($('tracehead'), `${cpu ? 'CPU' : 'GPU'} temperature <span>against what the twin expects for this load</span>`);
  const t1 = st.t, span = Math.max(300, Math.min(live ? 1200 : 1500, t1 - (hist[0]?.[0] ?? t1))), D = hist.filter(p => p[0] > t1 - span);
  if (W < 50 || D.length < 2) return;
  const vals = D.flatMap(p => [p[m], p[m + 1]]).filter(v => v != null);
  if (!vals.length) { setHTML(svg, `<text x="0" y="30">No temperature reading for this chip.</text>`); return; }
  const lo = Math.floor(Math.min(...vals) / 10) * 10, hi = Math.max(lo + 20, Math.ceil(Math.max(...vals) / 10) * 10), R = W - 112;
  const x = t => 30 + (t - t1 + span) / span * (R - 30), y = v => 8 + (hi - v) / (hi - lo) * (H - 30);
  const path = i => { let d = '', up = true; for (const p of D) { if (p[i] == null) { up = true; continue; } d += `${up ? 'M' : 'L'}${x(p[0]).toFixed(1)} ${y(p[i]).toFixed(1)}`; up = false; } return d; };
  const band = Math.max(7, 4 * (o.sigma || 2)), E = D.filter(p => p[m + 1] != null);
  const area = E.length > 1 ? 'M' + E.map(p => `${x(p[0]).toFixed(1)} ${y(Math.min(hi, p[m + 1] + band)).toFixed(1)}`).join('L') + 'L' + E.slice().reverse().map(p => `${x(p[0]).toFixed(1)} ${y(Math.max(lo, p[m + 1] - band)).toFixed(1)}`).join('L') + 'Z' : '';
  let ticks = ''; for (let v = lo; v <= hi; v += (hi - lo) > 40 ? 20 : 10) ticks += `<text x="0" y="${y(v) + 5}">${v}°</text><path d="M30 ${y(v)}H${R}" stroke="var(--rule)"/>`;
  const last = D[D.length - 1]; let ya = y(last[m] ?? lo), yb = y(last[m + 1] ?? lo);
  if (last[m + 1] != null && Math.abs(ya - yb) < 17) { const c = (ya + yb) / 2, s = ya <= yb ? -1 : 1; ya = c + 8.5 * s; yb = c - 8.5 * s; }
  setHTML(svg, `${ticks}<path d="${area}" fill="var(--mat)" opacity=".2"/><path d="${path(m + 1)}" fill="none" stroke="var(--ok)" stroke-width="2" stroke-dasharray="5 4"/><path d="${path(m)}" fill="none" stroke="var(--hot)" stroke-width="2.5"/>
<text x="${R + 6}" y="${ya + 5}" style="fill:var(--hot);font-weight:600">${last[m] ?? '–'}° measured</text>${last[m + 1] != null ? `<text x="${R + 6}" y="${yb + 5}">${Math.round(last[m + 1])}° expected</text>` : ''}
<text x="30" y="${H - 2}">${Math.round(span / 60)} min ago</text><text x="${R}" y="${H - 2}" text-anchor="end">now</text>`);
}
const chartRO = new ResizeObserver(() => (st || id) && chart()); chartRO.observe($('chart'));

const point = f => [f.t, f.s.gpu?.temp, f.twin.gpu.expected, f.s.cpu.temp, f.twin.cpu.expected];
function testButtons(names, note) {
  $('testnote').textContent = note;
  setHTML($('testlist'), Object.entries(names).map(([k, v]) => `<button data-f="${esc(k)}" aria-pressed="${k === scen}">${esc(v)}</button>`).join(''));
}
$('testlist').onclick = async e => {
  const k = e.target.dataset.f; if (!k) return; scen = k;
  for (const b of $('testlist').children) b.setAttribute('aria-pressed', b.dataset.f === k);
  if (live) await fetch('api/inject', { method: 'POST', body: JSON.stringify({ fault: k }) });
  else { frame = START; hist = replay.runs[k].slice(0, frame).map(point); tick(); }
};
$('relearn').onclick = async e => {
  if (e.target.dataset.sure) { await fetch('api/relearn', { method: 'POST', body: '{}' }); e.target.textContent = 'Learning again'; delete e.target.dataset.sure; }
  else { e.target.dataset.sure = 1; e.target.textContent = 'Forget the learned baseline? Press again'; }
};
const START = 24;
function tick() {
  const run = replay.runs[scen]; if (frame >= run.length) { frame = START; hist = run.slice(0, frame).map(point); }
  st = { ...run[frame++], info: replay.info, mode: 'replay' }; hist.push(point(st)); show();
}
async function poll() {
  try {
    const s = await (await fetch('api/state')).json();
    if (s) { if (!st || s.t !== st.t) hist.push(point(s)); if (hist.length > 4000) hist.splice(0, 1000); st = s; show(); }
  } catch { $('mode').textContent = 'The agent has stopped, so these readings are old. Start it again to continue.'; }
  setTimeout(poll, 1000);
}
async function boot() {
  let first = null;
  try { const r = await fetch('api/state'); if (r.ok) { first = await r.json(); live = true; } } catch { }
  if (live) {
    mode = 'live';
    try { hist = await (await fetch('api/history')).json(); } catch { }
    if (first === null) await new Promise(r => setTimeout(r, 1500));
    await poll();
    if (st?.mode === 'demo') { scen = st.fault; $('tests').hidden = false; testButtons(st.faults_available, 'Switch on a fault in the simulated laptop and watch the detector work it out.'); }
    else { $('live').hidden = false; identify().then(x => { id = x; $('find').hidden = $('more').hidden = false; $('mTouch').hidden = !id.touch; }); }
  } else { id = await identify(); try { const k = localStorage.kind; if (k && !(k === 'phone' || k === 'tablet') === !pocket()) id.kind = k; } catch { } $('tabs').hidden = $('find').hidden = false; showDevice(); }
  import('./scene.js').then(m => { scene3d = m.start($('scene'), k => mode === 'device' ? 0 : choose(k)); refresh(); }).catch(e => { console.error(e); $('mode').textContent += ' · 3D needs WebGL, which is off in this browser'; });
}
boot().catch(e => { console.error(e); $('title').textContent = 'No data'; $('sum').textContent = 'Start the agent with twin.py and reload.'; });
