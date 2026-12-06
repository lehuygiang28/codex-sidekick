#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { delegate, models, taskSchema } from '../src/worker.js';

async function main([command, ...args]) {
  if (command === 'serve' && !args.length) {
    const server = new McpServer({ name: 'codex-sidekick', version: '1.0.0' });
    const shutdown = new AbortController();
    const result = data => ({ structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] });
    server.registerTool('list_models', { description: 'List configured model IDs; an empty list means use the Codex default.' }, () => result({ models: models() }));
    server.registerTool('delegate_to_codex', { description: 'Ask a Codex worker to review, plan or answer using the task and context you provide. Sends input to the configured provider.', inputSchema: taskSchema.shape }, async (input, { signal }) => result(await delegate(input, AbortSignal.any([signal, shutdown.signal]))));
    server.server.onclose = () => shutdown.abort();
    await server.connect(new StdioServerTransport());
  } else if (command === 'models' && !args.length) {
    console.log(JSON.stringify({ models: models() }));
  } else if (command === 'ask' && args.length <= 1) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > 192000) throw new Error('Task exceeds input limit.');
      chunks.push(chunk);
    }
    console.log((await delegate({ task: Buffer.concat(chunks).toString('utf8'), model: args[0] })).text);
  } else if ((!command || ['--help', '-h'].includes(command)) && !args.length) {
    console.log('Codex Sidekick\n  codex-sidekick serve        Start the stdio MCP server\n  codex-sidekick models       List configured model IDs\n  codex-sidekick ask [model]  Read a task from stdin and print the answer');
  } else { throw new Error('Unknown arguments. Run codex-sidekick --help.'); }
}

main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
