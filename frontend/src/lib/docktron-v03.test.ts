// Docktron v0.3 frontend-lib tests: pure logic only (no network, no native
// plugin). Synthetic zip/PDF fixtures are built byte-by-byte here so the
// expected values hold by construction.
import { beforeEach, describe, expect, it } from "vitest";
import {
  buildAnswerContext, docxXmlToText, extractDocxText, extractPdfContentText,
  extractPdfText, listZipEntries, rankChunks, readZipEntry,
} from "./docktron-memory";
import { nextOccurrence } from "./docktron-routines";
import { parseArbeitnowJobs, parseRemoteOkJobs, parseRss } from "./docktron-life";
import { connectorStatusList, setToken } from "./docktron-connectors";
import { hydrateKeys, listProviders, saveProvider } from "./docktron-providers-pals";
import { resetKeyCache } from "./docktron-native";

// ------------------------------------------------------------ test helpers
function installLocalStorageStub(): Map<string, string> {
  const store = new Map<string, string>();
  const stub = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
  (globalThis as { localStorage?: unknown }).localStorage = stub;
  return store;
}

async function compress(data: Uint8Array, format: "deflate" | "deflate-raw"): Promise<Uint8Array> {
  type Ctor = new (f: string) => TransformStream<Uint8Array, Uint8Array>;
  const Compression = (globalThis as { CompressionStream?: Ctor }).CompressionStream;
  if (!Compression) throw new Error("CompressionStream unavailable in this runtime");
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new Compression(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

interface ZipFixtureEntry { name: string; method: 0 | 8; data: Uint8Array; compressed: Uint8Array }

/** Build a minimal valid zip (local headers + central directory + EOCD). */
function buildZip(entries: ZipFixtureEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, e.method, true);
    local.setUint32(18, e.compressed.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, e.compressed);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(10, e.method, true);
    cd.setUint32(20, e.compressed.length, true);
    cd.setUint32(24, e.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + e.compressed.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, cdSize, true);
  eocd.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(eocd.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

const DOCX_XML =
  "<w:document><w:body>" +
  "<w:p><w:r><w:t>First &amp; foremost</w:t></w:r></w:p>" +
  "<w:p><w:r><w:t>Second</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>line</w:t></w:r></w:p>" +
  "</w:body></w:document>";

// ------------------------------------------------------------------- DOCX
describe("docx / zip extraction", () => {
  it("docxXmlToText joins runs, breaks paragraphs, decodes entities", () => {
    expect(docxXmlToText(DOCX_XML)).toBe("First & foremost\nSecond\tline");
  });

  it("extracts a stored-entry docx via the central directory", async () => {
    const xml = new TextEncoder().encode(DOCX_XML);
    const zip = buildZip([
      { name: "[Content_Types].xml", method: 0, data: new TextEncoder().encode("<Types/>"), compressed: new TextEncoder().encode("<Types/>") },
      { name: "word/document.xml", method: 0, data: xml, compressed: xml },
    ]);
    expect(listZipEntries(zip).map((e) => e.name)).toEqual(["[Content_Types].xml", "word/document.xml"]);
    await expect(extractDocxText(zip)).resolves.toBe("First & foremost\nSecond\tline");
  });

  it("inflates a deflate-raw entry", async () => {
    const xml = new TextEncoder().encode(DOCX_XML);
    const zip = buildZip([
      { name: "word/document.xml", method: 8, data: xml, compressed: await compress(xml, "deflate-raw") },
    ]);
    const entry = await readZipEntry(zip, "word/document.xml");
    expect(new TextDecoder().decode(entry ?? new Uint8Array())).toBe(DOCX_XML);
    await expect(extractDocxText(zip)).resolves.toBe("First & foremost\nSecond\tline");
  });

  it("rejects a zip that is not a docx", async () => {
    const data = new TextEncoder().encode("hello");
    const zip = buildZip([{ name: "readme.txt", method: 0, data, compressed: data }]);
    await expect(extractDocxText(zip)).rejects.toThrow(/isn't a \.docx/);
  });
});

// -------------------------------------------------------------------- PDF
describe("pdf extraction", () => {
  it("extracts Tj/TJ text with escapes, kerning spaces and line breaks", () => {
    const content = "BT /F1 24 Tf (Hello \\(Docktron\\)) Tj T* [(Second) -250 (line)] TJ ET";
    expect(extractPdfContentText(content).trim()).toBe("Hello (Docktron)\nSecond line");
  });

  it("decodes hex strings and UTF-16BE strings", () => {
    expect(extractPdfContentText("<48656C6C6F> Tj").trim()).toBe("Hello");
    expect(extractPdfContentText("<FEFF00480069> Tj").trim()).toBe("Hi");
  });

  it("reads an uncompressed content stream from a whole PDF", async () => {
    const pdf = new TextEncoder().encode(
      "%PDF-1.4\n1 0 obj\n<< /Length 44 >>\nstream\nBT (Plain stream text) Tj ET\nendstream\nendobj\n%%EOF",
    );
    await expect(extractPdfText(pdf)).resolves.toContain("Plain stream text");
  });

  it("inflates a FlateDecode stream", async () => {
    const content = new TextEncoder().encode("BT (Compressed hello) Tj ET");
    const compressed = await compress(content, "deflate");
    const head = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
    );
    const tail = new TextEncoder().encode("\nendstream\nendobj\n%%EOF");
    const pdf = new Uint8Array(head.length + compressed.length + tail.length);
    pdf.set(head, 0);
    pdf.set(compressed, head.length);
    pdf.set(tail, head.length + compressed.length);
    await expect(extractPdfText(pdf)).resolves.toContain("Compressed hello");
  });

  it("fails honestly on a PDF with no text and on non-PDFs", async () => {
    const empty = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nstream\nBT ET\nendstream\nendobj\n%%EOF");
    await expect(extractPdfText(empty)).rejects.toThrow(/No extractable text/);
    await expect(extractPdfText(new TextEncoder().encode("not a pdf"))).rejects.toThrow(/isn't a PDF/);
  });
});

// ------------------------------------------------------------- hybrid RAG
describe("hybrid BM25 + char-ngram ranking", () => {
  const chunks = [
    { doc: "cats.txt", chunkIndex: 0, text: "The cat is sleeping in the sunny garden. Cats sleep for hours every day." },
    { doc: "dogs.txt", chunkIndex: 0, text: "Dogs bark at the postman and chase balls in the park." },
    { doc: "physics.txt", chunkIndex: 0, text: "Quantum computers use qubits, superposition and entanglement." },
  ];

  it("ranks the matching chunk first", () => {
    const hits = rankChunks("cat sleeping sunny", chunks);
    expect(hits[0]?.doc).toBe("cats.txt");
    expect(hits[0]?.score).toBeGreaterThan(0.2);
  });

  it("char-ngrams rescue a typo BM25 would miss", () => {
    const hits = rankChunks("sleping cat", chunks);
    expect(hits[0]?.doc).toBe("cats.txt");
  });

  it("abstains (empty) when nothing matches", () => {
    expect(rankChunks("zebra", chunks)).toEqual([]);
  });

  it("buildAnswerContext cites [docname] and abstains without hits", () => {
    const ctx = buildAnswerContext("where does the cat sleep?", [
      { doc: "cats.txt", chunkIndex: 0, text: "The cat sleeps in the garden.", score: 0.9 },
    ]);
    expect(ctx).toContain("[cats.txt]");
    expect(ctx).toContain("Cite every claim");
    expect(buildAnswerContext("anything", [])).toContain("do not guess");
  });
});

// ------------------------------------------------------------ occurrences
describe("nextOccurrence", () => {
  // 25 Dec 2026 is a Friday; local-time construction keeps this TZ-proof.
  const friday10am = new Date(2026, 11, 25, 10, 0);

  it("daily: later today stays today, earlier rolls to tomorrow", () => {
    const later = nextOccurrence("11:00", { from: friday10am });
    expect([later.getDate(), later.getHours()]).toEqual([25, 11]);
    const earlier = nextOccurrence("09:00", { from: friday10am });
    expect([earlier.getDate(), earlier.getHours()]).toEqual([26, 9]);
  });

  it("weekly: next Monday, and same-weekday-past rolls a full week", () => {
    const monday = nextOccurrence("09:00", { weekday: 1, from: friday10am });
    expect([monday.getDate(), monday.getDay()]).toEqual([28, 1]);
    const nextFriday = nextOccurrence("09:00", { weekday: 5, from: friday10am });
    expect([nextFriday.getMonth(), nextFriday.getDate(), nextFriday.getDay()]).toEqual([0, 1, 5]);
    const thisFriday = nextOccurrence("11:00", { weekday: 5, from: friday10am });
    expect(thisFriday.getDate()).toBe(25);
  });

  it("rejects malformed times and weekdays", () => {
    expect(() => nextOccurrence("25:00")).toThrow(/HH:MM/);
    expect(() => nextOccurrence("9am")).toThrow(/HH:MM/);
    expect(() => nextOccurrence("09:00", { weekday: 7 })).toThrow(/Weekday/);
  });
});

// -------------------------------------------------------------------- RSS
describe("parseRss", () => {
  it("parses RSS 2.0 items with CDATA and entities", () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item><title><![CDATA[Storm &amp; floods hit Essex]]></title>
      <link>https://example.com/a</link>
      <description>Warnings &quot;in force&quot; today.</description></item>
      <item><title>Second story</title><link>https://example.com/b</link><description>More.</description></item>
    </channel></rss>`;
    const items = parseRss(xml);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      title: "Storm & floods hit Essex",
      link: "https://example.com/a",
      summary: 'Warnings "in force" today.',
    });
  });

  it("parses Atom entries", () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom">
      <entry><title>Atom story</title><link href="https://example.com/atom"/>
      <summary>Atom summary.</summary></entry></feed>`;
    expect(parseRss(xml)).toEqual([
      { title: "Atom story", link: "https://example.com/atom", summary: "Atom summary." },
    ]);
  });
});

// --------------------------------------------------------------- free jobs
describe("free job board parsers", () => {
  it("RemoteOK: skips the legal notice, filters by keyword", () => {
    const data = [
      { legal: "notice" },
      { position: "Retail Assistant", company: "ShopCo", location: "Remote", url: "https://remoteok.com/l/1", salary_min: 30000, salary_max: 40000, tags: ["retail"] },
      { position: "Rust Engineer", company: "DevCo", location: "Worldwide", url: "https://remoteok.com/l/2", tags: ["rust"] },
    ];
    const hits = parseRemoteOkJobs(data, "retail");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ title: "Retail Assistant", source: "RemoteOK", salary: "$30k–$40k" });
    expect(parseRemoteOkJobs(data, "")).toHaveLength(2);
  });

  it("Arbeitnow: maps fields and marks remote", () => {
    const data = { data: [
      { title: "Store Manager", company_name: "Retail GmbH", location: "Berlin", url: "https://example.com/j/1", tags: ["retail"], remote: true },
      { title: "Chef", company_name: "FoodCo", location: "Munich", url: "https://example.com/j/2", tags: [], remote: false },
    ] };
    const hits = parseArbeitnowJobs(data, "retail");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ title: "Store Manager", company: "Retail GmbH", location: "Berlin (remote)", source: "Arbeitnow" });
  });
});

