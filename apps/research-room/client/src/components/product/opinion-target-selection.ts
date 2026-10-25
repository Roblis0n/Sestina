export interface OpinionTargetSelection {
  start: number;
  end: number;
  quote: string;
}

export function opinionTargetSelectionFromOffsets(value: string, startText: string, endText: string): OpinionTargetSelection | undefined {
  if (!/^\d+$/u.test(startText) || !/^\d+$/u.test(endText)) return undefined;
  const start = Number(startText), end = Number(endText);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > value.length) return undefined;
  const isBoundary = (offset: number) => {
    if (offset === 0 || offset === value.length) return true;
    const before = value.charCodeAt(offset - 1), after = value.charCodeAt(offset);
    return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff);
  };
  if (!isBoundary(start) || !isBoundary(end)) return undefined;
  return { start, end, quote: value.slice(start, end) };
}
