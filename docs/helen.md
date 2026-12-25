# What's known about Oma Helen

There's no published interface. This is what the code relies on, and how it's known:

- **seen**: `npm run probe` on a real account, December 2026
- **cli**: [oma-helen-cli](https://github.com/carohauta/oma-helen-cli) 1.8.0 (June 2026) and its [Home Assistant integration](https://github.com/carohauta/oma-helen-ha-integration)
- **app**: the JavaScript of web.oma.helen.fi, as the Internet Archive has it from July 2026
- **page**: helen.fi's public pages, December 2026
- **guess**: nobody we know of has said so

After a run of the probe, correct this page, then `test/emulator/helen.ts`, then the client. Never write whose account it was, or what was on it.

## Signing in

A person can choose a username and password only after signing in once with bank codes or a mobile certificate (page). The program needs those two, and does what helen.fi's own page does (seen, first worked out by cli):

1. `POST login.helen.fi/uas/oauth2/authorization?…` with helen.fi's client id leads to a page with a form: `username` and `password`.
2. The form goes to `login.helen.fi`. A page comes back with a form that holds `code` and `state`.
3. `GET www.helen.fi/authResponse?code&state` gives a page with a link to Oma Helen's login. It names an old address and version. `api.oma.helen.fi/v21/login` is the one that answers.
4. That leads to `login.helen.fi` again, with Oma Helen's client id. It knows the person by then, and gives another form with `code` and `state`.
5. `GET api.oma.helen.fi/v20/?code&state` sets the cookies `access-token`, `refresh-token` and `device-id`.

That's nine requests one after another, which took a little over five seconds (seen). The program waits a second before the password. It leaves the pages that come after it at once: they hold nothing for a person to fill in, so a browser goes on by itself (guess).

After a wrong password, the form comes again (cli). Any other page after the password is taken for an extra step, and the program stops.

Step 1 can fail: in December 2026 people wrote that [signing in times out](https://github.com/carohauta/oma-helen-ha-integration/issues/47) with the integration, though not in a browser. Nobody said why. The program had no such trouble from a home, under its own name (seen). It worked from a Cloudflare Worker too, on one server on 23 December 2026 (seen).

## Staying signed in

- `access-token` is a JWT whose `exp` is an hour ahead. Its cookie lasts 2 minutes, but the token goes in a header, so that doesn't matter (seen).
- `POST api.oma.helen.fi/v28/refresh` gives a new one, as `access_token`. It has no body: the cookies go along, and `device-id` also in the header `x-device-id` (app, seen). It sets a new `refresh-token` too.
- `refresh-token` and `device-id` last 24 hours. Renewing gives a new one of the first only (seen). So a sign-in lasts a day, however often it's renewed. That it can't go on without `device-id` is a guess.
- So the password is kept, and used again when a question comes after that. What Helen answers to a renewal it refuses isn't known: 401 is a guess.

## Reading

`GET api.oma.helen.fi/v28/…` with `Authorization: Bearer …` (seen). Versions change a few times a year, and old ones are switched off (cli).

| Path | What |
|---|---|
| `contract/list?include_transfer=true&update=true&include_products=true` | Contracts, old ones too, with products and prices. Helen's own app waits up to 2 minutes for it (app). `failed_sources` names systems that didn't answer. |
| `chart-data/{gsrn}/electricity?start&stop&resolution&channel` | Use in kWh, exchange prices and the temperature |
| `chart-data/{gsrn}/electricity-costs?…` | Costs in euros, in the same form |
| `chart-data/electricity/spot-prices/daily?start&stop` | Exchange prices by the quarter |

- `resolution` is `quarter`, `day` or `month` (seen), or `hour` (cli). For costs, `month` is the one seen.
- `channel` is `oh` for people. `osv` is for grid transfer without Helen's electricity, `yh` for companies (app, cli).
- After another company has taken over the electricity, costs for the time before are asked for with `oh`. That Helen still answers then is a guess. Use is asked for with `osv` for such a home, also for the time when Helen sold the electricity, and nobody has tried that.
- `start` and `stop` are Finnish midnights in UTC. By the month, both are the first of a month (app, seen).
- Use comes about a day late (seen), sometimes more (cli). Until then it's null. A later answer can correct an earlier one (cli).
- Quarters add up to the day (seen). By the hour, ten years in one question worked with `oh` (cli). The program asks for at most 1400 days in one, by the day: see `osv` below.
- A time that begins before the first contract is answered from the contract on (cli).
- 403 with the type `/problems/chart-data/no-relevant-contract` only means that there was no contract in that time (cli).
- With `osv`, more than 1461 days in one question gives status 200, only nulls, and `missing_series` (cli, once).

### Costs

- `electricity_energy_cost` and `electricity_energy_fixed_cost` are separate: the electricity and the monthly fees (app). Each also comes with tax, `…_vat` (seen).
- They hold nothing for grid transfer (seen with `oh`).
- Helen says that they include its margin and value added tax, and that they're calculated from use and aren't necessarily what's billed (app).
- Whether this month's fees are only for the days so far is a guess. The answer shows what Helen gives.
- `purchased_electricity_spot_prices_vat` is the average exchange price at the times when the person used electricity: by the day and the month, not by the quarter (seen; the meaning from app). `electricity_spot_prices_vat` is the plain average.

### Exchange prices

- They're without the contract's margin, with tax in `…_vat` (app). `…_hour_average` has the hour's average (seen).
- The next day's prices come at about 15 (page). What Helen answers before that is a guess. If it's an error, the program asks for today only.
- Forecasts are series of their own. The program doesn't use them.

### Contracts

- `end_date` is the first day without the contract. None means that it goes on (app).
- In `components`, `is_base_price` marks a monthly fee, `prices` holds earlier and later prices, and `status` tells a real one (`valid`) from a `prediction` (app).
- `product_subtypes` holds `spot-electricity` when the price follows the exchange (app).
- `fixed_term_end_date` is taken as the end of a fixed term (guess), `attributes.contract_renewal` as the contract that follows (app).
- An open-ended contract has [14 days' notice](https://www.helen.fi/sahko/sahkosopimus/toistaiseksi-voimassa-oleva-sahkosopimus). A fixed-term one [runs to its end](https://www.helen.fi/sahko/sahkosopimus/maaraaikainen-sahkosopimus) (page).

## Helen's terms

From the [conditions of use for online services](https://www.helen.fi/en/customer-support/private-customers/conditions/conditions-of-use-for-online-services), December 2026. Neither they nor the [Finnish ones](https://www.helen.fi/asiakastuki/henkiloasiakkaat/sopimusehdot-ja-rekisteriselosteet/sahkoisten-palveluiden-kayttoehdot) mention robots, scripts or automated use.

- 7: "The User has no right to publish or transfer the Service or a part thereof. This applies to transfers with and without consideration and situations where the Service is made available to third parties. The User has no right to produce another work or service based on the Service or a part thereof."
- 8: "Helen shall retain the right to prevent the use of the Service if it has reasonable grounds to suspect that the Service is being used to disseminate unauthorised material as detailed above or is otherwise in contravention of good practice or legislation."
- 9: "The User shall be responsible for the safe keeping of his user ID and password and preventing them from ending up in the knowledge or possession of outsiders. The User shall be liable for all usage under his own IDs"

Don't write anywhere that this use is allowed.
