"use client";
import { useState } from "react";
import { clientExamples } from "../client_examples";

/** How the server is reached and signed in to, for people who set up apps by hand. */
export function DeveloperDetails({
  origin,
  version,
  toolCount,
}: {
  origin: string;
  version: string;
  toolCount: number;
}) {
  const examples = clientExamples(origin);
  const snippets = [
    {
      id: "claudeCode",
      label: "Claude Code (.mcp.json)",
      text: examples.claudeCode,
      href: "https://code.claude.com/docs/en/mcp",
    },
    {
      id: "codex",
      label: "OpenAI Codex (config.toml)",
      text: examples.codex,
      href: "https://developers.openai.com/codex/mcp/",
    },
    {
      id: "desktop",
      label: "Claude Desktop (local bridge)",
      text: examples.desktop,
      href: "",
    },
    {
      id: "openai",
      label: "OpenAI Responses API (Python)",
      text: examples.openai,
      href: "https://developers.openai.com/api/docs/guides/tools-connectors-mcp",
    },
    {
      id: "anthropic",
      label: "Anthropic Messages API (Python)",
      text: examples.anthropic,
      href: "https://platform.claude.com/docs/en/agents-and-tools/mcp-connector",
    },
  ];
  const [chosen, setChosen] = useState(snippets[0]!.id);
  const [copied, setCopied] = useState("");
  const snippet = snippets.find((item) => item.id === chosen) ?? snippets[0]!;
  const facts = [
    ["Server address", `${origin}/api/mcp`],
    ["Transport", "Streamable HTTP, stateless, JSON responses"],
    ["Sign-in", "OAuth 2.1 authorization code with PKCE (S256)"],
    [
      "App registration",
      "Client ID metadata document, dynamic registration, or a client ID made here",
    ],
    [
      "Protected resource metadata",
      `${origin}/.well-known/oauth-protected-resource/api/mcp`,
    ],
    [
      "Authorization server metadata",
      `${origin}/.well-known/oauth-authorization-server/api/auth`,
    ],
    ["Authorization endpoint", `${origin}/api/auth/oauth2/authorize`],
    ["Token endpoint", `${origin}/api/auth/oauth2/token`],
    ["Registration endpoint", `${origin}/api/auth/oauth2/register`],
    ["Access key header", "Authorization: Bearer <access key>"],
    ["Tools", `${toolCount} · contract ${version}`],
  ] as const;
  return (
    <div className="automation-docs developer-details">
      <section className="panel" aria-labelledby="developer-details-title">
        <h2 id="developer-details-title">Technical details</h2>
        <dl className="developer-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <code>{value}</code>
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="panel" aria-labelledby="developer-examples-title">
        <h2 id="developer-examples-title">Examples with an access key</h2>
        <label>
          Example for
          <select
            value={snippet.id}
            onChange={(event) => {
              setChosen(event.target.value);
              setCopied("");
            }}
          >
            {snippets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <pre>{snippet.text}</pre>
        <div className="actions">
          <button
            type="button"
            className="button button-outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(snippet.text);
                setCopied("Copied.");
              } catch {
                setCopied("Select the text and copy it.");
              }
            }}
          >
            Copy example
          </button>
          {snippet.href && (
            <a href={snippet.href} target="_blank" rel="noopener noreferrer">
              Official instructions
            </a>
          )}
          {copied && (
            <span role="status" className="small">
              {copied}
            </span>
          )}
        </div>
      </section>
    </div>
  );
}
