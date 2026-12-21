import {
  clamp,
  cos,
  sin,
  grad,
  rad,
  glow,
  glint,
  poly,
  path,
  oval,
  transform,
  random,
  mix,
} from './paint.js'

// Coordinates refer to the full-width signup illustration. The two banks of
// clouds move independently of the peaks, so their edges need transparent bleed.
function layer(w, h, paint) {
  const tile = document.createElement('canvas')
  tile.width = w * 2
  tile.height = h * 2
  const c = tile.getContext('2d')
  c.scale(2, 2)
  paint(c)
  return tile
}

function ridge(c, rng, points, base, colors, rock, rough = 1) {
  const edge = [points[0]]
  function split([x, y], [X, Y]) {
    if (X - x < 1.5) {
      edge.push([X, Y])
      return
    }
    const mid = [(x + X) * 0.5, (y + Y) * 0.5 + (rng() - 0.5) * rough * Math.pow(X - x, 0.7)]
    split([x, y], mid)
    split(mid, [X, Y])
  }
  for (let i = 1; i < points.length; i++) split(points[i - 1], points[i])
  const top = Math.min(...points.map((p) => p[1]))
  c.save()
  c.clip(
    poly(c, [...edge, [edge.at(-1)[0], base], [edge[0][0], base]], grad(c, 0, top, 0, base, ...colors)),
  )
  // Slant the broken faces away from the light at the centre of the valley.
  for (let i = 1; i < edge.length; i++) {
    const [x, y] = edge[i],
      right = x > 720
    const lit = y > edge[i - 1][1] !== right
    const dy = (base - y) * (0.08 + rng() ** 2 * 0.65)
    const dx = (right ? -1 : 1) * dy * (0.24 + rng() * 0.56)
    const w = (0.4 + rng() ** 3 * 4) * rough
    const hue = rock ? (lit ? '#3556c3' : '#040517') : lit ? '#ff37ae' : '#4150e5'
    c.globalAlpha = rng() ** 4 * (rock ? 0.32 : 0.75)
    poly(
      c,
      [
        [x, y],
        [x + w, y - 1],
        [x + dx * 0.25 + w * 0.45, y + dy * 0.37],
        [x + dx, y + dy],
        [x + dx * 0.37 - w * 0.2, y + dy * 0.5],
      ],
      grad(c, x, y, x + dx, y + dy, hue, hue + '00'),
    )
    c.globalAlpha = 0.28 * rng()
    path(c, `M${x} ${y}l${dx * 0.25} ${dy * 0.26}`, null, hue, 0.36)
  }
  if (rock) {
    for (let i = 0; i < edge.length * 4; i++) {
      const [x, y] = edge[Math.floor(rng() * edge.length)],
        Y = y + (base - y) * rng()
      const len = rng() ** 3 * 18
      c.globalAlpha = rng() ** 2 * 0.38
      path(
        c,
        `M${x} ${Y}l${len} ${-len * rng()}`,
        null,
        i % 3 === 0 ? '#2451b0' : '#020416',
        0.2 + rng(),
      )
    }
  }
  c.restore()
}

