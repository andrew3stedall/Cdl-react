import { type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowRightLeft,
  CalendarClock,
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  CircleAlert,
  CircleX,
  CirclePlus,
  List,
  LockKeyhole,
  Repeat2,
  Save,
  Shield,
  Trophy,
  WandSparkles,
  X,
} from 'lucide-react';

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Popover, PopoverClose, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover';
import { Toggle } from '@ui-sdk/react/toggle';

import { PlayerPicker } from './components/player/PlayerPicker';
import { Modal, ModalClose, ModalTitle } from './components/ui/modal';
import { StatusCard } from './components/ui/status-card';
import { Button } from './components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table';
import { ChipIcon } from './components/chips/ChipIcon';
import { PageHero, PageHeroControls } from './components/ui/page-hero';
import { SegmentedViewToggle } from './components/ui/segmented-view-toggle';
import { FormDots, PlayerCard, type PlayerCardPlayer, formBand } from './components/player/PlayerCard';
import type { AttackDirection, ThemePreset } from './contracts';
import { availabilityChance, getAvailabilityIssue } from './player-availability';
import {
  HttpSquadClient,
  SquadApiError,
  type SquadApiNextFixture,
  type SquadApiFormGameweek,
  type SquadApiPlayer,
  type SquadApiSummary,
  type SquadClient,
} from './squad-api';
import { toPlayerCardFormHistory } from './player-form';
import {
  HttpTeamSelectionClient,
  TeamSelectionApiError,
  type TeamSelectionChip,
  type TeamSelectionPlayer,
  type TeamSelectionClient,
  type TeamSelectionSlot,
  type TeamSelectionSnapshot,
} from './team-selection-api';
import './squad-page.css';
import './squad-lineup-groups.css';
import { PlayerProfilePage, SubstitutionReviewDrawer } from './PlayerProfilePage';
import { invalidateData, subscribeDataFreshness } from './data-freshness';

interface SquadPageProps {
  attackDirection?: AttackDirection;
  onNavigate?: (href: string) => void;
  preset: ThemePreset;
  teamSelectionClient?: TeamSelectionClient;
  squadClient?: SquadClient;
}

type SquadView = 'pitch' | 'list';
type DrawerMode = 'compare' | 'trade' | 'profile' | 'substitution' | null;
type PlayerStatus = 'owned' | 'available' | 'interested' | 'trade_target';
type BenchSlotOrder = 0 | 1 | 2 | 3 | 4;

const DAY_MS = 86_400_000;

export interface SubstitutionOption {
  target: TeamSelectionPlayer;
  benchOrders: BenchSlotOrder[];
  defaultBenchOrder: BenchSlotOrder | null;
}

interface TeamRef {
  id: string;
  name: string;
  shortName: string;
  fplCode?: number | null;
}

interface PlayerView {
  id: string;
  displayName: string;
  position: string;
  team: string;
  status: PlayerStatus;
  points: number | null;
  form: number | null;
  value: number | null;
  selectedByPercent: number | null;
  draftTeam: TeamRef | null;
  xg: number | null;
  xa: number | null;
  nextOpponent: string | null;
  nextFixtureIsHome: boolean | null;
  nextFixtureDifficulty: number | null;
  nextFixtureKickoff: string | null;
  availability: string | null;
  availabilityNews: string | null;
  chanceOfPlaying: number | null;
  nextFixtures: SquadApiNextFixture[];
  formHistory: SquadApiFormGameweek[];
  slot?: TeamSelectionSlot;
  slotOrder?: number;
  captain?: boolean;
  viceCaptain?: boolean;
}

interface PlayerApiResponse {
  id: string;
  display_name: string;
  position: string;
  epl_team: { id?: string; name: string; short_name?: string | null; fpl_code?: number | null };
  draft_team?: { id: string; name: string; short_name?: string | null } | null;
  status: PlayerStatus;
  points: number;
  form?: number | null;
  value: number;
  selected_by_percent?: number | null;
  xg?: number | null;
  xa?: number | null;
  expected_goals?: number | null;
  expected_assists?: number | null;
  next_opponent?: string | null;
  availability?: string | null;
  availability_status?: string | null;
  availability_news?: string | null;
  chance_of_playing_next_round?: number | null;
  next_fixture?: {
    fixture_id?: string | number;
    gameweek?: { id: string; name: string; number: number; deadline_at?: string | null } | null;
    opponent: { id: string; name: string; short_name?: string | null };
    difficulty?: number | null;
    is_home: boolean;
    kickoff_at?: string | null;
  } | null;
  next_fixtures?: Array<{
    fixture_id: string | number;
    gameweek?: { id: string; name: string; number: number; deadline_at?: string | null } | null;
    opponent: { id: string; name: string; short_name?: string | null };
    difficulty?: number | null;
    is_home: boolean;
    kickoff_at?: string | null;
  }> | null;
  form_history?: SquadApiFormGameweek[] | null;
}

const pitchPositionOrder = ['FWD', 'MID', 'DEF', 'GKP'];
const defaultTeamSelectionClient = new HttpTeamSelectionClient();
const defaultSquadClient = new HttpSquadClient();
const STARTER_LIMITS: Record<string, readonly [number, number]> = {
  GKP: [1, 1],
  DEF: [3, 5],
  MID: [2, 5],
  FWD: [1, 3],
};
const BENCH_SLOT_ORDERS: BenchSlotOrder[] = [0, 1, 2, 3, 4];
const REQUIRED_CHIPS: TeamSelectionChip[] = [
  { id: 'triple-captain', name: 'Triple Captain', status: 'available' },
  { id: 'dual-captain', name: 'Dual Captain', status: 'available' },
  { id: 'auto-captain', name: 'Auto Captain', status: 'available' },
  { id: 'bench-boost', name: 'Bench Boost', status: 'available' },
  { id: 'best-xi', name: 'Best XI', status: 'available' },
];

function completeChipSet(chips: TeamSelectionChip[]): TeamSelectionChip[] {
  const supplied = new Map(chips.map((chip) => [chip.id, chip]));
  const required = REQUIRED_CHIPS.map((chip) => supplied.get(chip.id) ?? chip);
  const extras = chips.filter((chip) => !REQUIRED_CHIPS.some((requiredChip) => requiredChip.id === chip.id));
  return [...required, ...extras];
}

function normalizeTeamSelection(snapshot: TeamSelectionSnapshot): TeamSelectionSnapshot {
  return { ...snapshot, chips: completeChipSet(snapshot.chips) };
}

function getStoredView(): SquadView {
  try {
    return window.localStorage.getItem('cdl:squad-view') === 'list' ? 'list' : 'pitch';
  } catch {
    return 'pitch';
  }
}

function mapPlayer(player: PlayerApiResponse): PlayerView {
  const nextFixtures = player.next_fixtures?.length
    ? player.next_fixtures
    : player.next_fixture
      ? [player.next_fixture]
      : [];
  const nextFixture = nextFixtures[0] ?? null;
  return {
    id: player.id,
    displayName: player.display_name,
    position: normalizePosition(player.position),
    team: player.epl_team.short_name ?? player.epl_team.name,
    status: player.status,
    points: typeof player.points === 'number' ? player.points : null,
    form: typeof player.form === 'number' ? player.form : null,
    value: typeof player.value === 'number' ? player.value : null,
    selectedByPercent: typeof player.selected_by_percent === 'number' ? player.selected_by_percent : null,
    draftTeam: player.draft_team
      ? {
          id: player.draft_team.id,
          name: player.draft_team.name,
          shortName: player.draft_team.short_name ?? player.draft_team.name,
        }
      : null,
    xg: firstNumber(player.xg, player.expected_goals),
    xa: firstNumber(player.xa, player.expected_assists),
    nextOpponent: nextFixture?.opponent.short_name ?? nextFixture?.opponent.name ?? player.next_opponent ?? null,
    nextFixtureIsHome: nextFixture?.is_home ?? null,
    nextFixtureDifficulty: typeof nextFixture?.difficulty === 'number' ? nextFixture.difficulty : null,
    nextFixtureKickoff: nextFixture?.kickoff_at ?? null,
    availability: player.availability ?? player.availability_status ?? null,
    availabilityNews: player.availability_news ?? null,
    chanceOfPlaying: typeof player.chance_of_playing_next_round === 'number'
      ? player.chance_of_playing_next_round
      : null,
    nextFixtures: nextFixtures.map((fixture) => ({
      fixture_id: String(fixture.fixture_id ?? `fixture-${player.id}-${fixture.opponent.id}`),
      gameweek: fixture.gameweek ?? null,
      opponent: fixture.opponent,
      difficulty: fixture.difficulty ?? null,
      is_home: fixture.is_home,
      kickoff_at: fixture.kickoff_at ?? null,
    })),
    formHistory: player.form_history ?? [],
  };
}

function mapTeamSelectionPlayer(player: TeamSelectionPlayer): PlayerView {
  return {
    id: player.id,
    displayName: player.name,
    position: normalizePosition(player.position),
    team: player.team,
    status: 'owned',
    points: null,
    form: null,
    value: null,
    selectedByPercent: null,
    draftTeam: null,
    xg: null,
    xa: null,
    nextOpponent: null,
    nextFixtureIsHome: null,
    nextFixtureDifficulty: null,
    nextFixtureKickoff: null,
    availability: null,
    availabilityNews: null,
    chanceOfPlaying: null,
    nextFixtures: [],
    formHistory: [],
    slot: player.slot,
    slotOrder: player.slotOrder,
    captain: player.captain,
    viceCaptain: player.viceCaptain,
  };
}

function mergeLineupPlayers(roster: PlayerView[], lineup: TeamSelectionPlayer[] | null): PlayerView[] {
  if (!lineup) return roster;

  const rosterById = new Map(roster.map((player) => [player.id, player]));
  const lineupIds = new Set(lineup.map((player) => player.id));
  const positioned = lineup.map((player) => {
    const existing = rosterById.get(player.id);
    return {
      id: player.id,
      displayName: existing?.displayName ?? player.name,
      position: normalizePosition(existing?.position ?? player.position),
      team: existing?.team ?? player.team,
      status: existing?.status ?? 'owned',
      points: existing?.points ?? null,
      form: existing?.form ?? null,
      value: existing?.value ?? null,
      selectedByPercent: existing?.selectedByPercent ?? null,
      draftTeam: existing?.draftTeam ?? null,
      xg: existing?.xg ?? null,
      xa: existing?.xa ?? null,
      nextOpponent: existing?.nextOpponent ?? null,
      nextFixtureIsHome: existing?.nextFixtureIsHome ?? null,
      nextFixtureDifficulty: existing?.nextFixtureDifficulty ?? null,
      nextFixtureKickoff: existing?.nextFixtureKickoff ?? null,
      availability: existing?.availability ?? null,
      availabilityNews: existing?.availabilityNews ?? null,
      chanceOfPlaying: existing?.chanceOfPlaying ?? null,
      nextFixtures: existing?.nextFixtures ?? [],
      formHistory: existing?.formHistory ?? [],
      slot: player.slot,
      slotOrder: player.slotOrder,
      captain: player.captain,
      viceCaptain: player.viceCaptain,
    } satisfies PlayerView;
  });

  return [...positioned, ...roster.filter((player) => !lineupIds.has(player.id))];
}

