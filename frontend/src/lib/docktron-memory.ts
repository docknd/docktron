// Docktron memory + document RAG (Phase 2), all on-phone.
// Memory: facts with source/time/confidence, tombstones so deleted facts are
// not silently re-learned, credentials never stored. RAG: imported text is
// chunked and ranked with a hybrid of BM25 (lexical, term-frequency aware)
// and character-trigram cosine (catches morphology/typos BM25 misses); no
// embedding model download needed. Answers must cite chunks as [docname]
// and abstain below a score threshold. Honest limit: still lexical, weaker
// than embeddings on true paraphrase.
// Import: txt/md directly; PDF and DOCX are extracted in pure JS below
// (FlateDecode streams / minimal zip reader via DecompressionStream).
import { scrubSecrets } from "./docktron-safety";

export interface MemoryFact {
  id: string; fact: string; category: string; source: string;
  confidence: number; createdAt: string; deleted: boolean;
}
export interface RagDoc { id: string; name: string; chunks: string[]; addedAt: string }
export interface RagHit { doc: string; chunkIndex: number; text: string; score: number }

const FACTS_KEY = "docktron.memoryFacts";
const DOCS_KEY = "docktron.ragDocs";

function loadFacts(): MemoryFact[] {
  try { return JSON.parse(localStorage.getItem(FACTS_KEY) || "[]") as MemoryFact[]; } catch { return []; }
}
function saveFacts(f: MemoryFact[]): void { localStorage.setItem(FACTS_KEY, JSON.stringify(f)); }

