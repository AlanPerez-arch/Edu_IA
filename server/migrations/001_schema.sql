-- EduIA: esquema relacional unificado (plataforma + módulo Tutor IA)
create extension if not exists pgcrypto;

create type user_role as enum ('admin','teacher','student');
create type account_status as enum ('pending','active','suspended','deactivated');

create or replace function set_updated_at() returns trigger as $$
begin new.updated_at = now(); return new; end; $$ language plpgsql;

-- ===== Catálogos =====
create table educational_levels (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text not null default '',
  sort_order int not null default 0,
  status text not null default 'active' check (status in ('active','inactive'))
);

-- ===== Usuarios y autenticación =====
create table users (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(trim(full_name)) between 2 and 120),
  email text not null,
  password_hash text not null,
  role user_role not null default 'student',
  educational_level_id uuid references educational_levels(id),
  avatar_url text,
  bio text not null default '',
  institution text not null default '',
  birth_date date,
  guardian_email text,
  guardian_consent_at timestamptz,
  account_status account_status not null default 'pending',
  email_verified_at timestamptz,
  terms_accepted_at timestamptz,
  privacy_accepted_at timestamptz,
  failed_login_count int not null default 0,
  locked_until timestamptz,
  deletion_scheduled_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_has_level check (role <> 'student' or educational_level_id is not null)
);
create unique index users_email_uq on users (lower(email));
create index users_role_status_idx on users (role, account_status);
create trigger users_upd before update on users for each row execute function set_updated_at();

create table user_level_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  from_level_id uuid references educational_levels(id),
  to_level_id uuid not null references educational_levels(id),
  changed_at timestamptz not null default now()
);

create table user_settings (
  user_id uuid primary key references users(id) on delete cascade,
  theme text not null default 'system' check (theme in ('light','dark','system')),
  language text not null default 'es',
  timezone text not null default 'America/Mexico_City',
  text_size text not null default 'medium' check (text_size in ('small','medium','large','xlarge')),
  reduce_motion boolean not null default false,
  notification_preferences jsonb not null default '{"progress":true,"reminders":true,"assessments":true,"academic":true,"email":false,"frequency":"daily"}',
  learning_preferences jsonb not null default '{"subjects":[],"goals":"","studyTime":"evening","explanationStyle":"balanced","preferred":["examples"]}',
  privacy_preferences jsonb not null default '{"shareProgressWithTeachers":true,"aiHistoryRetentionDays":365}',
  updated_at timestamptz not null default now()
);
create trigger user_settings_upd before update on user_settings for each row execute function set_updated_at();

create table auth_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  user_agent text,
  ip text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index auth_sessions_user_idx on auth_sessions (user_id) where revoked_at is null;

create table email_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  purpose text not null check (purpose in ('verify_email','reset_password')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- ===== Cursos =====
create table subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  knowledge_area text not null default '',
  educational_level_id uuid not null references educational_levels(id),
  created_by uuid references users(id) on delete set null,
  status text not null default 'active' check (status in ('active','inactive')),
  created_at timestamptz not null default now(),
  unique (name, educational_level_id)
);

create table courses (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 3 and 160),
  description text not null default '',
  subject_id uuid references subjects(id) on delete set null,
  teacher_id uuid not null references users(id),
  educational_level_id uuid not null references educational_levels(id),
  status text not null default 'draft' check (status in ('draft','published','inactive')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index courses_teacher_idx on courses (teacher_id);
create index courses_level_status_idx on courses (educational_level_id, status);
create trigger courses_upd before update on courses for each row execute function set_updated_at();

create table course_enrollments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id) on delete cascade,
  student_id uuid not null references users(id) on delete cascade,
  enrollment_status text not null default 'active' check (enrollment_status in ('active','dropped','completed')),
  enrolled_at timestamptz not null default now(),
  unique (course_id, student_id)
);
create index enrollments_student_idx on course_enrollments (student_id);

create table course_units (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id) on delete cascade,
  title text not null,
  description text not null default '',
  position int not null default 0
);
create index course_units_course_idx on course_units (course_id, position);

