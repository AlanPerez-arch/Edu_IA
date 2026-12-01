import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { q, q1, tx } from '../db';
import { config } from '../config';
import { audit } from '../lib/audit';
import { sendMail } from '../lib/mailer';
import { getSetting } from '../lib/settings';
import { HttpError, parse, forbidden } from '../lib/http';
import { DUMMY_HASH, hashPassword, randomToken, sha256, verifyPassword } from '../lib/security';
import { getUserWithSettings, isMinorByDate } from '../lib/users';
import { clearSessionCookie, createSession, requireAuth } from '../middleware/auth';

export const authRouter = Router();

const limiter = rateLimit({
  windowMs: 15 * 60_000, limit: config.env === 'test' ? 10_000 : 40, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Demasiados intentos. Inténtalo de nuevo en unos minutos.', code: 'RATE_LIMIT' },
});

export const passwordSchema = z.string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(128, 'La contraseña es demasiado larga')
  .regex(/[A-Za-z]/, 'La contraseña debe incluir al menos una letra')
  .regex(/\d/, 'La contraseña debe incluir al menos un número');

const email = z.string().trim().toLowerCase().email('Correo electrónico inválido').max(200);

export async function issueToken(userId: string, purpose: 'verify_email' | 'reset_password', hours: number) {
  const token = randomToken(32);
  await q('insert into email_tokens (user_id, purpose, token_hash, expires_at) values ($1,$2,$3, now() + ($4 || \' hours\')::interval)',
    [userId, purpose, sha256(token), String(hours)]);
  return token;
}
export async function sendVerification(user: { id: string; email: string; full_name: string }) {
  const t = await issueToken(user.id, 'verify_email', 48);
  await sendMail(user.email, 'Verifica tu correo en EduIA',
    `Hola ${user.full_name},\n\nConfirma tu correo con este enlace (válido 48 horas):\n${config.appUrl}/verify-email?token=${t}\n\nSi no creaste la cuenta, ignora este mensaje.`);
}
export async function sendInvite(user: { id: string; email: string; full_name: string }) {
  const t = await issueToken(user.id, 'reset_password', 72);
  await sendMail(user.email, 'Tu cuenta de EduIA está lista',
    `Hola ${user.full_name},\n\nUn administrador creó tu cuenta. Define tu contraseña aquí (válido 72 horas):\n${config.appUrl}/reset?token=${t}`);
}

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Escribe tu nombre completo').max(120),
  email,
  password: passwordSchema,
  levelCode: z.enum(['primaria', 'secundaria', 'preparatoria', 'universidad'], { errorMap: () => ({ message: 'Selecciona tu nivel educativo' }) }),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida').optional().or(z.literal('')),
  guardianEmail: email.optional().or(z.literal('')),
  guardianConsent: z.boolean().optional(),
  acceptTerms: z.literal(true, { errorMap: () => ({ message: 'Debes aceptar los términos y condiciones' }) }),
  acceptPrivacy: z.literal(true, { errorMap: () => ({ message: 'Debes aceptar el aviso de privacidad' }) }),
});

