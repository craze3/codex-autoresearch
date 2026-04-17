import { spawnSync } from 'node:child_process';

import { runCommand } from './utils.js';

export function getCurrentBranch(repoRoot) {
  return runCommand('git branch --show-current', { cwd: repoRoot }).stdout.trim();
}

export function getHeadCommit(repoRoot) {
  return runCommand('git rev-parse HEAD', { cwd: repoRoot }).stdout.trim();
}

export function ensureCleanWorktree(repoRoot) {
  const status = runCommand('git status --porcelain', { cwd: repoRoot }).stdout.trim();
  if (status) {
    throw new Error('Worktree must be clean before starting autoresearch.');
  }
}

export function listStatusEntries(repoRoot) {
  const stdout = runCommand('git status --porcelain', {
    cwd: repoRoot,
    allowFailure: true,
  }).stdout;

  if (!stdout.trim()) {
    return [];
  }

  return stdout
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim())
    .map((line) => {
    const code = line.slice(0, 2);
    const filePath = line.slice(3).trim();
    return {
      code,
      path: filePath,
      untracked: code === '??',
    };
    });
}

export function checkoutBranch(repoRoot, branchName) {
  const exists = runCommand(`git rev-parse --verify ${branchName}`, {
    cwd: repoRoot,
    allowFailure: true,
  }).code === 0;

  if (exists) {
    runCommand(`git checkout ${branchName}`, { cwd: repoRoot });
    return;
  }

  runCommand(`git checkout -b ${branchName}`, { cwd: repoRoot });
}

export function createBranchAt(repoRoot, branchName, startPoint) {
  runCommand(`git branch ${branchName} ${startPoint}`, { cwd: repoRoot });
}

export function deleteBranch(repoRoot, branchName) {
  runCommand(`git branch -D ${branchName}`, { cwd: repoRoot, allowFailure: true });
}

export function branchExists(repoRoot, branchName) {
  return runCommand(`git rev-parse --verify ${branchName}`, {
    cwd: repoRoot,
    allowFailure: true,
  }).code === 0;
}

export function cherryPick(repoRoot, commits) {
  if (!commits.length) {
    return;
  }
  const quoted = commits.map((commit) => JSON.stringify(commit)).join(' ');
  runCommand(`git cherry-pick ${quoted}`, { cwd: repoRoot });
}

export function abortCherryPick(repoRoot) {
  runCommand('git cherry-pick --abort', { cwd: repoRoot, allowFailure: true });
}

export function getChangedFilesForCommit(repoRoot, commit) {
  const output = runCommand(`git diff-tree --no-commit-id --name-only -r ${commit}`, {
    cwd: repoRoot,
  }).stdout.trim();
  return output ? output.split('\n').map((line) => line.trim()).filter(Boolean) : [];
}

export function stageAll(repoRoot) {
  runCommand('git add -A', { cwd: repoRoot });
}

export function commitAll(repoRoot, message) {
  const result = spawnSync('git', ['commit', '-m', message], {
    cwd: repoRoot,
    encoding: 'utf8',
  });

  if ((result.status ?? 0) !== 0) {
    throw new Error(`git commit failed: ${(result.stderr || result.stdout || '').trim()}`);
  }

  return getHeadCommit(repoRoot);
}

export function restoreTrackedPaths(repoRoot, commit, paths) {
  if (!paths.length) {
    return;
  }

  const quotedPaths = paths.map((entry) => JSON.stringify(entry)).join(' ');
  runCommand(`git restore --source ${commit} --staged --worktree -- ${quotedPaths}`, {
    cwd: repoRoot,
  });
}
