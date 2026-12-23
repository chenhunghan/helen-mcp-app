import { readFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.ts";
import { createServer } from "../src/server.ts";
import { handleUpdates, updatesLink } from "../src/updates.ts";
import { ORIGIN, TestServer } from "./support/server.ts";

const workflow = readFileSync("docs/update-helen-mcp-app.yml", "utf8");
const env = (UPDATES_OFF?: string, key = "a".repeat(64)) => ({ TOKEN_ENCRYPTION_KEY: key, UPDATES_OFF }) as unknown as Env;
const get = (path: string, e: Env) => handleUpdates(new Request(ORIGIN + path), e, workflow);
const pathFor = async (e: Env) => new URL((await updatesLink(e, ORIGIN))!).pathname;

async function instructions(updates: string | null): Promise<string> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([createServer(new TestServer().env, ORIGIN, { updates }).connect(b as never), client.connect(a)]);
  return client.getInstructions() ?? "";
}

describe("the link that turns on updates", () => {
  it("isn't there while they're on", async () => {
    expect(await updatesLink(env(""), ORIGIN)).toBeNull();
    expect(await updatesLink(env(), ORIGIN)).toBeNull();
    expect(await instructions(null)).not.toContain("Automatic updates");
  });

  it("is short, one that only this server's key can make, and in the instructions", async () => {
    const link = await updatesLink(env("unknown"), ORIGIN);
    expect(link!.slice(ORIGIN.length)).toMatch(/^\/updates\/[\w-]{16}$/);
    expect(await updatesLink(env("unknown"), ORIGIN)).toBe(link);
    expect(await updatesLink(env("unknown", "b".repeat(64)), ORIGIN)).not.toBe(link);
    expect(await instructions(link)).toContain(`tell the user to open ${link} and press Commit changes`);
  });

  it("opens GitHub's editor with the workflow filled in", async () => {
    const e = env("someone/my-copy#dev");
    const res = await get(await pathFor(e), e);
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get("Location")!);
    expect(to.origin + to.pathname).toBe("https://github.com/someone/my-copy/new/dev");
    expect(to.searchParams.get("filename")).toBe(".github/workflows/update-helen-mcp-app.yml");
    expect(to.searchParams.get("value")).toContain("name: Update helen-mcp-app");
  });

  it("keeps a branch name that has a # in it", async () => {
    const e = env("someone/my-copy#fix#1");
    expect(new URL((await get(await pathFor(e), e)).headers.get("Location")!).pathname).toBe("/someone/my-copy/new/fix%231");
  });

  it("isn't found with a wrong token, or once updates are on", async () => {
    const off = env("someone/my-copy#main");
    expect((await get("/updates/AAAAAAAAAAAAAAAA", off)).status).toBe(404);
    expect((await get("/updates/", off)).status).toBe(404);
    expect((await get(await pathFor(off), env(""))).status).toBe(404);
  });
});
