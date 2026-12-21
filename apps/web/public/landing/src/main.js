import { track } from './art/paint.js'
import { hero } from './art/hero.js'
import { vault as drawVault } from './art/vault.js'
import { aurora as drawAurora } from './art/landscape.js'
import { gem, illustrate } from './art/cards.js'
import { walkthrough, showHover } from './walkthrough.js'
import { createPortal } from './portal.js'
import { createDeck, categories } from './cards.js'
import { glideTo } from './smooth.js'

const $ = (s) => document.querySelector(s)
const all = (s) => Array.from(document.querySelectorAll(s))
const clamp = (x) => Math.max(0, Math.min(1, x))
const range = (x, start, end) => clamp((x - start) / (end - start))
const smooth = (x) => x * x * (3 - 2 * x)
const move = (el, y) => (el.style.transform = `translate3d(0,${y}px,0)`)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const compact = matchMedia('(max-aspect-ratio: 4/5), (max-width: 700px) and (orientation: portrait)')
const [home, wheel, treasure, games, platform, finale] = all('.scene')
const fire = $('#fire'),
  vault = $('#vault'),
  aurora = $('#aurora'),
  crystal = $('#crystal')
const panel = $('dialog'),
  menu = $('.menu'),
  header = $('header'),
  rail = $('aside')
const grid = $('.grid'),
  paper = $('.paper'),
  portal = $('#portal')
const deck = createDeck($('.deck'), categoryPanel)
let drawPortal
const start = performance.now()
// Prepare one lossless texture per motif and share it across all card faces.
// Stagger painting so encoding the later scenes never stalls the camera.
async function loadArtwork() {
  const images = all('[data-illustration]')
  for (const key of new Set(images.map((image) => image.dataset.illustration))) {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const src = await illustrate(key)
    for (const image of images.filter((image) => image.dataset.illustration === key)) {
      image.src = src
      if (key === 'gold') image.parentElement.style.setProperty('--gold', 'url(' + src + ')')
    }
  }
}
loadArtwork()

let unit,
  gridTravel,
  end,
  targets,
  progress = 0,
  previous = 0,
  dirty = true
let demo = new URLSearchParams(location.search).has('demo') && !reduced.matches
let accelerateAt = Infinity
let opening = !reduced.matches && !location.hash && scrollY === 0

function resize() {
  const atFooter = end !== undefined && progress >= end - 0.01 && window.parent === window
  unit = innerHeight * 0.79
  gridTravel = Math.max(0, grid.offsetHeight + 160 - innerHeight)
  end = 15.35 + gridTravel / unit
  targets = {
    home: 0,
    platform: 1.79,
    game: 7.12,
    guilds: 12.72,
    company: end - 0.92,
    join: end,
    magic: 3.6,
    collection: 5.99,
  }
  document.body.style.height = Math.ceil(end * unit + innerHeight) + 'px'
  if (atFooter && !demo) {
    progress = end
    scrollTo({ top: end * unit, behavior: 'instant' })
  }
  dirty = true
}
resize()
addEventListener('resize', resize)
function setMenu(on) {
  menu.setAttribute('aria-expanded', on)
  header.classList.toggle('expanded', on)
}
menu.onclick = () => setMenu(!header.classList.contains('expanded'))
function go(hash, instant = false) {
  if (!Object.hasOwn(targets, hash)) return
  skip()
  setMenu(false)
  panel.close()
  if (instant) scrollTo({ top: targets[hash] * unit, behavior: 'instant' })
  else glideTo(targets[hash] * unit)
  if (instant) progress = targets[hash]
  dirty = true
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]')
  if (!a) return
  const hash = a.hash.slice(1)
  if (!Object.hasOwn(targets, hash)) return
  e.preventDefault()
  go(hash)
})
if (location.hash) go(location.hash.slice(1), true)
addEventListener('hashchange', () => go(location.hash.slice(1)))
function skip() {
  opening = false
  dirty = true
}
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    skip()
    setMenu(false)
  }
})
addEventListener(
  'scroll',
  () => {
    if (scrollY > 0 && opening) accelerateAt = Math.min(accelerateAt, (performance.now() - start) / 1000)
  },
  { passive: true },
)
home.addEventListener('click', () => {
  if (opening) skip()
})

