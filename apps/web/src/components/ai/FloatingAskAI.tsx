"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ChevronDown, Maximize2, Minimize2, X } from "lucide-react";
import { ChatMark } from "./ChatMark";
import { useSupportSignal } from "@/lib/support";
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
  const {unread}=useSupportSignal();
  const [visible, setVisible] = useState(false);
  const [wide, setWide] = useState(false);
  const [iface, setIface] = useState<TestInterfaceMode>("tcs");
  const [mobile, setMobile] = useState(false);
  const close = () => {
    setVisible(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const overlay = useFocusTrap(visible && mobile && !settingsOpen, close);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const query = window.matchMedia?.("(max-width: 600px)");
    if (!query) return;
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => { setVisible(false); }, [pathname]);
  useEffect(()=>{
    const hide=()=>setVisible(false);
    window.addEventListener("spOpenLectureNotes",hide);
    return ()=>window.removeEventListener("spOpenLectureNotes",hide);
  },[]);
  useEffect(() => {
    if (!visible || settingsOpen || mobile) return;
    const escape = (e: KeyboardEvent) => {
      // A send or start button can lose focus when it becomes disabled.
      if (e.key === "Escape" && (e.target === document.body || e.target === trigger.current ||
        overlay.current?.contains(e.target as Node))) close();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [visible, settingsOpen, mobile, overlay]);
  useEffect(() => {
    if (!visible || !mobile) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const viewport = window.visualViewport;
    const layer = overlay.current;
    const fitKeyboard = () => {
      if (!viewport || !layer) return;
      layer.style.height = viewport.height + "px";
      layer.style.top = viewport.offsetTop + "px";
    };
    fitKeyboard();
    viewport?.addEventListener("resize",fitKeyboard);
    viewport?.addEventListener("scroll",fitKeyboard);
    return () => {
      document.body.style.overflow = prev;
      viewport?.removeEventListener("resize",fitKeyboard);
      viewport?.removeEventListener("scroll",fitKeyboard);
      if (layer) { layer.style.top = ""; layer.style.height = ""; }
    };
  }, [visible, mobile, overlay]);

  function launch() {
    if (visible) return close();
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
    <button type="button" className="sp-ask-launch no-print" ref={trigger} hidden={visible && mobile}
      aria-label={visible ? "Hide chat" : "Ask AI"} aria-haspopup="dialog" aria-expanded={visible} onClick={launch}>
      {unread>0 && !visible && <b className="sp-help-count" title="Unread admin replies">{unread>99?"99+":unread}</b>}
      {visible ? <ChevronDown size={26}/> : <><ChatMark size={31}/><span>Ask AI</span></>}
    </button>
    {opened && <div hidden={!visible} className="sp-ask-layer no-print" ref={overlay}>
      <div className="sp-ask-window" data-wide={wide} role="dialog" aria-modal={mobile} aria-label="Ask AI">
        <Suspense fallback={<button type="button" className="sp-btn" onClick={close}>Opening chat…</button>}>
          <Chat aiLabel={aiLabel} iface={iface} setIface={setIface} onSettings={onSettings}
            onSaved={noop} onBusy={noop} visible={visible && !settingsOpen} topic={pageTopic(pathname)}
            controls={<>
              <button type="button" className="pyq-link ask-resize" aria-label={wide?"Restore panel":"Expand panel"} onClick={()=>setWide(!wide)}>
                {wide ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}
              </button>
              <button type="button" className="pyq-link" aria-label="Minimize Ask AI" title="Minimize" onClick={close}><X size={19}/></button>
            </>}/>
        </Suspense>
      </div>
    </div>}
  </>;
}
