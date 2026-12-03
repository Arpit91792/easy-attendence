import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { StudentAttendancePage } from '@/pages/StudentAttendancePage';

const SCANNER_ELEMENT_ID = 'student-mark-qr-reader';
const SCANNER_CONFIG = {
  fps: 10,
  qrbox: { width: 250, height: 250 },
};

interface AttendanceQrValues {
  sessionId: string;
  token: string;
  code: string;
}

function parseAttendanceQr(value: string): AttendanceQrValues | null {
  try {
    const url = new URL(value, window.location.origin);
    if (url.pathname.replace(/\/+$/, '') !== '/student-mark') return null;

    const sessionId = url.searchParams.get('sessionId') || '';
    const token = url.searchParams.get('token') || '';
    const code = url.searchParams.get('code') || '';
    if (!sessionId || !token || !code) return null;
    return { sessionId, token, code };
  } catch {
    return null;
  }
}

function cameraErrorMessage(error: unknown): string {
  const errorName = error instanceof Error ? error.name : '';
  const errorText = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  if (
    errorName === 'NotAllowedError'
    || errorName === 'PermissionDeniedError'
    || errorName === 'SecurityError'
    || errorText.includes('permission denied')
    || errorText.includes('notallowed')
  ) {
    return 'Camera permission denied.';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'This browser does not support camera scanning.';
  }
  return 'Unable to start the camera. Allow camera access and try again.';
}

