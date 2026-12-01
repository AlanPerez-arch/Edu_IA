/** Divide texto en fragmentos (~1200 caracteres) respetando párrafos, para recuperación por búsqueda. */
export function chunkText(text: string, target = 1200, max = 400): string[] {
  const paras = text.replace(/\r/g, '').split(/\n{2,}|\n(?=[#\d]+[.)]?\s)/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let cur = '';
  for (const p of paras) {
    if ((cur + '\n\n' + p).length > target && cur) { chunks.push(cur); cur = ''; }
    if (p.length > target * 1.5) {
      for (let i = 0; i < p.length; i += target) chunks.push(p.slice(i, i + target));
    } else cur = cur ? cur + '\n\n' + p : p;
  }
  if (cur) chunks.push(cur);
  return chunks.slice(0, max);
}
