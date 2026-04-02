/**
 * CostService — Estimates equivalent API cost from token usage.
 *
 * These are NOT actual charges. Antigravity bundles model access into a
 * subscription, so there is no per-token billing. This service calculates
 * what the same token usage *would cost* at public API rates for equivalent
 * models, useful as a "value received" metric.
 *
 * Design decisions:
 *   - Pure functions, no state — takes data in, returns estimates.
 *   - Unknown models silently return $0 (no crash, no confusing numbers).
 *   - All costs in USD, always prefixed with "~" in UI to signal approximation.
 *   - Cache read tokens use model-specific cache pricing if available,
 *     otherwise fall back to the standard input rate.
 */

import { getPricingForDisplayName, PRICING_LAST_UPDATED } from '../shared/ModelCatalog';
import { DailyModelStats, PersistedConversation } from '../shared/types';

export interface CostEstimate {
	/** Total estimated cost in USD across all models and days. */
	total: number;
	/** Cost breakdown by model display name. */
	byModel: Record<string, number>;
	/** Cost breakdown by date (YYYY-MM-DD). */
	byDay: Record<string, number>;
	/** Date the pricing data was last verified. */
	pricingDate: string;
}

export class CostService {
	/**
	 * Estimates cost from persisted conversation records.
	 */
	static estimateFromPersisted(records: PersistedConversation[]): CostEstimate {
		const byModel: Record<string, number> = {};
		const byDay: Record<string, number> = {};
		let total = 0;

		for (const conv of records) {
			let dayCost = 0;
			for (const [displayName, stats] of Object.entries(conv.models)) {
				const cost = this._estimateModelCost(
					displayName,
					stats.inputTokens,
					stats.outputTokens,
					stats.cacheReadTokens,
				);
				byModel[displayName] = (byModel[displayName] || 0) + cost;
				dayCost += cost;
				total += cost;
			}
			byDay[conv.date] = (byDay[conv.date] || 0) + dayCost;
		}

		return { total, byModel, byDay, pricingDate: PRICING_LAST_UPDATED };
	}

	/**
	 * Estimates cost from daily aggregated stats (as used by the Statistics panel).
	 */
	static estimateFromDaily(days: DailyModelStats[]): CostEstimate {
		const byModel: Record<string, number> = {};
		const byDay: Record<string, number> = {};
		let total = 0;

		for (const day of days) {
			let dayCost = 0;
			for (const [displayName, stats] of Object.entries(day.models)) {
				const cost = this._estimateModelCost(
					displayName,
					stats.inputTokens,
					stats.outputTokens,
					stats.cacheReadTokens,
				);
				byModel[displayName] = (byModel[displayName] || 0) + cost;
				dayCost += cost;
				total += cost;
			}
			byDay[day.date] = (byDay[day.date] || 0) + dayCost;
		}

		return { total, byModel, byDay, pricingDate: PRICING_LAST_UPDATED };
	}

	/**
	 * Formats a cost value for display. Uses "~$" prefix to signal approximation.
	 * - >= $1:    ~$12.34
	 * - < $1:     ~$0.42
	 * - < $0.01:  <$0.01
	 * - zero:     $0.00
	 */
	static formatCost(usd: number): string {
		if (usd === 0) {
			return '$0.00';
		}
		if (usd < 0.01) {
			return '<$0.01';
		}
		return `~$${usd.toFixed(2)}`;
	}

	// ─────────────────────────────────────────────────────────────────────────
	// Internal
	// ─────────────────────────────────────────────────────────────────────────

	/**
	 * Calculates the estimated cost for a single model's token usage.
	 * Returns 0 for unknown or unpriced models.
	 */
	private static _estimateModelCost(
		displayName: string,
		inputTokens: number,
		outputTokens: number,
		cacheReadTokens: number,
	): number {
		const pricing = getPricingForDisplayName(displayName);
		if (!pricing) {
			return 0;
		}

		const inputCost = (inputTokens / 1_000_000) * pricing.inputPerMTok;
		const outputCost = (outputTokens / 1_000_000) * pricing.outputPerMTok;

		// Cache reads use the dedicated rate if available, otherwise input rate
		const cacheRate = pricing.cacheReadPerMTok ?? pricing.inputPerMTok;
		const cacheCost = (cacheReadTokens / 1_000_000) * cacheRate;

		return inputCost + outputCost + cacheCost;
	}
}
