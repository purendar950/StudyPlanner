import { callAiChat, getActiveBuiltinId, getActiveProvider, loadAiConfig, type ChatMsg } from "@/lib/ai-client";
import { getLocalProfile } from "@/lib/supabase";

export type Language = "Auto" | "English" | "Hindi" | "Hinglish";
export type Style = "Conversational" | "Step by step" | "Hints only" | "Check my work" | "Quick revision";
export type TeacherTurn = { request: { message: string }; reply: string; teacherKey?: string };
export type Progress = {
  kind: "progress"; attempts: number; right: number; wrong: number; accuracy: number | null;
  sections: { name: string; accuracy: number; right: number; wrong: number; skipped: number }[];
};

export const styles: Record<Style, string> = {
  "Conversational": "Chat naturally. Respond to greetings briefly. Answer the actual question first, match the level of detail requested, and continue the conversation. Explain reasoning when helpful. Don't force a lesson or an exercise on every reply.",
  "Step by step": "Explain the idea in simple steps, then use a worked example. End with one short check for understanding. Wait for the student's answer before solving that check.",
  "Hints only": "Give exactly one helpful hint at a time. Do not give the final answer or a worked solution. Ask the student for the next step and wait.",
  "Check my work": "Check the student's reasoning. Identify the first incorrect step, explain why, then invite a retry. If they haven't shared their work, ask to see it.",
  "Quick revision": "Give a short exam revision note with the key rule, a memory aid, a common trap and one recall question. If asked for a schedule, give a concrete time-boxed study plan.",
};

export function selectedModel() {
  const cfg = loadAiConfig();
  const provider = getActiveProvider(cfg) ?? getActiveBuiltinId(cfg);
  if (!provider || (cfg.activeId && cfg.activeId !== "builtin" && cfg.activeId !== (typeof provider === "string" ? provider : provider.id))) {
    throw new Error("Select an available AI provider in your account settings.");
  }
  // Keep follow-ups inside one provider thread. No keys or credentials in chat state.
  const key = typeof provider === "string" ? provider : JSON.stringify([provider.id, provider.baseUrl, provider.model]);
  return { provider, key };
}

// Keep full endpoint URLs (which can contain query credentials) out of storage.
export async function conversationKey(model: ReturnType<typeof selectedModel>) {
  if (typeof model.provider === "string") return model.provider;
  const bytes = new TextEncoder().encode(model.key);
  if (!crypto.subtle) return JSON.stringify([model.provider.id, new URL(model.provider.baseUrl).origin, model.provider.model]);
  const digest = await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}

export function teacherMessages(
  entries: TeacherTurn[], message: string, key: string, style: Style, language: Language,
): ChatMsg[] {
  const history: ChatMsg[] = [];
  // Never forward the library feed, quiz previews, progress records or other providers' replies.
  for (let i = entries.length - 1; i >= 0 && history.length < 16; i--) {
    if (!entries[i].teacherKey) continue;
    if (entries[i].teacherKey !== key) break;
    history.unshift({ role: "user", content: entries[i].request.message },
      { role: "assistant", content: entries[i].reply.slice(0, 1800) });
  }
  const lang = language === "Auto" ? "Match the student's language, including Hindi or Hinglish." : "Respond in "+language+".";
  return [
    { role: "system", content: [
      "You are the student's personal exam teacher in StudyPlanner. "+lang,
      styles[style],
      "Be concise, supportive and accurate. Use under 200 words unless the student requests a longer answer.",
      "Use plain text or simple Markdown. Show maths with \\( ... \\). Check arithmetic and units.",
      "Ask for missing information. Never claim a fact came from a real exam, an account, or a database.",
      "You cannot perform actions, start tests or access account data. Students can type “quiz me on discount” to request real practice questions in this chat.",
    ].join(" ") },
    ...history,
    { role: "user", content: message },
  ];
}

export async function callSelectedModel(model: ReturnType<typeof selectedModel>, owner: string, messages: ChatMsg[],
  signal: AbortSignal, onDelta: (text: string) => void) {
  function checkSelection() {
    if (signal.aborted || !owner || getLocalProfile()?.id !== owner || selectedModel().key !== model.key) {
      throw new Error("Your account or AI selection changed. Please send your message again.");
    }
  }
  checkSelection();
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort",stop);
  const timer = setTimeout(stop, 45000);
  try {
    const answer = await Promise.race([
      callAiChat(messages, model.provider, {
        signal:controller.signal,
        onDelta: text => {
          checkSelection();
          if (!controller.signal.aborted) onDelta(text);
        },
      }).catch(() => null),
      new Promise<null>(resolve => controller.signal.addEventListener("abort",()=>resolve(null),{once:true})),
    ]);
    checkSelection();
    if (!answer?.reply?.trim()) throw new Error("Your AI didn’t respond. Retry or check the provider in AI settings. Library search and quizzes still work.");
    return answer;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort",stop);
    controller.abort();
  }
}

export function asksForProgress(input: string) {
  return /^(?:(?:show|check|review|analyse|analyze) )?(?:me )?(?:my )?(?:progress|performance|weak (?:areas|topics|sections)|recent results|weaknesses|what should i revise|meri progress|मेरी प्रगति)[.?!।]*$/i.test(input);
}

export function asksForTeacher(input: string) {
  return /^(?:please |can you )?(?:teach me\b|explain\b|help me\b|solve\b|why\b|how (?:do|can|does|to)\b|check my (?:work|solution|answer)|give me a hint|(?:make|create) (?:me )?a (?:study|revision) plan|samjhao\b|समझाओ|सिखाओ)|(?:samjha(?:o| do)|समझाओ|समझा दो)[.?!।]*$/i.test(input);
}

