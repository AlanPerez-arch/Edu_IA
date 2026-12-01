import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config';
import { errorHandler } from './lib/http';
import { loadUser } from './middleware/auth';
import { authRouter } from './routes/auth';
import { meRouter, notificationsRouter } from './routes/me';
import { adminRouter } from './routes/admin';
import { coursesRouter, unitsRouter } from './routes/courses';
import { assessmentsRouter } from './routes/assessments';
import { syllabiRouter, documentsRouter } from './routes/syllabi';
import { tutorRouter } from './routes/tutor';
import { catalogRouter, dashboardRouter, goalsRouter } from './routes/misc';
import { pool } from './db';

export function createApp() {
  const app = express();
  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'], imgSrc: ["'self'", 'data:', 'https:'], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"],
    } },
    hsts: config.cookieSecure,
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // Protección CSRF: cookie SameSite=Lax + verificación de Origin en peticiones que modifican datos
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (!origin) return next();
    const host = req.headers.host;
    const allowed = [new URL(config.appUrl).origin, `http://${host}`, `https://${host}`];
    if (allowed.includes(origin)) return next();
    res.status(403).json({ error: 'Origen no permitido', code: 'CSRF' });
  });

  app.get('/api/health', async (_req, res) => {
    try { await pool.query('select 1'); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); }
  });
  app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  app.use('/api', loadUser);
  app.use('/api/auth', authRouter);
  app.use('/api/catalog', catalogRouter);
  app.use('/api/me', meRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/goals', goalsRouter);
  app.use('/api/syllabi', syllabiRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/tutor', tutorRouter);
  app.use('/api/courses', coursesRouter);
  app.use('/api', unitsRouter);
  app.use('/api', assessmentsRouter);
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Ruta no encontrada', code: 'NOT_FOUND' }); });

  // En producción el mismo servidor entrega la SPA compilada
  const dist = fileURLToPath(new URL('../../client/dist', import.meta.url));
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
      res.sendFile(path.join(dist, 'index.html'));
    });
  }
  app.use(errorHandler);
  return app;
}
