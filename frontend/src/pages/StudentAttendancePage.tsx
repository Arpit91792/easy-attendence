import { FormEvent, useEffect, useState } from 'react';
import axios from 'axios';
import { useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock3, ShieldCheck } from 'lucide-react';
import { io } from 'socket.io-client';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import {
  createAttendanceDeviceId,
  getStoredAttendanceDeviceId,
  hasAttendanceDeviceIdentityHistory,
  storeAttendanceDeviceId,
} from '@/lib/attendanceDevice';
import { api } from '@/lib/api';
import { getSocketUrl } from '@/lib/socket';

interface PublicSession {
  sessionId: string;
  collegeName: string;
  branch: string;
  semester: string;
  section: string;
  subjectName: string;
  teacherName: string;
  startedAt: string;
  expiresAt: string;
}

interface VerifiedStudent {
  studentId: string;
  name: string;
  enrollmentNo: string;
  rollNumber: string;
}

interface AttendanceSummary {
  status: 'PRESENT' | 'ABSENT';
  markedAt?: string;
}

interface AttendanceErrorData {
  code?: string;
  already_marked?: boolean;
  attendance?: AttendanceSummary;
}

interface PublicSessionResponse {
  session: PublicSession;
  deviceId: string;
  checkinProof?: string;
  alreadyMarked: boolean;
  already_marked: boolean;
  deviceAlreadyUsed: boolean;
  attendance?: AttendanceSummary;
}

function requestPublicAttendanceSession(
  sessionId: string,
  token: string,
  qrCode: string,
  deviceId?: string,
  initializeIdentity = false
) {
  return api.get<PublicSessionResponse>(
    `/attendance/sessions/${encodeURIComponent(sessionId)}/public`,
    {
      params: {
        token,
        code: qrCode,
        ...(deviceId ? { deviceId } : {}),
        ...(initializeIdentity ? { initializeIdentity: 'true' } : {}),
      },
    }
  );
}

function errorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || fallback
    : fallback;
}

function attendanceErrorData(error: unknown): AttendanceErrorData {
  if (!axios.isAxiosError<AttendanceErrorData>(error)) return {};
  return error.response?.data || {};
}

function attendanceErrorMessage(error: unknown, fallback: string) {
  const { code } = attendanceErrorData(error);
  if (code === 'QR_EXPIRED') return 'This QR code has expired. Scan the current code shown by the teacher.';
  if (code === 'SESSION_CLOSED') return 'This attendance session has ended or closed.';
  if (code === 'DEVICE_IDENTITY_REQUIRED' || code === 'DEVICE_IDENTITY_MISMATCH') {
    return 'Your attendance browser identity is unavailable. Use the browser profile where you previously opened this link.';
  }
  return errorMessage(error, fallback);
}

