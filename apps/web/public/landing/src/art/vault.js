import {
  TAU,
  cos,
  sin,
  grad,
  rad,
  oval,
  glow,
  poly,
  path,
  box,
  transform,
  mix,
  track,
  ease,
  random,
  stage,
  texture,
} from './paint.js'
import { die, chip, spade, star } from './pieces.js'
import { dealer, fire } from './dealer.js'

function banana(c) {
  const skin = 'M-91 37Q-76 24 -38 19Q42 11 62 -63L68 -85L86 -82Q80 -58 85 -48C111 54 -34 106 -89 53Z'
  path(
    c,
    skin,
    grad(c, -27, -22, 11, 61, '#81346a', '#f59775', '#ae3753', '#431256', '#180e3d'),
    '#db437a',
    1.45,
  )
  path(c, 'M-80 34Q21 28 61 -45Q34 21 -36 42Z', '#ffae74')
  path(c, 'M-38 63Q85 47 80 -46Q73 23 -38 63', '#ff8d5c')
  path(c, 'M-90 34L-82 34L-78 52L-85 56Z M62 -67L68 -86L90 -82L85 -62Z', '#211348', '#923450')
  for (let i = 0; i < 3; i++)
    oval(c, -21 + 12 * sin((i * TAU) / 3), 41 - 9 * cos((i * TAU) / 3), 10, 10, '#1f123d')
  poly(
    c,
    [
      [-22, 40],
      [-29, 63],
      [-12, 61],
    ],
    '#1f123d',
  )
  transform(c, 55, 7, 0.4)
  c.font = 'bold 31px Georgia'
  c.fillStyle = '#f3826499'
  c.fillText('$', -9, 10)
  c.restore()
}
function phone(c) {
  box(c, -52, -82, 104, 170, 14, '#230e44', '#6f3674', 3)
  box(
    c,
    -52,
    -85,
    100,
    169,
    14,
    grad(c, -42, -70, 44, 71, '#482455', '#070825', '#260f3c', '#050617'),
    '#fc4b8c',
    1.5,
  )
  box(c, -45, -77, 86, 150, 7, grad(c, 7, -77, -17, 69, '#0e1245', '#442153', '#080623'))
  path(c, 'M-41 68V29L-26 9L-32 -14L-14 -5L7 -9L24 -18L19 5L36 16L29 66Z', '#070921')
  path(c, 'M-24 3L-11 6Q-12 12 -24 3 M0 5L11 -2Q6 7 0 5', '#e22486')
  box(c, -42, -68, 80, 27, 4, '#7d65a8')
  oval(c, -35, -60, 3, 3, '#231447')
  for (const [y, w] of [
    [-61, 55],
    [-54, 44],
    [-48, 24],
  ])
    box(c, -28, y, w, 3, 1.5, '#221a49')
  oval(c, 23, 36, 13, 13, rad(c, 18, 29, 20, '#fc6384', '#99114e', '#190c35'))
  box(c, -24, 76, 44, 1, 1, '#da8ba6')
}
function ticket(c) {
  path(
    c,
    'M-69 -83L69 -83V-68Q57 -60 69 -49V48Q57 60 69 68V83H-69V68Q-58 60 -69 48V-49Q-59 -60 -69 -68Z',
    grad(c, 50, -93, -61, 88, '#e33644', '#951435', '#281134'),
    '#eb4d6a',
    1.7,
  )
  box(c, -58, -75, 116, 147, 3, null, '#350825', 1.2)
  path(c, 'M-4 -42Q-2 -4 -39 2Q0 2 1 41Q4 3 36 -1Q5 -4 -4 -42', '#470924')
  for (let i = -52; i <= 52; i += 10) box(c, i, 53, 4, 1, 0, '#201131')
}
function chest(c, t, p) {
  const ember = ease(p, 5.04, 5.76),
    peek = ease(p, 5.28, 5.79)
  const edge = grad(c, 170, 115, 1254, 446, '#661141', '#180926', '#f94167', '#902157', '#ff874f')
  const top = [
    [145, 55],
    [1287, 12],
    [1205, 411],
    [216, 386],
  ]
  c.save()
  c.shadowBlur = 7
  c.shadowColor = '#be1e4060'
  poly(c, top, grad(c, 480, 40, 524, 397, '#02010c', '#090519', '#02000b'), edge, 4)
  c.restore()
  if (ember < 1) {
    c.save()
    c.globalAlpha = 1 - ember
    poly(c, top, '#010107', '#1b1147', 4)
    c.restore()
  }
  c.save()
  c.clip(poly(c, top))
  c.globalAlpha = ember
  transform(c, -105, -414, 0, 1.14, 1.18)
  fire(c, t, true)
  c.restore()
  // The same dealer peers over the hinge while the lid stays behind it.
  transform(c, 735, 790 - 441 * peek, 0, 1.74, 1.39)
  c.translate(-725, -604)
  dealer(c, t, 1, 0, true)
  c.restore()
  box(c, 0, 0, 1440, 245, 0, grad(c, 0, 51, 0, 155, '#000', '#0000'))
  c.restore()
  poly(
    c,
    [
      [216, 386],
      [1205, 411],
      [1483, 807],
      [-60, 785],
    ],
    grad(c, 761, 401, 763, 792, '#090016', '#2a0835', '#080320', '#030211'),
    edge,
    3,
  )
  const rng = random()
  for (let i = 0; i < 110; i++) {
    const u = rng(),
      v = rng()
    const x = 215 + u * 975 + (u - 0.5) * v * 358,
      y = 474 + v * 302
    const color = grad(c, x - 30, y - 40, x + 21, y + 44, '#8b2359', '#220b33', '#07061d', '#0d0a22')
    poly(
      c,
      [
        [x - 50, y],
        [x - 41, y - 22],
        [x - 2, y - 40],
        [x + 35, y - 15],
        [x + 44, y + 27],
        [x - 20, y + 39],
      ],
      color,
    )
    poly(
      c,
      [
        [x - 41, y - 22],
        [x - 2, y - 40],
        [x + 35, y - 15],
        [x - 8, y - 5],
      ],
      '#e72c6720',
    )
  }
  c.save()
  c.globalAlpha = ember
  c.shadowBlur = 9
  c.shadowColor = '#ff2255'
  path(c, 'M145 55L216 386L1205 411L1287 12', null, edge, 5)
  path(c, 'M216 386L1205 411', null, '#ffc49e', 1.3)
  c.restore()
  for (const s of [-1, 1]) {
    transform(c, 735 + s * 288, 507 + s * 8 - 123 * ease(p, 5.03, 5.26), 0, s, 1)
    for (const [x, y, r] of [
      [48, 3, 45],
      [6, -9, 55],
      [-31, 13, 41],
    ]) {
      transform(c, x, y, 0.41, 1, 0.87)
      glow(c, 0, -r * 0.5, 67, 61, '#ff155650')
      oval(
        c,
        0,
        0,
        r * 0.71,
        r,
        rad(c, 14, 11, r * 1.25, '#03000b', '#060011', '#240024', '#ce1646'),
        '#ed2258',
        2,
      )
      path(c, 'M-14 -15Q-29 13 -8 48Q-16 14 -14 -15', '#020014')
      c.restore()
    }
    c.restore()
  }
}
// Initial center, resting center inside the case, initial and final rotation.
const props = [
  ['chip', 85, 254, 260, 492, 0.8, 0.41, 52, 66],
  ['chip', 1338, 235, 1205, 548, -0.67, -0.62, 54, 70],
  ['chip', 1264, 536, 1076, 731, -0.64, -0.54, 55, 79],
  ['ace', 307, 318, 461, 554, -0.46, -0.34, 143, 177],
  ['phone', 756, 257, 848, 567, 0.27, 0.23, 1, 1.36],
  ['ticket', 1009, 284, 1038, 570, 0.39, 0.24, 1, 1.35],
  ['banana', 546, 247, 632, 556, 0.02, 0.04, 1, 1.47],
  ['die', 1488, 512, 1205, 650, -0.3, 0.21, 54, 68],
  ['chip', 107, 466, 315, 671, 0.75, 0.51, 163, 192],
  ['die', 474, 411, 692, 709, 0.52, 0.41, 43, 56],
  ['star', 1207, 371, 991, 694, 0.44, 0.29, 158, 205],
]
// Portrait layout positions the same props inside the narrower visible area.
const portrait = [
  [426, 116],
  [1005, 91],
  [980, 462],
  [504, 287],
  [796, 216],
  [965, 272],
  [621, 157],
  [1086, 373],
  [364, 500],
  [656, 355],
  [818, 446],
]
export function vault(canvas, t, p, compact) {
  const c = stage(canvas, 1440, 852, compact)
  box(c, -200, -180, 1840, 1220, 0, '#010208')
  const spread = ease(p, 2.56, 2.905)
  const rise = track(p, [
    [4.39, 0],
    [4.53, 0.22],
    [4.75, 0.83],
    [4.92, 1],
  ])
  // The camera follows the contents down into the case, then pushes in.
  const push = ease(p, 4.97, 5.84)
  transform(c, 720, 426, 0, 1 - 0.18 * rise * (1 - push))
  c.translate(-720, -426)
  transform(c, 0, (1 - rise) * 840)
  if (rise > 0) chest(c, t, p)
  c.restore()
  if (rise > 0 && push < 1) {
    c.save()
    c.globalAlpha = rise * (1 - push)
    path(c, 'M-34 810L210 385L1207 406L1483 808ZM-29 818H1474L1463 873H-26Z', null, '#241047', 10)
    path(c, 'M-56 809L-33 -160M1494 810L1492 -130M145 55L33 -182M1287 12L1394 -162', null, '#151035', 8)
    c.restore()
  }
  for (const [i, [name, x, y, X, Y, a, A, w, W]] of props.entries()) {
    // The ticket and the star fall first. The banana and phone hang in
    // the air until the second beat. Each piece lands on its own arc.
    const delay = [0.16, 0.15, 0.07, 0.14, 0.27, 0, 0.26, 0.09, 0.08, 0.15, 0.01][i]
    const fall = ease(p, 4.11 + delay, 4.77 + delay * 0.59)
    const settle = sin(fall * Math.PI)
    const bob = sin(t * 1.46 + i)
    const [fromX, fromY] = compact ? portrait[i] : [x, y]
    const posX = mix(
      720,
      mix(fromX + bob * 11, X, fall),
      (i < 2 ? 0.38 : 0.135) + (i < 2 ? 0.62 : 0.865) * spread,
    )
    const drop = track(p, [
      [3.65, 0],
      [4.11, -76],
      [4.31, -92],
      [4.56, -237],
      [4.86, 0],
    ])
    const posY =
      mix(i < 2 ? 276 : 421, mix(fromY + 8 * cos(t + i) + drop, Y, fall), spread) +
      settle * (i === 10 ? 165 : -21)
    const theta = mix(a + 0.09 * bob, A, fall) + settle * (i % 2 ? 0.55 : -0.65) + (1 - spread) * 0.36
    const size = mix(compact ? 0.88 * w : w, W, fall) * (1 + (i < 2 ? 0.16 : 0.02) * (1 - spread))
    if (settle > 0.005) {
      c.save()
      c.globalAlpha = settle
      const trail = grad(c, posX, posY - 454, posX, posY, '#571ad500', '#5926bb29', '#db17684a')
      for (let strand = -3; strand <= 3; strand++) {
        const x0 = posX + strand * 10
        const dx = (fromX - X) * 0.31 + strand * 2
        poly(
          c,
          [
            [x0 + dx - 3, posY - 495],
            [x0 + dx + 3, posY - 495],
            [x0 + 6, posY],
            [x0 - 3, posY],
          ],
          trail,
        )
      }
      c.restore()
    }
    transform(c, posX, posY, theta, 1 - settle * 0.62, 1)
    if (fall > 0.85) glow(c, 0, -size * 0.34, Math.max(67, size), Math.max(51, size * 0.52), '#ff1a4434')
    if (name === 'chip')
      chip(
        c,
        0,
        0,
        size,
        (w < 100 ? 0.37 : 0.49) + 0.09 * bob * (1 - fall),
        0,
        t * 0.35 + i,
        'plum',
        true,
      )
    if (name === 'die')
      die(c, 0, 0, size, 0.9 + 0.3 * bob + 0.4 * fall, 0.41 + 0.25 * sin(i + t), 0.15, true)
    if (name === 'star') star(c, 0, 0, size)
    if (name === 'ace') spade(c, 0, 0, size, 0)
    if (name === 'ticket' || name === 'banana' || name === 'phone') {
      c.scale(size, size)
      ;({ ticket, banana, phone })[name](c)
    }
    c.restore()
    if (fall > 0.93) {
      c.save()
      c.globalCompositeOperation = 'screen'
      c.globalAlpha = (fall - 0.93) / 0.07
      glow(c, posX - 31, posY - 83, 102, 62, '#fd4c783d')
      c.restore()
    }
  }
  c.restore()
  box(
    c,
    0,
    0,
    1440,
    852,
    0,
    grad(c, 0, 0, 0, 852, '#01010ad9', [0.15, '#0000'], [0.55, '#0000'], '#03010b6e'),
  )
  c.save()
  c.globalAlpha = ease(p, 5.21, 5.77)
  box(c, 0, 477, 1440, 375, 0, grad(c, 0, 496, 0, 727, '#0000', '#000'))
  c.restore()
  if (spread < 1) {
    glow(c, 720, 431, 433, 244, '#f885e76a')
    glow(c, 720, 441, 295, 145, '#ffbcef35')
  }
  if (spread < 1) box(c, 0, 0, 1440, 852, 0, `rgba(0,0,9,${1 - ease(p, 2.53, 2.67)})`)
  texture(c, 0.16)
}
