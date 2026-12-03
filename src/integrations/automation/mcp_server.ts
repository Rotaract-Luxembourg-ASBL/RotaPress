import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
  McpError,
  ErrorCode,
} from "@modelcontextprotocol/sdk/types.js";
import { handle, json } from "@/core/http";
import {
  operations,
  contractVersion,
  capabilities,
  executeOperation,
} from "./catalogue";
import type { AutomationContext } from "./operation";
import { operationAllowed } from "./operation";
import { automationPrompts, renderAutomationPrompt } from "./prompts";
import { openApiDocument } from "./openapi";
import { websiteRecreationGuide } from "./workflow_prompts";
import { platformInstructions } from "./platform_instructions";
import { serverInstructions } from "./mcp_instructions";
import { mcpTool, toolFailure, toolResult } from "./mcp_tools";

export function createMcpServer(context: AutomationContext) {
  const server = new Server(
    { name: "rotapress", title: "RotaPress", version: contractVersion },
    {
      capabilities: { tools: {}, resources: {}, prompts: {} },
      instructions: serverInstructions(context.principal.scopes),
    },
  );
  // Only what this connection was granted is listed, in one page: the list is
  // what the app shows the person and loads into the model.
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: operations
      .filter((operation) =>
        operationAllowed(operation, context.principal.scopes),
      )
      .map(mcpTool),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const operation = operations.find((item) => item.name === params.name);
    // A name that is no tool is a protocol error; a real tool that fails
    // answers with a result the model can read and act on.
    if (!operation)
      throw new McpError(
        ErrorCode.InvalidParams,
        `Unknown tool: ${String(params.name).slice(0, 80)}. Call tools/list for the tools of this connection.`,
      );
    let cause: unknown;
    const response = await handle(async () => {
      try {
        return json({
          data: await executeOperation(
            context,
            operation.name,
            params.arguments ?? {},
          ),
        });
      } catch (error) {
        cause = error;
        throw error;
      }
    });
    const result: Record<string, unknown> = await response.json();
    if (response.ok)
      return {
        isError: false,
        structuredContent: result,
        content: toolResult(operation, result),
      };
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: toolFailure(
            operation.name,
            response.status,
            typeof result.error === "string" ? result.error : "",
            cause,
          ),
        },
      ],
    };
  });
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: "rotapress://platform-workflows",
        name: "Platform actions, grants and recovery",
        mimeType: "text/markdown",
      },
      {
        uri: "rotapress://capabilities",
        name: "Available operations and connection limits",
        mimeType: "application/json",
      },
      {
        uri: "rotapress://openapi",
        name: "REST API contract",
        mimeType: "application/json",
      },
      {
        uri: "rotapress://website-recreation",
        name: "Website recreation workflow",
        mimeType: "text/markdown",
      },
    ],
  }));
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
    const response = await handle(async () => {
      const value =
        params.uri === "rotapress://platform-workflows"
          ? platformInstructions
          : params.uri === "rotapress://openapi"
            ? openApiDocument()
            : params.uri === "rotapress://website-recreation"
              ? websiteRecreationGuide
              : params.uri === "rotapress://capabilities"
                ? await capabilities(context)
                : null;
      return json({ value });
    });
    if (!response.ok)
      throw new McpError(
        ErrorCode.InternalError,
        "This resource could not be read. Try again later.",
      );
    const { value } = await response.json();
    if (!value)
      throw new McpError(
        ErrorCode.InvalidParams,
        "This resource is unavailable.",
      );
    return {
      contents: [
        {
          uri: params.uri,
          mimeType: [
            "rotapress://website-recreation",
            "rotapress://platform-workflows",
          ].includes(params.uri)
            ? "text/markdown"
            : "application/json",
          text: typeof value === "string" ? value : JSON.stringify(value),
        },
      ],
    };
  });
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: automationPrompts,
  }));
  server.setRequestHandler(GetPromptRequestSchema, async ({ params }) => {
    const definition = automationPrompts.find(
      (prompt) => prompt.name === params.name,
    );
    if (!definition)
      throw new McpError(
        ErrorCode.InvalidParams,
        "This prompt is unavailable.",
      );
    const parsed = await handle(async () =>
      json({
        prompt: renderAutomationPrompt(params.name, params.arguments ?? {}),
      }),
    );
    if (!parsed.ok)
      throw new McpError(
        ErrorCode.InvalidParams,
        "Provide the arguments listed for this workflow prompt.",
      );
    const result: { prompt: string } = await parsed.json();
    return {
      description: definition.description,
      messages: [
        { role: "user", content: { type: "text", text: result.prompt } },
      ],
    };
  });
  return server;
}
