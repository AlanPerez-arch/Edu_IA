import { Link } from 'react-router-dom';
import { Icon } from '../icons';
import { useAuth } from '../auth';
import { Async, Badge, BarChart, Card, Empty, LineChart, Progress, Ring, Stat } from '../ui';
import { firstName, fmtDate, fmtDateTime, useFetch } from '../hooks';

export default function Dashboard() {
  const { user } = useAuth();
  if (user!.role === 'admin') return <AdminDash />;
  if (user!.role === 'teacher') return <TeacherDash />;
  return <StudentDash />;
}

const ACTION_LABEL: Record<string, string> = { 'auth.login': 'Inicio de sesión', 'auth.login_failed': 'Intento de acceso fallido', 'user.register': 'Nuevo registro', 'admin.user_create': 'Usuario creado', 'admin.user_suspend': 'Usuario suspendido', 'admin.user_reactivate': 'Usuario reactivado', 'syllabus.create': 'Temario creado', 'syllabus.upload': 'Temario subido', 'course.create': 'Curso creado', 'course.status': 'Estado de curso cambiado', 'assessment.submit': 'Evaluación entregada' };
const label = (a: string) => ACTION_LABEL[a] ?? a;

// ===================== ADMINISTRADOR =====================
function AdminDash() {
  const s = useFetch('/admin/dashboard');
  return (
    <Async state={s}>{(d) => (
      <div className="stack">
        <h1>Panel global</h1>
        {d.alerts.length > 0 && <div className="stack-s">{d.alerts.map((a: any, i: number) => <div key={i} className={`banner ${a.level}`} role="alert">{a.text} {a.link && <Link to={a.link}>Ver</Link>}</div>)}</div>}
        <div className="grid cols-4">
          <Stat icon="users" label="Usuarios registrados" value={d.users.total} sub={`${d.users.active} activos · ${d.users.inactive} inactivos/pendientes`} />
          <Stat icon="user" label="Estudiantes" value={d.users.students} />
          <Stat icon="user" label="Docentes" value={d.users.teachers} />
          <Stat icon="grad" label="Cursos publicados" value={d.content.publishedCourses} sub={`${d.content.syllabi} temarios personales`} />
        </div>
        <div className="grid cols-3">
          <Stat icon="bot" label="Preguntas al tutor (30 días)" value={d.ai.questions30d} sub={d.aiStatus.available ? `${d.aiStatus.provider} · ${d.aiStatus.model}` : 'IA no disponible'} />
          <Stat icon="check" label="Elementos completados" value={d.academic.completedItems} sub="lecciones y temas" />
          <Stat icon="clipboard" label="Evaluaciones calificadas" value={d.academic.attempts} sub={d.academic.avgScore != null ? `Promedio general ${d.academic.avgScore}` : 'Sin calificaciones aún'} />
        </div>
        <div className="grid cols-2">
          <Card title="Actividad de aprendizaje (14 días)"><BarChart data={d.activity.map((a: any) => ({ label: a.day.slice(8), value: a.activity }))} /></Card>
          <Card title="Nuevos registros (14 días)"><BarChart data={d.activity.map((a: any) => ({ label: a.day.slice(8), value: a.signups }))} /></Card>
        </div>
        <div className="grid cols-2">
          <Card title="Actividad reciente del sistema" action={<Link to="/admin/audit">Ver auditoría</Link>}>
            {d.recent.length ? d.recent.map((r: any, i: number) => <div className="list-item" key={i}><span className="grow">{label(r.action)}{r.actor && <span className="muted"> · {r.actor}</span>}</span><span className="muted small-t">{fmtDateTime(r.created_at)}</span></div>) : <Empty title="Sin actividad todavía" />}
          </Card>
          <Card title="Accesos rápidos"><div className="grid cols-2">
            <Link className="btn soft" to="/admin/users">Usuarios</Link><Link className="btn soft" to="/courses">Cursos y contenidos</Link>
            <Link className="btn soft" to="/admin/reports">Reportes</Link><Link className="btn soft" to="/admin/settings">Configuración</Link>
          </div></Card>
        </div>
      </div>
    )}</Async>
  );
}

