import { NextResponse, type NextRequest } from "next/server";
import { getAdminCatalogTests } from "@/lib/catalog-server";
export const dynamic = "force-dynamic";

/**
 * Catalog index for the admin panel.
 *
 * Kept out of /admin's server payload so anonymous visitors don't download
 * ~3.4 MB of catalog data. The client fetches it after /admin/whoami
 * confirms an admin role — and this route re-verifies that server-side by
 * forwarding the caller's Supabase JWT to the backend admin check, so the
 * catalog is never served to unauthenticated or non-admin callers.
 */
export async function GET(request: NextRequest) {
  const authorization = request.headers.get("authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return NextResponse.json({ error: "Login required" }, { status: 401 });
  }
  const backend = (process.env.FASTAPI_INTERNAL_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
  try {
    const whoami = await fetch(`${backend}/api/admin/whoami`, {
      headers: { Authorization: authorization },
      cache: "no-store",
    });
    if (whoami.status === 401) {
      return NextResponse.json({ error: "Login required" }, { status: 401 });
    }
    if (!whoami.ok) {
      return NextResponse.json({ error: "Admin access required" }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ error: "Admin check unavailable" }, { status: 503 });
  }
  return NextResponse.json(getAdminCatalogTests());
}
