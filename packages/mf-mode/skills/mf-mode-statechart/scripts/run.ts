import { Config, Effect, Option, Predicate, Stream } from "effect";
import type { PlatformError } from "effect/PlatformError";
import { Crypto } from "effect/Crypto";
import { FileSystem } from "effect/FileSystem";
import { toStringUnknown } from "effect/Inspectable";
import { Path } from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { boundRun, chartRun, configText } from "./backends/cfg.ts";
import { plainText } from "./backends/plain-text.ts";
import { readConfig } from "./frontends/config.ts";
import { parseDot, splitLines } from "./frontends/dot.ts";
import { readCounterexample, readMarks } from "./frontends/marks.ts";
import { readMessages } from "./frontends/messages.ts";
import { initialOnlyProperties, readChecks, readSany, readSpec } from "./frontends/spec.ts";
import { readTrace } from "./frontends/trace.ts";
import { type Break, readVerdict } from "./frontends/verdict.ts";
import {
  type Bug,
  CHART_STATES,
  type ConfigSection,
  hasSection,
  type Lasso,
  LEVEL,
  type Mark,
  must,
  type Outcome,
  type Output,
  type Part,
  type Property,
  RERUN_STATES,
  type Rule,
  ruleKey,
  type Stop,
  stateRules,
  type Trace,
  type Verdict,
} from "./ir.ts";
import { addPast, deadEnds, finder, lasso, mark } from "./passes/annotate.ts";
import { pathGraph } from "./passes/paths.ts";

const TLC_TOOL =
  "http:tla2tools[url=https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar,checksum=sha256:936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88]@1.7.4";

const JAVA_TOOL = "java@temurin-25";

export const PINNED_FLAGS = ["-workers", "1", "-fp", "0", "-lncheck", "final"];

const SANY_ERRORS = /^\*\*\* ?(?:Errors|Abort messages|Parse Error)/m;

const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });

const text = (bytes: Uint8Array) => utf8.decode(bytes);

const EMPTY = new Uint8Array(0);

const bytesOf = (chunks: ReadonlyArray<Uint8Array>) => {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;

  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }

  return out;
};

const collect = (stream: Stream.Stream<Uint8Array, PlatformError>) =>
  Stream.runCollect(stream).pipe(Effect.map(bytesOf));

const readLines = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;

    return splitLines(text(yield* fs.readFile(file)));
  });

type ChildResult = {
  status: number | null;
  stdout: Uint8Array;
  stderr: Uint8Array;
  error: string | undefined;
};

type FileResult = ChildResult & { output: Output };

const runChild = (
  file: string,
  args: string[],
  options: { cwd: string; env?: Record<string, string> | undefined },
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    return yield* Effect.gen(function* () {
        const child = yield* spawner.spawn(
          ChildProcess.make(file, args, {
            ...options,
            extendEnv: true,
            // Stay in the worker's process group, as node's spawn does, so the group kill reaches TLC.
            detached: false,
            stdin: "ignore",
            windowsHide: true,
          }),
        );

        const [stdout, stderr, status] = yield* Effect.all(
          [
            collect(child.stdout),
            collect(child.stderr),
            child.exitCode.pipe(
              Effect.map((code): number | null => Number(code)),
              Effect.catch(() => Effect.succeed(null)),
            ),
          ],
          { concurrency: "unbounded" },
        );

        return { status, stdout, stderr, error: undefined } satisfies ChildResult;
      }).pipe(
      Effect.scoped,
      Effect.catch((error) =>
        Effect.succeed({
          status: null,
          stdout: EMPTY,
          stderr: EMPTY,
          error: detailOf(error),
        } satisfies ChildResult),
      ),
    );
  });

const runCapture = (
  file: string,
  args: string[],
  options: { cwd: string; env?: Record<string, string> | undefined },
) =>
  runChild(file, args, options).pipe(
    Effect.map((r): FileResult => ({ ...r, output: [r.stdout, r.stderr] })),
  );

// The node error under a PlatformError, so messages keep their original text.
export const detailOf = (error: PlatformError) => messageOf(error.reason.cause ?? error);

export const messageOf = <E>(error: E) =>
  Predicate.hasProperty(error, "message") && Predicate.isString(error.message)
    ? error.message
    : toStringUnknown(error);

function* outputLines(output: Output) {
  let rest: Uint8Array = EMPTY;

  for (const part of output) {
    const buf = rest.length ? bytesOf([rest, part]) : part;
    const cut = buf.lastIndexOf(10);

    if (cut === -1) {
      rest = buf;
      continue;
    }

    yield* splitLines(utf8.decode(buf.subarray(0, cut)));
    rest = buf.subarray(cut + 1);
  }

  yield* splitLines(utf8.decode(rest));
}

