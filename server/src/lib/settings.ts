import { q1 } from '../db';

const cache = new Map<string, { v: any; t: number }>();
export async function getSetting<T = any>(key: string, fallback: T): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 15000) return hit.v;
  const row = await q1<{ value: T }>('select value from platform_settings where key=$1', [key]);
  const v = row ? row.value : fallback;
  cache.set(key, { v, t: Date.now() });
  return v;
}
export const clearSettingsCache = () => cache.clear();

export const DEFAULT_CRITERIA = { minScorePct: 60, allowManualCompletion: true };
export async function getCriteria() {
  return { ...DEFAULT_CRITERIA, ...(await getSetting('completion_criteria', DEFAULT_CRITERIA)) };
}
