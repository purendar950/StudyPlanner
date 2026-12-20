"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Check,
  Database,
  Edit3,
  ExternalLink,
  FilePlus2,
  Flag,
  IndianRupee,
  LayoutGrid,
  Link2,
  Megaphone,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import type { AdminCatalogTestRow, ServerBoardSummary } from "@/lib/catalog-server";
import { AdminCardsTab, type AdminCardsPayload } from "@/components/AdminCardsTab";
import { AdminBillingTab } from "@/components/AdminBillingTab";
import { AdminMmhTab } from "@/components/AdminMmhTab";
import { getLocalProfile } from "@/lib/supabase";

type AdminTab = "overview" | "cards" | "payments" | "reports" | "questions" | "users" | "catalog" | "mmh" | "flags";

interface OverviewData {
  kpis: {
    total_users: number;
    paid_users: number;
    total_attempts: number;
    attempts_24h: number;
    open_reports: number;
    pending_payments?: number;
    overrides_count: number;
  };
  suspect_wrong_keys: Array<{
    quiz_id: string;
    local_id: string;
    correct_count: number;
    wrong_count: number;
    skip_count: number;
  }>;
}

interface AdminReport {
  id: number;
  user_id: string;
  quid: string;
  quiz_id: string;
  section: string;
  local_id: string;
  status: "review" | "replied" | "fixed";
  chat: Array<{ from: string; by?: string; text: string; at: string; proof_key?: string }>;
  updated_at: string;
  reporter?: { email: string; username: string };
}

interface AdminUserRow {
  id: string;
  email: string;
  username: string;
  full_name: string;
  mobile?: string;
  role: string;
  is_paid: boolean;
  expires_at?: string | null;
  user_passes?: Array<{ package_id: string; exp: string }>;
}

interface OverrideItem {
  quid: string;
  updated_at: string;
  updated_by: string;
  reason: string;
  pack_key: string;
}

interface AuditRow {
  id: number;
  actor_username: string;
  action: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

function getLangStr(v: unknown, k: "en" | "hi"): string {
  if (!v) return "";
  if (typeof v === "string") return k === "en" ? v : "";
  if (typeof v === "object") return String((v as Record<string, unknown>)[k] || "");
  return "";
}

interface ParsedQuickQuestion {
  q: string;
  o: string[];
  a: number;
  s: string;
}

function parseQuickQaText(raw: string): ParsedQuickQuestion[] {
  const blocks = raw
    .trim()
    .split(/\n\s*(?=(?:Q(?:\s*\d+)?\s*[:.)]|\d+[.)]\s))/i)
    .map((b) => b.trim())
    .filter(Boolean);
  const out: ParsedQuickQuestion[] = [];
  for (const blk of blocks) {
    const lines = blk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 3) continue;
    const qLines: string[] = [];
    const opts: string[] = [];
    let ans = 0;
    const solLines: string[] = [];
    let mode: "q" | "sol" = "q";
    for (const line of lines) {
      const optM = line.match(/^(?:\(?([A-Da-d1-4])\)?[).:\-]\s+)(.+)$/);
      const ansM = line.match(/^(?:Ans(?:wer)?|Correct)\s*[:.\-]\s*(.+)$/i);
      const solM = line.match(/^(?:Sol(?:ution)?|Exp(?:lanation)?)\s*[:.\-]\s*(.+)$/i);
      if (ansM) {
        const val = ansM[1].trim().toUpperCase();
        if (/^[A-D]/.test(val)) ans = val.charCodeAt(0) - 65;
        else if (/^[1-4]/.test(val)) ans = Math.max(0, Math.min(3, Number(val[0]) - 1));
        mode = "sol";
      } else if (solM) {
        solLines.push(solM[1].trim());
        mode = "sol";
      } else if (optM && opts.length < 4) {
        opts.push(optM[2].trim());
        mode = "q";
      } else if (mode === "sol") {
        solLines.push(line);
      } else {
        qLines.push(qLines.length === 0 ? line.replace(/^(?:Q(?:\s*\d+)?\s*[:.)]|\d+[.)])\s*/i, "") : line);
      }
    }
    if (qLines.length && opts.length >= 2) {
      while (opts.length < 4) opts.push("");
      out.push({ q: qLines.join(" "), o: opts.slice(0, 4), a: ans, s: solLines.join(" ") });
    }
  }
  return out;
}

