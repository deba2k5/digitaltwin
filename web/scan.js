// "Find faults": loads this device's own GPU and CPU, checks their answers and speed, and adds the agent's sensors when it runs.
export function parseGpu(raw) {
  if (!raw) return { name: null, kind: 'unknown' };
  let name = raw, m = raw.match(/^ANGLE \((.*)\)$/);
  if (m) { const p = m[1].split(', '); name = p[1] || p[0]; }
  const vk = name.match(/^Vulkan [\d.]+ \((.*)\)$/); if (vk) name = vk[1];
  name = name.replace(/ANGLE Metal Renderer: /, '').replace(/\s*\(0x[0-9a-f]+\)/i, '').replace(/ (Direct3D|OpenGL|Vulkan).*$/, '').replace(/\/PCIe.*$/, '').replace(/, or similar/, '').trim();
  const kind = /swiftshader|llvmpipe|basic render|software/i.test(raw) ? 'software' : /geforce|rtx|gtx|quadro|radeon (rx|pro)|\barc\b.*\b[ab]\d{3}/i.test(name) ? 'dedicated' : /intel|iris|uhd|radeon|vega|apple|adreno|mali/i.test(name) ? 'integrated' : 'unknown';
  return { name, kind };
}
function glInfo() {
  const c = document.createElement('canvas'), gl = c.getContext('webgl2', { powerPreference: 'high-performance' }); if (!gl) return { name: null, kind: 'none' };
  const e = gl.getExtension('WEBGL_debug_renderer_info'), r = gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER), o = { ...parseGpu(r), tex: gl.getParameter(gl.MAX_TEXTURE_SIZE) };
  gl.getExtension('WEBGL_lose_context')?.loseContext(); return o;
}
export async function identify() {
  const n = navigator, u = n.userAgentData, g = glInfo(); let h = {}, bat = null;
  try { h = await u.getHighEntropyValues(['platformVersion', 'architecture', 'bitness', 'model']); } catch { }
  try { bat = await n.getBattery(); } catch { }
  const ua = n.userAgent; let os = u?.platform || (/Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown system');
  if (os === 'Windows' && h.platformVersion) os = parseInt(h.platformVersion) >= 13 ? 'Windows 11' : 'Windows 10';
  const padMac = /Mac/.test(ua) && n.maxTouchPoints > 1; if (padMac || /iPad/.test(ua)) os = 'iPadOS';
  const tv = /\bTV\b|SmartTV|SMART-TV|Tizen|Web0S|BRAVIA|AFT[A-Z]|CrKey/i.test(ua), tablet = padMac || /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !u?.mobile && !/Mobile/.test(ua)), phone = !tablet && !tv && (u?.mobile || /iPhone|Mobile/.test(ua));
  // A browser cannot say laptop or desktop outright. A draining battery or a laptop GPU settles it; otherwise the person can switch.
  const lap = (bat && (!bat.charging || bat.level < 1)) || /laptop|mobile|max-q|iris|adreno/i.test(g.name || '') || /CrOS/.test(ua), desk = /geforce (rtx|gtx) \d{4}|radeon rx/i.test(g.name || '') && !lap;
  const kind = tv ? 'tv' : phone ? 'phone' : tablet ? 'tablet' : desk ? 'desktop' : 'laptop', br = (ua.match(/(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/) || []), brand = { Edg: 'Edge', OPR: 'Opera', Version: 'Safari' }[br[1]] || br[1];
  const hz = await new Promise(r => { let a = [], p = 0; const f = t => { if (p) a.push(t - p); p = t; a.length < 30 ? requestAnimationFrame(f) : r(1000 / a.sort((x, y) => x - y)[15]); }; requestAnimationFrame(f); setTimeout(() => r(null), 2500); });
  const rows = x => x.filter(r => r[1]), type = { dedicated: 'Dedicated', integrated: 'Built into the processor', software: 'None in use, drawn by the CPU', none: 'WebGL is off', unknown: null }[g.kind];
  return {
    gpu: g, kind, touch: n.maxTouchPoints > 0, battery: bat, device: h.model || (/iPhone/.test(ua) ? 'iPhone' : os === 'iPadOS' || /iPad/.test(ua) ? 'iPad' : `${os} ${tv ? 'TV' : phone ? 'phone' : tablet ? 'tablet' : 'computer'}`), config: [
      ['Graphics', rows([['GPU this browser uses', g.name || 'Hidden by the browser'], ['Type', type], ['Largest texture', g.tex && `${g.tex.toLocaleString('en')} px`]])],
      ['Processor', rows([['Threads', n.hardwareConcurrency], ['Design', h.architecture && `${h.architecture} ${h.bitness}-bit`]])],
      ['Memory', rows([['Installed', n.deviceMemory && `${n.deviceMemory} GB or more`]])],
      ['Display', rows([['Screen', `${Math.round(screen.width * devicePixelRatio)} × ${Math.round(screen.height * devicePixelRatio)}`], ['Refresh', hz && `about ${Math.round(hz)} Hz`], ['Touch points', n.maxTouchPoints || null]])],
      ['Battery', rows([['Charge', bat && `${Math.round(bat.level * 100)}%${bat.charging ? ', charging' : ''}`]])],
      ['System', rows([['System', os], ['Browser', brand && `${brand} ${br[2]}`]])],
    ].filter(x => x[1].length),
  };
}

const wait = ms => new Promise(r => setTimeout(r, ms)), med = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
const VS = `#version 300 es
void main(){vec2 p=vec2(gl_VertexID%2,gl_VertexID/2)*4.-1.;gl_Position=vec4(p,0,1);}`;
const FS = `#version 300 es
precision highp float;precision highp int;precision highp usampler2D;uniform uint seed;uniform int n;out uvec4 o;
void main(){uint x=uint(gl_FragCoord.x)*1973u+uint(gl_FragCoord.y)*9277u+seed;uint y=x^0x9e3779b9u;
for(int i=0;i<n;i++){x=x*1664525u+1013904223u;x^=x>>15;y=(y<<5|y>>27)+x*2654435761u;}
o=uvec4(y,y>>8,y>>16,y>>24)&255u;}`;

// Integer work has exactly one right answer, so any changed pixel means the GPU computed something wrong.
export async function gpuLoad(sec, on, stop) {
  const S = 512, c = document.createElement('canvas'), gl = c.getContext('webgl2', { powerPreference: 'high-performance', antialias: false });
  if (!gl) return { none: true };
  let lost = false; c.addEventListener('webglcontextlost', () => lost = true);
  const pr = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(pr, o); }
  gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return { none: true };
  gl.useProgram(pr); const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8UI, S, S); gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer()); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tx, 0); gl.viewport(0, 0, S, S); gl.uniform1ui(gl.getUniformLocation(pr, 'seed'), 77); gl.bindVertexArray(gl.createVertexArray());
  const N = gl.getUniformLocation(pr, 'n'), px = new Uint8Array(S * S * 4), one = new Uint8Array(4); let n = 32;
  const pass = full => { const t = performance.now(); gl.drawArrays(gl.TRIANGLES, 0, 3); full ? gl.readPixels(0, 0, S, S, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, px) : gl.readPixels(0, 0, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, one); return performance.now() - t; };
  gl.uniform1i(N, n); pass(); while (n < 60000) { const t = Math.min(pass(), pass(), pass()); if (t > 7) break; n = Math.ceil(n * Math.min(4, 9 / Math.max(t, .5))); gl.uniform1i(N, n); await wait(0); }
  pass(true); const ref = px.slice(), t0 = performance.now(), secs = []; let wrong = 0, checks = 0, away = false, cur = [0, 0], k = 0, stopped = '';
  while (!lost) {
    const t = (performance.now() - t0) / 1000; if (t > sec) break; if ((stopped = stop())) break; if (document.hidden) { away = true; break; }
    const f = performance.now(); while (performance.now() - f < 24) { cur[0] += pass(); cur[1]++; }
    if (Math.floor(t) > k) { secs.push(cur[0] / cur[1]); cur = [0, 0]; k = Math.floor(t); checks++; pass(true); for (let i = 0; i < px.length; i++) if (px[i] !== ref[i]) { wrong++; break; } on(t / sec, secs[0] ? 100 * med(secs.slice(0, 3)) / secs[secs.length - 1] : 100); }
    await new Promise(r => { const q = new MessageChannel(); q.port1.onmessage = r; q.port2.postMessage(0); });
  }
  if (!lost) gl.getExtension('WEBGL_lose_context')?.loseContext();
  const E = secs.slice(2, 5), L = secs.slice(-3);
  return { lost, wrong, checks, away, stopped, drop: secs.length > 8 ? Math.max(0, 1 - med(E) / med(L)) : null };
}
export async function cpuLoad(sec, on, stop) {
  // Small typed-array blocks, called often, with a warm-up: a single long loop gets recompiled midway and fakes a slowdown.
  const src = `const m=new Int32Array(1024);const g=s=>{for(let i=0;i<1024;i++){s=(Math.imul(s,1664525)+1013904223)|0;m[i]=m[i]^(s>>>15)^s}return s|0};const f=()=>{m.fill(7);let s=1;for(let k=0;k<3000;k++)s=g(s);let y=0;for(let i=0;i<1024;i++)y=(y+Math.imul(m[i],i|1))|0;return y};const r=f();const w=performance.now();while(performance.now()-w<1500)f();for(;;){const t=performance.now();const v=f();postMessage([performance.now()-t,v===r])}`;
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), n = Math.min(32, navigator.hardwareConcurrency || 4), W = []; let cur = 0, wrong = 0, fail = false;
  for (let i = 0; i < n; i++) try { const w = new Worker(url); w.onmessage = e => { cur++; if (!e.data[1]) wrong++; }; w.onerror = () => fail = true; W.push(w); } catch { fail = true; }
  const S = []; let stopped = '', away = false, p = performance.now(), t0 = p;
  while (performance.now() - t0 < sec * 1000) { await wait(1000); const q = performance.now(); if (!cur && !S.length) { p = q; if (q - t0 > 6000) break; continue; } S.push(cur / (q - p)); cur = 0; p = q; on((q - t0) / sec / 1000, S.length > 2 ? 100 * S[S.length - 1] / med(S.slice(1, 4)) : 100); if ((stopped = stop())) break; if (document.hidden) { away = true; break; } }
  W.forEach(w => w.terminate()); URL.revokeObjectURL(url);
  return { fail: fail || !med(S), wrong, stopped, away, drop: S.length > 5 ? Math.max(0, 1 - med(S.slice(-3)) / med(S.slice(0, 3))) : null };
}

