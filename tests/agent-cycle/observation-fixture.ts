import { AnalysisJobService } from "@sestina/application";
import type { AgentRun, ResultsSourceRef } from "@sestina/research";
import type {
  observationCorrection,
  AdoptedCorrection,
} from "../../packages/core/src/kernel-observation-correction.js";
import type { observationPlan } from "../../packages/core/src/kernel-observation-reanalysis.js";
import { adopt, fixtureFor, method, required } from "./analysis-units-fixture.js";

type Fixture = Awaited<ReturnType<typeof fixtureFor>>;
type Pair = [ResultsSourceRef, ResultsSourceRef];
interface Base {
  fixture: Fixture;
  beforeRefs: Pair;
  input: { candidateId: string; beforeRefs: Pair; confirmationDigest: string };
  call: (action: string, data: object) => ReturnType<typeof observationCorrection>;
  plan: () => Promise<ReturnType<typeof observationPlan>["view"]>;
  prepare: (side: number) => Promise<void>;
  create: (side: number, other?: object) => Promise<AgentRun>;
  execute: (side: number) => Promise<void>;
}
export async function observationBase(): Promise<Base> {
  const fixture = await fixtureFor("site,reading\nA,10\nA,14\nB,30\nC,50\nD,70\n");
  const { k, cap, observation } = fixture;
  const call: Base["call"] = (action, data) =>
    k.observationCorrection({ action, ...data }, cap) as ReturnType<typeof observationCorrection>;
  const commit = (review: Awaited<ReturnType<typeof call>>) => {
    if (!("effectDraft" in review)) throw Error("expected_review");
    const draft = required(review.effectDraft);
    k.commitEffect(review.id, review.version, draft.previewHash, required(draft.authorityCommandId), cap);
  };
  try {
    const refs: ResultsSourceRef[] = [];
    let reference: typeof observation | undefined;
    for (const [index, text] of ["A,乙\nC,甲\nD,丙\n", "A,乙\nC,甲\nD,丙\nB,甲\n"].entries()) {
      const candidate = await k.intakeMaterial(
        {
          requestId: "mapping-" + String(index),
          name: "mapping.csv",
          mode: "text",
          text: "site,classification\n" + text,
        },
        cap,
      );
      reference = await adopt(fixture, candidate.id, reference);
      const rule = {
        observationKey: "site",
        referenceKey: "site",
        columns: [{ referenceColumn: "classification", outputColumn: "category" }],
      };
      const recipe = { observation, reference, rule };
      const { confirmationDigest } = k.previewAnalysisTableJoin(recipe, cap);
      const joined = await k.saveAnalysisTableJoin({ ...recipe, confirmationDigest }, cap);
      refs.push(await fixture.execute("original-" + String(index), method, await adopt(fixture, joined.candidateId)));
    }
    const beforeRefs: [ResultsSourceRef, ResultsSourceRef] = [required(refs[0]), required(refs[1])];
    const patch = {
      observation,
      record: 3,
      column: "reading",
      original: "30",
      replacement: "NA",
      reason: "Instrument failure",
    };
    const preview = await call("preview", patch);
    if (!("outputDigest" in preview)) throw Error("expected_preview");
    const saved = await call("save", { ...patch, confirmationDigest: preview.confirmationDigest });
    if (!("outputDigest" in saved)) throw Error("expected_correction");
    const candidateId = required(saved.candidateId);
    commit(await call("review", { candidateId }));
    const plan = async () => {
      const view = await call("plan", { candidateId, beforeRefs });
      if (!("sides" in view)) throw Error("expected_plan");
      return view;
    };
    const input = { candidateId, beforeRefs, confirmationDigest: (await plan()).confirmationDigest };
    const prepare = async (side: number) => {
      commit(await call("prepare_join", { ...input, side }));
    };
    const create = async (side: number, other: object = {}) => {
      const run = await call("create_run", { ...input, side, ...other });
      if (!("scope" in run)) throw Error("expected_run");
      return run;
    };
    const execute = async (side: number) => {
      const run = await create(side);
      fixture.runs.approve(run.id, run.revision, "synthetic-user");
      const service = new AnalysisJobService(fixture.runs);
      try {
        service.start(run.id);
        const { run: result } = await service.wait(run.id);
        if (result.status !== "completed") throw Error(result.lastError ?? result.status);
      } finally {
        service.close();
      }
    };
    return { fixture, beforeRefs, input, call, plan, prepare, create, execute };
  } catch (error) {
    await fixture.close();
    throw error;
  }
}

export async function observationFixture(): Promise<{
  fixture: Fixture;
  beforeRefs: Pair;
  afterRefs: Pair;
  correction: AdoptedCorrection;
}> {
  const { fixture, beforeRefs, prepare, plan, execute } = await observationBase();
  try {
    for (const side of [0, 1]) {
      await prepare(side);
      await execute(side);
    }
    const { afterRefs, correction } = await plan();
    return { fixture, beforeRefs, afterRefs: required(afterRefs), correction };
  } catch (error) {
    await fixture.close();
    throw error;
  }
}
