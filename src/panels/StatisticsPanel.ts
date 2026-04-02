/**
 * StatisticsPanel - WebView Panel for token usage statistics
 *
 * Design: Singleton pattern to ensure only one panel exists.
 * Uses Chart.js for visualization via local bundle.
 *
 * Persistence flow:
 *   1. On "Generate Statistics": load persisted history from disk first (instant).
 *   2. Fetch live data from the LS for the configured historyDays window.
 *   3. Merge: persisted + live, live wins on cascadeId conflict.
 *   4. Render the merged dataset.
 *   5. After render: upsert all live conversations to disk so new history is captured.
 */

import * as vscode from 'vscode';
import { LSClient } from '../core/LSClient';
import { ProcessHunter } from '../core/ProcessHunter';
import { DailyStatsAggregator } from '../services/DailyStatsAggregator';
import { ConversationService } from '../services/ConversationService';
import { PersistenceService } from '../services/PersistenceService';
import {
	getDisplayNameColorMap,
	getOrderedDisplayNames,
	PRICING_LAST_UPDATED,
} from '../shared/ModelCatalog';
import { CostService } from '../services/CostService';
import { PersistedConversation, DailyModelStats } from '../shared/types';
import { buildPersistedRecord } from '../shared/persistenceUtils';
import { TemplateEngine } from '../shared/TemplateEngine';
import { logger } from '../core/Logger';
import { StatsService } from '../services/StatsService';
import htmlTemplate from './templates/statistics.html';

export class StatisticsPanel {
	public static currentPanel: StatisticsPanel | undefined;
	private static readonly viewType = 'altimeter.statisticsPanel';

	private readonly _panel: vscode.WebviewPanel;
	private readonly _extensionUri: vscode.Uri;
	private _disposables: vscode.Disposable[] = [];

