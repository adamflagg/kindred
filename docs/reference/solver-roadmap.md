# Solver Optimization Roadmap

What the solver work of May 2026 decided, why, and what was left unbuilt.

> **Status (checked against the tree 2026-12-27): every stream shipped or was closed. No work is planned here.**
> For how the solver works **today**, read `docs/architecture/solver-internals.md`,
> `docs/architecture/request-classification.md` and `bunking/solver/CLAUDE.md`.
> This doc keeps what those don't: which PR did what, which ideas were tried or measured and turned
> down, and what would bring one back.

The work began with a stable group of campers who got no family request honored in any run. A higher
penalty did not help them. The investigation found four improvements at once (a camp-policy fix, missing metrics,
model size, objective tuning), and later reruns added two more. Measured results are
described in words: this repo is public, and figures measured on real camp data don't belong in it.

---

## Work items

| Work item | Issue | PR | Outcome |
|---|---|---|---|
| Stream 1 — hard must-satisfy-one (MSO) for family requests | #1379 | #1391 | ✅ shipped |
| Stream 2 — debug metrics, Tier 1 | #1380, #1388 | #1385, #1425 | ✅ shipped, with a split per `RequestBucket` |
| Stream 2 — plateau metrics (Tier 2) | — | #1436 | ✅ shipped: best-bound trajectory, LP root gap, presolve compression ratio |
| Stream 3 — variable count | #1381 | #1555 | ✅ closed: impossible requests get no satisfaction variable. The large lever was dropped after a measurement (below) |
| Stream 4 — mutual-request boost | #1382 | #1523 | ✅ shipped |
| Stream 5 — which campers make a run infeasible | #1379 | #1391 | ✅ shipped |
| Stream 6 — pre-check impossibility framework | #1379, #1428 | #1391, #1429 | ✅ shipped. Substreams 6a–6f were never filed (below) |
| One shared satisfaction variable per request | #1395 | #1427 | ✅ shipped; cut the model to about half |
| Golden test: solve-time variable against post-solve predicate | #1398 | #1434 | ✅ shipped, for `bunk_with` and `not_bunk_with` only |
| Retire `solution.calculate_satisfied_requests` | #1397 | #1438 | ✅ shipped |
| Family `age_preference` satisfaction variable was built and thrown away | #1433 | #1466 | ✅ shipped |
| Age spread: hard 24-month cap, with a way out for edge bunks | — | #1553 | ✅ shipped |
| Bucket, rule and multiplier maps become one `(source, type)` registry | #1142 | #1550, #1552 | ✅ shipped |
| Request weights: family requests rank above staff ones, both note sources tie | — | #1533 | ✅ shipped |
| Objective sensitivity doc and script | — | #1529 | ✅ shipped: `docs/reference/objective-sensitivity.md` |
| Soft-constraint counts report what fired, not what was created | #1532 | #1547, #1559 | ✅ shipped, with the penalty per module on the debug page |
| `unsatisfied_no_possible` changed with solve time | #1527 | #1563 | ✅ shipped: now a property of the input |
| Post-solve check counts the same requests as the solver | #1520 | #1525 | ✅ shipped on the narrow path (see "Parked") |
| Was the old family coverage due to the penalty? | #1396 | — | ❌ not planned: the bound trajectory shows the plateau directly |
| Consolidate `bunking/models.py` and `models_v2.py` | #1451 | — | ❌ not planned (see "Parked") |

### What later work changed

These landed after the roadmap closed and overrule parts of its original text.

| Change | PR |
|---|---|
| A staff or manual `not_bunk_with` is a hard separation, no longer a weighted term | #1643 |
| A family's `not_bunk_with` yields to its own `bunk_with` when both can't hold | #1667 |
| An `age_preference` counts as a must-honor family request only when it is the camper's only one | #1668 |
| Some cabins can be locked and the rest solved again | #1677 |
| `grade_ratio` and `age_grade_flow` settings became constants in code | #1695 |
| Every camper must be placed; there is no "leave unassigned" option | #1696 |
| A cabin may take one camper over the standard size when the campers don't fit | #1699 |
| **Break-glass:** when the hard rules can't all hold, the solver softens the request-driven ones, places everyone if the remaining rules allow it, and says what it gave up | #1700, #1701 |

So "hard" in Stream 1 means hard in the normal pass. Break-glass can relax it and reports it.

---

## Decisions worth keeping

### A hard rule, not a higher penalty (Stream 1)

Camp policy: every camper with at least one possible family request must have one honored. As a soft
penalty this failed for a stable group, whatever the amount. The penalty fires once per camper, when all of
that camper's requests fail, but each move the solver tries sees only its own cost: taking a popular
camper out of a cluster trips several grade and level penalties at once. The large global threat never
reaches the local move.

A hard constraint changes the space the solver searches. There is no trade to lose locally.

