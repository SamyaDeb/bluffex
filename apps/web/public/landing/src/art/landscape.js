import {
  cos,
  sin,
  grad,
  glow,
  poly,
  oval,
  transform,
  texture,
  stage,
  random,
  mix,
  clamp,
  ease,
  track,
} from './paint.js'
import { scenery } from './horizon.js'

// A soft vertical ray has a bright lower fold and a diffuse trailing curtain.
// Stamp it along moving Bézier curves so the light pools where a fold turns.
function ray() {
  const beam = document.createElement('canvas')
  beam.width = 96
  beam.height = 192
  const c = beam.getContext('2d')
  const data = c.createImageData(96, 192)
  for (let y = 0, i = 0; y < 192; y++)
    for (let x = 0; x < 96; x++, i += 4) {
      const X = x - 48,
        Y = y - 139
      const core = Math.exp(-((X * X) / 114 + (Y * Y) / 41))
      const haze = Math.exp(-((X * X) / 570 + (Y * Y) / (Y < 0 ? 5100 : 730)))
      const ray = Math.exp(-((X * X) / 83 + (Y * Y) / (Y < 0 ? 1700 : 240)))
      data.data[i] = 104 * core + 1
      data.data[i + 1] = 255
      data.data[i + 2] = 76 + 34 * core
      data.data[i + 3] = 255 * (0.34 * core + 0.158 * ray + 0.047 * haze)
    }
  c.putImageData(data, 0, 0)
  return beam
}
let beam, lights
function curtains(c, u, t) {
  beam ??= ray()
  if (!lights) {
    lights = document.createElement('canvas')
    lights.width = 1440
    lights.height = 335
  }
  const g = lights.getContext('2d')
  g.clearRect(0, 0, 1440, 335)
  g.globalCompositeOperation = 'screen'
  function ribbon(x, y, a, b, d, e, X, Y, power, width = 1, taper = 0.2) {
    const n = Math.ceil(
      (Math.hypot(x - a, y - b) + Math.hypot(a - d, b - e) + Math.hypot(d - X, e - Y)) / 4,
    )
    for (let i = 0; i < n; i++) {
      const v = i / n,
        w = 1 - v
      const px = x * w ** 3 + 3 * a * v * w * w + 3 * d * w * v * v + X * v ** 3
      const py = y * w ** 3 + 3 * b * v * w * w + 3 * e * w * v * v + Y * v ** 3
      const strength = 0.86 + 0.09 * sin(px * 0.134 + t * 3) + 0.05 * sin(px * 0.49 + t * 4)
      g.globalAlpha = clamp(power * strength * mix(taper, 1, v) * Math.min(1, w * 24 + 0.14))
      g.drawImage(beam, px - 48 * width, py - 139 * width, 96 * width, 192 * width)
    }
  }
  const x = track(u, [
    [0, -300],
    [0.42, 175],
    [0.72, 410],
    [1, 516],
  ])
  const y = 46 + Math.max(0, x) * 0.217
  // Left-hand curtains sweep across the valley before crossing the glass.
  ribbon(
    -85,
    44 + 30 * u,
    170,
    111 + 20 * u,
    439,
    112 + 68 * u,
    577,
    193 + 29 * u,
    0.25 + 0.83 * ease(u, 0.18, 0.47) - 0.38 * ease(u, 0.72, 1),
    0.85,
    0.16,
  )
  ribbon(-52, 150, 260, 165, 294, 228, 503, 255, 0.21 * ease(u, 0.6, 1), 0.73, 0.05)
  if (x > -110) {
    ribbon(x - 590, y - 193, x - 271, y - 78, x - 16, y - 36, x, y, 1.01, 0.89, 0.05)
    ribbon(x - 422, y - 112, x - 197, y - 53, x - 71, y - 18, x, y - 3, 0.85, 0.73, 0.59)
    ribbon(x - 382, y - 61, x - 307, y - 107, x - 86, y - 38, x, y, 0.35, 1.35, 0.37)
  }
  const tipX = track(u, [
    [0, 883],
    [0.34, 1019],
    [0.57, 1031],
    [1, 1002],
  ])
  const tipY = track(u, [
    [0, 97],
    [0.36, 144],
    [0.7, 168],
    [1, 143],
  ])
  ribbon(748 - 235 * u, -89, 777 - 100 * u, -2, tipX, tipY - 70, tipX, tipY, 0.52 + 0.55 * u, 1.06, 0.75)
  ribbon(
    tipX - 183,
    tipY + 74,
    tipX - 66,
    tipY + 22,
    tipX + 20,
    tipY + 41,
    tipX - 4,
    tipY,
    0.71 * ease(u, 0.07, 0.37),
    0.94,
    0,
  )
  ribbon(
    tipX - 123,
    tipY - 64,
    tipX - 45,
    tipY - 10,
    tipX - 22,
    tipY + 31,
    tipX - 60,
    tipY + 45,
    0.45 * u,
    1.14,
    0,
  )
  const bend = sin(u * 6.28)
  ribbon(
    1140 - 24 * bend,
    -64,
    1056 + 32 * u,
    86,
    1150 - 51 * Math.max(0, bend),
    132,
    1145 - 27 * Math.max(0, bend),
    203,
    0.74,
    0.83,
    0.93,
  )
  ribbon(986, 241, 1106, 224, 1155 - 31 * bend, 233, 1145 - 27 * Math.max(0, bend), 191, 0.42, 0.61, 0)
  for (let i = 0; i < 4; i++) {
    const end = 1104 + 66 * u + i * 29
    ribbon(
      1498 - 206 * u + i * 45,
      -75,
      1322 - 112 * u,
      45 - 80 * u,
      end - 31,
      101 - 78 * u,
      end,
      220 - 136 * u - i * 32,
      0.47 - i * 0.076,
      0.77,
      0.12,
    )
  }
  c.save()
  c.globalCompositeOperation = 'screen'
  c.drawImage(lights, 0, 0)
  c.globalCompositeOperation = 'lighter'
  c.globalAlpha = 0.22
  c.drawImage(lights, 0, 0)
  c.globalAlpha = 1
  c.globalCompositeOperation = 'screen'
  glow(c, x - 78, y - 39, 115, 69, '#02ff6a4b')
  glow(c, 446, 156, 142, 91, '#0bcda044')
  glow(c, tipX - 46, tipY - 10, 86, 90, '#02ff7968')
  c.restore()
}

