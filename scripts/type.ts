/** Asks for something in the terminal. What's typed is shown only if `shown`, and never kept. */
export interface Terminal {
  input: Pick<NodeJS.ReadStream, "isTTY" | "setRawMode" | "resume" | "pause" | "setEncoding" | "on" | "off">;
  output: Pick<NodeJS.WriteStream, "write">;
}

export class Cancelled extends Error {}

export function typed({ input, output }: Terminal, question: string, shown: boolean): Promise<string> {
  output.write(question);
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.resume();
  return new Promise((resolve, reject) => {
    let text: string[] = [];
    const end = (finish: () => void) => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      output.write("\n");
      finish();
    };
    const onData = (chunk: string | Buffer) => {
      // Arrows and other keys that aren't letters come as one piece that begins with Escape
      if (String(chunk).startsWith("\u001b")) return;
      for (const c of String(chunk)) {
        if (c === "\u0003" || c === "\u0004") return end(() => reject(new Cancelled()));
        if (c === "\r" || c === "\n") return end(() => resolve(text.join("")));
        if (c === "\u007f" || c === "\b") {
          if (text.pop() !== undefined && shown) output.write("\b \b");
        } else if (c >= " ") {
          text.push(c);
          if (shown) output.write(c);
        }
      }
    };
    input.on("data", onData);
  });
}

/** On a screen of its own, which the terminal forgets: a copy of the window's text has none of it. */
export async function apart<T>({ output }: Terminal, work: () => Promise<T>): Promise<T> {
  output.write("\u001b[?1049h\u001b[H");
  try {
    return await work();
  } finally {
    output.write("\u001b[?1049l");
  }
}
