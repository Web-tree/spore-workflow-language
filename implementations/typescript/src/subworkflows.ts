import type { ActionContract, Definition } from "./types";

/**
 * The subworkflows profile (spec/subworkflows.md): a definition's declared endings, workflow actions
 * and the closure carried in `workflows`. Reports the S1–S6 and W1–W6 rules.
 */

export const SUBWORKFLOWS_PROFILE = "subworkflows";
const OUTCOME = /^[a-z][a-z0-9-]{0,63}$/;
const RESERVED = new Set(["failed", "exhausted", "unmet"]);
/** Members a workflow action must not write: its contract comes from its child (W2). */
const DERIVED = ["outcomes", "inputSchema", "outputSchemas", "retry", "capabilities"];

/** A definition's declared outcomes (subworkflows §2): `["ok"]` when it declares none. */
export const endingsOf = (d: Definition): string[] => (Array.isArray(d.outcomes) ? d.outcomes : ["ok"]);
export const isWorkflowAction = (a: ActionContract | undefined): boolean => !!a && typeof a === "object" && "workflow" in a;

/**
 * The contract an action offers to its callers (subworkflows §3). For a workflow action it is taken
 * from the child in the root's `workflows`; any other action is its own contract.
 */
export function contractOf(root: Definition, a: ActionContract): ActionContract {
  if (!isWorkflowAction(a)) return a;
  const map = root.workflows ?? {};
  const child = Object.hasOwn(map, a.workflow as string) ? map[a.workflow as string] : undefined;
  return {
    effect: a.effect,
    outcomes: child ? endingsOf(child) : [],
    ...(child?.inputSchema ? { inputSchema: child.inputSchema } : {}),
    ...(child?.outputSchemas ? { outputSchemas: child.outputSchemas } : {}),
    retry: { maxAttempts: 1 },
  };
}

/** Whether a definition uses any member of the profile (S1). */
export function usesProfile(d: Definition): boolean {
  if ("outcomes" in d || "outputSchemas" in d || "workflows" in d) return true;
  if (Object.values(d.actions ?? {}).some(isWorkflowAction)) return true;
  return Object.values(d.nodes ?? {}).some(n => n && typeof n === "object" && "outcome" in n);
}

type Err = (code: string, message: string) => void;

/** S2–S6: a definition's own endings. `who` prefixes messages for a child of the closure. */
export function checkEndings(d: Definition, who: string, err: Err): void {
  const declared = Array.isArray(d.outcomes);
  if ("outcomes" in d) {
    const o = d.outcomes as unknown;
    if (!Array.isArray(o) || o.length === 0 || o.some(x => typeof x !== "string" || !OUTCOME.test(x) || RESERVED.has(x)) || new Set(o).size !== o.length) {
      err("subworkflows.s2", who + "invalid outcomes");
    }
  }
  const endings = endingsOf(d);
  const reached = new Set<string>();
  for (const [id, n] of Object.entries(d.nodes ?? {})) {
    if (!n || typeof n !== "object" || !("outcome" in n)) continue;
    if (n.kind !== "complete") { err("subworkflows.s6", who + "outcome on a node that isn't complete: " + id); continue; }
  }
  for (const [id, n] of Object.entries(d.nodes ?? {})) {
    if (!n || n.kind !== "complete") continue;
    const o = n.outcome ?? "ok";
    if (!endings.includes(o)) err("subworkflows.s3", who + "complete node " + id + " ends " + o + ", which is not declared");
    else reached.add(o);
  }
  if (declared) for (const o of endings) if (!reached.has(o)) err("subworkflows.s4", who + "no complete node ends with " + o);
  if (d.outputSchemas && typeof d.outputSchemas === "object") {
    for (const k of Object.keys(d.outputSchemas)) if (!endings.includes(k)) err("subworkflows.s5", who + "output schema for an undeclared outcome: " + k);
  }
}

/** W1–W6: the workflow actions of the root and of every definition in its `workflows`. */
export function checkClosure(root: Definition, err: Err): void {
  const map: Record<string, Definition> = root.workflows && typeof root.workflows === "object" ? root.workflows : {};
  const isDef = (x: unknown): x is Definition => !!x && typeof x === "object" && !Array.isArray(x);
  const all: [string, Definition][] = [[root.name, root], ...Object.entries(map).filter(([, x]) => isDef(x))];
  const named = new Set<string>();
  for (const [key, def] of Object.entries(map)) {
    if (!isDef(def)) { err("subworkflows.w6", "workflows entry is not a definition: " + key); continue; }
    if (def.name !== key) err("subworkflows.w6", "workflows key " + key + " differs from its name " + String(def.name));
    if ("workflows" in def) err("subworkflows.w6", "workflows inside a child: " + key);
  }
  /** The workflow names one definition's actions call. */
  const calls = (d: Definition): string[] =>
    Object.values(d.actions ?? {}).filter(isWorkflowAction).map(a => a.workflow as string);

  for (const [name, d] of all) {
    const who = name === root.name ? "" : name + ": ";
    for (const [id, a] of Object.entries(d.actions ?? {})) {
      if (!isWorkflowAction(a)) continue;
      for (const k of DERIVED) if (k in a) err("subworkflows.w2", who + "workflow action " + id + " writes " + k);
      const target = a.workflow as string;
      named.add(target);
      if (target === root.name || (target === name)) { err("subworkflows.w4", who + "workflow action " + id + " calls " + target + ", which reaches itself"); continue; }
      if (typeof target !== "string" || !Object.hasOwn(map, target)) { err("subworkflows.w1", who + "workflow action " + id + " names no workflow: " + String(target)); continue; }
      if (a.effect !== "unsafe" && holdsUnsafe(map, target, new Set())) err("subworkflows.w3", who + "workflow action " + id + " is " + a.effect + ", but " + target + " contains an unsafe action");
    }
    for (const [id, n] of Object.entries(d.nodes ?? {})) {
      if (n?.kind === "activity" && "params" in n && isWorkflowAction(d.actions?.[n.action])) err("subworkflows.w5", who + "params on " + id + ", whose action is a workflow");
    }
  }
  // W4 through others: a definition of the map that reaches itself.
  for (const start of Object.keys(map)) {
    const seen = new Set<string>();
    if (!isDef(map[start])) continue;
    const stack = calls(map[start]).filter(n => Object.hasOwn(map, n) && isDef(map[n]));
    while (stack.length) {
      const n = stack.pop() as string;
      if (n === start) { err("subworkflows.w4", "a cycle of workflow actions reaches " + start); break; }
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...calls(map[n]).filter(x => Object.hasOwn(map, x) && isDef(map[x])));
    }
  }
  for (const key of Object.keys(map)) if (!named.has(key)) err("subworkflows.w6", "no workflow action names " + key);
}

/**
 * Whether a child's closure contains an action whose effect is unsafe (W3). A workflow action declared
 * unsafe counts itself, before its own child is walked. Cycles are W4's business, so they stop the walk.
 */
function holdsUnsafe(map: Record<string, Definition>, name: string, seen: Set<string>): boolean {
  if (seen.has(name) || !Object.hasOwn(map, name) || !map[name] || typeof map[name] !== "object") return false;
  seen.add(name);
  for (const a of Object.values(map[name].actions ?? {})) {
    if (a?.effect === "unsafe") return true;
    if (isWorkflowAction(a) && holdsUnsafe(map, a.workflow as string, seen)) return true;
  }
  return false;
}
