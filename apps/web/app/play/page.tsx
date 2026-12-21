import { PracticeTable } from "./PracticeTable";

export default async function PlayPage({ searchParams }: { searchParams: Promise<{ seats?: string; demo?: string }> }) {
  const { seats, demo } = await searchParams;
  const n = Math.min(4, Math.max(2, Number(seats) || 3));
  return <PracticeTable key={n} seats={n} demo={demo !== undefined} />;
}
