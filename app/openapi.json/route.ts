import { env } from "@/lib/config";
import { openApiSpec } from "@/lib/openapi";

export async function GET(): Promise<Response> {
  return Response.json(openApiSpec(env().APP_URL.replace(/\/$/, "")), {
    headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" },
  });
}
