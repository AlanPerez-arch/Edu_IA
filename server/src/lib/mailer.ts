import nodemailer from 'nodemailer';
import { config } from '../config';

const transport = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    })
  : null;

export const mailConfigured = !!transport;

export async function sendMail(to: string, subject: string, text: string) {
  if (!transport) {
    // Sin SMTP: el mensaje se muestra en la consola del servidor (útil en desarrollo).
    console.log(`\n[MAIL no enviado: SMTP no configurado]\nPara: ${to}\nAsunto: ${subject}\n${text}\n`);
    return { delivered: false };
  }
  try {
    await transport.sendMail({ from: config.smtp.from, to, subject, text });
    return { delivered: true };
  } catch (e) {
    console.error('Error enviando correo:', (e as Error).message);
    return { delivered: false };
  }
}
