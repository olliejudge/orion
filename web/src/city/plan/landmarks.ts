// Landmark archetypes (docs/city/art-direction.md) and which project kinds
// they stand for. The look decides what each one is built from.

export type Archetype =
  | "clockTower"
  | "tallShip"
  | "lighthouse"
  | "observatory"
  | "foundry"
  | "gasworks"
  | "bookshop"
  | "printingHouse"
  | "telegraphOffice"
  | "bank"
  | "clockmaker"
  | "guildhall"
  | "customsHouse"
  | "glasshouse"
  | "theatre"
  | "townhouse";

export const ARCHETYPES: readonly Archetype[] = [
  "clockTower",
  "tallShip",
  "lighthouse",
  "observatory",
  "foundry",
  "gasworks",
  "bookshop",
  "printingHouse",
  "telegraphOffice",
  "bank",
  "clockmaker",
  "guildhall",
  "customsHouse",
  "glasshouse",
  "theatre",
];

/** Display names for label cards. */
export const ARCHETYPE_NAMES: Record<Archetype, string> = {
  clockTower: "Clock tower",
  tallShip: "Tall ship",
  lighthouse: "Lighthouse",
  observatory: "Observatory",
  foundry: "Foundry",
  gasworks: "Gasworks",
  bookshop: "Crooked bookshop",
  printingHouse: "Printing house",
  telegraphOffice: "Telegraph office",
  bank: "Counting house",
  clockmaker: "Clockmaker's workshop",
  guildhall: "Lamplighters' guildhall",
  customsHouse: "Customs house",
  glasshouse: "Glasshouse",
  theatre: "Theatre",
  townhouse: "Townhouse",
};

/**
 * Landmarks low enough (about 21 or under, as the look builds them) to stand
 * on the south bank in front of the overview and the ride's home run without
 * crowding the view across the river.
 */
export const LOW: ReadonlySet<Archetype> = new Set(["gasworks", "bookshop", "observatory", "clockmaker", "glasshouse", "townhouse"]);

/** Landmarks that stand on the water's edge, so their plot must face the river. */
export const RIVERSIDE: ReadonlySet<Archetype> = new Set(["tallShip", "lighthouse", "customsHouse"]);

const KINDS: [RegExp, Archetype][] = [
  [/sched|cron|orchestr|queue|workflow/, "clockTower"],
  [/game|player|ship/, "tallShip"],
  [/monitor|alert|status|observab|incident/, "lighthouse"],
  [/analytic|data|research|science|ml/, "observatory"],
  [/build|ci|compil|test/, "foundry"],
  [/infra|platform|host|deploy|cloud|ops/, "gasworks"],
  [/doc|content|knowledge|wiki|notes/, "bookshop"],
  [/publish|website|site|marketing|blog/, "printingHouse"],
  [/api|messag|integrat|webhook|chat/, "telegraphOffice"],
  [/bill|payment|financ|account/, "bank"],
  [/librar|sdk|tool|cli|package/, "clockmaker"],
  [/agent|bot|orca/, "guildhall"],
  [/pipeline|import|export|etl|sync/, "customsHouse"],
  [/experiment|prototype|lab|spike/, "glasshouse"],
  [/front|app|demo|ui|web/, "theatre"],
];

/** The landmark a project kind asks for, or null for an unknown kind. */
export function archetypeFor(kind: string): Archetype | null {
  const k = kind.toLowerCase();
  for (const [re, a] of KINDS) if (re.test(k)) return a;
  return null;
}

/**
 * Each landmark's ground footprint in its own frame (local +z faces the
 * river): half width along x, and how far it reaches forward (to its door)
 * and back from its foot. Streets, houses and walking figures keep out of it,
 * and its door is the middle of the front face. The look draws within it.
 * The tall ship stands in the water, so it has none on land.
 */
export interface Footprint {
  halfWidth: number;
  front: number;
  back: number;
}

export const FOOTPRINT: Record<Archetype, Footprint | null> = {
  clockTower: { halfWidth: 3.9, front: 2.9, back: 2.9 },
  tallShip: null,
  lighthouse: { halfWidth: 5.1, front: 4.3, back: 4.3 },
  observatory: { halfWidth: 5.6, front: 5.6, back: 5.6 },
  foundry: { halfWidth: 8.1, front: 4.1, back: 5.4 },
  gasworks: { halfWidth: 7.8, front: 7.8, back: 7.8 },
  bookshop: { halfWidth: 3.8, front: 3.5, back: 3.4 },
  printingHouse: { halfWidth: 4.6, front: 4.0, back: 4.0 },
  telegraphOffice: { halfWidth: 4.4, front: 3.3, back: 3.3 },
  bank: { halfWidth: 5.8, front: 4.1, back: 4.1 },
  clockmaker: { halfWidth: 4.1, front: 3.7, back: 2.9 },
  guildhall: { halfWidth: 4.2, front: 7.0, back: 7.0 },
  customsHouse: { halfWidth: 11.3, front: 4.7, back: 3.8 },
  glasshouse: { halfWidth: 11.3, front: 3.7, back: 3.7 },
  theatre: { halfWidth: 8.1, front: 4.1, back: 6.6 },
  townhouse: { halfWidth: 1.9, front: 2.3, back: 2.3 },
};
