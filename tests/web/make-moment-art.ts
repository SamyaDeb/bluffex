// Draws the eight moment card pictures into apps/web/public/moment-art (800×1000 PNG).
// Local: needs only a browser and the web fonts. Run again after changing a moment's name.
import { MOMENTS, type MomentId } from "../../apps/web/src/game/moments.ts";
import { closeBrowser, launch, ROOT } from "./lib.ts";

const G = "#2cffa8", R = "#ff3d7f", Y = "#ffc84a", V = "#7a5cff", C = "#22d3ee";
const line = (d: string, c: string, w = 7) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round" filter="url(#g)"/>`;
const card = (x: number, y: number, rot: number, c: string, t: string) => `<g transform="translate(${x} ${y}) rotate(${rot})"><rect x="-62" y="-88" width="124" height="176" rx="16" fill="#100d1f" stroke="${c}" stroke-width="5" filter="url(#g)"/><text y="22" text-anchor="middle" font-size="62" fill="${c}">${t}</text></g>`;
const chip = (x: number, y: number, c: string, r = 46) => `<g transform="translate(${x} ${y})" filter="url(#g)"><circle r="${r}" fill="#100d1f" stroke="${c}" stroke-width="7"/><circle r="${r * 0.62}" fill="none" stroke="${c}" stroke-width="4" stroke-dasharray="12 9"/></g>`;
// Each scene sits in a 640×520 box.
const ART: Record<MomentId, { c: string; svg: string }> = {
  first_win: { c: Y, svg: `<path d="M220 110h200v90a100 100 0 0 1-200 0zM220 135h-60c0 70 20 100 72 108M420 135h60c0 70-20 100-72 108M320 300v70M240 410h160l-20-40H260z" fill="#ffc84a22" stroke="${Y}" stroke-width="8" stroke-linejoin="round" filter="url(#g)"/><text x="320" y="222" text-anchor="middle" font-size="92" fill="${Y}">1</text>` },
  took_it_down: { c: R, svg: card(190, 230, -18, V, "◆") + card(450, 230, 18, V, "◆") + `<g opacity=".95">${card(320, 215, 0, R, "?")}</g>` + chip(250, 410, Y) + chip(320, 430, Y) + chip(390, 410, Y) },
  won_with_flat: { c: C, svg: card(230, 210, -8, G, "▲") + card(410, 210, 8, R, "▼") + line("M70 410H570", C, 9) + `<text x="320" y="475" text-anchor="middle" font-size="44" fill="${C}">0×</text>` },
  river_comeback: { c: G, svg: `<path d="M50 250H590" stroke="#ffffff44" stroke-width="3" stroke-dasharray="10 12"/>` + line("M50 210L130 260L200 330L270 390L340 420", R, 9) + line("M340 420L400 340L450 260L510 170L585 80", G, 11) + `<circle cx="585" cy="80" r="16" fill="${G}" filter="url(#g)"/>` },
  biggest_move: { c: C, svg: [[90, 380, 60, R], [170, 350, 70, G], [250, 330, 60, G], [330, 300, 70, R]].map(([x, y, h, c]) => `<g filter="url(#g)"><path d="M${x} ${+y - 30}V${+y + +h + 30}" stroke="${c}" stroke-width="5"/><rect x="${+x - 22}" y="${y}" width="44" height="${h}" rx="6" fill="${c}"/></g>`).join("") + `<g filter="url(#g)"><path d="M470 30V430" stroke="${G}" stroke-width="7"/><rect x="432" y="70" width="76" height="310" rx="9" fill="${G}"/></g>` },
  hot_streak: { c: Y, svg: [140, 320, 500].map((x, i) => `<g transform="translate(${x} ${270 - i * 30}) scale(${0.85 + i * 0.22})" filter="url(#g)"><path d="M0-130C20-70 78-50 70 30C66 84 34 110 0 110S-66 84-70 30C-73-10-46-26-40-62C-20-48-12-30-10-14C6-44 10-90 0-130Z" fill="${["#ffc84a33", "#ffa63d44", "#ff3d7f44"][i]}" stroke="${[Y, "#ffa63d", R][i]}" stroke-width="7" stroke-linejoin="round"/></g>`).join("") },
  split_pot: { c: V, svg: chip(320, 130, Y, 58) + line("M320 215V270M320 270H170V330M320 270H470V330", V, 7) + chip(170, 390, Y) + chip(470, 390, Y) + `<path d="M320 320V460" stroke="#ffffff55" stroke-width="4" stroke-dasharray="10 10"/>` },
  full_table: { c: R, svg: `<ellipse cx="320" cy="260" rx="235" ry="135" fill="#100d1f" stroke="${V}" stroke-width="9" filter="url(#g)"/>` + chip(320, 90, V, 44) + chip(560, 260, V, 44) + chip(80, 260, V, 44) + chip(320, 430, Y, 58) + `<text x="320" y="282" text-anchor="middle" font-size="64" fill="${R}">4 / 4</text>` },
};
const html = (m: MomentId) => `<!doctype html><link href="https://fonts.googleapis.com/css2?family=Unbounded:wght@700;900&family=Inter:wght@500&display=block" rel="stylesheet"><style>
*{margin:0;box-sizing:border-box}body{width:800px;height:1000px;padding:36px;background:#07060d;font-family:Unbounded}
.c{height:100%;border-radius:44px;border:5px solid ${ART[m].c};box-shadow:inset 0 0 70px ${ART[m].c}55;background:radial-gradient(circle at 50% 36%,${ART[m].c}2e,transparent 62%),repeating-linear-gradient(0deg,#ffffff08 0 1px,transparent 1px 40px),repeating-linear-gradient(90deg,#ffffff08 0 1px,transparent 1px 40px),#0b0917;padding:40px;display:flex;flex-direction:column;align-items:center;text-align:center;color:#fff}
.k{font-size:24px;letter-spacing:.32em;color:${ART[m].c}}svg{width:640px;height:520px;margin:18px 0 10px;font-family:Unbounded;font-weight:900}
h1{font-size:52px;font-weight:900;line-height:1.1;text-shadow:0 0 28px ${ART[m].c}}p{font:500 25px/1.4 Inter;color:#b9b4d6;margin-top:18px;max-width:600px}</style>
<div class="c"><div class="k">BLUFFEX</div><svg viewBox="0 0 640 520"><defs><filter id="g" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="7" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>${ART[m].svg}</svg><h1>${MOMENTS[m].name}</h1><p>${MOMENTS[m].about}</p></div>`;

const page = await (await launch()).newPage({ viewport: { width: 800, height: 1000 } });
for (const m of Object.keys(ART) as MomentId[]) {
  await page.setContent(html(m), { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${ROOT}apps/web/public/moment-art/${m}.png` });
}
await closeBrowser();
