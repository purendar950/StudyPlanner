import { useEffect, useState } from "react";
import { editionCutoff } from "./blackbook-links";

export function useEditionCutoff() {
  const [day, setDay] = useState("");
  useEffect(() => {
    const refresh = () => setDay(editionCutoff(Date.now()));
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return day;
}
