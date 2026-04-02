/**
 * Model Catalog - Maps API model IDs to display names and chart colors
 */

interface ModelInfo {
	displayName: string;
	color: string;
	order: number;
	pricing?: {
		/** USD per 1M input tokens */
		inputPerMTok: number;
		/** USD per 1M output tokens */
		outputPerMTok: number;
		/** USD per 1M cached input tokens (if different from input) */
		cacheReadPerMTok?: number;
	};
}

/**
 * Last time pricing data was verified against official API pricing pages.
 * Static prices will drift — this date tells users when to expect staleness.
 */
export const PRICING_LAST_UPDATED = '2026-04-02';

/**
 * Unified model catalog with display names, colors, sort order, and pricing.
 *
 * Pricing sources (as of PRICING_LAST_UPDATED):
 *   Google:     https://ai.google.dev/gemini-api/docs/pricing
 *   Anthropic:  https://platform.claude.com/docs/en/about-claude/pricing
 *   OpenAI:     https://openai.com/api/pricing/
 */
export const MODEL_CATALOG: Record<string, ModelInfo> = {
	MODEL_PLACEHOLDER_M18: {
		displayName: 'Gemini 3 Flash',
		color: '#8AB4F8',
		order: 1,
		pricing: { inputPerMTok: 1.0, outputPerMTok: 6.0, cacheReadPerMTok: 0.2 },
	},
	MODEL_PLACEHOLDER_M8: {
		displayName: 'Gemini 3 Pro (High)',
		color: '#185ABC',
		order: 2,
		pricing: { inputPerMTok: 2.0, outputPerMTok: 12.0, cacheReadPerMTok: 0.5 },
	},
	MODEL_PLACEHOLDER_M7: {
		displayName: 'Gemini 3 Pro (Low)',
		color: '#1A73E8',
		order: 3,
		pricing: { inputPerMTok: 2.0, outputPerMTok: 12.0, cacheReadPerMTok: 0.5 },
	},
	MODEL_PLACEHOLDER_M12: {
		displayName: 'Claude Opus 4.5 (Thinking)',
		color: '#FF6B35',
		order: 4,
		pricing: { inputPerMTok: 5.0, outputPerMTok: 25.0, cacheReadPerMTok: 0.5 },
	},
	MODEL_PLACEHOLDER_M26: {
		displayName: 'Claude Opus 4.6 (Thinking)',
		color: '#D94A2F',
		order: 5,
		pricing: { inputPerMTok: 5.0, outputPerMTok: 25.0, cacheReadPerMTok: 0.5 },
	},
	MODEL_CLAUDE_4_5_SONNET_THINKING: {
		displayName: 'Claude Sonnet 4.5 (Thinking)',
		color: '#E37400',
		order: 6,
		pricing: { inputPerMTok: 3.0, outputPerMTok: 15.0, cacheReadPerMTok: 0.3 },
	},
	MODEL_CLAUDE_4_5_SONNET: {
		displayName: 'Claude Sonnet 4.5',
		color: '#F9AB00',
		order: 7,
		pricing: { inputPerMTok: 3.0, outputPerMTok: 15.0, cacheReadPerMTok: 0.3 },
	},
	MODEL_OPENAI_GPT_OSS_120B_MEDIUM: {
		displayName: 'GPT-OSS 120B (Medium)',
		color: '#10B981',
		order: 8,
		pricing: { inputPerMTok: 0.18, outputPerMTok: 0.8 },
	},
	MODEL_GOOGLE_GEMINI_2_5_FLASH: {
		displayName: 'Gemini 2.5 Flash',
		color: '#4285F4',
		order: 9,
		pricing: { inputPerMTok: 0.625, outputPerMTok: 5.0, cacheReadPerMTok: 0.125 },
	},
	MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE: {
		displayName: 'Gemini 2.5 Flash Lite',
		color: '#81C995',
		order: 10,
		pricing: { inputPerMTok: 0.1, outputPerMTok: 0.4, cacheReadPerMTok: 0.1 },
	},
};

/** Default color for unknown models */
const DEFAULT_COLOR = '#6B7280';

/**
 * Resolves a model ID to its human-readable display name.
 */
export function getModelDisplayName(modelId: string): string {
	return MODEL_CATALOG[modelId]?.displayName || modelId;
}

/**
 * Gets the chart color for a model ID.
 */
export function getModelColor(modelId: string): string {
	return MODEL_CATALOG[modelId]?.color || DEFAULT_COLOR;
}

/**
 * Returns a map of display name -> color for use in webviews
 */
export function getDisplayNameColorMap(): Record<string, string> {
	const map: Record<string, string> = {};
	for (const info of Object.values(MODEL_CATALOG)) {
		map[info.displayName] = info.color;
	}
	return map;
}

/**
 * Returns the sort order for a given display name.
 */
export function getModelOrder(displayName: string): number {
	for (const info of Object.values(MODEL_CATALOG)) {
		if (info.displayName === displayName) {
			return info.order;
		}
	}
	return 999;
}

/**
 * Returns a list of display names sorted by their defined order.
 */
export function getOrderedDisplayNames(): string[] {
	return Object.values(MODEL_CATALOG)
		.sort((a, b) => a.order - b.order)
		.map((info) => info.displayName);
}

/** Pricing shape exposed for CostService consumers. */
export interface ModelPricing {
	inputPerMTok: number;
	outputPerMTok: number;
	cacheReadPerMTok?: number;
}

/**
 * Returns pricing for a display name, or undefined if unknown/unpriced.
 */
export function getPricingForDisplayName(displayName: string): ModelPricing | undefined {
	for (const info of Object.values(MODEL_CATALOG)) {
		if (info.displayName === displayName) {
			return info.pricing;
		}
	}
	return undefined;
}
