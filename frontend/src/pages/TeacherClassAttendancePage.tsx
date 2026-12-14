import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { io, Socket } from 'socket.io-client';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  QrCode,
  RefreshCw,
  Search,
  Square,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { api } from '@/lib/api';
import { InstitutionClass, InstitutionStudent, InstitutionSubject } from '@/lib/institutionalTypes';
import { getSocketUrl } from '@/lib/socket';

type StudentStatus = 'PRESENT' | 'ABSENT' | 'PENDING';
type BluetoothStatus = 'PENDING' | 'BROADCASTING' | 'STOPPED' | 'UNAVAILABLE';

interface ClassDetail extends InstitutionClass {
  students: InstitutionStudent[];
}

interface SessionStudent extends InstitutionStudent {
  status: StudentStatus;
  bluetoothVerified: boolean;
  rssi?: number;
  markedAt?: string;
}

interface AttendanceQrCodeBatch {
  serverTime: string;
  attendanceUrl: string;
  codes: Array<{ timestamp: number; code: string }>;
}

interface ActiveSession {
  id: string;
  classId: string;
  className: string;
  subjectName: string;
  expiresAt: string;
  startedAt: string;
  lectureNumber: number;
  broadcasterStatus: BluetoothStatus;
  attendanceUrl: string;
}

interface LiveSession {
  sessionId: string;
  attendanceCode?: string;
  attendanceUrl: string;
  startedAt: string;
  expiresAt: string;
  broadcasterStatus: BluetoothStatus;
  status: 'ACTIVE' | 'ENDED' | 'EXPIRED';
  lectureNumber: number;
  subjectId?: string;
  subjectName: string;
  savedAt?: string;
  students: SessionStudent[];
  totals: {
    totalStudents: number;
    present: number;
    absent: number;
    pending: number;
    attendancePercentage: number;
  };
}

interface AttendanceUpdate {
  studentId: string;
  status: 'PRESENT';
  bluetoothVerified: boolean;
  rssi?: number;
  markedAt: string;
  presentCount: number;
}

