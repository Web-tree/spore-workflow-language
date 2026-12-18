# The `subworkflows` profile

**Status:** Draft normative profile. **Part:** execution profile `subworkflows`. **Requires:** definition and execution; invocation for hosts that run children; source-notation for the SWL-DOT part. **Origin:** [RFC 0002](../rfcs/0002-subworkflows-profile.md), accepted 2026-12-18. **Fixtures:** `fixtures/*/subworkflows-*.json`.

A workflow can be the implementation of an action. The caller has an ordinary `activity`. Its action names the workflow, and the caller routes on how that workflow ended:

~~~json
"actions": { "review": { "workflow": "review", "effect": "idempotent" } }
~~~

~~~dot
review -> publish [on="approved"];               // in release, the caller
approved [kind="complete", outcome="approved"];  // in review, the child
~~~

Each time the caller enters the activity, the host starts a **child run** of `review`. It reports the child's ending outcome and output as the activity's result.

## 1. Terms

- **Workflow action:** an action whose `workflow` member names a definition. Its contract is that definition's (§3).
- **Caller:** a run whose definition has a workflow action.
- **Child definition:** the definition a workflow action names.
- **Child run:** one run of a child definition, started by one invocation of a workflow action. It has its own run ID, state, limits and history.
- **Ending outcome:** the outcome a completed run ends with: the `outcome` of the `complete` node it ended at.
- **Closure:** a definition together with every child definition it reaches, transitively.

## 2. Definition model

A definition that has any member below MUST declare `"requires": ["core", "subworkflows"]`. A child that uses none of them, and so only ever ends `ok`, need not declare it.

| Member | Where | Rule |
| --- | --- | --- |
| `outcomes` | Top level | Nonempty array of unique outcome names. The reserved names (`failed`, `exhausted`, `unmet`) are not allowed. Default `["ok"]` |
| `outputSchemas` | Top level | Object keyed by declared outcome: the schema of the run's output when it ends with that outcome |
| `workflows` | Root only | Every child definition of the closure, keyed by its `name` |
| `outcome` | `complete` node | The ending outcome: one of the declared outcomes. Default `ok` |
| `workflow` | Action | The name of an entry of the root's `workflows` |

Every declared outcome MUST be the `outcome` of at least one `complete` node, so a caller never has to route an outcome that can't happen.

A completed run records its ending outcome beside its result (execution §2).

## 3. Workflow actions and their contract

A workflow action has exactly two members: `workflow` and `effect`. Its contract is taken from its child:

| Contract field | Value |
| --- | --- |
| `outcomes` | The child's `outcomes` |
| `inputSchema` | The child's `inputSchema` |
| `outputSchemas` | The child's `outputSchemas` |
| `effect` | As written on the workflow action, limited by W3 |
| `retry.maxAttempts` | 1 |

Every core rule that reads an action contract reads this one. In particular, `route.incomplete` (definition §3) requires the caller to route every ending of the child.

## 4. The closure in one definition

A normalized definition carries its whole closure in `workflows`.

- A frontend that compiles a caller finds the source workflow each workflow action names (notation §1). It compiles that workflow and puts it under the caller's `workflows`, and does the same for every child of that child, into the same root map.
- Each entry is a complete definition. Its workflow actions name other entries of the same map, and it has no `workflows` of its own.
- A child named by several actions, or at several depths, appears once.

Because the closure is part of the definition:

- **Pinning.** A run pins its definition (state §1), so it pins every child with it when it starts. A new deployment of a child doesn't change a running caller.
- **Identity.** A definition's identity covers its `workflows` (distribution).
- **Validation.** A validator checks the caller and every child together, with no host. A host only needs to support the profile.

## 5. Static rules

A validator MUST reject each of these before any side effect. Each entry of `workflows` is also validated as a definition, under its own `requires`.

| ID | Rule |
| --- | --- |
| S1 | `outcomes`, `outputSchemas`, `workflows`, a `complete` node's `outcome`, or a workflow action, in a definition that doesn't declare `subworkflows` |
| S2 | `outcomes` empty, repeating a name, or using a reserved or malformed name |
| S3 | A `complete` node's `outcome` that isn't a declared outcome; when `outcomes` is absent, one that isn't `ok` |
| S4 | A declared outcome that no `complete` node ends with |
| S5 | An `outputSchemas` key that isn't a declared outcome |
| S6 | `outcome` on a node that isn't `complete` |
| W1 | A workflow action whose `workflow` names no entry of the root's `workflows` |
| W2 | A workflow action with `outcomes`, `inputSchema`, `outputSchemas`, `retry` or `capabilities` |
| W3 | A workflow action whose effect isn't `unsafe`, while its child's closure contains an action whose effect is `unsafe` |
| W4 | A definition that reaches itself through workflow actions, directly or through other definitions. A child naming the root is included |
| W5 | An activity with `params` whose action is a workflow action |
| W6 | A `workflows` key that differs from its entry's `name`; `workflows` in an entry; an entry that no workflow action of the closure names |