function sky(c) {
  const rng = random(4623)
  c.fillStyle = grad(
    c,
    0,
    0,
    0,
    534,
    '#010419',
    [0.31, '#030e3a'],
    [0.52, '#1d2e7b'],
    [0.67, '#ed469c'],
    [0.8, '#ffb078'],
    '#fd62bf',
  )
  c.fillRect(0, 0, 1440, 538)
  glow(c, 755, 243, 667, 212, '#0e6ebe63')
  glow(c, 720, 187, 451, 139, '#1955bd')
  glow(c, 1118, 212, 304, 126, '#0ebab370')
  glow(c, 296, 235, 266, 99, '#138ab9a1')
  for (let i = 0; i < 13500; i++) {
    const x = rng() * 1440,
      y = rng() * 371,
      r = rng() ** 3
    c.globalAlpha = (0.14 + rng() ** 2 * 0.69) * (1 - clamp((y - 221) / 156))
    if (i % 377 === 0) glint(c, x, y, 1 + r * 2)
    else if (i % 19 === 0) path(c, `M${x} ${y}l${2 + r * 5} ${-3 - r * 5}`, null, '#b5dfff', 0.36)
    else oval(c, x, y, 0.17 + r * 0.6, 0.17 + r * 0.6, '#d4edff')
  }
  c.globalAlpha = 1
  const peaks = (pts, colors = ['#020323', '#030629', '#100c46', '#d13599']) =>
    ridge(c, rng, pts, 414, colors, false, 1.17)
  peaks(
    [
      [0, 220],
      [117, 296],
      [177, 274],
      [227, 297],
      [286, 238],
      [340, 281],
      [380, 265],
      [413, 237],
      [439, 286],
      [458, 268],
      [496, 318],
      [540, 353],
    ],
    ['#10083c', '#143380', '#cf3690'],
  )
  peaks([
    [0, 195],
    [52, 197],
    [90, 232],
    [102, 231],
    [121, 267],
    [134, 254],
    [178, 323],
    [227, 304],
    [263, 264],
    [328, 198],
    [345, 219],
    [356, 216],
    [381, 255],
    [390, 244],
    [432, 310],
    [486, 330],
    [538, 402],
  ])
  peaks(
    [
      [184, 339],
      [291, 303],
      [354, 334],
      [376, 313],
      [398, 336],
      [417, 327],
      [445, 352],
      [470, 341],
      [551, 408],
    ],
    ['#0b0937', '#211865', '#fd5895'],
  )
  peaks(
    [
      [930, 359],
      [991, 299],
      [1009, 310],
      [1029, 292],
      [1041, 301],
      [1072, 280],
      [1216, 254],
      [1326, 262],
      [1440, 233],
    ],
    ['#271960', '#463089', '#e63791'],
  )
  peaks([
    [979, 395],
    [1029, 313],
    [1065, 262],
    [1082, 285],
    [1118, 234],
    [1136, 257],
    [1150, 231],
    [1161, 242],
    [1178, 198],
    [1190, 199],
    [1206, 174],
    [1228, 188],
    [1262, 233],
    [1270, 229],
    [1294, 266],
    [1312, 254],
    [1357, 305],
    [1440, 247],
  ])
  glow(c, 496, 420, 136, 83, '#ffbd80')
  glow(c, 1042, 404, 157, 99, '#ffb38b')
  glow(c, 720, 319, 394, 200, '#7865fc')
}

// Displace the painted lobes at several scales. The displacement is baked
// once, keeping the smallest curls attached as each cloud bank drifts.
function curl(c, rng) {
  const { width: w, height: h } = c.canvas
  const src = c.getImageData(0, 0, w, h),
    dest = c.createImageData(w, h)
  const input = new Uint32Array(src.data.buffer),
    output = new Uint32Array(dest.data.buffer)
  const dx = new Float32Array(w * h),
    dy = new Float32Array(w * h)
  for (const size of [64, 32, 16, 8, 4]) {
    const stride = Math.ceil(w / size) + 1
    const noise = Float32Array.from(
      { length: stride * (Math.ceil(h / size) + 1) * 2 },
      () => (rng() - 0.5) * Math.pow(size, 0.76) * 0.82,
    )
    for (let y = 0, i = 0; y < h; y++) {
      const row = Math.floor(y / size) * stride
      const v = (y % size) / size
      for (let x = 0; x < w; x++, i++) {
        const j = 2 * (row + Math.floor(x / size)),
          k = j + 2 * stride,
          u = (x % size) / size
        dx[i] += mix(mix(noise[j], noise[j + 2], u), mix(noise[k], noise[k + 2], u), v)
        dy[i] += mix(mix(noise[j + 1], noise[j + 3], u), mix(noise[k + 1], noise[k + 3], u), v)
      }
    }
  }
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const X = Math.min(w - 1, Math.max(0, Math.round(x + dx[i])))
      const Y = Math.min(h - 1, Math.max(0, Math.round(y + dy[i])))
      output[i] = input[Y * w + X]
    }
  c.putImageData(dest, 0, 0)
}

