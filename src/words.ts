/**
 * Everything the pages say, one object per language: a page in Swedish needs
 * `sv` here and in PageLanguage. A text that holds HTML is marked "HTML";
 * what is put into those must be escaped first. All others are plain text.
 *
 * In Finnish, names such as Claude stay uninflected: "Saako X …".
 */
import pkg from "../package.json" with { type: "json" };

export type PageLanguage = "fi" | "en";

const CLOUDFLARE = `<a href="https://dash.cloudflare.com" target="_blank" rel="noopener">Cloudflare</a>`;

const OMA_HELEN = `<a href="https://www.helen.fi/kirjautuminen" target="_blank" rel="noopener">helen.fi/kirjautuminen</a>`;
const OWN_COMPUTER = `<a href="${pkg.homepage}" target="_blank" rel="noopener">on your own computer</a>`;
const OMALLA_KONEELLA = `<a href="${pkg.homepage}" target="_blank" rel="noopener">omalla tietokoneellasi</a>`;

const en = {
  errorPrefix: "Error: ",
  next: "Next",
  /** On a pressed button until the next page comes */
  oneMoment: "One moment…",
  back: "Back",
  settings: "Settings",
  closePage: "You can close this page.",
  copy: "Copy",
  copied: "Copied",
  copiedByHand: "I copied it",
  copyAgain: "Copy it again",

  // The first page: adding the server to an assistant
  whichAssistant: "Which assistant do you use?",
  another: "Another one",
  yourAssistant: "Your assistant",
  copyAddress: "Copy your address",
  needsNext: (name: string) => `${name} needs it next.`,
  addIn: (name: string) => `Add it in ${name}`,
  open: (name: string) => `Open ${name}`,
  /** HTML: the assistants' own buttons, as their help pages gave them in December 2026 */
  steps: {
    claude: ["Press <b>+ Add</b>, then <b>Add custom connector</b>.", "Paste the address and press <b>Continue</b>.", "Press <b>Add</b>, then <b>Connect</b>."],
    chatgpt: [
      "Press <b>+</b>, then <b>Add custom MCP server</b>.",
      "Name it Electricity and paste the address.",
      "Press <b>I understand and want to continue</b>, then <b>Create as a plugin</b>.",
    ],
  },
  copyMessage: "Copy this message",
  sendIt: "Send it as a message. Muse does the rest.",
  pasteIn: (name: string | undefined) => `Paste it in ${name ?? "your assistant"}`,
  lookFor: "Look for “Add a connector” in its settings.",
  whoMade: "Who made this?",
  /** HTML */
  disclaimer: `Unofficial: Helen didn't make this and isn't connected to it. Helen's terms don't mention programs like this, and Helen can block them. You use it at your own risk.`,
  version: (v: string) => `Version ${v}.`,

  // Connecting an assistant
  letUse: (who: string) => `Let ${who} see your electricity?`,
  appHere: "an app on this computer",
  canChange: "It sees your use, costs and contract. It can't change anything.",
  callsItself: (name: string) => `It calls itself “${name}”. `,
  onlyIfAsked: "Only if you just asked for this.",
  unknownApp: "We don't know this app. ",
  onlyIfSettingUp: "Go on only if you're setting it up yourself.",
  allow: "Allow",
  no: "No",
  notConnected: "OK, nothing was connected",
  done: "Done",
  goingBack: (name: string) => `Going back to ${name}…`,
  goTo: (name: string) => `Go to ${name}`,
  yourApp: "your app",

  // This server's PIN
  enterPin: "Enter your PIN",
  yourPin: "Your PIN, not Helen's password",
  thenSetUp: (here: boolean) => `Then log in to Helen.${here ? "" : " After that, you add this to your assistant."}`,
  thenLogIn: "Then you can log in to Helen again.",
  thenSettings: "Then you can change your settings.",
  choosePin: "Choose a PIN",
  choosePinWhy: (min: number) => `You enter it to change your settings here. At least ${min} characters, and not your Helen password.`,
  newPin: "New PIN",
  samePin: "The same PIN again",
  pinShort: (min: number) => `That's too short. Use at least ${min} characters.`,
  pinsDiffer: "Those two weren't the same. Try again.",
  tryAgain: "Something went wrong. Try again.",
  havePin: "You already have a PIN",
  havePinWhy: "You chose it with an earlier click or in another tab. What you typed now wasn't saved.",
  pinWrong: "That PIN isn't right. Try again.",
  pinUnset: "This server has no PIN yet, or a too short one. Its start page says how to set it.",
  pinLocked: (minutes: number) => `Too many wrong tries. Try again in ${minutes} minutes.`,
  pinLockedForAll: (hours: number) => `Too many wrong tries. No PIN works for ${hours} hours, or until you change it. Your assistants keep working.`,
  forgotPin: "Forgot your PIN?",
  /** HTML */
  forgotPinHere: (command: string) => `Run <b>${command}</b> in a terminal. Then log in to Helen again and choose a new PIN.`,
  /** HTML */
  forgotPinThere: `In ${CLOUDFLARE}, open this Worker, then <b>Settings</b> and <b>Variables and Secrets</b>. Change <b>OWNER_PIN</b>. Your assistants stay connected.`,

  // Helen
  logInTo: "Log in to Helen",
  username: "Oma Helen username",
  password: "Oma Helen password",
  logIn: "Log in",
  loggingIn: "Logging in…",
  stillLoggingIn: "Still logging in. It's taking longer than usual.",
  isKept: "Your username and password are kept here, locked, because Helen ends a login after a day.",
  isItSafe: "Is that safe?",
  isItSafeWhy: (here: boolean) =>
    `They're locked ${here ? "on this computer" : "on your own server"} and sent only to Helen, when your assistant asks something and the last login has ended. If Helen refuses them once, they're not tried again. You can delete them in Settings.`,
  noPassword: "No username or password?",
  /** HTML */
  noPasswordWhy: `Log in with your bank at ${OMA_HELEN}, and choose them there.`,
  typeBoth: "Type both the username and the password.",
  problems: {
    wrong: "Helen didn't accept that. Check both. Many wrong tries could lock your account.",
    step: "Helen wants something more from you. Log in with your browser first, then try here again.",
    stopped: "Helen doesn't let this in. Nothing more is tried for an hour.",
    offline: "Helen doesn't answer. Try again in a few minutes.",
    unexpected: "Helen answered in a way we don't know. Nothing was saved.",
    tooMany: (minutes: number) => `Too many tries could lock your account. Try again in ${minutes} minutes.`,
  },
  worksInBrowser: "Does it work in your browser?",
  /** HTML */
  worksInBrowserWhy: `Then Helen may not let in programs at Cloudflare, where your server is. The same program works ${OWN_COMPUTER}.`,
  loggedIn: "Done, you're logged in",
  nowAssistant: "Now add this to your assistant.",
  askAgain: "Go back to your chat and ask again. For example:",
  example: "How much electricity did we use last month?",
  backToSettings: "Back to Settings",

  // A page or link that's no longer good
  tooOld: "This page is too old",
  startFromAssistant: "Go back to your assistant and start again, or begin from the first page.",
  firstPage: "Go to the first page",
  why: "Why?",
  tooOldWhy: "A page like this works for 15 minutes, in the browser where it was opened.",
  missing: "Something is missing",
  finished: "This is already finished",
  finishedChat: "Go back to your chat and ask again.",
  finishedApp: "Go back to your assistant, and connect again if it isn't connected.",
  finishedSettings: "You can see your login for Helen in Settings.",
  openSettings: "Open Settings",
  linkUsed: "This link doesn't work any more",
  linkUsedWhy: "Links work once, for 15 minutes. Ask in your chat for a new one.",
  tooManyTries: "Too many tries",
  tryAgainIn: (minutes: number) => `Try again in ${minutes} minutes.`,

  // Settings
  settingsClosed: "Settings are closed",
  settingsTimedOut: "Settings closed after 15 minutes. Enter your PIN again.",
  closeSettings: "Close settings",
  startAgain: "Let's start again",
  nothingChanged: "Nothing was changed.",
  helenLogin: "Helen login",
  notLoggedIn: "Not logged in",
  loginRefused: "Helen didn't accept it, log in again",
  assistants: "Assistants",
  noneYet: "None yet",
  yourLogin: "Your Helen login",
  noLogin: "There's no login for Helen",
  logInAgain: "Log in again",
  logInAgainWhy: "New password or username",
  deleteIt: "Delete it",
  deleteLogin: "Delete your Helen login?",
  deleteLoginWhy: "Your username and password are deleted here. Your assistants can't see your electricity until you log in again.",
  delete: "Delete",
  keep: "Keep it",
  deleted: "Your Helen login is deleted",
  deletedWhy: "Your assistants ask you to log in again when they need it.",
  disconnect: "Disconnect",
  disconnectWho: (name: string) => `Disconnect ${name}?`,
  disconnectWhy: "It can't see your electricity any more. You can connect it again.",
  goesBackTo: (host: string) => `It goes back to ${host}.`,
  disconnected: (name: string) => `${name} is disconnected`,
  didntKnow: "Didn't know this one?",
  /** HTML */
  didntKnowWhy: `Then change your PIN too. In ${CLOUDFLARE}, open this Worker, then <b>Settings</b> and <b>Variables and Secrets</b>. Change <b>OWNER_PIN</b>.`,
  whoCanUse: "Who can see your electricity?",
  noAssistants: "No assistant is connected",
  connectOne: "Connect one",
  since: (day: string) => `Since ${day}`,
  noName: "An app without a name",
  unknownAddress: "an unknown address",

  // Automatic updates, while they're off
  updates: "Automatic updates",
  updatesOff: "Off. Turn them on in GitHub",
  turnOnUpdates: "Turn on automatic updates",
  /** HTML list items */
  updateSteps: (from: string, to: string) =>
    `<li>In GitHub, open your copy of helen-mcp-app.</li><li>Open <b>${from}</b> there and copy all of it.</li><li>Add a new file, <b>${to}</b>, and paste.</li><li>Press <b>Commit changes</b>.</li>`,
  updatesWhy: "Then your server gets new versions by itself.",

  // Setting the server up
  /** HTML list items */
  toSecrets: `<li>In ${CLOUDFLARE}, open this Worker.</li><li>Go to <b>Settings</b>, then <b>Variables and Secrets</b>.</li>`,
  pinFirst: "Choose a PIN first",
  pinTooShort: "Your PIN is too short",
  /** HTML */
  setPin: (min: number) => `Set the secret <b>OWNER_PIN</b>: a PIN only you know, at least ${min} characters. Not your Helen password.`,
  badKey: "The encryption key is too short",
  /** HTML */
  fixKey: "Delete <b>TOKEN_ENCRYPTION_KEY</b>, and this server makes its own key. Or set 64 hex characters.",
  didIt: "I've done it",
  notSetUp: "Not set up yet",
  notSetUpWhy: "Ask your assistant to log in to Helen, and open the link it gives you.",
  orRun: "Or run this in a terminal:",
};

