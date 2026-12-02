// Tiny position-based-dynamics marble simulator. Each Container is attached to an Object3D
// (a matchbox tray or a bowl) and simulates its marbles in that object's local frame. The
// container's own motion is fed back as a fictitious force, so shaking a tray really jostles
// the marbles and they roll (and their textures rotate) as they move.
import * as THREE from 'three';

export const MARBLE_R = 0.3; // cm
export const STEP = 1 / 120; // the simulation always advances in fixed steps (variable steps make Verlet piles jitter)
const G = new THREE.Vector3(0, -700, 0);
const _q = new THREE.Quaternion(), _axis = new THREE.Vector3(), _v = new THREE.Vector3(), _inv = new THREE.Quaternion();

export class Container {
  // shape: { type: 'box', w, l, floor } (inner half-extents computed from w/l), { type: 'cyl', radius, floor }
  // or { type: 'bowl', floor, flatR, arcCx, arcCy, arcR }: a flat floor out to flatR, then a curved wall
  // (a circle of radius arcR centred at (arcCx, arcCy) in the radius/height plane) like a turned bowl
  constructor(obj, shape) {
    this.obj = obj;
    this.shape = shape;
    this.items = [];
    this.frozen = false;
    this.sleep = 0;
    this.prevPos = new THREE.Vector3();
    this.prevVel = new THREE.Vector3();
    this.accel = new THREE.Vector3();
    this.inited = false;
  }
  add(m, local) {
    m.container = this;
    m.x = local.x; m.y = local.y; m.z = local.z;
    m.px = local.x; m.py = local.y; m.pz = local.z;
    if (!m.q) m.q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
    this.items.push(m);
    this.wake();
  }
  remove(m) {
    const i = this.items.indexOf(m);
    if (i >= 0) this.items.splice(i, 1);
    m.container = null;
  }
  wake() { this.sleep = 0; }
  randomSpawn(layerY = 0) {
    const s = this.shape, r = MARBLE_R;
    if (s.type === 'box') return new THREE.Vector3((Math.random() - 0.5) * (s.w - 2 * r), s.floor + r + layerY, (Math.random() - 0.5) * (s.l - 2 * r));
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * ((s.type === 'bowl' ? s.flatR : s.radius) - r);
    return new THREE.Vector3(Math.cos(a) * d, s.floor + r + layerY, Math.sin(a) * d);
  }

  // measure the container's world acceleration (for fictitious forces)
  track(dt) {
    const wp = this.obj.getWorldPosition(_v);
    if (!this.inited || dt <= 0) { this.prevPos.copy(wp); this.prevVel.set(0, 0, 0); this.inited = true; return; }
    const vel = wp.clone().sub(this.prevPos).divideScalar(dt);
    const acc = vel.clone().sub(this.prevVel).divideScalar(dt);
    if (acc.length() > 6000) acc.setLength(6000);
    this.accel.lerp(acc, 0.6);
    this.prevVel.copy(vel); this.prevPos.copy(wp);
    if (this.accel.length() > 40) this.wake();
  }

