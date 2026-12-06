#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcp } from '../src/mcp.js';
import { delegate, models } from '../src/worker.js';
import { sessionDelegate } from '../src/codex-sessions.js';

async function main([command, ...args]: string[]) {
  if (command === 'serve' && !args.length) {
    const shutdown = new AbortController();
    const server = createMcp(models(), sessionDelegate(shutdown.signal), shutdown.signal);
    server.server.onclose = shutdown.abort.bind(shutdown);
    await server.connect(new StdioServerTransport());
  } else if (command === 'serve-http' && !args.length) {
    const { listen } = await import('../src/http.js');
    await listen();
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
    console.log(
      (await delegate({ task: Buffer.concat(chunks).toString('utf8'), model: args[0] })).text,
    );
  } else if ((!command || ['--help', '-h'].includes(command)) && !args.length) {
    console.log(
      'Codex Sidekick\n  codex-sidekick serve        Start the stdio MCP server\n  codex-sidekick serve-http   Start the HTTP MCP server\n  codex-sidekick models       List configured model IDs\n  codex-sidekick ask [model]  Read a task from stdin and print the answer',
    );
  } else {
    throw new Error('Unknown arguments. Run codex-sidekick --help.');
  }
}

main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
