import { TAU, cos, sin, abs, grad, path, oval, transform, glow, box, poly } from './paint.js'

const colors = {
  blue: ['#0a092b', '#191666', '#3431af', '#fff0df'],
  plum: ['#010018', '#0b0c47', '#321683', '#ff426f'],
  green: ['#032b32', '#0b735c', '#34ba8b', '#ffe9bc'],
  red: ['#4e002a', '#ac153e', '#fb5761', '#fee5ca'],
  black: ['#06051c', '#100f35', '#333862', '#e4eaff'],
}

// The chip faces and the side wall share the same angular coordinates.
export function chip(c, x, y, r, tilt, angle, spin, kind = 'blue', detail = false) {
  const [dark, mid, bright, edge] = colors[kind]
  transform(c, x, y, angle, r / 50)
  const flatten = Math.max(0.035, abs(tilt)),
    depth = 12 * Math.sqrt(1 - flatten ** 2)
  const metal = grad(c, -50, 0, 50, 0, bright, dark, mid, dark, bright)
  for (let layer of [depth, 0]) {
    transform(c, 0, layer - depth * 0.5, 0, 1, flatten)
    oval(c, 0, 0, 50, 50, metal)
    c.restore()
  }
  box(c, -50, -depth * 0.5, 100, depth, 0, metal)
  for (let i = 0; i < 8; i++) {
    const a = ((i * TAU) / 8 + spin + TAU * 50) % TAU
    const t = detail ? 0.32 : 0.23
    if (a > Math.PI) continue
    let points = []
    for (const side of [1, -1])
      for (let j = -3; j <= 3; j++) {
        const b = Math.max(0, Math.min(Math.PI, a + (j * side * t) / 6))
        points.push([50 * cos(b), 50 * flatten * sin(b) + side * depth * 0.5])
      }
    poly(c, points, grad(c, -50, 0, 50, 0, edge, '#664fa2', '#392568', edge))
  }
  transform(c, 0, -depth * 0.5, 0, 1, flatten)
  oval(
    c,
    0,
    0,
    50,
    50,
    grad(c, -25, -50, 33, 48, bright, mid, dark, mid),
    detail ? '#be65c8' : '#a77fce',
    0.55,
  )
  c.rotate(spin)
  for (let i = 0; i < 8; i++) {
    const spread = detail ? 0.16 : 0.12
    const band = new Path2D()
    band.arc(0, 0, 49.8, -spread, spread)
    band.arc(0, 0, detail ? 39 : 42, spread, -spread, true)
    band.closePath()
    c.fillStyle = grad(c, 40, -9, 50, 10, edge, detail ? '#8e328d' : '#f8c3d4', '#785ba8')
    c.fill(band)
    c.rotate(TAU / 8)
  }
  c.rotate(-spin)
  if (detail) {
    oval(c, 0, 0, 38.7, 38.7, grad(c, 0, 35, 0, -39, dark, mid, dark), '#060519', 2)
    oval(c, 0, 0, 34, 34, grad(c, -25, -25, 20, 34, bright, mid, dark), '#d295e0', 0.5)
    for (let i = 0; i < 12; i++) {
      transform(c, 0, 0, (i * TAU) / 12 + spin)
      oval(c, 36, 0, 0.7, 2, '#fdc8ac')
      c.restore()
    }
  }
  glow(c, -23, -25, 26, 20, '#ff95c348')
  c.restore()
  c.restore()
}

