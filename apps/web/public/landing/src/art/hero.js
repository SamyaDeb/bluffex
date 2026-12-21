import {
  grad,
  rad,
  oval,
  box,
  poly,
  glow,
  transform,
  stage,
  texture,
  ease,
  mix,
  track,
  sin,
  cos,
} from './paint.js'
import { roulette, claws, dealer, fire } from './dealer.js'
import { chip, die } from './pieces.js'

// Cloud tuning for the first scroll, from the dealer to the rails.
// swell: how much the banks grow as the camera pushes into them (0 keeps their size).
// shrink: how much they shrink again once the rails arrive.
// glide: the scroll range in which the banks glide into the settled clouds.
// size: scales every cloud of the settled shot, 1 is the designed size.
export const clouds = { swell: 0.72, shrink: 0.78, glide: [0.5, 0.8], size: 1 }

function puff(c, x, y, r, side, light = 1) {
  // Compensate for the portrait projection while keeping neighboring clouds joined.
  const aspect = c.canvas.height / c.canvas.width
  transform(c, x, y, 0, side * r * (aspect > 1.25 ? 1.34 : 1), r * (aspect > 1.25 ? 0.81 : 1))
  // The blue body sits in shadow. A narrow lit crescent faces the wheel.
  oval(
    c,
    0,
    0,
    1,
    1,
    rad(
      c,
      -0.41,
      0.36,
      1.57,
      '#010014',
      [0.39, '#010623'],
      [0.66, '#071056'],
      [0.84, '#2426a6'],
      [0.94, '#4d2598'],
      '#f85787',
    ),
  )
  c.save()
  c.clip(oval(c, 0, 0, 1, 1))
  glow(c, -0.06, 0.11, 1.24, 1.05, '#000111c8')
  glow(c, 0.4, -0.67, 0.83, 0.8, '#0717cf77')
  glow(c, 0.78, -0.69, 0.36, 0.42, '#ff6686a0')
  c.restore()
  if (light < 1) oval(c, 0, 0, 1, 1, `rgba(0,0,26,${1 - light})`)
  c.restore()
}
const bankShape = [
    [-26, 8, 125],
    [50, 141, 129],
    [117, 198, 94],
    [201, 213, 97],
    [281, 289, 100],
    [-40, 149, 127],
    [12, 239, 132],
    [135, 309, 109],
    [258, 357, 90],
    [345, 405, 96],
    [-3, 347, 136],
    [76, 392, 142],
    [175, 440, 139],
    [305, 481, 163],
]

