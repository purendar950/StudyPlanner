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
  exam?: string;
  src_file?: string;
  path?: string;
  qs?: number;
  type?: string;
  whats_new?: boolean;
  whats_new_title?: string;
  whats_new_date?: string;
  review?: string;
  revision?: string;
  changes?: Partial<Record<"title" | "qs" | "revision", string | number>>;
  list_key?: string;
  kind?: string;
  duplicates?: number;
  status?: "new" | "imported" | "failed";
  checked_at?: number;
  imported_at?: number;
  error?: string;
};

type WhatsNewStatus = {
  last_sync_at?: string;
  sync_mode?: string;
  remaining_pending?: number;
  last_imported?: number;
};

type Status = {
  connected: boolean;
  expired?: boolean;
  can_refresh?: boolean;
  username?: string;
  expires_at?: number;
  last_whats_new_at?: string;
  remaining_pending?: number;
};
type MigrateResult = {
  targetEmail?: string;
  targetUsername?: string;
  mmhUsername?: string;
  attempts?: {
    quizzesFound: number;
    rowsFound: number;
    inserted: number;
    skipped: number;
    failed: number;
    errors?: string[];
  };
  saved?: {
    total: number;
    foldersCreated: number;
    inserted: number;
    skipped: number;
    failed: number;
  };
};

type Queue = "new" | "updated" | "failed" | "history";
const queues: Record<Queue, string> = {new: "New", updated: "Updated", failed: "Failed", history: "History"};
function queueOf(item: FeedItem): Queue {
  if (item.status === "imported") return item.review ? "updated" : "history";
  return item.status === "failed" ? "failed" : "new";
}
type Feed = { warnings?: string[]; last_existing?: number; last_new?: number; last_check_at?: string; items: FeedItem[] };

const keyOf = (i: FeedItem) => `${i.id}|${i.section || ""}`;

const fmtTs = (sec?: number) => {
  if (!sec) return "—";
  try {
    return new Date(sec * 1000).toLocaleString(undefined, {
      day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
    });
  } catch {
    return "—";
  }
};

