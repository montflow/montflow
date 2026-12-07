import { NodeServices } from "@effect/platform-node";
import { Cause, Effect, Predicate } from "effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import { checkView } from "./frontends/view.ts";
import { compile } from "./pipeline.ts";
import { check, messageOf } from "./run.ts";

const [stage = "", specFile = "", configFile = "", viewFile] = process.argv.slice(2);

const encoder = new TextEncoder();

const bytesOf = (parts: Iterable<string | Uint8Array>) => {
  const chunks = [...parts].map((part) => (Predicate.isString(part) ? encoder.encode(part) : part));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0) + 1;
  const out = new Uint8Array(total);
  let at = 0;

  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }

  out.set(encoder.encode("\n"), at);

  return out;
};

const main = Effect.gen(function* () {
  const fs = yield* FileSystem;
  const path = yield* Path;

  const viewModule = viewFile
    ? yield* path.toFileUrl(path.resolve(viewFile)).pipe(
        Effect.flatMap((url) => Effect.promise(() => import(url.href))),
      )
    : {};

  const view = checkView(viewModule);

  const { files, exit } = compile(yield* check(specFile, configFile), view);
  const draft = path.join(stage, "draft");
  yield* fs.makeDirectory(draft);

  for (const [name, parts] of files)
    yield* fs.writeFile(path.join(draft, name), bytesOf(parts), { flag: "wx" });

  yield* fs.rename(draft, path.join(stage, "done"));

  return exit;
});

const program = main.pipe(
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      console.error(messageOf(Cause.squash(cause)));

      return 2;
    }),
  ),
  Effect.provide(NodeServices.layer),
);

program.pipe(Effect.runPromise).then((exit) => process.exit(exit));
