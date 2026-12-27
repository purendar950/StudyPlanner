"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, Minus, Sparkles } from "lucide-react";
import { useFocusTrap } from "@/lib/use-focus-trap";
import type { TestInterfaceMode } from "@/lib/types";
import "./floating-ask.css";

const Chat = lazy(() => import("@/app/builder/StudyChat").then(m => ({default:m.StudyChat})));
const noop = () => {};

export function pageTopic(pathname: string) {
  // Use known study routes only. Never read private page contents, query strings or student IDs.
  const slug = pathname.match(/^\/(?:maths-pyqs\/topic|english-pyqs\/(?:comprehension|grammar|vocabulary)|general-awareness\/[a-z-]+\/[a-z-]+)\/([a-z-]{2,65})\/?$/)?.[1];
  if (!slug) return undefined;
  const names: Record<string,string> = { ows:"One word substitutions", rc:"Reading comprehension", pj:"Para jumbles" };
  return names[slug] ?? (slug[0].toUpperCase()+slug.slice(1)).replaceAll("-", " ");
}

type Props = { pathname: string; aiLabel: string; settingsOpen: boolean; onSettings: () => void };
export function FloatingAskAI({ pathname, aiLabel, settingsOpen, onSettings }: Props) {
  const [opened, setOpened] = useState(false);
  const [visible, setVisible] = useState(false);
  const [wide, setWide] = useState(false);
  const [iface, setIface] = useState<TestInterfaceMode>("tcs");
  const close = () => setVisible(false);
  const overlay = useFocusTrap(visible && !settingsOpen, close);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => { setVisible(false); }, [pathname]);
  useEffect(() => {
    if (!visible) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [visible]);

  function launch() {
    // On the builder itself open its existing conversation and quiz panel.
    const tab = pathname === "/builder" && document.querySelector<HTMLButtonElement>("[data-open-study-chat]");
    if (tab && !tab.disabled) {
      tab.click();
      tab.scrollIntoView({block:"start"});
      return;
    }
    trigger.current?.focus();
    setOpened(true); setVisible(true);
  }

  return <>
    <button type="button" className="sp-ask-launch no-print" ref={trigger} hidden={visible}
      title="Ask AI" aria-haspopup="dialog" aria-expanded={visible} onClick={launch}>
      <Sparkles size={20} strokeWidth={2.2}/>Ask AI
    </button>
    {opened && <div hidden={!visible} className="sp-ask-layer no-print" ref={overlay}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="sp-container bld-wrap sp-ask-window" data-wide={wide} role="dialog" aria-modal="true" aria-label="Ask AI">
        <Suspense fallback={<button type="button" className="sp-btn" onClick={close}>Opening Ask AI… Minimize</button>}>
          <Chat aiLabel={aiLabel} iface={iface} setIface={setIface} onSettings={onSettings}
            onSaved={noop} onBusy={noop} topic={pageTopic(pathname)}
            controls={<>
              <button type="button" className="pyq-link ask-resize" aria-label={wide?"Restore panel":"Expand panel"} onClick={()=>setWide(!wide)}>
                {wide ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}
              </button>
              <button type="button" className="pyq-link" aria-label="Minimize Ask AI" title="Minimize" onClick={close}><Minus size={19}/></button>
            </>}/>
        </Suspense>
      </div>
    </div>}
  </>;
}