const messagesOf = (output: Output): Iterable<Part> => ({
  [Symbol.iterator]: () => readMessages(outputLines(output)),
});

const stopOf = (r: FileResult): Stop => {
  const errors: Part[] = [];

  for (const m of r.error ? [] : messagesOf(r.output))
    if (
      !Predicate.isString(m) &&
      (m.level === LEVEL.ERROR ||
        m.level === LEVEL.TLCBUG ||
        (errors.length && m.level === LEVEL.STATE))
    )
      errors.push(m);

  if (!errors.length) return { status: r.status, message: tail(r) };

  return { status: r.status, message: firstLines([...plainText(errors)].join("")) };
};

const exitClass = (status: number | null): 0 | 1 | 2 =>
  status === 0 ? 0 : status === 11 || status === 12 || status === 13 ? 1 : 2;

const tail = (r: FileResult) => {
  if (r.error) return r.error;
  const kept: string[] = [];
  let size = 0;

  for (const chunk of plainText(messagesOf(r.output))) {
    kept.push(chunk);
    size += chunk.length;

    while (size - (kept[0] ?? "").length >= 1 << 28) size -= (kept.shift() ?? "").length;
  }

  return kept.join("").trim().split("\n").slice(-30).join("\n");
};

const firstLines = (output: string) => {
  const lines = output.trim().split("\n");

  if (lines.length > 40) lines.splice(40, Infinity, `... ${lines.length - 40} more lines`);

  return lines.join("\n");
};

const sanyErrors = (r: FileResult) => {
  if (r.error) return undefined;
  const found = [...plainText(messagesOf(r.output))].join("");
  const at = found.search(SANY_ERRORS);

  return at === -1 ? undefined : firstLines(found.slice(at));
};

const names = (rules: Rule[], kind: Rule["kind"]) => {
  const found: string[] = [];

  for (const rule of rules) if (rule.kind === kind) found.push(rule.name);

  return found;
};

const brokenRule = (rules: Rule[], broke: Break) => {
  if (broke.kind === "temporal") return undefined;

  for (const rule of rules)
    if (rule.kind === broke.kind && (broke.kind === "deadlock" || rule.name === broke.name))
      return rule;

  if (broke.kind === "invariant")
    for (const rule of rules) if (rule.kind === "property" && rule.name === broke.name) return rule;

  return undefined;
};

