// Checks only a person can judge: dead pixels and touch.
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
