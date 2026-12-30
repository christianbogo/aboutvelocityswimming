import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createEmailServer } from "@/lib/email/mcp";
import { emailResponse, EmailError, privateHeaders, requestLimit, tokenStore } from "@/lib/email/server";
import { sameOrigin } from "@/lib/same-origin";

// Stateless Streamable HTTP. This route never uses the Tools session cookie.
export async function POST(request: Request) {
  if (request.headers.has("origin") && !sameOrigin(request)) return emailResponse({ error: "Invalid origin." }, 403);
  try {
    const server = createEmailServer(await tokenStore(request));
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: requestLimit,
    });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      for (const [name, value] of Object.entries(privateHeaders)) response.headers.set(name, value);
      return response;
    } finally {
      await server.close();
    }
  } catch (error) {
    if (error instanceof EmailError && (error.status === 401 || error.status === 403)) {
      const response = emailResponse({ error: "A valid Email access token is required." }, 401);
      response.headers.set("WWW-Authenticate", 'Bearer realm="velocity-email"');
      return response;
    }
    return emailResponse({ error: "Email tools are unavailable." }, 503);
  }
}
