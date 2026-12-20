import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  authFetch,
  getLocalAuthToken,
  logOut,
  setLocalAuthToken,
  signInWithGoogle,
} from './lib/firebase';
import { useTheme } from './hooks/useTheme';
import { AuthView, type AccountType } from './components/AuthView';
import { Dashboard } from './components/Dashboard';
import { SessionRoom } from './components/SessionRoom';
import type { SessionSummary, SupportedLanguage, UserProfile, UserRole } from './types';

function getSessionIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/session\/([a-zA-Z0-9_-]+)\/?$/);
  return match ? match[1] : null;
}

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [localAuthenticated, setLocalAuthenticated] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [editingRole, setEditingRole] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() =>
    getSessionIdFromPath(window.location.pathname),
  );

  useEffect(() => {
    const handlePopState = () => {
      setActiveSessionId(getSessionIdFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateToSession = useCallback((sessionId: string | null) => {
    const targetPath = sessionId ? `/session/${sessionId}` : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setActiveSessionId(sessionId);
  }, []);

  const loadSessionsList = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const sessionsRes = await authFetch('/api/sessions');
      const sessionsData = await sessionsRes.json();
      if (sessionsRes.ok && Array.isArray(sessionsData.sessions)) {
        setSessions(sessionsData.sessions);
      }
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const fetchProfileAndSessions = useCallback(async () => {
    setProfileLoading(true);
    setGlobalError(null);
    try {
      const meRes = await authFetch('/api/me');
      const meData = await meRes.json();
      
      if (!meRes.ok) {
        if (meRes.status === 401 && getLocalAuthToken()) {
          // Saved login is no longer valid: go back to the login screen.
          setLocalAuthToken(null);
          setLocalAuthenticated(false);
          setProfile(null);
          setSessions([]);
          return;
        }
        throw new Error(meData.error || 'Failed to load user profile.');
      }

      setProfile(meData.profile);

      if (meData.profile?.role) {
        await loadSessionsList();
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      setProfileLoading(false);
    }
  }, [loadSessionsList]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        setLocalAuthToken(null);
        setLocalAuthenticated(false);
        fetchProfileAndSessions();
      } else if (getLocalAuthToken()) {
        // Page was refreshed while logged in with email/password: restore the session.
        setLocalAuthenticated(true);
        fetchProfileAndSessions();
      } else {
        setProfile(null);
        setSessions([]);
        setEditingRole(false);
      }
    });
    return () => unsubscribe();
  }, [fetchProfileAndSessions]);

  const handleSignIn = async () => {
    setGlobalError(null);
    setLocalAuthToken(null);
    setLocalAuthenticated(false);
    await signInWithGoogle();
  };

  const handleLocalAuth = async (
    endpoint: '/api/auth/login' | '/api/auth/signup',
    payload: {
      accountType: AccountType;
      email: string;
      password: string;
      displayName?: string;
    },
  ) => {
    setGlobalError(null);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Authentication failed.');
    }
    setLocalAuthToken(data.token);
    setLocalAuthenticated(true);
    setProfile(data.profile);
    setEditingRole(false);
    await loadSessionsList();
  };

  const handleSaveProfile = async (displayName: string, role: UserRole) => {
    const res = await authFetch('/api/me/profile', {
      method: 'PUT',
      body: JSON.stringify({ displayName, role }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to save profile.');
    }
    setProfile(data.profile);
    setEditingRole(false);
    await loadSessionsList();
  };

  const handleCreateSession = async (params: {
    title: string;
    language: SupportedLanguage;
    durationMinutes: number;
    scheduledAt?: string;
  }): Promise<SessionSummary> => {
    const res = await authFetch('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to create session.');
    }
    setSessions((prev) => [data.session, ...prev]);
    return data.session;
  };

  const handleBackToDashboard = useCallback(() => {
    navigateToSession(null);
    fetchProfileAndSessions();
  }, [fetchProfileAndSessions, navigateToSession]);

  const handleSignOut = async () => {
    await logOut();
    setLocalAuthenticated(false);
    setProfile(null);
    setSessions([]);
    setEditingRole(false);
    setGlobalError(null);
    navigateToSession(null);
  };

  const isAuthenticated = Boolean(firebaseUser || localAuthenticated);

  if (!authReady || (isAuthenticated && profileLoading && !profile)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 flex items-center justify-center">
        <div className="text-sm">Initializing workspace...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <AuthView
        mode="signin"
        theme={theme}
        onToggleTheme={toggleTheme}
        onSignIn={handleSignIn}
        onLocalLogin={(payload) => handleLocalAuth('/api/auth/login', payload)}
        onLocalSignup={(payload) => handleLocalAuth('/api/auth/signup', payload)}
        error={globalError}
      />
    );
  }

  if (!profile || !profile.role || editingRole) {
    return (
      <AuthView
        mode="onboarding"
        profile={profile}
        theme={theme}
        onToggleTheme={toggleTheme}
        onSignIn={handleSignIn}
        onSaveProfile={handleSaveProfile}
        onCancelRoleEdit={profile?.role ? () => setEditingRole(false) : undefined}
        error={globalError}
      />
    );
  }

  if (activeSessionId) {
    return (
      <SessionRoom
        sessionId={activeSessionId}
        profile={profile}
        theme={theme}
        onToggleTheme={toggleTheme}
        onBackToDashboard={handleBackToDashboard}
      />
    );
  }

  return (
    <Dashboard
      profile={profile}
      sessions={sessions}
      loading={sessionsLoading}
      error={globalError}
      theme={theme}
      onToggleTheme={toggleTheme}
      onCreateSession={handleCreateSession}
      onOpenSession={(id) => navigateToSession(id)}
      onEditRole={() => setEditingRole(true)}
      onSignOut={handleSignOut}
    />
  );
}