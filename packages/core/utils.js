import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

export function nowIso() {
  return new Date().toISOString();
}

export function slugify(value) {
  return String(value ?? 'default')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'default';
}

export async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(targetPath) {
  await fs.mkdir(targetPath, { recursive: true });
}

export async function readJson(targetPath, fallback = null) {
  try {
    const raw = await fs.readFile(targetPath, 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') {
      return fallback;
    }
    throw error;
  }
}

export async function writeJson(targetPath, value) {
  await ensureDir(path.dirname(targetPath));
  await fs.writeFile(targetPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export async function appendJsonl(targetPath, value) {
  await ensureDir(path.dirname(targetPath));
  await fs.appendFile(targetPath, `${JSON.stringify(value)}\n`, 'utf8');
}

export function runCommand(command, { cwd, env = {}, allowFailure = false } = {}) {
  const result = spawnSync('bash', ['-lc', command], {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });

  const payload = {
    command,
    cwd,
    code: result.status ?? 0,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };

  if (!allowFailure && payload.code !== 0) {
    const error = new Error(`Command failed (${payload.code}): ${command}\n${payload.stderr || payload.stdout}`.trim());
    error.payload = payload;
    throw error;
  }

  return payload;
}

export async function readText(targetPath, fallback = '') {
  try {
    return await fs.readFile(targetPath, 'utf8');
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') {
      return fallback;
    }
    throw error;
  }
}

export async function writeText(targetPath, value) {
  await ensureDir(path.dirname(targetPath));
  await fs.writeFile(targetPath, value, 'utf8');
}

export async function removePaths(root, relativePaths) {
  for (const relativePath of relativePaths) {
    await fs.rm(path.join(root, relativePath), { recursive: true, force: true });
  }
}

export function spawnDetached(command, { cwd, env = {}, logFile }) {
  const child = spawn('bash', ['-lc', command], {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const logStream = child.stdout;
  const errStream = child.stderr;

  return { child, logStream, errStream, logFile };
}

export function isProcessRunning(pid) {
  if (!pid) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
