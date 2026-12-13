// What a reading says about the week beyond its total, when Claude gives it: the limits some models have of their own, and
// how the week's usage splits by product. Claude gives these as they stand at the reading, so they are kept with the last
// reading (see shared.ts) and never as history. All of it is optional and undocumented: whatever is not in the shape read
// here is left out, and the reading is no worse for it. Free of any `vscode` import.

import { isNumber, isObject } from "./util";

/** A limit a model has of its own within the week. */
export interface ModelLimit {
  /** The model's name as Claude gives it ("Opus"). Text from outside: escape it wherever it is shown. */
  name: string;
  /** How much of the model's own allowance is used, in percent. */
  pct: number;
  /** When that limit resets (ISO 8601), when Claude says. */
  resetsAt?: string;
  /** The same usage in points of the weekly limit of all models, when Claude says. */
  ofWeek?: number;
}

/** A product's part of the week's usage. */
export interface ProductShare {
  /** The product's name as Claude gives it ("Claude Code"). Text from outside, like a model's. */
  name: string;
  /** Its share of what was used, in percent: the parts add up to 100. */
  share: number;
  /** The same in points of the weekly limit: the parts add up to the week's usage. */
  ofWeek: number;
}

/** Either list is left out when Claude gave nothing for it. */
export interface Breakdown {
  models?: ModelLimit[];
  products?: ProductShare[];
}

/** At most this many models, and this many products: an answer with more is not one a person reads. */
export const MAX_ROWS = 8;
/** How much of an array from outside is looked at. */
const MAX_SCAN = 32;
const MAX_NAME = 40;

/** A name from outside as one short line of text, or `undefined` when there is nothing left of it. */
function cleanName(x: unknown): string | undefined {
  if (typeof x !== "string") return undefined;
  const name = x.slice(0, 4 * MAX_NAME).replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim().slice(0, MAX_NAME).trim();
  return name || undefined;
}

/** A percentage worth showing: a number, not negative, and not absurd. */
const isPct = (x: unknown): x is number => isNumber(x) && x >= 0 && x <= 1000;

const isTime = (x: unknown): x is string => typeof x === "string" && x.length <= 64 && !Number.isNaN(Date.parse(x));

function modelLimit(name: unknown, pct: unknown, resetsAt: unknown, ofWeek: unknown): ModelLimit | undefined {
  const clean = cleanName(name);
  if (!clean || !isPct(pct)) return undefined;
  const limit: ModelLimit = { name: clean, pct };
  if (isTime(resetsAt)) limit.resetsAt = resetsAt;
  if (isPct(ofWeek)) limit.ofWeek = ofWeek;
  return limit;
}

function productShare(name: unknown, share: unknown, ofWeek: unknown): ProductShare | undefined {
  const clean = cleanName(name);
  return clean && isPct(share) && isPct(ofWeek) ? { name: clean, share, ofWeek } : undefined;
}

const list = (x: unknown): unknown[] => (Array.isArray(x) ? x.slice(0, MAX_SCAN) : []);

/** The breakdown with only the lists that have something in them, or `undefined` when neither has. */
function pack(models: ModelLimit[], products: ProductShare[]): Breakdown | undefined {
  const out: Breakdown = {};
  if (models.length) out.models = models.slice(0, MAX_ROWS);
  if (products.length) out.products = products.slice(0, MAX_ROWS);
  return out.models || out.products ? out : undefined;
}

/** The weekly limits Claude has named after a model at one time or another, by the field that carries them. */
const NAMED_WINDOWS: readonly (readonly [string, string])[] = [
  ["seven_day_opus", "Opus"],
  ["seven_day_sonnet", "Sonnet"],
];

/**
 * The limits models have of their own, wherever the answer carries them: the weekly entries of `limits` that are for a
 * model (with their part of the weekly limit, from `weekly_scoped_shares`), `model_scoped`, and the windows named after a
 * model. A model is listed once, from the first place that has it.
 */
function modelLimits(data: Record<string, unknown>): ModelLimit[] {
  const out: ModelLimit[] = [];
  const add = (limit: ModelLimit | undefined) => {
    if (limit && !out.some((m) => m.name.toLowerCase() === limit.name.toLowerCase())) out.push(limit);
  };
  const ofWeek = new Map<number, unknown>();
  for (const s of list(data.weekly_scoped_shares)) {
    if (isObject(s) && isNumber(s.limit_index)) ofWeek.set(s.limit_index, s.used_percent_of_weekly);
  }
  list(data.limits).forEach((l, i) => {
    if (!isObject(l) || l.group !== "weekly" || !isObject(l.scope) || !isObject(l.scope.model)) return;
    add(modelLimit(l.scope.model.display_name, l.percent, l.resets_at, ofWeek.get(i)));
  });
  for (const m of list(data.model_scoped)) {
    if (isObject(m)) add(modelLimit(m.display_name, m.utilization, m.resets_at, undefined));
  }
  for (const [key, name] of NAMED_WINDOWS) {
    const w = data[key];
    if (isObject(w)) add(modelLimit(name, w.utilization, w.resets_at, undefined));
  }
  return out;
}

/** The week's usage by product, in the order Claude gives it, a product that used nothing included. */
function productShares(x: unknown): ProductShare[] {
  if (!isObject(x)) return [];
  return list(x.rows).flatMap((r) => (isObject(r) ? (productShare(r.display_name, r.percent, r.percent_of_limit) ?? []) : []));
}

/** What the usage answer says about the week beyond its total, or `undefined` when it says nothing this reads. */
export function breakdownOf(data: unknown): Breakdown | undefined {
  if (!isObject(data)) return undefined;
  return pack(modelLimits(data), productShares(data.seven_day_breakdown));
}

/** A breakdown read from the shared file: whatever is not exactly what `breakdownOf` gives is dropped. */
export function parseBreakdown(x: unknown): Breakdown | undefined {
  if (!isObject(x)) return undefined;
  const models = list(x.models).flatMap((m) => (isObject(m) ? (modelLimit(m.name, m.pct, m.resetsAt, m.ofWeek) ?? []) : []));
  const products = list(x.products).flatMap((p) => (isObject(p) ? (productShare(p.name, p.share, p.ofWeek) ?? []) : []));
  return pack(models, products);
}
