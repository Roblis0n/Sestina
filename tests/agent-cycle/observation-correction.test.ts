import { expect, it } from "vitest";
import { openResearchDeliberationKernel } from "@sestina/core";
import { adopt, fixtureFor, required } from "./analysis-units-fixture.js";
import type { observationCorrection } from "../../packages/core/src/kernel-observation-correction.js";

it("edits a logical CSV record against exact bytes and binds the single successor to its current parent", async () => {
  const raw = '\ufeffsite,reading,note\r\nA,10,"a,b"\r\nA,14,"before\r\nafter"\r\nB,"30","a ""quote"""\r\n';
  const f = await fixtureFor(raw);
  const { k, cap, observation } = f;
  const input = {
    observation,
    record: 3,
    column: "reading",
    original: "30",
    replacement: "NA",
    reason: "Instrument check",
  };
  const call = (action: string, data: object) =>
    k.observationCorrection({ action, ...data }, cap) as ReturnType<typeof observationCorrection>;
  let reopened: typeof k | undefined;
  try {
    const page = await call("read", { observation, offset: 1 });
    expect(page).toMatchObject({
      rowTotal: 3,
      columns: ["site", "reading", "note"],
      rows: [
        { record: 2, line: 3, endLine: 4, values: ["A", "14", "before\r\nafter"] },
        { record: 3, line: 5, endLine: 5, values: ["B", "30", 'a "quote"'] },
      ],
    });
    for (const edit of [
      { original: "14" },
      { record: 2 },
      { column: "missing" },
      { replacement: "30" },
      { reason: "  " },
      { csv: raw.replace("A,10", "A,15") },
      { reordered: true },
    ])
      await expect(call("preview", { ...input, ...edit })).rejects.toThrow();
    const preview = await call("preview", input);
    if (!("outputDigest" in preview)) throw Error("expected_preview");
    expect(preview).toMatchObject({ record: 3, line: 5, endLine: 5, rowTotal: 3, candidateId: null, corrected: null });
    await expect(
      call("save", { ...input, replacement: "0", confirmationDigest: preview.confirmationDigest }),
    ).rejects.toThrow();
    const save = () => call("save", { ...input, confirmationDigest: preview.confirmationDigest });
    const saved = await save();
    if (!("outputDigest" in saved)) throw Error("expected_saved_correction");
    const candidateId = required(saved.candidateId);
    expect(await save()).toEqual(saved);
    expect(k.materials(cap).candidates.map((c) => c.id)).toEqual([candidateId]);
    expect(k.exportMaterial({ candidateId, part: "original" }, cap).bytes.toString("utf8")).toEqual(
      raw.replace('"30"', '"NA"'),
    );
    const wrong = await k.skipAssessment(k.createReview("Invalid register", cap).id, 1, cap);
    expect(() =>
      k.prepareEffect(wrong.id, wrong.version, { kind: "register_material", candidateId, reason: input.reason }, cap),
    ).toThrow();
    const review = await call("review", { candidateId });
    if (!("effectDraft" in review)) throw Error("expected_review");
    const draft = required(review.effectDraft);
    expect(await call("review", { candidateId })).toEqual(review);
    k.commitEffect(review.id, review.version, draft.previewHash, required(draft.authorityCommandId), cap);
    await expect(call("preview", input)).rejects.toThrow();
    expect(k.exportMaterial({ ...observation, part: "original" }, cap).bytes.toString("utf8")).toBe(raw);
    k.close();
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    expect(await reopened.observationCorrection({ action: "list" }, cap)).toMatchObject({
      corrections: [
        {
          candidateId,
          reviewId: review.id,
          current: true,
          corrected: { artifactId: observation.artifactId, version: 2 },
          observation: { ...observation, version: 1 },
          reason: input.reason,
        },
      ],
      unavailable: [],
    });
  } finally {
    reopened?.close();
    await f.close();
  }
});

it("quotes embedded delimiters, rejects reordered replacements and leaves superseded candidates inert", async () => {
  const raw = "site,reading,notes\nA,10,first\nA,10,first\nB,30,last";
  const f = await fixtureFor(raw);
  const { k, cap, observation } = f;
  const call = (action: string, data: object) =>
    k.observationCorrection({ action, ...data }, cap) as ReturnType<typeof observationCorrection>;
  try {
    const input = {
      observation,
      record: 2,
      column: "notes",
      original: "first",
      replacement: 'one, "two"\nthree',
      reason: "Review notes",
    };
    const preview = await call("preview", input);
    if (!("outputDigest" in preview)) throw Error("expected_preview");
    const save = { ...input, confirmationDigest: preview.confirmationDigest };
    await expect(call("save", { ...save, record: 1 })).rejects.toThrow("source_changed");
    await expect(call("save", { ...save, csv: raw.replace("B,30,last", "B,40,last") })).rejects.toThrow(
      "invalid_record",
    );
    const saved = await call("save", save);
    if (!("outputDigest" in saved)) throw Error("expected_candidate");
    const candidateId = required(saved.candidateId);
    const text = k.exportMaterial({ candidateId, part: "original" }, cap).bytes.toString("utf8");
    expect(text).toBe('site,reading,notes\nA,10,first\nA,10,"one, ""two""\nthree"\nB,30,last');
    const other = await k.intakeMaterial(
      {
        requestId: "reordered",
        name: "measurements.csv",
        mode: "text",
        text: "site,reading,notes\nB,30,last\nA,10,first\nA,10,first",
      },
      cap,
    );
    await adopt(f, other.id, observation);
    await expect(call("review", { candidateId })).rejects.toThrow("stale_object");
    await expect(call("save", save)).rejects.toThrow("stale_object");
    expect(await call("list", {})).toMatchObject({
      corrections: [{ candidateId, current: false, corrected: null, reviewId: null }],
    });
    await expect(
      k.intakeMaterial(
        { requestId: "observation-correction:draft:forged", name: "draft.txt", mode: "text", text: "{}" },
        cap,
      ),
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
});
