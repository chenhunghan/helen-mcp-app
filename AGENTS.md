# Instructions for agents

An MCP server for a person's own electricity at Helen, from their own Oma Helen account. It will run on their own computer and in their own Cloudflare account, with the same tools and answers. So far there's the client, an imitation of Helen, and a probe. Ask the maintainer before changing a rule.

## Never

- Contact Helen's sign-in or interface (`login.helen.fi`, `api.oma.helen.fi`, `web.oma.helen.fi`), and never ask anyone for a password, cookie or token. Only a person runs the probe, with their own account. Helen's public pages, the Internet Archive and public repositories are fine to read.
- Put anything about a real account in code, tests, docs, issues or commit messages, besides how Helen's answers are built. Everything in `test/emulator` is invented.
- Look for a way around a refusal, a limit, a captcha or an extra check, or make the `User-Agent` look like a browser. `Session` stops, and stays stopped.
- Send a password twice. A session sends it once in its life, and only to `https://login.helen.fi`.
- Change anything at Helen. The only `POST`s are the sign-in and the renewal.
- Log or print what Helen answered, or an error's own message. The probe prints only words on the lists in `src/shape.ts`: add a word when it's Helen's name for a field, and never one that could be a person's or a place's.
- Write that Helen allows this.

## How it's built

- `src/helen`: the client. It knows neither Node.js, Cloudflare nor MCP: `Send` makes one request, and everything else is passed in.
  - `session.ts`: the sign-in, renewing, one request at a time with pauses, and stopping. `saved` is all that's needed to go on later. It holds no password, and is as secret as one.
  - `answers.ts`: what's read from the answers. What isn't as we know it is an error, never an empty list.
  - `client.ts`: the questions that can be asked.
- `src/shape.ts`, `src/probe.ts`: what a person can show us of the real answers.
- `src/local`: what belongs to a computer: sending with `node:https`, typing in the terminal, the command.
- `test/emulator/helen.ts`: the imitation. Its first comment says what's guessed.
- `docs/helen.md`: who saw which fact. After a run of the probe, correct it, then the imitation, then the client.

## Work

- `npm run check`, `npm run lint`, `npm test`. `PROBE=1 npx vitest run test/probe.test.ts --reporter=default` prints the probe's text for the imitation.
- Node.js runs the TypeScript as it is: import with `.ts`, and use only syntax that can be erased.
- Tests stay on this computer (`test/support/offline.mjs`), and each rule has a test that fails without it.
- Few dependencies, exact versions, the newest MCP SDK when the server comes.
- Conventional commits.
