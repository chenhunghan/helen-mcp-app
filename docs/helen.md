# What's known about Oma Helen

Nothing here has been seen by this program on a real account yet. After a run of `npm run probe`, correct this page, `test/emulator/helen.ts` and the client, in that order. Never write whose account it was, or what was on it.

Where a fact comes from:

- **cli**: [oma-helen-cli](https://github.com/carohauta/oma-helen-cli) 1.8.0 (June 2026) and its [Home Assistant integration](https://github.com/carohauta/oma-helen-ha-integration), used by many until December 2026
- **app**: the JavaScript of web.oma.helen.fi, as the Internet Archive has it from 6 July 2026
- **page**: helen.fi's public pages, read in December 2026
- **guess**: nobody we know of has said so

## Signing in

There's no published interface. The person types a username and password. They can only choose these after signing in once with bank codes or a mobile certificate (page).

1. `POST login.helen.fi/uas/oauth2/authorization?…` with helen.fi's own client id. helen.fi's sign-in page does this in a frame, with a form that has no fields (cli; page, in the Archive's copy from 2023). The answer is, or leads to, a page with `username` and `password` (cli).
2. The form is sent to `login.helen.fi`. The answer is a page with a form that holds `code` and `state` (cli).
3. `GET www.helen.fi/authResponse?code&state` gives a page with a link to Oma Helen's login. It names an old address and version: `api.oma.helen.fi/v21/login` is the one that answers (cli; page).
4. That leads back to `login.helen.fi`, with Oma Helen's client id. It knows the person by then, and gives another form with `code` and `state` (cli).
5. `GET` its address, `api.oma.helen.fi/v20/`, with both. This sets the cookie `access-token` for `.oma.helen.fi` (cli), and probably `device-id` and one for renewing (app, guess).

Starting at step 3's `api.oma.helen.fi/v21/login` without a session gives a sign-in page too (cli). That it takes the username and password is a guess. The client tries it when step 1 leads nowhere, before any password is sent.

## Staying signed in

- `access-token` is a JWT with an end in `exp` (cli). How long it lasts isn't said anywhere.
- Since some time between February and July 2026, Oma Helen gets a new one with `POST api.oma.helen.fi/v28/refresh`: no body, the cookies, and the cookie `device-id` in the header `x-device-id`. The answer has `access_token` (app). How long that works isn't known. **It decides whether the password must be kept.**
- Without it, `api.oma.helen.fi/v21/login` gives a new token for as long as `login.helen.fi` remembers the person: 1 to 2 hours after the last use (cli).

## Reading

`GET api.oma.helen.fi/v28/…` with `Authorization: Bearer …` (cli, app). Versions change a few times a year, and old ones are switched off: v25 in February 2026, v28 since June.

| Path | What |
|---|---|
| `contract/list?include_transfer=true&update=true&include_products=true` | Contracts, old ones too, with products and prices (cli). The app waits up to 2 minutes for it. |
| `chart-data/{gsrn}/electricity?start&stop&resolution&channel` | Use in kWh, with exchange prices and weather, by `quarter`, `hour`, `day` or `month` (cli, app) |
| `chart-data/{gsrn}/electricity-costs?…` | The same for costs, in fields such as `electricity_energy_cost_vat`, `electricity_energy_fixed_cost_vat` and `electricity_transfer_cost_vat` (app) |
| `chart-data/electricity/spot-prices/daily?start&stop` | Exchange prices by the quarter (cli, app) |

Not used yet (app): `invoice/list`, `spot-prices/summary`, `electricity-status-indicator/today`, `smart-electricity/usage-distribution-summary/monthly`, `vat/electricity`.

- `channel` is `oh` for people, `osv` when Helen only brings the electricity, `yh` for companies (app, cli).
- `start` and `stop` are Finnish midnights in UTC. By the month, both are the first of a month (app).
- The newest days come late: usually a day or two, sometimes more. They're null until then (cli).
- Status 403 with the type `/problems/chart-data/no-relevant-contract` only means that there was no contract in that time. A time that's partly before the first contract works (cli).
- With `osv`, more than 1461 days in one question gives status 200, only nulls, and `missing_series` (cli, one measurement).
- A later answer can correct an earlier value (cli).

## The timeouts of December 2026

[Issue 47](https://github.com/carohauta/oma-helen-ha-integration/issues/47) of the integration, opened on 5 December: signing in has timed out since about the 1st, while a browser on the same network works. On 11 December a second person wrote that their last data was from the 8th. There's no answer from the makers, and nothing newer up to 23 December.

The error's trace says more than its text. It comes from `resolve_redirects`, so step 1's first request **was answered**, with a redirect, and the next one to `login.helen.fi` got no answer in 30 seconds. No password was sent by then.

Guesses, the likelier first:

- Something in front of `login.helen.fi` lets some programs hang. The integration says it's `python-requests`, and asks every 3 hours, longer than a login is remembered, so it signs in anew about 8 times a day. That two people lost it a week apart fits this better than a change of the sign-in for everybody.
- The page after the redirect changed in a way that a browser handles and `requests` doesn't.

If it's the first, this program may be treated the same. It says honestly what it is, and never looks like a browser to get through.

## Helen's terms

From the [conditions of use for online services](https://www.helen.fi/en/customer-support/private-customers/conditions/conditions-of-use-for-online-services), read on 23 December 2026. Neither they nor the [Finnish ones](https://www.helen.fi/asiakastuki/henkiloasiakkaat/sopimusehdot-ja-rekisteriselosteet/sahkoisten-palveluiden-kayttoehdot) mention robots, scripts or automated use.

- 3: "To use the service, the User needs an internet browser or a suitable mobile application"
- 7: "The User has no right to publish or transfer the Service or a part thereof. This applies to transfers with and without consideration and situations where the Service is made available to third parties. The User has no right to produce another work or service based on the Service or a part thereof."
- 7: no right "to commercially utilise in his own operations the Service or a part thereof, any special features of the Service or any reporting or other information that may present itself in the Service without specific advance written consent by Helen"
- 9: "The User shall be responsible for the safe keeping of his user ID and password and preventing them from ending up in the knowledge or possession of outsiders. The User shall be liable for all usage under his own IDs"
- 18: "The User shall have no right to transfer the right to use the Service or any agreement signed on the Service to a third party."

Don't write anywhere that this use is allowed.
