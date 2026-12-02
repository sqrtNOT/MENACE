// Promise-based tweening on a shared, speed-scalable clock.
export const ease = {
  linear: (t) => t,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t) => 1 - Math.pow(1 - t, 3),
  in: (t) => t * t * t,
  outBack: (t) => { const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  outBounce: (t) => {
    const n1 = 7.5625, d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  },
};

class Animator {
  constructor() { this.tweens = []; this.speed = 1; this.instant = false; }
  tween(duration, fn, e = ease.inOut) {
    if (this.instant || duration <= 0) { fn(1, 1); return Promise.resolve(); }
    return new Promise((resolve) => this.tweens.push({ t: 0, duration, fn, e, resolve }));
  }
  wait(duration) { return this.tween(duration, () => {}, ease.linear); }
  update(dt) {
    const sdt = dt * this.speed;
    const done = [];
    for (const tw of this.tweens) {
      tw.t = Math.min(tw.duration, tw.t + sdt);
      const k = tw.t / tw.duration;
      tw.fn(tw.e(k), k);
      if (k >= 1) done.push(tw);
    }
    if (done.length) {
      this.tweens = this.tweens.filter((t) => !done.includes(t));
      done.forEach((t) => t.resolve());
    }
    return sdt;
  }
  finishAll() { const ts = this.tweens; this.tweens = []; ts.forEach((t) => { t.fn(1, 1); t.resolve(); }); }
}
export const anim = new Animator();
