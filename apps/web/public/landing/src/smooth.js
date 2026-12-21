// Smooth scrolling. Mouse wheels and trackpads move a target, and the page glides to it, so
// every notch becomes one eased motion instead of a jump. Arrow keys, Page Up/Down, Space,
// Home and End are eased the same way. Touch keeps the phone's own momentum scrolling.
// Menu and section links glide too, through glideTo. Anything else that moves the page (the
// scrollbar, the walkthrough demo) wins at once: the glide notices and lets go. Reduced motion
// turns all of this off.

const reduced = matchMedia('(prefers-reduced-motion: reduce)')
// How quickly the page catches up with the target: the time constant of the ease, in ms.
const LAG = 120
// Most a single burst of input may lead the page by, in screens, so a hard flick stays readable.
const LEAD = 1.6

let target = scrollY
let current = scrollY
let written = scrollY
let running = false
let last = 0
// a timed glide (links, Home, End): from, to, start time and duration; null while easing input
let tween = null

const max = () => document.documentElement.scrollHeight - innerHeight
const clamp = (y) => Math.max(0, Math.min(max(), y))
const inOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

function run() {
  if (running) return
  running = true
  last = performance.now()
  requestAnimationFrame(step)
}

function start(by) {
  // pick up from wherever the page is now
  if (!running) target = current = written = scrollY
  // new input takes over from a timed glide, from where it has got to
  if (tween) {
    target = current
    tween = null
  }
  const lead = innerHeight * LEAD
  target = clamp(Math.max(current - lead, Math.min(current + lead, target + by)))
  run()
}

function step(now) {
  // something else moved the page: follow it and stop
  if (Math.abs(scrollY - written) > 2) {
    running = false
    tween = null
    return
  }
  if (tween) {
    const t = Math.min(1, Math.max(0, now - tween.t0) / tween.ms)
    current = tween.from + (tween.to - tween.from) * inOut(t)
    if (t === 1) {
      current = target = tween.to
      tween = null
    }
  } else {
    // a frame can be stamped a little before the glide began: never step backwards in time
    const dt = Math.max(0, Math.min(64, now - last))
    current += (target - current) * (1 - Math.exp(-dt / LAG))
    if (Math.abs(target - current) < 0.5) current = target
  }
  last = now
  written = Math.round(current)
  scrollTo({ top: written, behavior: 'instant' })
  written = scrollY
  if (!tween && current === target) running = false
  else requestAnimationFrame(step)
}

/**
 * Glide all the way to a scroll position, however far, easing in and out: used by the menu and
 * section links, Home and End. Longer trips take a little longer, up to 1.3 seconds.
 */
export function glideTo(y) {
  if (reduced.matches) return scrollTo({ top: y, behavior: 'instant' })
  if (!running) current = written = scrollY
  const to = clamp(y)
  const dist = Math.abs(to - current)
  if (dist < 1) return
  target = to
  tween = { from: current, to, t0: performance.now(), ms: Math.min(1300, 450 + dist * 0.12) }
  run()
}

/** True when the event belongs to something that scrolls on its own, or to an open dialog. */
function owned(el, dy) {
  for (let n = el instanceof Element ? el : null; n && n !== document.body; n = n.parentElement) {
    if (n.matches('dialog[open], input, textarea, select, [contenteditable]')) return true
    const s = getComputedStyle(n).overflowY
    if ((s === 'auto' || s === 'scroll') && n.scrollHeight > n.clientHeight) {
      if (dy < 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight) return true
    }
  }
  return false
}

addEventListener(
  'wheel',
  (e) => {
    if (reduced.matches || e.ctrlKey || e.defaultPrevented) return
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
    if (owned(e.target, e.deltaY)) return
    if (document.querySelector('dialog[open]')) return
    e.preventDefault()
    const k = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? innerHeight : 1
    start(e.deltaY * k)
  },
  { passive: false },
)

addEventListener('keydown', (e) => {
  if (reduced.matches || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
  if (document.querySelector('dialog[open]')) return
  if (e.target instanceof Element && e.target.closest('input, textarea, select, button, [contenteditable]')) {
    if (e.key === ' ' || !e.target.closest('button')) return
  }
  const page = innerHeight * 0.85
  const by = {
    ArrowDown: 90,
    ArrowUp: -90,
    PageDown: page,
    PageUp: -page,
    ' ': e.shiftKey ? -page : page,
    End: max(),
    Home: -max(),
  }[e.key]
  if (by === undefined) return
  e.preventDefault()
  // Home and End go all the way, not just one lead's worth
  if (e.key === 'Home' || e.key === 'End') return glideTo(e.key === 'End' ? max() : 0)
  start(by)
})

// A touch hands control back to the finger at once.
addEventListener('touchstart', () => (running = false), { passive: true })