function flare(c, x, y, w, h, angle, color) {
  transform(c, x, y, angle)
  glow(c, 0, 0, w, h, color)
  c.restore()
}

// Cut all three rings out of the same projected opening. Their offset is the
// depth into the glass, so the far lip hides the end of the polished insert.
function pip(c, x, y, w, h, angle, depth, shine) {
  transform(c, x, y, angle)
  const left = h > w * 0.6
  const chrome = grad(
    c,
    -w,
    0,
    w,
    0,
    ...(left
      ? ['#d7f6ff', '#6186ed', '#fbffff', '#5a78df', '#001048', '#000824']
      : ['#ff93f2', '#c6b5f6', '#f2ffff', '#eab8fb', '#8a8de4', '#ffb9fd']),
  )
  const steel = grad(
    c,
    -w,
    0,
    w,
    0,
    ...(depth < 0
      ? ['#103185', '#72c9ff', '#3647bc', '#ba91ed', '#3b55c5', '#152664']
      : ['#10032b', '#343d84', '#5463be', '#252475', '#164fb0']),
  )
  const inside = grad(
    c,
    -w * 0.74,
    -h * 0.65,
    w * 0.64,
    h * 0.74,
    '#fafaff',
    '#d2edff',
    '#9c87e3',
    '#ebbeef',
    '#fff5ff',
  )
  glow(c, 0, 0, w * 1.5, h * 2, '#315bfc94')
  const hole = oval(c, 0, 0, w, h, chrome)
  c.save()
  c.clip(hole)
  if (!left) oval(c, 0, depth * 0.52, w, h, steel)
  oval(c, 0, depth, w, h, inside, '#ffffff69', 0.85)
  c.globalCompositeOperation = 'screen'
  flare(c, shine, -depth * 0.34, w * 0.41, h * 2, 0.31, '#fbf3ffbe')
  if (left) {
    flare(c, 7, -4, 32, 25, -0.27, '#e5ffffaa')
    flare(c, -11, -h, 7, 11, 0, '#e5ffff')
  }
  c.restore()
  c.lineWidth = 1
  c.strokeStyle = grad(c, -w, -h, w, h, '#f4ebff', '#cddfff77', '#04063874', '#b4e8ff')
  c.stroke(hole)
  c.restore()
}