export function listFacts(includeDeleted = false): MemoryFact[] {
  return loadFacts().filter((f) => includeDeleted || !f.deleted);
}
export function addFact(fact: string, category = "general", source = "you", confidence = 1): MemoryFact | null {
  const clean = scrubSecrets(fact.trim());
  if (!clean || /\[hidden\]|\[card\]|\[code\]/.test(clean)) return null; // never store secrets
  const existing = loadFacts();
  if (existing.some((f) => f.fact.toLowerCase() === clean.toLowerCase())) return null; // incl. tombstones
  const entry: MemoryFact = {
    id: crypto.randomUUID(), fact: clean, category, source,
    confidence: Math.min(1, Math.max(0, confidence)), createdAt: new Date().toISOString(), deleted: false,
  };
  saveFacts([...existing, entry]);
  return entry;
}
export function deleteFact(id: string): void {
  saveFacts(loadFacts().map((f) => (f.id === id ? { ...f, deleted: true } : f)));
}
export function searchFacts(query: string): MemoryFact[] {
  const terms = tokenize(query);
  return listFacts()
    .map((f) => ({ f, score: terms.filter((t) => f.fact.toLowerCase().includes(t)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.f);
}
export function exportMemory(): string {
  return JSON.stringify({ app: "docktron", version: 1, facts: listFacts() }, null, 2);
}

// --------------------------------------------------------------------- RAG
const STOPWORDS = new Set(["the","and","for","when","what","where","which","with","that","this","from","are","was","were","will","would","can","could","should","have","has","had","you","your","yours","about","into","than","then","them","they","their","there","these","those","been","being","does","did","done","how","why","who","whom","its","it","is","in","on","of","to","a","an","or","if","so","as","at","by","be","do","go","no","not","but","all","any","each","per","via"]);
export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((t) => !STOPWORDS.has(t));
}
export function chunkText(text: string, size = 700, overlap = 120): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const chunks: string[] = [];
  for (let i = 0; i < clean.length; i += size - overlap) {
    chunks.push(clean.slice(i, i + size));
    if (i + size >= clean.length) break;
  }
  return chunks;
}
export function listDocs(): RagDoc[] {
  try { return JSON.parse(localStorage.getItem(DOCS_KEY) || "[]") as RagDoc[]; } catch { return []; }
}
export function addDoc(name: string, text: string): RagDoc {
  const doc: RagDoc = { id: crypto.randomUUID(), name, chunks: chunkText(scrubSecrets(text)), addedAt: new Date().toISOString() };
  localStorage.setItem(DOCS_KEY, JSON.stringify([...listDocs(), doc]));
  return doc;
}
export function removeDoc(id: string): void {
  localStorage.setItem(DOCS_KEY, JSON.stringify(listDocs().filter((d) => d.id !== id)));
}

// ------------------------------------------------------- hybrid retrieval
export interface RankableChunk { doc: string; chunkIndex: number; text: string }

/** Character-trigram count vector over normalised text (word-boundary aware). */
export function charNgrams(text: string, n = 3): Map<string, number> {
  const norm = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const grams = new Map<string, number>();
  for (let i = 0; i + n <= norm.length; i += 1) {
    const g = norm.slice(i, i + n);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  return grams;
}
function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let aNorm = 0;
  let bNorm = 0;
  a.forEach((v, k) => { aNorm += v * v; dot += v * (b.get(k) ?? 0); });
  b.forEach((v) => { bNorm += v * v; });
  if (!aNorm || !bNorm) return 0;
  return dot / (Math.sqrt(aNorm) * Math.sqrt(bNorm));
}

/**
 * Hybrid ranking, pure (no storage): BM25 normalised by its theoretical
 * maximum for the query (so scores stay comparable across queries and the
 * abstain threshold means something), blended 70/30 with char-trigram
 * cosine. Returns hits scoring >= threshold, best first.
 */
export function rankChunks(query: string, chunks: RankableChunk[], limit = 4, threshold = 0.04): RagHit[] {
  if (!chunks.length) return [];
  const qTerms = [...new Set(tokenize(query))];
  if (!qTerms.length && !query.trim()) return [];
  const tokenised = chunks.map((c) => tokenize(c.text));
  const avgLen = tokenised.reduce((s, t) => s + t.length, 0) / chunks.length || 1;
  const df = new Map<string, number>();
  tokenised.forEach((tokens) => new Set(tokens).forEach((t) => df.set(t, (df.get(t) ?? 0) + 1)));
  const idf = (t: string) => Math.log(1 + (chunks.length - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
  const K1 = 1.5;
  const B = 0.75;
  // BM25 ceiling for this query: every term saturated (tf -> infinity).
  const bm25Ceiling = qTerms.reduce((s, t) => s + idf(t) * (K1 + 1), 0);
  const qGrams = charNgrams(query);

  return chunks
    .map((c, i) => {
      const tokens = tokenised[i] ?? [];
      const tf = new Map<string, number>();
      tokens.forEach((t) => tf.set(t, (tf.get(t) ?? 0) + 1));
      let bm25 = 0;
      for (const t of qTerms) {
        const f = tf.get(t) ?? 0;
        if (!f) continue;
        bm25 += idf(t) * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * tokens.length) / avgLen)));
      }
      const bm25Norm = bm25Ceiling > 0 ? bm25 / bm25Ceiling : 0;
      const score = 0.7 * bm25Norm + 0.3 * cosine(qGrams, charNgrams(c.text));
      return { doc: c.doc, chunkIndex: c.chunkIndex, text: c.text, score };
    })
    .filter((h) => h.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Hybrid BM25 + char-ngram search over all imported chunks. [] = abstain. */
export function ragSearch(query: string, limit = 4, threshold = 0.04): RagHit[] {
  const all: RankableChunk[] = [];
  listDocs().forEach((d) => d.chunks.forEach((text, chunkIndex) => all.push({ doc: d.name, chunkIndex, text })));
  return rankChunks(query, all, limit, threshold);
}

/** Citation block for display; empty hits = the model must abstain. */
export function citationBlock(hits: RagHit[]): string {
  if (!hits.length) return "No matching passage in your documents — I won't guess. Import the document or rephrase.";
  return hits.map((h, i) => `[${i + 1}] ${h.doc} [${h.doc}] §${h.chunkIndex + 1} (score ${h.score.toFixed(2)}): ${h.text.slice(0, 300)}…`).join("\n\n");
}

/**
 * Answer context for the model: passages labelled [docname] with strict
 * cite-or-abstain instructions. Empty hits produce an explicit abstention
 * instruction rather than an empty prompt the model might fill from memory.
 */
export function buildAnswerContext(query: string, hits: RagHit[] = ragSearch(query)): string {
  if (!hits.length) {
    return [
      `Question: ${query}`,
      "",
      "No passage in the user's documents matches this question.",
      "Reply that the documents don't cover it and do not guess from general knowledge.",
    ].join("\n");
  }
  const passages = hits
    .map((h) => `[${h.doc}] (chunk ${h.chunkIndex + 1})\n${h.text}`)
    .join("\n\n");
  return [
    "Answer the question using ONLY the document passages below.",
    "Cite every claim with its source in square brackets, exactly as labelled, e.g. [notes.pdf].",
    "If the passages do not contain the answer, say so plainly instead of guessing.",
    "",
    passages,
    "",
    `Question: ${query}`,
  ].join("\n");
}

// ------------------------------------------------- document text extraction
const MAX_INFLATED_BYTES = 32 * 1024 * 1024; // zip/PDF bomb guard

type DecompressFormat = "deflate" | "deflate-raw" | "gzip";
interface DecompressionStreamCtor {
  new (format: DecompressFormat): TransformStream<Uint8Array, Uint8Array>;
}
function decompressionStream(format: DecompressFormat): TransformStream<Uint8Array, Uint8Array> {
  const Ctor = (globalThis as { DecompressionStream?: DecompressionStreamCtor }).DecompressionStream;
  if (!Ctor) throw new Error("This browser/WebView has no DecompressionStream, so compressed documents can't be read here.");
  return new Ctor(format);
}

/** Inflate bytes with a size cap; throws on corrupt data or cap overflow. */
export async function inflateBytes(data: Uint8Array, format: DecompressFormat): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(decompressionStream(format));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.length;
      if (total > MAX_INFLATED_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Document expands to more than 32 MB of text data — refusing to read it.");
      }
      parts.push(value);
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

function bytesToLatin1(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return s;
}
function toBytes(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

// ------------------------------------------------------------------- PDF
type PdfToken =
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "array"; value: PdfToken[] }
  | { kind: "op"; value: string };

/** Decode a PDF string's bytes: UTF-16BE when BOM-marked, else Latin-1. */
function decodePdfStringBytes(bytes: number[]): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
    return s;
  }
  return bytes.map((b) => String.fromCharCode(b)).join("");
}

