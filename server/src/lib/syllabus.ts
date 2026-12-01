// Utilidades puras para el árbol de temas del temario
export interface TopicRow {
  id: string;
  parent_topic_id: string | null;
  title: string;
  description: string;
  position: number;
  learning_objectives: string[];
}
export interface FlatTopic extends TopicRow {
  depth: number;
  isLeaf: boolean;
}

/** Ordena en profundidad (DFS) respetando `position`. Ignora referencias huérfanas. */
export function orderTopics<T extends TopicRow>(rows: T[]): (T & { depth: number; isLeaf: boolean })[] {
  const byParent = new Map<string | null, T[]>();
  const ids = new Set(rows.map((r) => r.id));
  for (const r of rows) {
    const key = r.parent_topic_id && ids.has(r.parent_topic_id) ? r.parent_topic_id : null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(r);
  }
  for (const list of byParent.values()) list.sort((a, b) => a.position - b.position);
  const out: (T & { depth: number; isLeaf: boolean })[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const t of byParent.get(parent) ?? []) {
      out.push({ ...t, depth, isLeaf: !(byParent.get(t.id)?.length) });
      walk(t.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** Los temas "estudiables" son las hojas del árbol; los padres actúan como unidades. */
export const studyable = <T extends { isLeaf: boolean }>(flat: T[]) => flat.filter((t) => t.isLeaf);

export interface TopicIn {
  id?: string;
  title: string;
  description?: string;
  objectives?: string[];
  children?: TopicIn[];
}
export const MAX_TOPICS = 300;
export const MAX_DEPTH = 3;

export function countTopics(tree: TopicIn[], depth = 1): number {
  if (!tree.length) return 0; // un árbol vacío no cuenta como un nivel más
  if (depth > MAX_DEPTH) throw new Error('El temario admite hasta 3 niveles de profundidad');
  return tree.reduce((n, t) => n + 1 + countTopics(t.children ?? [], depth + 1), 0);
}

/** Si una estructura detectada es más profunda que MAX_DEPTH, sube los niveles sobrantes como hermanos del último nivel permitido. */
export function clampDepth(tree: TopicIn[], depth = 1): TopicIn[] {
  const out: TopicIn[] = [];
  for (const t of tree) {
    const kids = t.children ?? [];
    if (depth >= MAX_DEPTH) { out.push({ ...t, children: [] }); out.push(...clampDepth(kids, depth)); }
    else out.push({ ...t, children: clampDepth(kids, depth + 1) });
  }
  return out;
}

/** Construye el árbol anidado a partir de la lista plana. */
export function buildTree<T extends TopicRow>(rows: T[]) {
  type Node = T & { children: Node[] };
  const map = new Map<string, Node>();
  rows.forEach((r) => map.set(r.id, { ...r, children: [] }));
  const roots: Node[] = [];
  for (const n of map.values()) {
    const p = n.parent_topic_id ? map.get(n.parent_topic_id) : null;
    (p ? p.children : roots).push(n);
  }
  return roots;
}
