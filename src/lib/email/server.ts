import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { serverClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import { isEmailOwner, isTemporaryAuthError } from "@/lib/tools-access";
import { sameOrigin } from "@/lib/same-origin";
import { connectionSchema, savedSchema, saveSchema, summariesSchema } from "./schema";

export class EmailError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
export const requestLimit = 3_200_000;

export function emailResponse(value: unknown, status = 200) {
  return Response.json(value, { status, headers: privateHeaders });
}

function checkError(error: { code: string } | null) {
  if (!error) return;
  switch (error.code) {
    case "42501": throw new EmailError(403, "Email access denied.");
    case "P0002": throw new EmailError(404, "Campaign not found.");
    case "40001": throw new EmailError(409, "A newer version is saved. Reload it before editing again.");
    case "22023": throw new EmailError(400, "Check the draft fields and campaign size.");
    default: throw new EmailError(503, "Email storage is unavailable. Try again.");
  }
}

type Client = SupabaseClient<Database>;
type WorkspaceArgs = Database["public"]["Functions"]["email_workspace"]["Args"];

function campaignStore(client: Client, token?: string) {
  async function request(args: WorkspaceArgs) {
    const { data, error } = await client.rpc("email_workspace", { ...args, p_token: token });
    checkError(error);
    return data;
  }

  return {
    async authorize() {
      if (await request({ p_action: "authorize" }) !== true) throw new EmailError(403, "Email access denied.");
    },
    async list() {
      return summariesSchema.parse(await request({ p_action: "list" }));
    },
    async get(id: string) {
      if (!z.uuid().safeParse(id).success) throw new EmailError(400, "Invalid campaign ID.");
      return savedSchema.parse(await request({ p_action: "get", p_id: id }));
    },
    async save(input: unknown) {
      const parsed = saveSchema.safeParse(input);
      if (!parsed.success) {
        throw new EmailError(400, "Check the campaign name, field lengths and draft count.");
      }
      const { id, revision, content } = parsed.data;
      return savedSchema.parse(await request({
        p_action: "save", p_id: id, p_revision: revision, p_content: content,
      }));
    },
  };
}

export type CampaignStore = ReturnType<typeof campaignStore>;

// A fresh anonymous client for each MCP request. No website cookies, broad
// Supabase credentials or token-management operations reach the MCP tools.
export async function tokenStore(request: Request) {
  const header = request.headers.get("authorization");
  const match = /^Bearer (vem_[A-Za-z0-9_-]{43})$/i.exec(header ?? "");
  if (!match) throw new EmailError(401, "Invalid access token.");
  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  const store = campaignStore(client, match[1]);
  await store.authorize();
  return store;
}

async function ownerRequest(request: Request, action: (client: Client) => Promise<unknown>) {
  if (!["GET", "HEAD"].includes(request.method) && !sameOrigin(request)) return emailResponse({ error: "Invalid origin." }, 403);
  try {
    const client = await serverClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (isTemporaryAuthError(error)) return emailResponse({ error: "Couldn’t check access. Try again." }, 503);
    if (error || !user) return emailResponse({ error: "Sign in to use Email." }, 401);
    if (user.is_anonymous || !isEmailOwner(user.email, Boolean(user.email_confirmed_at))) {
      return emailResponse({ error: "Email access denied." }, 403);
    }
    return emailResponse(await action(client));
  } catch (error) {
    if (error instanceof EmailError) return emailResponse({ error: error.message }, error.status);
    // Never return or log database details, request bodies or credentials.
    return emailResponse({ error: "Email is unavailable. Please try again." }, 503);
  }
}

export function campaigns(request: Request) {
  return ownerRequest(request, async (client) => {
    const store = campaignStore(client);
    if (request.method === "GET" || request.method === "HEAD") {
      const id = new URL(request.url).searchParams.get("id");
      return id === null ? { campaigns: await store.list() } : store.get(id);
    }
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      throw new EmailError(415, "Expected a JSON campaign.");
    }
    if (Number(request.headers.get("content-length")) > requestLimit) {
      throw new EmailError(413, "Split this campaign into smaller groups.");
    }
    const body = await request.arrayBuffer();
    if (body.byteLength > requestLimit) throw new EmailError(413, "Split this campaign into smaller groups.");
    let input: unknown;
    try {
      input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    } catch {
      throw new EmailError(400, "Invalid campaign.");
    }
    return store.save(input);
  });
}

export function connection(request: Request) {
  return ownerRequest(request, async (client) => {
    const action = request.method === "POST" ? "rotate" : request.method === "DELETE" ? "revoke" : "status";
    const token = action === "rotate" ? "vem_" + randomBytes(32).toString("base64url") : undefined;
    const { data, error } = await client.rpc("email_connection", {
      p_action: action,
      p_hash: token ? createHash("sha256").update(token).digest("hex") : undefined,
    });
    checkError(error);
    return { ...connectionSchema.parse(data), token };
  });
}
