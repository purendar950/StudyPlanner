import { MathsBestClient } from "../MathsBestClient";

export default async function MathsBestChapterPage({ params }: { params: Promise<{ chapter: string }> }) {
  const { chapter } = await params;
  return <MathsBestClient chapterName={decodeURIComponent(chapter)} />;
}
