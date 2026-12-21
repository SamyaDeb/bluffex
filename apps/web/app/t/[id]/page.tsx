import { notFound } from "next/navigation";
import { TablePage } from "@/ui/live/TablePage";

// Join by link: the link holds only the table id. `?watch=1` opens it as a spectator: no
// wallet, no login, public state only.
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id) || BigInt(id) >= 2n ** 64n) notFound();
  return <TablePage id={id} watch={(await searchParams).watch === "1"} />;
}
