import { readServerBoards, readServerFeatured } from "@/lib/catalog-server";
import { HomeClient } from "@/components/HomeClient";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const { boards, allExams } = readServerBoards();
  const featured = readServerFeatured();
  return <HomeClient initialBoards={boards} initialExams={allExams} initialFeatured={featured} />;
}
