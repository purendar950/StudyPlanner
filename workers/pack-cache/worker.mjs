// Private service-to-service endpoint. No B2 account credentials are stored here.
// GET only probes the local cache. POST needs a short-lived, backend-signed B2 URL.
const reply = (status, body = null) => new Response(body, {
  status, headers: { "Cache-Control": "private, no-store", "Content-Type": "application/octet-stream" }
})

export default {
  async fetch(request, env, ctx) {
    if (!env.PACK_SECRET || env.PACK_SECRET.length < 32 ||
        request.headers.get("Authorization") !== "Bearer " + env.PACK_SECRET) return reply(403)
    const url = new URL(request.url)
    const key = url.pathname.slice(1)
    if (url.search || !/^(qb\/|packs\/)[a-zA-Z0-9._/-]+\.json(\.gz)?$/.test(key)
        || key.includes("..") || key.includes("//")) return reply(400)
    if (!["GET", "POST"].includes(request.method)) return reply(405)
    const cacheKey = new Request(url.origin + "/internal/" + env.B2_BUCKET + "/" + key)
    const cache = caches.default
    const hit = await cache.match(cacheKey)
    if (hit) return reply(200, hit.body)
    if (request.method === "GET") return reply(204)
    let src
    try { src = new URL(request.headers.get("X-Signed-Source")) }
    catch { return reply(400) }
    if (!src.searchParams.has("X-Amz-Signature") || src.username || src.password ||
        !((src.origin === "https://" + env.B2_HOST && src.pathname === "/" + env.B2_BUCKET + "/" + key)
        || (src.origin === "https://s3.us-east-1.strg.net" && src.pathname === "/studyplanner/private/" + key)
        || (src.origin === "https://" + env.B2_BUCKET + "." + env.B2_HOST && src.pathname === "/" + key))) {
      return reply(403)
    }
    const upstream = await fetch(src, {redirect: "manual", cache: "no-store"})
    if (upstream.status !== 200) return reply(upstream.status === 404 ? 404 : 502)
    // Cache only immutable content-addressed packs. Never store the signed URL.
    if (/^qb\/(?:indexed|banks)\/[a-f0-9]{64}\.json\.gz$/.test(key)) {
      const copy = upstream.clone()
      ctx.waitUntil(cache.put(cacheKey, new Response(copy.body, {
        headers: {"Cache-Control": "public, max-age=86400", "Content-Type": "application/octet-stream"}
      })).catch(() => {}))
    }
    return reply(200, upstream.body)
  }
}
