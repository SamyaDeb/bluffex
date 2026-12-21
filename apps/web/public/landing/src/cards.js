import { track } from './art/paint.js'
export const categories = [
  ['Long<br>Cards', 'From 1× to 5×. Your score goes up when the SOL price rises.'],
  ['Short<br>Cards', 'From 1× to 5×. Your score goes up when the SOL price falls.'],
  ['Secret<br>Cash Out', 'Lock in your score on the flop or turn, then keep betting.'],
  ['The<br>Showdown', 'The highest score wins the pot. The market never pays you.'],
]
const faces = [0, 'gold', 1, 'blaze', 2, 'aurora-start', 3, 'blaze']
const mix = (a, b, t) => a + (b - a) * t
const clamp = (n) => Math.max(0, Math.min(1, n))

export function createDeck(deck, open) {
  let drag = 0,
    desired = 0,
    gesture = null,
    moved = false,
    spread = 0,
    mobile = false
  const cards = Array.from({ length: 33 }, (_, index) => {
    const i = index - 11
    const face = faces[(i + 18) % 8]
    const image = typeof face === 'string'
    const category = image ? (face === 'gold' ? 0 : face === 'blaze' ? 2 : 3) : face
    const [name, description] = categories[category]
    const slot = document.createElement('div')
    slot.className = 'slot'
    const label = category % 2 ? 'topline' : 'bottomline'
    const detail = category % 2 ? 'bottomline' : 'topline'
    slot.innerHTML = `<button class="card ${image ? 'picture' : 'info'}" aria-label="${name.replace('<br>', ' ')}">
      ${
        image
          ? `<img alt="" draggable="false" data-illustration="${face}"><i></i><i></i>${face === 'gold' ? '<span class="fragment"></span><span class="fragment"></span>' : ''}`
          : `
      <div class="${label} name">${name}</div>
      <div class="badge"><svg><use href="#${category % 2 ? 'cube' : 'eyes'}"/></svg></div>
      <div class="${detail}"><div class="number">0${category + 1}</div><div class="description">${description}</div></div>`
      }
    </button>`
    const card = slot.firstElementChild
    card.addEventListener('pointermove', (e) => {
      const b = slot.getBoundingClientRect()
      const x = (e.clientX - b.left) / b.width,
        y = (e.clientY - b.top) / b.height
      card.style.cssText = `--x:${100 * x}%;--y:${100 * y}%;--rx:${(y - 0.5) * -18}deg;--ry:${(x - 0.5) * 24}deg`
    })
    card.addEventListener('click', (e) => {
      if (!moved || !e.detail) open(category)
    })
    deck.append(slot)
    return { i, slot, card }
  })
  deck.addEventListener('pointerdown', (e) => {
    moved = false
    gesture = { x: e.clientX, offset: desired }
    e.target.setPointerCapture(e.pointerId)
  })
  deck.addEventListener('pointermove', (e) => {
    if (!gesture) return
    const dx = e.clientX - gesture.x
    if (Math.abs(dx) > 6) moved = true
    if (!moved) return
    const limit = spread > 0.3 ? 7 : mobile ? 2 : 0
    desired = Math.max(-limit, Math.min(limit, gesture.offset - dx / (mobile ? 195 : 145)))
  })
  for (const type of ['pointercancel', 'pointerup']) deck.addEventListener(type, () => (gesture = null))

  return (unfold, advance, time, compact, collapse = 0) => {
    if (!unfold && spread > 0) desired = 0
    spread = unfold
    mobile = compact
    if (!unfold && !mobile) desired = 0
    drag = mix(drag, desired, 0.14)
    // One front-facing card every 0.64 radians. The back is deliberately
    // darker, with other turns of the helix receding above and below.
    const center =
      track(advance, [
        [0, 0.07],
        [0.15, 1],
        [0.228, 2.19],
        [0.411, 6.21],
        [0.544, 8.05],
        [0.694, 8.52],
        [1, 9.12],
      ]) + drag
    for (const { i, slot, card } of cards) {
      const row = Math.abs(i) <= 2
      const delta = i - center
      const angle = delta * 0.64
      const depth = Math.cos(angle)
      const opacity = mix(
        row ? 1 : 0,
        clamp((9.8 - Math.abs(delta)) / 2) * (1 - collapse * clamp(Math.abs(delta) * 0.98)),
        unfold,
      )
      slot.hidden = opacity <= 0
      if (slot.hidden) continue
      const offset = row ? i + 2 : 2
      const z = mix([0, 1, 3, 2, 0][offset], (depth - 1) * 34 + 1, unfold)
      const x = mix(
        [-53.6, -27.2, -0.5, 26.8, 52.8][offset] - (mobile ? drag * 26.8 : 0),
        Math.sin(angle) * 35 * (1 - 0.49 * collapse),
        unfold,
      )
      const y = mix(
        [0.8, 0, 0.6, 0, 1][offset] + Math.sin(time * 1.4 + i * 1.6) * 0.38,
        3.3 - delta * 6.11 + Math.sin(i * 1.6 + time) * 1.39,
        unfold,
      )
      const tilt = mix([-8, 0, -6, 10, 13][offset], 1.8 * Math.sin(angle * 2), unfold)
      const scale = mix([0.99, 0.97, 1, 1, 0.98][offset], 0.743 + collapse * 0.14, unfold)
      slot.style.transform = `translate3d(${x}rem,${y}rem,${z}rem) rotateY(${-Math.sin(angle) * 56 * unfold}deg) rotateZ(${tilt}deg) scale(${scale})`
      slot.style.opacity = opacity * mix(1, 0.76 + 0.24 * depth, unfold)
      card.tabIndex = (!unfold && row) || (unfold && Math.abs(delta) < 2.5) ? 0 : -1
    }
    deck.style.transform = compact ? `scale(${mix(1.04, 0.84, unfold)})` : ''
  }
}
