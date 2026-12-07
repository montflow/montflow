#!/usr/bin/env node
import { NodeServices } from "@effect/platform-node";
import { Cause, Effect, Fiber, Stream } from "effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { killGroup } from "./kill.ts";
import { detailOf, messageOf } from "./run.ts";

const USAGE = `Usage: statechart SPEC.tla [--config FILE] [--view FILE] [--out DIR]

Checks SPEC.tla with TLC and draws its state graph as Mermaid. Above 500 states, the chart
draws only the paths to the rules that break, and with no rule broken there is no chart.mmd.
  --config FILE  TLC config. Default: SPEC.cfg beside the spec.
  --view FILE    A module that exports state(vars) and, if you want, step(action, from, to),
                 group(vars), colors, and title. state() returns a string for a flat chart, an
                 array for parent states, or an object for regions. Default: each state's values.
                 colors gives each group blue, orange, purple, yellow, teal, tan, or pink.
  --out DIR      Where to write report.md, chart.mmd, tlc.out, and tlc-RULE.out for each
                 property that breaks and each rule that breaks off the chart. The folder must
                 be new or empty. Default: SPEC-chart.
Exit code: TLC's own on the config as written: 0 when every rule holds, 1 when a rule breaks,
and 2 when TLC stops with an error, a signal kills the check, or the command cannot run. 130 or
143 when SIGINT or SIGTERM stops the check. Only exits 0 and 1 write output.`;

type Stopper = "SIGINT" | "SIGTERM";

const SIGNAL_NUMBER = { SIGINT: 2, SIGTERM: 15 } as const;

// Registered once for the whole run, so a signal during cleanup is recorded too.
let stop: Stopper | undefined;

let wake: (() => void) | undefined;

for (const name of ["SIGINT", "SIGTERM"] as const)
  process.on(name, () => {
    stop ??= name;
    wake?.();
  });

const stopped = Effect.callback<void>((resume) => {
  if (stop) resume(Effect.void);
  else wake = () => resume(Effect.void);
});

type Flags = { config?: string; view?: string; out?: string };

const unknownOption = (name: string) =>
  `Unknown option '${name}'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- "${name}"`;

const parseArgv = (argv: string[]) => {
  const flags: Flags = {};
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? "";

    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }

    const match = /^--(config|view|out)(?:=([\s\S]*))?$/.exec(token);

    if (!match) {
      const at = token.indexOf("=");

      return { error: unknownOption(at === -1 ? token : token.slice(0, at)) };
    }

    // SAFETY: the pattern above matches only config, view, or out, which are the Flags keys.
    const [, group = "", inline] = match;
    // SAFETY: the pattern matches only config, view, or out, which are the Flags keys.
    const name = group as keyof Flags;

    if (inline !== undefined) {
      flags[name] = inline;
      continue;
    }

    const next = argv[i + 1];

    if (next === undefined) return { error: `Option '--${name} <value>' argument missing` };

    if (next.startsWith("-") && next !== "-")
      return {
        error:
        `Option '--${name}' argument is ambiguous.\nDid you forget to specify the option argument for '--${name}'?\nTo specify an option argument starting with a dash use '--${name}=-XYZ'.`,
      };

    flags[name] = next;
    i++;
  }

  return { flags, positionals };
};

const signalOf = (error: PlatformError) =>
  /signal: '([^']+)'/.exec(messageOf(error))?.[1];

type Outcome = { readonly code?: number | undefined; readonly signal?: string | undefined };

const outFolder = (out: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;

    const listing = yield* fs.readDirectory(out).pipe(
      Effect.flatMap((entries) =>
        fs.realPath(out).pipe(Effect.map((dest) => ({ entries, dest }))),
      ),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)),
      Effect.catch((error) =>
        Effect.fail(
          new Error(
            `${out} cannot be the output folder. ${detailOf(error)}. Pass --out with a new folder.`,
            { cause: error },
          ),
        ),
      ),
    );

    if (listing) return listing;

    const isLink = yield* fs.readLink(out).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    );

    if (isLink)
      return yield* Effect.fail(
        new Error(
          `${out} cannot be the output folder. It is a broken link. Pass --out with a new folder.`,
        ),
      );

    return { entries: new Array<string>(), dest: path.resolve(out) };
  });

