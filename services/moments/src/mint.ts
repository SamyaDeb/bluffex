// Minting a moment card on base-layer devnet with Metaplex Core (@metaplex-foundation/mpl-core
// 1.10.0 on umi 1.6.0). The operator key pays and is the update authority; the player's
// wallet owns the asset. The card holds its facts on chain in the Attributes plugin.
//
// Safe on retries: the asset address is derived from the operator's secret and the wallet and
// moment (HMAC-SHA256 → ed25519 seed), so a retry after a lost answer finds the same address
// and returns the asset already there instead of minting a second one. The secret and seeds
// never leave this module and are never logged.
import { createHmac } from "node:crypto";
import { create, fetchAsset, mplCore } from "@metaplex-foundation/mpl-core";
import { createSignerFromKeypair, publicKey, signerIdentity, type Umi } from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { base58 } from "@metaplex-foundation/umi/serializers";
import type { Keypair } from "@solana/web3.js";
import { cardAttributes, cardName, type Earned, type MomentId } from "@/game/moments";
import type { Minted, Minter } from "./claim.ts";

export class CoreMinter implements Minter {
  private umi: Umi;
  readonly authority: string;
  constructor(rpc: string, private operator: Keypair, private uri: (m: MomentId) => string = () => "") {
    this.umi = createUmi(rpc, { commitment: "confirmed" }).use(mplCore());
    const op = this.umi.eddsa.createKeypairFromSecretKey(operator.secretKey);
    this.umi.use(signerIdentity(createSignerFromKeypair(this.umi, op)));
    this.authority = op.publicKey.toString();
  }

  /** The asset's keypair for one wallet and moment. Same inputs, same address. */
  private assetSigner(wallet: string, moment: MomentId) {
    const seed = createHmac("sha256", Buffer.from(this.operator.secretKey)).update(`bluffex-moment-asset|${wallet}|${moment}`).digest();
    return createSignerFromKeypair(this.umi, this.umi.eddsa.createKeypairFromSeed(new Uint8Array(seed)));
  }
  assetAddress(wallet: string, moment: MomentId): string {
    return this.assetSigner(wallet, moment).publicKey.toString();
  }

  async mint(wallet: string, e: Earned): Promise<Minted> {
    const asset = this.assetSigner(wallet, e.moment);
    const existing = await fetchAsset(this.umi, asset.publicKey).catch(() => null);
    if (existing) {
      if (existing.owner.toString() !== wallet) throw new Error("the derived asset belongs to someone else");
      return { asset: asset.publicKey.toString(), signature: null };
    }
    const r = await create(this.umi, {
      asset,
      owner: publicKey(wallet),
      name: cardName(e.moment),
      uri: this.uri(e.moment),
      plugins: [{ type: "Attributes", attributeList: cardAttributes(e) }],
    }).sendAndConfirm(this.umi, { confirm: { commitment: "confirmed" } });
    if (r.result.value.err) throw new Error("the mint transaction failed");
    return { asset: asset.publicKey.toString(), signature: base58.deserialize(r.signature)[0] };
  }

  async balanceSol(): Promise<number> {
    const b = await this.umi.rpc.getBalance(this.umi.identity.publicKey);
    return Number(b.basisPoints) / 1e9;
  }
}
