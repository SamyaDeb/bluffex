import {
  grad,
  rad,
  path,
  poly,
  oval,
  box,
  glow,
  glint,
  paint,
  transform,
  sin,
  cos,
  TAU,
} from './paint.js'

// The loader uses these very same eyes, enlarged by the scene camera.
function eyes(c, open, closeUp, vault) {
  for (const side of [-1, 1]) {
    transform(c, 725, 604, 0, -side, 1)
    const lift = 1 - open
    if (vault) c.scale(1, 1.29)
    const lens = `M-65 -19 C${-48 - 11 * lift} ${-8 + 27 * lift} ${-30 - 2 * lift} ${-3 + 19 * lift} -16 17 C-27 12 -56 29 -65 -19`
    glow(c, -40, 4, 46, 28, vault ? '#ff003f74' : '#f109272b')
    if (vault) {
      path(c, 'M-80 -34Q-64 -4 -48 -4Q-16 14 -11 23Q-46 22 -64 -3Z', '#a9012e')
      path(c, 'M-81 -26L-66 -10L-70 -27L-56 -9L-59 -19L-42 -2Z', '#f42645')
      glow(c, -38, 9, 34, 21, '#ff4a0080')
    }
    const shape = path(
      c,
      lens,
      rad(c, -39, 16, 41, vault ? '#ffd461' : '#ff8868', '#ff4937', '#bd0a2b', '#2c0833'),
      '#74091f',
      0.5,
    )
    c.clip(shape)
    oval(c, -38, 4, 6.6, 12, grad(c, -38, -9, -38, 17, '#bd0727', '#ffb65d'))
    if (vault) oval(c, -32, 3, 5.7, 9, '#35011e')
    else path(c, 'M-40 -8 L-37 14 L-34 -7', '#780a22')
    path(c, 'M-47 -4 Q-42 -2 -42 4 Q-46 4 -47 -4', '#fff2c5af')
    glow(c, -43, 2, 3, 3, '#ffcc9566')
    if (lift > 0) box(c, -70, -25, 65, 50, 0, `rgba(19,1,29,${lift ** 4 * 0.94})`)
    c.restore()
  }
}
export function dealer(c, t, open = 1, closeUp = 0, vault = false) {
  const outline = vault
    ? 'M425 730Q520 617 588 618Q580 583 602 590Q579 558 597 521Q610 560 639 558Q615 493 692 435Q668 480 712 503Q757 490 806 432Q836 493 815 542Q833 543 849 513Q852 532 835 568Q869 562 877 551Q873 579 859 599Q912 584 949 674L1055 741Z'
    : 'M416 729Q420 666 474 668Q480 644 515 646Q516 636 531 636Q545 594 588 614Q593 592 608 592Q599 544 627 551Q618 499 629 457Q644 487 654 505Q669 523 691 518Q714 498 747 519Q761 513 768 521Q771 512 789 511Q805 492 818 457Q841 503 824 554L838 547Q853 566 847 592Q867 602 862 618Q911 606 941 646Q996 646 1037 719Z'
  const fill = grad(c, 610, 450, 690, 716, '#02061b', '#00010b', '#000005', '#01010a')
  c.save()
  path(
    c,
    outline,
    fill,
    closeUp > 0 ? null : grad(c, 563, 557, 854, 596, '#2542bf', '#111472', '#181f93', '#4d2079'),
    3,
  )
  c.clip(new Path2D(outline))
  const halo = vault
    ? grad(c, 660, 448, 662, 620, '#141c81', '#120d50', '#7d104b', '#f52551')
    : grad(c, 650, 450, 712, 668, '#020217', '#192499', '#0e1586', '#12145d')
  for (const [width, alpha] of [
    [48, 0.09],
    [32, 0.16],
    [24, 0.3],
    [15, 0.85],
  ]) {
    c.save()
    c.globalAlpha *= vault ? alpha * 0.45 : alpha
    path(c, outline, null, halo, width)
    c.restore()
  }
  path(
    c,
    outline,
    null,
    vault ? '#981b6544' : grad(c, 601, 450, 634, 638, '#1e3cd1', '#172485', '#491d77'),
    6,
  )
  glow(c, 723, 600, 135, 100, '#01010e')
  glow(c, 633, 530, 32, 67, '#0a1a964a')
  glow(c, 818, 524, 32, 69, '#121b895a')
  if (closeUp > 0) box(c, 354, 441, 742, 314, 0, `rgba(0,0,0,${closeUp})`)
  c.restore()
  eyes(c, open, closeUp, vault)
}
export function claws(c, vault = false) {
  for (const dir of [-1, 1]) {
    transform(c, 725, 0, 0, dir, 1)
    const edge = grad(c, 169, 661, 380, 729, '#54289a', '#ff497e', '#151d82', '#071252')
    const fill = grad(c, 199, 638, 252, 782, '#15207b', '#05051b', '#010213', '#01011b')
    path(c, 'M161 692 Q162 672 193 666Q206 645 237 652L238 696Z', fill, edge, 3)
    path(
      c,
      'M174 722Q173 693 188 676Q192 661 205 658Q219 637 245 646Q268 645 287 676L278 706Q234 677 174 722',
      fill,
      edge,
      4,
    )
    path(c, 'M191 717Q218 659 247 662L241 716Z', '#020115')
    path(
      c,
      'M201 745Q214 704 251 681Q275 653 304 686Q339 729 382 764Q450 841 442 977L274 994Q348 905 313 802Q320 730 253 722Q223 731 201 745',
      fill,
      edge,
      3,
    )
    path(c, 'M221 723Q262 674 282 683Q261 685 221 723', '#0e104a')
    path(
      c,
      'M173 722Q170 666 202 662C220 625 262 642 278 665L252 664Q199 671 173 722',
      grad(c, 190, 645, 214, 701, '#e72772', '#1e187e', '#090828', '#00000c'),
    )
    path(
      c,
      'M198 749C207 701 237 663 268 663Q303 660 324 703L378 763Q317 792 289 818Q305 732 258 730Q225 731 198 749',
      grad(c, 225, 682, 241, 735, '#152273', '#07093c', '#020214', '#000008'),
    )
    path(
      c,
      'M202 741Q212 684 260 664Q227 691 202 741',
      grad(c, 221, 681, 256, 722, '#ff4d93', '#291d95', '#020212'),
    )
    glow(c, 250, 666, 30, 13, '#202aba80')
    c.restore()
  }
}
function sector(c, cx, cy, R, r, flat, a, b, ...styles) {
  const p = new Path2D()
  p.ellipse(cx, cy, R, R * flat, 0, a, b)
  p.ellipse(cx, cy, r, r * flat, 0, b, a, true)
  p.closePath()
  paint(c, p, ...styles)
}
export function roulette(c, t) {
  const x = 728,
    y = 800
  const rim = grad(
    c,
    408,
    760,
    1034,
    790,
    '#301158',
    '#fd4667',
    '#342851',
    '#f5989b',
    '#371343',
    '#ee4a66',
    '#231047',
  )
  const enamel = grad(c, 730, 678, 730, 878, '#02020c', '#100419', '#161350', '#070725', '#050420')
  const base = grad(
    c,
    386,
    900,
    1070,
    900,
    '#2f1057',
    '#09082e',
    '#030521',
    '#070d42',
    '#020523',
    '#320f4a',
  )
  path(c, 'M386 805 L408 994 Q724 1150 1048 994 L1070 805Z', base)
  for (const y of [820, 842, 908])
    path(c, `M391 ${y} C410 ${y + 154} 1046 ${y + 154} 1065 ${y}`, null, rim, 2)
  oval(c, x, 805, 342, 127, '#030526', rim, 2)
  oval(c, x, 789, 327, 110, enamel, rim, 5)
  oval(c, x, 782, 306, 97, '#03010d', rim, 3)
  oval(c, x, 796, 303, 94, grad(c, x, 700, x, 880, '#050524', '#191856', '#0b1141', '#030520'), rim, 2)
  const lip = grad(c, 428, 784, 1036, 814, '#ff616a', '#252372', '#000118', '#192474', '#e14559')
  oval(c, x, 804, 306, 102, null, lip, 7)
  oval(c, x, 808, 298, 98, null, '#060625', 5)
  for (let i = 0; i < 12; i++) {
    const a = (i * TAU) / 12
    oval(c, x + 279 * cos(a), y + 91 * sin(a), 2, 3, '#fec49a')
  }

  oval(c, x, y, 232, 81, '#b56472', '#f29a85', 2.5)
  for (let i = 0; i < 38; i++) {
    const a = (i * TAU) / 38 + t * 0.32,
      b = a + TAU / 38
    sector(
      c,
      x,
      y,
      229,
      185,
      0.35,
      a,
      b,
      i % 2
        ? '#0a103b'
        : grad(
            c,
            x + 186 * cos(a),
            y + 65 * sin(a),
            x + 229 * cos(a),
            y + 80 * sin(a),
            '#ef5359',
            '#aa2244',
            '#ee5262',
          ),
      '#cca394',
      0.95,
    )
    sector(
      c,
      x,
      y,
      184,
      138,
      0.35,
      a,
      b,
      grad(
        c,
        x + 138 * cos(a),
        y + 48 * sin(a),
        x + 184 * cos(a),
        y + 64 * sin(a),
        '#080316',
        '#33113c',
        '#873358',
      ),
      '#030018',
      2.3,
    )
    const mid = (a + b) / 2
    oval(c, x + 206 * cos(mid), y + 72 * sin(mid), 2.4, 1, '#f5ce9ca0')
  }
  oval(c, x, y, 186, 64, null, '#c98878', 2)
  oval(
    c,
    x,
    y,
    138,
    48,
    grad(c, 696, 746, 702, 833, '#ff8988', '#9f3561', '#151647', '#040514', '#01010d'),
    '#da9a80',
    1.2,
  )
  for (const side of [-1, 1]) {
    transform(c, x, y, 0, side, 1)
    poly(
      c,
      [
        [2, -40],
        [116, -27],
        [133, -11],
      ],
      '#ff869736',
    )
    poly(
      c,
      [
        [2, -33],
        [63, 39],
        [17, 46],
      ],
      '#0404158a',
    )
    c.restore()
  }
  c.save()
  c.clip(oval(c, x, y, 137, 47))
  for (let i = 0; i < 32; i++) {
    const a = (i * TAU) / 32
    poly(
      c,
      [
        [x, 766],
        [x + 152 * cos(a), y + 52 * sin(a)],
        [x + 152 * cos(a + 0.17), y + 52 * sin(a + 0.17)],
      ],
      i % 2 ? '#01011247' : '#0101141f',
    )
  }
  glow(c, 630, 783, 107, 41, '#3339b993')
  glow(c, 775, 800, 92, 63, '#00000a')
  c.restore()
  const steel = grad(c, 696, 0, 757, 0, '#ff7788', '#27114d', '#080d45', '#020212', '#080426', '#fd7b8b')
  glow(c, x - 61, 768, 69, 23, '#eb307477')
  glow(c, x + 52, 775, 66, 19, '#513de191')
  oval(c, x, 775, 41, 12, '#030310')
  box(c, x - 36, 756, 72, 18, 7, steel)
  oval(c, x, 758, 36, 11, steel, rim, 2)
  path(c, 'M702 755 Q727 727 713 684H743Q728 727 754 755Q731 768 702 755', steel)
  for (const [h, r] of [
    [748, 27],
    [734, 26],
    [689, 29],
    [676, 22],
  ]) {
    oval(c, x, h, r, 8, steel, '#c46c88', 1)
    oval(c, x, h - 3, r - 3, 6, grad(c, x, h - 10, x, h, '#fd8984', '#240f44', '#02020e'))
  }
  path(c, 'M710 651Q728 637 746 651L741 667Q729 675 715 667Z', steel, rim, 1.5)
  oval(c, x, 651, 18, 5, grad(c, 728, 645, 728, 655, '#fff5cb', '#e77082', '#382063'), '#ffd2bc')
  glint(c, x + sin(t * 2) * 12, 650, 6)
}

