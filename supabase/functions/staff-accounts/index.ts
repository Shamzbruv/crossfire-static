// Creates and maintains the sign-in accounts behind staff profiles.
//
// This is the only place that uses the Supabase service key, and Supabase injects
// it here automatically, so the key never has to be copied to Railway. Callers
// must present the Railway server key, which the database verifies.
const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const call = (method: string, path: string, body?: unknown) =>
  fetch(`${url}${path}`, {
    method,
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });

  const check = await call("POST", "/rest/v1/rpc/verify_server_key", { p_key: req.headers.get("x-server-key") ?? "" });
  if (!check.ok || (await check.json()) !== true) return reply(401, { error: "unauthorized" });

  const { action, userId, email, password } = await req.json().catch(() => ({}));
  if (action !== "create" && !UUID.test(userId ?? "")) return reply(400, { error: "invalid_user" });
  const user = `/auth/v1/admin/users/${userId}`;

  let result: Response;
  if (action === "create") result = await call("POST", "/auth/v1/admin/users", { email, password, email_confirm: true });
  else if (action === "set_password") result = await call("PUT", user, { password });
  else if (action === "suspend") result = await call("PUT", user, { ban_duration: "876000h" });
  else if (action === "restore") result = await call("PUT", user, { ban_duration: "none" });
  else if (action === "delete") result = await call("DELETE", user);
  else return reply(400, { error: "unknown_action" });

  const data = await result.json().catch(() => ({}));
  if (!result.ok) return reply(result.status, { error: data.msg ?? data.message ?? "auth_error", code: data.error_code ?? data.code });
  return reply(200, action === "create" ? { userId: data.id } : { ok: true });
});
