// Laptop digital twin, page side.
// live: readings from the agent on this laptop. device: what the browser itself can tell and test. replay: a simulated run.
import { identify, scan } from './scan.js';
import { screenTest, touchTest, fanTest } from './checks.js';
import { COMMAND, read } from './hardware.js';
import { CLOUD, PENDING } from './cloud.js';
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
  $('host').textContent = cfg?.device || st.info?.host || 'Twinge'; specLine(cfg);
  $('mode').textContent = st.mode === 'live' ? 'Live readings from this computer. Generic 3D model.' : st.mode === 'demo' ? 'Simulated laptop, live detector, 10× speed' : 'Simulated readings from the real detector';
  $('ramp').hidden = false; $('parts').hidden = false;
  if (!busy && !results) $('title').textContent = top ? top.title : learning ? 'Learning what is normal' : 'Running as it should';
  if (!busy) $('steps').hidden = true; $('strip').hidden = false; $('strip').className = ''; $('facts').hidden = true;
  if (!busy && !results) { if (learning && !top) { const l = Object.values(st.twin).filter(o => o.state === 'learning'), q = 100 * Math.min(...l.map(o => o.progress)); gauge(q, Math.round(q) + '%', 'learned', 'var(--mark)'); } else gauge(st.health, st.health, 'health'); }
  if (!busy && !results) $('sum').textContent = top ? '' : learning ? twinText(st.twin.gpu.state === 'learning' ? 'gpu' : 'cpu') : 'Temperatures match what this load normally gives.';
  if (!busy && !results && !top && !learning && !['gpu', 'cpu'].some(k => st.twin[k].judged)) $('sum').textContent = twinText('gpu') || twinText('cpu');
  $('faults').hidden = !!(busy || results);
  setHTML($('faults'), F.map((f, i) => `<li class="${f.level}">${i ? `<h3 class="${f.level}">${esc(f.title)}</h3>` : ''}<small class="${f.level}">${f.level === 'critical' ? 'Critical' : f.level === 'warning' ? 'Warning' : 'Note'}, for ${ago(st.t - f.since)}</small><p>${esc(f.why)}</p><div class="do">${ICON.fix}<span>${esc(f.fix)}</span></div></li>`).join(''));
  const L = lines(s);
  for (const k in PARTS) {
    let b = $('p-' + k);
    if (!b) { b = document.createElement('button'); b.id = 'p-' + k; b.innerHTML = ICON[k] + '<b></b><em></em><span></span>'; b.onclick = () => choose(k); $('parts').append(b); }
    b.children[1].textContent = PARTS[k]; b.children[2].textContent = L[k];
    const bad = F.find(f => f.asset === k), tw = st.twin[k]?.state;
    const idle = tw === 'no sensor' ? 'No sensor' : tw === 'learning' ? 'Learning' : k === 'battery' && !s.battery ? '' : k === 'disk' && !s.disk.health ? 'Space only' : k === 'cooling' && learning ? 'Learning' : '';
    const known = !(idle || (k === 'battery' && !s.battery));
    b.children[3].textContent = bad ? (bad.level === 'note' ? 'Note' : 'Fault') : known ? 'OK' : idle;
    b.children[3].style.color = bad ? `var(--${bad.level === 'critical' ? 'hot' : 'warn'})` : known ? 'var(--ok)' : 'var(--soft)';
    b.setAttribute('aria-pressed', k === pick);
  }
  setHTML($('detail'), detail(s)); showConfig(cfg);
  chart(); scene3d?.update({ ...st, busy: !!busy, kind: st.mode === 'live' ? cfg?.kind : 'laptop' });
}
function choose(k) { pick = k; if (st) show(); }