/** Tokenise one PDF content stream (latin1 string) into operands/operators. */
function pdfTokens(content: string): PdfToken[] {
  const tokens: PdfToken[] = [];
  let i = 0;
  const n = content.length;
  while (i < n) {
    const ch = content[i] ?? "";
    if (ch === "%") { // comment to end of line
      while (i < n && content[i] !== "\n" && content[i] !== "\r") i += 1;
    } else if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === "(") {
      // Literal string with nesting + escapes.
      i += 1;
      let depth = 1;
      const bytes: number[] = [];
      while (i < n && depth > 0) {
        const c = content[i];
        if (c === "\\") {
          const next = content[i + 1] ?? "";
          const escapes: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, "(": 40, ")": 41, "\\": 92 };
          const esc = escapes[next];
          if (esc !== undefined) { bytes.push(esc); i += 2; }
          else if (/[0-7]/.test(next)) {
            let oct = "";
            let j = i + 1;
            while (j < n && oct.length < 3 && /[0-7]/.test(content[j] ?? "")) { oct += content[j]; j += 1; }
            bytes.push(parseInt(oct, 8) & 0xff);
            i = j;
          } else if (next === "\n" || next === "\r") {
            i += 2; // line continuation
            if (next === "\r" && content[i] === "\n") i += 1;
          } else { bytes.push(next.charCodeAt(0) & 0xff); i += 2; }
        } else if (c === "(") {
          depth += 1; bytes.push(40); i += 1;
        } else if (c === ")") {
          depth -= 1;
          if (depth > 0) bytes.push(41);
          i += 1;
        } else {
          bytes.push(c.charCodeAt(0) & 0xff); i += 1;
        }
      }
      tokens.push({ kind: "string", value: decodePdfStringBytes(bytes) });
    } else if (ch === "<" && content[i + 1] !== "<") {
      // Hex string.
      const end = content.indexOf(">", i);
      const hex = content.slice(i + 1, end < 0 ? n : end).replace(/[^0-9a-fA-F]/g, "");
      const bytes: number[] = [];
      for (let j = 0; j < hex.length; j += 2) {
        bytes.push(parseInt(hex.slice(j, j + 2).padEnd(2, "0"), 16));
      }
      tokens.push({ kind: "string", value: decodePdfStringBytes(bytes) });
      i = end < 0 ? n : end + 1;
    } else if (ch === "[") {
      // Array: collect nested tokens by scanning to the matching ].
      let depth = 1;
      let j = i + 1;
      while (j < n && depth > 0) {
        if (content[j] === "(") { // skip literal string so ] inside doesn't count
          j += 1;
          let d = 1;
          while (j < n && d > 0) {
            if (content[j] === "\\") j += 1;
            else if (content[j] === "(") d += 1;
            else if (content[j] === ")") d -= 1;
            j += 1;
          }
        } else {
          if (content[j] === "[") depth += 1;
          else if (content[j] === "]") depth -= 1;
          j += 1;
        }
      }
      tokens.push({ kind: "array", value: pdfTokens(content.slice(i + 1, j - 1)) });
      i = j;
    } else if (ch === "]" || ch === ">" || ch === "<") {
      i += 1; // stray delimiters / dict brackets: not text operands
    } else {
      // Bare word: number, /name, or operator.
      let j = i;
      while (j < n && !/[\s()<>[\]{}/%]/.test(content[j] ?? "")) j += 1;
      if (j === i) { i += 1; continue; } // e.g. { } — skip
      const word = content.slice(i, j);
      const num = Number(word);
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word) && !Number.isNaN(num)) {
        tokens.push({ kind: "number", value: num });
      } else if (!word.startsWith("/")) {
        tokens.push({ kind: "op", value: word });
      }
      i = j;
    }
  }
  return tokens;
}