// A single outline carries the rounded corners across adjacent faces.
function bevel(points, radius) {
  const outline = new Path2D()
  const corner = (a, b) => {
    const r = radius / Math.hypot(b[0] - a[0], b[1] - a[1])
    return [mix(a[0], b[0], r), mix(a[1], b[1], r)]
  }
  outline.moveTo(...corner(points[0], points.at(-1)))
  points.forEach((p, i) => {
    if (i) outline.lineTo(...corner(p, points[i - 1]))
    outline.quadraticCurveTo(...p, ...corner(p, points[(i + 1) % points.length]))
  })
  outline.closePath()
  return outline
}

let etching
function glassTexture() {
  const tile = document.createElement('canvas')
  tile.width = 1200
  tile.height = 1024
  const g = tile.getContext('2d')
  g.scale(2, 2)
  const rng = random(302)
  for (let i = 0; i < 9400; i++) {
    const x = rng() * 600,
      y = rng() * 512
    const l = 0.3 + 9 * rng() ** 7
    const a = x > 425 ? -1.9 : -0.64 + (rng() - 0.5) * 1.2
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + l * cos(a), y + l * sin(a))
    g.lineWidth = rng() * 0.8
    g.strokeStyle = i % 3 ? '#00012c4b' : '#d7ecff50'
    g.stroke()
  }
  return tile
}

