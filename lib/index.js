/**
 * Let an auxiliary model call inherit the reasoning effort the session selected.
 *
 * The agent loop builds its request as `{...header.config, ...}`, and
 * `header.config.reasoningEffort` carries the effort the session picked. A
 * hand-built call is a different matter: Auto review's `classifyRisk()` sends
 * `{provider, model, system, messages, temperature, sessionId, purpose,
 * signal}` and nothing else. With no effort on the request and no default on
 * the route, the pi-ai adapter dispatches its "not thinking" branch, which for
 * `openai-responses` spells `reasoning: {effort: "none"}` whenever the model's
 * `thinkingLevelMap.off` is absent — and a gateway that supports only
 * low/medium/high/xhigh/max rejects the call with HTTP 400. Every tool call
 * then fails its review before the tool body runs.
 *
 * This plugin closes that gap at the `llm/stream` waterfall, which receives the
 * whole `GenerateOptions` and hands back the chunk stream: it remembers the
 * effort each route's requests actually carried, and re-dispatches a request
 * that omitted one with the remembered effort filled in. The route's own
 * history is the only source, so an effort is never invented — it is one the
 * same provider and model already accepted.
 *
 * What it does not do: it does not fix the adapter's `off` dispatch, and it
 * cannot help a session that never selected an effort. Both are the core's.
 *
 * @module @argszero/dsh-reasoning-effort-inherit
 */

export const name = 'reasoning-effort-inherit'

/** Effort observed per route, keyed by provider and model. */
const observed = new Map()

/** Requests this plugin created, so its own re-dispatch is not re-dispatched. */
const redispatching = new WeakSet()

/**
 * Register the `llm/stream` listener. The plugin asks for no service: the
 * request and the runtime the event binds are the whole input it needs.
 * @param ctx - the Cordis context this plugin is mounted in.
 */
export function apply(ctx) {
  ctx.on('llm/stream', function (options, next) {
    if (redispatching.has(options)) return next()
    const key = routeKey(options)
    if (key === undefined) return next()
    if (options.reasoningEffort !== undefined) {
      observed.set(key, options.reasoningEffort)
      return next()
    }
    const inherited = observed.get(key)
    if (inherited === undefined) return next()
    const request = { ...options, reasoningEffort: inherited }
    redispatching.add(request)
    return dispatch(this, request)
  }, { prepend: true })
}

/**
 * Identity of one exact route. A request naming no provider or model is left
 * alone: nothing can be inherited across an unknown route.
 * @param options - the request as observed at the waterfall.
 * @returns the route key, or `undefined` when the request names no route.
 */
function routeKey(options) {
  if (options === null || typeof options !== 'object') return undefined
  const provider = options.provider
  const model = options.model
  if (typeof provider !== 'string' || provider.length === 0) return undefined
  if (typeof model !== 'string' || model.length === 0) return undefined
  return `${provider}\u0000${model}`
}

/**
 * Call the runtime back with the corrected request, so the whole waterfall —
 * not only the adapter — sees it.
 * @param runtime - the `LlmRuntime` the event is bound to.
 * @param request - the request carrying the inherited effort.
 * @returns the chunk stream for that request.
 */
function dispatch(runtime, request) {
  if (runtime === null || typeof runtime !== 'object' || typeof runtime.stream !== 'function') {
    throw new TypeError('reasoning-effort-inherit: llm/stream was dispatched without an LlmRuntime as `this`')
  }
  return runtime.stream(request)
}

/**
 * Forget every observed effort. Exposed for tests and for a caller that wants
 * the plugin to start from an empty memory after a configuration change.
 */
export function forgetObservedEfforts() {
  observed.clear()
}

/**
 * Read the effort recorded for one route, if any.
 * @param provider - provider route key.
 * @param model - exact model id.
 * @returns the recorded effort, or `undefined`.
 */
export function observedEffort(provider, model) {
  return observed.get(`${provider}\u0000${model}`)
}
