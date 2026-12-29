import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "StudyPlanner — Online Mock Tests, PYQs & Rank Analytics",
    short_name: "StudyPlanner",
    description:
      "Practice SSC, Railway, IB, DSSSB & UP Police Computer Operator mock tests with CBT interfaces, AI Tutor, and real All-India Rank analytics.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0a0f1e",
    theme_color: "#0a0f1e",
    icons: [
      {
        src: "/icon-192.png?v=3",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png?v=3",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icon.svg?v=3",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
