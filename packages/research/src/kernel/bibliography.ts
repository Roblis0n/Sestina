import { createHash } from "node:crypto";
import {
  KernelFault,
  kernelCanonicalJson,
  kernelHash,
  kernelRecord,
  type KernelJson,
} from "./records.js";

// Interchange references: https://www.zotero.org/support/dev/data_formats and
// https://github.com/citation-style-language/schema/blob/master/schemas/input/csl-data.json .

export const BIBLIOGRAPHY_LIMITS = Object.freeze({
  bytes: 2_097_152,
  entries: 5000,
  fields: 256,
  fieldCharacters: 65_536,
  depth: 32,
});
export type BibliographyFormat = "bibtex" | "ris" | "csl-json";
export interface BibliographyEntry {
  schemaVersion: "1.0.0";
  id: string;
  contentDigest: string;
  format: BibliographyFormat;
  original: string;
  originalContext: string;
  citekey: string;
  entryType: string;
  fields: Record<string, KernelJson>;
  title: string | null;
  doi: string | null;
  version: string | null;
}
export interface BibliographyConflict {
  kind: "citekey_conflict" | "same_doi_distinct_record";
  key: string;
  entryIds: string[];
}
export interface BibliographyImportResult {
  schemaVersion: "1.0.0";
  entries: BibliographyEntry[];
  addedIds: string[];
  conflicts: BibliographyConflict[];
  inputDigest: string;
  totalImported: number;
}

