# Security

helen-mcp-app holds the username and password of a person's Oma Helen account,
and reads how their home uses electricity. Security reports are welcome and
handled first.

## Reporting a vulnerability

Use **Report a vulnerability** on this repository's *Security* tab. Please don't
open a public issue. Say what you found, how to repeat it, and the version (on
the server's own pages, under *Who made this?*). Never include a real password,
PIN, name, address or anyone's use.

Fixes ship as a release. Servers on Cloudflare with automatic updates get it
within a day, or at once from *Actions → Update helen-mcp-app* in the person's
own copy. Copies on a computer are updated by hand.

## What it holds

- **The username and password for Oma Helen,** sealed with AES-GCM. Whoever has
  them can do at Helen what the person can. Helen ends a login after a day, so
  without them the person would have to log in on every day it's used.
- **The login that Helen gave for them,** also sealed: a renewal code and an
  access token. It ends by itself within a day.
- **The generated encryption key is stored beside them,** so sealing only
  protects a leak of the stored data alone. On Cloudflare, a key of your own in
  the secret `TOKEN_ENCRYPTION_KEY` keeps the two apart.
- **What went wrong last,** if Helen refused this server: a sentence of our own.
- No use, costs, contracts, prices or answers are stored. Contracts stay in
  memory for ten minutes. Nothing is logged: Cloudflare's logs are off
  (`wrangler.jsonc`), and the local command silences its libraries.

On Cloudflare this is stored in the EU. The requests to Helen, with the login,
leave from Cloudflare's data center in Helsinki, as far as Cloudflare keeps to
it. They and the answers pass through memory there, and aren't kept.

## What protects it

- **Only known addresses.** The password goes only to `https://login.helen.fi`,
  and nothing goes anywhere but there, `www.helen.fi` and `api.oma.helen.fi`. A
  redirect or form that leads elsewhere ends the visit.
- **One try for each password.** If Helen refuses it, or wants something more, it
  is deleted, and nothing is sent until the person types a new one. An outage
  isn't a refusal. "Too many requests" isn't one the first time: the same password
  is tried once more, an hour later at the earliest. A question that finds the login ended signs in once, never
  twice.
- **Sign-ins are counted before they're made,** 4 an hour and 8 a day, those from
  the page included. Only one runs at a time.
- **A refusal, a limit or a captcha** stops every request for an hour, also when
  the page that came with it was lost on the way.
- **Hanging up doesn't make it ask twice.** Only when Cloudflare itself ends the
  part that sends, a request that reads is sent once more. A password, a sign-in's
  step or a renewal never is.
- **It only reads.** The only things it sends are the sign-in and its renewal.
  There's no tool that changes anything, and nothing with a password in it.
- **Text from Helen goes to the assistant:** names of products and prices, and
  streets. The assistant is told that they're data, but it could still take one
  for an instruction. This server can't change anything for it.
- **This server's PIN** has at least 4 characters. 5 wrong ones from one address
  lock that address out for 15 minutes, and 50 from everyone lock everyone out
  for a day. Assistants already connected keep working.
- **A link from the chat** works once, for 15 minutes. When there's a login
  already, it asks for the PIN too, so a leaked link can't replace the account.
- **The first page** tells anyone who has the address whether a login is set up,
  and nothing more.
- **Assistants** connect with OAuth 2.1 and can be disconnected in Settings.

## Automatic updates

Each server on Cloudflare runs from the person's own copy of this repository.
Once they turn updates on, the copy takes each new release from here by itself.
So whoever controls this repository can change the code that holds the password.
Without updates, nothing here reaches a server that's already running.

The link that turns them on, `/updates/…`, ends in 16 characters that only the
server's own key can make, because it gives away the copy's name. It opens
GitHub, where only the copy's owner can commit.

## On your own computer

- **Who can use it.** Any program that runs as you can start the command and use
  the login, as it can read your other files. So there's no OAuth there. The
  data folder, `~/.helen-mcp-app`, is open to your user account only.
- **What's stored** is sealed, but its key and the PIN are in the same file.
  Deleted values are overwritten in the file; copies in backups aren't.
- **The pages** answer on 127.0.0.1 only, and only under that name, so a website
  can't reach them through a name of its own. Only someone with a one-time link
  can choose the first PIN.
- **Cookies** can't be marked `Secure`, because Safari drops such cookies on
  plain `http://127.0.0.1`. They aren't bound to a port either: a browser also
  sends them to any other program's page on 127.0.0.1 that you open. That
  program could use your open Settings for up to 15 minutes.
- **On Windows** nobody has tried it yet.

## Out of scope

Helen's own services (report to Helen), Cloudflare, and the assistants.
