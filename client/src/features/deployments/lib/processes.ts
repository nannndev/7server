import type { SuggestedProcesses } from '@/features/git/types';
import type { AppJob, AppProcess } from '../types';

export interface RunExtras {
  preDeployCmd: string;
  processes: AppProcess[];
  jobs: AppJob[];
  /** Compose apps only; empty: found by name. */
  composeService: string;
}

export const NO_EXTRAS: RunExtras = { preDeployCmd: '', processes: [], jobs: [], composeService: '' };

export const toExtras = (s: { preDeployCmd?: string; processes?: AppProcess[]; jobs?: AppJob[]; composeService?: string }): RunExtras => ({
  preDeployCmd: s.preDeployCmd || '',
  processes: s.processes || [],
  jobs: s.jobs || [],
  composeService: s.composeService || ''
});

/** Without the rows that were added but never filled in. */
export const filledRows = <T extends { name: string; command: string }>(rows: T[]): T[] =>
  rows.map((r) => ({ ...r, name: r.name.trim(), command: r.command.trim() })).filter((r) => r.name || r.command);

/** The part of a deploy request for these settings. */
export function extrasSpec(e: RunExtras) {
  const processes = filledRows(e.processes);
  const jobs = filledRows(e.jobs);
  return {
    ...(e.preDeployCmd.trim() ? { preDeployCmd: e.preDeployCmd.trim() } : {}),
    ...(processes.length ? { processes } : {}),
    ...(jobs.length ? { jobs } : {}),
    ...(e.composeService.trim() ? { composeService: e.composeService.trim() } : {})
  };
}

/** The settings with the suggestions that are not in there yet. What the user typed stays. */
export function addSuggested(e: RunExtras, s: SuggestedProcesses): Pick<RunExtras, 'preDeployCmd' | 'processes' | 'jobs'> {
  const missing = <T extends { name: string; command: string }>(have: T[], add: T[]) =>
    add.filter((a) => !have.some((h) => h.name.trim() === a.name || h.command.trim() === a.command));
  const processes = filledRows(e.processes);
  const jobs = filledRows(e.jobs);
  return {
    preDeployCmd: e.preDeployCmd.trim() || s.preDeployCmd || '',
    processes: [...processes, ...missing(processes, s.processes)],
    jobs: [...jobs, ...missing(jobs, s.jobs)]
  };
}

export function hasSuggestions(e: RunExtras, s: SuggestedProcesses): boolean {
  const next = addSuggested(e, s);
  return next.preDeployCmd !== e.preDeployCmd.trim() || next.processes.length > filledRows(e.processes).length || next.jobs.length > filledRows(e.jobs).length;
}
