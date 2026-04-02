export interface ConversationDescription {
	id: string;
	summary: string;
	lastModified: string;
	stepCount?: number;
}

export interface ModelStats {
	displayName: string;
	calls: number;
	input: number;
	output: number;
	cacheRead: number;
}

export interface AggregatedStats {
	totalCalls: number;
	totalInput: number;
	totalOutput: number;
	totalCacheRead: number;
	lastContextSize: number;
	modelBreakdown: ModelStats[];
}

export type WebviewMessage =
	| { command: 'status'; data: { user: string; connected: boolean } }
	| { command: 'conversations'; data: ConversationDescription[] }
	| { command: 'stats'; data: AggregatedStats }
	| { command: 'error'; message: string };

export type ExtensionMessage =
	| { command: 'refresh' }
	| { command: 'selectConversation'; id: string };

// ─────────────────────────────────────────────────────────────────────────────
// Statistics Panel Types
// ─────────────────────────────────────────────────────────────────────────────

export interface DailyModelStats {
	date: string; // YYYY-MM-DD
	models: Record<
		string,
		{
			inputTokens: number;
			outputTokens: number;
			cacheReadTokens: number;
			calls: number;
		}
	>;
	totals: {
		inputTokens: number;
		outputTokens: number;
		cacheReadTokens: number;
	};
	cacheEfficiency: number; // percentage (0-100)
}

// ─────────────────────────────────────────────────────────────────────────────
// Persistence Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One record in token_history.jsonl.
 *
 * Keyed by `cascadeId`. On dedup, the Language Server version wins because it
 * may have data more recent than what was last flushed to disk.
 */
export interface PersistedConversation {
	/** Cascade (conversation) identifier — primary key for dedup. */
	cascadeId: string;
	/** Wall-clock date of the conversation's first call. YYYY-MM-DD local time. */
	date: string;
	/** ISO timestamp of the last time this record was written. */
	lastUpdated: string;
	/** Per-model token and call counts for this conversation. */
	models: Record<
		string,
		{
			inputTokens: number;
			outputTokens: number;
			cacheReadTokens: number;
			calls: number;
		}
	>;
}

export type StatsPanelToExtension = { command: 'generateStats' } | { command: 'exportCsv' };

export type ExtensionToStatsPanel =
	| { command: 'loading'; message: string }
	| { command: 'statsReady'; data: DailyModelStats[] }
	| { command: 'error'; message: string };
