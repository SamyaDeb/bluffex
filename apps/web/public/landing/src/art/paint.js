// Drawing coordinates are independent of display density. Every path is rasterized
// at the current output scale, including during the close-up on the eyes.
export const TAU = Math.PI * 2
export const { sin, cos, abs, pow, sqrt } = Math
export const mix = (a, b, t) => a + (b - a) * t
export const clamp = (n) => Math.max(0, Math.min(1, n))
export const step = (n, a, b) => clamp((n - a) / (b - a))
export const smooth = (t) => t * t * (3 - 2 * t)
export const ease = (n, a, b) => smooth(step(n, a, b))
// Non-uniform cubic Hermite interpolation. A flat tangent at a change in
// direction keeps a camera hold still, including while scrolling backward.
export function track(t, keys) {
  const i = keys.findIndex(([time]) => time > t)
  if (i <= 0) return keys[i === 0 ? 0 : keys.length - 1][1]
  const [a, x] = keys[i - 1],
    [b, y] = keys[i],
    u = (t - a) / (b - a)
  const slope = (j) => {
    if (!j || j === keys.length - 1) return 0
    const [p, P] = keys[j - 1],
      [q, Q] = keys[j],
      [r, R] = keys[j + 1]
    const left = (Q - P) / (q - p),
      right = (R - Q) / (r - q)
    return left * right > 0 ? (2 * left * right) / (left + right) : 0
  }
  return mix(x, y, smooth(u)) + (b - a) * u * (1 - u) * ((1 - u) * slope(i - 1) - u * slope(i))
}
export function random(seed = 51) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
}
function ramp(g, colors) {
  colors.forEach((color, i) =>
    Array.isArray(color) ? g.addColorStop(...color) : g.addColorStop(i / (colors.length - 1), color),
  )
  return g
}
export const grad = (c, x, y, X, Y, ...colors) => ramp(c.createLinearGradient(x, y, X, Y), colors)
export const rad = (c, x, y, r, ...colors) => ramp(c.createRadialGradient(x, y, 0, x, y, r), colors)
export function paint(c, p, fill, stroke, width = 1) {
  if (fill) {
    c.fillStyle = fill
    c.fill(p)
  }
  if (stroke) {
    c.strokeStyle = stroke
    c.lineWidth = width
    c.stroke(p)
  }
  return p
}
export function path(c, d, ...styles) {
  return paint(c, new Path2D(d), ...styles)
}
export function poly(c, points, ...styles) {
  const p = new Path2D()
  for (const [x, y] of points) p.lineTo(x, y)
  p.closePath()
  return paint(c, p, ...styles)
}
export function oval(c, x, y, w, h, ...styles) {
  const p = new Path2D()
  p.ellipse(x, y, w, h, 0, 0, TAU)
  return paint(c, p, ...styles)
}
export function box(c, x, y, w, h, r, ...styles) {
  const p = new Path2D()
  p.roundRect(x, y, w, h, r)
  return paint(c, p, ...styles)
}
export function transform(c, x, y, angle = 0, sx = 1, sy = sx) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(sx, sy)
}
export function glow(c, x, y, w, h, color) {
  transform(c, x, y, 0, w, h)
  oval(c, 0, 0, 1, 1, rad(c, 0, 0, 1, color, color.slice(0, 7) + '00'))
  c.restore()
}
export function glint(c, x, y, size, color = '#ffffff') {
  transform(c, x, y, 0, size)
  glow(c, 0, 0, 1, 1, color + '99')
  path(c, 'M0 -1 Q.045 -.035 .78 0 Q.045 .035 0 1 Q-.045 .035 -.78 0 Q-.045 -.035 0 -1', color)
  c.restore()
}
let grain
export function texture(c, opacity = 0.12) {
  if (!grain) {
    grain = document.createElement('canvas')
    grain.width = grain.height = 192
    const g = grain.getContext('2d'),
      pix = g.createImageData(192, 192),
      rng = random(45)
    for (let i = 0; i < pix.data.length; i += 4) {
      const x = (i / 4) % 192,
        y = Math.floor(i / 768)
      const dot = x % 3 === 1 && y % 3 === 1 ? -57 : 7
      pix.data[i] = pix.data[i + 1] = pix.data[i + 2] = rng() * 236 + 9 + dot
      pix.data[i + 3] = 255
    }
    g.putImageData(pix, 0, 0)
  }
  c.save()
  c.resetTransform()
  c.globalCompositeOperation = 'overlay'
  c.globalAlpha = opacity
  c.fillStyle = c.createPattern(grain, 'repeat')
  c.fillRect(0, 0, c.canvas.width, c.canvas.height)
  c.restore()
}
export function stage(canvas, width, height, cover = false) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  const ratio = Math.min(Math.max(1.25, devicePixelRatio), 3, 4096 / Math.max(w, h))
  const W = Math.round(w * ratio),
    H = Math.round(h * ratio)
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W
    canvas.height = H
  }
  const c = canvas.getContext('2d')
  c.resetTransform()
  c.clearRect(0, 0, W, H)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  const s = Math.max(W / width, H / height)
  if (cover) c.setTransform(s, 0, 0, s, (W - s * width) / 2, (H - s * height) / 2)
  else c.scale(W / width, H / height)
  return c
}
