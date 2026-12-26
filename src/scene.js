// The 3D world: table, MENACE cabinet, matchboxes, board, bowls, marbles. Units are centimetres.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { anim, ease } from './anim.js';
import { Container, MARBLE_R, STEP } from './physics.js';
import { PATTERNS } from './patterns.js';
import { marbleSwatch } from './swatches.js';
import { drawBoard, INK } from './draw2d.js';
import { boxState, FULL_AT, sampleCounts } from './engine.js';

export const BOX = { W: 3.6, H: 2.0, L: 5.4, t: 0.07 };
const TRAY = { W: BOX.W - 2 * BOX.t - 0.03, H: BOX.H - 2 * BOX.t - 0.03, L: BOX.L - 0.1, t: 0.06 };
const PITCH_X = BOX.W + 0.12, PITCH_Y = BOX.H + 0.1;
const CAB_FRONT_Z = -20;
const COLS = 20;
export const BOARD = { x: 0, z: 14, size: 21, cell: 6.6, top: 1.1 };
export const VISIBLE_CAP = FULL_AT; // max marbles physically shown per tray (beyond this the tray shows a proportional sample)

// ---------------------------------------------------------------- textures
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

// Wood, kraft-paper and bead textures are drawn once by `npm run bake` (src/texturegen.js) and
// shipped as images. loadTextures() starts every download and hands back the textures at once, still
// empty, so the scene can be built and its shaders compiled while the images arrive. Each image is
// sent to the GPU as soon as it lands (once the World has a renderer), spreading that cost out.
const BAKED = import.meta.glob(['./textures/*.webp', '!./textures/swatch*.webp'], { eager: true, query: '?url', import: 'default' });
const textures = {};
let upload = null; // renderer.initTexture, once there is a renderer
const landed = []; // images that arrived before that
export function loadTextures() {
  const loader = new THREE.TextureLoader();
  return Promise.all(Object.entries(BAKED).map(([file, url]) => new Promise((resolve, reject) => {
    const t = loader.load(url, () => { if (upload) upload(t); else landed.push(t); resolve(); }, undefined,
      () => reject(new Error(`could not load ${url}`)));
    textures[file.slice('./textures/'.length, -'.webp'.length)] = t;
  })));
}
function uploadTexturesWith(renderer) {
  upload = (t) => renderer.initTexture(t);
  landed.splice(0).forEach(upload);
}
// a loaded texture, set up as colour (sRGB) or data (bump/roughness), tiling or not
function baked(name, { srgb = true, repeat = false, anisotropy = 1 } = {}) {
  const t = textures[name];
  if (!t) throw new Error(`missing baked texture ${name}; run npm run bake`);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  return t;
}
const wood = (name) => baked(`wood-${name}`, { repeat: true, anisotropy: 8 });
const kraft = (name) => baked(`kraft-${name}`, { repeat: true });

// End label of a box: mini drawing + number + bead count. Shared by the cabinet atlas and models.
// The label changes character with the box's state so it reads at a glance, without relying on colour:
// empty boxes go dark and hatched, one-pattern boxes show that bead large, full boxes get a heavy
// striped band and a bead pile.
export function drawEndLabel(ctx, x, y, w, h, box, total, opts = {}) {
  const state = boxState(box);
  const full = total >= FULL_AT; // a heavy black border means "full" (a one-pattern box can be full too)
  ctx.save(); ctx.translate(x, y);
  ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
  const dark = state === 'empty';
  ctx.fillStyle = dark ? '#26211d' : '#efe4cc';
  ctx.fillRect(0, 0, w, h);
  if (dark) {
    // diagonal hatching = "nothing left"
    ctx.strokeStyle = 'rgba(255,240,220,.13)'; ctx.lineWidth = h * 0.05;
    ctx.beginPath();
    for (let i = -h; i < w; i += h * 0.2) { ctx.moveTo(i, h); ctx.lineTo(i + h, 0); }
    ctx.stroke();
  }
  const ink = dark ? '#e9dcc4' : INK;
  ctx.strokeStyle = full ? INK : dark ? 'rgba(255,240,220,.4)' : 'rgba(60,40,20,.35)';
  ctx.lineWidth = full ? h * 0.08 : 2;
  ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
  const bs = h * 0.8, pad = h * 0.1;
  drawBoard(ctx, pad, pad, bs, box.board, { ink });
  ctx.fillStyle = ink; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
  const rx = w - h * 0.11, room = rx - (pad + bs + h * 0.06); // text never reaches the drawing
  // draw text at the given size, shrinking it if it would not fit in `max` pixels
  const fit = (text, wt, k, tx, ty, max = room) => {
    let px = Math.round(h * k);
    ctx.font = `${wt} ${px}px ui-sans-serif, system-ui, sans-serif`;
    const tw = ctx.measureText(text).width;
    if (tw > max) { px = Math.floor(px * max / tw); ctx.font = `${wt} ${px}px ui-sans-serif, system-ui, sans-serif`; }
    ctx.fillText(text, tx, ty);
  };
  const count = full ? 'FULL · ' + total : total + ' ●';
  if (state === 'single') {
    // MENACE has settled on one move: number, that bead large, then the count
    const only = box.moves.find((m) => box.beads[m] > 0);
    fit('#' + (box.id + 1), 700, 0.26, rx, h * 0.31);
    const d = Math.min(h * 0.4, room), cx = rx - room / 2;
    ctx.drawImage(marbleSwatch(only, 128), cx - d / 2, h * 0.37, d, d);
    ctx.textAlign = 'center';
    fit(count, full ? 800 : 600, 0.18, cx, h * 0.92);
  } else if (state === 'empty') {
    fit('#' + (box.id + 1), 700, 0.3, rx, h * 0.4);
    fit('EMPTY', 800, 0.24, rx, h * 0.82);
  } else {
    fit('#' + (box.id + 1), 700, 0.34, rx, h * 0.44);
    if (!full) ctx.fillStyle = '#5b4630';
    fit(count, full ? 800 : 600, full ? 0.22 : 0.25, rx, h * 0.84);
  }
  if (opts.unreachable) {
    // washed out, like a box nobody takes off the shelf any more, with a dashed outline
    ctx.fillStyle = dark ? 'rgba(38,33,29,.62)' : 'rgba(239,228,204,.7)';
    ctx.fillRect(0, 0, w, h);
    ctx.setLineDash([h * 0.1, h * 0.07]); ctx.lineWidth = h * 0.04;
    ctx.strokeStyle = dark ? 'rgba(233,220,196,.5)' : 'rgba(42,33,24,.55)';
    ctx.strokeRect(h * 0.05, h * 0.05, w - h * 0.1, h - h * 0.1);
    ctx.setLineDash([]);
  }
  ctx.restore();
}