  step(dt = STEP) {
    if (this.frozen || !this.items.length) return;
    if (this.sleep > 90) return;
    // gravity minus container acceleration, rotated into local frame
    this.obj.getWorldQuaternion(_inv).invert();
    const g = G.clone().sub(this.accel).applyQuaternion(_inv);
    const r = MARBLE_R, d2min = 4 * r * r, s = this.shape;
    const items = this.items, n = items.length;
    const damp = 0.996, dt2 = dt * dt;
    for (const m of items) {
      m.ox = m.x; m.oz = m.z; m.contact = false;
      const vx = (m.x - m.px) * damp, vy = (m.y - m.py) * damp, vz = (m.z - m.pz) * damp;
      m.px = m.x; m.py = m.y; m.pz = m.z;
      m.x += vx + g.x * dt2; m.y += vy + g.y * dt2; m.z += vz + g.z * dt2;
    }
    const hx = s.type === 'box' ? s.w / 2 - r : 0, hz = s.type === 'box' ? s.l / 2 - r : 0;
    const floorY = s.floor + r, rad = s.type === 'cyl' ? s.radius - r : 0;
    const arcIn = s.type === 'bowl' ? s.arcR - r : 0, rimR = s.type === 'bowl' ? s.arcCx + arcIn : 0;
    const restitution = 0.35;
    const iters = n > 40 ? 8 : n > 16 ? 6 : 4;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < n; i++) {
        const a = items[i];
        for (let j = i + 1; j < n; j++) {
          const b = items[j];
          const dx = b.x - a.x; if (dx > 2 * r || dx < -2 * r) continue;
          const dy = b.y - a.y, dz = b.z - a.z;
          const dd = dx * dx + dy * dy + dz * dz;
          if (dd < d2min && dd > 1e-9) {
            const d = Math.sqrt(dd), push = (2 * r - d) / d * 0.5;
            a.x -= dx * push; a.y -= dy * push; a.z -= dz * push;
            b.x += dx * push; b.y += dy * push; b.z += dz * push;
          }
        }
      }
      for (const m of items) {
        if (m.y < floorY) {
          const vy = m.y - m.py;
          m.y = floorY; m.contact = true;
          if (it === 0) m.py = vy < -0.08 ? m.y + vy * restitution : m.y; // below one step of gravity it's resting, not bouncing
        }
        if (s.type === 'box') {
          if (m.x < -hx) { const v = m.x - m.px; m.x = -hx; if (it === 0) m.px = m.x + v * restitution; }
          else if (m.x > hx) { const v = m.x - m.px; m.x = hx; if (it === 0) m.px = m.x + v * restitution; }
          if (m.z < -hz) { const v = m.z - m.pz; m.z = -hz; if (it === 0) m.pz = m.z + v * restitution; }
          else if (m.z > hz) { const v = m.z - m.pz; m.z = hz; if (it === 0) m.pz = m.z + v * restitution; }
        } else if (s.type === 'cyl') {
          const d = Math.hypot(m.x, m.z);
          if (d > rad) { m.x *= rad / d; m.z *= rad / d; }
        } else {
          const rho = Math.hypot(m.x, m.z);
          if (rho > s.flatR) {
            if (m.y < s.arcCy) {
              // keep the centre inside the wall's circle (shrunk by the marble radius)
              const er = rho - s.arcCx, ey = m.y - s.arcCy, d = Math.hypot(er, ey);
              if (d > arcIn) {
                const nr = er / d, ny = ey / d, ux = m.x / rho, uz = m.z / rho;
                const k = arcIn / d;
                const nrho = s.arcCx + er * k;
                m.x = ux * nrho; m.z = uz * nrho; m.y = s.arcCy + ey * k; m.contact = true;
                if (it === 0) {
                  // reflect the outward part of the velocity, damped
                  let vx = m.x - m.px, vy = m.y - m.py, vz = m.z - m.pz;
                  const vn = (vx * ux + vz * uz) * nr + vy * ny;
                  if (vn > 0) { const f = vn * (1 + restitution * 0.5); vx -= f * nr * ux; vz -= f * nr * uz; vy -= f * ny; }
                  m.px = m.x - vx; m.py = m.y - vy; m.pz = m.z - vz;
                }
              }
            } else if (rho > rimR) { m.x *= rimR / rho; m.z *= rimR / rho; }
          }
        }
      }
    }
    // rolling friction, rest threshold and rolling rotation
    let maxV = 0;
    for (const m of items) {
      const onFloor = m.contact || Math.abs(m.y - m.py) < 0.003;
      if (onFloor) {
        const f = 0.012;
        m.px = m.x - (m.x - m.px) * (1 - f);
        m.pz = m.z - (m.z - m.pz) * (1 - f);
      }
      // static friction: a marble barely creeping inside a settled pile comes to rest
      const sp = Math.abs(m.x - m.px) + Math.abs(m.y - m.py) + Math.abs(m.z - m.pz);
      let rest = false;
      if (sp < 0.0025 && this.accel.lengthSq() < 1600) { m.px = m.x; m.py = m.y; m.pz = m.z; rest = true; }
      const dx = m.x - m.ox, dz = m.z - m.oz;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.0015) {
        _axis.set(dz, 0, -dx).normalize();
        _q.setFromAxisAngle(_axis, dist / r);
        m.q.premultiply(_q);
      }
      if (!rest) maxV = Math.max(maxV, sp);
    }
    if (maxV < 0.0025) this.sleep++; else this.sleep = 0;
  }

  // settle instantly (used when filling a tray before it is seen)
  settle(steps = 240) {
    const f = this.frozen; this.frozen = false; this.sleep = 0;
    const acc = this.accel.clone(); this.accel.set(0, 0, 0);
    for (let i = 0; i < steps; i++) this.step(STEP);
    this.accel.copy(acc); this.frozen = f;
  }
}
