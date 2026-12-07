import { Inspectable, Option, Predicate, Schema } from "effect";
import {
  type CheckedView,
  checked,
  isBoolean,
  isNumber,
  isString,
  JsonText,
  list,
  type Value,
  type Vars,
} from "../ir.ts";

type Json = boolean | number | string | Json[] | { [key: string]: Json };

const projected = new WeakMap<object, Json>();

export const json = (v: Value): Json => {
  if (isBoolean(v) || isNumber(v) || isString(v)) return v;

  if (v.kind === "model") return v.name;
  let j = projected.get(v);

  if (j === undefined) {
    if (v.kind === "interval") {
      const members: Json[] = [];

      for (let k = v.lo; k <= v.hi; k++) members.push(k);
      j = members;
    } else if (v.kind === "set") {
      const members: Json[] = [];

      for (const m of v.members) members.push(json(m));
      j = members;
    } else {
      const fields: [string, Json][] = [];

      for (let i = 0; i < v.keys.length; i++) {
        const k = json(v.keys[i]);
        fields.push([
          isBoolean(k) || isNumber(k) || isString(k) ? String(k) : Schema.encodeSync(JsonText)(k),
          json(v.values[i]),
        ]);
      }

      j = Object.fromEntries(fields);
    }

    projected.set(v, j);
  }

  return j;
};

const projectedVars = new WeakMap<Vars, { [name: string]: Json }>();

const jsonVars = (vars: Vars) => {
  let j = projectedVars.get(vars);

  if (j === undefined) {
    const fields: [string, Json][] = [];

    for (const [name, v] of Object.entries(vars)) fields.push([name, json(v)]);
    j = Object.fromEntries(fields);
    projectedVars.set(vars, j);
  }

  return j;
};

const THEME_COLORS = ["blue", "orange", "purple", "yellow", "teal", "tan", "pink"];

// A view function returns anything, so its result is parsed here, at the boundary, as JSON.
const asJson = <T>(v: T): Schema.Json | undefined =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Schema.Json)(v));

const RawView = Schema.Record(Schema.String, Schema.Unknown);

const isRawView = Schema.is(RawView);

const isPlainObject = (v: unknown): v is object => {
  if (!isRawView(v)) return false;
  const proto = Object.getPrototypeOf(v);

  return proto === Object.prototype || proto === null;
};

const literal = <T>(v: T) =>
  isString(v) ? Schema.encodeSync(JsonText)(v) : Inspectable.toStringUnknown(v);

const isFunction = Predicate.isFunction;

const VIEW_EXPORTS = ["state", "step", "group", "colors", "title"];

export function checkView(view: typeof RawView.Type): CheckedView {
  const extra: string[] = [];

  for (const name of Object.keys(view)) if (!VIEW_EXPORTS.includes(name)) extra.push(name);

  if (extra.length)
    throw new Error(
      `The view exports ${list(extra)}, which the command does not read. Export only ${list(VIEW_EXPORTS)}.`,
    );
  const wrong: string[] = [];

  const pick = <T>(name: string, kind: string, fits: (v: unknown) => v is T) => {
    const v = view[name];

    if (v === undefined || fits(v)) return v;
    wrong.push(`${name} must be ${kind}`);

    return undefined;
  };

  const state = pick("state", "a function", isFunction);
  const step = pick("step", "a function", isFunction);
  const group = pick("group", "a function", isFunction);
  const exported = pick("colors", "a plain object", isPlainObject);
  const title = pick("title", "a string", isString);

  if (wrong.length) throw new Error(`The view's ${list(wrong)}.`);

  if (group !== undefined && exported === undefined)
    throw new Error("The view exports group() but no colors. Give each group a color in colors.");
  const colors: { [group: string]: string } = Object.create(null);
  const bad: string[] = [];

  for (const [name, color] of Object.entries(exported ?? {})) {
    if (isString(color) && THEME_COLORS.includes(color)) colors[name] = color;
    else bad.push(`${Schema.encodeSync(JsonText)(name)} the color ${literal(color)}`);
  }

  if (bad.length)
    throw new Error(
      `The view's colors give ${list(bad)}. Give each group ${list(THEME_COLORS, "or")}.`,
    );

  const named =
    group &&
    ((vars: Vars) => {
      const g = group(jsonVars(vars));

      if (g !== undefined && !Object.hasOwn(colors, Predicate.isSymbol(g) ? g : String(g)))
        throw new Error(
          `The view's group() returned ${literal(g)}, which colors does not name. Give each group a color in colors.`,
        );

      return asJson(g);
    });

  return {
    state: state && ((vars: Vars) => asJson(state(jsonVars(vars)))),
    step:
      step &&
      ((action: string, from: Vars, to: Vars) =>
        asJson(step(action, jsonVars(from), jsonVars(to)))),
    group: named,
    colors,
    title,
    [checked]: true,
  };
}
