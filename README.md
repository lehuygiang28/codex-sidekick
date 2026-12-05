# Cursor Codex Connector

**Use models from your own OpenAI-compatible endpoint inside Cursor Chat.** Keep Composer, Grok, or another Cursor model as your main agent. Use `/ccc` to delegate a review, plan, or focused question and get the result back in the same chat. No BYOK changes are required. The extension can also generate provider configuration for the official Codex extension.

```text
/ccc Ask review-model to review this diff and summarize the problems it finds.
```

`review-model` is an alias you save for an exact model ID on your endpoint. The external model receives the task and context selected by Cursor. Cursor keeps control of local files, commands, and edits.

## Quick start

1. With Node.js 22 or newer, run `npm ci` and `npm run package`. In Cursor, choose **Extensions → Install from VSIX** and select `cursor-codex-connector.vsix`.
2. Open **Model Gateway** from the Activity Bar. Choose **Gateway settings → Set Base URL** (for example, `https://gateway.example.com/v1`), then add an API key if required. You choose the endpoint; none is preconfigured on a fresh install. Remote endpoints must use HTTPS; loopback HTTP is also supported.
3. Add a route. Give it an alias such as `review-model` and select or manually enter the exact model ID. Run **Test stream** to check the route before using it.
4. In a trusted local Cursor workspace, open Agent chat and type `/ccc`. With no task it lists enabled routes. Append a task to delegate, and approve the MCP call if Cursor asks. If the skill is missing after installation, run **Developer: Reload Window**.

## Which endpoints work?

| Feature | Endpoint requirement |
| --- | --- |
| Model list in the dashboard | OpenAI-compatible `GET /models` relative to your base URL. If unavailable, enter model IDs manually. |
| `/ccc` delegation and saved-route streaming test | `POST /responses` with streaming text and a completion event. A Chat Completions-only endpoint cannot run these features. |
| Official Codex integration | `POST /responses` with streaming and support for the tool calls Codex uses. |

Route aliases and order are saved locally. You can disable one route or pause all Connector routing from the dashboard. The API key is stored in the editor's SecretStorage, scoped to the endpoint. Delegation sends the selected task and context to the endpoint and any upstream model it uses.

## Use with the official Codex extension

Install the official Codex extension separately. In **Model Gateway**, test your saved route, then select **Generate Codex config**. Merge the generated values into Codex's `config.toml` as described in the output. For authenticated endpoints, set the environment variable named in the generated TOML and fully restart the editor. The generated config contains the variable name, never the key. Start a new Codex thread and check your endpoint's request logs to confirm which model served it.

## MCP and development

The extension registers a local Streamable HTTP MCP server in Cursor. `list_routes` and `delegate_to_gpt` power `/ccc`; clients can also read `ccc://routes/enabled` or request the `ccc-delegate` prompt. The external model gets no direct filesystem or shell access. Standalone CLI clients and hosted agents do not automatically inherit the extension's local MCP connection.

```sh
npm ci
npm test
npm run test:codex  # Requires the Codex CLI; uses a mock gateway.
npm run package    # Builds cursor-codex-connector.vsix.
```

See [`src/mcp.ts`](src/mcp.ts) for MCP tool contracts, [`src/router-ui.ts`](src/router-ui.ts) for route state, and [`src/gateway.ts`](src/gateway.ts) for gateway requests.

Independent project maintained by [Lê Huy Giang](https://github.com/lehuygiang28). [MIT license](LICENSE).
