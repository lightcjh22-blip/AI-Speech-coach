/**
 * Shared runtime data directory.
 * On Grok Build / Vercel the filesystem is ephemeral — use /tmp.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function resolveDataDir() {
  if (process.env.SPEECH_DATA_DIR) return process.env.SPEECH_DATA_DIR;
  if (process.env.VERCEL || process.env.CURSOR_APP_ID) {
    return path.join("/tmp", "speech-coach-data");
  }
  return path.join(__dirname, "..", "data");
}
