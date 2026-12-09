/**
 * Extract bundled portable CPython + Parselmouth into /tmp once.
 * Publish hosts rewrite chunk paths — search multiple roots for the tarball.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { x as tarExtract } from "tar";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let ensurePromise = null;
let cachedPython = null;

function dataRoot() {
  return process.env.SPEECH_DATA_DIR?.trim() || path.join(os.tmpdir(), "speech-acoustics");
}

/** App root candidates (local, cwd, Vercel /var/task, Lambda). */
export function appRootCandidates() {
  const out = [];
  const push = (p) => {
    if (p && !out.includes(p)) out.push(p);
  };
  push(path.resolve(__dirname, ".."));
  push(process.cwd());
  if (process.env.LAMBDA_TASK_ROOT) push(process.env.LAMBDA_TASK_ROOT);
  if (process.env.VERCEL) push("/var/task");
  push("/var/task");
  let cur = __dirname;
  for (let i = 0; i < 6; i++) {
    const pkg = path.join(cur, "package.json");
    try {
      if (fs.existsSync(pkg)) {
        const name = JSON.parse(fs.readFileSync(pkg, "utf8")).name;
        if (name === "speech-acoustics") push(cur);
      }
    } catch {
      /* ignore */
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return out;
}

export function bundlePath() {
  if (process.env.PARSELMOUTH_RUNTIME_BUNDLE?.trim()) {
    const p = path.resolve(process.env.PARSELMOUTH_RUNTIME_BUNDLE.trim());
    if (fs.existsSync(p)) return p;
  }
  for (const root of appRootCandidates()) {
    const p = path.join(root, "bundled", "parselmouth-runtime.tgz");
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** Cheap probe — does not extract. */
export function bundleFound() {
  return Boolean(bundlePath());
}

/**
 * @returns {Promise<{ ok: boolean, python?: string|null, via?: string, reason?: string }>}
 */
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
    try {
      await tarExtract({ file: bundle, cwd: root });
    } catch {
      return { ok: false, reason: "runtime_extract_failed" };
    }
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
  for (const root of appRootCandidates()) {
    const p = path.join(root, "scripts", "parselmouth_measure.py");
    if (fs.existsSync(p)) return p;
  }
  return path.join(path.resolve(__dirname, ".."), "scripts", "parselmouth_measure.py");
}
