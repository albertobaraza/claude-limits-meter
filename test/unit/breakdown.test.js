// What a reading says about the week beyond its total (src/breakdown.ts): read from an answer nobody documents.
const test = require("node:test");
const assert = require("node:assert/strict");
const { breakdownOf, parseBreakdown, MAX_ROWS } = require("../../out/breakdown.js");

const WEEK_RESET = "2026-01-05T07:00:00.614632+00:00";

/** The parts of a real answer this reads, with the rest of it left out. */
const ANSWER = {
  five_hour: { utilization: 10, resets_at: "2026-01-01T05:00:00+00:00" },
  seven_day: { utilization: 43, resets_at: WEEK_RESET },
  seven_day_opus: null,
  seven_day_sonnet: null,
  limits: [
    { kind: "session", group: "session", percent: 10, resets_at: "2026-01-01T05:00:00+00:00", scope: null },
    { kind: "weekly_all", group: "weekly", percent: 43, resets_at: WEEK_RESET, scope: null },
    { kind: "weekly_scoped", group: "weekly", percent: 51, resets_at: WEEK_RESET, scope: { model: { id: null, display_name: "Opus" }, surface: null } },
  ],
  seven_day_breakdown: {
    rows: [
      { key: "claude_code", display_name: "Claude Code", percent: 91, percent_of_limit: 39 },
      { key: "chat", display_name: "Chats", percent: 3, percent_of_limit: 1 },
      { key: "cowork", display_name: "Cowork", percent: 6, percent_of_limit: 3 },
      { key: "other", display_name: "Other", percent: 0, percent_of_limit: 0 },
    ],
  },
  weekly_scoped_shares: [{ limit_index: 2, used_percent_of_weekly: 26, allowance_percent_of_weekly: 50 }],
};

test("a model's weekly limit is read with its part of the weekly limit, and the week's usage by product in Claude's order", () => {
  assert.deepEqual(breakdownOf(ANSWER), {
    models: [{ name: "Opus", pct: 51, resetsAt: WEEK_RESET, ofWeek: 26 }],
    products: [
      { name: "Claude Code", share: 91, ofWeek: 39 },
      { name: "Chats", share: 3, ofWeek: 1 },
      { name: "Cowork", share: 6, ofWeek: 3 },
      { name: "Other", share: 0, ofWeek: 0 },
    ],
  });
});

test("an answer with the two windows and nothing else has no breakdown", () => {
  assert.equal(breakdownOf({ five_hour: { utilization: 1 }, seven_day: { utilization: 2 } }), undefined);
  assert.equal(breakdownOf({ limits: ANSWER.limits.slice(0, 2), seven_day_breakdown: { rows: [] } }), undefined, "no limit of a model's");
  for (const junk of [undefined, null, "x", 3, [], { limits: "x", seven_day_breakdown: 7, model_scoped: {}, weekly_scoped_shares: "x" }]) {
    assert.equal(breakdownOf(junk), undefined);
  }
});

test("a model's limit is found in the older places too, and a model is listed once", () => {
  const found = breakdownOf({
    limits: ANSWER.limits,
    model_scoped: [{ display_name: "opus", utilization: 99, resets_at: WEEK_RESET }, { display_name: "Haiku", utilization: 5, resets_at: null }],
    seven_day_opus: { utilization: 98, resets_at: WEEK_RESET },
    seven_day_sonnet: { utilization: 12.5, resets_at: WEEK_RESET },
  });
  assert.deepEqual(found, {
    models: [
      { name: "Opus", pct: 51, resetsAt: WEEK_RESET },
      { name: "Haiku", pct: 5 },
      { name: "Sonnet", pct: 12.5, resetsAt: WEEK_RESET },
    ],
  });
});

test("only a weekly limit for a model is one: a session's, a product's or one with no name is not", () => {
  const limit = (over) => ({ group: "weekly", percent: 5, resets_at: WEEK_RESET, scope: { model: { display_name: "Opus" } }, ...over });
  const models = (l) => breakdownOf({ limits: [l] })?.models;
  assert.equal(models(limit({})).length, 1);
  assert.equal(models(limit({ group: "session" })), undefined);
  assert.equal(models(limit({ scope: { model: null, surface: { display_name: "Cowork" } } })), undefined);
  assert.equal(models(limit({ scope: { model: { display_name: "  " } } })), undefined);
  assert.equal(models(limit({ scope: { model: { display_name: 7 } } })), undefined);
  assert.equal(models(limit({ percent: "5" })), undefined);
  assert.equal(models(limit({ percent: -1 })), undefined);
  assert.equal(models(limit({ percent: 1e9 })), undefined);
  assert.deepEqual(models(limit({ resets_at: "soon" })), [{ name: "Opus", pct: 5 }], "a reset that is no time is left out");
});

test("a share is taken for the limit it points at, and only when it is a percentage", () => {
  const withShares = (shares) => breakdownOf({ limits: ANSWER.limits, weekly_scoped_shares: shares }).models[0].ofWeek;
  assert.equal(withShares([{ limit_index: 2, used_percent_of_weekly: 7 }]), 7);
  assert.equal(withShares([{ limit_index: 1, used_percent_of_weekly: 7 }]), undefined);
  assert.equal(withShares([{ limit_index: 2, used_percent_of_weekly: "7" }]), undefined);
  assert.equal(withShares([null, { limit_index: "2", used_percent_of_weekly: 7 }]), undefined);
});

test("a name from outside is kept as one short line", () => {
  const name = (display_name) => breakdownOf({ seven_day_breakdown: { rows: [{ display_name, percent: 1, percent_of_limit: 1 }] } })?.products[0].name;
  assert.equal(name("  Claude\n\tCode \u0007 "), "Claude Code");
  assert.equal(name("x".repeat(500)).length, 40);
  assert.equal(name("<b>&"), "<b>&", "kept as it is: the page escapes it");
  assert.equal(name(""), undefined);
  assert.equal(name(null), undefined);
});

test("a row that is not a name and two percentages is dropped, and a long list is cut", () => {
  const rows = (list) => breakdownOf({ seven_day_breakdown: { rows: list } })?.products;
  assert.deepEqual(rows([{ display_name: "A", percent: 50, percent_of_limit: 5 }, { display_name: "B", percent: "50", percent_of_limit: 5 }, "x", null]), [
    { name: "A", share: 50, ofWeek: 5 },
  ]);
  assert.equal(rows([{ display_name: "A", percent: 50 }]), undefined);
  const many = Array.from({ length: 50 }, (_, i) => ({ display_name: `P${i}`, percent: 1, percent_of_limit: 1 }));
  assert.equal(rows(many).length, MAX_ROWS);
});

test("a breakdown comes back from the shared file as it went in, and anything else in its place is dropped", () => {
  const breakdown = breakdownOf(ANSWER);
  assert.deepEqual(parseBreakdown(JSON.parse(JSON.stringify(breakdown))), breakdown);
  assert.deepEqual(parseBreakdown({ models: [{ name: "Opus", pct: 5, resetsAt: 7, ofWeek: "x" }, { name: "Bad", pct: "5" }, 3] }), { models: [{ name: "Opus", pct: 5 }] });
  assert.deepEqual(parseBreakdown({ models: "x", products: [{ name: "A", share: 1, ofWeek: 1 }, { name: "B", share: 1 }] }), { products: [{ name: "A", share: 1, ofWeek: 1 }] });
  for (const junk of [undefined, null, "x", [], {}, { models: [], products: [] }, { models: [{}] }]) assert.equal(parseBreakdown(junk), undefined);
});
