// The player's identity in this browser and the steps that make it ready to play: burner
// wallet, test USDC, private ledger, deposit, session. Each step is skipped when already
// done, so it also resumes after a reload. Keys never leave this browser (keystore.ts).
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  ataKey, Base, TableInstructions, configKey, decode, decodeSessionToken, isNobody, keypairSigner, ledgerKey, openTables, Per, Player, type Config, type PlayerLedger, readTable, RelayerClient, SealKey, sessionTokenKey,
  type Table, TableKeys, WalletFlows,
} from "@bluffex/protocol";
import { testSessionSeconds } from "@test-hooks";
import { settings } from "./config";
import { retireExpiredSession, type ExpiryResult } from "./expiry";
import { Keystore, indexedKV } from "./keystore";

export const USDC = 1_000_000n;
export const DEPOSIT = 100n * USDC;

export interface StepTiming { name: string; ms: number }
export type OnStep = (name: string, state: "running" | "done" | "skipped", ms?: number) => void;

/** A live connection as the session key: reads the player's own cards, signs play. */
export interface SessionConn { key: Keypair; validUntil: number; per: Per }

let publicView: Promise<Per> | null = null;
/** A PER view with no login: public accounts only. Shared by lobby and spectators. */
export const publicPer = () => (publicView ??= Per.connect(settings.perRpc, null));

export async function readConfig(base: Base): Promise<Config> {
  const a = await base.account(configKey);
  if (!a) throw new Error("the game is not set up on this cluster");
  return decode("Config", a.data);
}

export class Account {
  session: SessionConn | null = null;
  /** F1 on open: an expired stored session is cleared on the chain before a new one is made. */
  expiry: Promise<ExpiryResult | "error"> = Promise.resolve("none");
  private constructor(
    readonly keys: Keystore,
    readonly wallet: Keypair,
    readonly seal: SealKey,
    readonly base: Base,
    readonly walletPer: Per,
    readonly relayer: RelayerClient,
    readonly flows: WalletFlows,
    readonly config: Config,
  ) {}

  static async open(keys = new Keystore(indexedKV())): Promise<Account> {
    const wallet = await keys.wallet(), base = new Base(settings.baseRpc), relayer = new RelayerClient(settings.faucetUrl, settings.sponsorUrl);
    const [walletPer, config, seal] = await Promise.all([Per.connect(settings.perRpc, keypairSigner(wallet)), readConfig(base), keys.seal(wallet.publicKey)]);
    if (config.mint.toBase58() !== settings.mint) throw new Error("NEXT_PUBLIC_TEST_MINT is not the game's mint");
    if (config.oracleQueue.toBase58() !== settings.vrfQueue) throw new Error("NEXT_PUBLIC_VRF_QUEUE is not the game's VRF queue");
    const a = new Account(keys, wallet, seal, base, walletPer, relayer, new WalletFlows(walletPer, base, relayer, config.mint), config);
    a.expiry = a.retireExpired().catch(() => "error" as const);
    return a;
  }

  /** Doc 03, F1. Seated players are left to the table's renew prompt. */
  private retireExpired(): Promise<ExpiryResult> {
    const w = this.address;
    return retireExpiredSession({
      ledger: async () => {
        const l = await this.ledger();
        return l && { session: l.session, seated: !isNobody(l.table) };
      },
      stored: async () => {
        const out: { key: PublicKey; validUntil: number }[] = [];
        for (const which of ["current", "next"] as const) {
          const s = await this.keys.session(w, which);
          if (s) out.push({ key: s.key.publicKey, validUntil: s.validUntil });
        }
        return out;
      },
      tokenValidUntil: async (k) => {
        const t = await this.base.account(sessionTokenKey(k, w));
        return t ? decodeSessionToken(t.data).validUntil : 0;
      },
      clear: () => this.flows.clearSession(null),
      drop: () => this.keys.dropSessions(w),
      now: () => Date.now() / 1000,
    });
  }