// ===================== DOCENTE =====================
function TeacherDash() {
  const s = useFetch('/dashboard');
  return (
    <Async state={s}>{(d) => (
      <div className="stack">
        <div className="row between wrap gap"><h1>Mi espacio docente</h1><div className="row gap wrap"><Link className="btn" to="/courses?new=1">+ Nuevo curso</Link></div></div>
        <div className="grid cols-4">
          <Stat icon="grad" label="Cursos activos" value={d.courses.length} /><Stat icon="user" label="Estudiantes" value={d.totalStudents} />
          <Stat icon="clock" label="Por revisar" value={d.pendingReviews.length} sub="respuestas abiertas pendientes" />
          <Stat icon="calendar" label="Próximas evaluaciones" value={d.upcoming.length} />
        </div>
        <div className="grid cols-21">
          <Card title="Mis cursos">
            {d.courses.length ? d.courses.map((c: any) => (
              <Link key={c.id} to={`/courses/${c.id}`} className="list-item" style={{ textDecoration: 'none', color: 'inherit' }}>
                <div className="grow"><strong>{c.title}</strong> <Badge tone={c.status === 'published' ? 'ok' : 'neutral'}>{{ published: 'Publicado', draft: 'Borrador' }[c.status as 'draft'] ?? c.status}</Badge>
                  <div className="row gap small-t muted"><span>{c.students} estudiantes</span><span>· progreso promedio {c.avgProgress}%</span></div><Progress value={c.avgProgress} /></div>
              </Link>
            )) : <Empty icon="grad" title="Aún no tienes cursos" text="Crea tu primer curso para organizar unidades, lecciones y evaluaciones."><Link className="btn" to="/courses?new=1">Crear curso</Link></Empty>}
          </Card>
          <Card title="Distribución de calificaciones">{d.distribution.some((x: any) => x.n) ? <BarChart data={d.distribution.map((x: any) => ({ label: x.bucket, value: x.n }))} /> : <Empty icon="chart" title="Sin calificaciones" text="Aparecerán cuando tus estudiantes entreguen evaluaciones." />}</Card>
        </div>
        <div className="grid cols-2">
          <Card title="Preguntas con menor acierto">{d.hardest.length ? d.hardest.map((h: any, i: number) => <div className="list-item" key={i}><div className="grow"><div>{h.question}</div><div className="muted small-t">{h.course} · {h.assessment} · {h.answers} respuestas</div></div><Badge tone={h.accuracy < 50 ? 'bad' : 'warn'}>{h.accuracy}% acierto</Badge></div>) : <Empty icon="search" title="Aún no hay datos suficientes" text="Se necesitan al menos 3 respuestas por pregunta." />}</Card>
          <Card title="Actividad reciente de estudiantes">{d.recent.length ? d.recent.map((r: any, i: number) => <div className="list-item" key={i}><div className="grow"><strong>{r.student}</strong> · {r.what}<div className="muted small-t">{r.course}</div></div><span className="muted small-t">{fmtDateTime(r.at)}</span></div>) : <Empty icon="clock" title="Sin actividad" />}</Card>
        </div>
        <div className="grid cols-2">
          <Card title="Próximas evaluaciones">{d.upcoming.length ? d.upcoming.map((u: any) => <div className="list-item" key={u.id}><div className="grow"><strong>{u.title}</strong><div className="muted small-t">{u.course}</div></div><span>{fmtDate(u.dueAt)}</span></div>) : <Empty icon="calendar" title="Nada programado" />}</Card>
          <Card title="Pendiente de calificar">{d.pendingReviews.length ? d.pendingReviews.map((p: any) => <div className="list-item" key={p.attemptId}><div className="grow">{p.student} · {p.assessment}</div></div>) : <Empty icon="check" title="Todo al día" />}</Card>
        </div>
      </div>
    )}</Async>
  );
}

