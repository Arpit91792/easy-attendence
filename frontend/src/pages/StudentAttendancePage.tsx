import { FormEvent, useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock3, ShieldCheck } from 'lucide-react';
import { io } from 'socket.io-client';
import { AttendanceQrScanner, type AttendanceQrValues } from '@/components/attendance/AttendanceQrScanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import {
  createAttendanceDeviceId,
  getAttendanceDeviceStorageState,
  isSecureAttendanceContext,
  storeAttendanceDeviceId,
} from '@/lib/attendanceDevice';
import { api } from '@/lib/api';
import { isGoogleChromeBrowser, UNSUPPORTED_BROWSER_MESSAGE } from '@/lib/browserSupport';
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
  geofencing?: {
    enabled: boolean;
    radius: number;
  };
}

interface StudentLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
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
  details?: {
    distanceInMeters?: number;
    radiusInMeters?: number;
  };
}

const IDENTITY_STORAGE_UNAVAILABLE_MESSAGE =
  'Chrome cannot save a persistent attendance identity. Enable website storage for this site and reopen the QR in the same Chrome profile. Attendance is disabled until the identity can be stored.';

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
  if (axios.isAxiosError<{ message?: string }>(error)) {
    return error.response?.data?.message || fallback;
  }
  return error instanceof Error ? error.message : fallback;
}

function attendanceErrorData(error: unknown): AttendanceErrorData {
  if (!axios.isAxiosError<AttendanceErrorData>(error)) return {};
  return error.response?.data || {};
}

function attendanceErrorMessage(error: unknown, fallback: string) {
  const { code } = attendanceErrorData(error);
  if (code === 'QR_EXPIRED') return 'QR expired. Scan the latest QR.';
  if (code === 'QR_CODE_INVALID') return 'This QR code is invalid or has been modified. Scan the current code shown by the teacher.';
  if (code === 'QR_CODE_ALREADY_USED') return 'This QR code has already been opened in another browser. Scan the current code shown by the teacher.';
  if (code === 'SESSION_CLOSED') return 'This attendance session has ended or closed.';
  if (code === 'DEVICE_IDENTITY_REQUIRED' || code === 'DEVICE_IDENTITY_MISMATCH') {
    return 'Your attendance browser identity is unavailable. Use the browser profile where you previously opened this link.';
  }
  if (code === 'OUTSIDE_GEOFENCE') return 'Location could not be verified. Please retry.';
  if (code === 'POOR_GPS_ACCURACY') return 'Improving location accuracy. Please retry.';
  if (code === 'STALE_LOCATION') return 'Your GPS location is stale. Please retry location access.';
  if (code === 'LOCATION_REQUIRED') return 'Location permission is required to mark attendance for this class.';
  return errorMessage(error, fallback);
}


