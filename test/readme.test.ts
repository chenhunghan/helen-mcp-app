import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIMITS } from "../src/vault.ts";
import { wordsIn } from "../src/words.ts";

describe.each([["README.md", "en"], ["README.fi.md", "fi"]] as const)("%s", (file, language) => {
  const text = readFileSync(file, "utf8");
  const w = wordsIn(language);
  const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);

  it("has the Deploy to Cloudflare button for this repository", () => {
    expect(links).toContain("https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/helen-mcp-app");
  });

  it("links only to files and headings that are there", () => {
    const headings = [...text.matchAll(/^#+ (.+)$/gm)].map((m) => `#${m[1]!.toLowerCase().replace(/[^\p{L}\d -]/gu, "").replaceAll(" ", "-")}`);
    for (const link of links.filter((l) => !l.startsWith("https://"))) {
      if (link.startsWith("#")) expect(headings).toContain(link);
      else expect(existsSync(link), link).toBe(true);
    }
  });

  it("names the pages and buttons as they are", () => {
    for (const name of [w.settings, w.updates, w.helenLogin, w.deleteIt]) expect(text).toContain(`**${name}**`);
    expect(text).toContain(`**${w.allow}**`);
    expect(text).toMatch(new RegExp(`OWNER_PIN\\*\\*.*${LIMITS.minPinLength} (characters|merkkiä)`));
  });

  it("needs only the server's plain address, and no path to type", () => {
    expect(text).toMatch(/`https:\/\/helen-mcp-app\.<[^>]+>\.workers\.dev`/);
    expect(text).not.toMatch(/workers\.dev\/|(?:^|[\s`("])\/(?:settings|signin|setup|helen|login|mcp|authorize|updates)\b/m);
  });

  it("says before the first heading that it's unofficial and what may not work", () => {
    const top = text.slice(0, text.indexOf("\n## "));
    expect(top).toMatch(/Unofficial|Epävirallinen/);
    expect(top).toMatch(/may not work|eivät ehkä toimi/);
  });

  it("says that the password is kept, and that the terms don't allow this", () => {
    expect(text).toMatch(/kept, encrypted|säilytetään salattuina/);
    expect(text).toMatch(/We don't claim that Helen allows this|Emme väitä, että Helen sallii tämän/);
  });
});