// ------------------------------------------------- keys / status (browser)
describe("key handling without the native vault (browser fallback)", () => {
  beforeEach(() => {
    installLocalStorageStub();
    resetKeyCache();
  });

  it("connectorStatusList reports needs-key / hand-off / configured", () => {
    const before = connectorStatusList();
    expect(before.find((c) => c.id === "github")?.status).toBe("needs-key");
    expect(before.find((c) => c.id === "gmail")?.status).toBe("hand-off");
    expect(before.map((c) => c.id)).toEqual(
      expect.arrayContaining(["gmail", "calendar", "github", "drive", "maps", "homeassistant"]),
    );
    setToken("github", "ghp_example");
    expect(connectorStatusList().find((c) => c.id === "github")?.status).toBe("configured");
  });

  it("saveProvider + listProviders round-trip the key synchronously", async () => {
    const { provider, vaultStored } = await saveProvider({
      id: "p1", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1/",
      apiKey: "sk-test", model: "m", local: false,
    });
    expect(provider.baseUrl).toBe("https://openrouter.ai/api/v1");
    expect(vaultStored).toBe(false); // no native vault in this runtime
    expect(listProviders()).toHaveLength(1);
    expect(listProviders()[0]?.apiKey).toBe("sk-test");
  });

  it("hydrateKeys in a browser loads plaintext into cache without scrubbing", async () => {
    localStorage.setItem("docktron.providers", JSON.stringify([
      { id: "p9", name: "X", baseUrl: "https://x.example/v1", apiKey: "sk-legacy", model: "m", local: false },
    ]));
    const result = await hydrateKeys();
    expect(result.vault).toBe(false);
    expect(result.migrated).toBe(0);
    expect(listProviders()[0]?.apiKey).toBe("sk-legacy");
    // Plaintext retained: there is no vault to move it to in a browser.
    expect(localStorage.getItem("docktron.providers")).toContain("sk-legacy");
  });
});
