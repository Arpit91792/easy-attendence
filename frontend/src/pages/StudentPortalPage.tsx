import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { io } from 'socket.io-client';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserRound,
  X,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { InstitutionLogo } from '@/components/InstitutionLogo';
import { api } from '@/lib/api';
import { getSocketUrl } from '@/lib/socket';
import {
  getStudentDeviceCredential,
  loginStudent,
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
  geofenceShape?: 'CIRCLE' | 'POLYGON';
}

interface AttendanceLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
}

interface HistoryPage {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

function getErrorMessage(error: unknown, fallback: string) {
  if (axios.isAxiosError<{ message?: string }>(error)) {
    return error.response?.data?.message || error.message || fallback;
  }
  return error instanceof Error ? error.message : fallback;
}

function getCurrentAttendanceLocation(): Promise<AttendanceLocation> {
  if (!navigator.geolocation) {
    return Promise.reject(new Error('This browser cannot provide the location required for attendance.'));
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => resolve({
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
        timestamp,
      }),
      (error) => reject(new Error(
        error.code === error.PERMISSION_DENIED
          ? 'Allow location access in Chrome to verify your attendance.'
          : error.code === error.TIMEOUT
            ? 'Location lookup timed out. Please try again.'
            : 'Unable to determine your current location.'
      )),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 }
    );
  });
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
  const [page, setPage] = useState(1);
  const [enrollmentNo, setEnrollmentNo] = useState('');
  const [attendanceCode, setAttendanceCode] = useState('');
  const [markingAttendance, setMarkingAttendance] = useState(false);
  const [attendanceNotice, setAttendanceNotice] = useState('');
  const [automaticAttendanceStatus, setAutomaticAttendanceStatus] = useState('');
  const [detail, setDetail] = useState<AttendanceHistoryItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [error, setError] = useState('');
  const automaticCheckInInFlight = useRef(false);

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
          params: { page, limit: pagination.limit },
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
  }, [page, pagination.limit]);

  const loadDashboardRef = useRef(loadDashboard);
  useEffect(() => {
    loadDashboardRef.current = loadDashboard;
  }, [loadDashboard]);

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
    socket.on('student:profile:updated', () => {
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
    if (!isChrome || !authenticated) return;
    let active = true;
    const checkForGeofencedAttendance = async () => {
      if (automaticCheckInInFlight.current) return;
      automaticCheckInInFlight.current = true;
      try {
        const location = await getCurrentAttendanceLocation();
        const response = await api.post<{
          records: Array<{ sessionId: string }>;
        }>('/student-portal/attendance/auto', { location });
        if (!active) return;
        if (response.data.records.length > 0) {
          setAutomaticAttendanceStatus(
            `Attendance automatically marked for ${response.data.records.length} active class session${response.data.records.length === 1 ? '' : 's'}.`
          );
          void loadDashboardRef.current(false);
        } else {
          setAutomaticAttendanceStatus(
            'Location checked. No new geofenced class attendance is available right now.'
          );
        }
      } catch (checkInError) {
        if (active) {
          setAutomaticAttendanceStatus(
            `Automatic check-in needs your location: ${getErrorMessage(checkInError, 'Unable to verify your location.')}`
          );
        }
      } finally {
        automaticCheckInInFlight.current = false;
      }
    };
    void checkForGeofencedAttendance();
    const interval = window.setInterval(() => {
      void checkForGeofencedAttendance();
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [authenticated, isChrome]);

  useEffect(() => {
    if (authenticated && isChrome) void loadDashboard(false);
  }, [authenticated, isChrome, loadDashboard]);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setLoggingIn(true);
    try {
      const credential = await getStudentDeviceCredential();
      await loginStudent(enrollmentNo, credential);
      setAuthenticated(true);
      setLoading(true);
    } catch (loginError) {
      setError(getErrorMessage(loginError, 'Unable to verify this registered device.'));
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
    } catch (logoutError) {
      setError(getErrorMessage(logoutError, 'Unable to sign out. Please try again.'));
    }
  };

  const handleAttendanceCodeSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setAttendanceNotice('');
    setMarkingAttendance(true);
    try {
      try {
        await api.post('/student-portal/attendance/code', { code: attendanceCode });
      } catch (requestError) {
        const code = axios.isAxiosError<{ code?: string }>(requestError)
          ? requestError.response?.data?.code
          : undefined;
        if (code !== 'LOCATION_REQUIRED') throw requestError;
        const location = await getCurrentAttendanceLocation();
        await api.post('/student-portal/attendance/code', { code: attendanceCode, location });
      }
      setAttendanceCode('');
      setAttendanceNotice('Attendance marked Present. It will appear in your history after the teacher completes the session.');
      void loadDashboard(false);
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to mark attendance with this code.'));
    } finally {
      setMarkingAttendance(false);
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
            <InstitutionLogo className="mx-auto h-16 w-16 rounded-xl bg-white p-1 shadow-soft" />
            <CardTitle className="mt-3 text-xl">SmartAttend Student Portal</CardTitle>
            <CardDescription>
              Enter your enrollment number to continue on your registered device.
            </CardDescription>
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
                  {loggingIn ? 'Verifying device…' : 'Continue'}
                </Button>
              </form>
            )}

            {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
            <p className="text-center text-xs text-muted-foreground">
              Use the normal Google Chrome window, not Incognito. Your device key is stored in this browser.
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
            <InstitutionLogo className="h-10 w-10 rounded-lg bg-white p-0.5" />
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

        <Card>
          <CardHeader>
            <CardTitle>Automatic Geofence Attendance</CardTitle>
            <CardDescription>
              Keep this portal open and allow location access. For active classes with geofencing enabled, attendance is marked automatically when you are inside the allowed area.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
              {automaticAttendanceStatus || 'Checking your location for active geofenced classes…'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Manual Attendance</CardTitle>
            <CardDescription>
              If automatic geofence attendance is unavailable, enter the four-digit code shown by your teacher.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form onSubmit={handleAttendanceCodeSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="block space-y-1.5 text-sm font-medium sm:max-w-xs">
                Attendance Code
                <Input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  placeholder="4-digit code"
                  value={attendanceCode}
                  onChange={(event) => setAttendanceCode(event.target.value.replace(/\D/g, '').slice(0, 4))}
                  required
                />
              </label>
              <Button type="submit" disabled={attendanceCode.length !== 4 || markingAttendance}>
                {markingAttendance ? 'Verifying…' : 'Mark Attendance'}
              </Button>
            </form>
            {attendanceNotice && (
              <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{attendanceNotice}</p>
            )}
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
            {loading ? (
              <p className="py-8 text-center text-sm text-muted-foreground">Loading your attendance history…</p>
            ) : sessions.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No completed sessions are available yet.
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
              <div><dt className="text-xs text-muted-foreground">Geofence</dt><dd className="mt-1 font-medium">{detail.geofenceShape === 'POLYGON' ? 'Four-point boundary' : detail.geofenceRadius ? `${detail.geofenceRadius} m radius` : 'Not applicable'}</dd></div>
            </dl>
          </section>
        </div>
      )}
    </main>
  );
}