// Rotate a unit cube in 3D, cull its back faces and project each face and
// its pip pattern through the same affine basis.
export function die(c, x, y, r, a, b, roll = 0, night = false) {
  transform(c, x, y, roll, r * 0.76)
  const axes = [
    [cos(a), sin(a) * sin(b), -sin(a) * cos(b)],
    [0, cos(b), sin(b)],
    [sin(a), -cos(a) * sin(b), cos(a) * cos(b)],
  ]
  const dots = [
    [],
    [[0, 0]],
    [
      [-1, -1],
      [1, 1],
    ],
    [
      [-1, -1],
      [0, 0],
      [1, 1],
    ],
    [
      [-1, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
    ],
  ]
  dots[5] = [...dots[4], [0, 0]]
  dots[6] = [...dots[4], [-1, 0], [1, 0]]
  const sides = axes.map(([, , z], i) => [i, Math.sign(z), abs(z)]).sort((A, B) => A[2] - B[2])
  const projected = axes.map(([x, y]) => x * 0.45 - y * 0.87)
  for (const [i, sgn, z] of sides) {
    if (z < 0.002) continue
    const [X, Y] = axes[i],
      u = axes[(i + 1) % 3],
      v = axes[(i + 2) % 3]
    const light = projected[i] * sgn + z * 0.26
    const palette = night
      ? ['#b53269', '#361044', '#110e3b', '#02041e']
      : ['#ffd7c7', '#c398ac', '#454697', '#031048']
    const k = light > 0.52 ? 0 : light > 0 ? 1 : 2
    c.save()
    c.transform(u[0], u[1], v[0], v[1], X * sgn, Y * sgn)
    box(
      c,
      -1,
      -1,
      2,
      2,
      0.16,
      grad(c, -0.9, -1, 0.8, 1, palette[k], palette[k + 1]),
      night ? '#bb4e9f' : '#ac85c5',
      0.025,
    )
    for (const [dx, dy] of dots[sgn > 0 ? i + 2 : 5 - i])
      oval(c, dx * 0.54, dy * 0.55, 0.157, 0.157, night ? '#cb245d' : '#09092d', '#09031d', 0.02)
    c.restore()
  }
  c.restore()
}

export function spade(c, x, y, w, rotation) {
  transform(c, x, y, rotation, w / 140)
  box(c, -70, -98, 140, 196, 6, grad(c, 10, 0, 20, 98, '#240b45', '#da367c'), '#ff5387', 2)
  box(
    c,
    -69,
    -97,
    137,
    192,
    5,
    grad(c, -77, 60, 68, -94, '#ec3469', '#281263', '#0a0e40', '#232077', '#542577'),
    '#5e58ba',
  )
  for (let j = -3; j <= 3; j++)
    for (let k = -5; k <= 5; k++) {
      transform(c, j * 17, k * 16, 0.75)
      box(c, -5, -5, 10, 10, 0.5, k % 2 ? '#ee56bf0c' : '#0d0a2226', '#440f7763', 0.7)
      c.restore()
    }
  box(c, -64, -91, 127, 181, 3, null, '#8174bd66', 1)
  path(
    c,
    'M0 -49C-9 -30 -41 -15 -41 8A21 21 0 0 0 -4 23Q-6 39 -17 46H17Q7 39 4 23A21 21 0 0 0 41 8C41 -11 10 -30 0 -49',
    '#060721',
  )
  for (let i = 0; i < 2; i++) {
    c.font = '23px Georgia'
    c.fillStyle = '#ac5899'
    c.fillText('A', -60, -66)
    c.rotate(Math.PI)
  }
  c.restore()
}

export function star(c, x, y, size, angle = 0) {
  transform(c, x, y, angle, size / 160)
  box(c, -80, -78, 160, 160, 25, '#a72d92', '#d76974', 2)
  box(
    c,
    -80,
    -81,
    160,
    158,
    25,
    grad(c, -70, 74, 52, -95, '#271455', '#958d54', '#ffe577'),
    '#ff9b65',
    1.5,
  )
  poly(
    c,
    Array.from({ length: 10 }, (_, i) => [
      sin((i * TAU) / 10) * (i % 2 ? 19 : 42),
      -cos((i * TAU) / 10) * (i % 2 ? 19 : 42),
    ]),
    '#110c34',
  )
  c.restore()
}
