import React, { useState } from 'react';
import { Code2, Eye, EyeOff, GraduationCap, Moon, ShieldCheck, Sun, Users } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { UserProfile, UserRole } from '../types';

export type AccountType = 'user' | 'admin';

interface AuthViewProps {
  mode: 'signin' | 'onboarding';
  profile?: UserProfile | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSignIn: () => Promise<void>;
  onLocalLogin?: (payload: {
    accountType: AccountType;
    email: string;
    password: string;
  }) => Promise<void>;
  onLocalSignup?: (payload: {
    accountType: AccountType;
    displayName: string;
    email: string;
    password: string;
  }) => Promise<void>;
  onSaveProfile?: (displayName: string, role: UserRole) => Promise<void>;
  onCancelRoleEdit?: () => void;
  error?: string | null;
}

export function AuthView({
  mode,
  profile,
  theme,
  onToggleTheme,
  onSignIn,
  onLocalLogin,
  onLocalSignup,
  onSaveProfile,
  onCancelRoleEdit,
  error,
}: AuthViewProps) {
  const [accountType, setAccountType] = useState<AccountType>('user');
  const [authAction, setAuthAction] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [signingIn, setSigningIn] = useState(false);
  const [submittingCredentials, setSubmittingCredentials] = useState(false);
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [selectedRole, setSelectedRole] = useState<UserRole>(profile?.role ?? 'mentor');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    const trimmedName = displayName.trim();

    if (authAction === 'signup' && trimmedName.length < 2) {
      setLocalError('Display name must be at least 2 characters.');
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setLocalError('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setLocalError('Password must be at least 6 characters.');
      return;
    }

    setLocalError(null);
    setSubmittingCredentials(true);
    try {
      if (authAction === 'login' && onLocalLogin) {
        await onLocalLogin({
          accountType,
          email: trimmedEmail,
          password,
        });
      } else if (authAction === 'signup' && onLocalSignup) {
        await onLocalSignup({
          accountType,
          displayName: trimmedName,
          email: trimmedEmail,
          password,
        });
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setSubmittingCredentials(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setSigningIn(true);
    try {
      await onSignIn();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveProfile) return;
    const trimmed = displayName.trim();
    if (trimmed.length < 2) {
      setLocalError('Please enter your display name (at least 2 characters).');
      return;
    }
    setLocalError(null);
    setSaving(true);
    try {
      await onSaveProfile(trimmed, selectedRole);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  };

  const displayError = localError || error;
  const accountLabel = accountType === 'admin' ? 'Admin (Mentor)' : 'User (Student)';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col transition-colors">
      <header className="h-16 px-8 border-b border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] flex items-center justify-between gap-8">
        <div className="flex items-center gap-2.5 shrink-0">
          <Code2 className="w-5 h-5 text-blue-600 dark:text-blue-500" />
          <span className="text-base font-semibold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            CodeMentor 1-on-1
          </span>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {mode === 'onboarding' && onCancelRoleEdit && (
            <button
              type="button"
              onClick={onCancelRoleEdit}
              className="text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              Back to Dashboard
            </button>
          )}
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-6 space-y-6">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
              1-on-1 Mentorship with Shared Live Coding
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Run focused mentor–student coding sessions in a single workspace with real-time
              collaborative editing, session chat, and peer-to-peer video calling.
            </p>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800/80 space-y-4 text-sm">
              <div className="flex items-start justify-between gap-4">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Admin (Mentor) Account
                </span>
                <span className="text-slate-600 dark:text-slate-400 text-right">
                  Create, start, and end 1-on-1 rooms
                </span>
              </div>
              <div className="flex items-start justify-between gap-4">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  User (Student) Account
                </span>
                <span className="text-slate-600 dark:text-slate-400 text-right">
                  Join sessions via link or room ID
                </span>
              </div>
              <div className="flex items-start justify-between gap-4">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Shared Code & Video
                </span>
                <span className="text-slate-600 dark:text-slate-400 text-right">
                  Monaco CRDT editor, Socket.io chat & WebRTC call
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-7 sm:p-8">
              {mode === 'signin' ? (
                <div className="space-y-5">
                  <div>
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                      {authAction === 'login' ? 'Login to your account' : 'Create an account'}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                      Use separate accounts for User (Student) and Admin (Mentor).
                    </p>
                  </div>

                  {/* Account Type Selector: User (Student) vs Admin (Mentor) */}
                  <div>
                    <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                      Account Type
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setAccountType('user');
                          setLocalError(null);
                        }}
                        className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                          accountType === 'user'
                            ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-500 text-slate-900 dark:text-white'
                            : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <GraduationCap className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span className="text-sm font-semibold">User</span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Student · Join sessions
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAccountType('admin');
                          setLocalError(null);
                        }}
                        className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                          accountType === 'admin'
                            ? 'bg-blue-50 dark:bg-blue-500/10 border-blue-500 text-slate-900 dark:text-white'
                            : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                          <span className="text-sm font-semibold">Admin</span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Mentor · Manage sessions
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Login vs Sign Up Switcher */}
                  <div className="grid grid-cols-2 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthAction('login');
                        setLocalError(null);
                      }}
                      className={`py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                        authAction === 'login'
                          ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Login
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthAction('signup');
                        setLocalError(null);
                      }}
                      className={`py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                        authAction === 'signup'
                          ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Sign Up
                    </button>
                  </div>

                  {displayError && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/70 text-sm text-red-700 dark:text-red-200">
                      {displayError}
                    </div>
                  )}

                  <form onSubmit={handleCredentialsSubmit} className="space-y-3.5">
                    {authAction === 'signup' && (
                      <div>
                        <label
                          htmlFor="auth-display-name"
                          className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Full Name
                        </label>
                        <input
                          id="auth-display-name"
                          type="text"
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder={
                            accountType === 'admin' ? 'e.g., Alex Mentor' : 'e.g., Priya Student'
                          }
                          maxLength={80}
                          required
                          className="w-full px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="auth-email"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Email Address
                      </label>
                      <input
                        id="auth-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          accountType === 'admin' ? 'admin@example.com' : 'user@example.com'
                        }
                        maxLength={160}
                        required
                        className="w-full px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="auth-password"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="auth-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete={
                            authAction === 'login' ? 'current-password' : 'new-password'
                          }
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Minimum 6 characters"
                          minLength={6}
                          maxLength={128}
                          required
                          className="w-full pl-3.5 pr-10 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submittingCredentials}
                      className={`w-full py-2.5 px-4 rounded-lg disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer ${
                        accountType === 'admin'
                          ? 'bg-blue-600 hover:bg-blue-500'
                          : 'bg-emerald-600 hover:bg-emerald-500'
                      }`}
                    >
                      {submittingCredentials
                        ? 'Please wait...'
                        : authAction === 'login'
                          ? `Login as ${accountLabel}`
                          : `Sign Up as ${accountLabel}`}
                    </button>
                  </form>

                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                    <span className="shrink-0 mx-3 text-xs text-slate-500 dark:text-slate-400">
                      or
                    </span>
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                  </div>

                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={signingIn}
                    className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 disabled:opacity-60 text-slate-800 dark:text-slate-200 text-sm font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {signingIn ? 'Connecting...' : 'Continue with Google'}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleProfileSubmit} className="space-y-6">
                  <div>
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                      {profile?.role ? 'Update Profile & Role' : 'Choose Your Role'}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                      Admin (Mentor) creates and manages sessions. User (Student) joins via shared
                      links.
                    </p>
                  </div>

                  {displayError && (
                    <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/70 text-sm text-red-700 dark:text-red-200">
                      {displayError}
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="display-name"
                      className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2"
                    >
                      Display Name
                    </label>
                    <input
                      id="display-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your name shown in sessions"
                      maxLength={80}
                      required
                      className="w-full px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <span className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2.5">
                      Account Role
                    </span>
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedRole('mentor')}
                        className={`p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                          selectedRole === 'mentor'
                            ? 'bg-blue-50 dark:bg-blue-600/15 border-blue-500 text-slate-900 dark:text-white'
                            : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <Users className="w-5 h-5 text-blue-600 dark:text-blue-400 mb-2" />
                        <div className="text-sm font-semibold">Admin (Mentor)</div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                          Create, start, and end 1-on-1 sessions
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSelectedRole('student')}
                        className={`p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                          selectedRole === 'student'
                            ? 'bg-blue-50 dark:bg-blue-600/15 border-blue-500 text-slate-900 dark:text-white'
                            : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <GraduationCap className="w-5 h-5 text-emerald-600 dark:text-emerald-400 mb-2" />
                        <div className="text-sm font-semibold">User (Student)</div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                          Join mentor rooms via link or code
                        </div>
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
                  >
                    {saving ? 'Saving...' : 'Continue to Workspace'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
