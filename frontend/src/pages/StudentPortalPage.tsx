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
    absentCount: number;
    attendancePercentage: number;
    classFilters: Array<{
      id: string;
      collegeName: string;
      branch: string;
      semester: string;
      section: string;
    }>;
    monthlySummary: Array<{
      month: string;
      totalSessions: number;
      presentCount: number;
      absentCount: number;
      attendancePercentage: number;
    }>;
    records: Array<{
      sessionId: string;
      date: string;
      classId: string;
      className: string;
      subjectName: string;
      branch: string;
      semester: string;
      section: string;
      status: 'PRESENT' | 'ABSENT';
      markedAt?: string;
    }>;
    pagination: {
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    };
  };
}

interface AttendanceFilters {
  from: string;
  to: string;
  classId: string;
  semester: string;
  page: number;
}

const initialAttendanceFilters: AttendanceFilters = {
  from: '',
  to: '',
  classId: '',
  semester: '',
  page: 1,
};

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
  const [attendanceFilters, setAttendanceFilters] = useState(initialAttendanceFilters);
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
    api.get<StudentDashboard>('/student-portal/dashboard', {
      params: Object.fromEntries(
        Object.entries(attendanceFilters).filter(([key, value]) =>
          key === 'page' || (typeof value === 'string' && value.length > 0)
        )
      ),
    })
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
  }, [attendanceFilters, location.pathname, navigate, student]);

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

  if (student && (location.pathname === '/student' || location.pathname === '/student/register')) {
    return <Navigate to="/student/dashboard" replace />;
  }
  if (!student && location.pathname === '/student/dashboard') {
    return <Navigate to="/student" replace />;
  }

  if (!student) {
    const onSuccess = (profile: PortalStudent) => {
      setStudent(profile);
      setMessage('');
      setAttendanceFilters(initialAttendanceFilters);
      const routeState = location.state as { returnTo?: string } | null;
      if (routeState?.returnTo?.startsWith('/attendance/')) {
        navigate(routeState.returnTo, { replace: true });
      } else {
        navigate('/student/dashboard', { replace: true });
      }
    };
    const beforeLogin = adminUser ? logoutAdmin : undefined;
    return location.pathname === '/student/register' ? (
      <StudentRegistration
        message={message}
        setMessage={setMessage}
        beforeRegister={beforeLogin}
        submitting={submitting}
        setSubmitting={setSubmitting}
        onSuccess={onSuccess}
        onLogin={() => {
          setMessage('');
          navigate('/student', { replace: true });
        }}
      />
    ) : (
      <StudentLogin
        enrollmentNo={enrollmentNo}
        setEnrollmentNo={setEnrollmentNo}
        message={message}
        setMessage={setMessage}
        contactHelp={contactHelp}
        setContactHelp={setContactHelp}
        beforeLogin={beforeLogin}
        submitting={submitting}
        setSubmitting={setSubmitting}
        onSuccess={onSuccess}
        onRegister={() => {
          setMessage('');
          setContactHelp(false);
          navigate('/student/register');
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
      setAttendanceFilters(initialAttendanceFilters);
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
      filters={attendanceFilters}
      onFiltersChange={setAttendanceFilters}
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
  onRegister,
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
  onRegister: () => void;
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
                {message.toLowerCase().includes('permanently registered') && (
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
                        and ask them to reset this student's permanent device registration.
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
            <p className="font-medium text-foreground">Permanent device registration</p>
            <p className="mt-1">
              The device used to register is permanently bound to this account.
              Logging out does not remove that binding. Contact an administrator
              to reset it before changing devices.
            </p>
            <p className="mt-2">
              Enrollment number sign-in is not strong authentication. A device
              cookie helps bind future logins but does not prove enrollment
              ownership.
            </p>
          </div>
          <div className="text-center text-sm">
            <span className="text-muted-foreground">New student? </span>
            <Button
              type="button"
              variant="ghost"
              className="h-auto p-0 text-primary underline-offset-4 hover:bg-transparent hover:text-primary hover:underline"
              onClick={onRegister}
            >
              Register Here
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

function StudentRegistration({
  message,
  setMessage,
  beforeRegister,
  submitting,
  setSubmitting,
  onSuccess,
  onLogin,
}: {
  message: string;
  setMessage: (value: string) => void;
  beforeRegister?: () => Promise<void>;
  submitting: boolean;
  setSubmitting: (value: boolean) => void;
  onSuccess: (student: PortalStudent) => void;
  onLogin: () => void;
}) {
  const [form, setForm] = useState({
    enrollmentNo: '',
    name: '',
    email: '',
    mobileNumber: '',
    branch: '',
    semester: '',
    section: '',
  });
  const submitRegistration = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage('');
    setSubmitting(true);
    try {
      if (beforeRegister) await beforeRegister();
      const response = await api.post<{ student: PortalStudent }>('/student-portal/register', {
        ...form,
        enrollmentNo: form.enrollmentNo.trim().toUpperCase(),
        email: form.email.trim() || undefined,
        mobileNumber: form.mobileNumber.trim() || undefined,
      });
      onSuccess(response.data.student);
    } catch (error) {
      setMessage(
        axios.isAxiosError<{ message?: string }>(error)
          ? error.response?.data?.message || 'Unable to register this student.'
          : error instanceof Error ? error.message : 'Unable to register this student.'
      );
    } finally {
      setSubmitting(false);
    }
  };
  const updateField = (field: keyof typeof form, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 p-4 dark:from-slate-950 dark:via-indigo-950/20 dark:to-slate-900">
      <Card className="w-full max-w-lg shadow-soft">
        <CardHeader className="space-y-3 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white shadow-glow">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <CardTitle className="text-xl">Student Registration</CardTitle>
            <CardDescription className="mt-2">
              Register on the device you intend to use for SmartAttend
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={submitRegistration} className="space-y-3">
            <label className="block space-y-1.5 text-sm font-medium">
              Enrollment Number
              <Input
                autoComplete="username"
                autoCapitalize="characters"
                maxLength={120}
                value={form.enrollmentNo}
                onChange={(event) => updateField('enrollmentNo', event.target.value)}
                required
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              Student Full Name
              <Input
                autoComplete="name"
                maxLength={120}
                value={form.name}
                onChange={(event) => updateField('name', event.target.value)}
                required
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-sm font-medium">
                Email (optional)
                <Input
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  value={form.email}
                  onChange={(event) => updateField('email', event.target.value)}
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Mobile Number (optional)
                <Input
                  type="tel"
                  autoComplete="tel"
                  maxLength={30}
                  value={form.mobileNumber}
                  onChange={(event) => updateField('mobileNumber', event.target.value)}
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Branch
                <Input
                  maxLength={120}
                  value={form.branch}
                  onChange={(event) => updateField('branch', event.target.value)}
                  required
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Semester
                <Input
                  maxLength={40}
                  value={form.semester}
                  onChange={(event) => updateField('semester', event.target.value)}
                  required
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium sm:col-span-2">
                Section
                <Input
                  maxLength={40}
                  value={form.section}
                  onChange={(event) => updateField('section', event.target.value)}
                  required
                />
              </label>
            </div>
            {message && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {message}
              </p>
            )}
            <div className="rounded-lg bg-amber-500/10 px-3 py-3 text-xs leading-relaxed text-amber-900 dark:text-amber-200">
              <p className="font-semibold">Identity verification limitation</p>
              <p className="mt-1">
                SmartAttend does not currently have an institutional roster verification or OTP delivery service.
                Enrollment number and name do not prove that you own this student identity. Use self-registration
                only if your institution accepts that risk; an OTP or institutional verification should be added
                before relying on this for high-assurance identity.
              </p>
            </div>
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? 'Registering…' : 'Register and Continue'}
            </Button>
          </form>
          <div className="text-center text-sm">
            <span className="text-muted-foreground">Already registered? </span>
            <Button
              type="button"
              variant="ghost"
              className="h-auto p-0 text-primary underline-offset-4 hover:bg-transparent hover:text-primary hover:underline"
              onClick={onLogin}
            >
              Existing Student Login
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

function StudentDashboardView({
  dashboard,
  filters,
  onFiltersChange,
  loading,
  message,
  loggingOut,
  onLogout,
}: {
  dashboard: StudentDashboard | null;
  filters: AttendanceFilters;
  onFiltersChange: (filters: AttendanceFilters) => void;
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

            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Card>
                <CardContent className="p-5">
                  <p className="text-sm text-muted-foreground">Total Sessions</p>
                  <p className="mt-2 text-3xl font-bold">{dashboard.attendance.totalSessions}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-5">
                  <p className="text-sm text-muted-foreground">Present</p>
                  <p className="mt-2 text-3xl font-bold text-emerald-600">
                    {dashboard.attendance.presentCount}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-5">
                  <p className="text-sm text-muted-foreground">Absent</p>
                  <p className="mt-2 text-3xl font-bold text-amber-600">
                    {dashboard.attendance.absentCount}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-5">
                  <p className="text-sm text-muted-foreground">Attendance Percentage</p>
                  <p className="mt-2 text-3xl font-bold text-primary">
                    {dashboard.attendance.attendancePercentage}%
                  </p>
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
                <CardTitle>Monthly Attendance Summary</CardTitle>
                <CardDescription>Completed attendance sessions only</CardDescription>
              </CardHeader>
              <CardContent>
                {dashboard.attendance.monthlySummary.length === 0 ? (
                  <p className="py-4 text-sm text-muted-foreground">No completed sessions yet.</p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {dashboard.attendance.monthlySummary.map((summary) => (
                      <div key={summary.month} className="rounded-lg border border-border p-4">
                        <p className="font-medium">
                          {new Date(`${summary.month}-01T00:00:00Z`).toLocaleDateString(undefined, {
                            month: 'long',
                            year: 'numeric',
                            timeZone: 'UTC',
                          })}
                        </p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {summary.presentCount} present · {summary.absentCount} absent · {summary.attendancePercentage}%
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Attendance Details</CardTitle>
                <CardDescription>Only completed sessions for your enrolled classes are included.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <label className="space-y-1 text-xs font-medium">
                    From
                    <Input
                      type="date"
                      value={filters.from}
                      onChange={(event) => onFiltersChange({ ...filters, from: event.target.value, page: 1 })}
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium">
                    To
                    <Input
                      type="date"
                      value={filters.to}
                      onChange={(event) => onFiltersChange({ ...filters, to: event.target.value, page: 1 })}
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium">
                    Class
                    <select
                      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={filters.classId}
                      onChange={(event) => onFiltersChange({ ...filters, classId: event.target.value, page: 1 })}
                    >
                      <option value="">All classes</option>
                      {dashboard.attendance.classFilters.map((classRecord) => (
                        <option key={classRecord.id} value={classRecord.id}>
                          {classRecord.branch} · {classRecord.collegeName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs font-medium">
                    Semester
                    <select
                      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={filters.semester}
                      onChange={(event) => onFiltersChange({ ...filters, semester: event.target.value, page: 1 })}
                    >
                      <option value="">All semesters</option>
                      {[...new Set(dashboard.attendance.classFilters.map((record) => record.semester))].map((semester) => (
                        <option key={semester} value={semester}>{semester}</option>
                      ))}
                    </select>
                  </label>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      onClick={() => onFiltersChange(initialAttendanceFilters)}
                    >
                      Clear filters
                    </Button>
                  </div>
                </div>
                {dashboard.attendance.records.length === 0 ? (
                  <p className="py-4 text-sm text-muted-foreground">No attendance matches these filters.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-sm">
                      <thead className="border-b border-border text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Date</th>
                          <th className="px-3 py-2 font-medium">Subject / Class</th>
                          <th className="px-3 py-2 font-medium">Branch</th>
                          <th className="px-3 py-2 font-medium">Semester</th>
                          <th className="px-3 py-2 font-medium">Section</th>
                          <th className="px-3 py-2 font-medium">Attendance Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dashboard.attendance.records.map((record) => (
                          <tr key={record.sessionId} className="border-b border-border last:border-0">
                            <td className="px-3 py-3 text-muted-foreground">
                              {new Date(record.date).toLocaleString()}
                            </td>
                            <td className="px-3 py-3">
                              <span className="font-medium">{record.subjectName}</span>
                              <span className="block text-xs text-muted-foreground">{record.className}</span>
                            </td>
                            <td className="px-3 py-3">{record.branch || '—'}</td>
                            <td className="px-3 py-3">{record.semester || '—'}</td>
                            <td className="px-3 py-3">{record.section || '—'}</td>
                            <td className="px-3 py-3">
                              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${record.status === 'PRESENT' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
                                {record.status === 'PRESENT' ? <CheckCircle2 className="h-3 w-3" /> : <Clock3 className="h-3 w-3" />}
                                {record.status === 'PRESENT' ? 'Present' : 'Absent'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="mt-4 flex items-center justify-between border-t border-border pt-4 text-sm">
                  <p className="text-muted-foreground">
                    {dashboard.attendance.pagination.total} sessions · Page {dashboard.attendance.pagination.page} of {Math.max(dashboard.attendance.pagination.totalPages, 1)}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={dashboard.attendance.pagination.page <= 1}
                      onClick={() => onFiltersChange({ ...filters, page: filters.page - 1 })}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={dashboard.attendance.pagination.page >= dashboard.attendance.pagination.totalPages}
                      onClick={() => onFiltersChange({ ...filters, page: filters.page + 1 })}
                    >
                      Next
                    </Button>
                  </div>
                </div>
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