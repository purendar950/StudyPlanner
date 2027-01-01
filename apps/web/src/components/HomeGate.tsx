"use client";

import { useEffect, useMemo, useState } from "react";
import type { FeaturedCardItem, ServerBoardExamItem, ServerBoardSummary } from "@/lib/catalog-server";
import { fetchAndCacheProfile, getLocalProfile, getSupabase } from "@/lib/supabase";
import type { UserProfile } from "@/lib/types";
import { HomeClient } from "./HomeClient";
import { LandingPage } from "./LandingPage";
import { landingExamGroups } from "@/lib/landing";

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
  const examGroups = useMemo(() => landingExamGroups(initialBoards, initialExams), [initialBoards, initialExams]);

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
    return <LandingPage examGroups={examGroups} />;
  }

  return (
    <HomeClient
      key={profile.id}
      profile={profile}
      initialBoards={initialBoards}
      initialExams={initialExams}
      initialFeatured={initialFeatured}
    />
  );
}