const palettes = [
  ['#020935', '#08114a', '#101962', '#112e82', '#195a93'],
  ['#050d50', '#091676', '#1022a1', '#2637bd', '#5d4ce3'],
  ['#0d1576', '#2016ac', '#4624ce', '#bd25d4', '#ff70dc'],
  ['#24178f', '#5118ca', '#be21da', '#ff49bd', '#ffafbb'],
  ['#6d209e', '#bf33ae', '#f245b1', '#ff9293', '#ffe0ae'],
]

function cloudBrush(c, rng) {
  return function puff(x, y, r, level) {
    const [base, mid, high, rim, edge] = palettes[level]
    // Most of the reflected light comes from below and behind the clouds.
    const hot = level >= 2
    function lobe(a, b, s, alpha) {
      const X = a - (hot ? 0.46 : 0.17) * s,
        Y = b + (hot ? 0.18 : 0.53) * s
      c.globalAlpha = alpha
      oval(c, a, b, s, s, rad(c, X, Y, s * 1.55, base, [0.53, mid], [0.73, high], [0.88, rim], edge))
      c.globalAlpha = 1
    }
    for (let i = 0; i < 15; i++) {
      const a = i * 0.34 - 3
      const s = r * (0.22 + rng() * 0.23),
        u = x + cos(a) * (r - 0.61 * s),
        v = y + sin(a) * (r - 0.61 * s)
      for (let j = 0; j < 6; j++) {
        const b = a + (j - 3) * 0.46
        lobe(u + cos(b) * s * 0.86, v + sin(b) * s * 0.86, s * (0.24 + rng() * 0.22), 0.75)
      }
      lobe(u, v, s, 0.95)
    }
    lobe(x, y, r * 0.94, 0.72)
    glow(c, x - r * 0.23, y + r * 0.25, 1.36 * r, 1.28 * r, base + 'ee')
    for (let i = 0; i < 8; i++) {
      const a = rng() * 4 - 2.6
      lobe(x + cos(a) * r * 0.57, y + sin(a) * r * 0.62, r * (0.26 + rng() * 0.22), 0.32)
    }
    if (hot) glow(c, x + r * 0.97, y, r * 0.65, r * 1.25, rim + '73')
  }
}