// ===================== ESTUDIANTES (cuatro experiencias) =====================
function StudentDash() {
  const { user } = useAuth();
  const s = useFetch('/dashboard');
  return <Async state={s}>{(d) => {
    const C = { primaria: Primaria, secundaria: Secundaria, preparatoria: Preparatoria, universidad: Universidad }[user!.level?.code as 'primaria'] ?? Preparatoria;
    return <C d={d} name={firstName(user!.fullName)} />;
  }}</Async>;
}
const noSyllabi = <Empty icon="book" title="Aún no tienes temarios" text="Sube un archivo o escribe tu temario y tu tutor lo convertirá en una ruta de estudio."><Link className="btn" to="/syllabi/new">Crear mi primer temario</Link></Empty>;
const activeSyllabus = (d: any) => d.syllabi.find((s: any) => s.status === 'active');

// ---- PRIMARIA: grande, sencillo, motivador ----
function Primaria({ d, name }: { d: any; name: string }) {
  const cur = activeSyllabus(d);
  const missions = [
    { t: 'Estudia un tema', done: d.today.topics > 0 }, { t: 'Pregúntale algo a tu tutor', done: d.today.messages > 0 }, { t: 'Resuelve un mini-reto', done: d.today.quizzes > 0 },
  ];
  return (
    <div className="stack kid">
      <div className="hero"><h1>¡Hola, {name}! </h1><p style={{ fontSize: '1.15rem' }}>{d.streak > 0 ? `¡Llevas ${d.streak} día${d.streak > 1 ? 's' : ''} seguidos aprendiendo! ` : 'Hoy es un buen día para aprender algo nuevo.'}</p>
        {cur && <Link to={`/tutor/${cur.id}`} className="btn lg">Seguir con “{cur.title}”</Link>}</div>
      <div className="grid cols-3">
        <Link to="/tutor" className="card big-card"><span className="ico"><Icon name="bot" size={46} /></span><strong>Mi tutor</strong></Link>
        <Link to="/syllabi" className="card big-card"><span className="ico"><Icon name="book" size={46} /></span><strong>Mis temas</strong></Link>
        <Link to="/assessments" className="card big-card"><span className="ico"><Icon name="clipboard" size={46} /></span><strong>Mis retos</strong>{d.pending.length > 0 && <Badge tone="warn">{d.pending.length} nuevo{d.pending.length > 1 ? 's' : ''}</Badge>}</Link>
      </div>
      <Card title="Misiones de hoy"><div className="stack-s">{missions.map((m) => <div key={m.t} className={`mission ${m.done ? 'done' : ''}`}><span aria-hidden><Icon name={m.done ? 'check' : 'circle'} size={22} /></span>{m.t}</div>)}</div></Card>
      <Card title="Mi avance">{d.syllabi.length ? <div className="grid cols-2">{d.syllabi.slice(0, 4).map((s: any) => <div key={s.id} className="row gap"><Ring value={s.percentage} size={84} label={s.title} /><div><strong>{s.title}</strong><div className="muted">{s.completed} de {s.total} temas</div></div></div>)}</div> : noSyllabi}</Card>
      <Card title="Mis estrellas"><div className="stars">{d.achievements.map((a: any) => <div key={a.key} className={`star ${a.earned ? '' : 'off'}`}><span className="i" aria-hidden><Icon name={a.icon} size={38} /></span>{a.label}{!a.earned && <span className="sr-only"> (aún no)</span>}</div>)}</div></Card>
    </div>
  );
}

