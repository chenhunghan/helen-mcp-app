/** The cookies of one sign-in. They're only taken from Helen's sites, and only go back to them. */
export interface Cookie {
  name: string;
  value: string;
  host: string;
  /** Hosts below that one get it too */
  below: boolean;
  path: string;
  /** Milliseconds. Without it, Helen gave no time. */
  expires?: number;
}

/** Never a wider one, such as "fi" */
const OURS = ["helen.fi", "omahelen.fi"];

const under = (host: string, parent: string): boolean => host === parent || host.endsWith(`.${parent}`);

export class Jar {
  #cookies: Cookie[];

  constructor(saved: readonly Cookie[] = []) {
    this.#cookies = [...saved];
  }

  /** Keeps what an answer set, and returns it. */
  take(url: URL, lines: readonly string[], now: number): Cookie[] {
    const taken: Cookie[] = [];
    for (const line of lines) {
      const [pair = "", ...rest] = line.split(";");
      const cut = pair.indexOf("=");
      if (cut < 1) continue;
      const attributes = new Map(
        rest.map((attribute) => {
          const [name = "", ...value] = attribute.split("=");
          return [name.trim().toLowerCase(), value.join("=").trim()] as const;
        }),
      );
      const domain = (attributes.get("domain") ?? "").replace(/^\./, "").toLowerCase();
      if (domain && !(under(url.hostname, domain) && OURS.some((ours) => under(domain, ours)))) continue;
      const path = attributes.get("path") ?? "";
      const maxAge = attributes.get("max-age");
      const expires = maxAge ? now + Number(maxAge) * 1000 : Date.parse(attributes.get("expires") ?? "");
      const cookie: Cookie = {
        name: pair.slice(0, cut).trim(),
        value: pair.slice(cut + 1).trim(),
        host: domain || url.hostname,
        below: domain !== "",
        path: path.startsWith("/") ? path : url.pathname.slice(0, Math.max(1, url.pathname.lastIndexOf("/"))),
        ...(!Number.isNaN(expires) && { expires }),
      };
      this.#cookies = this.#cookies.filter((c) => !(c.name === cookie.name && c.host === cookie.host && c.path === cookie.path));
      if (Number.isNaN(expires) || expires > now) {
        this.#cookies.push(cookie);
        taken.push(cookie);
      }
    }
    return taken;
  }

  /** What a host may get */
  for(url: URL): Cookie[] {
    return this.#cookies.filter((c) => (c.below ? under(url.hostname, c.host) : url.hostname === c.host));
  }

  /** The Cookie header for an address, or nothing. */
  header(url: URL, now: number): string {
    return this.for(url)
      .filter((c) => c.path === "/" || url.pathname === c.path || url.pathname.startsWith(c.path.endsWith("/") ? c.path : `${c.path}/`))
      .filter((c) => c.expires === undefined || c.expires > now)
      .sort((a, b) => b.path.length - a.path.length)
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }

  value(name: string, now: number): string | undefined {
    return this.#cookies.find((c) => c.name === name && (c.expires === undefined || c.expires > now))?.value;
  }

  drop(name: string): void {
    this.#cookies = this.#cookies.filter((c) => c.name !== name);
  }
}
