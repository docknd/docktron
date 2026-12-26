import { afterEach, describe, expect, it, vi } from "vitest";
import { parseHfLink, ramWarning, resolveHfLink } from "./docktron-hf";

afterEach(() => vi.unstubAllGlobals());

describe("parseHfLink", () => {
  it("repo URL", () => {
    expect(parseHfLink("https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF"))
      .toEqual({ repo: "Qwen/Qwen2.5-1.5B-Instruct-GGUF", revision: "main" });
  });
  it("shorthand", () => {
    expect(parseHfLink("bartowski/SmolLM2-360M-Instruct-GGUF").repo).toContain("SmolLM2");
  });
  it("resolve file URL", () => {
    const r = parseHfLink("https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf");
    expect(r.filePath).toBe("qwen2.5-1.5b-instruct-q4_k_m.gguf");
    expect(r.revision).toBe("main");
  });
  it("blob litertlm URL", () => {
    const r = parseHfLink("https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/blob/main/gemma-4-E2B-it.litertlm");
    expect(r.filePath?.endsWith(".litertlm")).toBe(true);
  });
  it("keeps slash-containing branch names intact", () => {
    expect(parseHfLink("https://huggingface.co/acme/model/resolve/release%2Fstable/folder/model.gguf"))
      .toEqual({ repo: "acme/model", revision: "release/stable", filePath: "folder/model.gguf" });
  });
  it("rejects non-HF", () => {
    expect(() => parseHfLink("https://example.com/a/b")).toThrow(/huggingface/);
  });
});

it("encodes slash-containing revisions in the download URL", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    urls.push(String(input));
    return urls.length === 1
      ? Response.json({ gated: false })
      : Response.json([{ type: "file", path: "folder/model.gguf", size: 1000 }]);
  });

  const resolved = await resolveHfLink(
    "https://huggingface.co/acme/model/resolve/release%2Fstable/folder/model.gguf",
    8,
  );

  expect(urls[1]).toContain("/tree/release%2Fstable?");
  expect(resolved.files[0].downloadUrl)
    .toBe("https://huggingface.co/acme/model/resolve/release%2Fstable/folder/model.gguf");
});

describe("ramWarning", () => {
  it("warns too big", () => { expect(ramWarning(4e9, 4)).toMatch(/too big/); });
  it("fits small", () => { expect(ramWarning(0.27e9, 4)).toMatch(/should fit/); });
});
