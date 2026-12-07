import { Effect } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export const killGroup = (pid: number) =>
  Effect.gen(function* () {
    if (process.platform === "win32") {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      yield* spawner
        .exitCode(
          ChildProcess.make("taskkill", ["/pid", String(pid), "/t", "/f"], {
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
          }),
        )
        .pipe(Effect.ignore({ log: "Debug", message: "taskkill failed" }));

      return;
    }

    yield* Effect.try({
      try: () => process.kill(-pid, "SIGKILL"),
      catch: (error) => error,
    }).pipe(Effect.ignore({ log: "Debug", message: "process group already gone" }));
  });
