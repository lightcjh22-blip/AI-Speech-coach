/**
 * Extract bundled portable CPython + Parselmouth into /tmp once.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { x as tarExtract } from "tar";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..");

let ensurePromise = null;
let cachedPython = null;

function dataRoot() {
  return process.env.SPEECH_DATA_DIR?.trim() || path.join(os.tmpdir(), "speech-acoustics");
}

export function bundlePath() {
  const env = process.env.PARSELMOUTH_RUNTIME_BUNDLE?.trim();
  if (env && fs.existsSync(env)) return env;
  const p = path.join(APP_ROOT, "bundled", "parselmouth-runtime.tgz");
  return fs.existsSync(p) ? p : null;
}

export async function ensurePython() {
  if (cachedPython && fs.existsSync(cachedPython)) {
    return { ok: true, python: cachedPython, via: "cached" };
  }
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    if (process.env.PYTHON_BIN?.trim() && fs.existsSync(process.env.PYTHON_BIN.trim())) {
      cachedPython = process.env.PYTHON_BIN.trim();
      return { ok: true, python: cachedPython, via: "PYTHON_BIN" };
    }
    const root = path.join(dataRoot(), "parselmouth-runtime");
    const candidates = [
      path.join(root, "bin", "python3"),
      path.join(root, "bin", "python3.12"),
      path.join(root, "python", "bin", "python3"),
      path.join(root, "python", "bin", "python3.12"),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        cachedPython = c;
        return { ok: true, python: c, via: "existing_extract" };
      }
    }
    const bundle = bundlePath();
    if (!bundle) return { ok: false, reason: "runtime_bundle_missing" };
    await fsp.mkdir(root, { recursive: true });
    await tarExtract({ file: bundle, cwd: root });
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        try {
          await fsp.chmod(c, 0o755);
        } catch {
          /* ignore */
        }
        cachedPython = c;
        return { ok: true, python: c, via: "bundled_tgz" };
      }
    }
    return { ok: false, reason: "runtime_extract_incomplete" };
  })();
  try {
    return await ensurePromise;
  } finally {
    ensurePromise = null;
  }
}

export function measureScriptPath() {
  return path.join(APP_ROOT, "scripts", "parselmouth_measure.py");
}
