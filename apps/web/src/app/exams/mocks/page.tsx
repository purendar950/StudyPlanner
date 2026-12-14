import { Suspense } from "react";
import { preloadServerMocksContext } from "@/lib/catalog-server";
import { MocksHubClient } from "@/components/MocksHubClient";

export const dynamic = "force-dynamic";

function firstStr(val: string | string[] | undefined): string {
  return Array.isArray(val) ? val[0] || "" : val || "";
}

export default async function MocksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const board = (firstStr(sp.b) || "ssc").toLowerCase();
  let exam = firstStr(sp.exam);
  if (!exam) {
    for (const k of Object.keys(sp)) {
      if (k && !["b", "p", "tab", "sec", "filter", "utm_source", "utm_medium", "utm_campaign"].includes(k)) {
        exam = k;
        break;
      }
    }
  }
  if (!exam) exam = "cgl";

  const pIds = firstStr(sp.p)
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  const tab = firstStr(sp.tab);
  const sec = firstStr(sp.sec);

  const { boardItemMeta, preloadedNodes } = preloadServerMocksContext(exam, board, pIds);

  return (
    <Suspense>
      <MocksHubClient
        initialExam={exam}
        initialBoard={board}
        initialPIds={pIds}
        initialTab={tab}
        initialSec={sec}
        initialItemMeta={boardItemMeta}
        initialPreloadedNodes={preloadedNodes}
      />
    </Suspense>
  );
}