// ---- SECUNDARIA: materias, tareas, calendario, metas semanales ----
function MiniCalendar({ dates }: { dates: any[] }) {
  const now = new Date(); const y = now.getFullYear(), m = now.getMonth();
  const first = new Date(y, m, 1); const offset = (first.getDay() + 6) % 7; const days = new Date(y, m + 1, 0).getDate();
  const has = new Set(dates.filter((x) => x.date?.startsWith(`${y}-${String(m + 1).padStart(2, '0')}`)).map((x) => Number(x.date.slice(8, 10))));
  return (
    <div>
      <strong style={{ textTransform: 'capitalize' }}>{now.toLocaleDateString('es', { month: 'long', year: 'numeric' })}</strong>
      <div className="cal" style={{ marginTop: 8 }} role="grid" aria-label="Calendario del mes">
        {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((x) => <b key={x}>{x}</b>)}
        {Array.from({ length: offset }).map((_, i) => <span key={'o' + i} />)}
        {Array.from({ length: days }).map((_, i) => <span key={i} className={`d ${has.has(i + 1) ? 'has' : ''} ${i + 1 === now.getDate() ? 'today' : ''}`} aria-label={has.has(i + 1) ? `Día ${i + 1}, con actividades` : undefined}>{i + 1}</span>)}
      </div>
    </div>
  );
}
const UpcomingList = ({ dates }: { dates: any[] }) => dates.length ? <>{dates.slice(0, 6).map((x, i) => <div className="list-item" key={i}><span className="grow">{x.title}</span><span className="muted">{fmtDate(x.date, { day: 'numeric', month: 'short' })}</span></div>)}</> : <Empty icon="calendar" title="Sin fechas próximas" text="Agrega una fecha objetivo a tus temarios o metas." />;

function Secundaria({ d, name }: { d: any; name: string }) {
  const weekly = d.goals.find((g: any) => g.kind === 'weekly_topics');
  const target = weekly?.targetValue ?? 3;
  const done = Math.min(target, d.week.topicsCompleted);
  return (
    <div className="stack">
      <div className="row between wrap gap"><div><h1>Hola, {name}</h1><p className="muted">{d.streak > 0 ? `Racha de ${d.streak} días` : 'Empieza hoy tu racha de estudio'}</p></div><Link className="btn" to="/tutor">Ir al tutor</Link></div>
      <div className="grid cols-3">
        <Card title="Meta semanal"><div className="row gap"><Ring value={Math.round((done / target) * 100)} label="Meta semanal" /><div><strong>{done} / {target} temas</strong><div className="muted small-t">completados esta semana</div>{!weekly && <Link to="/goals" className="small-t">Personalizar meta</Link>}</div></div></Card>
        <Card title="Calendario"><MiniCalendar dates={d.dates} /></Card>
        <Card title="Próximas fechas"><UpcomingList dates={d.dates} /></Card>
      </div>
      <div className="grid cols-2">
        <Card title="Materias activas" action={<Link to="/syllabi/new">+ Nueva</Link>}>{d.syllabi.length || d.courses.length ? <>
          {d.syllabi.map((s: any) => <Link key={s.id} to={`/tutor/${s.id}`} className="list-item" style={{ textDecoration: 'none', color: 'inherit' }}><div className="grow"><strong>{s.title}</strong><Progress value={s.percentage} /></div><span>{s.percentage}%</span></Link>)}
          {d.courses.map((c: any) => <Link key={c.id} to={`/courses/${c.id}`} className="list-item" style={{ textDecoration: 'none', color: 'inherit' }}><div className="grow"><strong>{c.title}</strong> <Badge tone="info">Curso</Badge><Progress value={c.percentage} /></div><span>{c.percentage}%</span></Link>)}</> : noSyllabi}</Card>
        <Card title="Tareas pendientes">{d.pending.length ? d.pending.map((p: any) => <Link key={p.id} to={`/assessments/${p.id}`} className="list-item" style={{ textDecoration: 'none', color: 'inherit' }}><div className="grow"><strong>{p.title}</strong><div className="muted small-t">{p.course}</div></div>{p.dueAt && <Badge tone="warn">{fmtDate(p.dueAt, { day: 'numeric', month: 'short' })}</Badge>}</Link>) : <Empty icon="check" title="No tienes tareas pendientes" />}</Card>
      </div>
      <Card title="Recomendaciones de repaso">{d.needsReview.length || d.recommendations.length ? <>{d.recommendations.map((r: any, i: number) => <Link key={i} to={r.link} className="list-item" style={{ textDecoration: 'none', color: 'inherit' }}>{r.text}</Link>)}</> : <Empty icon="leaf" title="Sin recomendaciones por ahora" text="Estudia un tema y haz su cuestionario para recibir sugerencias." />}</Card>
    </div>
  );
}

