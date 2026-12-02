import { LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { EmptyState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/Button';

interface ModuleWorkspacePageProps {
  title: string;
  description: string;
  phaseLabel: string;
  icon: LucideIcon;
}

export function ModuleWorkspacePage({
  title,
  description,
  phaseLabel,
  icon,
}: ModuleWorkspacePageProps) {
  const navigate = useNavigate();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>

      <EmptyState
        icon={icon}
        title={`${title} (${phaseLabel})`}
        description={`This module's backend models, APIs, and interactive workflows will be implemented in ${phaseLabel}.`}
        action={
          <Button variant="outline" onClick={() => navigate('/')}>
            Return to Dashboard
          </Button>
        }
      />
    </div>
  );
}
