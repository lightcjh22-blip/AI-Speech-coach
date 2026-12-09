/**
 * Extract a .tgz without importing the npm `tar` package (avoids Next
 * "Can't resolve 'tar'" on some publish builds). Prefer system tar; fall
 * back to dynamic import('tar') when present.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * @param {string} file absolute path to .tgz
 * @param {string} cwd extract directory
 */
export async function extractTgz(file, cwd) {
  try {
    await execFileAsync("tar", ["-xzf", file, "-C", cwd], {
      maxBuffer: 16 * 1024 * 1024,
    });
    return;
  } catch (cliErr) {
    try {
      const mod = await import("tar");
      const tarExtract = mod.x || mod.extract;
      if (typeof tarExtract !== "function") {
        throw new Error("tar module missing extract");
      }
      await tarExtract({ file, cwd });
      return;
    } catch {
      throw new Error(
        `tgz extract failed (system tar: ${cliErr?.message || cliErr})`
      );
    }
  }
}
