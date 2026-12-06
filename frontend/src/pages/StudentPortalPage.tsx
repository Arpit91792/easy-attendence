import { FormEvent, useEffect, useState } from 'react';
import axios from 'axios';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock3,
  LogOut,
  ShieldCheck,
  Smartphone,
  UserRound,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { isGoogleChromeBrowser } from '@/lib/browserSupport';

interface PortalStudent {
  name: string;
  enrollmentNo: string;
  branch: string;
  semester: string;
  section: string;
  academicYear?: string;
  deviceStatus?: string;
}

interface StudentDashboard {
  student: PortalStudent & { registeredAt?: string };
  classes: Array<{
    id: string;
    collegeName: string;
    branch: string;
    semester: string;
    section: string;
    academicYear: string;
  }>;
  attendance: {
    totalSessions: number;
    presentCount: number;
    attendancePercentage: number;
    recentHistory: Array<{
      sessionId: string;
      date?: string;
      status: 'PRESENT' | 'ABSENT';
      markedAt?: string;
      className: string;
      subjectName: string;
    }>;
  };
}

const CHROME_MESSAGE = 'Please open SmartAttend in Google Chrome to continue.';

function openInChrome() {
  const url = new URL(window.location.href);
  const mobileUrl = `${url.host}${url.pathname}${url.search}${url.hash}`;
  if (/Android/i.test(navigator.userAgent)) {
    window.location.assign(
      `intent://${mobileUrl}#Intent;scheme=${url.protocol.slice(0, -1)};package=com.android.chrome;end`
    );
    return;
  }
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    window.location.assign(`googlechrome://navigate?url=${encodeURIComponent(url.href)}`);
    return;
  }
  window.location.assign(`googlechrome://navigate?url=${encodeURIComponent(url.href)}`);
}