function invalid(): never {
  throw new KernelFault("invalid_record");
}
function checkedText(
  text: unknown,
  maximum = BIBLIOGRAPHY_LIMITS.bytes,
): asserts text is string {
  if (
    typeof text !== "string" ||
    Buffer.byteLength(text, "utf8") > maximum ||
    Array.from(text).some(
      (character) =>
        character.charCodeAt(0) < 32 &&
        ![9, 10, 13].includes(character.charCodeAt(0)),
    )
  )
    invalid();
}
function formatCheck(format: unknown): asserts format is BibliographyFormat {
  if (!["bibtex", "ris", "csl-json"].includes(String(format))) invalid();
}
function fieldText(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  return value.trim() || null;
}
function jsonObject(value: KernelJson): Record<string, KernelJson> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, KernelJson>;
}
function keyCheck(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 256 ||
    /[\s,{}()"#%=\\]/u.test(value)
  )
    invalid();
}
/** DOI normalization never resolves a URL or fetches full text. */
export function normalizeBibliographyDoi(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 512) invalid();
  const result = value
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, "")
    .replace(/^doi:\s*/iu, "");
  if (
    !/^10\.\d{4,9}\/[^\s<>"?#]+$/u.test(result) ||
    Array.from(result).some(
      (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
    )
  )
    invalid();
  return result.toLowerCase();
}
function makeEntry(
  format: BibliographyFormat,
  original: string,
  citekey: string | null,
  entryType: string,
  fields: Record<string, KernelJson>,
  originalContext = "",
): BibliographyEntry {
  const contentDigest = kernelHash({ format, original, fields });
  const resolvedKey = citekey ?? `ref_${contentDigest.slice(0, 16)}`;
  keyCheck(resolvedKey);
  const title = fieldText(fields.title ?? fields.TI ?? fields.T1);
  const doiValue = fields.DOI ?? fields.doi ?? fields.DO;
  const doi =
    doiValue === undefined ? null : normalizeBibliographyDoi(doiValue);
  return {
    schemaVersion: "1.0.0",
    id: `bib_${contentDigest}`,
    contentDigest,
    format,
    original,
    originalContext,
    citekey: resolvedKey,
    entryType,
    fields,
    title,
    doi,
    version: fieldText(fields.version ?? fields.ET),
  };
}

class BibReader {
  position = 0;
  readonly macros = new Map<string, string>(
    [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ].map((month) => [month.slice(0, 3).toLowerCase(), month]),
  );
  context = "";
  constructor(readonly text: string) {}
  skip() {
    while (this.position < this.text.length) {
      if (/\s/u.test(this.text[this.position] ?? "")) this.position++;
      else if (this.text[this.position] === "%") {
        while (
          this.position < this.text.length &&
          this.text[this.position] !== "\n"
        )
          this.position++;
      } else break;
    }
  }
  expect(value: string) {
    this.skip();
    if (this.text[this.position++] !== value) invalid();
  }
  identifier() {
    this.skip();
    const start = this.position;
    while (/[A-Za-z0-9_:-]/u.test(this.text[this.position] ?? ""))
      this.position++;
    const result = this.text.slice(start, this.position).toLowerCase();
    if (
      !/^[a-z][a-z0-9_:-]{0,63}$/u.test(result) ||
      ["__proto__", "prototype", "constructor"].includes(result)
    )
      invalid();
    return result;
  }
  delimited(open: string, close: string) {
    this.expect(open);
    const start = this.position;
    let depth = 1;
    while (this.position < this.text.length) {
      const character = this.text[this.position++];
      if (character === "\\") {
        this.position++;
        continue;
      }
      if (character === "{" && (open === "{" || open === '"')) depth++;
      if (character === "}" && (open === "{" || open === '"')) {
        depth--;
        if (depth === 0 && close !== "}") invalid();
      }
      if (character === close && depth === (close === "}" ? 0 : 1)) {
        const result = this.text.slice(start, this.position - 1);
        if (result.length > BIBLIOGRAPHY_LIMITS.fieldCharacters) invalid();
        return result;
      }
      if (depth > BIBLIOGRAPHY_LIMITS.depth) invalid();
    }
    return invalid();
  }
  value(close: string) {
    let value = "";
    let parts = 0;
    do {
      if (parts++) this.expect("#");
      if (parts > BIBLIOGRAPHY_LIMITS.fields) invalid();
      this.skip();
      const c = this.text[this.position];
      if (c === "{") value += this.delimited("{", "}");
      else if (c === '"') value += this.delimited('"', '"');
      else {
        const start = this.position;
        while (
          this.position < this.text.length &&
          !/\s/u.test(this.text[this.position] ?? "") &&
          ![",", "#", close].includes(this.text[this.position] ?? "")
        )
          this.position++;
        const token = this.text.slice(start, this.position);
        const resolved = /^\d+$/u.test(token)
          ? token
          : this.macros.get(token.toLowerCase());
        if (resolved === undefined) invalid();
        value += resolved;
      }
      if (value.length > BIBLIOGRAPHY_LIMITS.fieldCharacters) invalid();
      this.skip();
    } while (this.text[this.position] === "#");
    return value;
  }
  parse() {
    const entries: BibliographyEntry[] = [];
    let storedBytes = 0;
    while (this.position < this.text.length) {
      this.skip();
      if (this.position === this.text.length) break;
      const start = this.position;
      this.expect("@");
      const type = this.identifier();
      this.skip();
      const open = this.text[this.position];
      if (open !== "{" && open !== "(") invalid();
      const close = open === "{" ? "}" : ")";
      this.position++;
      if (type === "comment") {
        let depth = 1;
        while (depth && this.position < this.text.length) {
          const c = this.text[this.position++];
          if (c === "\\") {
            this.position++;
            continue;
          }
          if (c === open) depth++;
          if (c === close) depth--;
          if (depth > BIBLIOGRAPHY_LIMITS.depth) invalid();
        }
        if (depth) invalid();
        continue;
      }
      if (type === "string" || type === "preamble") {
        let macro: string | null = null;
        if (type === "string") {
          macro = this.identifier();
          this.expect("=");
        }
        const value = this.value(close);
        this.skip();
        if (this.text[this.position] === ",") this.position++;
        this.expect(close);
        if (macro) this.macros.set(macro, value);
        // Macros remain data; preambles are never executed. Retain both for a faithful same-format export.
        this.context += `${this.text.slice(start, this.position)}\n`;
        continue;
      }
      this.skip();
      const keyStart = this.position;
      while (
        this.position < this.text.length &&
        this.text[this.position] !== "," &&
        this.text[this.position] !== close
      )
        this.position++;
      const citekey = this.text.slice(keyStart, this.position).trim();
      keyCheck(citekey);
      const fields: Record<string, KernelJson> = {};
      while (this.text[this.position] !== close) {
        this.expect(",");
        this.skip();
        if (this.text[this.position] === close) break;
        const name = this.identifier();
        if (
          Object.hasOwn(fields, name) ||
          Object.keys(fields).length >= BIBLIOGRAPHY_LIMITS.fields
        )
          invalid();
        this.expect("=");
        fields[name] = this.value(close);
      }
      this.expect(close);
      const entry = makeEntry(
        "bibtex",
        this.text.slice(start, this.position),
        citekey,
        type,
        fields,
        this.context,
      );
      storedBytes += Buffer.byteLength(JSON.stringify(entry));
      if (storedBytes > BIBLIOGRAPHY_LIMITS.bytes) invalid();
      entries.push(entry);
      if (entries.length > BIBLIOGRAPHY_LIMITS.entries) invalid();
    }
    return entries;
  }
}

function parseRis(text: string) {
  const entries: BibliographyEntry[] = [];
  let storedBytes = 0;
  let fields: Record<string, KernelJson> | null = null;
  let start = 0;
  let offset = 0;
  let lastTag: string | null = null;
  for (const raw of text.match(/[^\r\n]*(?:\r\n|\n|\r|$)/gu) ?? []) {
    const line = raw.replace(/[\r\n]+$/u, "");
    const match = /^([A-Z0-9]{2}) {2}- ?(.*)$/u.exec(line);
    if (!line.trim()) {
      offset += raw.length;
      continue;
    }
    if (!match) {
      if (!fields || !lastTag || !/^\s+/u.test(line)) invalid();
      const old = fields[lastTag];
      const values: (KernelJson | undefined)[] = Array.isArray(old)
        ? [...(old as KernelJson[])]
        : [old];
      const tail = values[values.length - 1];
      if (typeof tail !== "string") invalid();
      const extended = `${tail}\n${line.trim()}`;
      if (extended.length > BIBLIOGRAPHY_LIMITS.fieldCharacters) invalid();
      values[values.length - 1] = extended;
      fields[lastTag] = Array.isArray(old)
        ? (values as KernelJson[])
        : extended;
      offset += raw.length;
      continue;
    }
    const tag = match[1] ?? invalid();
    const value = match[2] ?? "";
    if (value.length > BIBLIOGRAPHY_LIMITS.fieldCharacters) invalid();
    if (tag === "TY") {
      if (fields || !/^[A-Z0-9]{2,8}$/u.test(value)) invalid();
      fields = { TY: value };
      start = offset;
    } else if (tag === "ER") {
      if (!fields || value.trim()) invalid();
      const entry = makeEntry(
        "ris",
        text.slice(start, offset + line.length),
        fieldText(fields.ID),
        fieldText(fields.TY) ?? invalid(),
        fields,
      );
      storedBytes += Buffer.byteLength(JSON.stringify(entry));
      if (storedBytes > BIBLIOGRAPHY_LIMITS.bytes) invalid();
      entries.push(entry);
      if (entries.length > BIBLIOGRAPHY_LIMITS.entries) invalid();
      fields = null;
    } else {
      if (!fields || Object.keys(fields).length >= BIBLIOGRAPHY_LIMITS.fields)
        invalid();
      const previous = fields[tag];
      if (previous !== undefined && ["ID", "DO", "TI", "T1"].includes(tag))
        invalid();
      if (previous === undefined)
        fields[tag] = ["AU", "A1", "A2", "KW"].includes(tag) ? [value] : value;
      else if (Array.isArray(previous)) {
        if (previous.length >= BIBLIOGRAPHY_LIMITS.fields) invalid();
        previous.push(value);
      } else fields[tag] = [previous, value];
    }
    lastTag = fields ? tag : null;
    offset += raw.length;
  }
  if (fields) invalid();
  return entries;
}

// Small bounded JSON decoder rejects duplicate keys before JSON.parse can discard them.
class JsonReader {
  position = 0;
  constructor(readonly text: string) {}
  skip() {
    while (/\s/u.test(this.text[this.position] ?? "")) this.position++;
  }
  value(depth = 0): KernelJson {
    if (depth > BIBLIOGRAPHY_LIMITS.depth) invalid();
    this.skip();
    const c = this.text[this.position];
    if (c === '"') {
      const start = this.position++;
      while (this.position < this.text.length) {
        const next = this.text[this.position++];
        if (next === "\\") this.position++;
        else if (next === '"') {
          const value: unknown = JSON.parse(
            this.text.slice(start, this.position),
          );
          if (
            typeof value !== "string" ||
            value.length > BIBLIOGRAPHY_LIMITS.fieldCharacters
          )
            invalid();
          return value;
        }
      }
      return invalid();
    }
    if (c === "[" || c === "{") {
      this.position++;
      const result: Record<string, KernelJson> = {};
      const array: KernelJson[] = [];
      const close = c === "[" ? "]" : "}";
      this.skip();
      let count = 0;
      while (this.text[this.position] !== close) {
        if (count++) {
          if (this.text[this.position++] !== ",") invalid();
          this.skip();
        }
        if (
          count >
          (depth === 0
            ? BIBLIOGRAPHY_LIMITS.entries
            : BIBLIOGRAPHY_LIMITS.fields)
        )
          invalid();
        if (c === "{") {
          const key = this.value(depth + 1);
          if (
            typeof key !== "string" ||
            Object.hasOwn(result, key) ||
            ["__proto__", "prototype", "constructor"].includes(key)
          )
            invalid();
          this.skip();
          if (this.text[this.position++] !== ":") invalid();
          result[key] = this.value(depth + 1);
        } else array.push(this.value(depth + 1));
        this.skip();
      }
      this.position++;
      return c === "[" ? array : result;
    }
    const start = this.position;
    while (
      this.position < this.text.length &&
      !/[\s,\]}]/u.test(this.text[this.position] ?? "")
    )
      this.position++;
    const result: unknown = JSON.parse(this.text.slice(start, this.position));
    if (
      result !== null &&
      typeof result !== "boolean" &&
      !(typeof result === "number" && Number.isFinite(result))
    )
      invalid();
    return result;
  }
}
function parseCsl(text: string) {
  const reader = new JsonReader(text);
  reader.skip();
  if (text[reader.position++] !== "[") invalid();
  const entries: BibliographyEntry[] = [];
  let storedBytes = 0;
  reader.skip();
  while (text[reader.position] !== "]") {
    if (entries.length) {
      if (text[reader.position++] !== ",") invalid();
      reader.skip();
    }
    if (entries.length >= BIBLIOGRAPHY_LIMITS.entries) invalid();
    const start = reader.position;
    const fields = jsonObject(reader.value(1));
    if (
      typeof fields.type !== "string" ||
      !/^[a-z][a-z-]{0,63}$/u.test(fields.type) ||
      (typeof fields.id !== "string" && typeof fields.id !== "number")
    )
      invalid();
    for (const key of [
      "title",
      "container-title",
      "publisher",
      "URL",
      "DOI",
      "abstract",
      "citation-key",
    ])
      if (fields[key] !== undefined && typeof fields[key] !== "string")
        invalid();
    for (const key of ["author", "editor", "translator"]) {
      const names = fields[key];
      if (names === undefined) continue;
      if (!Array.isArray(names)) invalid();
      for (const name of names as KernelJson[]) {
        const value = jsonObject(name);
        if (
          !["literal", "family", "given"].some(
            (field) => typeof value[field] === "string",
          )
        )
          invalid();
        for (const field of [
          "literal",
          "family",
          "given",
          "suffix",
          "dropping-particle",
          "non-dropping-particle",
        ])
          if (value[field] !== undefined && typeof value[field] !== "string")
            invalid();
      }
    }
    for (const key of ["issued", "accessed", "original-date", "submitted"]) {
      if (fields[key] === undefined) continue;
      const date = jsonObject(fields[key]);
      if (date.literal !== undefined && typeof date.literal !== "string")
        invalid();
      const parts = date["date-parts"];
      if (
        parts !== undefined &&
        (!Array.isArray(parts) ||
          parts.length < 1 ||
          parts.length > 2 ||
          parts.some(
            (row: unknown) =>
              !Array.isArray(row) ||
              row.length < 1 ||
              row.length > 3 ||
              row.some(
                (value: unknown) =>
                  typeof value !== "number" || !Number.isSafeInteger(value),
              ),
          ))
      )
        invalid();
    }
    const key = fieldText(fields["citation-key"]) ?? String(fields.id);
    const entry = makeEntry(
      "csl-json",
      text.slice(start, reader.position),
      key,
      fields.type,
      fields,
    );
    storedBytes += Buffer.byteLength(JSON.stringify(entry));
    if (storedBytes > BIBLIOGRAPHY_LIMITS.bytes) invalid();
    entries.push(entry);
    reader.skip();
  }
  reader.position++;
  reader.skip();
  if (reader.position !== text.length) invalid();
  return entries;
}
function parseEntries(
  format: BibliographyFormat,
  text: string,
): BibliographyEntry[] {
  formatCheck(format);
  checkedText(text);
  const input = text.replace(/^\ufeff/u, "");
  try {
    return format === "bibtex"
      ? new BibReader(input).parse()
      : format === "ris"
        ? parseRis(input)
        : parseCsl(input);
  } catch {
    return invalid();
  }
}

