/**
 * Extract a .tgz without importing the npm `tar` package.
 * Next publish builds failed with "Can't resolve 'tar'" when anything
 * statically or dynamically imported `tar` — use system `tar` only.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * @param {string} file absolute path to .tgz
 * @param {string} cwd extract directory
 */
export async function extractTgz(file, cwd) {
  await execFileAsync("tar", ["-xzf", file, "-C", cwd], {
    maxBuffer: 16 * 1024 * 1024,
  });
}
