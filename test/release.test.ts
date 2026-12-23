import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("release-please", () => {
  const config = JSON.parse(read("release-please-config.json"));
  const manifest = JSON.parse(read(".release-please-manifest.json"));
  const pkg = JSON.parse(read("package.json"));

  it("releases the node package at the root", () => {
    expect(config["release-type"]).toBe("node");
    expect(Object.keys(config.packages)).toEqual(["."]);
  });

  it("tags helen-mcp-app-vX.Y.Z, which the updater downloads", () => {
    // The tag is "<package name>-v<version>"
    expect(pkg.name).toBe("helen-mcp-app");
    expect(config["include-component-in-tag"]).not.toBe(false);
    expect(read("docs/update-helen-mcp-app.yml")).toContain(`refs/tags/${pkg.name}-v$1`);
  });

  it("starts from package.json's version", () => {
    expect(manifest).toEqual({ ".": pkg.version });
  });

  // GitHub refuses workflow files from tokens without the workflow scope,
  // so a person adds this file; the check runs once it's there.
  const workflow = ".github/workflows/release-please.yml";
  it.skipIf(!existsSync(workflow))("runs only upstream", () => {
    expect(read(workflow)).toContain(
      "if: github.repository == 'chenhunghan/helen-mcp-app'",
    );
  });

  it.skipIf(!existsSync(workflow))("tells the MCP registry about a release, and runs nothing there but its tool", () => {
    const [before, registry] = read(workflow).split(/^  registry:$/m) as [string, string];
    expect(before).not.toContain("id-token");
    expect(registry).toContain("if: github.repository == 'chenhunghan/helen-mcp-app' && needs.release-please.outputs.release_created == 'true'\n");
    expect(registry).toContain("ref: ${{ needs.release-please.outputs.tag_name }}\n");
    expect(registry).toContain("permissions:\n      contents: read\n      id-token: write\n    steps:");
    expect(registry).toMatch(/\b[0-9a-f]{64} .*sha256sum --check/);
    expect(registry).not.toMatch(/secrets\.|\bnpx\b|\bnpm\b/);
  });
});

describe("server.json, for the MCP registry", () => {
  const server = JSON.parse(read("server.json"));
  const pkg = JSON.parse(read("package.json"));

  it("gets every release's version", () => {
    expect(server.name).toBe(`io.github.chenhunghan/${pkg.name}`);
    expect(server.version).toBe(pkg.version);
    expect(JSON.parse(read("release-please-config.json")).packages["."]["extra-files"]).toEqual([{ type: "json", path: "server.json", jsonpath: "$.version" }]);
  });

  // It isn't on npm, and an address would look like a server that anyone can connect to
  it("says that it's unofficial and to read Helen's terms, and leads only to the README", () => {
    expect(server.title).toMatch(/\(unofficial, self-hosted\)$/);
    expect(server.description).toMatch(/^Unofficial: .*Read Helen's terms first\.$/);
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.websiteUrl).toBe(`https://github.com/chenhunghan/${pkg.name}#readme`);
    expect(server.packages ?? server.remotes).toBeUndefined();
  });
});
