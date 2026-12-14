import { flow, type FlowContext } from "@renderinc/sdk/workflows";

export const probeNitc = flow(
  { name: "probeNitc", timeoutSeconds: 45 },
  async function probeNitc(ctx: FlowContext): Promise<Record<string, unknown>> {
    return await ctx.step("read-only-http-probe", async () => {
      const started = Date.now();
      const target = "https://nitc.gov.jo/AR/modules/advancedtenders";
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
            (finalUrl.hostname !== "nitc.gov.jo" && !finalUrl.hostname.endsWith(".nitc.gov.jo"))) {
          await response.body?.cancel();
          return { ok: false, stage: "redirect-validation", status: response.status, elapsedMs, finalHost: finalUrl.hostname };
        }
        const body = await response.text();
        return {
          ok: response.ok,
          stage: "http",
          status: response.status,
          elapsedMs,
          finalHost: finalUrl.hostname,
          contentType: response.headers.get("content-type"),
          bytes: Buffer.byteLength(body, "utf8"),
          hasTenderHeading: body.includes("العطاءات المتقدمة") || body.toLowerCase().includes("advanced tenders"),
          tableCount: body.toLowerCase().split("<table").length - 1,
          linkCount: body.toLowerCase().split("<a ").length - 1
        };
      } catch (error) {
        return {
          ok: false,
          stage: "network",
          elapsedMs: Date.now() - started,
          errorName: error instanceof Error ? error.name : "UnknownError",
          errorMessage: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200)
        };
      }
    });
  }
);