function glass(c, u, t) {
  const early = (1 - u) ** 2
  transform(c, 752 + 5 * early, 320 + 4 * early - 1.4 * sin(u * 3.14), 0.017 * early)
  c.translate(-752, -320)
  const p = [691, 81],
    a = [469, 262],
    b = [934, 192],
    m = [783, 343],
    d = [1038, 440],
    e = [522, 526],
    z = [752, 612]
  const sweep = track(u, [
    [0, 491],
    [0.42, 624],
    [0.7, 720],
    [1, 850],
  ])
  const shift = sin(t * 1.1)
  const silhouette = bevel([a, p, b, d, z, e], 7)
  const edge = grad(c, 469, 250, 1038, 380, '#f4acff', '#365adb', '#f7b5ff', '#4883c3', '#ffd9ff')
  c.save()
  c.clip(silhouette)
  function face(pts, base, paint) {
    c.save()
    c.clip(poly(c, pts, base))
    paint()
    c.restore()
  }
  face([a, p, m, e], grad(c, 572, 167, 668, 445, '#070632', '#02061d', '#07155f', '#162daa'), () => {
    poly(c, [a, [548, 195], [636, 449], e], grad(c, 504, 256, 578, 443, '#071136', '#010831', '#11218b'))
    poly(c, [[481, 344], [729, 186], m, e], grad(c, 627, 225, 662, 454, '#03072d', '#092880', '#070c3b'))
    flare(c, 604, 350, 47, 142, -0.29, '#164bdfb8')
    glow(c, 640, 313, 107, 100, '#024fffac')
    flare(c, 597, 367, 28, 148, -0.32, '#03053cdc')
    flare(c, 613, 374, 12, 103, -0.32, '#134ceac2')
    glow(c, 576, 444, 77, 47, '#3a2aff8e')
    flare(c, 532, 370, 59, 80, -0.34, '#911affee')
    flare(c, 519, 385, 72, 103, -0.25, '#7920ebaa')
    flare(c, 606, 342, 23, 117, -0.31, '#1f47ff67')
    glow(c, 525, 311 + 67 * u, 44, 63, '#ff36dd9d')
    glow(c, 600, 442, 134, 35, '#1538ffb5')
    glow(c, 640, 350, 50, 67, '#8845fc47')
    c.save()
    c.globalCompositeOperation = 'screen'
    c.globalAlpha = 1 - 0.44 * ease(u, 0.77, 1)
    const y = 273 - 92 * u
    flare(c, sweep - 91, y, 260, 42, 0.39, '#06ff859e')
    flare(c, sweep - 106, y + 47, 242, 21, 0.36, '#10ffa293')
    flare(c, 653, y + 21, 199, 66, 0.41, '#00c89d54')
    flare(c, sweep + 75, 322, 105, 185, -0.39, '#00cc925d')
    c.globalAlpha = sin(u * 3.14) ** 2
    glow(c, 657, 353, 51, 59, '#f4adfca4')
    c.globalAlpha = ease(u, 0.2, 1)
    glow(c, 684, 101, 90, 107, '#7022f5')
    c.restore()
  })
  face([p, b, d, m], grad(c, 768, 121, 944, 465, '#020524', '#080638', '#041453', '#224dd9'), () => {
    poly(c, [p, b, d, [846, 241]], grad(c, 854, 157, 805, 255, '#00031a', '#032291', '#185ef5'))
    poly(
      c,
      [[848, 241], b, d, [890, 386]],
      grad(c, 859, 342, 990, 292, '#3564ff', '#172fb6', '#000724', '#031246'),
    )
    poly(c, [p, [846, 241], [890, 388], m], grad(c, 742, 190, 818, 367, '#0a1674', '#021140', '#030621'))
    flare(c, 787, 203, 144, 34, 0.45, '#164dffbf')
    flare(c, 905, 317, 27, 139, -0.32, '#6777ecab')
    flare(c, 945, 326, 19, 144, -0.34, '#0a125bca')
    flare(c, 951, 339, 47, 128, -0.37, '#1b70ffb8')
    flare(c, 975, 372, 63, 159, -0.43, '#124aff85')
    c.save()
    c.globalCompositeOperation = 'screen'
    flare(c, 881, 203, 151, 73, 0.45, '#0861f3a8')
    flare(c, sweep + 77, 162, 38, 112, -0.18, '#01ff8e7f')
    c.globalAlpha = ease(u, 0.72, 1)
    poly(
      c,
      [
        [819, 137],
        [935, 192],
        [951, 257],
        [872, 244],
      ],
      grad(c, 848, 172, 918, 238, '#08ff958c', '#00ef6719'),
    )
    glow(c, 882, 184, 74, 78, '#13ff73ad')
    c.globalAlpha = 1
    flare(c, sweep - 55, 276, 81, 173, 0.57, '#00ff96d4')
    flare(c, sweep - 70, 280, 44, 118, 0.62, '#04ff657d')
    glow(c, 877, 244, 40, 60, '#f9b1ffce')
    glow(c, 916, 327, 21, 37, '#ff85eba9')
    flare(c, 968, 394, 46, 147, -0.36, '#0842ff9b')
    flare(c, 880, 269, 29, 108, -0.31, '#72b1ff95')
    glow(c, 850, 306, 73, 78, '#2860ff8d')
    c.restore()
  })
  face([e, m, d, z], grad(c, 791, 352, 780, 512, '#01041e', '#020832', '#132896', '#6363f3'), () => {
    poly(c, [m, [890, 387], [737, 503], e], grad(c, 717, 368, 792, 482, '#000522', '#02041c', '#182595'))
    glow(c, 792, 440, 118, 56, '#1643f9ae')
    flare(c, 695, 482, 103, 59, -0.45, '#1547ffe6')
    glow(c, 961, 467, 112, 88, '#3e50ffcf')
    glow(c, 814, 478, 113, 60, '#2a4becaa')
    flare(c, 907, 444, 116, 32, -0.48, '#2a52dc8c')
    glow(c, 927, 492, 92, 72, '#fd70ffcf')
    flare(c, 974, 414, 84, 123, -0.85, '#223aba90')
    flare(c, 769, 366, 31, 59, 0.52, '#ef2befaf')
    glow(c, 936, 462, 65, 34, '#f95fe990')
  })
  etching ??= glassTexture()
  c.globalAlpha = 0.52
  c.drawImage(etching, 454, 75, 600, 512)
  c.globalAlpha = 1
  c.restore()
  c.strokeStyle = edge
  c.lineWidth = 1.45
  c.stroke(silhouette)
  c.save()
  c.clip(silhouette)
  // Each crease has a dark inner bevel with a thinner silver rim.
  for (const target of [p, e, d]) {
    const x = target[0],
      y = target[1]
    const line = new Path2D()
    line.moveTo(...m)
    line.lineTo(x, y)
    c.strokeStyle = grad(c, ...m, x, y, '#06103a', '#020534ab', '#15104e30')
    c.lineWidth = 5
    c.stroke(line)
    c.strokeStyle = grad(c, ...m, x, y, '#557aea', '#a98fff', '#9abaff', '#ffe2ff')
    c.lineWidth = 1.55
    c.stroke(line)
  }
  // Narrow specular seams and broad internal reflections move in unison.
  c.globalCompositeOperation = 'screen'
  for (const [x, y, angle, len, strength] of [
    [785 - 95 * u, 125 - 43 * u, 0.43, 47, 1],
    [779 - 87 * u, 323 - 242 * u, 1.23, 68, 1],
    [1037 - 116 * u, 439 - 44 * u, 0.36, 64, 0.96],
    [957 + 71 * u, 240 + 179 * u, 1.18, 69, 1 - u],
    [560 + 180 * u, 499 - 126 * u, -0.61, 58, 0.84],
  ]) {
    c.globalAlpha = strength
    flare(c, x, y, len, 24, angle, '#ff116d9d')
    flare(c, x, y, len * 0.85, 5, angle, '#ff2e99')
    flare(c, x, y, len * 0.78, 1.4, angle, '#ffebce')
  }
  c.globalAlpha = 0.52
  flare(c, 624, 460, 132, 4, -0.615, '#ff69ee')
  flare(c, 721, 166, 102, 2, 1.23, '#829cff')
  flare(c, 1009, 377, 96, 3, 1.18, '#f686ff')
  c.globalAlpha = ease(u, 0.64, 1)
  glow(c, 679, 99, 56, 51, '#ff91fe')
  glow(c, 681, 100, 23, 26, '#ffebd9')
  c.restore()
  pip(c, 617, 305, 44, 32, -0.97, 10, -16 * shift)
  pip(c, 898, 226, 45, 18, 0.79, 16, 26 * shift)
  pip(c, 835, 306, 47, 18, 0.79, 16, -32 * shift)
  pip(c, 781, 438, 59, 23, -0.36, -18, 23 * shift)
  pip(c, 910, 478, 53, 20, -0.42, -17, 35 * shift)
  c.save()
  c.globalCompositeOperation = 'screen'
  c.globalAlpha = 1 - ease(u, 0.03, 0.63)
  for (const [x, y, w, h] of [
    [899, 229, 46, 48],
    [847, 313, 33, 48],
    [810, 429, 42, 34],
    [918, 475, 51, 29],
    [1032, 441, 63, 65],
    [497, 343, 37, 48],
  ]) {
    glow(c, x, y, w, h, '#ffaeed')
    glow(c, x, y, w * 0.6, h * 0.6, '#fffadc')
  }
  c.restore()
  c.restore()
}

