#!/usr/bin/env node
import path from 'node:path';

import { AutoresearchController } from '../packages/core/index.js';

const HELP_TEXT = `codex-autoresearch MCP server

Runs a local stdio MCP server for the Codex Autoresearch plugin.
`;

const toolDefinitions = [
  {
    name: 'autoresearch_init',
    description: 'Initialize or reinitialize the current repo with a repo-local evaluator contract.',
    inputSchema: {
      type: 'object',
      properties: {
        repo_path: { type: 'string' },
        mode: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_start',
    description: 'Start, resume, or evaluate an autoresearch run in the current repo.',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string' },
        polling_mode: { type: 'string', enum: ['auto', 'on', 'off'] },
        repo_path: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_status',
    description: 'Show the current autoresearch status for the repo.',
    inputSchema: {
      type: 'object',
      properties: {
        repo_path: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_stop',
    description: 'Stop the current active experiment, if any.',
    inputSchema: {
      type: 'object',
      properties: {
        repo_path: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_set_polling',
    description: 'Set polling mode to auto, on, or off.',
    inputSchema: {
      type: 'object',
      required: ['mode'],
      properties: {
        mode: { type: 'string', enum: ['auto', 'on', 'off'] },
        repo_path: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_bind_automation',
    description: 'Persist the current thread heartbeat automation id and metadata in controller state.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        status: { type: 'string' },
        interval_minutes: { type: 'number' },
        repo_path: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_clear_automation',
    description: 'Clear the stored heartbeat automation metadata after deletion or disablement.',
    inputSchema: {
      type: 'object',
      properties: {
        note: { type: 'string' },
        repo_path: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_finalize',
    description: 'Create lightweight review branches from kept commits without using worktrees.',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string' },
        repo_path: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_keep',
    description: 'Keep the current winning experiment and auto-commit it.',
    inputSchema: {
      type: 'object',
      properties: {
        note: { type: 'string' },
        repo_path: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_discard',
    description: 'Discard the current experiment and restore the worktree.',
    inputSchema: {
      type: 'object',
      properties: {
        reason: { type: 'string' },
        repo_path: { type: 'string' }
      }
    },
  },
  {
    name: 'autoresearch_repair_evaluator',
    description: 'Enter evaluator repair mode so the benchmark contract can be updated safely.',
    inputSchema: {
      type: 'object',
      properties: {
        issue_summary: { type: 'string' },
        repo_path: { type: 'string' }
      }
    },
  },
];

function getRepoPath(args) {
  return path.resolve(args?.repo_path || process.cwd());
}

async function callTool(name, args = {}) {
  const controller = new AutoresearchController(getRepoPath(args));
  switch (name) {
    case 'autoresearch_init':
      return controller.init({ mode: args.mode || 'init' });
    case 'autoresearch_start':
      return controller.start({
        goal: args.goal || '',
        pollingMode: args.polling_mode || '',
        repoPath: args.repo_path || '',
      });
    case 'autoresearch_status':
      return controller.status();
    case 'autoresearch_stop':
      return controller.stop();
    case 'autoresearch_set_polling':
      return controller.setPolling(args.mode);
    case 'autoresearch_bind_automation':
      return controller.bindAutomation({
        id: args.id || '',
        name: args.name || '',
        status: args.status || 'active',
        intervalMinutes: args.interval_minutes || null,
      });
    case 'autoresearch_clear_automation':
      return controller.clearAutomation(args.note || '');
    case 'autoresearch_finalize':
      return controller.finalize({ label: args.label || '' });
    case 'autoresearch_keep':
      return controller.keep(args.note || '');
    case 'autoresearch_discard':
      return controller.discard(args.reason || '');
    case 'autoresearch_repair_evaluator':
      return controller.repairEvaluator(args.issue_summary || '');
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function writeMessage(message) {
  const json = JSON.stringify(message);
  const content = `Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`;
  process.stdout.write(content);
}

let buffer = Buffer.alloc(0);

function parseMessages(chunk) {
  buffer = Buffer.concat([buffer, chunk]);
  const messages = [];

  while (buffer.length > 0) {
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd === -1) {
      break;
    }

    const headerText = buffer.slice(0, headerEnd).toString('utf8');
    const match = headerText.match(/Content-Length:\s*(\d+)/i);
    if (!match) {
      throw new Error('Missing Content-Length header.');
    }
    const contentLength = Number(match[1]);
    const messageStart = headerEnd + 4;
    const messageEnd = messageStart + contentLength;

    if (buffer.length < messageEnd) {
      break;
    }

    const payload = buffer.slice(messageStart, messageEnd).toString('utf8');
    messages.push(JSON.parse(payload));
    buffer = buffer.slice(messageEnd);
  }

  return messages;
}

async function handleMessage(message) {
  if (message.method === 'initialize') {
    writeMessage({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        protocolVersion: '2024-11-05',
        serverInfo: {
          name: 'codex-autoresearch',
          version: '0.1.0',
        },
        capabilities: {
          tools: {},
        },
      },
    });
    return;
  }

  if (message.method === 'ping') {
    writeMessage({
      jsonrpc: '2.0',
      id: message.id,
      result: {},
    });
    return;
  }

  if (message.method === 'tools/list') {
    writeMessage({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        tools: toolDefinitions,
      },
    });
    return;
  }

  if (message.method === 'tools/call') {
    try {
      const result = await callTool(message.params.name, message.params.arguments || {});
      writeMessage({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          content: [
            {
              type: 'text',
              text: `${result.summaryLine ?? 'ok'}\n${result.message ?? ''}`.trim(),
            },
          ],
          structuredContent: result,
        },
      });
    } catch (error) {
      writeMessage({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          isError: true,
          content: [
            {
              type: 'text',
              text: error instanceof Error ? error.message : String(error),
            },
          ],
        },
      });
    }
    return;
  }

  if (Object.prototype.hasOwnProperty.call(message, 'id')) {
    writeMessage({
      jsonrpc: '2.0',
      id: message.id,
      error: {
        code: -32601,
        message: `Unsupported method: ${message.method}`,
      },
    });
  }
}

if (process.argv.includes('--help')) {
  process.stdout.write(HELP_TEXT);
  process.exit(0);
}

process.stdin.on('data', async (chunk) => {
  try {
    const messages = parseMessages(chunk);
    for (const message of messages) {
      await handleMessage(message);
    }
  } catch (error) {
    writeMessage({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32603,
        message: error instanceof Error ? error.message : String(error),
      },
    });
  }
});
