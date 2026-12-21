// Fixed design stage for the casino table page: a large price chart on top,
// opponents seated around the rail (left, top, right), the racetrack table, then
// the private hero panel and the action buttons at the bottom.
export const STAGE = { w: 1600, h: 1000 } as const;
/** How far the whole stage sits above the viewport centre, in stage units. */
export const STAGE_LIFT = 9;

/** The elevated price-chart panel. */
export const CHART = { x: 265, y: 34, w: 1070, h: 410 } as const;
/** Where the table image sits (before its perspective tilt). */
export const TABLE = { x: 50, y: 296, w: 1500, h: 699 } as const;
/** The pot sits in the middle of the felt. */
export const POT = { x: 800, y: 650 } as const;
export const DEALER_POINT = { x: 800, y: 446 } as const;
export const MUCK = { x: 800, y: 650 } as const;
export const HOUSE = { x: 1300, y: 576 } as const;
/** The hero's private panel and buttons. */
export const HERO = { x: 800, y: 902 } as const;

export interface Pt {
  x: number;
  y: number;
}

export interface SlotGeo {
  pod: Pt;
  bet: Pt;
  dealer: Pt;
  reveal: Pt;
  side: "bottom" | "top";
}

interface OppGeo {
  pod: Pt;
  bet: Pt;
  dealer: Pt;
}
const LEFT: OppGeo = { pod: { x: 250, y: 646 }, bet: { x: 430, y: 556 }, dealer: { x: 385, y: 655 } };
const TOP: OppGeo = { pod: { x: 800, y: 552 }, bet: { x: 1005, y: 580 }, dealer: { x: 600, y: 552 } };
const RIGHT: OppGeo = { pod: { x: 1350, y: 646 }, bet: { x: 1170, y: 556 }, dealer: { x: 1215, y: 655 } };
const TOP_L: OppGeo = { pod: { x: 560, y: 552 }, bet: { x: 560, y: 615 }, dealer: { x: 390, y: 552 } };
const TOP_R: OppGeo = { pod: { x: 1040, y: 552 }, bet: { x: 1040, y: 615 }, dealer: { x: 1210, y: 552 } };
/** Opponent seats clockwise from the hero's left, by number of opponents. */
const OPPS: Record<number, OppGeo[]> = {
  1: [TOP],
  2: [LEFT, RIGHT],
  3: [LEFT, TOP, RIGHT],
  4: [LEFT, TOP_L, TOP_R, RIGHT],
};

/**
 * Geometry for a seat, rotated so the viewer is always the bottom panel. Clockwise = left to right.
 * Only taken seats count, so an empty seat leaves no gap: with three players the two opponents
 * sit on the left and right of the table.
 */
export function slotFor(seat: number, view: { maxSeats: number; heroSeat: number | null; seats: readonly unknown[] }): SlotGeo {
  const { maxSeats, heroSeat: viewer, seats } = view;
  if (seat === viewer) {
    return { pod: HERO, bet: { x: 1090, y: 711 }, dealer: { x: 520, y: 770 }, reveal: HERO, side: "bottom" };
  }
  const start = viewer === null ? 0 : viewer + 1;
  const opps = Array.from({ length: maxSeats }, (_, i) => (start + i) % maxSeats)
    // The seat asked for always has a place, even if its player has just left (a payout in flight).
    .filter((s) => s !== viewer && (s === seat || !!seats[s]));
  const list = OPPS[opps.length] ?? OPPS[4];
  const g = list[opps.indexOf(seat) % list.length];
  return { pod: g.pod, bet: g.bet, dealer: g.dealer, reveal: g.pod, side: "top" };
}
