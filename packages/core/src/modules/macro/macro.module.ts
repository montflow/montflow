import { isString } from 'effect/Predicate';

import * as Constructor from '../constructor/index.js';
import * as Function from '../function/index.js';
import { Evaluable, Struct } from '../global/index.js';

/**
 * Executes a function that takes no arguments and returns its result.
 * Basically a nicer IIFE utility.
 *
 * @template T return type of the function
 * @param {Function.Nullary<T>} fn original function
 * @returns {T} result of the function execution
 *
 * @todo testing
 */
export const lambda = <T>(fn: Function.Nullary<T>): T => fn();

/**
 * Casts an unknown value to the specified type without runtime checks.
 * @template To target type to cast to
 * @param {unknown} x value to cast
 * @returns {T} value cast to target type
 *
 * @todo testing
 */
export const cast = <T, X = unknown>(x: X): T =>
  // SAFETY: cast is the library's explicit escape hatch — the checked
  // invariant is established by each caller, not here.
  x as X & T;

/** @internal */
const singletons: Struct<string, Constructor.Any | Function.Maker.Any> = {};

/** @internal */
const onces: Struct<string, { hasRun: boolean; result: any; fn: Function.Callable }> = {};

/**
 * @todo documentation
 * @todo testing
 */
export class SingletonAlreadyExistsError extends Error {
  constructor(id: string) {
    super(`Singleton ${id} already exists`);
  }
}

/**
 * @todo documentation
 */
export class OnceAlreadyExistsError extends Error {
  constructor(id: string) {
    super(`Once function with id ${id} already exists`);
  }
}

/** Overloads of {@link singleton}. */
export interface Singleton {
  /**
   * Creates a proxy constructor that allocates the a created
   * instance only once. The instance is created when and if the
   * returned function is ever invoked.
   *
   * @template TConstructor the constructor type
   * @param id the id of the singleton. Must be unique project wide.
   * @param ctor the constructor to create the singleton
   * @param args the arguments to pass to the constructor
   * @returns a function that returns the singleton instance
   *
   * @todo testing
   */
  <TConstructor extends Constructor.Any>(
    id: string,
    ctor: TConstructor,
    ...args: Constructor.Args<TConstructor>
  ): () => Constructor.Instance<TConstructor>;

  /**
   * Creates a proxy constructor that allocates the a created
   * instance only once. The instance is created when and if the
   * returned function is ever invoked.
   *
   * @template TMaker the maker type
   * @param id the id of the singleton. Must be unique project wide.
   * @param ctor the maker to create the singleton
   * @param args the arguments to pass to the maker
   * @returns a function that returns the singleton instance
   *
   * @todo testing
   */
  <TMaker extends Function.Maker.Any>(
    id: string,
    ctor: TMaker,
    ...args: Function.Maker.Args<TMaker>
  ): () => Function.Maker.Instance<TMaker>;
}

export const singleton: Singleton = <TConstructor extends Constructor.Any | Function.Maker.Any>(
  id: string,
  ctor: TConstructor,
  ...args: TConstructor extends Constructor.Any
    ? Constructor.Args<TConstructor>
    : TConstructor extends Function.Maker.Any
      ? Function.Maker.Args<TConstructor>
      : never
) => {
  if (singletons[id] !== undefined) {
    throw panic(new SingletonAlreadyExistsError(id));
  }

  singletons[id] = ctor;

  return () => {
    const existing = singletons[id];

    // If the value is a constructor or function, instantiate it
    if (Constructor.isConstructor(existing) || Function.isCallable(existing)) {
      const instance = Constructor.isConstructor(ctor)
        ? new ctor(...args)
        : Function.isCallable(ctor)
          ? ctor(...args)
          : void 0;

      if (instance === void 0) {
        // TODO: create a custom error
        throw panic(new Error('Invalid singleton'));
      }

      return (singletons[id] = instance);
    }

    return existing;
  };
};