// ---------------------------------------------------------------- marbles
class MarbleSystem {
  constructor(scene, cap = 700) {
    this.list = [];
    this.meshes = PATTERNS.map((p, i) => {
      const tex = (k, srgb) => baked(`bead${i}-${k}`, { srgb, anisotropy: 8 });
      const mat = new THREE.MeshPhysicalMaterial({
        map: tex('color', true), bumpMap: tex('bump', false), bumpScale: 1.6,
        roughnessMap: tex('rough', false), roughness: 1, metalness: 0,
        clearcoat: 1, clearcoatRoughness: 0.07, sheen: 0, specularIntensity: 0.6,
      });
      const geo = new THREE.SphereGeometry(MARBLE_R, 32, 20);
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.castShadow = m.receiveShadow = true;
      m.count = 0; m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(m);
      return m;
    });
    this.material = this.meshes.map((m) => m.material);
    this._m = new THREE.Matrix4(); this._p = new THREE.Vector3(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3();
    this._cq = new THREE.Quaternion();
  }
  create(pattern) {
    const e = { pattern, container: null, pos: new THREE.Vector3(), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, 0)), scale: 1, visible: true };
    this.list.push(e);
    return e;
  }
  destroy(e) { if (e.container) e.container.remove(e); const i = this.list.indexOf(e); if (i >= 0) this.list.splice(i, 1); }
  // world position of an entity (whether in a container or free)
  worldPos(e, out = new THREE.Vector3()) {
    if (!e.container) return out.copy(e.pos);
    return out.set(e.x, e.y, e.z).applyMatrix4(e.container.obj.matrixWorld);
  }
  worldQuat(e, out = new THREE.Quaternion()) {
    if (!e.container) return out.copy(e.q);
    return e.container.obj.getWorldQuaternion(out).multiply(e.q);
  }
  // detach from container into free world space
  detach(e) {
    if (!e.container) return;
    this.worldPos(e, e.pos); const q = this.worldQuat(e); e.container.remove(e); e.q = q;
  }
  sync() {
    const counts = new Array(9).fill(0);
    this.byMesh = [[], [], [], [], [], [], [], [], []];
    for (const e of this.list) {
      if (!e.visible) continue;
      const mesh = this.meshes[e.pattern];
      if (e.container) {
        this._p.set(e.x, e.y, e.z).applyMatrix4(e.container.obj.matrixWorld);
        e.container.obj.getWorldQuaternion(this._cq);
        this._q.copy(this._cq).multiply(e.q);
      } else { this._p.copy(e.pos); this._q.copy(e.q); }
      this._s.setScalar(e.scale);
      this._m.compose(this._p, this._q, this._s);
      this.byMesh[e.pattern][counts[e.pattern]] = e;
      mesh.setMatrixAt(counts[e.pattern]++, this._m);
    }
    this.meshes.forEach((m, i) => { m.count = counts[i]; m.instanceMatrix.needsUpdate = true; });
  }
}

