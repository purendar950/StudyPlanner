import test from "node:test"
import assert from "node:assert/strict"
import worker from "./worker.mjs"

const env = { PACK_SECRET: "s".repeat(48), B2_BUCKET: "private", B2_HOST: "s3.example.org" }
const key = "qb/indexed/" + "a".repeat(64) + ".json.gz"
const src = "https://s3.example.org/private/" + key + "?X-Amz-Signature=sign"
async function send(method = "GET", source = src, secret = env.PACK_SECRET) {
  const pending = []
  const res = await worker.fetch(new Request("https://cache.example.org/" + key, {
    method, headers: { Authorization: "Bearer " + secret, "X-Signed-Source": source }
  }), env, { waitUntil: p => pending.push(p) })
  await Promise.all(pending)
  return res
}

test("require authorization on hits and misses, reject alternate origins, never forward credentials", async () => {
  const data = new Map()
  globalThis.caches = {default: {
    match: async k => data.get(k.url)?.clone(),
    put: async (k, v) => {data.set(k.url, v)}
  }}
  let calls = 0
  globalThis.fetch = async (url, options) => {
    calls++
    assert.equal(String(url), src)
    assert.equal(options.redirect, "manual")
    assert.equal(options.headers, undefined)
    return new Response("encoded")
  }
  assert.equal((await send("GET", src, "")).status, 403)
  assert.equal((await send()).status, 204)
  assert.equal((await send("POST", src.replace("/private/", "/other/"))).status, 403)
  assert.equal((await send("POST", src.replace("s3.", "fake."))).status, 403)
  assert.equal(calls, 0)
  assert.equal(await (await send("POST")).text(), "encoded")
  assert.equal(data.size, 1)
  assert.ok(![...data.keys()][0].includes("sign"))
  assert.equal((await send("GET", src, "invalid")).status, 403)
  const hit = await send()
  assert.equal(await hit.text(), "encoded")
  assert.equal(hit.headers.get("cache-control"), "private, no-store")
  assert.equal(calls, 1)
  data.clear()
  globalThis.fetch = async () => new Response(null, { status: 302 })
  assert.equal((await send("POST")).status, 502)
  const target = src.replace("s3.example.org", "s3.us-east-1.strg.net/studyplanner")
  assert.equal((await send("POST", target)).status, 502)
  assert.equal((await send("POST", target.replace("/private/", "/public/"))).status, 403)
  assert.equal(data.size, 0)
})