export function AdminClient({
  boards,
  initialCatalogTests,
}: {
  boards: ServerBoardSummary[];
  initialCatalogTests: AdminCatalogTestRow[];
}) {
  const [role, setRole] = useState<string>("");
  const [catalogTests, setCatalogTests] = useState<AdminCatalogTestRow[]>(initialCatalogTests);
  const [authErr, setAuthErr] = useState("");
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState<AdminTab>("overview");
  const [toast, setToast] = useState("");

  // Overview
  const [overview, setOverview] = useState<OverviewData | null>(null);

  // Reports
  const [repStatus, setRepStatus] = useState<"review" | "replied" | "fixed" | "all">("review");
  const [repSearch, setRepSearch] = useState("");
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [proofUrls, setProofUrls] = useState<Record<string, string>>({});

  // Questions & Overrides
  const [qLookupQuid, setQLookupQuid] = useState("");
  const [qLookupQuizId, setQLookupQuizId] = useState("");
  const [quizQuestions, setQuizQuestions] = useState<
    Array<{ local_id: string; section: string; quid: string; has_override: boolean; data: Record<string, unknown> }>
  >([]);
  const [editPackKey, setEditPackKey] = useState("");
  const [editQuid, setEditQuid] = useState("");
  const [editForm, setEditForm] = useState({
    subject: "",
    topic: "",
    question_en: "",
    question_hi: "",
    option_1_en: "",
    option_1_hi: "",
    option_2_en: "",
    option_2_hi: "",
    option_3_en: "",
    option_3_hi: "",
    option_4_en: "",
    option_4_hi: "",
    answer: "1",
    solution_en: "",
    solution_hi: "",
    question_image: "",
    solution_image: "",
    reason: "",
  });
  const [overrides, setOverrides] = useState<OverrideItem[]>([]);

  // Users
  const [userSearch, setUserSearch] = useState("");
  const [users, setUsers] = useState<AdminUserRow[]>([]);

  // Catalog Explorer & Import
  const [catBoard, setCatBoard] = useState("all");
  const [catExam, setCatExam] = useState("all");
  const [catKind, setCatKind] = useState<"all" | "full" | "sub">("all");
  const [catPaidFilter, setCatPaidFilter] = useState<"all" | "free" | "paid">("all");
  const [catSearch, setCatSearch] = useState("");
  const [catLimit, setCatLimit] = useState(50);
  const [quizStats, setQuizStats] = useState<{
    attempts: Record<string, number>;
    reports: Record<string, number>;
    type_overrides: Record<string, string>;
  }>({ attempts: {}, reports: {}, type_overrides: {} });
  const [togglingId, setTogglingId] = useState("");

  const [impId, setImpId] = useState("");
  const [impTitle, setImpTitle] = useState("");
  const [impSection, setImpSection] = useState("General");
  const [impMode, setImpMode] = useState<"json" | "text">("text");
  const [impType, setImpType] = useState<"free" | "paid">("free");
  const [impDuration, setImpDuration] = useState(15);
  const [impCorrect, setImpCorrect] = useState(2);
  const [impNeg, setImpNeg] = useState(0.5);
  const [impJson, setImpJson] = useState("");
  const [impAttachBoard, setImpAttachBoard] = useState("");
  const [impAttachExam, setImpAttachExam] = useState("");
  const [impAttachKind, setImpAttachKind] = useState<"full" | "subject">("full");
  const [impResultUrl, setImpResultUrl] = useState("");

  // Cards Manager + Attach Quiz to Card
  const [cardsData, setCardsData] = useState<AdminCardsPayload>({
    boards,
    featured: [],
    board_catalogs: {},
  });
  const [loadingCards, setLoadingCards] = useState(false);
  const [attachingQuizId, setAttachingQuizId] = useState("");
  const [attachBoard, setAttachBoard] = useState(boards[0]?.id || "ssc");
  const [attachExam, setAttachExam] = useState("");
  const [attachKind, setAttachKind] = useState<"full" | "subject">("full");

  // Flags & Audit
  const [flags, setFlags] = useState({
    maintenance: { enabled: false, message: "Scheduled maintenance in progress." },
    ai: { enabled: true, daily_limit: 0 },
    announcement: { enabled: false, title: "", body: "", badge: "NEW", link: "" },
  });
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((c) => (c === msg ? "" : c)), 2800);
  };

  const loadOverview = useCallback(async () => {
    const d = await apiJson<OverviewData>("/admin/overview");
    setOverview(d);
  }, []);

  const loadReports = useCallback(async () => {
    const qs = new URLSearchParams({ status: repStatus, q: repSearch });
    const d = await apiJson<{ items: AdminReport[] }>(`/admin/reports?${qs.toString()}`);
    setReports(d.items || []);
  }, [repStatus, repSearch]);

  const loadOverrides = useCallback(async () => {
    const d = await apiJson<{ items: OverrideItem[] }>("/admin/overrides");
    setOverrides(d.items || []);
  }, []);

  const loadUsers = useCallback(async (qStr = "") => {
    const d = await apiJson<{ users: AdminUserRow[] }>(`/admin/users?q=${encodeURIComponent(qStr)}&limit=40`);
    setUsers(d.users || []);
  }, []);

  const loadQuizStats = useCallback(async () => {
    const d = await apiJson<{
      attempts: Record<string, number>;
      reports: Record<string, number>;
      type_overrides: Record<string, string>;
    }>("/admin/quiz-stats");
    setQuizStats({
      attempts: d.attempts || {},
      reports: d.reports || {},
      type_overrides: d.type_overrides || {},
    });
  }, []);

  const loadFlagsAndAudit = useCallback(async () => {
    const [fRes, aRes] = await Promise.all([
      apiJson<{ flags: typeof flags }>("/admin/flags"),
      apiJson<{ items: AuditRow[] }>("/admin/audit?limit=60"),
    ]);
    if (fRes.flags) setFlags(fRes.flags);
    setAuditLogs(aRes.items || []);
  }, []);

  const loadCardsData = useCallback(async () => {
    setLoadingCards(true);
    try {
      const res = await apiJson<AdminCardsPayload>("/admin/cards");
      setCardsData({
        boards: res.boards || [],
        featured: res.featured || [],
        board_catalogs: res.board_catalogs || {},
      });
    } catch {}
    finally {
      setLoadingCards(false);
    }
  }, []);

  useEffect(() => {
    const prof = getLocalProfile();
    if (!prof?.id) {
      setAuthErr("Please log in with an Admin or Owner account.");
      setChecking(false);
      return;
    }
    apiJson<{ user: { role: string } }>("/admin/whoami")
      .then((res) => {
        setRole(res.user.role);
        setAuthErr("");
        loadOverview();
        loadCardsData();
        // Catalog index is large (~3.4 MB) so it is fetched only after the
        // role check instead of shipping with the page.
        if (res.user.role === "admin" || res.user.role === "owner") {
          fetch("/admin/catalog")
            .then((r) => (r.ok ? r.json() : []))
            .then((rows: AdminCatalogTestRow[]) => setCatalogTests(Array.isArray(rows) ? rows : []))
            .catch(() => undefined);
        }
      })
      .catch((e: unknown) => {
        setAuthErr(e instanceof Error ? e.message : "403 Admin Access Required");
      })
      .finally(() => setChecking(false));
  }, [loadOverview, loadCardsData]);

  useEffect(() => {
    if (!role) return;
    if (tab === "overview") loadOverview();
    else if (tab === "cards") loadCardsData();
    else if (tab === "reports") loadReports();
    else if (tab === "questions") loadOverrides();
    else if (tab === "users") loadUsers(userSearch);
    else if (tab === "catalog") { loadQuizStats(); loadCardsData(); }
    else if (tab === "flags") loadFlagsAndAudit();
  }, [tab, role]); // eslint-disable-line react-hooks/exhaustive-deps

  const populateEditor = (quid: string, packKey: string, d: Record<string, unknown>) => {
    setEditQuid(quid);
    setEditPackKey(packKey);
    setEditForm({
      subject: String(d.subject || ""),
      topic: String(d.topic || ""),
      question_en: getLangStr(d.question, "en"),
      question_hi: getLangStr(d.question, "hi"),
      option_1_en: getLangStr(d.option_1, "en"),
      option_1_hi: getLangStr(d.option_1, "hi"),
      option_2_en: getLangStr(d.option_2, "en"),
      option_2_hi: getLangStr(d.option_2, "hi"),
      option_3_en: getLangStr(d.option_3, "en"),
      option_3_hi: getLangStr(d.option_3, "hi"),
      option_4_en: getLangStr(d.option_4, "en"),
      option_4_hi: getLangStr(d.option_4, "hi"),
      answer: String(d.answer || "1"),
      solution_en: getLangStr(d.solution_text, "en"),
      solution_hi: getLangStr(d.solution_text, "hi"),
      question_image: typeof d.question_image === "string" ? d.question_image : getLangStr(d.question_image, "en"),
      solution_image: typeof d.solution_image === "string" ? d.solution_image : getLangStr(d.solution_image, "en"),
      reason: "",
    });
  };

  const lookupSingleQuestion = async (quidTarget?: string) => {
    const q = (quidTarget ?? qLookupQuid).trim();
    if (!q) return;
    setQLookupQuid(q);
    try {
      const res = await apiJson<{ quid: string; pack_key: string; data: Record<string, unknown> }>(
        `/admin/questions/lookup?quid=${encodeURIComponent(q)}`
      );
      setQuizQuestions([]);
      populateEditor(res.quid, res.pack_key, res.data);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : "Question not found");
    }
  };

  const lookupQuiz = async (quizTarget?: string) => {
    const qz = (quizTarget ?? qLookupQuizId).trim();
    if (!qz) return;
    setQLookupQuizId(qz);
    try {
      const res = await apiJson<{ items: typeof quizQuestions }>(
        `/admin/questions/lookup?quiz_id=${encodeURIComponent(qz)}`
      );
      setQuizQuestions(res.items || []);
      if (res.items?.length) {
        const first = res.items[0];
        populateEditor(first.quid, String(first.data._pack_key || ""), first.data);
      } else {
        showToast(`Loaded 0 questions for ${qz}`);
      }
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : "Quiz not found");
    }
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editQuid) return;
    try {
      const res = await apiJson<{ pack_key: string }>("/admin/questions/save", {
        method: "POST",
        body: JSON.stringify({ quid: editQuid, pack_key: editPackKey, ...editForm }),
      });
      setEditPackKey(res.pack_key);
      showToast(`Saved ${editQuid} + Override persisted`);
      loadOverrides();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : "Save failed");
    }
  };

  // Catalog Browser computations
  const boardCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    catalogTests.forEach((t) => {
      counts[t.board] = (counts[t.board] || 0) + 1;
    });
    return counts;
  }, [catalogTests]);

  const examOptions = useMemo(() => {
    const map = new Map<string, { exam: string; name: string; n: number }>();
    catalogTests
      .filter((t) => catBoard === "all" || t.board === catBoard)
      .forEach((t) => {
        const cur = map.get(t.exam) || { exam: t.exam, name: t.examName, n: 0 };
        cur.n += 1;
        map.set(t.exam, cur);
      });
    return Array.from(map.values()).sort((a, b) => b.n - a.n);
  }, [catalogTests, catBoard]);

  const filteredCatalog = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    return catalogTests.filter((t) => {
      const effectivePaid = quizStats.type_overrides[t.id]
        ? quizStats.type_overrides[t.id] === "paid"
        : t.isPaid;
      if (catBoard !== "all" && t.board !== catBoard) return false;
      if (catExam !== "all" && t.exam !== catExam) return false;
      if (catKind !== "all" && t.kind !== catKind) return false;
      if (catPaidFilter === "free" && effectivePaid) return false;
      if (catPaidFilter === "paid" && !effectivePaid) return false;
      if (q && !t.title.toLowerCase().includes(q) && !t.id.toLowerCase().includes(q) && !t.examName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [catalogTests, catBoard, catExam, catKind, catPaidFilter, catSearch, quizStats.type_overrides]);

  const shownCatalog = filteredCatalog.slice(0, catLimit);

  const toggleCatalogRow = async (row: AdminCatalogTestRow, currentPaid: boolean) => {
    const nextType = currentPaid ? "free" : "paid";
    setTogglingId(row.id);
    try {
      await apiJson("/admin/catalog/toggle", {
        method: "POST",
        body: JSON.stringify({
          quiz_id: row.id,
          make_type: nextType,
          pkg: row.board === "railway" ? "rrb" : row.board,
          src_file: row.srcFile,
        }),
      });
      setQuizStats((prev) => ({
        ...prev,
        type_overrides: { ...prev.type_overrides, [row.id]: nextType },
      }));
      showToast(`${row.id} → ${nextType.toUpperCase()}`);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : "Toggle failed");
    } finally {
      setTogglingId("");
    }
  };

  if (checking) {
    return <div className="sp-container"><div className="sp-card" style={{ padding: 28 }}>Verifying Admin access...</div></div>;
  }

  if (authErr) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ maxWidth: 460, margin: "40px auto", textAlign: "center", display: "grid", gap: 10 }}>
          <ShieldCheck size={36} style={{ margin: "0 auto", color: "var(--rose)" }} />
          <h2 style={{ margin: 0 }}>Admin Access Restricted</h2>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13.5 }}>{authErr}</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
            <button type="button" className="sp-btn sp-btn-primary" onClick={() => window.dispatchEvent(new Event("spOpenAuth"))}>
              Login
            </button>
            <Link href="/" className="sp-btn">Home</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="sp-container adm-wrap">
      <div className="adm-hdr">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className="ai-pop-logo"><ShieldCheck size={16} /></span>
          <div>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>
              <span className="sp-brand-study">Study</span>
              <span className="sp-brand-planner">Planner</span> Admin Console
            </h1>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              Signed in as <b>{role.toUpperCase()}</b> · {catalogTests.length.toLocaleString()} Tests Indexed
            </div>
          </div>
        </div>
        <button
          type="button"
          className="sp-btn"
          onClick={async () => {
            const res = await apiJson<{ cleared: number }>("/admin/cache/purge", { method: "POST" });
            showToast(`Purged ${res.cleared} B2 cache entries`);
          }}
        >
          <RefreshCw size={14} /> Purge B2 Cache
        </button>
      </div>

      {/* Tabs */}
      <div className="att-chips-row">
        <button type="button" className={`att-chip ${tab === "overview" ? "is-on" : ""}`} onClick={() => setTab("overview")}><Activity size={13} /> Overview</button>
        <button type="button" className={`att-chip ${tab === "cards" ? "is-on" : ""}`} onClick={() => setTab("cards")}>
          <LayoutGrid size={13} /> Cards <span>{cardsData.boards.length}</span>
        </button>
        <button type="button" className={`att-chip ${tab === "catalog" ? "is-on" : ""}`} onClick={() => setTab("catalog")}>
          <Database size={13} /> Exams & Tests DB <span>{catalogTests.length.toLocaleString()}</span>
        </button>
        <button type="button" className={`att-chip ${tab === "reports" ? "is-on" : ""}`} onClick={() => setTab("reports")}>
          <Flag size={13} /> Reports Inbox {overview?.kpis.open_reports ? <span>{overview.kpis.open_reports}</span> : null}
        </button>
        <button type="button" className={`att-chip ${tab === "questions" ? "is-on" : ""}`} onClick={() => setTab("questions")}><Edit3 size={13} /> Question Editor</button>
        <button type="button" className={`att-chip ${tab === "users" ? "is-on" : ""}`} onClick={() => setTab("users")}><Users size={13} /> Users & Passes</button>
        <button type="button" className={`att-chip ${tab === "payments" ? "is-on" : ""}`} onClick={() => setTab("payments")}>
          <IndianRupee size={13} /> Payments &amp; Coupons{" "}
          {overview?.kpis.pending_payments ? (
            <span style={{ background: "#f59e0b", color: "#000" }}>{overview.kpis.pending_payments}</span>
          ) : null}
        </button>
        <button type="button" className={`att-chip ${tab === "mmh" ? "is-on" : ""}`} onClick={() => setTab("mmh")}><Database size={13} /> MMH Sync</button>
        <button type="button" className={`att-chip ${tab === "flags" ? "is-on" : ""}`} onClick={() => setTab("flags")}><Megaphone size={13} /> Flags & Audit</button>
      </div>

      {/* CARDS MANAGER & CREATOR */}
      {tab === "cards" && (
        <AdminCardsTab
          cardsData={cardsData}
          loadingCards={loadingCards}
          onReload={loadCardsData}
          onToast={showToast}
        />
      )}

      {/* PAYMENTS, UPI VERIFICATION & COUPONS */}
      {tab === "payments" && (
        <AdminBillingTab
          onToast={showToast}
          onVerified={() => {
            loadOverview();
            loadUsers(userSearch);
          }}
        />
      )}

      {/* OVERVIEW */}
      {tab === "overview" && overview && (
        <div style={{ display: "grid", gap: 14 }}>
          <div className="att-stats-grid">
            <div className="att-stat"><b>{overview.kpis.total_users}</b><span>Total Users</span></div>
            <div className="att-stat"><b style={{ color: "var(--emerald)" }}>{overview.kpis.paid_users}</b><span>Pro Users</span></div>
            <div className="att-stat"><b>{overview.kpis.total_attempts}</b><span>Total Attempts</span></div>
            <div className="att-stat"><b style={{ color: "var(--primary)" }}>{overview.kpis.attempts_24h}</b><span>Attempts (24h)</span></div>
            <div className="att-stat"><b style={{ color: "var(--rose)" }}>{overview.kpis.open_reports}</b><span>Open Reports</span></div>
            <button
              type="button"
              className="att-stat"
              style={{ textAlign: "left", cursor: "pointer", border: overview.kpis.pending_payments ? "1px solid rgba(245,158,11,0.45)" : undefined }}
              onClick={() => setTab("payments")}
            >
              <b style={{ color: "#f59e0b" }}>{overview.kpis.pending_payments ?? 0}</b>
              <span>Pending UPI</span>
            </button>
            <div className="att-stat"><b>{catalogTests.length.toLocaleString()}</b><span>Catalog Tests</span></div>
          </div>

          <section className="sp-card" style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 800, fontSize: 15 }}>
              <AlertTriangle size={16} style={{ color: "var(--amber)" }} /> Suspected Wrong Answer Keys (Wrong &gt; 2× Correct)
            </div>
            {overview.suspect_wrong_keys.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--muted)" }}>No suspicious wrong-key patterns detected yet.</div>
            ) : (
              <div style={{ display: "grid", gap: 7 }}>
                {overview.suspect_wrong_keys.map((s) => (
                  <div key={`${s.quiz_id}-${s.local_id}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 12px", borderRadius: 10, background: "var(--surface-2)", fontSize: 13, flexWrap: "wrap", gap: 8 }}>
                    <span><b>{s.quiz_id}</b> · {s.local_id}</span>
                    <span>
                      <b style={{ color: "var(--rose)" }}>{s.wrong_count} wrong</b> vs <b style={{ color: "var(--emerald)" }}>{s.correct_count} right</b>
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ marginLeft: 10, padding: "4px 10px", fontSize: 11.5 }}
                        onClick={() => {
                          setTab("questions");
                          lookupQuiz(s.quiz_id);
                        }}
                      >
                        Inspect Quiz
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* EXAMS & TESTS DATABASE EXPLORER + CUSTOM IMPORT */}
      {tab === "catalog" && (
        <div style={{ display: "grid", gap: 14 }}>
          <div className="sp-card" style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <b>All Exams & Tests Database ({filteredCatalog.length.toLocaleString()} matching)</b>
              <button type="button" className="sp-btn" style={{ padding: "5px 10px", fontSize: 12 }} onClick={loadQuizStats}>
                <RefreshCw size={12} /> Sync Live Stats
              </button>
            </div>

            {/* Board Filter Chips */}
            <div className="att-chips-row">
              <button
                type="button"
                className={`att-chip ${catBoard === "all" ? "is-on" : ""}`}
                onClick={() => { setCatBoard("all"); setCatExam("all"); setCatLimit(50); }}
              >
                All Boards <span>{catalogTests.length}</span>
              </button>
              {boards.filter((b) => boardCounts[b.id]).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`att-chip ${catBoard === b.id ? "is-on" : ""}`}
                  onClick={() => { setCatBoard(b.id); setCatExam("all"); setCatLimit(50); }}
                >
                  {b.title} <span>{boardCounts[b.id] || 0}</span>
                </button>
              ))}
            </div>

            {/* Filters Row */}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                type="text"
                className="adm-inp"
                style={{ flex: 2, minWidth: 200 }}
                placeholder="Search any exam, test title, or Quiz ID..."
                value={catSearch}
                onChange={(e) => { setCatSearch(e.target.value); setCatLimit(50); }}
              />
              <select
                className="adm-inp"
                style={{ flex: 1, minWidth: 160 }}
                value={catExam}
                onChange={(e) => { setCatExam(e.target.value); setCatLimit(50); }}
              >
                <option value="all">All Exams ({examOptions.length})</option>
                {examOptions.map((ex) => (
                  <option key={ex.exam} value={ex.exam}>{ex.name} ({ex.n})</option>
                ))}
              </select>
              <select
                className="adm-inp"
                style={{ width: 140 }}
                value={catKind}
                onChange={(e) => { setCatKind(e.target.value as "all" | "full" | "sub"); setCatLimit(50); }}
              >
                <option value="all">All Types</option>
                <option value="full">Full Mocks</option>
                <option value="sub">Chapter / Sets</option>
              </select>
              <select
                className="adm-inp"
                style={{ width: 130 }}
                value={catPaidFilter}
                onChange={(e) => { setCatPaidFilter(e.target.value as "all" | "free" | "paid"); setCatLimit(50); }}
              >
                <option value="all">Free & Paid</option>
                <option value="free">Free Only</option>
                <option value="paid">Paid Only</option>
              </select>
            </div>

            {/* Results Rows */}
            <div style={{ display: "grid", gap: 8 }}>
              {shownCatalog.map((row) => {
                const isPaid = quizStats.type_overrides[row.id]
                  ? quizStats.type_overrides[row.id] === "paid"
                  : row.isPaid;
                const attN = quizStats.attempts[row.id] || 0;
                const repN = quizStats.reports[row.id] || 0;

                return (
                  <div
                    key={row.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      padding: "10px 12px",
                      borderRadius: 11,
                      background: "var(--surface-2)",
                      border: "1px solid var(--border)",
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 3 }}>
                        <span className="sp-badge sp-badge-new">{row.board.toUpperCase()} · {row.examName}</span>
                        <span className={`sp-badge ${isPaid ? "sp-badge-pro" : "sp-badge-free"}`}>
                          {isPaid ? "PAID" : "FREE"}
                        </span>
                        {attN > 0 && <span className="sp-badge">{attN} attempts</span>}
                        {repN > 0 && <span className="sp-badge" style={{ color: "var(--rose)" }}>{repN} reports</span>}
                      </div>
                      <div style={{ fontWeight: 800, fontSize: 13.5 }}>{row.title}</div>
                      <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                        ID: <code>{row.id}</code> · {row.qs} Qs · {row.parts > 1 ? `${row.parts} Parts · ` : ""}{row.marks} Marks
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "5px 10px", fontSize: 12 }}
                        disabled={togglingId === row.id}
                        onClick={() => toggleCatalogRow(row, isPaid)}
                      >
                        {togglingId === row.id ? "..." : isPaid ? "Make Free" : "Make Paid"}
                      </button>
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "5px 10px", fontSize: 12 }}
                        onClick={() => {
                          if (attachingQuizId === row.id) {
                            setAttachingQuizId("");
                            return;
                          }
                          const defBoard = cardsData.boards.some((b) => b.id === row.board)
                            ? row.board
                            : cardsData.boards[0]?.id || "ssc";
                          setAttachBoard(defBoard);
                          const firstExam = cardsData.board_catalogs[defBoard]?.items?.[0]?.id || "";
                          setAttachExam(firstExam);
                          setAttachKind(row.kind === "sub" ? "subject" : "full");
                          setAttachingQuizId(row.id);
                        }}
                      >
                        <Link2 size={12} /> Attach to Card
                      </button>
                      <button
                        type="button"
                        className="sp-btn sp-btn-primary"
                        style={{ padding: "5px 10px", fontSize: 12 }}
                        onClick={() => {
                          setTab("questions");
                          lookupQuiz(row.id);
                        }}
                      >
                        <Edit3 size={12} /> Questions
                      </button>
                      <Link href={row.testUrl} className="sp-btn" style={{ padding: "5px 10px", fontSize: 12 }}>
                        <ExternalLink size={12} /> Open
                      </Link>
                    </div>
                    {attachingQuizId === row.id && (
                      <div style={{ width: "100%", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", paddingTop: 8, borderTop: "1px dashed var(--border)" }}>
                        <select
                          className="adm-inp"
                          style={{ minWidth: 160 }}
                          value={attachBoard}
                          onChange={(e) => {
                            const nb = e.target.value;
                            setAttachBoard(nb);
                            setAttachExam(cardsData.board_catalogs[nb]?.items?.[0]?.id || "");
                          }}
                        >
                          {cardsData.boards.map((b) => (
                            <option key={b.id} value={b.id}>{b.title}</option>
                          ))}
                        </select>
                        <select
                          className="adm-inp"
                          style={{ flex: 1, minWidth: 180 }}
                          value={attachExam}
                          onChange={(e) => setAttachExam(e.target.value)}
                        >
                          {(cardsData.board_catalogs[attachBoard]?.items || []).map((ex) => (
                            <option key={ex.id} value={ex.id}>{ex.title} ({ex.id})</option>
                          ))}
                        </select>
                        <select
                          className="adm-inp"
                          style={{ width: 150 }}
                          value={attachKind}
                          onChange={(e) => setAttachKind(e.target.value as "full" | "subject")}
                        >
                          <option value="full">Full Mocks Tab</option>
                          <option value="subject">Chapter Sets Tab</option>
                        </select>
                        <button
                          type="button"
                          className="sp-btn sp-btn-primary"
                          style={{ padding: "6px 12px", fontSize: 12 }}
                          onClick={async () => {
                            if (!attachExam) {
                              showToast("Select target Exam Card first");
                              return;
                            }
                            try {
                              await apiJson("/admin/cards/attach-quiz", {
                                method: "POST",
                                body: JSON.stringify({
                                  quiz_id: row.id,
                                  title: row.title,
                                  board_id: attachBoard,
                                  exam_id: attachExam,
                                  list_key: attachKind === "full" ? "full_mocks" : "chapter_sets",
                                  kind: attachKind,
                                  quiz_type: isPaid ? "paid" : "free",
                                }),
                              });
                              setAttachingQuizId("");
                              showToast(`Attached ${row.id} to ${attachExam}!`);
                            } catch (err: unknown) {
                              showToast(err instanceof Error ? err.message : "Attach failed");
                            }
                          }}
                        >
                          Link Test Live
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {shownCatalog.length < filteredCatalog.length && (
              <div style={{ display: "flex", justifyContent: "center", gap: 8 }}>
                <button type="button" className="sp-btn sp-btn-primary" onClick={() => setCatLimit((n) => n + 60)}>
                  Show More ({filteredCatalog.length - shownCatalog.length} remaining)
                </button>
              </div>
            )}
          </div>

          <form
            className="sp-card"
            style={{ display: "grid", gap: 10 }}
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                let qArr: unknown[] = [];
                if (impMode === "text") {
                  qArr = parseQuickQaText(impJson);
                  if (!qArr.length) {
                    showToast("No valid Q&A blocks found. Use Q: / A) B) C) D) / Ans: format.");
                    return;
                  }
                } else {
                  const parsed = JSON.parse(impJson);
                  qArr = Array.isArray(parsed) ? parsed : parsed.questions || [];
                }
                const res = await apiJson<{ url: string; questions: number; attached_to?: { exam?: string } | null }>("/admin/quiz/import", {
                  method: "POST",
                  body: JSON.stringify({
                    id: impId,
                    title: impTitle,
                    quiz_type: impType,
                    duration_minutes: Number(impDuration) || 15,
                    correct_score: Number(impCorrect) || 2,
                    negative_score: Number(impNeg) || 0,
                    section_name: impSection,
                    questions: qArr,
                    attach_board: impAttachBoard,
                    attach_exam_id: impAttachExam,
                    attach_list_key: impAttachKind === "full" ? "full_mocks" : "chapter_sets",
                    attach_kind: impAttachKind,
                  }),
                });
                setImpResultUrl(res.url);
                showToast(
                  res.attached_to?.exam
                    ? `Published ${res.questions} Qs & attached to ${res.attached_to.exam}!`
                    : `Imported ${res.questions} questions live!`
                );
              } catch (err: unknown) {
                showToast(err instanceof Error ? err.message : "Invalid input or upload failed");
              }
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 800 }}>
                <FilePlus2 size={16} /> Publish Quiz to B2 & Attach to Exam Card
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className={`att-chip ${impMode === "text" ? "is-on" : ""}`}
                  onClick={() => setImpMode("text")}
                >
                  Quick Q&A Text {impMode === "text" && impJson.trim() ? `(${parseQuickQaText(impJson).length} Qs)` : ""}
                </button>
                <button
                  type="button"
                  className={`att-chip ${impMode === "json" ? "is-on" : ""}`}
                  onClick={() => setImpMode("json")}
                >
                  Raw JSON
                </button>
              </div>
            </div>

            <div className="adm-2col">
              <input className="adm-inp" required placeholder="Quiz ID (e.g. LIVE-MOCK-01)" value={impId} onChange={(e) => setImpId(e.target.value)} />
              <input className="adm-inp" required placeholder="Quiz Title" value={impTitle} onChange={(e) => setImpTitle(e.target.value)} />
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="adm-inp" style={{ flex: 2, minWidth: 150 }} placeholder="Section Name (default: General)" value={impSection} onChange={(e) => setImpSection(e.target.value)} />
              <select className="adm-inp" style={{ width: 110 }} value={impType} onChange={(e) => setImpType(e.target.value as "free" | "paid")}>
                <option value="free">FREE</option>
                <option value="paid">PAID</option>
              </select>
              <input className="adm-inp" type="number" style={{ width: 100 }} min={1} placeholder="Mins" value={impDuration} onChange={(e) => setImpDuration(Number(e.target.value))} title="Duration in minutes" />
              <input className="adm-inp" type="number" step="0.25" style={{ width: 90 }} placeholder="+Marks" value={impCorrect} onChange={(e) => setImpCorrect(Number(e.target.value))} title="Marks per correct" />
              <input className="adm-inp" type="number" step="0.25" style={{ width: 90 }} placeholder="-Neg" value={impNeg} onChange={(e) => setImpNeg(Number(e.target.value))} title="Negative marks" />
            </div>

            {/* Attach to Card Selector */}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: "8px 10px", borderRadius: 10, background: "var(--surface-2)" }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>Attach to Card:</span>
              <select
                className="adm-inp"
                style={{ minWidth: 150 }}
                value={impAttachBoard}
                onChange={(e) => {
                  const nb = e.target.value;
                  setImpAttachBoard(nb);
                  setImpAttachExam(nb ? cardsData.board_catalogs[nb]?.items?.[0]?.id || "" : "");
                }}
              >
                <option value="">Standalone (no card attach)</option>
                {cardsData.boards.map((b) => (
                  <option key={b.id} value={b.id}>{b.title}</option>
                ))}
              </select>
              {impAttachBoard && (
                <>
                  <select
                    className="adm-inp"
                    style={{ flex: 1, minWidth: 170 }}
                    value={impAttachExam}
                    onChange={(e) => setImpAttachExam(e.target.value)}
                  >
                    <option value="">Select Exam Card...</option>
                    {(cardsData.board_catalogs[impAttachBoard]?.items || []).map((ex) => (
                      <option key={ex.id} value={ex.id}>{ex.title} ({ex.id})</option>
                    ))}
                  </select>
                  <select
                    className="adm-inp"
                    style={{ width: 145 }}
                    value={impAttachKind}
                    onChange={(e) => setImpAttachKind(e.target.value as "full" | "subject")}
                  >
                    <option value="full">Full Mocks Tab</option>
                    <option value="subject">Chapter Sets Tab</option>
                  </select>
                </>
              )}
            </div>

            <textarea
              className="adm-inp"
              required
              rows={6}
              placeholder={
                impMode === "text"
                  ? "Q: What is the SI unit of force?\nA) Joule\nB) Newton\nC) Watt\nD) Pascal\nAns: B\nSol: Newton (N) is the SI unit of force."
                  : 'Paste JSON array of questions: [{"q":"...","o":["A","B","C","D"],"a":0,"s":"..."}]'
              }
              value={impJson}
              onChange={(e) => setImpJson(e.target.value)}
            />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              {impResultUrl ? (
                <Link href={impResultUrl} className="sp-btn" style={{ color: "var(--primary)" }}>Open Live Test ({impResultUrl}) →</Link>
              ) : <span />}
              <button type="submit" className="sp-btn sp-btn-primary">Publish Quiz to B2</button>
            </div>
          </form>
        </div>
      )}

      {/* REPORTS INBOX */}
      {tab === "reports" && (
        <div style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {(["review", "replied", "fixed", "all"] as const).map((st) => (
              <button key={st} type="button" className={`att-chip ${repStatus === st ? "is-on" : ""}`} onClick={() => setRepStatus(st)}>
                {st.toUpperCase()}
              </button>
            ))}
            <input
              type="text"
              placeholder="Filter QID or Quiz ID..."
              value={repSearch}
              onChange={(e) => setRepSearch(e.target.value)}
              className="adm-inp"
              style={{ flex: 1, minWidth: 180 }}
            />
            <button type="button" className="sp-btn" onClick={loadReports}><Search size={14} /> Refresh</button>
          </div>

          {reports.length === 0 ? (
            <div className="sp-card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>No reports in this queue.</div>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="sp-card" style={{ display: "grid", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <span className="sp-badge sp-badge-new">{r.quid}</span>
                    <span className="sp-badge sp-badge-free">{r.quiz_id}</span>
                    <span className="sp-badge">{r.status.toUpperCase()}</span>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>by {r.reporter?.username || r.reporter?.email}</span>
                  </div>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary"
                    style={{ padding: "5px 11px", fontSize: 12 }}
                    onClick={() => {
                      setTab("questions");
                      lookupSingleQuestion(r.quid);
                    }}
                  >
                    <Edit3 size={13} /> Fix Question
                  </button>
                </div>

                <div style={{ display: "grid", gap: 6 }}>
                  {r.chat.map((m, i) => (
                    <div key={i} style={{ padding: "8px 10px", borderRadius: 9, background: m.from === "admin" ? "color-mix(in srgb, var(--primary) 10%, var(--surface-2))" : "var(--surface-2)", fontSize: 13 }}>
                      <b>{m.from === "admin" ? `Admin (${m.by || "Staff"})` : "Student"}:</b> {m.text}
                      {m.proof_key && (
                        <div style={{ marginTop: 6 }}>
                          {proofUrls[m.proof_key] ? (
                            <img src={proofUrls[m.proof_key]} alt="Proof" style={{ maxWidth: 320, borderRadius: 8 }} />
                          ) : (
                            <button
                              type="button"
                              className="sp-btn"
                              style={{ padding: "4px 9px", fontSize: 11.5 }}
                              onClick={async () => {
                                const res = await apiJson<{ url: string }>(`/admin/reports/proof?key=${encodeURIComponent(m.proof_key!)}`);
                                setProofUrls((p) => ({ ...p, [m.proof_key!]: res.url }));
                              }}
                            >
                              View Screenshot Proof
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    type="text"
                    placeholder="Write reply to student..."
                    value={replyDrafts[r.id] || ""}
                    onChange={(e) => setReplyDrafts((d) => ({ ...d, [r.id]: e.target.value }))}
                    className="adm-inp"
                    style={{ flex: 1, minWidth: 200 }}
                  />
                  <button
                    type="button"
                    className="sp-btn"
                    onClick={async () => {
                      await apiJson("/admin/reports/reply", { method: "POST", body: JSON.stringify({ report_id: r.id, text: replyDrafts[r.id] || "We reviewed this report.", status: "replied" }) });
                      setReplyDrafts((d) => ({ ...d, [r.id]: "" }));
                      showToast("Reply sent");
                      loadReports();
                    }}
                  >
                    Reply
                  </button>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary"
                    onClick={async () => {
                      await apiJson("/admin/reports/reply", { method: "POST", body: JSON.stringify({ report_id: r.id, text: replyDrafts[r.id] || "Fixed and updated live.", status: "fixed" }) });
                      setReplyDrafts((d) => ({ ...d, [r.id]: "" }));
                      showToast("Marked Fixed");
                      loadReports();
                    }}
                  >
                    <Check size={14} /> Mark Fixed
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* QUESTION EDITOR & OVERRIDES */}
      {tab === "questions" && (
        <div style={{ display: "grid", gap: 14 }}>
          <div className="sp-card" style={{ display: "grid", gap: 10 }}>
            <div className="adm-lookup-grid">
              <input
                type="text"
                placeholder="Exact QID (e.g. TBCOP01-001)..."
                value={qLookupQuid}
                onChange={(e) => setQLookupQuid(e.target.value)}
                className="adm-inp"
              />
              <button type="button" className="sp-btn sp-btn-primary" onClick={() => lookupSingleQuestion()}>Find QID</button>
              <input
                type="text"
                placeholder="Or Quiz ID (e.g. UPPCO-2025-01NOV)..."
                value={qLookupQuizId}
                onChange={(e) => setQLookupQuizId(e.target.value)}
                className="adm-inp"
              />
              <button type="button" className="sp-btn" onClick={() => lookupQuiz()}>Load Quiz</button>
            </div>

            {quizQuestions.length > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", maxHeight: 110, overflowY: "auto" }}>
                {quizQuestions.map((item) => (
                  <button
                    key={item.quid}
                    type="button"
                    className={`ai-pop-pill ${editQuid === item.quid ? "is-accent" : ""}`}
                    onClick={() => populateEditor(item.quid, String(item.data._pack_key || ""), item.data)}
                  >
                    {item.local_id} ({item.quid}){item.has_override ? " *" : ""}
                  </button>
                ))}
              </div>
            )}
          </div>

          {editQuid && (
            <form onSubmit={handleSaveQuestion} className="sp-card" style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <b>Editing: {editQuid}</b>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>Pack: {editPackKey || "auto"}</span>
              </div>

              <div className="adm-2col">
                <input className="adm-inp" placeholder="Subject" value={editForm.subject} onChange={(e) => setEditForm({ ...editForm, subject: e.target.value })} />
                <input className="adm-inp" placeholder="Topic" value={editForm.topic} onChange={(e) => setEditForm({ ...editForm, topic: e.target.value })} />
              </div>

              <div className="adm-2col">
                <textarea className="adm-inp" rows={3} placeholder="Question (EN)" value={editForm.question_en} onChange={(e) => setEditForm({ ...editForm, question_en: e.target.value })} />
                <textarea className="adm-inp" rows={3} placeholder="Question (HI)" value={editForm.question_hi} onChange={(e) => setEditForm({ ...editForm, question_hi: e.target.value })} />
              </div>

              {(["1", "2", "3", "4"] as const).map((k) => (
                <div key={k} className="adm-2col">
                  <input
                    className="adm-inp"
                    placeholder={`Option ${k} (EN)`}
                    value={editForm[`option_${k}_en` as keyof typeof editForm]}
                    onChange={(e) => setEditForm({ ...editForm, [`option_${k}_en`]: e.target.value })}
                  />
                  <input
                    className="adm-inp"
                    placeholder={`Option ${k} (HI)`}
                    value={editForm[`option_${k}_hi` as keyof typeof editForm]}
                    onChange={(e) => setEditForm({ ...editForm, [`option_${k}_hi`]: e.target.value })}
                  />
                </div>
              ))}

              <div className="adm-2col">
                <select className="adm-inp" value={editForm.answer} onChange={(e) => setEditForm({ ...editForm, answer: e.target.value })}>
                  <option value="1">Correct Answer: Option 1 (A)</option>
                  <option value="2">Correct Answer: Option 2 (B)</option>
                  <option value="3">Correct Answer: Option 3 (C)</option>
                  <option value="4">Correct Answer: Option 4 (D)</option>
                </select>
                <input className="adm-inp" placeholder="Fix Reason (for Audit/Override log)" value={editForm.reason} onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })} />
              </div>

              <div className="adm-2col">
                <input className="adm-inp" placeholder="Question Image URL (optional)" value={editForm.question_image} onChange={(e) => setEditForm({ ...editForm, question_image: e.target.value })} />
                <input className="adm-inp" placeholder="Solution Image URL (optional)" value={editForm.solution_image} onChange={(e) => setEditForm({ ...editForm, solution_image: e.target.value })} />
              </div>

              <div className="adm-2col">
                <textarea className="adm-inp" rows={3} placeholder="Solution (EN)" value={editForm.solution_en} onChange={(e) => setEditForm({ ...editForm, solution_en: e.target.value })} />
                <textarea className="adm-inp" rows={3} placeholder="Solution (HI)" value={editForm.solution_hi} onChange={(e) => setEditForm({ ...editForm, solution_hi: e.target.value })} />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="submit" className="sp-btn sp-btn-primary">Save Live to B2 + Persist Override</button>
              </div>
            </form>
          )}

          <div className="sp-card" style={{ display: "grid", gap: 8 }}>
            <b>Active Sync-Safe Overrides ({overrides.length})</b>
            {overrides.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--muted)" }}>No overrides saved yet.</div>
            ) : (
              overrides.map((ov) => (
                <div key={ov.quid} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: 9, background: "var(--surface-2)", fontSize: 12.5, flexWrap: "wrap" }}>
                  <span><b>{ov.quid}</b> · {ov.reason} · by {ov.updated_by}</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button type="button" className="sp-btn" style={{ padding: "4px 9px", fontSize: 11.5 }} onClick={() => lookupSingleQuestion(ov.quid)}>Edit</button>
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "4px 9px", fontSize: 11.5, color: "var(--rose)" }}
                      onClick={async () => {
                        await apiJson(`/admin/overrides/${encodeURIComponent(ov.quid)}`, { method: "DELETE" });
                        showToast("Removed override");
                        loadOverrides();
                      }}
                    >
                      <Trash2 size={12} /> Revert
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* USERS & PASSES */}
      {tab === "users" && (
        <div style={{ display: "grid", gap: 12 }}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadUsers(userSearch);
            }}
            style={{ display: "flex", gap: 8 }}
          >
            <input
              type="text"
              className="adm-inp"
              style={{ flex: 1 }}
              placeholder="Search email, username, name, or mobile..."
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
            />
            <button type="submit" className="sp-btn sp-btn-primary"><Search size={14} /> Search</button>
          </form>

          {users.map((u) => (
            <div key={u.id} className="sp-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 14 }}>
                  {u.full_name || u.username || u.email}{" "}
                  <span className="sp-badge sp-badge-new">{u.role.toUpperCase()}</span>{" "}
                  <span className={`sp-badge ${u.is_paid ? "sp-badge-pro" : "sp-badge-free"}`}>{u.is_paid ? "PRO" : "FREE"}</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  {u.email} {u.username ? `· @${u.username}` : ""} {u.mobile ? `· ${u.mobile}` : ""}
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="sp-btn"
                  style={{ padding: "5px 10px", fontSize: 12 }}
                  onClick={async () => {
                    await apiJson("/admin/users/grant-pass", { method: "POST", body: JSON.stringify({ user_id: u.id, days: 30 }) });
                    showToast("Granted 30d Pro Pass");
                    loadUsers(userSearch);
                  }}
                >
                  +30d Pro
                </button>
                <button
                  type="button"
                  className="sp-btn"
                  style={{ padding: "5px 10px", fontSize: 12 }}
                  onClick={async () => {
                    await apiJson("/admin/users/grant-pass", { method: "POST", body: JSON.stringify({ user_id: u.id, days: 365 }) });
                    showToast("Granted 365d Pro Pass");
                    loadUsers(userSearch);
                  }}
                >
                  +1yr Pro
                </button>
                {u.is_paid && (
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 10px", fontSize: 12, color: "var(--rose)" }}
                    onClick={async () => {
                      await apiJson("/admin/users/grant-pass", { method: "POST", body: JSON.stringify({ user_id: u.id, revoke: true }) });
                      showToast("Revoked Pro");
                      loadUsers(userSearch);
                    }}
                  >
                    Revoke
                  </button>
                )}
                {role === "owner" && (
                  <select
                    className="att-sort-sel"
                    value={u.role}
                    onChange={async (e) => {
                      await apiJson("/admin/users/role", { method: "POST", body: JSON.stringify({ user_id: u.id, role: e.target.value }) });
                      showToast(`Role set to ${e.target.value}`);
                      loadUsers(userSearch);
                    }}
                  >
                    <option value="user">user</option>
                    <option value="admin">admin</option>
                    <option value="owner">owner</option>
                  </select>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* FLAGS & AUDIT LOG */}
      {tab === "mmh" && <AdminMmhTab />}

      {tab === "flags" && (
        <div style={{ display: "grid", gap: 14 }}>
          <form
            className="sp-card"
            style={{ display: "grid", gap: 12 }}
            onSubmit={async (e) => {
              e.preventDefault();
              await apiJson("/admin/flags", { method: "POST", body: JSON.stringify(flags) });
              showToast("Published global flags & announcement");
            }}
          >
            <b>Global Feature Flags, AI Switch & Announcements</b>

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={Boolean(flags.ai?.enabled ?? true)}
                onChange={(e) => setFlags({ ...flags, ai: { ...flags.ai, enabled: e.target.checked } })}
              />
              <Sparkles size={15} /> Enable AI Tutor & AI Diagnosis globally
            </label>

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={Boolean(flags.maintenance?.enabled)}
                onChange={(e) => setFlags({ ...flags, maintenance: { ...flags.maintenance, enabled: e.target.checked } })}
              />
              Enable Maintenance Mode Banner
            </label>
            <input
              className="adm-inp"
              placeholder="Maintenance banner message"
              value={flags.maintenance?.message || ""}
              onChange={(e) => setFlags({ ...flags, maintenance: { ...flags.maintenance, message: e.target.value } })}
            />

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={Boolean(flags.announcement?.enabled)}
                onChange={(e) => setFlags({ ...flags, announcement: { ...flags.announcement, enabled: e.target.checked } })}
              />
              Show Top Announcement Bar across StudyPlanner
            </label>
            <div className="adm-2col">
              <input className="adm-inp" placeholder="Badge (e.g. NEW)" value={flags.announcement?.badge || ""} onChange={(e) => setFlags({ ...flags, announcement: { ...flags.announcement, badge: e.target.value } })} />
              <input className="adm-inp" placeholder="Announcement Title" value={flags.announcement?.title || ""} onChange={(e) => setFlags({ ...flags, announcement: { ...flags.announcement, title: e.target.value } })} />
            </div>
            <div className="adm-2col">
              <input className="adm-inp" placeholder="Short description (optional)" value={flags.announcement?.body || ""} onChange={(e) => setFlags({ ...flags, announcement: { ...flags.announcement, body: e.target.value } })} />
              <input className="adm-inp" placeholder="Link path (e.g. /vocab or /exams?b=cop)" value={flags.announcement?.link || ""} onChange={(e) => setFlags({ ...flags, announcement: { ...flags.announcement, link: e.target.value } })} />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button type="submit" className="sp-btn sp-btn-primary">Save & Publish Flags</button>
            </div>
          </form>

          <div className="sp-card" style={{ display: "grid", gap: 8 }}>
            <b>Audit Log (Immutable Trail · Latest {auditLogs.length})</b>
            {auditLogs.map((a) => (
              <div key={a.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "7px 10px", borderRadius: 8, background: "var(--surface-2)", fontSize: 12.5, flexWrap: "wrap" }}>
                <span><b>{a.actor_username}</b> · <code>{a.action}</code> · {a.target_type} <b>{a.target_id}</b></span>
                <span style={{ color: "var(--muted)" }}>{new Date(a.created_at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {toast && (
        <div style={{ position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", background: "#0f172a", color: "#fff", padding: "10px 18px", borderRadius: 999, fontWeight: 600, fontSize: 13, zIndex: 160 }}>
          {toast}
        </div>
      )}
    </div>
  );
}
