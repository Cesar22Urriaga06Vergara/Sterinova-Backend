import { createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, realpath, rm, rmdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function start(command, args, stdin, stdout) {
  const child = spawn(command, args, { stdio: [stdin, stdout, 'ignore'] });
  const done = new Promise((resolve, reject) => {
    child.once('error', () => reject(new Error(`${command}: no se pudo iniciar`)));
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(`${command}: falló la operación`)));
  });
  return { child, done };
}

export async function backup(env) {
  const { BACKUP_DB_NAME: database, BACKUP_DB_DEFAULTS_FILE: defaults,
    BACKUP_AGE_RECIPIENT_FILE: recipients, BACKUP_S3_PREFIX: destination,
    BACKUP_WORK_DIR: work } = env;
  if (!/^[A-Za-z0-9_]{1,64}$/.test(database ?? '') ||
      ![defaults, recipients, work].every((value) => value && path.isAbsolute(value)) ||
      !/^s3:\/\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(destination ?? '')) {
    throw new Error('Configuración de respaldo incompleta o inválida');
  }

  // Check both files before opening the dump connection. Never print their contents.
  await Promise.all([access(defaults), access(recipients)]);
  await mkdir(work, { recursive: true, mode: 0o700 });
  const root = await realpath(work);
  const temporary = await mkdtemp(path.join(root, 'sterinova-backup-'));
  const name = `${database}-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.sql.gz.age`;
  const archive = path.join(temporary, name);
  try {
    const encryption = start('age', ['-R', recipients], 'pipe', 'pipe');
    const output = pipeline(encryption.child.stdout, createWriteStream(archive, { flags: 'wx', mode: 0o600 }));
    const dump = start('mariadb-dump', [
      `--defaults-file=${defaults}`, '--single-transaction', '--quick', '--skip-lock-tables',
      '--routines', '--events', '--triggers', '--hex-blob', '--', database,
    ], 'ignore', 'pipe');
    const input = pipeline(dump.child.stdout, createGzip(), encryption.child.stdin);
    const checks = [dump.done, encryption.done, input, output];
    try {
      await Promise.all(checks);
    } catch (error) {
      dump.child.kill();
      encryption.child.kill();
      await Promise.allSettled(checks);
      throw error;
    }
    await start('aws', ['s3', 'cp', archive, `${destination}/${name}`, '--only-show-errors'], 'ignore', 'ignore').done;
  } finally {
    await rm(archive, { force: true });
    await rmdir(temporary);
  }
  console.log('Respaldo cifrado publicado');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  backup(process.env).catch(() => {
    console.error('Falló el respaldo diario. Verificar configuración, conectividad y permisos del ejecutor.');
    process.exitCode = 1;
  });
}