// Use live letters for the traveling wave. Spaces keep their font advance.
const headings = new Map()
for (const el of all('h1,h2')) {
  const chars = []
  el.setAttribute(
    'aria-label',
    Array.from(el.children)
      .map((s) => s.textContent)
      .join(' '),
  )
  for (const line of el.children) {
    const text = line.textContent.toUpperCase()
    line.textContent = ''
    line.setAttribute('aria-hidden', 'true')
    // Optical spacing for the broad diagonals and curved capitals.
    const pairs = {
      CO: 3,
      OM: 1,
      ME: 1,
      TO: 1,
      PL: 1,
      LA: -1,
      AY: -9,
      'Y.': -6,
      'S.': -3,
      PO: 2,
      OS: 2,
      GO: 1,
      TH: -2,
      'L.': -2,
      'O ': 2,
    }
    let prev = ''
    for (const character of text) {
      const span = document.createElement('span')
      span.className = 'letter'
      span.textContent = character
      span.style.marginLeft = (pairs[prev + character] || 0) / 75 + 'em'
      prev = character
      line.append(span)
      chars.push(span)
    }
  }
  headings.set(el, chars)
}
function reveal(selector, p, offset = 0) {
  const el = $(selector)
  p = reduced.matches ? Math.round(p) : clamp(p)
  const chars = headings.get(el.querySelector('h1,h2'))
  if (el.lastReveal !== p) {
    el.lastReveal = p
    chars.forEach((letter, i) => {
      const k = clamp((p - (i / chars.length) * 0.58) / 0.42)
      letter.style.opacity = range(k, 0, 0.65)
      letter.style.transform =
        k === 1 ? '' : `translateY(${1.47 * (1 - k) ** 2 - 0.15 * Math.sin(k * Math.PI) * (1 - k)}em)`
    })
    el.querySelector('.eyebrow').style.opacity = range(p, 0, 0.24)
    for (const node of el.querySelectorAll('h1+p,h2+p,.play,.field+p')) {
      const k = smooth(range(p, node.classList.contains('pill') ? 0.78 : 0.63, 1))
      node.style.opacity = k
      node.style.transform = node.classList.contains('pill')
        ? `scale(${k})`
        : `translateY(${4 - 4 * k}rem)`
    }
  }
  move(el, offset)
}
function visible(el, on, opacity = 1) {
  if (el.style.visibility === (on ? 'visible' : 'hidden') && el.style.opacity === String(opacity)) return
  el.style.visibility = on ? 'visible' : 'hidden'
  el.inert = !on || opacity < 0.1
  el.style.opacity = opacity
}
function transition(layer, k, time) {
  if (k <= 0 || k >= 1 || reduced.matches) {
    layer.style.clipPath = ''
    return
  }
  const radius = Math.hypot(innerWidth, innerHeight) * 0.84 * k ** 1.23
  layer.style.clipPath = `circle(${radius * 0.89}px at 50% 50%)`
  portal.style.display = 'block'
  drawPortal ??= createPortal(portal)
  drawPortal(radius, time)
}
const starts = [0, 0.58, 0.95, 1.15, 1.3, 1.47, 1.68]
const percentages = [0, 0, 14, 46, 68, 95, 100]
function count(t) {
  const i = starts.findLastIndex((s) => s <= t)
  if (i >= starts.length - 1) return 100
  return Math.round(
    percentages[i] + (percentages[i + 1] - percentages[i]) * range(t, starts[i], starts[i + 1]),
  )
}
let auroraStart
function render(p, time, synced = false) {
  const height = innerHeight
  const t = opening ? time + 5 * Math.max(0, time - accelerateAt) : 10
  if (t >= 4.35) opening = false
  const portion = (a, b) => range(p, a, b)
  const ease = (a, b) => smooth(portion(a, b))
  const extra = gridTravel / unit
  const finish = p - extra
  const portalA = track(p, [
      [2.05, 0],
      [2.35, 0.152],
      [2.49, 0.263],
      [2.68, 0.46],
      [2.86, 0.675],
      [3.04, 0.892],
      [3.17, 1],
    ]),
    portalB = track(finish, [
      [13.12, 0],
      [13.28, 0.13],
      [13.45, 0.258],
      [13.64, 0.421],
      [13.83, 0.655],
      [14.14, 0.944],
      [14.25, 1],
    ])
  if (reduced.matches || !((portalA > 0 && portalA < 1) || (portalB > 0 && portalB < 1)))
    portal.style.display = 'none'
  visible(header, t > 2.32, range(t, 2.32, 2.97))
  visible(rail, p > 1.45, portion(1.45, 1.69))
  rail.classList.toggle('over-clouds', p > 1.28 && portalA < 0.96)
  rail.classList.toggle('ink', p > 10.81 && finish < 13.8)
  header.classList.toggle('ink', p > 11.32 && finish < 13.82)

  visible(home, portalA < 1)
  if (portalA < 1) {
    hero(fire, time, p, t, compact.matches)
    $('.counter').textContent = t < 0.3 ? '' : count(t) + '%'
    $('.counter').style.opacity = range(t, 0.28, 0.46) * (1 - range(t, 1.78, 2.16))
    reveal('.hero', range(t, 2.81, 4.35), -height * ease(0, 0.392) * 0.69)
    $('.hero').inert = t < 2.7 || p > 0.2
  }
  visible(wheel, p > 0.77 && portalA < 1)
  if (p > 0.77 && portalA < 1) reveal('.limitless', portion(0.91, 1.54))
  visible(treasure, p > (reduced.matches ? 2.64 : 2.05) && p < 6.88, 1 - ease(6.49, 6.91))
  if (p > 2.05 && p < 6.88) {
    transition(treasure, portalA, time)
    const lift = ease(3.68, 4.12)
    const fly = ease(2.59, 2.98)
    const rise = ease(6.04, 6.92)
    const artScale = 1 - 0.29 * (1 - fly)
    vault.style.transform = `translateY(${height * 0.34 * (1 - fly)}px) scale(${artScale})`
    drawVault(vault, time, p, compact.matches)
    reveal('.magic', portion(3.19, 3.56), -height * lift * 0.94)
    $('.magic').style.opacity = 1 - lift
    reveal('.thrill', portion(5.29, 5.84))
    move(treasure, -height * rise * 0.96)
  }
  visible(games, p > 6.13 && p < 11.56, ease(6.26, 6.77))
  if (p > 6.13 && p < 11.56) {
    move(games, height * (1 - ease(6.22, 6.91)) * 0.94)
    deck(ease(7.55, 8.42), portion(8.42, 10.22), time, compact.matches, ease(10.14, 10.92))
  }
  visible(platform, p > 10.22 && portalB < (reduced.matches ? 0.51 : 1))
  if (p > 11.5 && portalB < 1) gem(crystal, time)
  if (p > 10.22 && portalB < (reduced.matches ? 0.51 : 1)) {
    const enter = track(p, [
      [10.22, 0],
      [10.58, 0.166],
      [10.7, 0.248],
      [10.82, 0.34],
      [10.94, 0.394],
      [11.01, 0.406],
      [11.075, 0.433],
      [11.2, 0.601],
      [11.367, 0.79],
      [11.5, 0.957],
      [11.61, 1],
    ])
    move(paper, height * 1.5 * (1 - enter))
    reveal('.streak', portion(11.42, 11.88), -height * 0.49 * ease(12.01, 12.66))
    const gridIn = track(p, [
      [11.98, 0],
      [12.04, 0.02],
      [12.09, 0.16],
      [12.24, 0.48],
      [12.39, 0.69],
      [12.56, 0.815],
      [12.705, 0.921],
      [12.81, 0.984],
      [12.88, 1],
    ])
    const scroll = clamp((p - 12.76) / (extra || 1)) * gridTravel
    const center = gridTravel ? gridTravel * 0.5 : 0
    grid.style.transform = `translate(-50%,calc(-49% + ${height * 0.257 * (1 - gridIn) + center - scroll}px))`
    Array.from(grid.children).forEach((card, i) => {
      const k = ease(11.61 + 0.026 * i, 11.91 + 0.026 * i)
      card.style.opacity = k
      move(card, (1 - k) * 158)
    })
  }
  visible(finale, portalB > (reduced.matches ? 0.5 : 0))
  if (finish > 14.5) {
    // Start the sweep on entry. Direct links and reduced motion use the
    // fully lit composition, while design review follows the recorded clock.
    if (synced) auroraStart = 48
    else if (auroraStart === undefined) auroraStart = time - (finish >= 15.29 ? 4 : 0)
    const clock = synced ? Math.max(48, time) : 48 + (time - auroraStart)
    drawAurora(aurora, reduced.matches ? 52 : clock, compact.matches)
  } else auroraStart = undefined
  if (portalB > 0) {
    transition(finale, portalB, time)
    const light = range(finish, 14.51, 15.29)
    // Reveal specular highlights before the darker mountain faces.
    const shadow = 1 - smooth(range(light, 0.24, 0.97))
    aurora.style.opacity = track(light, [
      [0.08, 0],
      [0.36, 0.37],
      [0.5, 0.6],
      [0.6, 0.74],
      [0.84, 1],
    ])
    aurora.style.filter = shadow ? `saturate(${1 - 0.55 * shadow}) contrast(${1 + 2 * shadow})` : 'none'
    $('.signoff').style.transform =
      `translateY(${height * 0.2 * (1 - portalB)}px) scale(${Math.min(1, portalB * 2)})`
    $('.signoff p').style.opacity = 1 - range(finish, 14.36, 14.49)
    reveal('.newsletter', range(finish, 13.92, 14.3))
  }
}
// Scroll, touch or keyboard input hands control back immediately.
function stopDemo() {
  if (!demo) return
  demo = false
  showHover(-1)
  scrollTo(0, progress * unit)
}
for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
  addEventListener(type, stopDemo, { passive: true })
