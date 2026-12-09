/**
 * Run scripts/parselmouth_measure.py against a WAV path.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import { ensurePython, measureScriptPath } from "./runtime.js";

/** Minimal env for Python — do not inherit host secrets. */
function pythonChildEnv(pythonBin) {
  const binDir = path.dirname(pythonBin);
  const root = path.resolve(binDir, "..");
  return {
    PATH: `${binDir}:/usr/bin:/bin`,
    HOME: process.env.HOME || "/tmp",
    LANG: process.env.LANG || "C.UTF-8",
    LC_ALL: process.env.LC_ALL || "C.UTF-8",
    PYTHONNOUSERSITE: "1",
    PYTHONPATH: "",
    LD_LIBRARY_PATH: path.join(root, "lib"),
    TZ: "UTC",
  };
}

/**
 * @param {string} wavPath
 * @param {object} ctx
 */
export async function measureWav(wavPath, ctx = {}) {
  const runtime = await ensurePython();
  if (!runtime.ok || !runtime.python) {
    return {
      ok: false,
      reason: "python runtime unavailable",
      engine: null,
    };
  }
  const script = measureScriptPath();
  const payload = JSON.stringify({
    speechStart: ctx.speechStart ?? null,
    speechEnd: ctx.speechEnd ?? null,
    vowelHint: ctx.vowelHint ?? null,
  });

  return new Promise((resolve) => {
    const proc = spawn(runtime.python, [script, wavPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: pythonChildEnv(runtime.python),
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    proc.on("error", () =>
      resolve({ ok: false, reason: "measure process failed to start", engine: "parselmouth" })
    );
    proc.on("close", (code) => {
      try {
        const data = JSON.parse(stdout || "{}");
        if (!data.ok) {
          resolve({
            ok: false,
            reason: "measure failed",
            engine: "parselmouth",
          });
          return;
        }
        // Strip any unexpected fields; return only acoustic payload
        resolve({
          ok: true,
          engine: data.engine || "parselmouth",
          pitch: data.pitch || null,
          intensity: data.intensity || null,
          formants: data.formants || null,
          via: runtime.via,
        });
      } catch {
        resolve({
          ok: false,
          reason: "measure output invalid",
          engine: "parselmouth",
        });
      }
      // stderr kept local only — never returned to clients
      void stderr;
      void code;
    });
    proc.stdin.write(payload);
    proc.stdin.end();
  });
}
