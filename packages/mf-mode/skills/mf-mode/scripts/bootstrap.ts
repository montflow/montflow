import { Data, Effect, Stream } from "effect";
import { Crypto } from "effect/Crypto";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export class BootstrapError extends Data.TaggedError("BootstrapError")<{
  readonly message: string;
}> {}

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const encoder = new TextEncoder();

const collectText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

const runCaptured = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  command: ChildProcess.Command,
) =>
  spawner.spawn(command).pipe(
    Effect.flatMap((handle) =>
      Effect.all(
        [collectText(handle.stdout), collectText(handle.stderr), handle.exitCode],
        { concurrency: "unbounded" },
      ),
    ),
    Effect.scoped,
    Effect.map(([stdout, stderr, exitCode]) => ({ stdout, stderr, exitCode })),
  );

export const ensureDependenciesInstalled = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;

  const path = yield* Path;

  const crypto = yield* Crypto;

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const scriptsDirectory = path.dirname(
    yield* path.fromFileUrl(new URL(import.meta.url)),
  );

  const nodeModulesDirectory = path.join(scriptsDirectory, "node_modules");

  const commanderPackagePath = path.join(
    nodeModulesDirectory,
    "commander",
    "package.json",
  );

  const installKeyPath = path.join(
    nodeModulesDirectory,
    ".poteto-mode-tools-install-key",
  );

  const packageJson = yield* fs.readFile(
    path.join(scriptsDirectory, "package.json"),
  );

  const bunLock = yield* fs.readFile(path.join(scriptsDirectory, "bun.lock"));

  const digest = yield* crypto.digest(
    "SHA-256",
    new Uint8Array([...packageJson, ...encoder.encode("\0"), ...bunLock]),
  );

  const installKey = toHex(digest);

  const hasCommander = yield* fs.exists(commanderPackagePath);

  const hasInstallKey = yield* fs.exists(installKeyPath);

  if (hasCommander && hasInstallKey) {
    const storedKey = yield* fs.readFileString(installKeyPath);

    if (storedKey.trim() === installKey) {
      return;
    }
  }

  const install = yield* runCaptured(
    spawner,
    ChildProcess.make(process.execPath, ["install", "--frozen-lockfile"], {
      cwd: scriptsDirectory,
    }),
  );

  if (install.exitCode !== 0) {
    yield* Effect.sync(() => {
      process.stdout.write(install.stdout);
      process.stderr.write(install.stderr);
    });

    return yield* new BootstrapError({
      message: `bun install --frozen-lockfile exited with status ${install.exitCode}`,
    });
  }

  const commanderInstalled = yield* fs.exists(commanderPackagePath);

  if (!commanderInstalled) {
    return yield* new BootstrapError({
      message:
        "bun install --frozen-lockfile completed without installing commander",
    });
  }

  yield* fs.writeFileString(installKeyPath, `${installKey}\n`);

  const restarted = yield* spawner
    .spawn(
      ChildProcess.make(process.execPath, process.argv.slice(1), {
        cwd: process.cwd(),
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      }),
    )
    .pipe(
      Effect.flatMap((handle) => handle.exitCode),
      Effect.scoped,
    );

  process.exit(restarted);
});
