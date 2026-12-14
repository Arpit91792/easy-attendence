import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { io } from 'socket.io-client';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  GraduationCap,
  KeyRound,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  UserRound,
  X,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { api } from '@/lib/api';
import { getSocketUrl } from '@/lib/socket';
import {
  getStudentDeviceCredential,
  loginStudent,
  StudentDeviceCredential,
} from '@/lib/studentDeviceCredential';
import { isGoogleChromeBrowser } from '@/lib/browserSupport';

interface StudentProfile {
  name: string;
  enrollmentNo: string;
  branch: string;
  semester: string;
  section: string;
  accountStatus: string;
  deviceRegistrationStatus: string;
}

interface AttendanceSummary {
  totalSessions: number;
  presentSessions: number;
  absentSessions: number;
  attendancePercentage: number;
}

interface AttendanceHistoryItem {
  sessionId: string;
  sessionNumber: number;
  className: string;
  branch: string;
  semester: string;
  section: string;
  sessionDate: string;
  startedAt: string;
  endedAt?: string;
  attendanceStatus: 'PRESENT' | 'ABSENT';
  markedAt?: string;
  gpsVerificationStatus: 'VERIFIED' | 'NOT_VERIFIED' | 'NOT_APPLICABLE';
  geofenceRadius?: number;
}

interface HistoryPage {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

interface HistoryFilters {
  status: 'ALL' | 'PRESENT' | 'ABSENT';
  from: string;
  to: string;
  className: string;
  month: string;
  semester: string;
  search: string;
}

const EMPTY_FILTERS: HistoryFilters = {
  status: 'ALL',
  from: '',
  to: '',
  className: '',
  month: '',
  semester: '',
  search: '',
};

function getErrorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || fallback
    : fallback;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
}

function formatTime(value: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(value));
  const hour = parts.find((part) => part.type === 'hour')?.value;
  const minute = parts.find((part) => part.type === 'minute')?.value;
  const dayPeriod = parts.find((part) => part.type === 'dayPeriod')?.value.toUpperCase();
  return hour && minute && dayPeriod ? `${hour}:${minute} ${dayPeriod}` : '';
}

