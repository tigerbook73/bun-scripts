import { fuzzyMatch } from "./lib/fuzzy";
import { buildRunArgs } from "./lib/run-args";
import type { PackageManager, ScriptEntry } from "./services/workspace";
import { WorkspaceService, type IWorkspaceService } from "./services/workspace";
import { ConfigService, type IConfigService } from "./services/config";
import { PickerService, type IPickerService } from "./services/picker";
import { RunnerService, type IRunnerService } from "./services/runner";
import { CliExitError } from "./errors";

export interface CliDeps {
  workspace: IWorkspaceService;
  config: IConfigService;
  picker: IPickerService;
  runner: IRunnerService;
  io: { log: (msg: string) => void; error: (msg: string) => void };
}

export interface CliOptions {
  /** Command name used in usage/help text. Defaults to "r". */
  commandName?: string;
  /** Forces scope to a single package, bypassing --package-name parsing. Used by the `rr` entry point. */
  packageName?: string;
}

const defaultDeps: CliDeps = {
  workspace: new WorkspaceService(),
  config: new ConfigService(),
  picker: new PickerService(),
  runner: new RunnerService(),
  io: { log: console.log, error: console.error },
};

export function printHelp(
  log: (message: string) => void = console.log,
  options: CliOptions = {},
): void {
  const cmd = options.commandName ?? "r";

  if (options.packageName !== undefined) {
    log(`\
Usage: ${cmd} [options...] [query] [[--] ...args]

Fuzzy script picker scoped to the "${options.packageName}" package only.
Equivalent to: r --package-name ${options.packageName}

Examples:
  ${cmd}                  Open picker with this package's scripts
  ${cmd} build            Run the script matching "build" (direct if unique)
  ${cmd} build -- --watch Pass extra args through to the matched script
  ${cmd} -p build
                     Print the resolved command instead of running it
  ${cmd} tsc              If no script matches, forwards to the package manager

Options:
  -h, --help         Show this help message
  -p, --print-command
                     Print the resolved command instead of running it
  --list             List this package's scripts
  --init-config      Create .bun-scripts/setting.toml
  --global           With --init-config, create ~/.bun-scripts/setting.toml

Picker:
  Uses fzf if available, otherwise falls back to built-in node picker
  Configure via: r --init-config [--global], then edit setting.toml
`);
    return;
  }

  log(`\
Usage: ${cmd} [options...] [query] [[--] ...args]

Fuzzy script picker for npm/pnpm/yarn/bun workspaces.

Examples:
  ${cmd}                  Open picker with all available scripts
  ${cmd} build            Run the script matching "build" (direct if unique)
  ${cmd} build -- --watch Pass extra args through to the matched script
  ${cmd} -p build
                     Print the resolved command instead of running it
  ${cmd} --package-name api build
                     Scope the picker/query to the "api" package only
  ${cmd} tsc              If no script matches, forwards to the package manager

Script naming in monorepos:
  api/build          Script "build" in workspace package "api"
  root/lint          Script "lint" at the repo root

Options:
  -h, --help         Show this help message
  -p, --print-command
                     Print the resolved command instead of running it
  --list             List all available scripts, grouped by package
  --package-name <name>
                     Scope to a single package ("root" or a workspace package name)
  --init-config      Create .bun-scripts/setting.toml
  --global           With --init-config, create ~/.bun-scripts/setting.toml

Picker:
  Uses fzf if available, otherwise falls back to built-in node picker
  Configure via: r --init-config [--global], then edit setting.toml
`);
}

function forwardToPackageManager(
  pm: PackageManager,
  args: string[],
  deps: CliDeps,
  messagePrefix = "Running",
): number {
  deps.io.log(`\n${messagePrefix}: ${pm} ${args.join(" ")}\n`);
  return deps.runner.spawnPackage(pm, args);
}

function parseCliArgs(
  argv: string[],
  commandName = "r",
): {
  args: string[];
  global: boolean;
  help: boolean;
  initConfig: boolean;
  list: boolean;
  packageName: string | null;
  printCommand: boolean;
} {
  let global = false;
  let help = false;
  let initConfig = false;
  let list = false;
  let packageName: string | null = null;
  let printCommand = false;
  let queryStart = 0;

  for (; queryStart < argv.length; queryStart += 1) {
    const arg = argv[queryStart];

    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--print-command" || arg === "-p") {
      printCommand = true;
      continue;
    }
    if (arg === "--list") {
      list = true;
      continue;
    }
    if (arg === "--package-name") {
      const value = argv[queryStart + 1];
      if (value === undefined) {
        throw new CliExitError(`Usage: ${commandName} --package-name <name> ...`, 1);
      }
      packageName = value;
      queryStart += 1;
      continue;
    }
    if (arg === "--init-config") {
      initConfig = true;
      continue;
    }
    if (arg === "--global") {
      global = true;
      continue;
    }

    break;
  }

  return {
    args: argv.slice(queryStart),
    global,
    help,
    initConfig,
    list,
    packageName,
    printCommand,
  };
}

function quoteShellArg(arg: string): string {
  if (/^[A-Za-z0-9_/:=@%+.,-]+$/.test(arg)) return arg;
  return `'${arg.replaceAll("'", "'\\''")}'`;
}

function formatCommand(pm: PackageManager, args: string[]): string {
  return [pm, ...args].map(quoteShellArg).join(" ");
}

