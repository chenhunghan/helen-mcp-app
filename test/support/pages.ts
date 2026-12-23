/**
 * What every page must be: one question, few words, nothing technical, and
 * usable with a screen reader and a password manager (WCAG 2.2 AA). Tests
 * call `seePage` on each page they meet; with PAGES_OUT set it also saves the
 * page, so all of them can be looked at together.
 */
import { appendFileSync } from "node:fs";

const TECHNICAL = /\b(OWNER_\w+|TOKEN_\w+|OAuth|MCP|Workers?|Cloudflare|secrets?|tokens?|encrypt\w*|deploy\w*|endpoint|session|URL|client|callback|authoriz\w*|istun\w*|salaisuu\w*)\b/i;

export interface PageRules {
  technical?: boolean;
  words?: number;
}

export function pageProblems(html: string, o: PageRules = {}): string[] {
  const problems: string[] = [];
  const body = html.replace(/<head>[\s\S]*?<\/head>|<script>[\s\S]*?<\/script>|<option[\s\S]*?<\/option>/g, "");
  // An opened answer may be longer, and a <b> or a bubble may quote another app's button or an address
  const shown = body.replace(/<\/summary>[\s\S]*?<\/details>/g, "</summary></details>");
  const words = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&\w+;|&#\d+;/g, "'").split(/\s+/).filter((w) => /\p{L}|\d/u.test(w));
  const count = words(shown).length;
  const most = o.words ?? 40;
  if (count > most) problems.push(`${count} words, at most ${most}`);
  const found = TECHNICAL.exec(words(shown.replace(/<b>[\s\S]*?<\/b>|<p class="say">[\s\S]*?<\/p>/g, " ")).join(" "));
  if (found && !o.technical) problems.push(`technical word: ${found[0]}`);
  // A person needs the server's plain address only: the rest is links and buttons
  const path = /(?:^|\s)\/[a-z]+/.exec(words(shown.replace(/<p class="say">[\s\S]*?<\/p>/g, " ")).join(" "));
  if (path) problems.push(`an address to type: ${path[0].trim()}`);
  // Not in the random ids of links and forms, which can hold any letters
  if (/undefined|\[object|null\b|NaN/.test(body.replace(/[\w%.-]{20,}/g, ""))) problems.push("a value that isn't there");
  if ((body.match(/<h1>/g) ?? []).length !== 1) problems.push("needs exactly one heading");
  if ((body.match(/class="go"/g) ?? []).length > 1) problems.push("more than one main button");
  const fields = shown.match(/<(input|select) (?![^>]*(?:type="hidden"|aria-hidden))/g) ?? [];
  if (fields.length > 2 || (fields.length > 1 && fields.some((f) => f.includes("select")))) problems.push("too many fields");
  if (/type="checkbox"|type="radio"/.test(body)) problems.push("a tick box: ask it as its own question");
  for (const form of body.match(/<form[\s\S]*?<\/form>/g) ?? []) {
    const inputs = (form.match(/<(input|select) [^>]*>/g) ?? []).filter((i) => !/type="hidden"/.test(i));
    const secret = inputs.some((i) => /type="password"/.test(i));
    for (const i of inputs) {
      const id = / id="([^"]+)"/.exec(i)?.[1];
      if (!/aria-hidden/.test(i) && !(id && form.includes(`<label for="${id}">`))) problems.push(`a field without a label: ${i}`);
      if (!/autocomplete="[^"]+"/.test(i)) problems.push(`a field that doesn't say what it is (autocomplete): ${i}`);
      if (/type="password"/.test(i) && /autocomplete="off"|1p-ignore|op-ignore|lpignore/.test(i)) problems.push("a password field that keeps password managers out");
      if (/type="password"/.test(i) && / value="[^"]/.test(i)) problems.push("a PIN sent back to the browser");
      if (/autofocus/.test(i) && !/aria-invalid/.test(i)) problems.push("autofocus skips the question for a screen reader, except on a wrong field");
    }
    if (secret && !/autocomplete="username"/.test(form)) problems.push("a password without its user name: use whose()");
    // Password managers press a button by themselves after filling in: there must be only one, and it can't be the wrong one
    if (secret && (form.match(/<button/g) ?? []).length !== 1) problems.push("a form with a password needs exactly one button");
    if (secret && !/method="post"/.test(form)) problems.push("a form with a password must post");
  }
  if (/http-equiv="refresh" content="(?!0;)/.test(html)) problems.push("a page that moves on after a wait");
  if (/class="error"/.test(body) && !/role="alert"/.test(body)) problems.push("an error that isn't read out: use page({ error })");
  return problems;
}

