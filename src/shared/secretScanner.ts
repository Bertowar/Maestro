import type { SecurityFinding } from './workflowTypes.ts';

interface SecretRule {
  ruleId: string;
  label: string;
  severity: 'high' | 'medium';
  regex: RegExp;
  captureGroup?: number;
}

const SECRET_RULES: SecretRule[] = [
  {
    ruleId: 'private_key_block',
    label: 'Chave privada PEM/SSH exposta',
    severity: 'high',
    regex: /-----BEGIN\s+(?:RSA\s+|EC\s+|DSA\s+|OPENSSH\s+)?PRIVATE\s+KEY-----/g,
  },
  {
    ruleId: 'provider_api_key',
    label: 'Chave de API detectada (OpenAI / Anthropic / Google / GitHub / AWS / Slack)',
    severity: 'high',
    regex:
      /\b(?:sk-ant-[A-Za-z0-9_-]{16,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{10,})\b/g,
  },
  {
    ruleId: 'bearer_jwt',
    label: 'Token JWT Bearer ativo',
    severity: 'high',
    regex: /Bearer\s+(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g,
    captureGroup: 1,
  },
  {
    ruleId: 'hardcoded_credential',
    label: 'Credencial ou senha hardcoded',
    severity: 'high',
    regex:
      /(?:api[_-]?key|secret[_-]?key|access[_-]?token|client[_-]?secret|password|senha|db_pass)\s*[:=]\s*["']?([A-Za-z0-9_./+!@#$%^&*-]{12,})["']?/gi,
    captureGroup: 1,
  },
  {
    ruleId: 'brazilian_cpf',
    label: 'CPF formatado detectado no texto',
    severity: 'medium',
    regex: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g,
  },
];

const SAFE_PLACEHOLDER_PATTERNS = [
  /^my_/i,
  /^your_/i,
  /^example/i,
  /^placeholder/i,
  /^changeme/i,
  /^dummy/i,
  /^test[_-]/i,
  /^xxx+/i,
  /^000\.000\.000-00$/,
  /^111\.111\.111-11$/,
  /^123\.456\.789-00$/,
  /^\*+$/,
];

export function maskSensitiveValue(value: string): string {
  const clean = value.trim();
  if (clean.length <= 8) return '••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function scanTextForSecrets(text: string, source: string): SecurityFinding[] {
  if (!text || !text.trim()) return [];
  const findings: SecurityFinding[] = [];
  const seen = new Set<string>();

  for (const rule of SECRET_RULES) {
    rule.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.regex.exec(text)) !== null) {
      const candidate = (rule.captureGroup ? match[rule.captureGroup] : match[0]) || '';
      const trimmed = candidate.trim();
      if (!trimmed) continue;
      if (SAFE_PLACEHOLDER_PATTERNS.some((re) => re.test(trimmed))) continue;

      const masked = maskSensitiveValue(trimmed);
      const dedupeKey = `${rule.ruleId}:${source}:${masked}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      findings.push({
        ruleId: rule.ruleId,
        label: rule.label,
        severity: rule.severity,
        maskedPreview: masked,
        source,
      });
    }
  }

  return findings;
}