**The lesson that cost the most:** the old satisfaction variables were implications in one direction
(`OnlyEnforceIf`). The solver could set one to true without placing the campers together, so the penalty over
them did almost nothing, and a hard rule over them would have been satisfied by nothing at all. Before a
constraint uses a boolean, check that the boolean is tied to the assignment in **both** directions. The golden
alignment test (#1434) now guards this.

**A hard rule needs an impossibility gate first.** The first real runs came back infeasible three times, each for a
request nobody could honor: different genders, an age preference at the edge of the grade range, and a
pair two grades apart. Each became a predicate in the shared classifier. A new hard constraint
that a single request can break needs its predicate in the same PR. Add its name to
`EXPECTED_HARD_PREDICATES` in `test_registry.py` by hand: that test checks only the names in the list, so it does not
notice a constraint nobody added.

Not wanted: requiring two or more family requests per camper. Policy is one.

### Measure before modeling (Streams 2 and 3)

Metrics shipped first, because without them the gain from the other streams could not be seen or credited.

The original case for Stream 3 rested on presolve removing a large share of the variables, which
looked like redundancy. After hard MSO and the shared satisfaction variable, presolve removed only a few
percent. **The model was already tight,** so the big lever (create variables only for bunks a camper can
enter) could not pay for changing every constraint module that reads `ctx.assignments[(p, b)]`.

`presolve_compression_ratio` is variables **after** divided by variables **before**: near 1 means
tight, low means presolve does heavy lifting. Read it again before anybody reopens this.

The remaining solver problem is a **plateau**: the objective stops moving early and only the bound still
improves. That is why the metrics record the bound over time; a final gap alone can't tell "still
converging" from "stuck".

### The mutual boost makes the solver faster, not better (Stream 4)

Hard MSO decides that a camper gets a family request; the boost steers which one, toward pairs who named each other.
Measured before and after on two sessions:

- At short time budgets it honored clearly more requests. With a long budget both versions ended
  near the same place. The boost gets there sooner, because the first solution starts closer to the best one.
- It moved the share of **requests** honored, not the share of **campers** with one honored. Hard MSO had already settled that.
- A session that already honored nearly everything showed no change. **Test an objective change on a session with
  room to move.**

### Business rules against magnitudes

A review compared the penalties with the order staff give their rules. Two changes shipped (#1533). Two were
turned down:

- **Re-rank the penalties** (spread first, ratio next, occupancy last) — moot. Age spread and grade spread
  became hard limits, so only ratio and occupancy were left to rank.
- **Turn the minimum-occupancy penalty into a bonus** — not planned. Staff do prefer fuller cabins, and the penalty
  already keeps drafts away from the minimum. The change would only rename it, at the risk of losing that nudge.

---

## Not built

None of this is filed. Pick one up only when a real complaint or a specific question asks for it.

### Pre-check predicates (Stream 6)

- **6a. Level progression.** A `bunk_with` toward a camper whose level keeps them in a bunk the requester can't
  enter is impossible. Needs each camper's allowed bunks. Medium.
- **6b. Group locks.** A `bunk_with` into a full locked group is impossible, and so is a `not_bunk_with` between two
  campers locked together. Small.
- **6c. Grade range per bunk.** `GradeCompatibilityImpossibility` uses one limit for all bunks. Needed only if
  ranges per bunk become a hard constraint.
- **6d. More demand than places in an age group.** Find a gender and age band whose family requests need more beds
  than its bunks have. Medium.
- **6e. "Open request" link** from a row of the pre-check to that request in `RequestReviewPanel`. Navigation only. Tiny.
- **6f. Probe the rest.** For a request no predicate classifies, solve once with only that request forced. It would
  catch gaps between the predicates and the constraints. `test_registry.py` checks only a hand-kept list of predicate
  names, so nothing finds such a gap today.

The framework has two layers, request and pair. The cluster layer of the first version is gone.

### Model size (Stream 3)

- **Create assignment variables only for bunks a camper can enter.** The largest single saving, in the foundation
  of the model. Every reader must treat a missing key as "forbidden", and today's tests would pass without
  proving it, so gender-mismatch fixtures come first.
- **Fix campers with only one possible bunk before the solve.** Small gain per camper.
- **`grade_ratio` as a table constraint** (`AddAllowedAssignments`). A risky rewrite with no evidence that this
  constraint is the bottleneck.

### Metrics (Stream 2)

Wall time per sub-solver, symmetry detection, variable domain sizes, restarts and LP iterations, and
constraint density. `num_branches` and `num_conflicts` were shown once and turned out to be noise, so
add one of these only when a question needs it.

### Infeasibility search (Stream 5)

CP-SAT's own assumptions API could name the conflicting campers without repeated solves. It needs
`parent_paramount` rewritten so that each camper's rule can be switched. Worth it only if the current search becomes slow.

---

## Parked — V1/V2 models consolidation (was #1451)

The post-solve validator reads `Person`, `Bunk`, `BunkAssignment`, `BunkRequest` and `Session` from `bunking/models.py` (V1);
the solver reads the `Direct*` models from `bunking/models_v2.py` (V2). `HistoricalBunkingRecord` is defined in
two places, `models_v2.py` and `bunking_validator.py`. The other V1 models are request shapes for the
scenario routes and have no V2 twin.

It is parked because no test runs one snapshot through validator, scenarios and solver, so nothing would catch a silent
change of behavior.

**Pick it up when** such a test exists, or when a real difference between the two models causes a bug.

**One difference has been seen.** The post-solve check counted impossible requests in its denominator and the
solver did not, so one solve showed two rates (#1520). The fix passes `impossible_request_ids` into the
validator instead of moving models. It costs `api/routers/validation.py` a second read of the same
collections. If that delay is ever felt, let the page pass the IDs from the pre-check it has already loaded. If a second difference of this
kind appears, that is the time to consolidate.

---

## Related

- `docs/architecture/solver-internals.md` — how the solver works now
- `docs/architecture/request-classification.md` — the request registry and the hard separations
- `docs/reference/objective-sensitivity.md` — weights and penalties, with the arithmetic
- `docs/guides/solver-configuration.md` — what can be configured and what is a constant
