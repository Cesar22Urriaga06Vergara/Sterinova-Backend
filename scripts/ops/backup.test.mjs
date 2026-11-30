import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { backup } from './backup.mjs';

const root = tmpdir();
const config = {
  BACKUP_DB_NAME: 'sterinova_fixture',
  BACKUP_DB_DEFAULTS_FILE: path.join(root, 'nonexistent-sterinova-fixture.cnf'),
  BACKUP_AGE_RECIPIENT_FILE: path.join(root, 'nonexistent-sterinova-fixture.age'),
  BACKUP_S3_PREFIX: 's3://sterinova-fixture/database',
  BACKUP_WORK_DIR: root,
};

test('rejects missing configuration and invalid destinations before opening a connection', async () => {
  await assert.rejects(backup({}), /Configuración/);
  await assert.rejects(backup({ ...config, BACKUP_DB_NAME: '--all-databases' }), /Configuración/);
  await assert.rejects(backup({ ...config, BACKUP_S3_PREFIX: 'https://example.invalid' }), /Configuración/);
  await assert.rejects(backup(config), { code: 'ENOENT' });
});
