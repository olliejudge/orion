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
