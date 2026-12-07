#!/usr/bin/env node
/**
 * Entry point. Builds the server and serves it over stdio.
 *
 * IMPORTANT: stdout is the MCP protocol channel — all human/debug logging must
 * go to stderr, never stdout.
 */

import "./stdio-guard.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer } from "./server.js";
import { SERVER_NAME, SERVER_VERSION, listDisabledGroups } from "./config.js";
import { runSetup } from "./setup.js";
import { resolveDefaultConnect } from "./account-config.js";
import { disposeScreenshot } from "./bot/screenshot.js";

async function main(): Promise<void> {
  if (process.argv[2] === "setup") {
    await runSetup();
    return;
  }

  // Last-resort safety net: a stray rejection from a fire-and-forget mineflayer
  // / plugin call must never take down a long-running server.
  process.on("unhandledRejection", (reason) => {
    try {
      process.stderr.write(
        `[${SERVER_NAME}] unhandledRejection: ${String((reason as Error)?.stack ?? reason)}\n`,
      );
    } catch { /* stderr also broken */ }
  });
  process.on("uncaughtException", (err) => {
    try {
      process.stderr.write(`[${SERVER_NAME}] uncaughtException: ${String(err?.stack ?? err)}\n`);
    } catch { /* stderr also broken */ }
  });

  // If the stdio pipe to the parent (MCP client) breaks, exit cleanly.
  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") {
      try {
        process.stderr.write(`[${SERVER_NAME}] stdout EPIPE — parent process gone, exiting.\n`);
      } catch { /* ignore */ }
      process.exit(0);
    }
    throw err;
  });
  process.stderr.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") {
      process.exit(0);
    }
  });

  const { server, ctx } = buildServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stderr.write(`[${SERVER_NAME}] received ${signal}, shutting down…\n`);
    try {
      ctx.manager.shutdown();
    } catch {
      /* ignore */
    }
    void Promise.race([disposeScreenshot(), new Promise((r) => setTimeout(r, 1500))]).finally(() => {
      setTimeout(() => process.exit(0), 200);
    });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  const disabled = listDisabledGroups();
  process.stderr.write(
    `[${SERVER_NAME}] v${SERVER_VERSION} ready on stdio` +
      (disabled.length ? ` (disabled groups: ${disabled.join(", ")})` : "") +
      "\n",
  );

  const def = resolveDefaultConnect();
  if (def.opts && def.autoConnect) {
    const who = `${def.account?.auth} ${def.account?.username}@${def.account?.host}`;
    process.stderr.write(`[${SERVER_NAME}] auto-connecting default account (${who})…\n`);
    void ctx.manager.connect(def.opts).then(
      () => process.stderr.write(`[${SERVER_NAME}] auto-connect: online\n`),
      (e: unknown) =>
        process.stderr.write(
          `[${SERVER_NAME}] auto-connect failed: ${String((e as Error)?.message ?? e)} — use connect_bot / connect_default\n`,
        ),
    );
  } else if (def.opts) {
    process.stderr.write(`[${SERVER_NAME}] default account configured (auto-connect off); call connect_default.\n`);
  }
}

main().catch((err) => {
  process.stderr.write(`[${SERVER_NAME}] fatal: ${String((err as Error)?.stack ?? err)}\n`);
  process.exit(1);
});