// Writes random blocks to this site's private storage, reads them back and compares every byte.
async function storageTest(mb) {
  const name = 'twinge-test.bin'; let root, file, out;
  try {
    root = await navigator.storage.getDirectory(); file = await root.getFileHandle(name, { create: true }); out = await file.createWritable();
  } catch { return { none: true }; }
  try {
    const M = 1 << 20, block = new Uint8Array(M), of = i => { const v = new Uint32Array(block.buffer); let x = i * 2654435761 + 1 | 0; for (let k = 0; k < v.length; k++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; v[k] = x; } return block; };
    for (let i = 0; i < mb; i++) await out.write(of(i).slice());
    await out.close(); const f = await file.getFile(); let wrong = f.size === mb * M ? 0 : 1;
    for (let i = 0; i < mb && !wrong; i++) { const got = new Uint32Array(await f.slice(i * M, (i + 1) * M).arrayBuffer()), want = new Uint32Array(of(i).buffer); for (let k = 0; k < want.length; k++) if (got[k] !== want[k]) { wrong++; break; } }
    return { wrong };
  } catch (e) { return { error: e.name === 'QuotaExceededError' ? 'full' : 'failed' }; } finally { await root.removeEntry(name).catch(() => { }); }
}

export async function scan({ id, live, state, progress, cancelled }) {
  const R = [], add = (group, name, status, text, fix = '') => R.push({ group, name, status, text, fix }), seen = { bits: 0, g: [], c: [], util: 0 }; const bat0 = id.battery && !id.battery.charging ? id.battery.level : null; let phase = '';
  const hand = id.kind === 'phone' || id.kind === 'tablet', small = hand || id.kind === 'tv', gs = small ? 14 : 24, cs = small ? 10 : 14; let lock = null; try { lock = await navigator.wakeLock.request('screen'); } catch { }
  const cool = hand ? 'Heat, battery saver or another app can cause this. Take off the case, let it cool, turn off battery saver and test again.' : 'Heat, a power limit or another program can cause this. Plug in, close other programs and test again. If it stays, clean the vents.';
  const timer = setInterval(() => { const s = state()?.s; if (!s) return; if (s.gpu?.temp != null) seen.g.push([phase, s.gpu.temp]); if (s.cpu.temp != null) seen.c.push([phase, s.cpu.temp]); if (phase === 'gpu') { seen.util = Math.max(seen.util, s.gpu?.util || 0); } if (phase) seen.bits |= s.gpu?.throttle || 0; }, 1000);
  const stop = () => { if (cancelled()) return 'cancelled'; const s = state()?.s; if (live && s) { if (s.gpu?.temp >= (s.gpu.slow || 87)) return 'GPU'; if (s.cpu.temp >= 97) return 'CPU'; } return ''; };
  try {
    progress(0, 'Identifying this device'); const g = id.gpu, G = 'Graphics'; let logs = null;
    const L = live ? fetch('api/diagnose', { method: 'POST', body: '{}' }).then(r => r.json()).then(r => logs = r, () => logs = []) : null;
    if (g.kind === 'software') add(G, 'Graphics acceleration', 'bad', 'This browser draws with the CPU, not the GPU.', 'Turn on graphics acceleration in the browser settings, then update the graphics driver.');
    else if (g.kind === 'none') add(G, 'Graphics acceleration', 'bad', 'The browser could not start WebGL.', 'Update the browser and graphics driver, and turn on graphics acceleration.');
    else add(G, 'Graphics acceleration', 'ok', `Working on ${g.name || 'a GPU the browser does not name'}.`);
    await wait(400); phase = 'gpu';
    const a = await gpuLoad(gs, (p, v) => progress(.03 + p * .57, 'Loading the GPU and checking its answers', v), stop);
    if (stop() === 'cancelled') return null;
    if (a.lost) add(G, 'GPU stability', 'bad', 'The GPU or its driver reset during the test.', 'Update the graphics driver and remove any overclock or undervolt. If it repeats, have the GPU checked.');
    else if (!a.none) {
      if (a.checks) add(G, 'GPU calculations', a.wrong ? 'bad' : 'ok', a.wrong ? `${a.wrong} of ${a.checks} test images came back with wrong pixels.` : `${a.checks} test images, every pixel correct.`, a.wrong ? 'Remove any overclock or undervolt and test again. If it stays, the GPU or its memory is failing.' : '');
      if (a.drop != null && g.kind !== 'software') { const d = Math.round(a.drop * 100); add(G, 'GPU speed under load', a.drop > .1 ? 'note' : 'ok', d < 3 ? `Held full speed for ${gs} seconds.` : `Slowed by ${d}% during ${gs} seconds.`, a.drop > .1 ? cool : ''); }
      else if (a.drop == null) add(G, 'GPU speed under load', 'unknown', a.away ? 'You left this tab, so the test stopped.' : a.stopped ? `Stopped early because the ${a.stopped} reached its temperature limit.` : 'The test was too short to judge.', 'Keep this tab in view and run it again.');
    }
    phase = 'cpu'; const b = await cpuLoad(cs, (p, v) => progress(.6 + p * .32, 'Loading every processor thread', v), stop), C = 'Processor';
    if (stop() === 'cancelled') return null;
    if (b.fail) add(C, 'Processor test', 'unknown', 'This browser blocked the test.');
    else { add(C, 'Processor calculations', b.wrong ? 'bad' : 'ok', b.wrong ? `${b.wrong} wrong answers.` : 'Every answer correct.', b.wrong ? 'Remove any overclock or undervolt, then test the memory.' : ''); if (b.drop != null) { const d = Math.round(b.drop * 100); add(C, 'Processor speed under load', b.drop > .25 ? 'note' : 'ok', d < 3 ? `Held its speed for ${cs} seconds.` : `Slowed by ${d}% during ${cs} seconds.${b.drop <= .25 ? ' That is normal after the first boost.' : ''}`, b.drop > .25 ? cool : ''); } }
    phase = ''; progress(.93, 'Writing and reading a test file'); const mb = small ? 16 : 64, w = await storageTest(mb), S = 'Storage';
    if (stop() === 'cancelled') return null;
    if (w.none) add(S, 'Storage write and read', 'unknown', 'This browser blocked the test file.', 'Open Twinge in its own tab, not in a private window, and test again.');
    else if (w.error) add(S, 'Storage write and read', w.error === 'full' ? 'note' : 'unknown', w.error === 'full' ? 'The browser ran out of space for the test file.' : 'The browser stopped the test file partway.', w.error === 'full' ? 'Free some space on this device and test again.' : 'Test again. If other apps also fail to save files, back up and check the drive.');
    else add(S, 'Storage write and read', w.wrong ? 'bad' : 'ok', w.wrong ? 'The test file came back changed.' : `${mb} MB written and read back, every byte correct.`, w.wrong ? 'Back up your files now, then check the drive and memory.' : '');
    const used = bat0 != null && id.battery && !id.battery.charging ? Math.round((bat0 - id.battery.level) * 100) : null;
    if (used != null) add('Power', 'Battery under load', used >= 4 ? 'note' : 'ok', used < 1 ? 'The charge held during the test.' : `The charge fell ${used} point${used === 1 ? '' : 's'} during the test.`, used >= 4 ? 'That is fast for a test this short. The battery may be worn.' : '');
    progress(.97, live ? 'Reading the hardware logs' : 'Finishing');
    if (id.kind === 'laptop' && id.battery && !id.battery.charging) add('Power', 'Running on battery', 'note', 'Laptops cut GPU and CPU speed on battery.', 'Plug in and repeat the test for a fair result.');
    if (live) {
      const H = 'Heat', top = (A, p) => { const v = A.filter(x => x[0] === p).map(x => x[1]); return v.length ? Math.max(...v) : null; }, tg = top(seen.g, 'gpu'), tc = top(seen.c, 'cpu'), st = state(), slow = st.s.gpu?.slow || 87;
      if (st.s.gpu?.vendor === 'nvidia' && seen.util < 30) add(G, 'Dedicated GPU tested', 'note', `The browser used ${g.name || 'another GPU'}; ${st.s.gpu.name} stayed nearly idle.`, 'In Windows graphics settings, set this browser to High performance, restart it and scan again.');
      add(H, 'GPU temperature', tg == null ? 'unknown' : tg >= slow - 3 ? 'bad' : 'ok', tg == null ? 'No sensor.' : `Peaked at ${Math.round(tg)} °C; limit is ${Math.round(slow)} °C.`, tg >= slow - 3 ? 'Clear the vents and check the fans.' : '');
      add(H, 'Processor temperature', tc == null ? 'unknown' : tc >= 97 ? 'bad' : 'ok', tc == null ? 'No sensor. Run LibreHardwareMonitor with its web server on.' : `Peaked at ${Math.round(tc)} °C.`, tc >= 97 ? 'Clear the vents and check the fans.' : '');
      if (st.s.gpu?.throttle != null) add(H, 'Heat throttling', seen.bits & 0x60 ? 'bad' : 'ok', seen.bits & 0x60 ? 'The driver slowed the GPU because of heat.' : 'The driver reported none.', seen.bits & 0x60 ? 'Clean the fans and vents. If that does not help, renew the thermal paste.' : '');
      for (const f of st.faults) add('Twin', f.title, f.level === 'note' ? 'note' : 'bad', f.why, f.fix);
      await Promise.race([L, wait(70000)]); if (logs?.length) for (const x of logs) add('Hardware logs', x.name, x.status, x.text, x.fix); else add('Hardware logs', 'Hardware logs', 'unknown', 'The agent did not return them.');
      if (st.s.disk.health) add('Storage', 'Drive health', st.s.disk.health === 'Healthy' ? 'ok' : 'bad', st.s.disk.health, st.s.disk.health === 'Healthy' ? '' : 'Back up your files now.');
    } else if (small) add('Hidden', 'Temperature, battery wear, storage health', 'unknown', id.kind === 'tv' ? 'TVs do not share these with a web page.' : /iPhone/.test(id.device) ? 'iPhones do not share these with a web page. Look in Settings, Battery, Battery Health.' : 'This device does not share these with a web page. Look for battery health in its settings.');
    else {
      add('PC', 'Temperature, drive health, battery wear, error logs', 'unknown', /^Windows/.test(id.device) ? 'A browser is not allowed to read these. The command below reads them.' : 'A browser is not allowed to read these. The Twinge program can.');
      add('Fans', 'Fans', 'unknown', 'A browser cannot see fans, but you can hear them.', 'Press Fans under Check by hand.');
    }
    progress(1, 'Done'); return R;
  } finally { clearInterval(timer); lock?.release().catch(() => { }); }
}