export function StudentMarkPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get('sessionId') || '';
  const token = searchParams.get('token') || '';
  const code = searchParams.get('code') || '';
  const hasQrParameters = Boolean(sessionId && token && code);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const startPromiseRef = useRef<Promise<void> | null>(null);
  const lifecycleRef = useRef(0);
  const scanHandledRef = useRef(false);
  const lastInvalidScanRef = useRef('');
  const [isScanning, setIsScanning] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Starting camera...');
  const [scanError, setScanError] = useState('');
  const [cameraDevices, setCameraDevices] = useState<Array<{ id: string; label: string }>>([]);

  const startCamera = useCallback(async (camera: string | MediaTrackConstraints = { facingMode: 'environment' }) => {
    const lifecycle = lifecycleRef.current;
    if (!window.isSecureContext) {
      setScanError('Camera access requires HTTPS. Open the official attendance link over HTTPS.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('This browser does not support camera scanning.');
      return;
    }

    const pendingStart = startPromiseRef.current;
    if (pendingStart) {
      await pendingStart.catch(() => undefined);
      if (scannerRef.current?.isScanning) return;
    }
    if (lifecycle !== lifecycleRef.current) return;

    const scanner = new Html5Qrcode(SCANNER_ELEMENT_ID);
    scannerRef.current = scanner;
    scanHandledRef.current = false;
    setIsStarting(true);
    setScanError('');
    setStatusMessage('Allow camera access to scan attendance.');

    const startPromise = (async () => {
      await scanner.start(
        camera,
        SCANNER_CONFIG,
        (decodedText) => {
          if (lifecycle !== lifecycleRef.current || scanHandledRef.current) return;
          const qrValues = parseAttendanceQr(decodedText);
          if (!qrValues) {
            if (lastInvalidScanRef.current !== decodedText) {
              lastInvalidScanRef.current = decodedText;
              setScanError('Invalid QR code. Scan the current teacher QR.');
            }
            return;
          }

          scanHandledRef.current = true;
          setScanError('');
          setStatusMessage('QR scanned. Validating attendance session...');
          void scanner.stop()
            .then(() => {
              try {
                scanner.clear();
              } catch {
                setScanError('Camera stopped, but its preview could not be cleared.');
              }
              if (scannerRef.current === scanner) scannerRef.current = null;
              setIsScanning(false);
              const params = new URLSearchParams();
              Object.entries(qrValues).forEach(([key, value]) => {
                if (value !== undefined) params.set(key, value);
              });
              navigate({ pathname: '/student-mark', search: `?${params.toString()}` }, { replace: true });
            })
            .catch(() => {
              scanHandledRef.current = false;
              setScanError('Could not stop the camera after scanning. Please try again.');
            });
        },
        () => undefined,
      );

      if (lifecycle !== lifecycleRef.current || scannerRef.current !== scanner) {
        if (scanner.isScanning) await scanner.stop().catch(() => undefined);
        scanner.clear();
        return;
      }
      if (scanHandledRef.current) return;

      setIsScanning(true);
      setStatusMessage("Scan the QR code displayed on your teacher's screen.");
      try {
        const devices = await Html5Qrcode.getCameras();
        if (lifecycle === lifecycleRef.current && scannerRef.current === scanner) {
          setCameraDevices(devices.map(({ id, label }) => ({ id, label })));
        }
      } catch {
        if (lifecycle === lifecycleRef.current && scannerRef.current === scanner) {
          setScanError('Camera is active, but the available cameras could not be listed for switching.');
        }
      }
    })();

    startPromiseRef.current = startPromise;
    try {
      await startPromise;
    } catch (error) {
      if (lifecycle === lifecycleRef.current && scannerRef.current === scanner) {
        setIsScanning(false);
        setScanError(cameraErrorMessage(error));
        await scanner.stop().catch(() => undefined);
        try {
          scanner.clear();
        } catch {
          setScanError('Unable to clear the camera preview. Reload the page and try again.');
        }
        scannerRef.current = null;
      }
    } finally {
      if (startPromiseRef.current === startPromise) startPromiseRef.current = null;
      if (lifecycle === lifecycleRef.current) setIsStarting(false);
    }
  }, [navigate]);

  useEffect(() => {
    if (hasQrParameters) return;
    const lifecycle = lifecycleRef.current + 1;
    lifecycleRef.current = lifecycle;
    const startTimer = window.setTimeout(() => {
      if (lifecycle === lifecycleRef.current) void startCamera();
    }, 0);

    return () => {
      window.clearTimeout(startTimer);
      window.queueMicrotask(() => {
        if (lifecycle !== lifecycleRef.current) return;
        lifecycleRef.current += 1;
        const scanner = scannerRef.current;
        if (!scanner) return;
        void scanner.stop()
          .catch(() => undefined)
          .then(() => {
            try {
              scanner.clear();
            } catch {
              return;
            }
            if (scannerRef.current === scanner) scannerRef.current = null;
          })
          .finally(() => setIsScanning(false));
      });
    };
  }, [hasQrParameters, startCamera]);

  const switchCamera = async () => {
    const scanner = scannerRef.current;
    if (!scanner?.isScanning || cameraDevices.length < 2) return;
    const activeDeviceId = scanner.getRunningTrackSettings().deviceId;
    const activeIndex = cameraDevices.findIndex(({ id }) => id === activeDeviceId);
    const nextCamera = cameraDevices[(activeIndex + 1 + cameraDevices.length) % cameraDevices.length];

    try {
      await scanner.stop();
      scanner.clear();
      if (scannerRef.current === scanner) scannerRef.current = null;
      setIsScanning(false);
      await startCamera(nextCamera.id);
    } catch {
      setScanError('Unable to switch cameras. Try starting the camera again.');
    }
  };

  const retryScan = () => {
    scanHandledRef.current = false;
    lastInvalidScanRef.current = '';
    setScanError('');
    if (scannerRef.current?.isScanning) {
      setStatusMessage("Scan the QR code displayed on your teacher's screen.");
      return;
    }
    void startCamera();
  };

  if (hasQrParameters) {
    return (
      <StudentAttendancePage
        sessionIdOverride={sessionId}
        onRetryScan={() => navigate('/student-mark', { replace: true })}
      />
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-lg shadow-soft">
        <CardHeader className="text-center">
          <CardTitle>Scan attendance QR</CardTitle>
          <CardDescription>Scan the QR code displayed on your teacher's screen.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div
            id={SCANNER_ELEMENT_ID}
            className="min-h-64 w-full overflow-hidden rounded-xl border border-border bg-black"
            aria-label="Live QR scanner camera preview"
          />
          <p role="status" className="text-center text-sm text-muted-foreground">{statusMessage}</p>
          {scanError && <p role="alert" className="text-center text-sm text-destructive">{scanError}</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            {!isScanning && (
              <Button className="w-full" onClick={() => void startCamera()} disabled={isStarting}>
                {isStarting ? 'Starting Camera...' : 'Start Camera'}
              </Button>
            )}
            {isScanning && cameraDevices.length > 1 && (
              <Button className="w-full" variant="outline" onClick={() => void switchCamera()}>
                Switch Camera
              </Button>
            )}
            <Button className="w-full" variant="outline" onClick={retryScan}>
              Retry QR scan
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
