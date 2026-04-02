/**
 * PersistenceService — JSONL-backed token history store.
 *
 * Storage format: one JSON object per line in `token_history.jsonl`, located in
 * VS Code's global storage directory (~/.antigravity/globalStorage/pqub.altimeter/).
 *
 * Design decisions:
 *   - JSONL over SQLite: zero native module dependencies, trivially debuggable.
 *   - Append-only writes: safe for concurrent extension initialization; we only
 *     compact (rewrite) when deduplication is needed.
 *   - No auto-pruning: history is kept indefinitely per user decision.
 *   - LS version wins on dedup: the Language Server may have newer data for a
 *     conversation that is already on disk.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { PersistedConversation } from '../shared/types';
import { logger } from '../core/Logger';

/** Filename inside globalStorageUri that holds the raw JSONL log. */
const HISTORY_FILE = 'token_history.jsonl';

export class PersistenceService {
	private static _storagePath: string | undefined;
	private static _appendsSinceCompact = 0;
	private static readonly _COMPACT_THRESHOLD = 50;

	// ─────────────────────────────────────────────────────────────────────────
	// Initialization
	// ─────────────────────────────────────────────────────────────────────────

	/**
	 * Must be called once during `activate()` before any read/write operation.
	 * Creates the storage directory if it does not yet exist.
	 */
	static async init(globalStorageUri: vscode.Uri): Promise<void> {
		const dir = globalStorageUri.fsPath;
		try {
			await fs.promises.mkdir(dir, { recursive: true });
		} catch (err: any) {
			// mkdir with recursive: true only throws if the path is invalid, not if it exists.
			logger.error(`[PersistenceService] Failed to create storage dir: ${err.message}`);
			throw err;
		}
		this._storagePath = path.join(dir, HISTORY_FILE);
		logger.info(`[PersistenceService] Storage path: ${this._storagePath}`);
	}

	// ─────────────────────────────────────────────────────────────────────────
	// Read
	// ─────────────────────────────────────────────────────────────────────────

	/**
	 * Returns all persisted conversations as a map keyed by cascadeId.
	 * Handles missing file gracefully (fresh install → empty map).
	 * Silently skips malformed lines to survive partial writes.
	 */
	static async readAll(): Promise<Map<string, PersistedConversation>> {
		this._assertInitialized();
		const map = new Map<string, PersistedConversation>();

		let raw: string;
		try {
			raw = await fs.promises.readFile(this._storagePath!, 'utf-8');
		} catch (err: any) {
			if (err.code === 'ENOENT') {
				// Fresh install — no history yet.
				return map;
			}
			logger.error(`[PersistenceService] Read error: ${err.message}`);
			return map;
		}

		const lines = raw.split('\n');
		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed) {
				continue; // Skip blank lines
			}
			try {
				const record = JSON.parse(trimmed) as PersistedConversation;
				if (record.cascadeId) {
					// Last occurrence wins — handles duplicate cascadeIds from prior appends
					map.set(record.cascadeId, record);
				}
			} catch {
				// Silently skip malformed lines (e.g. from a partial write crash)
				logger.info(`[PersistenceService] Skipping malformed line`);
			}
		}

		logger.info(`[PersistenceService] Loaded ${map.size} persisted conversations`);
		return map;
	}

	// ─────────────────────────────────────────────────────────────────────────
	// Write
	// ─────────────────────────────────────────────────────────────────────────

	/**
	 * Appends a single conversation record to the JSONL file.
	 * Fast (O(1) write). Use `compact()` after batch operations to remove duplicates.
	 */
	static async append(record: PersistedConversation): Promise<void> {
		this._assertInitialized();
		const line = JSON.stringify(record) + '\n';
		try {
			await fs.promises.appendFile(this._storagePath!, line, 'utf-8');
		} catch (err: any) {
			logger.error(`[PersistenceService] Append error: ${err.message}`);
		}
	}

	/**
	 * Persists a batch of conversations.
	 * Reads the existing log first, merges (LS version wins on conflict), then
	 * rewrites the file with one canonical line per cascadeId.
	 *
	 * Use this after the Statistics panel fetches fresh LS data.
	 */
	static async upsertBatch(incoming: PersistedConversation[]): Promise<void> {
		this._assertInitialized();
		if (incoming.length === 0) {
			return;
		}

		// Load existing records
		const existing = await this.readAll();

		// Merge: incoming (LS) wins over disk on conflict
		for (const record of incoming) {
			existing.set(record.cascadeId, record);
		}

		// Rewrite the entire file (compact)
		await this._writeAll(existing);
		logger.info(
			`[PersistenceService] Upserted ${incoming.length} records (total: ${existing.size})`,
		);
	}

	/**
	 * Persists a single conversation from the sidebar's live session view.
	 * Appends a line for speed; triggers compaction after enough appends to
	 * prevent unbounded file growth when the user never opens the Statistics panel.
	 */
	static async upsertOne(record: PersistedConversation): Promise<void> {
		this._assertInitialized();
		await this.append(record);
		this._appendsSinceCompact++;
		if (this._appendsSinceCompact >= this._COMPACT_THRESHOLD) {
			this._appendsSinceCompact = 0;
			this.compact().catch((err) => {
				logger.error(`[PersistenceService] Auto-compact error: ${err.message}`);
			});
		}
	}

	/**
	 * Reads all records, deduplicates by cascadeId, and rewrites the file.
	 * Called automatically after enough sidebar appends.
	 */
	static async compact(): Promise<void> {
		this._assertInitialized();
		const all = await this.readAll();
		await this._writeAll(all);
		logger.info(`[PersistenceService] Compacted to ${all.size} unique records`);
	}

	// ─────────────────────────────────────────────────────────────────────────
	// Export
	// ─────────────────────────────────────────────────────────────────────────

	/**
	 * Returns a CSV string of all persisted history for user export.
	 * Columns: Date, CascadeId, Model, InputTokens, OutputTokens, CacheReadTokens, Calls
	 */
	static async exportToCsv(): Promise<string> {
		const all = await this.readAll();
		const rows: string[] = ['Date,CascadeId,Model,InputTokens,OutputTokens,CacheReadTokens,Calls'];

		const sorted = Array.from(all.values()).sort((a, b) => b.date.localeCompare(a.date));
		for (const conv of sorted) {
			for (const [model, stats] of Object.entries(conv.models)) {
				const row = [
					conv.date,
					conv.cascadeId,
					`"${model.replace(/"/g, '""')}"`, // Escape quotes in model names
					stats.inputTokens,
					stats.outputTokens,
					stats.cacheReadTokens,
					stats.calls,
				].join(',');
				rows.push(row);
			}
		}

		return rows.join('\n');
	}

	// ─────────────────────────────────────────────────────────────────────────
	// Helpers
	// ─────────────────────────────────────────────────────────────────────────

	/** Returns the path to the history file for display purposes. */
	static getStoragePath(): string {
		return this._storagePath ?? '(not initialized)';
	}

	/** Rewrites the entire JSONL file from a map (compacts duplicates). */
	private static async _writeAll(map: Map<string, PersistedConversation>): Promise<void> {
		const lines = Array.from(map.values())
			.map((r) => JSON.stringify(r))
			.join('\n');
		await fs.promises.writeFile(this._storagePath!, lines + (lines ? '\n' : ''), 'utf-8');
	}

	private static _assertInitialized(): void {
		if (!this._storagePath) {
			throw new Error(
				'[PersistenceService] Not initialized. Call PersistenceService.init() first.',
			);
		}
	}
}
