"use client";
import { useState, type ReactNode } from "react";

/*
 * Where RotaPress is added in each well-known AI app. Menu names follow each
 * app's own instructions (sources: docs/guides/mcp-clients.md); they change
 * more often than this code, so every guide stays three short steps and the
 * last app, "Other app", describes the general case.
 */
type AppGuide = {
  id: string;
  label: string;
  steps: ReactNode[];
  /** A command or settings file, where the app is set up that way. */
  snippet?: (address: string) => string;
  /** A link that opens the app with the address already filled in. */
  link?: (address: string) => { href: string; label: string };
};

const approve = (app: string) =>
  `Sign in to RotaPress and choose what ${app} may do.`;

export const appGuides: AppGuide[] = [
  {
    id: "claude",
    label: "Claude",
    steps: [
      <>
        In Claude, open <strong>Customize → Connectors</strong> and choose{" "}
        <strong>Add custom connector</strong>.
      </>,
      <>
        Paste the address, select <strong>Add</strong>, then{" "}
        <strong>Connect</strong>.
      </>,
      approve("Claude"),
    ],
    link: (address) => ({
      href: `https://claude.ai/customize/connectors?${new URLSearchParams({
        modal: "add-custom-connector",
        connectorName: "RotaPress",
        connectorUrl: address,
      })}`,
      label: "Open Claude with the address filled in",
    }),
  },
  {
    id: "chatgpt",
    label: "ChatGPT",
    steps: [
      <>
        In ChatGPT on the web, open <strong>Plugins</strong>, select{" "}
        <strong>+</strong>, then <strong>Add custom MCP server</strong>.
      </>,
      <>
        Paste the address as the server URL and keep <strong>OAuth</strong> as
        the sign-in.
      </>,
      <>
        Select <strong>Create as a plugin</strong> and install it. Then sign in
        to RotaPress and choose what ChatGPT may do.
      </>,
    ],
  },
  {
    id: "vscode",
    label: "VS Code",
    steps: [
      <>
        Run <strong>MCP: Add Server</strong> from the Command Palette and choose{" "}
        <strong>HTTP</strong>.
      </>,
      "Paste the address and give the server a name.",
      approve("VS Code"),
    ],
  },
  {
    id: "cursor",
    label: "Cursor",
    snippet: (address) =>
      JSON.stringify({ mcpServers: { rotapress: { url: address } } }, null, 2),
    steps: [
      <>
        Add this to <code>~/.cursor/mcp.json</code>.
      </>,
      "Start the sign-in for rotapress in Cursor's MCP settings.",
      approve("Cursor"),
    ],
  },
  {
    id: "claude-code",
    label: "Claude Code",
    snippet: (address) =>
      `claude mcp add --transport http rotapress ${address}`,
    steps: [
      "Run this command in a terminal.",
      <>
        In Claude Code, run <code>/mcp</code> and choose{" "}
        <strong>rotapress</strong>.
      </>,
      approve("Claude Code"),
    ],
  },
  {
    id: "other",
    label: "Other app",
    steps: [
      "Add a remote MCP server (some apps call it a custom connector) and paste the address.",
      "If the app asks how to sign in, choose OAuth.",
      approve("the app"),
    ],
  },
];

/** Pick an app, see its three steps. */
export function AppGuides({
  address,
  onDeveloper,
}: {
  address: string;
  /** Opens the place where a client ID or key is made by hand. */
  onDeveloper: () => void;
}) {
  const [chosen, setChosen] = useState(appGuides[0]!.id);
  const [copied, setCopied] = useState("");
  const guide = appGuides.find((item) => item.id === chosen) ?? appGuides[0]!;
  const snippet = guide.snippet?.(address);
  const link = guide.link?.(address);
  return (
    <div className="app-guides">
      <div className="app-guide-chooser" role="group" aria-label="Your AI app">
        {appGuides.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={item.id === guide.id}
            onClick={() => {
              setChosen(item.id);
              setCopied("");
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <ol className="settings-steps" aria-label={`Steps for ${guide.label}`}>
        {guide.steps.map((step, index) => (
          <li key={`${guide.id}-${index}`}>
            <div className="app-guide-step">
              <span>{step}</span>
              {index === 0 && snippet && (
                <div className="app-guide-snippet">
                  <pre>{snippet}</pre>
                  <button
                    type="button"
                    className="button button-outline button-small"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(snippet);
                        setCopied("Copied.");
                      } catch {
                        setCopied("Select the text and copy it.");
                      }
                    }}
                  >
                    Copy
                  </button>
                  {copied && (
                    <span role="status" className="small">
                      {copied}
                    </span>
                  )}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      {link && (
        <a
          className="button button-outline"
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {link.label}
        </a>
      )}
      {guide.id === "other" && (
        <p className="small muted">
          Does the app ask for a client ID or a key first?{" "}
          <button type="button" className="inline-button" onClick={onDeveloper}>
            Create one under Developer
          </button>
        </p>
      )}
    </div>
  );
}
