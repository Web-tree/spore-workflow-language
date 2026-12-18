import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileDot, transition, validateDefinition } from "../src/index";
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

  test("a workflow named __proto__ is stored as an own entry, not through the prototype setter", () => {
    const caller = 'digraph "release" { start = "a"; a -> done; done [kind="complete"]; }';
    const settings = { requires: ["core", "subworkflows"], actions: { first: { workflow: "__proto__", effect: "idempotent" as const } }, nodes: { a: { action: "first" } } };
    const sources = JSON.parse('{"__proto__": {"source": "digraph \\"__proto__\\" { start = \\"done\\"; done [kind=\\"complete\\"]; }"}}');
    const d = compileDot(caller, settings, sources);
    expect(Object.keys(d.workflows ?? {})).toEqual(["__proto__"]);
  });

  test("an entry of workflows that isn't a definition is reported, not thrown", () => {
    const d = {
      language: "swl", name: "release", start: "done", requires: ["core", "subworkflows"],
      nodes: { done: { kind: "complete" } }, workflows: { bad: null },
    } as unknown as Definition;
    expect(() => validateDefinition(d)).not.toThrow();
    expect(validateDefinition(d).map(e => e.code)).toContain("subworkflows.w6");
  });

  test("a host can reduce a nested child with its root's closure", () => {
    const f = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "..", "fixtures", "definition", "subworkflows-valid-three-deep.json"), "utf8"));
    const root = f.definition as Definition;
    const child = root.workflows?.review as Definition;
    const started = transition(child, null, { type: "start", runId: "r1/review/1", input: { pr: 412 } }, root);
    expect(started.commands).toMatchObject([{ type: "invoke", nodeId: "submit", action: "post", input: { pr: 412 } }]);
    const posted = transition(child, started.state, { type: "result", invocationId: started.commands[0].invocationId, status: "success", outcome: "ok" }, root);
    expect(posted.state.status).toBe("waiting");
  });
});