/**
 * Extract shown text from one PDF content stream: Tj / TJ / ' / " operands,
 * with line breaks from T*, Td, TD and ET. TJ kerning gaps < -120 (a wide
 * word space in thousandths of an em) become a space. Pure + testable.
 */
export function extractPdfContentText(content: string): string {
  const operands: PdfToken[] = [];
  let out = "";
  const lastString = (): string => {
    for (let i = operands.length - 1; i >= 0; i -= 1) {
      const t = operands[i];
      if (t?.kind === "string") return t.value;
    }
    return "";
  };
  const newline = () => { if (out && !out.endsWith("\n")) out += "\n"; };
  for (const token of pdfTokens(content)) {
    if (token.kind !== "op") { operands.push(token); continue; }
    switch (token.value) {
      case "Tj":
      case "'":
      case '"':
        if (token.value !== "Tj") newline();
        out += lastString();
        break;
      case "TJ": {
        const arr = [...operands].reverse().find((t) => t.kind === "array");
        if (arr && arr.kind === "array") {
          for (const item of arr.value) {
            if (item.kind === "string") out += item.value;
            else if (item.kind === "number" && item.value < -120 && out && !/\s$/.test(out)) out += " ";
          }
        }
        break;
      }
      case "T*":
      case "Td":
      case "TD":
      case "ET":
        newline();
        break;
      default:
        break;
    }
    operands.length = 0; // operators consume their operands
  }
  return out;
}

/**
 * Extract text from a whole PDF: every stream...endstream block is inflated
 * when its dictionary says /FlateDecode (zlib, raw-deflate fallback) and fed
 * to the content-stream text extractor. Honest limits: scanned/image PDFs,
 * object streams, and fonts with custom encodings + no ToUnicode map yield
 * little or nothing — that case throws a clear message instead of importing
 * an empty document.
 */
