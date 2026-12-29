import { PageSkeleton } from "@/components/PageSkeleton";
import { Suspense } from "react";
import { readServerBoard } from "@/lib/catalog-server";
import { ExamsClient } from "@/components/ExamsClient";

export const dynamic = "force-dynamic";

export default async function ExamsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const rawB = Array.isArray(sp.b) ? sp.b[0] : sp.b;
  const explicitBoard = Boolean(rawB);
  const board = (rawB || "ssc").toLowerCase();
  const catalog = readServerBoard(board);

  return (
    <Suspense fallback={<PageSkeleton title="Exams" search />}>
      <ExamsClient initialBoard={board} initialCatalog={catalog} explicitBoard={explicitBoard} />
    </Suspense>
  );
}
