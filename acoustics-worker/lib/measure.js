/**
 * Run scripts/parselmouth_measure.py against a WAV path.
 */

import { spawn } from "node:child_process";
import { ensurePython, measureScriptPath } from "./runtime.js";

/**
 * @param {string} wavPath
 * @param {object} ctx
 */
export async function measureWav(wavPath, ctx = {}) {
  const runtime = await ensurePython();
  if (!runtime.ok || !runtime.python) {
    return {
      ok: false,
      reason: runtime.reason || "python unavailable",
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
      env: { ...process.env, PYTHONNOUSERSITE: "1" },
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    proc.on("error", (err) =>
      resolve({ ok: false, reason: `spawn: ${err.message}`, engine: "parselmouth" })
    );
    proc.on("close", (code) => {
      try {
        const data = JSON.parse(stdout || "{}");
        if (!data.ok) {
          resolve({
            ok: false,
            reason: data.reason || `exit ${code}`,
            engine: "parselmouth",
            stderr: stderr.slice(-400),
          });
          return;
        }
        resolve({ ...data, via: runtime.via });
      } catch (err) {
        resolve({
          ok: false,
          reason: `JSON parse: ${err.message}`,
          engine: "parselmouth",
          stderr: (stdout + stderr).slice(-400),
        });
      }
    });
    proc.stdin.write(payload);
    proc.stdin.end();
  });
}
