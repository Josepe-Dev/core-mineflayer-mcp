import { format } from "node:util";

let installed = false;

/**
 * Redirects console.log/info/debug/warn to stderr so noisy dependencies
 * (prismarine-viewer, prismarine-entity, mineflayer, etc.) can never corrupt
 * the stdout JSON-RPC MCP channel.
 */
export function installStdioGuard(): void {
  if (installed) return;
  installed = true;
  const writeErr = (...args: unknown[]): void => {
    try {
      process.stderr.write(format(...args) + "\n");
    } catch {
      /* stderr closed */
    }
  };
  console.log = writeErr;
  console.info = writeErr;
  console.debug = writeErr;
  console.warn = writeErr;
}

installStdioGuard();
