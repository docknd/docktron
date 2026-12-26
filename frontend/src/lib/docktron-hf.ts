// Hugging Face paste-a-link model resolver (Docktron final).
// Accepts: repo URL, owner/repo, blob/resolve/tree file URLs, hf.co short host.
// Uses HF API: /api/models/{repo} (gated flag) + /api/models/{repo}/tree/{rev}?recursive=true
// (per-file size + lfs.oid = SHA-256). Download URL: /{repo}/resolve/{rev}/{path}.
import { nativeInvoke, EXTRA_PLUGIN } from "./docktron-native";

export interface HfFile {
  path: string; fileName: string; engine: "GGUF" | "LiteRT-LM";
  sizeBytes: number; sha256?: string; downloadUrl: string;
  ramWarning: string;
}
export interface HfRepo { repo: string; revision: string; gated: boolean; files: HfFile[] }

export function parseHfLink(input: string): { repo: string; revision: string; filePath?: string } {
  const raw = input.trim();
  if (!raw) throw new Error("Paste a Hugging Face link first.");
  // owner/repo shorthand
  if (/^[\w.-]+\/[\w.-]+$/.test(raw)) return { repo: raw, revision: "main" };
  let u: URL;
  try { u = new URL(raw.startsWith("http") ? raw : `https://${raw}`); }
  catch { throw new Error("That does not look like a Hugging Face link."); }
  if (!/(^|\.)huggingface\.co$/.test(u.hostname) && u.hostname !== "hf.co")
    throw new Error("Only huggingface.co links work here. For a direct .gguf/.litertlm link use Custom link below.");
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "models") parts.shift();
  if (parts.length < 2) throw new Error("Link needs a model repo, like huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF");
  const repo = `${parts[0]}/${parts[1]}`;
  const kind = parts[2];
  if ((kind === "resolve" || kind === "blob" || kind === "tree") && parts[3]) {
    const revision = parts[3];
    const filePath = parts.slice(4).join("/") || undefined;
    return { repo, revision, filePath: kind === "tree" ? undefined : filePath };
  }
  return { repo, revision: "main" };
}

export function ramWarning(sizeBytes: number, deviceRamGb: number): string {
  const gb = sizeBytes / 1e9;
  const need = gb * 1.35 + 0.6; // weights + KV cache + app headroom, rough guide
  if (need > deviceRamGb) return `⚠ ${(gb).toFixed(2)} GB file — likely too big for ${deviceRamGb} GB RAM. Pick a smaller quant.`;
  if (need > deviceRamGb * 0.7) return `${(gb).toFixed(2)} GB file — tight on ${deviceRamGb} GB RAM, close other apps.`;
  return `${(gb).toFixed(2)} GB file — should fit ${deviceRamGb} GB RAM.`;
}

interface TreeEntry { type: string; path: string; size?: number; lfs?: { oid?: string; size?: number } }

export async function resolveHfLink(input: string, deviceRamGb: number, token = ""): Promise<HfRepo> {
  const { repo, revision, filePath } = parseHfLink(input);
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const infoRes = await fetch(`https://huggingface.co/api/models/${repo}`, { headers });
  if (infoRes.status === 401 || infoRes.status === 403)
    throw new Error("This model is gated/private. Accept its licence on Hugging Face, paste your HF token below, then check again.");
  if (!infoRes.ok) throw new Error(`Hugging Face said ${infoRes.status} for ${repo}. Check the link.`);
  const info = (await infoRes.json()) as { gated?: boolean | string };
  const treeRes = await fetch(
    `https://huggingface.co/api/models/${repo}/tree/${encodeURIComponent(revision)}?recursive=true`, { headers });
  if (treeRes.status === 401 || treeRes.status === 403)
    throw new Error("This model is gated/private. Accept its licence on Hugging Face, paste your HF token below, then check again.");
  if (!treeRes.ok) throw new Error(`Could not list files in ${repo} (${treeRes.status}).`);
  const tree = (await treeRes.json()) as TreeEntry[];
  const files: HfFile[] = tree
    .filter((e) => e.type === "file" && /\.(gguf|litertlm)$/i.test(e.path))
    .filter((e) => !filePath || e.path === filePath)
    .map((e) => {
      const sizeBytes = e.lfs?.size ?? e.size ?? 0;
      return {
        path: e.path,
        fileName: e.path.split("/").pop() ?? e.path,
        engine: /\.gguf$/i.test(e.path) ? "GGUF" as const : "LiteRT-LM" as const,
        sizeBytes,
        sha256: e.lfs?.oid,
        downloadUrl: `https://huggingface.co/${repo}/resolve/${revision.split("/").map(encodeURIComponent).join("%2F")}/${e.path.split("/").map(encodeURIComponent).join("/")}`,
        ramWarning: ramWarning(sizeBytes, deviceRamGb),
      };
    })
    .sort((a, b) => a.sizeBytes - b.sizeBytes);
  if (!files.length)
    throw new Error(filePath
      ? "That file is not a .gguf or .litertlm model."
      : `No .gguf or .litertlm files in ${repo}. Pick a GGUF or LiteRT-LM repo.`);
  return { repo, revision, gated: !!info.gated, files };
}

/** HF token lives in the Android Keystore vault (docktronextra), never localStorage. */
export async function saveHfToken(token: string): Promise<void> {
  await nativeInvoke(`${EXTRA_PLUGIN}|vaultSet`, { key: "hf_token", value: token.trim() });
}
export async function loadHfToken(): Promise<string> {
  try {
    const r = await nativeInvoke<{ value?: string }>(`${EXTRA_PLUGIN}|vaultGet`, { key: "hf_token" });
    return r?.value ?? "";
  } catch { return ""; }
}
