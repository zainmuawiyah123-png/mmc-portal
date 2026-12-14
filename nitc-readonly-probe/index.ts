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
    const title = (html.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i)?.[1] || "")
      .replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\\s+/g, " ").trim().slice(0, 180);
    const tables = (html.match(/<table\\b/gi) || []).length;
    const links = (html.match(/<a\\b[^>]*href=/gi) || []).length;
    const tenderNumberHints = [...new Set(
      [...html.matchAll(/(?:رقم\\s*العطاء|Tender\\s*(?:No\\.?|Number))\\s*[:：]?\\s*([^<\\n]{1,80})/gi)]
        .map(m => m[1].replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ").trim()).filter(Boolean)
    )].slice(0, 8);
    const deadlineLabels = (html.match(/آخر\\s*موعد|موعد\\s*الإيداع|closing\\s*date|submission\\s*deadline/gi) || []).length;
    return {
      ok: response.ok, stage: "http", status: response.status, elapsedMs, startedAt,
      finalHost: finalUrl.hostname, contentType: response.headers.get("content-type"),
      bytes: Buffer.byteLength(html, "utf8"), title, tables, links, deadlineLabels,
      tenderNumberHints, htmlLooksLikeTenderListing: /العطاءات المتقدمة|advanced tenders/i.test(html)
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
