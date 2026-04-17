export function decideSmartRoute(status) {
  if (!status.initialized) {
    return 'init';
  }

  if (status.activeExperiment && status.activeExperiment.phase !== 'idle') {
    return 'status';
  }

  return 'optimize';
}
