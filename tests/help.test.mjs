import { describe, it, expect } from "vitest";
import { guideUrl } from "../scripts/core/help.mjs";

const mod = { url: "https://example.org/owner/module", readme: "https://example.org/owner/module#readme" };

describe("guideUrl", () => {
  it("leads to the README", () => {
    expect(guideUrl(mod, "en")).toBe("https://example.org/owner/module#readme");
    expect(guideUrl(mod)).toBe("https://example.org/owner/module#readme");
  });

  it("leads to the Portuguese guide for a Portuguese interface", () => {
    expect(guideUrl(mod, "pt-BR")).toBe("https://example.org/owner/module/blob/main/LEIAME.md");
    expect(guideUrl({ ...mod, url: "https://example.org/owner/module/" }, "pt")).toBe("https://example.org/owner/module/blob/main/LEIAME.md");
    expect(guideUrl(mod, "ptx")).toBe("https://example.org/owner/module#readme");
  });

  it("falls back to the repository, then to nothing", () => {
    expect(guideUrl({ url: "https://example.org/owner/module" }, "en")).toBe("https://example.org/owner/module");
    expect(guideUrl({ readme: "https://example.org/readme" }, "pt-BR")).toBe("https://example.org/readme");
    expect(guideUrl(null, "pt-BR")).toBe("");
    expect(guideUrl({}, "en")).toBe("");
  });
});
