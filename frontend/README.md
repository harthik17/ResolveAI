# ResolveAI Frontend

The live React + Vite + TypeScript + Tailwind CSS frontend runs directly from the workspace root (`src/`, `index.html`, `package.json`, `vite.config.ts`) so Vite and the Express/WebSocket server share port 3000 seamlessly inside AI Studio.

Key directories under `src/`:
- `src/pages/AuthPage.tsx` — Sign In, Registration, Forgot/Reset Password, Google Sign-In, Demo Workspaces
- `src/pages/customer/` — Dashboard, AI Demo Chat, Tickets, Feedback, Settings
- `src/pages/agent/AgentPortal.tsx` — Support Agent Workbench
- `src/pages/admin/AdminPortal.tsx` — Admin Analytics, Management & Reports
- `src/components/PortalLayout.tsx` — Collapsible sidebar, mobile drawer, theme switch, live notifications
- `src/db/schema.ts` — Normalized 16-table PostgreSQL schema (Drizzle ORM)
