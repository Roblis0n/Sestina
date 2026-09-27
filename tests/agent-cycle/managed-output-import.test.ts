import { it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createKernelProject,
  openResearchDeliberationKernel,
} from "@sestina/core";
import { withTransaction } from "@sestina/storage";

const notebook = JSON.stringify(
  {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [
      {
        id: "history-cell",
        cell_type: "code",
        metadata: { jupyter: { source_hidden: true } },
        source: "raise RuntimeError('Do not execute imported code')",
        execution_count: 19,
        outputs: [
          {
            output_type: "display_data",
            metadata: {},
            data: {
              "text/html": "<script>fetch('https://example.invalid')</script>",
              "text/plain": "Unverified historical result",
            },
          },
        ],
      },
    ],
  },
  null,
  2,
);
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "sestina-structured-material-"));
  const cap = Object.freeze({});
  const options = {
    resolveUser: (value: unknown) =>
      value === cap
        ? { kind: "user" as const, actorId: "synthetic-user" }
        : undefined,
  };
  await createKernelProject({
    projectPath: root,
    title: "Structured input",
    confirmed: true,
  });
  return {
    root,
    cap,
    options,
    kernel: await openResearchDeliberationKernel(root, options),
  };
}

it("S07 imports JSON, BibTeX, RIS and external Notebook via the real bounded worker, preserves bytes and reopens", async () => {
  const f = await fixture();
  let k = f.kernel;
  try {
    for (const [name, content, parser] of [
      ["数据.json", '[\n  {"id": 1, "value": 7}\n]', "sestina-json/1"],
      [
        "文献.bib",
        "@article{sample,title={Synthetic},doi={10.1234/example}}",
        "sestina-bibtex/1",
      ],
      [
        "文献.ris",
        "TY  - JOUR\r\nID  - sample\r\nTI  - Synthetic\r\nER  -",
        "sestina-ris/1",
      ],
      ["外来.ipynb", notebook, "sestina-nbformat-text/1"],
    ]) {
      const candidate = await k.intakeMaterial(
        { requestId: `import-${name}`, name, mode: "text", text: content },
        f.cap,
      );
      expect(candidate.material.parser).toBe(parser);
      const r = k.createReview("Keep synthetic original", f.cap);
      const ready = await k.skipAssessment(r.id, r.version, f.cap);
      const prepared = k.prepareEffect(
        ready.id,
        ready.version,
        {
          kind: "register_material",
          candidateId: candidate.id,
          reason: "Preserve selected input",
        },
        f.cap,
      );
      const draft = prepared.effectDraft!;
      k.commitEffect(
        prepared.id,
        prepared.version,
        draft.previewHash,
        draft.authorityCommandId!,
        f.cap,
      );
      const artifact = k
        .materials(f.cap)
        .artifacts.find((a) => a.title === name)!;
      const read = k.readMaterialSource(
        { artifactId: artifact.id, revisionId: artifact.activeRevisionId! },
        f.cap,
      );
      expect(read.text).toBe(content);
      expect(read.fragments[0]?.locator).toMatchObject({
        kind: "text",
        start: 0,
      });
      expect(
        k
          .exportMaterial(
            {
              artifactId: artifact.id,
              revisionId: artifact.activeRevisionId!,
              part: "original",
            },
            f.cap,
          )
          .bytes.toString("utf8"),
      ).toBe(content);
      if (name?.endsWith("ipynb")) {
        expect(read.material.availability).toBe("partial");
        expect(read.material.gaps.join(" ")).toContain("external_unverified");
        expect(read.material.gaps.join(" ")).toContain("not_executed");
        expect(read.material.gaps.join(" ")).toContain("active MIME");
        expect(read.text).toContain("<script>"); // Kept as JSON source text, never rendered or executed.
      }
    }
    k.close();
    k = await openResearchDeliberationKernel(f.root, f.options);
    expect(k.materials(f.cap).artifacts).toHaveLength(4);
  } finally {
    k.close();
    await rm(f.root, { recursive: true, force: true });
  }
});