export type Words = typeof en;

const fi: Words = {
  errorPrefix: "Virhe: ",
  next: "Jatka",
  oneMoment: "Hetki…",
  back: "Takaisin",
  settings: "Asetukset",
  closePage: "Voit sulkea tämän sivun.",
  copy: "Kopioi",
  copied: "Kopioitu",
  copiedByHand: "Kopioin sen",
  copyAgain: "Kopioi uudelleen",

  whichAssistant: "Mitä avustajaa käytät?",
  another: "Jokin muu",
  yourAssistant: "Avustajasi",
  copyAddress: "Kopioi osoitteesi",
  needsNext: (name) => `${name} tarvitsee sitä seuraavaksi.`,
  addIn: (name) => `Lisää se: ${name}`,
  open: (name) => `Avaa ${name}`,
  steps: {
    claude: ["Paina <b>+ Add</b> ja sitten <b>Add custom connector</b>.", "Liitä osoite ja paina <b>Continue</b>.", "Paina <b>Add</b> ja sitten <b>Connect</b>."],
    chatgpt: [
      "Paina <b>+</b> ja sitten <b>Add custom MCP server</b>.",
      "Anna nimeksi Sähkö ja liitä osoite.",
      "Paina <b>I understand and want to continue</b> ja sitten <b>Create as a plugin</b>.",
    ],
  },
  copyMessage: "Kopioi tämä viesti",
  sendIt: "Lähetä se viestinä. Muse hoitaa loput.",
  pasteIn: (name) => (name ? `Liitä se: ${name}` : "Liitä se avustajaasi"),
  lookFor: "Etsi asetuksista ”Add a connector” tai ”Lisää yhteys”.",
  whoMade: "Kuka tämän teki?",
  disclaimer: `Epävirallinen: Helen ei ole tehnyt tätä eikä liity siihen. Helenin ehdoissa ei puhuta tällaisista ohjelmista, ja Helen voi estää ne. Käytät tätä omalla vastuullasi.`,
  version: (v) => `Versio ${v}.`,

  letUse: (who) => `Saako ${who} nähdä sähkötietosi?`,
  appHere: "tämän tietokoneen sovellus",
  canChange: "Se näkee kulutuksesi, kustannuksesi ja sopimuksesi Helenillä. Se ei voi muuttaa mitään.",
  callsItself: (name) => `Se käyttää nimeä ”${name}”. `,
  onlyIfAsked: "Salli vain, jos pyysit tätä juuri itse.",
  unknownApp: "Emme tunne tätä sovellusta. ",
  onlyIfSettingUp: "Jatka vain, jos olet itse ottamassa sitä käyttöön.",
  allow: "Salli",
  no: "En salli",
  notConnected: "Selvä, mitään ei yhdistetty",
  done: "Valmis",
  goingBack: (name) => `Siirrytään takaisin: ${name}…`,
  goTo: (name) => `Siirry: ${name}`,
  yourApp: "sovelluksesi",

  enterPin: "Anna PIN-koodisi",
  yourPin: "Oma PIN-koodisi, ei Helenin salasana",
  thenSetUp: (here) => `Kirjaudu sitten Heleniin.${here ? "" : " Sen jälkeen lisäät tämän avustajaasi."}`,
  thenLogIn: "Sitten voit kirjautua uudelleen Heleniin.",
  thenSettings: "Sitten voit muuttaa asetuksia.",
  choosePin: "Valitse PIN-koodi",
  choosePinWhy: (min) => `Sillä pääset muuttamaan asetuksiasi täällä. Vähintään ${min} merkkiä, eikä sama kuin Helenin salasana.`,
  newPin: "Uusi PIN-koodi",
  samePin: "Sama koodi uudelleen",
  pinShort: (min) => `Koodi on liian lyhyt. Käytä vähintään ${min} merkkiä.`,
  pinsDiffer: "Koodit eivät olleet samat. Yritä uudelleen.",
  tryAgain: "Jokin meni vikaan. Yritä uudelleen.",
  havePin: "Sinulla on jo PIN-koodi",
  havePinWhy: "Valitsit sen aiemmalla painalluksella tai toisessa välilehdessä. Nyt kirjoittamaasi ei tallennettu.",
  pinWrong: "PIN-koodi ei ole oikein. Yritä uudelleen.",
  pinUnset: "Tällä palvelimella ei ole vielä PIN-koodia, tai se on liian lyhyt. Aloitussivu kertoo, miten se asetetaan.",
  pinLocked: (minutes) => `Liian monta väärää yritystä. Yritä uudelleen ${minutes} minuutin kuluttua.`,
  pinLockedForAll: (hours) => `Liian monta väärää yritystä. Mikään koodi ei kelpaa ${hours} tuntiin tai ennen kuin vaihdat koodin. Avustajasi toimivat silti.`,
  forgotPin: "Unohditko PIN-koodisi?",
  forgotPinHere: (command) => `Suorita päätteessä <b>${command}</b>. Kirjaudu sitten uudelleen Heleniin ja valitse uusi koodi.`,
  forgotPinThere: `Avaa tämä Worker palvelussa ${CLOUDFLARE}, sitten <b>Settings</b> ja <b>Variables and Secrets</b>. Vaihda <b>OWNER_PIN</b>. Avustajasi pysyvät yhdistettyinä.`,

  logInTo: "Kirjaudu Heleniin",
  username: "Oma Helenin käyttäjätunnus",
  password: "Oma Helenin salasana",
  logIn: "Kirjaudu",
  loggingIn: "Kirjaudutaan…",
  stillLoggingIn: "Kirjaudutaan vielä. Tämä kestää tavallista pidempään.",
  isKept: "Tunnus ja salasana säilytetään täällä lukittuina, koska Helen päättää kirjautumisen vuorokauden jälkeen.",
  isItSafe: "Onko se turvallista?",
  isItSafeWhy: (here) =>
    `Ne ovat lukittuina ${here ? "tällä tietokoneella" : "omalla palvelimellasi"}, ja ne lähetetään vain Helenille, kun avustajasi kysyy jotain ja edellinen kirjautuminen on päättynyt. Jos Helen hylkää ne kerran, niitä ei yritetä uudelleen. Voit poistaa ne asetuksissa.`,
  noPassword: "Eikö sinulla ole tunnusta tai salasanaa?",
  noPasswordWhy: `Kirjaudu pankkitunnuksilla osoitteessa ${OMA_HELEN} ja valitse ne siellä.`,
  typeBoth: "Kirjoita sekä käyttäjätunnus että salasana.",
  problems: {
    wrong: "Helen ei hyväksynyt tietoja. Tarkista molemmat. Liian moni väärä yritys voi lukita tilisi.",
    step: "Helen pyytää sinulta jotain muuta. Kirjaudu ensin selaimella ja yritä sitten täällä uudelleen.",
    stopped: "Helen ei päästä tätä sisään. Mitään ei yritetä tuntiin.",
    offline: "Helen ei vastaa. Yritä uudelleen muutaman minuutin kuluttua.",
    unexpected: "Helen vastasi tavalla, jota emme tunne. Mitään ei tallennettu.",
    tooMany: (minutes) => `Liian moni yritys voisi lukita tilisi. Yritä uudelleen ${minutes} minuutin kuluttua.`,
  },
  worksInBrowser: "Toimiiko se selaimella?",
  worksInBrowserWhy: `Silloin Helen ei ehkä päästä sisään ohjelmia Cloudflarelta, jossa palvelimesi on. Sama ohjelma toimii myös ${OMALLA_KONEELLA}.`,
  loggedIn: "Valmis, olet kirjautunut",
  nowAssistant: "Lisää tämä nyt avustajaasi.",
  askAgain: "Palaa keskusteluun ja kysy uudelleen. Esimerkiksi:",
  example: "Paljonko sähköä käytimme viime kuussa?",
  backToSettings: "Takaisin asetuksiin",

  tooOld: "Tämä sivu on vanhentunut",
  startFromAssistant: "Palaa avustajaasi ja aloita uudelleen, tai aloita ensimmäiseltä sivulta.",
  firstPage: "Siirry ensimmäiselle sivulle",
  why: "Miksi?",
  tooOldWhy: "Tällainen sivu toimii 15 minuuttia siinä selaimessa, jossa se avattiin.",
  missing: "Jotain puuttuu",
  finished: "Tämä on jo valmis",
  finishedChat: "Palaa keskusteluun ja kysy uudelleen.",
  finishedApp: "Palaa avustajaasi ja yhdistä uudelleen, jos se ei ole yhdistetty.",
  finishedSettings: "Näet Helen-kirjautumisesi asetuksissa.",
  openSettings: "Avaa asetukset",
  linkUsed: "Tämä linkki ei enää toimi",
  linkUsedWhy: "Linkki toimii kerran, 15 minuutin ajan. Pyydä keskustelussa uusi.",
  tooManyTries: "Liian monta yritystä",
  tryAgainIn: (minutes) => `Yritä uudelleen ${minutes} minuutin kuluttua.`,

  settingsClosed: "Asetukset on suljettu",
  settingsTimedOut: "Asetukset sulkeutuivat 15 minuutin jälkeen. Anna PIN-koodisi uudelleen.",
  closeSettings: "Sulje asetukset",
  startAgain: "Aloitetaan alusta",
  nothingChanged: "Mitään ei muutettu.",
  helenLogin: "Helen-kirjautuminen",
  notLoggedIn: "Et ole kirjautunut",
  loginRefused: "Helen ei hyväksynyt sitä, kirjaudu uudelleen",
  assistants: "Avustajat",
  noneYet: "Ei vielä yhtään",
  yourLogin: "Helen-kirjautumisesi",
  noLogin: "Et ole kirjautunut Heleniin",
  logInAgain: "Kirjaudu uudelleen",
  logInAgainWhy: "Uusi salasana tai käyttäjätunnus",
  deleteIt: "Poista se",
  deleteLogin: "Poistetaanko Helen-kirjautuminen?",
  deleteLoginWhy: "Käyttäjätunnuksesi ja salasanasi poistetaan täältä. Avustajasi eivät näe sähkötietojasi, ennen kuin kirjaudut uudelleen.",
  delete: "Poista",
  keep: "Säilytä",
  deleted: "Helen-kirjautuminen on poistettu",
  deletedWhy: "Avustajasi pyytävät sinua kirjautumaan, kun ne tarvitsevat sitä.",
  disconnect: "Katkaise yhteys",
  disconnectWho: (name) => `Katkaistaanko yhteys: ${name}?`,
  disconnectWhy: "Se ei enää näe sähkötietojasi. Voit yhdistää sen uudelleen.",
  goesBackTo: (host) => `Se palaa osoitteeseen ${host}.`,
  disconnected: (name) => `Yhteys on katkaistu: ${name}`,
  didntKnow: "Etkö tuntenut tätä?",
  didntKnowWhy: `Vaihda silloin myös PIN-koodisi. Avaa tämä Worker palvelussa ${CLOUDFLARE}, sitten <b>Settings</b> ja <b>Variables and Secrets</b>. Vaihda <b>OWNER_PIN</b>.`,
  whoCanUse: "Kuka näkee sähkötietosi?",
  noAssistants: "Yhtään avustajaa ei ole yhdistetty",
  connectOne: "Yhdistä avustaja",
  since: (day) => `Alkaen ${day}`,
  noName: "Nimetön sovellus",
  unknownAddress: "tuntematon osoite",

  updates: "Automaattiset päivitykset",
  updatesOff: "Pois päältä. Ota käyttöön GitHubissa",
  turnOnUpdates: "Ota automaattiset päivitykset käyttöön",
  updateSteps: (from, to) =>
    `<li>Avaa GitHubissa oma kopiosi ohjelmasta helen-mcp-app.</li><li>Avaa siellä <b>${from}</b> ja kopioi se kokonaan.</li><li>Lisää uusi tiedosto <b>${to}</b> ja liitä teksti siihen.</li><li>Paina <b>Commit changes</b>.</li>`,
  updatesWhy: "Sen jälkeen palvelimesi saa uudet versiot itsestään.",

  toSecrets: `<li>Avaa tämä Worker palvelussa ${CLOUDFLARE}.</li><li>Avaa <b>Settings</b> ja sitten <b>Variables and Secrets</b>.</li>`,
  pinFirst: "Valitse ensin PIN-koodi",
  pinTooShort: "PIN-koodisi on liian lyhyt",
  setPin: (min) => `Aseta salaisuus <b>OWNER_PIN</b>: koodi, jonka vain sinä tiedät, vähintään ${min} merkkiä. Ei sama kuin Helenin salasana.`,
  badKey: "Salausavain on liian lyhyt",
  fixKey: "Poista <b>TOKEN_ENCRYPTION_KEY</b>, niin palvelin tekee oman avaimensa. Tai aseta 64 heksadesimaalimerkkiä.",
  didIt: "Tein sen",
  notSetUp: "Ei vielä käytössä",
  notSetUpWhy: "Pyydä avustajaasi kirjautumaan Heleniin ja avaa sen antama linkki.",
  orRun: "Tai suorita tämä päätteessä:",
};

const ALL: Record<PageLanguage, Words> = { en, fi };
export const wordsIn = (language: PageLanguage): Words => ALL[language];

const isOurs = (language: string): language is PageLanguage => Object.hasOwn(ALL, language);

/** The first language the browser asks for that we have, else English. */
export function pageLanguage(request: Request): PageLanguage {
  const wanted = (request.headers.get("Accept-Language") ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...parameters] = part.trim().toLowerCase().split(";");
      const q = parameters.find((p) => p.trim().startsWith("q="));
      return { language: tag.split("-", 1).join(), q: q ? Number(q.trim().slice(2)) || 0 : 1 };
    })
    .filter((w) => w.q > 0)
    .sort((a, b) => b.q - a.q);
  return wanted.map((w) => w.language).find(isOurs) ?? "en";
}