// ---------------------------------------------------------------- matchbox model
class MatchboxModel {
  constructor(world) {
    this.world = world;
    const g = (this.group = new THREE.Group());
    const sleeveMat = world.mats.sleeve, trayMat = world.mats.tray;
    const add = (parent, geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
    const { W, H, L, t } = BOX;
    add(g, new THREE.BoxGeometry(W, t, L), sleeveMat, 0, t / 2, 0);
    add(g, new THREE.BoxGeometry(W, t, L), sleeveMat, 0, H - t / 2, 0);
    add(g, new THREE.BoxGeometry(t, H, L), sleeveMat, -W / 2 + t / 2, H / 2, 0);
    add(g, new THREE.BoxGeometry(t, H, L), sleeveMat, W / 2 - t / 2, H / 2, 0);
    // top label
    this.topCanvas = canvas(360, 540);
    this.topTex = new THREE.CanvasTexture(this.topCanvas); this.topTex.colorSpace = THREE.SRGBColorSpace; this.topTex.anisotropy = 8;
    const top = add(g, new THREE.PlaneGeometry(W * 0.92, L * 0.94), new THREE.MeshStandardMaterial({ map: this.topTex, roughness: 0.8 }), 0, H + 0.003, 0);
    top.rotation.x = -Math.PI / 2; top.castShadow = false;
    // tray
    const tr = (this.tray = new THREE.Group());
    tr.position.y = t + 0.004;
    g.add(tr);
    const T = TRAY;
    add(tr, new THREE.BoxGeometry(T.W, T.t, T.L), trayMat, 0, T.t / 2, 0);
    add(tr, new THREE.BoxGeometry(T.t, T.H, T.L), trayMat, -T.W / 2 + T.t / 2, T.H / 2, 0);
    add(tr, new THREE.BoxGeometry(T.t, T.H, T.L), trayMat, T.W / 2 - T.t / 2, T.H / 2, 0);
    add(tr, new THREE.BoxGeometry(T.W, T.H, T.t), trayMat, 0, T.H / 2, -T.L / 2 + T.t / 2);
    add(tr, new THREE.BoxGeometry(T.W, T.H, T.t), trayMat, 0, T.H / 2, T.L / 2 - T.t / 2);
    this.endCanvas = canvas(360, 200);
    this.endTex = new THREE.CanvasTexture(this.endCanvas); this.endTex.colorSpace = THREE.SRGBColorSpace; this.endTex.anisotropy = 8;
    const end = add(tr, new THREE.PlaneGeometry(T.W * 0.98, T.H * 0.96), new THREE.MeshStandardMaterial({ map: this.endTex, roughness: 0.8 }), 0, T.H / 2, T.L / 2 + 0.004);
    end.castShadow = false;
    this.container = new Container(tr, { type: 'box', w: T.W - 2 * T.t, l: T.L - 2 * T.t, floor: T.t });
    this.container.frozen = true;
    world.containers.push(this.container);
    // glow ring under box when active
    this.box = null;
    g.visible = false;
    world.scene.add(g);
  }
  setBox(box, total) {
    this.box = box;
    const c = this.topCanvas, ctx = c.getContext('2d');
    ctx.fillStyle = '#efe4cc'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = 'rgba(60,40,20,.4)'; ctx.lineWidth = 6; ctx.strokeRect(10, 10, c.width - 20, c.height - 20);
    ctx.fillStyle = INK; ctx.textAlign = 'center';
    ctx.font = '800 54px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('#' + (box.id + 1), c.width / 2, 78);
    ctx.font = '600 26px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(`MENACE · move ${box.turn}`, c.width / 2, 116);
    drawBoard(ctx, 40, 150, 280, box.board, { beads: box.moves });
    ctx.font = '500 22px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('bead = square in this drawing', c.width / 2, 490);
    this.topTex.needsUpdate = true;
    this.updateEnd(total);
  }
  updateEnd(total) {
    const ctx = this.endCanvas.getContext('2d');
    drawEndLabel(ctx, 0, 0, this.endCanvas.width, this.endCanvas.height, this.box, total, { unreachable: this.world.unreachable.has(this.box.id) });
    this.endTex.needsUpdate = true;
  }
  marbles() { return this.container.items; }
  setOpen(k) { this.tray.position.z = k * (BOX.L * 0.66); }
  async open(dur = 0.6) {
    const z0 = this.tray.position.z, z1 = BOX.L * 0.66;
    await anim.tween(dur, (e) => (this.tray.position.z = z0 + (z1 - z0) * e), ease.inOut);
    this.container.frozen = false; this.container.wake();
  }
  async close(dur = 0.5) {
    this.container.frozen = true;
    const z0 = this.tray.position.z;
    await anim.tween(dur, (e) => (this.tray.position.z = z0 * (1 - e)), ease.inOut);
  }
}

// ---------------------------------------------------------------- world
export class World {
  constructor(canvasEl, boxes) {
    this.boxes = boxes;
    this.unreachable = new Set(); // box ids MENACE can no longer reach (labels drawn washed out)
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;
    const s = (this.scene = new THREE.Scene());
    s.background = new THREE.Color('#15120f');
    s.fog = new THREE.Fog('#15120f', 160, 320);
    const pmrem = new THREE.PMREMGenerator(r);
    s.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.55;
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.5, 1200);
    this.camera.position.set(0, 58, 92);
    this.controls = new OrbitControls(this.camera, canvasEl);
    this.controls.target.set(0, 12, -4);
    this.controls.enableDamping = true;
    this.controls.minDistance = 8; this.controls.maxDistance = 190;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.containers = [];
    this.models = [];
    this.followCamera = true;
    this.ready = false; // set by boot() once textures and shaders are ready; nothing is drawn before

    this.mats = {
      sleeve: new THREE.MeshStandardMaterial({ map: kraft('sleeve'), roughness: 0.85 }),
      tray: new THREE.MeshStandardMaterial({ map: kraft('tray'), roughness: 0.9 }),
    };
    this.buildLights();
    this.buildTable();
    this.buildCabinet();
    this.buildBoard();
    this.buildBowls();
    this.marbles = new MarbleSystem(s);
    this.fillSupply();
    uploadTexturesWith(r); // every texture's options are set by now

    this.resize();
    window.addEventListener('resize', () => this.resize());
    // the panel's size decides the free area, and it changes as its contents are built or switched
    const panel = document.getElementById('panel');
    if (panel && window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(panel);
    this.last = performance.now();
    this.onFrame = [];
    const loop = (now) => {
      const elapsed = (now - this.last) / 1000; this.last = now;
      this.tick(Math.min(0.05, elapsed), Math.min(0.25, elapsed));
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  tick(dt, realDt = dt) {
    const sdt = anim.update(dt, realDt);
    this.stepPhysics(sdt);
    this.controls.update();
    this.onFrame.forEach((f) => f(dt));
    this.updateGlow(dt);
    this.marbles.sync();
    if (this.ready) this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const el = this.renderer.domElement, w = el.clientWidth, h = el.clientHeight;
    this.renderer.setSize(w, h, false);
    // The free rectangle is the part of the canvas not covered by the side panel (wide screens) or by
    // the bottom sheet plus the top bar and caption (narrow screens). The camera's centre is moved to
    // the middle of it, and go() pulls the camera back until each view fits inside it.
    const r = document.getElementById('panel')?.getBoundingClientRect();
    let x0 = 0, x1 = w, y0 = 0, y1 = h;
    if (r && r.width) {
      if (r.left > w * 0.4) x1 = r.left - 8;
      else if (r.top > h * 0.3) { y1 = r.top; y0 = Math.min(Math.round(h * 0.2), 168); }
    }
    const dx = Math.round((x0 + x1 - w) / 2), dy = Math.round((y0 + y1 - h) / 2);
    const fullW = w + 2 * Math.abs(dx), fullH = h + 2 * Math.abs(dy);
    const fw = Math.max(1, x1 - x0), fh = Math.max(1, y1 - y0);
    this.freeAspect = fw / fh;
    // views were framed for a full-height area about 1.15 wide per unit of height
    this.fitK = Math.min(4, Math.max(1, fullH / fh, (1.15 * fullH) / fw));
    // small screens frame views from further away, so let the user zoom out that far too
    if (this.controls) this.controls.maxDistance = 190 * this.fitK;
    if (this.scene?.fog) { this.scene.fog.near = 160 * this.fitK; this.scene.fog.far = 320 * this.fitK; }
    // the full (virtual) image must keep square pixels, so its own aspect is used
    this.camera.aspect = fullW / fullH;
    if (dx || dy) this.camera.setViewOffset(fullW, fullH, dx < 0 ? -2 * dx : 0, dy < 0 ? -2 * dy : 0, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  stepPhysics(sdt) {
    this.scene.updateMatrixWorld();
    for (const c of this.containers) c.track(sdt);
    // fixed-step accumulator: identical steps every time keep resting piles perfectly still
    this.physAcc = Math.min((this.physAcc || 0) + sdt, STEP * 10);
    while (this.physAcc >= STEP) {
      this.physAcc -= STEP;
      for (const c of this.containers) c.step(STEP);
    }
  }

  buildLights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#ffe9cf', '#2a2018', 0.35));
    const key = (this.key = new THREE.DirectionalLight('#fff1dd', 2.6));
    key.position.set(-38, 75, 48);
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 4096);
    const sc = key.shadow.camera; sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -45; sc.near = 10; sc.far = 220;
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 3;
    key.target.position.set(0, 0, 0);
    s.add(key, key.target);
    const rim = new THREE.DirectionalLight('#b9d3ff', 0.7);
    rim.position.set(45, 40, -60); s.add(rim);
    const fill = new THREE.PointLight('#ffcf9a', 900, 160, 2);
    fill.position.set(30, 35, 45); s.add(fill);
  }

  buildTable() {
    const tex = wood('table');
    tex.repeat.set(2, 1);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0 });
    const top = new THREE.Mesh(new RoundedBoxGeometry(190, 4, 110, 4, 1.2), mat);
    top.position.set(0, -2, -2); top.receiveShadow = true;
    this.scene.add(top);
    this.table = top;
  }

