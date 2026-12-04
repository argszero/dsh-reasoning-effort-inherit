# @argszero/dsh-reasoning-effort-inherit

A dsh plugin that keeps an auxiliary model call from being rejected for a reasoning effort the session never chose.

## The gap

The agent loop builds its model request as `{...header.config, ...}`, so the effort the session selected rides `reasoningEffort` on the request. A hand-built call does not: Auto review's `classifyRisk()` sends `provider`, `model`, `system`, `messages`, `temperature`, `sessionId`, `purpose` and `signal`, and nothing else (`packages/experimental/auto-review/src/index.ts`).

With no effort on the request and no `reasoning` default on the route, the pi-ai adapter takes its "not thinking" path. For `openai-responses` that path spells `reasoning: {effort: "none"}` whenever the model's `thinkingLevelMap.off` is absent — and `resolveModelReasoning()` leaves `off` absent for a `reasoningEfforts` entry that declares `off: null`, on the reading that pi-ai treats an absent key as "send nothing". A gateway that supports only `low`/`medium`/`high`/`xhigh`/`max` answers HTTP 400, and every tool call fails its review before the tool body runs:

> Auto review of tool "read" failed; its body was not executed: auto-review: reviewer ended with error INVALID_REQUEST: ... Unsupported value: 'none' is not supported with the '<model>' model.

Upstream report: [discussion #14901](https://github.com/deepseek-ai/deepseek-harness/discussions/14901).

## What it does

The plugin listens on the `llm/stream` waterfall, which receives the whole `GenerateOptions` and hands back the chunk stream. It records the effort each `provider` + `model` route's requests actually carried, and when a later request to that same route omits one, it re-dispatches the request with the recorded effort filled in.

The route's own history is the only source. An effort is never invented or guessed: it is one the same provider and model already accepted, which is also why it is safe — a route that rejected an effort would have failed its own turn first.

What it deliberately does not do:

- **It does not touch a request that names an effort**, and it does not touch a route it has never seen a request for. A session sitting on the adapter default stays there.
- **It does not fix the adapter.** `resolveModelReasoning()` leaving `off` absent, and Auto review not passing the session effort through, are both core-side. This plugin corrects the request at the seam, so the artifact does not need a merged upstream change.
- **It does not change stream contents.** Chunks pass through in order, unchanged.
- **An explicit `off` is inherited verbatim.** If the session selected `off`, the auxiliary call gets `off` too, and lands on the same dispatch as before — that branch is the core's to fix, not this plugin's to reinterpret.

## Install

```sh
dsh plugin add github:argszero/dsh-reasoning-effort-inherit
```

Or add the row the bundle ships, in `cordis.yml`:

```yaml
- insert:
    - id: reasoning-effort-inherit
      name: '@argszero/dsh-reasoning-effort-inherit'
```

No configuration and no services.

## Tests

`node --test tests/*.spec.mjs` — 10 cases, including the Auto review shape (a hand-built request with no effort on a route whose turn already ran), cross-route isolation, and a re-dispatch guard that asserts the adapter is reached exactly once. Turn the guard into a pass-through and the four inheritance cases go red while the six pass-through cases stay green: 10 pass becomes 6 pass, 4 fail.

## Licence

MIT.