/** `flow` and `step` name the page in the review: "Connect", "1 PIN". */
export async function seePage(res: Response, flow: string, step: string, o: PageRules = {}): Promise<string> {
  const html = await res.clone().text();
  if (process.env["PAGES_OUT"]) appendFileSync(process.env["PAGES_OUT"], `${JSON.stringify({ flow, step, status: res.status, html })}\n`);
  const problems = pageProblems(html, o);
  if (problems.length) throw new Error(`"${flow}: ${step}" ${problems.join("; ")}`);
  return html;
}

const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]!);
export const headingOf = (html: string): string => decode(/<h1>(.*?)<\/h1>/.exec(html)?.[1] ?? "");

/** A browser that knows forms and cookies, on pages that a function answers. */
export class Visitor {
  html = "";
  status = 0;
  private cookies = new Map<string, string>();
  private at = "";

  constructor(
    private pages: (request: Request) => Promise<Response>,
    readonly origin: string,
    readonly language: string,
    private look?: (res: Response) => Promise<unknown>,
  ) {}

  get heading(): string {
    return headingOf(this.html);
  }

  /** Whether the page says this. */
  says(text: string): boolean {
    return decode(this.html).includes(text);
  }

  async open(path: string, init: RequestInit = {}): Promise<this> {
    const url = new URL(path, this.origin + this.at);
    const headers = new Headers(init.headers);
    headers.set("Accept-Language", this.language);
    if (this.cookies.size) headers.set("Cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await this.pages(new Request(url, { ...init, headers }));
    for (const line of res.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
      if (/Max-Age=0/.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    if (res.status === 303) return this.open(res.headers.get("Location")!);
    this.at = url.pathname + url.search;
    this.status = res.status;
    await this.look?.(res);
    this.html = await res.text();
    return this;
  }

  /** Presses the link that says this. */
  async follow(text: string): Promise<this> {
    return this.open(this.linkTo(text));
  }

  /** Where the link that says this goes. */
  linkTo(text: string): string {
    const links = [...this.html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
    const link = links.find(([, , inside]) => decode(inside!.replace(/<small>[\s\S]*?<\/small>|<[^>]+>/g, "")).trim() === text);
    if (!link) throw new Error(`No link "${text}" on "${this.heading}"`);
    return decode(link[1]!);
  }

  /** Sends the form that has all of these fields, or one of its buttons, as the page has it. */
  async send(fields: Record<string, string>): Promise<this> {
    const names = Object.keys(fields);
    const form = (this.html.match(/<form[\s\S]*?<\/form>/g) ?? []).find((f) => names.every((n) => f.includes(`name="${n}"`)));
    if (!form) throw new Error(`No form with ${names.join(", ")} on "${this.heading}"`);
    const data = new URLSearchParams();
    for (const input of form.match(/<input [^>]*>/g) ?? []) {
      const get = (a: string) => decode(new RegExp(` ${a}="([^"]*)"`).exec(input)?.[1] ?? "");
      data.set(get("name"), get("value"));
    }
    for (const [k, v] of Object.entries(fields)) data.set(k, v);
    const action = decode(/ action="([^"]*)"/.exec(form)?.[1] ?? this.at);
    return this.open(action, { method: "POST", body: data, headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: this.origin } });
  }
}
