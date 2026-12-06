# Codex Sidekick

Codex Sidekick lets a parent agent delegate a focused task to a Codex model and get its answer back. Connect it to any IDE or agent that supports local MCP over stdio, or pipe a task into the CLI. Each call starts a fresh Codex CLI worker.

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

`npm test` exercises an independent MCP client and the CLI against a real Codex process and a local mock Responses provider. It requires no model credentials and does not verify live inference.

MIT · [lehuygiang28](https://github.com/lehuygiang28)
