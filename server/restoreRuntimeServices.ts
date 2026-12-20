import { getRuntimeServicePreferences } from "./runtimeServicePreferences";
import { getTelegramBridgeStatus, startTelegramWorker } from "./telegramBridge";

export type RuntimeRestorerDeps = {
  readPreferences: typeof getRuntimeServicePreferences;
  telegramStatus: typeof getTelegramBridgeStatus;
  telegramStart: typeof startTelegramWorker;
  report: (service: "telegramWorker", result: "restored" | "not-configured" | "failed") => void;
};

export function createRuntimeServiceRestorer(deps: RuntimeRestorerDeps) {
  return async function restorePreviouslyEnabledServices(): Promise<void> {
    const preferences = await deps.readPreferences();
    if (preferences.telegramWorker) {
      try {
        if (!(await deps.telegramStatus()).configured) {
          deps.report("telegramWorker", "not-configured");
          return;
        }
        await deps.telegramStart();
        deps.report("telegramWorker", "restored");
      } catch {
        deps.report("telegramWorker", "failed");
      }
    }
  };
}

export const restorePreviouslyEnabledServices = createRuntimeServiceRestorer({
  readPreferences: getRuntimeServicePreferences,
  telegramStatus: getTelegramBridgeStatus,
  telegramStart: startTelegramWorker,
  report: (service, result) => {
    if (result !== "restored") console.warn(`[Startup] ${service} was not restored (${result}).`);
    else console.log(`[Startup] ${service} restored from its saved owner preference.`);
  },
});
