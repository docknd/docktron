import { beforeEach, expect, it, vi } from "vitest";
import {
  adaptTemplate, cosine, decryptBackup, deleteProfile, encryptBackup,
  enrolTemplate, loadProfile, mask, saveProfile, setPin, verifyPin, voicePolicy,
} from "./docktron-profile";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});

it("profile saves, loads, deletes; PIN verifies and masks", async () => {
  saveProfile({ name: "Ahmad", business: "Repairs", services: "Diagnostics", rates: "£40", hours: "9-6", preferences: "Short", voiceStyle: "Friendly", updatedAt: "" });
  expect(loadProfile().business).toBe("Repairs");
  await setPin("2468");
  expect(await verifyPin("2468")).toBe(true);
  expect(await verifyPin("0000")).toBe(false);
  expect(mask("£40", false)).toContain("locked");
  expect(mask("£40", true)).toBe("£40");
  deleteProfile();
  expect(loadProfile().name).toBe("");
});

it("encrypted backup round-trips and rejects wrong password", async () => {
  const file = await encryptBackup('{"hello":"Ahmad"}', "correct horse");
  expect(file).toContain("docktron-encrypted-backup");
  expect(file).not.toContain("Ahmad");
  expect(await decryptBackup(file, "correct horse")).toBe('{"hello":"Ahmad"}');
  await expect(decryptBackup(file, "wrong")).rejects.toThrow();
});

it("voice template, threshold and guest policy", () => {
  const template = enrolTemplate([[1, 0, 0], [0.9, 0.1, 0]]);
  expect(cosine(template, [1, 0, 0])).toBeGreaterThan(0.99);
  expect(adaptTemplate(template, [0, 1, 0], 0.5, 0.75)).toEqual(template); // no adapt on weak match
  const base = { enrolled: true, threshold: 0.75, guest: false };
  expect(voicePolicy("what's the time", { ...base, score: 0.1 }).allowed).toBe(true);
  expect(voicePolicy("call Mum", { ...base, score: 0.9 }).allowed).toBe(true);
  expect(voicePolicy("call Mum", { ...base, score: 0.4 }).allowed).toBe(false);
  expect(voicePolicy("show my notes", { ...base, score: 0.99, guest: true }).allowed).toBe(false);
  expect(voicePolicy("what's the weather", { ...base, score: 0.1, guest: true }).allowed).toBe(true);
});
