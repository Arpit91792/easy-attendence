import { FormEvent, type ReactNode, useEffect, useState } from 'react';
import axios from 'axios';
import { CalendarDays, CheckCircle2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { api } from '@/lib/api';
import { InstitutionClass } from '@/lib/institutionalTypes';

type Period = 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR' | 'CUSTOM';

interface DailySummary {
  presentCount: number;
  absentCount: number;
  totalCount: number;
  presentPercentage: number | null;
  absentPercentage: number | null;
}

interface AppliedFilters {
  startDate: string;
  endDate: string;
  classId: string;
}

function localDateValue(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function periodRange(period: Period) {
  const today = new Date();
  const endDate = localDateValue(today);
  if (period === 'TODAY') return { startDate: endDate, endDate };
  if (period === 'WEEK') {
    const start = new Date(today);
    start.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    return { startDate: localDateValue(start), endDate };
  }
  if (period === 'MONTH') {
    return { startDate: localDateValue(new Date(today.getFullYear(), today.getMonth(), 1)), endDate };
  }
  return { startDate: localDateValue(new Date(today.getFullYear(), 0, 1)), endDate };
}

function requestError(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || fallback
    : fallback;
}

export function AttendancePage() {
  const [classes, setClasses] = useState<InstitutionClass[]>([]);
  const [selectedClassId, setSelectedClassId] = useState('');
  const [period, setPeriod] = useState<Period>('TODAY');
  const [customFrom, setCustomFrom] = useState(localDateValue());
  const [customTo, setCustomTo] = useState(localDateValue());
  const [filters, setFilters] = useState<AppliedFilters>(() => ({
    ...periodRange('TODAY'),
    classId: '',
  }));
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [loadingRatio, setLoadingRatio] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get<{ classes: InstitutionClass[] }>('/classes')
      .then(({ data }) => {
        if (active) setClasses(data.classes);
      })
      .catch((loadError) => {
        if (active) setError(requestError(loadError, 'Unable to load classes.'));
      })
      .finally(() => {
        if (active) setLoadingClasses(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingRatio(true);
    setError('');
    api.get<{ summary: DailySummary }>('/attendance/daily', {
      params: {
        startDate: filters.startDate,
        endDate: filters.endDate,
        ...(filters.classId ? { classId: filters.classId } : {}),
      },
    })
      .then(({ data }) => {
        if (active) setSummary(data.summary);
      })
      .catch((loadError) => {
        if (active) setError(requestError(loadError, 'Unable to load attendance ratio.'));
      })
      .finally(() => {
        if (active) setLoadingRatio(false);
      });
    return () => {
      active = false;
    };
  }, [filters]);

  const showRatio = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (period === 'CUSTOM') {
      if (!customFrom || !customTo || customFrom > customTo) {
        setError('Choose a valid custom date range.');
        return;
      }
      setFilters({ startDate: customFrom, endDate: customTo, classId: selectedClassId });
      return;
    }
    setFilters({ ...periodRange(period), classId: selectedClassId });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Attendance ratio</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Present and absent ratios from finalized MongoDB attendance sessions.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-primary" />
            Attendance filters
          </CardTitle>
          <CardDescription>Select a class and period, then show its attendance ratio.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={showRatio} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <label className="space-y-1.5 text-sm font-medium">
              Class
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={selectedClassId}
                onChange={(event) => setSelectedClassId(event.target.value)}
                disabled={loadingClasses}
              >
                <option value="">All classes</option>
                {classes.map((classRecord) => (
                  <option value={classRecord.id} key={classRecord.id}>
                    {classRecord.branch} · Section {classRecord.section}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              Period
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={period}
                onChange={(event) => setPeriod(event.target.value as Period)}
              >
                <option value="TODAY">Today</option>
                <option value="WEEK">This week</option>
                <option value="MONTH">This month</option>
                <option value="YEAR">This year</option>
                <option value="CUSTOM">Custom dates</option>
              </select>
            </label>
            {period === 'CUSTOM' ? (
              <>
                <label className="space-y-1.5 text-sm font-medium">
                  From
                  <Input type="date" max={localDateValue()} value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} />
                </label>
                <label className="space-y-1.5 text-sm font-medium">
                  To
                  <Input type="date" max={localDateValue()} value={customTo} onChange={(event) => setCustomTo(event.target.value)} />
                </label>
              </>
            ) : (
              <div className="hidden xl:block" />
            )}
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={loadingClasses || loadingRatio}>
                {loadingRatio ? 'Loading…' : 'Show ratio'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {summary && (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <RatioCard
              label="Present"
              count={summary.presentCount}
              percentage={summary.presentPercentage}
              icon={<CheckCircle2 className="h-5 w-5" />}
              tone="present"
            />
            <RatioCard
              label="Absent"
              count={summary.absentCount}
              percentage={summary.absentPercentage}
              icon={<XCircle className="h-5 w-5" />}
              tone="absent"
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {summary.totalCount} finalized attendance records · {filters.startDate} to {filters.endDate}
          </p>
          {summary.totalCount === 0 && (
            <p className="text-sm text-muted-foreground">No finalized attendance data for this period.</p>
          )}
        </>
      )}
    </div>
  );
}

function RatioCard({
  label,
  count,
  percentage,
  icon,
  tone,
}: {
  label: string;
  count: number;
  percentage: number | null;
  icon: ReactNode;
  tone: 'present' | 'absent';
}) {
  const color = tone === 'present'
    ? 'text-emerald-600 dark:text-emerald-400'
    : 'text-rose-600 dark:text-rose-400';
  return (
    <Card>
      <CardContent className="flex items-center justify-between p-5">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          <p className={`mt-2 text-3xl font-bold ${color}`}>
            {percentage === null ? '—' : `${percentage}%`}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{count} students</p>
        </div>
        <div className={`rounded-xl bg-muted p-3 ${color}`}>{icon}</div>
      </CardContent>
    </Card>
  );
}