function printScriptCommand(
  pm: PackageManager,
  scriptsMap: Map<string, ScriptEntry>,
  selected: string,
  extra: string[],
  deps: CliDeps,
): number {
  const target = scriptsMap.get(selected);
  if (!target) throw new CliExitError(`Unknown script: ${selected}`, 1);

  deps.io.log(formatCommand(pm, buildRunArgs(pm, target.filter, target.script, extra)));
  return 0;
}

function printScriptList(scriptsMap: Map<string, ScriptEntry>, deps: CliDeps): void {
  const groups = new Map<string, string[]>();
  const flat: string[] = [];

  for (const key of scriptsMap.keys()) {
    const slashIndex = key.indexOf("/");
    if (slashIndex === -1) {
      flat.push(key);
      continue;
    }
    const group = key.slice(0, slashIndex);
    const script = key.slice(slashIndex + 1);
    const scripts = groups.get(group) ?? [];
    scripts.push(script);
    groups.set(group, scripts);
  }

  // collectScripts() guarantees keys are either all prefixed (monorepo) or all bare (single package)
  if (groups.size === 0) {
    for (const key of flat.sort()) deps.io.log(key);
    return;
  }

  const groupNames = [...groups.keys()].sort((a, b) =>
    a === "root" ? -1 : b === "root" ? 1 : a.localeCompare(b),
  );

  const lines = groupNames.flatMap((group, i) => [
    ...(i > 0 ? [""] : []),
    `${group}:`,
    ...(groups.get(group) ?? []).sort().map((script) => `  ${script}`),
  ]);
  deps.io.log(lines.join("\n"));
}

function scopeToPackage(
  scriptsMap: Map<string, ScriptEntry>,
  packageName: string,
): Map<string, ScriptEntry> {
  const scoped = new Map<string, ScriptEntry>();
  for (const [key, entry] of scriptsMap) {
    const slashIndex = key.indexOf("/");
    const group = slashIndex === -1 ? "root" : key.slice(0, slashIndex);
    if (group === packageName) scoped.set(entry.script, entry);
  }
  if (scoped.size === 0) {
    throw new CliExitError(`No scripts found for package: ${packageName}`, 1);
  }
  return scoped;
}

export async function runCli(
  argv: string[] = process.argv.slice(2),
  deps: CliDeps = defaultDeps,
  options: CliOptions = {},
): Promise<number> {
  const cmd = options.commandName ?? "r";
  try {
    const rawArgv = argv;
    const parsed = parseCliArgs(argv, cmd);
    argv = parsed.args;
    const packageName = options.packageName ?? parsed.packageName;

    if (parsed.help) {
      if (rawArgv.length !== 1) {
        deps.io.error(`Usage: ${cmd} --help`);
        return 1;
      }
      printHelp(deps.io.log, options);
      return 0;
    }

    if (parsed.initConfig) {
      if (parsed.printCommand || parsed.args.length > 0) {
        deps.io.error(`Usage: ${cmd} --init-config [--global]`);
        return 1;
      }
      deps.config.init(parsed.global);
      return 0;
    }

    if (parsed.list) {
      if (parsed.printCommand || parsed.args.length > 0) {
        deps.io.error(`Usage: ${cmd} --list`);
        return 1;
      }
      const scriptsMap = packageName
        ? scopeToPackage(deps.workspace.collectScripts(), packageName)
        : deps.workspace.collectScripts();
      printScriptList(scriptsMap, deps);
      return 0;
    }

    if (parsed.global) {
      deps.io.error(`Usage: ${cmd} --init-config [--global]`);
      return 1;
    }

    const config = deps.config.load();
    const pickerMode = deps.config.getPickerMode(config);
    const pm = deps.workspace.detectPm();
    const query = argv[0] ?? "";
    const extra = argv.slice(1);

    const scriptsMap = packageName
      ? scopeToPackage(deps.workspace.collectScripts(), packageName)
      : deps.workspace.collectScripts();
    const list = Array.from(scriptsMap.keys());
    const candidates = query ? list.filter((k) => fuzzyMatch(k, query)) : list;

    let selected = "";

    if (query && scriptsMap.has(query)) {
      selected = query;
    } else if (candidates.length === 1) {
      selected = candidates[0] ?? "";
    }

    if (!selected) {
      if (query && candidates.length === 0) {
        if (parsed.printCommand) {
          deps.io.log(formatCommand(pm, [query, ...extra]));
          return 0;
        }
        return forwardToPackageManager(pm, [query, ...extra], deps, "No matching scripts, trying");
      }
      const pickerCandidates = Array.from(scriptsMap, ([key, entry]) => {
        const args = buildRunArgs(pm, entry.filter, entry.script, []);
        return { name: key, description: `Run: ${pm} ${args.join(" ")}` };
      });
      selected = (await deps.picker.pick(pickerCandidates, query, pickerMode)) ?? "";
    }

    if (!selected) return 0;
    if (parsed.printCommand) return printScriptCommand(pm, scriptsMap, selected, extra, deps);
    return deps.runner.execute(pm, scriptsMap, selected, extra);
  } catch (err) {
    if (err instanceof CliExitError) {
      if (!err.silent && err.message) deps.io.error(err.message);
      return err.exitCode;
    }
    deps.io.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}
