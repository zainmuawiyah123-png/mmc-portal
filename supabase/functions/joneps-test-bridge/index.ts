import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const githubKeys = createRemoteJWKSet(
  new URL("https://token.actions.githubusercontent.com/.well-known/jwks"),
);

async function verifyGitHubExportToken(token: string) {
  const { payload } = await jwtVerify(token, githubKeys, {
    issuer: "https://token.actions.githubusercontent.com",
    audience: "mmc-tender-ingest",
  });

  // Keep the export restricted to this repository, the protected main branch,
  // and this exact workflow. Allow both its scheduled and manual dispatch runs.
  return payload.repository === "zainmuawiyah123-png/mmc-portal" &&
    payload.ref === "refs/heads/main" &&
    payload.workflow_ref ===
      "zainmuawiyah123-png/mmc-portal/.github/workflows/external-tender-collector.yml@refs/heads/main" &&
    ["schedule", "workflow_dispatch"].includes(String(payload.event_name));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\\s+/i, "");
  if (!bearer) {
    return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
      status: 401,
      headers: cors,
    });
  }

  const rpc = async (name: string, args: unknown) => {
    const response = await fetch(url + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
    });
    const body = await response.text();
    if (!response.ok) throw new Error("database_rpc_" + name + "_failed_" + response.status);
    return body ? JSON.parse(body) : null;
  };

  try {
    if (req.method === "GET") {
      const exportMode = new URL(req.url).searchParams.get("format") === "export";
      if (exportMode) {
        let allowed = false;
        try {
          allowed = await verifyGitHubExportToken(bearer);
        } catch (_) {
          allowed = false;
        }
        if (!allowed) {
          return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
            status: 401,
            headers: cors,
          });
        }
        return new Response(JSON.stringify({
          ok: true,
          records: await rpc("joneps_test_export", {}),
        }), { headers: cors });
      }

      if (await rpc("joneps_test_check_token", { p_token: bearer }) !== true) {
        return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
          status: 401,
          headers: cors,
        });
      }
      return new Response(JSON.stringify({
        ok: true,
        records: await rpc("joneps_test_list", {}),
      }), { headers: cors });
    }

    if (await rpc("joneps_test_check_token", { p_token: bearer }) !== true) {
      return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
        status: 401,
        headers: cors,
      });
    }
    if (req.method !== "POST") {
      return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
        status: 405,
        headers: cors,
      });
    }

    const body = await req.json();
    if (!Array.isArray(body.records) || body.records.length < 1 || body.records.length > 100) {
      return new Response(JSON.stringify({
        ok: false,
        error: "records must contain 1 to 100 items",
      }), { status: 400, headers: cors });
    }

    return new Response(JSON.stringify({
      ok: true,
      ...await rpc("joneps_test_upsert_batch", { p_records: body.records }),
    }), { headers: cors });
  } catch (error) {
    return new Response(JSON.stringify({
      ok: false,
      error: String(error?.message || "internal_error").slice(0, 240),
    }), { status: 500, headers: cors });
  }
});
