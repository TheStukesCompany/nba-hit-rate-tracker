export async function reportError(scope, err, meta = {}) {
  const payload = {
    scope,
    message: err?.message || String(err),
    stack: err?.stack || null,
    meta,
    timestamp: new Date().toISOString(),
  };
  console.error(JSON.stringify(payload));

  const webhookUrl = process.env.ERROR_WEBHOOK_URL;
  if (!webhookUrl) return;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);
  } catch {
    // Never throw from error reporter
  }
}
