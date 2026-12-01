import { createRequire } from 'node:module';
import mammoth from 'mammoth';

const require = createRequire(import.meta.url);

export type DocKind = 'pdf' | 'docx' | 'txt';
export const ALLOWED_EXT: Record<string, DocKind> = { '.pdf': 'pdf', '.docx': 'docx', '.txt': 'txt', '.md': 'txt' };
export const MAX_TEXT_CHARS = 400_000;

export class ExtractError extends Error {
  constructor(message: string, public kind: 'invalid' | 'empty' | 'failed') { super(message); }
}

/** Valida los "magic bytes" para no confiar solo en la extensión. */
export function sniffKind(buf: Buffer, ext: string): DocKind {
  const kind = ALLOWED_EXT[ext.toLowerCase()];
  if (!kind) throw new ExtractError('Formato no permitido. Usa PDF, DOCX, TXT o MD.', 'invalid');
  if (kind === 'pdf' && buf.subarray(0, 5).toString('latin1') !== '%PDF-')
    throw new ExtractError('El archivo no es un PDF válido.', 'invalid');
  if (kind === 'docx' && !(buf[0] === 0x50 && buf[1] === 0x4b))
    throw new ExtractError('El archivo no es un DOCX válido.', 'invalid');
  if (kind === 'txt' && buf.subarray(0, 4096).includes(0))
    throw new ExtractError('El archivo de texto contiene datos binarios.', 'invalid');
  return kind;
}

function htmlToText(html: string): string {
  return html
    .replace(/<h([1-6])[^>]*>/gi, (_m, n) => '\n' + '#'.repeat(Number(n)) + ' ')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|h[1-6]|li|tr|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n');
}

export async function extractText(buf: Buffer, kind: DocKind): Promise<string> {
  let text = '';
  try {
    if (kind === 'txt') text = buf.toString('utf8');
    else if (kind === 'docx') text = htmlToText((await mammoth.convertToHtml({ buffer: buf })).value);
    else {
      const pdfParse = require('pdf-parse/lib/pdf-parse.js');
      text = (await pdfParse(buf)).text ?? '';
    }
  } catch (e) {
    throw new ExtractError('No se pudo leer el contenido del archivo. Puede estar dañado o protegido.', 'failed');
  }
  text = text.replace(/\u0000/g, '').trim();
  if (text.length < 20)
    throw new ExtractError(
      'No se encontró texto extraíble. Si el archivo es un escaneo o contiene solo imágenes, aún no se admite (OCR no implementado). Escribe el temario manualmente o sube una versión con texto.',
      'empty',
    );
  return text.slice(0, MAX_TEXT_CHARS);
}
