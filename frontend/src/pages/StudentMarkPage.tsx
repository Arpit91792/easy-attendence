import { useSearchParams } from 'react-router-dom';
import { StudentAttendancePage } from '@/pages/StudentAttendancePage';

export function StudentMarkPage() {
  const [searchParams] = useSearchParams();
  return (
    <StudentAttendancePage
      sessionIdOverride={searchParams.get('sessionId') || ''}
    />
  );
}
