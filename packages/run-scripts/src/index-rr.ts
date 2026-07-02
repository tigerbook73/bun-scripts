#!/usr/bin/env -S bun --env-file /dev/null

/**
 * run-root-scripts (rr)
 *
 * Shortcut for `r --package-name root`: scopes the fuzzy script picker to the
 * repo root's package.json scripts only, skipping workspace packages entirely.
 *
 * Usage:
 *   rr                    Open picker with root scripts only
 *   rr <query>            Filter root scripts by fuzzy query
 *   rr <query> <args>     Pass extra args through to the script
 *   rr --print-command <query>
 *                        Print the resolved command instead of running it
 *   rr --list             List root scripts
 *   rr --help             Show this help
 */

import { runCli } from "./cli";

if (import.meta.main) {
  process.exit(
    await runCli(process.argv.slice(2), undefined, { commandName: "rr", packageName: "root" }),
  );
}