const statechart = (specFile: string, flags: Flags) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const configFile = flags.config ?? specFile.replace(/\.tla$/, ".cfg");

    if (!(yield* fs.exists(configFile)))
      yield* Effect.fail(
        new Error(`Cannot find the TLC config ${configFile}. Pass --config FILE.`),
      );
    const out = flags.out ?? specFile.replace(/\.tla$/, "-chart");
    const { entries, dest } = yield* outFolder(out);

    if (entries.length)
      yield* Effect.fail(
        new Error(
          `${out} is not empty. It has ${entries.toSorted()[0]}. The command writes only to a new or empty folder. Pass --out with a new folder.`,
        ),
      );

    let base = path.dirname(dest);

    while (!(yield* fs.exists(base))) base = path.dirname(base);

    const stage = yield* fs.makeTempDirectory({
      directory: base,
      prefix: `.${path.basename(dest)}.statechart-`,
    });

    const done = path.join(stage, "done");
    let tmp: string | undefined;
    let janitor: ChildProcessSpawner.ChildProcessHandle | undefined;

    const removeDirs = Effect.gen(function* () {
      yield* fs.remove(stage, { recursive: true, force: true });

      if (tmp) yield* fs.remove(tmp, { recursive: true, force: true });
    }).pipe(Effect.orDie);

    const killJanitor = Effect.suspend(() =>
      janitor ? janitor.kill({ killSignal: "SIGKILL" }).pipe(Effect.ignore({ log: "Debug", message: "janitor already exited" })) : Effect.void,
    );

    const run = Effect.gen(function* () {
      const scratch = yield* fs.makeTempDirectory({ prefix: "statechart-" });
      tmp = scratch;

      const runtime = process.versions.deno
        ? [
            "run",
            "--quiet",
            "--no-prompt",
            "--allow-read",
            "--allow-write",
            "--allow-run",
            "--allow-env",
          ]
        : process.execArgv;

      const worker = yield* spawner.spawn(
        ChildProcess.make(
          process.execPath,
          [
            ...runtime,
            path.join(import.meta.dirname, "worker.ts"),
            stage,
            specFile,
            configFile,
            ...(flags.view ? [flags.view] : []),
          ],
          {
            detached: true,
            stdin: "ignore",
            stdout: "inherit",
            stderr: "inherit",
            env: { TMPDIR: scratch, TEMP: scratch, TMP: scratch },
            extendEnv: true,
          },
        ),
      );

      const watchdog = yield* spawner.spawn(
        ChildProcess.make(
          process.execPath,
          [
            ...runtime,
            path.join(import.meta.dirname, "janitor.ts"),
            String(worker.pid),
            stage,
            scratch,
          ],
          { detached: true, stdin: "pipe", stdout: "ignore", stderr: "ignore" },
        ),
      );

      janitor = watchdog;

      const notifyJanitor = Stream.run(
        Stream.make(new TextEncoder().encode("exited\n")),
        watchdog.stdin,
      ).pipe(Effect.ignore({ log: "Debug", message: "janitor is not listening" }));

      const exited = yield* Effect.forkChild(
        worker.exitCode.pipe(
          Effect.map((code): Outcome => ({ code: Number(code) })),
          Effect.catch((error) => Effect.succeed<Outcome>({ signal: signalOf(error) })),
          Effect.tap(() => notifyJanitor),
        ),
      );

      yield* stopped.pipe(Effect.raceFirst(Fiber.join(exited)));
      const running = yield* worker.isRunning;
      const groupOutlivesWorker = process.platform !== "win32";

      if (running || groupOutlivesWorker) yield* killGroup(Number(worker.pid));
      const outcome = yield* Fiber.join(exited);
      const verdict = outcome.code ?? 2;

      if (stop) {
        console.error(`${stop} stopped the check, so the command wrote nothing.`);

        return 128 + SIGNAL_NUMBER[stop];
      }

      if (outcome.signal) {
        console.error(`${outcome.signal} killed the check, so the command wrote nothing.`);

        return 2;
      }

      if ((verdict === 0 || verdict === 1) && (yield* fs.exists(done))) {
        yield* fs.makeDirectory(path.dirname(dest), { recursive: true });

        yield* fs.rename(done, dest).pipe(
          Effect.catch((error) =>
            fs.readDirectory(dest).pipe(
              Effect.catch(() => Effect.fail(error)),
              Effect.flatMap((names) =>
                Effect.fail(
                  new Error(
                    `${path.join(out, names.toSorted()[0] ?? "")} appeared while the check ran, so the command wrote nothing. Pass --out with a new folder.`,
                    { cause: error },
                  ),
                ),
              ),
            ),
          ),
        );

        const report = yield* fs.readFile(path.join(dest, "report.md"));
        process.stdout.write(report);
        console.log(`\nWrote ${out}`);

        return verdict;
      }

      return 2;
    });

    return yield* run.pipe(
      Effect.ensuring(removeDirs),
      Effect.ensuring(killJanitor),
      Effect.scoped,
    );
  });

const main = Effect.gen(function* () {
  const parsed = parseArgv(process.argv.slice(2));

  if ("error" in parsed) {
    console.error(`${parsed.error}\n\n${USAGE}`);

    return 2;
  }

  const { flags, positionals } = parsed;

  if (positionals.length !== 1) {
    console.error(`Give one SPEC.tla.\n\n${USAGE}`);

    return 2;
  }

  return yield* statechart(positionals[0] ?? "", flags).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        console.error(messageOf(Cause.squash(cause)));

        return 2;
      }),
    ),
  );
}).pipe(Effect.provide(NodeServices.layer));

main.pipe(Effect.runPromise).then((code) => process.exit(code));
