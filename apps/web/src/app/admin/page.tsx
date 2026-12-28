import "./admin.css";
import { readServerBoards } from "@/lib/catalog-server";
import { AdminClient } from "@/components/AdminClient";

export const dynamic = "force-dynamic";

export default function AdminPage() {
  const { boards } = readServerBoards();
  // The catalog index is fetched client-side after the admin role check
  // (see /admin/catalog) instead of being embedded in this page's payload.
  return <AdminClient boards={boards} initialCatalogTests={[]} />;
}