export function parseBibliographyEntry(input: unknown): BibliographyEntry {
  const v = kernelRecord(input, [
    "schemaVersion",
    "id",
    "contentDigest",
    "format",
    "original",
    "originalContext",
    "citekey",
    "entryType",
    "fields",
    "title",
    "doi",
    "version",
  ]);
  if (v.schemaVersion !== "1.0.0") invalid();
  formatCheck(v.format);
  checkedText(v.original);
  checkedText(v.originalContext);
  const parsed = parseEntries(
    v.format,
    v.format === "csl-json"
      ? `[${v.original}]`
      : `${v.originalContext}${v.original}`,
  );
  if (
    parsed.length !== 1 ||
    kernelCanonicalJson(parsed[0]) !== kernelCanonicalJson(v)
  )
    invalid();
  return parsed[0] ?? invalid();
}

export function importBibliography(
  format: BibliographyFormat,
  text: string,
  existing: readonly BibliographyEntry[] = [],
): BibliographyImportResult {
  if (!Array.isArray(existing) || existing.length > BIBLIOGRAPHY_LIMITS.entries)
    invalid();
  let storedBytes = 0;
  const entries = existing.map((value) => {
    storedBytes += Buffer.byteLength(kernelCanonicalJson(value));
    if (storedBytes > BIBLIOGRAPHY_LIMITS.bytes) invalid();
    return parseBibliographyEntry(value);
  });
  const imported = parseEntries(format, text);
  const known = new Set(entries.map((entry) => entry.id));
  if (known.size !== entries.length) invalid();
  const addedIds: string[] = [];
  for (const entry of imported)
    if (!known.has(entry.id)) {
      storedBytes += Buffer.byteLength(JSON.stringify(entry));
      if (storedBytes > BIBLIOGRAPHY_LIMITS.bytes) invalid();
      known.add(entry.id);
      entries.push(entry);
      addedIds.push(entry.id);
    }
  if (entries.length > BIBLIOGRAPHY_LIMITS.entries) invalid();
  const conflicts: BibliographyConflict[] = [];
  for (const [kind, field] of [
    ["citekey_conflict", "citekey"],
    ["same_doi_distinct_record", "doi"],
  ] as const) {
    const groups = new Map<string, string[]>();
    for (const entry of entries) {
      const key = entry[field];
      if (key) {
        const group = groups.get(key) ?? [];
        group.push(entry.id);
        groups.set(key, group);
      }
    }
    for (const [key, entryIds] of groups)
      if (entryIds.length > 1) conflicts.push({ kind, key, entryIds });
  }
  return {
    schemaVersion: "1.0.0",
    entries,
    addedIds,
    conflicts,
    inputDigest: createHash("sha256").update(text, "utf8").digest("hex"),
    totalImported: imported.length,
  };
}

