/** In place of a terminal: lines from TYPED, each given when the program asks for one. */
import { EventEmitter } from "node:events";

const lines = (process.env.TYPED ?? "").match(/[^\r\u0003]*[\r\u0003]/g) ?? [];
const stdin = Object.assign(new EventEmitter(), { isTTY: true, setRawMode() {}, setEncoding() {}, resume() {}, pause() {} });
stdin.on("newListener", (event) => {
  if (event === "data") setImmediate(() => stdin.emit("data", lines.shift() ?? "\u0003"));
});
Object.defineProperty(process, "stdin", { value: stdin });
