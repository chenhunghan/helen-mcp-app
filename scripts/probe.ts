#!/usr/bin/env node
/** `npm run probe`: tries a person's own Oma Helen account once, before anything is built on it. */
import pkg from "../package.json" with { type: "json" };
import { probe } from "../src/probe.ts";
import { sendOnce } from "../src/local/send-once.ts";
import { apart, Cancelled, typed } from "./type.ts";

const terminal = { input: process.stdin, output: process.stdout };

async function run(): Promise<boolean> {
  if (!process.stdin.isTTY) {
    console.error("Run this in a terminal window of its own, so that you can type your password there.");
    return false;
  }
  const { username, password } = await apart(terminal, async () => {
    console.log(`This signs in to Oma Helen with your own username and password, once, and reads
your contracts, use and costs. It changes nothing there and saves nothing here.
About 17 requests, one at a time. It takes half a minute, or a whole one if
Helen doesn't answer.

If the password is wrong, it isn't tried again. Type carefully.
To stop, press Ctrl and C.
`);
    const name = (await typed(terminal, "Oma Helen username: ", true)).trim();
    return { username: name, password: name && (await typed(terminal, "Password (it stays invisible): ", false)) };
  });
  if (!username || !password) {
    console.log("Nothing was typed, so nothing was sent.");
    return false;
  }
  console.log("You can show all of the text below to someone who helps. It has no names,\naddresses, amounts, numbers or codes of yours, only how Helen's answers are built.");
  return probe({ person: { username, password }, send: sendOnce, userAgent: `${pkg.name}/${pkg.version}`, print: (line) => console.log(line) });
}

try {
  if (!(await run())) process.exitCode = 1;
} catch (err) {
  // Never the error itself: it could hold what was typed
  console.error(err instanceof Cancelled ? "Stopped. Nothing was sent." : "\nStopped by a fault in this program.");
  process.exitCode = 1;
}
