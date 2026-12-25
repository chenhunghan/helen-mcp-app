# helen-mcp-app

A self-hosted MCP server for a person's own electricity at Helen, from their own
Oma Helen account. It runs the same on a Cloudflare Worker and on the owner's
computer. The READMEs are written for people who don't program, in English and
Finnish: change both.

## Commands

- `npm run check`, `npm run lint`
- `npm test`: the client, desk, vault, tools, pages and local parts (seconds)
- `npm run test:built`: the Worker in Miniflare with Chromium, and the built
  local command (a minute; the first time: `npx playwright install chromium`)
- `npm run build:local`: the local command, `dist/local/index.js`
- `npm run probe`: a person's own account, once. Never run it for them.
  `PROBE=1 npx vitest run test/probe.test.ts --reporter=default` prints what it
  says about the imitation.
- `SIZES=1 npx vitest run test/server.test.ts` prints how long the answers are.

## Rules

- **Never contact Helen's sign-in or interface** (`login.helen.fi`,
  `api.oma.helen.fi`, `web.oma.helen.fi`), and never ask anyone for a password,
  cookie or token. Tests use `test/emulator/` and stay on this computer. Helen's
  public pages, the Internet Archive and public repositories are fine to read,
  under this program's own name.
- Everything here is public: nothing about a real account in code, tests, docs,
  commits or issues, besides how Helen's answers are built. Everything in
  `test/emulator` is invented.
- The server does nothing by itself: no background work, no keep-alive, no
  schedule, no alarms. A call from an assistant, also from a routine, is a
  person's use. The tools only read, so assistants are told to use them on
  their own initiative (`src/server.ts`, `src/muse.ts`). One request at a time,
  with pauses. Only where a browser goes on by itself (a redirect, the
  sign-in's pages after the password) is there none.
- If Helen refuses, limits, shows a captcha or an unknown step: stop and say so.
  Never look for a way around it, and never make the `User-Agent` look like a
  browser.
- On Cloudflare, requests to Helen leave from the Worker's `fetch` handler, which
  `placement` runs in Finland; it doesn't apply to Durable Objects. The object
  decides what is asked and when, and hands each exchange back (`src/relay.ts`).
  Every call that may ask Helen goes through `visit()` there. It's where the
  customers are, not a way around a refusal: that still stops everything for an
  hour. A login or a renewal that was on its way when the handler ended is never
  sent again; what's only read is, once. An assistant or a browser that hangs up
  doesn't end the handler before the answer is there (`waitUntil`).
- A no is one as soon as it begins, also when its page breaks off or is lost with
  the handler (`refuses` in `src/helen/send.ts`). Only a 403's page can soften it.
- **A password is sent once.** A `Session` sends it once in its life, only to
  `https://login.helen.fi`. The desk uses the kept one only when the renewal has
  ended or was refused. If Helen refuses it, or wants something more after it,
  the kept password is deleted (`Vault.refuseLogin`). No answer isn't a refusal.
  Nor is a 429 the first time (`Vault.limitedOnce`): one more try, after the
  hour's pause.
- A sign-in is counted before it's made (`LIMITS`). It's given back only if
  Helen never answered and no password went out.
- Change nothing at Helen. The only `POST`s are the sign-in and the renewal.
- Never log or print what Helen answered, or an error's own message: it could
  hold an address or a name. The probe prints only words on the lists in
  `src/shape.ts`: add one when it's Helen's name for a field, never one that
  could be a person's or a place's.
- What isn't as we know it is an error, never an empty list or a zero
  (`src/helen/answers.ts`). A day without a reading isn't counted, and the
  answer says so.
- The sums are made here, not by the assistant. An answer says what's estimated,
  what isn't complete, whether VAT is in it, and that grid transfer isn't in the
  costs. Days are Finland's, also those of 23 and 25 hours.
- No name, meter number, customer number, billing address or postcode in an
  answer: `SECRET` in the emulator, and a test that looks for each.
- Keep answers and tool descriptions short: there are tests for their size.
- Don't write anywhere that Helen allows this.
- `src/helen/` knows neither MCP, Cloudflare nor Node.
- `src/local/` never imports `src/index.ts` or the OAuth library. The local
  server writes nothing to stdout or stderr: stdout belongs to MCP.
- Pages: one question per screen, few words, WCAG 2.2 AA. All text is in
  `src/words.ts`, in every language. A new page goes through `seePage`.
- A pressed button says that its answer is on its way (`BUSY_SCRIPT` in
  `src/html.ts`, on every page with a form). One that asks Helen has words of
  its own: `takesLong`. The script is the same in every language, allowed by a
  hash beside it, and every form must work without it.
- A person needs only the server's plain address. `/` leads to the PIN and the
  login while there's no login that Helen takes, and then to adding the server
  to an assistant. Nobody types a path, on a page or in the READMEs.
- This server's PIN may be 4 characters; never require more than 6.
- A test for a rule must fail when the rule's code is taken out. Try it.
- Tests wait for a result, never for a time. The browser in them has no way out
  of this computer (`--host-resolver-rules`).
- Node.js runs `scripts/probe.ts` as it is, so what it imports uses only
  TypeScript that can be erased.
- Few dependencies, exact versions, the newest MCP SDK.
- Conventional commits. Never rename the bindings or the Durable Object class.

## Where things are

- `src/helen/`: the client. `session.ts` is the sign-in, renewing, pauses and
  stopping; `answers.ts` reads what Helen says; `client.ts` is what can be asked.
- `src/questions.ts`: from a question to the words of its answer.
  `src/periods.ts` is the days, `src/homes.ts` which contract is where.
- `src/desk.ts`: one question at a time, and when to sign in.
  `src/vault.ts`: everything that's kept, sealed. Both run in one Durable
  Object, on a computer through `src/local/objects.ts`.
- `src/server.ts`: the tools. `src/signin.ts`, `src/landing.ts`,
  `src/settings.ts`: the pages.
- `docs/helen.md`: what's known about Helen's interface, and from where. After a
  run of the probe, correct it, then the emulator, then the client.

## To be found

- `server.json` is the entry in the official MCP registry, which other lists
  copy. The job `registry` in the release workflow sends it at each release
  (GitHub's sign-in, no token). It leads only to the README: the program isn't
  on npm, and an address in it would look like a hosted server. Keep the pointer
  to Helen's terms in its description. An entry can be hidden, never erased.
- `glama.json` lets the owner claim the Glama listing. The READMEs' first lines
  and questions use the words people search for. Claim nothing there that isn't
  true.

## Releases and people's copies

- This repository is public and deploys nothing. The Deploy to Cloudflare button
  makes each person a private copy on GitHub, `helen-mcp-app-deployment`, which
  Cloudflare builds from with `npm run deploy`.
- release-please opens a release pull request from the commits on `main`.
  Merging it tags `helen-mcp-app-vX.Y.Z`. Copies look for that once a day and
  put it on their own `main`, so a release reaches people's servers by itself.
- The button leaves `.github/` out. So the update workflow is also in `docs/`:
  change both together. The build sets `UPDATES_OFF` while a copy lacks it, and
  then the server's instructions and Settings link to `/updates/…`, which opens
  GitHub's editor with it filled in.
- A copy's workflow never updates itself. What may have to change belongs in
  `scripts/`, which comes with each release.
- Cloudflare writes the Worker's name and resource ids into a copy's
  `wrangler.jsonc`. The new release's `scripts/merge-wrangler.mjs` merges it.
  Change that file rarely, and add no `vars`: the Deploy form asks for each.
- Never add a script called `build`: Cloudflare runs it before each deploy.
