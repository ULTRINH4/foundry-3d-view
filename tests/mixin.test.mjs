import { describe, it, expect } from "vitest";
import { mixin } from "../scripts/core/mixin.mjs";

describe("one class written in several files (view and controller parts)", () => {
  it("copies methods and getters onto the class, bound to the instance", () => {
    class View {
      constructor() {
        this.n = 2;
      }
      own() {
        return "own";
      }
    }
    class Part {
      double() {
        return this.n * 2;
      }
      async later() {
        return this.n;
      }
      get half() {
        return this.n / 2;
      }
    }
    expect(mixin(View, Part)).toBe(View);
    const v = new View();
    expect(v.double()).toBe(4);
    expect(v.half).toBe(1);
    expect(v.own()).toBe("own");
    expect(v.later()).toBeInstanceOf(Promise);
    // like methods written in the class itself: not listed when the instance is enumerated
    expect(Object.keys(v)).toEqual(["n"]);
    expect(Object.getOwnPropertyDescriptor(View.prototype, "double").enumerable).toBe(false);
  });
  it("refuses a method defined twice, so a part can never silently replace another's", () => {
    class View {
      load() {}
    }
    class A {
      load() {}
    }
    class B {
      x() {}
    }
    class C {
      x() {}
    }
    expect(() => mixin(View, A)).toThrow(/load is defined twice/);
    expect(() => mixin(View, B, C)).toThrow(/x is defined twice/);
  });
});
