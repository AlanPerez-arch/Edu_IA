import { config } from '../config';
import { AiError, fetchWithRetry, type AiProvider } from './provider';

export function anthropicProvider(): AiProvider {
  const { anthropicKey: key, anthropicModel: model, timeoutMs, maxOutputTokens, temperature } = config.ai;
  return {
    name: 'anthropic',
    model,
    async complete(req) {
      const body: Record<string, unknown> = {
        model, max_tokens: req.maxTokens ?? maxOutputTokens, system: req.system, messages: req.messages,
      };
      if (temperature !== undefined) body.temperature = temperature;
      const res = await fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify(body),
      }, timeoutMs);
      const data: any = await res.json();
      const text = (data.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      if (!text) throw new AiError('El proveedor devolvió una respuesta vacía', 'invalid');
      return { text, model: data.model ?? model, provider: 'anthropic',
        usage: { inputTokens: data.usage?.input_tokens, outputTokens: data.usage?.output_tokens } };
    },
  };
}
