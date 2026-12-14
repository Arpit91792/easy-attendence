import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '@/context/ThemeContext';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { AppShell } from '@/components/layout/AppShell';
import { DashboardPage } from '@/pages/DashboardPage';
import { LoginPage } from '@/pages/LoginPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { RoleLandingPage } from '@/pages/RoleLandingPage';
import { UserAccountsPage } from '@/pages/UserAccountsPage';
import { DatabaseClassesPage } from '@/pages/DatabaseClassesPage';
import { AttendancePage } from '@/pages/AttendancePage';
import { TeacherAttendancePage } from '@/pages/TeacherAttendancePage';
import { TeacherClassAttendancePage } from '@/pages/TeacherClassAttendancePage';
import { StudentAttendancePage } from '@/pages/StudentAttendancePage';
import { StudentPortalPage } from '@/pages/StudentPortalPage';
import { StudentsPage } from '@/pages/StudentsPage';

function HomePage() {
  const { user } = useAuth();
  return user?.role === 'SUPER_ADMIN' ? <DashboardPage /> : <RoleLandingPage />;
}

export function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <div className="min-h-screen">
            <Routes>
              <Route path="/login" element={<GuestLoginRoute />} />
              <Route path="/student" element={<StudentPortalPage />} />
              <Route
                path="/attendance/:sessionId"
                element={<StudentAttendancePage />}
              />
              <Route
                element={
                  <ProtectedRoute>
                    <AppShell />
                  </ProtectedRoute>
                }
              >
                <Route path="/" element={<HomePage />} />
                <Route
                  path="/classes"
                  element={
                    <ProtectedRoute roles={['SUPER_ADMIN', 'TEACHER']}>
                      <DatabaseClassesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/attendance"
                  element={
                    <ProtectedRoute roles={['SUPER_ADMIN', 'TEACHER']}>
                      <AttendanceRoute />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/attendance/classes/:classId"
                  element={
                    <ProtectedRoute roles={['TEACHER']}>
                      <TeacherClassAttendancePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/teachers"
                  element={
                    <ProtectedRoute roles={['SUPER_ADMIN']}>
                      <UserAccountsPage role="TEACHER" />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/students"
                  element={
                    <ProtectedRoute roles={['SUPER_ADMIN']}>
                      <StudentsPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="/settings" element={<SettingsPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <footer className="pointer-events-none fixed bottom-2 left-3 z-50 text-xs text-muted-foreground/80">
              By Arpit Tripathi
            </footer>
          </div>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}

function AttendanceRoute() {
  const { user } = useAuth();
  return user?.role === 'SUPER_ADMIN'
    ? <AttendancePage />
    : <TeacherAttendancePage />;
}

function GuestLoginRoute() {
  const { user, loading } = useAuth();
  if (loading) return null;
  return user ? <Navigate to="/" replace /> : <LoginPage />;
}

export default App;
