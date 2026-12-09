/**
 * Ensure a portable CPython + Parselmouth runtime exists under /tmp (or SPEECH_DATA_DIR).
 * Publish hosts have no system Python — extract bundled/parselmouth-runtime.tgz once.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { x as tarExtract } from "tar";
import { resolveDataDir } from "./dataDir.js";
import { appRootCandidates } from "./bundlePaths.js";

let ensurePromise = null;
let cachedPython = null;

function runtimeRoot() {
  return path.join(resolveDataDir(), "parselmouth-runtime");
}

export function resolveParselmouthBundlePath() {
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

/**
 * @returns {Promise<{ ok: boolean, python?: string|null, via?: string, reason?: string }>}
 */
export async function ensureParselmouthRuntime() {
  if (cachedPython && fs.existsSync(cachedPython)) {
    return { ok: true, python: cachedPython, via: "cached" };
  }
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    // Prefer explicit PYTHON_BIN (worker / local with system Parselmouth)
    if (process.env.PYTHON_BIN?.trim()) {
      const bin = process.env.PYTHON_BIN.trim();
      if (fs.existsSync(bin)) {
        cachedPython = bin;
        return { ok: true, python: bin, via: "PYTHON_BIN" };
      }
    }

    const root = runtimeRoot();
    const bin = path.join(root, "bin", "python3");
    if (fs.existsSync(bin)) {
      cachedPython = bin;
      return { ok: true, python: bin, via: "existing_extract" };
    }

    const bundle = resolveParselmouthBundlePath();
    if (!bundle) {
      // Fall back to system python3 if it can import parselmouth
      return { ok: false, python: null, reason: "runtime_bundle_missing" };
    }

    await fsp.mkdir(root, { recursive: true });
    try {
      await tarExtract({ file: bundle, cwd: root });
    } catch (err) {
      return {
        ok: false,
        python: null,
        reason: `runtime_extract_failed: ${err.message}`,
      };
    }

    // Tarball may be rooted at ./ or ./python/
    const candidates = [
      path.join(root, "bin", "python3"),
      path.join(root, "python", "bin", "python3"),
      path.join(root, "bin", "python3.12"),
      path.join(root, "python", "bin", "python3.12"),
    ];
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
    return { ok: false, python: null, reason: "runtime_extract_incomplete" };
  })();
  try {
    return await ensurePromise;
  } finally {
    ensurePromise = null;
  }
}