  get address(): PublicKey {
    return this.wallet.publicKey;
  }
  /** Null if there is no ledger yet. Read with the wallet's own login. */
  ledger(): Promise<PlayerLedger | null> {
    return this.walletPer.read("PlayerLedger", ledgerKey(this.address));
  }
  async tokens(): Promise<bigint> {
    return (await this.base.account(ataKey(this.address, this.config.mint))) ? this.base.tokens(ataKey(this.address, this.config.mint)) : 0n;
  }
  player(id: bigint): Player {
    if (!this.session) throw new Error("no session");
    return new Player(this.session.per, this.address, id, this.config.oracleQueue, this.seal);
  }

  /** The stored session, if the ledger knows its key and its token lasts another minute. */
  async resumeSession(): Promise<SessionConn | null> {
    const ledger = await this.ledger();
    if (!ledger) return null;
    for (const which of ["current", "next"] as const) {
      const s = await this.keys.session(this.address, which);
      if (!s || !s.key.publicKey.equals(ledger.session)) continue;
      const token = await this.base.account(sessionTokenKey(s.key.publicKey, this.address));
      const validUntil = token ? decodeSessionToken(token.data).validUntil : 0;
      if (validUntil < Date.now() / 1000 + 60) continue;
      if (which === "next") await this.keys.promoteSession(this.address);
      return this.connectSession(s.key, validUntil);
    }
    return null;
  }
  async connectSession(key: Keypair, validUntil: number): Promise<SessionConn> {
    this.session = { key, validUntil, per: await Per.connect(settings.perRpc, keypairSigner(key)) };
    return this.session;
  }

  /** Play now, up to a funded ledger and a session (doc 06). The independent base steps run
   *  side by side; the deposit waits for the private ledger (G25) and the tokens. */
  async prepare(onStep: OnStep): Promise<void> {
    const timed = async (name: string, f: () => Promise<unknown>) => {
      const t = performance.now();
      onStep(name, "running");
      await f();
      onStep(name, "done", performance.now() - t);
    };
    await this.expiry;
    const w = this.address, [existing, tokens] = await Promise.all([this.ledger(), this.tokens()]);
    if (existing && (this.session ?? (await this.resumeSession())) && existing.available + seatedStack(existing) >= 30n * USDC) {
      for (const s of ["faucet", "ledger", "session", "deposit"]) onStep(s, "skipped");
      return;
    }
    const lengthS = sessionSeconds(), stored = await this.keys.session(w, "next");
    const key = stored && stored.validUntil > Date.now() / 1000 + 120 ? stored.key : Keypair.generate();
    const validUntil = stored && stored.key === key ? stored.validUntil : Math.floor(Date.now() / 1000) + lengthS;
    await this.keys.saveSession(w, key, validUntil, "next");
    const needTokens = (existing?.available ?? 0n) < 30n * USDC && tokens < 30n * USDC;
    // Independent: test USDC, the private ledger, the session token, and the PER login of
    // the session key (a login needs no token on chain). The deposit waits for the ledger
    // to be private (G25) and for the tokens.
    const faucet = needTokens ? timed("faucet", () => this.relayer.faucet(w)) : Promise.resolve(onStep("faucet", "skipped"));
    const ledgerReady = timed("ledger", () => this.flows.openLedger(key.publicKey));
    const login = timed("session login", () => this.connectSession(key, validUntil));
    const session = this.base.account(sessionTokenKey(key.publicKey, w)).then((t) => (t ? onStep("session", "skipped") : timed("session", () => this.flows.createSession(keypairSigner(key), validUntil))));
    const deposit = Promise.all([ledgerReady, faucet]).then(async () => {
      const ledger = (await this.ledger())!;
      if (ledger.available >= 30n * USDC) return onStep("deposit", "skipped");
      const have = await this.tokens();
      await timed("deposit", () => this.flows.deposit(have < DEPOSIT ? have : DEPOSIT, nonce()));
    });
    const useSession = Promise.all([ledgerReady, session]).then(async () => {
      const ledger = (await this.ledger())!;
      if (!ledger.session.equals(key.publicKey)) await timed("use session", () => this.flows.useSession(key.publicKey, isNobody(ledger.table) ? null : idOfTable(ledger.table)));
      await this.keys.promoteSession(w);
    });
    await Promise.all([faucet, ledgerReady, login, session, deposit, useSession]);
  }