create table lessons (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references course_units(id) on delete cascade,
  title text not null,
  content text not null default '',
  content_type text not null default 'text' check (content_type in ('text','video','document','link')),
  position int not null default 0,
  estimated_duration int check (estimated_duration is null or estimated_duration > 0),
  status text not null default 'draft' check (status in ('draft','published'))
);
create index lessons_unit_idx on lessons (unit_id, position);
create index lessons_fts_idx on lessons using gin (to_tsvector('spanish', title || ' ' || content));

create table learning_resources (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references lessons(id) on delete cascade,
  title text not null,
  resource_type text not null default 'link' check (resource_type in ('link','document','video')),
  resource_url text not null check (resource_url ~* '^https?://'),
  uploaded_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table announcements (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id) on delete cascade,
  author_id uuid not null references users(id),
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);

-- ===== Documentos y temarios personales =====
create table uploaded_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  file_name text not null,
  file_type text not null,
  file_size int not null,
  sha256 text not null,
  storage_path text not null,
  processing_status text not null default 'pending' check (processing_status in ('pending','processing','done','failed')),
  extraction_status text not null default 'pending' check (extraction_status in ('pending','ok','empty','failed')),
  error_message text,
  text_length int,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create index uploaded_documents_user_idx on uploaded_documents (user_id, created_at desc);

create table document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references uploaded_documents(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  chunk_index int not null,
  content text not null,
  tsv tsvector generated always as (to_tsvector('spanish', content)) stored,
  unique (document_id, chunk_index)
);
create index document_chunks_tsv_idx on document_chunks using gin (tsv);
create index document_chunks_user_idx on document_chunks (user_id, document_id);

create table personal_syllabi (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null check (length(trim(title)) between 2 and 200),
  description text not null default '',
  study_goal text not null default '',
  target_date date,
  educational_level_id uuid not null references educational_levels(id),
  source_document_id uuid references uploaded_documents(id) on delete set null,
  status text not null default 'draft' check (status in ('draft','active','completed','archived')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index syllabi_user_idx on personal_syllabi (user_id) where deleted_at is null;
create trigger syllabi_upd before update on personal_syllabi for each row execute function set_updated_at();

create table syllabus_topics (
  id uuid primary key default gen_random_uuid(),
  syllabus_id uuid not null references personal_syllabi(id) on delete cascade,
  parent_topic_id uuid references syllabus_topics(id) on delete cascade,
  title text not null,
  description text not null default '',
  position int not null default 0,
  learning_objectives jsonb not null default '[]',
  status text not null default 'active' check (status in ('active','archived'))
);
create index syllabus_topics_syllabus_idx on syllabus_topics (syllabus_id, parent_topic_id, position);

-- ===== Progreso (una sola tabla: lecciones de curso o temas de temario) =====
create table student_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  syllabus_id uuid references personal_syllabi(id) on delete cascade,
  topic_id uuid references syllabus_topics(id) on delete cascade,
  lesson_id uuid references lessons(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','in_progress','completed')),
  completion_percentage int not null default 0,
  mastery_status text not null default 'unassessed' check (mastery_status in ('unassessed','needs_review','developing','demonstrated')),
  last_accessed_at timestamptz not null default now(),
  completed_at timestamptz,
  -- exactamente un origen
  constraint progress_one_source check ((topic_id is not null)::int + (lesson_id is not null)::int = 1),
  constraint progress_topic_needs_syllabus check (topic_id is null or syllabus_id is not null),
  -- el porcentaje deriva del estado (no es un valor arbitrario)
  constraint progress_pct_matches_status check (
    (status = 'completed' and completion_percentage = 100 and completed_at is not null)
    or (status <> 'completed' and completion_percentage = 0)
  )
);
create unique index progress_topic_uq on student_progress (user_id, topic_id) where topic_id is not null;
create unique index progress_lesson_uq on student_progress (user_id, lesson_id) where lesson_id is not null;
create index progress_syllabus_idx on student_progress (syllabus_id);

create table learning_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  syllabus_id uuid not null references personal_syllabi(id) on delete cascade,
  current_topic_id uuid references syllabus_topics(id) on delete set null,
  session_status text not null default 'active' check (session_status in ('active','paused','completed')),
  started_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, syllabus_id)
);

