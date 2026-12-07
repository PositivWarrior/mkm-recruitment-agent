import { APP_TITLE, LIMITS } from "@/lib/config";
import { knowledgeSectionIds } from "@/lib/knowledge";

const errorSchema = {
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message"],
      properties: { code: { type: "string" }, message: { type: "string" } },
    },
  },
};

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
});

export function openApiSpec(baseUrl: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: `${APP_TITLE} — API`,
      version: "1.0.0",
      description:
        "Programmatic access to Kacper Margol's recruitment agent. Same core, limits and protections as the web chat. " +
        "Also available over MCP (POST /api/mcp, tool ask_about_kacper) and A2A (/.well-known/agent-card.json).",
    },
    servers: [{ url: baseUrl }],
    security: [{ bearerAuth: [] }],
    paths: {
      "/api/v1/ask": {
        post: {
          operationId: "askAboutKacper",
          summary: "Ask a question about Kacper Margol",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/AskRequest" } } },
          },
          responses: {
            "200": {
              description: "Answer",
              content: { "application/json": { schema: { $ref: "#/components/schemas/AskResponse" } } },
            },
            "400": errorResponse("Invalid input"),
            "401": errorResponse("Missing or invalid token"),
            "413": errorResponse(`Body larger than ${LIMITS.bodyMaxBytes} bytes`),
            "415": errorResponse("Content-Type is not application/json"),
            "429": errorResponse("Rate limit, concurrency limit or cost budget reached (see Retry-After)"),
            "502": errorResponse("Language model unavailable"),
            "503": errorResponse("Agent temporarily disabled"),
          },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", description: "Access token issued by Kacper (prefix kma_)." },
      },
      schemas: {
        AskRequest: {
          type: "object",
          required: ["question"],
          additionalProperties: false,
          properties: {
            question: { type: "string", minLength: 1, maxLength: LIMITS.questionMaxChars },
            history: {
              type: "array",
              description: `Earlier turns, oldest first. Only the last ${LIMITS.historyMaxMessages} are used.`,
              items: {
                type: "object",
                required: ["role", "content"],
                properties: {
                  role: { type: "string", enum: ["user", "assistant"] },
                  content: { type: "string", maxLength: LIMITS.historyItemMaxChars },
                },
              },
            },
          },
        },
        AskResponse: {
          type: "object",
          required: ["answer", "sources", "known", "kind", "language"],
          properties: {
            answer: { type: "string" },
            sources: { type: "array", items: { type: "string", enum: [...knowledgeSectionIds] } },
            known: { type: "boolean", description: "false when the materials do not cover the question" },
            kind: { type: "string", enum: ["answer", "unknown", "declined"] },
            language: { type: "string", enum: ["pl", "en"] },
            limits: { type: "object", properties: { remaining_today: { type: "integer" } } },
          },
        },
        Error: errorSchema,
      },
    },
  };
}
