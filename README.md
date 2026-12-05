# Cursor Codex Connector

Keep Composer or Grok as your main Cursor agent and use `/ccc` to delegate selected tasks to a model routed through [9Router](https://github.com/decolua/9router). The **9Router** dashboard manages saved routes, tests streaming, and optionally generates configuration for the official Codex extension.

Independent project maintained by [Lê Huy Giang](https://github.com/lehuygiang28). [MIT license](LICENSE).

## Install and open

Build `cursor-codex-connector.vsix` with `npm ci` and `npm run package`. In Cursor, open **Extensions → … → Install from VSIX** and select the file, or run:

```sh
cursor --install-extension cursor-codex-connector.vsix
```

Open **9Router** from the Activity Bar in the editor window. Check the Activity Bar overflow if the icon is hidden. The Command Palette action **Cursor Codex Connector: Open 9Router Sidebar** opens the same dashboard. If an already-open window shows a blank sidebar after upgrading, run **Developer: Reload Window** and reopen 9Router.

Install the official Codex extension (`openai.chatgpt`) separately to run Codex in the editor.

## Connect and map a model

1. Open **Gateway settings** using the sliders icon. Select **Edit URL** (default `http://127.0.0.1:20128/v1`). Use HTTPS for remote gateways. Select **Set API key** if the gateway requires authentication.
2. Select **Refresh models** to fetch the model and combo catalog immediately. Adding or editing a route also fetches the catalog if needed; a successful catalog is cached locally for 30 minutes across editor restarts. Changing the URL or key clears the cache.
3. In **Model routes**, select **Add route**. Pick a Cursor reference or a custom route, review the alias, and choose the exact 9Router target. Matching names appear first. You can also enter a target ID manually.
4. Edit a route with its pencil button. Open **More actions** for **Test stream**, **Generate Codex config**, **Cursor alias setup**, or **Remove route**. Use **Filter routes** to search saved aliases, references, and targets. Each Cursor reference can have one saved route; remove the route to make its reference selectable again.

Under **Gateway settings → Edit My Cursor Models**, paste comma-separated names or exact IDs from the Cursor picker. These local references appear before the bundled examples. Preserve slashes in IDs such as `team/openai/gpt-review`; matching for a qualified ID requires the complete ID. The bundled examples do not describe your account's enabled models or guarantee availability on 9Router.

Drag the grip at the left of a route to reorder it, or use **More actions → Move up / Move down**. Clear the filter before reordering. The dashboard and MCP route list use the same saved order.

Use the switch on a route to disable its MCP delegation, streaming test, and setup actions, or pause all saved routes with **Connector routing**. Both switches preserve mappings and order. They do not change existing Codex TOML or Cursor BYOK settings. Select **Restore native settings** for instructions to undo settings you previously applied in either client.

### Delegate to 9Router from Cursor Agent with `/ccc`

In a trusted local Cursor workspace, keep Cursor OpenAI BYOK and the Base URL override off and select **Composer** or **Grok** in Cursor Agent. At startup the extension registers the local MCP server and installs the skill to `~/.cursor/skills/ccc/SKILL.md` if no file exists there. If the slash menu has not picked it up yet, reload the window. Enter `/ccc` by itself to list the enabled aliases, or give it a task:

```text
/ccc Ask gpt-review to review this diff, then summarize its findings.
```

Use an alias from **9Router → Model routes**. `/ccc` reads the current routes at runtime. Cursor may ask you to approve the MCP call. Only the submitted task and selected context go to the configured gateway, and the result returns to the current chat. The model runs as an external reviewer or planner, without direct access to your filesystem, shell, or editing tools.

The local Streamable HTTP server exposes `list_routes` and `delegate_to_gpt` as MCP tools. Both return structured data and a text equivalent for clients that only render text. Clients supporting MCP Resources can read `ccc://routes/enabled`; clients supporting MCP Prompts can request `ccc-delegate` to prepare a delegation. Reading the resource or prompt does not run inference. The `/ccc` skill only requires Tools support. The bridge runs in the Cursor extension host; a separate CLI or hosted Cloud Agent does not automatically inherit it.

## Use a route in Codex

1. Select **Test stream** to verify the target returns Responses API text and completion events.
2. Select **Codex config**, then open **Codex Settings → Open config.toml** in the official extension. Merge the generated `model` and `model_provider` keys before the first TOML table and add or update the generated provider table. This config is shared with the Codex CLI.
3. If authentication is required, make `NINE_ROUTER_API_KEY` available to the Cursor process and fully restart it. The Connector's stored key is used for its catalog and probe requests; Codex reads its own environment. Generated TOML contains the variable name only.
4. Start a new Codex thread. Send a short prompt, then verify the target in 9Router's request or usage logs. Try a tool call to verify your gateway supports the full workflow.

Keep **Use OpenAI API Key** and **Override OpenAI Base URL** off in Cursor for this setup. A saved route does not create a 9Router server alias or change Cursor's native picker. If you use the optional **Set Up Cursor Model Picker** command, follow its guidance in a separate editor profile: Cursor's OpenAI Base URL override is global.

## Development

Use Node.js 22 or newer and npm. The extension uses strict TypeScript and public VS Code APIs; esbuild emits CommonJS for the editor host and bundles React, Radix UI menus, and Lucide icons into local webview assets. The sidebar follows editor theme tokens.

```sh
npm ci
npm test
npm run test:codex
npm run package
```

- `npm test` type-checks, builds, and tests model matching, gateway protocols, dashboard messages, and saved routes against a loopback fixture.
- `npm run test:codex` requires the Codex CLI on `PATH` and sends a real CLI request to a mock Responses gateway.
- `npm run package` builds `cursor-codex-connector.vsix`. Run `npm run build` to produce `dist/` without packaging.
- `test/cursor-host.js` is the Cursor host smoke test. Launch Cursor with an isolated `--user-data-dir`, the VSIX installation directory as `--extensionDevelopmentPath`, and the absolute test file as `--extensionTestsPath`.

[`src/extension.ts`](src/extension.ts) registers commands and connects the local MCP server to Cursor through its public extension API. [`src/router-ui.ts`](src/router-ui.ts) owns route state, [`src/mcp.ts`](src/mcp.ts) exposes the delegation tools, and [`src/gateway.ts`](src/gateway.ts) implements gateway requests. Connection settings, local references, and cached model IDs stay in extension storage. The gateway key is stored in editor SecretStorage and used to authenticate gateway requests; the dashboard only receives whether a key is saved.