function SummaryCard({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  icon: typeof CalendarDays;
  tone: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-center justify-between p-5">
        <div>
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-1 text-2xl font-bold tracking-tight">{value}</p>
        </div>
        <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${tone}`}>
          <Icon className="h-5 w-5" />
        </span>
      </CardContent>
    </Card>
  );
}

export function StudentPortalPage() {
  const [browserChecked, setBrowserChecked] = useState(false);
  const [isChrome, setIsChrome] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [sessions, setSessions] = useState<AttendanceHistoryItem[]>([]);
  const [pagination, setPagination] = useState<HistoryPage>({
    page: 1,
    limit: 20,
    total: 0,
    pages: 0,
  });
  const [filters, setFilters] = useState<HistoryFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [enrollmentNo, setEnrollmentNo] = useState('');
  const [credential, setCredential] = useState<StudentDeviceCredential | null>(null);
  const [newCredential, setNewCredential] = useState(false);
  const [detail, setDetail] = useState<AttendanceHistoryItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const queryFilters = useMemo(() => ({
    ...filters,
    page,
    limit: pagination.limit,
  }), [filters, page, pagination.limit]);
  const loadDashboardRef = useRef(loadDashboard);
  useEffect(() => {
    loadDashboardRef.current = loadDashboard;
  }, [loadDashboard]);

  const loadDashboard = useCallback(async (showSpinner = true) => {
    if (showSpinner) setRefreshing(true);
    setError('');
    try {
      const [profileResponse, summaryResponse, historyResponse] = await Promise.all([
        api.get<{ student: StudentProfile }>('/student-portal/me'),
        api.get<{ summary: AttendanceSummary }>('/student-portal/summary'),
        api.get<{
          sessions: AttendanceHistoryItem[];
          pagination: HistoryPage;
        }>('/student-portal/history', {
          params: Object.fromEntries(
            Object.entries(queryFilters).filter(([, value]) => value !== '')
          ),
        }),
      ]);
      setProfile(profileResponse.data.student);
      setSummary(summaryResponse.data.summary);
      setSessions(historyResponse.data.sessions);
      setPagination(historyResponse.data.pagination);
      setAuthenticated(true);
    } catch (loadError) {
      if (axios.isAxiosError(loadError) && loadError.response?.status === 401) {
        setAuthenticated(false);
        setProfile(null);
        setSummary(null);
        setSessions([]);
        return;
      }
      setError(getErrorMessage(loadError, 'Unable to load attendance history.'));
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, [queryFilters]);

  useEffect(() => {
    let active = true;
    void isGoogleChromeBrowser(navigator).then((supported) => {
      if (!active) return;
      setIsChrome(supported);
      setBrowserChecked(true);
    }).catch(() => {
      if (!active) return;
      setIsChrome(false);
      setBrowserChecked(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!isChrome) return;
    setLoading(true);
    void loadDashboardRef.current(false);
  }, [isChrome]);

  useEffect(() => {
    if (!isChrome || !authenticated) return;
    const socket = io(getSocketUrl(), {
      path: '/api/socket.io',
      withCredentials: true,
    });
    socket.on('student:attendance:updated', () => {
      void loadDashboardRef.current(false);
    });
    socket.on('connect_error', () => {
      setError('Live updates are unavailable. Use Refresh to check attendance.');
    });
    return () => {
      socket.disconnect();
    };
  }, [authenticated, isChrome]);

  useEffect(() => {
    if (authenticated && isChrome) void loadDashboard(false);
  }, [authenticated, filters, isChrome, loadDashboard, page]);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setLoggingIn(true);
    try {
      const result = await getStudentDeviceCredential();
      setCredential(result.credential);
      if (result.isNew) {
        setNewCredential(true);
        setNotice('This device credential is ready. Share the device ID and public key with your administrator to register it before signing in.');
        return;
      }
      await loginStudent(enrollmentNo, result.credential);
      setNewCredential(false);
      setAuthenticated(true);
      setLoading(true);
    } catch (loginError) {
      if (
        axios.isAxiosError<{ code?: string }>(loginError) &&
        loginError.response?.data?.code === 'STUDENT_DEVICE_NOT_REGISTERED'
      ) {
        setNewCredential(true);
      }
      setError(getErrorMessage(loginError, 'Unable to verify this registered device.'));
    } finally {
      setLoggingIn(false);
    }
  };

  const prepareReplacementCredential = async () => {
    setError('');
    setNotice('');
    setLoggingIn(true);
    try {
      const result = await getStudentDeviceCredential(true);
      setCredential(result.credential);
      setNewCredential(true);
      setNotice('A replacement device credential is ready. Register it with an administrator.');
    } catch (credentialError) {
      setError(getErrorMessage(credentialError, 'Unable to prepare a device credential.'));
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    setError('');
    try {
      await api.post('/student-portal/logout');
      setAuthenticated(false);
      setProfile(null);
      setSummary(null);
      setSessions([]);
      setDetail(null);
      setNotice('');
    } catch (logoutError) {
      setError(getErrorMessage(logoutError, 'Unable to sign out. Please try again.'));
    }
  };

  const updateFilter = (key: keyof HistoryFilters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  };

  const copyRegistration = async () => {
    if (!credential) return;
    try {
      await navigator.clipboard.writeText(
        `Enrollment number: ${enrollmentNo.trim()}\nDevice ID: ${credential.deviceId}\nPublic key: ${credential.publicKey}`
      );
      setNotice('Device registration details copied. Send them to your administrator.');
    } catch {
      setError('Clipboard access is unavailable. Select and copy the registration details below.');
    }
  };

  const showSessionDetail = async (sessionId: string) => {
    setError('');
    try {
      const response = await api.get<{ session: AttendanceHistoryItem }>(
        `/student-portal/history/${encodeURIComponent(sessionId)}`
      );
      setDetail(response.data.session);
    } catch (detailError) {
      setError(getErrorMessage(detailError, 'Unable to load this attendance session.'));
    }
  };

  if (!browserChecked) {
    return (
      <main className="flex min-h-screen items-center justify-center p-5">
        <p className="text-sm text-muted-foreground">Checking browser compatibility…</p>
      </main>
    );
  }

  if (!isChrome) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
        <Card className="w-full max-w-xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-destructive">
              <ShieldCheck className="h-5 w-5" />
              Please open this Student Portal in Google Chrome.
            </CardTitle>
            <CardDescription>
              Browser identification is a compatibility check, not a security guarantee.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div>
              <h2 className="font-semibold">On Android</h2>
              <p className="mt-1 text-muted-foreground">
                Open the link menu and choose “Open in Chrome”, or copy the link and paste it into Google Chrome.
              </p>
            </div>
            <div>
              <h2 className="font-semibold">On desktop</h2>
              <p className="mt-1 text-muted-foreground">
                Copy this link, open Google Chrome, and paste it in the address bar:
              </p>
              <p className="mt-2 break-all rounded-lg bg-muted p-2 text-xs">
                https://easy-attendence-frontend.vercel.app/student
              </p>
            </div>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!authenticated || !profile || !summary) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 p-4 dark:from-slate-950 dark:via-indigo-950/20 dark:to-slate-900">
        <Card className="w-full max-w-lg shadow-soft">
          <CardHeader className="text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white">
              <GraduationCap className="h-6 w-6" />
            </div>
            <CardTitle className="mt-3 text-xl">SmartAttend Student Portal</CardTitle>
            <CardDescription>Sign in with your enrollment number on your registered device.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading ? (
              <p className="text-center text-sm text-muted-foreground">Checking your student session…</p>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <label className="block space-y-1.5 text-sm font-medium">
                  Enrollment Number
                  <Input
                    autoComplete="username"
                    value={enrollmentNo}
                    onChange={(event) => setEnrollmentNo(event.target.value)}
                    required
                  />
                </label>
                <Button type="submit" className="w-full" disabled={loggingIn}>
                  <KeyRound className="h-4 w-4" />
                  {loggingIn ? 'Verifying device…' : 'Sign in with registered device'}
                </Button>
              </form>
            )}

            {newCredential && credential && (
              <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
                <h2 className="text-sm font-semibold">Device registration required</h2>
                <p className="text-xs text-muted-foreground">
                  This browser has created a private credential that stays in its local secure browser storage. Ask an administrator to register the following public details. Do not share the private key.
                </p>
                <label className="block space-y-1 text-xs font-medium">
                  Device ID
                  <Input readOnly value={credential.deviceId} className="font-mono text-xs" />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  Public key
                  <textarea
                    readOnly
                    value={credential.publicKey}
                    className="min-h-24 w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-[10px]"
                  />
                </label>
                <Button type="button" variant="outline" size="sm" onClick={() => void copyRegistration()}>
                  Copy registration details
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={loggingIn}
                  onClick={() => void prepareReplacementCredential()}
                >
                  Generate a replacement device credential
                </Button>
              </div>
            )}

            {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
            {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
            <p className="text-center text-xs text-muted-foreground">
              A newly prepared device must be registered by an administrator before it can sign in.
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <p className="font-semibold">SmartAttend</p>
              <p className="text-xs text-muted-foreground">Student Attendance Portal</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
              <UserRound className="h-4 w-4 text-primary" />
              {profile.name}
            </span>
            <Button variant="outline" onClick={() => void handleLogout()}>
              <LogOut className="h-4 w-4" />
              Logout
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </p>
        )}

        <Card>
          <CardContent className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Student Name', profile.name],
              ['Enrollment Number', profile.enrollmentNo],
              ['Branch · Semester · Section', `${profile.branch} · ${profile.semester} · ${profile.section}`],
              ['Account Status', profile.accountStatus],
              ['Device Registration', profile.deviceRegistrationStatus],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
                <p className="mt-1 truncate text-sm font-semibold">{value}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        <section aria-label="Attendance summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SummaryCard label="Total Sessions" value={summary.totalSessions} icon={CalendarDays} tone="bg-blue-500/10 text-blue-600" />
          <SummaryCard label="Present Sessions" value={summary.presentSessions} icon={CheckCircle2} tone="bg-emerald-500/10 text-emerald-600" />
          <SummaryCard label="Absent Sessions" value={summary.absentSessions} icon={XCircle} tone="bg-rose-500/10 text-rose-600" />
          <SummaryCard label="Attendance Percentage" value={`${summary.attendancePercentage}%`} icon={BookOpen} tone="bg-indigo-500/10 text-indigo-600" />
        </section>

        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Attendance Session History</CardTitle>
                <CardDescription className="mt-1">
                  Completed sessions for your enrolled classes, newest first. Times are shown in Indian Standard Time.
                </CardDescription>
              </div>
              <Button variant="outline" disabled={refreshing} onClick={() => void loadDashboard()}>
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="space-y-1 text-xs font-medium">
                Attendance status
                <select
                  className="flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  value={filters.status}
                  onChange={(event) => updateFilter('status', event.target.value)}
                >
                  <option value="ALL">All Sessions</option>
                  <option value="PRESENT">Present</option>
                  <option value="ABSENT">Absent</option>
                </select>
              </label>
              <label className="space-y-1 text-xs font-medium">
                Start date
                <Input type="date" value={filters.from} onChange={(event) => updateFilter('from', event.target.value)} />
              </label>
              <label className="space-y-1 text-xs font-medium">
                End date
                <Input type="date" value={filters.to} onChange={(event) => updateFilter('to', event.target.value)} />
              </label>
              <label className="space-y-1 text-xs font-medium">
                Month
                <Input type="month" value={filters.month} onChange={(event) => updateFilter('month', event.target.value)} />
              </label>
              <label className="space-y-1 text-xs font-medium">
                Class / Subject
                <Input
                  value={filters.className}
                  placeholder="Filter by class or subject"
                  onChange={(event) => updateFilter('className', event.target.value)}
                />
              </label>
              <label className="space-y-1 text-xs font-medium">
                Semester
                <select
                  className="flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  value={filters.semester}
                  onChange={(event) => updateFilter('semester', event.target.value)}
                >
                  <option value="">All semesters</option>
                  {[...new Set([profile.semester, ...sessions.map((session) => session.semester)])]
                    .filter(Boolean)
                    .map((semester) => <option key={semester} value={semester}>{semester}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-xs font-medium sm:col-span-2">
                Search
                <span className="relative block">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    value={filters.search}
                    placeholder="Search subject, branch, semester or section"
                    onChange={(event) => updateFilter('search', event.target.value)}
                  />
                </span>
              </label>
            </div>

            {loading ? (
              <p className="py-8 text-center text-sm text-muted-foreground">Loading your attendance history…</p>
            ) : sessions.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No completed eligible sessions match these filters.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[940px] text-left text-sm">
                    <thead className="bg-muted/70 text-xs uppercase text-muted-foreground">
                      <tr>
                        <th className="px-3 py-3">Session Number</th>
                        <th className="px-3 py-3">Class / Subject</th>
                        <th className="px-3 py-3">Branch</th>
                        <th className="px-3 py-3">Semester</th>
                        <th className="px-3 py-3">Section</th>
                        <th className="px-3 py-3">Session Date</th>
                        <th className="px-3 py-3">Start – End Time</th>
                        <th className="px-3 py-3">Attendance Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {sessions.map((session) => (
                        <tr
                          key={session.sessionId}
                          tabIndex={0}
                          role="button"
                          aria-label={`View session ${session.sessionNumber}, ${session.className}`}
                          onClick={() => void showSessionDetail(session.sessionId)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              void showSessionDetail(session.sessionId);
                            }
                          }}
                          className="cursor-pointer hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <td className="whitespace-nowrap px-3 py-3 font-medium">Session {session.sessionNumber}</td>
                          <td className="px-3 py-3">{session.className}</td>
                          <td className="px-3 py-3">{session.branch}</td>
                          <td className="px-3 py-3">{session.semester}</td>
                          <td className="px-3 py-3">{session.section}</td>
                          <td className="whitespace-nowrap px-3 py-3">{formatDate(session.sessionDate)}</td>
                          <td className="whitespace-nowrap px-3 py-3">
                            {formatTime(session.startedAt)} – {session.endedAt ? formatTime(session.endedAt) : 'End time unavailable'}
                          </td>
                          <td className="px-3 py-3">
                            <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${session.attendanceStatus === 'PRESENT' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'}`}>
                              {session.attendanceStatus === 'PRESENT' ? 'Present' : 'Absent'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-muted-foreground">
                    {pagination.total} session{pagination.total === 1 ? '' : 's'} · Page {pagination.page} of {Math.max(pagination.pages, 1)}
                  </p>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>
                      <ArrowLeft className="h-4 w-4" />
                      Previous
                    </Button>
                    <Button variant="outline" size="sm" disabled={page >= pagination.pages} onClick={() => setPage((current) => current + 1)}>
                      Next
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {detail && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDetail(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-session-detail-title"
            className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="student-session-detail-title" className="text-lg font-semibold">Attendance Session Detail</h2>
                <p className="mt-1 text-sm text-muted-foreground">{detail.className}</p>
              </div>
              <Button variant="ghost" size="icon" aria-label="Close session details" onClick={() => setDetail(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-4 text-sm">
              <div><dt className="text-xs text-muted-foreground">Session</dt><dd className="mt-1 font-medium">Session {detail.sessionNumber}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Date</dt><dd className="mt-1 font-medium">{formatDate(detail.sessionDate)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Start time</dt><dd className="mt-1 font-medium">{formatTime(detail.startedAt)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">End time</dt><dd className="mt-1 font-medium">{detail.endedAt ? formatTime(detail.endedAt) : 'Not available'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Attendance</dt><dd className="mt-1 font-medium">{detail.attendanceStatus === 'PRESENT' ? 'Present' : 'Absent'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Marked at</dt><dd className="mt-1 font-medium">{detail.markedAt ? formatTime(detail.markedAt) : 'Not applicable'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">GPS verification</dt><dd className="mt-1 font-medium">{detail.gpsVerificationStatus.replace(/_/g, ' ').toLowerCase()}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Geofence radius</dt><dd className="mt-1 font-medium">{detail.geofenceRadius ? `${detail.geofenceRadius} m` : 'Not applicable'}</dd></div>
            </dl>
          </section>
        </div>
      )}
    </main>
  );
}