function clouds(c, right) {
  const rng = random(right ? 337 : 809)
  c.translate(80, -135)
  const puff = cloudBrush(c, rng)
  glow(c, 157, 429, 213, 102, '#101565')
  puff(-30, 343, 94, 0)
  puff(-16, 469, 92, 0)
  const groups = right
    ? [
        [392, 404, 37, 4],
        [354, 425, 55, 4],
        [313, 388, 56, 3],
        [268, 357, 39, 3],
        [319, 445, 51, 3],
        [411, 498, 40, 3],
        [3, 231, 43, 2],
        [195, 293, 54, 3],
        [163, 298, 57, 0],
        [119, 351, 57, 0],
        [235, 398, 58, 2],
        [283, 427, 40, 2],
        [66, 322, 55, 0],
        [19, 353, 79, 1],
        [142, 412, 71, 1],
        [212, 433, 49, 1],
        [313, 492, 49, 2],
        [382, 496, 29, 2],
        [35, 426, 94, 1],
        [87, 368, 47, 2],
        [151, 466, 42, 2],
        [191, 453, 36, 2],
        [251, 501, 37, 2],
        [339, 486, 37, 2],
        [408, 501, 29, 3],
        [363, 514, 37, 3],
        [298, 525, 37, 3],
        [208, 513, 34, 2],
        [24, 453, 88, 1],
        [119, 499, 52, 2],
      ]
    : [
        [475, 441, 45, 4],
        [436, 458, 51, 4],
        [397, 406, 39, 3],
        [351, 365, 40, 3],
        [233, 261, 59, 3],
        [203, 260, 55, 0],
        [141, 278, 61, 0],
        [30, 319, 56, 0],
        [162, 304, 56, 0],
        [279, 355, 43, 2],
        [225, 360, 43, 1],
        [87, 369, 64, 1],
        [333, 423, 41, 2],
        [284, 402, 40, 1],
        [244, 407, 55, 1],
        [209, 375, 34, 1],
        [389, 465, 41, 2],
        [448, 480, 43, 2],
        [344, 485, 61, 1],
        [253, 471, 47, 1],
        [150, 448, 74, 1],
        [55, 414, 61, 0],
        [8, 462, 75, 1],
        [101, 505, 72, 1],
        [210, 510, 54, 1],
        [339, 520, 54, 1],
      ]
  for (const args of groups) puff(...args)
  c.globalCompositeOperation = 'lighter'
  const spots = right
    ? [
        [253, 292, 37, 60],
        [314, 390, 58, 85],
        [388, 415, 52, 71],
        [212, 453, 51, 68],
        [362, 497, 107, 62],
      ]
    : [
        [286, 264, 41, 66],
        [381, 361, 40, 51],
        [429, 402, 46, 43],
        [311, 359, 18, 47],
        [462, 419, 44, 35],
      ]
  for (const [x, y, w, h] of spots) glow(c, x, y, w, h, '#ff352e81')
  c.globalCompositeOperation = 'source-atop'
  glow(c, 141, 470, 306, 127, '#0b176b70')
  glow(c, 255, 522, 209, 93, right ? '#e62de065' : '#6333f04b')
  glow(c, 82, 405, 146, 89, '#0a1a6f99')
  glow(c, 190, right ? 247 : 198, 125, 76, '#159fa53d')
  glow(c, 418, 451, 140, 92, '#f739a64a')
  if (right) {
    glow(c, 298, 547, 206, 53, '#ff5bb6')
    puff(294, 467, 31, 2)
    puff(337, 485, 26, 2)
    puff(365, 508, 23, 3)
    puff(235, 488, 28, 2)
    glow(c, 331, 539, 188, 38, '#ff83ad')
    puff(320, 420, 29, 2)
    puff(357, 468, 24, 2)
    puff(390, 481, 25, 3)
    puff(256, 496, 21, 3)
    glow(c, 317, 499, 155, 54, '#f532cc59')
  }
  if (right) {
    puff(273, 450, 36, 2)
    puff(203, 446, 32, 2)
    puff(160, 484, 31, 2)
    puff(321, 486, 24, 3)
    puff(370, 506, 19, 3)
    puff(296, 514, 21, 3)
    glow(c, 214, 329, 111, 75, '#3e1bcb86')
    glow(c, 240, 316, 58, 46, '#ff259f6d')
    glow(c, 244, 480, 129, 90, '#b118ed79')
  } else {
    puff(363, 418, 36, 2)
    puff(313, 444, 40, 1)
    puff(400, 439, 23, 2)
    glow(c, 256, 272, 41, 64, '#6414f49c')
    glow(c, 320, 478, 95, 71, '#6122d67a')
  }
  glow(c, 119, 361, 196, 206, '#030f6b67')
  glow(c, 202, right ? 310 : 252, 101, 77, '#0b0f655c')
  glow(c, 256, right ? 365 : 260, 91, 93, '#2b1aff4a')
  curl(c, rng)
}

function hills(c) {
  const rng = random(245)
  c.translate(0, -373)
  const crags = (pts, base, colors) => ridge(c, rng, pts, base, colors, true, 0.86)
  crags(
    [
      [0, 516],
      [138, 496],
      [186, 504],
      [211, 495],
      [234, 491],
      [248, 493],
      [260, 485],
      [282, 493],
      [341, 476],
      [394, 492],
      [467, 538],
    ],
    538,
    ['#10176a', '#081043', '#243190'],
  )
  const puff = cloudBrush(c, rng)
  for (const [x, y, r] of [
    [660, 505, 18],
    [626, 490, 24],
    [586, 473, 28],
    [529, 430, 35],
    [485, 455, 38],
    [435, 465, 24],
  ])
    puff(x, y, r, 2)
  puff(561, 454, 26, 2)
  glow(c, 549, 433, 67, 42, '#101489ac')
  glow(c, 532, 417, 49, 37, '#1c1fafa5')
  glow(c, 588, 463, 53, 37, '#ff4aee85')
  glow(c, 610, 469, 45, 23, '#fa5ebac4')
  glow(c, 654, 487, 52, 24, '#ec46c5a8')
  crags(
    [
      [230, 532],
      [331, 496],
      [359, 474],
      [404, 458],
      [432, 468],
      [458, 455],
      [482, 452],
      [512, 433],
      [549, 424],
      [567, 426],
      [582, 448],
      [577, 471],
      [599, 466],
      [619, 473],
      [639, 488],
      [657, 490],
      [673, 505],
      [691, 484],
      [718, 482],
      [742, 471],
      [765, 489],
      [807, 458],
      [829, 440],
      [851, 459],
      [870, 455],
      [896, 474],
      [891, 494],
      [932, 491],
      [964, 508],
      [984, 517],
      [1005, 515],
      [1048, 532],
    ],
    536,
    ['#020317', '#04071d', '#0b1c55'],
  )
  glow(c, 543, 520, 171, 42, '#1b57c48c')
  glow(c, 871, 532, 156, 29, '#234fa29b')
  glow(c, 663, 535, 420, 17, '#020521')
  crags(
    [
      [116, 534],
      [217, 517],
      [261, 515],
      [304, 523],
      [351, 511],
      [398, 534],
    ],
    536,
    ['#080c32', '#040725'],
  )
}

