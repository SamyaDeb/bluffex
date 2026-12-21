"use client";
import { LiveTable } from "./LiveTable";

export function TablePage({ id, watch = false }: { id: string; watch?: boolean }) {
  return <LiveTable key={`${id}:${watch}`} id={BigInt(id)} watch={watch} />;
}
