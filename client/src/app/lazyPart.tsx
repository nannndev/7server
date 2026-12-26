// Parts of the dashboard that are downloaded when they are opened, or earlier while the browser is idle.
import React, { Component, Suspense, lazy } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Modal } from '@/shared/ui/modal';
import { Skeleton } from '@/shared/ui/skeleton';
import { useT } from '@/shared/i18n';
import { preloadLater } from './preload';

export function lazyPart<P>(load: () => Promise<{ default: React.ComponentType<P> }>) {
  preloadLater(load);
  return lazy(load);
}

/** Vite and the browsers name a failed download differently; anything else is a bug and goes to the ErrorBoundary. */
const isDownloadError = (e: unknown) =>
  /dynamically imported module|importing a module script|unable to preload css|error loading dynamically/i.test(String((e as Error)?.message ?? e));

interface BoundaryProps { fallback: React.ReactNode; children: React.ReactNode }

class DownloadBoundary extends Component<BoundaryProps, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    if (!isDownloadError(this.state.error)) throw this.state.error;
    return this.props.fallback;
  }
}

// Reloading is left to the user: it would end terminal sessions and empty half-filled forms.
function DownloadFailed() {
  const t = useT();
  return (
    <Card role="alert" className="p-5 w-full max-w-lg space-y-3 text-sm">
      <h2 className="font-semibold">{t('lazy.failedTitle')}</h2>
      <p className="text-[var(--muted-foreground)]">{t('lazy.failedBody')}</p>
      <Button size="sm" onClick={() => window.location.reload()} className="gap-1.5">
        <RefreshCw className="w-3.5 h-3.5" />
        {t('lazy.reload')}
      </Button>
    </Card>
  );
}

function PageLoading() {
  const t = useT();
  return (
    <div role="status" aria-label={t('common.loading')} className="space-y-4">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

/** For a page or tab. Give it a key per page, so a failed one does not block the others. */
export function LazyPage({ children }: { children: React.ReactNode }) {
  return <DownloadBoundary fallback={<DownloadFailed />}><Suspense fallback={<PageLoading />}>{children}</Suspense></DownloadBoundary>;
}

/** For something on top of the page. While `open` is false, a failed download stays quiet. */
export function LazyOverlay({ open = true, onClose, children }: { open?: boolean; onClose: () => void; children: React.ReactNode }) {
  const failed = open ? <Modal onClose={onClose} className="max-w-lg"><DownloadFailed /></Modal> : null;
  return <DownloadBoundary fallback={failed}><Suspense fallback={null}>{children}</Suspense></DownloadBoundary>;
}
