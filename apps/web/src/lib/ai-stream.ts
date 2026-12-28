export type ChatStream = { signal: AbortSignal; onDelta: (text: string) => void };

// StudyPlanner returns {delta, done}; direct OpenAI-compatible providers send
// choices[].delta.content and [DONE]. Network chunks need not align with lines.
export async function readAiStream(response: Response, stream: ChatStream, provider: string, model: string) {
  if (!response.ok) throw Object.assign(new Error("AI request failed"), {status: response.status});
  if (!response.body) throw new Error("Empty AI stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", reply = "", finished = false;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      buffer += decoder.decode(value, {stream: !done});
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        const event = raw === "[DONE]" ? {done:true} : JSON.parse(raw);
        if (event.error) throw new Error("AI stream interrupted");
        const choice = event.choices?.[0];
        const delta = event.delta ?? choice?.delta?.content;
        if (typeof delta === "string" && delta) {
          reply += delta;
          stream.onDelta(delta);
        }
        if (choice?.finish_reason) finished = true;
        if (event.done) {
          if (!reply.trim()) throw new Error("Empty AI response");
          return {reply:reply.trim(), provider:event.provider || provider, model:event.model || model};
        }
      }
      if (done) {
        if (finished && reply.trim()) return {reply:reply.trim(),provider,model};
        throw new Error("Incomplete AI response");
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