  buildCabinet() {
    const boxes = this.boxes;
    const sections = [0, 1, 2, 3].map((st) => boxes.filter((b) => b.stage === st));
    const shelf = 1.0;
    const rowsPer = sections.map((sec) => Math.ceil(sec.length / COLS));
    const totalH = rowsPer.reduce((a, n) => a + n * PITCH_Y, 0) + shelf * 3;
    const baseY = 2.2;
    this.slots = new Array(boxes.length);
    let yTop = baseY + totalH;
    const shelfYs = [];
    sections.forEach((sec, si) => {
      const rows = rowsPer[si];
      for (let i = 0; i < sec.length; i++) {
        const row = Math.floor(i / COLS), inRow = Math.min(COLS, sec.length - row * COLS), col = i % COLS;
        const x = (col - (inRow - 1) / 2) * PITCH_X;
        const y = yTop - (row + 1) * PITCH_Y + 0.05;
        this.slots[sec[i].id] = new THREE.Vector3(x, y, CAB_FRONT_Z - BOX.L / 2);
      }
      yTop -= rows * PITCH_Y;
      if (si < 3) { shelfYs.push(yTop - shelf / 2); yTop -= shelf; }
    });
    this.sectionTops = [];
    // frame
    const woodMat = new THREE.MeshStandardMaterial({ map: wood('cabinet'), roughness: 0.45 });
    const W = COLS * PITCH_X + 1.2, D = BOX.L + 1.4, side = 1.6;
    const cab = (this.cabinet = new THREE.Group());
    const addB = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, 0.25), woodMat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; cab.add(m); return m; };
    const zc = CAB_FRONT_Z - D / 2 + 0.4;
    addB(W + 2 * side, 1.6, D + 0.6, 0, baseY - 0.8, zc); // plinth
    addB(W + 2 * side, 1.4, D + 0.6, 0, baseY + totalH + 0.7, zc); // top
    addB(side, totalH, D, -W / 2 - side / 2, baseY + totalH / 2, zc);
    addB(side, totalH, D, W / 2 + side / 2, baseY + totalH / 2, zc);
    addB(W, totalH, 0.6, 0, baseY + totalH / 2, CAB_FRONT_Z - D + 0.6);
    shelfYs.forEach((y) => addB(W, shelf * 0.8, D, 0, y, zc));
    // engraved plaque on the top rail
    const pc = canvas(1024, 96), px = pc.getContext('2d');
    px.fillStyle = '#c9a45a'; px.fillRect(0, 0, 1024, 96);
    px.fillStyle = '#3a2a10'; px.font = '700 54px Georgia, serif'; px.textAlign = 'center'; px.textBaseline = 'middle';
    px.fillText('M · E · N · A · C · E', 512, 50);
    const ptex = new THREE.CanvasTexture(pc); ptex.colorSpace = THREE.SRGBColorSpace;
    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(22, 2.06), new THREE.MeshStandardMaterial({ map: ptex, metalness: 0.75, roughness: 0.32 }));
    plaque.position.set(0, baseY + totalH + 0.7, zc + (D + 0.6) / 2 + 0.01);
    cab.add(plaque);
    // section plaques on the left stile
    const secLabels = ['Move 1', 'Move 3', 'Move 5', 'Move 7'];
    let yy = baseY + totalH;
    sections.forEach((sec, si) => {
      const h = rowsPer[si] * PITCH_Y;
      const c = canvas(64, 256), x = c.getContext('2d');
      x.fillStyle = '#c9a45a'; x.fillRect(0, 0, 64, 256);
      x.save(); x.translate(32, 128); x.rotate(-Math.PI / 2);
      x.fillStyle = '#3a2a10'; x.font = '700 30px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(secLabels[si], 0, 0); x.restore();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const ph = Math.min(h - 0.3, 6.5);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.2, ph), new THREE.MeshStandardMaterial({ map: t, metalness: 0.75, roughness: 0.35 }));
      m.position.set(-W / 2 - side / 2, yy - h / 2, zc + D / 2 + 0.01);
      if (ph < 2.5) { m.scale.set(1, 1, 1); }
      cab.add(m);
      this.sectionTops.push(yy);
      yy -= h + shelf;
    });
    this.scene.add(cab);

    // instanced sleeves + end labels with an atlas
    const n = boxes.length;
    this.sleeves = new THREE.InstancedMesh(new THREE.BoxGeometry(BOX.W, BOX.H, BOX.L), this.mats.sleeve, n);
    this.sleeves.castShadow = this.sleeves.receiveShadow = true;
    const cellW = 180, cellH = 100, acols = 20, arows = Math.ceil(n / acols);
    this.atlas = canvas(cellW * acols, cellH * arows);
    this.atlasCell = { cellW, cellH, acols, arows };
    const atex = (this.atlasTex = new THREE.CanvasTexture(this.atlas));
    atex.colorSpace = THREE.SRGBColorSpace; atex.anisotropy = 8;
    const labelMat = new THREE.MeshStandardMaterial({ map: atex, roughness: 0.85 });
    labelMat.onBeforeCompile = (sh) => {
      sh.uniforms.atlasScale = { value: new THREE.Vector2(1 / acols, 1 / arows) };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 atlasOffset;\nuniform vec2 atlasScale;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv = vMapUv * atlasScale + atlasOffset;\n#endif');
    };
    const lg = new THREE.PlaneGeometry(BOX.W - 0.2, BOX.H - 0.2);
    const offs = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { offs[i * 2] = (i % acols) / acols; offs[i * 2 + 1] = 1 - (Math.floor(i / acols) + 1) / arows; }
    lg.setAttribute('atlasOffset', new THREE.InstancedBufferAttribute(offs, 2));
    this.labels = new THREE.InstancedMesh(lg, labelMat, n);
    this.hidden = new Set();
    // glow frames around box ends, for highlighting. Additive, so a black instance is invisible.
    const gc = canvas(256, 160), gx = gc.getContext('2d');
    gx.fillStyle = '#000'; gx.fillRect(0, 0, 256, 160);
    const inset = 26;
    for (let i = 0; i < 14; i++) {
      gx.strokeStyle = `rgba(255,255,255,${0.05 + (i / 14) ** 2 * 0.9})`;
      gx.lineWidth = 2;
      gx.strokeRect(inset - 14 + i, inset - 14 + i, 256 - 2 * (inset - 14 + i), 160 - 2 * (inset - 14 + i));
    }
    gx.strokeStyle = '#fff'; gx.lineWidth = 7; gx.strokeRect(inset + 2, inset + 2, 256 - 2 * inset - 4, 160 - 2 * inset - 4);
    const gtex = new THREE.CanvasTexture(gc);
    this.glow = new THREE.InstancedMesh(
      new THREE.PlaneGeometry((BOX.W) * 256 / (256 - 2 * inset - 8), (BOX.H) * 160 / (160 - 2 * inset - 8)),
      new THREE.MeshBasicMaterial({ map: gtex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }), n);
    this.glow.renderOrder = 3; this.glow.frustumCulled = false;
    this.glowLit = new Map(); // id -> THREE.Color (stays on)
    this.glowFade = new Map(); // id -> { color, t, dur } (fades out)
    this.glowDirty = new Set();
    this.dimmed = null; // Set of ids to keep bright while every other box is dimmed
    this.hoverId = -1;
    const black = new THREE.Color(0, 0, 0);
    for (let i = 0; i < n; i++) { this.glow.setColorAt(i, black); this.labels.setColorAt(i, new THREE.Color(1, 1, 1)); this.sleeves.setColorAt(i, new THREE.Color(1, 1, 1)); }
    for (let i = 0; i < n; i++) this.setSlotMatrix(i);
    this.scene.add(this.sleeves, this.labels, this.glow);
    // highlight frame
    const hl = new THREE.Mesh(new THREE.PlaneGeometry(BOX.W + 0.5, BOX.H + 0.5), new THREE.MeshBasicMaterial({ color: '#ffd36b', transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    hl.renderOrder = 2; this.highlight = hl; this.scene.add(hl);
  }

  // every box always sits flush in its slot (offsets read as "not put back"); state shows on the label
  slotDepth() { return 0; }
  setSlotMatrix(id) {
    const m = new THREE.Matrix4();
    const p = this.slots[id], dz = this.slotDepth(id);
    if (this.hidden.has(id)) m.makeScale(0, 0, 0);
    else m.makeTranslation(p.x, p.y + BOX.H / 2, p.z + dz);
    this.sleeves.setMatrixAt(id, m);
    const l = new THREE.Matrix4();
    if (this.hidden.has(id)) l.makeScale(0, 0, 0); else l.makeTranslation(p.x, p.y + BOX.H / 2, p.z + BOX.L / 2 + 0.01 + dz);
    this.labels.setMatrixAt(id, l);
    const gm = new THREE.Matrix4().makeTranslation(p.x, p.y + BOX.H / 2, p.z + BOX.L / 2 + 0.06 + Math.max(0, dz));
    this.glow.setMatrixAt(id, gm);
    this.sleeves.instanceMatrix.needsUpdate = this.labels.instanceMatrix.needsUpdate = this.glow.instanceMatrix.needsUpdate = true;
    this.applyTint(id);
  }
  hideSlot(id, hide) { hide ? this.hidden.add(id) : this.hidden.delete(id); this.setSlotMatrix(id); }
  drawLabel(id, total, flush = true) {
    const { cellW, cellH, acols } = this.atlasCell;
    const ctx = this.atlas.getContext('2d');
    drawEndLabel(ctx, (id % acols) * cellW, Math.floor(id / acols) * cellH, cellW, cellH, this.boxes[id], total, { unreachable: this.unreachable.has(id) });
    this.setSlotMatrix(id);
    if (flush) this.atlasTex.needsUpdate = true;
  }
  flushLabels() { this.atlasTex.needsUpdate = true; }
  // sleeve/label tint = state x dimming x hover
  applyTint(id) {
    const st = boxState(this.boxes[id]);
    const c = new THREE.Color(st === 'empty' ? '#77706a' : '#ffffff');
    const lc = new THREE.Color(1, 1, 1);
    if (this.dimmed && !this.dimmed.has(id)) { c.multiplyScalar(0.12); lc.multiplyScalar(0.09); }
    if (id === this.hoverId) c.set('#ffe2a0');
    this.sleeves.setColorAt(id, c); this.labels.setColorAt(id, lc);
    this.sleeves.instanceColor.needsUpdate = this.labels.instanceColor.needsUpdate = true;
  }
  setHoverSlot(id) {
    const prev = this.hoverId;
    this.hoverId = id;
    if (prev >= 0) this.applyTint(prev);
    if (id >= 0) this.applyTint(id);
  }
  // keep only `ids` bright (null = everything normal)
  setDimmed(ids) {
    this.dimmed = ids ? new Set(ids) : null;
    for (let i = 0; i < this.boxes.length; i++) this.applyTint(i);
  }
  lightSlot(id, color) {
    if (color == null) this.glowLit.delete(id); else this.glowLit.set(id, new THREE.Color(color));
    this.glowDirty.add(id);
  }
  clearLit() { for (const id of this.glowLit.keys()) this.glowDirty.add(id); this.glowLit.clear(); }
  fadeSlot(id, color, dur = 0.9) { this.glowFade.set(id, { color: new THREE.Color(color), t: 0, dur }); this.glowDirty.add(id); }
  updateGlow(dt) {
    for (const [id, f] of this.glowFade) {
      f.t += dt; this.glowDirty.add(id);
      if (f.t >= f.dur) this.glowFade.delete(id);
    }
    if (!this.glowDirty.size) return;
    const c = new THREE.Color();
    for (const id of this.glowDirty) {
      c.setRGB(0, 0, 0);
      const lit = this.glowLit.get(id);
      if (lit) c.copy(lit);
      const f = this.glowFade.get(id);
      if (f) { const k = 1 - f.t / f.dur; c.r = Math.max(c.r, f.color.r * k); c.g = Math.max(c.g, f.color.g * k); c.b = Math.max(c.b, f.color.b * k); }
      this.glow.setColorAt(id, c);
    }
    this.glowDirty.clear();
    this.glow.instanceColor.needsUpdate = true;
  }
  tintSlot(id, color) { this.sleeves.setColorAt(id, new THREE.Color(color)); this.sleeves.instanceColor.needsUpdate = true; }
  slotPos(id) { return this.slots[id].clone(); }
  async flashSlot(id, on = true) {
    const p = this.slots[id], hl = this.highlight;
    hl.position.set(p.x, p.y + BOX.H / 2, p.z + BOX.L / 2 + 0.05 + Math.max(0, this.slotDepth(id)));
    if (!on) { hl.material.opacity = 0; return; }
    await anim.tween(0.5, (e) => (hl.material.opacity = 0.9 * Math.sin(e * Math.PI * 2) ** 2), ease.linear);
    hl.material.opacity = 0;
  }

  // ------------------------------------------------------------ board
  buildBoard() {
    const B = BOARD;
    const g = (this.board = new THREE.Group());
    g.position.set(B.x, 0, B.z);
    const woodMat = new THREE.MeshStandardMaterial({ map: wood('board'), roughness: 0.35 });
    const slab = new THREE.Mesh(new RoundedBoxGeometry(B.size, B.top, B.size, 4, 0.5), woodMat);
    slab.position.y = B.top / 2; slab.castShadow = slab.receiveShadow = true; g.add(slab);
    const groove = new THREE.MeshStandardMaterial({ color: '#d8c39a', roughness: 0.4, metalness: 0.3 });
    for (let i = 1; i < 3; i++) {
      const off = (i - 1.5) * B.cell;
      const a = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, B.cell * 3 - 0.8), groove); a.position.set(off, B.top + 0.02, 0); g.add(a);
      const b = new THREE.Mesh(new THREE.BoxGeometry(B.cell * 3 - 0.8, 0.06, 0.32), groove); b.position.set(0, B.top + 0.02, off); g.add(b);
    }
    // decals: show which bead (marble pattern) maps to which real square for the open box
    this.decalTex = PATTERNS.map((_, i) => { const t = new THREE.CanvasTexture(marbleSwatch(i, 128)); t.colorSpace = THREE.SRGBColorSpace; return t; });
    this.decals = [];
    this.hoverMat = new THREE.MeshBasicMaterial({ color: '#ffe7a3', transparent: true, opacity: 0, depthWrite: false });
    for (let sq = 0; sq < 9; sq++) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
      d.rotation.x = -Math.PI / 2;
      const p = this.squarePos(sq, false);
      d.position.set(p.x, B.top + 0.04, p.z); d.visible = false;
      g.add(d); this.decals.push(d);
    }
    this.hoverSq = new THREE.Mesh(new RoundedBoxGeometry(B.cell - 0.6, 0.04, B.cell - 0.6, 2, 0.3), this.hoverMat);
    this.hoverSq.position.y = B.top + 0.03; g.add(this.hoverSq);
    // pieces
    this.pieceMats = {
      x: new THREE.MeshPhysicalMaterial({ color: '#efe6d2', roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.2 }),
      o: new THREE.MeshPhysicalMaterial({ color: '#1f5f8b', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 }),
    };
    this.pieces = new Array(9).fill(null);
    // win bar
    this.winBar = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1, 16), new THREE.MeshBasicMaterial({ color: '#ffd166', toneMapped: false, transparent: true, opacity: 0.9 }));
    this.winBar.visible = false; g.add(this.winBar);
    this.scene.add(g);
  }
  squarePos(sq, world = true) {
    const B = BOARD, r = Math.floor(sq / 3), c = sq % 3;
    const v = new THREE.Vector3((c - 1) * B.cell, B.top, (r - 1) * B.cell);
    if (world) v.add(new THREE.Vector3(B.x, 0, B.z));
    return v;
  }
  squareAt(point) {
    const B = BOARD;
    const lx = point.x - B.x, lz = point.z - B.z, h = B.cell * 1.5;
    if (Math.abs(lx) > h || Math.abs(lz) > h) return -1;
    const c = Math.min(2, Math.floor((lx + h) / B.cell)), r = Math.min(2, Math.floor((lz + h) / B.cell));
    return r * 3 + c;
  }
  // strong: the keyboard highlight, which has to stand out without a mouse pointer on it
  setHover(sq, strong = false) {
    if (sq < 0) { this.hoverMat.opacity = 0; return; }
    const p = this.squarePos(sq, false);
    this.hoverSq.position.x = p.x; this.hoverSq.position.z = p.z;
    this.hoverMat.opacity = strong ? 0.34 : 0.18;
  }
  makePiece(player) {
    const g = new THREE.Group();
    this.pieceGeo ||= { x: new RoundedBoxGeometry(4.6, 0.9, 1.05, 3, 0.35), o: new THREE.TorusGeometry(1.75, 0.5, 20, 48) };
    if (player === 1) {
      const geo = this.pieceGeo.x;
      for (const a of [Math.PI / 4, -Math.PI / 4]) { const m = new THREE.Mesh(geo, this.pieceMats.x); m.rotation.y = a; m.position.y = 0.45; m.castShadow = m.receiveShadow = true; g.add(m); }
    } else {
      const m = new THREE.Mesh(this.pieceGeo.o, this.pieceMats.o);
      m.rotation.x = Math.PI / 2; m.position.y = 0.5; m.castShadow = m.receiveShadow = true; g.add(m);
    }
    return g;
  }
  async placePiece(sq, player, dur = 0.55, drop = 14) {
    const p = this.squarePos(sq, false);
    const g = this.makePiece(player);
    g.position.set(p.x, drop, p.z);
    g.rotation.y = (Math.random() - 0.5) * 0.8;
    const r0 = g.rotation.y, r1 = (Math.random() - 0.5) * 0.12;
    this.board.add(g);
    this.pieces[sq] = g;
    await anim.tween(dur, (e, k) => { g.position.y = BOARD.top + (drop - BOARD.top) * (1 - ease.outBounce(k)); g.rotation.y = r0 + (r1 - r0) * ease.out(k); }, ease.linear);
  }
  async clearPieces(dur = 0.45) {
    const ps = this.pieces.filter(Boolean);
    this.pieces = new Array(9).fill(null);
    this.winBar.visible = false;
    if (!ps.length) return;
    if (dur <= 0) { ps.forEach((g) => this.board.remove(g)); return; }
    await anim.tween(dur, (e) => ps.forEach((g, i) => { g.position.y = BOARD.top + e * 10; g.scale.setScalar(1 - e * 0.9); }), ease.in);
    ps.forEach((g) => this.board.remove(g));
  }
  async showWinLine(line, dur = 0.5) {
    const a = this.squarePos(line[0], false), b = this.squarePos(line[2], false);
    const bar = this.winBar, mid = a.clone().add(b).multiplyScalar(0.5);
    const len = a.distanceTo(b) + 4.5;
    bar.position.set(mid.x, BOARD.top + 1.4, mid.z);
    bar.rotation.set(0, 0, 0);
    const dir = b.clone().sub(a).normalize();
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    bar.visible = true;
    await anim.tween(dur, (e) => bar.scale.set(1, len * e + 0.01, 1), ease.out);
  }
  // map: array(9) of pattern index or null
  async showDecals(map) {
    const ds = this.decals;
    if (!map) {
      await anim.tween(0.3, (e) => ds.forEach((d) => d.visible && (d.material.opacity = Math.min(d.material.opacity, 1 - e))), ease.linear);
      ds.forEach((d) => (d.visible = false));
      return;
    }
    ds.forEach((d, sq) => {
      if (map[sq] == null) { d.visible = false; return; }
      d.material.map = this.decalTex[map[sq]]; d.material.needsUpdate = true; d.visible = true; d.material.opacity = 0;
    });
    await anim.tween(0.4, (e) => ds.forEach((d) => d.visible && (d.material.opacity = e)), ease.out);
  }
  pulseDecal(sq) {
    const d = this.decals[sq];
    return anim.tween(0.7, (e, k) => d.scale.setScalar(1 + 0.5 * Math.sin(k * Math.PI)), ease.linear);
  }

  // ------------------------------------------------------------ bowls & spots
  buildBowls() {
    // Grain for a bowl turned from one block: the texture's grain lines run round the bowl as rings,
    // spaced by distance from the centre (plus height, so the walls and the foot's edge show them too).
    // The lathe's own u (angle) is kept; v is replaced so every piece shares one set of rings.
    const ringGrain = (geo, yOffset = 0, span = 5) => {
      const pos = geo.attributes.position, uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const r = Math.hypot(pos.getX(i), pos.getZ(i)), y = pos.getY(i) + yOffset;
        uv.setY(i, (r + y) / span);
      }
      return geo;
    };
    const mat = new THREE.MeshStandardMaterial({ map: wood('bowl'), roughness: 0.4, side: THREE.DoubleSide });
    const bowl = (x, z, R) => {
      const pts = [];
      for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI / 2; pts.push(new THREE.Vector2(R * 0.55 + Math.sin(a) * R * 0.5, 2.4 - Math.cos(a) * 2.4 + 0.2)); }
      pts.unshift(new THREE.Vector2(0, 0.2)); pts.push(new THREE.Vector2(R * 1.08, 2.6));
      const m = new THREE.Mesh(ringGrain(new THREE.LatheGeometry(pts, 48)), mat);
      // the foot, whose top is the floor the beads sit on; turned like the bowl so its grain lines up
      const foot = [[0, -0.125], [R * 0.6, -0.125], [R * 0.6, 0.125], [0, 0.125]].map(([a, b]) => new THREE.Vector2(a, b));
      const base = new THREE.Mesh(ringGrain(new THREE.LatheGeometry(foot, 48), 0.12), mat);
      const g = new THREE.Group(); g.position.set(x, 0, z);
      m.castShadow = m.receiveShadow = true; base.receiveShadow = true; base.position.y = 0.12;
      g.add(m, base); this.scene.add(g);
      return g;
    };
    this.supplyBowl = bowl(-27, -4, 5);
    this.discardBowl = bowl(27, -4, 5);
    // matches the lathe profile below: flat floor to 0.55R, then a quarter-ellipse wall (radii 0.5R x 2.4);
    // the circle uses the smaller radius so marbles always sit on or just inside the visible wood
    const shape = { type: 'bowl', floor: 0.25, flatR: 2.75, arcCx: 2.75, arcCy: 2.6, arcR: 2.36 };
    this.supply = new Container(this.supplyBowl, shape);
    this.discard = new Container(this.discardBowl, { ...shape });
    this.containers.push(this.supply, this.discard);
    // inspection stand
    const stand = new THREE.Mesh(new RoundedBoxGeometry(9, 0.6, 12, 3, 0.25), new THREE.MeshStandardMaterial({ color: '#2b1e14', roughness: 0.5 }));
    stand.position.set(-36, 0.3, 15); stand.castShadow = stand.receiveShadow = true;
    this.scene.add(stand);
    this.inspectSpot = new THREE.Vector3(-36, 0.6, 14);
    // labels painted onto the table near the bowls
    const label = (text, x, z) => {
      const c = canvas(512, 96), ctx = c.getContext('2d');
      ctx.fillStyle = 'rgba(255,240,215,.85)'; ctx.font = '600 44px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, 256, 48);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(10, 1.9), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, 0.02, z); this.scene.add(m);
    };
    label('spare beads', -27, 3); label('confiscated', 27, 3);
  }
  fillSupply() {
    for (let i = 0; i < 36; i++) this.addToSupply(i % 9, true);
    this.supply.settle(300);
  }
  addToSupply(pattern, silent) {
    const e = this.marbles.create(pattern);
    this.supply.add(e, this.supply.randomSpawn(1 + Math.random() * 3));
    return e;
  }
  takeFromSupply(pattern) {
    let e = this.supply.items.find((m) => m.pattern === pattern && m.y < 1.5) || this.supply.items.find((m) => m.pattern === pattern);
    this.addToSupply(pattern); // the supply never runs out
    if (!e) e = this.addToSupply(pattern);
    this.marbles.detach(e);
    this.supply.wake();
    return e;
  }

  lineupPos(k) { return new THREE.Vector3(-15 + k * 10, 0, -6); }
  dishPos(k) { const p = this.lineupPos(k); return new THREE.Vector3(p.x + 3.4, 0.05 + MARBLE_R, p.z + 2.4); }

  // ------------------------------------------------------------ models
  getModel() {
    let m = this.models.find((x) => !x.inUse);
    if (!m) { m = new MatchboxModel(this); this.models.push(m); }
    m.inUse = true; m.group.visible = true; m.setOpen(0);
    m.group.rotation.set(0, 0, 0);
    return m;
  }
  releaseModel(m) {
    this.clearTray(m);
    m.inUse = false; m.group.visible = false; m.box = null;
  }
  // put marbles in a tray to represent bead counts (proportional sample if very many)
  fillTray(model, beads, exclude = null) {
    this.clearTray(model);
    const counts = beads.slice();
    if (exclude != null) counts[exclude] = Math.max(0, counts[exclude] - 1);
    const shown = sampleCounts(counts, VISIBLE_CAP);
    let layer = 0;
    shown.forEach((n, p) => { for (let i = 0; i < n; i++) { const e = this.marbles.create(p); model.container.add(e, model.container.randomSpawn((layer++ % 5) * 0.4)); } });
    model.container.settle(260);
    model.container.frozen = model.tray.position.z < 0.1;
    return shown;
  }
  clearTray(model) {
    for (const e of model.container.items.slice()) this.marbles.destroy(e);
  }

  // ------------------------------------------------------------ camera
  async flyCamera(pos, target, dur = 1.2, force = false, opts = {}) {
    if (!this.followCamera && !force) return;
    const c = this.camera, ctl = this.controls;
    const p0 = c.position.clone(), t0 = ctl.target.clone();
    ctl.enabled = false;
    await anim.tween(dur, (e) => { c.position.lerpVectors(p0, pos, e); ctl.target.lerpVectors(t0, target, e); }, ease.inOut, opts);
    ctl.enabled = true;
  }
  view(name, arg) {
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    switch (name) {
      case 'overview': return [V(0, 62, 96), V(0, 13, -6)];
      case 'play': { const tz = (this.freeAspect || 1.15) < 1 ? 12 : 6; return [V(0, 46, 46 + tz), V(0, 0, tz)]; }
      case 'cabinet': return [V(0, 36, 86), V(0, 20, -20)];
      case 'train': return [V(0, 52, 104), V(0, 15, -4)];
      case 'slot': { const p = this.slots[arg]; return [V(p.x * 0.85, p.y + 10, CAB_FRONT_Z + 26), V(p.x, p.y, CAB_FRONT_Z)]; }
      case 'lineup': return [V(0, 44, 36), V(0, 0, -5)];
      case 'box': { const p = this.lineupPos(arg); return [V(p.x * 0.8, 17, p.z + 20), V(p.x, 0.5, p.z + 3.5)]; }
      case 'boxAndBoard': { const p = this.lineupPos(arg); return [V(p.x * 0.5, 36, 42), V(p.x * 0.4, 0, 6)]; }
      case 'inspect': { const p = this.inspectSpot; return [V(p.x + 9, 16, p.z + 15), V(p.x, 1, p.z + 2.5)]; }
    }
  }
  go(name, arg, dur = 1.2, force = false, opts = {}) {
    const [p, t] = this.view(name, arg);
    // portrait / narrow views need the camera further back to fit the same things in
    const k = this.fitK || 1;
    p.sub(t).multiplyScalar(k).add(t);
    return this.flyCamera(p, t, dur, force, opts);
  }

  project(v) {
    const p = v.clone().project(this.camera), el = this.renderer.domElement;
    return { x: (p.x * 0.5 + 0.5) * el.clientWidth, y: (-p.y * 0.5 + 0.5) * el.clientHeight, behind: p.z > 1 };
  }
}

export { sampleCounts };
