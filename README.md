# Codex Sidekick

Codex Sidekick lets a parent agent delegate a focused task to a Codex model and get its answer back. Connect your IDE or agent over local MCP (stdio) or remote MCP (HTTPS), or pipe a task into the CLI. Each call starts a fresh Codex CLI worker.

## Deploy to Coolify

1. Create an application from this repository. Select **Dockerfile** as the build pack, keep the base directory at the repository root, and set the exposed port to `3000`.
2. Assign an HTTPS domain, such as `https://sidekick.example.com`. Use `/healthz` as the health-check path if configuring one in Coolify. It checks that the HTTP server is ready to accept connections; it does not call the model provider.
3. Set these **runtime** environment variables in Coolify, then deploy:

   | Variable                    | Value                                                                                                                                                                                                                                                                                                                               |
   | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `SIDEKICK_HTTP_ENABLED`     | `true`. HTTP is disabled unless you opt in. Remove it or set it to `false` and redeploy to disable the remote endpoint; the HTTP process will refuse to start.                                                                                                                                                                      |
   | `SIDEKICK_MCP_TOKEN`        | A separate random token for IDEs to authenticate to Sidekick. Generate one in a private terminal with `openssl rand -hex 32`.                                                                                                                                                                                                       |
   | `SIDEKICK_PROVIDER_URL`     | Base URL of the gateway's Responses API, e.g. `https://router.example.com/v1`. Do not include `/responses`. Use HTTPS for a public upstream; plain HTTP is for private networks or local testing. For a separate 9router container, use its reachable domain or internal service address, as `localhost` refers to Sidekick itself. |
   | `SIDEKICK_PROVIDER_API_KEY` | Your existing gateway API key (e.g. a key issued by 9router). Store it only on the server.                                                                                                                                                                                                                                          |
   | `SIDEKICK_MODELS`           | Optional comma-separated model IDs. The first is the default. Omit to use the 9router presets below. Set this explicitly for other providers.                                                                                                                                                                                       |
   | `SIDEKICK_CLI`              | Optional worker on Node HTTP: `codex` (default) or `opencode`. `npm ci` installs `@opencode/cli` for the host platform (including Docker `npm ci --omit=dev`). Override the binary with `SIDEKICK_OPENCODE_BIN`, or rely on `opencode` on `PATH` if the optional package is absent. Workers ignore this and use the Responses API.  |

4. Add the remote server to your MCP client, then ask the agent to call `list_models` and `delegate_to_codex`:

   ```json
   {
     "mcpServers": {
       "codex-sidekick": {
         "url": "https://sidekick.example.com/mcp",
         "headers": {
           "Authorization": "Bearer YOUR_SIDEKICK_MCP_TOKEN"
         }
       }
     }
   }
   ```

The endpoint uses stateless Streamable HTTP. Keep the client config with the token out of source control. The gateway key stays in Coolify; it is used by Codex for Responses API requests. The container does not need a checkout of the project being reviewed or a mounted Codex login. Send the relevant diff or code in the task.

Use HTTPS between Sidekick and the gateway. Node allows plain HTTP on `localhost`, `127.0.0.1`, or `[::1]` for local use. If you previously used an HTTP Docker service name, switch to HTTPS or explicitly set `SIDEKICK_ALLOW_INSECURE_PROVIDER_HTTP=true` **only on a trusted private network**. This opt-in permits an unencrypted connection to the configured host; anyone able to observe that connection can read the provider key and task. Workers always require HTTPS.

Each remote Codex process uses a temporary home and a limited environment, including the gateway key. Do not mount personal logins or sensitive files into the container. Keep the service behind the HTTPS proxy, restrict direct access to its port, and set a gateway spending limit: anyone holding the Sidekick bearer token can submit tasks. The two concurrent tasks per Node process or Worker isolate are not a deployment-wide quota.

Open the deployment root (`/`) for the dashboard. Use the MCP token to view and filter enabled model routes and run a test delegation. The dashboard keeps the token in memory for the current tab. Change model routes through the runtime environment and redeploy.

