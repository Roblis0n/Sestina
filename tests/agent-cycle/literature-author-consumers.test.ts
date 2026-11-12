import { expect, it } from "vitest";
import { isAgentScopeSubset, parseAgentScope, type AgentScope } from "@sestina/core";
import { parseManagedMaterial } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | null | undefined): T { if (value == null) throw Error("fixture_missing"); return value; }

it("keeps selected repeated quotations at their exact offsets and never exposes intervening text", async () => {
  const f = await agentFixture(true, "before SAME private material SAME after", "synthetic-source.txt");
  try {
    const first = f.source.text.indexOf("SAME");
    const second = f.source.text.indexOf("SAME", first + 1);
    const fragmentId = required(f.source.sourceRef).fragmentId;
    const scoped = {
      ...f.scope,
      materials: [{
        ...required(f.scope.materials[0]),
        selectedRanges: [
          { fragmentId, start: first, end: first + 4 },
          { fragmentId, start: second, end: second + 4 },
        ],
      }],
    };
    const parsed = parseAgentScope(scoped);
    const sourceInScope = (f.runs as unknown as {
      sourceInScope(scope: AgentScope, artifactId: string, revisionId: string, fragmentId: string, offset: number, limit: number): { text: string; offset: number; nextOffset: number | null };
    }).sourceInScope.bind(f.runs);
    const material = required(parsed.materials[0]);
    const page1 = sourceInScope(parsed, material.artifactId, material.revisionId, fragmentId, 0, 6000);
    const page2 = sourceInScope(parsed, material.artifactId, material.revisionId, fragmentId, required(page1.nextOffset), 6000);
    expect(page1).toMatchObject({ text: "SAME", offset: first, nextOffset: second });
    expect(page2).toMatchObject({ text: "SAME", offset: second, nextOffset: null });
    expect(JSON.stringify([page1, page2])).not.toContain("private material");
    const broadChild = { ...parsed, materials: [{ ...material, selectedRanges: undefined }] };
    expect(isAgentScopeSubset(broadChild, parsed)).toBe(false);
    const narrowChild = { ...parsed, materials: [{ ...material, selectedRanges: [{ fragmentId, start: second, end: second + 2 }] }] };
    expect(isAgentScopeSubset(narrowChild, parsed)).toBe(true);
    const escapedChild = { ...parsed, materials: [{ ...material, selectedRanges: [{ fragmentId, start: first, end: second + 4 }] }] };
    expect(isAgentScopeSubset(escapedChild, parsed)).toBe(false);
    expect(() => { f.runs.verifyScope({ ...parsed, materials: [{ ...material, selectedRanges: [{ fragmentId, start: 0, end: f.source.text.length + 1 }] }] }); }).toThrow("source_changed");
    expect(() => parseAgentScope({ ...scoped, materials: [{ ...scoped.materials[0], selectedRanges: [{ fragmentId, start: first, end: first }] }] })).toThrow();
    expect(() => parseAgentScope({ ...scoped, materials: [{ ...scoped.materials[0], selectedRanges: [{ fragmentId: "unknown", start: 0, end: 1 }] }] })).toThrow();
  } finally { await f.close(); }
});

it("records author provenance separately from historic run-backed literature", () => {
  const draftCandidateId = `mat_${"1".repeat(32)}`;
  const authorMatrix = { kind: "evidence_matrix", sourceType: "local_author", draftCandidateId,
    matrixId: "author-matrix-1", preparationId: "preparation-1", preparationRevision: 1, preparationDigest: "a".repeat(64) };
  const blob = { digest: "b".repeat(64), bytes: 1 };
  const material = { schemaVersion: "1.0.0", candidateId: `mat_${"2".repeat(32)}`, name: "synthetic.json", mode: "text",
    derivedFromCandidateIds: [draftCandidateId], authorMatrix, original: blob, parsed: blob, index: blob,
    parser: "synthetic/1", encoding: "utf-8", offsetConvention: "utf-16-code-units-end-exclusive", availability: "parsed", gaps: [], privacyVersion: 1 };
  expect(parseManagedMaterial(material).authorMatrix).toEqual(authorMatrix);
  expect(() => parseManagedMaterial({ ...material, literature: { kind: "evidence_matrix", draftCandidateId, runId: "made-up", candidateId: "made-up" } })).toThrow();
  expect(() => parseManagedMaterial({ ...material, authorMatrix: { ...authorMatrix, preparationDigest: "incorrect" } })).toThrow();
});

it("excludes source-derived memory when its full-fragment provenance exceeds an exact excerpt grant", async () => {
  const f = await agentFixture(true, "private words followed by allowed excerpt", "source.txt");
  try {
    const context = { schemaVersion: "1.0.0" as const, memories: [], constraints: [], retention: "memory_proposals" as const, compression: "deterministic" as const, maxBytes: 32768 };
    const origin = f.runs.create({ requestId: "memory-origin", projectSessionId: "session", goal: f.run.goal, scope: { ...f.scope, context } });
    f.runs.approve(origin.id, origin.revision, "synthetic-user");
    const fence = f.runs.claim(origin.id, "synthetic-producer");
    const candidate = f.runs.candidate(fence, "memory-result", { name: "memory.md", text: "private words", rootHandle: f.scope.candidateRootHandle, opinion: null }, [f.source.sourceRef]);
    f.runs.finish(fence);
    const proposal = f.runs.memoryProposal(origin.id, candidate.id);
    f.k.governMemory("create-memory", proposal.projectStateRevision, { ...proposal.input, outboundPolicy: "explicit_manifest_only" }, f.cap);
    let item = required(f.k.memory(f.cap).items[0]).item;
    f.k.governMemory("confirm-memory", f.k.memory(f.cap).projectStateRevision, { action: "confirm", itemId: item.id, expectedVersion: item.version, publicReason: "Synthetic working context" }, f.cap);
    item = required(f.k.memory(f.cap).items[0]).item;
    if (item.state === "forgotten") throw Error("fixture_memory_forgotten");
    const start = f.source.text.indexOf("allowed excerpt"), fragmentId = required(f.source.sourceRef).fragmentId;
    const scope = { ...f.scope, materials: [{ ...required(f.scope.materials[0]), selectedRanges: [{ fragmentId, start, end: start + "allowed excerpt".length }] }],
      context: { ...context, memories: [{ id: item.id, version: item.version, contentHash: item.contentHash, outbound: true }] } };
    const run = f.runs.create({ requestId: "range-memory", projectSessionId: "session", goal: f.run.goal, scope });
    const projection = f.runs.context(run.id);
    expect(projection.included).toEqual([]);
    expect(projection.excluded).toContainEqual(expect.objectContaining({ id: item.id, reason: "source_range_not_proven" }));
    expect(JSON.stringify(projection)).not.toContain("private words");
    const fullScope = { ...scope, materials: [{ ...required(f.scope.materials[0]), selectedRanges: [{ fragmentId, start: 0, end: f.source.text.length }] }] };
    const full = f.runs.create({ requestId: "full-fragment-memory", projectSessionId: "session", goal: f.run.goal, scope: fullScope });
    expect(f.runs.context(full.id).included).toEqual([expect.objectContaining({ id: item.id })]);
  } finally { await f.close(); }
});

