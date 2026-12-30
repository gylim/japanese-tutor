// Tolerant extraction of a JSON object from model text. Most providers return clean JSON under a
// schema, but some wrap it in code fences or (reasoning models) prefix a <think> block.
export function parseJsonText(text) {
  let s = String(text ?? "");
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    const a = s.indexOf("{");
    const b = s.lastIndexOf("}");
    if (a !== -1 && b > a) return JSON.parse(s.slice(a, b + 1));
    throw new Error("no JSON object found");
  }
}
