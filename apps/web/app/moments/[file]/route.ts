// /moments/<id>.json: the metadata a moment card's on-chain `uri` points at. Built once, static.
import { MOMENT_IDS, type MomentId } from "@/game/moments";
import { momentMetadata } from "@/game/momentCard";
import { settings } from "@/chain/config";

export const dynamicParams = false;
export const generateStaticParams = () => MOMENT_IDS.map((m) => ({ file: `${m}.json` }));

export async function GET(_: Request, { params }: { params: Promise<{ file: string }> }) {
  const id = (await params).file.replace(/\.json$/, "") as MomentId;
  if (!MOMENT_IDS.includes(id)) return new Response("not found", { status: 404 });
  return Response.json(momentMetadata(id, settings.siteUrl));
}
