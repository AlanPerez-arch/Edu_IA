export interface ChatMessage { role: 'user' | 'assistant'; content: string }
export interface CompletionRequest { system: string; messages: ChatMessage[]; maxTokens?: number }
export interface CompletionResult {
  text: string; model: string; provider: string;
  usage: { inputTokens?: number; outputTokens?: number };
}
export interface AiProvider { name: string; model: string; complete(req: CompletionRequest): Promise<CompletionResult> }

export class AiError extends Error {
  constructor(message: string, public kind: 'timeout' | 'rate_limit' | 'auth' | 'server' | 'invalid') { super(message); }
}

/** Reintentos seguros (la generación es idempotente: no se guarda nada hasta tener respuesta). */
export async function fetchWithRetry(url: string, init: RequestInit, timeoutMs: number, attempts = 3): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return res;
      if (res.status === 401 || res.status === 403) throw new AiError('Credenciales del proveedor de IA rechazadas', 'auth');
      if (res.status === 400 || res.status === 404) {
        throw new AiError(`El proveedor rechazó la solicitud (${res.status}): ${(await res.text()).slice(0, 200)}`, 'invalid');
      }
      last = new AiError(res.status === 429 ? 'Límite de uso del proveedor alcanzado' : `Error del proveedor (${res.status})`,
        res.status === 429 ? 'rate_limit' : 'server');
    } catch (e: any) {
      if (e instanceof AiError && (e.kind === 'auth' || e.kind === 'invalid')) throw e;
      last = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? new AiError('El proveedor tardó demasiado en responder', 'timeout') : e;
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 600 * 2 ** i));
  }
  throw last instanceof AiError ? last : new AiError('No se pudo contactar al proveedor de IA', 'server');
}

/** Garantiza roles alternados y que el primer mensaje sea del usuario. */
export function normalizeHistory(msgs: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of msgs) {
    if (!m.content.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + m.content;
    else out.push({ ...m });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

/** Extrae el primer objeto JSON de una respuesta (tolera ```json ... ```). */
export function extractJson(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new AiError('La IA no devolvió JSON válido', 'invalid');
  try { return JSON.parse(t.slice(a, b + 1)); } catch { throw new AiError('La IA devolvió JSON mal formado', 'invalid'); }
}
