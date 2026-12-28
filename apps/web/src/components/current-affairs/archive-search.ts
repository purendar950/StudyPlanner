import { TOPIC_META_MAP } from "./monthly-utils";

const months = "january february march april may june july august september october november december".split(" ");
const calendar = new Map<string, number>();
months.forEach((name,i)=>{
  calendar.set(name,i+1);
  calendar.set(name.slice(0,3),i+1);
});
calendar.set("sept",9);

type SearchEntry = {
  item: {summary:string}; topicSlug:string; topic:{name:string}; dates:{isoNews:string};
};

// Match the visible topic names as well as the archive names. Keep the stable
// slug so a keyword in a different category cannot count as a Sci-Tech record.
export function archiveFilter(raw: string) {
  let query = raw.toLowerCase().replace(/[-‐‑–—,]+/g," ").replace(/\s+/g," ").trim().replace(/^not find results? /,"");
  query = query.replace(/\b(?:sci(?:ence)?\s*(?:and\s*|&\s*)?tech(?:nology)?|science space and defen[cs]e|s\s*&\s*t|tech(?:nology)?)\b/g,"sci tech");
  const meta = Object.values(TOPIC_META_MAP).find(t=>{
    const words = t.shortName.toLowerCase().replaceAll("-"," ");
    return new RegExp("\\b"+words+"\\b").test(query);
  });
  if (meta) query = query.replace(new RegExp("\\b"+meta.shortName.toLowerCase().replaceAll("-"," ")+"\\b","g")," ");
  const tokens = query.replace(/\b(?:current\s*affairs?|news|ca|one\s*liners?|month wise|updates?|through|till|until|between|from|to|start|read|show|me|find|give|list|all|of|for|on|in|and|the|full|entire|monthly|please|latest)\b/g," ")
    .split(/[\s.?!]+/).filter(Boolean);
  const years = tokens.filter(t=>/^20\d\d$/.test(t));
  const bounds = tokens.flatMap(t=>calendar.get(t) ?? []);
  const explicit = bounds.length>1 && new Set(years).size<=1 &&
    !/\b(?:to|through|until|till|between)\b|[-‐‑–—]\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(raw);
  if (explicit) bounds.sort((a,b)=>a-b);
  const keywords = tokens.filter(t=>!calendar.has(t) && !years.includes(t) && t!=="&");
  const start = (years[0] || "0000")+"-"+String(bounds[0] || 1).padStart(2,"0");
  const end = (years.at(-1) || "9999")+"-"+String(bounds.at(-1) || 12).padStart(2,"0");
  const includesMonth = (iso:string) => {
    if (iso<start || iso>end || (explicit && !bounds.includes(Number(iso.slice(5))))) return false;
    if (!years.length && bounds.length) {
      const m = Number(iso.slice(5));
      if (m<bounds[0] || m>bounds[bounds.length-1]) return false;
    }
    return true;
  };
  const predicate = (entry:SearchEntry) => {
    if (meta && meta.slug!==entry.topicSlug) return false;
    if (!includesMonth(entry.dates.isoNews.slice(0,7))) return false;
    if (!keywords.length) return true;
    const text = (entry.item.summary+" "+entry.topic.name).toLowerCase();
    return keywords.every(word=>text.includes(word));
  };
  return Object.assign(predicate,{includesMonth});
}