// ---- PREPARATORIA: autonomía, estadísticas, planificador ----
function Preparatoria({ d }: { d: any; name: string }) {
  const scores = [...d.attempts].reverse().filter((a: any) => a.score != null).map((a: any) => ({ label: fmtDate(a.submittedAt, { day: 'numeric', month: 'short' }), value: Math.round(a.score) }));
  return (
    <div className="stack">
      <div className="row between wrap gap"><h1>Resumen académico</h1><div className="row gap"><Link className="btn soft" to="/goals">Planificador</Link><Link className="btn" to="/tutor">Estudiar con el tutor</Link></div></div>
      <div className="grid cols-4">
        <Stat label="Promedio en evaluaciones" value={d.totals.avgScore ?? '—'} sub={`${d.totals.attempts} calificadas`} /><Stat label="Temas / lecciones completados" value={d.totals.itemsCompleted} />
        <Stat label="Dominio demostrado" value={d.totals.mastered} sub="temas aprobados con evaluación" /><Stat label="Racha de estudio" value={`${d.streak} d`} />
      </div>
      <div className="grid cols-2">
        <Card title="Evolución de calificaciones"><LineChart points={scores} /></Card>
        <Card title="Seguimiento semanal (actividad)"><BarChart data={d.daily.map((x: any) => ({ label: fmtDate(x.day, { weekday: 'short' }), value: x.n }))} /></Card>
      </div>
      <div className="grid cols-21">
        <Card title="Materias y cursos">{d.syllabi.length || d.courses.length ? <div className="tbl-wrap"><table><thead><tr><th>Materia</th><th>Tipo</th><th>Avance</th></tr></thead><tbody>
          {d.syllabi.map((s: any) => <tr key={s.id}><td><Link to={`/tutor/${s.id}`}>{s.title}</Link></td><td>Temario</td><td style={{ minWidth: 120 }}><Progress value={s.percentage} /></td></tr>)}
          {d.courses.map((c: any) => <tr key={c.id}><td><Link to={`/courses/${c.id}`}>{c.title}</Link></td><td>Curso</td><td><Progress value={c.percentage} /></td></tr>)}</tbody></table></div> : noSyllabi}</Card>
        <Card title="Planificador de estudio"><UpcomingList dates={d.dates} /><Link to="/goals" className="btn soft sm" style={{ marginTop: 10 }}>+ Agregar meta</Link></Card>
      </div>
      <div className="grid cols-2">
        <Card title="Historial de evaluaciones" action={<Link to="/assessments">Ver todo</Link>}>{d.attempts.length ? d.attempts.slice(0, 6).map((a: any) => <Link key={a.id} to={`/attempts/${a.id}`} className="list-item" style={{ textDecoration: 'none', color: 'inherit' }}><span className="grow">{a.title}</span>{a.score != null ? <Badge tone={a.score >= a.passingScore ? 'ok' : 'warn'}>{Math.round(a.score)}</Badge> : <Badge>Pendiente</Badge>}</Link>) : <Empty icon="clipboard" title="Aún no has hecho evaluaciones" />}</Card>
        <Card title="Recomendaciones según tus resultados">{d.recommendations.length ? d.recommendations.map((r: any, i: number) => <Link key={i} to={r.link} className="list-item" style={{ textDecoration: 'none', color: 'inherit' }}>{r.text}</Link>) : <Empty icon="leaf" title="Aún no hay recomendaciones" text="Se generan a partir de tu avance y evaluaciones." />}<div className="banner info small-t" style={{ marginTop: 10 }}>Pide al tutor “resumen” o “ejercicio” en cualquier tema para crear guías y practicar.</div></Card>
      </div>
    </div>
  );
}

