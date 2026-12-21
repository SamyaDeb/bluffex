// Optional hands-free walkthrough. Each pair maps seconds in the designer's
// reference to the same timeline used by normal scrolling.
const cues = [
  [0, 0],
  [5.61, 0],
  [6.08, 0.34],
  [7.72, 0.87],
  [8.7, 1.46],
  [10.2, 1.78],
  [10.39, 2.05],
  [10.8, 2.35],
  [11.15, 2.49],
  [11.6, 2.68],
  [11.95, 2.86],
  [12.3, 3.04],
  [12.57, 3.17],
  [12.7, 3.2],
  [13.58, 3.55],
  [14.21, 3.68],
  [14.4, 3.86],
  [14.71, 4.12],
  [14.98, 4.15],
  [15.75, 4.51],
  [16.18, 4.75],
  [16.5, 4.9],
  [17.49, 5.3],
  [18.83, 5.91],
  [18.97, 6.04],
  [19.32, 6.56],
  [19.7, 6.85],
  [19.99, 7.12],
  [26.78, 7.55],
  [27.49, 8.42],
  [28.45, 8.56],
  [29.83, 8.69],
  [30.67, 8.83],
  [31.57, 9.16],
  [32.65, 9.4],
  [34, 9.39],
  [35.5, 10.22],
  [36, 10.58],
  [36.65, 10.89],
  [37.35, 11.035],
  [37.6, 11.2],
  [37.9, 11.45],
  [38.23, 11.63],
  [38.82, 11.98],
  [39.33, 12.04],
  [39.72, 12.32],
  [40.12, 12.66],
  [40.36, 12.74],
  [43.96, 13.12],
  [44.25, 13.28],
  [44.6, 13.45],
  [45, 13.64],
  [45.45, 13.83],
  [46.05, 14.15],
  [46.36, 14.29],
  [47.48, 14.51],
  [47.7, 14.65],
  [47.95, 15.01],
  [48.29, 15.29],
  [51.96, 15.35],
]
const limit = (v) => Math.min(1, Math.max(0, v))
const interpolate = (a, b, t) => a + (b - a) * t
export function walkthrough(seconds, extra) {
  const next = cues.findIndex(([stamp]) => stamp > seconds)
  if (next < 1) return 15.35 + extra
  const [t0, p0] = cues[next - 1],
    [t1, p1] = cues[next]
  return interpolate(p0, p1, (seconds - t0) / (t1 - t0)) + extra * limit((seconds - 40.4) / 2.8)
}
export function showHover(t) {
  const cards = document.querySelectorAll('.slot:not([hidden]) .card')
  const active = t < 20.85 ? -1 : t < 22.52 ? 0 : t < 23.65 ? 1 : t < 26.67 ? 2 : -1
  cards.forEach((card, i) => {
    card.classList.toggle('demo-hover', i === active)
    if (i !== active) return
    const x = Math.sin(5 * t) * 0.41,
      y = Math.cos(t * 3.9) * 0.42
    card.style.cssText = `--x:${50 + 100 * x}%;--y:${50 + 100 * y}%;--rx:${y * -18}deg;--ry:${x * 24}deg`
  })
}
