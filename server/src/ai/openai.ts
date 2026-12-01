import { config } from '../config';
import { AiError, fetchWithRetry, type AiProvider } from './provider';

export interface ProviderCredentials {
  name: string;
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** Compatible con OpenAI y Google Gemini (/v1beta/openai/chat/completions). */
export function openaiProvider(creds?: ProviderCredentials): AiProvider {
  const { timeoutMs, maxOutputTokens, temperature } = config.ai;
  const key = creds?.apiKey ?? config.ai.openaiKey;
  const base = (creds?.baseUrl ?? config.ai.openaiBaseUrl).replace(/\/+$/, '');
  const model = creds?.model ?? config.ai.openaiModel;
  const name = creds?.name ?? (base.includes('generativelanguage.googleapis.com') ? 'gemini' : 'openai');

  return {
    name,
    model,
    async complete(req) {
      const body: Record<string, unknown> = {
        model,
        messages: [
          { role: 'system', content: req.system },
          ...req.messages,
        ],
        max_tokens: req.maxTokens ?? maxOutputTokens,
      };

      if (temperature !== undefined) {
        body.temperature = temperature;
      }

      const headers: Record<string, string> = {
        'content-type': 'application/json',
      };
      if (key) {
        headers.authorization = `Bearer ${key}`;
      }

      const res = await fetchWithRetry(
        `${base}/chat/completions`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        },
        timeoutMs
      );

      const data: any = await res.json();
      const text = data.choices?.[0]?.message?.content;

      if (!text) {
        throw new AiError('El proveedor devolvió una respuesta vacía', 'invalid');
      }

      return {
        text,
        model: data.model ?? model,
        provider: name,
        usage: {
          inputTokens: data.usage?.prompt_tokens,
          outputTokens: data.usage?.completion_tokens,
        },
      };
    },
  };
}