import {
  TAU,
  cos,
  sin,
  grad,
  rad,
  glow,
  glint,
  poly,
  path,
  box,
  oval,
  transform,
  texture,
  stage,
  random,
} from './paint.js'
import { chip, die, spade } from './pieces.js'
import { landscape } from './landscape.js'

function coin(c, x, y, r, angle, colors, ratio = 0.89, depth = 12) {
  transform(c, x, y, angle, r / 60)
  const [edge, base, ink, shadow] = colors
  for (let i = depth; i >= 0; i--) {
    oval(
      c,
      -i,
      i * 0.6,
      60,
      60 * ratio,
      grad(c, -48, -45, 18, 50, shadow, edge, base, shadow),
      i % 2 ? shadow : ink,
      0.4,
    )
  }
  oval(c, 0, 0, 60, 60 * ratio, grad(c, -48, -47, 50, 52, base, edge, base), ink, 1.3)
  oval(c, 0, 0, 54, 54 * ratio, null, shadow, 1.1)
  c.scale(0.96, ratio)
  c.rotate(angle < -0.5 ? 0.35 : -0.47)
  path(
    c,
    'M-29 -22H12L-3 -8H-19Z M22 -8Q20 -21 7 -13Q-17 -5 -7 18Q6 38 27 15L21 7Q10 19 4 12Q-2 5 5 0Q11 -4 17 2Z',
    ink,
  )
  c.restore()
}
function shard(c, x, y, a, s = 1) {
  transform(c, x, y, a, s)
  poly(
    c,
    [
      [-24, 1],
      [-15, -14],
      [10, -19],
      [22, -7],
      [15, 12],
      [-5, 21],
      [-19, 15],
    ],
    grad(c, -22, -17, 13, 13, '#ff86f9', '#d105af', '#440257', '#18011a'),
  )
  poly(
    c,
    [
      [-24, 1],
      [-15, -14],
      [10, -19],
      [7, -8],
      [-5, -6],
      [-14, 7],
    ],
    '#f44fe4',
  )
  poly(
    c,
    [
      [10, -19],
      [22, -7],
      [15, 12],
      [7, -8],
    ],
    '#8c0882',
  )
  c.restore()
}
function sparkMark(c, x, y, w, angle = 0) {
  transform(c, x, y, angle, w / 42)
  path(
    c,
    'M-19 17Q-27 10 -16 -3Q-18 6 -14 7Q-16 -4 -8 -10L-8 -3C-6 -4 -4 -11 -6 -17Q5 -14 5 -5Q12 -7 10 -14Q20 -9 14 4L19 -2Q25 7 19 17L12 11L8 16Q9 4 5 2Q2 8 -3 -2Q-2 6 -7 8L-11 3Q-14 13 -10 16Z M-8 10L-1 13Q-6 16 -8 10 M1 13L8 10Q6 17 1 13',
    '#e6edff',
  )
  c.restore()
}
function gold(c) {
  const rng = random(252)
  box(c, 0, 0, 270, 387, 0, '#0c1227')
  transform(c, 135, 190)
  for (let i = 0; i < 34; i++) {
    const a = (i * TAU) / 34
    transform(c, 0, 0, a)
    const color = ['#03d785', '#fff153', '#2c924b', '#24ecbf', '#11522b', '#ffeb82'][
      Math.floor(rng() * 6)
    ]
    const light = grad(c, 0, 0, 210, 0, '#ffffb1', color, i % 7 === 0 ? '#137064' : '#030315')
    path(c, 'M-4 0Q120 -42 340 -19L335 46Q126 -2 -4 0', light)
    path(c, 'M-1 1Q153 -6 308 -22Q130 6 -1 1', i % 2 ? '#fffca783' : '#04ffc56a')
    c.restore()
  }
  c.restore()
  glow(c, 120, 193, 128, 152, '#fffa40')
  glow(c, 147, 204, 109, 143, '#fffa40')
  for (let i = 0; i < 92; i++) {
    const a = rng() * TAU
    transform(c, 135, 191, a)
    const d = 65 + 148 * rng()
    path(c, `M${d} 0 l${20 + rng() * 90} ${rng() * 6} l-22 2 Z`, i % 3 ? '#ffe55c44' : '#f900c876')
    c.restore()
  }
  shard(c, 76, 78, 0.12, 1.1)
  shard(c, 171, 100, 0.8, 1.29)
  shard(c, 224, 251, -0.41, 1.43)
  shard(c, 210, 0, 0.1, 3.1)
  shard(c, -35, 131, 0.6, 3.6)
  shard(c, 235, 386, 0.13, 3.6)
  coin(c, 141, 182, 62, -0.91, ['#fffc9a', '#ffd326', '#bc4000', '#de5515'], 0.72, 15)
  glint(c, 108, 132, 32, '#fffa94')
  glint(c, 178, 230, 31, '#fffeb0')
}
function blaze(c) {
  box(c, 0, 0, 270, 387, 0, '#09051b')
  transform(c, 134, 195)
  const rng = random(51)
  for (let i = 0; i < 26; i++) {
    transform(c, 0, 0, (i * TAU) / 26 + 0.13 * rng(), i % 3 === 0 ? -1 : 1, 1)
    const h = 85 + 161 * rng(),
      bend = rng() * 71
    const color = grad(
      c,
      0,
      0,
      0,
      -h,
      ...(i % 3
        ? ['#ffb158', '#ed415c', '#cb2149', '#590c38']
        : ['#bf3d72', '#662683', '#2621ac', '#090735']),
    )
    path(
      c,
      `M-18 0Q-41 -55 -14 -94 C11 -135 -57 -156 ${-bend} ${-h} Q-23 -156 7 -134 Q39 -112 12 -87 Q-11 -58 28 -14Z`,
      color,
    )
    path(
      c,
      'M-2 -22C-32 -87 26 -93 -14 -155Q19 -118 8 -91Q-6 -60 9 -26',
      i % 2 ? '#fc615fb2' : '#321e9bab',
    )
    c.restore()
  }
  c.restore()
  glow(c, 136, 192, 107, 100, '#ffab44')
  chip(c, 135, 194, 52, 0.77, -0.84, 0.22, 'black', true)
  sparkMark(c, 134, 192, 39, -0.74)
}
function prism(c) {
  oval(c, 22, -6, 74, 64, rad(c, 18, -35, 103, '#58d5ff', '#4d02d1', '#fa186b'))
  path(
    c,
    'M103 -8L125 -8L28 178Q14 191 10 172Z',
    grad(c, 17, 174, 99, 2, '#1e00ff', '#f2d712', '#f55b06', '#cc0017'),
  )
  path(
    c,
    'M119 113L206 95L264 304Z',
    grad(c, 130, 110, 273, 146, '#f59c40', '#4300cf', '#4e0bd5', '#9985ff', '#320068', '#d90330'),
  )
  oval(c, 105, 96, 31, 32, rad(c, 99, 84, 28, '#ffc79b', '#ffac94', '#fff302'))
}
function lucky(c) {
  glow(c, 135, 245, 114, 108, '#ff00fb')
  glow(c, 135, 228, 5, 130, '#e156ffcc')
  oval(
    c,
    135,
    242,
    78,
    81,
    rad(c, 135, 249, 83, '#ff7eff', '#81069965', '#3f2469', '#22134d'),
    '#ae77ff66',
  )
  glow(c, 135, 245, 61, 61, '#ff72f5')
  for (const d of [-1, 1]) {
    transform(c, 135, 245, 0, d, 1)
    const hand =
      'M132 76L77 80Q46 53 32 48Q38 39 52 44L65 50Q77 31 77 10Q76 -2 57 -13Q52 -21 76 -17L69 -38Q70 -56 84 -45Q108 2 132 27Z'
    path(c, hand, grad(c, 65, 26, 113, 49, '#e280ff', '#401a53', '#050415', '#060412'), '#b589d680')
    path(
      c,
      'M132 75L76 79C48 52 23 54 34 42Q38 38 62 50Q83 25 66 -1L50 -7Q41 -19 55 -18L75 -10L66 -41Q72 -55 82 -43L132 19Z',
      grad(c, 62, 44, 87, 81, '#271138', '#070211', '#010008'),
      '#b669b7',
      1,
    )
    path(c, 'M65 -14Q74 0 84 27Q90 5 74 -26', grad(c, 63, -18, 91, 20, '#fbafe9', '#372155', '#08030f'))
    c.restore()
  }
  transform(c, 135, 238, 0.55)
  oval(c, 2, 0, 33, 41, '#150829', '#de76fe')
  oval(
    c,
    0,
    0,
    31,
    40,
    grad(c, -32, 0, 37, 0, '#170628', '#411544', '#9a4b88', '#fff4c2', '#2c0e47'),
    '#ff98d8',
  )
  c.restore()
}
function chips(c) {
  const cool = ['#cacffe', '#dddffa', '#fff3ff', '#7675ba']
  coin(c, -25, 205, 64, 0.52, ['#fffdba', '#fdeba8', '#fff', '#777055'])
  coin(c, 76, 202, 68, -0.42, cool, 1)
  coin(c, 128, 268, 61, -0.3, ['#ff91fc', '#ff46e3', '#fff', '#a02382'], 1)
  coin(c, 192, 264, 65, -0.34, cool, 1)
  coin(c, 232, 334, 66, 0.38, ['#c0e4ff', '#5095f0', '#fff', '#395c99'])
}
function ribbons(c) {
  box(c, 0, 0, 557, 323, 0, grad(c, 0, 0, 0, 323, '#060318', '#01020d', '#000'))
  for (const [x, y, s] of [
    [58, 78, 1],
    [30, 105, 0.7],
    [338, 15, 0.65],
    [479, 196, 1.25],
    [130, 112, 1],
  ]) {
    transform(c, x, y, -0.15, s)
    poly(
      c,
      [
        [0, 11],
        [14, 0],
        [34, -6],
        [23, 10],
      ],
      grad(c, 0, 0, 30, 5, '#212896', '#fd7ad7', '#330e84'),
    )
    c.restore()
  }
  const paint = grad(
    c,
    40,
    -7,
    500,
    45,
    '#110c94',
    '#1946fa',
    '#eb66d3',
    '#2733ad',
    '#ff8f95',
    '#2e0c86',
  )
  path(c, 'M35 -50C169 237 460 71 575 -48C396 56 248 18 180 -88Z', paint)
  path(
    c,
    'M138 -45Q323 131 571 -62L580 9Q321 193 138 -45',
    grad(c, 0, -53, 0, 93, '#ffa5f9', '#2d1cbd', '#020533'),
  )
  chip(c, 290, 71, 57, 0.6, 0.65, 1, 'black', true)
  sparkMark(c, 291, 67, 40, 0.54)
  chip(c, 450, 52, 58, 0.75, -0.75, 0.4, 'black', true)
  sparkMark(c, 448, 50, 40, -0.68)
  path(
    c,
    'M-7 36Q64 -2 135 62C346 262 466 13 590 32V183C467 129 414 240 289 197C428 176 251 186 156 111C82 41 49 15 -7 50Z',
    grad(c, 291, 36, 318, 206, '#010537', '#140d74', '#4b26af', '#172dca', '#05062e'),
  )
  path(c, 'M74 -57C224 91 272 161 552 33L590 83C283 204 182 134 74 -57', paint)
  path(
    c,
    'M88 -69C200 43 220 95 344 122C199 106 155 74 88 -69M288 140Q406 160 586 31Q529 108 288 140',
    grad(c, 46, 7, 408, 91, '#ff99de', '#464bea', '#ff6489', '#301e99', '#ff94cd'),
  )
  path(
    c,
    'M106 -8Q218 112 321 113Q213 110 106 -8M123 45C254 160 420 170 565 50Q444 124 381 120L410 111C285 137 166 62 123 45',
    grad(c, 103, 0, 525, 48, '#5857fc', '#ff94bf', '#0e0b64', '#5245fa', '#ffa6a5'),
  )
  path(c, 'M-10 46Q41 -12 138 67Q37 5 -10 46M131 32Q226 156 323 135Q243 149 131 32', '#152dd2')
  path(
    c,
    'M103 24L208 96L178 87L253 130Q143 82 103 24M293 152Q369 148 539 76L405 146L438 128Q341 165 293 152',
    paint,
  )
  path(c, 'M323 219Q457 119 578 121Q452 145 323 219', paint)
}
export function gem(canvas, t) {
  const c = stage(canvas, 556, 323)
  box(c, 0, 0, 556, 323, 0, '#000')
  poly(
    c,
    [
      [0, 262],
      [450, 209],
      [556, 238],
      [556, 323],
      [0, 323],
    ],
    grad(c, 0, 0, 556, 0, '#26019d', '#5508fc', '#4714ea'),
  )
  poly(
    c,
    [
      [0, 264],
      [408, 216],
      [423, 257],
      [0, 292],
    ],
    '#16007f98',
  )
  poly(
    c,
    [
      [424, 256],
      [556, 237],
      [556, 269],
    ],
    '#8c36ff66',
  )
  glow(c, 426, 256, 97, 17, '#fd62ff82')
  const ring = (n, w, h, y, offset) =>
    Array.from({ length: n }, (_, i) => {
      const a = (TAU * i) / n + t * 0.63 + offset
      return [426 + w * cos(a), y + h * sin(a) + cos(a) * 7 * sin(t)]
    })
  const crown = ring(8, 71, 17, 126, 0),
    rim = ring(8, 114, 29, 166, 0),
    mid = ring(8, 112, 27, 179, 0)
  const colors = ['#271091', '#d89bff', '#786bff', '#2805ac', '#9874fa', '#391fbe', '#f3d0ff', '#5733db']
  for (const i of [...rim.keys()].sort((i, j) => rim[i][1] - rim[j][1])) {
    const j = (i + 1) % 8
    const a = rim[i],
      b = rim[j],
      A = crown[i],
      B = crown[j]
    const face = (pts, k) =>
      poly(
        c,
        pts,
        grad(c, ...pts[0], ...pts[1], colors[(i + k) % 8], colors[(i + k + 3) % 8]),
        '#e9cbff55',
        0.65,
      )
    face([mid[i], mid[j], [426, 256]], 3)
    face([a, b, mid[j], mid[i]], 2)
    face([a, A, b], 1)
    face([A, B, b], 0)
  }
  poly(c, crown, grad(c, 366, 112, 492, 134, '#8b66ee', '#f3d4ff', '#b892ff'))
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8
    poly(c, [crown[i], crown[j], [426, 126]], i % 2 ? '#f6ddff51' : '#bf74ff22')
    if (mid[i][1] > 176) poly(c, [mid[i], mid[j], [426, 256]], i % 3 ? '#14036461' : '#fbd4ff5c')
  }
  glint(c, rim[2][0], rim[2][1], 9 + 6 * sin(t * 4))
  texture(c, 0.06)
}
export function illustrate(name) {
  // Static pieces are vector-drawn once at print resolution, then shared by
  // the identical faces in the carousel instead of redrawing every frame.
  const tile = document.createElement('canvas')
  const wide = ['ribbons', 'aurora-start'].includes(name)
  const w = wide ? 557 : 270,
    h = ['blaze', 'gold', 'aurora-start'].includes(name) ? 387 : 323
  tile.width = w * 4
  tile.height = h * 4
  const c = tile.getContext('2d')
  c.scale(4, 4)
  box(c, 0, 0, w, h, 0, '#000')
  if (name === 'support') {
    spade(c, 73, 271, 143, -0.61)
    die(c, 222, 286, 47, 0.54, -0.65, 0.48, true)
  } else if (name === 'aurora-start') {
    c.scale(w / 1440, h / 624)
    landscape(c, 1.2)
  } else ({ prism, gold, blaze, lucky, chips, ribbons })[name](c)
  texture(c, 0.19)
  return new Promise((resolve) =>
    tile.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : tile.toDataURL()), 'image/png'),
  )
}
