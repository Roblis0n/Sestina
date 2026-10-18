import { expect, it } from "vitest";
import {
  compareReproductionNumber,
  compareReproductionTarget,
  parseReproductionRule,
  type ReproductionTarget,
  type ResultsSourceProjection,
} from "@sestina/research";

it("requires a declared basis, finite tolerances and explicit near-zero handling", () => {
  expect(() =>
    parseReproductionRule({
      kind: "absolute",
      absolute: -1,
      reason: "fixture",
    }),
  ).toThrow();
  expect(() =>
    parseReproductionRule({
      kind: "absolute",
      absolute: Infinity,
      reason: "fixture",
    }),
  ).toThrow();
  expect(() =>
    parseReproductionRule({ kind: "absolute", absolute: 1, reason: "" }),
  ).toThrow();
  const rule = {
    kind: "relative",
    relative: 0.01,
    nearZero: 0.001,
    zeroPolicy: "uncomparable",
    reason: "Declared fixture",
  };
  expect(compareReproductionNumber(0, 0, rule)).toMatchObject({
    judgment: "rule_unconfirmed",
    relativeDifference: null,
  });
  expect(compareReproductionNumber(0.0001, 0.0001, rule)).toMatchObject({
    judgment: "rule_unconfirmed",
    relativeDifference: null,
  });
  expect(compareReproductionNumber(10, 10.2, rule)).toMatchObject({
    judgment: "outside_tolerance",
  });
});

it("never turns null, ambiguous groups, unknown units or partial coverage into passing targets", () => {
  const target = {
    kind: "numeric",
    source: {},
    missing: [],
    value: 9,
    definition: "Mean",
    sample: "Selected records",
    unit: "points",
    mapping: {
      metric: "mean",
      group: null,
      outputUnit: "points",
      scopeBasis: "Matched exactly",
      conversion: null,
    },
    rule: { kind: "absolute", absolute: 0, reason: "Fixture" },
  } as unknown as ReproductionTarget; // Domain arithmetic only; Core tests verify provenance.
  const mapping = target.mapping;
  if (!mapping) throw Error("fixture_mapping_missing");
  const source = {
    status: "completed",
    statistics: { mean: 9, groups: [{ group: "A", mean: null }] },
  } as ResultsSourceProjection;
  expect(compareReproductionTarget(target, source).judgment).toBe(
    "within_tolerance",
  );
  expect(
    compareReproductionTarget({ ...target, unit: null }, source).judgment,
  ).toBe("unit_uncertain");
  expect(
    compareReproductionTarget({ ...target, definition: null }, source).judgment,
  ).toBe("scope_uncertain");
  expect(
    compareReproductionTarget(
      { ...target, mapping: { ...mapping, group: "B" } },
      source,
    ).judgment,
  ).toBe("mapping_uncertain");
  expect(
    compareReproductionTarget(
      { ...target, mapping: { ...mapping, group: "A" } },
      source,
    ),
  ).toMatchObject({
    judgment: "missing_result",
    rawActual: null,
    absoluteDifference: null,
  });
  expect(
    compareReproductionTarget(target, { ...source, status: "partial" })
      .judgment,
  ).toBe("partial");
  expect(
    compareReproductionTarget(
      {
        ...target,
        value: 9000,
        unit: "millipoints",
        mapping: {
          ...mapping,
          conversion: {
            scale: 1000,
            offset: 0,
            reason: "Explicit fixture units",
          },
        },
      },
      source,
    ),
  ).toMatchObject({ judgment: "within_tolerance", rawActual: 9, actual: 9000 });
});

it("keeps unknowns and raw differences without inventing a success criterion", () => {
  expect(
    compareReproductionNumber(9, null, { kind: "unconfirmed" }),
  ).toMatchObject({ judgment: "missing_result", absoluteDifference: null });
  expect(
    compareReproductionNumber(9, 10, { kind: "unconfirmed" }),
  ).toMatchObject({ judgment: "rule_unconfirmed", absoluteDifference: 1 });
  expect(
    compareReproductionNumber(null, 0, { kind: "unconfirmed" }),
  ).toMatchObject({ judgment: "missing_material", absoluteDifference: null });
});

it("uses declared combination and explicit rounding interval boundaries", () => {
  const base = {
    kind: "combined",
    absolute: 0.1,
    relative: 0.1,
    nearZero: 0,
    zeroPolicy: "absolute",
    reason: "Declared fixture",
  };
  expect(
    compareReproductionNumber(10, 10.5, { ...base, combine: "all" }).judgment,
  ).toBe("outside_tolerance");
  expect(
    compareReproductionNumber(10, 10.5, { ...base, combine: "any" }).judgment,
  ).toBe("within_tolerance");
  const rounded = {
    kind: "interval",
    lower: 8.95,
    upper: 9.05,
    lowerInclusive: true,
    upperInclusive: false,
    reason: "Reported rounding interval, explicitly confirmed",
  };
  expect(compareReproductionNumber(9, 8.95, rounded).judgment).toBe(
    "within_tolerance",
  );
  expect(compareReproductionNumber(9, 9.05, rounded).judgment).toBe(
    "outside_tolerance",
  );
  expect(() => parseReproductionRule({ ...rounded, lower: 10 })).toThrow();
});
