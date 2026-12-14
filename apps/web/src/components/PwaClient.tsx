"use client";

import { useEffect } from "react";

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    __spInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

export function PwaClient() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      window.__spInstallPrompt = e as BeforeInstallPromptEvent;
      window.dispatchEvent(new Event("spInstallReady"));
    };

    const onInstalled = () => {
      window.__spInstallPrompt = null;
      window.dispatchEvent(new Event("spInstallReady"));
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  return null;
}
