/** Minimal structured server log. Never pass tokens, keys or full request bodies here. */
export function logError(message: string, error: unknown): void {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(JSON.stringify({ level: "error", message, detail, at: new Date().toISOString() }));
}
