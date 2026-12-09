/**
 * Resolve paths that must ship with the Next serverless function.
 * Publish hosts rewrite import.meta.url into chunk paths — never trust a
 * single relative ../bundled from lib/ alone.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));

/** App root candidates (local, Next cwd, Vercel /var/task). */
export function appRootCandidates() {
  const out = [];
  const push = (p) => {
    if (p && !out.includes(p)) out.push(p);
  };
  push(path.join(HERE, ".."));
  push(process.cwd());
  push(path.join(process.cwd(), "speech-app"));
  if (process.env.LAMBDA_TASK_ROOT) push(process.env.LAMBDA_TASK_ROOT);
  if (process.env.VERCEL) push("/var/task");
  // Walk up from this module looking for package.json name speech-coach
  let cur = HERE;
  for (let i = 0; i < 6; i++) {
    const pkg = path.join(cur, "package.json");
    try {
      if (fs.existsSync(pkg)) {
        const name = JSON.parse(fs.readFileSync(pkg, "utf8")).name;
        if (name === "speech-coach") push(cur);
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

export function resolveAihubBundlePath() {
  if (process.env.AIHUB_BUNDLE_PATH?.trim()) {
    const p = path.resolve(process.env.AIHUB_BUNDLE_PATH.trim());
    if (fs.existsSync(p)) return p;
  }
  for (const root of appRootCandidates()) {
    const p = path.join(root, "bundled", "aihub-interview.tgz");
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Locate ffmpeg-static binary with execute bit.
 * @returns {string|null}
 */
export function resolveFfmpegStaticPath() {
  if (process.env.FFMPEG_PATH?.trim()) {
    const p = process.env.FFMPEG_PATH.trim();
    if (fs.existsSync(p)) return p;
  }
  try {
    const fromPkg = require("ffmpeg-static");
    if (fromPkg && typeof fromPkg === "string" && fs.existsSync(fromPkg)) {
      return fromPkg;
    }
  } catch {
    /* continue */
  }
  for (const root of appRootCandidates()) {
    const p = path.join(root, "node_modules", "ffmpeg-static", "ffmpeg");
    if (fs.existsSync(p)) return p;
  }
  return null;
}