function lake(c, u, t) {
  c.fillStyle = grad(c, 0, 531, 0, 624, '#293473', '#111246', '#080d35')
  c.fillRect(0, 532, 1440, 94)
  const rng = random(638)
  const light = 1 - u
  for (const [x, w, col] of [
    [377, 124, '#3813a4'],
    [474, 86, '#cc157f'],
    [600, 65, '#195aff'],
    [604, 26, '#d96dfc'],
    [781, 126, '#2361ed'],
    [793, 40, '#a6a4ff'],
    [847, 73, '#038fb1'],
    [917, 62, '#e3a0ff'],
    [946, 38, '#5087ff'],
    [1047, 66, '#b72ba2'],
    [1130, 99, '#e934ac'],
    [1211, 121, '#322592'],
  ]) {
    const dx = sin(t + x) * 10
    glow(c, x + dx, 557, w, 87, col)
    if (x === 917 || x === 793 || x === 604) {
      c.globalAlpha = light
      glow(c, x, 571, 38, 81, '#ffebff')
      c.globalAlpha = 1
    }
  }
  glow(c, 524, 548, 282, 38, '#010321b8')
  glow(c, 471, 593, 25, 36, '#ff208fc4')
  glow(c, 603, 599, 61, 47, '#154cfa96')
  glow(c, 790, 593, 61, 47, '#115afd76')
  glow(c, 1095, 554, 109, 28, '#f927b9b3')
  glow(c, 1096, 563, 112, 9, '#120642cc')
  glow(c, 368, 566, 162, 26, '#010422be')
  glow(c, 827, 582, 45, 39, '#0062dcb6')
  glow(c, 948, 573, 19, 72, '#3785ffc6')
  c.globalAlpha = light
  glow(c, 1045, 575, 29, 80, '#ff2976')
  glow(c, 915, 570, 27, 82, '#fffdf8')
  glow(c, 784, 577, 20, 77, '#fff3ff')
  c.globalAlpha = 1
  c.fillStyle = grad(c, 0, 530, 0, 624, '#06053816', '#02042112', '#02021673')
  c.fillRect(0, 532, 1440, 92)
  for (let i = 0; i < 1240; i++) {
    const x = 150 + rng() * 1160,
      y = 534 + 90 * rng(),
      w = (0.3 + rng() ** 2) * (y - 514)
    const shift = sin(t * 1.74 + y * 0.65) * 12
    oval(
      c,
      x + shift,
      y,
      w,
      0.09 + rng() ** 2 * (y - 520) * 0.016,
      i % 7 === 0 ? '#c8dfff26' : i % 4 === 0 ? '#05021f6e' : '#04041e31',
    )
  }
  for (let i = 0; i < 77; i++) {
    const x = 180 + rng() * 1070,
      y = 540 + 82 * rng()
    const shift = sin(y + t * 1.7) * 9
    oval(c, x + shift, y, rng() ** 2 * 57, 0.17 + rng() * 0.81, '#02031f9f')
  }
  c.save()
  c.globalCompositeOperation = 'screen'
  for (const x of [470, 600, 782, 918, 1044]) {
    const pink = x === 470 || x === 1044
    c.globalAlpha = pink ? 0.69 : 0.35 + light * 0.51
    const y = 563 + 12 * sin(t + x)
    glow(c, x, y, pink ? 19 : 27, 75, pink ? '#ff2684' : '#b994ff')
    for (let i = 0; i < 9; i++) {
      const py = y + 34 * sin(i * 5 + x)
      flare(c, x + 7 * sin(t + py), py, 5 + rng() * 22, rng() * 1.65, 0, pink ? '#fb418c' : '#c7d4ff')
    }
  }
  c.restore()
  c.fillStyle = grad(c, 0, 0, 1440, 0, '#040523', '#4a5cbd', '#f0d4ff', '#ffc1ea', '#0a0949')
  c.fillRect(0, 534, 1440, 1.35)
  glow(c, 1144, 549, 117, 7, '#ff43dd64')
}