// Wavy cubic boundaries keep the base attached while the tips flicker.
export function fire(c, t, hot = false) {
  if (!hot) {
    // Flame contours traced in design coordinates. A traveling wave bends
    // the tips farther than their roots without detaching the fire from the wheel.
    const contour =
      'M-70 1110L-10 775 Q140 734 202 696 Q288 677 191 627 Q272 648 264 700 C282 649 232 612 308 564 Q315 598 339 601 C307 496 409 511 265 451 C335 515 386 440 377 546 Q378 592 417 576 C383 521 471 511 428 465 Q476 468 495 516 Q571 571 565 481 Q558 454 585 425 Q578 463 620 469 C644 402 520 408 588 320 C553 410 710 370 699 426 Q713 473 746 487 Q738 456 749 464 Q786 521 799 476 Q799 446 782 439 Q851 463 827 508 Q862 537 871 456 C848 560 949 477 981 567 Q1007 616 1043 557 Q1054 527 1020 496 C1126 526 1072 559 1132 603 Q1115 543 1175 602 C1266 618 1159 734 1281 711 Q1444 636 1510 756L1590 1240Z'
    let x
    const waved = contour.replace(/(-?\d+) (-?\d+)/g, (_, X, n) => {
      x = +X
      const y = +n,
        strength = Math.min(1, Math.max(0, (738 - y) / 274))
      const phase = (t - 4.35) * 7,
        a = x * 0.019 + y * 0.016
      const dx = strength * 27 * (sin(phase + a) - sin(a))
      const dy = strength * 35 * (cos(phase * 0.82 + a * 1.46) - cos(a * 1.46))
      return x + dx + ' ' + (y + dy)
    })
    const shape = new Path2D(waved)
    c.save()
    c.shadowColor = '#fb21454a'
    c.shadowBlur = 13
    paint(c, shape, grad(c, 720, 284, 720, 867, '#740b31', '#c22949', '#e34451', '#e75959', '#f99572'))
    c.restore()
    c.save()
    c.clip(shape)
    for (let i = 0; i < 13; i++)
      glow(
        c,
        i * 120 + 31 * sin(t + i),
        620 + 83 * cos(t + i),
        161,
        231,
        i % 2 ? '#ff975449' : '#7c003859',
      )
    c.restore()
  } else {
    // Reflected fire in the chest lid has much broader, curled edges.

    glow(c, 720, 662, 567, 323, '#fb126674')
    for (const side of [1, -1]) {
      transform(c, 720, 713, 0, side, 1)
      const wave = sin(t * 4.1 + side) * 26
      const blaze = `M-12 8L-26 -320Q52 -234 101 -329C141 -378 104 -410 92 -436C217 -411 248 -319 220 -278Q175 -224 224 -163C174 -261 ${318 + wave} -210 265 -309C349 -271 244 -224 337 -157Q397 -119 361 -89Q359 -40 394 -21Q446 -34 416 -119Q493 -48 455 8Z`
      path(c, blaze, grad(c, 0, -349, 0, 0, '#a3005b', '#ff1649', '#ff6249', '#ff9b41'))
      glow(c, 95, -232, 148, 170, '#ff2e2cb8')
      glow(c, 249, -91, 68, 107, '#fa005da8')
      path(
        c,
        `M63 -4 C112 -156 172 -166 160 -252 C235 -192 159 -141 252 -109 C234 -174 326 -155 292 ${-236 + wave} C400 -186 300 -75 380 -18Q307 -54 321 -101Q277 -74 290 -4Z`,
        grad(c, 274, -223, 213, 0, '#d40a5b', '#fe3252', '#ff993a'),
      )
      path(
        c,
        `M343 2C269 -54 407 -112 ${375 + wave} -177Q424 -136 411 -77Q440 -28 440 6Z`,
        grad(c, 400, -145, 400, 0, '#d3004f', '#ff9961'),
      )
      path(
        c,
        `M210 -33C337 -139 228 -159 ${312 + wave} -237Q271 -183 324 -157C359 -127 324 -89 356 -47Q288 -119 331 -139C257 -145 302 -45 210 -33`,
        grad(c, 241, -220, 270, -16, '#ed0952', '#ff5837', '#ffab43'),
      )
      glow(c, 271, -34, 84, 107, '#ffbd379a')
      c.restore()
    }
  }
  for (let i = 0; i < 16; i++) {
    const f = (t * 1.17 + 0.231 * i) % 1
    const x = 220 + ((i * 251) % 985)
    transform(c, x + sin(i + t * 3) * 23, 486 - 272 * f + cos(i) * 70, sin(t + i), sin(f * Math.PI))
    path(c, 'M0 21C-27 -4 11 -7 4 -34C17 -12 -15 -6 0 21', '#ed3153b0')
    c.restore()
  }
}