	private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri) {
		this._panel = panel;
		this._extensionUri = extensionUri;

		this._panel.webview.html = this._getHtmlForWebview();

		this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

		this._panel.webview.onDidReceiveMessage(
			(message) => this._onMessage(message),
			null,
			this._disposables,
		);
	}

	public static createOrShow(extensionUri: vscode.Uri): void {
		const column = vscode.window.activeTextEditor
			? vscode.window.activeTextEditor.viewColumn
			: undefined;

		if (StatisticsPanel.currentPanel) {
			StatisticsPanel.currentPanel._panel.reveal(column);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			StatisticsPanel.viewType,
			'Altimeter Statistics',
			column || vscode.ViewColumn.One,
			{
				enableScripts: true,
				retainContextWhenHidden: true,
			},
		);

		StatisticsPanel.currentPanel = new StatisticsPanel(panel, extensionUri);
	}

	public dispose(): void {
		StatisticsPanel.currentPanel = undefined;
		this._panel.dispose();
		while (this._disposables.length) {
			const d = this._disposables.pop();
			if (d) {
				d.dispose();
			}
		}
	}

	private async _onMessage(message: { command: string }): Promise<void> {
		if (message.command === 'generateStats') {
			await this._generateStatistics();
		} else if (message.command === 'exportCsv') {
			await this._exportCsv();
		}
	}

	// ─────────────────────────────────────────────────────────────────────────
	// Statistics Generation (with persistence)
	// ─────────────────────────────────────────────────────────────────────────

	private async _generateStatistics(): Promise<void> {
		this._postMessage({ command: 'loading', message: 'Loading history from disk...' });

		// Read config: how many days of history to show
		const historyDays = vscode.workspace
			.getConfiguration('altimeter')
			.get<number>('historyDays', 30);

		// ── Step 1: Fast path — load persisted history from disk ──────────────
		const persistedMap = await PersistenceService.readAll();
		const baseMap = DailyStatsAggregator.aggregateFromPersisted(Array.from(persistedMap.values()));
		logger.info(
			`[StatisticsPanel] Loaded ${persistedMap.size} persisted conversations (${baseMap.size} days)`,
		);

		try {
			// ── Step 2: Fetch live data from the LS ───────────────────────────
			this._postMessage({ command: 'loading', message: 'Fetching live conversations...' });

			const client = await this._getClient();
			if (!client) {
				// Degrade gracefully: render with disk data only
				if (baseMap.size > 0) {
					const diskStats = this._finalizeDailyMap(baseMap);
					const costData = this._computeCostPayload(diskStats);
					this._postMessage({
						command: 'statsReady',
						data: diskStats,
						cost: costData,
						colors: getDisplayNameColorMap(),
					});
					this._postMessage({
						command: 'notice',
						message: 'Language server not connected. Showing persisted history only.',
					});
				} else {
					this._postMessage({ command: 'error', message: 'Language server not connected' });
				}
				return;
			}

			const conversationService = new ConversationService(client);
			const cascades = await conversationService.fetchSortedConversations();
			const filtered = DailyStatsAggregator.filterByModifiedDate(cascades, historyDays);

			this._postMessage({
				command: 'loading',
				message: `Processing ${filtered.length} live conversations...`,
			});

			// ── Step 3: Fetch full data for each live conversation ────────────
			const liveRecords: PersistedConversation[] = [];

			for (const cascade of filtered) {
				try {
					const res = await conversationService.fetchAllData(cascade.cascadeId);

					// Build a PersistedConversation record from raw LS data
					const stats = StatsService.calculateStats(res.metadata, res.steps);
					const createdAt = this._extractCreatedAt(res.metadata);
					const record = buildPersistedRecord(
						cascade.cascadeId,
						cascade.lastModifiedTime,
						stats,
						createdAt,
					);

					liveRecords.push(record);
				} catch {
					// Skip failed fetches — persisted data may still cover this cascade
				}
			}

			// ── Step 4: Merge live into base map (live wins on conflict) ──────
			const liveMap = DailyStatsAggregator.aggregateFromPersisted(liveRecords);
			const mergedMap = this._mergeDailyMaps(baseMap, liveMap);
			const mergedStats = this._finalizeDailyMap(mergedMap);

			const costData = this._computeCostPayload(mergedStats);
			this._postMessage({
				command: 'statsReady',
				data: mergedStats,
				cost: costData,
				colors: getDisplayNameColorMap(),
			});
			logger.info(
				`[StatisticsPanel] Rendered ${mergedStats.length} days (${liveRecords.length} live + disk history)`,
			);

			// ── Step 5: Persist the live data captured during this fetch ──────
			// Fire-and-forget: we don't block the UI render on disk writes.
			const persist = vscode.workspace
				.getConfiguration('altimeter')
				.get<boolean>('persistHistory', true);
			if (persist) {
				PersistenceService.upsertBatch(liveRecords).catch((err) => {
					logger.error(`[StatisticsPanel] Persist error: ${err.message}`);
				});
			}
		} catch (error: any) {
			// If LS fails entirely, render with disk data if available
			if (baseMap.size > 0) {
				const diskStats = this._finalizeDailyMap(baseMap);
				const costData = this._computeCostPayload(diskStats);
				this._postMessage({
					command: 'statsReady',
					data: diskStats,
					cost: costData,
					colors: getDisplayNameColorMap(),
				});
				this._postMessage({
					command: 'notice',
					message: 'Live fetch failed. Showing persisted history only.',
				});
			} else {
				this._postMessage({ command: 'error', message: error.message || 'Unknown error' });
			}
		}
	}

	// ─────────────────────────────────────────────────────────────────────────
	// CSV Export
	// ─────────────────────────────────────────────────────────────────────────

	private async _exportCsv(): Promise<void> {
		try {
			const csv = await PersistenceService.exportToCsv();

			// Check if there's actual data beyond the header row
			const lineCount = csv.split('\n').filter((l) => l.trim()).length;
			if (lineCount <= 1) {
				vscode.window.showInformationMessage(
					'No token history to export. Generate statistics first or enable persistence.',
				);
				return;
			}

			// Prompt for save location
			const uri = await vscode.window.showSaveDialog({
				defaultUri: vscode.Uri.file('altimeter_token_history.csv'),
				filters: { 'CSV Files': ['csv'], 'All Files': ['*'] },
				title: 'Export Token History',
			});

			if (!uri) {
				return; // User cancelled
			}

			await vscode.workspace.fs.writeFile(uri, Buffer.from(csv, 'utf-8'));

			vscode.window.showInformationMessage(`Token history exported to ${uri.fsPath}`);
		} catch (err: any) {
			vscode.window.showErrorMessage(`Export failed: ${err.message}`);
		}
	}

	// ─────────────────────────────────────────────────────────────────────────
	// Helpers
	// ─────────────────────────────────────────────────────────────────────────

	private async _getClient(): Promise<LSClient | null> {
		const hunter = new ProcessHunter();
		const result = await hunter.scanEnvironment();
		if (!result) {
			return null;
		}
		return new LSClient(result.connectPort, result.csrfToken);
	}

	private _postMessage(message: any): void {
		this._panel.webview.postMessage(message);
	}

	/**
	 * Merges two DailyModelStats maps. The `live` map wins over `base` for
	 * overlapping dates — we want LS-fresh data to supersede cached disk data
	 * for the same day.
	 */
	private _mergeDailyMaps(
		base: Map<string, DailyModelStats>,
		live: Map<string, DailyModelStats>,
	): Map<string, DailyModelStats> {
		// Start with a copy of base
		const merged = new Map<string, DailyModelStats>(base);

		// For each live day, merge model-by-model into the base day
		for (const [date, liveDay] of live.entries()) {
			if (!merged.has(date)) {
				merged.set(date, liveDay);
				continue;
			}
			const baseDay = merged.get(date)!;
			for (const [model, liveStats] of Object.entries(liveDay.models)) {
				// Live overwrites base for the same model on the same day
				// (because we re-fetched the full conversation, not a delta)
				baseDay.models[model] = { ...liveStats };
			}
			// Recompute totals after overwrite
			baseDay.totals = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
			for (const stats of Object.values(baseDay.models)) {
				baseDay.totals.inputTokens += stats.inputTokens;
				baseDay.totals.outputTokens += stats.outputTokens;
				baseDay.totals.cacheReadTokens += stats.cacheReadTokens;
			}
			// Recompute cache efficiency
			const totalInput = baseDay.totals.inputTokens + baseDay.totals.cacheReadTokens;
			baseDay.cacheEfficiency =
				totalInput > 0 ? Math.round((baseDay.totals.cacheReadTokens / totalInput) * 100) : 0;
		}

		return merged;
	}

	/** Converts a Map<date, DailyModelStats> to a sorted array for the webview. */
	private _finalizeDailyMap(map: Map<string, DailyModelStats>): DailyModelStats[] {
		const result = Array.from(map.values());
		return result.sort((a, b) => {
			if (a.date === 'Unknown Date') {
				return 1;
			}
			if (b.date === 'Unknown Date') {
				return -1;
			}
			return b.date.localeCompare(a.date);
		});
	}

	/**
	 * Extracts the createdAt timestamp from the first metadata item.
	 * Returns undefined if no timestamp is available.
	 */
	private _extractCreatedAt(metadata: any[]): string | undefined {
		if (metadata.length === 0) {
			return undefined;
		}
		return (
			metadata[0].chatModel?.chatStartMetadata?.createdAt || metadata[0].timestamp || undefined
		);
	}

	/**
	 * Computes cost payload if the showEstimatedCost setting is enabled.
	 * Returns null if the feature is disabled.
	 */
	private _computeCostPayload(stats: DailyModelStats[]): any | null {
		const showCost = vscode.workspace
			.getConfiguration('altimeter')
			.get<boolean>('showEstimatedCost', true);
		if (!showCost) {
			return null;
		}
		const estimate = CostService.estimateFromDaily(stats);
		return {
			total: estimate.total,
			totalFormatted: CostService.formatCost(estimate.total),
			byModel: Object.fromEntries(
				Object.entries(estimate.byModel).map(([k, v]) => [
					k,
					{ raw: v, formatted: CostService.formatCost(v) },
				]),
			),
			byDay: Object.fromEntries(
				Object.entries(estimate.byDay).map(([k, v]) => [
					k,
					{ raw: v, formatted: CostService.formatCost(v) },
				]),
			),
			pricingDate: estimate.pricingDate,
		};
	}

	private _getHtmlForWebview(): string {
		const webview = this._panel.webview;
		const chartJsUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this._extensionUri, 'resources', 'libs', 'chart.min.js'),
		);

		const colorsJson = JSON.stringify(getDisplayNameColorMap());
		const orderJson = JSON.stringify(getOrderedDisplayNames());
		const historyDays = vscode.workspace
			.getConfiguration('altimeter')
			.get<number>('historyDays', 30);
		const storagePath = PersistenceService.getStoragePath();

		// More strict CSP: use webview.cspSource for local assets
		const csp = `default-src 'none'; img-src https:; script-src ${webview.cspSource} 'unsafe-inline'; style-src 'unsafe-inline';`;

		const showCost = vscode.workspace
			.getConfiguration('altimeter')
			.get<boolean>('showEstimatedCost', true);

		return TemplateEngine.render(htmlTemplate, {
			csp,
			chartJsUri: chartJsUri.toString(),
			colorsJson,
			orderJson,
			historyDays: String(historyDays),
			storagePath,
			showEstimatedCost: showCost ? 'true' : 'false',
			pricingDate: PRICING_LAST_UPDATED,
		});
	}
}
