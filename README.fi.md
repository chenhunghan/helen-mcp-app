# helen-mcp-app: MCP-palvelin Oma Helenin sähkötiedoille

[In English](README.md)

Kysy Claudelta, ChatGPT:ltä, Muselta tai muulta tekoälyavustajalta omasta sähköstäsi: *"Paljonko käytimme viime kuussa?"*, *"Mitä sähkö on maksanut tässä kuussa?"*, *"Oliko hintamme parempi kuin pörssihinta?"*, *"Milloin sähkö on huomenna halvinta?"*. helen-mcp-app on maksuton MCP-palvelin, joka yhdistää avustajasi omaan [Oma Helen](https://www.helen.fi/kirjautuminen) -tiliisi. Käytät ohjelmaa itse, joko omalla maksuttomalla Cloudflare-tililläsi tai omalla tietokoneellasi. Se vain lukee: se ei voi muuttaa Helenillä mitään.

> **Epävirallinen.** Ohjelma ei ole Helenin tekemä, hyväksymä tai siihen yhteydessä.

> **Uusi.** Kirjautuminen sekä sopimusten, kulutuksen, kustannusten ja hintojen lukeminen toimivat oikealla tilillä joulukuussa 2026, kotona olevalta tietokoneelta. Kirjautuminen ja kysyminen toimivat myös Cloudflaressa, yhdellä palvelimella. **Sinulla ne eivät ehkä toimi siellä:** Helen voi silti estää Cloudflaressa olevat ohjelmat. [Lue lisää](#mitä-on-kokeiltu).

## Helenin ehdot

Jokainen käyttää ohjelmaa vain omaan tiliinsä. Helenin [käyttöehdoissa](https://www.helen.fi/asiakastuki/henkiloasiakkaat/sopimusehdot-ja-rekisteriselosteet/sahkoisten-palveluiden-kayttoehdot) ei puhuta tällaisista ohjelmista. Kohdassa 7 kuitenkin sanotaan: "Käyttäjällä ei ole oikeutta muodostaa Palvelusta tai sen osasta toista teosta tai toista palvelua." Kohdan 8 mukaan Helen voi estää käytön, jonka se perustellusti epäilee olevan hyvän tavan tai lain vastaista.

Emme väitä, että Helen sallii tämän. Käytät ohjelmaa omalla vastuullasi.

Ohjelma toimii näin:

- **Se ei tee mitään itsestään.** Se kysyy Heleniltä jotakin vain, kun avustajasi kysyy: kun sinä kysyt, ajastetussa tehtävässä, jonka olet itse ottanut käyttöön, tai kun avustaja katsoo oma-aloitteisesti. Se ei pidä kirjautumista yllä.
- **Yksi pyyntö kerrallaan,** tauko ennen jokaista uutta asiaa, ja enintään 60 kysymystä tunnissa.
- **Se kertoo, mikä se on:** jokaisessa pyynnössä on ohjelman nimi ja versio, mutta ei mitään sinusta.
- **Jos Helen estää sen, rajoittaa sitä tai pyytää todistamaan, ettet ole robotti, se pysähtyy tunniksi** ja kertoo siitä. Se ei koskaan yritä kiertää estoa.

## Mitä se osaa

| Kysyt | Se käyttää |
|---|---|
| Kulutuksesi päivittäin, viikoittain, kuukausittain tai vuosittain, verrattuna aiempaan, ja tunnit, jolloin kulutat eniten | `electricity_use` |
| Mitä sähkö maksoi, arvio koko kuukaudesta ja hintasi verrattuna pörssihintaan | `electricity_cost` |
| Sopimuksesi: hinnat, päättyminen ja irtisanominen | `electricity_contract` |
| Pörssihinta nyt, tänään ja huomenna, ja halvimmat peräkkäiset tunnit | `electricity_prices` |
| Oletko kirjautunut, tai linkki kirjautumiseen | `electricity_account` |

Laskut tekee tämä ohjelma, ei avustajasi. Vastaus kertoo, mikä on mitattu, mikä on arvio ja mikä on vielä kesken. Työkalut vastaavat englanniksi, ja avustajasi kertoo asian suomeksi.

### Mitä on kokeiltu

**Oikealla tilillä:** kirjautuminen käyttäjätunnuksella ja salasanalla sekä sopimusten, kulutuksen, kustannusten ja pörssihintojen lukeminen, joulukuussa 2026, kotona olevalta tietokoneelta. Cloudflaressa kirjautuminen ja kysyminen avustajalta, yhdellä palvelimella, 23.12.2026.

**Vain omalla Helenin jäljitelmällämme:** kaikki muu. Siis myös se, mitä tapahtuu, kun Helen ei hyväksy salasanaa, ja kaikki sellaiset sopimukset, joita sillä tilillä ei ollut. Jos jokin luku näyttää väärältä, luota Oma Heleniin ja [kerro meille](https://github.com/chenhunghan/helen-mcp-app/issues), mutta ilman nimeäsi, osoitettasi tai numeroitasi.

**Helen voi silti estää Cloudflaressa olevat ohjelmat.** Jos se ei päästä palvelintasi sisään, sen sivu kertoo siitä. Käytä silloin samaa ohjelmaa [omalla tietokoneellasi](#omalla-tietokoneella).

## Cloudflaressa

Kaikille avustajille, myös verkossa ja puhelimessa. Cloudflaren maksuton taso riittää.

Tarvitset maksuttoman [Cloudflare](https://dash.cloudflare.com/sign-up)-tilin ja maksuttoman [GitHub](https://github.com/signup)-tilin. Cloudflare tekee GitHubiin oman kopiosi tästä ohjelmasta, ja palvelimesi toimii siitä.

Tarvitset myös Oma Helenin **käyttäjätunnuksen ja salasanan**. Jos olet tähän asti kirjautunut vain pankkitunnuksilla, kirjaudu ensin osoitteessa [helen.fi/kirjautuminen](https://www.helen.fi/kirjautuminen) ja valitse ne siellä.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/helen-mcp-app)

1. Paina **Deploy to Cloudflare**, kirjaudu sisään ja yhdistä GitHub, kun sivu pyytää.
2. Anna kopion (repository) nimeksi `helen-mcp-app-deployment` ja valitse **Create private Git repository**.
3. Kirjoita kohtaan **OWNER_PIN** uusi PIN-koodi, jonka vain sinä tiedät, vähintään 4 merkkiä. Ei Helenin salasanaasi. Jätä kaikki muu ennalleen ja paina **Deploy**.
4. Avaa palvelimesi osoite, `https://helen-mcp-app.<sinä>.workers.dev`. Se vie sinut loppuun asti: PIN-koodisi, kirjautuminen Heleniin ja lisääminen avustajaasi.
5. Avustajasi avaa sivun palvelimellasi. Anna PIN-koodisi ja paina **Salli**.
6. Ota päivitykset käyttöön: avaa palvelimesi osoite uudelleen, sitten **Asetukset** ja **Automaattiset päivitykset**. GitHub avautuu valmiiksi täytettynä. Paina **Commit changes**.

Muuta osoitetta et tarvitse. Avaa se uudelleen, kun haluat lisätä toisen avustajan tai muuttaa asetuksia.

### Päivitykset

Kopiosi katsoo kerran päivässä, onko uutta versiota, ja Cloudflare päivittää sitten palvelimesi. PIN-koodisi, kirjautumisesi ja avustajasi säilyvät. Jos haluat päivittää heti, avaa kopiosi GitHubissa ja sitten *Actions* → **Update helen-mcp-app** → *Run workflow*.

Se, joka hallitsee tätä projektia, voi silloin muuttaa ohjelmaa, jolla on Helenin salasanasi. Ota päivitykset käyttöön vain, jos luotat siihen. Ilman niitä palvelimesi pysyy sellaisena kuin se on, myös silloin, kun Helen muuttaa jotakin ja ohjelma lakkaa toimimasta.

### Poistaminen

Poista ensin kirjautuminen: **Asetukset** → **Helen-kirjautuminen** → **Poista se**. Poista sitten Worker Cloudflaresta ja kopiosi GitHubista.

## Omalla tietokoneella

Avustajille, jotka toimivat samalla koneella, kuten Claude Desktop, Claude Code ja Codex. Ohjelma ei ole vielä npm:ssä, joten kokoat sen itse. Tarvitset [Node.js:n](https://nodejs.org) version 22.19 tai uudemman, [Gitin](https://git-scm.com) sekä Oma Helenin käyttäjätunnuksen ja salasanan.

1. Suorita päätteessä:

   ```sh
   git clone https://github.com/chenhunghan/helen-mcp-app.git
   cd helen-mcp-app
   npm ci
   npm run build:local
   ```
2. Lisää ohjelma avustajaasi. Kirjoita `/path/to`-osan tilalle sen kansion koko polku, jossa suoritit `git clone`:
   - **Claude Code:** `claude mcp add --scope user electricity -- node /path/to/helen-mcp-app/dist/local/index.js`
   - **Codex:** `codex mcp add electricity -- node /path/to/helen-mcp-app/dist/local/index.js`
   - **Claude Desktop:** avaa *Settings → Developer → Edit Config*, lisää tämä ja käynnistä Claude uudelleen:

     ```json
     {
       "mcpServers": {
         "electricity": { "command": "node", "args": ["/path/to/helen-mcp-app/dist/local/index.js"] }
       }
     }
     ```
3. Suorita `node dist/local/index.js setup`, tai kysy avustajaltasi sähköstäsi ja avaa sen antama linkki. Valitse sivulla PIN-koodi tälle ohjelmalle ja kirjaudu sitten Heleniin.

`node dist/local/index.js reset` poistaa PIN-koodin ja kirjautumisen tietokoneelta.

Täällä ei ole automaattisia päivityksiä. Kun haluat uuden version, suorita samassa kansiossa `git pull`, `npm ci` ja `npm run build:local` ja käynnistä avustajasi uudelleen.

## Käyttäjätunnus ja salasana

- Kirjoitat ne vain ohjelman omalle sivulle, et koskaan keskusteluun.
- **Ne säilytetään salattuina** omalla palvelimellasi tai tietokoneellasi. Helen päättää kirjautumisen vuorokauden jälkeen. Ilman niitä joutuisit kirjautumaan uudelleen joka päivä, kun ohjelmaa käytetään.
- Ne lähetetään vain Helenille, ja vain kun avustajasi kysyy jotakin ja edellinen kirjautuminen on päättynyt. Enintään 4 kertaa tunnissa ja 8 kertaa päivässä.
- **Jos Helen ei hyväksy niitä, salasana poistetaan heti eikä sitä yritetä uudelleen,** jotta tilisi ei voi lukkiutua. Avustajasi antaa silloin linkin, jossa kirjoitat uudet.
- **Kun haluat poistaa ne,** avaa **Asetukset**, sitten **Helen-kirjautuminen** ja **Poista se**. Kirjautuminen, jonka Helen on niillä antanut, päättyy itsestään vuorokauden kuluessa.
- Käytä salasanaa, jota et käytä missään muualla.

## Hyvä tietää

- **Se, mitä kysyt, menee avustajasi yritykselle,** aivan kuin olisit liittänyt sen keskusteluun. Kodin sähkönkäyttö kertoo myös, milloin siellä ollaan. Nimesi, laskutusosoitteesi ja asiakasnumerosi eivät koskaan näy vastauksissa.
- **Tämän päivän kulutusta ei näy.** Mittarin lukemat tulevat noin päivän myöhässä.
- **Kustannukset eivät ole laskusi.** Ne ovat Helenin oma laskelma kulutuksestasi, arvonlisäveron kanssa. Sähkön siirto (verkkoyhtiön maksut ja sähkövero) ei ole niissä mukana.
- **Arvio tästä kuukaudesta** olettaa, että loput päivät ovat samanlaisia kuin jo luetut. Pörssihinnat vaihtelevat paljon, joten se voi mennä kumpaan suuntaan tahansa.
- **Pörssihinnoissa** on arvonlisävero, mutta ei sopimuksesi marginaalia eikä verkon maksuja. Huomisen hinnat tulevat yleensä noin kello 15.
- **Useita koteja?** Avustajasi kysyy, mikä niistä, kadun nimen mukaan.
- **Se voi kertoa myös kysymättä.** Pyydä avustajaltasi ajastettu tehtävä: huomisen halvimmat tunnit joka iltapäivä, tai viesti, kun sähköä on kulunut paljon tavallista enemmän. Kerran tai kaksi päivässä riittää.
- **Unohtuiko PIN-koodi?** Avaa Cloudflaressa oma Workerisi, sitten **Settings** ja **Variables and Secrets**, ja vaihda `OWNER_PIN`. Tietokoneella suorita `reset` ja kirjaudu uudelleen.

[SECURITY.md](SECURITY.md) kertoo englanniksi, miten tietosi on suojattu.

## Kysymyksiä ja vastauksia

### Onko Oma Helenille MCP-palvelinta?

Tämä on sellainen, epävirallinen ja vain omaa tiliäsi varten. Lue ensin, [mitä Helenin ehdoissa sanotaan](#helenin-ehdot) ja [mitä on kokeiltu](#mitä-on-kokeiltu).

### Miten kysyn sähkönkulutuksestani Claudelta tai ChatGPT:ltä?

Kun olet päättänyt käyttää tätä, ota palvelin käyttöön, lisää se avustajaasi ja kysy: *"Paljonko sähköä käytimme viime kuussa?"* Claude Desktop, Claude Code ja Codex voivat käyttää sitä [omalla tietokoneellasi](#omalla-tietokoneella). ChatGPT, Muse sekä Claude verkossa ja puhelimessa tarvitsevat sen [Cloudflaressa](#cloudflaressa).

### Kertooko se pörssisähkön hinnan?

Kyllä: hinnan nyt, tänään ja huomenna sekä halvimmat peräkkäiset tunnit. Se kysyy ne Heleniltä, joten siihenkin tarvitaan kirjautumisesi.

## Lisenssi

[MIT](LICENSE). Tien Oma Heleniin selvitti ensimmäisenä [oma-helen-cli](https://github.com/carohauta/oma-helen-cli).
