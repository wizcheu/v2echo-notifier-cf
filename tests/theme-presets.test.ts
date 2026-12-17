import { access, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ACCENT,
  getThemePreset,
  normalizeAccent,
  THEME_PRESETS,
  themeIconPath,
} from "../src/lib/theme-presets";

describe("iOS-aligned 15 theme presets & icon linkage", () => {
  it("defines all 15 official iOS theme presets in canonical order with violet as default", () => {
    expect(DEFAULT_ACCENT).toBe("violet");
    expect(THEME_PRESETS.map((p) => p.id)).toEqual([
      "violet",
      "ocean",
      "forest",
      "paper",
      "graphite",
      "scarlet",
      "tangerine",
      "lime",
      "jade",
      "cyan",
      "indigo",
      "iris",
      "sakura",
      "cocoa",
      "slate",
    ]);
    expect(getThemePreset("violet")).toMatchObject({
      id: "violet",
      label: "品牌紫",
      light: "#6C5CE7",
      dark: "#A79BFA",
    });
  });

  it("migrates legacy accent cookies and falls back safely to violet", () => {
    expect(normalizeAccent("neutral")).toBe("violet");
    expect(normalizeAccent("blue")).toBe("ocean");
    expect(normalizeAccent("green")).toBe("forest");
    expect(normalizeAccent("rose")).toBe("sakura");
    expect(normalizeAccent("orange")).toBe("tangerine");
    expect(normalizeAccent("jade")).toBe("jade");
    expect(normalizeAccent("  OCEAN ")).toBe("ocean");
    expect(normalizeAccent("unknown-theme")).toBe("violet");
    expect(normalizeAccent(null)).toBe("violet");
  });

  it("ships both light and dark 128px PNG icons for every preset and wires CSS + pre-paint theme.js", async () => {
    const [css, themeJs] = await Promise.all([
      readFile("src/styles/theme.css", "utf8"),
      readFile("public/theme.js", "utf8"),
    ]);

    for (const preset of THEME_PRESETS) {
      await access(`public/icons/themes/${preset.id}-light.png`);
      await access(`public/icons/themes/${preset.id}-dark.png`);
      expect(themeIconPath(preset.id, "light")).toContain(
        `/icons/themes/${preset.id}-light.png`,
      );
      expect(themeIconPath(preset.id, "dark")).toContain(
        `/icons/themes/${preset.id}-dark.png`,
      );
      expect(css).toContain(`--swatch-${preset.id}:`);
      expect(themeJs).toContain(`${preset.id}: 1`);
      if (preset.id !== DEFAULT_ACCENT) {
        expect(css).toContain(`:root[data-accent='${preset.id}']`);
        expect(css).toContain(`.dark[data-accent='${preset.id}']`);
      }
    }
  });
});
