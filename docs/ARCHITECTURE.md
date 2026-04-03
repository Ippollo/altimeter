# Altimeter Architecture

Altimeter is a VS Code extension designed to monitor token usage by the Antigravity Language Server. It operates by inspecting the local process list to find the running Language Server, connecting to its internal HTTP server, and visualizing the data. Token history is persisted to disk and augmented with cost estimates.

## High-Level Data Flow

```mermaid
graph TD
    A[VS Code Extension Host] -->|Activates| B(Altimeter Extension)
    B -->|1. Process Discovery| C{Local Process List}
    C -->|Finds| D[Antigravity LS Process]
    D -->|Extracts| E[Port & CSRF Token]
    B -->|2. HTTP Request| F[LS Internal Server]
    F -->|Returns| G[JSON Metadata]
    B -->|3. Aggregation| H[StatsService]
    H -->|4. Model Resolution| I[ModelCatalog]
    I -->|Display Names & Colors| J[Sidebar & Dashboard]
    H -->|5. Persist| K[PersistenceService]
    K -->|JSONL| L[token_history.jsonl]
    L -->|6. Read History| M[DailyStatsAggregator]
    M -->|Daily Stats| J
    M -->|7. Cost Estimate| N[CostService]
    N -->|USD Estimates| J
```

## Core Components

### 1. Process Discovery (`src/core/strategies.ts`)

Altimeter uses platform-specific strategies to find the Antigravity Language Server process.

- **Windows**: Uses PowerShell (`Get-CimInstance Win32_Process`) to inspect command lines.
- **Unix (macOS/Linux)**: Uses `ps` and `lsof`/`netstat`/`ss` to find the process and listening ports.

It looks for specific command-line arguments:

- `--extension_server_port`: The port the internal server is listening on.
- `--csrf_token`: The token required to authenticate requests.

### 2. Data Retrieval (`src/core/LSClient.ts`)

Once the connection details are found, `LSClient` polls the server. It fetches the `/debug/metadata` endpoint, which contains a history of recent LLM interactions, including token usage (prompt, response, cache).

### 3. Statistics Engine (`src/services/StatsService.ts`)

Raw metadata is processed by `StatsService`.

- **Pre-scan**: Collects `responseModel` mappings across all metadata items so placeholder IDs resolve consistently, even if only one item carries the real model name.
- **Aggregation**: Sums up input, output, and cache tokens.
- **Model Breakdown**: Categorizes usage by resolved display name.
- **Session Tracking**: Maintains a running total for the current conversation.

### 4. Model Catalog (`src/shared/ModelCatalog.ts`)

Maps opaque LS model IDs to human-readable display names and chart colors. This is a critical component — see the dedicated section below.

### 5. Persistence (`src/services/PersistenceService.ts`)

Saves token usage history to a local JSONL file (`token_history.jsonl`) so data survives IDE and Language Server restarts.

- **Append-only writes** from the sidebar (fast, fire-and-forget)
- **Full upsert** from the Statistics panel (reads + merges + rewrites)
- **Auto-compaction** after 50 sidebar appends to remove duplicate `cascadeId` entries
- **CSV export** for external analysis

### 6. Daily Aggregation (`src/services/DailyStatsAggregator.ts`)

Bridges raw metadata and persisted records into date-bucketed stats for chart visualization.

- Buckets data by `YYYY-MM-DD`
- **Self-heals** stale model names on read via `getModelDisplayName()`
- Calculates cache efficiency per day

### 7. Cost Estimation (`src/services/CostService.ts`)

Estimates equivalent API cost using static pricing data from the model catalog.

- **Not actual charges** — Antigravity bundles model access into a subscription
- Calculates "value received" at public API rates
- Supports per-model cache pricing where available
- Costs prefixed with `~` in UI to signal approximation

### 8. UI / Panels (`src/panels/`)

Altimeter provides two main views:

- **Sidebar**: A lightweight webview showing current session totals, model breakdown with color-coded dots, and collapsible pie charts.
- **Dashboard (`StatisticsPanel.ts`)**: A full-width webview using **Chart.js** to display:
  - Token distribution (Input vs. Output vs. Cache).
  - Daily usage stacked bar charts.
  - Cost estimates per day and per model.

## Model Resolution System

The Antigravity Language Server uses **obfuscated placeholder IDs** (e.g., `MODEL_PLACEHOLDER_M18`) instead of real model names. The `ModelCatalog` resolves these through a 3-tier system:

1. **Static catalog** — Known placeholder → display name mapping with assigned colors
2. **Dynamic discovery** — Unknown placeholders are resolved using the `responseModel` metadata field and registered at runtime with deterministic hash-based colors
3. **Fallback** — Raw model ID returned as-is

A **legacy map** handles migration when display names change:

```
"Gemini 3 Flash C" → "Gemini 3 Flash"
"Claude Sonnet 4 6" → "Claude Sonnet 4.6 (Thinking)"
```

**Color convention**: Blues for Gemini, oranges for Claude (darker = higher tier), green for OpenAI, grey for utility models.

Colors are keyed by **display name** (not model ID) and must be passed to webviews via `getDisplayNameColorMap()`.

## Project Structure

```
src/
├── core/               # Low-level infrastructure
│   ├── strategies.ts       # Platform-specific process discovery
│   ├── LSClient.ts         # HTTP client for LS communication
│   ├── ProcessHunter.ts    # Orchestrates process scanning
│   ├── CacheManager.ts     # In-memory sidebar delta cache
│   └── Logger.ts           # VS Code output channel logger
├── panels/             # WebView panels (Sidebar + Dashboard)
│   ├── StatisticsPanel.ts  # Full-screen dashboard
│   └── templates/          # HTML templates
├── services/           # Business logic
│   ├── StatsService.ts         # Session-level aggregation
│   ├── ConversationService.ts  # LS conversation fetching
│   ├── DailyStatsAggregator.ts # Date-bucketed stats
│   ├── PersistenceService.ts   # JSONL history store
│   ├── CostService.ts          # API cost estimation
│   └── StatsFormatter.ts       # Number formatting
├── shared/             # Shared types and utilities
│   ├── ModelCatalog.ts     # Model name/color/pricing resolution
│   ├── types.ts            # TypeScript interfaces
│   ├── persistenceUtils.ts # Record-building helpers
│   └── TemplateEngine.ts   # Template rendering
├── extension.ts        # Entry point and sidebar provider
├── cli.ts              # Standalone CLI diagnostic tool
└── test/               # Unit tests
```

## Key Technologies

- **TypeScript**: Core language.
- **VS Code Extension API**: For integration with the editor.
- **Chart.js**: For visualizing token statistics in webviews.
- **esbuild**: For fast bundling of the extension.
- **PowerShell / Bash**: For low-level process inspection.