function requestError(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || fallback
    : fallback;
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function statusVariant(status: StudentStatus) {
  if (status === 'PRESENT') return 'success';
  if (status === 'ABSENT') return 'warning';
  return 'secondary';
}

export function TeacherClassAttendancePage() {
  const { classId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const requestedSessionId = searchParams.get('session');
  const navigate = useNavigate();
  const [classRecord, setClassRecord] = useState<ClassDetail | null>(null);
  const [session, setSession] = useState<LiveSession | null>(null);
  const [qrUrl, setQrUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [subjectName, setSubjectName] = useState('');
  const [lectureNumber, setLectureNumber] = useState('1');
  const [durationSeconds, setDurationSeconds] = useState('600');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | StudentStatus>('ALL');
  const [secondsRemaining, setSecondsRemaining] = useState(0);

  const loadSession = useCallback(async (sessionId: string) => {
    const response = await api.get<{
      session: LiveSession;
      students: SessionStudent[];
      totals: LiveSession['totals'];
      attendanceUrl: string;
      broadcasterStatus: BluetoothStatus;
    }>(`/attendance/sessions/${encodeURIComponent(sessionId)}/teacher`);
    setSession({
      ...response.data.session,
      sessionId,
      attendanceUrl: response.data.attendanceUrl,
      broadcasterStatus: response.data.broadcasterStatus,
      students: response.data.students,
      totals: response.data.totals,
    });
  }, []);

  useEffect(() => {
    if (!session || session.status !== 'ACTIVE') {
      setQrUrl('');
      return;
    }

    setQrUrl('');
    let active = true;
    let attendanceUrl = '';
    let serverOffsetMs = 0;
    let codes = new Map<number, string>();

    const updateQrUrl = () => {
      const timestamp = Math.floor((Date.now() + serverOffsetMs) / 1000) * 1000;
      const code = codes.get(timestamp);
      if (!attendanceUrl || !code) {
        setQrUrl('');
        return;
      }
      const url = new URL(attendanceUrl);
      url.searchParams.set('code', code);
      const nextQrUrl = url.toString();
      setQrUrl((current) => current === nextQrUrl ? current : nextQrUrl);
    };

    const refreshCodes = async () => {
      try {
        const response = await api.get<AttendanceQrCodeBatch>(
          `/attendance/sessions/${encodeURIComponent(session.sessionId)}/qr-codes`
        );
        if (!active) return;
        const serverTime = Date.parse(response.data.serverTime);
        if (!Number.isFinite(serverTime) || response.data.codes.length === 0) {
          throw new Error('The server returned invalid QR codes.');
        }
        attendanceUrl = new URL(response.data.attendanceUrl).toString();
        serverOffsetMs = serverTime - Date.now();
        codes = new Map(response.data.codes.map((entry) => [entry.timestamp, entry.code]));
        updateQrUrl();
      } catch (qrError) {
        if (!active) return;
        if (attendanceUrl && codes.size > 0) {
          setNotice('The current QR code is still rotating while refresh retries.');
        } else {
          setQrUrl('');
          setError(requestError(qrError, 'Unable to prepare the attendance QR code.'));
        }
      }
    };

    void refreshCodes();
    const updateId = window.setInterval(updateQrUrl, 200);
    const refreshId = window.setInterval(() => void refreshCodes(), 10_000);
    return () => {
      active = false;
      window.clearInterval(updateId);
      window.clearInterval(refreshId);
    };
  }, [session?.sessionId, session?.status]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get<{ class: ClassDetail }>(`/classes/${encodeURIComponent(classId)}`)
      .then(async (classResponse) => {
        if (!active) return;
        const detail = classResponse.data.class;
        setClassRecord(detail);
        if (requestedSessionId) {
          await loadSession(requestedSessionId);
          return;
        }
        const sessionsResponse = await api.get<{ sessions: ActiveSession[] }>('/attendance/teacher/sessions/active');
        const activeSession = sessionsResponse.data.sessions.find((item) => item.classId === detail.id);
        if (activeSession) await loadSession(activeSession.id);
      })
      .catch((loadError) => {
        if (active) setError(requestError(loadError, 'Unable to load class attendance.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [classId, loadSession, requestedSessionId]);

  useEffect(() => {
    if (!session || session.status !== 'ACTIVE') return;
    const updateTimer = () => {
      setSecondsRemaining(
        Math.max(0, Math.ceil((new Date(session.expiresAt).getTime() - Date.now()) / 1000))
      );
    };
    updateTimer();
    const timerId = window.setInterval(updateTimer, 1000);
    return () => window.clearInterval(timerId);
  }, [session]);

  useEffect(() => {
    if (!session || session.status !== 'ACTIVE') return;
    let active = true;
    const socket: Socket = io(getSocketUrl(), {
      path: '/api/socket.io',
      withCredentials: true,
    });
    socket.on('connect', () => {
      socket.emit('session:join', { sessionId: session.sessionId }, (result: { success: boolean; message?: string }) => {
        if (active && !result.success) setError(result.message || 'Unable to join live attendance updates.');
      });
    });
    socket.on('attendance:update', (update: AttendanceUpdate) => {
      setSession((current) => {
        if (!current || current.sessionId !== session.sessionId) return current;
        const students = current.students.map((student) =>
          student.id === update.studentId
            ? {
                ...student,
                status: 'PRESENT' as const,
                bluetoothVerified: update.bluetoothVerified,
                rssi: update.rssi,
                markedAt: update.markedAt,
              }
            : student
        );
        return {
          ...current,
          students,
          totals: {
            ...current.totals,
            present: update.presentCount,
            pending: Math.max(0, current.totals.totalStudents - update.presentCount),
            attendancePercentage:
              current.totals.totalStudents === 0
                ? 0
                : Math.round((update.presentCount / current.totals.totalStudents) * 1000) / 10,
          },
        };
      });
    });
    socket.on('attendance:closed', () => {
      void loadSession(session.sessionId).catch((loadError) => {
        if (active) setError(requestError(loadError, 'Unable to refresh the closed session.'));
      });
    });
    socket.on('connect_error', (connectError: Error) => {
      if (active) setError(connectError.message || 'Live updates are unavailable.');
    });
    const refreshId = window.setInterval(() => {
      void loadSession(session.sessionId).catch((loadError) => {
        if (active) setError(requestError(loadError, 'Unable to refresh attendance status.'));
      });
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(refreshId);
      socket.emit('session:leave', session.sessionId);
      socket.disconnect();
    };
  }, [session?.sessionId, session?.status, loadSession]);

  const filteredStudents = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    const students: SessionStudent[] = session?.students ??
      (classRecord?.students || []).map((student) => ({
        ...student,
        status: 'PENDING',
        bluetoothVerified: false,
      }));
    return students.filter((student) => {
      const matchesSearch =
        !term ||
        student.name.toLocaleLowerCase().includes(term) ||
        student.enrollmentNo.toLocaleLowerCase().includes(term);
      return matchesSearch && (statusFilter === 'ALL' || student.status === statusFilter);
    });
  }, [classRecord, search, session, statusFilter]);

  const startSession = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!classRecord) return;
    setError('');
    setNotice('');
    setStarting(true);
    try {
      const request: {
        classId: string;
        subjectName?: string;
        lectureNumber: number;
        durationSeconds: number;
      } = {
        classId: classRecord.id,
        lectureNumber: Number(lectureNumber),
        durationSeconds: Number(durationSeconds),
      };
      if (classRecord.kind === 'CLASS') request.subjectName = subjectName.trim();
      const response = await api.post<{ session: { sessionId: string } }>('/attendance/sessions', {
        ...request,
      });
      await loadSession(response.data.session.sessionId);
      setStartModalOpen(false);
      setShareOpen(true);
      setNotice(`Session started. The live QR code refreshes every second. Participants scan it and enter their ${classRecord.kind === 'EVENT' ? classRecord.participantIdentifierLabel || 'identifier' : 'enrollment number'}.`);
    } catch (startError) {
      setError(requestError(startError, 'Unable to start attendance session.'));
    } finally {
      setStarting(false);
    }
  };

  const endSession = async () => {
    if (!session) return;
    setError('');
    setNotice('');
    setEnding(true);
    try {
      await api.post(`/attendance/sessions/${session.sessionId}/end`);
      setConfirmEnd(false);
      await loadSession(session.sessionId);
      setNotice(`Attendance session ended. Unmarked ${classRecord?.kind === 'EVENT' ? 'participants' : 'students'} are absent.`);
    } catch (endError) {
      setError(requestError(endError, 'Unable to end attendance session.'));
    } finally {
      setEnding(false);
    }
  };

  const saveSession = async () => {
    if (!session) return;
    setError('');
    setNotice('');
    setSaving(true);
    try {
      await api.post(`/attendance/sessions/${session.sessionId}/save`);
      await loadSession(session.sessionId);
      setNotice('Attendance report saved to MongoDB.');
    } catch (saveError) {
      setError(requestError(saveError, 'Unable to save attendance report.'));
    } finally {
      setSaving(false);
    }
  };

  const downloadReport = async (format: 'pdf' | 'xlsx') => {
    if (!session) return;
    setError('');
    try {
      const response = await api.get(
        `/attendance/sessions/${session.sessionId}/report/${format}`,
        { responseType: 'blob' }
      );
      const objectUrl = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `attendance-${session.sessionId}.${format}`;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (downloadError) {
      setError(requestError(downloadError, `Unable to download ${format.toUpperCase()} report.`));
    }
  };

  const copyLink = async () => {
    if (!qrUrl) {
      setError('The current QR link is not ready yet.');
      return;
    }
    try {
      await navigator.clipboard.writeText(qrUrl);
      setNotice('Current QR link copied. Its code is valid for up to 10 seconds.');
    } catch {
      setError('Unable to copy the current QR link. Copy it directly from the field.');
    }
  };

  const activeSession = session?.status === 'ACTIVE';
  const reportSaved = Boolean(session && session.status !== 'ACTIVE' && session.savedAt);

  if (loading) {
    return <p className="py-12 text-center text-sm text-muted-foreground">Loading class or event…</p>;
  }
  if (!classRecord) {
    return (
      <div className="space-y-4">
        <p role="alert" className="text-sm text-destructive">{error || 'Class or event not found.'}</p>
        <Button variant="outline" onClick={() => navigate('/attendance')}>
          <ArrowLeft className="h-4 w-4" /> Back to classes
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Button variant="ghost" size="sm" onClick={() => navigate('/attendance')}>
            <ArrowLeft className="h-4 w-4" /> All classes
          </Button>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">
            {classRecord.kind === 'EVENT'
              ? classRecord.eventName || 'Event'
              : `${classRecord.branch} · Semester ${classRecord.semester} · Section ${classRecord.section}`}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {classRecord.collegeName}
            {classRecord.kind === 'EVENT'
              ? `${classRecord.eventDate ? ` · ${classRecord.eventDate}` : ''}${classRecord.venue ? ` · ${classRecord.venue}` : ''} · ${classRecord.totalStudents} participants`
              : ` · Academic year ${classRecord.academicYear} · ${classRecord.totalStudents} students`}
          </p>
        </div>
      </div>

      {(error || notice) && (
        <p
          role={error ? 'alert' : 'status'}
          className={`rounded-lg px-4 py-3 text-sm ${
            error
              ? 'border border-destructive/30 bg-destructive/10 text-destructive'
              : 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {error || notice}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-primary" />
            Attendance controls
          </CardTitle>
          <CardDescription>
            {classRecord.kind === 'EVENT'
              ? 'Events are reusable; each attendance session is saved independently.'
              : 'Classes are reusable; each attendance session is saved independently.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Button
              size="lg"
              onClick={() => {
                setError('');
                setSubjectName(classRecord.subjects.length === 1
                  ? classRecord.subjects[0].name
                  : '');
                setStartModalOpen(true);
              }}
              disabled={Boolean(activeSession) || classRecord.totalStudents === 0}
            >
              <ClipboardCheck className="h-5 w-5" />
              START ATTENDANCE
            </Button>
            <Button
              variant="outline"
              size="lg"
              disabled={!activeSession}
              onClick={() => setShareOpen((open) => !open)}
            >
              <QrCode className="h-5 w-5" />
              SHOW LIVE QR CODE
            </Button>
            <Button
              variant="destructive"
              size="lg"
              disabled={!activeSession || ending}
              onClick={() => setConfirmEnd(true)}
            >
              <Square className="h-4 w-4" />
              END ATTENDANCE
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4 text-sm">
            <span className="inline-flex items-center gap-2">
              <QrCode className="h-4 w-4 text-primary" />
              Check-in:
              <Badge variant={activeSession ? 'success' : 'secondary'}>
                {activeSession ? 'Rotating QR' : 'Not active'}
              </Badge>
            </span>
            {activeSession && (
              <>
                <span>Session: {session.sessionId.slice(0, 8)}</span>
                {session.attendanceCode && (
                  <span className="inline-flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-1.5 font-medium text-primary">
                    Student Portal code:
                    <span className="font-mono text-lg font-bold tracking-[0.2em]">{session.attendanceCode}</span>
                  </span>
                )}
                <span>Time remaining: {Math.floor(secondsRemaining / 60)}:{String(secondsRemaining % 60).padStart(2, '0')}</span>
                <span>Started: {formatTime(session.startedAt)}</span>
              </>
            )}
          </div>

          {shareOpen && activeSession && (
            <div className="grid gap-5 rounded-xl border border-border bg-muted/30 p-4 md:grid-cols-[1fr_auto]">
              <div className="space-y-3">
                <label className="text-sm font-medium" htmlFor="attendance-link">Current rotating link</label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input id="attendance-link" readOnly value={qrUrl || 'Preparing live QR code…'} />
                  <Button variant="outline" onClick={() => void copyLink()} disabled={!qrUrl}>
                    <Copy className="h-4 w-4" /> Copy
                  </Button>
                  <Button variant="outline" onClick={() => window.open(qrUrl, '_blank', 'noopener,noreferrer')} disabled={!qrUrl}>
                    <ExternalLink className="h-4 w-4" /> Open
                  </Button>
                </div>
              </div>
              <div className="flex flex-col items-center gap-2 rounded-lg bg-white p-3 text-slate-950">
                {qrUrl
                  ? <QRCodeSVG value={qrUrl} size={200} />
                  : <p className="py-20 text-sm text-slate-500">Preparing live QR…</p>}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <CountCard label={classRecord.kind === 'EVENT' ? 'Total participants' : 'Total students'} value={session?.totals.totalStudents ?? classRecord.totalStudents} />
        <CountCard label="Present" value={session?.totals.present ?? 0} tone="success" />
        <CountCard label="Absent" value={session?.totals.absent ?? 0} tone="warning" />
        <CountCard label="Pending" value={session?.totals.pending ?? classRecord.totalStudents} />
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>{classRecord.kind === 'EVENT' ? 'Participants' : 'Students'}</CardTitle>
            <CardDescription>
              Attendance percentage: {session?.totals.attendancePercentage ?? 0}%
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => session && void loadSession(session.sessionId)}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder={`Search ${classRecord.kind === 'EVENT' ? classRecord.participantIdentifierLabel || 'identifier' : 'enrollment number'} or name`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <select
              aria-label="Filter by attendance status"
              className="h-10 rounded-lg border border-input bg-background px-3 text-sm"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as 'ALL' | StudentStatus)}
            >
              <option value="ALL">All statuses</option>
              <option value="PRESENT">Present</option>
              <option value="ABSENT">Absent</option>
              <option value="PENDING">Pending</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-3">#</th>
                  <th className="px-3 py-3">{classRecord.kind === 'EVENT' ? classRecord.participantIdentifierLabel || 'Identifier' : 'Enrollment number'}</th>
                  <th className="px-3 py-3">{classRecord.kind === 'EVENT' ? 'Participant name' : 'Student name'}</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Bluetooth</th>
                  <th className="px-3 py-3">Marked time</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map((student, index) => (
                  <tr key={student.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-3">{index + 1}</td>
                    <td className="px-3 py-3">{student.enrollmentNo}</td>
                    <td className="px-3 py-3 font-medium">{student.name}</td>
                    <td className="px-3 py-3">
                      <Badge variant={statusVariant(student.status)}>{student.status}</Badge>
                    </td>
                    <td className="px-3 py-3">
                      {student.bluetoothVerified
                        ? `Teacher signal verified${student.rssi === undefined ? '' : ` · ${student.rssi} dBm`}`
                        : student.status === 'PRESENT'
                          ? 'Rotating QR · not Bluetooth verified'
                          : '—'}
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">
                      {student.markedAt ? formatTime(student.markedAt) : '—'}
                    </td>
                  </tr>
                ))}
                {filteredStudents.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-muted-foreground">
                      No {classRecord.kind === 'EVENT' ? 'participants' : 'students'} match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {session && session.status !== 'ACTIVE' && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              {!reportSaved && (
                <Button onClick={() => void saveSession()} disabled={saving}>
                  {saving ? 'Saving…' : 'SAVE ATTENDANCE'}
                </Button>
              )}
              {reportSaved && (
                <>
                  <Button variant="outline" onClick={() => void downloadReport('pdf')}>
                    <Download className="h-4 w-4" /> Download PDF
                  </Button>
                  <Button variant="outline" onClick={() => void downloadReport('xlsx')}>
                    <Download className="h-4 w-4" /> Download Excel
                  </Button>
                  <Button variant="outline" onClick={() => window.print()}>Print attendance</Button>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {startModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="start-session-title" className="w-full max-w-xl rounded-2xl border border-border bg-background shadow-2xl">
            <header className="border-b border-border p-5">
              <h2 id="start-session-title" className="text-xl font-semibold">Configure attendance session</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {classRecord.kind === 'EVENT'
                  ? classRecord.eventName || 'Event'
                  : `${classRecord.branch} · Semester ${classRecord.semester} · Section ${classRecord.section}`}
              </p>
            </header>
            <form onSubmit={startSession} className="space-y-4 p-5">
              <label className="block space-y-1.5 text-sm font-medium">
                {classRecord.kind === 'EVENT' ? 'Event' : 'Class'}
                <Input value={classRecord.kind === 'EVENT'
                  ? classRecord.eventName || 'Event'
                  : `${classRecord.branch} · Semester ${classRecord.semester} · Section ${classRecord.section}`} readOnly />
              </label>
              {classRecord.kind === 'CLASS' && (
                <label className="block space-y-1.5 text-sm font-medium">
                  Subject
                  <Input
                    list={`class-subjects-${classRecord.id}`}
                    maxLength={160}
                    placeholder="Type a subject name"
                    required
                    value={subjectName}
                    onChange={(event) => setSubjectName(event.target.value)}
                  />
                  <datalist id={`class-subjects-${classRecord.id}`}>
                    {classRecord.subjects.map((subject: InstitutionSubject) => (
                      <option key={subject.id} value={subject.name} label={subject.code} />
                    ))}
                  </datalist>
                </label>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5 text-sm font-medium">
                  Lecture number
                  <Input type="number" min={1} max={30} required value={lectureNumber} onChange={(event) => setLectureNumber(event.target.value)} />
                </label>
                <label className="block space-y-1.5 text-sm font-medium">
                  Attendance duration
                  <select value={durationSeconds} onChange={(event) => setDurationSeconds(event.target.value)} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm">
                    {[10, 30, 60, 300, 600, 900, 1800, 2700, 3600].map((seconds) => (
                      <option key={seconds} value={seconds}>
                        {seconds < 60 ? `${seconds} seconds` : `${seconds / 60} minutes`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="text-sm text-muted-foreground">Session start time: {new Date().toLocaleString()}</p>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <footer className="flex justify-end gap-2 border-t border-border pt-4">
                <Button type="button" variant="outline" onClick={() => setStartModalOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={starting}>
                  {starting ? 'Starting…' : 'Start session'}
                </Button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {confirmEnd && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm">
          <section role="alertdialog" aria-modal="true" aria-labelledby="end-session-title" className="w-full max-w-md rounded-2xl border border-border bg-background p-5 shadow-2xl">
            <h2 id="end-session-title" className="text-lg font-semibold">End attendance?</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Are you sure you want to end this attendance session? Remaining {classRecord.kind === 'EVENT' ? 'participants' : 'students'} will be marked absent.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmEnd(false)}>Cancel</Button>
              <Button variant="destructive" onClick={() => void endSession()} disabled={ending}>
                {ending ? 'Ending…' : 'End attendance'}
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function CountCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: 'success' | 'warning';
}) {
  return (
    <Card>
      <CardContent className="p-5">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className={`mt-1 text-2xl font-semibold ${
          tone === 'success' ? 'text-emerald-500' : tone === 'warning' ? 'text-amber-500' : ''
        }`}>{value}</p>
      </CardContent>
    </Card>
  );
}
