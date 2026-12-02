#!/usr/bin/env node
// Stands in for `claude -p --output-format stream-json` in the e2e test (RP_CLAUDE_BIN): it answers
// like a research step would, costs nothing, and logs its arguments so the test can check them.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let prompt = '';
process.stdin.on('data', (d) => (prompt += d));
process.stdin.on('end', () => {
  fs.appendFileSync(path.join(process.env.RP_FAKE_CLAUDE_LOG ?? '/dev/null'), JSON.stringify({ args, prompt: prompt.slice(0, 200) }) + '\n');
  const id = args[args.indexOf('--session-id') + 1] || args[args.indexOf('--resume') + 1];
  const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  say({ type: 'system', subtype: 'init', session_id: id });
  // A pipeline drafted from a description: one JSON object, in a code fence as a model may write it.
  if (prompt.startsWith('Design a Wranglr pipeline')) {
    const pipeline = {
      name: 'Customer impact',
      description: 'Which customers a ticket touches.',
      inputLabel: 'Ticket',
      inputPlaceholder: 'CORE-1',
      ticketInput: true,
      fileSuffix: 'Customer Impact',
      steps: [
        { title: 'Jira', description: 'The ticket', prompt: 'Read-only. Read {ticket} ({summary}). {note}' },
        { title: 'Customers', description: 'Customer code it touches', prompt: 'Find the customer modules in {folder}.' },
        { title: 'Overview', description: 'Per customer, as Markdown', prompt: 'Write the impact as Markdown and nothing else.' },
      ],
    };
    setTimeout(() => {
      say({ type: 'result', subtype: 'success', is_error: false, result: '```json\n' + JSON.stringify(pipeline, null, 1) + '\n```' });
      process.exit(0);
    }, Number(process.env.RP_FAKE_DELAY || 600));
    return;
  }
  // The last step of every built-in pipeline asks for Markdown and nothing else.
  const overview = /as Markdown and nothing else/.test(prompt);
  const tool = overview ? null : prompt.includes('Jira ticket') ? { name: 'mcp__claude_ai_Atlassian_MCP__getJiraIssue', input: { issueIdOrKey: 'CORE-2' } } : { name: 'Grep', input: { pattern: 'README' } };
  if (tool) say({ type: 'assistant', message: { content: [{ type: 'tool_use', name: tool.name, input: tool.input }] } });
  const result = overview
    ? '# CORE-2: A ticket without a session\n\n## In short\nA fake overview with a [link](https://example.com) and <img src="x" onerror="window.pwned=1"> inside.\n\n## Where it is in the code\n- `README.md:1` the readme\n\n## Proposed plan\n1. First\n2. Second\n'
    : 'Notes of this step.';
  setTimeout(() => {
    say({ type: 'result', subtype: 'success', is_error: false, result, session_id: id });
    process.exit(0);
  }, Number(process.env.RP_FAKE_DELAY || 600));
});
