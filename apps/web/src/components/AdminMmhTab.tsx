"use client";

import { useCallback, useEffect, useState } from "react";
import { CloudDownload, LogIn, LogOut, RefreshCw, Sparkles } from "lucide-react";
import { apiJson } from "@/lib/api";

type FeedItem = {
  id: string;
  section?: string;
  title?: string;
  board?: string;
  path?: string;
  qs?: number;
  status?: "new" | "imported" | "failed";
  checked_at?: number;
  imported_at?: number;
  error?: string;
};

type Status = { connected: boolean; expired?: boolean; username?: string; expires_at?: number };
type Feed = { last_check_at?: string; items: FeedItem[] };

const card = "bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl";

export function AdminMmhTab() {
  const [status, setStatus] = useState<Status | null>(null);
  const [feed, setFeed] = useState<Feed>({ items: [] });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      const [st, fd] = await Promise.all([
        apiJson<Status>("/admin/mmh/status"),
        apiJson<Feed>("/admin/mmh/feed"),
      ]);
      setStatus(st);
      setFeed(fd);
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "Could not load MMH status");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const login = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await apiJson<{ username: string }>("/admin/mmh/login", {
        method: "POST", body: JSON.stringify({ email, password }),
      });
      setPassword("");
      setOk(true);
      setMsg(`Signed in to MockMatrixHub as ${r.username}`);
      await load();
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "MMH login failed");
    } finally { setBusy(false); }
  };

  const logout = async () => {
    setBusy(true);
    try { await apiJson("/admin/mmh/logout", { method: "POST" }); await load(); } finally { setBusy(false); }
  };

  const check = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await apiJson<{ total_new: number }>("/admin/mmh/check", { method: "POST" });
      setOk(true);
      setMsg(`Checked MMH: ${r.total_new} new mock${r.total_new === 1 ? "" : "s"}`);
      await load();
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "Check failed");
    } finally { setBusy(false); }
  };

  const importPicked = async () => {
    const items = feed.items.filter((i) => picked[`${i.id}|${i.section || ""}`]);
    if (!items.length) { setMsg("Select at least one mock first."); setOk(false); return; }
    setBusy(true); setMsg("");
    try {
      const r = await apiJson<{ imported: number; failed: number }>("/admin/mmh/import", {
        method: "POST",
        body: JSON.stringify({ items: items.map((i) => ({ id: i.id, section: i.section || "", board: i.board || "", exam: i.path || "" })) }),
      });
      setOk(r.failed === 0);
      setMsg(`Imported ${r.imported}${r.failed ? `, ${r.failed} failed` : ""}.`);
      setPicked({});
      await load();
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "Import failed");
    } finally { setBusy(false); }
  };

  const pending = feed.items.filter((i) => i.status !== "imported");

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex items-center gap-2 mb-2">
          <Sparkles className="w-4 h-4 text-emerald-500" />
          <h3 className="text-sm font-bold">MMH Sync</h3>
          {status?.connected ? (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              Connected · {status.username}
            </span>
          ) : (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20">
              {status?.expired ? "Session expired" : "Not connected"}
            </span>
          )}
        </div>
        {!status?.connected ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <input className="bg-muted border border-border rounded-xl px-3 py-2 text-sm" placeholder="MMH email"
              value={email} onChange={(e) => setEmail(e.target.value)} />
            <input className="bg-muted border border-border rounded-xl px-3 py-2 text-sm" placeholder="MMH password" type="password"
              value={password} onChange={(e) => setPassword(e.target.value)} />
            <button className="cp-button cp-primary inline-flex items-center gap-2" disabled={busy || !email || !password} onClick={() => void login()}>
              <LogIn className="w-4 h-4" /> Sign in to MockMatrixHub
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button className="cp-button inline-flex items-center gap-2" disabled={busy} onClick={() => void check()}>
              <RefreshCw className="w-4 h-4" /> Check for new mocks
            </button>
            <button className="cp-button inline-flex items-center gap-2" disabled={busy} onClick={() => void logout()}>
              <LogOut className="w-4 h-4" /> Sign out of MMH
            </button>
          </div>
        )}
        {msg && <p className={`mt-2 text-[12px] ${ok ? "text-emerald-400" : "text-amber-400"}`}>{msg}</p>}
      </div>

      <div className={card}>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-bold">New mocks feed {feed.last_check_at ? <span className="text-[11px] text-muted-foreground">· last check {feed.last_check_at}</span> : null}</h3>
          <button className="cp-button inline-flex items-center gap-2" disabled={busy || !pending.length} onClick={() => void importPicked()}>
            <CloudDownload className="w-4 h-4" /> Import selected
          </button>
        </div>
        {!feed.items.length ? (
          <p className="text-sm text-muted-foreground">Nothing yet. Sign in and run a check.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase text-muted-foreground">
                  <th className="p-2"></th><th className="p-2">Mock</th><th className="p-2">Board</th><th className="p-2">Qs</th><th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {feed.items.map((i) => {
                  const key = `${i.id}|${i.section || ""}`;
                  return (
                    <tr key={key} className="border-t border-border">
                      <td className="p-2">
                        <input type="checkbox" checked={!!picked[key]} disabled={i.status === "imported"}
                          onChange={(e) => setPicked((cur) => ({ ...cur, [key]: e.target.checked }))} />
                      </td>
                      <td className="p-2">{i.title || i.id}<div className="text-[11px] text-muted-foreground">{i.id}{i.section ? ` · ${i.section}` : ""}</div></td>
                      <td className="p-2">{i.board || "—"}</td>
                      <td className="p-2">{i.qs || "—"}</td>
                      <td className="p-2">
                        <span className={i.status === "imported" ? "text-emerald-400" : i.status === "failed" ? "text-red-400" : "text-amber-400"}>
                          {i.status || "new"}
                        </span>
                        {i.error ? <div className="text-[11px] text-red-400">{i.error}</div> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