// El registro público SIEMPRE crea estudiantes. Docentes y administradores los crea un administrador.
authRouter.post('/register', limiter, async (req, res) => {
  const b = parse(registerSchema, req.body);
  if (!(await getSetting('registration_open', true))) throw forbidden('El registro está cerrado temporalmente');
  const birth = b.birthDate || null;
  if (birth && (new Date(birth) > new Date() || new Date(birth).getFullYear() < 1900)) throw new HttpError(400, 'Fecha de nacimiento inválida', 'VALIDATION', { birthDate: 'Fecha inválida' });
  const minor = isMinorByDate(birth) ?? ['primaria', 'secundaria'].includes(b.levelCode);
  if (b.levelCode === 'primaria' || (birth && isMinorByDate(birth) && new Date().getFullYear() - new Date(birth).getFullYear() < 14)) {
    if (!b.guardianEmail) throw new HttpError(400, 'Se requiere el correo de un madre, padre o tutor', 'VALIDATION', { guardianEmail: 'Requerido para menores' });
    if (!b.guardianConsent) throw new HttpError(400, 'Se requiere el consentimiento del tutor', 'VALIDATION', { guardianConsent: 'Requerido para menores' });
  }
  const hash = await hashPassword(b.password);
  const verify = config.requireEmailVerification;
  const user = await tx(async (c) => {
    const lvl = (await c.query('select id from educational_levels where code=$1 and status=\'active\'', [b.levelCode])).rows[0];
    if (!lvl) throw new HttpError(400, 'Nivel educativo no disponible', 'VALIDATION', { levelCode: 'No disponible' });
    const u = (await c.query(
      `insert into users (full_name, email, password_hash, role, educational_level_id, birth_date, guardian_email, guardian_consent_at,
                          account_status, terms_accepted_at, privacy_accepted_at)
       values ($1,$2,$3,'student',$4,$5,$6,$7,$8,now(),now()) returning id, email, full_name`,
      [b.fullName, b.email, hash, lvl.id, birth, b.guardianEmail || null, b.guardianConsent ? new Date() : null, verify ? 'pending' : 'active'],
    )).rows[0];
    const privacy = { shareProgressWithTeachers: true, aiHistoryRetentionDays: minor ? 90 : 365 };
    await c.query('insert into user_settings (user_id, privacy_preferences) values ($1,$2)', [u.id, JSON.stringify(privacy)]);
    await c.query('insert into user_level_history (user_id, to_level_id) values ($1,$2)', [u.id, lvl.id]);
    return u;
  }).catch((e) => {
    if (e?.code === '23505') throw new HttpError(409, 'Este correo ya está registrado', 'DUPLICATE', { email: 'Ya registrado' });
    throw e;
  });
  await audit(user.id, 'user.register', 'user', user.id, { level: b.levelCode, minor });
  if (b.guardianEmail && b.guardianConsent)
    await sendMail(b.guardianEmail, 'EduIA: registro de un menor a tu cargo',
      `Se creó una cuenta de estudiante para ${b.fullName} en EduIA con tu consentimiento. Las conversaciones con el tutor de IA se conservan 90 días por defecto. Para ejercer tus derechos de acceso o eliminación, responde a este correo o contacta al administrador.`);
  if (verify) {
    await sendVerification(user);
    return res.status(201).json({ ok: true, needsVerification: true });
  }
  res.status(201).json({ ok: true, needsVerification: false });
});

authRouter.post('/login', limiter, async (req, res) => {
  const b = parse(z.object({ email, password: z.string().min(1).max(128) }), req.body);
  const u = await q1('select * from users where lower(email)=lower($1) and deleted_at is null', [b.email]);
  if (!u) {
    await verifyPassword(b.password, DUMMY_HASH);
    await audit(null, 'auth.login_failed', 'user', null, { reason: 'unknown_email' });
    throw new HttpError(401, 'Correo o contraseña incorrectos', 'BAD_CREDENTIALS');
  }
  if (u.locked_until && new Date(u.locked_until) > new Date())
    throw new HttpError(429, 'Cuenta bloqueada temporalmente por intentos fallidos. Inténtalo en unos minutos.', 'LOCKED');
  if (!(await verifyPassword(b.password, u.password_hash))) {
    const n = u.failed_login_count + 1;
    await q('update users set failed_login_count = case when $2::int >= 5 then 0 else $2::int end, locked_until = case when $2::int >= 5 then now() + interval \'15 minutes\' else null end where id=$1', [u.id, n]);
    await audit(null, 'auth.login_failed', 'user', u.id, { attempts: n });
    throw new HttpError(401, 'Correo o contraseña incorrectos', 'BAD_CREDENTIALS');
  }
  if (u.account_status === 'pending') throw new HttpError(403, 'Verifica tu correo electrónico para activar tu cuenta', 'EMAIL_NOT_VERIFIED');
  if (u.account_status === 'suspended') throw new HttpError(403, 'Tu cuenta está suspendida. Contacta al administrador.', 'SUSPENDED');
  if (u.account_status === 'deactivated') throw new HttpError(403, 'Esta cuenta está desactivada', 'DEACTIVATED');
  await q('update users set failed_login_count=0, locked_until=null where id=$1', [u.id]);
  await createSession(req, res, u.id);
  await audit(u.id, 'auth.login', 'user', u.id);
  res.json(await getUserWithSettings(u.id));
});

