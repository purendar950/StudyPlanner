import { getAdminCatalogTests, readServerBoards } from "@/lib/catalog-server";
import { AdminClient } from "@/components/AdminClient";

export const dynamic = "force-dynamic";

export default function AdminPage() {
  const { boards } = readServerBoards();
  const catalogTests = getAdminCatalogTests();
  return <AdminClient boards={boards} catalogTests={catalogTests} />;
}
