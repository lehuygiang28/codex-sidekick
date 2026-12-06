# Codex Sidekick

Codex Sidekick lets a parent agent delegate a focused task to a Codex model and get its answer back. Connect your IDE or agent over local MCP (stdio) or remote MCP (HTTPS), or pipe a task into the CLI. Each call starts a fresh Codex CLI worker.

## Deploy to Coolify

1. Create an application from this repository. Select **Dockerfile** as the build pack, keep the base directory at the repository root, and set the exposed port to `3000`.
2. Assign an HTTPS domain, such as `https://sidekick.example.com`. Use `/healthz` as the health-check path if configuring one in Coolify. It checks that the HTTP server is ready to accept connections; it does not call the model provider.
3. Set these **runtime** environment variables in Coolify, then deploy:

   | Variable | Value |
   | --- | --- |
   | `SIDEKICK_HTTP_ENABLED` | `true`. HTTP is disabled unless you opt in. Remove it or set it to `false` and redeploy to disable the remote endpoint; the HTTP process will refuse to start. |
   | `SIDEKICK_MCP_TOKEN` | A separate random token for IDEs to authenticate to Sidekick. Generate one in a private terminal with `openssl rand -hex 32`. |
   | `SIDEKICK_PROVIDER_URL` | Base URL of the gateway's Responses API, e.g. `https://router.example.com/v1`. Do not include `/responses`. Use HTTPS for a public upstream; plain HTTP is for private networks or local testing. For a separate 9router container, use its reachable domain or internal service address, as `localhost` refers to Sidekick itself. |
   | `SIDEKICK_PROVIDER_API_KEY` | Your existing gateway API key (e.g. a key issued by 9router). Store it only on the server. |
   | `SIDEKICK_MODELS` | Comma-separated exact model IDs enabled for delegation. The first is the default. |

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

## Connect an agent

From a checkout, run `npm ci` with Node.js 22 or newer. The package installs the native Codex CLI for supported Linux, macOS and Windows platforms (x64 or arm64). Configure Codex authentication first, for example with `npx --no-install codex login`, or use your existing Codex provider configuration. The worker inherits the server process's environment and `CODEX_HOME`.

Register the following command with your MCP client. Replace the path with the absolute path to your checkout; the outer configuration key varies by client.

```json
{
  "mcpServers": {
    "codex-sidekick": {
      "command": "node",
      "args": ["/absolute/path/to/codex-sidekick/bin/sidekick.js", "serve"]
    }
  }
}
```

Call `delegate_to_codex` with `{"task":"Review this function for edge cases: …"}`. Include the relevant code or diff in the task: the worker starts in an empty temporary directory with a read-only sandbox. The configured provider receives the task. The parent receives `structuredContent.text` and decides whether to use the answer.

To offer a choice of models, set `SIDEKICK_MODELS` in the server environment to a comma-separated list of exact model IDs supported by your provider. `list_models` returns this configured list, not a remote catalog. Pass an ID as `model` in the tool call; omitting it selects the first enabled ID or, with no list, the Codex default. Workers have a 90-second deadline and each server accepts two simultaneous tasks.

## Terminal

```sh
echo 'Suggest three tests for an empty input list.' | node bin/sidekick.js ask
node bin/sidekick.js models
```

`npm test` exercises stdio MCP, authenticated HTTP MCP and the CLI against a real Codex process and a local mock Responses provider. It requires no model credentials and does not verify live inference.

MIT · [lehuygiang28](https://github.com/lehuygiang28)