export function StudentPortalPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user: adminUser, loading: adminAuthLoading, logout: logoutAdmin } = useAuth();
  const [chromeAllowed, setChromeAllowed] = useState<boolean | null>(null);
  const [student, setStudent] = useState<PortalStudent | null>(null);
  const [dashboard, setDashboard] = useState<StudentDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [enrollmentNo, setEnrollmentNo] = useState('');
  const [message, setMessage] = useState('');
  const [contactHelp, setContactHelp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    void isGoogleChromeBrowser(navigator)
      .then((allowed) => {
        if (active) setChromeAllowed(allowed);
      })
      .catch(() => {
        if (active) setChromeAllowed(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    api.get<{ student: PortalStudent }>('/student-portal/me')
      .then((response) => {
        if (active) setStudent(response.data.student);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setStudent(null);
        if (!axios.isAxiosError(error) || error.response?.status !== 401) {
          setMessage(
            axios.isAxiosError<{ message?: string }>(error)
              ? error.response?.data?.message || 'Unable to verify your student session.'
              : 'Unable to verify your student session.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!student || location.pathname !== '/student/dashboard') return;
    let active = true;
    setDashboardLoading(true);
    api.get<StudentDashboard>('/student-portal/dashboard')
      .then((response) => {
        if (active) setDashboard(response.data);
      })
      .catch((error: unknown) => {
        if (active) {
          if (axios.isAxiosError(error) && error.response?.status === 401) {
            setStudent(null);
            setDashboard(null);
            navigate('/student', { replace: true });
            return;
          }
          setMessage(
            axios.isAxiosError<{ message?: string }>(error)
              ? error.response?.data?.message || 'Unable to load your student dashboard.'
              : 'Unable to load your student dashboard.'
          );
        }
      })
      .finally(() => {
        if (active) setDashboardLoading(false);
      });
    return () => {
      active = false;
    };
  }, [location.pathname, navigate, student]);

  useEffect(() => {
    if (!student || !adminUser || adminAuthLoading) return;
    void logoutAdmin().catch(() => {
      setMessage('Administrator session could not be revoked. Please sign out and retry.');
    });
  }, [adminAuthLoading, adminUser, logoutAdmin, student]);

  if (chromeAllowed === null || loading || adminAuthLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <p className="text-sm text-muted-foreground">Preparing your student portal…</p>
      </main>
    );
  }

  if (!chromeAllowed) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 p-4 dark:from-slate-950 dark:via-indigo-950/20 dark:to-slate-900">
        <Card className="w-full max-w-lg">
          <CardHeader className="text-center">
            <ShieldCheck className="mx-auto h-10 w-10 text-primary" />
            <CardTitle>Open SmartAttend in Chrome</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p role="alert" className="text-center font-medium text-destructive">
              {CHROME_MESSAGE}
            </p>
            <Button className="w-full" onClick={openInChrome}>
              Open in Chrome
            </Button>
            <div className="rounded-lg bg-muted p-3 text-muted-foreground">
              <p className="font-medium text-foreground">On mobile</p>
              <p className="mt-1">
                Open your browser menu, choose <strong>Open in Chrome</strong> or
                copy this link and paste it into the Google Chrome app. On iPhone
                or iPad, use Chrome's share/open menu if the button is unavailable.
              </p>
            </div>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (student && location.pathname === '/student') {
    return <Navigate to="/student/dashboard" replace />;
  }
  if (!student && location.pathname === '/student/dashboard') {
    return <Navigate to="/student" replace />;
  }

  if (!student) {
    return (
      <StudentLogin
        enrollmentNo={enrollmentNo}
        setEnrollmentNo={setEnrollmentNo}
        message={message}
        setMessage={setMessage}
        contactHelp={contactHelp}
        setContactHelp={setContactHelp}
        beforeLogin={adminUser ? logoutAdmin : undefined}
        submitting={submitting}
        setSubmitting={setSubmitting}
        onSuccess={(profile) => {
          setStudent(profile);
          setMessage('');
          const routeState = location.state as { returnTo?: string } | null;
          if (routeState?.returnTo?.startsWith('/attendance/')) {
            navigate(routeState.returnTo, { replace: true });
          } else {
            navigate('/student/dashboard', { replace: true });
          }
        }}
      />
    );
  }

  const handleLogout = async () => {
    setMessage('');
    setLoggingOut(true);
    try {
      await api.post('/student-portal/logout');
      setStudent(null);
      setDashboard(null);
      navigate('/student', { replace: true });
    } catch (error) {
      setMessage(
        axios.isAxiosError<{ message?: string }>(error)
          ? error.response?.data?.message || 'Unable to logout. Please try again.'
          : 'Unable to logout. Please try again.'
      );
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <StudentDashboardView
      dashboard={dashboard}
      loading={dashboardLoading}
      message={message}
      loggingOut={loggingOut}
      onLogout={() => void handleLogout()}
    />
  );
}

function StudentLogin({
  enrollmentNo,
  setEnrollmentNo,
  message,
  setMessage,
  contactHelp,
  setContactHelp,
  beforeLogin,
  submitting,
  setSubmitting,
  onSuccess,
}: {
  enrollmentNo: string;
  setEnrollmentNo: (value: string) => void;
  message: string;
  setMessage: (value: string) => void;
  contactHelp: boolean;
  setContactHelp: (value: boolean) => void;
  beforeLogin?: () => Promise<void>;
  submitting: boolean;
  setSubmitting: (value: boolean) => void;
  onSuccess: (student: PortalStudent) => void;
}) {
  const submitLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage('');
    setContactHelp(false);
    setSubmitting(true);
    try {
      if (beforeLogin) await beforeLogin();
      const response = await api.post<{ student: PortalStudent }>('/student-portal/login', {
        enrollmentNo,
      });
      onSuccess(response.data.student);
    } catch (error) {
      setMessage(
        axios.isAxiosError<{ message?: string }>(error)
          ? error.response?.data?.message || 'Unable to sign in. Please try again.'
          : 'Unable to sign in. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 p-4 dark:from-slate-950 dark:via-indigo-950/20 dark:to-slate-900">
      <Card className="w-full max-w-md shadow-soft">
        <CardHeader className="space-y-3 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white shadow-glow">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <CardTitle className="text-xl">SmartAttend Student Portal</CardTitle>
            <CardDescription className="mt-2">
              Sign in with your registered enrollment number
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={submitLogin} className="space-y-4">
            <label className="block space-y-1.5 text-sm font-medium">
              Enrollment Number
              <Input
                autoComplete="username"
                autoCapitalize="characters"
                maxLength={120}
                value={enrollmentNo}
                onChange={(event) => setEnrollmentNo(event.target.value)}
                placeholder="Enter your enrollment number"
                required
              />
            </label>
            {message && (
              <div role="alert" className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-sm text-amber-800 dark:text-amber-200">
                <p>{message}</p>
                {message.includes('already logged in') && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setContactHelp(!contactHelp)}
                    >
                      Contact Administrator
                    </Button>
                    {contactHelp && (
                      <p>
                        Please contact your institution's SmartAttend administrator
                        and ask them to revoke the active student device session.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? 'Signing in…' : 'Continue'}
            </Button>
          </form>

          <div className="rounded-lg bg-muted px-3 py-3 text-xs leading-relaxed text-muted-foreground">
            <p className="font-medium text-foreground">One device at a time</p>
            <p className="mt-1">
              Logging in registers this browser as your active device. Sign out
              from the previous device or ask an administrator to revoke it before
              switching devices.
            </p>
            <p className="mt-2">
              Enrollment-number-only sign-in is not strong authentication. Keep
              your enrollment number private and contact an administrator if you
              believe it has been exposed.
            </p>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

function StudentDashboardView({
  dashboard,
  loading,
  message,
  loggingOut,
  onLogout,
}: {
  dashboard: StudentDashboard | null;
  loading: boolean;
  message: string;
  loggingOut: boolean;
  onLogout: () => void;
}) {
  const student = dashboard?.student;
  return (
    <main className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="font-semibold">SmartAttend</p>
              <p className="text-xs text-muted-foreground">Student Portal</p>
            </div>
          </div>
          <Button variant="outline" onClick={onLogout} disabled={loggingOut}>
            <LogOut className="h-4 w-4" />
            {loggingOut ? 'Signing out…' : 'Logout'}
          </Button>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {message && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {message}
          </p>
        )}
        {loading ? (
          <p className="py-16 text-center text-sm text-muted-foreground">Loading your dashboard…</p>
        ) : !dashboard ? (
          <p className="py-16 text-center text-sm text-muted-foreground">Your student information is unavailable.</p>
        ) : (
          <>
            <section className="rounded-2xl bg-gradient-to-r from-indigo-700 to-blue-600 p-6 text-white shadow-soft sm:p-8">
              <p className="text-sm text-indigo-100">Welcome back</p>
              <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{student?.name}</h1>
              <p className="mt-2 text-sm text-indigo-100">
                Enrollment {student?.enrollmentNo}
              </p>
            </section>

            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <ProfileCard icon={UserRound} label="Branch" value={student?.branch || '—'} />
              <ProfileCard icon={BookOpen} label="Semester" value={student?.semester || '—'} />
              <ProfileCard icon={CalendarDays} label="Section" value={student?.section || '—'} />
              <ProfileCard icon={Smartphone} label="Device" value={student?.deviceStatus || 'Active on One Device'} />
            </section>

            <section className="grid gap-4 md:grid-cols-3">
              <Card>
                <CardContent className="p-5">
                  <p className="text-sm text-muted-foreground">Attendance percentage</p>
                  <p className="mt-2 text-3xl font-bold text-primary">
                    {dashboard.attendance.attendancePercentage}%
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-5">
                  <p className="text-sm text-muted-foreground">Classes attended</p>
                  <p className="mt-2 text-3xl font-bold">
                    {dashboard.attendance.presentCount}
                    <span className="ml-2 text-base font-normal text-muted-foreground">
                      / {dashboard.attendance.totalSessions}
                    </span>
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-5">
                  <p className="text-sm text-muted-foreground">Active class enrollments</p>
                  <p className="mt-2 text-3xl font-bold">{dashboard.classes.length}</p>
                </CardContent>
              </Card>
            </section>

            <Card>
              <CardHeader>
                <CardTitle>Available Classes</CardTitle>
                <CardDescription>Classes you are currently enrolled in</CardDescription>
              </CardHeader>
              <CardContent>
                {dashboard.classes.length === 0 ? (
                  <p className="py-4 text-sm text-muted-foreground">
                    You are not currently enrolled in any active classes.
                  </p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {dashboard.classes.map((classRecord) => (
                      <div key={classRecord.id} className="rounded-lg border border-border p-4">
                        <p className="font-medium">
                          {classRecord.branch} · Semester {classRecord.semester}
                        </p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          Section {classRecord.section} · {classRecord.academicYear}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">{classRecord.collegeName}</p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Recent Attendance</CardTitle>
                <CardDescription>Your own attendance history</CardDescription>
              </CardHeader>
              <CardContent>
                {dashboard.attendance.recentHistory.length === 0 ? (
                  <p className="py-4 text-sm text-muted-foreground">No attendance history yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-sm">
                      <thead className="border-b border-border text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Date</th>
                          <th className="px-3 py-2 font-medium">Class</th>
                          <th className="px-3 py-2 font-medium">Subject</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dashboard.attendance.recentHistory.map((record) => (
                          <tr key={record.sessionId} className="border-b border-border last:border-0">
                            <td className="px-3 py-3 text-muted-foreground">
                              {record.date ? new Date(record.date).toLocaleString() : '—'}
                            </td>
                            <td className="px-3 py-3">{record.className}</td>
                            <td className="px-3 py-3">{record.subjectName}</td>
                            <td className="px-3 py-3">
                              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${record.status === 'PRESENT' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
                                {record.status === 'PRESENT' ? <CheckCircle2 className="h-3 w-3" /> : <Clock3 className="h-3 w-3" />}
                                {record.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </main>
  );
}

function ProfileCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof UserRound;
  label: string;
  value: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="truncate text-sm font-semibold">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}