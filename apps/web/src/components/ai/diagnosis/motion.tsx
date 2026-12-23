"use client";

import { useEffect, useState, type CSSProperties } from "react";

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Eased count-up from 0 → value. Jumps straight to the value when motion is reduced. */
export function useCountUp(value: number, ms = 900): number {
  const [v, setV] = useState(() => (prefersReducedMotion() ? value : 0));
  useEffect(() => {
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
      setV(value);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      setV(value * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return v;
}

export function CountUp({ value, decimals = 0, prefix = "", suffix = "" }: { value: number; decimals?: number; prefix?: string; suffix?: string }) {
  const v = useCountUp(value);
  const shown = Math.abs(v - value) < 1e-9 ? value : v;
  return (
    <span className="dx-num" aria-label={`${prefix}${value.toFixed(decimals)}${suffix}`}>
      {prefix}
      {shown.toFixed(decimals)}
      {suffix}
    </span>
  );
}

/** Animated score ring (SVG stroke draw-in). */
export function ScoreRing({
  value,
  max,
  target,
  size = 128,
  children,
}: {
  value: number;
  max: number;
  target?: number | null;
  size?: number;
  children?: React.ReactNode;
}) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const frac = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const tFrac = target && max > 0 ? Math.max(0, Math.min(1, target / max)) : null;
  const ok = target != null && value >= target;
  const color = target == null ? "var(--dx-accent)" : ok ? "var(--dx-good)" : "var(--dx-bad)";
  return (
    <div className="dx-ring" style={{ width: size, height: size }}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r={r} className="dx-ring-track" />
        <circle
          cx="60"
          cy="60"
          r={r}
          className="dx-ring-val"
          transform="rotate(-90 60 60)"
          style={{ stroke: color, strokeDasharray: c, strokeDashoffset: c * (1 - frac), ["--c" as string]: c } as CSSProperties}
        />
        {tFrac != null && (
          <line
            x1="60"
            y1="2"
            x2="60"
            y2="18"
            className="dx-ring-target"
            transform={`rotate(${(tFrac * 360).toFixed(1)} 60 60)`}
          />
        )}
      </svg>
      <div className="dx-ring-in">{children}</div>
    </div>
  );
}

/** Segmented horizontal bar that wipes in. */
export function StackBar({ parts, height = 10, label }: { parts: Array<{ v: number; color: string; title?: string }>; height?: number; label?: string }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.v), 0) || 1;
  return (
    <div className="dx-stack" style={{ height }} role="img" aria-label={label}>
      {parts.map((p, i) =>
        p.v > 0 ? <i key={i} title={p.title} style={{ width: `${(p.v / total) * 100}%`, background: p.color }} /> : null
      )}
    </div>
  );
}

/** Tiny trend line for score % across mocks. */
export function Sparkline({ values, width = 160, height = 44, label }: { values: number[]; width?: number; height?: number; label: string }) {
  if (!values.length) return null;
  const pad = 5;
  const lo = Math.min(...values, 0);
  const hi = Math.max(...values, 1);
  const x = (i: number) => (values.length === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (values.length - 1));
  const y = (v: number) => height - pad - ((v - lo) / (hi - lo || 1)) * (height - 2 * pad);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${x(0).toFixed(1)},${height - pad} ${pts} ${x(values.length - 1).toFixed(1)},${height - pad}`;
  return (
    <svg className="dx-spark" viewBox={`0 0 ${width} ${height}`} width="100%" height={height} role="img" aria-label={label} preserveAspectRatio="none">
      <defs>
        <linearGradient id="dxSparkFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--dx-accent)" stopOpacity="0.35" />
          <stop offset="1" stopColor="var(--dx-accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {values.length > 1 && <polygon points={area} fill="url(#dxSparkFill)" />}
      {values.length > 1 && <polyline points={pts} className="dx-spark-line" pathLength={1} />}
      {values.map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r={i === values.length - 1 ? 3.6 : 2.4} className={i === values.length - 1 ? "dx-spark-dot is-last" : "dx-spark-dot"} />
      ))}
    </svg>
  );
}

export const stagger = (i: number) => ({ ["--i" as string]: i }) as CSSProperties;
