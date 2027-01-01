/**
 * Org plate ("orgplaat"): a hand-laid picture of who steers, who pays and who
 * employs, one plate per date or scenario. The backend resolves each plate's
 * layout against live Bouwmeester data and returns nodes and edges in the
 * shape the renderer draws directly.
 */

export type OrgPlaatNodeKind =
  | "org"
  | "brand"
  | "group"
  | "card"
  | "chip"
  | "mini"
  | "money";

export type OrgPlaatEdgeKind = "opdracht" | "geld" | "geld2" | "sturing";

/**
 * Node state: x, y, w, h, opacity, then optionally a sub text (org, brand,
 * card), a label (group) or a name override (chip), then a role (chip).
 * All coordinates are final, the plate is 1200 wide.
 */
export type OrgPlaatState = [
  number,
  number,
  number,
  number,
  number,
  ...(string | Record<string, unknown>)[],
];

export interface OrgPlaatNode {
  /** Stable over plates: the same id is the same thing in every plate, transitions pair on it. */
  id: string;
  kind: OrgPlaatNodeKind;
  layer: "org" | "top";
  st: OrgPlaatState;
  /** org/brand: colour role (bzk, ezk, nldd, odi, brand, geo, logius, ...). */
  tone?: string;
  /** org/brand/chip/mini/money: the text shown. "-" on a chip means role only. */
  label?: string;
  /** group: dashed outline. */
  dash?: boolean;
  /** card: title lines. */
  lines?: string[];
  /** card: dashed outline. */
  dashed?: boolean;
  /** chip/mini: employer, drives the dot colour (bzk, ezk, odi, extern). */
  emp?: string;
  /** money: extra CSS class. */
  extra?: string;
  /** chip/mini: stays named with Namen = ABD or Aantallen. */
  abd?: boolean;
  /** chip/mini: the Bouwmeester person behind it, when linked. */
  person_id?: string | null;
  /** A box: the eenheid it stands for. */
  eenheid_id?: string | null;
}

export interface OrgPlaatEdge {
  from: string;
  to: string;
  kind: OrgPlaatEdgeKind;
  label?: string | null;
  /**
   * Optional orthogonal path template, evaluated against the rendered boxes A
   * (from) and B (to) on every frame: `M{A.x+A.w},{A.y+98} H{B.x+60} V{B.y-2}`.
   * Inside braces only A./B. fields (x, y, w, h), numbers and + - * / ( ).
   * Without a path the renderer draws its default connector.
   */
  path?: string | null;
}

export interface OrgPlaatZonderPlek {
  person_id: string;
  naam: string;
}

export interface OrgPlaat {
  id: string;
  slug: string;
  soort: "gedateerd" | "scenario";
  /** Date the plate records (gedateerd), null for a scenario. */
  peildatum: string | null;
  /** Step label in the step indicator. */
  nav: string;
  titel: string;
  bijschrift: string;
  /** Caption variant used when names are hidden (Namen = ABD or Aantallen). */
  bijschrift_abd: string | null;
  /** viewBox height; the width is always 1200. */
  viewbox_hoogte: number;
  bevroren_at: string | null;
  nodes: OrgPlaatNode[];
  edges: OrgPlaatEdge[];
  /** People in the circle on the peildatum who have no position on this plate. */
  zonder_plek: OrgPlaatZonderPlek[];
}

/** GET /api/orgplaten: every plate, dated ones by peildatum, then scenarios. */
export interface OrgPlatenResponse {
  platen: OrgPlaat[];
  /** The caller may change plates (orgplaat:edit). */
  kan_bewerken: boolean;
}
