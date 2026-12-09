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
    const MAX_OUT = 256 * 1024;
    let stdout = "";
    let stderr = "";
    let oversize = false;
    proc.stdout.on("data", (d) => {
      if (oversize) return;
      stdout += d.toString();
      if (stdout.length > MAX_OUT) {
        oversize = true;
        stdout = "";
        try {
          proc.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }
    });
    proc.stderr.on("data", (d) => {
      if (stderr.length < 2048) stderr += d.toString();
    });
    proc.on("error", () =>
      resolve({ ok: false, reason: "measure process failed to start", engine: "parselmouth" })
    );
    proc.on("close", (code) => {
      void stderr;
      void code;
      if (oversize) {
        resolve({ ok: false, reason: "measure output too large", engine: "parselmouth" });
        return;
      }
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
    });
    proc.stdin.write(payload);
    proc.stdin.end();
  });
}