export function asksForQuiz(input: string) {
  if (/^(?:what|why|when|where|who|which|how|is|does|do|are)\b/i.test(input)) return false;
  return /\b(?:quiz|mock|practice|test|drill|pyqs|mcqs|questions|sawaal|sawal)\b|\d+\s*(?:questions?|qs?\b)|(?:अभ्यास|क्विज़?|टेस्ट|सवाल|प्रश्न)/i.test(input);
}

export function asksForNotes(input: string) {
  return /^(?:search|look in|find in|show|check) my (?:notes|courses)\b/i.test(input);
}

// Derive a suggested search topic only from a short user-supplied lesson request.
// Never interpret the model's response as a command or a question-bank identifier.
export function lessonTopic(input: string) {
  const topic = input.match(/^(?:please )?(?:teach me|explain|help me understand|tell me about|give me a 15-minute revision plan for) (.+)$/i)?.[1]
    ?.split(/\s+(?:using|with|in (?:hindi|english|hinglish))\b/i)[0].trim().replace(/[.?!।]+$/, "");
  if (!topic || topic.length > 65 || topic.split(/\s+/).length > 6 || /^(?:this|that|it|why|how|the answer)\b/i.test(topic)) return;
  return topic;
}

// Only route clear requests for study data to the library. A conversational
// reply such as “I got 720” should continue the lesson, not run a new search.
export function asksForNews(input: string) {
  return /\b(?:current\s*affairs?|news|sci(?:ence)?[\s‐‑–—-]*(?:and\s*|&\s*)?tech(?:nology)?)\b|\b(?:tech|ca)\b.*\b20\d\d\b/i.test(input);
}

// A month-based news quiz uses the dated archive. Leave explicit paper and
// exam requests with the PYQ builder, which has a different question pool.
export function newsQuizRequest(input: string, previous?: string) {
  if (!asksForQuiz(input) || /\b(?:ssc|rrb|pyqs?|past papers?|previous year|mock)\b/i.test(input)) return;
  const amount = input.match(/\b(?!20\d\d\b)(\d{1,4})[ -]*(?:questions?|qs?|mcqs?|quiz|test)\b/i);
  const size = amount ? Number(amount[1]) : /\ball\b/i.test(input) ? 0 : 20;
  const query = (amount ? input.replace(amount[0]," ") : input)
    .replace(/\b(?:please|can you|could you|give|show|make|build|create|prepare|start|launch|generate|me|a|the|this|these|it|them|based on|quiz|quizzes|test|practice|drill|questions?|mcqs?|from|on|for|of|only|all|monthly|months?|selected|with)\b/gi," ")
    .replace(/[.?!]+$/,"").replace(/\s+/g," ").trim();
  if (asksForNews(input)) return {query, size};
  if (!previous) return;
  if (!query) return {query:previous,size};
  const month = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;
  const other = query.replace(month,"").replace(/\b(?:20\d\d|and|to|through|between|till)\b|[ ,&–—-]/gi,"");
  if (other || !month.test(query)) return;
  const year = previous.match(/\b20\d\d\b/)?.[0];
  const topic = previous.replace(month," ").replace(/\b(?:20\d\d|and|to|from|through|between|till)\b|[,–—-]/gi," ");
  return {query:[topic,query,/\b20\d\d\b/.test(query)?"":year].join(" ").replace(/\s+/g," ").trim(),size};
}

export function looksLikeLookup(input: string) {
  if (asksForNews(input)) return true;
  if (/^(?:who (?:are|am) (?:you|i)|what (?:is|are|was|were) (?:the next|my|your|this|that|it|the answer)|which (?:one|step))\b/i.test(input)) return false;
  if (/^(?:what is|what's|find)\s+.*\d\s*(?:[+*/×÷−%-]|\bpercent\b)/i.test(input)) return false;
  return /^(?:(?:please |can you )?(?:find|search|look up|show me|define|meaning of)|who|where|when|which|what (?:is|are|was|were))\b|\b(?:formulas?|formulae|kisne likh[ia]|ke lekhak)\b|किसने|के लेखक|सूत्र/i.test(input);
}

export function editsQuiz(input: string) {
  return /^(?:(?:now|and|instead|also) )?(?:make (?:it|that) \d|change to |set count to |(?:skip|exclude|include|remove) (?:my |the |already )?(?:attempted|answered|solved)|(?:only|sirf|just|for) (?:ssc|rrb|20\d\d|cgl|ntpc|chsl|mts|cpo|gd|unattempted)\b|all (?:years|exams)|any (?:year|exam)|untimed|no timer|timed|cbt|\d+\s*(?:min|questions?$)|\d+$|(?:ssc |rrb )?(?:cgl|chsl|ntpc|mts|cpo|gd)$)|(?:attempt|solve|हल).*?(?:hatao|hata do|हटा|छोड़)/i.test(input);
}

// If a student says “quiz me” without a topic, ask for it in the thread.
export function quizWithoutTopic(input: string) {
  return /^(?:(?:please|can you|could you) )?(?:(?:make|build|give|create|start|prepare|show|generate)(?: me)? (?:a )?)?(?:(\d{1,3})[ -]?)?(?:quiz(?: me)?|test(?: me)?|practice|questions?(?: quiz| test)?|pyqs|mcqs|sawaal|sawal)(?: (?:on )?(?:this|it|this topic))?(?: please)?[.?!]*$/i.exec(input);
}
