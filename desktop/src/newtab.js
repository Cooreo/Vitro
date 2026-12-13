'use strict';
const input = document.querySelector('input');
input.form.onsubmit = (event) => {
  event.preventDefault();
  newTab.submit(input.value);
};

const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const css = getComputedStyle(document.documentElement);
const color = (name) => css.getPropertyValue('--' + name).trim();
const { sin, cos, PI } = Math;
let width,
  height,
  phase = 0;

// Elliptical pools of light, clipped to a single undulating surface.
function light(x, y, rx, ry, tint) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  const rgb = color(tint);
  gradient.addColorStop(0, rgb);
  gradient.addColorStop(1, rgb.slice(0, 7) + '00');
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function draw(t) {
  const w = width,
    h = height;
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.beginPath();
  // Sample both sides of a capsule. Rounded ends share the same wave
  // as the long edges so the tangents meet even while the caps breathe.
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i <= 160; i++) {
      const a = (PI * i) / 160;
      const u = (1 + side * cos(a)) / 2;
      const x = 72 + u * (w - 144);
      const wave = 5 * sin(2 * PI * u + t) + 3 * cos(5 * PI * u - t);
      ctx.lineTo(x, h / 2 + side * (60 + wave) + 3 * sin(3 * PI * u - t));
    }
    const u = side < 0 ? 1 : 0;
    const x = 72 + u * (w - 144);
    const r = 60 + 5 * sin(t) + (u ? -3 : 3) * cos(t);
    for (let i = 1; i <= 48; i++) {
      const a = (PI * i) / 48;
      ctx.lineTo(
        x - side * (60 + 6 * cos(t + side)) * sin(a),
        h / 2 + side * r * cos(a) + 3 * sin(3 * PI * u - t),
      );
    }
  }
  ctx.closePath();
  ctx.fillStyle = color('ice');
  ctx.fill();
  ctx.clip();
  light(w * 0.45, h, w * 0.68, h, 'depth');
  light(54, 52 + 22 * sin(t), w * 0.36, 110, 'sky');
  light(w * (0.28 + 0.09 * sin(t)), 6, w * 0.23, 90, 'sun');
  light(w * (0.78 + 0.08 * cos(t)), 22, w * 0.34, 87, 'peach');
  light(w - 38, 100, 155, 90, 'depth');
  light(w * (0.65 + 0.1 * sin(t)), 122, w * 0.34, 65, 'sky');
  light(70 + 42 * cos(t), 107, 100, 42, 'glint');
  light(w * (0.5 + 0.1 * cos(t)), 22, w * 0.21, 34, 'glint');
  light(w - 45, 45 + 12 * cos(t), 62, 38, 'glint');
  light(w * 0.35, 135, 136, 34, 'rim');
  ctx.strokeStyle = color('rim');
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

function resize() {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const scale = Math.min(devicePixelRatio, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  draw(phase);
}
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let enabled = false,
  frame,
  last;
function tick(now) {
  if (now - last >= 32) {
    phase += ((now - last) * 2 * PI) / 6800;
    last = now;
    draw(phase);
  }
  frame = requestAnimationFrame(tick);
}
function sync() {
  cancelAnimationFrame(frame);
  if (enabled && !document.hidden && !reduced.matches) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
}
resize();
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', sync);
reduced.addEventListener('change', sync);
newTab.onMotion((value) => {
  enabled = value;
  sync();
});
newTab.onEngine?.((engine) => {
  input.placeholder = `Search ${engine} or type a URL`;
  input.setAttribute('aria-label', input.placeholder);
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => draw(phase));