export function AdminMmhTab() {
  const [status, setStatus] = useState<Status | null>(null);
  const [feed, setFeed] = useState<Feed>({ items: [] });
  const [whatsNew, setWhatsNew] = useState<WhatsNewStatus>({});
  const [syncMode, setSyncMode] = useState<"all" | "whats_new">("all");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"load" | "login" | "check" | "import" | "logout" | "whats_new" | "migrate" | "">("load");
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState(false);
  const [migTargetEmail, setMigTargetEmail] = useState("");
  const [migMmhEmail, setMigMmhEmail] = useState("");
  const [migMmhPassword, setMigMmhPassword] = useState("");
  const [migAttempts, setMigAttempts] = useState(true);
  const [migSaved, setMigSaved] = useState(true);
  const [migMsg, setMigMsg] = useState("");
  const [migOk, setMigOk] = useState(false);
  const [migResult, setMigResult] = useState<MigrateResult | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [queue, setQueue] = useState<Queue>("new");
  const [visible, setVisible] = useState(50);
  const [flt, setFlt] = useState<string>("all");
  const [importType, setImportType] = useState<"" | "free" | "paid">("");
  const [importListKey, setImportListKey] = useState<"" | "full_mocks" | "chapter_sets">("");
  const [examOverride, setExamOverride] = useState("");

  const load = useCallback(async () => {
    try {
      const [st, fd, wn] = await Promise.all([
        apiJson<Status>("/admin/mmh/status"),
        apiJson<Feed>("/admin/mmh/feed"),
        apiJson<WhatsNewStatus>("/admin/mmh/whats-new").catch(() => ({})),
      ]);
      setStatus(st);
      setFeed(fd);
      setPicked({});
      setWhatsNew(wn);
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "Could not load MMH status");
    }
  }, []);

  useEffect(() => { void load().finally(() => setBusy("")); }, [load]);

  const login = async () => {
    setBusy("login"); setMsg("");
    try {
      const r = await apiJson<{ username: string; expires_at: number }>("/admin/mmh/login", {
        method: "POST", body: JSON.stringify({ email, password }),
      });
      setPassword("");
      setOk(true);
      setMsg(`Signed in to MockMatrixHub as ${r.username}`);
      // Optimistic: flip the UI even if re-reading the stored session fails.
      setStatus({ connected: true, username: r.username, expires_at: r.expires_at });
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
      const r = await apiJson<{ total_new: number; errors?: string[] }>("/admin/mmh/check", { method: "POST" });
      const warn = r.errors?.length ? ` · ${r.errors.length} catalog warning${r.errors.length === 1 ? "" : "s"}` : "";
      setOk(true);
      setMsg(`Checked MMH · ${r.total_new} new mock${r.total_new === 1 ? "" : "s"} found${warn}`);
      await load();
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "Check failed");
    } finally { setBusy(""); }
  };

  const migrateUser = async () => {
    const cleanTarget = migTargetEmail.trim();
    if (!cleanTarget) {
      setMigOk(false);
      setMigMsg("Enter the StudyPlanner user's email or username.");
      return;
    }
    if (!migAttempts && !migSaved) {
      setMigOk(false);
      setMigMsg("Select at least Attempts or Saved Questions to migrate.");
      return;
    }
    setBusy("migrate");
    setMigMsg("");
    setMigResult(null);
    try {
      const r = await apiJson<MigrateResult>("/admin/mmh/migrate-user", {
        method: "POST",
        body: JSON.stringify({
          target_email: cleanTarget,
          mmh_email: migMmhEmail.trim(),
          mmh_password: migMmhPassword,
          migrate_attempts: migAttempts,
          migrate_saved: migSaved,
        }),
      });
      setMigMmhPassword("");
      setMigResult(r);
      const a = r.attempts;
      const s = r.saved;
      const hasFail = Boolean((a && a.failed > 0) || (s && s.failed > 0));
      setMigOk(!hasFail);
      setMigMsg(
        `Migrated ${r.mmhUsername || "MMH"} → ${r.targetUsername || r.targetEmail}: ` +
        `${a ? `${a.inserted} attempts imported (${a.skipped} skipped)` : ""}` +
        `${a && s ? " · " : ""}` +
        `${s ? `${s.inserted} saved imported (${s.skipped} skipped)` : ""}`
      );
    } catch (e) {
      setMigOk(false);
      setMigMsg(e instanceof Error ? e.message : "User migration failed");
    } finally {
      setBusy("");
    }
  };

  const syncWhatsNew = async () => {
    setBusy("whats_new"); setMsg("");
    try {
      const r = await apiJson<{
        ok: boolean;
        reason?: string;
        imported: number;
        skipped?: number;
        failed: number;
        discovered_new: number;
        remaining_pending: number;
      }>(`/admin/mmh/sync-whats-new?mode=${syncMode}`, { method: "POST" });
      if (!r.ok && r.reason === "MMH_SESSION_EXPIRED") {
        setOk(false);
        setMsg(`MMH session expired (${r.remaining_pending} new mock${r.remaining_pending === 1 ? "" : "s"} queued). Sign in above to resume auto-import.`);
      } else {
        setOk(r.failed === 0);
        setMsg(
          `Auto-sync: imported ${r.imported} into STRG` +
          (r.skipped ? ` · skipped ${r.skipped} already added` : "") +
          (r.remaining_pending ? ` · ${r.remaining_pending} remaining in queue` : "") +
          (r.failed ? ` · ${r.failed} failed` : "")
        );
      }
      await load();
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "Auto-sync failed");
    } finally { setBusy(""); }
  };

  const importPicked = async () => {
    const items = eligible.filter(i => picked[keyOf(i)]);
    if (queue === "updated" && items.length && !window.confirm(
      `Replace the questions in ${items.length} selected test(s) with the current MMH versions? Existing access settings will be kept.`
    )) return;
    if (!items.length) { setMsg("Select at least one mock first."); setOk(false); return; }
    setBusy("import"); setMsg("");
    try {
      const r = await apiJson<{ imported: number; skipped?: number; failed: number; stopped_early?: boolean }>("/admin/mmh/import", {
        method: "POST",
        body: JSON.stringify({
          items: items.map((i) => ({
            id: i.id,
            section: i.section || "",
            board: i.board || "",
            exam: (queue === "new" && examOverride.trim()) || i.exam || (i.path ? i.path.split("/").pop() : "") || "",
            src_file: queue === "new" && examOverride.trim() ? "" : i.src_file || "",
            list_key: importListKey || i.list_key || "full_mocks",
            kind: importListKey ? (importListKey === "chapter_sets" ? "subject" : "full") : i.kind || "full",
            type: queue === "new" ? importType : "",
            review: queue === "updated" ? i.review : undefined,
          })),
        }),
      });
      setOk(r.failed === 0);
      setMsg(
        `${queue === "updated" ? "Updated" : "Imported"} ${r.imported} mock${r.imported === 1 ? "" : "s"}` +
        (r.skipped ? ` · skipped ${r.skipped} already added` : "") +
        (r.failed ? ` · ${r.failed} failed` : "") +
        (r.stopped_early ? ". Batch time limit reached. Select the remaining tests to continue." : ".")
      );
      setPicked({});
      await load();
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : "Import failed");
    } finally { setBusy(""); }
  };

  const counts = useMemo(() => {
    const result = { new: 0, updated: 0, failed: 0, history: 0 };
    for (const item of feed.items) result[queueOf(item)]++;
    return result;
  }, [feed.items]);
  const rows = useMemo(() => feed.items.filter(i => queueOf(i) === queue), [feed.items, queue]);
  const switchFilter = (filter: string) => {
    setPicked({});
    setFlt(filter);
    setVisible(50);
  };
  const boards = useMemo(() => {
    const b = new Map<string, number>();
    for (const i of rows) {
      const k = String(i.board || "").toLowerCase();
      if (k) b.set(k, (b.get(k) || 0) + 1);
    }
    return [...b.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const topCount = rows.filter((i) => /-TOP\b|TOP-/.test(i.id)).length;
  const wnCount = rows.filter((i) => i.whats_new).length;
  const shown = rows.filter((i) =>
    flt === "all"
      ? true
      : flt === "whats_new"
      ? Boolean(i.whats_new)
      : flt === "top"
      ? /-TOP\b|TOP-/.test(i.id)
      : String(i.board || "").toLowerCase() === flt
  );
  const page = shown.slice(0, visible);
  const eligible = queue === "history" ? [] : page;
  const action = queue === "updated" ? "Approve update" : queue === "failed" ? "Retry" : "Import";
  const pickedCount = eligible.filter((i) => picked[keyOf(i)]).length;
  const allPicked = eligible.length > 0 && pickedCount === eligible.length;

  const statusPill = status?.connected ? (
    <span className="mmh-sync-pill is-on"><span className="mmh-sync-dot" /> Connected · {status.username}</span>
  ) : status?.expired ? (
    <span className="mmh-sync-pill is-warn"><Clock size={12} /> Session expired</span>
  ) : (
    <span className="mmh-sync-pill"><span className="mmh-sync-dot" /> Not connected</span>
  );

  return (
    <div className="mmh-sync">
      <div className="mmh-sync-hero">
        <div className="mmh-sync-hero-ico"><Sparkles size={20} /></div>
        <div>
          <h2>MMH Smart Sync</h2>
          <p>Only new tests import automatically. Review changes to existing tests before applying them.</p>
        </div>
        {statusPill}
      </div>

      <div className="mmh-sync-card">
        {!status?.connected ? (
          <>
            <div className="mmh-sync-card-h">
              <LogIn size={15} />
              <h3>Sign in to MockMatrixHub</h3>
            </div>
            <div className="mmh-sync-form">
              <label>
                <span className="mmh-sync-label">Email</span>
                <input className="mmh-sync-input" autoComplete="username" placeholder="you@example.com"
                  value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label>
                <span className="mmh-sync-label">Password</span>
                <input className="mmh-sync-input" type="password" autoComplete="current-password" placeholder="••••••••"
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && email && password && busy !== "login") void login(); }} />
              </label>
            </div>
            <div className="mmh-sync-card-h" style={{ marginTop: 12, marginBottom: 0 }}>
              <button className="mmh-sync-btn is-primary" disabled={busy !== "" || !email || !password} onClick={() => void login()}>
                {busy === "login" ? <RefreshCw size={14} className="animate-spin" /> : <LogIn size={14} />}
                Sign in to MockMatrixHub
              </button>
              <span className="mmh-sync-hint"><ShieldCheck size={13} /> Password is used once and never stored.</span>
            </div>
          </>
        ) : (
          <>
            <div className="mmh-sync-card-h">
              <h3>Session</h3>
              <span className="mmh-sync-sub">
                expires {fmtTs(status.expires_at)}
                {status.can_refresh ? " · auto-refresh ready" : ""}
              </span>
              <div className="mmh-sync-actions">
                <select
                  className="mmh-sync-input"
                  style={{ padding: "5px 8px", width: "auto", fontSize: 12 }}
                  value={syncMode}
                  onChange={(e) => setSyncMode(e.target.value as "all" | "whats_new")}
                  aria-label="Auto-sync scope"
                >
                  <option value="all">Full catalogue</option>
                  <option value="whats_new">MMH What&apos;s New Only</option>
                </select>
                <button className="mmh-sync-btn is-primary" disabled={busy !== ""} onClick={() => void syncWhatsNew()}>
                  {busy === "whats_new" ? <RefreshCw size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  Sync New Only
                </button>
                <button className="mmh-sync-btn" disabled={busy !== ""} onClick={() => void check()}>
                  {busy === "check" ? <RefreshCw size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  Check only
                </button>
                <button className="mmh-sync-btn" disabled={busy !== ""} onClick={() => void logout()}>
                  <LogOut size={14} /> Sign out of MMH
                </button>
              </div>
            </div>
          </>
        )}
        {msg && (
          <p className={`mmh-sync-msg${ok ? " is-ok" : ""}`}>
            {ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />} {msg}
          </p>
        )}
      </div>

      <div className="mmh-sync-status-strip">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
          <span className="mmh-sync-dot" style={{ color: status?.connected ? "var(--emerald)" : "var(--amber)" }} />
          <span>
            <b>Auto-Sync:</b> {whatsNew.last_sync_at ? `last run ${whatsNew.last_sync_at}` : "What’s New every 6 hours · Full check daily"}
            {whatsNew.remaining_pending ? ` · ${whatsNew.remaining_pending} queued` : ""}
          </span>
        </span>
        <span>STRG · {feed.last_existing ?? 0} already present at last check</span>
      </div>

      <div className="mmh-sync-card">
        {!!feed.warnings?.length && <div className="mmh-sync-msg" role="alert">
          Incomplete check · {feed.warnings.join(" · ")}
        </div>}
        <div className="mmh-sync-filter" aria-label="Sync status">
          {(Object.keys(queues) as Queue[]).map(key => (
            <button key={key} className={`mmh-sync-chip${queue === key ? " is-on" : ""}`}
              aria-pressed={queue === key} onClick={() => {setQueue(key); switchFilter("all"); setImportListKey("");}}>
              {queues[key]} · {counts[key]}
            </button>
          ))}
        </div>
        <div className="mmh-sync-card-h">
          <Database size={15} />
          <h3>{queue === "history" ? "Imported tests" : queue === "updated" ? "Changes awaiting approval" : queue === "failed" ? "Failed imports" : "New mocks"}</h3>
          <span className="mmh-sync-sub">{feed.last_check_at ? `last check ${feed.last_check_at}` : "not checked yet"}</span>
          <div className="mmh-sync-actions">
            {queue !== "history" && shown.length > 0 && (
              <button className="mmh-sync-btn" disabled={!status?.connected || busy !== "" || !pickedCount} onClick={() => void importPicked()}>
                {busy === "import" ? <RefreshCw size={14} className="animate-spin" /> : <CloudDownload size={14} />}
                {action} {pickedCount ? `(${pickedCount})` : "selected"}
              </button>
            )}
          </div>
        </div>

        {rows.length > 0 && (
          <>
            {queue === "new" && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <span style={{ color: "var(--muted)", fontWeight: 700 }}>Access:</span>
                <select
                  className="mmh-sync-input"
                  style={{ padding: "5px 8px", width: "auto" }}
                  value={importType}
                  onChange={(e) => setImportType(e.target.value as "" | "free" | "paid")}
                >
                  <option value="">Auto (from MMH)</option>
                  <option value="free">Free</option>
                  <option value="paid">Paid</option>
                </select>
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <span style={{ color: "var(--muted)", fontWeight: 700 }}>Bucket:</span>
                <select
                  className="mmh-sync-input"
                  style={{ padding: "5px 8px", width: "auto" }}
                  value={importListKey}
                  onChange={(e) => setImportListKey(e.target.value as "" | "full_mocks" | "chapter_sets")}
                >
                  <option value="">Auto (from MMH)</option>
                  <option value="full_mocks">Full Mocks</option>
                  <option value="chapter_sets">Practice / Chapter Sets</option>
                </select>
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <span style={{ color: "var(--muted)", fontWeight: 700 }}>Exam ID:</span>
                <input
                  className="mmh-sync-input"
                  style={{ padding: "5px 8px", width: 130 }}
                  placeholder="Auto (e.g. cgl)"
                  value={examOverride}
                  onChange={(e) => setExamOverride(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""))}
                />
              </label>
            </div>}
            <div className="mmh-sync-filter">
              <button className={`mmh-sync-chip${flt === "all" ? " is-on" : ""}`} onClick={() => switchFilter("all")}>All · {rows.length}</button>
              {wnCount > 0 && (
                <button className={`mmh-sync-chip${flt === "whats_new" ? " is-on" : ""}`} onClick={() => switchFilter("whats_new")}>🆕 What&apos;s New · {wnCount}</button>
              )}
              {topCount > 0 && (
                <button className={`mmh-sync-chip${flt === "top" ? " is-on" : ""}`} onClick={() => switchFilter("top")}>⚡ TOP questions · {topCount}</button>
              )}
              {boards.map(([b, n]) => (
                <button key={b} className={`mmh-sync-chip${flt === b ? " is-on" : ""}`} onClick={() => switchFilter(b)}>{b.toUpperCase()} · {n}</button>
              ))}
            </div>
          </>
        )}
        {!shown.length ? (
          <div className="mmh-sync-empty">
            <CloudDownload size={36} />
            <b>{queue === "new" ? "No new tests waiting" : queue === "updated" ? "No changes to review" : queue === "failed" ? "No failed imports" : "No imports yet"}</b>
            {queue === "new" && <span>Check the catalogue or open History for previously imported tests.</span>}
          </div>
        ) : (
          <div className="mmh-sync-scroll">
            <table className="mmh-sync-table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}>
                    <input type="checkbox" disabled={!eligible.length} aria-label="Select all visible tests" checked={allPicked}
                      onChange={(e) => {
                        const next: Record<string, boolean> = {};
                        if (e.target.checked) for (const i of eligible) next[keyOf(i)] = true;
                        setPicked(next);
                      }} />
                  </th>
                  <th>Mock</th>
                  <th>Board</th>
                  <th>Qs</th>
                  <th>Status</th>
                  <th>Checked</th>
                </tr>
              </thead>
              <tbody>
                {page.map((i) => {
                  const k = keyOf(i);
                  return (
                    <tr key={k}>
                      <td>
                        <input type="checkbox" aria-label={`Select ${i.title || i.id}`} checked={!!picked[k]} disabled={queue === "history"}
                          onChange={(e) => setPicked((cur) => ({ ...cur, [k]: e.target.checked }))} />
                      </td>
                      <td>
                        <div className="mmh-sync-t-title" title={i.title || i.id}>{i.title || i.id}</div>
                        {queue === "updated" && Object.entries(i.changes || {}).map(([field, value]) =>
                          <div key={field} className="mmh-sync-sub">{field === "qs" ? "Questions" : field} · {i[field as "title" | "qs" | "revision"]} → {value}</div>)}
                        {!!i.duplicates && <div className="mmh-sync-sub">{i.duplicates} duplicate questions skipped</div>}
                        <div className="mmh-sync-t-id">{i.id}{i.section ? ` · ${i.section}` : ""}</div>
                      </td>
                      <td style={{ textTransform: "uppercase" }}>
                        {i.board || "—"}
                        {i.exam ? <div style={{ fontSize: 10.5, color: "var(--muted)", textTransform: "none" }}>{i.exam}</div> : null}
                      </td>
                      <td>{i.qs || "—"}</td>
                      <td>
                        <span className={`mmh-sync-badge ${i.status === "imported" ? "is-ok" : i.status === "failed" ? "is-err" : "is-new"}`}>
                          {queue === "updated" ? "review" : i.status || "new"}
                        </span>
                        {i.error ? <div className="mmh-sync-err">{i.error}</div> : null}
                      </td>
                      <td style={{ fontSize: 11, color: "var(--muted)" }}>{fmtTs(i.checked_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="mmh-sync-more">Showing {page.length} of {shown.length}
              {page.length < shown.length && <button className="mmh-sync-chip" onClick={() => setVisible(n => n + 50)}>Show more</button>}
            </div>
          </div>
        )}
      </div>

      <div className="mmh-sync-card">
        <div className="mmh-sync-card-h">
          <CloudDownload size={15} />
          <h3>Migrate User Attempts &amp; Saved Questions (MMH → StudyPlanner)</h3>
        </div>
        <p style={{ fontSize: 12.5, color: "var(--muted)", margin: "0 0 12px" }}>
          Import a user&apos;s historical MMH mock attempts and saved bookmarks directly into their StudyPlanner account (skips duplicates safely).
        </p>
        <div className="mmh-sync-form">
          <label>
            <span className="mmh-sync-label">StudyPlanner User Email / Username</span>
            <input
              className="mmh-sync-input"
              placeholder="user@example.com"
              value={migTargetEmail}
              onChange={(e) => setMigTargetEmail(e.target.value)}
            />
          </label>
          <label>
            <span className="mmh-sync-label">MMH Email (optional if connected above)</span>
            <input
              className="mmh-sync-input"
              placeholder={status?.connected ? `Using connected MMH (${status.username || "active"})` : "mmh-user@example.com"}
              value={migMmhEmail}
              onChange={(e) => setMigMmhEmail(e.target.value)}
            />
          </label>
          <label>
            <span className="mmh-sync-label">MMH Password (never stored)</span>
            <input
              className="mmh-sync-input"
              type="password"
              placeholder={status?.connected && !migMmhEmail ? "Optional when using connected session" : "••••••••"}
              value={migMmhPassword}
              onChange={(e) => setMigMmhPassword(e.target.value)}
            />
          </label>
        </div>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", marginTop: 12 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600 }}>
            <input type="checkbox" checked={migAttempts} onChange={(e) => setMigAttempts(e.target.checked)} />
            <span>Migrate Attempts (all exam groups)</span>
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600 }}>
            <input type="checkbox" checked={migSaved} onChange={(e) => setMigSaved(e.target.checked)} />
            <span>Migrate Saved Questions &amp; Folders</span>
          </label>
          <button
            className="mmh-sync-btn is-primary"
            disabled={busy !== "" || !migTargetEmail.trim() || (!migAttempts && !migSaved)}
            onClick={() => void migrateUser()}
          >
            {busy === "migrate" ? <RefreshCw size={14} className="animate-spin" /> : <CloudDownload size={14} />}
            Migrate User Data → StudyPlanner
          </button>
        </div>
        {migMsg && (
          <p className={`mmh-sync-msg${migOk ? " is-ok" : ""}`} style={{ marginTop: 12 }}>
            {migOk ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />} {migMsg}
          </p>
        )}
        {migResult && (
          <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted)", display: "flex", gap: 14, flexWrap: "wrap" }}>
            {migResult.attempts && (
              <span>
                <b>Attempts:</b> {migResult.attempts.quizzesFound} quizzes ({migResult.attempts.rowsFound} rows) ·{" "}
                <b>{migResult.attempts.inserted}</b> inserted · {migResult.attempts.skipped} skipped
                {migResult.attempts.failed ? ` · ${migResult.attempts.failed} failed` : ""}
              </span>
            )}
            {migResult.saved && (
              <span>
                <b>Saved:</b> {migResult.saved.total} items · {migResult.saved.foldersCreated} folders created ·{" "}
                <b>{migResult.saved.inserted}</b> inserted · {migResult.saved.skipped} skipped
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