export function StudentAttendancePage() {
  const { sessionId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const qrCode = searchParams.get('code') || '';
  const [session, setSession] = useState<PublicSession | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [identityNeedsSetup, setIdentityNeedsSetup] = useState(false);
  const [identityPreviouslyInitialized, setIdentityPreviouslyInitialized] = useState(false);
  const [settingUpIdentity, setSettingUpIdentity] = useState(false);
  const [checkinProof, setCheckinProof] = useState('');
  const [enrollmentNo, setEnrollmentNo] = useState('');
  const [student, setStudent] = useState<VerifiedStudent | null>(null);
  const [markedStudent, setMarkedStudent] = useState<VerifiedStudent | null>(null);
  const [alreadyMarked, setAlreadyMarked] = useState<AttendanceSummary | null>(null);
  const [deviceRestricted, setDeviceRestricted] = useState(false);
  const [deviceHasAttendanceRecord, setDeviceHasAttendanceRecord] = useState(false);
  const [loading, setLoading] = useState(true);
  const [verifyingEnrollment, setVerifyingEnrollment] = useState(false);
  const [marking, setMarking] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [sessionClosed, setSessionClosed] = useState(false);

  useEffect(() => {
    let active = true;
    if (!token || !qrCode) {
      setError('Scan the current QR code shown on the teacher screen.');
      setLoading(false);
      return;
    }
    const storedDeviceId = getStoredAttendanceDeviceId();
    setIdentityPreviouslyInitialized(
      hasAttendanceDeviceIdentityHistory() || Boolean(storedDeviceId)
    );
    const publicSessionRequest = requestPublicAttendanceSession(
      sessionId,
      token,
      qrCode,
      storedDeviceId || undefined
    ).catch(
      (loadError: unknown) => {
        const { code } = attendanceErrorData(loadError);
        if (code === 'DEVICE_IDENTITY_MISMATCH' && storedDeviceId) {
          return requestPublicAttendanceSession(sessionId, token, qrCode);
        }
        throw loadError;
      }
    );
    publicSessionRequest
      .then(({ data }) => {
        if (active) {
          storeAttendanceDeviceId(data.deviceId);
          setDeviceId(data.deviceId);
          setSession(data.session);
          if (data.checkinProof) setCheckinProof(data.checkinProof);
          if (data.deviceAlreadyUsed) {
            setDeviceHasAttendanceRecord(true);
          } else if (data.alreadyMarked || data.already_marked) {
            setAlreadyMarked(data.attendance || { status: 'PRESENT' });
          }
        }
      })
      .catch((loadError) => {
        if (!active) return;
        const { code } = attendanceErrorData(loadError);
        if (code === 'DEVICE_IDENTITY_MISMATCH' || code === 'DEVICE_IDENTITY_REQUIRED') {
          setIdentityNeedsSetup(true);
          return;
        }
        setError(attendanceErrorMessage(loadError, 'This attendance session is unavailable.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [qrCode, sessionId, token]);

  const useThisBrowserForAttendance = async () => {
    if (!token || !qrCode) {
      setError('Open the current attendance link before setting up this browser.');
      return;
    }
    setSettingUpIdentity(true);
    setError('');
    try {
      const newDeviceId = getStoredAttendanceDeviceId() || createAttendanceDeviceId();
      storeAttendanceDeviceId(newDeviceId);
      const response = await requestPublicAttendanceSession(
        sessionId,
        token,
        qrCode,
        newDeviceId,
        true
      ).catch((setupError: unknown) => {
        const { code } = attendanceErrorData(setupError);
        if (code === 'DEVICE_IDENTITY_MISMATCH') {
          return requestPublicAttendanceSession(sessionId, token, qrCode);
        }
        throw setupError;
      });
      storeAttendanceDeviceId(response.data.deviceId);
      setDeviceId(response.data.deviceId);
      setSession(response.data.session);
      if (response.data.checkinProof) setCheckinProof(response.data.checkinProof);
      if (response.data.deviceAlreadyUsed) {
        setDeviceHasAttendanceRecord(true);
      } else if (response.data.alreadyMarked || response.data.already_marked) {
        setAlreadyMarked(response.data.attendance || { status: 'PRESENT' });
      }
      setIdentityNeedsSetup(false);
    } catch (setupError) {
      const { code } = attendanceErrorData(setupError);
      if (code === 'DEVICE_IDENTITY_MISMATCH' || code === 'DEVICE_IDENTITY_REQUIRED') {
        setError('This browser identity could not be established. Reopen the link in the browser profile you used before.');
      } else {
        setError(attendanceErrorMessage(setupError, 'This attendance session is unavailable.'));
      }
    } finally {
      setSettingUpIdentity(false);
    }
  };

  useEffect(() => {
    if (!session) return;
    const updateTimer = () => {
      setSecondsRemaining(Math.max(0, Math.ceil((new Date(session.expiresAt).getTime() - Date.now()) / 1000)));
    };
    updateTimer();
    const timerId = window.setInterval(updateTimer, 1000);
    return () => window.clearInterval(timerId);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const socket = io(getSocketUrl(), {
      path: '/api/socket.io',
      withCredentials: true,
    });
    socket.on('connect', () => {
      socket.emit('session:join', { sessionId, token }, (result: { success: boolean }) => {
        if (!result.success) setStatusMessage('Live session updates unavailable; the server will still validate attendance.');
      });
    });
    socket.on('attendance:closed', () => {
      setSessionClosed(true);
      setSecondsRemaining(0);
      setStatusMessage('The teacher ended this attendance session.');
    });
    socket.on('connect_error', () => {
      setStatusMessage('Live session updates unavailable; the server will still validate attendance.');
    });
    return () => {
      socket.emit('session:leave', sessionId);
      socket.disconnect();
    };
  }, [session, sessionId, student, token]);

  const verifyEnrollment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setStatusMessage('');
    if (!deviceId) {
      setError('Your attendance identity is unavailable. Reopen the link in the same browser profile.');
      return;
    }
    setVerifyingEnrollment(true);
    setStudent(null);
    try {
      const response = await api.post<{
        student?: VerifiedStudent;
        alreadyMarked?: boolean;
        already_marked?: boolean;
        attendance?: AttendanceSummary;
      }>(
        `/attendance/sessions/${encodeURIComponent(sessionId)}/enrollment`,
        { token, checkinProof, enrollmentNo, deviceId }
      );
      if (response.data.alreadyMarked || response.data.already_marked) {
        setAlreadyMarked(response.data.attendance || { status: 'PRESENT' });
        return;
      }
      if (!response.data.student) {
        throw new Error('The server did not return a verified student.');
      }
      setStudent(response.data.student);
      setStatusMessage('Enrollment verified. Continue to mark attendance.');
    } catch (verificationError) {
      const { code, already_marked, attendance } = attendanceErrorData(verificationError);
      if (code === 'DEVICE_ALREADY_USED') {
        setDeviceRestricted(true);
      } else if (code === 'ALREADY_MARKED' || already_marked) {
        setAlreadyMarked(attendance || { status: 'PRESENT' });
      } else {
        setError(attendanceErrorMessage(verificationError, 'Unable to verify enrollment number.'));
      }
    } finally {
      setVerifyingEnrollment(false);
    }
  };

  const markWithLink = async () => {
    setError('');
    setStatusMessage('');
    if (!session || sessionClosed || secondsRemaining <= 0) {
      setError('This attendance session has expired.');
      return;
    }
    if (!student) {
      setError('Verify your enrollment number before marking attendance.');
      return;
    }
    if (!deviceId) {
      setError('Your attendance identity is unavailable. Reopen the link in the same browser profile.');
      return;
    }

    setMarking(true);
    try {
      setStatusMessage('Marking attendance…');
      await api.post(
        `/attendance/sessions/${encodeURIComponent(sessionId)}/mark-link`,
        {
          token,
          checkinProof,
          enrollmentNo: student.enrollmentNo,
          deviceId,
        }
      );
      setMarkedStudent(student);
      setStatusMessage('Attendance marked using the current QR code.');
    } catch (markError) {
      const { code, already_marked, attendance } = attendanceErrorData(markError);
      if (code === 'DEVICE_ALREADY_USED') {
        setDeviceRestricted(true);
      } else if (code === 'ALREADY_MARKED' || already_marked) {
        setAlreadyMarked(attendance || { status: 'PRESENT' });
      } else {
        setError(attendanceErrorMessage(markError, 'Unable to mark attendance.'));
        setStatusMessage('Attendance was not marked.');
      }
    } finally {
      setMarking(false);
    }
  };

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <p className="text-sm text-muted-foreground">Loading attendance session…</p>
      </main>
    );
  }

  if (markedStudent && session) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-lg">
          <CardHeader className="text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
            <CardTitle className="mt-3">Your Attendance Has Been Marked Successfully!</CardTitle>
            <CardDescription>{session.collegeName}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p><strong>Student:</strong> {markedStudent.name}</p>
            <p><strong>Enrollment:</strong> {markedStudent.enrollmentNo}</p>
            <p><strong>Class:</strong> {session.branch} · Semester {session.semester} · Section {session.section}</p>
            <p><strong>Subject:</strong> {session.subjectName}</p>
            <p><strong>Verification:</strong> Current QR code and enrollment number.</p>
            <p><strong>Date and time:</strong> {new Date().toLocaleString()}</p>
            <Badge variant="success">PRESENT</Badge>
          </CardContent>
        </Card>
      </main>
    );
  }

  if ((alreadyMarked || deviceRestricted) && session) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-lg">
          <CardHeader className="text-center">
            {alreadyMarked
              ? <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
              : <ShieldCheck className="mx-auto h-12 w-12 text-amber-500" />}
            <CardTitle className="mt-3">
              {alreadyMarked ? 'You are already marked!' : 'Device Already Used!'}
            </CardTitle>
            <CardDescription>{session.collegeName}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              {alreadyMarked
                ? 'Your attendance has already been recorded for this browser identity in this session.'
                : 'This browser identity has already been used to mark attendance for another student in this session.'}
            </p>
            {alreadyMarked && (
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant={alreadyMarked.status === 'PRESENT' ? 'success' : 'secondary'}>
                  {alreadyMarked.status}
                </Badge>
                {alreadyMarked.markedAt && (
                  <p className="text-muted-foreground">
                    Recorded: {new Date(alreadyMarked.markedAt).toLocaleString()}
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    );
  }

  if (identityNeedsSetup) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <CardTitle>Attendance identity unavailable</CardTitle>
            <CardDescription>
              {identityPreviouslyInitialized
                ? 'This browser previously had an attendance identity, but it is not available now.'
                : 'This browser does not have a saved attendance identity yet.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p>
              Cookies and local storage are isolated by browser. If you previously opened this link in Chrome, reopen it there. SmartAttend cannot determine whether two browsers are the same physical phone.
            </p>
            <p>
              If attendance was already marked in another browser on this phone, do not continue here; return to that browser. Continuing creates a separate browser identity, so it cannot enforce a physical-phone limit across browsers. The backend still prevents this identity or the same student from marking twice in this session.
            </p>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <Button
              className="w-full"
              onClick={() => void useThisBrowserForAttendance()}
              disabled={settingUpIdentity}
            >
              {settingUpIdentity ? 'Setting up this browser…' : 'Use this browser as a separate identity'}
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-lg shadow-soft">
        <CardHeader className="space-y-3 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <CardTitle>SmartAttend</CardTitle>
            <CardDescription className="mt-1">{session?.collegeName || 'Attendance check-in'}</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {session ? (
            <>
              <div className="rounded-xl border border-border bg-muted/30 p-4 text-sm">
                <p className="font-semibold">{session.branch} · Semester {session.semester} · Section {session.section}</p>
                <p className="mt-1 text-muted-foreground">{session.subjectName} · {session.teacherName}</p>
                <p className="mt-2 inline-flex items-center gap-2 text-muted-foreground">
                  <Clock3 className="h-4 w-4" />
                  Session time remaining: {Math.floor(secondsRemaining / 60)}:{String(secondsRemaining % 60).padStart(2, '0')}
                </p>
              </div>

              {!student ? (
                <form onSubmit={verifyEnrollment} className="space-y-3">
                  {deviceHasAttendanceRecord && (
                    <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-800 dark:text-amber-200">
                      Attendance is already recorded for this browser identity. Verify your enrollment number to see whether it is yours.
                    </p>
                  )}
                  <label className="block space-y-1.5 text-sm font-medium">
                    Enter your enrollment number
                    <Input
                      autoComplete="off"
                      autoFocus
                      value={enrollmentNo}
                      onChange={(event) => setEnrollmentNo(event.target.value)}
                      placeholder="e.g. 0133CS241051"
                      maxLength={120}
                      required
                    />
                  </label>
                  <Button type="submit" className="w-full" disabled={!deviceId || verifyingEnrollment || secondsRemaining <= 0}>
                    {verifyingEnrollment ? 'Verifying…' : 'Continue'}
                  </Button>
                </form>
              ) : (
                <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                  <div className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    Enrollment verified · {student.name}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    This check-in validates the current QR scan and your enrollment. It does not verify Bluetooth or physical location.
                  </p>
                  <Button className="w-full" onClick={() => void markWithLink()} disabled={!deviceId || marking || secondsRemaining <= 0}>
                    {marking ? 'Marking attendance…' : 'Mark attendance'}
                  </Button>
                </div>
              )}
              {statusMessage && <p role="status" className="text-sm text-muted-foreground">{statusMessage}</p>}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              {(sessionClosed || secondsRemaining <= 0) && (
                <p role="alert" className="text-sm text-destructive">
                  {sessionClosed ? 'This attendance session has ended.' : 'This attendance session has expired.'}
                </p>
              )}
            </>
          ) : (
            <p role="alert" className="text-sm text-destructive">{error || 'This attendance session is unavailable.'}</p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