authRouter.post('/logout', async (req, res) => {
  if (req.sessionId) await q('update auth_sessions set revoked_at=now() where id=$1', [req.sessionId]);
  if (req.user) await audit(req.user.id, 'auth.logout', 'user', req.user.id);
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json(await getUserWithSettings(req.user!.id));
});

authRouter.post('/verify-email', limiter, async (req, res) => {
  const { token } = parse(z.object({ token: z.string().min(10).max(200) }), req.body);
  const t = await q1(`select id, user_id from email_tokens where token_hash=$1 and purpose='verify_email' and used_at is null and expires_at > now()`, [sha256(token)]);
  if (!t) throw new HttpError(400, 'El enlace no es válido o ya expiró', 'BAD_TOKEN');
  await tx(async (c) => {
    await c.query('update email_tokens set used_at=now() where id=$1', [t.id]);
    await c.query(`update users set email_verified_at=now(), account_status = case when account_status='pending' then 'active'::account_status else account_status end where id=$1`, [t.user_id]);
  });
  await audit(t.user_id, 'auth.email_verified', 'user', t.user_id);
  res.json({ ok: true });
});

authRouter.post('/resend-verification', limiter, async (req, res) => {
  const b = parse(z.object({ email }), req.body);
  const u = await q1(`select id, email, full_name from users where lower(email)=lower($1) and account_status='pending' and deleted_at is null`, [b.email]);
  if (u) await sendVerification(u);
  res.json({ ok: true }); // misma respuesta exista o no (evita enumeración)
});

authRouter.post('/forgot-password', limiter, async (req, res) => {
  const b = parse(z.object({ email }), req.body);
  const u = await q1(`select id, email, full_name from users where lower(email)=lower($1) and deleted_at is null and account_status in ('active','pending')`, [b.email]);
  if (u) {
    const t = await issueToken(u.id, 'reset_password', 2);
    await sendMail(u.email, 'Restablece tu contraseña de EduIA', `Hola ${u.full_name},\n\nRestablece tu contraseña (válido 2 horas):\n${config.appUrl}/reset?token=${t}\n\nSi no lo solicitaste, ignora este mensaje.`);
    await audit(u.id, 'auth.password_reset_requested', 'user', u.id);
  }
  res.json({ ok: true });
});

authRouter.post('/reset-password', limiter, async (req, res) => {
  const b = parse(z.object({ token: z.string().min(10).max(200), password: passwordSchema }), req.body);
  const t = await q1(`select id, user_id from email_tokens where token_hash=$1 and purpose='reset_password' and used_at is null and expires_at > now()`, [sha256(b.token)]);
  if (!t) throw new HttpError(400, 'El enlace no es válido o ya expiró', 'BAD_TOKEN');
  const hash = await hashPassword(b.password);
  await tx(async (c) => {
    await c.query('update email_tokens set used_at=now() where id=$1', [t.id]);
    await c.query(`update users set password_hash=$2, failed_login_count=0, locked_until=null,
        email_verified_at = coalesce(email_verified_at, now()),
        account_status = case when account_status='pending' then 'active'::account_status else account_status end where id=$1`, [t.user_id, hash]);
    await c.query('update auth_sessions set revoked_at=now() where user_id=$1 and revoked_at is null', [t.user_id]);
  });
  await audit(t.user_id, 'auth.password_reset', 'user', t.user_id);
  res.json({ ok: true });
});
