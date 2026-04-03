# Troubleshooting Altimeter

If you encounter issues with Altimeter, this guide can help you diagnose and fix common problems.

## Common Issues

### "Language Server Not Found"

**Symptom**: The sidebar shows "Disconnected" or "Searching..." indefinitely.

**Possible Causes**:

1.  **Antigravity IDE is not running**: Altimeter needs the Antigravity Language Server to be active.
2.  **Permissions**: On macOS/Linux, the extension might lack permissions to list processes owned by other users (though it usually only needs to see your own processes).
3.  **Process Name Mismatch**: The extension looks for specific process names (`node`, `Antigravity`, etc.) and command-line arguments (`--extension_server_port`).

**Solution**:

- Ensure you have an active Antigravity workspace open.
- Try running the **"Altimeter: Refresh Stats"** command.
- Check the **Output** panel in VS Code:
  1.  Go to `View` > `Output`.
  2.  Select **Altimeter** from the dropdown.
  3.  Look for error logs (e.g., "Process not found", "Connection refused").

### Stats Not Updating

**Symptom**: You are generating tokens (using Chat or Composer), but the stats remain at 0.

**Possible Causes**:

1.  **Connection Lost**: The Language Server might have restarted.
2.  **Polling Interval**: The sidebar polls every 60 seconds by default. New data may not appear immediately.

**Solution**:

- Click the **Refresh** button in the Altimeter sidebar.
- Reload the VS Code window (`Developer: Reload Window`).

### "Command Not Found"

**Symptom**: Running `Altimeter: Open Statistics` results in an error.

**Solution**:

- This usually means the extension failed to activate. Check the **Developer Tools** (`Help` > `Toggle Developer Tools`) for console errors during startup.

### Models Showing as Placeholder Names

**Symptom**: Charts or model breakdown show raw IDs like `MODEL_PLACEHOLDER_M18` instead of human-readable names like "Gemini 3 Flash".

**Possible Causes**:

1. **New model added to Antigravity LS** that isn't in the static `MODEL_CATALOG` yet.
2. **Missing `responseModel` metadata** — the LS didn't provide the real model name for dynamic resolution.

**Solution**:

1. Check the Output panel for the raw model ID being reported.
2. If the model has a `responseModel` field in the LS metadata, dynamic discovery should handle it automatically. Try refreshing or reloading the window.
3. If the model consistently shows as a placeholder, add an entry to `MODEL_CATALOG` in `src/shared/ModelCatalog.ts` with the placeholder ID as the key.

### Charts Show Grey/Default Colors

**Symptom**: All chart segments are the same grey color instead of distinct model-specific colors.

**Possible Causes**:

1. **Display name doesn't match a catalog entry** — the color lookup is by display name, not model ID.
2. **Color map not reaching the webview** — `getDisplayNameColorMap()` must be called at render time.

**Solution**:

1. Check that the model's display name in `MODEL_CATALOG` matches exactly what's being rendered (case-sensitive).
2. For dynamically discovered models, colors are generated automatically via hash — if they appear grey, the model name may not be resolving correctly. Check the Output panel.

### History Data Has Wrong Model Names

**Symptom**: Persisted history shows old or incorrect model names after a catalog update (e.g., "Gemini 3 Flash C" instead of "Gemini 3 Flash").

**Cause**: Model names were stored in `token_history.jsonl` before the display name was updated. The file retains the old names until compaction.

**Solution**:

1. **Automatic self-healing**: The `DailyStatsAggregator` runs names through `getModelDisplayName()` on every read, which applies the legacy map. Open the Statistics panel to trigger this.
2. **Manual compaction**: Opening the Statistics panel triggers a `upsertBatch` which rewrites the JSONL file with corrected names.
3. **If the old name isn't in the legacy map**: Add it to the `legacyMap` in `getModelDisplayName()` in `src/shared/ModelCatalog.ts`, then open the Statistics panel to trigger a rewrite.

### Build Fails with EPERM / EBUSY (Windows)

**Symptom**: `pnpm run package` fails with a file locking error.

**Cause**: The Extension Development Host (launched via F5) has the `.vsix` or `dist/` files locked.

**Solution**:

- Close the Extension Development Host window, then retry the build.

## Enabling Debug Logging

To see more detailed logs:

1.  The extension logs to the VS Code Output channel by default.
2.  Look for lines tagged `[Altimeter]`, `[LSClient]`, `[PersistenceService]`, or `[Sidebar]`.

## Inspecting Persisted Data

To examine the raw token history:

1.  Open the Output panel and find the `[PersistenceService] Storage path: ...` log line.
2.  Open that file in a text editor — each line is a self-contained JSON object.
3.  Look for:
    - Duplicate `cascadeId` values (compaction hasn't run yet — open Statistics panel)
    - Old model name keys (self-healing will fix these on next Statistics panel open)

## Reporting Issues

If you cannot resolve the issue, please file a bug report on our [GitHub Issues](https://github.com/Ippollo/altimeter/issues) page. Include:

- Your OS (Windows/macOS/Linux).
- VS Code version.
- Altimeter version.
- Relevant logs from the Output panel.
