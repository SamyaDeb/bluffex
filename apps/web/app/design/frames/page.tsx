import { FramesGallery } from "./FramesGallery";

export default async function FramesPage({ searchParams }: { searchParams: Promise<{ stage?: string; banner?: string; fx?: string }> }) {
  const { stage, banner, fx } = await searchParams;
  const n = stage ? Number(stage) : null;
  return <FramesGallery key={`${n ?? "all"}-${banner ?? ""}`} stage={n && n >= 1 && n <= 13 ? n : null} banner={banner ?? null} fx={fx ?? null} />;
}
