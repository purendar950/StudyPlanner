// Decorative illustration for the prompt panel.
export function PaperArt() {
  return <svg className="pyq-art" viewBox="0 0 270 140" aria-hidden="true" fill="none">
    <defs>
      <pattern id="pyq-dots" width="13" height="13" patternUnits="userSpaceOnUse">
        <circle cx="2" cy="2" r="1" fill="currentColor" opacity=".32" />
      </pattern>
      <linearGradient id="pyq-page" x1="0" x2=".85" y1="0" y2="1">
        <stop stopColor="#eafff9"/><stop offset="1" stopColor="#91edce"/>
      </linearGradient>
    </defs>
    <path fill="url(#pyq-dots)" d="M5 0h265v140H5z"/>
    <g transform="translate(122 16) rotate(13 39 44)" strokeLinejoin="round">
      <rect x="-10" y="17" width="76" height="92" rx="11" fill="#344698" stroke="#8198ff" strokeWidth="2"/>
      <rect x="-5" y="9" width="76" height="92" rx="11" fill="#148478" stroke="#53dfbc" strokeWidth="2"/>
      <rect width="76" height="92" rx="11" fill="url(#pyq-page)"/>
      <g strokeLinecap="round" strokeWidth="3.5">
        <path d="M14 17h27" stroke="#127867"/>
        {[34,51,68].map(y => <g key={y}>
          <path d={`M14 ${y}l3 3 5-7`} stroke="#109b76"/>
          <path d={`M31 ${y}h26`} stroke="#48b699"/>
        </g>)}
      </g>
    </g>
    <g transform="rotate(33 196 70)">
      <path d="M189 35a7 7 0 0114 0v47l-7 15-7-15z" fill="#5367db"/>
      <path d="M189 39h14v5h-14zM189 82h14l-7 15z" fill="#d6e2ff"/>
      <path d="M189 45h5v37h-5z" fill="#95acff"/>
    </g>
    <path d="M86 28q1 12 13 13-12 1-13 13-1-12-13-13 12-1 13-13Zm137-14q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9Z" fill="currentColor"/>
    <path d="M66 66q1 6 7 7-6 1-7 7-1-6-7-7 6-1 7-7Z" fill="#94a4ff"/>
  </svg>;
}