export function SquadPage({
  attackDirection = 'up',
  onNavigate,
  preset,
  squadClient = defaultSquadClient,
  teamSelectionClient = defaultTeamSelectionClient,
}: SquadPageProps) {
  const [squadView, setSquadView] = useState<SquadView>(getStoredView);
  const [squadPlayers, setSquadPlayers] = useState<PlayerView[]>([]);
  const [scoutingPool, setScoutingPool] = useState<PlayerView[]>([]);
  const [proposedTradeCount, setProposedTradeCount] = useState(0);
  const [managerTeam, setManagerTeam] = useState<TeamRef>({ id: '', name: 'Current team', shortName: '' });
  const [lineupAvailable, setLineupAvailable] = useState(false);
  const [teamSelection, setTeamSelection] = useState<TeamSelectionSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [lineupDirty, setLineupDirty] = useState(false);
  const [lineupSaving, setLineupSaving] = useState(false);
  const [lineupSaved, setLineupSaved] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [status, setStatus] = useState('Loading squad.');
  const [drawerMode, setDrawerMode] = useState<DrawerMode>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerView | null>(null);
  const [substitutionSource, setSubstitutionSource] = useState<TeamSelectionPlayer | null>(null);
  const [substitutionTargetId, setSubstitutionTargetId] = useState<string | null>(null);
  const [substitutionBenchOrder, setSubstitutionBenchOrder] = useState<BenchSlotOrder | null>(null);
  const [comparePlayers, setComparePlayers] = useState<PlayerView[]>([]);
  const [tradeSource, setTradeSource] = useState<PlayerView | null>(null);
  const [tradeTeamId, setTradeTeamId] = useState('');
  const [tradeOfferPlayers, setTradeOfferPlayers] = useState<PlayerView[]>([]);
  const [tradeRequestedPlayers, setTradeRequestedPlayers] = useState<PlayerView[]>([]);
  const [stagedRemovalIds, setStagedRemovalIds] = useState<Set<string>>(() => new Set());
  const [stagedAdditionIds, setStagedAdditionIds] = useState<Set<string>>(() => new Set());
  const [drawWins, setDrawWins] = useState<PlayerView[]>([]);
  const [changesPanelOpen, setChangesPanelOpen] = useState(false);
  const [changesLoaded, setChangesLoaded] = useState(false);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesError, setChangesError] = useState<string | null>(null);
  const [scoutingLoaded, setScoutingLoaded] = useState(false);
  const [scoutingLoading, setScoutingLoading] = useState(false);
  const [scoutingError, setScoutingError] = useState<string | null>(null);
  const [scoutingRetry, setScoutingRetry] = useState(0);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [changesSaving, setChangesSaving] = useState(false);
  const [changesSaveError, setChangesSaveError] = useState<string | null>(null);
  const [chipPending, setChipPending] = useState(false);
  const [chipStatus, setChipStatus] = useState<{ error: boolean; text: string } | null>(null);
  const [tradeSubmitting, setTradeSubmitting] = useState(false);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const tradeSubmittingRef = useRef(false);
  const openerIdRef = useRef<string | null>(null);
  const savedPlayersRef = useRef<TeamSelectionPlayer[]>([]);
  const hasDraftRef = useRef(false);
  const hasLoadedRef = useRef(false);
  hasDraftRef.current = lineupDirty || stagedAdditionIds.size > 0 || stagedRemovalIds.size > 0;

  const navigateInternally = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!onNavigate) return;
    event.preventDefault();
    onNavigate(href);
  };

  useEffect(() => {
    const unsubscribe = subscribeDataFreshness('squad', ['squad', 'lineup', 'trade', 'interest', 'global'], () => {
      if (hasDraftRef.current) {
        setStatus('Data may be out of date.');
        return;
      }
      setReloadKey((current) => current + 1);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let mounted = true;
    setLoading(!hasLoadedRef.current);
    void Promise.allSettled([
      squadClient.getWorkspace(),
      teamSelectionClient.getTeamSelection(),
    ])
      .then(([workspaceResult, lineupResult]) => {
        if (!mounted) return;
        const workspace = settledValue(workspaceResult);
        const lineup = settledValue(lineupResult);
        const summary = workspace?.summary;
        const normalizedLineup = lineup ? normalizeTeamSelection(lineup) : null;
        if (!summary && !normalizedLineup) throw new Error('Unable to load your squad.');
        const roster = summary?.players.map(mapPlayer)
          ?? normalizedLineup?.players.map(mapTeamSelectionPlayer)
          ?? [];
        const hasLineup = Boolean(normalizedLineup?.players.length);
        savedPlayersRef.current = normalizedLineup?.players ?? [];
        setTeamSelection(normalizedLineup);
        setSquadPlayers(mergeLineupPlayers(roster, normalizedLineup?.players ?? null));
        setManagerTeam({
          id: summary?.manager_team.id ?? normalizedLineup?.managerTeam.id ?? '',
          name: summary?.manager_team.name ?? normalizedLineup?.managerTeam.name ?? 'Current team',
          shortName: summary?.manager_team.short_name
            ?? normalizedLineup?.managerTeam.shortName
            ?? normalizedLineup?.managerTeam.name
            ?? '',
        });
        setProposedTradeCount(workspace?.notifications.proposed_trade_count ?? 0);
        setStagedAdditionIds(new Set());
        setLineupAvailable(hasLineup);
        setLineupDirty(false);
        if (!hasLineup) setSquadView('list');
        setLoading(false);
        hasLoadedRef.current = true;
        setLoadFailed(false);
        setStatus('');
        const failures = [workspaceResult, lineupResult]
          .filter((result): result is PromiseRejectedResult => result.status === 'rejected');
        if (failures.length > 0) {
          setLoadFailed(true);
          const reason = failures[0].reason instanceof Error ? failures[0].reason.message : 'one or more data sources failed';
          setStatus(`Squad loaded with partial data. ${reason}`);
        }
      })
      .catch((error: Error) => {
        if (mounted) {
          setLoading(false);
          setLoadFailed(true);
          setStatus(error.message);
        }
      });
    return () => {
      mounted = false;
    };
  }, [reloadKey, squadClient, teamSelectionClient]);

  useEffect(() => {
    if (!chipStatus || chipStatus.error || chipPending) return;
    const timer = window.setTimeout(() => setChipStatus(null), 4000);
    return () => window.clearTimeout(timer);
  }, [chipPending, chipStatus]);

  // Draw wins expire at the deadline, so check for them without waiting for the panel to be opened.
  useEffect(() => { void loadChanges(); }, [reloadKey]);

  useEffect(() => {
    if (drawerMode !== 'compare' && drawerMode !== 'trade') return;
    if (scoutingLoaded) return;
    let mounted = true;
    setScoutingLoading(true);
    setScoutingError(null);
    void squadClient.getScoutingPlayers()
      .then((response) => {
        if (!mounted) return;
        setScoutingPool(response.players.map(mapPlayer));
        setScoutingLoaded(true);
      })
      .catch((error: Error) => {
        if (mounted) setScoutingError(error.message);
      })
      .finally(() => {
        if (mounted) setScoutingLoading(false);
      });
    return () => {
      mounted = false;
      setScoutingLoading(false);
    };
  }, [drawerMode, scoutingLoaded, scoutingRetry, squadClient]);

  useEffect(() => {
    try {
      window.localStorage.setItem('cdl:squad-view', squadView);
    } catch {
      // Local view preference is optional.
    }
  }, [squadView]);

  const deadlineAt = teamSelection?.gameweek.deadlineAt ?? null;
  const lineupLocked = teamSelection?.fixtureLock.locked ?? false;
  const deadlineIsNear = deadlineAt !== null && new Date(deadlineAt).getTime() - clockNow < DAY_MS && new Date(deadlineAt).getTime() > clockNow;
  const lineupValid = selectionIsValid(teamSelection?.players ?? []);

  useEffect(() => {
    if (!deadlineAt) return;
    setClockNow(Date.now());
    const interval = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [deadlineAt]);

  const hasUnsavedChanges = hasDraftRef.current;
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (!lineupSaved) return;
    const timeout = window.setTimeout(() => setLineupSaved(false), 4000);
    return () => window.clearTimeout(timeout);
  }, [lineupSaved]);

  const substitutionSourceId = substitutionSource?.id;
  useEffect(() => {
    if (!substitutionSourceId) return;
    const candidate = firstSwapCandidate();
    if (candidate) candidate.scrollIntoView?.({ block: 'nearest' });
    else document.querySelector<HTMLElement>('.squad-page__substitution-mode button')?.focus();
  }, [substitutionSourceId]);

  const visibleSquadPlayers = useMemo(
    () => squadPlayers.filter((player) => !stagedRemovalIds.has(player.id)),
    [squadPlayers, stagedRemovalIds],
  );
  const pendingRemovalPlayers = useMemo(
    () => squadPlayers.filter((player) => stagedRemovalIds.has(player.id)),
    [squadPlayers, stagedRemovalIds],
  );
  const stagedAdditionPlayers = drawWins.filter((player) => stagedAdditionIds.has(player.id));
  const stagedChangeCount = pendingRemovalPlayers.length + stagedAdditionPlayers.length;
  const validationMessages = [
    ...buildSquadChangeValidation(stagedAdditionPlayers, pendingRemovalPlayers),
    // Submitting reloads the saved lineup, which would drop unsaved swaps.
    ...(lineupDirty ? ['Save or discard your lineup first'] : []),
  ];
  const comparisonCandidates = scoutingPool
    .filter((player) => !comparePlayers.some((selected) => selected.id === player.id));
  const tradeTeams = uniqueTradeTeams(scoutingPool, managerTeam.id);
  const tradeOfferCandidates = squadPlayers
    .filter((player) => !tradeOfferPlayers.some((selected) => selected.id === player.id));
  const tradeCandidates = scoutingPool
    .filter((player) => player.draftTeam?.id === tradeTeamId)
    .filter((player) => !tradeRequestedPlayers.some((selected) => selected.id === player.id));
  const substitutionOptions = useMemo(() => {
    if (!teamSelection || !substitutionSource) return [];
    return getSubstitutionOptions(teamSelection.players, substitutionSource.id).map((option) => ({
      ...option,
      targetView: squadPlayers.find((player) => player.id === option.target.id)
        ?? mapTeamSelectionPlayer(option.target),
    }));
  }, [squadPlayers, substitutionSource, teamSelection]);
  const substitutionCandidateIds = useMemo(
    () => new Set(substitutionOptions.map((option) => option.target.id)),
    [substitutionOptions],
  );
  const substitutionSourceView = substitutionSource
    ? squadPlayers.find((player) => player.id === substitutionSource.id) ?? mapTeamSelectionPlayer(substitutionSource)
    : null;
  const selectedSubstitutionOption = substitutionOptions.find(
    (option) => option.target.id === substitutionTargetId,
  ) ?? null;
  const benchEntrant = substitutionSource && selectedSubstitutionOption
    ? benchEntrantForSubstitution(substitutionSource, selectedSubstitutionOption.target)
    : null;
  const captaincyChanges = teamSelection && substitutionSource && selectedSubstitutionOption
    ? captaincyChangesBetween(teamSelection.players, applySubstitution(teamSelection.players, substitutionSource.id, selectedSubstitutionOption.target.id, substitutionBenchOrder))
    : [];

  async function loadChanges() {
    if (changesLoaded || changesLoading) return;
    setChangesLoading(true);
    setChangesError(null);
    try {
      const response = await squadClient.getChanges();
      setDrawWins(response.available_to_add.map(mapPlayer));
      setChangesLoaded(true);
    } catch (error) {
      setChangesError(error instanceof Error ? error.message : 'Unable to load available players.');
    } finally {
      setChangesLoading(false);
    }
  }

  function toggleChangesPanel(nextOpen: boolean) {
    setChangesPanelOpen(nextOpen);
    if (nextOpen) void loadChanges();
  }

  function openChangesPanel() {
    flushSync(() => setChangesPanelOpen(true));
    const trigger = changesTrigger();
    trigger?.focus({ preventScroll: true });
    trigger?.scrollIntoView?.({ block: 'start' });
  }

  function closeDrawer() {
    setDrawerMode(null);
    setSelectedPlayer(null);
  }

  function cancelSubstitution() {
    const sourceId = substitutionSource?.id ?? '';
    flushSync(() => {
      setSubstitutionSource(null);
      setSubstitutionTargetId(null);
      setSubstitutionBenchOrder(null);
      setDrawerMode(null);
      setSelectedPlayer(null);
      setStatus('');
    });
    playerButton(sourceId)?.focus();
  }

  function cancelSubstitutionReview() {
    setSubstitutionTargetId(null);
    setSubstitutionBenchOrder(null);
    setDrawerMode(null);
    setSelectedPlayer(null);
  }

  /** Focus target once a drawer closes: the player that opened it, or the first option when that player can't be picked. */
  function drawerFocusReturn() {
    const save = document.querySelector<HTMLButtonElement>('.squad-page__save-bar .ui-button-primary:not(:disabled)');
    if (save) return save;
    const opener = playerButton(openerIdRef.current ?? '');
    return opener && !opener.disabled ? opener : firstSwapCandidate();
  }

  function openPlayer(player: PlayerView) {
    openerIdRef.current = player.id;
    setSelectedPlayer(player);
    setDrawerMode('profile');
  }

  function startSubstitutionFromProfile() {
    if (!teamSelection || !selectedPlayer || lineupLocked) return;
    const source = teamSelection.players.find((candidate) => candidate.id === selectedPlayer.id);
    if (!source) return;
    setSubstitutionSource(source);
    setSubstitutionTargetId(null);
    setSubstitutionBenchOrder(null);
    setDrawerMode(null);
    setSelectedPlayer(null);
    setStatus('');
  }

  function handleProfileSelectionChange(updated: TeamSelectionSnapshot, options?: { persisted?: boolean }) {
    const normalized = normalizeTeamSelection(updated);
    setTeamSelection(normalized);
    setSquadPlayers((current) => mergeLineupPlayers(current, normalized.players));
    setLineupDirty(options?.persisted === false);
    if (options?.persisted === false) {
      closeDrawer();
      setStatus('Captaincy changed.');
    } else savedPlayersRef.current = normalized.players;
  }

  function handleProfileSquadChange(updatedSummary: SquadApiSummary) {
    setSquadPlayers(mergeLineupPlayers(updatedSummary.players.map(mapPlayer), teamSelection?.players ?? null));
    closeDrawer();
    setStatus('Squad updated from the player profile.');
    invalidateData(['squad', 'lineup'], 'squad');
  }

  function profilePlayer(player: PlayerView): SquadApiPlayer {
    return {
      id: player.id,
      display_name: player.displayName,
      position: player.position,
      epl_team: { id: player.team, name: player.team, short_name: player.team },
      draft_team: player.draftTeam
        ? { id: player.draftTeam.id, name: player.draftTeam.name, short_name: player.draftTeam.shortName }
        : null,
      status: player.status,
      points: player.points ?? 0,
      form: player.form,
      value: player.value ?? 0,
      selected_by_percent: player.selectedByPercent,
      expected_goals: player.xg,
      expected_assists: player.xa,
      availability_status: player.availability,
      availability_news: player.availabilityNews,
      chance_of_playing_next_round: player.chanceOfPlaying,
      next_fixture: player.nextFixtures[0] ?? null,
      next_fixtures: player.nextFixtures,
    };
  }

  function chooseSubstitutionTarget(option: SubstitutionOption) {
    openerIdRef.current = option.target.id;
    setSubstitutionTargetId(option.target.id);
    setSubstitutionBenchOrder(option.defaultBenchOrder ?? option.benchOrders[0] ?? null);
    setSelectedPlayer(substitutionOptions.find((candidate) => candidate.target.id === option.target.id)?.targetView ?? null);
    setDrawerMode('substitution');
  }

  function chooseSubstitutionTargetView(player: PlayerView) {
    const option = substitutionOptions.find((candidate) => candidate.target.id === player.id);
    if (option) chooseSubstitutionTarget(option);
  }

  function confirmSubstitution() {
    if (!teamSelection || !substitutionSource || !selectedSubstitutionOption || lineupLocked) return;
    const nextPlayers = applySubstitution(
      teamSelection.players,
      substitutionSource.id,
      selectedSubstitutionOption.target.id,
      substitutionBenchOrder,
    );
    if (!selectionIsValid(nextPlayers)) {
      setStatus('That substitution would make the lineup invalid. Choose another eligible player.');
      return;
    }
    const sourceName = substitutionSource.name;
    const targetName = selectedSubstitutionOption.target.name;
    setTeamSelection((current) => current ? { ...current, players: nextPlayers } : current);
    setSquadPlayers((current) => mergeLineupPlayers(current, nextPlayers));
    setLineupDirty(true);
    setSubstitutionSource(null);
    setSubstitutionTargetId(null);
    setSubstitutionBenchOrder(null);
    setDrawerMode(null);
    setSelectedPlayer(null);
    const newCaptain = captaincyChanges.find((change) => change.role === 'Captain');
    setStatus(`${sourceName} swapped with ${targetName}.${newCaptain ? ` ${newCaptain.to} is captain.` : ''}`);
  }

  function startCompare(player: PlayerView) {
    setComparePlayers([player]);
    setDrawerMode('compare');
  }

  function addComparisonPlayer(player: PlayerView) {
    setComparePlayers((current) => current.length >= 3 ? current : [...current, player]);
  }

  function removeComparisonPlayer(playerId: string) {
    setComparePlayers((current) => current.length <= 1 ? current : current.filter((player) => player.id !== playerId));
  }

  function startTrade(player: PlayerView) {
    setTradeSource(player);
    setTradeOfferPlayers([player]);
    setTradeTeamId('');
    setTradeRequestedPlayers([]);
    setTradeError(null);
    setDrawerMode('trade');
  }

  function addTradeOfferPlayer(player: PlayerView) {
    setTradeOfferPlayers((current) => current.some((selected) => selected.id === player.id) ? current : [...current, player]);
  }

  function addTradeRequestedPlayer(player: PlayerView) {
    setTradeRequestedPlayers((current) => current.some((selected) => selected.id === player.id) ? current : [...current, player]);
  }

  function stageAddition(player: PlayerView) {
    setStagedAdditionIds((current) => new Set([...current, player.id]));
    setChangesPanelOpen(true);
    setStatus(`${player.displayName} staged to join the squad.`);
  }

  function restoreAddition(player: PlayerView) {
    setStagedAdditionIds((current) => {
      const next = new Set(current);
      next.delete(player.id);
      return next;
    });
    setStatus(`${player.displayName} removed from pending additions.`);
  }

  function stageRemoval(player: PlayerView) {
    setStagedRemovalIds((current) => new Set([...current, player.id]));
    setStatus(`${player.displayName} staged for removal.`);
  }

  function restorePlayer(player: PlayerView) {
    setStagedRemovalIds((current) => {
      const next = new Set(current);
      next.delete(player.id);
      return next;
    });
    setStatus(`${player.displayName} restored to the squad.`);
  }

  async function saveLineup() {
    if (!teamSelection || lineupLocked) return;
    if (!lineupValid) {
      setStatus('Invalid lineup. Review /rules#lineup-validation.');
      return;
    }
    setLineupSaving(true);
    try {
      const updated = await teamSelectionClient.saveLineup(teamSelection.players);
      savedPlayersRef.current = updated.players;
      setTeamSelection(normalizeTeamSelection(updated));
      setSquadPlayers((current) => mergeLineupPlayers(current, updated.players));
      setLineupDirty(false);
      setLineupSaved(true);
      setStatus('');
      playerButton(openerIdRef.current ?? '')?.focus({ preventScroll: true });
      invalidateData(['lineup'], 'squad');
    } catch (error) {
      setStatus(apiErrorMessage(error, 'Unable to save the lineup.'));
    } finally {
      setLineupSaving(false);
    }
  }

  function discardLineup() {
    const saved = savedPlayersRef.current;
    setTeamSelection((current) => current ? { ...current, players: saved } : current);
    setSquadPlayers((current) => mergeLineupPlayers(current, saved));
    setLineupDirty(false);
    setStatus('Lineup changes discarded.');
    playerButton(openerIdRef.current ?? '')?.focus({ preventScroll: true });
  }

  async function toggleChip(chip: TeamSelectionChip) {
    if (!teamSelection || lineupLocked || chipPending) return;
    setChipPending(true);
    setChipStatus({ error: false, text: `Updating ${chip.name}…` });
    try {
      const updated = normalizeTeamSelection(await teamSelectionClient.updateChip(chip.id, chip.status !== 'active'));
      savedPlayersRef.current = updated.players;
      // Chip writes return the persisted lineup. Keep the locally staged lineup
      // as the source of truth until the user explicitly saves it.
      if (lineupDirty && teamSelection) {
        const preserved = { ...updated, players: teamSelection.players };
        setTeamSelection(preserved);
        setSquadPlayers((current) => mergeLineupPlayers(current, preserved.players));
      } else {
        setTeamSelection(updated);
        setSquadPlayers((current) => mergeLineupPlayers(current, updated.players));
      }
      setChipStatus({ error: false, text: `${chip.name} ${chip.status === 'active' ? 'deactivated' : 'activated'}` });
      invalidateData(['lineup'], 'squad');
    } catch (error) {
      setChipStatus({ error: true, text: apiErrorMessage(error, 'Unable to update the chip.') });
    } finally {
      setChipPending(false);
    }
  }

  async function submitTrade() {
    if (!tradeSource || tradeOfferPlayers.length === 0 || tradeRequestedPlayers.length === 0 || !tradeTeamId || tradeSubmittingRef.current) return;
    tradeSubmittingRef.current = true;
    setTradeSubmitting(true);
    setTradeError(null);
    try {
      await squadClient.createTrade(
        tradeTeamId,
        tradeOfferPlayers.map((player) => player.id),
        tradeRequestedPlayers.map((player) => player.id),
      );
      const managerName = tradeTeams.find((team) => team.id === tradeTeamId)?.name ?? 'the selected manager';
      const offerNames = tradeOfferPlayers.map((player) => player.displayName).join(' + ');
      const requestNames = tradeRequestedPlayers.map((player) => player.displayName).join(' + ');
      closeDrawer();
      setStatus(`Trade proposal (${offerNames} for ${requestNames}) sent to ${managerName}.`);
      invalidateData(['trade'], 'squad');
    } catch (error) {
      setTradeError(apiErrorMessage(error, 'Unable to submit the trade proposal.'));
    } finally {
      tradeSubmittingRef.current = false;
      setTradeSubmitting(false);
    }
  }

  async function confirmChanges() {
    if (lineupLocked || validationMessages.length > 0 || changesSaving) return;
    setChangesSaving(true);
    setChangesSaveError(null);
    try {
      const summary = await squadClient.applyChanges(
        stagedAdditionPlayers.map((player) => player.id),
        [...stagedRemovalIds],
      );
      setStagedRemovalIds(new Set());
      setStagedAdditionIds(new Set());
      setConfirmationOpen(false);
      setChangesPanelOpen(false);
      setSquadPlayers(summary.players.map(mapPlayer));
      setStatus('Squad changes saved. Refreshing lineup and temporary rights…');
      const [lineupResult, rightsResult] = await Promise.allSettled([
        teamSelectionClient.getTeamSelection(),
        squadClient.getChanges(),
      ]);
      const refreshFailures: string[] = [];
      if (lineupResult.status === 'fulfilled') {
        const normalizedLineup = normalizeTeamSelection(lineupResult.value);
        savedPlayersRef.current = normalizedLineup.players;
        setTeamSelection(normalizedLineup);
        setSquadPlayers(mergeLineupPlayers(summary.players.map(mapPlayer), normalizedLineup.players));
        setLineupDirty(false);
      } else refreshFailures.push('lineup');
      if (rightsResult.status === 'fulfilled') {
        setDrawWins(rightsResult.value.available_to_add.map(mapPlayer));
        setChangesLoaded(true);
      } else refreshFailures.push('temporary rights');
      setLoadFailed(refreshFailures.length > 0);
      setStatus(refreshFailures.length
        ? `Squad changes saved. ${refreshFailures.join(' and ')} could not refresh; retry loading data.`
        : 'Squad changes saved and temporary rights updated.');
      invalidateData(['squad', 'lineup', 'trade'], 'squad');
    } catch (error) {
      setChangesSaveError(apiErrorMessage(error, 'Unable to save squad changes.'));
    } finally {
      setChangesSaving(false);
    }
  }

  const squadEmpty = !loading && !loadFailed && squadPlayers.length === 0;
  const saveBarOpen = (lineupDirty || lineupSaved) && !substitutionSource;

  const changesPanel = (
    <aside aria-label="Squad changes" hidden={loadFailed && squadPlayers.length === 0} className={`squad-page__changes-panel ${changesPanelOpen ? 'is-open' : ''}`}>
      <Collapsible onOpenChange={toggleChangesPanel} open={changesPanelOpen}>
      <CollapsibleTrigger className="squad-page__changes-toggle">
        <span className="squad-page__changes-icon"><ArrowRightLeft size={19} /></span>
        <span><strong>Squad Changes</strong><small>{stagedChangeCount > 0 ? `${stagedChangeCount} pending ${stagedChangeCount === 1 ? 'change' : 'changes'}` : drawWins.length > 0 ? `${drawWins.length} to add` : 'No pending changes'}</small></span>
        <ChevronDown aria-hidden="true" className={changesPanelOpen ? 'is-open' : ''} size={20} />
      </CollapsibleTrigger>
        <CollapsiblePanel className="squad-page__changes-body">
          <section className="squad-page__change-section">
            <div className="squad-page__change-heading"><h3>Available to Add</h3><span>{drawWins.length}</span></div>
            {changesLoading ? <p className="squad-page__empty-copy" role="status">Loading available players…</p>
              : changesError ? <p className="squad-page__error-copy" role="alert">Available players unavailable <Button onClick={() => void loadChanges()} type="button" variant="secondary">Retry</Button></p>
                : drawWins.length === 0 ? <p className="squad-page__empty-copy">No active temporary player rights.</p> : null}
            <div className="squad-page__change-list">
              {drawWins.map((player) => {
                const staged = stagedAdditionIds.has(player.id);
                return (
                  <div className={`squad-page__change-player ${staged ? 'added' : ''}`} key={player.id}>
                    <PlayerIdentity player={player} />
                    <span className="squad-page__change-badge added">{staged ? 'Pending add' : 'Right active'}</span>
                    <Button aria-label={`${staged ? 'Undo' : 'Add to Squad'}: ${player.displayName}`} onClick={() => (staged ? restoreAddition(player) : stageAddition(player))} type="button" variant="secondary">
                      {staged ? 'Undo' : 'Add to Squad'}
                    </Button>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="squad-page__change-section">
            <div className="squad-page__change-heading"><h3>Pending Removal</h3><span>{pendingRemovalPlayers.length}</span></div>
            {stagedChangeCount > 0 && validationMessages.length > 0 ? <p className="squad-page__change-required" role="status">{validationMessages[0]}</p> : null}
            {stagedAdditionPlayers.length > pendingRemovalPlayers.length ? (
              <PlayerPicker
                disabled={lineupLocked}
                label="Player to remove"
                matches={matchesQuery}
                onPick={(player) => {
                  flushSync(() => stageRemoval(player));
                  const review = document.querySelector<HTMLButtonElement>('.squad-page__changes-footer .ui-button');
                  if (review && !review.disabled) review.focus();
                }}
                placeholder="Choose a player to remove"
                players={visibleSquadPlayers}
                renderPlayer={renderPickerPlayer}
              />
            ) : pendingRemovalPlayers.length === 0 ? <p className="squad-page__empty-copy">None</p> : null}
            <div className="squad-page__change-list">
              {pendingRemovalPlayers.map((player) => (
                <div className="squad-page__change-player removed" key={player.id}>
                  <PlayerIdentity player={player} />
                  <span className="squad-page__change-badge removed">Pending removal</span>
                  <Button aria-label={`Restore to Squad: ${player.displayName}`} onClick={() => restorePlayer(player)} type="button" variant="secondary">Restore to Squad</Button>
                </div>
              ))}
            </div>
          </section>

          <div className="squad-page__changes-footer">
            <p role="status">{stagedAdditionPlayers.length} in · {pendingRemovalPlayers.length} out</p>
            <Button
              disabled={stagedChangeCount === 0 || validationMessages.length > 0 || lineupLocked}
              onClick={() => { setChangesSaveError(null); setConfirmationOpen(true); }}
              type="button"
            >
              Review changes
            </Button>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </aside>
  );
  const showPitch = !loading && !squadEmpty && squadView === 'pitch' && lineupAvailable;

  return (
    <main aria-labelledby="squad-title" className="squad-page" data-density={preset.tokens.density}>
      <PageHero
        actions={squadPlayers.length === 0 && !loading ? undefined : (
          <PageHeroControls>
            <SegmentedViewToggle
              ariaLabel="Squad view"
              onChange={setSquadView}
              options={[
                { ariaLabel: 'View as pitch', value: 'pitch', label: 'Pitch', disabled: !lineupAvailable, icon: <SoccerPitchIcon /> },
                { ariaLabel: 'View as list', value: 'list', label: 'List', icon: <List aria-hidden="true" size={18} /> },
              ]}
              value={squadView}
            />
            {!loading && !squadEmpty ? <SquadFormKey disabled={Boolean(substitutionSource)} /> : null}
          </PageHeroControls>
        )}
        actionsLabel="Squad utilities"
        onNavigate={onNavigate}
        title="Squad"
        titleId="squad-title"
      />

      {loadFailed ? <StatusCard onRetry={() => setReloadKey((key) => key + 1)} retrying={loading} title={status || 'Unable to load your squad.'} /> : null}

      <div className="squad-page__alerts">
      {proposedTradeCount > 0 ? (
        <section aria-label="Squad attention" className="squad-page__attention">
          <CircleAlert aria-hidden="true" size={18} />
          <div><strong>{proposedTradeCount} {proposedTradeCount === 1 ? 'trade' : 'trades'}</strong></div>
          <a className="ui-button ui-button-secondary" href="/scouting/trades" onClick={(event) => navigateInternally(event, '/scouting/trades')}>Review</a>
        </section>
      ) : null}

      {drawWins.length > 0 && stagedAdditionIds.size === 0 && !lineupLocked && !loading ? (
        <section aria-label="Draw wins" className="squad-page__attention squad-page__attention--neutral">
          <CirclePlus aria-hidden="true" size={18} />
          <div><strong>{drawWins.length} draw {drawWins.length === 1 ? 'win' : 'wins'}</strong></div>
          <Button onClick={openChangesPanel} type="button" variant="secondary">Add</Button>
        </section>
      ) : null}
      </div>

      <div className="squad-page__matchweek">
      <section aria-label="Next gameweek deadline" className={`squad-page__deadline-section ${lineupLocked ? 'is-locked' : deadlineIsNear ? 'is-near' : ''}`} hidden={loadFailed && !deadlineAt}>
        <div className="squad-page__deadline">
          <span className="squad-page__deadline-icon">{lineupLocked ? <LockKeyhole aria-hidden="true" size={19} /> : <CalendarClock aria-hidden="true" size={19} />}</span>
          {loading ? (
            <div aria-hidden="true" className="squad-page__deadline-loading"><span /><span /></div>
          ) : (
            <div>
              <span className="eyebrow">{lineupLocked ? 'Lineup locked' : 'Next deadline'}{teamSelection?.gameweek.number ? ` · GW${teamSelection.gameweek.number}` : ''}</span>
              <strong>{deadlineAt ? formatDeadlineDate(deadlineAt) : 'Deadline pending'}</strong>
              <small>{deadlineAt ? formatCountdown(deadlineAt, clockNow) : 'Awaiting gameweek schedule'}</small>
            </div>
          )}
        </div>
      </section>

      <section aria-label="Matchweek controls" className="squad-page__matchweek-controls" hidden={!loading && squadPlayers.length === 0}>
        <div aria-label="Chip controls" className="squad-page__chips">
          {(teamSelection?.chips ?? REQUIRED_CHIPS).map((chip) => (
            <ChipToggle blocked={chip.status === 'available' && Boolean(teamSelection?.chips.some((other) => other.status === 'active'))} chip={chip} disabled={lineupLocked || !teamSelection || chipPending} key={chip.id} onToggle={() => void toggleChip(chip)} />
          ))}
        </div>
        <p className={`squad-page__chip-status ${chipStatus?.error ? 'is-error' : ''}`} role="status">{chipStatus?.text}</p>
      </section>
      </div>

      {/* Always mounted: screen readers miss a live region that appears together with its text. */}
      <p className="sr-only" role="status">
        {substitutionSourceView ? `Swap ${substitutionSourceView.displayName}, ${substitutionOptions.length} options` : saveBarOpen ? `${lineupDirty ? 'Unsaved lineup' : 'Lineup saved'}. ${status}` : loading || loadFailed ? '' : status}
      </p>

      {!loadFailed && !loading && !saveBarOpen && !substitutionSource && !changesPanelOpen && status ? (
        <p className="squad-page__status">
          <CircleAlert aria-hidden="true" size={14} />
          <span><StatusMessage onNavigate={onNavigate} text={status} /></span>
        </p>
      ) : null}

      {saveBarOpen ? (
        <section aria-label="Lineup changes" className="squad-page__save-bar">
          <p>
            <strong>{lineupDirty ? 'Unsaved lineup' : 'Lineup saved'}</strong>
            {status ? <span><StatusMessage onNavigate={onNavigate} text={status} /></span> : null}
          </p>
          {lineupDirty ? (
            <>
              <Button disabled={lineupSaving} onClick={discardLineup} type="button" variant="secondary">Discard</Button>
              <Button disabled={!teamSelection || lineupLocked || lineupSaving} onClick={() => void saveLineup()} type="button">
                {lineupLocked ? <LockKeyhole aria-hidden="true" size={16} /> : <Save aria-hidden="true" size={16} />}
                {lineupSaving ? 'Saving…' : 'Save lineup'}
              </Button>
            </>
          ) : null}
        </section>
      ) : null}

      {substitutionSource && substitutionSourceView ? (
        <section aria-label="Substitution mode" className="squad-page__substitution-mode">
          <Repeat2 aria-hidden="true" size={18} />
          <p><strong>Swap {substitutionSourceView.displayName}</strong><span>{substitutionOptions.length} option{substitutionOptions.length === 1 ? '' : 's'}</span></p>
          <Button aria-label="Cancel substitution" onClick={cancelSubstitution} type="button" variant="secondary">Cancel</Button>
        </section>
      ) : null}

      <section className="squad-page__roster-card" hidden={loadFailed && squadPlayers.length === 0}>
        {loading ? (
          <SquadLoadingState view={squadView} />
        ) : squadEmpty ? (
          <div className="squad-page__empty-state">
            <Shield aria-hidden="true" size={28} />
            <strong>No players in squad</strong>
            <a className="ui-button ui-button-primary" href="/scouting" onClick={(event) => navigateInternally(event, '/scouting')}>Open Market</a>
          </div>
        ) : showPitch ? (
          <SquadPitch
            attackDirection={attackDirection}
            onSelect={openPlayer}
            onSubstitutionTarget={chooseSubstitutionTargetView}
            players={visibleSquadPlayers}
            substitutionCandidateIds={substitutionCandidateIds}
            substitutionMode={Boolean(substitutionSource)}
            substitutionSourceId={substitutionSource?.id ?? null}
            substitutionTargetId={substitutionTargetId}
          >{changesPanel}</SquadPitch>
        ) : (
          <SquadList
            attackDirection={attackDirection}
            onSelect={openPlayer}
            onSubstitutionTarget={chooseSubstitutionTargetView}
            players={visibleSquadPlayers}
            substitutionCandidateIds={substitutionCandidateIds}
            substitutionMode={Boolean(substitutionSource)}
            substitutionSourceId={substitutionSource?.id ?? null}
            substitutionTargetId={substitutionTargetId}
          />
        )}
      </section>
      {showPitch ? null : changesPanel}

      {drawerMode ? (
        <Modal
          ariaLabel={drawerMode === 'profile' ? `${selectedPlayer?.displayName ?? 'Player'} profile` : drawerMode === 'substitution' ? 'Review substitution' : undefined}
          className={`squad-page__drawer ${drawerMode === 'profile' || drawerMode === 'substitution' ? 'squad-page__drawer--profile' : ''} ${drawerMode === 'substitution' ? 'squad-page__drawer--substitution' : ''}`}
          finalFocus={drawerFocusReturn}
          key={drawerMode}
          onClose={drawerMode === 'substitution' ? cancelSubstitutionReview : closeDrawer}
          size={drawerMode === 'profile' || drawerMode === 'substitution' ? 'lg' : 'md'}
        >
            {drawerMode === 'profile' && selectedPlayer ? (
                <PlayerProfilePage
                  initialPlayer={profilePlayer(selectedPlayer)}
                  initialSelection={teamSelection ?? undefined}
                  onClose={closeDrawer}
                  onCompare={() => startCompare(selectedPlayer)}
                  onStartSubstitution={startSubstitutionFromProfile}
                  onSquadChange={handleProfileSquadChange}
                  removalBlockedReason={lineupDirty ? 'Save or discard your lineup first' : undefined}
                  actionBarLabel="Squad-management actions"
                  onSelectionChange={handleProfileSelectionChange}
                  onTrade={() => startTrade(selectedPlayer)}
                  playerId={selectedPlayer.id}
                  presentation="drawer"
                  squadClient={squadClient}
                  teamSelectionClient={teamSelectionClient}
                />
            ) : null}
            {drawerMode === 'substitution' && substitutionSourceView && selectedSubstitutionOption ? (
                <SubstitutionReviewDrawer
                  captaincyChanges={captaincyChanges}
                  benchSlot={benchEntrant && substitutionBenchOrder !== null && selectedSubstitutionOption.benchOrders.length > 1 ? {
                    onChange: (order) => setSubstitutionBenchOrder(order as BenchSlotOrder),
                    orders: selectedSubstitutionOption.benchOrders,
                    playerName: benchEntrant.name,
                    value: substitutionBenchOrder,
                  } : undefined}
                  onCancel={cancelSubstitutionReview}
                  onConfirm={confirmSubstitution}
                  sourceDestination={benchEntrant && benchEntrant.id === substitutionSource?.id ? benchSlotLabel(substitutionBenchOrder) : undefined}
                  sourceLabel={substitutionSource ? lineupAreaLabel(substitutionSource) : undefined}
                  sourcePlayer={profilePlayer(substitutionSourceView)}
                  squadClient={squadClient}
                  targetDestination={benchEntrant && benchEntrant.id === substitutionTargetId ? benchSlotLabel(substitutionBenchOrder) : undefined}
                  targetLabel={lineupAreaLabel(selectedSubstitutionOption.target)}
                  targetPlayer={profilePlayer(selectedSubstitutionOption.targetView)}
                />
            ) : null}
            {drawerMode === 'compare' ? (
              <CompareDrawer
                candidates={comparisonCandidates}
                error={scoutingError}
                loading={scoutingLoading}
                onRetry={() => setScoutingRetry((current) => current + 1)}
                onAdd={addComparisonPlayer}
                onRemove={removeComparisonPlayer}
                players={comparePlayers}
              />
            ) : null}
            {drawerMode === 'trade' && tradeSource ? (
              <TradeDrawer
                candidates={tradeCandidates}
                error={scoutingError}
                loading={scoutingLoading}
                offerCandidates={tradeOfferCandidates}
                offerPlayers={tradeOfferPlayers}
                onOfferAdd={addTradeOfferPlayer}
                onOfferRemove={(playerId) => setTradeOfferPlayers((current) => current.filter((player) => player.id !== playerId))}
                onRequestAdd={addTradeRequestedPlayer}
                onRequestRemove={(playerId) => setTradeRequestedPlayers((current) => current.filter((player) => player.id !== playerId))}
                onTeamChange={(teamId) => {
                  setTradeTeamId(teamId);
                  setTradeRequestedPlayers([]);
                }}
                submitError={tradeError}
                requestedPlayers={tradeRequestedPlayers}
                teams={tradeTeams}
                teamId={tradeTeamId}
                onSubmit={() => void submitTrade()}
                submitting={tradeSubmitting}
                onRetry={() => setScoutingRetry((current) => current + 1)}
              />
            ) : null}
        </Modal>
      ) : null}

      {confirmationOpen ? (
        <Modal className="squad-page__confirmation" finalFocus={() => document.querySelector<HTMLButtonElement>('.squad-page__changes-footer .ui-button:not(:disabled)') ?? changesTrigger()} onClose={() => setConfirmationOpen(false)} placement="center">
            <span aria-hidden="true" className="squad-page__sheet-handle" />
            <header>
              <div><ModalTitle>Confirm squad changes</ModalTitle></div>
              <ModalClose aria-label="Close squad change review" className="squad-page__icon-button"><X size={18} /></ModalClose>
            </header>
            <ChangeReview label="Removed" players={pendingRemovalPlayers} />
            <ChangeReview label="Added" players={stagedAdditionPlayers} />
            {validationMessages.length > 0 ? (
              <div className="squad-page__validation" role="alert">
                <strong>Changes cannot be submitted yet.</strong>
                {validationMessages.map((message) => <p key={message}>{message}</p>)}
              </div>
            ) : null}
            {changesSaveError ? <p className="squad-page__error-copy" role="alert">{changesSaveError}</p> : null}
            <footer>
              <Button onClick={() => setConfirmationOpen(false)} type="button" variant="secondary">Back</Button>
              <Button disabled={validationMessages.length > 0 || changesSaving || lineupLocked} onClick={() => void confirmChanges()} type="button">
                {changesSaving ? 'Saving…' : 'Confirm changes'}
              </Button>
            </footer>
        </Modal>
      ) : null}

    </main>
  );
}

function SquadLoadingState({ view }: { view: SquadView }) {
  if (view === 'pitch') {
    return (
      <section aria-label="Loading squad pitch" className="squad-page__pitch-shell squad-page__pitch-shell--loading" role="status">
        <div aria-hidden="true" className="squad-page__pitch squad-page__pitch--loading">
          <span className="squad-page__loading-line squad-page__loading-line--formation" />
          <div className="squad-page__loading-pitch-rows">
            {[2, 4, 4, 1].map((count, row) => <div key={row}>{Array.from({ length: count }, (_, index) => <span key={index} />)}</div>)}
          </div>
        </div>
        <div aria-hidden="true" className="squad-page__loading-surface squad-page__loading-surface--bench" />
        <div aria-hidden="true" className="squad-page__loading-surface squad-page__loading-surface--reserves" />
      </section>
    );
  }

  return (
    <div aria-label="Loading squad list" className="squad-page__list squad-page__list--loading" role="status">
      <div aria-hidden="true" className="squad-page__loading-list-space">
        <span /><span /><span />
      </div>
    </div>
  );
}

function SquadFormKey({ disabled }: { disabled: boolean }) {
  const scoreBands = ['0 or less', '1–2', '3–4', '5–6', '7+'];

  return (
    <Popover>
      <PopoverTrigger aria-label="Form key" className="squad-page__form-key-trigger ui-button ui-button-ghost" disabled={disabled}>
        <ChartNoAxesColumnIncreasing aria-hidden="true" size={17} />
        <span>Form</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="squad-page__form-key" sideOffset={6}>
        <header>
          <PopoverTitle>Form key</PopoverTitle>
          <PopoverClose aria-label="Close form key" className="squad-page__icon-button">
            <X aria-hidden="true" size={16} />
          </PopoverClose>
        </header>
        <span>Last 5 gameweeks · oldest first</span>
        <span>Taller marks · more points per fixture</span>
        <ul className="player-card__form-dots" role="list">
          {scoreBands.map((label, index) => (
            <li key={label}><i aria-hidden="true" className={`player-card__form-dot--colour-${index + 1}`} />{label}</li>
          ))}
          <li><i aria-hidden="true" className="player-card__form-dot--empty" />No fixture or recorded minutes</li>
          <li><i aria-hidden="true" className="player-card__form-dot--split" />Two fixtures in one gameweek</li>
        </ul>
        <span>Fixtures · CAPS at home, lowercase away</span>
      </PopoverContent>
    </Popover>
  );
}

function SquadPitch({
  attackDirection,
  children,
  onSelect,
  onSubstitutionTarget,
  players,
  substitutionCandidateIds,
  substitutionMode,
  substitutionSourceId,
  substitutionTargetId,
}: {
  attackDirection: AttackDirection;
  children?: ReactNode;
  onSelect: (player: PlayerView) => void;
  onSubstitutionTarget: (player: PlayerView) => void;
  players: PlayerView[];
  substitutionCandidateIds: ReadonlySet<string>;
  substitutionMode: boolean;
  substitutionSourceId: string | null;
  substitutionTargetId: string | null;
}) {
  const starters = players.filter((player) => player.slot === 'starter').sort(sortBySlot);
  const bench = players.filter((player) => player.slot === 'bench').sort(sortBySlot);
  const reserves = players.filter((player) => player.slot === 'reserve').sort(sortBySlot);
  const orientedPositionOrder = attackDirection === 'down'
    ? [...pitchPositionOrder].reverse()
    : pitchPositionOrder;
  const rows = orientedPositionOrder
    .map((position) => ({ position, players: starters.filter((player) => player.position === position) }))
    .filter((row) => row.players.length > 0);
  const formation = ['DEF', 'MID', 'FWD']
    .map((position) => starters.filter((player) => player.position === position).length)
    .join('-');

  return (
    <section aria-label="Squad pitch" className="squad-page__pitch-shell" data-attack-direction={attackDirection}>
      <div className={`squad-page__pitch attack-${attackDirection}`} data-attack-direction={attackDirection}>
        <div
          aria-hidden="true"
          className="squad-page__pitch-field"
          data-visible-pitch-slice={attackDirection === 'up' ? 'bottom' : 'top'}
        >
          <div className="squad-page__pitch-markings"><span /><span /><span /><span /></div>
        </div>
        <div className="squad-page__formation">{formation}</div>
        <div className="squad-page__pitch-lineup">
          {rows.map((row) => (
            <div className={`squad-page__pitch-row position-${row.position.toLowerCase()}`} key={row.position}>
              {row.players.map((player) => (
                <PitchCard
                  key={player.id}
                  onSelect={onSelect}
                  onSubstitutionTarget={onSubstitutionTarget}
                  player={player}
                  substitutionCandidateIds={substitutionCandidateIds}
                  substitutionMode={substitutionMode}
                  substitutionSourceId={substitutionSourceId}
                  substitutionTargetId={substitutionTargetId}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <section aria-label="Bench" className="squad-page__bench">
        <header><h3>Bench</h3><span>{bench.length} players</span></header>
        <div>{bench.map((player) => (
          <PitchCard
            benchOrder={player.slotOrder}
            compact
            key={player.id}
            onSelect={onSelect}
            onSubstitutionTarget={onSubstitutionTarget}
            player={player}
            substitutionCandidateIds={substitutionCandidateIds}
            substitutionMode={substitutionMode}
            substitutionSourceId={substitutionSourceId}
            substitutionTargetId={substitutionTargetId}
          />
        ))}</div>
      </section>
      <section aria-label="Reserves" className="squad-page__reserves">
        <header><h3>Reserves</h3><span>{reserves.length} players</span></header>
        <div>{reserves.map((player) => (
          <PitchCard
            compact
            key={player.id}
            onSelect={onSelect}
            onSubstitutionTarget={onSubstitutionTarget}
            player={player}
            substitutionCandidateIds={substitutionCandidateIds}
            substitutionMode={substitutionMode}
            substitutionSourceId={substitutionSourceId}
            substitutionTargetId={substitutionTargetId}
          />
        ))}</div>
      </section>
      {children}
    </section>
  );
}

function PitchCard({
  benchOrder,
  compact = false,
  onSelect,
  onSubstitutionTarget,
  player,
  substitutionCandidateIds,
  substitutionMode,
  substitutionSourceId,
  substitutionTargetId,
}: {
  benchOrder?: number;
  compact?: boolean;
  onSelect: (player: PlayerView) => void;
  onSubstitutionTarget: (player: PlayerView) => void;
  player: PlayerView;
  substitutionCandidateIds: ReadonlySet<string>;
  substitutionMode: boolean;
  substitutionSourceId: string | null;
  substitutionTargetId: string | null;
}) {
  const isSource = substitutionSourceId === player.id;
  const isCandidate = substitutionCandidateIds.has(player.id);
  const isTarget = substitutionTargetId === player.id;
  const handleClick = () => {
    if (substitutionMode) {
      if (isCandidate) onSubstitutionTarget(player);
      return;
    }
    onSelect(player);
  };
  const label = substitutionMode
    ? isCandidate
      ? `Substitute with ${player.displayName}`
      : isSource
        ? `Substitution source ${player.displayName}`
        : `${player.displayName} is not a legal substitution candidate`
    : `View ${player.displayName} details`;
  return (
    <button
      aria-description={playerStatusDescription(player)}
      aria-label={label}
      aria-pressed={substitutionMode && isCandidate ? isTarget : undefined}
      data-player-id={player.id}
      className={`squad-page__pitch-player position-${player.position.toLowerCase()} form-band-${formBand(player.form)} ${compact ? 'compact' : ''} ${substitutionMode ? 'is-substitution-mode' : ''} ${isSource ? 'is-substitution-source' : ''} ${isCandidate ? 'is-substitution-candidate' : ''} ${isTarget ? 'is-substitution-target' : ''} ${substitutionMode && !isCandidate ? 'is-substitution-unavailable' : ''}`}
      disabled={substitutionMode && !isCandidate}
      onClick={handleClick}
      type="button"
    >
      {compact && benchOrder !== undefined ? <span className="squad-page__bench-order">{benchOrder === 0 ? 'GK' : benchOrder}</span> : null}
      <PlayerCard formPosition="below" layout="pitch" player={toPlayerCardPlayer(player)} showPositionMarker={false} size={compact ? 'sm' : 'md'} />
      {isCandidate ? <span aria-hidden="true" className="squad-page__swap-mark"><Repeat2 size={12} /></span> : null}
    </button>
  );
}

/** What the card shows visually, which the button's label would otherwise hide from screen readers. */
function playerStatusDescription(player: PlayerView): string {
  const issue = getAvailabilityIssue({ availability: player.availability, chance_of_playing_next_round: player.chanceOfPlaying });
  const fixtures = player.nextFixtures.map((fixture) => {
    const difficulty = fixtureDifficultyTitle(fixture.difficulty);
    return `${fixture.opponent.name} ${fixture.is_home ? 'home' : 'away'}${difficulty ? `, ${difficulty.toLowerCase()}` : ''}`;
  });
  const recentPoints = [...toPlayerCardFormHistory(player.formHistory)]
    .sort((left, right) => left.gameweek - right.gameweek)
    .slice(-5)
    .map((week) => week.fixtures.length === 0 ? 'no fixture' : week.fixtures.map((fixture) => fixture.minutes === 0 ? 'did not play' : fixture.points ?? 'unknown').join(' and '));
  return [
    player.captain ? 'Captain' : player.viceCaptain ? 'Vice-captain' : null,
    issue ? `Availability: ${issue.label}` : null,
    player.position,
    player.slot === 'bench' ? (player.slotOrder === 0 ? 'Bench goalkeeper' : `Bench ${player.slotOrder}`) : null,
    fixtures.length > 0 ? `Next: ${fixtures.join(' and ')}` : null,
    recentPoints.length > 0 ? `Recent points, oldest first: ${recentPoints.join(', ')}` : null,
  ].filter(Boolean).join('. ');
}

function changesTrigger(): HTMLButtonElement | null {
  return document.querySelector('.squad-page__changes-toggle');
}

function playerButton(playerId: string): HTMLButtonElement | null {
  return document.querySelector(`.squad-page button[data-player-id="${CSS.escape(playerId)}"]`);
}

function firstSwapCandidate(): HTMLButtonElement | null {
  return document.querySelector('.squad-page .is-substitution-candidate[data-player-id], .squad-page .is-substitution-candidate [data-player-id]');
}

function renderPickerPlayer(player: PlayerView) {
  return <PlayerIdentity player={player} />;
}

function ChipToggle({ blocked, chip, disabled, onToggle }: { blocked: boolean; chip: TeamSelectionChip; disabled: boolean; onToggle: () => void }) {
  const active = chip.status === 'active';
  const used = chip.status === 'used';
  return (
    <Toggle
      aria-description={blocked ? 'Another chip is active' : undefined}
      aria-label={`${chip.name}, ${chip.status}`}
      className={`squad-page__chip-toggle ${active ? 'is-active' : ''} ${used ? 'is-used' : ''} ${blocked ? 'is-blocked' : ''}`}
      data-chip-id={chip.id}
      disabled={disabled || used || blocked}
      onPressedChange={onToggle}
      pressed={active}
      title={`${chip.name}: ${chip.status}`}
    >
      <span className="squad-page__chip-content">
        <ChipGlyph chip={chip} />
        <span aria-hidden="true" className="squad-page__chip-label">{chip.name}</span>
        {active || used ? <span aria-hidden="true" className="squad-page__chip-state">{active ? 'Active' : 'Used'}</span> : null}
      </span>
    </Toggle>
  );
}

function ChipGlyph({ chip }: { chip: TeamSelectionChip }) {
  const name = `${chip.id} ${chip.name}`.toLowerCase();
  if (name.includes('triple')) return <ChipIcon variant="triple-captain" />;
  if (name.includes('dual')) return <ChipIcon variant="dual-captain" />;
  if (name.includes('bench')) return <ChipIcon variant="bench-boost" />;
  if (name.includes('auto')) return <ChipIcon variant="auto-captain" />;
  if (name.includes('best')) return <Trophy aria-hidden="true" className="chip-icon" size={18} />;
  return <WandSparkles aria-hidden="true" className="chip-icon" size={18} />;
}

function SoccerPitchIcon() {
  return (
    <svg aria-hidden="true" className="squad-page__pitch-icon" viewBox="0 0 24 24" fill="none">
      <rect height="18" rx="1.5" stroke="currentColor" strokeWidth="1.7" width="18" x="3" y="3" />
      <path d="M12 3v18M3 8h4.2v8H3M21 8h-4.2v8H21" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" />
      <circle cx="12" cy="12" r="2.1" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function SquadList({
  attackDirection,
  onSelect,
  onSubstitutionTarget,
  players,
  substitutionCandidateIds,
  substitutionMode,
  substitutionSourceId,
  substitutionTargetId,
}: {
  attackDirection: AttackDirection;
  onSelect: (player: PlayerView) => void;
  onSubstitutionTarget: (player: PlayerView) => void;
  players: PlayerView[];
  substitutionCandidateIds: ReadonlySet<string>;
  substitutionMode: boolean;
  substitutionSourceId: string | null;
  substitutionTargetId: string | null;
}) {
  const groups = lineupGroups(players, attackDirection);
  function selectPlayer(player: PlayerView) {
    if (substitutionMode) {
      if (substitutionCandidateIds.has(player.id)) onSubstitutionTarget(player);
      return;
    }
    onSelect(player);
  }
  return (
    <div className="squad-page__list">
      <div className="squad-page__lineup-tables">
        {groups.map((group) => (
          <section aria-label={`${group.label} players`} className="squad-page__list-section" key={group.slot}>
            <header className="squad-page__list-section-header">
              <h2>{group.label}</h2>
              <span>{group.players.length}</span>
            </header>
            <div aria-label={`${group.label} players table`} className="squad-page__table-scroll" role="region">
              <Table className="squad-page__list-table">
                <colgroup>
                  <col className="player" />
                  <col className="form" />
                  <col className="points" />
                  <col className="expected" />
                  <col className="availability" />
                </colgroup>
                <TableHeader><TableRow>
                  <TableHead>Player</TableHead>
                  <TableHead className="squad-page__form-cell">Last 5</TableHead>
                  <TableHead>Pts</TableHead>
                  <TableHead>xG / xA</TableHead>
                  <TableHead className="squad-page__availability-cell">Status</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {group.players.map((player, index, sortedPlayers) => {
                    const startsNewPosition = group.slot === 'starter'
                      && index > 0
                      && sortedPlayers[index - 1]?.position !== player.position;
                    const rowIsInteractive = !substitutionMode || substitutionCandidateIds.has(player.id);
                    const rowLabel = substitutionMode
                      ? rowIsInteractive
                        ? `Substitute with ${player.displayName}`
                        : `${player.displayName} is not a legal substitution candidate`
                      : `View ${player.displayName} details`;
                    return (
                    <TableRow
                      className={`squad-page__player-row position-${player.position.toLowerCase()} ${startsNewPosition ? 'is-position-start' : ''} ${substitutionMode ? 'is-substitution-mode' : ''} ${substitutionSourceId === player.id ? 'is-substitution-source' : ''} ${substitutionCandidateIds.has(player.id) ? 'is-substitution-candidate' : ''} ${substitutionTargetId === player.id ? 'is-substitution-target' : ''} ${substitutionMode && !substitutionCandidateIds.has(player.id) ? 'is-substitution-unavailable' : ''}`}
                      key={player.id}
                      onClick={rowIsInteractive ? () => selectPlayer(player) : undefined}
                    >
                      <TableCell>
                        {/* The row owns the click, so the button only adds keyboard and screen reader access. */}
                        <button
                          aria-description={playerStatusDescription(player)}
                          aria-label={rowLabel}
                          aria-pressed={substitutionMode && rowIsInteractive ? substitutionTargetId === player.id : undefined}
                          className="squad-page__player-row-identity"
                          data-player-id={player.id}
                          disabled={!rowIsInteractive}
                          type="button"
                        >
                          {group.slot === 'bench' && player.slotOrder !== undefined ? <span aria-hidden="true" className="squad-page__row-order">{player.slotOrder === 0 ? 'GK' : player.slotOrder}</span> : null}
                          <PlayerIdentity circle nameSuffix={<AvailabilityFlag mobile player={player} />} player={player} />
                        </button>
                      </TableCell>
                      <TableCell className="squad-page__form-cell"><FormDots history={toPlayerCardFormHistory(player.formHistory)} /></TableCell>
                      <TableCell><strong>{formatInteger(player.points)}</strong></TableCell>
                      <TableCell><span className="squad-page__expected"><span>{formatMetric(player.xg)}</span><span>{formatMetric(player.xa)}</span></span></TableCell>
                      <TableCell className="squad-page__availability-cell"><AvailabilityFlag player={player} /></TableCell>
                    </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function DrawerHeader({ player, title }: { player?: PlayerView; title: string }) {
  return (
    <header className="squad-page__drawer-header">
      {player ? <PlayerCard formPosition="hidden" layout="token" player={toPlayerCardPlayer(player)} showOpponent={false} showPositionMarker={false} size="xs" /> : null}
      <div><ModalTitle>{title}</ModalTitle>{player ? <p><FixtureLabels player={player} /></p> : null}</div>
      <ModalClose aria-label="Close drawer" className="squad-page__icon-button"><X size={19} /></ModalClose>
    </header>
  );
}

function CompareDrawer({
  candidates,
  error,
  loading,
  onAdd,
  onRetry,
  onRemove,
  players,
}: {
  candidates: PlayerView[];
  error: string | null;
  loading: boolean;
  onAdd: (player: PlayerView) => void;
  onRetry: () => void;
  onRemove: (playerId: string) => void;
  players: PlayerView[];
}) {
  return (
    <>
      <span aria-hidden="true" className="squad-page__sheet-handle" />
      <DrawerHeader title="Player comparison" />
      <p className="squad-page__drawer-copy">{players.length} of 3 players</p>
      <div className="squad-page__compare-grid">
        {players.map((player, index) => (
          <article className="squad-page__compare-card" key={player.id}>
            <PlayerIdentity player={player} />
            {index > 0 ? <RemoveButton label={`Remove ${player.displayName} from comparison`} onClick={() => onRemove(player.id)} /> : null}
            <PlayerComparisonMetrics player={player} />
          </article>
        ))}
      </div>
      {loading ? <p className="squad-page__empty-copy">Loading comparison players…</p> : null}
      {error ? <p className="squad-page__error-copy">Comparison players unavailable: {error} <Button onClick={onRetry} type="button" variant="secondary">Retry</Button></p> : null}
      {players.length < 3 && !error ? (
        <PlayerPicker
          disabled={loading}
          label="Search comparison players"
          matches={matchesQuery}
          onPick={onAdd}
          placeholder="Add player or club"
          players={candidates}
          renderPlayer={renderPickerPlayer}
        />
      ) : null}
    </>
  );
}

function RemoveButton({ disabled, label, onClick }: { disabled?: boolean; label: string; onClick: () => void }) {
  return <button aria-label={label} className="squad-page__icon-button" disabled={disabled} onClick={onClick} type="button"><X aria-hidden="true" size={18} /></button>;
}

function TradeDrawer({
  candidates,
  error,
  loading,
  offerCandidates,
  offerPlayers,
  onOfferAdd,
  onOfferRemove,
  onRequestAdd,
  onRequestRemove,
  onSubmit,
  onRetry,
  onTeamChange,
  requestedPlayers,
  submitError,
  submitting,
  teams,
  teamId,
}: {
  candidates: PlayerView[];
  error: string | null;
  loading: boolean;
  offerCandidates: PlayerView[];
  offerPlayers: PlayerView[];
  onOfferAdd: (player: PlayerView) => void;
  onOfferRemove: (playerId: string) => void;
  onRequestAdd: (player: PlayerView) => void;
  onRequestRemove: (playerId: string) => void;
  onSubmit: () => void;
  onRetry: () => void;
  onTeamChange: (teamId: string) => void;
  requestedPlayers: PlayerView[];
  submitError: string | null;
  submitting: boolean;
  teams: TeamRef[];
  teamId: string;
}) {
  const [chartPlayer, setChartPlayer] = useState<PlayerView | null>(null);
  const renderSelected = (player: PlayerView, side: 'offer' | 'request', onRemove: (playerId: string) => void) => (
    <article className="squad-page__compare-card" key={player.id}>
      <PlayerIdentity player={player} />
      <RemoveButton disabled={submitting} label={`Remove ${player.displayName} from your ${side}`} onClick={() => onRemove(player.id)} />
      <PlayerComparisonMetrics player={player} />
      <Button aria-label={`View charts for ${player.displayName}`} onClick={() => setChartPlayer(player)} type="button" variant="secondary">View charts</Button>
    </article>
  );
  return (
    <>
      <span aria-hidden="true" className="squad-page__sheet-handle" />
      <DrawerHeader title="Plan trade" />
      {error ? <p className="squad-page__error-copy">Trade players unavailable: {error} <Button onClick={onRetry} type="button" variant="secondary">Retry</Button></p> : null}
      <label className="squad-page__field"><span>Other team</span><span className="squad-page__select"><select disabled={submitting || loading || Boolean(error)} onChange={(event) => onTeamChange(event.target.value)} value={teamId}><option value="">{loading ? 'Loading teams…' : 'Choose a team'}</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select><ChevronDown aria-hidden="true" size={18} /></span></label>
      <section className="squad-page__drawer-section">
        <h3>Your offer · {offerPlayers.length}</h3>
        <div className="squad-page__compare-grid">{offerPlayers.map((player) => renderSelected(player, 'offer', onOfferRemove))}</div>
        <PlayerPicker
          disabled={submitting}
          label="Search your players to offer"
          matches={matchesQuery}
          onPick={onOfferAdd}
          placeholder="Add another player"
          players={offerCandidates}
          renderPlayer={renderPickerPlayer}
        />
      </section>
        <section className="squad-page__drawer-section">
          <h3>You request · {requestedPlayers.length}</h3>
          {requestedPlayers.length ? <div className="squad-page__compare-grid">{requestedPlayers.map((player) => renderSelected(player, 'request', onRequestRemove))}</div> : null}
          <PlayerPicker
            disabled={submitting || !teamId}
            label="Search their players"
            matches={matchesQuery}
            onPick={onRequestAdd}
            placeholder={teamId ? 'Add a player to request' : 'Choose a team first'}
            players={candidates}
            renderPlayer={renderPickerPlayer}
          />
        </section>
      {chartPlayer ? (
        <Modal ariaLabel={`${chartPlayer.displayName} charts`} className="squad-page__drawer squad-page__drawer--profile" onClose={() => setChartPlayer(null)} size="lg">
          <PlayerProfilePage onClose={() => setChartPlayer(null)} playerId={chartPlayer.id} presentation="drawer" showActions={false} />
        </Modal>
      ) : null}
      <footer className="squad-page__drawer-footer">
        {submitError ? <p className="squad-page__error-copy" role="alert">{submitError}</p> : null}
        <Button disabled={offerPlayers.length === 0 || requestedPlayers.length === 0 || submitting} onClick={onSubmit} type="button">{submitting ? 'Sending…' : 'Send trade proposal'}</Button>
      </footer>
    </>
  );
}

function PlayerComparisonMetrics({ player }: { player: PlayerView }) {
  return <div className="squad-page__compare-metrics"><Metric label="Points" value={formatInteger(player.points)} /><Metric label="Form" value={formatMetric(player.form)} /><Metric placeholder={player.xg === null} label="xG" value={formatMetric(player.xg)} /><Metric placeholder={player.xa === null} label="xA" value={formatMetric(player.xa)} /></div>;
}

function PlayerIdentity({ circle = false, large = false, nameSuffix, player, showForm = false, showMeta = true }: { circle?: boolean; large?: boolean; nameSuffix?: ReactNode; player: PlayerView; showForm?: boolean; showMeta?: boolean }) {
  return <PlayerCard className="squad-page__shared-player-card" formPosition={circle || showForm ? 'beside' : 'hidden'} layout="list" nameSuffix={nameSuffix} player={toPlayerCardPlayer(player)} row showOpponent={showMeta} size={circle ? 'sm' : large ? 'md' : 'xs'} />;
}

function toPlayerCardPlayer(player: PlayerView): PlayerCardPlayer {
  return {
    availabilityChance: player.chanceOfPlaying,
    captain: player.captain,
    displayName: player.displayName,
    fixtures: player.nextFixtures.map((fixture) => ({
      difficulty: fixture.difficulty,
      label: formatOpponentFixtureLabel(fixture.opponent.short_name ?? fixture.opponent.name, fixture.is_home),
      title: fixtureDifficultyTitle(fixture.difficulty),
    })),
    form: player.form,
    formHistory: toPlayerCardFormHistory(player.formHistory),
    position: player.position,
    team: player.team,
    viceCaptain: player.viceCaptain,
  };
}

function FixtureLabels({ player }: { player: PlayerView }) {
  if (player.nextFixtures.length === 0) {
    return <span className="squad-page__opponent is-placeholder">Next —</span>;
  }
  return <>{player.nextFixtures.map((fixture) => <span className={fixtureOpponentClassName(fixture.difficulty)} key={fixture.fixture_id} title={fixtureDifficultyTitle(fixture.difficulty)}>{formatOpponentFixtureLabel(fixture.opponent.short_name ?? fixture.opponent.name, fixture.is_home)}</span>)}</>;
}

function AvailabilityFlag({ mobile = false, player }: { mobile?: boolean; player: PlayerView }) {
  const issue = getAvailabilityIssue({
    availability: player.availability,
    chance_of_playing_next_round: player.chanceOfPlaying,
  });
  if (!issue) return null;
  const Icon = issue.severity === 'critical' ? CircleX : CircleAlert;
  const chance = availabilityChance(player.chanceOfPlaying);
  return <span aria-hidden={mobile || undefined} aria-label={mobile ? undefined : `Availability: ${issue.label}`} className={`squad-page__availability-flag ${issue.severity} inline${mobile ? ' squad-page__availability-flag--mobile' : ''}`} title={`Availability: ${issue.label}`}>{chance !== null ? <span aria-hidden="true" className="squad-page__availability-chance">{chance}</span> : <Icon aria-hidden="true" size={13} />}</span>;
}

function Metric({ dots = false, label, placeholder = false, value }: { dots?: boolean; label: string; placeholder?: boolean; value: string }) {
  return <div className={`squad-page__metric ${placeholder ? 'is-placeholder' : ''}`}><span>{label}</span><strong>{value}</strong>{dots ? <FormDots /> : null}{placeholder ? <small>Not in source</small> : null}</div>;
}

function ChangeReview({ label, players }: { label: string; players: PlayerView[] }) {
  return <section className="squad-page__review-section"><h3>{label}</h3>{players.length === 0 ? <p>None</p> : players.map((player) => <PlayerIdentity key={player.id} player={player} />)}</section>;
}

function buildSquadChangeValidation(additions: PlayerView[], removals: PlayerView[]): string[] {
  if (additions.length === removals.length) return [];
  if (additions.length > removals.length) return [`Remove ${additions.length - removals.length} more player${additions.length - removals.length === 1 ? '' : 's'}`];
  return [`Add ${removals.length - additions.length} draw-won player${removals.length - additions.length === 1 ? '' : 's'}`];
}

function uniqueTradeTeams(players: PlayerView[], ownTeamId: string): TeamRef[] {
  const teams = new Map<string, TeamRef>();
  players.forEach((player) => {
    if (player.draftTeam && player.draftTeam.id !== ownTeamId) teams.set(player.draftTeam.id, player.draftTeam);
  });
  return [...teams.values()].sort((left, right) => left.name.localeCompare(right.name));
}

function matchesQuery(player: PlayerView, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return player.displayName.toLowerCase().includes(normalized)
    || player.team.toLowerCase().includes(normalized)
    || player.position.toLowerCase().includes(normalized);
}

function lineupGroups(players: PlayerView[], attackDirection: AttackDirection) {
  const definitions: Array<{ slot: TeamSelectionSlot; label: string; description: string }> = [
    { slot: 'starter', label: 'Starting XI', description: 'Legal matchday formation' },
    { slot: 'bench', label: 'Bench', description: '1 goalkeeper + outfield substitutes 1–4' },
    { slot: 'reserve', label: 'Reserves', description: 'Not in the matchday squad' },
  ];
  return definitions
    .map((definition) => ({
      ...definition,
      players: players
        .filter((player) => (player.slot ?? 'reserve') === definition.slot)
        .sort((left, right) => {
          if (definition.slot !== 'starter') return sortBySlot(left, right);
          const positionOrder = attackDirection === 'down'
            ? ['GKP', 'DEF', 'MID', 'FWD']
            : ['FWD', 'MID', 'DEF', 'GKP'];
          return positionOrder.indexOf(normalizePosition(left.position)) - positionOrder.indexOf(normalizePosition(right.position))
            || sortBySlot(left, right);
        }),
    }))
    .filter((group) => group.players.length > 0);
}

function sortBySlot(left: PlayerView, right: PlayerView): number {
  return (left.slotOrder ?? Number.MAX_SAFE_INTEGER) - (right.slotOrder ?? Number.MAX_SAFE_INTEGER);
}

export function selectionIsValid(players: TeamSelectionPlayer[]): boolean {
  const starters = players.filter((player) => player.slot === 'starter');
  const bench = players.filter((player) => player.slot === 'bench');
  const reserves = players.filter((player) => player.slot === 'reserve');
  const captainCount = players.filter((player) => player.captain).length;
  const viceCaptainCount = players.filter((player) => player.viceCaptain).length;
  if (captainCount !== 1 || viceCaptainCount !== 1) return false;
  if (players.length !== 20) {
    return starters.length === 3 && bench.length === 1 && reserves.length === 1;
  }
  if (starters.length !== 11 || bench.length !== 5 || reserves.length !== 4) return false;

  for (const [position, [minimum, maximum]] of Object.entries(STARTER_LIMITS)) {
    const count = starters.filter((player) => normalizePosition(player.position) === position).length;
    if (count < minimum || count > maximum) return false;
  }

  const benchGoalkeepers = bench.filter((player) => normalizePosition(player.position) === 'GKP');
  const benchOutfield = bench.filter((player) => normalizePosition(player.position) !== 'GKP');
  const captain = players.find((player) => player.captain);
  const viceCaptain = players.find((player) => player.viceCaptain);
  return benchGoalkeepers.length === 1
    && benchGoalkeepers[0].slotOrder === 0
    && benchOutfield.length === 4
    && benchOutfield.map((player) => player.slotOrder).sort((left, right) => left - right).join(',') === '1,2,3,4'
    && captain?.slot === 'starter'
    && viceCaptain?.slot === 'starter'
    && captain.id !== viceCaptain.id;
}

export function getSubstitutionOptions(
  players: TeamSelectionPlayer[],
  sourceId: string,
): SubstitutionOption[] {
  const source = players.find((player) => player.id === sourceId);
  if (!source) return [];

  return players
    .filter((target) => target.id !== source.id)
    .filter((target) => target.slot !== source.slot || target.slot === 'bench')
    .map((target) => {
      const benchPlayer = benchEntrantForSubstitution(source, target);
      const possibleBenchOrders = benchPlayer
        ? benchOrdersForPosition(benchPlayer.position)
        : [null];
      const legalBenchOrders = possibleBenchOrders.filter((order) => (
        isMeaningfulSubstitution(players, source, target, order)
      ));
      if (legalBenchOrders.length === 0) return null;
      const benchOrders = legalBenchOrders.filter(
        (order): order is BenchSlotOrder => order !== null,
      );
      return {
        target,
        benchOrders,
        defaultBenchOrder: benchPlayer
          ? preferredBenchOrder(source, target, benchOrders)
          : null,
      };
    })
    .filter((option): option is SubstitutionOption => option !== null)
    .sort((left, right) => (
      lineupSlotRank(left.target.slot) - lineupSlotRank(right.target.slot)
      || left.target.slotOrder - right.target.slotOrder
      || left.target.name.localeCompare(right.target.name)
    ));
}

function isMeaningfulSubstitution(
  players: TeamSelectionPlayer[],
  source: TeamSelectionPlayer,
  target: TeamSelectionPlayer,
  benchOrder: BenchSlotOrder | null,
): boolean {
  const nextPlayers = applySubstitution(players, source.id, target.id, benchOrder);
  if (!selectionIsValid(nextPlayers)) return false;
  const nextSource = nextPlayers.find((player) => player.id === source.id);
  const nextTarget = nextPlayers.find((player) => player.id === target.id);
  return nextSource?.slot !== source.slot
    || nextSource?.slotOrder !== source.slotOrder
    || nextTarget?.slot !== target.slot
    || nextTarget?.slotOrder !== target.slotOrder;
}

function benchEntrantForSubstitution(
  source: TeamSelectionPlayer,
  target: TeamSelectionPlayer,
): TeamSelectionPlayer | null {
  if (source.slot === 'bench' && target.slot !== 'bench') return target;
  if (source.slot !== 'bench' && target.slot === 'bench') return source;
  return null;
}

function benchOrdersForPosition(position: string): BenchSlotOrder[] {
  return normalizePosition(position) === 'GKP'
    ? [0]
    : BENCH_SLOT_ORDERS.filter((order) => order !== 0);
}

function preferredBenchOrder(
  source: TeamSelectionPlayer,
  target: TeamSelectionPlayer,
  allowedOrders: BenchSlotOrder[],
): BenchSlotOrder {
  const currentOrder = source.slot === 'bench' ? source.slotOrder : target.slotOrder;
  return allowedOrders.includes(currentOrder as BenchSlotOrder)
    ? currentOrder as BenchSlotOrder
    : allowedOrders[0];
}

export function applySubstitution(
  players: TeamSelectionPlayer[],
  sourceId: string,
  targetId: string,
  benchOrder: BenchSlotOrder | null,
): TeamSelectionPlayer[] {
  const source = players.find((player) => player.id === sourceId);
  const target = players.find((player) => player.id === targetId);
  if (!source || !target) return players;

  if (source.slot === target.slot) {
    if (source.slot !== 'bench') return players;
    return normalizeLineupPlayers(players.map((player) => {
      if (player.id === source.id) return { ...player, slotOrder: target.slotOrder };
      if (player.id === target.id) return { ...player, slotOrder: source.slotOrder };
      return player;
    }));
  }

  const swapped = players.map((player) => {
    if (player.id === source.id) {
      return { ...player, slot: target.slot, slotOrder: target.slotOrder };
    }
    if (player.id === target.id) {
      return { ...player, slot: source.slot, slotOrder: source.slotOrder };
    }
    return player;
  });
  const benchPlayer = benchEntrantForSubstitution(source, target);
  return benchPlayer && benchOrder !== null
    ? applyBenchOrder(swapped, benchPlayer.id, benchOrder)
    : normalizeLineupPlayers(swapped);
}

function applyBenchOrder(
  players: TeamSelectionPlayer[],
  playerId: string,
  desiredOrder: BenchSlotOrder,
): TeamSelectionPlayer[] {
  const benchPlayer = players.find((player) => player.id === playerId && player.slot === 'bench');
  if (!benchPlayer) return normalizeLineupPlayers(players);
  if (desiredOrder === 0) {
    return normalizeLineupPlayers(players.map((player) => (
      player.id === playerId ? { ...player, slotOrder: 0 } : player
    )));
  }

  const remainingOutfield = players
    .filter((player) => player.slot === 'bench' && normalizePosition(player.position) !== 'GKP' && player.id !== playerId)
    .sort(sortTeamSelectionPlayers);
  const insertAt = Math.max(0, Math.min(remainingOutfield.length, desiredOrder - 1));
  remainingOutfield.splice(insertAt, 0, benchPlayer);
  const orderById = new Map(remainingOutfield.map((player, index) => [player.id, index + 1]));
  return normalizeLineupPlayers(players.map((player) => {
    const order = orderById.get(player.id);
    return order === undefined ? player : { ...player, slotOrder: order };
  }));
}

function captaincyChangesBetween(before: TeamSelectionPlayer[], after: TeamSelectionPlayer[]) {
  return ([['Captain', 'captain'], ['Vice', 'viceCaptain']] as const).flatMap(([role, key]) => {
    const from = before.find((player) => player[key]);
    const to = after.find((player) => player[key]);
    return from && to && from.id !== to.id ? [{ from: from.name, role, to: to.name }] : [];
  });
}

function lineupSlotRank(slot: TeamSelectionSlot): number {
  return slot === 'starter' ? 0 : slot === 'bench' ? 1 : 2;
}

function lineupAreaLabel(player: TeamSelectionPlayer): string {
  if (player.slot === 'starter') return 'Starting XI';
  if (player.slot === 'reserve') return 'Reserves';
  return benchSlotLabel(player.slotOrder);
}

function benchSlotLabel(order: number | null): string {
  return order === 0 ? 'Bench · GK' : `Bench · ${order}`;
}

export function normalizeLineupPlayers(players: TeamSelectionPlayer[]): TeamSelectionPlayer[] {
  const starters = players.filter((player) => player.slot === 'starter').sort(sortTeamSelectionPlayers);
  const bench = players.filter((player) => player.slot === 'bench').sort(sortTeamSelectionPlayers);
  const reserves = players.filter((player) => player.slot === 'reserve').sort(sortTeamSelectionPlayers);
  const fullSquad = players.length === 20;
  const captainId = fullSquad
    ? (starters.find((player) => player.captain) ?? starters.find((player) => player.viceCaptain) ?? starters[0])?.id
    : undefined;
  const viceCaptainId = fullSquad
    ? (starters.find((player) => player.viceCaptain && player.id !== captainId)?.id
      ?? starters.find((player) => player.id !== captainId)?.id)
    : undefined;

  const normalizeGroup = (group: TeamSelectionPlayer[], slot: TeamSelectionSlot) => {
    let outfieldOrder = 0;
    return group.map((player, index) => ({
      ...player,
      slot,
      slotOrder: slot === 'bench' && normalizePosition(player.position) === 'GKP'
        ? 0
        : slot === 'bench'
          ? ++outfieldOrder
          : index + 1,
      captain: fullSquad ? player.id === captainId : player.captain,
      viceCaptain: fullSquad ? player.id === viceCaptainId : player.viceCaptain,
    }));
  };

  return [
    ...normalizeGroup(starters, 'starter'),
    ...normalizeGroup(bench, 'bench'),
    ...normalizeGroup(reserves, 'reserve'),
  ];
}

function sortTeamSelectionPlayers(left: TeamSelectionPlayer, right: TeamSelectionPlayer): number {
  return left.slotOrder - right.slotOrder || left.name.localeCompare(right.name);
}

function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof TeamSelectionApiError && error.code === 'conflict') {
    const reason = typeof error.details.reason === 'string' ? error.details.reason : error.message;
    return `Lineup locked. ${reason}`;
  }
  if (error instanceof SquadApiError) return error.message;
  return fallback;
}

function formatDeadlineDate(deadlineAt: string): string {
  const deadline = new Date(deadlineAt);
  if (Number.isNaN(deadline.getTime())) return 'Deadline pending';
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
    weekday: 'short',
  }).format(deadline);
}

function formatCountdown(deadlineAt: string, now: number): string {
  const remainingSeconds = Math.max(0, Math.floor((new Date(deadlineAt).getTime() - now) / 1000));
  if (remainingSeconds <= 0) return 'Deadline passed';
  const days = Math.floor(remainingSeconds / 86_400);
  const hours = Math.floor((remainingSeconds % 86_400) / 3_600);
  const minutes = Math.floor((remainingSeconds % 3_600) / 60);
  const seconds = remainingSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function normalizePosition(position: string): string {
  const normalized = position.trim().toUpperCase();
  if (normalized === 'GK' || normalized === 'GOALKEEPER') return 'GKP';
  if (normalized === 'DEFENDER') return 'DEF';
  if (normalized === 'MIDFIELDER') return 'MID';
  if (normalized === 'FORWARD' || normalized === 'STRIKER') return 'FWD';
  return normalized;
}

function firstNumber(...values: Array<number | null | undefined>): number | null {
  return values.find((value): value is number => typeof value === 'number') ?? null;
}

function settledValue<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === 'fulfilled' ? result.value : null;
}

function formatMetric(value: number | null): string {
  return value === null || Number.isNaN(value) ? '—' : value.toFixed(1);
}

function formatInteger(value: number | null): string {
  return value === null || Number.isNaN(value) ? '—' : String(value);
}

export function formatFixtureLabel(player: Pick<PlayerView, 'nextOpponent' | 'nextFixtureIsHome'>): string {
  if (!player.nextOpponent) return 'Next —';
  return formatOpponentFixtureLabel(player.nextOpponent, player.nextFixtureIsHome === true);
}

function formatOpponentFixtureLabel(opponent: string | null, isHome: boolean): string {
  if (!opponent) return '—';
  return isHome ? opponent.toUpperCase() : opponent.toLowerCase();
}

const fixtureDifficultyLabels = ['Very easy', 'Easy', 'Balanced', 'Hard', 'Very challenging'] as const;

function normalizedFixtureDifficulty(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || Number.isNaN(value)) return null;
  return Math.min(5, Math.max(1, Math.round(value)));
}

export function fixtureOpponentClassName(value: number | null | undefined): string {
  const rating = normalizedFixtureDifficulty(value);
  return rating === null ? 'squad-page__opponent' : `squad-page__opponent squad-page__opponent--fdr-${rating}`;
}

export function fixtureDifficultyTitle(value: number | null | undefined): string | undefined {
  const rating = normalizedFixtureDifficulty(value);
  return rating === null ? undefined : `${fixtureDifficultyLabels[rating - 1]} fixture`;
}

export { formBand, shortPlayerName } from './components/player/PlayerCard';

function StatusMessage({ onNavigate, text }: { onNavigate?: (href: string) => void; text: string }) {
  const match = text.match(/^(.*?)(\/rules#[a-z-]+)(\.?$)/);
  if (!match) return text;
  const [, before, href, punctuation] = match;
  const label = href.split('#')[1].replaceAll('-', ' ');
  return <>{before}<a href={href} onClick={(event) => { if (onNavigate) { event.preventDefault(); onNavigate(href); } }}>Review {label}</a>{punctuation}</>;
}
