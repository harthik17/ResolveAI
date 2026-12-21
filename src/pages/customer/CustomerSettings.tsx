import React, { useState } from 'react';
import { PortalLayout } from '../../components/PortalLayout.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { api, extractApiError } from '../../lib/api.ts';

export const SettingsPage: React.FC = () => {
  const { user, theme, setTheme, updateUser } = useAuth();
  const { pushToast } = useToast();

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [language, setLanguage] = useState(user?.language ?? 'en');
  const [notificationsEnabled, setNotificationsEnabled] = useState(user?.notificationsEnabled ?? true);
  const [emailDigest, setEmailDigest] = useState(user?.emailDigest ?? true);
  const [privacyShareHistory, setPrivacyShareHistory] = useState(user?.privacyShareHistory ?? true);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const sectionLabel =
    user?.role === 'admin'
      ? 'Admin Console'
      : user?.role === 'agent'
        ? 'Agent Workbench'
        : 'Customer Portal';

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await api.patch('/auth/profile', {
        fullName,
        phone,
        language,
        theme,
        notificationsEnabled,
        emailDigest,
        privacyShareHistory,
      });
      updateUser(res.data.user);
      pushToast('Settings saved to PostgreSQL.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPw(true);
    try {
      const res = await api.post('/auth/change-password', { currentPassword, newPassword });
      pushToast(res.data.message, 'success');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setSavingPw(false);
    }
  };

  return (
    <PortalLayout pageTitle="Settings" pageSection={sectionLabel}>
      <div className="mx-auto max-w-3xl px-4 sm:px-8 py-8 space-y-6">
        <form
          onSubmit={handleSaveProfile}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-6 space-y-6"
        >
          <div>
            <h2 className="font-display text-lg font-semibold">Profile & Preferences</h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Signed in as {user?.email} · Role: <span className="capitalize">{user?.role}</span>
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="s-name" className="block text-sm font-medium mb-1">
                Full name
              </label>
              <input
                id="s-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="s-phone" className="block text-sm font-medium mb-1">
                Phone number
              </label>
              <input
                id="s-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="s-lang" className="block text-sm font-medium mb-1">
                Preferred language
              </label>
              <select
                id="s-lang"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              >
                <option value="en">English</option>
                <option value="te">తెలుగు (Telugu)</option>
                <option value="hi">हिन्दी (Hindi)</option>
                <option value="ta">தமிழ் (Tamil)</option>
                <option value="es">Español</option>
                <option value="fr">Français</option>
                <option value="de">Deutsch</option>
              </select>
            </div>
            <div>
              <p className="block text-sm font-medium mb-1">Appearance</p>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80">
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-colors ${
                    theme === 'light'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Light
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-colors ${
                    theme === 'dark'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Dark
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-3 border-t border-slate-100 dark:border-slate-800 pt-4">
            <h3 className="text-sm font-semibold">Notifications & Privacy</h3>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <span>In-app ticket & chat notifications</span>
              <input
                type="checkbox"
                checked={notificationsEnabled}
                onChange={(e) => setNotificationsEnabled(e.target.checked)}
                className="h-4 w-4 accent-blue-600"
              />
            </label>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <span>Daily email digest summary</span>
              <input
                type="checkbox"
                checked={emailDigest}
                onChange={(e) => setEmailDigest(e.target.checked)}
                className="h-4 w-4 accent-blue-600"
              />
            </label>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <span>Allow future AI personalization using order history</span>
              <input
                type="checkbox"
                checked={privacyShareHistory}
                onChange={(e) => setPrivacyShareHistory(e.target.checked)}
                className="h-4 w-4 accent-blue-600"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-5 py-2 text-sm font-semibold text-white"
            >
              {savingProfile ? 'Saving...' : 'Save preferences'}
            </button>
          </div>
        </form>

        {/* Change Password */}
        <form
          onSubmit={handlePasswordChange}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-6 space-y-4"
        >
          <h2 className="font-display text-lg font-semibold">Change password</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Accounts signed in via Google or preview demos can set a local password below (leave current password blank if none is set).
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pw-curr" className="block text-sm font-medium mb-1">
                Current password
              </label>
              <input
                id="pw-curr"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="pw-new" className="block text-sm font-medium mb-1">
                New password
              </label>
              <input
                id="pw-new"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="8+ chars with letters & numbers"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingPw}
              className="rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 px-5 py-2 text-sm font-medium"
            >
              {savingPw ? 'Updating...' : 'Update password'}
            </button>
          </div>
        </form>

        {/* Phase 3 AI Memory & Privacy Controls */}
        <AiMemorySettingsCard />
      </div>
    </PortalLayout>
  );
};

const AiMemorySettingsCard: React.FC = () => {
  const { pushToast } = useToast();
  const [retentionDays, setRetentionDays] = useState(180);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);

  const handleSaveRetention = async () => {
    setSaving(true);
    try {
      await api.patch('/memory/retention', { retentionDays });
      pushToast(`AI memory retention set to ${retentionDays} days.`, 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleClearAll = async () => {
    setClearing(true);
    try {
      await api.delete('/memory');
      pushToast('All saved AI memory for your account has been deleted.', 'success');
    } catch (err) {
      pushToast(extractApiError(err), 'error');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1623] p-6 space-y-4">
      <div>
        <h2 className="font-display text-lg font-semibold">AI Memory & Data Retention</h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Your short-term, long-term, and semantic AI memory is strictly isolated to your account.
        </p>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex-1 min-w-[200px]">
          <label htmlFor="mem-retention" className="block text-sm font-medium mb-1">
            Retention period (days)
          </label>
          <select
            id="mem-retention"
            value={retentionDays}
            onChange={(e) => setRetentionDays(Number(e.target.value))}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
          >
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
            <option value={180}>180 days</option>
            <option value={365}>365 days</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveRetention}
            className="rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 text-sm font-medium text-white"
          >
            {saving ? 'Saving...' : 'Save retention'}
          </button>
          <button
            type="button"
            disabled={clearing}
            onClick={handleClearAll}
            className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 disabled:opacity-50 px-4 py-2 text-sm font-medium text-rose-700 dark:text-rose-300"
          >
            {clearing ? 'Clearing...' : 'Clear all AI memory'}
          </button>
        </div>
      </div>
    </div>
  );
};
