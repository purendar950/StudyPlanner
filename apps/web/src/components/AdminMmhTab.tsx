"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, CheckCircle2, Clock, CloudDownload, Database, LogIn, LogOut,
  RefreshCw, ShieldCheck, Sparkles,
} from "lucide-react";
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

const keyOf = (i: FeedItem) => `${i.id}|${i.section || ""}`;

const fmtTs = (sec?: number) => {
  if (!sec) return "—";
  try {
    return new Date(sec * 1000).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
};

function StatusPill({ status }: { status: Status | null }) {
  if (!status) return null;
  const base = "inline-flex items-center gap-1.5 text-[11px] font-bold px-3 py-1 rounded-full border";
  if (status.connected) {
    return (
      <span className={`${base} bg-emerald-500/10 text-emerald-400 border-emerald-500/25`}>
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
        Connected · {status.username}
      </span>
    );
  }
  if (status.expired) {
    return (
      <span className={`${base} bg-amber-500/10 text-amber-400 border-amber-500/25`}>
        <Clock className="w-3 h-3" /> Session expired
      </span>
    );
  }
  return (
    <span className={`${base} bg-white/5 text-muted-foreground border-border`}>
      <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground" /> Not connected
    </span>
  );
}

function FeedStatus({ s }: { s?: string }) {
  if (s === "imported") {
    return <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/25"><CheckCircle2 className="w-3 h-3" /> imported</span>;
  }
  if (s === "failed") {
    return <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-500/10 text-red-400 border border-red-500/25"><AlertTriangle className="w-3 h-3" /> failed</span>;
  }
  return <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-400 border border-sky-500/25">new</span>;
}

export function AdminMmhTab() {
  const [status, setStatus] = useState<Status | null>(null);
  const [feed, setFeed] = useState<Feed>({ items: [] });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"load" | "login" | "check" | "import" | "logout" | "">("load");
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

  useEffect(() => { void load().finally(() => setBusy("")); }, [load]);

  const login = async () => {
    setBusy("login"); setMsg("");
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
    } finally { setBusy(""); }
  };

  const logout = async () => {
    setBusy("logout");
    try { await apiJson("/admin/mmh/logout", { method: "POST" }); setMsg(""); await load(); } finally { setBusy(""); }
  };

  const check = async () => {
    setBusy("check"); setMsg("");
    try {
      const r = await apiJson<{ total_new: number }>("/admin/mmh/check", { method: "POST" });
      setOk(true);
      setMsg(`Checked MMH · ${r.total_new} new mock${r.total_new === 1 ? "" : "s"} found`);
      await load();
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "Check failed");
    } finally { setBusy(""); }
  };

  const importPicked = async () => {
    const items = feed.items.filter((i) => picked[keyOf(i)] && i.status !== "imported");
    if (!items.length) { setMsg("Select at least one mock first."); setOk(false); return; }
    setBusy("import"); setMsg("");
    try {
      const r = await apiJson<{ imported: number; failed: number }>("/admin/mmh/import", {
        method: "POST",
        body: JSON.stringify({
          items: items.map((i) => ({
            id: i.id, section: i.section || "", board: i.board || "", exam: i.path || "",
          })),
        }),
      });
      setOk(r.failed === 0);
      setMsg(`Imported ${r.imported} mock${r.imported === 1 ? "" : "s"}${r.failed ? ` · ${r.failed} failed` : ""}.`);
      setPicked({});
      await load();
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "Import failed");
    } finally { setBusy(""); }
  };

  const counts = useMemo(() => {
    const c = { new: 0, imported: 0, failed: 0 };
    for (const i of feed.items) {
      if (i.status === "imported") c.imported += 1;
      else if (i.status === "failed") c.failed += 1;
      else c.new += 1;
    }
    return c;
  }, [feed.items]);

  const eligible = feed.items.filter((i) => i.status !== "imported");
  const pickedCount = eligible.filter((i) => picked[keyOf(i)]).length;
  const allPicked = eligible.length > 0 && pickedCount === eligible.length;

  return (
    <div className="space-y-5">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-3xl border border-border bg-gradient-to-br from-card via-card to-emerald-500/5 p-5 sm:p-6 shadow-xl">
        <div className="pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center gap-4">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400/25 to-sky-500/20 border border-emerald-400/25">
            <Sparkles className="h-6 w-6 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold tracking-tight">MockMatrixHub Sync</h2>
            <p className="text-xs text-muted-foreground">Pull newly published mocks from mockmatrixhub.in into your catalog.</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <StatusPill status={status} />
          </div>
        </div>
      </div>

      {/* Sign in / actions */}
      <div className="rounded-3xl border border-border bg-card p-5 sm:p-6 shadow-xl">
        {!status?.connected ? (
          <>
            <div className="mb-4 flex items-center gap-2">
              <LogIn className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-bold">Sign in to MockMatrixHub</h3>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Email</span>
                <input
                  className="w-full rounded-xl border border-border bg-muted px-3 py-2.5 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-emerald-500/50"
                  placeholder="you@example.com"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Password</span>
                <input
                  className="w-full rounded-xl border border-border bg-muted px-3 py-2.5 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-emerald-500/50"
                  placeholder="••••••••"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && email && password && busy !== "login") void login(); }}
                />
              </label>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                className="cp-button cp-primary inline-flex items-center gap-2 disabled:opacity-50"
                disabled={busy !== "" || !email || !password}
                onClick={() => void login()}
              >
                {busy === "login" ? <RefreshCw className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
                Sign in to MockMatrixHub
              </button>
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" /> Password is used once and never stored.
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold">Session</h3>
              <span className="text-[11px] text-muted-foreground">expires {fmtTs(status?.expires_at)}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="cp-button cp-primary inline-flex items-center gap-2 disabled:opacity-50" disabled={busy !== ""} onClick={() => void check()}>
                {busy === "check" ? <RefreshCw className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                Check for new mocks
              </button>
              <button className="cp-button inline-flex items-center gap-2 disabled:opacity-50" disabled={busy !== ""} onClick={() => void logout()}>
                <LogOut className="h-4 w-4" /> Sign out of MMH
              </button>
            </div>
          </>
        )}
        {msg && (
          <p className={`mt-3 flex items-center gap-1.5 text-[12px] ${ok ? "text-emerald-400" : "text-amber-400"}`}>
            {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />} {msg}
          </p>
        )}
      </div>

      {/* Feed */}
      <div className="rounded-3xl border border-border bg-card shadow-xl">
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-5 sm:p-6">
          <Database className="h-4 w-4 text-sky-400" />
          <h3 className="text-sm font-bold">New mocks feed</h3>
          <span className="text-[11px] text-muted-foreground">{feed.last_check_at ? `last check ${feed.last_check_at}` : "not checked yet"}</span>
          <div className="ml-auto flex items-center gap-2">
            <span className="rounded-full border border-sky-500/25 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-bold text-sky-400">{counts.new} new</span>
            <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-400">{counts.imported} imported</span>
            {counts.failed > 0 && <span className="rounded-full border border-red-500/25 bg-red-500/10 px-2.5 py-0.5 text-[11px] font-bold text-red-400">{counts.failed} failed</span>}
            <button
              className="cp-button inline-flex items-center gap-2 disabled:opacity-50"
              disabled={busy !== "" || pickedCount === 0}
              onClick={() => void importPicked()}
            >
              {busy === "import" ? <RefreshCw className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
              Import {pickedCount ? `(${pickedCount})` : "selected"}
            </button>
          </div>
        </div>

        {!feed.items.length ? (
          <div className="p-10 text-center">
            <CloudDownload className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
            <p className="text-sm font-semibold">Nothing in the feed yet</p>
            <p className="text-xs text-muted-foreground">Sign in to MockMatrixHub and run a check to discover newly published mocks.</p>
          </div>
        ) : (
          <div className="max-h-[520px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur">
                <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="w-10 p-3">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allPicked}
                      onChange={(e) => {
                        const next: Record<string, boolean> = {};
                        if (e.target.checked) for (const i of eligible) next[keyOf(i)] = true;
                        setPicked(next);
                      }}
                    />
                  </th>
                  <th className="p-3">Mock</th>
                  <th className="p-3">Board</th>
                  <th className="p-3">Qs</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Checked</th>
                </tr>
              </thead>
              <tbody>
                {feed.items.map((i) => {
                  const k = keyOf(i);
                  return (
                    <tr key={k} className="border-t border-border/70 transition-colors hover:bg-white/[0.02]">
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={!!picked[k]}
                          disabled={i.status === "imported"}
                          onChange={(e) => setPicked((cur) => ({ ...cur, [k]: e.target.checked }))}
                        />
                      </td>
                      <td className="p-3">
                        <div className="font-medium">{i.title || i.id}</div>
                        <div className="text-[11px] text-muted-foreground">{i.id}{i.section ? ` · ${i.section}` : ""}</div>
                      </td>
                      <td className="p-3 uppercase">{i.board || "—"}</td>
                      <td className="p-3">{i.qs || "—"}</td>
                      <td className="p-3">
                        <FeedStatus s={i.status} />
                        {i.error ? <div className="mt-1 max-w-[280px] text-[11px] text-red-400">{i.error}</div> : null}
                      </td>
                      <td className="p-3 text-[11px] text-muted-foreground">{fmtTs(i.checked_at)}</td>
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
