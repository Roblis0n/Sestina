/** Presentation of the local draft, including edits that have not been sent to the Kernel.
 * Formal references and author decisions are independently verified on save. */
export type ManuscriptObjectKind = "figure" | "table";
interface Target { readonly blockId: string; readonly kind: ManuscriptObjectKind }
export interface ManuscriptNumberedObject extends Target { readonly number: number; readonly label: string }

export function manuscriptObjectReferencePattern() {
  return /\[\[sestina:(table|figure):([a-zA-Z0-9_.:-]{1,160})\]\]/g;
}
export function manuscriptObjectReferenceToken(target: Target) {
  return "[[sestina:" + target.kind + ":" + target.blockId + "]]";
}
export function manuscriptObjectReferenceAnchor(target: Target) {
  return "sestina-" + target.kind + "-" + target.blockId;
}

export function manuscriptObjectNumbering(draft: {
  language: string;
  sections: readonly { blocks: readonly { id: string; kind: string }[] }[];
}): ReadonlyMap<string, ManuscriptNumberedObject> {
  const targets = new Map<string, ManuscriptNumberedObject>();
  const count = { table: 0, figure: 0 };
  const labels = /^zh/i.test(draft.language) ? { table: "表", figure: "图" } : { table: "Table", figure: "Figure" };
  for (const section of draft.sections) {
    for (const { id, kind } of section.blocks) {
      if (kind === "table" || kind === "figure") {
        const number = ++count[kind];
        targets.set(id, { kind, number, blockId: id, label: labels[kind] + " " + String(number) });
      }
    }
  }
  return targets;
}

export function manuscriptObjectReferenceLabel(targets: ReadonlyMap<string, ManuscriptNumberedObject>, target: Target, language: string) {
  const current = targets.get(target.blockId);
  if (current?.kind === target.kind) return current.label;
  const table = target.kind === "table";
  if (/^zh/i.test(language)) return table ? "〔表已移除，请重新选择〕" : "〔图已移除，请重新选择〕";
  return table ? "[Table missing. Choose again.]" : "[Figure missing. Choose again.]";
}

/** A review shown on the draft must identify one complete, unambiguous paragraph. */
export function manuscriptStatementReviewTextMatches(text: string, reviewed: string) {
  const start = text.indexOf(reviewed);
  if (!reviewed || start < 0 || text.lastIndexOf(reviewed) !== start) return false;
  const before = text.slice(0, start), after = text.slice(start + reviewed.length);
  return (!before || /\r?\n[ \t]*\r?\n$/u.test(before)) && (!after || /^\r?\n[ \t]*\r?\n/u.test(after));
}