/** Overloads of {@link once}. */
export interface Once {
  /**
   * Creates a function that executes only on its first invocation.
   * Subsequent calls return the cached result without re-executing.
   *
   * @template TFunction the function type (nullary)
   * @param id the id of the once function. Must be unique project wide.
   * @param fn the function to execute once
   * @returns a function that executes only once
   */
  <TFunction extends Function.Nullary<any>>(id: string, fn: TFunction): () => ReturnType<TFunction>;

  /**
   * Creates a function that executes only on its first invocation with the provided arguments.
   * Subsequent calls return the cached result without re-executing.
   *
   * @template TFunction the function type
   * @param id the id of the once function. Must be unique project wide.
   * @param fn the function to execute once
   * @param args the arguments to pass to the function
   * @returns a nullary function that executes only once
   */
  <TFunction extends Function.Callable>(
    id: string,
    fn: TFunction,
    ...args: Parameters<TFunction>
  ): () => ReturnType<TFunction>;
}

export const once: Once = <TFunction extends Function.Callable>(
  id: string,
  fn: TFunction,
  ...args: any[]
): any => {
  if (onces[id]) {
    throw panic(new OnceAlreadyExistsError(id));
  }

  onces[id] = { hasRun: false, result: undefined, fn };

  return () => {
    if (!onces[id].hasRun) {
      onces[id].result = onces[id].fn(...args);
      onces[id].hasRun = true;
    }

    return onces[id].result;
  };
};

/**
 * @alias never
 *
 * Value of type `never`. Just an `undefined` during runtime.
 */
export const never = cast<never>(void 0);

/**
 * @alias unknown
 *
 * Value of type `unknown`. Just an `undefined` during runtime.
 */
export const unknown = cast<unknown>(void 0);

/**
 * @alias undefined
 *
 * Value of type `undefined`. Just an `void 0` during runtime.
 */
// oxlint-disable-next-line no-shadow-restricted-names -- intentional: exports a value named `undefined` (Effect-style), shadowing the global.
export const undefined = cast<undefined>(void 0);

/**
 * @alias void
 *
 * Value of type `void`. Just an `undefined` during runtime.
 */
const voidValue = cast<void>(void 0);

export { voidValue as void };

/**
 * @alias null
 */
const nullValue = null;

export { nullValue as null };

/** Overloads of {@link panic}. */
export interface Panic {
  /**
   * Throws an error or a message.
   *
   * @template E the error type
   * @param error the error to throw
   * @returns never
   * @throws {E} the error
   *
   * @todo testing
   */
  <E>(error: E): never;

  /**
   * Throws an error or a message.
   *
   * @template E the error type
   * @param message the message to throw
   * @returns never
   * @throws {Error} with the message
   *
   * @todo testing
   */
  (message: string): never;
}

export const panic: Panic = <E>(errorOrMessage: E | string) => {
  if (isString(errorOrMessage)) {
    throw new Error(errorOrMessage);
  }

  throw errorOrMessage;
};

/**
 * Evaluates a value or function and returns the result.
 *
 * @template T type of the value or function return
 * @param {Evaluable<T>} evaluable value or function to evaluate
 * @returns {T} resolved value
 */
export const evaluate = <T>(evaluable: Evaluable<T>): T =>
  Function.isCallable(evaluable) ? evaluable() : evaluable;

/**
 * Throws a `todo` error. Meant to be used as a development placeholder.
 *
 * @param message the message to throw
 * @returns never
 * @throws {Error} with the message
 *
 * @todo testing
 */
export const todo = (message?: string) => panic(message ?? 'todo');

/**
 * @alias todo
 * @see {@link todo}
 */
export const placeholder = todo;

/**
 * Throws a `todo` error. Meant to be used as
 * a development placeholder for missing implementation.
 *
 * @param message the message to throw
 * @returns never
 * @throws {Error} with the message
 */
export const todoImpl = () => todo('missing implementation');

export namespace Dualify {
  /**
   * Dualify options.
   *
   * @template Self the type of the `self` argument recognised by `isSelf`
   * @see {@link dualify}
   */
  export type Options<Self = unknown> =
    | { withTail?: false }
    | { withTail: true; isSelf: (self: Self) => boolean };
}

