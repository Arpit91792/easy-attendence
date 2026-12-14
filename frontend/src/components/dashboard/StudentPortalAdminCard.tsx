import { useState } from 'react';
import axios from 'axios';
import { ClipboardCopy, KeyRound, Link2, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { api } from '@/lib/api';

const STUDENT_PORTAL_URL = 'https://easy-attendence-frontend.vercel.app/student';

function errorMessage(error: unknown) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || 'Unable to complete this student device action.'
    : 'Unable to complete this student device action.';
}

export function StudentPortalAdminCard() {
  const [enrollmentNo, setEnrollmentNo] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [resetEnrollmentNo, setResetEnrollmentNo] = useState('');
  const [resetReason, setResetReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const copyLink = async () => {
    setError('');
    try {
      await navigator.clipboard.writeText(STUDENT_PORTAL_URL);
      setNotice('Student Portal link copied.');
    } catch {
      setError('Could not access the clipboard. Copy the Student Portal URL from the address bar.');
    }
  };

  const registerDevice = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.post('/student-portal/devices', { enrollmentNo, deviceId, publicKey });
      setNotice(`Device registered for ${enrollmentNo.trim().toUpperCase()}.`);
      setEnrollmentNo('');
      setDeviceId('');
      setPublicKey('');
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  };

  const resetDevice = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.post('/student-portal/devices/reset', {
        enrollmentNo: resetEnrollmentNo,
        reason: resetReason,
      });
      setNotice(`Registered device reset for ${resetEnrollmentNo.trim().toUpperCase()}.`);
      setResetEnrollmentNo('');
      setResetReason('');
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-primary" />
              Student Portal
            </CardTitle>
            <CardDescription className="mt-2">
              Share the dedicated student link and manage permanent student device registrations.
            </CardDescription>
          </div>
          <Button type="button" variant="outline" onClick={() => void copyLink()}>
            <ClipboardCopy className="h-4 w-4" />
            Copy Student Portal Link
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          {STUDENT_PORTAL_URL}
        </div>
        {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <form onSubmit={registerDevice} className="space-y-3 rounded-xl border border-border p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-4 w-4" />
            Register a student device
          </h3>
          <p className="text-xs text-muted-foreground">
            The student first prepares their device in the portal, then shares this device ID and public key with an administrator. The private key remains on the student’s browser.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <Input
              aria-label="Student enrollment number"
              placeholder="Enrollment number"
              autoComplete="off"
              value={enrollmentNo}
              onChange={(event) => setEnrollmentNo(event.target.value)}
              required
            />
            <Input
              aria-label="Device ID"
              placeholder="Device ID"
              autoComplete="off"
              value={deviceId}
              onChange={(event) => setDeviceId(event.target.value)}
              required
            />
          </div>
          <textarea
            aria-label="Device public key"
            className="min-h-20 w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs"
            placeholder="P-256 public key (base64)"
            value={publicKey}
            onChange={(event) => setPublicKey(event.target.value)}
            required
          />
          <Button type="submit" variant="secondary" disabled={busy}>
            Register device
          </Button>
        </form>

        <form onSubmit={resetDevice} className="space-y-3 rounded-xl border border-border p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <RotateCcw className="h-4 w-4" />
            Reset registered student device
          </h3>
          <p className="text-xs text-muted-foreground">
            Reset revokes the old device immediately. The student will need to prepare and register a replacement device.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <Input
              aria-label="Enrollment number for device reset"
              placeholder="Enrollment number"
              value={resetEnrollmentNo}
              onChange={(event) => setResetEnrollmentNo(event.target.value)}
              required
            />
            <Input
              aria-label="Reason for device reset"
              placeholder="Reason for reset"
              value={resetReason}
              onChange={(event) => setResetReason(event.target.value)}
              required
            />
          </div>
          <Button type="submit" variant="outline" disabled={busy}>
            Reset device
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
