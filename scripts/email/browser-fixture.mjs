import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { json } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const owner = "christiancutter02@gmail.com";
const publicKey = "sb_publishable_synthetic_fixture";
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

// Only Supabase is simulated. Browser sessions and MCP requests share the same
// in-memory records through the real Next routes, with no hosted credentials.
function syntheticSupabase(getOrigin) {
  const sessions = new Map();
  const campaigns = new Map();
  let connection;
  return createServer(async (req, res) => {
    const reply = (value, status = 200) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        "access-control-allow-origin": getOrigin(),
        "access-control-allow-headers": req.headers["access-control-request-headers"] || "authorization, content-type",
        "access-control-allow-methods": "GET, POST, OPTIONS",
      });
      res.end(JSON.stringify(value));
    };
    const fail = (code, status = 400) => reply({ code, message: "Synthetic request rejected" }, status);
    try {
      if (req.headers.origin && req.headers.origin !== getOrigin()) return fail("42501", 403);
      if (req.method === "OPTIONS") return reply({});
      const path = new URL(req.url, "http://localhost").pathname;
      if (path === "/auth/v1/token") {
        const email = (await json(req)).email.trim().toLowerCase();
        const now = Math.floor(Date.now() / 1000);
        const user = {
          id: randomUUID(), email, aud: "authenticated", role: "authenticated",
          email_confirmed_at: new Date().toISOString(), is_anonymous: false,
          app_metadata: { provider: "email", providers: ["email"] }, user_metadata: {}, identities: [],
        };
        const claims = { sub: user.id, email, aud: user.aud, role: user.role, iat: now, exp: now + 3600 };
        const token = [encode({ alg: "HS256", typ: "JWT" }), encode(claims), "synthetic-signature"].join(".");
        sessions.set(token, user);
        return reply({ access_token: token, refresh_token: randomUUID(), token_type: "bearer", expires_in: 3600, user });
      }
      const bearer = req.headers.authorization?.replace(/^Bearer /i, "");
      const user = sessions.get(bearer);
      if (path === "/auth/v1/user") return user ? reply(user) : fail("42501", 401);
      if (path === "/auth/v1/logout") {
        sessions.delete(bearer);
        return reply({});
      }
      if (user) {
        if (["/rest/v1/rpc/is_staff", "/rest/v1/rpc/is_workshare_staff"].includes(path)) return reply(true);
        if (path === "/rest/v1/rpc/read_my_workshare_summary") return reply({ seasons: [], seasonId: null, accounts: [] });
        if (["/rest/v1/rpc/get_account_athletes", "/rest/v1/family_emails", "/rest/v1/public_athletes", "/auth/v1/passkeys"].includes(path)) return reply([]);
      }
      if (req.method !== "POST" || !["/rest/v1/rpc/email_connection", "/rest/v1/rpc/email_workspace"].includes(path)) {
        return fail("P0002", 404);
      }
      const { p_action: action, p_hash: hash, p_token: token, p_id: id, p_revision: revision, p_content: content } = await json(req);
      if (path.endsWith("/email_connection")) {
        if (user?.email !== owner) return fail("42501", 403);
        if (action === "rotate" && /^[0-9a-f]{64}$/.test(hash)) {
          connection = { hash, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() };
        } else if (action === "revoke" && hash == null) connection = undefined;
        else if (action !== "status" || hash != null) return fail("22023");
        return reply({ expiresAt: connection?.expiresAt ?? null });
      }

      const connected = (!bearer || bearer === publicKey) && connection &&
        Date.parse(connection.expiresAt) > Date.now() && /^vem_[A-Za-z0-9_-]{43}$/.test(token) &&
        createHash("sha256").update(token).digest("hex") === connection.hash;
      if (!(user?.email === owner && token == null) && !connected) return fail("42501", 403);
      if (action === "authorize") return reply(true);
      if (action === "list") {
        return reply([...campaigns.values()].reverse().map(({ id, revision, updatedAt, content }) => ({
          id, revision, updatedAt, name: content.name, count: content.drafts.length,
        })));
      }
      if (!id) return fail("22023");
      const current = campaigns.get(id);
      if (action === "get") return current ? reply(current) : fail("P0002", 404);
      if (action !== "save" || !Number.isInteger(revision) || revision < 0 ||
          !content?.name || !Array.isArray(content.drafts)) return fail("22023");
      if (!current && revision > 0) return fail("P0002", 404);
      if ((current?.revision ?? 0) !== revision) return fail("40001", 409);
      if (connected && current) {
        const retained = new Set(content.drafts.map(draft => draft.id));
        if (current.content.drafts.some(draft => !retained.has(draft.id))) return fail("42501", 403);
      }
      const saved = { id, revision: revision + 1, updatedAt: new Date().toISOString(), content };
      campaigns.delete(id);
      campaigns.set(id, saved);
      return reply(saved);
    } catch {
      return fail("22023");
    }
  });
}

// Let Next bind its own free port. Discard all output after the startup URL.
async function localAddress(dev) {
  const lines = createInterface({ input: dev.stdout, signal: AbortSignal.timeout(30000) });
  for await (const line of lines) {
    const url = line.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    if (url) return url;
  }
  throw new Error("The isolated Email test server failed to start.");
}

export async function startEmailFixture() {
  const scratch = process.env.WD_TMP || process.env.WD_BUILD || tmpdir();
  const appDir = await mkdtemp(join(scratch, "velocity-email-"));
  let base = "";
  const backend = syntheticSupabase(() => base);
  let dev;
  async function close() {
    if (dev?.pid && dev.exitCode === null && dev.signalCode === null) {
      const stopped = once(dev, "exit");
      dev.kill("SIGTERM");
      await stopped;
    }
    backend.closeAllConnections();
    if (backend.listening) await new Promise((done) => backend.close(done));
    await rm(appDir, { recursive: true, force: true, maxRetries: 3 });
  }
  try {
    const sources = ["src", "public", "package.json", "package-lock.json", "tsconfig.json", "next.config.ts", "postcss.config.mjs", "next-env.d.ts"];
    await Promise.all(sources.map(name => cp(join(root, name), join(appDir, name), { recursive: true })));
    await symlink(join(root, "node_modules"), join(appDir, "node_modules"), "dir");
    backend.listen(0, "127.0.0.1");
    await once(backend, "listening");
    dev = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", "0"], {
      cwd: appDir,
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: scratch, LANG: process.env.LANG,
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + backend.address().port,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publicKey,
        NEXT_TELEMETRY_DISABLED: "1", VELOCITY_TEST_BUILD: "true",
      },
      stdio: ["ignore", "pipe", "ignore"],
    });
    await once(dev, "spawn");
    base = await localAddress(dev);
    dev.stdout.resume();
    const ready = await fetch(base + "/login", { signal: AbortSignal.timeout(60000) });
    if (!ready.ok) throw new Error("Could not load the isolated login page.");
    await ready.arrayBuffer();
    async function login(page, email = owner) {
      await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
      await page.goto(base + "/login");
      await page.getByRole("button", { name: "Sign in with password instead", exact: true }).click();
      await page.locator("input[type=email]").fill(email);
      await page.locator("input[type=password]").fill("Synthetic-login-only-2026!");
      await page.getByRole("button", { name: "Sign In with Password", exact: true }).click();
      await page.waitForURL(base + "/tools");
    }
    return { base, close, login };
  } catch (error) {
    await close();
    throw error;
  }
}
