function parseScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"');
  }
  if (trimmed === 'true') {
    return true;
  }
  if (trimmed === 'false') {
    return false;
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) {
      return [];
    }
    return inner.split(',').map((entry) => parseScalar(entry));
  }
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && trimmed !== '') {
    return numeric;
  }
  return trimmed;
}

export function parseToml(input) {
  const result = {};
  let current = result;

  for (const originalLine of input.split(/\r?\n/)) {
    const line = originalLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    if (line.startsWith('[') && line.endsWith(']')) {
      const section = line.slice(1, -1).trim();
      result[section] = result[section] ?? {};
      current = result[section];
      continue;
    }

    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1);
    current[key] = parseScalar(value);
  }

  return result;
}

function formatScalar(value) {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => formatScalar(entry)).join(', ')}]`;
  }
  if (typeof value === 'string') {
    return `"${value.replace(/"/g, '\\"')}"`;
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (value === null || value === undefined) {
    return '""';
  }
  return String(value);
}

export function stringifyToml(input) {
  const topLevel = [];
  const sections = [];

  for (const [key, value] of Object.entries(input)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      sections.push([key, value]);
      continue;
    }

    topLevel.push(`${key} = ${formatScalar(value)}`);
  }

  const lines = [...topLevel];

  for (const [section, values] of sections) {
    if (lines.length) {
      lines.push('');
    }
    lines.push(`[${section}]`);
    for (const [key, value] of Object.entries(values)) {
      lines.push(`${key} = ${formatScalar(value)}`);
    }
  }

  return `${lines.join('\n')}\n`;
}
