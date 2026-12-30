import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { Button } from './components/ui/button';
import { Card } from './components/ui/card';
import { PageHero } from './components/ui/page-hero';
import { useModalLifecycle } from './components/ui/sheet';
import { Select } from './components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table';
import { SortableTableHead, useSortedRows } from './components/ui/sortable-table';
import type {
  DashboardClient,
  DashboardConfig,
  DashboardDrilldownResponse,
  DashboardFilterValue,
  DashboardWidgetDefinition,
  WidgetQueryResponse,
} from './dashboard-api';
import { HttpDashboardClient } from './dashboard-api';
import './dashboard.css';

const defaultDashboardClient = new HttpDashboardClient();

interface AnalyticsDashboardPageProps {
  dashboardClient?: DashboardClient;
  onNavigate?: (href: string) => void;
}

export function AnalyticsDashboardPage({
  dashboardClient = defaultDashboardClient,
  onNavigate,
}: AnalyticsDashboardPageProps) {
  const [config, setConfig] = useState<DashboardConfig | null>(null);
  const [queries, setQueries] = useState<Record<string, WidgetQueryResponse>>({});
  const [filters, setFilters] = useState<DashboardFilterValue[]>([]);
  const [drilldown, setDrilldown] = useState<DashboardDrilldownResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [reloadRequest, setReloadRequest] = useState(0);
  const configRef = useRef<DashboardConfig | null>(null);
  const filtersRef = useRef<DashboardFilterValue[]>([]);

  useEffect(() => {
    let isActive = true;

    async function loadDashboard() {
      setStatus('loading');
      try {
        let nextConfig = configRef.current;
        let activeFilters = filtersRef.current;

        if (!nextConfig) {
          nextConfig = await dashboardClient.getConfig();
          if (!isActive) return;

          activeFilters = nextConfig.filters
            .filter((filter) => filter.defaultValue)
            .map((filter) => ({ filterId: filter.id, value: filter.defaultValue ?? '' }));

          configRef.current = nextConfig;
          filtersRef.current = activeFilters;
          setConfig(nextConfig);
          setFilters(activeFilters);
        }

        const responses = await Promise.all(
          nextConfig.widgets.map((widget) => dashboardClient.queryWidget(widget.id, activeFilters)),
        );

        if (isActive) {
          setQueries(Object.fromEntries(responses.map((response) => [response.widgetId, response])));
          setStatus('loaded');
        }
      } catch {
        if (isActive) {
          setStatus('error');
        }
      }
    }

    void loadDashboard();

    return () => {
      isActive = false;
    };
  }, [dashboardClient, reloadRequest]);

  const visibleFilters = useMemo(
    () => config?.filters.filter((filter) => filter.scope === 'global') ?? [],
    [config],
  );

  const updateFilter = async (filterId: string, value: string) => {
    const nextFilters = filters.map((filter) =>
      filter.filterId === filterId ? { ...filter, value } : filter,
    );
    if (!nextFilters.some((filter) => filter.filterId === filterId)) {
      nextFilters.push({ filterId, value });
    }
    filtersRef.current = nextFilters;
    setFilters(nextFilters);

    if (!config) return;

    setStatus('loading');
    try {
      const responses = await Promise.all(
        config.widgets.map((widget) => dashboardClient.queryWidget(widget.id, nextFilters)),
      );
      setQueries(Object.fromEntries(responses.map((response) => [response.widgetId, response])));
      setStatus('loaded');
    } catch {
      setStatus('error');
    }
  };

  const openDrilldown = async (widget: DashboardWidgetDefinition, pointKey: string | null) => {
    if (!pointKey || !widget.supportsDrilldown) return;
    setDrilldown(await dashboardClient.drilldown(widget.id, pointKey, filters));
  };

  return (
    <main aria-labelledby="dashboard-title" className="feature-screen analytics-dashboard">
      <PageHero actions={null} actionsLabel="Page actions" onNavigate={onNavigate} title="Analytics" titleId="dashboard-title" />

      {status === 'loading' ? <p role="status">Loading dashboard data</p> : null}
      {status === 'error' ? (
        <div role="alert">
          <p>Unable to load analytics dashboard data from the API.</p>
          <Button onClick={() => setReloadRequest((request) => request + 1)} type="button">
            Retry dashboard
          </Button>
        </div>
      ) : null}

      {config ? (
        <>
          <aside aria-label="Dashboard filters" className="dashboard-filters">
            {visibleFilters.map((filter) => (
              <Select
                key={filter.id}
                label={filter.label}
                onChange={(event) => {
                  void updateFilter(filter.id, event.target.value);
                }}
                options={filter.options.map((option) => ({ label: option, value: option }))}
                value={filters.find((value) => value.filterId === filter.id)?.value ?? ''}
              />
            ))}
          </aside>

          <section aria-label="Dashboard widgets" className="dashboard-widget-grid">
            {config.widgets.map((widget) => (
              <DashboardWidget
                key={widget.id}
                onDrilldown={(pointKey) => {
                  void openDrilldown(widget, pointKey);
                }}
                query={queries[widget.id]}
                widget={widget}
              />
            ))}
          </section>
        </>
      ) : null}

      {drilldown ? (
        <DrilldownDialog onClose={() => setDrilldown(null)}>
          <header>
            <h2>{drilldown.title}</h2>
            <Button onClick={() => setDrilldown(null)} type="button" variant="ghost">
              Close
            </Button>
          </header>
          <DataTable columns={drilldown.columns} rows={drilldown.rows} />
        </DrilldownDialog>
      ) : null}
    </main>
  );
}

