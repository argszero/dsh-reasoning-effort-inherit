import assert from 'node:assert/strict'
import { test } from 'node:test'

import { apply, forgetObservedEfforts, name as pluginName, observedEffort } from '../lib/index.js'

/** Collect an async iterable into an array. */
async function collect(iterable) {
  const out = []
  for await (const item of iterable) out.push(item)
  return out
}

/** Adapter-shaped chunk stream a fake runtime hands back. */
function adapterChunks(tag) {
  return (async function* () {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: tag }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
}

/**
 * A context that records listeners, and a runtime whose `stream` behaves like
 * the real waterfall: it runs the registered listeners again, so a plugin that
 * re-dispatches without a guard would recurse here exactly as it would there.
 */
function harness() {
  const registrations = []
  const listeners = []
  let adapterCalls = 0
  const ctx = {
    registrations,
    on(event, listener, options) {
      assert.equal(event, 'llm/stream')
      registrations.push(options)
      if (options?.prepend) listeners.unshift(listener)
      else listeners.push(listener)
      return () => {}
    },
  }
  const runtime = {
    calls: [],
    get adapterCalls() { return adapterCalls },
    stream(request) {
      this.calls.push(request)
      const queue = [...listeners]
      const step = () => {
        const listener = queue.shift()
        if (!listener) {
          adapterCalls += 1
          return adapterChunks(`adapter:${request.reasoningEffort ?? 'none'}`)
        }
        let called = false
        const next = () => {
          if (called) throw new Error('next() called multiple times')
          called = true
          return step()
        }
        return listener.call(runtime, request, next)
      }
      return step()
    },
  }
  apply(ctx)
  return { ctx, runtime, listeners }
}

/** One loop-built request: frozen, and carrying the session's effort. */
function loopRequest(provider, model, effort) {
  const request = { provider, model, messages: [], sessionId: 's1' }
  if (effort !== undefined) request.reasoningEffort = effort
  return Object.freeze(request)
}

/** One hand-built request: what Auto review sends — no effort at all. */
function reviewRequest(provider, model) {
  return {
    provider,
    model,
    system: 'review policy',
    messages: [],
    temperature: 0,
    sessionId: 's1',
    purpose: 'auto-review',
  }
}

test.beforeEach(() => forgetObservedEfforts())

test('an auxiliary call inherits the effort the session already sent', async () => {
  const { runtime } = harness()

  // The session's own turn goes first and names its effort.
  await collect(runtime.stream(loopRequest('gateway', 'm1', 'max')))
  assert.equal(observedEffort('gateway', 'm1'), 'max')

  // Auto review's call omits it; the guard fills it in before the adapter sees it.
  const chunks = await collect(runtime.stream(reviewRequest('gateway', 'm1')))

  // Two requests reach the runtime: the review's own, then the corrected copy
  // the plugin re-dispatches. The adapter behind them runs once.
  assert.equal(runtime.calls.length, 3)
  assert.equal(runtime.calls[1].purpose, 'auto-review')
  assert.equal(runtime.calls[2].reasoningEffort, 'max')
  assert.deepEqual(chunks.map(chunk => chunk.type), ['block-start', 'text-delta', 'finish'])
  assert.equal(chunks[1].text, 'adapter:max')
})

test('a request that already names an effort is passed through untouched', async () => {
  const { runtime } = harness()
  const own = reviewRequest('gateway', 'm1')
  own.reasoningEffort = 'low'

  await collect(runtime.stream(own))

  assert.equal(runtime.calls.length, 1)
  assert.equal(runtime.calls[0], own)
})

test('a different route inherits nothing from another route', async () => {
  const { runtime } = harness()
  await collect(runtime.stream(loopRequest('gateway', 'm1', 'max')))

  await collect(runtime.stream(reviewRequest('gateway', 'm2')))

  assert.equal(runtime.calls[1].reasoningEffort, undefined)
})

test('a route with no observed effort is left alone', async () => {
  const { runtime } = harness()
  const request = reviewRequest('gateway', 'fresh')

  await collect(runtime.stream(request))

  assert.equal(runtime.calls[0], request)
  assert.equal(request.reasoningEffort, undefined)
})

test('re-dispatch runs the adapter once, not twice', async () => {
  const { runtime } = harness()
  await collect(runtime.stream(loopRequest('gateway', 'm1', 'high')))
  const before = runtime.adapterCalls

  await collect(runtime.stream(reviewRequest('gateway', 'm1')))

  assert.equal(runtime.adapterCalls - before, 1)
  assert.equal(runtime.calls.length, 3)
  assert.equal(runtime.calls[2].reasoningEffort, 'high')
})

test('an explicit "off" is inherited verbatim rather than rewritten', async () => {
  const { runtime } = harness()
  await collect(runtime.stream(loopRequest('gateway', 'm1', 'off')))

  await collect(runtime.stream(reviewRequest('gateway', 'm1')))

  assert.equal(runtime.calls.at(-1).reasoningEffort, 'off')
})

test('the newest observation wins when a session changes effort', async () => {
  const { runtime } = harness()
  await collect(runtime.stream(loopRequest('gateway', 'm1', 'low')))
  await collect(runtime.stream(loopRequest('gateway', 'm1', 'xhigh')))

  await collect(runtime.stream(reviewRequest('gateway', 'm1')))

  assert.equal(observedEffort('gateway', 'm1'), 'xhigh')
  assert.equal(runtime.calls.at(-1).reasoningEffort, 'xhigh')
})

test('a request naming no route is passed through without recording', async () => {
  const { runtime } = harness()
  const request = { model: 'm1', messages: [] }

  await collect(runtime.stream(request))

  assert.equal(runtime.calls[0], request)
})

test('the plugin registers as the outermost layer', () => {
  const { ctx } = harness()
  assert.equal(ctx.registrations.length, 1)
  assert.equal(ctx.registrations[0]?.prepend, true)
})

test('the plugin advertises the name the patch row mounts', () => {
  assert.equal(pluginName, 'reasoning-effort-inherit')
})
