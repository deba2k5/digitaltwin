// The 3D machine. Shapes are a generic laptop; colours, fan speed and lit tiles come from the readings.
import * as T from './three.js';
const RAMP = [[30, '#5c97ad'], [52, '#8fb8a8'], [66, '#f2cf5f'], [78, '#f0873a'], [92, '#d3261a']].map(([t, c]) => [t, new T.Color(c)]);
function heat(t, out = new T.Color()) {
  if (t == null) return out.set('#7d8b88');
  let i = 1; while (i < RAMP.length - 1 && t > RAMP[i][0]) i++;
  const [a, ca] = RAMP[i - 1], [b, cb] = RAMP[i];
  return out.lerpColors(ca, cb, Math.min(1, Math.max(0, (t - a) / (b - a))));
}
export function start(host, choose) {
  const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const R = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  R.setPixelRatio(Math.min(devicePixelRatio, 1.75)); R.shadowMap.enabled = true; R.shadowMap.type = T.PCFShadowMap;
  R.toneMapping = T.NeutralToneMapping; host.prepend(R.domElement);
  const S = new T.Scene(), cam = new T.PerspectiveCamera(32, 1, 1, 400), pm = new T.PMREMGenerator(R);
  S.environment = pm.fromScene(new T.RoomEnvironment(), .04).texture; S.environmentIntensity = .55;
  const sun = new T.DirectionalLight('#fff4e2', 2.4); sun.position.set(-16, 34, 14); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, far: 90 }); sun.shadow.bias = -.0006; sun.shadow.normalBias = .04; S.add(sun);
  const floor = new T.Mesh(new T.PlaneGeometry(300, 300), new T.ShadowMaterial({ opacity: .34 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -.02; floor.receiveShadow = true; S.add(floor);

  const mat = (c, o = {}) => new T.MeshStandardMaterial({ color: c, roughness: .6, metalness: .1, ...o });
  const M = { shell: mat('#a9b0ae', { metalness: .75, roughness: .36 }), dark: mat('#23282a', { roughness: .8 }), pcb: mat('#12312a', { roughness: .55 }), chip: mat('#17191b', { roughness: .4 }), key: mat('#2b3032', { roughness: .85 }), gold: mat('#b99a54', { metalness: .8, roughness: .35 }), fin: mat('#c4a183', { metalness: .85, roughness: .35 }), sub: mat('#2c5a45', { roughness: .5 }), cell: mat('#2a2f33', { roughness: .7 }) };
  const root = new T.Group(); S.add(root);
  const box = (w, h, d, m, x, y, z, p = root, r = .08) => { const g = r ? new T.RoundedBoxGeometry(w, h, d, 2, Math.min(r, h / 2.1)) : new T.BoxGeometry(w, h, d); const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; p.add(o); return o; };
  // base tray, 34 x 23 cm
  box(34, .35, 23, M.shell, 0, .2, 0, root, .17);
  for (const [w, d, x, z] of [[34, .35, 0, 11.3], [34, .35, 0, -11.3], [.35, 23, 16.8, 0], [.35, 23, -16.8, 0]]) box(w, 1.3, d, M.shell, x, .85, z, root, .1);
  box(31.5, .16, 10.4, M.pcb, 0, .58, -4.9, root, 0);
  // small board parts, fixed layout
  const parts = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), M.chip, 130), m4 = new T.Matrix4(); let q = 11; const rnd = () => (q = q * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 130; i++) { const w = .2 + rnd() * .5; m4.makeScale(w, .12 + rnd() * .16, .2 + rnd() * .35); m4.setPosition(-8 + rnd() * 16, .74, -9.6 + rnd() * 9.6); parts.setMatrixAt(i, m4); } parts.castShadow = true; root.add(parts);
  // chips
  const gpuDie = mat('#777', { roughness: .25, metalness: .3 }), cpuDie = gpuDie.clone(), G = [4.1, -3.9], C = [-4.3, -4.2];
  box(4.4, .22, 4.4, M.sub, G[0], .78, G[1]); box(2.5, .16, 2.1, gpuDie, G[0], .97, G[1], root, .02);
  box(4.4, .22, 3.1, M.sub, C[0], .78, C[1]); box(2.2, .16, 1.3, cpuDie, C[0], .97, C[1], root, .02);
  const vram = mat('#17191b', { roughness: .4 });
  for (const [x, z] of [[-3.2, -1.1], [-3.2, 1.1], [3.2, -1.1], [3.2, 1.1]]) box(1.25, .2, 1.6, vram, G[0] + x, .77, G[1] + z);
  const NX = 12, NZ = 10, tiles = new T.InstancedMesh(new T.BoxGeometry(.165, .05, .165), new T.MeshBasicMaterial({ toneMapped: false }), NX * NZ);
  const order = Array.from({ length: NX * NZ }, (_, i) => i).sort((a, b) => (a * 7919 % 121) - (b * 7919 % 121));
  for (let i = 0; i < NX * NZ; i++) { m4.makeTranslation(G[0] + (i % NX - 5.5) * .2, 1.07, G[1] + (Math.floor(i / NX) - 4.5) * .2); tiles.setMatrixAt(i, m4); tiles.setColorAt(i, new T.Color('#333')); } root.add(tiles);
  // heatsink assembly lifts off in the GPU view
  const sink = new T.Group(); root.add(sink);
  const plateG = mat('#b87333', { metalness: .85, roughness: .32 }), plateC = plateG.clone(), pipe = mat('#b87333', { metalness: .85, roughness: .3 });
  box(3.6, .2, 3.3, plateG, G[0], 1.17, G[1], sink, .06); box(3.3, .2, 2.3, plateC, C[0], 1.17, C[1], sink, .06);
  const tube = pts => { const o = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p)), false, 'catmullrom', .3), 90, .3, 8), pipe); o.scale.y = .62; o.position.y = .5; o.castShadow = true; sink.add(o); };
  tube([[-12.8, 1.4, -10.2], [-9.4, 1.4, -9.6], [-6.6, 1.4, -4.9], [0, 1.4, -4.6], [6.6, 1.4, -4.6], [9.4, 1.4, -9.6], [12.8, 1.4, -10.2]]);
  tube([[-12.8, 1.4, -9.5], [-9.0, 1.4, -8.8], [-6.2, 1.4, -4.0], [0, 1.4, -3.7], [6.2, 1.4, -3.4], [9.0, 1.4, -8.8], [12.8, 1.4, -9.5]]);
  const finM = M.fin.clone(), fins = new T.InstancedMesh(new T.BoxGeometry(.07, .8, 1.2), finM, 60);
  for (let i = 0; i < 60; i++) { m4.makeTranslation((i < 30 ? -15 : 10) + (i % 30) * .172, 1.05, -10.5); fins.setMatrixAt(i, m4); } fins.castShadow = true; root.add(fins);
  // fans
  const rotors = [-12.5, 12.5].map(x => {
    const ring = new T.Mesh(new T.CylinderGeometry(3.1, 3.1, .5, 48, 1, true), new T.MeshStandardMaterial({ color: '#2a2f31', side: T.DoubleSide, roughness: .6 })); ring.position.set(x, .95, -6.5); ring.castShadow = true; root.add(ring);
    const r = new T.Group(); r.position.set(x, .95, -6.5); root.add(r);
    const hub = new T.Mesh(new T.CylinderGeometry(1, 1.05, .5, 32), M.dark); hub.castShadow = true; r.add(hub);
    const bl = new T.InstancedMesh(new T.BoxGeometry(1.9, .38, .07), mat('#4a5254', { roughness: .5 }), 31), e = new T.Object3D();
    for (let i = 0; i < 31; i++) { const a = i / 31 * Math.PI * 2; e.position.set(Math.cos(a) * 1.95, 0, Math.sin(a) * 1.95); e.rotation.y = -a + .45; e.updateMatrix(); bl.setMatrixAt(i, e.matrix); } r.add(bl);
    return r;
  });
  // memory, drive, battery
  const ram = mat('#1c4a3a'), ssd = mat('#1c3f4a'); box(6.8, .14, 2.9, ram, -4.2, .8, 1.7); for (let i = 0; i < 4; i++) box(1.2, .12, 1.7, M.chip, -6.6 + i * 1.6, .93, 1.6, root, 0);
  box(7.6, .14, 2.2, ssd, 5.2, .8, 1.7); for (const x of [3, 5.4]) box(1.9, .12, 1.7, M.chip, x, .93, 1.7, root, 0); box(.9, .12, .9, M.chip, 7.6, .93, 1.7, root, 0);
  const cells = [0, 1, 2, 3].map(i => box(7, .72, 5.6, M.cell.clone(), -11.1 + i * 7.4, .82, 7.2, root, .3));
  const charge = box(1, .06, .5, new T.MeshBasicMaterial({ color: '#dfe9e4' }), 0, 1.22, 9.2, root, 0);
  // keyboard deck (removed for service) and lid with a live screen
  const deck = new T.Group(); root.add(deck); box(34, .22, 23, M.shell, 0, 1.6, 0, deck, .1); box(9.5, .05, 5.8, mat('#969d9b', { metalness: .6, roughness: .4 }), 0, 1.72, 7.6, deck, 0);
  const keys = new T.InstancedMesh(new T.BoxGeometry(1.62, .14, 1.5), M.key, 80); for (let i = 0; i < 80; i++) { m4.makeTranslation(-14.4 + (i % 16) * 1.92, 1.76, -7.6 + Math.floor(i / 16) * 1.85); keys.setMatrixAt(i, m4); } keys.castShadow = true; deck.add(keys);
  const lid = new T.Group(); lid.position.set(0, 1.5, -11.5); root.add(lid); box(34, 22, .45, M.shell, 0, 11, 0, lid, .2); box(33.2, 21.2, .06, M.dark, 0, 11, .24, lid, 0); lid.rotation.x = -.62;
  const cv = document.createElement('canvas'); cv.width = 768; cv.height = 480; const cx = cv.getContext('2d'), tex = new T.CanvasTexture(cv); tex.colorSpace = T.SRGBColorSpace;
  const scr = new T.Mesh(new T.PlaneGeometry(32, 20), new T.MeshBasicMaterial({ map: tex, toneMapped: false })); scr.position.set(0, 11.1, .29); lid.add(scr);
  // exhaust air
  const N = 90, air = new T.InstancedMesh(new T.BoxGeometry(.05, .05, 1), new T.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: .5, depthWrite: false }), N), ap = Array.from({ length: N }, (_, i) => ({ x: (i % 2 ? 10 : -15) + rnd() * 5, z: rnd() * 9, y: .7 + rnd() * .7, f: i % 2 })); air.frustumCulled = false; root.add(air);

  // ---- other bodies: phone, tablet, desktop, TV
  const MODELS = { laptop: { g: root } }, grid = (g, x, y, z, n, m, s) => { const t = new T.InstancedMesh(new T.BoxGeometry(s * .8, .05, s * .8), new T.MeshBasicMaterial({ toneMapped: false }), n * m); for (let i = 0; i < n * m; i++) { m4.makeTranslation(x + (i % n - (n - 1) / 2) * s, y, z + (Math.floor(i / n) - (m - 1) / 2) * s); t.setMatrixAt(i, m4); t.setColorAt(i, new T.Color('#3a4644')); } g.add(t); return t; };
  const screenOf = (w, h) => { const c = document.createElement('canvas'), k = 900 / Math.max(w, h); c.width = w * k; c.height = h * k; const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; const o = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: t, toneMapped: false })); return { c, t, o }; };
  const bits = (g, n, x, z, w, d, y) => { const p = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), M.chip, n); for (let i = 0; i < n; i++) { m4.makeScale(.15 + rnd() * .4, .1 + rnd() * .1, .15 + rnd() * .3); m4.setPosition(x + (rnd() - .5) * w, y, z + (rnd() - .5) * d); p.setMatrixAt(i, m4); } p.castShadow = true; g.add(p); };
  // phone and tablet: back half with the parts lies flat, the display half stands beside it
  function slate(w, h, tab) {
    const g = new T.Group(), X = tab ? 0 : -w * .62, Z = tab ? h * .42 : 0; const tray = new T.Group(); tray.position.set(X, 0, Z); g.add(tray);
    box(w, .35, h, M.shell, 0, .2, 0, tray, .17); for (const [a, b, x, z] of [[w, .3, 0, h / 2 - .15], [w, .3, 0, -h / 2 + .15], [.3, h, w / 2 - .15, 0], [.3, h, -w / 2 + .15, 0]]) box(a, .85, b, M.shell, x, .6, z, tray, .12);
    const bw = tab ? w * .3 : w * .86, bh = tab ? h * .84 : h * .4, bx = tab ? -w * .3 : 0, bz = tab ? 0 : -h * .26; box(bw, .14, bh, M.pcb, bx, .48, bz, tray, 0); bits(tray, 46, bx, bz, bw * .88, bh * .88, .6);
    const cx0 = bx + (tab ? 0 : bw * .12), cz = bz + (tab ? -bh * .12 : bh * .16), die = mat('#9aa5a2', { roughness: .3, metalness: .3 }); box(3.1, .2, 3.1, M.sub, cx0, .66, cz, tray); box(2.3, .1, 2.3, die, cx0, .8, cz, tray, .02); const tl = grid(tray, cx0, .88, cz, 9, 9, .22);
    box(1.9, .18, 1.5, M.chip, cx0 + (tab ? 0 : -2.9 * (w / 9)), .64, cz + (tab ? 3.1 : 0), tray);
    const cam = [[-w * .27, -h * .4], [-w * .27, -h * .4 + 2.1], [-w * .27 + 2.1, -h * .4]].slice(0, tab ? 1 : 3); for (const [x, z] of cam) { const o = new T.Mesh(new T.CylinderGeometry(.85, .85, .5, 32), M.dark); o.position.set(tab ? w * .42 : x, .8, z); o.castShadow = true; tray.add(o); const l = new T.Mesh(new T.CylinderGeometry(.45, .45, .52, 32), mat('#1c3f4a', { roughness: .1, metalness: .6 })); l.position.copy(o.position); l.position.y += .02; tray.add(l); }
    const Bw = tab ? w * .52 : w * .8, Bh = tab ? h * .8 : h * .44, Bx = tab ? w * .14 : 0, Bz = tab ? 0 : h * .22; box(Bw, .45, Bh, M.cell, Bx, .62, Bz, tray, .15); const ch = box(1, .05, .35, new T.MeshBasicMaterial({ color: '#dfe9e4' }), Bx, .88, Bz + Bh * .36, tray, 0);
    const back = box(w, .22, h, M.shell, 0, 1.12, 0, tray, .1), s = screenOf(w * .93, h * .95), face = new T.Group(); face.position.set(tab ? 0 : w * .68, h * .46, tab ? -h * .2 : -h * .12); face.rotation.x = -.42; if (!tab) face.rotation.y = -.1; g.add(face);
    box(w, h, .3, M.dark, 0, 0, 0, face, .14); s.o.position.z = .17; face.add(s.o); const P = (x, z, y = 1.2) => [X + x, y, Z + z];
    return { g, s, fit: tab ? 1.3 : 1.16, die: [die], tiles: tl, charge: [ch, Bw * .86, Bx], cover: back, chip: P(cx0, cz), look: tab ? [[0, h * .24, 1], [-6, h * 1.95, h * 2.75]] : [[0, h * .24, 0], [-4, h * 1.62, h * 1.9]], tags: { gpu: P(cx0, cz), battery: P(Bx, Bz) }, names: { gpu: 'Processor and GPU' } };
  }
  function desktop(tv) {
    const g = new T.Group(), w = tv ? 46 : 27, h = tv ? 26 : 16, sx = tv ? 0 : -9, s = screenOf(w * .97, h * .95); box(w, h, .8, M.dark, sx, h / 2 + 4, -4, g, .2); s.o.position.set(sx, h / 2 + 4, -3.58); g.add(s.o);
    if (tv) for (const x of [-15, 15]) box(1.2, 4.4, 6, M.shell, x, 2.1, -4, g, .2); else { box(2.2, 6, .8, M.shell, sx, 3.5, -4.6, g, .2); box(10, .4, 7, M.shell, sx, .2, -4, g, .15); box(17, .7, 5.6, M.shell, sx, .4, 6, g, .2); const k = new T.InstancedMesh(new T.BoxGeometry(.92, .35, .9), M.key, 64); for (let i = 0; i < 64; i++) { m4.makeTranslation(sx - 7.6 + (i % 16) * 1.013, .9, 4.4 + Math.floor(i / 16) * 1.05); k.setMatrixAt(i, m4); } k.castShadow = true; g.add(k); }
    if (tv) return { g, s, look: [[0, 15, -4], [-14, 26, 66]], chip: [0, 15, -4], tags: {}, names: {} };
    // tower with the side panel off, board facing the viewer
    const t = new T.Group(); t.position.set(14.5, 0, -3); t.rotation.y = -.3; g.add(t); const H = 21, D = 19; box(D, .5, 9, M.shell, 0, .5, 0, t, .1); box(D, .5, 9, M.shell, 0, H, 0, t, .1); box(D, H, .4, M.shell, 0, H / 2 + .3, -4.4, t, .1); for (const x of [-D / 2, D / 2]) box(.4, H, 9, M.shell, x, H / 2 + .3, 0, t, .1);
    box(13, 13.5, .25, M.pcb, -2, 13, -4, t, 0); const cop = mat('#9aa5a2', { metalness: .8, roughness: .35 }), die = cop.clone(), gd = cop.clone();
    box(4.6, 4.6, 2.4, die, -2.2, 16, -2.6, t, .1); const fan = (x, y, z, r, p) => { const o = new T.Group(); o.position.set(x, y, z); o.rotation.x = Math.PI / 2; p.add(o); const rim = new T.Mesh(new T.TorusGeometry(r, .16, 8, 40), M.dark); rim.rotation.x = Math.PI / 2; o.add(rim); const sp = new T.Group(); o.add(sp); const hub = new T.Mesh(new T.CylinderGeometry(r * .3, r * .3, .4, 24), M.dark); sp.add(hub); for (let i = 0; i < 9; i++) { const b = new T.Mesh(new T.BoxGeometry(r * .68, .06, r * .34), mat('#5a6466')), a = i / 9 * Math.PI * 2; b.position.set(Math.cos(a) * r * .62, 0, Math.sin(a) * r * .62); b.rotation.set(.5, -a, 0, 'YXZ'); sp.add(b); } return sp; };
    const f0 = fan(-2.2, 16, -1.2, 2.1, t); for (let i = 0; i < 4; i++) box(.35, 5.6, 1.4, i % 2 ? M.key : M.chip, 2.1 + i * .75, 16.2, -3.2, t, .04);
    box(14, 3.6, 4.4, M.dark, -1.2, 9.4, -1.4, t, .25); box(13.2, 2.9, .2, gd, -1.2, 9.4, .85, t, .05); const f1 = fan(-4.6, 9.4, 1.15, 1.35, t), f2 = fan(1.8, 9.4, 1.15, 1.35, t); const tl = grid(t, 0, 0, 0, 12, 1, .9); tl.position.set(-1.2, 7.35, .95);
    box(D - .8, 5, 8, M.dark, 0, 3.4, -.2, t, .15); box(4.4, .9, 6, mat('#1c3f4a'), 6, 7.2, -1, t, .1); const glass = box(D, H, .15, new T.MeshStandardMaterial({ color: '#1a2a2a', transparent: true, opacity: .55, roughness: .1 }), 0, H / 2 + .3, 4.5, t, 0); t.updateMatrix();
    const P = (x, y, z) => new T.Vector3(x, y, z).applyMatrix4(t.matrix).toArray();
    return { g, s, die: [die], gdie: [gd], tiles: tl, cover: glass, rot: [f0, f1, f2], chip: P(-1.2, 9.4, 1), look: [[2.5, 9, -2], [-9, 27, 64]], near: [3, 5, 22], tags: { gpu: P(-1.2, 11.8, 1), cpu: P(-2.2, 18.8, -1), ram: P(4.6, 14.6, -2), disk: P(6.2, 7.6, 2) }, names: {} };
  }
  const MAKE = { phone: () => slate(9, 18.5), tablet: () => slate(27, 18.5, true), desktop: () => desktop(false), tv: () => desktop(true) }; let model = MODELS.laptop, kind = 'laptop';
  function setModel(k) { if (k === kind || !(k === 'laptop' || MAKE[k])) return; if (!MODELS[k]) { MODELS[k] = MAKE[k](); S.add(MODELS[k].g); } model.g.visible = false; model = MODELS[k]; model.g.visible = true; kind = k; view = 'laptop'; closed = false; $('vLaptop').textContent = `Whole ${{ laptop: 'laptop', phone: 'phone', tablet: 'tablet', desktop: 'PC', tv: 'TV' }[k]}`; $('vGpu').hidden = $('vLid').hidden = k === 'tv'; aim(true); press(); }

  // labels are real buttons over the model
  const TAG = { gpu: [G[0], 1.8, G[1]], cpu: [C[0], 1.8, C[1]], fan0: [-12.5, 1.6, -6.5], fan1: [12.5, 1.6, -6.5], ram: [-4.2, 1.2, 2.2], disk: [5.2, 1.2, 2.2], battery: [0, 1.4, 7.4] }, tags = {};
  for (const k in TAG) { const b = document.createElement('button'); b.className = 'tag'; b.onclick = () => choose(k.startsWith('fan') ? 'cooling' : k); host.append(b); tags[k] = b; }
  const ctl = new T.OrbitControls(cam, R.domElement); Object.assign(ctl, { enableDamping: true, enablePan: false, enableZoom: matchMedia('(pointer:fine)').matches, minDistance: 14, maxDistance: 160, maxPolarAngle: 1.45 }); if (matchMedia('(pointer:coarse)').matches) R.domElement.style.touchAction = 'pan-y'; // a finger must still scroll the page
  let view = 'laptop', closed = false, W = 1, H = 1, fly = 0; const goal = { p: new T.Vector3(), t: new T.Vector3() };
  function aim(now) {
    const k = Math.max(1, (model.fit || 1.25) / (W / H));
    if (model.look) { const near = view === 'gpu', [t, p] = model.look; goal.t.set(...(near ? model.chip : t)); if (near) { const n = model.near || [-3, 13, 9]; goal.p.set(model.chip[0] + n[0], model.chip[1] + n[1] * k, model.chip[2] + n[2] * k); } else goal.p.set(p[0] * k, t[1] + (p[1] - t[1]) * k, p[2] * k); }
    else if (view === 'gpu') { goal.t.set(G[0], 1.4, G[1]); goal.p.set(G[0] - 4, 15 * k, G[1] + 11 * k); }
    else { const sx = W / H > 1.3 ? -4 : 0; goal.t.set(0, 7.6, -4); goal.p.set(-15 * k, 57 * k, 59 * k); }
    if (now || still) { cam.position.copy(goal.p); ctl.target.copy(goal.t); fly = 0; sway = 0; } else fly = 1;
  }
  const size = new ResizeObserver(() => { W = host.clientWidth; H = host.clientHeight; if (!W || !H) return; R.setSize(W, H); cam.aspect = W / H; W > 900 ? cam.setViewOffset(W, H, -W * .08, 0, W, H) : cam.setViewOffset(W, H, 0, -H * .055, W, H); cam.updateProjectionMatrix(); aim(true); }); size.observe(host);
  ctl.addEventListener('start', () => fly = 0);
  const $ = i => document.getElementById(i), press = () => { $('vLaptop').setAttribute('aria-pressed', view === 'laptop'); $('vGpu').setAttribute('aria-pressed', view === 'gpu'); $('vLid').textContent = closed ? 'Open it up' : 'Close it up'; $('vLid').setAttribute('aria-pressed', closed); };
  $('vLaptop').onclick = () => { view = 'laptop'; aim(); press(); }; $('vGpu').onclick = () => { view = 'gpu'; closed = false; aim(); press(); };
  $('vLid').onclick = () => { closed = !closed; if (closed) view = 'laptop'; aim(); press(); };

  // soft halo over a hot chip
  const hc = document.createElement('canvas'); hc.width = hc.height = 128; { const x = hc.getContext('2d'), g = x.createRadialGradient(64, 64, 4, 64, 64, 64); g.addColorStop(0, '#fff'); g.addColorStop(.35, '#ffffff88'); g.addColorStop(1, '#fff0'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }
  const halos = [G, C].map(([x, z]) => { const o = new T.Mesh(new T.PlaneGeometry(11, 11), new T.MeshBasicMaterial({ map: new T.CanvasTexture(hc), transparent: true, depthWrite: false, toneMapped: false, opacity: 0 })); o.rotation.x = -Math.PI / 2; o.position.set(x, 1.95, z); root.add(o); return o; });
  let touched = false, sway = 0; const UP = new T.Vector3(0, 1, 0); ctl.addEventListener('start', () => touched = true);
  let st = null, sig = [], lastMode = ''; const now = { gpu: 45, cpu: 45, lift: 0, deck: 0, rpm: [0, 0], util: 0 }, tc = new T.Color(), bad = {};
  const rpmText = f => f.rpm == null ? 'Fan' : `${Math.round(f.rpm).toLocaleString('en')} rpm`;
  function update(s) {
    setModel(s.kind || 'laptop'); st = s; const g = s.s.gpu || {}, c = s.s.cpu, b = s.s.battery, F = s.s.fans;
    const t = v => v == null ? '' : ` ${Math.round(v)}°`;
    tags.gpu.textContent = `GPU${t(g.temp)}`; tags.cpu.textContent = `CPU${t(c.temp)}`;
    tags.fan0.textContent = F[0] ? rpmText(F[0]) : 'Fan'; tags.fan1.textContent = F[1] ? rpmText(F[1]) : 'Fan';
    tags.ram.textContent = s.s.ram ? `Memory ${Math.round(s.s.ram.used / s.s.ram.total * 100)}%` : 'Memory'; tags.disk.textContent = 'Drive'; tags.battery.textContent = b?.pct != null ? `Battery ${Math.round(b.pct)}%` : 'Battery';
    for (const k in bad) delete bad[k]; for (const f of s.faults) if (f.level !== 'note') bad[f.asset] = 1;
    const stopped = F.findIndex(f => f.rpm != null && f.rpm < 200), fanFault = s.faults.some(f => f.key === 'fan');
    for (const k in tags) tags[k].classList.toggle('bad', k.startsWith('fan') ? (fanFault ? +k[3] === stopped : !!bad.cooling) : !!bad[k]);
    const pct = b?.pct != null ? b.pct / 100 : 0; charge.visible = pct > 0; charge.scale.x = Math.max(.01, 28 * pct); charge.position.x = -14 + 14 * pct;
    if (model.names?.gpu) tags.gpu.textContent = model.names.gpu; if (model.charge) { const [o, len, x] = model.charge; o.visible = pct > 0; o.scale.x = Math.max(.01, len * pct); o.position.x = x - len * (1 - pct) / 2; }
    if (s.mode !== lastMode) { sig = []; lastMode = s.mode; } sig.push([g.temp, c.temp]); if (sig.length > 120) sig.shift(); paint(s);
  }
  function paint(s) {
    if (model.s) return paintOther(s);
    cx.fillStyle = '#0c1f1d'; cx.fillRect(0, 0, 768, 480); cx.textBaseline = 'alphabetic'; const g = s.s.gpu || {};
    if (s.mode === 'device') {
      cx.fillStyle = '#a9c4bd'; cx.font = '400 34px Barlow,sans-serif'; cx.fillText(s.info.device, 40, 74); cx.fillStyle = '#fff'; cx.font = '600 62px Barlow,sans-serif';
      let line = '', y = 160; for (const w of (g.name || 'GPU name hidden by the browser').split(' ')) { if (cx.measureText(line + w).width > 680 && line) { cx.fillText(line, 40, y); y += 70; line = ''; } line += w + ' '; } cx.fillText(line, 40, y);
      cx.font = '400 34px Barlow,sans-serif'; [['GPU test', g.util], ['Processor test', s.s.cpu.util]].forEach(([n, u], i) => { const Y = 372 + i * 58; cx.fillStyle = '#a9c4bd'; cx.fillText(n, 40, Y); cx.fillStyle = '#1d3a36'; cx.fillRect(270, Y - 20, 456, 14); cx.fillStyle = '#ffd35c'; cx.fillRect(270, Y - 20, 4.56 * (u || 0), 14); });
      tex.needsUpdate = true; return;
    }
    [['GPU', g.temp, g.util, 40], ['CPU', s.s.cpu.temp, s.s.cpu.util, 404]].forEach(([n, t, u, x], i) => {
      cx.fillStyle = '#a9c4bd'; cx.font = '400 34px Barlow,sans-serif'; cx.fillText(n, x, 66); cx.fillStyle = t == null ? '#a9c4bd' : '#' + heat(t, tc).getHexString(); cx.font = '600 112px Barlow,sans-serif'; cx.fillText(t == null ? '–' : `${Math.round(t)}°`, x, 170);
      cx.fillStyle = '#1d3a36'; cx.fillRect(x, 196, 324, 14); cx.fillStyle = '#dfe9e4'; cx.fillRect(x, 196, 3.24 * (u || 0), 14);
      cx.strokeStyle = i ? '#8fb8a8' : '#f0873a'; cx.lineWidth = 5; cx.beginPath(); let up = 1; sig.forEach((p, j) => { if (p[i] == null) { up = 1; return; } const X = 40 + j / 119 * 688, Y = 440 - (Math.min(100, Math.max(30, p[i])) - 30) / 70 * 190; up ? cx.moveTo(X, Y) : cx.lineTo(X, Y); up = 0; }); cx.stroke();
    }); tex.needsUpdate = true;
  }
  // the same readings on a screen of any shape
  function paintOther(s) {
    const { c, t: tx } = model.s, x = c.getContext('2d'), W = c.width, H = c.height, tall = H > W, u = tall ? W / 420 : H / 480, g = s.s.gpu || {}, p = 34 * u; x.fillStyle = '#0c1f1d'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#a9c4bd'; x.font = `400 ${26 * u}px Barlow,sans-serif`; x.fillText(s.info.config?.device || s.info.device || '', p, 74 * u); x.fillStyle = '#fff'; const f = (tall ? 46 : 54) * u; x.font = `600 ${f}px Barlow,sans-serif`; let l = '', y = 140 * u;
    for (const w of (g.name || 'GPU name hidden').split(' ')) { if (l && x.measureText(l + w).width > W - 2 * p) { x.fillText(l, p, y); y += f * 1.12; l = ''; } l += w + ' '; } x.fillText(l, p, y); y = Math.max(y + 80 * u, H - (tall ? 250 : 170) * u);
    [['GPU', g.temp, g.util], ['Processor', s.s.cpu.temp, s.s.cpu.util]].forEach(([n, t, v], i) => { const Y = y + i * (tall ? 96 : 66) * u; x.fillStyle = '#a9c4bd'; x.font = `400 ${26 * u}px Barlow,sans-serif`; x.fillText(n + (t != null ? `  ${Math.round(t)} °C` : ' test'), p, Y); x.fillStyle = '#1d3a36'; x.fillRect(p, Y + 14 * u, W - 2 * p, 12 * u); x.fillStyle = t != null ? '#' + heat(t, tc).getHexString() : '#ffd35c'; x.fillRect(p, Y + 14 * u, (W - 2 * p) * (v || 0) / 100, 12 * u); }); tx.needsUpdate = true;
  }
  document.fonts?.ready.then(() => st && paint(st));
  const v = new T.Vector3(), airC = new T.Color(); let last = performance.now(), hidden = false;
  const seen = new IntersectionObserver(e => hidden = !e[0].isIntersecting); seen.observe(host);
  function draw(ms) {
    requestAnimationFrame(draw); const dt = Math.min(1, (ms - last) / 1000);
    if (hidden || document.hidden || dt < (st?.busy ? 1 / 2 : 1 / 40)) return; last = ms; const e = 1 - Math.exp(-dt * 3);
    if (st) {
      const g = st.s.gpu || {}, F = st.s.fans; now.gpu += ((g.temp ?? 45) - now.gpu) * e; now.cpu += ((st.s.cpu.temp ?? 45) - now.cpu) * e; now.util += ((g.util || 0) - now.util) * e;
      heat(g.temp == null ? null : now.gpu, gpuDie.color); heat(st.s.cpu.temp == null ? null : now.cpu, cpuDie.color);
      const avg = (now.gpu + now.cpu) / 2; const kg = g.temp == null ? 0 : 1, kc = st.s.cpu.temp == null ? 0 : 1, ka = Math.max(kg, kc); const bare = '#9aa5a2'; plateG.color.set(kg ? '#b87333' : bare).lerp(heat(now.gpu, tc), .7 * kg); plateC.color.set(kc ? '#b87333' : bare).lerp(heat(now.cpu, tc), .7 * kc); pipe.color.set(ka ? '#b87333' : bare).lerp(heat(avg - 6, tc), .6 * ka); finM.color.set(ka ? '#c4a183' : bare).lerp(heat(avg - 14, tc), .55 * ka); vram.color.set('#17191b').lerp(heat(now.gpu - 5, tc), .25 * kg);
      halos.forEach((o, i) => { const t = i ? now.cpu : now.gpu, on = (i ? kc : kg) && view !== 'gpu' ? Math.max(0, Math.min(1, (t - 62) / 26)) : 0; o.material.opacity = on * (.42 + (still ? 0 : Math.sin(ms / 420) * .1)); heat(t, o.material.color); });
      const lit = now.util / 100 * NX * NZ; const cold = g.temp == null; order.forEach((i, r) => tiles.setColorAt(i, r < lit ? cold ? tc.set('#ffd35c') : tc.set('#fff3c9').lerp(heat(now.gpu, airC), .3) : cold ? tc.set('#3a4644') : heat(now.gpu, tc).multiplyScalar(.35))); tiles.instanceColor.needsUpdate = true;
      [0, 1].forEach(i => { const want = F[i]?.rpm ?? (F.length || (g.temp == null && st.s.cpu.temp == null) ? 0 : Math.max(0, avg - 40) * 90); now.rpm[i] += (want - now.rpm[i]) * e; if (!still) rotors[i].rotation.y -= dt * now.rpm[i] / 420; });
      heat(avg - 12, airC); air.material.color.copy(airC).lerp(tc.set('#fff'), .45);
      ap.forEach((p, i) => { const sp = now.rpm[p.f] / 5000; if (!still) p.z = (p.z + dt * sp * 11) % 9; const L = Math.min(1.6, sp * 1.8) * (1 - p.z / 10); m4.makeScale(1, 1, Math.max(.0001, L)); m4.setPosition(p.x, p.y, -11.6 - p.z); air.setMatrixAt(i, m4); }); air.instanceMatrix.needsUpdate = true;
    }
    if (st && model.die) {
      const g = st.s.gpu || {}, c = st.s.cpu, cold = g.temp == null; for (const m of model.die) heat(c.temp == null ? null : now.cpu, m.color); for (const m of model.gdie || []) heat(cold ? null : now.gpu, m.color);
      const n = model.tiles.count, l = Math.max(now.util, model.gdie ? 0 : c.util || 0) / 100 * n; for (let i = 0; i < n; i++) model.tiles.setColorAt(i, (n > 60 ? i * 37 % n : i) < l ? tc.set('#ffd35c') : tc.set('#3a4644')); model.tiles.instanceColor.needsUpdate = true;
      model.cover.position[model.gdie ? 'z' : 'y'] = (model.gdie ? 4.5 : 1.12) + (1 - now.deck) * 13; model.cover.visible = now.deck > .04;
      if (!still) (model.rot || []).forEach((r, i) => r.rotation.y -= dt * (st.s.fans[Math.min(i, 1)]?.rpm ? 6 : cold ? 0 : 5));
    }
    now.lift += ((view === 'gpu' ? 1 : 0) - now.lift) * (still ? 1 : e); sink.position.y = now.lift * 9; sink.position.z = -now.lift * 9; sink.visible = now.lift < .93;
    now.deck += ((closed ? 1 : 0) - now.deck) * (still ? 1 : e); deck.visible = now.deck > .04; deck.position.y = (1 - now.deck) * 13;
    if (fly) { cam.position.lerp(goal.p, e); ctl.target.lerp(goal.t, e); if (cam.position.distanceTo(goal.p) < .05) fly = 0; }
    if (!touched && !still && !fly && view === 'laptop' && !st?.busy) { const a = Math.sin(ms * .00025) * .13, d = a - sway; sway = a; cam.position.sub(ctl.target).applyAxisAngle(UP, d).add(ctl.target); } // slow drift until someone takes hold
    ctl.update(); R.render(S, cam);
    for (const k in TAG) { const at = model.tags ? model.tags[k] : TAG[k]; if (!at) { tags[k].hidden = true; continue; } v.set(...at).project(cam); const X = (v.x + 1) / 2 * W, Y = (1 - v.y) / 2 * H, tg = tags[k]; const off = X < 10 || X > W - 10 || Y < 14 || Y > H - 70 || (closed && now.deck > .5) || (W < 560 && /fan|ram|disk/.test(k) && !tg.classList.contains('bad')) || (view === 'gpu' && k !== 'gpu'); tg.hidden = off; if (!off) { tg._w = tg._w && tg._n === tg.textContent ? tg._w : tg.offsetWidth; tg._n = tg.textContent; tg.style.transform = `translate(${Math.max(4, Math.min(W - tg._w - 4, X - tg._w / 2)).toFixed(1)}px,${(Y - (k === 'gpu' && view === 'gpu' ? (model.look ? model.gdie ? 40 : 120 : 130) : 40)).toFixed(1)}px)`; } }
  }
  aim(true); press(); requestAnimationFrame(draw);
  return { update };
}
