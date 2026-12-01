import type { AuthUser } from '../middleware/auth';

/** Reglas de autorización puras (probadas en tests). */
export const canManageCourse = (user: Pick<AuthUser, 'id' | 'role'>, course: { teacher_id: string }) =>
  user.role === 'admin' || (user.role === 'teacher' && course.teacher_id === user.id);

export const canSeeCourseOutline = (
  user: Pick<AuthUser, 'id' | 'role' | 'levelId'>,
  course: { teacher_id: string; status: string; educational_level_id: string },
) =>
  canManageCourse(user, course) ||
  (user.role === 'student' && course.status === 'published' && course.educational_level_id === user.levelId);

export const validPassword = (p: string) => p.length >= 8 && p.length <= 128 && /[A-Za-z]/.test(p) && /\d/.test(p);
