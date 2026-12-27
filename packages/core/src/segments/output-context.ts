/** What the static functions read for one output being built (tricc#207 §1.3). */
export interface OutputContext {
  /** The statement's `options.key`: `cht`, `cht_hf`, `fhir`, … (`OutputStrategy()`). */
  key: string
  strategy: string
  /** `features`, `retrieval_contexts` and `populate_contexts` (`HasCapability()`). */
  capabilities: Set<string>
  /** `outputs.<key>` after the defaults of the statement's options schema (`OutputOption()`). */
  options: Record<string, unknown>
}
