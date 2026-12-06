# Codex Sidekick integration priorities

Reviewed on 2026-12-06 against `aadcbf8`. The [quality workflow](https://github.com/lehuygiang28/codex-sidekick/actions/runs/47637711897) passed. These are proposals, not features verified against a production gateway.

| Priority | Integration                                    | First acceptance check                                                                                                                                                                                                   |
| -------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1        | Authenticated, on-demand 9router catalog check | Compare the configured route IDs with `GET /models` relative to the provider base. Distinguish listed, absent, and lookup unavailable. A gateway failure or unexpected model must never change the allowlist or default. |
| 2        | Copyable Cursor and VS Code MCP configurations | Each client discovers both tools using its own documented header syntax, without putting real credentials in a copied snippet.                                                                                           |
| 3        | Worker-native integration test                 | Under `workerd`, unauthenticated MCP is rejected and an authenticated delegation reaches a mock Responses endpoint with the configured binding. No live key or paid call in CI.                                          |
| 4        | MCP output schemas                             | Both tools advertise their existing result shapes through `tools/list`; success responses match those schemas while retaining text content for existing clients.                                                         |

Keep `/healthz` local and cheap. The catalog check is diagnostic: membership does not establish successful Responses inference, and a non-listed route should remain callable if explicitly allowed. The existing authenticated test delegation is the separate end-to-end check. The operator supplies the gateway URL; the dashboard should not accept an arbitrary target or return raw upstream errors. Use a short timeout and cap the catalog response size.

Prefer the catalog check and IDE snippets for the next release. Keep routing and fallback decisions at the gateway. A second router, vector database or persistent task queue would introduce state and cross-runtime differences without addressing either setup problem.

## Sources

- [9router model-list implementation](https://github.com/decolua/9router/blob/master/src/app/api/v1/models/route.js)
- [Cursor MCP configuration](https://cursor.com/docs/mcp) and [VS Code MCP configuration](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)
- [Cloudflare Workers Vitest integration](https://developers.cloudflare.com/workers/testing/vitest-integration/) and [`@cloudflare/vitest-plugin`](https://www.npmjs.com/package/@cloudflare/vitest-plugin) (1.10.3 declares compatibility with Vitest 5)
- [MCP tools specification: structured content and output schemas](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)
