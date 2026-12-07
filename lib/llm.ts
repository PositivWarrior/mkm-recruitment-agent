import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { LLM } from "@/lib/config";
import { ModelOutputSchema, type ModelOutput } from "@/lib/output-guard";
import type { TokenUsage } from "@/lib/pricing";

export interface LlmRequest {
  system: string;
  userTurn: string;
}

export type LlmResult =
  | { status: "ok"; output: ModelOutput; usage: TokenUsage; model: string }
  | { status: "refusal"; usage: TokenUsage; model: string }
  | { status: "invalid"; usage: TokenUsage; model: string; reason: string };

/** The only thing the core needs from a model provider. Tests inject a fake. */
export interface LlmClient {
  complete(request: LlmRequest): Promise<LlmResult>;
}

export class AnthropicLlmClient implements LlmClient {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string,
  ) {
    this.client = new Anthropic({ apiKey, timeout: LLM.timeoutMs, maxRetries: LLM.maxRetries });
  }

  async complete(request: LlmRequest): Promise<LlmResult> {
    // No tools are ever passed: the model's only output channel is the JSON answer.
    const response = await this.client.messages.parse({
      model: this.model,
      max_tokens: LLM.maxTokens,
      system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: request.userTurn }],
      output_config: { effort: LLM.effort, format: zodOutputFormat(ModelOutputSchema) },
    });

    const usage: TokenUsage = response.usage;
    if (response.stop_reason === "refusal") {
      return { status: "refusal", usage, model: this.model };
    }
    if (response.stop_reason === "max_tokens") {
      return { status: "invalid", usage, model: this.model, reason: "max_tokens" };
    }
    const parsed = ModelOutputSchema.safeParse(response.parsed_output);
    if (!parsed.success) {
      return { status: "invalid", usage, model: this.model, reason: "schema" };
    }
    return { status: "ok", output: parsed.data, usage, model: this.model };
  }
}
