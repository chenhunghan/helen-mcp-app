# helen-mcp-app: an MCP server for your electricity at Helen in Finland

[Suomeksi](README.fi.md)

Ask Claude, ChatGPT, Muse or another AI assistant about your own electricity at Helen: *"How much did we use last month?"*, *"What has it cost so far this month?"*, *"Was our price better than the exchange price?"*, *"When is electricity cheapest tomorrow?"*. helen-mcp-app is a free MCP server that connects your assistant to your own [Oma Helen](https://www.helen.fi/kirjautuminen) account. You run it yourself, in your own free Cloudflare account or on your own computer. It only reads: it can't change anything at Helen.

> **Unofficial.** It isn't made by, connected to or approved by Helen.

> **New.** Logging in and reading contracts, use, costs and prices worked on a real account in December 2026, from a computer at home. On Cloudflare, logging in and asking worked too, on one server. **There it may not work for you:** Helen could still refuse programs at Cloudflare. [More about that](#what-has-been-tried).

## Helen's terms

Everyone runs this for their own account only. Helen's [conditions of use](https://www.helen.fi/en/customer-support/private-customers/conditions/conditions-of-use-for-online-services) don't mention programs like this. But section 7 says that you have no right "to produce another work or service based on the Service or a part thereof", and section 8 lets Helen prevent use that it has reason to think is against good practice or the law.

We don't claim that Helen allows this. You use it at your own risk.

This is how it behaves:

- **It does nothing by itself.** It asks Helen only when your assistant does: when you ask something, in a routine that you've set up, or when it looks on its own initiative. Nothing keeps the login awake.
- **One request at a time,** with a pause before each new thing it asks for, and at most 60 questions an hour.
- **It says what it is:** each request names helen-mcp-app and its version, and nothing about you.
- **If Helen refuses, limits it or asks for a captcha, it stops for an hour** and says so. It never tries to get around that.

## What it can do

| You ask about | It uses |
|---|---|
| Your use by the day, week, month or year, compared with before, and the hours when you use most | `electricity_use` |
| What it cost, an estimate for this whole month, and your price against the exchange price | `electricity_cost` |
| Your contract: its prices, when it ends, how to give notice | `electricity_contract` |
| The exchange price now, today and tomorrow, and the cheapest hours in a row | `electricity_prices` |
| Whether you're logged in, or a link to log in | `electricity_account` |

The sums are made by this program, not by your assistant. An answer says what's measured, what's an estimate, and what isn't complete yet.

### What has been tried

**With a real account:** logging in with a username and password, and reading contracts, use, costs and exchange prices, in December 2026, from a computer at home. On Cloudflare, logging in and asking from an assistant, on one server, on 23 December 2026.

**Only with our own imitation of Helen:** everything else. That includes what happens when Helen refuses a password, and every kind of contract that account didn't have. If a number looks wrong, trust Oma Helen, and [tell us](https://github.com/chenhunghan/helen-mcp-app/issues), without your name, address or numbers.

**Helen could still refuse programs at Cloudflare.** If it doesn't let your server in, its page says so. Then run the same program [on your own computer](#on-your-own-computer).

## On Cloudflare

For every assistant, on the web and on your phone too. Cloudflare's free plan is enough.

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account. Cloudflare puts your own copy of this program on GitHub, and runs your server from that copy.

You also need a **username and password** for Oma Helen. If you've only logged in with your bank until now, log in at [helen.fi/kirjautuminen](https://www.helen.fi/kirjautuminen) and choose them there first.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/helen-mcp-app)

1. Press **Deploy to Cloudflare**, log in, and connect GitHub when it asks.
2. Name the repository `helen-mcp-app-deployment`, and tick **Create private Git repository**.
3. Enter **OWNER_PIN**: a new PIN that only you know, at least 4 characters. Not your Helen password. Leave everything else as it is, and press **Deploy**.
4. Open your server's address, `https://helen-mcp-app.<you>.workers.dev`. It leads you through the rest: your PIN, your login for Helen, and adding it to your assistant.
5. Your assistant opens a page on your server. Enter your PIN and press **Allow**.
6. Turn on updates: open your server's address again, then **Settings** and **Automatic updates**. GitHub opens with everything filled in. Press **Commit changes**.

That address is the only one you need. Open it again to add another assistant, or for the settings.

### Updates

Your copy looks for a new version once a day, and Cloudflare then updates your server. Your PIN, your login and your assistants stay. To update at once, open your copy on GitHub, then *Actions* → **Update helen-mcp-app** → *Run workflow*.

Whoever controls this project can then change the program that holds your Helen password. Turn updates on only if you trust that. Without them your server stays as it is, also when Helen changes something and it stops working.

### Removing it

Delete the login first: **Settings** → **Helen login** → **Delete it**. Then delete the Worker in Cloudflare, and your copy on GitHub.

## On your own computer

For assistants that run on that computer, such as Claude Desktop, Claude Code and Codex. It isn't on npm yet, so you build it yourself. You need [Node.js](https://nodejs.org) 22.19 or newer, [Git](https://git-scm.com), and a username and password for Oma Helen.

1. In a terminal, run:

   ```sh
   git clone https://github.com/chenhunghan/helen-mcp-app.git
   cd helen-mcp-app
   npm ci
   npm run build:local
   ```
2. Add it to your assistant. Write the path of the folder where you ran `git clone` instead of `/path/to`:
   - **Claude Code:** `claude mcp add --scope user electricity -- node /path/to/helen-mcp-app/dist/local/index.js`
   - **Codex:** `codex mcp add electricity -- node /path/to/helen-mcp-app/dist/local/index.js`
   - **Claude Desktop:** *Settings → Developer → Edit Config*, add this, and start Claude again:

     ```json
     {
       "mcpServers": {
         "electricity": { "command": "node", "args": ["/path/to/helen-mcp-app/dist/local/index.js"] }
       }
     }
     ```
3. Run `node dist/local/index.js setup`, or ask your assistant about your electricity and open the link it gives you. Choose a PIN for this program on that page, then log in to Helen.

`node dist/local/index.js reset` deletes the PIN and the login from the computer.

There are no automatic updates here. For a new version, run `git pull`, `npm ci` and `npm run build:local` in that folder, and start your assistant again.

## Your username and password

- You type them only on this program's own page, never in a chat.
- **They're kept, encrypted,** on your own server or computer. Helen ends a login after a day. Without them, you'd have to log in again on every day it's used.
- They're sent only to Helen, and only when your assistant asks something and the last login has ended. That's at most 4 times an hour and 8 times a day.
- **If Helen refuses them once, the password is deleted and not tried again,** so that your account can't be locked. Your assistant then gives you a link to type the new ones.
- **To delete them,** open **Settings**, then **Helen login** and **Delete it**. The login that Helen gave for them ends by itself within a day.
- Use a password that you don't use anywhere else.

## Good to know

- **What you ask about goes to your assistant's company,** as if you'd pasted it into the chat. How a home uses electricity also tells when people are there. Your name, billing address and customer number never appear in answers.
- **Today's use isn't there.** The meter's readings come about a day late.
- **The costs aren't your bill.** They're Helen's own calculation from your use, with VAT. Grid transfer (the grid company's fees and the electricity tax) isn't in them.
- **The estimate for this month** expects the other days to be like the ones already read. Exchange prices change a lot, so it can go either way.
- **Exchange prices** come with VAT, without your contract's margin and the grid's fees. Tomorrow's prices usually come at about 15.
- **Several homes?** Your assistant asks which one, by its street.
- **It can tell you without being asked.** Ask your assistant for a routine: tomorrow's cheapest hours every afternoon, or a word when you've used much more than usual. Once or twice a day is enough.
- **Forgot the PIN?** On Cloudflare, open your Worker, then **Settings** and **Variables and Secrets**, and change `OWNER_PIN`. On your computer, run `reset` and log in again.

How your data is protected is in [SECURITY.md](SECURITY.md).

## Questions and answers

### Is there an MCP server for Oma Helen?

This is one, unofficial, for your own account. Read [what Helen's terms say](#helens-terms) first, and [what has been tried](#what-has-been-tried).

### How do I ask Claude or ChatGPT about my electricity use?

When you've decided to use it, set this server up, add it to your assistant, and ask *"How much electricity did we use last month?"*. Claude Desktop, Claude Code and Codex can use it [on your own computer](#on-your-own-computer). ChatGPT, Muse, and Claude on the web or your phone need it [on Cloudflare](#on-cloudflare).

### Does it know the spot price of electricity?

Yes: Finland's exchange price now, today and tomorrow, and the cheapest hours in a row. It asks Helen for them, so it needs your login too.

## For developers

```sh
npm test            # the client, the tools and the pages, against an imitation of Helen
npm run test:built  # the Worker and the local command as built, with a real browser
npm run check && npm run lint
npm run probe       # tries your own account once; shows how the answers are built, never what's in them
npm run deploy      # to Cloudflare without a copy on GitHub; then: npx wrangler secret put OWNER_PIN
```

The tests never contact Helen. What's known about its interface, and from where, is in [docs/helen.md](docs/helen.md).

The way in to Oma Helen was first worked out by [oma-helen-cli](https://github.com/carohauta/oma-helen-cli).

## License

[MIT](LICENSE).
