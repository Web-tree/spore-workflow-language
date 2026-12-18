import { describe, expect, test } from "bun:test";
import { compileDot, validateDefinition } from "../src/index";
import type { Definition } from "../src/index";

/** Cases the fixtures can't express: names that collide with Object.prototype, and malformed input that must not throw. */

describe("subworkflows draft", () => {
  test("a malformed core outcomes list is reported, not thrown", () => {
    const d = {
      language: "swl", name: "bad", start: "a",
      actions: { act: { effect: "read-only", outcomes: 42 } },
      nodes: { a: { kind: "activity", action: "act", routes: { ok: "done" } }, done: { kind: "complete" } },
    } as unknown as Definition;
    expect(() => validateDefinition(d)).not.toThrow();
    expect(validateDefinition(d).map(e => e.code)).toContain("action.outcomes");
  });

  test("a workflow named like an Object.prototype member is compiled into workflows", () => {
    const child = (name: string) => ({ source: `digraph "${name}" { start = "done"; done [kind="complete"]; }` });
    const caller = 'digraph "release" { start = "a"; a -> b; b -> done; done [kind="complete"]; }';
    const settings = {
      requires: ["core", "subworkflows"],
      actions: { first: { workflow: "constructor", effect: "idempotent" as const }, second: { workflow: "notify", effect: "idempotent" as const } },
      nodes: { a: { action: "first" }, b: { action: "second" } },
    };
    const d = compileDot(caller, settings, { constructor: child("constructor"), notify: child("notify") });
    expect(Object.keys(d.workflows ?? {}).sort()).toEqual(["constructor", "notify"]);
  });
});
