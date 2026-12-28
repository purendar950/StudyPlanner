import { archive } from "@/data/current-affairs/archive";

// Public news only. The generated archive, not a request path, selects the source.
export const dynamic = "force-static";
export const dynamicParams = false;
export function generateStaticParams() {
  return archive.map(({key}) => ({month:key}));
}
export async function GET(_request: Request, {params}: {params: Promise<{month:string}>}) {
  const {month} = await params;
  const entry = archive.find(m => m.key === month);
  if (!entry) return new Response(null, {status:404});
  return Response.json(entry.data, {headers:{"Cache-Control":"public, max-age=300, s-maxage=3600"}});
}
