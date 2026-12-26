export function stripCodeFences(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/^```(?:json|JSON)?\s*\n?/, "")
    .replace(/\n?```\s*$/, "")
    .trim();
}

export function parseJsonObject<T = Record<string, any>>(raw: string): T | null {
  const cleaned = stripCodeFences(raw);
  if (!cleaned) return null;

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // Fallback to outermost {...} extraction
  }

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      const candidate = JSON.parse(cleaned.slice(start, end + 1));
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        return candidate as T;
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function parseJsonArray<T = any>(raw: string): T[] | null {
  const cleaned = stripCodeFences(raw);
  if (!cleaned) return null;

  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) {
      return parsed as T[];
    }
  } catch {
    // Fallback to outermost [...] extraction
  }

  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start !== -1 && end > start) {
    try {
      const candidate = JSON.parse(cleaned.slice(start, end + 1));
      if (Array.isArray(candidate)) {
        return candidate as T[];
      }
    } catch {
      return null;
    }
  }

  return null;
}
