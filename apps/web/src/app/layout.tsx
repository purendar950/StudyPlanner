import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { Footer } from "@/components/Footer";
import { PwaClient } from "@/components/PwaClient";

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://study-planner-sepia.vercel.app");
const SITE_TITLE = "StudyPlanner — Mock Tests + AI Diagnosis for SSC, Railway & Police Exams";
const SITE_DESCRIPTION =
  "Attempt real EDIQUITY/TCS CBT mocks in English or Hindi. AI Test Diagnosis finds your weak topics and missed concepts and builds a 7-day plan for your next mock.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  keywords: ["SSC CGL mock test", "RRB NTPC mock test", "UP Police Computer Operator", "TCS CBT mock", "AI test analysis", "study planner", "Hindi mock test"],
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "StudyPlanner",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: "/",
    locale: "en_IN",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
  applicationName: "StudyPlanner",
  appleWebApp: {
    capable: true,
    title: "StudyPlanner",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon.svg?v=2", type: "image/svg+xml" },
      { url: "/icon-192.png?v=2", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png?v=2", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png?v=2", sizes: "180x180", type: "image/png" }],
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
