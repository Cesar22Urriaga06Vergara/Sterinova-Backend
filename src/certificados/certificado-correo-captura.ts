import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Local pickup mailbox, with no network transport or configurable recipient. */
@Injectable()
export class CertificadoCorreoCaptura {
  requireEnabled(): string {
    const directory = process.env.CERTIFICATE_MAIL_CAPTURE_DIR?.trim();
    if (process.env.NODE_ENV === 'production' || !directory ||
        !path.isAbsolute(directory) || /^[\\/]{2}/.test(directory)) {
      throw new ServiceUnavailableException('La captura local de correo está deshabilitada');
    }
    return path.resolve(directory);
  }

  async capture(id: number, pdf: Buffer): Promise<void> {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('Identificador de captura inválido');
    const root = this.requireEnabled();
    const final = path.join(root, `certificado-${id}.eml`);
    const temporary = `${final}.${randomUUID()}.tmp`;
    const boundary = 'sterinova-captura-certificado';
    const attachment = pdf.toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? '';
    const message = [
      'From: certificado@sandbox.invalid',
      'To: captura@sandbox.invalid',
      `Message-ID: <certificado-${id}@sandbox.invalid>`,
      'Date: Thu, 01 Jan 1970 00:00:00 +0000',
      `Subject: [Captura] Certificado ${id}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=us-ascii',
      '',
      'Captura de prueba de certificado.',
      `--${boundary}`,
      'Content-Type: application/pdf',
      'Content-Disposition: attachment; filename="certificado.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      attachment,
      `--${boundary}--`,
      '',
    ].join('\r\n');

    await mkdir(root, { recursive: true, mode: 0o700 });
    try {
      await writeFile(temporary, message, { flag: 'wx', mode: 0o600 });
      // Publish a complete file only once, including retries after a DB rollback.
      try {
        await link(temporary, final);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (await readFile(final, 'utf8') !== message) throw new Error('La captura existente no coincide');
      }
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }
}