- **Check gateway catalog** compares the configured IDs against the gateway's `/v1/models` listing. It never changes the allowlist or default. A listed model can still fail inference, and a missing model can still be callable. Use **Test delegation** to verify access.
- **IDE configuration** generates a snippet using the current public `/mcp` URL. For Cursor, merge it into `.cursor/mcp.json` and set `SIDEKICK_MCP_TOKEN` in Cursor's process environment. For VS Code, merge it into `.vscode/mcp.json`; VS Code prompts for the token. The copied JSON contains only a credential reference.

The Node HTTP server writes JSON events to stderr for HTTP status, latency, and delegation outcomes. Failed executions include the Sidekick error `code`. View events in the terminal, `docker logs`, or the Coolify log viewer. Events omit credentials, task inputs and outputs, and query strings.

### Runtime configuration file (Node and Docker)

`serve-http` can also read a dotenv file at startup. Set `SIDEKICK_ENV_FILE` to its path. The file accepts the Sidekick server settings above, `SIDEKICK_ALLOW_INSECURE_PROVIDER_HTTP`, `SIDEKICK_CLI` (`codex` or `opencode`), `SIDEKICK_OPENCODE_BIN`, `HOST`, and `PORT`. Process environment variables take precedence, even when set to an empty value. No file is loaded by default, and a configured file that cannot be read prevents startup.

In Docker/Coolify, mount the file read-only at a path readable by the container's `node` user, and set `SIDEKICK_ENV_FILE` to the container path. Keep credentials out of the image and source control. Restart the process or recreate the container to apply changes; no image rebuild is needed. Cloudflare Workers use runtime bindings and secrets instead of this file.

### 9router model presets

When `SIDEKICK_MODELS` is absent, both online deployments enable these IDs, in order:

- `cx/gpt-6.2-astra` (default)
- `cx/gpt-6.2-sol`
- `cx/gpt-6.1-sol`
- `cx/gpt-5.6-sol`
- `cx/gpt-5.6-terra`
- `cx/gpt-5.6-luna`

These are preset route IDs, not a live catalog. The gateway account and API key must have access to the selected route. Local stdio and CLI runs keep using your existing Codex defaults unless `SIDEKICK_MODELS` is set.

## Deploy to Cloudflare Workers

The same Hono dashboard and MCP endpoint run on Workers, using the gateway's Responses API **directly**. Workers cannot start a Codex CLI process or run its tools. Use Docker for delegation through a real Codex worker.

On Node HTTP, `SIDEKICK_CLI` selects the local worker. The default is `codex`, which runs the Codex CLI and can resume a returned `sessionId`. Set `SIDEKICK_CLI=opencode` to run the OpenCode CLI instead (`opencode run`) against the same gateway URL and API key. `npm ci` installs `@opencode/cli` for the host platform, including Docker images that run `npm ci --omit=dev`. Set `SIDEKICK_OPENCODE_BIN` to override the binary. If the optional package is absent, Sidekick runs the `opencode` command on `PATH`. OpenCode mode does not resume Codex sessions. Cloudflare Workers ignore `SIDEKICK_CLI` and keep using the Responses API directly.

Run `npm ci`, set `SIDEKICK_HTTP_ENABLED` to `true` in `wrangler.jsonc`, and add your HTTPS gateway base URL as `SIDEKICK_PROVIDER_URL` under `vars`. Optionally override `SIDEKICK_MODELS`. Store the two credentials as Workers secrets, then deploy:

```sh
npx wrangler secret put SIDEKICK_MCP_TOKEN
npx wrangler secret put SIDEKICK_PROVIDER_API_KEY
npx wrangler deploy
```

Use the resulting HTTPS domain with the same `/mcp`, `/healthz` and dashboard paths. To verify the build without publishing, run `npx wrangler deploy --dry-run`.

## Connect an agent

For agent hosts that discover project skills, use the [Codex Sidekick skill](.agents/skills/codex-sidekick/SKILL.md). To enable it in another project, copy the `codex-sidekick` skill directory into that project's `.agents/skills/` alongside its existing skills. The host still needs the MCP connection configured separately.

From a checkout, use the latest Node.js 22 LTS to run `npm ci` and `npm run build`. That installs the native Codex CLI and the optional OpenCode CLI for the host platform (Linux, macOS, or Windows, x64 or arm64). Configure Codex authentication first, for example with `npx --no-install codex login`, or use your existing Codex provider configuration. The local worker inherits the server process's environment and `CODEX_HOME`.

