import type { TopicIn } from './syllabus';

interface Node { title: string; description: string[]; objectives: string[]; children: Node[]; level: number }

const UNIT_WORD = /^(unidad|módulo|modulo|bloque|capítulo|capitulo|sección|seccion|parte)\s+([ivxlcdm]+|\d+|[a-z])\b[\s.:)\-–—]*(.*)$/i;
const TOPIC_WORD = /^(tema|subtema|lección|leccion|clase|sesión|sesion)\s+(\d+(?:\.\d+)*|[ivxlcdm]+)\b[\s.:)\-–—]*(.*)$/i;
const NUMBERED = /^(\d+(?:\.\d+){0,3})[.)]?\s+(\S.*)$/;
const ROMAN = /^([IVXLC]+)[.)]\s+(\S.*)$/;
const LETTERED = /^([a-z])[.)]\s+(\S.*)$/;
const MD_HEADING = /^(#{1,4})\s+(.+)$/;
const BULLET = /^[-*•·▪◦–]\s+(.+)$/;
const OBJECTIVE = /^(objetivos?( de aprendizaje)?|propósitos?|competencias?|resultados de aprendizaje)\s*[:\-]?\s*(.*)$/i;

const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/[.:;\s]+$/, '').trim();

/**
 * Detecta estructura de temario a partir de texto plano.
 * Heurística (sin IA): unidades/módulos, numeración 1 / 1.1 / 1.1.1, números romanos, viñetas y encabezados Markdown.
 */
export function parseSyllabusText(text: string): { title: string | null; topics: TopicIn[] } {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.replace(/\t/g, '  ').trimEnd());
  const roots: Node[] = [];
  const stack: Node[] = [];
  let title: string | null = null;
  let inObjectives = false;
  let total = 0;

  const add = (t: string, level: number) => {
    if (total >= 300) return;
    const node: Node = { title: clean(t).slice(0, 200), description: [], objectives: [], children: [], level };
    if (!node.title) return;
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    (stack.length ? stack[stack.length - 1].children : roots).push(node);
    stack.push(node);
    total++;
    inObjectives = false;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    let m: RegExpMatchArray | null;

    if ((m = line.match(OBJECTIVE))) {
      inObjectives = true;
      const rest = clean(m[3] ?? '');
      const cur = stack[stack.length - 1];
      if (rest && cur) cur.objectives.push(rest.slice(0, 300));
      continue;
    }
    if ((m = line.match(MD_HEADING))) {
      const lvl = m[1].length - 1;
      if (lvl === 0 && !title && roots.length === 0) { title = clean(m[2]); continue; }
      add(m[2], Math.min(2, Math.max(0, lvl - (title ? 1 : 0))));
      continue;
    }
    if (line.length > 160 && !NUMBERED.test(line)) {
      stack[stack.length - 1]?.description.push(line);
      continue;
    }
    if ((m = line.match(UNIT_WORD))) { add(m[3] ? `${m[1]} ${m[2]}: ${m[3]}` : `${m[1]} ${m[2]}`, 0); continue; }
    if ((m = line.match(TOPIC_WORD))) {
      const parts = m[2].split('.').length;
      add(m[3] ? `${m[3]}` : `${m[1]} ${m[2]}`, Math.min(2, stack.some((n) => n.level === 0) ? 1 + (parts - 1) : parts - 1));
      continue;
    }
    if ((m = line.match(NUMBERED))) {
      const lvl = Math.min(2, m[1].split('.').length - 1);
      add(m[2], lvl);
      continue;
    }
    if ((m = line.match(ROMAN))) { add(m[2], 0); continue; }
    if ((m = line.match(LETTERED)) && stack.length) { add(m[2], Math.min(2, stack[stack.length - 1].level + 1)); continue; }
    if ((m = line.match(BULLET))) {
      if (inObjectives && stack.length) { stack[stack.length - 1].objectives.push(clean(m[1]).slice(0, 300)); continue; }
      const parentLevel = stack.length ? stack[stack.length - 1].level : -1;
      add(m[1], Math.min(2, parentLevel + 1));
      continue;
    }
    // Línea sin marcador
    if (!title && roots.length === 0 && line.length <= 120 && stack.length === 0) { title = clean(line); continue; }
    if (inObjectives && stack.length) { stack[stack.length - 1].objectives.push(clean(line).slice(0, 300)); continue; }
    if (line.length <= 90 && !/[.!?]$/.test(line)) { add(line, stack.length ? stack[stack.length - 1].level : 0); continue; }
    stack[stack.length - 1]?.description.push(line);
  }

  const conv = (n: Node): TopicIn => ({
    title: n.title,
    description: n.description.join(' ').slice(0, 2000),
    objectives: n.objectives.slice(0, 10),
    children: n.children.map(conv),
  });
  return { title, topics: roots.map(conv) };
}