it("S07 rejects malformed structured input before registering a candidate", async () => {
  const f = await fixture();
  try {
    for (const [name, text] of [
      ["bad.json", '{"unfinished":'],
      ["deep.json", "[".repeat(34) + "0" + "]".repeat(34)],
      ["bad.bib", "@article{same,title={not closed}"],
      ["bad.ris", "TY  - JOUR\nTI  - no terminator"],
      ["bad.ipynb", '{"cells":[]}'],
      ["future.ipynb", notebook.replace('"nbformat": 4', '"nbformat": 5')],
    ])
      await expect(
        f.kernel.intakeMaterial(
          { requestId: `invalid-${name}`, name, mode: "text", text },
          f.cap,
        ),
      ).rejects.toMatchObject({ reasons: ["material_invalid_format"] });
    expect(f.kernel.materials(f.cap).candidates).toHaveLength(0);
  } finally {
    f.kernel.close();
    await rm(f.root, { recursive: true, force: true });
  }
});

it("S07 binds derived material identity to exact source candidates and denies forgotten, missing and cyclic ancestry", async () => {
  const f = await fixture();
  try {
    const a = await f.kernel.intakeMaterial(
      {
        requestId: "source-a",
        name: "来源A.txt",
        mode: "text",
        text: "Source A",
      },
      f.cap,
    );
    const b = await f.kernel.intakeMaterial(
      {
        requestId: "source-b",
        name: "来源B.txt",
        mode: "text",
        text: "Source B",
      },
      f.cap,
    );
    const request = {
      requestId: "derived",
      name: "合并书目.json",
      mode: "text",
      text: '{"entries":[]}',
      derivedFromCandidateIds: [a.id],
    };
    const derived = await f.kernel.intakeMaterial(request, f.cap);
    expect(derived.material.derivedFromCandidateIds).toEqual([a.id]);
    expect(await f.kernel.intakeMaterial(request, f.cap)).toEqual(derived);
    await expect(
      f.kernel.intakeMaterial(
        { ...request, derivedFromCandidateIds: [b.id] },
        f.cap,
      ),
    ).rejects.toMatchObject({ code: "idempotency_conflict" });
    for (const sources of [
      ["mat_" + "f".repeat(32)],
      [a.id, a.id],
      ["../../private"],
      Array(129).fill(a.id),
    ])
      await expect(
        f.kernel.intakeMaterial(
          {
            ...request,
            requestId: "invalid-sources",
            derivedFromCandidateIds: sources,
          },
          f.cap,
        ),
      ).rejects.toBeDefined();
    withTransaction(f.kernel.database, () =>
      f.kernel.database.withKernelWrite("workflow", () =>
        f.kernel.database.run(
          "UPDATE research_material_candidates SET status='forgotten' WHERE candidate_id=?",
          a.id,
        ),
      ),
    );
    expect(() =>
      f.kernel.readMaterialSource({ candidateId: derived.id }, f.cap),
    ).toThrow();
    await expect(
      f.kernel.intakeMaterial(
        { ...request, requestId: "forgotten-source" },
        f.cap,
      ),
    ).rejects.toMatchObject({ reasons: ["material_unavailable"] });
    // Simulate corrupted persisted ancestry. Validation must fail rather than recurse forever.
    withTransaction(f.kernel.database, () =>
      f.kernel.database.withKernelWrite("workflow", () =>
        f.kernel.database.run(
          "UPDATE research_material_candidates SET status='pending',data=? WHERE candidate_id=?",
          JSON.stringify({
            ...a,
            material: { ...a.material, derivedFromCandidateIds: [derived.id] },
          }),
          a.id,
        ),
      ),
    );
    expect(() =>
      f.kernel.readMaterialSource({ candidateId: derived.id }, f.cap),
    ).toThrow();
    withTransaction(f.kernel.database, () =>
      f.kernel.database.withKernelWrite("workflow", () => {
        for (let index = 0; index < 34; index++) {
          const id = `mat_${index.toString(16).padStart(32, "0")}`;
          const source =
            index === 33
              ? []
              : [`mat_${(index + 1).toString(16).padStart(32, "0")}`];
          f.kernel.database.run(
            "INSERT INTO research_material_candidates(candidate_id,project_id,request_id,input_hash,status,data) VALUES(?,?,?,?,'pending',?)",
            id,
            a.projectId,
            `deep-${index}`,
            "a".repeat(64),
            JSON.stringify({
              ...a,
              id,
              material: {
                ...a.material,
                candidateId: id,
                derivedFromCandidateIds: source,
              },
            }),
          );
        }
      }),
    );
    expect(() =>
      f.kernel.readMaterialSource(
        { candidateId: `mat_${"0".repeat(32)}` },
        f.cap,
      ),
    ).toThrow();
  } finally {
    f.kernel.close();
    await rm(f.root, { recursive: true, force: true });
  }
});
