import { flow, type FlowContext } from "@renderinc/sdk/workflows";

async function performProbe(): Promise<Record<string, unknown>> {
  const target = "https://nitc.gov.jo/AR/modules/advancedtenders";
  const startedAt = new Date().toISOString();
  const started = Date.now();
  try {
    const response = await fetch(target, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(25000),
      headers: { "user-agent": "MMC-readonly-connectivity-check/1.0", "accept": "text/html" }
    });
    const elapsedMs = Date.now() - started;
    const finalUrl = new URL(response.url);
    if (finalUrl.protocol !== "https:" ||
        !(finalUrl.hostname === "nitc.gov.jo" || finalUrl.hostname.endsWith(".nitc.gov.jo"))) {
      await response.body?.cancel();
      return { ok: false, stage: "redirect-validation", status: response.status, elapsedMs,
        finalHost: finalUrl.hostname, startedAt };
    }
    const html = await response.text();
    const titleOpen = html.toLowerCase().indexOf("<title");
    const titleClose = titleOpen >= 0 ? html.indexOf(">", titleOpen) : -1;
    const titleEnd = titleClose >= 0 ? html.toLowerCase().indexOf("</title>", titleClose) : -1;
    const title = titleEnd > titleClose ? html.slice(titleClose + 1, titleEnd).replace(/\\s+/g, " ").trim().slice(0, 180) : "";
    const lower = html.toLowerCase();
    const count = (needle: string) => lower.split(needle).length - 1;
    const deadlineLabels = ["آخر موعد", "موعد الإيداع", "closing date", "submission deadline"]
      .reduce((sum, label) => sum + count(label.toLowerCase()), 0);
    return {
      ok: response.ok, stage: "http", status: response.status, elapsedMs, startedAt,
      finalHost: finalUrl.hostname, contentType: response.headers.get("content-type"),
      bytes: Buffer.byteLength(html, "utf8"), title,
      tables: count("<table"), links: count("<a "), deadlineLabels,
      htmlLooksLikeTenderListing: lower.includes("العطاءات المتقدمة") || lower.includes("advanced tenders")
    };
  } catch (error) {
    return {
      ok: false, stage: "network", elapsedMs: Date.now() - started,
      startedAt, errorName: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240)
    };
  }
}

export const probeNitc = flow(
  { name: "probeNitc", timeoutSeconds: 45 },
  async function probeNitc(ctx: FlowContext): Promise<Record<string, unknown>> {
    return await ctx.step("read-only-http-probe", performProbe);
  }
);
