import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';

/** start: Claude opened in the terminal · prompt: a turn began · tool: a tool ran · stop: the turn ended · notify: Claude asks for something · end: Claude left. */
export type HookEvent = 'start' | 'prompt' | 'tool' | 'stop' | 'notify' | 'end';

const EVENTS: HookEvent[] = ['start', 'prompt', 'tool', 'stop', 'notify', 'end'];

export interface HookServer {
  /** Base URL a terminal posts to; the session id and event are appended. */
  base: string;
}

/**
 * A local endpoint Claude Code's hooks report to, so the app knows when Claude runs in a terminal,
 * works, waits for a permission answer or has finished. The random token keeps other local
 * programs from posting.
 */
export function startHookServer(onEvent: (sessionId: string, event: HookEvent, body: string) => void): Promise<HookServer> {
  const token = randomBytes(16).toString('hex');
  const server = http.createServer((req, res) => {
    const parts = (req.url ?? '').split('/').filter(Boolean);
    if (req.method !== 'POST' || parts.length !== 3 || parts[0] !== token) {
      res.writeHead(404).end();
      return;
    }
    const [, sessionId, event] = parts;
    let body = '';
    req.on('data', (chunk) => {
      if (body.length < 256_000) body += chunk;
    });
    req.on('end', () => {
      res.writeHead(204).end();
      if ((EVENTS as string[]).includes(event)) onEvent(sessionId, event as HookEvent, body);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({ base: `http://127.0.0.1:${port}/${token}` });
    });
  });
}

function hook(event: HookEvent) {
  return [
    {
      hooks: [
        {
          type: 'command',
          command: `[ -n "$RP_HOOK_URL" ] && curl -s -m 2 -X POST --data-binary @- "$RP_HOOK_URL/${event}" >/dev/null 2>&1; exit 0`,
        },
      ],
    },
  ];
}

/**
 * The settings file a Claude in a Wranglr terminal gets through `claude --settings`. Claude Code
 * adds these hooks to the user's own, so nothing in `~/.claude` changes. Without RP_HOOK_URL (any
 * other claude) they do nothing.
 */
export function writeHookSettings(file: string): void {
  const settings = {
    hooks: {
      SessionStart: hook('start'),
      UserPromptSubmit: hook('prompt'),
      PostToolUse: hook('tool'),
      Stop: hook('stop'),
      Notification: hook('notify'),
      SessionEnd: hook('end'),
    },
  };
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
}