/**
 * @experimental
 *
 * Creates a function that can be used in both explicit and curried styles.
 *
 * @template Explicit The explicit function type
 * @template Curried The curried function type
 * @param arity The number of arguments (excluding `self` and `tail`) expected for the function.
 * @param body The explicit version of the function.
 * @param options Optional configuration:
 *   - `withTail`: Indicates if the function should includes an additional "tail" argument.
 *   - `isSelf`: Predicate to determine if the first argument is the `self` reference.
 *
 * @returns A dual-style function supporting both explicit and curried usage.
 * @todo testing
 *
 * @example
 * ```ts
 * const sum = Macro.dualify(1, (self: number, that: number) => self + that);
 *
 * // Explicit style
 * sum(2, 3); // 5
 *
 * // Curried style
 * const addTo2 = sum(2); // (self: number) => number
 * addTo2(3); // 5
 *
 * // With `pipe` (curried style)
 * pipe(3, sum(2)); // 5
 * ```
 *
 * @copyright major credit to [`effect/Function.ts`](https://github.com/Effect-TS/effect/blob/main/packages/effect/src/Function.ts)
 */
export const dualify = <Explicit extends Function.Callable, Curried extends Function.Callable>(
  arity: number,
  body: Explicit,
  options?: Dualify.Options,
): Explicit & Curried => {
  const opts: Required<Dualify.Options> = { withTail: false, ...options };

  if (Number.isNaN(arity)) {
    throw new Error(`Invalid arity ${arity}. Must be a number.`);
  }

  if (arity < 0) {
    throw new RangeError(`Invalid arity ${arity}. Must be < 0`);
  }

  if (!Number.isInteger(arity)) {
    throw new Error(`Invalid arity ${arity}. Must be an interger`);
  }

  /**
   * When arity = x
   *
   * 1. withTail = true & has NO tail
   *    - Non-curried: (self, ...args) where args.length = x [args=x+1]
   *    - Curried: (...args) => (self) where args.length = x [args=x]
   *
   * 2. withTail = true & has tail
   *    - Non-curried: (self, ...args, tail) where args.length = x, and tail is an additional parameter [args=x+2]
   *    - Curried: (...args, tail) => (self) where args.length = x+1 [args=x+1]
   *
   * 3. withTail = false
   *    - Non-curried: (self, ...args) where args.length = x [args=x+1]
   *    - Curried: (...args) => (self) where args.length = x [args=x]
   */

  if (opts.withTail) {
    // @ts-expect-error
    return (...args) => {
      switch (args.length) {
        case arity: {
          return <Self>(self: Self) => body(self, ...args);
        }

        case arity + 1: {
          const first = args[0];

          return opts.isSelf(first) ? body(...args) : <Self>(self: Self) => body(self, ...args);
        }

        case arity + 2: {
          return body(...args);
        }

        default: {
          throw new Error('invalid arguments');
        }
      }
    };
  }

  switch (arity) {
    case 0: {
      // SAFETY: the closure handles both invocation forms (self-first and
      // args-first) per the switch above, matching Explicit & Curried.
      return ((...args) =>
        args.length !== 0 ? body(...args) : <Self>(self: Self) => body(self)) as Explicit & Curried;
    }

    default: {
      // SAFETY: the closure handles both invocation forms (self-first and
      // args-first) per the switch above, matching Explicit & Curried.
      return ((...args) => {
        return args.length > arity ? body(...args) : <Self>(self: Self) => body(self, ...args);
      }) as Explicit & Curried;
    }
  }
};

/**
 * Asserts a condition.
 *
 * @param condition The condition to assert
 * @param error The error to throw if the condition is false
 *
 * @todo testing
 */
export const assert = (condition: Evaluable<boolean>, error?: Error | string) => {
  if (!evaluate(condition)) {
    throw panic(error ?? 'Assertion failed');
  }
};
