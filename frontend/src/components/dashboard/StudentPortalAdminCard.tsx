import { useState } from 'react';
import { ClipboardCopy, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';

const STUDENT_PORTAL_URL = 'https://easy-attendence-frontend.vercel.app/student';

export function StudentPortalAdminCard() {
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const copyLink = async () => {
    setError('');
    setNotice('');
    try {
      await navigator.clipboard.writeText(STUDENT_PORTAL_URL);
      setNotice('Student Portal link copied.');
    } catch {
      setError('Could not access the clipboard. Copy the Student Portal URL shown below.');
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
              Share the dedicated portal link. Students register their first device automatically.
            </CardDescription>
          </div>
          <Button type="button" variant="outline" onClick={() => void copyLink()}>
            <ClipboardCopy className="h-4 w-4" />
            Copy Student Portal Link
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <p className="break-all rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          {STUDENT_PORTAL_URL}
        </p>
        {notice && <p role="status" className="mt-3 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
