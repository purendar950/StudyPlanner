"use client";

import { useEffect, useState } from "react";
import type { FeaturedCardItem, ServerBoardExamItem, ServerBoardSummary } from "@/lib/catalog-server";
import { fetchAndCacheProfile, getLocalProfile, getSupabase } from "@/lib/supabase";
import type { UserProfile } from "@/lib/types";
import { HomeClient } from "./HomeClient";
import { LandingPage } from "./LandingPage";

export function HomeGate({
  initialBoards,
  initialExams,
  initialFeatured,
}: {
  initialBoards: ServerBoardSummary[];
  initialExams: ServerBoardExamItem[];
  initialFeatured?: FeaturedCardItem[] | null;
}) {
  const [profile, setProfile] = useState<UserProfile | null>(null);

  useEffect(() => {
    const sync = () => setProfile(getLocalProfile());
    sync();
    void fetchAndCacheProfile(true).then((p) => {
      if (p) setProfile(p);
      else setProfile(null);
    });
    const sb = getSupabase();
    const authSub = sb?.auth.onAuthStateChange((_ev, session) => {
      if (session?.user) {
        void fetchAndCacheProfile(true).then((p) => setProfile(p || getLocalProfile()));
      } else {
        setProfile(null);
      }
    });
    window.addEventListener("spProfileUpdated", sync);
    return () => {
      authSub?.data.subscription.unsubscribe();
      window.removeEventListener("spProfileUpdated", sync);
    };
  }, []);

  if (!profile) {
    return <LandingPage />;
  }

  return (
    <HomeClient
      initialBoards={initialBoards}
      initialExams={initialExams}
      initialFeatured={initialFeatured}
    />
  );
}
