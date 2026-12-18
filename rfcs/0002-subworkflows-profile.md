# RFC 0002: the `subworkflows` profile

**Status:** Accepted on 2026-12-18 as the direction for the `subworkflows` profile. The normative text is [spec/subworkflows.md](../spec/subworkflows.md) with the `subworkflows-*` fixtures (GOVERNANCE.md step 4); where this RFC and the spec differ, the spec wins. No release follows until an independent implementation has run it (step 5). **Issue:** [#16](https://github.com/Web-tree/spore-workflow-language/issues/16). **Against:** draft commit `d8c40a3`.

This RFC follows step 2 of [GOVERNANCE.md](../GOVERNANCE.md): scope, normative behavior, compatibility, security, and positive and negative tests. Every name it introduces is a working name: `outcomes` and `outputSchemas` on a definition, `outcome` on a `complete` node, `workflow` on an action, and `workflows` on a definition.

It has no hard dependency. It reuses the core `stopping` rule (execution §5). Checking data against schemas ([#8](https://github.com/Web-tree/spore-workflow-language/issues/8)) and typed compatibility between actions are separate, and §13 says how they fit later.

## 1. Summary

A workflow can be the implementation of an action. The caller has an ordinary `activity`; its action says `"workflow": "review"` and nothing else about its shape. The action's outcomes and schemas are those of `review`, and the caller routes on them as on any action:

~~~dot
digraph "release" {
  start = "build";
  build -> review;
  review -> publish [on="approved"];
  review -> abandon [on="withdrawn"];
  publish [kind="complete"];
  abandon [kind="fail"];
}
~~~

~~~json
{ "actions": {
    "build":  { "effect": "idempotent", "outcomes": ["ok"] },
    "review": { "workflow": "review", "effect": "idempotent" } } }
~~~

~~~dot
digraph "review" {
  start = "submit";
  submit -> wait;
  wait [kind="await-signal"];
  wait -> approved  [on="approved"];
  wait -> withdrawn [on="withdrawn"];
  wait -> submit    [on="changes"];
  approved  [kind="complete", outcome="approved"];
  withdrawn [kind="complete", outcome="withdrawn"];
}
~~~

~~~json
{ "outcomes": ["approved", "withdrawn"],
  "outputSchemas": { "approved": { "…": "…" }, "withdrawn": { "…": "…" } } }
~~~

`review` declares how it can end, and each `complete` node names its ending. Each time `release` enters its `review` node, the host starts a **child run** of the pinned `review` definition. It reports the child's ending outcome and output as the activity's result. If `review` gained a third ending, `release` would fail validation with the core `route.incomplete` until it routed it.

## 2. Terms

- **Workflow action:** an action whose `workflow` member names a definition. Its contract is that definition's.
- **Caller:** a run whose definition has a workflow action.
- **Child definition:** the definition a workflow action names.
- **Child run:** one run of a child definition, started by one invocation of a workflow action. It has its own run ID, state, limits and history.
- **Ending outcome:** the outcome a completed run ends with: the `outcome` of the `complete` node it ended at.
- **Closure:** a definition together with every child definition it reaches, transitively.

## 3. Scope

**In scope:**

- declared outcomes, with an output schema for each, on a definition;
- workflow actions, and the contract they take from their child;
- carrying the closure in one normalized definition, so it is pinned, identified and validated as a whole;
- child runs: identity, input, result, failure, cancellation, stopping, and signals.

**Out of scope, and rejected or left to hosts until specified:**

- **Embedded sub-processes**, whose nodes run in the caller's run and share its state (BPMN's embedded sub-process). A build tool may copy one graph into another, but that is a frontend matter, and the result is an ordinary definition.
- **Signals addressed through the caller** (`review/approve`). A child run has its own ID, and a signal names its run (invocation §4). Path addressing is a host convenience, not a semantic.
- **Milestones**: named moments a child reports while it still runs, which a caller could wait on. They need a non-interrupting receiver in the caller, which `core` doesn't have. BPMN's escalation is the prior art to start from.
- **Writing the contract on a workflow action**, to narrow or check it (W2). The contract is always the child's, until compatibility between schemas is defined.
- **Replacing a child by host configuration** without changing the caller. The caller names its child. A later override can be added if a use appears.
- **Recursion.** A closure that reaches its own definition is rejected (W4). Bounded recursion can come later as a loosening.
- **Detaching a child**, so that it outlives its caller, and starting a child without waiting for it.

## 4. Definition model

A definition that has any of the members below MUST declare `"requires": ["core", "subworkflows"]`. A child that uses none of them, and only ever ends `ok`, need not.

**Top-level members:**

| Member | Rule |
| --- | --- |
| `outcomes` | Optional nonempty array of unique outcome names, as on an action contract (definition §4). Reserved names (`failed`, `exhausted`, `unmet`) are not allowed. Default `["ok"]` |
| `outputSchemas` | Optional object keyed by declared outcome: the schema of the run's output when it ends with that outcome |
| `workflows` | Only at the root of a normalized definition: every child definition of the closure, by name. Absent when there are none |

**A `complete` node** may carry `outcome`: one of the definition's declared outcomes. Default `ok`. Every declared outcome MUST be the `outcome` of at least one `complete` node, so a caller never has to route an outcome that can't happen.

**A workflow action** has these members:

| Member | Rule |
| --- | --- |
| `workflow` | Required. The name of a definition in the root's `workflows` |
| `effect` | Required, as on every action. W3 limits it |
| `outcomes`, `inputSchema`, `outputSchemas`, `retry`, `capabilities` | Not written. W2 rejects them |

Its contract is taken from the child:

| Contract field | Value |
| --- | --- |
| `outcomes` | The child's `outcomes` |
| `inputSchema` | The child's `inputSchema` |
| `outputSchemas` | The child's `outputSchemas` |
| `effect` | As written on the action |
| `retry.maxAttempts` | 1 |

Every core rule that reads an action contract reads this one. In particular, `route.incomplete` makes the caller route every ending of the child.

**A completed run's result** is its ending outcome and its output. Core reports only the output, so the profile adds the ending outcome to the run's terminal state, and inspection (state §3) SHOULD show it.

## 5. The closure in one definition

A normalized definition carries its whole closure. A frontend that compiles `release` finds the source workflow named `review`, compiles it, and puts it under `release`'s `workflows`. It does the same for every child of `review`, into the same root map. How a frontend finds a source workflow by name, for example in a sibling folder, is a frontend matter.

This has three consequences, and it is chosen for them:

- **Pinning.** State §1 requires a run to pin its definition and bound action interfaces. The closure is part of the definition, so it is pinned with the caller when the caller starts, and a new deployment of `review` can't change a running `release`.
- **Identity.** A definition's identity (distribution part) covers its children. Two `release` definitions with different `review` children are different definitions.
- **Validation.** A validator checks the caller and every child together, with no host and no binding configuration.

A child named by two actions, or at two depths, appears once in `workflows`. Each entry is a complete definition. Its own actions may be workflow actions, which name other entries of the same root map, and it carries no `workflows` of its own.

## 6. Static rules

A validator MUST reject each of these before any side effect. Each definition in `workflows` is also validated as a definition, under its own `requires`.

| ID | Rule |
| --- | --- |
| S1 | `outcomes`, `outputSchemas`, `workflows`, a `complete` node's `outcome`, or a workflow action, in a definition that doesn't declare `subworkflows` |
| S2 | `outcomes` empty, repeating a name, or using a reserved or malformed name |
| S3 | A `complete` node's `outcome` that isn't a declared outcome, or isn't `ok` when `outcomes` is absent |
| S4 | A declared outcome that no `complete` node ends with |
| S5 | An `outputSchemas` key that isn't a declared outcome |
| S6 | `outcome` on a node that isn't `complete` |
| W1 | A workflow action whose `workflow` names no entry in the root's `workflows` |
| W2 | A workflow action that writes `outcomes`, `inputSchema`, `outputSchemas`, `retry` or `capabilities` |
| W3 | A workflow action whose child's closure contains an action with effect `unsafe`, while the workflow action's own effect isn't `unsafe` |
| W4 | A closure in which a definition reaches itself, directly or through others |
| W5 | An activity whose action is a workflow action and which has `params`. A child receives only its input |
| W6 | A `workflows` key that differs from its entry's `name`; `workflows` on anything but the root; an entry that no workflow action names |

W1 to W6 are definition rules, not host rules. A definition alone says everything a host needs, and a host only needs to support the profile.

## 7. Execution

The caller's transition is unchanged. To the caller, a workflow action is an ordinary action that completes later (invocation §1, dimension 2). The host implements it by running the child from the pinned closure, and the pure transition needs no knowledge of how (execution §1).

**Identity.** An invoke command for a workflow action makes the host create a child run of the named definition. The child's run ID is derived deterministically from the caller's run ID and the invocation ID, and the run is created idempotently by that request (state §2, `createRun`). The invocation is `accepted`, and its operation handle identifies the child run. A lost acknowledgement is recovered by reattaching (invocation §2): invoking the same invocation again finds the same child run. A re-visit of the activity is a new invocation (invocation §3), so it starts a new child.

**Input.** The child's `input` is the invocation's evaluated input. The child sees nothing else of the caller: not its `nodes`, its `from` or its `run`. The child's `run` is its own identity.

**Result.** When the child run ends, the host completes the caller's invocation:

| Child ends | Caller's invocation |
| --- | --- |
| `completed` | `completed` with the ending outcome and the child's output |
| `failed` | `failed`, not retryable, with the child's error. The caller takes its `failed` route, or fails |
| `cancelled` by anything other than the caller | `failed`, not retryable, with the code `subworkflows.child-cancelled` |

**Limits.** The child counts its own visits and activations under its own limits. In the caller, one child run is one visit and one activation, whatever the child loops through inside. A host SHOULD also bound the depth of nested child runs and their total number (§11).

**Signals.** A signal names a run. A child's `await-signal` node waits in the child run, and a signal for it is sent to the child run's ID. The caller's signal matching never looks into its children, and the child never sees the caller's signals. Inspection of the caller SHOULD list each open child run among its outstanding operations (state §3), with the child's status and the signals it waits for, so a person following the caller can find what the child needs.

**Intervention.** A child that is `needs-intervention` is resolved in the child run. The caller stays `running` while it waits, and its inspection SHOULD show the child's blocker.

**Cancellation and stopping.** When the caller's transition sends a cancel command for a workflow action's invocation, the host cancels the child run, which then follows the core rules. A child holding an `unsafe` invocation goes `stopping` and ends only when that invocation's result is known. W3 makes the workflow action `unsafe` whenever its child could do that, so the caller's own transition applies execution §5: the caller goes `stopping` too and ends when the child does. A child cancelled by its caller completes the caller's invocation as a failure, which execution §5 records and routes nowhere.

**Unknown results.** Reattaching is part of one attempt (invocation §2), so a lost acknowledgement doesn't make a result unknown. A result is `unknown` only when the host can't reach the child run's state at all. Core §4 then applies with an attempt cap of 1: the invocation needs an explicit resolution, whatever its effect. A `resolve` of such an invocation is recorded in the caller. It does not end, change or replace the child run, which keeps its own history.

## 8. SWL-DOT and settings

| Location | Attribute | Meaning |
| --- | --- | --- |
| node | `outcome` | Only on a `complete` node, with `subworkflows`: the ending outcome. `ok` if omitted |

`outcome` is authoritative in DOT, like `kind` and `on`, and `settings.json` MUST NOT supply it.

In `settings.json`:

- the definition's `outcomes` and `outputSchemas` sit next to `inputSchema`;
- a workflow action is an entry of `actions` with `workflow` and `effect`.

`workflows` is never written in source. The frontend builds it (§5).

## 9. Why this shape

**An action, not a node kind.** The graph says what happens next for each outcome, and the action says how the step is done. A `call` node kind would put the implementation into the graph, so replacing a command with a workflow, or the reverse, would redraw the caller. It would also need its own validation and notation for what an activity already has: input mapping, routes, `route.incomplete`, loop limits. In the graph, a workflow step looks like any other step.

**The caller names its child.** Most prior art puts the reference in the caller's definition:

- BPMN's call activity has `calledElement` in the process model;
- a GitHub Actions job has `uses:` with the reusable workflow's path;
- Argo has `templateRef`;
- a Step Functions task names the child state machine's ARN;
- a Temporal workflow names the child workflow's type.

An earlier draft of this RFC kept the reference in host binding configuration, as definition §4 does for other actions. Readers couldn't see from the caller that it called a workflow, a validator couldn't check the pair, and the caller had to repeat the child's outcomes and schemas so that the host could compare them. Naming a child is not authorizing anything. The child's own actions and capabilities are still resolved and checked by the host (§11).

**The contract comes from the child.** The child declares its outcomes and schemas once, and every caller reads them. The caller's own check is the one it already has: route every outcome. Repeating the contract in the caller would add a second place to keep in step, and a rule to compare the two.

**A child run, not an embedded run.** A child run has its own limits, history, signals and intervention, and the core rules apply to it unchanged. Embedding would need scoped node IDs in the caller's state, per-scope limits and signal routing through the caller. That is the same problem that made RFC 0001 reject nested blocks.

**Named outcomes on `complete`.** Without them a child can end only one way, and a caller can't route `approved` and `withdrawn` apart; it would have to branch on data with an expression, which `core` doesn't have. Using the `complete` node's ID as the outcome was considered. It ties naming to routing, and it prevents two `complete` nodes from ending the same way.

**Effect: written by the caller, checked against the closure.** A caller has to know whether to wait for a child before it ends, and its pure transition sees only the contract. So the workflow action's `effect` has to say it, and W3 makes it say so when it matters. Repeating the invocation is always safe, because it reattaches to the same run. So `unsafe` here costs only the wait while stopping, and intervention when the child's state can't be reached.

**Alternatives considered:**

| Alternative | Why it lost |
| --- | --- |
| A `call` or `subworkflow` node kind | It puts the implementation into the graph, and it duplicates what an activity already validates |
| The reference in host binding configuration | It is invisible in the caller, can't be validated without a host, and makes the caller repeat the child's contract |
| The child's steps in the caller's run (embedded) | It needs scoped IDs and limits, and signal routing through the caller. Copying at build time covers the static case |
| Children resolved by name at run time | The run could not pin them with its definition, and a new deployment of a child would change running callers |
| The ID of the `complete` node as the outcome | It ties naming to routing, and two `complete` nodes couldn't share an outcome |
| An effect derived from the child (the weakest inside) | It turns a written contract field into a computed one. W3 gives the same safety as a check |
| Signals routed through the caller by path | It makes the caller's graph responsible for its children's inputs, and the signal already has a run to name |

## 10. Compatibility and changes

- Additive behind `requires`, as conformance §5 permits for a feature gate. A definition without `subworkflows` behaves exactly as today, and a host without the profile rejects a definition that requires it with `requires.unsupported`.
- Spec text to change:
  - definition: §2 (`outcomes`, `outputSchemas`, `workflows`), §3 (`outcome` on `complete`), §4 (the workflow action, and that its contract comes from its child);
  - execution: §2 (a completed run records its ending outcome), §6 (replace "subworkflow calls require separately specified semantics");
  - notation: §1 (resolving a workflow name to a source workflow), §3 (the `outcome` attribute);
  - state: §3 (the ending outcome and open child runs in inspection);
  - distribution: the identity of a definition covers `workflows`;
  - conformance §3;
  - `schemas/definition.schema.json`;
  - a new `spec/subworkflows.md` holding §4 to §8.
- Fixture format: a trace fixture's `expect` gains `outcome`, the run's ending outcome, compared when present. Definition fixtures need nothing new, because a closure is one definition.
- A composed trace, with events delivered to a caller and its children in one fixture, is left out. The caller's side is an ordinary deferred action, and the child's side is an ordinary run with an ending outcome, so each side can be tested alone.
- Codes: `subworkflows.s1` to `subworkflows.s6` and `subworkflows.w1` to `subworkflows.w6` for definitions, and `subworkflows.child-cancelled` as a failure code.

## 11. Security and resource limits

- A child receives only its mapped input. It can't read the caller's data, signals or identity.
- Naming a child grants it nothing. A host resolves and authorizes the bindings of every action in the closure before any effect (definition §6), the child's included. A child's capabilities are those its own actions need, never the caller's.
- Nesting multiplies runs. W4 rules out static recursion, and hosts SHOULD advertise limits on nesting depth and on open child runs in their conformance manifest.
- A child that waits forever holds its caller. Timers are out of scope here, as they are for `parallel`, so hosts SHOULD apply deadlines to invocations (invocation §5), workflow actions included.

## 12. Tests

Fixtures land with the spec text, per step 4 of GOVERNANCE.md.

**Definition fixtures, positive:**

- `release` with `review` in its `workflows`;
- one outcome ended by two `complete` nodes;
- a child with no `outcomes` that ends `ok`;
- a closure three deep, with one child named by two callers;
- an `unsafe` child behind an `unsafe` workflow action.

**Definition fixtures, negative:**

- S1 to S6 each;
- the core `route.incomplete` for a caller that doesn't route one of the child's endings;
- W1;
- W2 for each forbidden member;
- W3 with the `unsafe` action two levels down;
- W4 directly and through a third definition;
- W5;
- W6 for each of its three cases.

**Trace fixtures, child side:**

- the run ends at `approved` with `outcome` `approved`;
- a `complete` node without `outcome` ends with `ok`;
- a loop inside the child doesn't change its ending outcome;
- a cancel while the child holds an `unsafe` invocation: `stopping`, then `cancelled`.

**Trace fixtures, caller side**, using the existing events:

- a deferred result with outcome `withdrawn` takes the `withdrawn` route;
- a failure that isn't retryable, with code `subworkflows.child-cancelled`, takes the `failed` route;
- a cancel while a workflow action's invocation is out under `unsafe`: `stopping` until its result arrives;
- a re-entered activity creates a second invocation.

**Host checks**, until a composed fixture exists, written in the spec as MUST statements:

- one invocation creates one child run, also after a lost acknowledgement;
- the child's input is exactly the invocation's input;
- the child's signals are addressed to it;
- the child runs from the definition pinned in the caller's closure.

## 13. Open questions

1. Should declared outcomes and `complete.outcome` move to `core`? A run that ends one of several named ways is useful without any caller, but moving them would change core's result shape.
2. When [#8](https://github.com/Web-tree/spore-workflow-language/issues/8) defines when schemas are checked, should a workflow action be allowed to write a narrower contract than its child's, checked as compatible?
3. Should an action's contract, for every kind of action, also list the signals it accepts while it runs? For a workflow action they would come from the child's `await-signal` nodes. This would let a reader see what a caller's step waits for without opening the child.
4. Should a caller be able to address a child's signal through its own handle (`review/approve`), as a convenience for a person following the caller?
5. Is W3 enough, or does a contract need a separate member that says whether stopping must wait (`holdsUnsafe`), so that `effect` keeps only its meaning for repeats?
6. Should a person be able to cancel a child directly, and should the caller then see `subworkflows.child-cancelled`, as drafted, or be cancelled too?
7. Milestones: should a later profile let a child report named, typed moments that a caller may handle without ending the child, modeled on BPMN escalation?
8. Should a host be allowed to override a workflow action's child, for example in tests, and how would that keep the pinned identity honest?
