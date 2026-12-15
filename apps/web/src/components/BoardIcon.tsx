"use client";

import {
  Atom,
  Award,
  BookOpen,
  Briefcase,
  Calculator,
  Calendar,
  Compass,
  FileText,
  Gauge,
  Globe,
  GraduationCap,
  Keyboard,
  Landmark,
  Layers,
  Map as MapIcon,
  Monitor,
  Puzzle,
  ShieldCheck,
  Sparkles,
  Star,
  TrainFront,
  Users,
  Zap,
} from "lucide-react";

export function BoardIcon({
  id,
  icon,
  idx = 0,
  toneOverride,
  logo,
}: {
  id?: string;
  icon?: string;
  idx?: number;
  toneOverride?: string;
  logo?: string;
}) {
  if (logo && /^(https?:\/\/|\/)/i.test(logo.trim())) {
    return (
      <span className="mmh-ico-wrap mmh-ico-emblem" aria-hidden="true">
        <img
          src={logo.trim()}
          alt=""
          style={{ width: 42, height: 42, borderRadius: 11, objectFit: "cover", display: "block" }}
        />
      </span>
    );
  }
  const key = (id || icon || "").toLowerCase();

  // Official-style circular emblem badges for SSC & Railway on the Home Screen
  if (key === "ssc") {
    return (
      <span className="mmh-ico-wrap mmh-ico-emblem" aria-hidden="true">
        <svg viewBox="0 0 42 42" width="42" height="42">
          <rect width="42" height="42" rx="11" fill="#ffffff" />
          <circle cx="21" cy="21" r="16" fill="#991b1b" />
          <circle cx="21" cy="21" r="13.5" fill="none" stroke="#fde047" strokeWidth="1.2" />
          <path d="M21 10.5l2.1 4.4 4.8.7-3.5 3.4.8 4.8-4.2-2.2-4.2 2.2.8-4.8-3.5-3.4 4.8-.7z" fill="#fde047" />
          <text x="21" y="31.5" textAnchor="middle" fill="#ffffff" fontSize="5.4" fontWeight="900" fontFamily="system-ui">
            SSC
          </text>
        </svg>
      </span>
    );
  }

  if (key === "railway" || key === "rrb" || key === "train-front") {
    return (
      <span className="mmh-ico-wrap mmh-ico-emblem" aria-hidden="true">
        <svg viewBox="0 0 42 42" width="42" height="42">
          <rect width="42" height="42" rx="11" fill="#ffffff" />
          <circle cx="21" cy="21" r="16" fill="#1d4ed8" />
          <circle cx="21" cy="21" r="13" fill="none" stroke="#dbeafe" strokeWidth="1.3" strokeDasharray="2.5 1.5" />
          <rect x="15" y="13" width="12" height="11" rx="2.5" fill="#ffffff" />
          <rect x="17" y="15" width="8" height="4" rx="1" fill="#1d4ed8" />
          <circle cx="17.5" cy="21.5" r="1.1" fill="#1d4ed8" />
          <circle cx="24.5" cy="21.5" r="1.1" fill="#1d4ed8" />
          <path d="M16 25.5l-2 4.5M26 25.5l2 4.5M14.5 28.5h13" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  const tonePool = ["blue", "teal", "amber", "violet", "emerald", "blue"] as const;
  let tone: (typeof tonePool)[number] = tonePool[idx % tonePool.length];
  let Icon = Layers;

  if (icon === "id-badge") {
    Icon = Sparkles;
    tone = "blue";
  } else if (icon === "doc") {
    Icon = FileText;
    tone = "teal";
  } else if (icon === "notebook") {
    Icon = BookOpen;
    tone = "violet";
  } else if (icon === "shield-check") {
    Icon = ShieldCheck;
    tone = "violet";
  } else if (icon === "shield-star") {
    Icon = Award;
    tone = "blue";
  } else if (icon === "map") {
    Icon = MapIcon;
    tone = "amber";
  } else if (icon === "briefcase") {
    Icon = Briefcase;
    tone = "teal";
  } else if (key.includes("ib") || key === "gd") {
    Icon = key === "gd" ? ShieldCheck : Award;
    tone = "teal";
  } else if (key.includes("dsssb") || key === "mts") {
    Icon = Briefcase;
    tone = key === "mts" ? "teal" : "amber";
  } else if (key.includes("state")) {
    Icon = MapIcon;
    tone = "amber";
  } else if (key === "ssc-sub" || key === "rrb-sub" || icon === "book-open") {
    Icon = BookOpen;
    tone = "blue";
  } else if (key === "science" || key === "sci") {
    Icon = Atom;
    tone = "emerald";
  } else if (key === "group-d" || icon === "users") {
    Icon = Users;
    tone = "teal";
  } else if (key === "alp" || key.startsWith("rrb-technician") || key === "rrb-je" || icon === "gauge") {
    Icon = Gauge;
    tone = key === "rrb-je" ? "amber" : "violet";
  } else if (key === "rrb-gc-maths" || icon === "calculator") {
    Icon = Calculator;
    tone = "blue";
  } else if (key === "ntpcg" || key === "ntpc-ug" || key === "rrb-section-controller" || key === "rrb-station-master" || icon === "tram") {
    Icon = TrainFront;
    tone = key === "ntpc-ug" ? "teal" : "blue";
  } else if (key === "rpf-constable" || key === "rpf-si") {
    Icon = ShieldCheck;
    tone = "amber";
  } else if (key === "exam-ssc-sub" || icon === "layers" || key === "pyq-mock" || /^tier/i.test(key)) {
    Icon = Layers;
    tone = key === "exam-ssc-sub" ? "teal" : "blue";
  } else if (key === "ssc-sub-top" || icon === "star") {
    Icon = Star;
    tone = "amber";
  } else if (key === "cgl" || icon === "grad-cap") {
    Icon = GraduationCap;
    tone = "violet";
  } else if (key === "chsl" || icon === "notebook") {
    Icon = FileText;
    tone = "blue";
  } else if (key === "cpo" || icon === "shield-check") {
    Icon = ShieldCheck;
    tone = "blue";
  } else if (key === "steno" || icon === "keyboard") {
    Icon = Keyboard;
    tone = "amber";
  } else if (key === "selection-post" || icon === "id-badge") {
    Icon = Sparkles;
    tone = "blue";
  } else if (key === "je" || icon === "compass") {
    Icon = Compass;
    tone = "amber";
  } else if (key === "delhi-police" || key === "dp-head-constable") {
    Icon = ShieldCheck;
    tone = key === "delhi-police" ? "blue" : "teal";
  } else if (key === "challenge-75" || icon === "zap") {
    Icon = Zap;
    tone = "amber";
  } else if (key === "current-affairs" || icon === "globe") {
    Icon = Globe;
    tone = "emerald";
  } else if (key === "vocab") {
    Icon = BookOpen;
    tone = "violet";
  } else if (/^20\d{2}$/.test(key) || key.includes("2024") || key === "all") {
    Icon = Calendar;
    tone = "blue";
  } else if (key === "math") {
    Icon = Calculator;
    tone = "blue";
  } else if (key === "reasoning") {
    Icon = Puzzle;
    tone = "violet";
  } else if (key === "english") {
    Icon = BookOpen;
    tone = "teal";
  } else if (key.includes("general-awareness") || key === "gk") {
    Icon = Globe;
    tone = "amber";
  } else if (
    key === "computer" ||
    key === "cop" ||
    key === "upp-cop" ||
    key === "cop-section" ||
    icon === "laptop"
  ) {
    Icon = Monitor;
    tone = "teal";
  } else if (icon === "landmark") {
    Icon = Landmark;
    tone = "blue";
  } else if (icon === "award") {
    Icon = Award;
    tone = "amber";
  } else if (icon === "atom") {
    Icon = Atom;
    tone = "emerald";
  } else if (icon === "puzzle") {
    Icon = Puzzle;
    tone = "violet";
  } else if (icon === "calendar") {
    Icon = Calendar;
    tone = "blue";
  } else if (icon === "sparkles") {
    Icon = Sparkles;
    tone = "violet";
  } else if (icon === "calculator") {
    Icon = Calculator;
    tone = "blue";
  } else if (key === "ntpc") {
    Icon = TrainFront;
    tone = "blue";
  }

  const finalTone =
    toneOverride && ["blue", "teal", "amber", "violet", "emerald"].includes(toneOverride)
      ? toneOverride
      : tone;

  return (
    <span className={`mmh-ico-wrap mmh-ico-${finalTone}`} aria-hidden="true">
      <Icon size={20} strokeWidth={2.1} />
    </span>
  );
}
