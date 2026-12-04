/** Minimal shape of one stream chunk this plugin passes through untouched. */
export type StreamChunk = { readonly type: string; readonly [field: string]: unknown }

/** The request as observed at the `llm/stream` waterfall. */
export interface GenerateOptions {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
  readonly [field: string]: unknown
}

/** Plugin name mounted by the Cordis loader. */
export declare const name: 'reasoning-effort-inherit'

/** Register the `llm/stream` listener. */
export declare function apply(ctx: {
  on(
    event: 'llm/stream',
    listener: (
      this: { stream(request: GenerateOptions): AsyncIterable<StreamChunk> },
      options: GenerateOptions,
      next: () => AsyncIterable<StreamChunk>,
    ) => AsyncIterable<StreamChunk>,
    options?: { prepend?: boolean },
  ): () => void
}): void

/** Forget every observed effort. */
export declare function forgetObservedEfforts(): void

/** Read the effort recorded for one route, if any. */
export declare function observedEffort(provider: string, model: string): string | undefined
