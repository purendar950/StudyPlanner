"use client";

import { useEffect, useState } from "react";
import {
  BuiltinFreeId,
  FREE_BUILTIN_PROVIDERS,
  getActiveBuiltinId,
  getActiveProviderShortLabel,
  switchFreeAiProvider,
} from "@/lib/ai-client";

export function useAiShortLabel(): string {
  const [label, setLabel] = useState("Pollinations");
  useEffect(() => {
    const sync = () => setLabel(getActiveProviderShortLabel());
    sync();
    window.addEventListener("spAiConfigUpdated", sync);
    window.addEventListener("spProfileUpdated", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("spAiConfigUpdated", sync);
      window.removeEventListener("spProfileUpdated", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return label;
}

export function FreeAiProviderStrip({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [activeBuiltin, setActiveBuiltin] = useState<BuiltinFreeId | null>("pollinations");

  useEffect(() => {
    const sync = () => setActiveBuiltin(getActiveBuiltinId());
    sync();
    window.addEventListener("spAiConfigUpdated", sync);
    return () => window.removeEventListener("spAiConfigUpdated", sync);
  }, []);

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
      {FREE_BUILTIN_PROVIDERS.map((p) => {
        const isActive = activeBuiltin === p.id;
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => switchFreeAiProvider(p.id)}
            style={{
              padding: "4px 9px",
              fontSize: 11,
              fontWeight: 700,
              borderRadius: 999,
              border: `1px solid ${isActive ? "var(--primary)" : "var(--border)"}`,
              background: isActive ? "color-mix(in srgb, var(--primary) 16%, var(--surface))" : "var(--surface-2)",
              color: isActive ? "var(--primary)" : "var(--muted)",
              cursor: "pointer",
            }}
            title={p.hint}
          >
            {p.name}
          </button>
        );
      })}
      <button
        type="button"
        onClick={onOpenSettings}
        style={{
          padding: "4px 9px",
          fontSize: 11,
          fontWeight: 700,
          borderRadius: 999,
          border: `1px solid ${activeBuiltin === null ? "var(--primary)" : "var(--border)"}`,
          background: activeBuiltin === null ? "color-mix(in srgb, var(--primary) 16%, var(--surface))" : "var(--surface-2)",
          color: activeBuiltin === null ? "var(--primary)" : "var(--muted)",
          cursor: "pointer",
        }}
      >
        {activeBuiltin === null ? "Custom Key ✓" : "+ Custom Key"}
      </button>
    </div>
  );
}
