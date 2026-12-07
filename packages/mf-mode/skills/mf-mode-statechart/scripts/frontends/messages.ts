import { isString, type Message, type Part } from "../ir.ts";
import { linesOf, parseState } from "./dot.ts";

const START = /@!@!@STARTMSG (\d+):(\d+) @!@!@$/;

const END = /^@!@!@ENDMSG \d+ @!@!@$/;

const isCutMarker = (lastLine: string) => lastLine.startsWith("@!@!@");

function cutMessage(open: Message[]) {
  for (let i = open.length - 1; i > 0 && !open[i].body.length; i--) open[i - 1].body.pop();

  return open[0]?.body.length ? open[0] : undefined;
}

// Flags the final line so the reader can tell a cut-off tail from a complete line.
function* flagLast(lines: Iterable<string>): Generator<{ line: string; last: boolean }> {
  let previous: string | undefined;

  for (const line of lines) {
    if (previous !== undefined) yield { line: previous, last: false };
    previous = line;
  }

  if (previous !== undefined) yield { line: previous, last: true };
}

export function* readMessages(tlcOut: string | Iterable<string>): Generator<Part> {
  const open: Message[] = [];

  for (const { line, last } of flagLast(linesOf(tlcOut))) {
    if (last && (!line || isCutMarker(line))) break;
    const start = START.exec(line);

    if (start) {
      const message: Message = { code: Number(start[1]), level: Number(start[2]), body: [] };

      if (start.index) message.beforeMarker = line.slice(0, start.index);
      open.at(-1)?.body.push(message);
      open.push(message);
    } else if (END.test(line)) {
      const done = open.pop();

      if (done && !open.length) yield done;
    } else if (open.length) open[open.length - 1].body.push(line);
    else yield line;
  }

  const cut = cutMessage(open);

  if (cut) yield cut;
}

export const textOf = ({ body }: Message) =>
  body.filter((part) => isString(part)).join("\n");

export const actionOf = (m: Message) =>
  /^\d+: (?:Back to state: )?<([^\s>]+)/.exec(textOf(m))?.[1];

export const messageState = (m: Message) => {
  const lines = textOf(m).split("\n");
  const body: string[] = [];

  for (let i = 1; i < lines.length && lines[i].trim(); i++) body.push(lines[i]);

  return parseState(body.join("\n"));
};
