import institutionLogo from '../../../image.png';
import { cn } from '@/lib/utils';

interface InstitutionLogoProps {
  className?: string;
}

export function InstitutionLogo({ className }: InstitutionLogoProps) {
  return (
    <img
      src={institutionLogo}
      alt="Sagar Institute of Research and Technology logo"
      className={cn('shrink-0 object-contain', className)}
    />
  );
}
