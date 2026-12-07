import * as Vitest from 'vitest';

import * as Constructor from '../index.js';

// SAFETY: test helper that erases the static type so the guard receives an unknown input.
const asUnknown = <T>(value: T) => value as unknown;

function TestFunction() {}

const arrowFunction = () => {};

const callableBase = () => {};

const fnWithForeignPrototype = function () {};

fnWithForeignPrototype.prototype = { constructor: function () {} };

const nullPrototypeFunction = function () {};

nullPrototypeFunction.prototype = null;

const asyncFunction = async function () {};

function* generatorFunction() {}

async function* asyncGeneratorFunction() {}

interface CustomInstance {
  value: string;
}

function CustomConstructor(this: CustomInstance, value: string) {
  this.value = value;
}

CustomConstructor.prototype.getValue = function (this: CustomInstance) {
  return this.value;
};

Vitest.describe('[runtime] Constructor.isConstructor', () => {
  Vitest.it('should be defined', () => {
    Vitest.expect(Constructor.isConstructor).toBeDefined();
  });

  Vitest.it('should return true for class constructors', () => {
    class TestClass extends Object {}

    Vitest.expect(Constructor.isConstructor(TestClass)).toBe(true);
  });

  Vitest.it('should return true for function constructors with proper prototype', () => {
    Vitest.expect(Constructor.isConstructor(TestFunction)).toBe(true);
  });

  Vitest.it('should return true for built-in constructors', () => {
    Vitest.expect(Constructor.isConstructor(Array)).toBe(true);
    Vitest.expect(Constructor.isConstructor(Object)).toBe(true);
    Vitest.expect(Constructor.isConstructor(String)).toBe(true);
    Vitest.expect(Constructor.isConstructor(Number)).toBe(true);
    Vitest.expect(Constructor.isConstructor(Boolean)).toBe(true);
    Vitest.expect(Constructor.isConstructor(Map)).toBe(true);
    Vitest.expect(Constructor.isConstructor(RegExp)).toBe(true);
    Vitest.expect(Constructor.isConstructor(Error)).toBe(true);
  });

  Vitest.it('should return false for arrow functions', () => {
    Vitest.expect(Constructor.isConstructor(arrowFunction)).toBe(false);
  });

  Vitest.it('should return false for callable objects without proper prototype', () => {
    // Create a callable object that doesn't have proper prototype structure
    const callableObject = Object.assign(callableBase, {
      prototype: undefined,
    });

    Vitest.expect(Constructor.isConstructor(callableObject)).toBe(false);
  });

  Vitest.it('should return false for functions with prototype but wrong constructor', () => {
    Vitest.expect(Constructor.isConstructor(fnWithForeignPrototype)).toBe(false);
  });

  Vitest.it('should return false for non-callable values', () => {
    Vitest.expect(Constructor.isConstructor(null)).toBe(false);
    Vitest.expect(Constructor.isConstructor(undefined)).toBe(false);
    Vitest.expect(Constructor.isConstructor(123)).toBe(false);
    Vitest.expect(Constructor.isConstructor('string')).toBe(false);
    Vitest.expect(Constructor.isConstructor(true)).toBe(false);
    Vitest.expect(Constructor.isConstructor({})).toBe(false);
    Vitest.expect(Constructor.isConstructor([])).toBe(false);
    Vitest.expect(Constructor.isConstructor(Symbol('test'))).toBe(false);
  });

  Vitest.it('should return false for async functions', () => {
    Vitest.expect(Constructor.isConstructor(asyncFunction)).toBe(false);
  });

  Vitest.it('should return false for generator functions', () => {
    Vitest.expect(Constructor.isConstructor(generatorFunction)).toBe(false);
  });

  Vitest.it('should return false for async generator functions', () => {
    Vitest.expect(Constructor.isConstructor(asyncGeneratorFunction)).toBe(false);
  });

  Vitest.it('should return false for bound functions', () => {
    const boundFunction = TestFunction.bind(null);
    Vitest.expect(Constructor.isConstructor(boundFunction)).toBe(false);
  });

  Vitest.it('should return false for methods', () => {
    const obj = {
      method() {},
    };

    Vitest.expect(Constructor.isConstructor(obj.method)).toBe(false);
  });

  Vitest.it('should return false for functions with null prototype', () => {
    Vitest.expect(Constructor.isConstructor(nullPrototypeFunction)).toBe(false);
  });

  Vitest.it('should work with custom constructor functions', () => {
    Vitest.expect(Constructor.isConstructor(CustomConstructor)).toBe(true);
  });

  Vitest.it('should work with ES6 classes with inheritance', () => {
    class BaseClass extends Object {}

    class DerivedClass extends BaseClass {}

    Vitest.expect(Constructor.isConstructor(BaseClass)).toBe(true);
    Vitest.expect(Constructor.isConstructor(DerivedClass)).toBe(true);
  });
});

Vitest.describe('[types] Constructor.isConstructor', () => {
  Vitest.it('should be defined', () => {
    type Test = typeof Constructor.isConstructor;

    Vitest.expectTypeOf<Test>().not.toEqualTypeOf<undefined>();
  });

  Vitest.it('should narrow type to Constructor when used as type guard', () => {
    const value = asUnknown(class TestClass extends Object {});

    if (Constructor.isConstructor(value)) {
      Vitest.expectTypeOf(value).toEqualTypeOf<
        Constructor.Constructor<unknown, readonly unknown[]>
      >();
    }
  });

  Vitest.it('should work with specific constructor types', () => {
    class TestClass {
      constructor(public value: string) {}
    }

    const value = asUnknown(TestClass);

    if (Constructor.isConstructor<TestClass, [string]>(value)) {
      Vitest.expectTypeOf(value).toEqualTypeOf<Constructor.Constructor<TestClass, [string]>>();
    }
  });

  Vitest.it('should preserve constructor type when passed known constructor', () => {
    class TestClass extends Object {}

    const ctor: Constructor.Constructor<TestClass, []> = TestClass;

    if (Constructor.isConstructor(ctor)) {
      Vitest.expectTypeOf(ctor).toEqualTypeOf<Constructor.Constructor<TestClass, []>>();
    }
  });
});
