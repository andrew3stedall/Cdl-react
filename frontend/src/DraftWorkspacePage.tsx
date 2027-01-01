import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Clock3, RotateCw, ShieldCheck, Users } from 'lucide-react';

import { Button } from './components/ui/button';
import { PageHero } from './components/ui/page-hero';
import { StatusCard } from './components/ui/status-card';
import type { ThemePreset } from './contracts';
import { invalidateData } from './data-freshness';
import './draft-workspace-page.css';

type DraftMode = 'random_repeat' | 'snake' | 'manual';
interface DraftTeam { id: string; name: string }
interface DraftPlayer { id: string; name: string; position: string; cost: number | null }
interface DraftPick {
  pick_number: number; round_number: number; team_id: string; team_name: string;
  player_id: string; player_name: string; source: string; picked_at: string;
  seconds_taken: number | null;
}
interface DraftRoom {
  id: string; status: string; mode: DraftMode; rounds: number;
  my_team_id?: string | null; can_commission?: boolean;
  pick_number: number | null; current_team_id: string | null; current_team_name: string | null;
  clock_enabled: boolean; pick_seconds: number | null; clock_started_at: string | null;
  clock_deadline_at: string | null; picks: DraftPick[]; available_players: DraftPlayer[];
  my_queue: string[]; events: Array<{ id: string; type: string; team_id: string | null; details?: Record<string, unknown> }>;
}

interface DraftAvailability {
  blocked_by_active_ownerships: boolean;
}

interface DraftWorkspacePageProps {
  preset: ThemePreset;
  teamId?: string | null;
  canCommission?: boolean;
  onNavigate?: (href: string) => void;
  apiBase?: string;
}

async function request<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${base}/live-draft${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: string } | null;
    throw new Error(body?.detail ?? `Draft request failed (${response.status}).`);
  }
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') invalidateData(['global']);
  return response.json() as Promise<T>;
}

const POSITION_FILTERS = ['All', 'GKP', 'DEF', 'MID', 'FWD'];

function normalisePosition(position: string): string {
  const value = position.trim().toUpperCase();
  return value === 'GK' ? 'GKP' : value;
}

