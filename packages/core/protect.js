function escapeRegExp(value) {
  return value.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
}

export function globToRegExp(glob) {
  let source = '^';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index];
    const next = glob[index + 1];

    if (char === '*' && next === '*') {
      source += '.*';
      index += 1;
      continue;
    }

    if (char === '*') {
      source += '[^/]*';
      continue;
    }

    if (char === '?') {
      source += '.';
      continue;
    }

    source += escapeRegExp(char);
  }
  source += '$';
  return new RegExp(source);
}

export function getProtectedMatches(paths, protectedGlobs) {
  const matchers = protectedGlobs.map((glob) => ({ glob, regex: globToRegExp(glob) }));
  const matches = [];

  for (const targetPath of paths) {
    const normalized = targetPath.replace(/\\/g, '/');
    const found = matchers.find(({ regex }) => regex.test(normalized));
    if (found) {
      matches.push({ path: normalized, glob: found.glob });
    }
  }

  return matches;
}