function* only(marks: Iterable<Mark>, rules: Set<string>) {
  for (const { values, broken } of marks) {
    const kept: string[] = [];

    for (const name of broken) if (rules.has(name)) kept.push(name);

    if (kept.length) yield { values, broken: kept };
  }
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const optional = (value: Option.Option<string>) => Option.getOrUndefined(value);

const mise = (cwd: string, ...args: string[]) =>
  runChild("mise", args, { cwd, env: { MISE_CEILING_PATHS: cwd } });

const findTlc = (cwd: string) =>
  Effect.gen(function* () {
    const path = yield* Path;
    const tla2tools = optional(yield* Config.option(Config.String("TLA2TOOLS")));
    const javaOverride = optional(yield* Config.option(Config.String("JAVA")));

    if (tla2tools) return { jar: tla2tools, java: javaOverride || "java" };

    const where = Effect.all(
      [mise(cwd, "where", TLC_TOOL), mise(cwd, "which", "java", "--tool", JAVA_TOOL)],
      { concurrency: "unbounded" },
    );

    let found = yield* where;

    if (found.some((r) => r.status !== 0)) {
      const r = yield* mise(cwd, "install", JAVA_TOOL, TLC_TOOL);

      if (r.status !== 0)
        yield* Effect.fail(
          new Error(
            `Cannot find TLC: mise install failed: ${r.error ?? text(r.stderr).trim()}\nOr set TLA2TOOLS to the path of tla2tools.jar, and JAVA to a java binary (Java 11 or later).`,
          ),
        );
      found = yield* where;
    }

    return {
      jar: path.join(text(found[0].stdout).trim(), "tla2tools.jar"),
      java: javaOverride || text(found[1].stdout).trim(),
    };
  });

export const check = (specFile: string, configFile: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const crypto = yield* Crypto;
    const cfg = readConfig({ file: configFile, text: text(yield* fs.readFile(configFile)) });
    const checks = readChecks({ configFile, config: cfg });
    const folder = path.dirname(path.resolve(specFile));
    const dir = yield* fs.makeTempDirectory({ prefix: "statechart-" });

    const body = Effect.gen(function* () {
      const tlc = yield* findTlc(dir);

      const config = (name: string, sections: ConfigSection[], extra: string[]) =>
        Effect.gen(function* () {
          yield* fs.writeFileString(path.join(dir, `${name}.cfg`), configText(sections, extra));

          return [`-metadir`, path.join(dir, `meta-${name}`), "-config", path.join(dir, `${name}.cfg`)];
        });

      const runJava = (name: string, main: string, args: string[], jvm: string[] = []) =>
        Effect.gen(function* () {
          const tmp = path.join(dir, `tmp-${name}`);
          yield* fs.makeDirectory(tmp);

          return yield* runCapture(
            tlc.java,
            [
              `-Djava.io.tmpdir=${tmp}`,
              `-DTLA-Library=${folder}`,
              "-Dstdout.encoding=UTF-8",
              "-Dstderr.encoding=UTF-8",
              ...jvm,
              "-cp",
              tlc.jar,
              main,
              ...args,
            ],
            {
              cwd: dir,
              env: process.platform === "darwin" ? undefined : { LC_ALL: "C.UTF-8" },
            },
          );
        });

      const xml = yield* runJava(
        "sany",
        "tla2sany.xml.XMLExporter",
        ["-o", "-I", folder, path.resolve(specFile)],
        ["-XX:TieredStopAtLevel=1"],
      );

      if (xml.status !== 0) {
        const errors = xml.error
          ? undefined
          : sanyErrors(
              yield* runJava(
                "sany-errors",
                "tla2sany.SANY",
                [path.resolve(specFile)],
                ["-XX:TieredStopAtLevel=1"],
              ),
            );

        yield* Effect.fail(
          new Error(
            `SANY could not read ${specFile} (exit ${xml.status}):\n${errors ?? tail(xml)}`,
          ),
        );
      }

      const sany = readSany(text(xml.stdout));
      const module = path.basename(specFile, ".tla");
      const spec = { ...readSpec({ module, sany, checks }), folder };
      const rules = stateRules(spec);
      const all = [...rules];

      for (const name of spec.properties) all.push({ kind: "property", name });
      const verdicts = new Map<string, Verdict>();

      const decide = (rule: Rule, outcome: Outcome, r?: FileResult) =>
        verdicts.set(ruleKey(rule), { rule, outcome, messages: r && messagesOf(r.output) });

      const judge = Effect.gen(function* () {
        const groups = [all];
        let first: FileResult | undefined;
        let stop: Stop | undefined;
        const states = { distinct: 0, initial: 0, complete: false, cut: false };

        for (let k = 1; groups.length; ) {
          const group: Rule[] = [];

          for (const rule of groups[0] ?? []) if (!verdicts.has(ruleKey(rule))) group.push(rule);

          if (first && !group.length) {
            groups.shift();
            continue;
          }

          const name = `verdict-${k++}`;
          const extra: string[] = [];
          const invariants = names(group, "invariant");
          const properties = names(group, "property");

          if (invariants.length) extra.push(`INVARIANT ${invariants.join(" ")}`);

          if (properties.length) extra.push(`PROPERTY ${properties.join(" ")}`);
          const bounded = first !== undefined && !states.complete;

          if (bounded) extra.push("CONSTRAINT ChartBound");

          const r = yield* runJava(name, "tlc2.TLC", [
            "-tool",
            ...PINNED_FLAGS,
            ...(names(group, "deadlock").length ? [] : ["-deadlock"]),
            ...(yield* config(name, spec.written, extra)),
            bounded ? "ChartBound" : spec.module,
          ]);

          first ??= r;
          const { broke, distinct, initial } = readVerdict(messagesOf(r.output));
          states.distinct = Math.max(states.distinct, distinct);
          states.initial = Math.max(states.initial, initial);
          const hit = broke && brokenRule(group, broke);
          const cut = bounded && distinct >= RERUN_STATES;

          if (exitClass(r.status) === 2) {
            stop = stopOf(r);
            break;
          } else if (hit) decide(hit, "broken", r);
          else if (cut && (r.status === 0 || broke?.kind === "temporal")) {
            states.cut = true;

            for (const rule of group) decide(rule, "not checked");
          } else if (r.status === 0) {
            states.complete = true;

            for (const rule of group) decide(rule, "holds");
          } else if (broke && properties.length) {
            if (broke.kind === "temporal") {
              states.complete = true;

              for (const rule of group) if (rule.kind !== "property") decide(rule, "holds");
            }

            const pending: Rule[][] = [];
            const rest: Rule[] = [];

            for (const rule of group)
              if (rule.kind === "property") pending.push([rule]);
              else if (!verdicts.has(ruleKey(rule))) rest.push(rule);

            const lone = pending[0]?.[0];

            if (pending.length === 1 && lone) decide(lone, "broken", r);
            else groups.splice(0, 1, rest, ...pending);
          } else
            yield* Effect.fail(
              new Error(
                `TLC exited ${r.status} on ${specFile}, but its output names no rule that broke:\n${tail(r)}`,
              ),
            );
        }

        for (const rule of all) if (!verdicts.has(ruleKey(rule))) decide(rule, "not checked");

        return { first: first!, stop, states };
      });

      yield* fs.writeFileString(path.join(dir, "ChartBound.tla"), boundRun(spec.module));
      const judged = yield* judge;
      const exit = exitClass(judged.first.status);

      const failed = (r: FileResult) =>
        new Error(`TLC could not check ${specFile} (exit ${r.status}):\n${stopOf(r).message}`);

      const initialOnly = initialOnlyProperties(sany, spec);

      const propertiesWith = (bugOf: (trace: Trace) => Lasso | undefined) => {
        const properties: Property[] = [];

        for (const rule of all) {
          if (rule.kind !== "property") continue;
          const v = must(verdicts, ruleKey(rule));
          properties.push({
            ...v,
            bug: v.outcome === "broken" && v.messages ? bugOf(readTrace(v.messages)) : undefined,
            initialOnly: initialOnly.has(rule.name),
          });
        }

        return properties;
      };

      if (exit === 2) yield* Effect.fail(failed(judged.first));
      const checked: Verdict[] = [];

      for (const rule of rules) checked.push(must(verdicts, ruleKey(rule)));

      const common = {
        spec,
        exit,
        stop: judged.stop,
        states: judged.states,
        messages: messagesOf(judged.first.output),
        rules: checked,
      };

      if (judged.states.distinct <= CHART_STATES) {
        const tag = `chart-${hex(yield* crypto.randomBytes(16))}`;
        yield* fs.writeFileString(path.join(dir, "ChartRun.tla"), chartRun(spec, tag));

        const drawn = yield* runJava("ChartRun", "tlc2.TLC", [
          "-tool",
          ...PINNED_FLAGS,
          "-deadlock",
          ...(yield* config("ChartRun", spec.written, ["INVARIANT ChartMark", "CONSTRAINT ChartBudget"])),
          "-dump",
          "dot,actionlabels",
          path.join(dir, "graph"),
          "ChartRun",
        ]);

        const file = path.join(dir, "graph.dot");

        if (!(yield* fs.exists(file))) yield* Effect.fail(failed(drawn));

        if (readVerdict(messagesOf(drawn.output)).distinct <= CHART_STATES) {
          const graph = parseDot(yield* readLines(file));
          const find = finder(graph, spec.variables);
          const drawing = drawn.status === 0 ? undefined : { status: drawn.status };
          const broken = new Set<string>();

          for (const { rule, outcome } of verdicts.values())
            if (rule.kind === "invariant" && outcome === "broken") broken.add(rule.name);

          const marks = only(
            readMarks(readMessages(splitLines(text(drawn.stdout))), tag),
            broken,
          );

          const past = mark(graph, marks, spec.variables, rules, find);
          const excludes = hasSection(spec, "ACTION_CONSTRAINT");

          for (const rule of rules) {
            const { outcome, messages } = must(verdicts, ruleKey(rule));

            if (
              rule.kind === "deadlock" &&
              outcome === "broken" &&
              !drawing &&
              !hasSection(spec, "CONSTRAINT", "ACTION_CONSTRAINT")
            )
              deadEnds(graph, rule);

            if (outcome !== "broken" || !messages) continue;
            const counterexample = readCounterexample(messages);

            if (
              !drawing ||
              lasso(graph, { seq: counterexample, loop: undefined }, spec.variables, find)
            )
              addPast(graph, counterexample, spec.variables, rule, past, excludes, find);
          }

          const properties = propertiesWith((trace) => lasso(graph, trace, spec.variables, find));

          return {
            ...common,
            graph,
            paths: undefined,
            properties,
            drawing,
          };
        }
      }

      const drawn = pathGraph(spec.variables);
      const paths: Bug[] = [];

      for (const rule of rules) {
        const { outcome, messages } = must(verdicts, ruleKey(rule));

        if (outcome === "broken" && messages)
          paths.push(drawn.bug(rule, readCounterexample(messages)));
      }

      return {
        ...common,
        graph: drawn.graph,
        paths,
        properties: propertiesWith(drawn.lasso),
        drawing: undefined,
      };
    });

    return yield* body.pipe(
      Effect.ensuring(fs.remove(dir, { recursive: true, force: true }).pipe(Effect.orDie)),
    );
  });
