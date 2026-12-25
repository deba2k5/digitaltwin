// Checks only a person can judge: dead pixels, touch and fans.
import { cpuLoad, gpuLoad } from './scan.js';
function overlay() {
  const o = document.createElement('div'); o.className = 'over'; o.setAttribute('role', 'dialog'); o.tabIndex = -1; document.body.append(o); o.focus();
  o.requestFullscreen?.().catch(() => { }); return o;
}
function shut(o) { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => { }); o.remove(); }
function ask(o, html, buttons) { return new Promise(r => { o.style.background = '#0c2b28'; o.innerHTML = `<div class="ask"><h2>${html}</h2>${buttons.map(([k, t]) => `<button data-k="${k}">${t}</button>`).join('')}</div>`; o.onclick = e => { const k = e.target.dataset?.k; if (k) { shut(o); r(k); } }; o.querySelector('button').focus(); }); }
export async function screenTest() {
  const o = overlay();
  for (const c of ['#f00', '#0f0', '#00f', '#fff', '#000']) {
    o.style.background = c; o.innerHTML = c === '#f00' ? '<p>Look for dots, lines or stains. Tap for the next colour.</p>' : '';
    const go = await new Promise(r => { o.onclick = () => r(true); o.onkeydown = e => r(e.key !== 'Escape'); }); o.onkeydown = null; if (!go) { shut(o); return null; }
  }
  const k = await ask(o, 'Did every colour look even?', [['ok', 'Yes, all even'], ['bad', 'No, I saw a mark'], ['', 'Skip']].filter(x => x[0]));
  return { group: 'Screen', name: 'Screen colours', status: k, text: k === 'ok' ? 'You saw no marks on red, green, blue, white or black.' : 'You saw a mark on the screen.', fix: k === 'ok' ? '' : 'Clean the screen and repeat. A dot or line that stays in the same place is a panel fault.' };
}
export async function touchTest() {
  const o = overlay(); await new Promise(r => setTimeout(r, 350)); o.style.background = '#0c2b28'; o.style.touchAction = 'none';
  const W = o.clientWidth, H = o.clientHeight, cols = Math.max(5, Math.round(W / 62)), rows = Math.max(5, Math.round(H / 62));
  o.innerHTML = `<div class="grid" style="grid-template-columns:repeat(${cols},1fr);grid-template-rows:repeat(${rows},1fr)">${'<i></i>'.repeat(cols * rows)}</div><p>Slide a finger over every square.</p><button class="stuck">Some squares do not react</button>`;
  const cells = [...o.querySelectorAll('i')], b = o.querySelector('.grid').getBoundingClientRect(); let left = cells.length, multi = 0; const down = new Set();
  const k = await new Promise(r => {
    const hit = e => { for (const p of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const x = Math.floor((p.clientX - b.left) / b.width * cols), y = Math.floor((p.clientY - b.top) / b.height * rows), c = x >= 0 && y >= 0 && x < cols && y < rows && cells[y * cols + x]; if (c && !c.className) { c.className = 'on'; if (!--left) r('ok'); } } };
    o.onpointerdown = e => { down.add(e.pointerId); multi = Math.max(multi, down.size); hit(e); }; o.onpointermove = e => { if (down.has(e.pointerId)) hit(e); }; o.onpointerup = o.onpointercancel = e => down.delete(e.pointerId);
    o.querySelector('.stuck').onclick = () => r('bad'); o.onkeydown = e => { if (e.key === 'Escape') r(null); };
  });
  shut(o); if (!k) return null;
  return { group: 'Screen', name: 'Touch', status: k, text: k === 'ok' ? `All ${cells.length} squares reacted.` : `${left} of ${cells.length} squares did not react.`, fix: k === 'ok' ? '' : 'Remove any screen protector, clean and dry the screen, then repeat. If the same area stays dead, the touch panel needs repair.' };
}
export async function fanTest() {
  const o = overlay(); o.style.background = '#0c2b28'; let end = ''; const sec = 40, t0 = performance.now(), stop = () => end;
  o.innerHTML = '<p style="pointer-events:auto"><b style="font-size:34px;line-height:1.1;font-weight:600">Listen to the fans</b><br><br>The computer is working hard to make heat. Hold a hand near the vents.<br><br><span></span></p><button class="stuck" style="top:78%">Stop</button>';
  const left = setInterval(() => { o.querySelector('span').textContent = `${Math.max(0, Math.ceil(sec - (performance.now() - t0) / 1000))} seconds left`; }, 250);
  o.querySelector('.stuck').onclick = () => end = 'cancelled'; o.onkeydown = e => { if (e.key === 'Escape') end = 'cancelled'; };
  const [g] = await Promise.all([gpuLoad(sec, () => { }, stop), cpuLoad(sec, () => { }, stop)]); clearInterval(left); o.onkeydown = null;
  if (end || document.hidden || g.away) { shut(o); return null; }
  const k = await ask(o, 'What did the fans do?', [['ok', 'Got louder and blew warm air'], ['noise', 'Rattled, ground or clicked'], ['dead', 'Stayed silent and it got hot'], ['none', 'Stayed quiet and cool, or no fans']]);
  const [status, text, fix] = {
    ok: ['ok', 'You heard them speed up and felt warm air.', ''], noise: ['bad', 'You heard rattling, grinding or clicking.', 'Clean out dust. If the noise stays, the fan bearing is worn and the fan needs replacing.'],
    dead: ['bad', 'The computer got hot and you heard no fan.', 'Stop heavy work until a fan is checked. It may be blocked, unplugged or dead.'], none: ['unknown', 'The fans were not needed in this test, or this computer has none.', 'To be sure, listen again during a game or other long heavy task.'] }[k];
  return { group: 'Fans', name: 'Fans', status, text, fix };
}