function rocks(c) {
  const rng = random(882)
  c.translate(0, -427)
  function island(pts, base, rough = 0.65) {
    const a = pts[0][0],
      b = pts.at(-1)[0]
    glow(c, (a + b) / 2, base, (b - a) * 0.69, 9, '#000011')
    ridge(c, rng, pts, base, ['#050622', '#000312', '#01020d'], true, rough)
    for (let i = 0; i < (b - a) / 4; i++) {
      const x = mix(a, b, rng()),
        y = base + rng() * 7
      oval(c, x, y, rng() * 32, 0.2 + rng() * 1.1, '#00011990')
    }
  }
  island(
    [
      [1090, 535],
      [1098, 530],
      [1109, 532],
      [1126, 529],
      [1135, 534],
      [1164, 531],
      [1182, 534],
      [1193, 530],
      [1213, 535],
    ],
    536,
    0.38,
  )
  island(
    [
      [222, 547],
      [278, 537],
      [292, 541],
      [313, 523],
      [355, 514],
      [383, 518],
      [455, 505],
      [479, 521],
      [495, 525],
      [517, 548],
    ],
    549,
  )
  island(
    [
      [-8, 458],
      [15, 470],
      [23, 500],
      [41, 503],
      [61, 488],
      [75, 493],
      [88, 531],
      [147, 554],
      [183, 547],
      [218, 553],
      [250, 579],
    ],
    580,
    1,
  )
  island(
    [
      [0, 538],
      [71, 566],
      [129, 588],
      [196, 600],
      [268, 594],
      [366, 607],
    ],
    609,
  )
  island(
    [
      [0, 592],
      [196, 610],
      [317, 618],
      [367, 614],
      [468, 623],
    ],
    627,
  )
  island(
    [
      [1078, 561],
      [1188, 546],
      [1204, 552],
      [1267, 523],
      [1325, 495],
      [1336, 507],
      [1392, 484],
      [1440, 491],
    ],
    562,
  )
  island(
    [
      [1272, 568],
      [1326, 533],
      [1348, 528],
      [1383, 473],
      [1419, 463],
      [1446, 444],
    ],
    570,
    1.29,
  )
  island(
    [
      [1018, 611],
      [1055, 591],
      [1094, 598],
      [1140, 578],
      [1181, 592],
      [1241, 602],
      [1285, 573],
      [1351, 580],
      [1440, 532],
    ],
    617,
    1,
  )
  for (let i = 0; i < 105; i++) {
    const y = [546, 558, 608, 578][i % 4],
      x = [970, 1041, 870, 180][i % 4] + rng() * 155
    oval(c, x, y + rng() * 3, rng() ** 4 * 11, 0.4 + rng() ** 3 * 2.8, '#01031c')
  }
}

let layers
export function scenery() {
  return (layers ??= {
    sky: layer(1440, 538, sky),
    left: layer(612, 440, (c) => clouds(c, false)),
    right: layer(612, 440, (c) => clouds(c, true)),
    hills: layer(1440, 164, hills),
    rocks: layer(1440, 198, rocks),
  })
}