// A shrinking, curved roulette ribbon. The two edges share a parameter so the
// alternating pockets retain their spacing through the bend and camera move.
function ribbon(c, curve, t, phase) {
  const drift = t * 0.093
  const offset = (drift % 1) * 9
  const frame = [
    curve(0),
    ...Array.from({ length: 180 }, (_, i) => curve(Math.max(0, (i + 1 - offset) / 180))),
    curve(1),
  ]
  for (let i = frame.length - 2; i >= 0; i--) {
    const [a, b] = frame[i],
      [d, e] = frame[i + 1]
    const k = phase + Math.floor(i / 9) + Math.floor(drift)
    const color =
      k % 2
        ? grad(c, ...a, ...b, '#120629', '#020625', '#1b1230')
        : grad(c, ...a, ...b, '#63133d', '#e23953', '#ff9966')
    poly(c, [a, b, e, d], color, color, 0.85)
    if ((i + 1) % 9 === 0) poly(c, [d, e], null, '#ff988c', 1.35)
  }
  for (let i = 0; i < 2; i++) {
    c.beginPath()
    for (const pair of frame) c.lineTo(...pair[i])
    c.strokeStyle = grad(c, 0, 0, 1300, 0, '#a82662', '#ff937e', '#fc565f', '#5c1850', '#ff7064')
    c.save()
    c.lineWidth = i === 1 ? 14 : 8
    c.globalAlpha *= 0.21
    c.stroke()
    c.restore()
    c.lineWidth = i === 1 ? 5 : 3
    c.stroke()
    c.strokeStyle = '#ffe1a6'
    c.lineWidth = 1
    c.stroke()
  }
}
// Two Bezier edges describe the near and far rails of each spiral.
function curve(points, u) {
  const i = u < 0.5 ? 0 : 3,
    v = 2 * u - i / 3,
    a = 1 - v
  return [0, 1].map(
    (k) =>
      points[i][k] * a ** 3 +
      3 * points[i + 1][k] * v * a * a +
      3 * points[i + 2][k] * a * v * v +
      points[i + 3][k] * v ** 3,
  )
}
const backBanks = [
      [220, 211, 66],
      [302, 324, 53],
      [456, 457, 95],
      [613, 554, 112],
      [716, 590, 75],
      [865, 649, 94],
      [1077, 620, 121],
      [1302, 542, 102],
      [1458, 479, 125],
      [990, 655, 92],
      [1180, 632, 124],
      [690, 698, 116],
      [875, 714, 134],
]
const frontBanks = [
  [-28, 113, 92],
  [32, 305, 122],
  [228, 357, 77],
  [335, 434, 78],
  [400, 551, 91],
  [553, 605, 94],
  [665, 632, 63],
  [772, 666, 80],
  [75, 377, 98],
  [130, 379, 98],
  [47, 467, 136],
  [239, 507, 123],
  [406, 644, 92],
  [553, 674, 93],
]
const nearBanks = [
  [-15, 561, 138],
  [106, 701, 140],
  [203, 727, 132],
  [317, 829, 133],
  [445, 919, 141],
  [91, 889, 196],
  [1413, 758, 184],
  [1272, 863, 174],
  [1114, 931, 156],
  [1446, 902, 225],
]
// Every cloud of the settled shot, by layer: [x, y, r, side, light].
function settled(t, p) {
  const level = 194 * (1 - ease(p, 0.655, 1.08))
  // As the camera settles, the lower banks frame the caption and the
  // near rail curves out through the bottom edge of the viewport.
  const settle = ease(p, 0.82, 1.27)
  const sky = (points, light) =>
    points.map(([x, y, r]) => [
      x + 5 * sin(x + t * 0.64),
      y + 7 * cos(t * 0.8 + y) + level + 116 * settle * ease(y, 280, 640),
      r * clouds.size,
      1,
      light,
    ])
  const lift = 545 * (1 - ease(p, 0.63, 1.18))
  return {
    back: sky(backBanks, 0.67),
    front: sky(frontBanks, 1),
    near: nearBanks.map(([x, y, r]) => [
      x + 6 * sin(t * 0.55 + y),
      y + 7 * cos(t * 0.71 + x) + lift,
      r * clouds.size,
      x > 720 ? -1 : 1,
      0.92,
    ]),
  }
}
function sky(c, t, p, compact, cloudLayer, fade) {
  const edge = 1 - ease(p, 0.655, 1.08)
  const level = 194 * edge
  c.save()
  c.globalAlpha *= fade
  box(c, 0, 280, 1440, 572, 0, grad(c, 0, 280, 0, 852, '#04052000', '#07093788', '#090937'))
  c.restore()
  cloudLayer('back')
  c.save()
  c.globalAlpha *= fade
  transform(c, 0, -296 * edge)
  const outer = [
    [-36, 256],
    [81, -82],
    [586, -51],
    [723, 55],
    [795, 102],
    [838, 202],
    [760, 192],
  ]
  const inner = [
    [179, 343],
    [132, 78],
    [498, -11],
    [684, 77],
    [762, 113],
    [829, 196],
    [760, 192],
  ]
  ribbon(c, (u) => [curve(outer, u), curve(inner, u)], t, 0)
  c.restore()
  c.restore()
  cloudLayer('front')
  // A single near rail crosses the whole screen, then recedes into the bend.
  const retreat = ease(p, 0.71, 1.27)
  const rise = 975 - 278 * ease(p, 0.55, 0.686) - 61 * ease(p, 0.73, 0.965)
  const swell = 1 - retreat
  const bottom = [
    [60, 1110],
    [520, 1028],
    [1290, 962],
    [1470, 630],
    [1570, 438],
    [1380, 380],
    [1190, 344],
  ]
  const top = [
    [50, 742],
    [495, 838],
    [1190, 781],
    [1346, 545],
    [1413, 444],
    [1342, 382],
    [1190, 344],
  ]
  const sweep = (pts, dist) =>
    pts.map(([x, y], i) => [
      mix(-400 + i * 395, x, retreat),
      mix(rise + dist - 10 * (i - 3) ** 2, y, retreat),
    ])
  const low = sweep(bottom, 246),
    high = sweep(top, 0)
  // Drawn at full strength: the rail rises in from below the frame.
  ribbon(c, (u) => [curve(low, u), curve(high, u)], t, 3)
  if (retreat < 1) {
    c.save()
    c.globalAlpha *= swell
    c.beginPath()
    for (let j = 0; j <= 100; j++) c.lineTo(...curve(high, j / 100))
    c.strokeStyle = '#ff7567'
    c.lineWidth = 18
    c.stroke()
    c.strokeStyle = '#ffddb4'
    c.lineWidth = 3
    c.stroke()
    c.restore()
  }
  for (const [x, y, r, ang] of [
    [56, 91, 33, -0.93],
    [1357, 385, 33, -0.85],
    [1165, compact ? 676 : 642, 34, -0.78],
  ]) {
    c.save()
    c.globalAlpha *= fade
    transform(c, x, y + level + 6 * sin(t + x), 0, compact ? 1.65 : 1, compact ? 0.56 : 1)
    chip(c, 0, 0, r, 0.51, ang, t * 0.39, 'plum', true)
    c.restore()
    c.restore()
  }
}
// The banks around the dealer, as single puffs: [x, y, r, side, light].
function framing(t, p, intro) {
  const bankTravel = ease(p, 0.32, 0.709)
  const frame = ease(p, 0.63, 1.18)
  const arrival = ease(intro, 2.6, 3.52)
  const size = 1 + bankTravel * clouds.swell - frame * clouds.shrink
  const x = -65 + bankTravel * 144 - frame * 314 - 340 * (1 - arrival)
  const y = 549 - bankTravel * 186 + frame * 226 + 80 * (1 - arrival)
  const shift = sin(t * 1.23) * 18
  const out = []
  const bank = (bx, by, dir, time) => {
    for (const [u, v, r] of bankShape)
      out.push([
        bx + dir * size * (u + 6 * sin(time + u)),
        by + size * (v + 9 * cos(time * 0.78 + v)),
        r * size,
        dir,
        1,
      ])
  }
  bank(x + shift, y, 1, t)
  out.push([x + 63 + shift, y + 216 * size, 145 * size, 1, 1])
  out.push([x + 166 + shift, y + 287 * size, 115 * size, 1, 1])
  bank(1440 - x + shift - 64, y - 7 + frame * 113, -1, t + 1.6)
  const low = bankTravel > 0 && frame < 1
  for (let i = 0; i < 8; i++) {
    const yy = 1275 - 511 * bankTravel + 495 * ease(p, 0.62, 0.74)
    out.push([i * 135 + 211, yy + 55 * cos(i * 4.7) + 18 * sin(t + i), low ? 175 : 0, i < 4 ? 1 : -1, 1])
  }
  return out
}
// Where each framing puff goes: to its nearest cloud above the near rail. A cloud
// that no puff reaches splits off the nearest puff, so no cloud appears from nowhere.
let pairing
function pair() {
  const from = framing(0, 0.5, 10)
  // The near banks rise from below the rail later, so nothing glides to them.
  const { back, front } = settled(0, clouds.glide[1])
  const to = Object.entries({ back, front }).flatMap(([layer, list]) =>
    list.map((q, j) => [layer, j, q]),
  )
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const nearest = (list, q) =>
    list.reduce((best, x, i) => (d(x, q) < d(list[best], q) ? i : best), 0)
  const live = from.map((q, i) => i).filter((i) => from[i][2] > 0)
  const out = live.map((i) => [i, ...to[nearest(to.map((x) => x[2]), from[i])].slice(0, 2)])
  to.forEach(([layer, j, q]) => {
    if (out.some(([, l, k]) => l === layer && k === j)) return
    out.push([live[nearest(live.map((i) => from[i]), q)], layer, j])
  })
  return out
}
function drawPuff(c, [x, y, r, side, light], turn = 0, to = side) {
  if (r <= 0) return
  puff(c, x, y, r, side, light)
  if (turn > 0 && to !== side) {
    // A circle mirrored is the same circle: only its light changes sides.
    c.save()
    c.globalAlpha *= turn
    puff(c, x, y, r, to, light)
    c.restore()
  }
}
// Positions at the first settled shot, radii of the orbit, and rotation.
const pieces = [
  [29, 423, 41, -0.03, 'blue', -130, -40],
  [181, 550, 31, -0.3, 'die', -117, 96],
  [336, 666, 34, -0.76, 'green', -43, 100],
  [452, 601, 39, 0.39, 'blue', -87, -92],
  [549, 678, 32, -0.54, 'die', -7, 202],
  [336, 787, 43, 0.87, 'plum', -50, -108],
  [903, 651, 30, -0.23, 'plum', 83, -47],
  [1022, 593, 33, -0.34, 'green', 43, -81],
  [1128, 672, 35, -0.94, 'plum', 9, -71],
  [1219, 524, 36, -0.66, 'plum', -85, 90],
  [1379, 439, 38, 0.34, 'blue', -77, 88],
  [1049, 876, 40, -0.54, 'green', 94, 55],
  [1084, 772, 42, -0.89, 'red', -66, 62],
  [207, 742, 49, 0.48, 'blue', 81, 65],
]
function orbit(c, t) {
  for (const [x, y, r, a, type, dx, dy] of pieces) {
    const phase = (t - 4.35) * (2.76 + sin(x) * 0.3)
    const X = x + dx * sin(phase) + 35 * cos(x) * (1 - cos(phase))
    const Y = y + dy * sin(phase) + 47 * sin(x) * (1 - cos(phase))
    // The near die crosses the dealer's left shoulder on the way out.
    const close = x === 549
    const focus = close
      ? track(t, [
          [1.65, 724],
          [2.2, 620],
          [2.5, 534],
          [3, 461],
          [3.25, 427],
          [3.6, 462],
          [3.9, 516],
          [4.35, 678],
          [4.74, 644],
          [5.05, 497],
          [5.55, 454],
          [6.24, 530],
        ])
      : Y
    const emphasis = close ? 1 - ease(t, 6.1, 6.72) : 0
    if (type === 'die')
      die(
        c,
        close ? mix(X, 532, emphasis) : X,
        mix(Y, focus, emphasis),
        r,
        -0.46 + phase * 0.73,
        0.59 - phase * 0.65,
        a + 0.31 * sin(phase),
      )
    else chip(c, X, Y, r, 0.57 + 0.21 * sin(phase * 1.9 + x), a + 0.59 * sin(phase), t * 1.25 + x, type)
  }
}
// The large chip and the near banks that frame the caption, then the shade.
function drawFrame(c, t, compact, frame, near) {
  if (frame > 0) {
    transform(c, 0, 545 * (1 - frame))
    transform(c, compact ? 180 : 159, compact ? 393 : 517, 0, compact ? 1.45 : 1, compact ? 0.55 : 1)
    chip(c, 11 * cos(t), 9 * sin(t), 108, 0.41, 0.55 + 0.06 * sin(t), 0.4 * t, 'plum', true)
    c.restore()
    c.restore()
  }
  near()
  if (frame > 0) {
    c.save()
    c.globalAlpha = frame
    glow(c, 720, 598, compact ? 770 : 540, 263, '#00000fe6')
    box(c, 0, 720, 1440, 132, 0, grad(c, 0, 720, 0, 852, '#04041b00', '#020214a3'))
    c.restore()
  }
}
export function hero(canvas, t, p, intro, compact) {
  const c = stage(canvas, 1440, 852)
  box(c, 0, 0, 1440, 852, 0, '#000')
  const reveal = ease(intro, 1.45, 2.19)
  const pull = track(intro, [
    [1.48, 0],
    [1.78, 0.087],
    [2, 0.24],
    [2.22, 0.47],
    [2.5, 0.75],
    [2.7, 0.85],
    [2.96, 0.938],
    [3.29, 0.985],
    [3.6, 1],
  ])
  const recede = track(p, [
    [0.15, 0],
    [0.34, 0.06],
    [0.45, 0.27],
    [0.55, 0.55],
    [0.73, 1],
  ])
  const mobileWidth = compact ? Math.min(3.32, (canvas.clientHeight / canvas.clientWidth) * 1.69) : 1
  const mobileScale = compact ? 0.73 : 1
  const initial = mobileWidth > 1 ? 6 / mobileWidth : 7.25
  const zoom = mix(initial, mobileScale, pull) * (1 - recede * 0.84)
  const eyeY =
    track(intro, [
      [1.52, 394],
      [1.8, 405],
      [2.1, 429],
      [2.5, 501],
      [2.7, 538],
      [3, 566],
      [3.6, 604],
    ]) +
    (compact ? 63 * pull : 0) +
    recede * 94
  if (recede < 1) {
    // One camera for the entire intro and retreat. Scroll changes only the
    // projection. The dealer, wheel, flames and orbit keep their time and pose.
    transform(c, 720, eyeY, 0, zoom * mobileWidth, zoom)
    c.translate(-725, -604)
    c.globalAlpha = 1 - ease(p, 0.49, 0.707)
    if (reveal > 0) {
      c.save()
      c.globalAlpha *= reveal
      fire(c, t)
      c.restore()
    }
    const eyelid = 1 - ease(intro, 0.29, 0.51) * (1 - ease(intro, 0.66, 0.9))
    dealer(c, t, eyelid, 1 - reveal)
    if (reveal > 0) {
      c.save()
      c.globalAlpha *= reveal
      roulette(c, t)
      claws(c)
      orbit(c, t)
      c.restore()
    }
    c.restore()
  }
  // One set of clouds. The banks that hide the dealer glide into the settled
  // shot instead of fading out while a second set fades in.
  const morph = ease(p, ...clouds.glide)
  const frame = ease(p, 0.63, 1.18)
  if (intro > 1.8 && morph < 1) {
    const from = framing(t, p, intro)
    if (morph === 0) for (const q of from) drawPuff(c, q)
    else {
      pairing ??= pair()
      const to = settled(t, p)
      // Draw order moves from the banks' order to the settled order a step at a
      // time, so no cloud jumps in front of another. The two rails sit between
      // the layers of the settled shot.
      const count = to.back.length + to.front.length + to.near.length
      const rank = { back: 0, front: to.back.length, near: to.back.length + to.front.length }
      const moving = { back: [], front: [] }
      for (const [i, layer, j] of pairing) {
        const q = from[i],
          z = to[layer][j]
        const r = q[2] ? mix(q[2], z[2], morph) : 0
        const at = [mix(q[0], z[0], morph), mix(q[1], z[1], morph), r, q[3], mix(q[4], z[4], morph)]
        const key = mix(i / from.length, (rank[layer] + j) / count, morph)
        // Nothing that glides passes in front of the near rail.
        const slot = key < rank.front / count ? 'back' : 'front'
        moving[slot].push([key, at, z[3]])
      }
      const layer = (name) => {
        moving[name].sort((a, b) => a[0] - b[0])
        for (const [, q, side] of moving[name]) drawPuff(c, q, ease(morph, 0.25, 0.75), side)
      }
      sky(c, t, p, compact, layer, ease(p, 0.56, 0.678))
      drawFrame(c, t, compact, frame, () => to.near.forEach((q) => drawPuff(c, q)))
    }
  } else if (morph === 1) {
    const to = settled(t, p)
    sky(c, t, p, compact, (name) => to[name].forEach((q) => drawPuff(c, q)), 1)
    drawFrame(c, t, compact, frame, () => to.near.forEach((q) => drawPuff(c, q)))
  }
  if (intro < 0.32) box(c, 0, 0, 1440, 852, 0, `rgba(0,0,0,${1 - ease(intro, 0.046, 0.28)})`)
  texture(c, 0.14)
}
