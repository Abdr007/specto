// Minimal structured logging — one JSON line per event to stdout/stderr, which
// Vercel (and most hosts) capture and index. Enough to monitor the billable paths
// and errors without pulling in a logging service; swap the sink later if needed.

type Level = "info" | "warn" | "error";

export function logEvent(level: Level, event: string, data: Record<string, unknown> = {}): void {
  let line: string;
  try {
    line = JSON.stringify({ t: new Date().toISOString(), level, event, ...data });
  } catch {
    line = JSON.stringify({ t: new Date().toISOString(), level, event });
  }
  if (level === "error") console.error(line);
  else console.log(line);
}