## 6. Execution

The caller's transition is unchanged: to it, a workflow action is an action that completes later (invocation §1, dimension 2). Everything below is what a host does when it runs the invocation. The pure transition needs no knowledge of it (execution §1).

**Identity.** A host MUST run an invocation of a workflow action as a child run of the named entry of the caller's pinned `workflows`. The child's run ID is derived deterministically from the caller's run ID and the invocation ID, and the run is created idempotently by that request (state §2, `createRun`). The invocation is `accepted`, and its operation handle identifies the child run.

- A lost acknowledgement is recovered by reattaching (invocation §2): invoking the same invocation again MUST find the same child run, not start another.
- Reattaching is part of one attempt.
- A re-visit of the activity is a new invocation (invocation §3), so it starts a new child.

**Input.** The child's `input` MUST be the invocation's evaluated input. The child sees nothing else of the caller: not its `nodes`, its `from` or its `run`. The child's `run` is its own identity.

**Result.** When the child run ends, the host completes the caller's invocation:

| Child ends | Caller's invocation |
| --- | --- |
| `completed` | Success, with the ending outcome and the child's output |
| `failed` | Failure, not retryable, with the child's error. The caller takes its `failed` route, or fails (execution §3) |
| `cancelled` by anything but the caller | Failure, not retryable, with the code `subworkflows.child-cancelled` |

**Limits.** The child counts its own visits and activations under its own `limits`. In the caller, a child run is one visit and one activation, whatever the child loops through. A host SHOULD bound the depth of nested child runs and the number open at once, and say so in its conformance manifest.

**Signals.** A signal names a run (invocation §4). A child's `await-signal` node waits in the child run, and a signal for it is sent to the child run. The caller's signal matching never looks into its children, and a child never receives its caller's signals.

**Intervention.** A child that is `needs-intervention` is resolved in the child run. The caller stays `running` while it waits.

**Cancellation and stopping.** When the caller's transition sends a cancel command for a workflow action's invocation, the host MUST cancel the child run, which then follows execution §5. A child holding an `unsafe` invocation goes `stopping`, and W3 makes the workflow action `unsafe` in that case. The caller's own transition therefore also goes `stopping`, and it ends when the child's result arrives. A child cancelled by its caller completes the invocation as a failure, which execution §5 records and routes nowhere.

**Unknown results.** A result is `unknown` only when the host can't reach the child run's state at all. With an attempt cap of 1, execution §4 then parks the invocation for an explicit resolution, whatever its effect. A `resolve` of it is recorded in the caller. It does not end, change or replace the child run.

## 7. SWL-DOT

| Location | Attribute | Meaning |
| --- | --- | --- |
| node | `outcome` | Only on a `complete` node: the ending outcome. `ok` if omitted |

`outcome` is authoritative in DOT, like `kind` and `on`, and `settings.json` MUST NOT supply it. In `settings.json`:

- `outcomes` and `outputSchemas` sit next to `inputSchema`;
- a workflow action is an entry of `actions` with `workflow` and `effect`.

`workflows` is never written in source. The frontend builds it (§4).

## 8. Inspection

A state view (state §3) of a completed run SHOULD show its ending outcome. A view of a caller SHOULD list each open child run among its outstanding operations, with the child's run ID, status, blocker and the signals it waits for. A person following the caller can then find what a child needs.

## 9. Security and resource limits

- A child receives only its mapped input. It can't read the caller's data, signals or identity.
- Naming a child grants it nothing. A host resolves and authorizes the bindings of every action in the closure before any effect (definition §6). A child's capabilities are those its own actions need, never the caller's.
- A child that waits forever holds its caller. This profile has no timers, so hosts SHOULD apply deadlines to invocations (invocation §5), workflow actions included.

## 10. Not in this profile

These are rejected or left to hosts until a profile specifies them:

- embedded sub-processes, whose nodes run in the caller's run;
- signals addressed through the caller, such as `review/approve`;
- milestones that a child reports while it still runs;
- a contract written on a workflow action, even a compatible one;
- a host replacing a child without changing the caller;
- recursion;
- detached children.

RFC 0002 §13 lists the open questions.
