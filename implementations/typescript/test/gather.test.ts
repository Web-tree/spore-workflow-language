import { expect, test } from "bun:test";
import { analyze, targetsOf } from "../src/parallel";
import type { Definition, Node, RouteTarget } from "../src/index";

const define = (nodes: Definition["nodes"]): Definition => ({ language: "swl", name: "w", start: "n0", requires: ["core", "parallel"], nodes });
const step = (routes: Record<string, RouteTarget>): Node => ({ kind: "activity", action: "a", routes });

/** The gather by spec/parallel.md §3, word for word: try every node of C, one at a time. */
function gatherBySpec(d: Definition, split: string, targets: string[]): string | undefined {
  const reach = (from: string, without: string[]): Set<string> => {
    const seen = new Set<string>();
    const open = [from];
    for (let id = open.pop(); id !== undefined; id = open.pop()) {
      const node = d.nodes[id];
      if (seen.has(id) || without.includes(id) || node.kind === "fail" || node.kind === "drop") continue;
      seen.add(id);
      if ("routes" in node) for (const r of Object.values(node.routes)) open.push(...targetsOf(r));
    }
    return seen;
  };
  const R = targets.map(t => reach(t, [split]));
  const C = Object.keys(d.nodes).filter(id => R.filter(r => r.has(id)).length >= 2);
  const found = C.filter(G => targets.every(t => { const r = reach(t, [split, G]); return C.every(id => !r.has(id)); }));
  return found.length === 1 ? found[0] : undefined;
}

/** A graph with routes drawn anywhere, more of them onward than back; `random` is in 0..1. */
function anyGraph(random: () => number): Definition {
  const ids = Array.from({ length: 4 + Math.floor(random() * 12) }, (_, i) => "n" + i);
  const near = (i: number): string => ids[Math.min(ids.length - 1, Math.max(0, i + (random() < 0.1 ? -2 : 1 + Math.floor(random() * 3))))];
  const nodes = Object.fromEntries(ids.map((id, i): [string, Node] => {
    if (i === ids.length - 1) return [id, { kind: "complete" }];
    const targets = [...new Set([near(i), near(i), near(i)])].sort();
    return [id, step({
      ok: random() < 0.4 && targets.length > 1 ? targets : near(i),
      ...(random() < 0.2 ? { no: random() < 0.5 ? "out" : "stop" } : {}),
      ...(random() < 0.2 ? { back: near(i) } : {})
    })];
  }));
  return define({ ...nodes, out: { kind: "drop" }, stop: { kind: "fail", error: { code: "stop", message: "Stop" } } });
}

test("a split's gather is the one §3 defines, whatever the graph", () => {
  let seed = 7;
  const random = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  let withGather = 0, without = 0;
  for (let i = 0; i < 4000; i++) {
    const d = anyGraph(random);
    const { splits, errors } = analyze(d);
    for (const [id, node] of Object.entries(d.nodes)) {
      const targets = "routes" in node ? node.routes.ok : undefined;
      if (!Array.isArray(targets)) continue;
      const gather = gatherBySpec(d, id, targets);
      expect(splits.find(s => s.node === id)?.gather, JSON.stringify(d.nodes)).toBe(gather);
      expect(errors.some(e => e.message === "split has no single gather: " + id + ".ok")).toBe(gather === undefined);
      if (gather === undefined) without++; else withGather++;
    }
  }
  expect(withGather).toBeGreaterThan(1000);
  expect(without).toBeGreaterThan(1000);
});
