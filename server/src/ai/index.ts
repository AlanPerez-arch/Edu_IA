import { config } from '../config';
import { HttpError } from '../lib/http';
import { getSetting } from '../lib/settings';
import { AiError, type AiProvider } from './provider';
import { openaiProvider } from './openai';

function buildConfiguredProviders(): AiProvider[] {
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || config.ai.openaiKey || '').trim();

  const gemini = geminiKey
    ? openaiProvider({
        name: 'gemini',
        apiKey: geminiKey,
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
      })
    : null;

  const openai = openaiKey
    ? openaiProvider({
        name: 'openai',
        apiKey: openaiKey,
        baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim(),
        model: (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
      })
    : null;

  const preferred = (process.env.AI_PROVIDER || config.ai.provider || 'gemini').toLowerCase();
  const ordered = preferred === 'openai' ? [openai, gemini] : [gemini, openai];

  return ordered.filter((p): p is AiProvider => p !== null);
}

/** Devuelve el proveedor principal con respaldo automático hacia el secundario si falla. */
export function getProvider(): AiProvider | null {
  const providers = buildConfiguredProviders();
  if (providers.length === 0) return null;
  if (providers.length === 1) return providers[0];

  const [primary, backup] = providers;

  return {
    name: `${primary.name} (respaldo: ${backup.name})`,
    model: primary.model,
    async complete(req) {
      try {
        return await primary.complete(req);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        console.warn(`[AI Fallback] ${primary.name} (${primary.model}) falló: ${reason}. Cambiando automáticamente a ${backup.name} (${backup.model})...`);
        return await backup.complete(req);
      }
    },
  };
}

export async function aiStatus() {
  const enabled = await getSetting('ai_enabled', true);
  const provider = getProvider();
  if (!provider) {
    return {
      available: false,
      reason: 'not_configured',
      message: 'El tutor de IA no está configurado: falta GEMINI_API_KEY u OPENAI_API_KEY en el servidor.',
    };
  }
  if (!enabled) {
    return { available: false, reason: 'disabled', message: 'El administrador desactivó temporalmente el tutor de IA.' };
  }
  return { available: true, provider: provider.name, model: provider.model };
}

export async function requireAi(): Promise<AiProvider> {
  const s = await aiStatus();
  if (!s.available) throw new HttpError(503, s.message!, 'AI_UNAVAILABLE');
  return getProvider()!;
}

/** Traduce errores del proveedor a errores HTTP claros (sin filtrar detalles internos). */
export function mapAiError(e: unknown): never {
  if (e instanceof AiError) {
    const msg: Record<AiError['kind'], string> = {
      timeout: 'El tutor tardó demasiado en responder. Inténtalo de nuevo.',
      rate_limit: 'El servicio de IA está saturado en este momento. Inténtalo en un minuto.',
      auth: 'El servicio de IA no está disponible por un problema de configuración o API Key inválida.',
      server: 'El servicio de IA no respondió. Inténtalo de nuevo.',
      invalid: 'No se pudo obtener una respuesta válida del tutor. Inténtalo de nuevo.',
    };
    console.error('[AI]', e.kind, e.message);
    throw new HttpError(e.kind === 'auth' ? 503 : 502, msg[e.kind], 'AI_ERROR');
  }
  throw e;
}