/**
 * Shared helpers for building PersistedConversation records.
 *
 * Used by both the sidebar path (extension.ts) and the Statistics panel path
 * (StatisticsPanel.ts) to avoid duplicate record-building logic.
 */

import { AggregatedStats, PersistedConversation } from './types';

/**
 * Formats a Date to a YYYY-MM-DD string.
 */
export function formatDateStr(d: Date): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const da = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${da}`;
}

/**
 * Builds a PersistedConversation from a live AggregatedStats snapshot.
 *
 * Date bucketing priority:
 *   1. `createdAt` (if provided) — the conversation's actual start time
 *   2. `lastModifiedTime` — fallback when createdAt is unavailable
 *   3. Current wall-clock time — last resort
 *
 * @param cascadeId       The cascade (conversation) identifier.
 * @param lastModifiedTime The LS's lastModifiedTime for this cascade.
 * @param stats           Aggregated token stats from StatsService.
 * @param createdAt       Optional createdAt timestamp from metadata.
 */
export function buildPersistedRecord(
	cascadeId: string,
	lastModifiedTime: string | undefined,
	stats: AggregatedStats,
	createdAt?: string,
): PersistedConversation {
	const now = new Date();

	// Date bucketing: prefer createdAt > lastModifiedTime > today
	let dateStr: string;
	if (createdAt) {
		try {
			dateStr = formatDateStr(new Date(createdAt));
		} catch {
			dateStr = formatDateStr(now);
		}
	} else if (lastModifiedTime) {
		try {
			dateStr = formatDateStr(new Date(lastModifiedTime));
		} catch {
			dateStr = formatDateStr(now);
		}
	} else {
		dateStr = formatDateStr(now);
	}

	const models: PersistedConversation['models'] = {};
	for (const m of stats.modelBreakdown) {
		models[m.displayName] = {
			inputTokens: m.input,
			outputTokens: m.output,
			cacheReadTokens: m.cacheRead,
			calls: m.calls,
		};
	}

	return {
		cascadeId,
		date: dateStr,
		lastUpdated: now.toISOString(),
		models,
	};
}
