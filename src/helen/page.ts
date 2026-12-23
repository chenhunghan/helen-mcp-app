/** What a sign-in page has in it: its forms and links. Never read by its words, which come in three languages. */
import { DomUtils, parseDocument } from "htmlparser2";

export interface Field {
  name: string;
  type: string;
  value: string;
}

export interface Form {
  /** Undefined when it isn't an address */
  action: URL | undefined;
  method: string;
  fields: Field[];
}

/** What F5, Imperva and Akamai write on a page that refuses, sometimes with status 200 */
const BLOCKED = /your support id is|_incapsula_resource|errors\.edgesuite\.net/i;
const CAPTCHA = /captcha|cf-turnstile|challenge-form/i;

export class Page {
  readonly url: URL;
  readonly forms: Form[];
  readonly links: URL[];
  /** There's a captcha on it, or a check of the browser */
  readonly captcha: boolean;
  /** It's the refusal of something that stands in front of the site */
  readonly blocked: boolean;

  constructor(url: URL, html: string) {
    this.url = url;
    const all = DomUtils.getElementsByTagName("*", parseDocument(html), true);
    const named = (...names: string[]) => all.filter((e) => names.includes(e.name));
    this.forms = named("form").map((form) => ({
      action: URL.parse(form.attribs["action"] || url.href, url.href) ?? undefined,
      method: (form.attribs["method"] ?? "get").toUpperCase(),
      fields: DomUtils.getElementsByTagName((name) => ["input", "select", "textarea"].includes(name), form, true).map(({ name, attribs }) => ({
        name: attribs["name"] ?? "",
        type: name === "input" ? (attribs["type"] ?? "text").toLowerCase() : name,
        value: attribs["value"] ?? "",
      })),
    }));
    this.links = named("a").flatMap((a) => URL.parse(a.attribs["href"] ?? "", url.href) ?? []);
    this.captcha = named("div", "iframe", "input", "form", "altcha-widget").some((e) => ["class", "id", "name", "src"].some((a) => CAPTCHA.test(e.attribs[a] ?? "")) || e.name === "altcha-widget");
    this.blocked = !this.forms.length && BLOCKED.test(html);
  }

  /** The form that has all these fields, filled in or to be filled in. */
  form(...names: string[]): Form | undefined {
    return this.forms.find((form) => names.every((name) => form.fields.some((f) => f.name === name)));
  }
}

export const valueOf = (form: Form, name: string): string => form.fields.find((f) => f.name === name)?.value ?? "";
