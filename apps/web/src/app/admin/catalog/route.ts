import { NextResponse } from "next/server";
import { getAdminCatalogTests } from "@/lib/catalog-server";

export const dynamic = "force-dynamic";

/**
 * Catalog index for the admin panel.
 *
 * Kept out of /admin's server payload so anonymous visitors don't download
 * ~3.4 MB of catalog data; the client only fetches it after /admin/whoami
 * confirms an admin role.
 */
export function GET() {
  return NextResponse.json(getAdminCatalogTests());
}