Register the following command with your MCP client. Replace the path with the absolute path to your checkout; the outer configuration key varies by client.

```json
{
  "mcpServers": {
    "codex-sidekick": {
      "command": "node",
      "args": ["/absolute/path/to/codex-sidekick/dist/bin/sidekick.js", "serve"]
    }
  }
}
```

Call `delegate_to_codex` with `{"task":"Review this function for edge cases: …"}`. Include the relevant code or diff in the task: the worker starts in an empty temporary directory with a read-only sandbox. The configured provider receives the task. The parent receives `structuredContent.text` and decides whether to use the answer.

### Continue a Codex session

On Node HTTP and stdio MCP, omitting `sessionId` starts a new Codex session. Save the `sessionId` from `structuredContent` (or from the JSON text fallback). Send `{"sessionId":"<returned UUID>","task":"Explain your second finding."}` to continue the same Codex conversation with `codex exec resume`. Omit `model` on follow-ups to keep the session route. To switch routes, start a new session and include the relevant context.

Sessions are scoped to one running Sidekick process and expire after 12 hours idle. At the 100-session limit, a successful new session evicts the least recently used idle session; running turns are kept. A restart or redeploy invalidates the handles; with multiple replicas, follow-ups must reach the same process. Keep session IDs private: holders of the same MCP bearer token can resume a session if they know its ID. Node HTTP keeps Codex history in a private temporary home; local stdio uses your configured Codex home and its normal on-disk history. `ask` and dashboard test delegation remain one-shot. Cloudflare Workers use the direct Responses API and return `SESSIONS_UNSUPPORTED` if a session ID is supplied.

### Remote MCP errors

After bearer authentication, a failed delegation returns `isError: true` with a JSON diagnostic in `content[0].text`, for example:

```json
{
  "code": "MODEL_NOT_ENABLED",
  "message": "Model is not enabled. Call list_models and use an enabled ID or omit model for the default.",
  "retryable": false
}
```

Check `isError` before reading the success payload. The MCP SDK can also return plain text for input validation errors; use that text to correct the tool arguments. For `BUSY` or a diagnostic with `retryable: true`, retry with bounded backoff. For `TIMEOUT`, `OUTPUT_LIMIT`, or `NO_ANSWER`, adjust the task or model before retrying. The direct Responses backend can report the upstream HTTP status; the Codex CLI backend can report a numeric exit code. Provider access or configuration errors need the Sidekick operator. Diagnostics omit raw provider bodies, subprocess output, and credentials; unexpected failures use `INTERNAL_ERROR`. A missing or invalid bearer token is rejected before delegation.

To offer a choice of models, set `SIDEKICK_MODELS` in the server environment to a comma-separated list of exact model IDs supported by your provider. `list_models` returns this configured list, not a remote catalog. Pass an ID as `model` in the tool call; omitting it selects the first enabled ID or, with no list, the Codex default. Workers have a 90-second deadline and each server accepts two simultaneous tasks.

## Terminal

```sh
echo 'Suggest three tests for an empty input list.' | node dist/bin/sidekick.js ask
node dist/bin/sidekick.js models
```

`npm test` exercises stdio MCP, authenticated HTTP MCP and the CLI against a real Codex process and a local mock Responses provider. It requires no model credentials and does not verify live inference.

## Development

`npm run build` bundles the Node.js server and CLI with tsdown. Cloudflare Workers builds use Wrangler and the separate `src/edge.ts` entry point. Both runtimes share the Hono routes.

Use `npm run check` to run ESLint, Prettier, strict TypeScript checking, and Vitest. The V8 coverage gate requires **100% statements, branches, functions, and lines per application file** in `bin/` and `src/`, including the CLI subprocesses. Run `npm run test:coverage` to regenerate the HTML report at `coverage/index.html`.

For a behavior change, first add a test and confirm it fails for the expected reason. Implement the change, then refactor with `npm run check` passing. Use `npm run format` to apply Prettier formatting.

MIT · [lehuygiang28](https://github.com/lehuygiang28)
