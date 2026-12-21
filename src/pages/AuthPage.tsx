import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Headphones,
  ShieldCheck,
  User as UserIcon,
  Sun,
  Moon,
  ArrowRight,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import { api, extractApiError } from '../lib/api.ts';
import type { UserRole } from '../types.ts';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

export const AuthPage: React.FC = () => {
  const { loginWithEmail, registerCustomer, loginDemo, loginWithGoogle, theme, toggleTheme } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [previewTokenHint, setPreviewTokenHint] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const routeByRole = (role: UserRole) => {
    if (role === 'admin') navigate('/admin');
    else if (role === 'agent') navigate('/agent');
    else navigate('/customer');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const u = await loginWithEmail(email, password);
        pushToast(`Welcome back, ${u.fullName}.`, 'success');
        routeByRole(u.role);
      } else if (mode === 'register') {
        const u = await registerCustomer(fullName, email, password, phone);
        pushToast('Customer account created.', 'success');
        routeByRole(u.role);
      } else if (mode === 'forgot') {
        const res = await api.post('/auth/forgot-password', { email });
        if (res.data.previewResetToken) {
          setPreviewTokenHint(res.data.previewResetToken);
          setResetToken(res.data.previewResetToken);
        }
        pushToast(res.data.message, 'info');
        setMode('reset');
      } else if (mode === 'reset') {
        const res = await api.post('/auth/reset-password', { token: resetToken, newPassword: password });
        pushToast(res.data.message, 'success');
        setPassword('');
        setMode('login');
      }
    } catch (err) {
      setErrorMsg(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemo = async (role: UserRole) => {
    setErrorMsg('');
    setSubmitting(true);
    try {
      const u = await loginDemo(role);
      pushToast(`Signed in to ${u.role} workspace as ${u.fullName}.`, 'success');
      routeByRole(u.role);
    } catch (err) {
      setErrorMsg(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setErrorMsg('');
    setSubmitting(true);
    try {
      const u = await loginWithGoogle();
      pushToast(`Signed in with Google as ${u.fullName}.`, 'success');
      routeByRole(u.role);
    } catch (err) {
      setErrorMsg(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Minimal Header */}
      <header className="flex h-16 items-center justify-between px-6 sm:px-10 border-b border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-[#0F1623]/80 backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white font-display font-bold text-sm">
            R
          </div>
          <span className="font-display text-lg font-bold tracking-tight">ResolveAI</span>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle color theme"
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </header>

      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          {/* Left Product Context */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
            className="lg:col-span-6 flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-8 sm:p-10"
          >
            <div>
              <p className="text-xs font-medium text-violet-600 dark:text-violet-400">
                Phase 4 · Voice, Multilingual & Proactive Autonomous Support Platform
              </p>
              <h1 className="mt-4 font-display text-3xl sm:text-4xl font-bold tracking-tight leading-[1.15] text-balance text-slate-900 dark:text-white">
                Intelligent resolution for every customer order.
              </h1>
              <p className="mt-4 text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-lg">
                Manage refunds, deliveries, payments, cancellations, and escalations across three role-based portals powered by PostgreSQL, WebSockets, voice/multilingual AI, hybrid RAG citations, and proactive incident detection.
              </p>

              <ul className="mt-8 space-y-3 text-sm text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>Customer self-service chat and tracked tickets with emotion & category tagging</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>Human Support Agent workbench with ML triage, emotion timeline, and resolution simulator</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>Admin console with live analytics, AI model registry, verified metrics, and CSV export</span>
                </li>
              </ul>
            </div>

            {/* Quick Local Development Demo Portal Switcher */}
            <div className="mt-10 pt-6 border-t border-slate-200 dark:border-slate-800">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
                Explore seeded demo workspaces
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDemo('customer')}
                  className="flex flex-col items-start gap-1 rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-left hover:border-blue-500 dark:hover:border-blue-500 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 transition-colors"
                >
                  <UserIcon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <span className="text-sm font-semibold">Customer</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Maya Patel</span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDemo('agent')}
                  className="flex flex-col items-start gap-1 rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-left hover:border-violet-500 dark:hover:border-violet-500 hover:bg-violet-50/50 dark:hover:bg-violet-950/30 transition-colors"
                >
                  <Headphones className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                  <span className="text-sm font-semibold">Agent</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Jordan Brooks</span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDemo('admin')}
                  className="flex flex-col items-start gap-1 rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-left hover:border-slate-500 dark:hover:border-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <ShieldCheck className="h-4 w-4 text-slate-700 dark:text-slate-300" />
                  <span className="text-sm font-semibold">Admin</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Elena Ross</span>
                </button>
              </div>
            </div>
          </motion.div>

          {/* Right Auth Form */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, delay: 0.05 }}
            className="lg:col-span-6 flex flex-col justify-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-8 sm:p-10"
          >
            {/* Mode Tabs */}
            {(mode === 'login' || mode === 'register') && (
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setErrorMsg('');
                  }}
                  className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${
                    mode === 'login'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setErrorMsg('');
                  }}
                  className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${
                    mode === 'register'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
              {mode === 'login' && 'Sign in to ResolveAI'}
              {mode === 'register' && 'Create a customer account'}
              {mode === 'forgot' && 'Reset your password'}
              {mode === 'reset' && 'Set a new password'}
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {mode === 'login' && 'Use your registered credentials or Google account.'}
              {mode === 'register' && 'Track orders, submit complaints, and chat with support.'}
              {mode === 'forgot' && 'Enter your email address to generate a reset token.'}
              {mode === 'reset' && 'Paste the reset token and choose a new password.'}
            </p>

            {errorMsg && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-sm text-rose-700 dark:text-rose-300"
              >
                {errorMsg}
              </div>
            )}

            {previewTokenHint && mode === 'reset' && (
              <div className="mt-4 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/30 px-3.5 py-2.5 text-xs text-blue-800 dark:text-blue-200">
                Preview reset token generated (email delivery not configured in Phase 1):{' '}
                <code className="font-mono break-all">{previewTokenHint}</code>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {mode === 'register' && (
                <>
                  <div>
                    <label htmlFor="full-name" className="block text-sm font-medium mb-1.5">
                      Full name
                    </label>
                    <input
                      id="full-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="phone" className="block text-sm font-medium mb-1.5">
                      Phone (optional)
                    </label>
                    <input
                      id="phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+1 (555) 000-0100"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </>
              )}

              {mode !== 'reset' && (
                <div>
                  <label htmlFor="email" className="block text-sm font-medium mb-1.5">
                    Email address
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              {mode === 'reset' && (
                <div>
                  <label htmlFor="reset-token" className="block text-sm font-medium mb-1.5">
                    Reset token
                  </label>
                  <input
                    id="reset-token"
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              {mode !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="password" className="block text-sm font-medium">
                      {mode === 'reset' ? 'New password' : 'Password'}
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setErrorMsg('');
                        }}
                        className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <input
                    id="password"
                    type="password"
                    required
                    minLength={mode === 'login' ? 1 : 8}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'login' ? 'Enter password' : '8+ chars with letters & numbers'}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white transition-colors"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <span>
                      {mode === 'login' && 'Sign In'}
                      {mode === 'register' && 'Create Customer Account'}
                      {mode === 'forgot' && 'Generate Reset Token'}
                      {mode === 'reset' && 'Update Password'}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>

            {(mode === 'forgot' || mode === 'reset') && (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg('');
                }}
                className="mt-4 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                Back to Sign In
              </button>
            )}

            {(mode === 'login' || mode === 'register') && (
              <>
                <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
                  <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  <span>or</span>
                  <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleGoogle}
                  className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-2.5 text-sm font-medium transition-colors"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                  Continue with Google
                </button>
              </>
            )}
          </motion.div>
        </div>
      </div>
    </div>
  );
};
