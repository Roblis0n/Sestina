/** Offsets are UTF-16 code units into each immutable source, end exclusive. */
export interface ManuscriptTextChange {
  start: number;
  end: number;
  afterStart: number;
  afterEnd: number;
  before: string;
  after: string;
}

interface Tokens { values: string[]; offsets: number[] }

// Keep each cross-reference indivisible, even when only the target id changes.
// Avoid a quadratic alignment matrix for long paragraphs with a few edits.
function tokens(text: string): Tokens {
  const values: string[] = [], offsets: number[] = [];
  for (const part of text.matchAll(/\[\[sestina:(?:table|figure):[a-zA-Z0-9_.:-]{1,160}\]\]|\r\n|.(?:\p{M}|\p{Emoji_Modifier}|\u200d.)*/gsu)) {
    values.push(part[0]);
    offsets.push(part.index);
  }
  offsets.push(text.length);
  return { values, offsets };
}

interface Span { start: number; end: number; afterStart: number; afterEnd: number }

function at<T>(items: ArrayLike<T>, index: number): T {
  const value = items[index];
  if (value === undefined) throw new RangeError("invalid_manuscript_alignment");
  return value;
}

/** Myers frontier with bounded trace. A very large rewrite stays a single
 * exact replacement. It can never silently omit any part of the rewrite. */
function align(left: string[], right: string[]): Span[] {
  let prefix = 0, end = left.length, afterEnd = right.length;
  while (prefix < end && prefix < afterEnd && left[prefix] === right[prefix]) ++prefix;
  while (end > prefix && afterEnd > prefix && left[end - 1] === right[afterEnd - 1]) { --end; --afterEnd; }
  const whole = [{ start: prefix, end, afterStart: prefix, afterEnd }];
  const width = end - prefix, height = afterEnd - prefix;
  const maxDistance = Math.min(1024, width + height);
  if (!width || !height || Math.abs(width - height) > maxDistance) return whole;
  const origin = maxDistance + 1;
  const frontier = new Int32Array(2 * origin + 1);
  const trace: Int32Array[] = [];
  let budget = 4_194_304;
  const goDown = (row: Int32Array, d: number, k: number) => k === -d || (k !== d && at(row, origin + k - 1) < at(row, origin + k + 1));
  for (let d = 0; d <= maxDistance; ++d) {
    trace.push(frontier.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = goDown(frontier, d, k) ? at(frontier, origin + k + 1) : at(frontier, origin + k - 1) + 1;
      let y = x - k;
      while (x < width && y < height && left[prefix + x] === right[prefix + y]) {
        if (--budget < 0) return whole;
        ++x; ++y;
      }
      frontier[origin + k] = x;
      if (x < width || y < height) continue;
      const reverse: Span[] = [];
      for (let step = d; step > 0; --step) {
        const row = at(trace, step), diagonal = x - y, down = goDown(row, step, diagonal);
        const previous = diagonal + (down ? 1 : -1);
        x = at(row, origin + previous);
        y = x - previous;
        const start = prefix + x, afterStart = prefix + y;
        const adjacent = reverse.at(-1);
        if (adjacent?.start === start + Number(!down) && adjacent.afterStart === afterStart + Number(down)) {
          adjacent.start = start;
          adjacent.afterStart = afterStart;
        } else reverse.push({ start, end: start + Number(!down), afterStart, afterEnd: afterStart + Number(down) });
      }
      return reverse.reverse();
    }
  }
  return whole;
}

export function groupedManuscriptChanges(before: string, after: string,
  links: readonly { start: number; end: number }[] = []): ManuscriptTextChange[] {
  const changes: ManuscriptTextChange[] = [];
  for (const next of manuscriptTextChanges(before, after)) {
    const last = changes.at(-1);
    const gap = last ? before.slice(last.end, next.start) : "";
    // Keep natural phrases together when a rewrite shares just one incidental
    // character or a space. Never merge across punctuation or a real link.
    if (last && gap.length <= 1 && !/[\p{P}\r\n]/u.test(gap) && !links.some(link => last.afterEnd < link.end && link.start < next.afterStart)) {
      last.end = next.end; last.afterEnd = next.afterEnd;
      last.before = before.slice(last.start, last.end); last.after = after.slice(last.afterStart, last.afterEnd);
    } else changes.push(next);
  }
  return changes;
}

export function manuscriptTextChanges(before: string, after: string): ManuscriptTextChange[] {
  if (before === after) return [];
  const left = tokens(before), right = tokens(after);
  return align(left.values, right.values).map(span => {
    const start = at(left.offsets, span.start), end = at(left.offsets, span.end);
    const afterStart = at(right.offsets, span.afterStart), afterEnd = at(right.offsets, span.afterEnd);
    return { start, end, afterStart, afterEnd, before: before.slice(start, end), after: after.slice(afterStart, afterEnd) };
  });
}
