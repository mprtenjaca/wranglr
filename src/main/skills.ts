import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Skill } from '../shared/types';

// RP_CLAUDE_DIR: a test or demo reads another folder in place of ~/.claude.
const CLAUDE = process.env.RP_CLAUDE_DIR || path.join(os.homedir(), '.claude');

/** `name`, `description` and `user-invocable` from a Markdown file's frontmatter. */
function frontmatter(file: string): Record<string, string> {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return {};
  const out: Record<string, string> = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z_-]+):\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    let value = m[2].trim();
    if (value === '>' || value === '|' || value === '>-' || value === '|-' || value === '') {
      const parts: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) parts.push(lines[++i].trim());
      value = parts.join(' ');
    }
    out[m[1]] = value.replace(/^["']|["']$/g, '');
  }
  return out;
}

function short(description: string): string {
  const first = description.split(/(?<=[.!?])\s/)[0] ?? description;
  return first.length > 140 ? `${first.slice(0, 137)}…` : first;
}

function dirs(folder: string): string[] {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
}

function skillsIn(folder: string, prefix: string, source: string): Skill[] {
  const out: Skill[] = [];
  for (const name of dirs(folder)) {
    const file = path.join(folder, name, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    const fm = frontmatter(file);
    if (fm['user-invocable'] === 'false') continue;
    const skillName = fm.name || name;
    out.push({ invoke: `/${prefix}${skillName}`, name: skillName, description: short(fm.description || ''), source, kind: 'skill' });
  }
  return out;
}

function commandsIn(folder: string, prefix: string, source: string): Skill[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(folder).filter((f) => f.endsWith('.md'));
  } catch {
    return [];
  }
  return files.map((f) => {
    const name = f.replace(/\.md$/, '');
    const fm = frontmatter(path.join(folder, f));
    return { invoke: `/${prefix}${name}`, name, description: short(fm.description || ''), source, kind: 'command' as const };
  });
}

/** Every skill and command Claude Code offers this user: personal ones, then those of each enabled plugin. */
export function listSkills(): Skill[] {
  const out: Skill[] = [];
  out.push(...skillsIn(path.join(CLAUDE, 'skills'), '', 'personal'));
  // A test run adds its own skills folder (RP_EXTRA_SKILLS), so it does not depend on what is installed.
  if (process.env.RP_EXTRA_SKILLS) out.push(...skillsIn(process.env.RP_EXTRA_SKILLS, '', 'personal'));
  out.push(...commandsIn(path.join(CLAUDE, 'commands'), '', 'personal'));

  let enabled: Record<string, boolean> = {};
  try {
    enabled = JSON.parse(fs.readFileSync(path.join(CLAUDE, 'settings.json'), 'utf8')).enabledPlugins ?? {};
  } catch {
    // no settings: no plugins
  }
  let installed: Record<string, Array<{ installPath?: string }>> = {};
  try {
    installed = JSON.parse(fs.readFileSync(path.join(CLAUDE, 'plugins', 'installed_plugins.json'), 'utf8')).plugins ?? {};
  } catch {
    // nothing installed
  }
  for (const [key, entries] of Object.entries(installed)) {
    if (enabled[key] === false) continue;
    const plugin = key.split('@')[0];
    const root = entries?.[0]?.installPath;
    if (!root) continue;
    out.push(...skillsIn(path.join(root, 'skills'), `${plugin}:`, plugin));
    out.push(...commandsIn(path.join(root, 'commands'), `${plugin}:`, plugin));
  }

  const seen = new Set<string>();
  return out.filter((s) => (seen.has(s.invoke) ? false : (seen.add(s.invoke), true)));
}