export function StudentAttendancePage() {
  const { sessionId: routeSessionId = '' } = useParams();
  const sessionId = routeSessionId;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const qrCode = searchParams.get('code') || '';
  const hasAttendanceQr = Boolean(sessionId && token && qrCode);
  const [chromeAllowed, setChromeAllowed] = useState<boolean | null>(null);
  const [studentSessionReady, setStudentSessionReady] = useState(false);
  const [session, setSession] = useState<PublicSession | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [identityStorageUnavailable, setIdentityStorageUnavailable] = useState(false);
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
  const [studentGpsLocation, setStudentGpsLocation] = useState<StudentLocation | null>(null);
  const [locationStatus, setLocationStatus] = useState('');
  const [requestingLocation, setRequestingLocation] = useState(false);
  const [backendDistance, setBackendDistance] = useState<number | null>(null);
  const [backendVerified, setBackendVerified] = useState(false);
  const [verifyingLocation, setVerifyingLocation] = useState(false);
  const redirectToStudentLogin = useCallback(() => {
    navigate('/student', {
      replace: true,
      state: { returnTo: `${location.pathname}${location.search}` },
    });
  }, [location.pathname, location.search, navigate]);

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
    if (!hasAttendanceQr) {
      setStudentSessionReady(true);
      return;
    }
    if (chromeAllowed !== true) return;
    let active = true;
    setStudentSessionReady(false);
    setLoading(true);
    api.get<{ student: { enrollmentNo: string } }>('/student-portal/me')
      .then((response) => {
        if (!active) return;
        setEnrollmentNo(response.data.student.enrollmentNo);
        setStudentSessionReady(true);
      })
      .catch((sessionError: unknown) => {
        if (!active) return;
        if (axios.isAxiosError(sessionError) && sessionError.response?.status === 401) {
          redirectToStudentLogin();
          return;
        }
        setError(errorMessage(sessionError, 'Unable to verify your student session.'));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [chromeAllowed, hasAttendanceQr, redirectToStudentLogin]);

  useEffect(() => {
    if (chromeAllowed !== true || !hasAttendanceQr) {
      setLoading(false);
      return;
    }
    if (!studentSessionReady) return;

    let active = true;
    setLoading(true);
    const loadPublicSession = async () => {
      try {
        if (!isSecureAttendanceContext()) {
          setError('Attendance identity requires a secure HTTPS connection. Reopen the official attendance link over HTTPS.');
          return;
        }
        const storage = getAttendanceDeviceStorageState();
        if (!storage.available) {
          console.info('[AttendanceIdentity] persistent storage unavailable');
          if (active) setIdentityStorageUnavailable(true);
          return;
        }

        setIdentityPreviouslyInitialized(
          storage.previouslyInitialized || Boolean(storage.deviceId)
        );
        let currentDeviceId = storage.deviceId;
        let initializeIdentity = Boolean(currentDeviceId);
        if (currentDeviceId) {
          console.info('[AttendanceIdentity] loaded identity from persistent storage');
        } else if (!storage.previouslyInitialized) {
          try {
            currentDeviceId = createAttendanceDeviceId();
          } catch (identityError) {
            if (active) setError(errorMessage(identityError, IDENTITY_STORAGE_UNAVAILABLE_MESSAGE));
            return;
          }
          if (!storeAttendanceDeviceId(currentDeviceId)) {
            console.info('[AttendanceIdentity] generated identity could not be persisted');
            if (active) setIdentityStorageUnavailable(true);
            return;
          }
          console.info('[AttendanceIdentity] generated and persisted a new browser identity');
          setIdentityPreviouslyInitialized(true);
          initializeIdentity = true;
        } else {
          console.info('[AttendanceIdentity] saved identity missing; replacement was not generated');
        }

        console.info('[AttendanceIdentity] public session request sent', {
          deviceIdIncluded: Boolean(currentDeviceId),
        });
        const response = await requestPublicAttendanceSession(
          sessionId,
          token,
          qrCode,
          currentDeviceId || undefined,
          initializeIdentity
        ).catch((loadError: unknown) => {
          const { code } = attendanceErrorData(loadError);
          if (code === 'DEVICE_IDENTITY_MISMATCH' && currentDeviceId) {
            console.info('[AttendanceIdentity] recovering the server-bound browser identity');
            return requestPublicAttendanceSession(sessionId, token, qrCode);
          }
          throw loadError;
        });
        if (!active) return;
        if (!storeAttendanceDeviceId(response.data.deviceId)) {
          console.info('[AttendanceIdentity] server identity could not be persisted');
          setIdentityStorageUnavailable(true);
          return;
        }
        setDeviceId(response.data.deviceId);
        setSession(response.data.session);
        if (response.data.checkinProof) setCheckinProof(response.data.checkinProof);
        if (response.data.deviceAlreadyUsed) {
          setDeviceHasAttendanceRecord(true);
        } else if (response.data.alreadyMarked || response.data.already_marked) {
          setAlreadyMarked(response.data.attendance || { status: 'PRESENT' });
        }
      } catch (loadError) {
        if (!active) return;
        if (axios.isAxiosError(loadError) && loadError.response?.status === 401) {
          redirectToStudentLogin();
          return;
        }
        const { code } = attendanceErrorData(loadError);
        if (code === 'DEVICE_IDENTITY_MISMATCH' || code === 'DEVICE_IDENTITY_REQUIRED') {
          setIdentityPreviouslyInitialized(true);
          setIdentityNeedsSetup(true);
          return;
        }
        setError(attendanceErrorMessage(loadError, 'This attendance session is unavailable.'));
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadPublicSession();
    return () => {
      active = false;
    };
  }, [chromeAllowed, hasAttendanceQr, qrCode, redirectToStudentLogin, sessionId, studentSessionReady, token]);

  const handleQrScan = useCallback((values: AttendanceQrValues) => {
    const params = new URLSearchParams({ token: values.token, code: values.code });
    navigate(
      `/attendance/${encodeURIComponent(values.sessionId)}?${params.toString()}`,
      { replace: true }
    );
  }, [navigate]);

  const retryScan = () => {
    navigate(`/attendance/${encodeURIComponent(sessionId)}`, { replace: true });
  };

  const useThisBrowserForAttendance = async () => {
    if (chromeAllowed !== true || !hasAttendanceQr) return;
    if (!token || !qrCode) {
      setError('Open the current attendance link before setting up this browser.');
      return;
    }
    setSettingUpIdentity(true);
    setError('');
    try {
      if (!isSecureAttendanceContext()) {
        setError('Attendance identity requires a secure HTTPS connection. Reopen the official attendance link over HTTPS.');
        return;
      }
      const storage = getAttendanceDeviceStorageState();
      if (!storage.available) {
        setIdentityStorageUnavailable(true);
        setError(IDENTITY_STORAGE_UNAVAILABLE_MESSAGE);
        return;
      }
      if ((identityPreviouslyInitialized || storage.previouslyInitialized) && !storage.deviceId) {
        setIdentityNeedsSetup(true);
        setError('The previous browser identity is missing. Reopen this link in the Chrome profile where it was first opened; a replacement will not be generated.');
        return;
      }
      const newDeviceId = storage.deviceId || createAttendanceDeviceId();
      if (!storage.deviceId) {
        console.info('[AttendanceIdentity] generated a browser identity after explicit setup');
      }
      if (!storeAttendanceDeviceId(newDeviceId)) {
        setIdentityStorageUnavailable(true);
        setError(IDENTITY_STORAGE_UNAVAILABLE_MESSAGE);
        return;
      }
      console.info('[AttendanceIdentity] public session request sent', { deviceIdIncluded: true });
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
      if (!storeAttendanceDeviceId(response.data.deviceId)) {
        setIdentityStorageUnavailable(true);
        setError(IDENTITY_STORAGE_UNAVAILABLE_MESSAGE);
        return;
      }
      setDeviceId(response.data.deviceId);
      setSession(response.data.session);
      if (response.data.checkinProof) setCheckinProof(response.data.checkinProof);
      if (response.data.deviceAlreadyUsed) {
        setDeviceHasAttendanceRecord(true);
      } else if (response.data.alreadyMarked || response.data.already_marked) {
        setAlreadyMarked(response.data.attendance || { status: 'PRESENT' });
      }
      setIdentityNeedsSetup(false);
      setIdentityStorageUnavailable(false);
    } catch (setupError) {
      if (axios.isAxiosError(setupError) && setupError.response?.status === 401) {
        redirectToStudentLogin();
        return;
      }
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
    if (chromeAllowed !== true || !session) return;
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
  }, [chromeAllowed, session, sessionId, student, token]);

  const getPersistentDeviceId = () => {
    if (!isSecureAttendanceContext()) {
      setError('Attendance identity requires a secure HTTPS connection. Reopen the official attendance link over HTTPS.');
      return null;
    }
    const storage = getAttendanceDeviceStorageState();
    if (!storage.available) {
      console.info('[AttendanceIdentity] persistent storage unavailable before request');
      setIdentityStorageUnavailable(true);
      setError(IDENTITY_STORAGE_UNAVAILABLE_MESSAGE);
      return null;
    }
    if (!deviceId || storage.deviceId !== deviceId) {
      console.info('[AttendanceIdentity] saved identity missing or changed; request blocked');
      setIdentityPreviouslyInitialized(true);
      setIdentityNeedsSetup(true);
      setError('The saved browser identity is missing or changed. Reopen this link in the Chrome profile where it was first opened; a replacement will not be generated.');
      return null;
    }
    return storage.deviceId;
  };

  const requestLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus('GPS unavailable: this browser does not support location detection.');
      return;
    }
    setRequestingLocation(true);
    setLocationStatus('Getting your current location...');
    navigator.geolocation.getCurrentPosition(
      (position: GeolocationPosition) => {
        setStudentGpsLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp,
        });
        setBackendDistance(null);
        setBackendVerified(false);
        setLocationStatus('');
        setRequestingLocation(false);
      },
      (error) => {
        setRequestingLocation(false);
        if (error.code === error.PERMISSION_DENIED) {
          setLocationStatus('Location permission is required. Enable location permission in Chrome settings and retry.');
        } else if (error.code === error.TIMEOUT) {
          setLocationStatus('Location detection timed out. Move near a window or enable GPS and retry.');
        } else {
          setLocationStatus('Unable to detect your current location. Please enable GPS and retry.');
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  useEffect(() => {
    if (student && session?.geofencing?.enabled && !studentGpsLocation && !requestingLocation) {
      requestLocation();
    }
  }, [student, session]);

  useEffect(() => {
    if (
      !student ||
      !session?.geofencing?.enabled ||
      !studentGpsLocation ||
      !checkinProof ||
      !deviceId
    ) {
      return;
    }
    let active = true;
    setVerifyingLocation(true);
    setBackendVerified(false);
    setBackendDistance(null);
    api.post<{
      eligible: boolean;
      distanceInMeters: number;
      accuracyInMeters: number;
    }>(
      `/attendance/sessions/${encodeURIComponent(sessionId)}/verify-location`,
      {
        token,
        checkinProof,
        enrollmentNo: student.enrollmentNo,
        deviceId,
        location: studentGpsLocation,
      }
    ).then((response) => {
      if (!active) return;
      setBackendDistance(response.data.distanceInMeters);
      setBackendVerified(response.data.eligible);
      setLocationStatus('');
    }).catch((verificationError) => {
      if (!active) return;
      if (axios.isAxiosError(verificationError) && verificationError.response?.status === 401) {
        redirectToStudentLogin();
        return;
      }
      const data = attendanceErrorData(verificationError);
      if (typeof data.details?.distanceInMeters === 'number') {
        setBackendDistance(data.details.distanceInMeters);
      }
      setBackendVerified(false);
      setLocationStatus(
        data.code === 'POOR_GPS_ACCURACY'
          ? 'Improving location accuracy. Please retry.'
          : data.code === 'STALE_LOCATION'
            ? 'Location data is stale. Please retry.'
            : ''
      );
    }).finally(() => {
      if (active) setVerifyingLocation(false);
    });
    return () => {
      active = false;
    };
  }, [student, session, studentGpsLocation, checkinProof, deviceId, sessionId, token, redirectToStudentLogin]);

  const verifyEnrollment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (chromeAllowed !== true || !hasAttendanceQr) return;
    setError('');
    setStatusMessage('');
    const persistentDeviceId = getPersistentDeviceId();
    if (!persistentDeviceId) return;
    setVerifyingEnrollment(true);
    setStudent(null);
    try {
      console.info('[AttendanceIdentity] enrollment verification request sent', {
        deviceIdIncluded: true,
      });
      const response = await api.post<{
        student?: VerifiedStudent;
        alreadyMarked?: boolean;
        already_marked?: boolean;
        attendance?: AttendanceSummary;
      }>(
        `/attendance/sessions/${encodeURIComponent(sessionId)}/enrollment`,
        { token, checkinProof, enrollmentNo, deviceId: persistentDeviceId }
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
      if (axios.isAxiosError(verificationError) && verificationError.response?.status === 401) {
        redirectToStudentLogin();
        return;
      }
      const { code, already_marked, attendance } = attendanceErrorData(verificationError);
      if (code === 'DEVICE_ALREADY_USED') {
        setDeviceRestricted(true);
      } else if (code === 'STUDENT_ALREADY_MARKED' || code === 'ALREADY_MARKED' || already_marked) {
        setAlreadyMarked(attendance || { status: 'PRESENT' });
      } else {
        setError(attendanceErrorMessage(verificationError, 'Unable to verify enrollment number.'));
      }
    } finally {
      setVerifyingEnrollment(false);
    }
  };

  const markWithLink = async () => {
    if (chromeAllowed !== true || !hasAttendanceQr) return;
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
    const persistentDeviceId = getPersistentDeviceId();
    if (!persistentDeviceId) return;

    setMarking(true);
    try {
      setStatusMessage('Marking attendance…');
      console.info('[AttendanceIdentity] attendance submission request sent', {
        deviceIdIncluded: true,
      });
      await api.post(
        `/attendance/sessions/${encodeURIComponent(sessionId)}/mark-link`,
        {
          token,
          checkinProof,
          enrollmentNo: student.enrollmentNo,
          deviceId: persistentDeviceId,
          ...(session.geofencing?.enabled && studentGpsLocation
            ? { location: studentGpsLocation }
            : {}),
        }
      );
      setMarkedStudent(student);
      setStatusMessage('Attendance marked using the current QR code.');
    } catch (markError) {
      if (axios.isAxiosError(markError) && markError.response?.status === 401) {
        redirectToStudentLogin();
        return;
      }
      const { code, already_marked, attendance } = attendanceErrorData(markError);
      if (code === 'DEVICE_ALREADY_USED') {
        setDeviceRestricted(true);
      } else if (code === 'STUDENT_ALREADY_MARKED' || code === 'ALREADY_MARKED' || already_marked) {
        setAlreadyMarked(attendance || { status: 'PRESENT' });
      } else {
        setError(attendanceErrorMessage(markError, 'Unable to mark attendance.'));
        setStatusMessage('Attendance was not marked.');
      }
    } finally {
      setMarking(false);
    }
  };

  if (chromeAllowed === null) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <p className="text-sm text-muted-foreground">Checking browser support…</p>
      </main>
    );
  }

  if (!chromeAllowed) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <CardTitle>Unsupported browser</CardTitle>
          </CardHeader>
          <CardContent>
            <p role="alert" className="text-sm text-destructive">{UNSUPPORTED_BROWSER_MESSAGE}</p>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!hasAttendanceQr) {
    return <AttendanceQrScanner onScan={handleQrScan} />;
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <p className="text-sm text-muted-foreground">Loading attendance session…</p>
      </main>
    );
  }

  if (identityStorageUnavailable) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <CardTitle>Attendance identity storage unavailable</CardTitle>
            <CardDescription>Attendance is blocked to prevent a new identity being silently created.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p role="alert" className="text-destructive">{error || IDENTITY_STORAGE_UNAVAILABLE_MESSAGE}</p>
            <p>Enable persistent website storage for the official HTTPS site, leave Private Browsing if enabled, and reopen the QR using the same Chrome profile.</p>
          </CardContent>
        </Card>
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
            <CardTitle>
              {identityPreviouslyInitialized
                ? 'Previous attendance identity unavailable'
                : 'Attendance identity unavailable'}
            </CardTitle>
            <CardDescription>
              {identityPreviouslyInitialized
                ? 'This browser previously had an attendance identity, but it cannot be safely restored from current browser storage.'
                : 'This browser does not have a saved attendance identity yet.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p>
              Native Camera may open this link in a different browser profile. Reopen it in the same Chrome profile where the attendance identity was created.
            </p>
            <p>
              {identityPreviouslyInitialized
                ? 'No replacement identity will be generated. Reopen this link in the same Chrome profile with its original site data.'
                : 'A separate browser profile has a separate identity. SmartAttend cannot determine whether two browser profiles belong to the same physical phone.'}
            </p>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            {!identityPreviouslyInitialized && (
              <Button
                className="w-full"
                onClick={() => void useThisBrowserForAttendance()}
                disabled={settingUpIdentity}
              >
                {settingUpIdentity ? 'Setting up this browser…' : 'Use this browser as a separate identity'}
              </Button>
            )}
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
                      readOnly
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
                    This check-in validates the current QR scan and enrollment. When geofencing is enabled, it also verifies your browser-reported GPS location; GPS cannot prove physical presence perfectly.
                  </p>
                  {session?.geofencing?.enabled && (
                    <div className="space-y-2 rounded-lg border border-border bg-background p-3 text-xs">
                      <p className="font-semibold">GPS Location Verification</p>
                      {studentGpsLocation && (
                        <p>GPS Accuracy: {Math.round(studentGpsLocation.accuracy)} metres</p>
                      )}
                      {backendDistance !== null ? (
                        <p>Distance from class: {Math.round(backendDistance)} metres</p>
                      ) : (
                        <p>{verifyingLocation ? 'Checking distance…' : 'Distance from class: unavailable'}</p>
                      )}
                      <p>Geofence radius: {session.geofencing.radius} metres</p>
                      {studentGpsLocation && studentGpsLocation.accuracy > 30 && (
                        <p>Improving location accuracy. Please retry.</p>
                      )}
                      {locationStatus && <p>{locationStatus}</p>}
                      {(!studentGpsLocation || studentGpsLocation.accuracy > 30 || locationStatus) && (
                        <Button type="button" variant="outline" size="sm" onClick={requestLocation} disabled={requestingLocation}>
                          {requestingLocation ? 'Getting location…' : 'Retry Location'}
                        </Button>
                      )}
                    </div>
                  )}
                  <Button
                    className="w-full"
                    onClick={() => void markWithLink()}
                    disabled={
                      !deviceId ||
                      marking ||
                      secondsRemaining <= 0 ||
                      (session?.geofencing?.enabled === true &&
                        (!studentGpsLocation || studentGpsLocation.accuracy > 30 || !backendVerified))
                    }
                  >
                    {marking ? 'Marking attendance…' : 'Mark attendance'}
                  </Button>
                </div>
              )}
              {statusMessage && <p role="status" className="text-sm text-muted-foreground">{statusMessage}</p>}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              {error.toLowerCase().includes('qr') && (
                <Button className="w-full" variant="outline" onClick={retryScan}>
                  Scan the latest QR
                </Button>
              )}
              {(sessionClosed || secondsRemaining <= 0) && (
                <p role="alert" className="text-sm text-destructive">
                  {sessionClosed ? 'This attendance session has ended.' : 'This attendance session has expired.'}
                </p>
              )}
            </>
          ) : (
            <div className="space-y-3">
              <p role="alert" className="text-sm text-destructive">{error || 'This attendance session is unavailable.'}</p>
              <Button className="w-full" variant="outline" onClick={retryScan}>Scan the latest QR</Button>
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