// ---- UNIVERSIDAD: asignaturas, unidades, biblioteca, sesiones ----
function Universidad({ d }: { d: any; name: string }) {
  const scores = [...d.attempts].reverse().filter((a: any) => a.score != null).map((a: any) => ({ label: fmtDate(a.submittedAt, { day: 'numeric', month: 'short' }), value: Math.round(a.score) }));
  const KIND: Record<string, string> = { session_start: 'Inició el temario', session_resume: 'Retomó la sesión', session_pause: 'Pausó la sesión', topic_started: 'Comenzó el tema', topic_completed: 'Marcó como estudiado', assessment_submitted: 'Entregó evaluación', syllabus_completed: 'Completó el temario', lesson_completed: 'Completó una lección', assessment_generated: 'Generó una evaluación' };
  return (
    <div className="stack">
      <div className="row between wrap gap"><h1>Panel académico</h1><div className="row gap"><Link className="btn soft" to="/syllabi/new">+ Asignatura</Link><Link className="btn" to="/tutor">Sesión de estudio</Link></div></div>
      <div className="grid cols-4">
        <Stat label="Asignaturas activas" value={d.syllabi.filter((s: any) => s.status === 'active').length + d.courses.length} /><Stat label="Promedio de práctica" value={d.totals.avgScore ?? '—'} sub={`${d.totals.attempts} evaluaciones`} />
        <Stat label="Temas con dominio demostrado" value={d.totals.mastered} /><Stat label="Sesiones esta semana" value={d.week.activeDays} sub="días con actividad" />
      </div>
      <div className="grid cols-21">
        <Card title="Asignaturas y proyectos">{d.syllabi.length || d.courses.length ? <div className="tbl-wrap"><table><thead><tr><th>Asignatura</th><th>Tema actual</th><th>Avance</th><th>Fecha objetivo</th></tr></thead><tbody>
          {d.syllabi.map((s: any) => <tr key={s.id}><td><Link to={`/tutor/${s.id}`}>{s.title}</Link></td><td>{s.currentTopic ?? '—'}</td><td style={{ minWidth: 110 }}><Progress value={s.percentage} /></td><td>{fmtDate(s.targetDate)}</td></tr>)}
          {d.courses.map((c: any) => <tr key={c.id}><td><Link to={`/courses/${c.id}`}>{c.title}</Link> <Badge tone="info">Curso</Badge></td><td>—</td><td><Progress value={c.percentage} /></td><td>—</td></tr>)}</tbody></table></div> : noSyllabi}</Card>
        <Card title="Rendimiento"><LineChart points={scores} /></Card>
      </div>
      <Card title="Seguimiento de unidades y competencias">{d.units.length ? <div className="grid cols-3">{d.units.map((u: any) => <div key={u.id}><div className="muted small-t">{u.syllabus}</div><strong>{u.title}</strong><Progress value={u.total ? Math.round((u.done / u.total) * 100) : 0} /><span className="small-t muted">{u.done}/{u.total} temas</span></div>)}</div> : <Empty icon="compass" title="Sin unidades" text="Organiza tus temarios en unidades y subtemas para seguir tu avance por unidad." />}</Card>
      <div className="grid cols-3">
        <Card title="Biblioteca de recursos">{d.library.length ? d.library.map((r: any) => <div className="list-item" key={r.id}><div className="grow"><a href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a><div className="muted small-t">{r.course}</div></div></div>) : <Empty icon="book" title="Sin recursos" text="Aparecerán los materiales de tus cursos." />}</Card>
        <Card title="Historial de sesiones">{d.history.length ? d.history.slice(0, 7).map((h: any, i: number) => <div className="list-item" key={i}><div className="grow">{KIND[h.kind] ?? h.kind}{h.topic && <span className="muted"> · {h.topic}</span>}</div><span className="muted small-t">{fmtDateTime(h.createdAt)}</span></div>) : <Empty icon="clock" title="Sin sesiones" />}</Card>
        <Card title="Planificador y objetivos"><UpcomingList dates={d.dates} />{d.goals.slice(0, 3).map((g: any) => <div key={g.id} className="list-item"><span className="grow">{g.title}</span></div>)}<Link to="/goals" className="btn soft sm" style={{ marginTop: 10 }}>Gestionar</Link></Card>
      </div>
    </div>
  );
}
