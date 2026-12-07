import { NodeServices } from "@effect/platform-node";
import { Effect, Stream } from "effect";
import { FileSystem } from "effect/FileSystem";
import { Stdio } from "effect/Stdio";
import { killGroup } from "./kill.ts";

const [pid, ...dirs] = process.argv.slice(2);

const main = Effect.gen(function* () {
  const fs = yield* FileSystem;
  const stdio = yield* Stdio;

  const input = yield* Stream.decodeText(stdio.stdin).pipe(
    Stream.mkString,
    Effect.catch(() => Effect.succeed("")),
  );

  const running = !input.includes("exited");

  const groupOutlivesWorker = process.platform !== "win32";

  if (running || groupOutlivesWorker) yield* killGroup(Number(pid));

  for (const dir of dirs) yield* fs.remove(dir, { recursive: true, force: true });
});

await main.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