export async function extractPdfText(data: Uint8Array | ArrayBuffer): Promise<string> {
  const bytes = toBytes(data);
  const latin = bytesToLatin1(bytes);
  if (!latin.startsWith("%PDF-")) throw new Error("That file doesn't start with %PDF- — it isn't a PDF.");
  const pages: string[] = [];
  let searchFrom = 0;
  for (;;) {
    const streamAt = latin.indexOf("stream", searchFrom);
    if (streamAt < 0) break;
    // "stream" must be a keyword, not part of "endstream".
    if (latin.slice(Math.max(0, streamAt - 3), streamAt) === "end") { searchFrom = streamAt + 6; continue; }
    let dataStart = streamAt + "stream".length;
    if (latin.startsWith("\r\n", dataStart)) dataStart += 2;
    else if (latin[dataStart] === "\n" || latin[dataStart] === "\r") dataStart += 1;
    const endAt = latin.indexOf("endstream", dataStart);
    if (endAt < 0) break;
    let dataEnd = endAt;
    if (latin[dataEnd - 1] === "\n") dataEnd -= 1;
    if (latin[dataEnd - 1] === "\r") dataEnd -= 1;
    const dict = latin.slice(Math.max(0, streamAt - 2048), streamAt);
    const raw = bytes.subarray(dataStart, dataEnd);
    searchFrom = endAt + "endstream".length;
    let content: string | null = null;
    if (/\/FlateDecode\b/.test(dict)) {
      try {
        content = bytesToLatin1(await inflateBytes(raw, "deflate"));
      } catch {
        try { content = bytesToLatin1(await inflateBytes(raw, "deflate-raw")); } catch { content = null; }
      }
    } else if (!/\/Filter\b/.test(dict)) {
      content = bytesToLatin1(raw); // uncompressed content stream
    }
    if (content && /\b(BT|Tj|TJ)\b/.test(content)) {
      const text = extractPdfContentText(content).trim();
      if (text) pages.push(text);
    }
  }
  const text = pages.join("\n\n").replace(/[ \t]+\n/g, "\n").trim();
  if (!text) {
    throw new Error(
      "No extractable text in this PDF — it may be scanned images, or use a font encoding Docktron can't map. " +
      "Try a text-based PDF, or paste the text instead.",
    );
  }
  return text;
}

// ------------------------------------------------------------------ DOCX
export interface ZipEntry {
  name: string; method: number; compressedSize: number;
  uncompressedSize: number; dataOffset: number;
}

function u16(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
}
function u32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16) | ((bytes[at + 3] ?? 0) << 24)) >>> 0;
}

/**
 * Minimal zip reader: central directory when present (normal .docx), local
 * header scan as fallback. CRCs are not verified — extraction is read-only
 * and a corrupt entry fails at inflate/parse time instead. ZIP64 sizes are
 * not supported (documents that large don't belong in phone RAG anyway).
 */
