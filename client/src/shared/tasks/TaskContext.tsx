import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import type { BackgroundTask, ServerJob, StartTaskParams, StreamTaskParams } from './types';
import { toast } from '@/shared/ui/toast';
import { API_BASE, apiFetch, unwrap } from '@/shared/api/client';
import { readTaskStream } from './stream';

/** Every followed job holds a connection, and browsers allow about six per site. The others follow when one ends. */
const MAX_FOLLOWED = 2;

interface TaskContextType {
  tasks: BackgroundTask[];
  activeTasks: BackgroundTask[];
  startTask: (params: StartTaskParams) => string;
  appendTaskLog: (id: string, chunk: string) => void;
  finishTask: (id: string, result?: { ok?: boolean; error?: string }) => void;
  cancelTask: (id: string) => void;
  clearFinishedTasks: () => void;
  isDrawerOpen: boolean;
  setIsDrawerOpen: (open: boolean) => void;
  selectedTaskId: string | null;
  setSelectedTaskId: (id: string | null) => void;
  viewTaskLogs: (id: string) => void;
  runStreamTask: (params: StreamTaskParams) => Promise<void>;
  /** Shows jobs that run on the server and are not in the list yet. */
  followJobs: (jobs: ServerJob[]) => void;
}

const TaskContext = createContext<TaskContextType | null>(null);

