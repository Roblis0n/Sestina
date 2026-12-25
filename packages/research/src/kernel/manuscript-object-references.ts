export type ManuscriptObjectKind = "table" | "figure";

export interface ManuscriptObjectReference {
  readonly kind: ManuscriptObjectKind;
  readonly blockId: string;
}

export interface ManuscriptNumberedObject extends ManuscriptObjectReference {
  readonly number: number;
  readonly label: string;
}

export function manuscriptStatementReviewTextMatches(text: string, reviewedText: string): boolean {
  const start = text.indexOf(reviewedText);
  if (!reviewedText || start < 0 || start !== text.lastIndexOf(reviewedText)) return false;
  const end = start + reviewedText.length;
  return (start === 0 || /\r?\n[ \t]*\r?\n$/u.test(text.slice(0, start))) &&
    (end === text.length || /^\r?\n[ \t]*\r?\n/u.test(text.slice(end)));
}

export function manuscriptObjectReferencePattern() {
  return /\[\[sestina:(table|figure):([a-zA-Z0-9_.:-]{1,160})\]\]/g;
}

export function manuscriptObjectReferenceToken({ kind, blockId }: ManuscriptObjectReference) {
  return `[[sestina:${kind}:${blockId}]]`;
}

export function manuscriptObjectReferenceAnchor({ kind, blockId }: ManuscriptObjectReference) {
  return `sestina-${kind}-${blockId}`;
}

function isChinese(language: string) {
  return language.toLocaleLowerCase("en-US").startsWith("zh");
}

export function manuscriptObjectNumbering(document: {
  readonly language: string;
  readonly sections: readonly { readonly blocks: readonly { readonly id: string; readonly kind: string }[] }[];
}): ReadonlyMap<string, ManuscriptNumberedObject> {
  const counts = { table: 0, figure: 0 };
  const labels = isChinese(document.language) ? { table: "表", figure: "图" } : { table: "Table", figure: "Figure" };
  const numbering = new Map<string, ManuscriptNumberedObject>();
  for (const section of document.sections) {
    for (const { id, kind } of section.blocks) {
      if (kind !== "table" && kind !== "figure") continue;
      const number = ++counts[kind];
      numbering.set(id, { kind, blockId: id, number, label: `${labels[kind]} ${number}` });
    }
  }
  return numbering;
}

export function manuscriptObjectReferenceLabel(
  numbering: ReadonlyMap<string, ManuscriptNumberedObject>,
  { kind, blockId }: ManuscriptObjectReference,
  language: string,
) {
  const target = numbering.get(blockId);
  if (target?.kind === kind) return target.label;
  return isChinese(language)
    ? kind === "table" ? "〔表已移除，请重新选择〕" : "〔图已移除，请重新选择〕"
    : kind === "table" ? "[Table missing. Choose again.]" : "[Figure missing. Choose again.]";
}

export function renderManuscriptObjectReferences(
  text: string,
  numbering: ReadonlyMap<string, ManuscriptNumberedObject>,
  language: string,
) {
  return text.replace(manuscriptObjectReferencePattern(), (_match, kind: ManuscriptObjectKind, blockId: string) => {
    const target = { kind, blockId };
    const label = manuscriptObjectReferenceLabel(numbering, target, language);
    return numbering.get(blockId)?.kind === kind ? `[${label}](#${manuscriptObjectReferenceAnchor(target)})` : label;
  });
}