create table learning_activity (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  syllabus_id uuid references personal_syllabi(id) on delete cascade,
  topic_id uuid references syllabus_topics(id) on delete set null,
  kind text not null,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index learning_activity_user_idx on learning_activity (user_id, created_at desc);

create table study_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  syllabus_id uuid references personal_syllabi(id) on delete cascade,
  title text not null,
  kind text not null default 'custom' check (kind in ('weekly_topics','custom')),
  target_value int check (target_value is null or target_value > 0),
  target_date date,
  status text not null default 'active' check (status in ('active','achieved','cancelled')),
  created_at timestamptz not null default now()
);
create index study_goals_user_idx on study_goals (user_id, status);

-- ===== Evaluaciones (docentes e IA, una sola estructura) =====
create table assessments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users(id) on delete cascade,
  course_id uuid references courses(id) on delete cascade,
  syllabus_id uuid references personal_syllabi(id) on delete cascade,
  topic_id uuid references syllabus_topics(id) on delete cascade,
  source text not null default 'teacher' check (source in ('teacher','ai')),
  assessment_type text not null default 'quiz' check (assessment_type in ('quiz','exam','topic_check','final')),
  title text not null,
  description text not null default '',
  time_limit_minutes int check (time_limit_minutes is null or time_limit_minutes > 0),
  passing_score int not null default 60 check (passing_score between 0 and 100),
  due_at timestamptz,
  status text not null default 'draft' check (status in ('draft','published','archived')),
  created_at timestamptz not null default now(),
  check (course_id is not null or syllabus_id is not null or topic_id is not null)
);
create index assessments_course_idx on assessments (course_id);
create index assessments_topic_idx on assessments (topic_id, owner_id);

create table assessment_questions (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references assessments(id) on delete cascade,
  question_text text not null,
  question_type text not null check (question_type in ('multiple_choice','true_false','open')),
  options jsonb,
  correct_answer text not null,           -- NUNCA se envía al cliente antes de entregar el intento
  explanation text not null default '',
  points numeric not null default 1 check (points > 0),
  position int not null default 0
);
create index assessment_questions_idx on assessment_questions (assessment_id, position);

create table assessment_attempts (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references assessments(id) on delete cascade,
  student_id uuid not null references users(id) on delete cascade,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  score numeric check (score is null or score between 0 and 100),
  status text not null default 'in_progress' check (status in ('in_progress','graded','pending_review')),
  late boolean not null default false,
  feedback text
);
create unique index attempts_one_open_uq on assessment_attempts (assessment_id, student_id) where status = 'in_progress';
create index attempts_student_idx on assessment_attempts (student_id, submitted_at desc);

create table assessment_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references assessment_attempts(id) on delete cascade,
  question_id uuid not null references assessment_questions(id) on delete cascade,
  answer text,
  awarded_points numeric,                -- null = pendiente de calificar
  is_correct boolean,
  feedback text,
  unique (attempt_id, question_id)
);

-- ===== Conversaciones con IA =====
create table ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  course_id uuid references courses(id) on delete set null,
  lesson_id uuid references lessons(id) on delete set null,
  syllabus_id uuid references personal_syllabi(id) on delete cascade,
  topic_id uuid references syllabus_topics(id) on delete cascade,
  title text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index ai_conv_topic_uq on ai_conversations (user_id, topic_id) where topic_id is not null;
create unique index ai_conv_lesson_uq on ai_conversations (user_id, lesson_id) where lesson_id is not null;
create trigger ai_conv_upd before update on ai_conversations for each row execute function set_updated_at();

create table ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references ai_conversations(id) on delete cascade,
  sender_type text not null check (sender_type in ('user','assistant')),
  kind text not null default 'chat',
  content text not null,
  model_name text,
  provider text,
  token_usage jsonb,
  created_at timestamptz not null default now()
);
create index ai_messages_conv_idx on ai_messages (conversation_id, created_at);

-- ===== Notificaciones, auditoría y configuración =====
create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  message text not null default '',
  notification_type text not null default 'academic',
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on notifications (user_id, created_at desc);

create table audit_logs (
  id bigserial primary key,
  actor_user_id uuid references users(id) on delete set null,
  action text not null,
  entity_type text,
  entity_id text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_logs_idx on audit_logs (created_at desc);
create index audit_logs_entity_idx on audit_logs (entity_type, entity_id);

create table platform_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
