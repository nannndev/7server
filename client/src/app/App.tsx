import React, { Suspense, useEffect } from 'react';
import { AuthProvider, useAuth } from '@/features/auth/AuthContext';
import { TaskManagerProvider } from '@/shared/tasks/TaskContext';
import LoginScreen from '@/features/auth/components/LoginScreen';
import { LazyPage, lazyPart } from './lazyPart';
import { ToastContainer } from '@/shared/ui/toast';
import { ConfirmDialogContainer } from '@/shared/ui/confirm-dialog';

const loadShell = () => import('./AppShell');
const AppShell = lazyPart(loadShell);

const Starting = () => (
  <div className="min-h-screen bg-[var(--background)] flex items-center justify-center">
    <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
  </div>
);

function AppContent() {
  const { user, loading, logout, refreshUser } = useAuth();
  // Downloaded during the sign-in check and while the password is typed, so the dashboard opens right away.
  useEffect(() => { loadShell().catch(() => { /* reported when it is opened */ }); }, []);

  if (loading) return <Starting />;

  if (!user) {
    return <LoginScreen onLoggedIn={refreshUser} />;
  }

  return <LazyPage><Suspense fallback={<Starting />}><AppShell onLogout={logout} /></Suspense></LazyPage>;
}

export default function App() {
  return (
    <AuthProvider>
      <TaskManagerProvider>
        <AppContent />
        <ToastContainer />
        <ConfirmDialogContainer />
      </TaskManagerProvider>
    </AuthProvider>
  );
}