function frame(now) {
  const time = reduced.matches ? 0 : Math.max(0, now - start) / 1000

  if (demo && !opening) {
    const elapsed = time
    progress = walkthrough(elapsed, gridTravel / unit)
    render(progress, time, true)
    if (elapsed > 20 && elapsed < 27) showHover(elapsed)
    if (elapsed >= 52) stopDemo()
    requestAnimationFrame(frame)
    return
  }
  const dt = Math.min(70, now - previous)
  previous = now
  const target = Math.min(end, scrollY / unit)
  const animate = opening || (!reduced.matches && !document.hidden)
  if (dirty || animate || progress !== target) {
    progress =
      reduced.matches || Math.abs(target - progress) < 0.0004
        ? target
        : progress + (target - progress) * (1 - Math.exp(-dt / 82))
    render(progress, time)
    dirty = false
  }
  requestAnimationFrame(frame)
}
document.addEventListener('visibilitychange', () => (dirty = true))
reduced.addEventListener('change', skip)

requestAnimationFrame(frame)

function dialog(title, body) {
  $('.content').innerHTML = `<h2>${title}</h2>${body}`
  panel.showModal()
}
function categoryPanel(i) {
  const [name, description] = categories[i]
  dialog(name, `<p>${description}</p><a class="submit" href="#join">Join Bluffex</a>`)
}
$('.close').onclick = () => panel.close()
panel.addEventListener('click', (e) => {
  if (e.target === panel) panel.close()
})
$('[data-panel=login]').onclick = () =>
  dialog(
    'Wallet',
    '<p>There is no login. Your browser makes a wallet for you when you play, with test USDC only.</p><a href="/live" class="submit">Play Now</a>',
  )
const email = $('#email')
email.oninput = () => $('.field').classList.toggle('filled', !!email.value)
$('.newsletter').onsubmit = (e) => {
  e.preventDefault()
  $('.newsletter p').textContent = 'Email sign-up isn’t connected yet. Your address was not saved.'
}
$('.join').addEventListener('click', () => {
  if (progress > end - 0.3) email.focus({ preventScroll: true })
})
