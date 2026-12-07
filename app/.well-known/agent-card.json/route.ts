import { agentCard } from "@/lib/a2a";
import { env } from "@/lib/config";

/** Public A2A Agent Card (no secrets; the endpoint it points to requires a token). */
export async function GET(): Promise<Response> {
  return Response.json(agentCard(env().APP_URL.replace(/\/$/, "")), {
    headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" },
  });
}
