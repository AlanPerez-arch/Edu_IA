import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { Layout } from './Layout';
import { PageLoading } from './ui';
import { Login, Register, VerifyEmail, Forgot, Reset } from './pages/Auth';
import Dashboard from './pages/Dashboard';
import Tutor from './pages/Tutor';
import { SyllabiList, SyllabusNew, SyllabusEdit } from './pages/Syllabi';
import { Courses, CourseDetail } from './pages/Courses';
import { AssessmentsPage, AssessmentTake, AttemptView } from './pages/Assessments';
import AdminPage from './pages/Admin';
import Settings from './pages/Settings';
import { Notifications, Goals } from './pages/Misc';

function Private({ roles }: { roles?: string[] }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div style={{ padding: 40 }}><PageLoading /></div>;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <Layout />;
}
function Public({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  return user ? <Navigate to="/" replace /> : children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Public><Login /></Public>} />
      <Route path="/register" element={<Public><Register /></Public>} />
      <Route path="/forgot" element={<Forgot />} />
      <Route path="/reset" element={<Reset />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route element={<Private />}>
        <Route index element={<Dashboard />} />
        <Route path="settings/:tab?" element={<Settings />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="courses" element={<Courses />} />
        <Route path="courses/:id" element={<CourseDetail />} />
      </Route>
      <Route element={<Private roles={['student']} />}>
        <Route path="tutor/:id?" element={<Tutor />} />
        <Route path="syllabi" element={<SyllabiList />} />
        <Route path="syllabi/new" element={<SyllabusNew />} />
        <Route path="syllabi/:id" element={<SyllabusEdit />} />
        <Route path="assessments" element={<AssessmentsPage />} />
        <Route path="assessments/:id" element={<AssessmentTake />} />
        <Route path="attempts/:id" element={<AttemptView />} />
        <Route path="goals" element={<Goals />} />
      </Route>
      <Route element={<Private roles={['admin']} />}>
        <Route path="admin/:tab?" element={<AdminPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
