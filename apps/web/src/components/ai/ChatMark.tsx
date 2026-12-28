/** The same small chat face identifies the launcher and incoming messages. */
export function ChatMark({ size = 24 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" fill="none">
    <path d="M10 3h12a8 8 0 0 1 8 8v6a8 8 0 0 1-8 8h-8.3L7 29.3a.9.9 0 0 1-1.4-.9l.7-5.1A8 8 0 0 1 2 17v-6a8 8 0 0 1 8-8Z" fill="currentColor"/>
    <g stroke="var(--chat-face, #10243a)" strokeLinecap="round" strokeWidth="2.6">
      <path d="M11 11v3m10-3v3"/>
      <path d="M13 18q3 2.5 6 0" strokeWidth="1.8"/>
    </g>
  </svg>;
}
