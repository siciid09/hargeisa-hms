import { Icon } from '@/components/ui/icon';

export function MetricCard({
  icon,
  tone,
  label,
  value,
  note,
  loading = false,
}: {
  icon: string;
  tone: string;
  label: string;
  value: number | null;
  note: string;
  loading?: boolean;
}) {
  return <article className="metric-card">
    <div className="metric-top">
      <div className={`metric-icon ${tone}`}><Icon name={icon} size={19}/></div>
      <span className="metric-menu" aria-hidden="true">···</span>
    </div>
    <div className="metric-value">{loading ? <span className="metric-skeleton" aria-label="Loading"/> : value === null ? '—' : value.toLocaleString('en')}</div>
    <div className="metric-label">{label}</div>
    <div className="metric-note"><span className="note-dot"/>{loading ? 'Loading current data' : note}</div>
  </article>;
}

export function metricNote(value: number | null | undefined, loading: boolean, error: string) {
  if (error) return 'Data unavailable';
  if (loading && value === undefined) return 'Loading current data';
  if (value === null) return 'Access not granted';
  if (typeof value === 'number') return value === 0 ? 'No records yet' : 'Current organization total';
  return 'Waiting for data';
}