export function TaskManagerProvider({ children }: { children: React.ReactNode }) {
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const activeCountRef = useRef(0);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  // Deploys and backups are jobs on the server: task id -> URL of its job, jobs already shown once, and tasks still being sent.
  const jobUrlsRef = useRef<Map<string, string>>(new Map());
  const seenJobsRef = useRef<Set<string>>(new Set());
  const startingRef = useRef<Set<string>>(new Set());
  /** Jobs whose id has not arrived yet -> cancel them as soon as it does. */
  const cancelEarlyRef = useRef<Map<string, boolean>>(new Map());
  const jobsLoadedRef = useRef(false);

  // Update elapsed seconds ticker for active tasks
  useEffect(() => {
    const hasRunning = tasks.some((t) => t.status === 'running');
    activeCountRef.current = tasks.filter((t) => t.status === 'running').length;
    if (!hasRunning) return;

    const interval = setInterval(() => {
      setTasks((prev) =>
        prev.map((t) => {
          if (t.status === 'running') {
            return {
              ...t,
              durationSec: Math.floor((Date.now() - t.startedAt) / 1000)
            };
          }
          return t;
        })
      );
    }, 1000);

    // Jobs go on without this page; other tasks stop with it.
    const stopsWithPage = tasks.some((t) => t.status === 'running' && !t.jobId);
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'A server task is currently running. Reloading will interrupt progress.';
      return e.returnValue;
    };
    if (stopsWithPage) window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [tasks]);

  const startTask = useCallback((params: StartTaskParams): string => {
    const id = params.id || `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newTask: BackgroundTask = {
      id,
      serverId: params.serverId,
      serverName: params.serverName,
      title: params.title,
      category: params.category,
      status: 'running',
      startedAt: params.startedAt ?? Date.now(),
      durationSec: 0,
      logs: params.initialLog ? [params.initialLog] : [],
      metadata: params.metadata
    };

    setTasks((prev) => [newTask, ...prev.filter((t) => t.id !== id)]);
    return id;
  }, []);

  const appendTaskLog = useCallback((id: string, chunk: string) => {
    if (!chunk) return;
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id === id) {
          const lines = chunk.split('\n').filter((l) => l.length > 0);
          // Stage markers are kept apart from the capped log, so a long build can't scroll the early stages away.
          const marks = lines.filter((l) => l.startsWith('@@STAGE ')).map((l) => l.slice(8).trim());
          return {
            ...t,
            logs: [...t.logs, ...lines].slice(-1000), // retain up to 1000 lines
            ...(marks.length ? { stages: [...(t.stages ?? []), ...marks] } : {})
          };
        }
        return t;
      })
    );
  }, []);

  const finishTask = useCallback((id: string, result?: { ok?: boolean; error?: string }) => {
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id === id) {
          const ok = result?.ok !== false && !result?.error;
          const status = ok ? 'success' : 'failed';
          const now = Date.now();
          return {
            ...t,
            status,
            finishedAt: now,
            durationSec: Math.max(1, Math.floor((now - t.startedAt) / 1000)),
            error: result?.error
          };
        }
        return t;
      })
    );
  }, []);

  // The job answers with a "cancelled" event, here and on every other page that follows it.
  const cancelJob = useCallback((jobUrl: string) => {
    apiFetch(`${jobUrl}/cancel`, { method: 'POST' })
      .then((res) => unwrap(res, 'Failed to cancel'))
      .catch((err) => toast.error(err.message));
  }, []);

  const cancelTask = useCallback((id: string) => {
    const jobUrl = jobUrlsRef.current.get(id);
    if (jobUrl) {
      cancelJob(jobUrl);
      return;
    }
    if (cancelEarlyRef.current.has(id)) {
      cancelEarlyRef.current.set(id, true);
      return;
    }
    const ac = controllersRef.current.get(id);
    if (ac) {
      ac.abort();
      controllersRef.current.delete(id);
    } else {
      appendTaskLog(id, '\nCancelled by user');
      finishTask(id, { ok: false, error: 'Cancelled by user' });
    }
  }, [appendTaskLog, finishTask, cancelJob]);

  const clearFinishedTasks = useCallback(() => {
    setTasks((prev) => prev.filter((t) => t.status === 'running'));
    if (selectedTaskId) {
      const isSelectedRunning = tasks.some((t) => t.id === selectedTaskId && t.status === 'running');
      if (!isSelectedRunning) setSelectedTaskId(null);
    }
  }, [selectedTaskId, tasks]);

  const viewTaskLogs = useCallback((id: string) => {
    setSelectedTaskId(id);
    setIsDrawerOpen(true);
  }, []);

  /** Reads a started task to its end and reports the result. */
  const track = useCallback(
    async (taskId: string, params: Pick<StreamTaskParams, 'serverId' | 'title' | 'jobsPath' | 'onDone' | 'onError'>, source: { open?: () => Promise<Response>; jobId?: string }, signal: AbortSignal) => {
      const jobUrl = (jobId: string) => `${API_BASE}/servers/${encodeURIComponent(params.serverId)}/${params.jobsPath ?? 'deploys'}/${jobId}`;
      const onJob = (jobId: string) => {
        seenJobsRef.current.add(jobId);
        jobUrlsRef.current.set(taskId, jobUrl(jobId));
        setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, jobId } : t)));
        const cancelNow = cancelEarlyRef.current.get(taskId);
        cancelEarlyRef.current.delete(taskId);
        if (cancelNow) cancelJob(jobUrl(jobId));
      };
      const aborted = (text: string, message: string, inLog = false) => {
        if (!inLog) appendTaskLog(taskId, `\n${text}`);
        finishTask(taskId, { ok: false, error: text });
        toast.info(message);
        const err: any = new Error(text);
        err.name = 'AbortError';
        err.cancelled = true;
        params.onError?.(err);
      };
      if (source.jobId) onJob(source.jobId);
      try {
        const r = await readTaskStream({
          ...source,
          resume: (jobId, after) => apiFetch(`${jobUrl(jobId)}/log?after=${after}`, { signal }),
          onChunk: (chunk) => appendTaskLog(taskId, chunk),
          onJob,
          signal
        });
        // The job's own log already says who cancelled it.
        if (r.reason === 'cancelled') return aborted('Cancelled by user', `${params.title} cancelled`, true);
        if (r.reason === 'skipped') return aborted(r.error!, `${params.title}: ${r.error}`);
        if (r.error && r.exitCode === undefined) appendTaskLog(taskId, `\nError: ${r.error}`);
        finishTask(taskId, { ok: r.ok, error: r.error });
        if (r.ok) {
          toast.success(`${params.title} completed successfully!`);
          params.onDone?.({ ok: true, output: r.output, exitCode: 0, result: r.result });
          return;
        }
        // The caller asks for the sudo password instead, when there is one.
        if (!r.sudoRequired || !params.onError) toast.error(`${params.title} failed: ${r.error || 'Check logs for details'}`);
        const err: any = new Error(r.error || 'Task failed');
        err.output = r.output;
        err.sudoRequired = !!r.sudoRequired;
        err.exitCode = r.exitCode ?? (r.sudoRequired ? 126 : 1);
        params.onError?.(err);
      } catch (err: any) {
        if (signal.aborted || err?.name === 'AbortError') return aborted('Cancelled by user', `${params.title} cancelled`);
        appendTaskLog(taskId, `\nFatal Exception: ${err.message || 'Execution error'}`);
        finishTask(taskId, { ok: false, error: err.message });
        toast.error(`${params.title} failed: ${err.message}`);
        params.onError?.(err);
      } finally {
        controllersRef.current.delete(taskId);
        jobUrlsRef.current.delete(taskId);
        cancelEarlyRef.current.delete(taskId);
      }
    },
    [appendTaskLog, finishTask, cancelJob]
  );

  const runStreamTask = useCallback(
    async (params: StreamTaskParams) => {
      const taskId = startTask({
        id: params.id,
        serverId: params.serverId,
        serverName: params.serverName,
        title: params.title,
        category: params.category,
        metadata: params.metadata,
        initialLog: `Starting: ${params.title}...`
      });
      const ac = new AbortController();
      controllersRef.current.set(taskId, ac);
      startingRef.current.add(taskId);
      if (params.isJob) cancelEarlyRef.current.set(taskId, false);
      const open = async () => {
        try {
          return await apiFetch(params.url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream'
            },
            body: params.body ? JSON.stringify(params.body) : undefined,
            signal: ac.signal
          });
        } finally {
          // The "job" event is the first thing in the response; leave it a moment to arrive.
          setTimeout(() => startingRef.current.delete(taskId), 2000);
        }
      };
      await track(taskId, params, { open }, ac.signal);
    },
    [startTask, track]
  );

  const followJobs = useCallback(
    (jobs: ServerJob[]) => {
      // One of them may be the deploy this page is just starting, whose id has not arrived yet.
      if (startingRef.current.size) return;
      const first = !jobsLoadedRef.current;
      jobsLoadedRef.current = true;
      for (const job of jobs) {
        if (seenJobsRef.current.has(job.jobId)) continue;
        // Ended before this page was opened: that is what the deploy history is for.
        if (first && job.finished) {
          seenJobsRef.current.add(job.jobId);
          continue;
        }
        if (jobUrlsRef.current.size >= MAX_FOLLOWED) continue;
        const taskId = startTask({ ...job, id: `job_${job.jobId}` });
        const ac = new AbortController();
        controllersRef.current.set(taskId, ac);
        track(taskId, job, { jobId: job.jobId }, ac.signal);
      }
    },
    [startTask, track]
  );

  const activeTasks = tasks.filter((t) => t.status === 'running');

  return (
    <TaskContext.Provider
      value={{
        tasks,
        activeTasks,
        startTask,
        appendTaskLog,
        finishTask,
        cancelTask,
        clearFinishedTasks,
        isDrawerOpen,
        setIsDrawerOpen,
        selectedTaskId,
        setSelectedTaskId,
        viewTaskLogs,
        runStreamTask,
        followJobs
      }}
    >
      {children}
    </TaskContext.Provider>
  );
}

export function useTaskManager() {
  const ctx = useContext(TaskContext);
  if (!ctx) {
    throw new Error('useTaskManager must be used within a TaskManagerProvider');
  }
  return ctx;
}

