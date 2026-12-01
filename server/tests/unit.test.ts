import { describe, it, expect } from 'vitest';
import { parseSyllabusText } from '../src/lib/parseSyllabus';
import { orderTopics, studyable, buildTree, countTopics, clampDepth } from '../src/lib/syllabus';
import { canManageCourse, canSeeCourseOutline, validPassword } from '../src/lib/policy';
import { csvCell, toCsv } from '../src/lib/security';
import { gradeObjective } from '../src/lib/learning';
import { normalizeHistory, extractJson } from '../src/ai/provider';
import { tutorSystemPrompt, levelRules } from '../src/ai/prompts';
import { sniffKind } from '../src/lib/extract';
import { chunkText } from '../src/lib/chunk';
import { isMinorByDate } from '../src/lib/users';

describe('parser de temarios', () => {
  it('detecta unidades, temas numerados y viñetas en orden', () => {
    const r = parseSyllabusText('Cálculo\nUnidad 1: Límites\n1.1 Concepto\n1.2 Laterales\n- Propiedades\nUnidad 2: Derivadas\n2.1 Definición');
    expect(r.title).toBe('Cálculo');
    expect(r.topics.map((t) => t.title)).toEqual(['Unidad 1: Límites', 'Unidad 2: Derivadas']);
    expect(r.topics[0].children!.map((t) => t.title)).toEqual(['Concepto', 'Laterales']);
    expect(r.topics[0].children![1].children![0].title).toBe('Propiedades');
  });
  it('captura objetivos de aprendizaje', () => {
    const r = parseSyllabusText('1. Fracciones\nObjetivos:\n- Sumar fracciones\n- Simplificar');
    expect(r.topics[0].objectives).toEqual(['Sumar fracciones', 'Simplificar']);
  });
  it('devuelve lista vacía con texto sin estructura útil', () => {
    expect(parseSyllabusText('   \n\n').topics).toEqual([]);
  });
});

describe('árbol del temario', () => {
  const rows = [
    { id: 'a', parent_topic_id: null, title: 'U1', description: '', position: 0, learning_objectives: [] },
    { id: 'b', parent_topic_id: 'a', title: 'T2', description: '', position: 1, learning_objectives: [] },
    { id: 'c', parent_topic_id: 'a', title: 'T1', description: '', position: 0, learning_objectives: [] },
    { id: 'd', parent_topic_id: null, title: 'U2', description: '', position: 1, learning_objectives: [] },
  ];
  it('ordena en profundidad y respeta posiciones', () => {
    expect(orderTopics(rows).map((t) => t.id)).toEqual(['a', 'c', 'b', 'd']);
  });
  it('solo las hojas son estudiables', () => {
    expect(studyable(orderTopics(rows)).map((t) => t.id)).toEqual(['c', 'b', 'd']);
  });
  it('construye el árbol anidado', () => {
    expect(buildTree(rows)[0].children).toHaveLength(2);
  });
  it('acepta exactamente 3 niveles y cuenta bien', () => {
    const three = [{ title: 'a', children: [{ title: 'b', children: [{ title: 'c' }] }] }];
    expect(countTopics(three)).toBe(3);
  });
  it('reduce estructuras más profundas a 3 niveles sin perder temas', () => {
    const deep = [{ title: 'a', children: [{ title: 'b', children: [{ title: 'c', children: [{ title: 'd' }] }] }] }];
    const c = clampDepth(deep);
    expect(countTopics(c)).toBe(4);
  });
  it('rechaza más de 3 niveles', () => {
    const deep = [{ title: 'a', children: [{ title: 'b', children: [{ title: 'c', children: [{ title: 'd' }] }] }] }];
    expect(() => countTopics(deep)).toThrow();
  });
});