function DrilldownDialog({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const dialogRef = useRef<HTMLElement>(null);
  useModalLifecycle(dialogRef, true, onClose);
  return <section aria-label="Drill-down dialog" aria-modal="true" className="dashboard-drilldown" ref={dialogRef} role="dialog" tabIndex={-1}>{children}</section>;
}

function DashboardWidget({
  onDrilldown,
  query,
  widget,
}: {
  onDrilldown: (pointKey: string | null) => void;
  query?: WidgetQueryResponse;
  widget: DashboardWidgetDefinition;
}) {
  return (
    <Card className="dashboard-widget-card">
      <header>
        <h2>{widget.title}</h2>
      </header>

      {!query ? <p role="status">Loading widget data</p> : null}
      {query?.validationIssues.length ? (
        <ul role="alert">
          {query.validationIssues.map((issue) => (
            <li key={issue.field}>{issue.message}</li>
          ))}
        </ul>
      ) : null}
      {query?.empty ? <p>No data matches the current filters.</p> : null}

      {query && !query.empty && widget.chartType !== 'table' ? (
        <AccessibleChart query={query} onDrilldown={onDrilldown} />
      ) : null}
      {query && !query.empty && widget.chartType === 'table' ? <DataTable columns={query.columns} rows={query.rows} /> : null}
    </Card>
  );
}

function AccessibleChart({
  onDrilldown,
  query,
}: {
  onDrilldown: (pointKey: string | null) => void;
  query: WidgetQueryResponse;
}) {
  const max = Math.max(
    ...query.series.flatMap((series) => series.points.map((point) => point.value)),
    1,
  );

  return (
    <div aria-label={`${query.title} chart`} className="dashboard-chart" role="group">
      {query.series.flatMap((series) =>
        series.points.map((point) => (
          <button
            className="dashboard-chart-bar"
            key={`${series.metricId}-${point.label}`}
            onClick={() => onDrilldown(point.drilldownKey)}
            style={{ '--bar-size': `${Math.max((point.value / max) * 100, 5)}%` } as CSSProperties}
            type="button"
          >
            <span>{point.label}</span>
            <strong>{formatNumber(point.value)}</strong>
          </button>
        )),
      )}
    </div>
  );
}

function DataTable({
  columns,
  rows,
}: {
  columns: WidgetQueryResponse['columns'];
  rows: WidgetQueryResponse['rows'];
}) {
  const { direction, onSort, sortColumn, sortedRows } = useSortedRows(rows, (row, column) => row.cells[column]);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {columns.map((column) => (
            <TableHead className={`dashboard-table__head dashboard-table__head--${column.align}`} key={column.id}>
              <SortableTableHead column={column.id} direction={direction} onSort={onSort} sortColumn={sortColumn}>{column.label}</SortableTableHead>
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {sortedRows.map((row, rowIndex) => (
          <TableRow key={rowIndex}>
            {columns.map((column) => (
              <TableCell className={`dashboard-table__cell dashboard-table__cell--${column.align}`} key={column.id}>{row.cells[column.id]}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function formatNumber(value: number): string {
  if (value > 0 && value < 1) {
    return `${Math.round(value * 100)}%`;
  }

  return String(value);
}
