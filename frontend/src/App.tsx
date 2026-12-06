import { Navigate, Route, Routes } from 'react-router-dom';
import { ReactNode } from 'react';
import { ADMIN_ROLES, homeFor, useAuth } from './auth';
import Layout from './components/Layout';
import Login from './pages/Login';
import SelectSociety from './pages/SelectSociety';
import Dashboard from './pages/admin/Dashboard';
import Properties from './pages/admin/Properties';
import PropertyDetail from './pages/admin/PropertyDetail';
import Members from './pages/admin/Members';
import BillingHub from './pages/admin/billing/BillingHub';
import Accounting from './pages/admin/Accounting';
import Committee from './pages/admin/Committee';
import BillView from './pages/admin/BillView';
import Expenses from './pages/admin/Expenses';
import Reports from './pages/admin/Reports';
import Settings from './pages/admin/Settings';
import AuditLog from './pages/admin/AuditLog';
import MemberHome from './pages/member/MemberHome';
import MemberUnit from './pages/member/MemberUnit';
import Societies from './pages/platform/Societies';
import SocietyDetail from './pages/platform/SocietyDetail';
import Vehicles from './pages/admin/Vehicles';
import Tickets from './pages/admin/Tickets';
import Notices from './pages/admin/Notices';
import MemberTickets from './pages/member/MemberTickets';
import MemberNotices from './pages/member/MemberNotices';
import MemberProfile from './pages/member/MemberProfile';
import Approvals from './pages/admin/Approvals';
import Amc from './pages/admin/Amc';
import Investments from './pages/admin/Investments';
import Register from './pages/Register';

function Guard({ children, allow }: { children: ReactNode; allow: 'admin' | 'member' | 'platform' }) {
  const { session } = useAuth();
  if (!session) return <Navigate to="/login" replace />;
  if (allow === 'platform') return session.user.platformAdmin && !session.societyId ? <>{children}</> : <Navigate to={homeFor(session)} replace />;
  if (!session.societyId || !session.role) return <Navigate to={homeFor(session)} replace />;
  const isAdmin = ADMIN_ROLES.includes(session.role);
  if (allow === 'admin' && !isAdmin) return <Navigate to="/member" replace />;
  return <>{children}</>;
}

export default function App() {
  const { session } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/select-society" element={session ? <SelectSociety /> : <Navigate to="/login" replace />} />

      <Route path="/admin" element={<Guard allow="admin"><Layout portal="admin" /></Guard>}>
        <Route index element={<Dashboard />} />
        <Route path="properties" element={<Properties />} />
        <Route path="properties/:id" element={<PropertyDetail />} />
        <Route path="members" element={<Members />} />
        <Route path="billing" element={<BillingHub />} />
        <Route path="billing/:section" element={<BillingHub />} />
        <Route path="bills" element={<Navigate to="/admin/billing/register" replace />} />
        <Route path="committee" element={<Committee />} />
        <Route path="accounting" element={<Accounting />} />
        <Route path="accounting/:section" element={<Accounting />} />
        <Route path="bills/:id" element={<BillView />} />
        <Route path="payments" element={<Navigate to="/admin/billing/receipts" replace />} />
        <Route path="expenses" element={<Expenses />} />
        <Route path="reports" element={<Reports />} />
        <Route path="settings" element={<Settings />} />
        <Route path="audit" element={<AuditLog />} />
        <Route path="vehicles" element={<Vehicles />} />
        <Route path="tickets" element={<Tickets />} />
        <Route path="notices" element={<Notices />} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="amc" element={<Amc />} />
        <Route path="investments" element={<Investments />} />
      </Route>

      <Route path="/member" element={<Guard allow="member"><Layout portal="member" /></Guard>}>
        <Route index element={<MemberHome />} />
        <Route path="units/:id" element={<MemberUnit />} />
        <Route path="notices" element={<MemberNotices />} />
        <Route path="tickets" element={<MemberTickets />} />
        <Route path="profile" element={<MemberProfile />} />
      </Route>

      <Route path="/platform" element={<Guard allow="platform"><Layout portal="platform" /></Guard>}>
        <Route index element={<Societies />} />
        <Route path="societies/:id" element={<SocietyDetail />} />
      </Route>

      <Route path="*" element={<Navigate to={session ? homeFor(session) : '/login'} replace />} />
    </Routes>
  );
}
