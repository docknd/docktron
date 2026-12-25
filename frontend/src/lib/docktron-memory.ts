// Docktron memory + document RAG (Phase 2), all on-phone.
// Memory: facts with source/time/confidence, tombstones so deleted facts are
// not silently re-learned, credentials never stored. RAG: imported text is
// chunked and ranked with TF-IDF cosine (no embedding model download needed);
// answers must cite chunks and abstain below a score threshold. Honest limit:
// TF-IDF is lexical, weaker than embeddings on paraphrase.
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

/** TF-IDF cosine over all chunks. Returns [] when nothing clears the bar. */
export function ragSearch(query: string, limit = 4, threshold = 0.04): RagHit[] {
  const docs = listDocs();
  const all: { doc: string; chunkIndex: number; text: string; tokens: string[] }[] = [];
  docs.forEach((d) => d.chunks.forEach((text, chunkIndex) => all.push({ doc: d.name, chunkIndex, text, tokens: tokenize(text) })));
  if (!all.length) return [];
  const df = new Map<string, number>();
  all.forEach((c) => new Set(c.tokens).forEach((t) => df.set(t, (df.get(t) ?? 0) + 1)));
  const idf = (t: string) => Math.log(1 + all.length / (1 + (df.get(t) ?? 0)));
  const vector = (tokens: string[]) => {
    const v = new Map<string, number>();
    tokens.forEach((t) => v.set(t, (v.get(t) ?? 0) + idf(t)));
    return v;
  };
  const q = vector(tokenize(query));
  const qNorm = Math.sqrt([...q.values()].reduce((s, x) => s + x * x, 0)) || 1;
  return all
    .map((c) => {
      const v = vector(c.tokens);
      const norm = Math.sqrt([...v.values()].reduce((s, x) => s + x * x, 0)) || 1;
      let dot = 0;
      q.forEach((weight, t) => { dot += weight * (v.get(t) ?? 0); });
      return { doc: c.doc, chunkIndex: c.chunkIndex, text: c.text, score: dot / (qNorm * norm) };
    })
    .filter((h) => h.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Citation block for an answer; empty hits = the model must abstain. */
export function citationBlock(hits: RagHit[]): string {
  if (!hits.length) return "No matching passage in your documents — I won't guess. Import the document or rephrase.";
  return hits.map((h, i) => `[${i + 1}] ${h.doc} §${h.chunkIndex + 1} (score ${h.score.toFixed(2)}): ${h.text.slice(0, 300)}…`).join("\n\n");
}
