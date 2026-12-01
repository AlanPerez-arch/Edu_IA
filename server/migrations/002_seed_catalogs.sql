-- Datos iniciales de catálogos (reales, no de prueba)
insert into educational_levels (code, name, description, sort_order) values
  ('primaria',     'Primaria',                      'Educación básica elemental',                        1),
  ('secundaria',   'Secundaria',                    'Educación básica media',                            2),
  ('preparatoria', 'Preparatoria / Bachillerato',   'Educación media superior',                          3),
  ('universidad',  'Universidad',                   'Educación superior y estudios especializados',      4)
on conflict (code) do nothing;

insert into platform_settings (key, value) values
  ('ai_enabled', 'true'),
  ('ai_hourly_limit', '60'),
  ('max_upload_mb', '10'),
  ('registration_open', 'true'),
  ('completion_criteria', '{"minScorePct":60,"allowManualCompletion":true}')
on conflict (key) do nothing;

insert into subjects (name, knowledge_area, educational_level_id)
select s.name, s.area, l.id
from educational_levels l
cross join (values
  ('Matemáticas', 'Matemáticas'),
  ('Lengua y comunicación', 'Lenguaje'),
  ('Ciencias naturales', 'Ciencias'),
  ('Ciencias sociales', 'Ciencias sociales'),
  ('Tecnología e informática', 'Tecnología')
) as s(name, area)
on conflict (name, educational_level_id) do nothing;
