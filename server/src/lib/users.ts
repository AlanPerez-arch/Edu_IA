import { q1 } from '../db';

export const USER_SELECT = `u.id, u.full_name, u.email, u.role, u.avatar_url, u.bio, u.institution, u.birth_date,
  u.account_status, u.email_verified_at, u.created_at, u.educational_level_id, l.code as level_code, l.name as level_name,
  u.guardian_email, u.guardian_consent_at`;

export function toUser(r: any) {
  return {
    id: r.id,
    fullName: r.full_name,
    email: r.email,
    role: r.role,
    avatarUrl: r.avatar_url,
    bio: r.bio,
    institution: r.institution,
    birthDate: r.birth_date,
    status: r.account_status,
    emailVerified: !!r.email_verified_at,
    level: r.level_code ? { id: r.educational_level_id, code: r.level_code, name: r.level_name } : null,
    guardianEmail: r.guardian_email ?? null,
    createdAt: r.created_at,
  };
}
export function toSettings(r: any) {
  return {
    theme: r.theme, language: r.language, timezone: r.timezone, textSize: r.text_size, reduceMotion: r.reduce_motion,
    notificationPreferences: r.notification_preferences,
    learningPreferences: r.learning_preferences,
    privacyPreferences: r.privacy_preferences,
  };
}
export async function getUserWithSettings(id: string) {
  const u = await q1(
    `select ${USER_SELECT} from users u left join educational_levels l on l.id = u.educational_level_id where u.id = $1`,
    [id],
  );
  if (!u) return null;
  const s = await q1('select * from user_settings where user_id = $1', [id]);
  return { user: toUser(u), settings: s ? toSettings(s) : null };
}

export const isMinorByDate = (birthDate: string | null | undefined, today = new Date()) => {
  if (!birthDate) return null;
  const b = new Date(birthDate + 'T00:00:00Z');
  let age = today.getUTCFullYear() - b.getUTCFullYear();
  const m = today.getUTCMonth() - b.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < b.getUTCDate())) age--;
  return age < 18;
};