export function DraftWorkspacePage({ preset, teamId = null, canCommission = false, onNavigate, apiBase = '/api' }: DraftWorkspacePageProps) {
  const [room, setRoom] = useState<DraftRoom | null>(null);
  const [draftAvailability, setDraftAvailability] = useState<DraftAvailability | null>(null);
  const [teams, setTeams] = useState<DraftTeam[]>([]);
  const [manualOrder, setManualOrder] = useState<string[]>([]);
  const [mode, setMode] = useState<DraftMode>('random_repeat');
  const [clockEnabled, setClockEnabled] = useState(false);
  const [pickSeconds, setPickSeconds] = useState(90);
  const [queue, setQueue] = useState<string[]>([]);
  const [queueDirty, setQueueDirty] = useState(false);
  const queueDirtyRef = useRef(false);
  const [confirmingPlayerId, setConfirmingPlayerId] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [positionFilter, setPositionFilter] = useState('All');
  const [mobilePanel, setMobilePanel] = useState<'players' | 'board'>('players');
  const [error, setError] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadKey, setLoadKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmingAutoPick, setConfirmingAutoPick] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [correctionPick, setCorrectionPick] = useState<number | null>(null);
  const [correctionPlayer, setCorrectionPlayer] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [, setClockTick] = useState(0);

  const markQueueDirty = useCallback((dirty: boolean) => {
    queueDirtyRef.current = dirty;
    setQueueDirty(dirty);
  }, []);

  /* The room is polled, so a queue the manager is still editing must win over
     the saved one. Players drafted meanwhile are dropped from it. */
  const syncQueue = useCallback((state: DraftRoom | null) => {
    if (!queueDirtyRef.current) {
      setQueue(state?.my_queue ?? []);
      return;
    }
    const available = new Set((state?.available_players ?? []).map((player) => player.id));
    setQueue((current) => current.filter((id) => available.has(id)));
  }, []);

  const refresh = useCallback(async () => {
    const [state, availability] = await Promise.all([
      request<DraftRoom | null>(apiBase, ''),
      request<DraftAvailability>(apiBase, '/availability').catch(() => null),
    ]);
    setRoom(state);
    setDraftAvailability(availability);
    syncQueue(state);
  }, [apiBase, syncQueue]);

  useEffect(() => {
    let alive = true;
    let loaded = false;
    const load = async () => {
      try {
        const [state, teamRows, availability] = await Promise.all([
          request<DraftRoom | null>(apiBase, ''),
          request<DraftTeam[]>(apiBase, '/teams'),
          request<DraftAvailability>(apiBase, '/availability').catch(() => null),
        ]);
        if (!alive) return;
        setRoom(state);
        setTeams(teamRows);
        setDraftAvailability(availability);
        setManualOrder(teamRows.map((team) => team.id));
        syncQueue(state);
        loaded = true;
        setLoadState('ready');
        setError(null);
      } catch (cause) {
        if (!alive) return;
        setLoadState('error');
        setError(cause instanceof Error ? cause.message : 'Try again shortly.');
      }
    };
    void load();
    const timer = window.setInterval(() => { void (loaded ? refresh().catch(() => undefined) : load()); }, 5000);
    const clockTimer = window.setInterval(() => setClockTick((tick) => tick + 1), 1000);
    return () => { alive = false; window.clearInterval(timer); window.clearInterval(clockTimer); };
  }, [apiBase, loadKey, refresh, syncQueue]);

  const run = async (path: string, body?: unknown, method = 'POST', onSaved?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await request(apiBase, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      onSaved?.();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Draft action failed.');
    } finally {
      setBusy(false);
    }
  };

  const refreshNow = async () => {
    if (loadState !== 'ready') {
      setLoadState('loading');
      setLoadKey((key) => key + 1);
      return;
    }
    setRefreshing(true);
    setError(null);
    try {
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Draft room could not be refreshed.');
    } finally {
      setRefreshing(false);
    }
  };

  const toggleQueued = (playerId: string) => {
    setQueue((current) => current.includes(playerId) ? current.filter((id) => id !== playerId) : [...current, playerId]);
    markQueueDirty(true);
  };

  const pick = (playerId: string) => {
    if (!room?.current_team_id) return;
    const payload = { player_id: playerId, idempotency_key: crypto.randomUUID() };
    const path = commissionerAllowed && room.current_team_id !== activeTeamId
      ? `/commissioner-pick/${encodeURIComponent(room.current_team_id)}`
      : '/pick';
    void run(path, payload, 'POST', () => setConfirmingPlayerId(null));
  };

  const filteredPlayers = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (room?.available_players ?? []).filter((player) =>
      (positionFilter === 'All' || normalisePosition(player.position) === positionFilter)
      && (!needle || `${player.name} ${player.position}`.toLowerCase().includes(needle)));
  }, [filter, positionFilter, room?.available_players]);

  const reorder = (index: number, direction: -1 | 1) => {
    setManualOrder((current) => {
      const next = [...current];
      const target = index + direction;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const currentClock = room?.clock_deadline_at
    ? Math.max(0, Math.ceil((new Date(room.clock_deadline_at).getTime() - Date.now()) / 1000))
    : null;
  const activeTeamId = room?.my_team_id ?? teamId;
  const commissionerAllowed = room?.can_commission ?? canCommission;
  const isMyTurn = Boolean(room?.status === 'active' && activeTeamId && room.current_team_id === activeTeamId);
  const canCompleteDraft = Boolean(room && teams.length > 0 && room.picks.length === room.rounds * teams.length);
  const canCorrectPicks = room?.status === 'active' || room?.status === 'paused';
  const isOnClock = Boolean(room?.status === 'active' && (room.current_team_id === activeTeamId || commissionerAllowed));
  const pickErrorInline = isOnClock && filteredPlayers.slice(0, 300).some((player) => player.id === confirmingPlayerId);
  /* Tied to the pick it was opened for, so it cannot carry over to a later turn. */
  const autoPickArmed = confirmingAutoPick !== null && confirmingAutoPick === room?.pick_number;

  return (
    <main aria-labelledby="live-draft-title" className="feature-screen draft-workspace" data-theme-preset={preset.name}>
      <PageHero
        title="Live draft"
        titleId="live-draft-title"
        actionsLabel="Draft actions"
        onNavigate={onNavigate}
        actions={<Button variant="secondary" disabled={refreshing} onClick={() => void refreshNow()} aria-label="Refresh draft room">
          <RotateCw size={16} /> Refresh
        </Button>}
      />

      {loadState === 'error' && <StatusCard detail={error ?? undefined} onRetry={() => void refreshNow()} title="Draft room could not be loaded." />}
      {loadState === 'loading' && <div aria-label="Loading draft room" className="draft-workspace__loading" role="status"><span /><span /><span /></div>}
      {loadState === 'ready' && error && !pickErrorInline && <p className="draft-workspace__error" role="alert">{error}</p>}
      {loadState === 'ready' && !room && commissionerAllowed && draftAvailability?.blocked_by_active_ownerships === true && (
        <p className="draft-workspace__availability" role="status">
          {draftAvailability.blocked_by_active_ownerships
            ? 'This season already has active squad ownerships. Starting another draft is disabled to protect them. A new draft can start after a different league season is set up.'
            : 'A new draft cannot be started for this season.'}
        </p>
      )}
      {loadState === 'ready' && !room && commissionerAllowed && draftAvailability === null && (
        <p className="draft-workspace__availability" role="status">Draft availability is being checked. Use Refresh to check again if this message remains.</p>
      )}
      {loadState === 'ready' && !room && commissionerAllowed && draftAvailability?.blocked_by_active_ownerships === false && (
        <section className="draft-workspace__setup" aria-labelledby="draft-setup-title">
          <h2 id="draft-setup-title">Set up the draft</h2>
          <div className="draft-workspace__controls">
            <label>Order mode
              <select value={mode} onChange={(event) => setMode(event.target.value as DraftMode)}>
                <option value="random_repeat">Random repeated</option>
                <option value="snake">Snake</option>
                <option value="manual">Manual</option>
              </select>
            </label>
            <label className="draft-workspace__check">
              <input type="checkbox" checked={clockEnabled} onChange={(event) => setClockEnabled(event.target.checked)} />
              Enable pick clock
            </label>
            {clockEnabled && <label>Seconds per pick
              <input type="number" min={10} max={3600} value={pickSeconds} onChange={(event) => setPickSeconds(Number(event.target.value))} />
            </label>}
          </div>
          {mode === 'manual' && <ol className="draft-workspace__manual-order" aria-label="Manual draft order">
            {manualOrder.map((id, index) => {
              const teamName = teams.find((team) => team.id === id)?.name ?? id;
              return <li key={id}>
                <span>{teamName}</span>
                <Button variant="secondary" aria-label={`Move ${teamName} up`} disabled={index === 0} onClick={() => reorder(index, -1)}><ArrowUp size={14} /></Button>
                <Button variant="secondary" aria-label={`Move ${teamName} down`} disabled={index === manualOrder.length - 1} onClick={() => reorder(index, 1)}><ArrowDown size={14} /></Button>
              </li>;
            })}
          </ol>}
          <Button disabled={busy || teams.length === 0} onClick={() => void run('', {
            mode, rounds: 20, clock_enabled: clockEnabled, pick_seconds: clockEnabled ? pickSeconds : null,
            manual_team_order: mode === 'manual' ? manualOrder : null,
          })}>Create draft room</Button>
        </section>
      )}
      {loadState === 'ready' && !room && !commissionerAllowed && <p className="draft-workspace__empty">The commissioner has not created a draft room.</p>}

      {room && <>
        <section className={`draft-workspace__turn${isMyTurn ? ' draft-workspace__turn--mine' : ''}`} aria-label="Current pick">
          <div className="draft-workspace__turn-icon"><Users size={20} /></div>
          <div><span className="draft-workspace__eyebrow">{room.status === 'active' ? `${isMyTurn ? 'Your pick' : 'On the clock'} · Pick ${room.pick_number}` : room.status}</span>
            <h2>{room.current_team_name ?? (room.status === 'complete' ? 'Draft complete' : 'Draft paused')}</h2>
          </div>
          {room.clock_enabled && room.status === 'active' && <div aria-label="Pick clock" className={`draft-workspace__clock${currentClock !== null && currentClock <= 10 ? ' draft-workspace__clock--urgent' : ''}`} role="timer">
            <Clock3 size={17} /><span>{currentClock === null ? '—' : `${currentClock}s`}</span>
          </div>}
          {commissionerAllowed && <div className="draft-workspace__admin">
            {room.status === 'setup' && <Button disabled={busy} onClick={() => void run('/control/start')}>Start</Button>}
            {room.status === 'active' && <Button variant="secondary" disabled={busy} onClick={() => void run('/control/pause')}>Pause</Button>}
            {room.status === 'paused' && <Button disabled={busy} onClick={() => void run('/control/resume')}>Resume</Button>}
            {canCompleteDraft && room.status !== 'complete' && room.status !== 'setup' && <Button variant="secondary" disabled={busy} onClick={() => void run('/control/complete')}>Complete</Button>}
            <span><ShieldCheck size={15} /> Commissioner</span>
          </div>}
        </section>

        <div aria-label="Draft view" className="draft-workspace__panels cdl-tabs" role="group">
          <Button aria-pressed={mobilePanel === 'players'} onClick={() => setMobilePanel('players')} variant="secondary">Players</Button>
          <Button aria-pressed={mobilePanel === 'board'} onClick={() => setMobilePanel('board')} variant="secondary">Draft board · {room.picks.length}</Button>
        </div>

        <div className="draft-workspace__grid" data-panel={mobilePanel}>
          <section className="draft-workspace__pool">
            <div className="draft-workspace__section-title"><h2>Available players</h2><span>{filteredPlayers.length}</span></div>
            <label className="draft-workspace__search"><span className="sr-only">Find a player</span><input placeholder="Search players" type="search" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
            <div aria-label="Position" className="draft-workspace__positions" role="group">
              {POSITION_FILTERS.map((position) => <Button aria-pressed={positionFilter === position} key={position} onClick={() => setPositionFilter(position)} variant="secondary">{position}</Button>)}
            </div>
            {activeTeamId && <div className="draft-workspace__queue">
              <span role="status">{queueDirty ? 'Unsaved queue' : 'Queue saved'} · {queue.length}</span>
              {queueDirty && <Button disabled={busy} onClick={() => void run('/queue', { player_ids: queue }, 'PUT', () => markQueueDirty(false))}>Save queue</Button>}
              {isMyTurn && (autoPickArmed ? <>
                <Button autoFocus disabled={busy || queueDirty || queue.length === 0} onClick={() => void run('/auto-pick', { idempotency_key: crypto.randomUUID() }, 'POST', () => setConfirmingAutoPick(null))}>{busy ? 'Picking…' : 'Confirm auto-pick'}</Button>
                <Button disabled={busy} variant="ghost" onClick={() => setConfirmingAutoPick(null)}>Cancel</Button>
              </> : <Button variant="secondary" disabled={busy || queueDirty || queue.length === 0} onClick={() => setConfirmingAutoPick(room.pick_number)}>Auto-pick</Button>)}
            </div>}
            <div className="draft-workspace__player-list">
              {filteredPlayers.slice(0, 300).map((player) => {
                return <article key={player.id} className="draft-workspace__player">
                  <div><strong>{player.name}</strong><span><b className={`draft-workspace__position draft-workspace__position--${normalisePosition(player.position).toLowerCase()}`}>{player.position}</b> · {player.cost == null ? 'Cost unavailable' : `£${(player.cost / 10).toFixed(1)}m`}</span></div>
                  <div className="draft-workspace__player-actions">
                    <Button variant="secondary" aria-label={queue.includes(player.id) ? `Queued ${queue.indexOf(player.id) + 1}: ${player.name}` : `Queue ${player.name}`} aria-pressed={queue.includes(player.id)} onClick={() => toggleQueued(player.id)}>
                      {queue.includes(player.id) ? `Queued ${queue.indexOf(player.id) + 1}` : 'Queue'}
                    </Button>
                    {isOnClock && confirmingPlayerId === player.id ? <>
                      <Button aria-label={busy ? undefined : `Confirm pick: ${player.name}`} autoFocus disabled={busy} onClick={() => pick(player.id)}>{busy ? 'Picking…' : 'Confirm pick'}</Button>
                      <Button disabled={busy} variant="ghost" onClick={() => setConfirmingPlayerId(null)}>Cancel</Button>
                    </> : <Button variant={isOnClock ? 'primary' : 'secondary'} aria-label={commissionerAllowed && room.current_team_id !== activeTeamId ? `Pick ${player.name} for team` : `Pick ${player.name}`} disabled={busy || !isOnClock || room.current_team_id == null} onClick={() => { setError(null); setConfirmingPlayerId(player.id); }}>
                      {commissionerAllowed && room.current_team_id !== activeTeamId ? 'Pick for team' : 'Pick'}
                    </Button>}
                  </div>
                  {error && isOnClock && confirmingPlayerId === player.id && <p className="draft-workspace__error draft-workspace__pick-error" role="alert">{error}</p>}
                </article>;
              })}
              {filteredPlayers.length === 0 && <p className="draft-workspace__empty">No available players match.</p>}
            </div>
          </section>

          <aside className="draft-workspace__board">
            <div className="draft-workspace__section-title"><h2>Draft board</h2><span>{room.picks.length}</span></div>
            {room.picks.length === 0 ? <p className="draft-workspace__empty">Picks will appear here as the draft progresses.</p> :
              <ol className="draft-workspace__picks">{room.picks.map((pick) => <li key={pick.pick_number}>
                <span className="draft-workspace__pick-number">{pick.pick_number}</span>
                <div><strong>{pick.player_name}</strong><span>{pick.team_name} · Round {pick.round_number}</span></div>
                {(pick.source === 'commissioner_on_behalf' || pick.source === 'commissioner_correction') && <span className="draft-workspace__badge">{pick.source === 'commissioner_correction' ? 'Corrected' : 'Commissioner'}</span>}
                {commissionerAllowed && canCorrectPicks && <Button variant="ghost" onClick={() => {
                  setCorrectionPick(correctionPick === pick.pick_number ? null : pick.pick_number);
                  setCorrectionPlayer('');
                  setCorrectionReason('');
                }}>Correct</Button>}
                {commissionerAllowed && canCorrectPicks && correctionPick === pick.pick_number && <div className="draft-workspace__correction">
                  <label>Replacement player
                    <select value={correctionPlayer} onChange={(event) => setCorrectionPlayer(event.target.value)}>
                      <option value="">Choose a player</option>
                      {room.available_players.map((player) => <option key={player.id} value={player.id}>{player.name} · {player.position}</option>)}
                    </select>
                  </label>
                  <label>Reason
                    <input value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} minLength={5} maxLength={512} />
                  </label>
                  <Button disabled={busy || !correctionPlayer || correctionReason.trim().length < 5} onClick={() => void run(`/correction/${pick.pick_number}`, { player_id: correctionPlayer, reason: correctionReason })}>Save correction</Button>
                </div>}
              </li>)}</ol>}
            {room.events.length > 0 && <h3>Recent activity</h3>}
            <ul className="draft-workspace__events">{room.events.slice(0, 8).map((event) => <li key={event.id}>{event.type.replaceAll('_', ' ')}</li>)}</ul>
          </aside>
        </div>
      </>}
    </main>
  );
}

export default DraftWorkspacePage;