export function landscape(c, t, fit = 1, compact = false) {
  const layers = scenery()
  // Four seconds from the first reveal to the brightest fold. Return through
  // the same path for an uninterrupted animation after the walkthrough ends.
  const phase = Math.abs(((t + 4) % 8) - 4) / 4
  const u = track(phase, [
    [0, 0],
    [0.12, 0.1],
    [0.88, 0.9],
    [1, 1],
  ])
  const drift = 1 - u
  const framing = compact ? fit * 0.8 : 1
  transform(c, 720, 0, 0, framing, 1)
  c.translate(-720, 0)
  c.drawImage(layers.sky, 0, 0, 1440, 538)
  curtains(c, u, t)
  glow(c, 730, 209, 403, 141, '#2254ff45')
  for (const side of [1, -1]) {
    transform(c, side === 1 ? 0 : 1440, 0, 0, side, 1)
    c.drawImage(side === 1 ? layers.left : layers.right, -80 + 51 * drift, 135 + 51 * drift, 612, 440)
    glow(c, 302, 384, 174, 149, '#440fe223')
    c.globalCompositeOperation = 'screen'
    glow(c, 157, 378, 191, 163, '#081d8454')
    glow(c, 450, 404, 75, 55, '#ff8e23e5')
    glow(c, 418, 510, 130, 45, '#ff566ca6')
    glow(c, 315, 529, 140, 31, '#ff3a9585')
    glow(c, 368, 530, 159, 29, '#ff6c83a8')
    glow(c, 352, 414, 154, 122, '#7421d65b')
    glow(c, 369, 379, 62, 63, '#ff285645')
    glow(c, 396, 468, 73, 66, '#ff179274')
    c.restore()
  }
  c.restore()
  // The canvas fills the entire artwork band, but the die retains its
  // projected aspect ratio even when the surrounding valley widens.
  const { a, b, d } = c.getTransform()
  const horizontal = compact ? fit : Math.min(1.55, d / Math.hypot(a, b))
  transform(c, 720, compact ? 314 : 302, 0, horizontal, fit)
  c.translate(-720, -302)
  glow(c, 981, 465, 92, 74, '#ff50cbbe')
  glass(c, u, t)
  c.restore()
  transform(c, 720, 0, 0, framing, 1)
  c.translate(-720, 0)
  lake(c, u, t)
  c.drawImage(layers.hills, 0, 373, 1440, 164)
  glow(c, 539, 508, 86, 47, '#1f47cd46')
  c.drawImage(layers.rocks, 0, 427 - 12 * drift, 1440, 198 + 12 * drift)
  c.restore()
}

export function aurora(canvas, t, compact) {
  const c = stage(canvas, 1440, 624, compact)
  const scale = Math.max(canvas.width / 1440, canvas.height / 624)
  const fit = compact ? Math.min(1, canvas.width / (688 * scale)) : 1
  landscape(c, t, fit, compact)
  texture(c, 0.092)
}