function authors(entry: BibliographyEntry): string[] {
  const source = entry.fields.author ?? entry.fields.AU ?? entry.fields.A1;
  if (typeof source === "string") {
    const names: string[] = []; let start = 0, depth = 0;
    for (let index = 0; index < source.length; index += 1) {
      if (source[index] === "{") depth += 1;
      else if (source[index] === "}" && depth > 0) depth -= 1;
      if (depth === 0 && source.slice(index, index + 5).toLocaleLowerCase("en-US") === " and ") { names.push(source.slice(start, index).trim()); start = index + 5; index += 4; }
    }
    names.push(source.slice(start).trim());
    return names.map((name) => {
      let value = name;
      while (value.startsWith("{") && value.endsWith("}")) {
        let level = 0, encloses = true;
        for (let index = 0; index < value.length; index += 1) { if (value[index] === "{") level += 1; else if (value[index] === "}") { level -= 1; if (level === 0 && index < value.length - 1) { encloses = false; break; } } }
        if (!encloses || level !== 0) break;
        value = value.slice(1, -1);
      }
      return value;
    });
  }
  if (!Array.isArray(source)) return [];
  return (source as KernelJson[]).map((name) => {
    if (typeof name === "string") return name;
    if (!name || typeof name !== "object" || Array.isArray(name)) invalid();
    const value = jsonObject(name);
    return (
      fieldText(value.literal) ??
      [fieldText(value.family), fieldText(value.given)]
        .filter(Boolean)
        .join(", ")
    );
  });
}
function authorProjection(entry: BibliographyEntry): { authors: string[]; unsupportedFields: string[] } {
  const source = entry.fields.author;
  if (entry.format !== "csl-json" || !Array.isArray(source)) return { authors: authors(entry), unsupportedFields: [] };
  const projected: string[] = [], unsupported = new Set<string>(), names = source as KernelJson[];
  names.forEach((name, index) => {
    if (!name || typeof name !== "object" || Array.isArray(name)) invalid();
    const fields = jsonObject(name), literal = fieldText(fields.literal), family = fieldText(fields.family), given = fieldText(fields.given), value = literal ?? [family, given].filter(Boolean).join(", ");
    if (value) projected.push(value);
    else unsupported.add(`author.name[${index}]`);
    for (const key of Object.keys(fields)) {
      if (["literal", "family", "given"].includes(key)) continue;
      const field = fields[key];
      if (field !== null && field !== "" && !(Array.isArray(field) && field.length === 0) && !(typeof field === "object" && !Array.isArray(field) && Object.keys(field).length === 0)) unsupported.add(`author.${key}`);
    }
    if (literal && family) unsupported.add("author.family");
    if (literal && given) unsupported.add("author.given");
  });
  return { authors: projected, unsupportedFields: [...unsupported].sort() };
}
function year(entry: BibliographyEntry) {
  const issued = entry.fields.issued;
  if (issued && typeof issued === "object" && !Array.isArray(issued)) {
    const parts = jsonObject(issued)["date-parts"];
    if (Array.isArray(parts) && Array.isArray(parts[0]))
      return fieldText(parts[0][0]);
  }
  return (
    fieldText(entry.fields.year ?? entry.fields.PY ?? entry.fields.Y1)?.slice(
      0,
      4,
    ) ?? null
  );
}