describe('autorización (reglas puras)', () => {
  const course = { teacher_id: 't1', status: 'published', educational_level_id: 'L1' };
  it('docente solo gestiona sus cursos; admin todos', () => {
    expect(canManageCourse({ id: 't1', role: 'teacher' }, course)).toBe(true);
    expect(canManageCourse({ id: 't2', role: 'teacher' }, course)).toBe(false);
    expect(canManageCourse({ id: 'x', role: 'admin' }, course)).toBe(true);
    expect(canManageCourse({ id: 't1', role: 'student' }, course)).toBe(false);
  });
  it('estudiante solo ve cursos publicados de su nivel', () => {
    expect(canSeeCourseOutline({ id: 's', role: 'student', levelId: 'L1' }, course)).toBe(true);
    expect(canSeeCourseOutline({ id: 's', role: 'student', levelId: 'L2' }, course)).toBe(false);
    expect(canSeeCourseOutline({ id: 's', role: 'student', levelId: 'L1' }, { ...course, status: 'draft' })).toBe(false);
  });
  it('política de contraseñas', () => {
    expect(validPassword('abc12345')).toBe(true);
    expect(validPassword('abcdefgh')).toBe(false);
    expect(validPassword('1234567')).toBe(false);
  });
});

describe('seguridad y utilidades', () => {
  it('neutraliza inyección de fórmulas en CSV', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(toCsv([{ a: 'x,y' }], ['a'])).toContain('"x,y"');
  });
  it('valida el tipo real de archivo (magic bytes)', () => {
    expect(() => sniffKind(Buffer.from('hola'), '.pdf')).toThrow();
    expect(sniffKind(Buffer.from('%PDF-1.7 ...'), '.pdf')).toBe('pdf');
    expect(() => sniffKind(Buffer.from('x'), '.exe')).toThrow();
    expect(() => sniffKind(Buffer.from([65, 0, 66]), '.txt')).toThrow();
  });
  it('fragmenta texto', () => {
    expect(chunkText('a'.repeat(3000) + '\n\nfin').length).toBeGreaterThan(1);
  });
  it('detecta menores por fecha', () => {
    expect(isMinorByDate('2015-01-01', new Date('2026-10-23'))).toBe(true);
    expect(isMinorByDate('2000-01-01', new Date('2026-10-23'))).toBe(false);
  });
});

describe('calificación y progreso', () => {
  it('califica objetivas sin ambigüedad', () => {
    expect(gradeObjective({ question_type: 'multiple_choice', correct_answer: '2', points: 2 }, 2)).toEqual({ correct: true, points: 2 });
    expect(gradeObjective({ question_type: 'multiple_choice', correct_answer: '2', points: 2 }, 1).points).toBe(0);
    expect(gradeObjective({ question_type: 'true_false', correct_answer: 'true', points: 1 }, true).correct).toBe(true);
    expect(gradeObjective({ question_type: 'true_false', correct_answer: 'true', points: 1 }, undefined).correct).toBe(false);
  });
});

describe('capa de IA', () => {
  it('normaliza el historial (roles alternados, empieza por usuario)', () => {
    const h = normalizeHistory([{ role: 'assistant', content: 'a' }, { role: 'user', content: 'u1' }, { role: 'user', content: 'u2' }, { role: 'assistant', content: 'b' }]);
    expect(h.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(h[0].content).toContain('u2');
  });
  it('extrae JSON aunque venga en bloque de código', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => extractJson('sin json')).toThrow();
  });
  it('adapta las instrucciones al nivel educativo', () => {
    expect(levelRules('primaria')).toMatch(/sencillo/i);
    expect(levelRules('universidad')).toMatch(/técnica/i);
    const p = tutorSystemPrompt({ levelCode: 'secundaria', syllabusTitle: 'Álgebra', topic: { title: 'Ecuaciones' }, previous: [], upcoming: [], chunks: ['texto'] });
    expect(p).toContain('Secundaria');
    expect(p).toContain('Ecuaciones');
    expect(p).toContain('<material>');
    expect(p).toMatch(/Nunca inventes/);
  });
});
