# helen-mcp-app

Ask your own AI assistant about your own electricity at Helen: use, costs, prices and contract, from your Oma Helen account. You'll run it yourself, on your own computer or in your own Cloudflare account.

> **Unofficial.** It isn't made by, connected to or approved by Helen.

**There's no server yet.** So far there's only the part that talks to Oma Helen, and a probe that finds out whether signing in works. It has never been tried on a real account.

## The probe

You need [Node.js](https://nodejs.org) 22.19 or newer, and the username and password of your Oma Helen account.

```sh
npm ci
npm run probe
```

It asks for your username and password in the terminal, signs in once, and reads your contracts, use, costs and prices: about 15 requests, one at a time, in less than a minute. If Helen doesn't answer, it gives up after 20 seconds and tries one other way in. It changes nothing at Helen, and saves nothing.

What it prints is how Helen's answers are built: names of fields, kinds of values, how many and how old. Your name, addresses, use, prices, dates, numbers and codes are left out, so you can show it to someone who helps.

A wrong password is sent once and never again by itself. If Helen refuses, limits it or asks for a captcha, it stops.

## Licence

MIT. The way in to Oma Helen was first worked out by [oma-helen-cli](https://github.com/carohauta/oma-helen-cli).