export function listZipEntries(data: Uint8Array | ArrayBuffer): ZipEntry[] {
  const bytes = toBytes(data);
  const entries: ZipEntry[] = [];
  // Find End Of Central Directory (scan the last 64 KiB + comment space).
  let eocd = -1;
  const scanFrom = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= scanFrom; i -= 1) {
    if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd >= 0) {
    const count = u16(bytes, eocd + 10);
    let at = u32(bytes, eocd + 16);
    for (let k = 0; k < count && at + 46 <= bytes.length; k += 1) {
      if (u32(bytes, at) !== 0x02014b50) break;
      const method = u16(bytes, at + 10);
      const compressedSize = u32(bytes, at + 20);
      const uncompressedSize = u32(bytes, at + 24);
      const nameLen = u16(bytes, at + 28);
      const extraLen = u16(bytes, at + 30);
      const commentLen = u16(bytes, at + 32);
      const localOffset = u32(bytes, at + 42);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
      // Data starts after the local header, whose name/extra lengths may differ.
      let dataOffset = -1;
      if (localOffset + 30 <= bytes.length && u32(bytes, localOffset) === 0x04034b50) {
        dataOffset = localOffset + 30 + u16(bytes, localOffset + 26) + u16(bytes, localOffset + 28);
      }
      if (dataOffset >= 0) entries.push({ name, method, compressedSize, uncompressedSize, dataOffset });
      at += 46 + nameLen + extraLen + commentLen;
    }
    if (entries.length) return entries;
  }
  // Fallback: walk local file headers.
  let at = 0;
  while (at + 30 <= bytes.length && u32(bytes, at) === 0x04034b50) {
    const method = u16(bytes, at + 8);
    const compressedSize = u32(bytes, at + 18);
    const uncompressedSize = u32(bytes, at + 22);
    const nameLen = u16(bytes, at + 26);
    const extraLen = u16(bytes, at + 28);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLen));
    const dataOffset = at + 30 + nameLen + extraLen;
    entries.push({ name, method, compressedSize, uncompressedSize, dataOffset });
    if (!compressedSize) break; // sizes in a data descriptor: can't walk further
    at = dataOffset + compressedSize;
  }
  return entries;
}

/** Inflate (or copy, when stored) one zip entry. Null when absent. */
export async function readZipEntry(data: Uint8Array | ArrayBuffer, name: string): Promise<Uint8Array | null> {
  const bytes = toBytes(data);
  const entry = listZipEntries(bytes).find((e) => e.name === name);
  if (!entry) return null;
  const raw = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  if (entry.method === 0) return new Uint8Array(raw);
  if (entry.method === 8) return inflateBytes(raw, "deflate-raw");
  throw new Error(`Zip entry ${name} uses unsupported compression method ${entry.method}.`);
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&"); // last, so &amp;lt; stays literal "&lt;"
}

/** word/document.xml -> plain text: paragraphs become lines, runs join. Pure. */
export function docxXmlToText(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:br\b[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n");
  const parts: string[] = [];
  // Keep only w:t run text plus the breaks inserted above (outside any tag).
  const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|(<[^>]+>)|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(withBreaks)) !== null) {
    if (m[1] !== undefined) parts.push(decodeXmlEntities(m[1]));
    else if (m[3] !== undefined && /^[\n\t]+$/.test(m[3])) parts.push(m[3]);
  }
  return parts.join("").replace(/\n{3,}/g, "\n\n").trim();
}

/** Extract text from a .docx (zip of XML). Throws honestly when it can't. */
export async function extractDocxText(data: Uint8Array | ArrayBuffer): Promise<string> {
  const xmlBytes = await readZipEntry(data, "word/document.xml");
  if (!xmlBytes) {
    throw new Error("No word/document.xml inside that file — it isn't a .docx (old .doc files aren't supported; save as .docx or PDF).");
  }
  const text = docxXmlToText(new TextDecoder().decode(xmlBytes));
  if (!text) throw new Error("That .docx contained no readable text.");
  return text;
}

// ------------------------------------------------------------ file import
export interface ImportedDocument { name: string; text: string }

/** Extract text from a picked file by extension/MIME. Throws with the reason. */
export async function extractDocumentText(file: File): Promise<ImportedDocument> {
  const name = file.name || "document";
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf" || file.type === "application/pdf") {
    return { name, text: await extractPdfText(await file.arrayBuffer()) };
  }
  if (ext === "docx" || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    return { name, text: await extractDocxText(await file.arrayBuffer()) };
  }
  if (["txt", "md", "markdown", "text", "csv", "json", "log"].includes(ext) || file.type.startsWith("text/")) {
    const text = (await file.text()).trim();
    if (!text) throw new Error("That file is empty.");
    return { name, text };
  }
  throw new Error(`Can't import .${ext || "?"} files yet — use PDF, DOCX, TXT or Markdown.`);
}

/** Import a picked file straight into the RAG store. */
export async function importDocumentFile(file: File): Promise<RagDoc> {
  const { name, text } = await extractDocumentText(file);
  return addDoc(name, text);
}
