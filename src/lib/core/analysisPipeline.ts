// The pipeline that turns one request into a plan. The stages themselves are in pipelineStages.ts.

import type { Providers } from '@/lib/ai/aiProviders'
import { logger } from '@/lib/logger'

import type { AdapterDefinition, AdapterManifest, Extraction, PlanDraft } from './adapterContract'
import type { AnalyzeRequest, Evidence, GateResult, Plan } from './bridgeSchemas'
import { ModelCalls } from './parallelModelCalls'
import { decidedPlan, degradedPlan, gateStage, intake, mediaFloor, withLedger } from './pipelineStages'

/**
 * The pipeline reads top to bottom in `runTyped`: intake, model calls, media floor, confidence gates, verification
 * and plan. Each stage returns the ledger notes it produced; the ledger is chained once, in `withLedger`, when the
 * plan is complete.
 */

interface DraftInput<TExtract extends Extraction> {
  request: AnalyzeRequest
  text: string
  extract: TExtract
  gates: GateResult[]
}

/** Runs one request through every stage and returns a validated plan; holds the model-call cache. */
export class Pipeline {
  private readonly models: ModelCalls

  constructor(private readonly providers: Providers) {
    this.models = new ModelCalls(providers)
  }

  /** Opens the adapter's typed definition, so every stage is checked against its extraction type. */
  run(adapter: AdapterManifest, request: AnalyzeRequest): Promise<Plan> {
    return adapter.withDefinition((definition) => this.runTyped(definition, request))
  }

  private async runTyped<TExtract extends Extraction>(
    adapter: AdapterDefinition<TExtract>,
    request: AnalyzeRequest,
  ): Promise<Plan> {
    const start = intake(adapter, request)
    const { text, media, floor } = start
    const models = await this.models.run(adapter, text, media)
    const notesAfterModels = [...start.notes, ...models.notes]
    if (models.extract === undefined) return withLedger(degradedPlan(adapter.id, floor), notesAfterModels)
    const merged = mediaFloor(adapter, floor, models.extract)
    const gates = gateStage(models.gates)
    const notesBeforePlan = [...notesAfterModels, ...merged.notes, ...gates.notes]
    try {
      const draftInput = { request, text, extract: models.extract, gates: gates.gates }
      const { evidence, draft } = await this.verifyAndDraft(adapter, draftInput)
      const decision = { adapterId: adapter.id, floor: merged.floor, evidence, draft, gateStage: gates }
      return withLedger(decidedPlan(decision), notesBeforePlan)
    } catch (error) {
      logger.error('plan_build_failed', { adapter: adapter.id, error })
      return withLedger(degradedPlan(adapter.id, floor), notesBeforePlan)
    }
  }

  /** The only stage with I/O after the model calls: public-data lookups, then the adapter's plan. */
  private async verifyAndDraft<TExtract extends Extraction>(
    adapter: AdapterDefinition<TExtract>,
    input: DraftInput<TExtract>,
  ): Promise<{ evidence: Evidence[]; draft: PlanDraft }> {
    const { request, text, extract, gates } = input
    const place = { lat: request.lat, lon: request.lon }
    const evidence = await adapter.verify(extract, { providers: this.providers, ...place })
    const draft = await adapter.plan({ text, extract, evidence, gates, now: this.providers.now(), ...place })
    return { evidence, draft }
  }
}