// ring gauge: how full, the figure inside, a caption, a colour
function gauge(p, big, small = '', color) {
  const h = $('health'), c = 2 * Math.PI * 50; h.hidden = false; h.className = String(big).length > 3 ? 'long' : '';
  if (!h.firstChild) h.innerHTML = '<svg viewBox="0 0 112 112" aria-hidden="true"><circle cx="56" cy="56" r="50"/><circle cx="56" cy="56" r="50"/></svg><span></span><small></small>';
  h.style.setProperty('--c', color || (p >= 90 ? 'var(--ok)' : p >= 60 ? 'var(--warn)' : 'var(--hot)')); const arc = h.firstChild.lastChild; arc.style.strokeDasharray = `${c * p / 100} ${c}`; arc.style.opacity = p > 0 ? 1 : 0;
  h.children[1].textContent = big; h.children[2].textContent = small;
}
const SVG = d => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`, ICON = {
  gpu: SVG('<rect x="2.5" y="6" width="19" height="11" rx="2"/><circle cx="8.5" cy="11.5" r="2.6"/><circle cx="15.5" cy="11.5" r="2.6"/><path d="M6 17v2.5M10 17v2.5"/>'), cpu: SVG('<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 10h4v4h-4zM9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>'),
  cooling: SVG('<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="1.8"/><path d="M12 10.200c-1.500-3 .5-5.200 2.800-5M13.600 13c3.300-.2 4.300 2.600 3 4.500M10.400 13c-1.800 2.800-4.700 2.300-5.700.2"/>'), ram: SVG('<path d="M2.500 7.500h19v8h-19zM6 10.500v2.500M10 10.500v2.500M14 10.500v2.500M18 10.500v2.500M5 15.500V18M9 15.500V18M15 15.500V18M19 15.500V18"/>'),
  disk: SVG('<rect x="4" y="3" width="16" height="18" rx="2.500"/><circle cx="12" cy="10.500" r="4.200"/><path d="M12 10.500l2.800 4.500M7.500 18h3"/>'), battery: SVG('<rect x="2.500" y="7.500" width="16.500" height="9" rx="2"/><path d="M21.500 10.500v3M6 10.500v3M9.500 10.500v3"/>'),
  ok: SVG('<path d="M5 12.500l4.500 4.500L19 7.500"/>'), bad: SVG('<path d="M12 3.500l9 16.500H3zM12 10v4.500M12 17.300v.1"/>'), note: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 7.500v5.500M12 16.300v.1"/>'), unknown: SVG('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>'), fix: SVG('<path d="M14.500 6.500a4.200 4.200 0 0 1 5-1l-2.800 2.800.5 1.900 1.900.5 2-2.800a4.200 4.200 0 0 1-5.600 5L8 20.500a2.100 2.100 0 0 1-3-3l7.600-7.500a4.200 4.200 0 0 1 1.900-3.500z"/>') };
function pane(p) { $('pHealth').setAttribute('aria-pressed', p === 'h'); $('pConfig').setAttribute('aria-pressed', p === 'c'); $('paneH').hidden = p !== 'h'; $('config').hidden = p !== 'c'; $('paneH').style.display = p === 'h' ? 'grid' : 'none'; }
$('pHealth').onclick = () => pane('h'); $('pConfig').onclick = () => pane('c');
function specLine(cfg) {
  if (!cfg) { $('spec').textContent = ''; return; }
  const get = (g, ...ks) => { const G = cfg.groups.find(x => x[0] === g)?.[1] || []; for (const k of ks) { const v = G.find(r => r[0] === k); if (v) return v[1]; } };
  const gpu = get('Graphics', 'Monitored GPU', 'GPU this browser uses'), vm = get('Graphics', 'Memory'), ram = get('Memory', 'Installed'), th = get('Processor', 'Threads');
  setHTML($('spec'), [gpu && gpu + (vm ? `, ${vm}` : ''), get('Processor', 'CPU') || (th && `${th} threads`), ram && `${ram} memory`, get('System', 'System') || get('Computer', 'System')].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join(''));
}
let shown = null;
function showConfig(cfg, note = '') {
  if (cfg) shown = cfg;
  $('ptabs').hidden = !cfg || !!busy; if (busy) pane('h');
  if (cfg) setHTML($('config'), `${cfg.groups.map(([g, rows]) => `<div class="g"><h3>${esc(g)}</h3><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`).join('')}${note}`);
}

// ---- this device, seen by the browser alone
function deviceState() {
  const b = id.battery;
  return { t: Date.now() / 1000, mode: 'device', kind: id.kind, busy: !!busy, info: { device: id.device }, twin: { gpu: {}, cpu: {} }, faults: [],
    s: { gpu: { name: id.gpu.name, temp: null, util: busy?.gpu || 0 }, cpu: { temp: null, util: busy?.cpu || 0 }, fans: [], ram: null, top: [], battery: b ? { pct: b.level * 100 } : null } };
}
function showDevice() {
  const plugged = id.kind === 'desktop' || id.kind === 'tv', cfg = { device: id.device, groups: id.config.filter(g => !(plugged && g[0] === 'Battery')) };
  $('host').textContent = id.device; specLine(cfg);
  $('mode').textContent = 'Generic 3D model. Details come from this device.'; $('more').hidden = !!busy; $('mTouch').hidden = !id.touch; $('mFan').hidden = !['laptop', 'desktop'].includes(id.kind);
  $('ramp').hidden = $('parts').hidden = true; $('faults').hidden = true;
  if (!busy && !results) {
    $('title').textContent = 'Ready to check'; steps(null); $('steps').hidden = false; $('health').hidden = true;
    $('sum').textContent = `Find faults takes about ${pocket() ? 25 : 45} seconds. Keep this tab in view.`;
  }
  const other = id.gpu.kind === 'integrated' && /Windows|Linux/.test(id.device) ? '<p>This is the GPU the browser was given. If your laptop also has an NVIDIA or AMD GPU, open Windows Settings, System, Display, Graphics, set this browser to High performance and restart it.</p>' : '';
  const names = { laptop: 'Laptop', desktop: 'Desktop PC', tablet: 'Tablet', phone: 'Phone', tv: 'TV' };
  showConfig(cfg, `<div><label for="kind">Wrong shape? Show this device as</label><select id="kind">${Object.entries(names).map(([k, v]) => `<option value="${k}"${k === id.kind ? ' selected' : ''}>${v}</option>`).join('')}</select></div>` + other + (pocket() ? '<p>Browsers do not share temperature, battery wear or storage health. Look for battery health in the device settings.</p>' : '<p>A browser cannot read the exact model, GPU memory or live temperatures. The Twinge program, run on the computer itself, shows all of these.</p>'));
  setHTML($('facts'), [[{ dedicated: 'Dedicated', integrated: 'Integrated', software: 'Not in use' }[id.gpu.kind] || 'Unknown', 'graphics type'], [navigator.hardwareConcurrency || '–', 'processor threads'], [navigator.deviceMemory ? navigator.deviceMemory + ' GB or more' : 'Hidden', 'memory'], plugged ? [`${screen.width} × ${screen.height}`, 'screen'] : [id.battery ? Math.round(id.battery.level * 100) + '%' : 'Hidden', 'battery']].map(([v, l]) => `<div>${esc(v)}<small>${esc(l)}</small></div>`).join(''));
  $('strip').hidden = speed.length < 2; $('strip').className = 'solo'; $('facts').hidden = !!(busy || results);
  chart(); scene3d?.update(deviceState());
}
const pocket = () => ['phone', 'tablet', 'tv'].includes(id?.kind);
function steps(text, v) {
  const S = [['Identify the device', 'Identifying', 'GPU, driver acceleration, configuration'], ['GPU', 'GPU', `${pocket() ? 14 : 24} s: right pixels, steady speed, no crash`], ['Processor', 'thread', `${pocket() ? 10 : 14} s on every thread: right answers, steady speed`], live ? ['Heat and hardware logs', 'logs', 'Temperature, throttling, 30 days of errors'] : ['Storage and report', 'Finishing', 'Write a test file, read it back, compare']], at = /test file/.test(text) && !live ? 3 : S.findIndex(x => text?.includes(x[1])), now = text === null ? -1 : at < 0 ? S.length : at;
  setHTML($('steps'), S.map((x, i) => `<li class="${i < now ? 'done' : i === now ? 'now' : ''}"><i>${i < now ? ICON.ok : ''}</i><span><b>${x[0]}</b>${x[2] ? `<small>${x[2]}</small>` : ''}</span><span>${i === now && v ? Math.round(v) + '% speed' : ''}</span></li>`).join(''));
}
function speedChart() {
  const svg = $('chart'), W = svg.clientWidth, H = svg.clientHeight;
  setHTML($('tracehead'), 'Speed under load <span>as a share of the speed at the start</span>'); CH = null;
  if (speed.length < 2) { setHTML(svg, ''); return; }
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
  busy = { gpu: 0, cpu: 0 }; const hand = (results || []).filter(r => r.group === 'Screen' || r.status !== 'unknown' && (r.group === 'Fans' || r.group === 'PC')); results = null; $('more').hidden = true; speed = []; $('scan').hidden = true; $('find').textContent = 'Stop test'; $('tDevice').disabled = $('tReplay').disabled = true; $('beam').hidden = $('steps').hidden = false; pane('h'); gauge(0, '0%', '', 'var(--mark)');
  refresh();
  try {
    results = await scan({ id, live, state: () => live ? st : null, cancelled: () => busy.cancel, progress: (p, text, v) => {
      const g = /GPU/.test(text), c = /thread/.test(text); busy.gpu = g ? 95 : 0; busy.cpu = c ? 100 : 0; if (v) speed.push([g ? 'gpu' : 'cpu', p, v]);
      $('title').textContent = 'Looking for faults'; $('sum').textContent = pocket() ? 'Keep this page open. The device may get warm.' : 'Keep this tab in view. The fans may get louder.'; gauge(p * 100, Math.round(p * 100) + '%', '', 'var(--mark)'); steps(text, v); if (mode === 'device') showDevice();
    } });
  } catch (e) { console.error(e); results = [{ group: 'Test', name: 'Fault scan', status: 'unknown', text: 'The test itself failed: ' + e.message, fix: 'Reload the page and try again.' }]; }
  if (results && hand.length) results = results.filter(r => !hand.some(h => h.group === r.group)).concat(hand);
  busy = null; $('beam').hidden = $('steps').hidden = true; $('more').hidden = false; $('find').textContent = 'Find faults'; $('tDevice').disabled = $('tReplay').disabled = false;
  if (results) showResults(); refresh();
}
function showResults() {
  const n = k => results.filter(r => r.status === k).length, bad = n('bad'), note = n('note'), done = results.length - n('unknown'), many = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
  $('title').textContent = bad ? `${many(bad, 'fault')} found` : note ? `No faults, ${many(note, 'thing')} to look at` : 'No faults found';
  $('sum').textContent = `${n('ok')} of ${done} checks passed.${n('unknown') ? ` ${n('unknown')} could not be checked.` : ''}`;
  gauge(done ? n('ok') / done * 100 : 0, `${n('ok')}/${done}`, 'passed', bad ? 'var(--hot)' : note ? 'var(--warn)' : 'var(--ok)');
  const li = r => `<li>${ICON[r.status].replace('class="i"', `class="i ${r.status === 'note' ? 'noted' : r.status}"`)}<b>${esc(r.name)}</b><span class="${r.status === 'note' ? 'noted' : r.status}">${WORD[r.status]}</span><p>${esc(r.text)}</p>${r.fix ? `<p class="fix">${esc(r.fix)}</p>` : ''}</li>`;
  const groups = [['Needs attention', results.filter(r => r.status === 'bad').concat(results.filter(r => r.status === 'note'))], ['Passed', results.filter(r => r.status === 'ok')], ['Not checked', results.filter(r => r.status === 'unknown')]];
  setHTML($('scanlist'), groups.filter(g => g[1].length).map(([h, rs], i) => i ? `<details ${i === 1 && !bad && !note ? 'open' : ''}><summary>${h} (${rs.length})</summary><ul>${rs.map(li).join('')}</ul></details>` : h === 'Needs attention' ? `<div class="attn${bad ? ' red' : ''}"><h3>${h}</h3><ul>${rs.map(li).join('')}</ul></div>` : `<details open><summary>${h} (${rs.length})</summary><ul>${rs.map(li).join('')}</ul></details>`).join('')); $('hw').hidden = live || !/^Windows/.test(id.device) || pocket() || !results.some(r => r.name === NEEDS); $('save').hidden = !CLOUD; $('scan').hidden = false; document.querySelector('aside').scrollTop = 0;
}
const NEEDS = 'Temperature, drive health, battery wear, error logs';
$('cmd').textContent = COMMAND.trim();
$('hwcopy').onclick = async e => {
  const b = e.currentTarget; try { await navigator.clipboard.writeText(COMMAND); b.textContent = 'Copied'; } catch { $('cmdbox').open = true; getSelection().selectAllChildren($('cmd')); b.textContent = 'Press Ctrl+C'; } setTimeout(() => b.textContent = 'Copy command', 2500);
};
function takeReport(text) {
  const r = read(text, id.kind === 'laptop'); if (!r) { $('hwmsg').textContent = 'That is not the result of the command. Wait until PowerShell says Done, then paste again.'; return; }
  const heard = results.some(x => x.name === 'Fans' && x.status !== 'unknown'), fan = r.some(x => x.name === 'Fans'); $('hwbox').value = $('hwmsg').textContent = '';
  results = results.filter(x => x.group !== 'PC' && !(x.name === 'Fans' && fan && !heard)).concat(r.filter(x => !(heard && x.name === 'Fans'))); showResults(); refresh();
}
$('hwpaste').onclick = async () => { let t; try { t = await navigator.clipboard.readText(); } catch { $('hwbox').focus(); $('hwmsg').textContent = 'The browser did not allow that. Click the box and press Ctrl+V.'; return; } takeReport(t); };
$('hwbox').onpaste = e => { e.preventDefault(); takeReport(e.clipboardData.getData('text')); };
$('find').onclick = $('again').onclick = find;
const byHand = f => async () => { const r = await f(); if (!r) return; results = (results || []).filter(x => x.name !== r.name).concat(r); showResults(); refresh(); };
$('mScreen').onclick = byHand(screenTest); $('mTouch').onclick = byHand(touchTest); $('mFan').onclick = byHand(fanTest);
$('config').onchange = e => { if (e.target.id !== 'kind') return; id.kind = e.target.value; try { localStorage.kind = id.kind; } catch { } showDevice(); };
$('cloudnote').hidden = !CLOUD;
$('saveBtn').onclick = () => {
  // The computer's own name can hold a person's name, so it stays here.
  const config = (shown?.groups || []).map(([g, rows]) => [g, rows.filter(r => r[0] !== 'Name')]).filter(g => g[1].length);
  try { sessionStorage.setItem(PENDING, JSON.stringify({ device: $('host').textContent.slice(0, 100), source: live ? 'program' : 'browser', config, checks: results.map(({ name, status, text, fix }) => ({ name, status, text, fix })) })); location.href = 'account.html'; }
  catch { $('saveBtn').textContent = 'This browser blocked saving'; }
};
$('close').onclick = () => { results = null; $('scan').hidden = true; refresh(); };
$('copy').onclick = async e => {
  const text = [`Twinge report: ${$('host').textContent}, ${[...$('spec').children].map(e => e.textContent).join(', ')}`, new Date().toLocaleString(), $('title').textContent, '', ...results.map(r => `[${WORD[r.status]}] ${r.name}: ${r.text} ${r.fix}`.trim())].join('\n');
  try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy was blocked'; } setTimeout(() => e.target.textContent = 'Copy report', 2000);
};
function setMode(m) {
  mode = m; $('tDevice').setAttribute('aria-pressed', m === 'device'); $('tReplay').setAttribute('aria-pressed', m === 'replay'); clearInterval(timer); results = null; $('scan').hidden = true; $('tests').hidden = m !== 'replay'; $('more').hidden = m === 'replay';
  if (m === 'replay') { frame = START; hist = replay.runs[scen].slice(0, frame).map(point); tick(); timer = setInterval(tick, 667); } else showDevice();
}
$('tDevice').onclick = () => setMode('device');
$('tReplay').onclick = async () => { if (!replay) { $('tReplay').disabled = true; try { replay = await (await fetch('replay.json')).json(); } finally { $('tReplay').disabled = false; } testButtons(replay.names, 'Pick a fault. It starts two simulated minutes in; playback is 15× speed.'); } setMode('replay'); };

// hover or touch the chart to read any moment
let CH = null, hx = null; const NS = 'http://www.w3.org/2000/svg';
function hover() {
  const svg = $('chart'); svg.querySelector('#hov')?.remove(); if (!CH || hx == null) return; const p = CH.D.reduce((a, b) => Math.abs(CH.x(b[0]) - hx) < Math.abs(CH.x(a[0]) - hx) ? b : a); if (p[CH.m] == null) return;
  const X = CH.x(p[0]), g = document.createElementNS(NS, 'g'), left = X > CH.R - 160, e = p[CH.m + 1], mins = (CH.t1 - p[0]) / 60; g.id = 'hov';
  g.innerHTML = `<path d="M${X} 4V${CH.H - 22}" stroke="var(--ink)" stroke-opacity=".45"/><circle cx="${X}" cy="${CH.y(p[CH.m])}" r="5" fill="var(--hot)" stroke="var(--card)" stroke-width="2"/><g transform="translate(${left ? X - 164 : X + 12} 6)"><rect width="152" height="${e == null ? 44 : 62}" rx="8" fill="var(--ink)"/><text x="12" y="18" style="fill:var(--card);opacity:.75">${mins < 1 ? 'now' : Math.round(mins) + ' min ago'}</text><text x="12" y="36" style="fill:var(--card);font-weight:600">${p[CH.m]}° measured</text>${e == null ? '' : `<text x="12" y="54" style="fill:var(--card)">${Math.round(e)}° expected</text>`}</g>`; svg.append(g);
}
$('chart').addEventListener('pointermove', e => { hx = e.clientX - $('chart').getBoundingClientRect().left; hover(); }); $('chart').addEventListener('pointerleave', () => { hx = null; hover(); });
function chart() {
  if (mode === 'device' || busy || results) return speedChart();
  const cpu = pick === 'cpu', m = cpu ? 3 : 1, svg = $('chart'), W = svg.clientWidth, H = svg.clientHeight;
  const o = st.twin[cpu ? 'cpu' : 'gpu'];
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
  const over = []; let run = []; for (const p of D.concat([[0]])) { if (p[m] != null && p[m + 1] != null && p[m] > p[m + 1] + band * .75) run.push(p); else { if (run.length > 1) over.push('M' + run.map(q => `${x(q[0]).toFixed(1)} ${y(q[m]).toFixed(1)}`).concat(run.slice().reverse().map(q => `${x(q[0]).toFixed(1)} ${y(q[m + 1]).toFixed(1)}`)).join('L') + 'Z'); run = []; } }
  const f0 = st.faults.find(f => ['airflow', 'fan', 'paste_gpu', 'paste_cpu'].includes(f.key)), fx = f0 && f0.since > t1 - span ? x(f0.since) : null;
  svg._h = null; CH = { D, x, y, m, R, H, t1 };
  setHTML(svg, `${ticks}<path d="${over.join('')}" fill="var(--hot)" opacity=".18"/>${fx ? `<path d="M${fx} 6V${H - 24}" stroke="var(--ink)" stroke-dasharray="3 4"/><text x="${fx - 6}" y="${H - 30}" text-anchor="end" style="fill:var(--ink)">drift began</text>` : ''}<path d="${area}" fill="var(--mat)" opacity=".2"/><path d="${path(m + 1)}" fill="none" stroke="var(--ok)" stroke-width="2" stroke-dasharray="5 4"/><path d="${path(m)}" fill="none" stroke="var(--hot)" stroke-width="2.5"/>
<text x="${R + 6}" y="${ya + 5}" style="fill:var(--hot);font-weight:600">${last[m] ?? '–'}° measured</text>${last[m + 1] != null ? `<text x="${R + 6}" y="${yb + 5}">${Math.round(last[m + 1])}° expected</text>` : ''}
<text x="30" y="${H - 2}">${Math.round(span / 60)} min ago</text><text x="${R}" y="${H - 2}" text-anchor="end">now</text>`); hover();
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
  } catch { $('mode').textContent = 'Twinge has stopped, so these readings are old. Start it again to continue.'; }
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
boot().catch(e => { console.error(e); $('title').textContent = 'No data'; $('sum').textContent = 'Start Twinge again and reload.'; });