export interface BibliographyManuscriptProjection {
  schemaVersion: "1.0.0";
  citekey: string;
  entryType: string;
  format: BibliographyFormat;
  authors: string[];
  date: string | null;
  year: number | null;
  title: string | null;
  doi: string | null;
  containerTitle: string | null;
  publisher: string | null;
  volume: string | null;
  issue: string | null;
  page: string | null;
  url: string | null;
  /** Complete parser fields remain recoverable even when the citation line cannot display them. */
  rawFields: Record<string, KernelJson>;
  unsupportedFields: string[];
}

/** Kernel-only lossy citation projection; the exact entry remains addressable by id and digest. */
export function projectBibliographyEntry(input: unknown): BibliographyManuscriptProjection {
  const entry = parseBibliographyEntry(input), fields = entry.fields, csl = entry.format === "csl-json" ? fields : {};
  const projectedAuthors = authorProjection(entry);
  const read = (...values: unknown[]) => values.map(fieldText).find((value) => value !== null) ?? null;
  const yearText = year(entry), yearNumber = yearText && /^\d{4}$/u.test(yearText) ? Number(yearText) : null;
  const issued = fields.issued;
  let date: string | null = null;
  if (issued && typeof issued === "object" && !Array.isArray(issued)) {
    const value = jsonObject(issued), literal = fieldText(value.literal), parts = value["date-parts"];
    if (literal) date = literal;
    else if (Array.isArray(parts) && Array.isArray(parts[0]) && parts[0].every((part) => typeof part === "number" && Number.isSafeInteger(part)))
      date = (parts[0] as number[]).map((part, index) => index === 0 ? String(part).padStart(4, "0") : String(part).padStart(2, "0")).join("-");
  }
  date ??= read(fields.date, fields.year, fields.PY, fields.Y1, fields.issued);
  const supported = new Set([
    "id", "type", "citation-key", "author", "AU", "A1", "title", "TI", "T1", "issued", "date", "year", "PY", "Y1", "DOI", "doi", "DO",
    "container-title", "journal", "JO", "booktitle", "publisher", "PB", "volume", "VL", "issue", "number", "IS", "page", "pages", "SP", "URL", "url", "UR",
  ]);
  const unsupportedFields = [...new Set([...Object.keys(fields).filter((key) => !supported.has(key) && fields[key] !== null && fields[key] !== "" && !(Array.isArray(fields[key]) && fields[key].length === 0)), ...projectedAuthors.unsupportedFields])].sort();
  return {
    schemaVersion: "1.0.0", citekey: entry.citekey, entryType: entry.entryType, format: entry.format,
    authors: projectedAuthors.authors, date, year: yearNumber, title: entry.title, doi: entry.doi,
    containerTitle: read(csl["container-title"], fields.journal, fields.JO, fields.booktitle),
    publisher: read(csl.publisher, fields.publisher, fields.PB), volume: read(csl.volume, fields.volume, fields.VL),
    issue: read(csl.issue, fields.number, fields.IS), page: read(csl.page, fields.pages, fields.SP),
    url: read(csl.URL, fields.url, fields.UR), rawFields: fields, unsupportedFields,
  };
}
function cslType(entry: BibliographyEntry) {
  if (entry.format === "csl-json") return entry.entryType;
  if (["article", "JOUR", "EJOUR"].includes(entry.entryType))
    return "article-journal";
  if (["book", "BOOK"].includes(entry.entryType)) return "book";
  if (["incollection", "inbook", "CHAP"].includes(entry.entryType))
    return "chapter";
  if (["inproceedings", "CONF", "CPAPER"].includes(entry.entryType))
    return "paper-conference";
  if (["phdthesis", "mastersthesis", "THES"].includes(entry.entryType))
    return "thesis";
  return "document";
}
function toCsl(entry: BibliographyEntry): Record<string, KernelJson> {
  const result: Record<string, KernelJson> = {
    id: entry.citekey,
    type: cslType(entry),
  };
  if (entry.title) result.title = entry.title;
  if (entry.doi) result.DOI = entry.doi;
  const names = authors(entry);
  if (names.length) result.author = names.map((literal) => ({ literal }));
  const yearValue = year(entry);
  if (yearValue && /^\d{4}$/u.test(yearValue))
    result.issued = { "date-parts": [[Number(yearValue)]] };
  if (entry.version) result.version = entry.version;
  for (const [target, bib, ris] of [
    ["container-title", "journal", "JO"],
    ["publisher", "publisher", "PB"],
    ["volume", "volume", "VL"],
    ["issue", "number", "IS"],
    ["page", "pages", "SP"],
    ["URL", "url", "UR"],
  ]) {
    if (!target || !bib || !ris) continue;
    const value = fieldText(entry.fields[bib] ?? entry.fields[ris]);
    if (value) result[target] = value;
  }
  return result;
}
function bibValue(value: string) {
  return value
    .replace(/[\\{}%&#_$]/gu, (c) =>
      c === "\\" ? "\\textbackslash{}" : `\\${c}`,
    )
    .replace(/[\r\n]+/gu, " ");
}
/** Same-format exports retain original entries. Cross-format exports retain common bibliographic fields;
 * the managed import result remains the lossless source of originals, conflicts and internal IDs. */
export function exportBibliography(
  format: BibliographyFormat,
  input: readonly BibliographyEntry[],
): string {
  formatCheck(format);
  if (!Array.isArray(input) || input.length > BIBLIOGRAPHY_LIMITS.entries)
    invalid();
  const entries = input.map(parseBibliographyEntry);
  const converted = entries.map((entry) => {
    if (entry.format === format)
      return `${entry.originalContext}${entry.original}`;
    const csl = entry.format === "csl-json" ? entry.fields : toCsl(entry);
    if (format === "csl-json") return JSON.stringify(csl);
    if (format === "bibtex") {
      const type =
        cslType(entry) === "article-journal"
          ? "article"
          : cslType(entry) === "book"
            ? "book"
            : "misc";
      const fields: Record<string, string | null> = {
        title: entry.title,
        author: authors(entry).join(" and ") || null,
        doi: entry.doi,
        year: year(entry),
        version: entry.version,
        journal: fieldText(csl["container-title"]),
        publisher: fieldText(csl.publisher),
        volume: fieldText(csl.volume),
        number: fieldText(csl.issue),
        pages: fieldText(csl.page),
        url: fieldText(csl.URL),
      };
      return `@${type}{${entry.citekey},\n${Object.entries(fields)
        .filter(([, value]) => value !== null)
        .map(([key, value]) => `  ${key} = {${bibValue(value ?? "")}}`)
        .join(",\n")}\n}`;
    }
    const type =
      cslType(entry) === "article-journal"
        ? "JOUR"
        : cslType(entry) === "book"
          ? "BOOK"
          : "GEN";
    const lines: [string, string | null][] = [
      ["TY", type],
      ["ID", entry.citekey],
      ["TI", entry.title],
      ...authors(entry).map((name): [string, string] => ["AU", name]),
      ["DO", entry.doi],
      ["PY", year(entry)],
      ["ET", entry.version],
      ["JO", fieldText(csl["container-title"])],
      ["PB", fieldText(csl.publisher)],
      ["VL", fieldText(csl.volume)],
      ["IS", fieldText(csl.issue)],
      ["SP", fieldText(csl.page)],
      ["UR", fieldText(csl.URL)],
    ];
    return `${lines
      .filter(([, value]) => value !== null)
      .map(
        ([tag, value]) =>
          `${tag}  - ${(value ?? "").replace(/[\r\n]+/gu, " ")}`,
      )
      .join("\r\n")}\r\nER  -`;
  });
  const result =
    format === "csl-json"
      ? `[\n${converted.join(",\n")}\n]`
      : `${converted.join("\n\n")}\n`;
  checkedText(result);
  return result;
}
