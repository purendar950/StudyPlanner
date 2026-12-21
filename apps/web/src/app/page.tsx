import { readServerBoards, readServerFeatured } from "@/lib/catalog-server";
import { HomeGate } from "@/components/HomeGate";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const { boards, allExams } = readServerBoards();
  const featured = readServerFeatured();
  return <HomeGate initialBoards={boards} initialExams={allExams} initialFeatured={featured} />;
}
