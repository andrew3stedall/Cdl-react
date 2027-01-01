import { CircleAlert, RefreshCw } from 'lucide-react';

import { Button } from './button';
import { Card } from './card';
import './status-card.css';

interface StatusCardProps {
  className?: string;
  detail?: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  title: string;
}

/** Shared failed-read message with an optional retry control. */
export function StatusCard({ className = '', detail, onRetry, retryLabel = 'Retry', retrying = false, title }: StatusCardProps) {
  return (
    <Card className={`ui-status-card ${className}`.trim()} role="alert">
      <CircleAlert aria-hidden="true" size={18} />
      <div><strong>{title}</strong>{detail ? <p>{detail}</p> : null}</div>
      {onRetry ? (
        <Button disabled={retrying} onClick={onRetry} type="button" variant="secondary">
          <RefreshCw aria-hidden="true" size={16} />{retrying ? 'Retrying…' : retryLabel}
        </Button>
      ) : null}
    </Card>
  );
}
