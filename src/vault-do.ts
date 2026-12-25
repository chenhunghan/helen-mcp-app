/**
 * The Durable Object (SQLite storage): "owner" (the login for Helen and
 * everything else the server keeps) and "keyring" (the generated encryption key).
 * Both share one class: another class would need a new migration.
 */
import { DurableObject } from "cloudflare:workers";
import pkg from "../package.json" with { type: "json" };
import { randomKeyHex } from "./crypto.ts";
import { Desk } from "./desk.ts";
import { encryptionKey, type Env } from "./env.ts";
import type { Question } from "./questions.ts";
import { relayed, through, type Relay } from "./relay.ts";
import { Vault, type SignInTransaction } from "./vault.ts";

/** Says what it is, and nothing about whose it is */
export const USER_AGENT = `${pkg.name}/${pkg.version}`;

export class HelenVault extends DurableObject<Env> {
  protected vault: Vault;
  protected desk: Desk;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.vault = new Vault(ctx.storage, { pin: env.OWNER_PIN, encryptionKey: () => encryptionKey(env) });
    this.desk = new Desk({ vault: this.vault, send: env.LOCAL?.send ?? relayed, userAgent: USER_AGENT });
  }

  /** Only called on the "keyring" instance. */
  async generatedKey(): Promise<string> {
    // Storage calls hold other events back (input gate): two first requests get one key
    let key = await this.ctx.storage.get<string>("generated-key");
    if (!key) {
      key = randomKeyHex();
      await this.ctx.storage.put("generated-key", key);
    }
    return key;
  }

  ask(question: Question, relay?: Relay) {
    return through(relay, () => this.desk.ask(question));
  }
  signIn(tx: string, tries: number, person: { username: string; password: string }, relay?: Relay) {
    return through(relay, () => this.desk.signIn(tx, tries, person));
  }
  forgetLogin() {
    return this.desk.forget();
  }

  checkPin(input: string, client: string) {
    return this.vault.checkPin(input, client);
  }
  rateLimit(bucket: string, limit: number, windowMs: number) {
    return this.vault.rateLimit(bucket, limit, windowMs);
  }
  stopped() {
    return this.vault.stopped();
  }
  loginInfo() {
    return this.vault.loginInfo();
  }
  settingsEpoch() {
    return this.vault.settingsEpoch();
  }
  bumpSettingsEpoch() {
    return this.vault.bumpSettingsEpoch();
  }
  markGrantRevoked(grantId: string) {
    return this.vault.markGrantRevoked(grantId);
  }
  grantRevoked(grantId: string) {
    return this.vault.grantRevoked(grantId);
  }
  putSignIn(id: string, tx: SignInTransaction) {
    return this.vault.putSignIn(id, tx);
  }
  updateSignIn(id: string, tx: SignInTransaction, loaded: SignInTransaction["stage"]) {
    return this.vault.updateSignIn(id, tx, loaded);
  }
  getSignIn(id: string) {
    return this.vault.getSignIn(id);
  }
  deleteSignIn(id: string) {
    return this.vault.deleteSignIn(id);
  }
  issueLinkNonce() {
    return this.vault.issueLinkNonce();
  }
  peekLinkNonce(nonce: string) {
    return this.vault.peekLinkNonce(nonce);
  }
}
