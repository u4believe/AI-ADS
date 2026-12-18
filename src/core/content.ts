/** Guidelines, policy rules and guides live in /content — one place, read by tools and resources alike. */
import { readFileSync } from 'node:fs';
import { contentPath } from './root.ts';


/** Read fresh on every call, so an edit to a file changes the very next answer. */
export function readContent(file: string): string {
  return readFileSync(contentPath(file), 'utf8');
}

export interface PolicyRule {
  id: string;
  pattern: string;
  reason: string;
  example: string;
  suggestion: string;
  /** Only these platforms (facebook, instagram, tiktok, youtube); every platform when absent. */
  platforms?: string[];
}

export function policyRules(): { note: string; rules: PolicyRule[] } {
  return JSON.parse(readContent('policy-rules.json'));
}

export function policyRulesMarkdown(): string {
  const { note, rules } = policyRules();
  const body = rules
    .map((r) => `## ${r.id}${r.platforms ? ` (${r.platforms.join(', ')})` : ''}\n\n${r.reason}\n\n- Rejected example: "${r.example}"\n- Do this instead: ${r.suggestion}`)
    .join('\n\n');
  return `# Policy rules\n\n> ${note}\n\n${body}\n`;
}

export interface PolicyFlag {
  rule_id: string;
  matched: string;
  reason: string;
  suggestion: string;
}

export function checkPolicy(text: string, platform?: string): PolicyFlag[] {
  const flags: PolicyFlag[] = [];
  for (const rule of policyRules().rules) {
    if (platform && rule.platforms && !rule.platforms.includes(platform)) continue;
    const m = new RegExp(rule.pattern, 'i').exec(text);
    if (m) flags.push({ rule_id: rule.id, matched: m[0], reason: rule.reason, suggestion: rule.suggestion });
  }
  return flags;
}
