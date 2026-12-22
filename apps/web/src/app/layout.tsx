import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { Footer } from "@/components/Footer";
import { PwaClient } from "@/components/PwaClient";

export const metadata: Metadata = {
  title: "StudyPlanner — Online Mock Tests, PYQs & Rank Analytics",
  description:
    "Practice SSC & Railway mock tests with EDIQUITY and TCS CBT interfaces, bilingual solutions, saved questions, and all-India rank analytics.",
  applicationName: "StudyPlanner",
  appleWebApp: {
    capable: true,
    title: "StudyPlanner",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0f1e",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const themeCookie = cookieStore.get("sp_theme")?.value;
  const initialDark = themeCookie !== "light";

  return (
    <html
      lang="en"
      className={initialDark ? "dark-mode" : undefined}
      style={{ colorScheme: initialDark ? "dark" : "light" }}
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var m=document.cookie.match(/(?:^|; )sp_theme=([^;]+)/);var c=m?decodeURIComponent(m[1]):'';var ls=localStorage.getItem('sp_theme');var t=(ls==='light'||ls==='dark')?ls:((c==='light'||c==='dark')?c:'dark');var d=t!=='light';document.documentElement.classList.toggle('dark-mode',d);document.documentElement.style.colorScheme=d?'dark':'light';localStorage.setItem('sp_theme',d?'dark':'light');document.cookie='sp_theme='+(d?'dark':'light')+'; path=/; max-age=31536000; SameSite=Lax';}catch(e){document.documentElement.classList.add('dark-mode');}})();`,
          }}
        />
      </head>
      <body style={{ minHeight: "100dvh", display: "flex", flexDirection: "column" }}>
        <PwaClient />
        <AppShell>
          <main style={{ flex: 1, minWidth: 0, width: "100%" }}>{children}</main>
          <Footer />
        </AppShell>
      </body>
    </html>
  );
}
