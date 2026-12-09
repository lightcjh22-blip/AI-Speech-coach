/**
 * ffmpeg-based clip trimming. Returns empty list when ffmpeg missing or timestamps absent.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

/**
 * @param {string} cmd
 * @param {string[]} args
 * @returns {Promise<{ ok: boolean, stderr: string }>}
 */
function run(cmd, args) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    proc.on("error", (err) => resolve({ ok: false, stderr: String(err) }));
    proc.on("close", (code) => resolve({ ok: code === 0, stderr }));
  });
}

/** @returns {Promise<boolean>} */
export async function ffmpegAvailable() {
  const r = await run("ffmpeg", ["-version"]);
  return r.ok;
}

/**
 * @param {{
 *   sourcePath: string,
 *   clipsDir: string,
 *   specs: Array<{ start: number, end: number, label: string, reason?: string }>,
 *   userId?: string,
 * }} opts
 * @returns {Promise<Array<{ id: string, url: string, label: string, reason: string, start: number, end: number, path: string }>>}
 */
export async function trimClips({ sourcePath, clipsDir, specs, userId }) {
  if (!specs?.length) return [];
  const available = await ffmpegAvailable();
  if (!available) {
    console.warn("[clips] ffmpeg not available — skipping trim");
    return [];
  }

  await fs.mkdir(clipsDir, { recursive: true });
  const out = [];
  const safeUser = String(userId || "")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);

  for (const spec of specs.slice(0, 3)) {
    const start = Math.max(0, Number(spec.start) || 0);
    let end = Number(spec.end);
    if (!Number.isFinite(end) || end <= start) continue;
    // Pad slightly for listenability
    const padStart = Math.max(0, start - 0.15);
    const duration = Math.min(12, end - start + 0.3);
    const id = randomUUID().slice(0, 12);
    // Encode owner in filename so GET /api/clips can refuse cross-session IDOR.
    const filename = safeUser
      ? `clip_${safeUser}_${id}.mp3`
      : `clip_${id}.mp3`;
    const dest = path.join(clipsDir, filename);

    const result = await run("ffmpeg", [
      "-y",
      "-ss",
      String(padStart),
      "-i",
      sourcePath,
      "-t",
      String(duration),
      "-ac",
      "1",
      "-ar",
      "22050",
      "-codec:a",
      "libmp3lame",
      "-q:a",
      "5",
      dest,
    ]);

    if (!result.ok) {
      console.warn("[clips] trim failed", result.stderr.slice(-300));
      continue;
    }

    out.push({
      id,
      url: `/api/clips/${filename}`,
      label: spec.label || "피드백 구간",
      reason: spec.reason || "",
      start,
      end,
      path: dest,
    });
  }

  return out;
}
