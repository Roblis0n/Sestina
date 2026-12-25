export interface ManuscriptTextSelection { start: number; end: number; text: string }

function splitsSurrogate(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1), after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

export function exactTextSelection(text: string, start: number, end: number): ManuscriptTextSelection | undefined {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end || end > text.length ||
      splitsSurrogate(text, start) || splitsSurrogate(text, end)) return undefined;
  return { start, end, text: text.slice(start, end) };
}

export function replaceManuscriptSelection(text: string, selection: ManuscriptTextSelection, replacement: string): string | undefined {
  if (exactTextSelection(text, selection.start, selection.end)?.text !== selection.text) return undefined;
  return text.slice(0, selection.start) + replacement + text.slice(selection.end);
}

export function containingManuscriptSentence<T extends ManuscriptTextSelection>(sentences: readonly T[], range: ManuscriptTextSelection): T | undefined {
  return sentences.find(sentence => sentence.start <= range.start && sentence.end >= range.end);
}
