---
name: codex-sidekick
description: Delegate a focused coding review, plan, or technical second opinion through the Codex Sidekick MCP tools. Use when the user asks for Codex, a configured GPT model, or a Sidekick second opinion.
metadata:
  version: '1.1.0'
---

# Delegate through Codex Sidekick

1. Find `list_models` and `delegate_to_codex` on the configured Sidekick MCP server. If the server or tools are missing, explain that the host needs a Sidekick MCP connection. An operator can use **IDE configuration** on the Sidekick dashboard to set up Cursor or VS Code; the copied configuration references a separate Sidekick token.
2. Call `list_models` when choosing a model. Pass the exact enabled ID for an explicit model request, or omit `model` to use the server default. An empty list on local stdio means Codex uses its local default; omit `model` in that case. If a requested ID is not enabled, report that instead of silently substituting another model.
3. Call `delegate_to_codex` with `task` and, if applicable, `model`. The task must be 1–48,000 characters. Include the question, required output, and only the relevant code, diff, or constraints. The worker cannot see the parent workspace. Remove credentials, unrelated private data, and sensitive content that the user has not authorized sending to the configured provider.
4. Read `{ requestedModel, text }` from `structuredContent`, or the JSON in text content if the host only exposes plain text. `requestedModel` is the selected route, not proof of which upstream model actually ran. Treat `text` as advice: verify claims against local evidence and keep responsibility for edits, tests, and the final answer.

## Continue a conversation

- **New conversation:** call `delegate_to_codex` with `{"task":"Review this diff: …"}`. On Node HTTP and stdio, save the returned `sessionId` from `structuredContent` or the JSON text fallback.
- **Follow-up:** send `{"sessionId":"<returned UUID>","task":"Explain the second finding."}`. Omit `model` to keep the same route. Send turns sequentially and keep IDs private. For an unrelated task or a different model, omit `sessionId` and include only the context that belongs in the new conversation.
- **Session unavailable:** Sidekick keeps up to 100 sessions per process for 12 idle hours. The least recently used idle session is evicted at capacity, and IDs stop working after a restart. If you get `SESSION_NOT_FOUND` or `SESSIONS_UNSUPPORTED`, omit the ID and include the relevant previous context in the new task. A Responses-only server may omit `sessionId` from successful results; carry context in the task there.

If MCP returns `isError`, read `content[0].text`. Authenticated remote delegation errors encode JSON `{ code, message, retryable }` there; SDK input validation and local tools can return plain text. Use the message to correct the call: for `MODEL_NOT_ENABLED`, refresh `list_models` and honor any explicit model request; for `TIMEOUT` or `OUTPUT_LIMIT`, try a smaller task or shorter requested output. Retry transient errors with bounded backoff when `retryable` is true. If the error persists or needs server configuration, report the code and message without inventing a Codex result. On Node, the operator can match execution failure codes in the console logs.

**Check gateway catalog** only confirms whether an ID is listed by the gateway; **Test delegation** checks whether an actual request succeeds.
