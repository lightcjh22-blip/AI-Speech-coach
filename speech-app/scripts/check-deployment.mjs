import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertSessionSecretAtBoot } from '../lib/session.js';

assertSessionSecretAtBoot();
const directory = process.env.SPEECH_DATA_DIR;
if (!directory || !path.isAbsolute(directory)) {
  throw new Error('Set SPEECH_DATA_DIR to an absolute persistent storage path.');
}
if (process.env.RAILWAY_SERVICE_ID &&
    path.resolve(process.env.RAILWAY_VOLUME_MOUNT_PATH || '.') !== path.resolve(directory)) {
  throw new Error('Attach a Railway volume at SPEECH_DATA_DIR before starting.');
}
await fs.mkdir(directory, { recursive: true });
const probe = path.join(directory, `.write-check-${randomUUID()}`);
await fs.writeFile(probe, 'ok', { flag: 'wx', mode: 0o600 });
await fs.unlink(probe);
console.log('Deployment configuration and writable storage verified.');
