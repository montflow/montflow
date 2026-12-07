import { Effect, Layer, Schema, Sink, Stdio } from "effect";
import { describe, expect, it } from "@effect/vitest";
import { GitHubReaderService } from "../github.ts";
import { main, parseArgs } from "../cli.ts";
import { fakeReader, passingCheck } from "../fakes.test-helper.ts";
import { renderJson, renderPretty } from "../render.ts";
import type { GitHubReader, WatcherVerdict } from "../types.ts";
import { parsePrNumber } from "../types.ts";

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const silentIo = { stdout: () => {}, stderr: () => {} };

/** Runs `main` with a fake reader and captures what it writes. */
const runMain = Effect.fn("cli.test.runMain")(function* (
  argv: readonly string[],
  reader: GitHubReader
) {
  const stdout: string[] = [];
  const stderr: string[] = [];

  const stdio = Stdio.layerTest({
    stdout: () =>
      Sink.forEach((chunk) =>
        Effect.sync(() => {
          stdout.push(String(chunk));
        })
      ),
    stderr: () =>
      Sink.forEach((chunk) =>
        Effect.sync(() => {
          stderr.push(String(chunk));
        })
      ),
  });

  const code = yield* main(argv).pipe(
    Effect.provide(
      Layer.merge(Layer.succeed(GitHubReaderService, reader), stdio)
    )
  );

  return { code, stdout, stderr };
});

describe("parseArgs", () => {
  it("uses the specified defaults", () => {
    expect(parseArgs([], silentIo)).toMatchObject({
      owner: null,
      repo: null,
      pr: null,
      mode: "single",
      stackPrs: [],
      statusOnly: false,
      pretty: false,
      polling: {
        interval: 60,
        sweepInterval: 300,
        timeout: 0,
        maxQueryErrors: 5,
        allowDraft: false,
      },
    });
  });

  it("parses a frozen queued stack bottom-to-top", () => {
    const parsed = parseArgs(
      [
        "--queued-stack",
        "--stack-prs",
        "#10, 11,#12",
        "--interval",
        "2.5",
        "--sweep-interval",
        "30",
        "--timeout",
        "0",
        "--max-query-errors",
        "3",
        "--allow-draft",
        "--pretty",
      ],
      silentIo
    );

    expect(parsed.mode).toBe("queued-stack");
    expect(parsed.stackPrs.map(Number)).toEqual([10, 11, 12]);
    expect(parsed.polling).toEqual({
      interval: 2.5,
      sweepInterval: 30,
      timeout: 0,
      maxQueryErrors: 3,
      allowDraft: true,
    });
    expect(parsed.pretty).toBe(true);
  });

  it.effect("rejects every invalid mode and numeric shape as usage", () =>
    Effect.gen(function* () {
      const invalid = [
        ["--unknown"],
        ["--interval", "0"],
        ["--sweep-interval", "-1"],
        ["--timeout", "-1"],
        ["--max-query-errors", "1.5"],
        ["--stack", "--queued-stack"],
        ["--stack-prs", "1,2"],
        ["--queued-stack", "--stack-prs", "1,1"],
      ];

      for (const argv of invalid) {
        const result = yield* runMain(argv, fakeReader());
        expect(result.code).toBe(64);
        expect(result.stdout).toEqual([]);
        expect(result.stderr.join("")).toContain("error:");
      }
    })
  );
});

describe("rendering", () => {
  const context = {
    owner: "owner",
    repo: "repo",
    number: parsePrNumber(1),
  };

  const status = {
    schemaVersion: 1,
    sequence: 1,
    observedAt: "2026-07-26T00:00:00.000Z",
    mode: "single",
    kind: "STATUS",
    terminal: true,
    exitCode: 0,
    reason: "status-only",
    rows: [
      {
        kind: "merged",
        context,
        facts: {
          context,
          mergeable: "MERGEABLE",
          mergeStateStatus: "CLEAN",
          reviewDecision: "APPROVED",
          headRefOid: "head",
          headRefName: "feature",
          baseRefName: "main",
          state: "MERGED",
          mergedAt: "now",
          isDraft: false,
        },
      },
    ],
  } satisfies WatcherVerdict;

  it("emits compact valid JSON by default", () => {
    const rendered = renderJson(status);
    expect(rendered.endsWith("\n")).toBe(true);
    expect(decodeJson(rendered)).toEqual(status);
  });

  it("renders the Markdown table from the same verdict only", () => {
    const rendered = renderPretty(status);
    expect(rendered).toContain("| PR | CI | Review | Merge |");
    expect(rendered).toContain(
      "| [#1](https://github.com/owner/repo/pull/1) | — | — | ✅ merged |"
    );
  });
});

describe("main", () => {
  it.effect("returns EX_USAGE 64 and writes usage errors only to stderr", () =>
    Effect.gen(function* () {
      const result = yield* runMain(["--interval", "0"], fakeReader());
      expect(result.code).toBe(64);
      expect(result.stdout).toEqual([]);
      expect(result.stderr.join("")).toContain(
        "option '--interval <seconds>' argument '0' is invalid"
      );
    })
  );

  it.effect("bypasses the queue machine for queued-stack status-only", () =>
    Effect.gen(function* () {
      const result = yield* runMain(
        [
          "--owner",
          "owner",
          "--repo",
          "repo",
          "--queued-stack",
          "--stack-prs",
          "1",
          "--status-only",
        ],
        fakeReader()
      );

      expect(result.code).toBe(0);
      expect(result.stdout).toHaveLength(1);
      expect(decodeJson(result.stdout[0])).toMatchObject({
        kind: "STATUS",
        terminal: true,
        exitCode: 0,
        mode: "queued-stack",
      });
      expect(result.stdout[0]).not.toContain('"kind":"QUEUE"');
    })
  );

  it.effect("returns exit 4 for a hidden GitHub-side CI refusal", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        facts: { mergeStateStatus: "BLOCKED" },
        fastPath: { kind: "checks", checks: [passingCheck()] },
        commitRollups: [{ oid: "head", state: "FAILURE" }],
      });

      const result = yield* runMain(
        ["--owner", "owner", "--repo", "repo", "--pr", "1"],
        reader
      );

      expect(result.code).toBe(4);
      expect(result.stdout).toHaveLength(1);
      expect(decodeJson(result.stdout[0])).toMatchObject({
        kind: "BLOCKER",
        exitCode: 4,
        blocker: {
          kind: "failing-checks",
          ci: { kind: "ci-github-rejected" },
        },
      });
    })
  );

  it.effect("shows help without touching the reader", () =>
    Effect.gen(function* () {
      const reader = fakeReader();
      const result = yield* runMain(["--help"], reader);

      expect(result.code).toBe(0);
      expect(result.stdout.join("")).toContain("JSON (NDJSON while polling)");
      expect(reader.calls).toEqual([]);
    })
  );
});
