# EduIA

Plataforma educativa web con un **tutor de IA** que enseña el temario del estudiante tema por tema.
React + TypeScript (cliente) · Node/Express + TypeScript (API) · PostgreSQL · proveedor de IA real vía API (Anthropic u OpenAI-compatible).

> **Estado honesto del proyecto:** el código se escribió completo, pero **no se ejecutó** en el entorno donde se generó
> (sin red ni PostgreSQL: no se pudieron instalar dependencias). Solo se verificó la sintaxis TypeScript y la lógica pura
> (parser de temarios). Lo primero que debes hacer es seguir "Puesta en marcha" y correr `npm test`; es probable que
> aparezcan pequeños ajustes. Consulta `docs/ESTADO.md` para ver qué está implementado, qué falta y qué depende de servicios externos.

## Requisitos
- Node.js ≥ 20.11 y npm
- PostgreSQL ≥ 14 (la forma más simple: Docker)
- Una clave de API de un proveedor de IA (opcional para arrancar; **sin ella el tutor muestra "no disponible" y no simula respuestas**)

## Puesta en marcha (desarrollo)

```bash
# 1) Variables de entorno
cp .env.example .env            # edita ANTHROPIC_API_KEY (o OPENAI_API_KEY + AI_PROVIDER=openai)

# 2) Base de datos (PostgreSQL en Docker)
docker compose up -d db

# 3) Dependencias, migraciones y primer administrador
npm install
npm run migrate
npm run create-admin -- admin@tu-dominio.com "Tu Nombre" "UnaClaveSegura123"

# 4) Ejecutar API (http://localhost:4000) y cliente (http://localhost:5173)
npm run dev
```
Abre http://localhost:5173. Entra con el administrador, registra docentes desde **Usuarios → Registrar usuario**
(recibirán un enlace para definir contraseña) y los estudiantes pueden registrarse solos.

**Correo:** sin `SMTP_HOST`, los enlaces de verificación / restablecimiento / invitación **se imprimen en la consola del servidor**.
Con `REQUIRE_EMAIL_VERIFICATION=false` (por defecto) los estudiantes entran sin verificar el correo.

## Producción (un solo proceso)
```bash
npm install && npm run build          # compila el cliente en client/dist
npm run migrate
NODE_ENV=production APP_URL=https://tu-dominio COOKIE_SECURE=true TRUST_PROXY=true npm start
```
El servidor entrega la SPA y la API en el mismo origen. Colócalo detrás de HTTPS (Nginx/Caddy/balanceador).
Con Docker completo: `docker compose --profile full up --build` (usa `.env`; app en http://localhost:4000).

Tareas programadas (cron): `npm run purge` (diaria: elimina cuentas vencidas y conversaciones caducadas) y
`npm run reminders` (recordatorios de estudio según preferencias).

## Pruebas
```bash
npm test                                   # unitarias (no requieren base de datos)
TEST_DATABASE_URL=postgres://eduia:eduia@localhost:5432/eduia_test npm test
```
La base de `TEST_DATABASE_URL` **se borra y recrea** en cada corrida: usa una base desechable
(`docker compose exec db createdb -U eduia eduia_test`). Las pruebas de integración cubren registro/login, autorización por rol,
aislamiento de temarios entre estudiantes, indisponibilidad de la IA (503), no exposición de respuestas correctas y persistencia de preferencias.

## Elegir proveedor de IA
| Variable | Anthropic | OpenAI / compatible |
|---|---|---|
| `AI_PROVIDER` | `anthropic` | `openai` |
| Clave | `ANTHROPIC_API_KEY` | `OPENAI_API_KEY` |
| Modelo | `ANTHROPIC_MODEL` | `OPENAI_MODEL` |
| URL base | — | `OPENAI_BASE_URL` (p. ej. `http://localhost:11434/v1` para Ollama) |

Cambiar de proveedor solo requiere cambiar variables (capa de abstracción en `server/src/ai/`).

## Estructura
```
server/migrations   esquema SQL + datos iniciales (niveles, materias, parámetros)
server/src/ai       proveedores, prompts por nivel educativo, reintentos y errores
server/src/lib      reglas puras (políticas, árbol de temas, parser, extracción, progreso)
server/src/routes   API REST por módulo
server/src/scripts  migrate, create-admin, purge, reminders
client/src          SPA: dashboards por rol y nivel, Tutor IA, temarios, cursos, configuración
docs/               arquitectura (ER), API, roles y permisos, estado de funciones
```