  /** A new session key after the old one ran out (one prompt, doc 06). */
  /** The host closes an empty table it made, which also cancels its crank (free on the PER). */
  async closeTable(id: bigint): Promise<void> {
    const keys = new TableKeys(id), { table } = await readTable(this.walletPer, keys);
    if (!table.host.equals(this.address)) throw new Error("only the host can close this table");
    if (table.seats.some((s) => !isNobody(s.wallet))) throw new Error("the table still has players");
    await this.walletPer.send([new TableInstructions(keys, PublicKey.default).close(this.address, isNobody(table.crank) ? null : table.crank)], [keypairSigner(this.wallet)]);
  }

  /** Logout (F1): the session key stops being a reader on the chain first, and only then is
   *  it deleted here, so a failure leaves it usable for a retry. Not while seated: leave first
   *  (a seat with no session cannot act and would time out). The wallet and balance stay. */
  async endSession(): Promise<void> {
    const ledger = await this.ledger();
    if (!ledger) return void (await this.keys.dropSessions(this.address));
    if (!isNobody(ledger.table)) throw new Error("leave your seat first");
    await this.flows.clearSession(null);
    await this.keys.dropSessions(this.address);
    this.session = null;
  }

  async renewSession(tableId: bigint | null): Promise<SessionConn> {
    await this.expiry;
    const key = Keypair.generate(), validUntil = Math.floor(Date.now() / 1000) + sessionSeconds();
    await this.keys.saveSession(this.address, key, validUntil, "next");
    await this.flows.createSession(keypairSigner(key), validUntil);
    await this.flows.useSession(key.publicKey, tableId);
    await this.keys.promoteSession(this.address);
    return this.connectSession(key, validUntil);
  }
}

/** Chips already at a table count towards being able to play. */
const seatedStack = (l: PlayerLedger) => (isNobody(l.table) ? 0n : 30n * USDC);
const tableIds = new Map<string, bigint>();
/** Table ids are in the Table account; a ledger stores the address only. */
export async function findTableId(address: PublicKey): Promise<bigint | null> {
  const known = tableIds.get(address.toBase58());
  if (known !== undefined) return known;
  for (const t of await openTables(await publicPer())) tableIds.set(new TableKeys(t.id).table.toBase58(), t.id);
  return tableIds.get(address.toBase58()) ?? null;
}
const idOfTable = (address: PublicKey) => tableIds.get(address.toBase58()) ?? null;
export const nonce = () => BigInt(Date.now()) * 1_000n + BigInt(Math.floor(Math.random() * 1_000));

function sessionSeconds(): number {
  return testSessionSeconds() ?? settings.sessionSeconds;
}

/** This house table still has a free seat. */
export async function hasRoom(id: bigint): Promise<boolean> {
  const { table } = await readTable(await publicPer(), new TableKeys(id));
  return !table.closed && table.seats.some((s) => isNobody(s.wallet));
}

/** The house table with a free seat to sit at (doc 06, Play now). */
export async function houseTableWithRoom(): Promise<bigint | null> {
  const per = await publicPer(), found: { id: bigint; table: Table }[] = [];
  for (const id of settings.houseTables) {
    try {
      const { table } = await readTable(per, new TableKeys(id));
      if (!table.closed && table.botsAllowed && table.permissions === 0xff && table.seats.some((s) => isNobody(s.wallet))) found.push({ id, table });
    } catch {
      // a table that does not exist yet is skipped
    }
  }
  return bestTable(found);
}
/** Most people first. With as many people, fewest bots: bots alone are finishing a hand a
 *  person left, and a new player would wait for its end, up to a minute. */
export function bestTable(found: { id: bigint; table: Pick<Table, "seats"> }[]): bigint | null {
  const count = (t: Pick<Table, "seats">, isBot: boolean) => t.seats.filter((s) => !isNobody(s.wallet) && s.isBot === isBot).length;
  return [...found].sort((a, b) => count(b.table, false) - count(a.table, false) || count(a.table, true) - count(b.table, true))[0]?.id ?? null;
}
