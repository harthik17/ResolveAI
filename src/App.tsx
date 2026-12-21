/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ToastProvider } from './context/ToastContext.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { CustomerDashboard } from './pages/customer/CustomerDashboard.tsx';
import { CustomerChat } from './pages/customer/CustomerChat.tsx';
import { CustomerTickets } from './pages/customer/CustomerTickets.tsx';
import { CustomerFeedback } from './pages/customer/CustomerFeedback.tsx';
import { SettingsPage } from './pages/customer/CustomerSettings.tsx';
import { AgentPortal } from './pages/agent/AgentPortal.tsx';
import { AdminPortal } from './pages/admin/AdminPortal.tsx';
import type { UserRole } from './types.ts';

const ProtectedRoute: React.FC<{
  allowed?: UserRole[];
  children: React.ReactNode;
}> = ({ allowed, children }) => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/auth" replace />;
  if (allowed && !allowed.includes(user.role)) {
    const home = user.role === 'admin' ? '/admin' : user.role === 'agent' ? '/agent' : '/customer';
    return <Navigate to={home} replace />;
  }
  return <>{children}</>;
};

const RootRedirect: React.FC = () => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/auth" replace />;
  if (user.role === 'admin') return <Navigate to="/admin" replace />;
  if (user.role === 'agent') return <Navigate to="/agent" replace />;
  return <Navigate to="/customer" replace />;
};

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route path="/auth" element={<AuthPage />} />

            {/* Customer Portal */}
            <Route
              path="/customer"
              element={
                <ProtectedRoute allowed={['customer', 'admin']}>
                  <CustomerDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/customer/chat"
              element={
                <ProtectedRoute allowed={['customer', 'agent', 'admin']}>
                  <CustomerChat />
                </ProtectedRoute>
              }
            />
            <Route
              path="/customer/tickets"
              element={
                <ProtectedRoute allowed={['customer', 'admin']}>
                  <CustomerTickets />
                </ProtectedRoute>
              }
            />
            <Route
              path="/customer/feedback"
              element={
                <ProtectedRoute allowed={['customer', 'admin']}>
                  <CustomerFeedback />
                </ProtectedRoute>
              }
            />
            <Route
              path="/customer/settings"
              element={
                <ProtectedRoute allowed={['customer', 'agent', 'admin']}>
                  <SettingsPage />
                </ProtectedRoute>
              }
            />

            {/* Human Support Agent Portal */}
            <Route
              path="/agent"
              element={
                <ProtectedRoute allowed={['agent', 'admin']}>
                  <AgentPortal />
                </ProtectedRoute>
              }
            />
            <Route
              path="/agent/chat"
              element={
                <ProtectedRoute allowed={['agent', 'admin']}>
                  <CustomerChat />
                </ProtectedRoute>
              }
            />
            <Route
              path="/agent/settings"
              element={
                <ProtectedRoute allowed={['agent', 'admin']}>
                  <SettingsPage />
                </ProtectedRoute>
              }
            />

            {/* Admin Portal */}
            <Route
              path="/admin"
              element={
                <ProtectedRoute allowed={['admin']}>
                  <AdminPortal />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/settings"
              element={
                <ProtectedRoute allowed={['admin']}>
                  <SettingsPage />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<RootRedirect />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
