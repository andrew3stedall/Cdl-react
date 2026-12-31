import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CircleX,
  Ellipsis,
  Repeat2,
  X,
  type LucideIcon,
} from 'lucide-react';

import { Button } from './components/ui/button';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { Toggle } from '@ui-sdk/react/toggle';
import { Modal, ModalClose, ModalTitle } from './components/ui/modal';
import { OpponentFdrBadge, PlayerCard, type PlayerCardPlayer } from './components/player/PlayerCard';
import { CombinedFormMinutesChart, type CombinedFormMinutesFixture } from './components/player/CombinedFormMinutesChart';
import { PlayerPicker } from './components/player/PlayerPicker';
import { PlayerChartGrid, PlayerChartYAxis, PlayerChartZeroLine } from './components/player/PlayerChartGrid';
import {
  PlayerChartDetailDialog,
  type PlayerChartDetailSection,
  type PlayerChartDetailSummaryItem,
} from './components/player/PlayerChartDetailDialog';
import { earnedDefensiveContributionPoints, type PlayerStatSummary } from './components/player/PlayerStatIcons';
import {
  chartFixtureSlots,
  fdrStyleFor,
  formatNullableNumber,
  formatOpponentLabel,
  PROFILE_CHART_COLUMN_COUNT,
} from './components/player/player-chart-utils';
import {
  fixtureDifficultyTitle,
  applySubstitution,
  getSubstitutionOptions,
  type SubstitutionOption,
} from './SquadPage';
import { availabilityChance, getAvailabilityIssue, type AvailabilityIssue } from './player-availability';
import { formHistoryFromRows, toPlayerCardFormHistory } from './player-form';
import {
  HttpSquadClient,
  type SquadApiHistoryResponse,
  type SquadApiOpponentDefensiveHistory,
  type SquadApiNextFixture,
  type SquadApiPlayer,
  type SquadApiUpcomingFixture,
  type SquadApiSummary,
  type PlayerProfileSquadClient,
} from './squad-api';
import {
  HttpTeamSelectionClient,
  type TeamSelectionClient,
  type TeamSelectionPlayer,
  type TeamSelectionSnapshot,
} from './team-selection-api';
import { useOptionalThemePreset } from './theme-preset-provider';
import { invalidateData, subscribeDataFreshness } from './data-freshness';
import './player-profile.css';

const defaultSquadClient = new HttpSquadClient();
const defaultTeamSelectionClient = new HttpTeamSelectionClient();

interface PlayerProfilePageProps {
  initialPlayer?: SquadApiPlayer;
  initialSelection?: TeamSelectionSnapshot | null;
  onClose?: () => void;
  onNavigate?: (href: string) => void;
  onCompare?: () => void;
  onStartSubstitution?: () => void;
  /** Why a removal can't be confirmed right now. */
  removalBlockedReason?: string;
  onSquadChange?: (summary: SquadApiSummary) => void;
  onSelectionChange?: (selection: TeamSelectionSnapshot, options?: { persisted?: boolean }) => void;
  onTrade?: () => void;
  actionBar?: ReactNode;
  actionBarLabel?: string;
  playerId: string;
  presentation?: 'page' | 'drawer';
  showActions?: boolean;
  squadClient?: PlayerProfileSquadClient;
  teamSelectionClient?: TeamSelectionClient;
}

type ProfileSquadStatus = TeamSelectionPlayer['slot'] | null;
type Captaincy = 'captain' | 'vice_captain' | null;
type ActionSheet = 'bench' | 'remove' | null;
type PendingAction = 'history' | 'lineup' | 'remove' | null;

export type ProfileFixture = CombinedFormMinutesFixture & { gameweek: number };
type ChartDetailSelection =
  | { kind: 'form'; fixture: ProfileFixture; playerName?: string }
  | { kind: 'opponent'; fixture: SquadApiOpponentDefensiveHistory; playerName?: string };

interface ProfileNextFixture {
  fixture_id: number | string;
  gameweek?: number | null;
  opponent_team_id: number | string;
  opponent_name?: string | null;
  opponent_short_name?: string | null;
  difficulty?: number | null;
  is_home: boolean;
  opponent_difficulty?: number | null;
}

export function PlayerProfilePage({
  initialPlayer,
  initialSelection,
  onClose,
  onNavigate,
  onCompare,
  onStartSubstitution,
  removalBlockedReason,
  onSquadChange,
  onSelectionChange,
  onTrade,
  actionBar,
  actionBarLabel = 'Player actions',
  playerId,
  presentation = 'page',
  showActions = true,
  squadClient = defaultSquadClient,
  teamSelectionClient = defaultTeamSelectionClient,
}: PlayerProfilePageProps) {
  const initialPlayerRef = useRef(initialPlayer);
  const themePreset = useOptionalThemePreset();
  const fdrDisplayMode = themePreset?.fdrDisplayMode ?? 'font';
  const [player, setPlayer] = useState<SquadApiPlayer | null>(initialPlayer ?? null);
  const [loadedPlayerId, setLoadedPlayerId] = useState<string | null>(initialPlayer ? playerId : null);
  const [history, setHistory] = useState<SquadApiHistoryResponse | null>(null);
  const [loadedHistoryPlayerId, setLoadedHistoryPlayerId] = useState<string | null>(null);
  const [selection, setSelection] = useState<TeamSelectionSnapshot | null>(initialSelection ?? null);
  const [loading, setLoading] = useState(initialPlayer == null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionSheet, setActionSheet] = useState<ActionSheet>(null);
  const [selectedSubstitution, setSelectedSubstitution] = useState<SubstitutionOption | null>(null);
  const [replacementPlayers, setReplacementPlayers] = useState<SquadApiPlayer[]>([]);
  const [replacementId, setReplacementId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [chartDetail, setChartDetail] = useState<ChartDetailSelection | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => subscribeDataFreshness('player-profile', ['squad', 'lineup', 'global'], () => {
    setRefreshKey((current) => current + 1);
  }), []);

  useEffect(() => {
    initialPlayerRef.current = initialPlayer;
  }, [initialPlayer]);

  useEffect(() => {
    let mounted = true;
    setLoading((current) => current && initialPlayerRef.current == null);
    setHistoryLoading(true);
    setLoadError(null);
    setHistoryError(null);
    setSelectionError(null);
    setNotice(null);
    const seedPlayer = initialPlayerRef.current;
    const playerPromise = seedPlayer && refreshKey === 0
      ? Promise.resolve(seedPlayer)
      : squadClient.getPlayer
        ? squadClient.getPlayer(playerId)
        : Promise.reject(new Error('Player could not be loaded.'));
    const historyPromise = squadClient.getPlayerHistory(playerId);
    const selectionPromise = initialSelection !== undefined
      ? Promise.resolve(initialSelection)
      : teamSelectionClient.getTeamSelection();

    void playerPromise.then((nextPlayer) => {
      if (!mounted) return;
      setPlayer(nextPlayer);
      setLoadedPlayerId(playerId);
      setLoadError(null);
      setLoading(false);
    }, (error: unknown) => {
      if (!mounted) return;
      setLoadError(error instanceof Error ? error.message : 'Player could not be loaded.');
      setLoading(false);
    });
    void historyPromise.then((nextHistory) => {
      if (!mounted) return;
      setHistory(nextHistory);
      setLoadedHistoryPlayerId(playerId);
      setHistoryError(null);
      setHistoryLoading(false);
    }, (error: unknown) => {
      if (!mounted) return;
      setHistory(null);
      setLoadedHistoryPlayerId(playerId);
      setHistoryError(error instanceof Error ? error.message : 'Player history is unavailable.');
      setHistoryLoading(false);
    });
    void selectionPromise.then((nextSelection) => {
      if (!mounted) return;
      setSelection(nextSelection);
      setSelectionError(null);
    }, (error: unknown) => {
      if (!mounted) return;
      setSelectionError(error instanceof Error ? error.message : 'Squad status is unavailable.');
    });
    return () => {
      mounted = false;
    };
  }, [playerId, refreshKey, squadClient, teamSelectionClient]);

  const selectedLineupPlayer = selection?.players.find((candidate) => candidate.id === playerId) ?? null;
  const squadStatus: ProfileSquadStatus = selectedLineupPlayer?.slot ?? null;
  const captaincy: Captaincy = selectedLineupPlayer?.captain
    ? 'captain'
    : selectedLineupPlayer?.viceCaptain
      ? 'vice_captain'
      : null;
  const currentHistory = loadedHistoryPlayerId === playerId ? history : null;
  const currentHistoryLoading = loadedHistoryPlayerId !== playerId || historyLoading;
  const currentHistoryError = loadedHistoryPlayerId === playerId ? historyError : null;
  const playerPosition = player?.position ?? null;
  const formFixtures = useMemo(
    () => (currentHistory?.history ?? []).map((row) => mapHistoryFixture(row, playerPosition)).slice(-10),
    [currentHistory, playerPosition],
  );
  const nextFixtures = useMemo(
    () => selectNextGameweekFixtures(
      player?.next_fixtures !== undefined && player.next_fixtures !== null
        ? player.next_fixtures
        : player?.next_fixture
          ? [player.next_fixture]
          : currentHistory?.fixtures ?? [],
    ),
    [currentHistory, player],
  );
  const defensiveHistoryGroups = useMemo(
    () => currentHistory?.opponent_defensive_histories?.length
      ? currentHistory.opponent_defensive_histories
      : nextFixtures.length > 0 && currentHistory?.opponent_defensive_history?.length
        ? [{
            opponent_team_id: nextFixtures[0].opponent_team_id,
            opponent_name: nextFixtures[0].opponent_name,
            opponent_short_name: nextFixtures[0].opponent_short_name,
            fixtures: currentHistory.opponent_defensive_history,
          }]
        : [],
    [currentHistory, nextFixtures],
  );
  const substitutionOptions = useMemo(
    () => selection && selectedLineupPlayer
      ? getSubstitutionOptions(selection.players, selectedLineupPlayer.id)
      : [],
    [selectedLineupPlayer, selection],
  );
  const selectedReplacement = replacementPlayers.find((candidate) => candidate.id === replacementId) ?? null;
  const availability = player ? availabilityInfo(player) : null;
  const isLocked = selection?.fixtureLock.locked ?? true;

  function goBack() {
    if (onClose) {
      onClose();
      return;
    }
    if (onNavigate) {
      onNavigate('/squad');
      return;
    }
    window.history.back();
  }

  function openBenchActions() {
    setSelectedSubstitution(null);
    setActionSheet('bench');
  }

  async function saveLineup(nextPlayers: TeamSelectionPlayer[], successMessage: string) {
    setPendingAction('lineup');
    setNotice(null);
    try {
      const updated = await teamSelectionClient.saveLineup(nextPlayers);
      setSelection(updated);
      onSelectionChange?.(updated);
      setActionSheet(null);
      setSelectedSubstitution(null);
      setNotice(successMessage);
      invalidateData(['lineup', 'squad'], 'player-profile');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to update the lineup.');
    } finally {
      setPendingAction(null);
    }
  }

  function changeCaptaincy(role: 'captain' | 'vice_captain') {
    if (!selection || !selectedLineupPlayer || selectedLineupPlayer.slot !== 'starter' || isLocked) return;
    const currentCaptain = selection.players.find((candidate) => candidate.captain);
    const currentVice = selection.players.find((candidate) => candidate.viceCaptain);
    if (role === 'captain' && currentCaptain?.id === playerId) return;
    if (role === 'vice_captain' && currentVice?.id === playerId) return;

    const nextPlayers = selection.players.map((candidate) => {
      if (candidate.id === playerId) {
        return {
          ...candidate,
          captain: role === 'captain',
          viceCaptain: role === 'vice_captain',
        };
      }
      if (role === 'captain') {
        return {
          ...candidate,
          captain: false,
          viceCaptain: candidate.id === currentCaptain?.id && currentVice?.id === playerId
            ? true
            : candidate.viceCaptain,
        };
      }
      return {
        ...candidate,
        viceCaptain: false,
        captain: candidate.id === currentVice?.id && currentCaptain?.id === playerId
          ? true
          : candidate.captain,
      };
    });
    const nextSelection = { ...selection, players: nextPlayers };
    if (onSelectionChange) {
      setSelection(nextSelection);
      onSelectionChange(nextSelection, { persisted: false });
      setNotice(role === 'captain' ? 'Captain changed. Not saved.' : 'Vice-captain changed. Not saved.');
      return;
    }
    void saveLineup(nextPlayers, role === 'captain' ? 'Captaincy updated.' : 'Vice-captaincy updated.');
  }

  async function openRemoveActions() {
    setActionSheet('remove');
    setReplacementPlayers([]);
    setReplacementId(null);
    setPendingAction('remove');
    setNotice(null);
    if (!squadClient.getChanges) {
      setNotice('Player management is unavailable from this view.');
      setPendingAction(null);
      return;
    }
    try {
      const changes = await squadClient.getChanges();
      const availablePlayers = Array.isArray(changes.available_to_add) ? changes.available_to_add : [];
      setReplacementPlayers(availablePlayers);
      if (availablePlayers.length === 0) {
        setNotice('No active replacement rights are available. Squad removal requires a replacement.');
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Available replacements could not be loaded.');
    } finally {
      setPendingAction(null);
    }
  }

  async function confirmRemoval() {
    if (isLocked || !selectedReplacement || !player) return;
    if (!squadClient.applyChanges) {
      setNotice('Player management is unavailable from this view.');
      return;
    }
    setPendingAction('remove');
    setNotice(null);
    try {
      const updatedSummary = await squadClient.applyChanges([selectedReplacement.id], [player.id]);
      onSquadChange?.(updatedSummary);
      invalidateData(['squad', 'lineup'], 'player-profile');
      setActionSheet(null);
      try {
        const updatedSelection = await teamSelectionClient.getTeamSelection();
        setSelection(updatedSelection);
        onSelectionChange?.(updatedSelection);
        setNotice(`${player.display_name} was removed and replaced by ${selectedReplacement.display_name}.`);
      } catch {
        setNotice(`${player.display_name} was removed and replaced by ${selectedReplacement.display_name}. Lineup refresh is unavailable; retry loading data.`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to remove this player.');
    } finally {
      setPendingAction(null);
    }
  }

  async function confirmSubstitution() {
    if (!selection || !selectedLineupPlayer || !selectedSubstitution || isLocked) return;
    const benchOrder = selectedSubstitution.defaultBenchOrder ?? selectedSubstitution.benchOrders[0] ?? null;
    const nextPlayers = applySubstitution(
      selection.players,
      selectedLineupPlayer.id,
      selectedSubstitution.target.id,
      benchOrder,
    );
    await saveLineup(nextPlayers, `${player?.display_name ?? 'Player'} swapped with ${selectedSubstitution.target.name}.`);
  }

  if (loading || (loadedPlayerId !== playerId && !loadError)) {
    return <ProfileState title="Loading player profile…" />;
  }
  if (loadError || !player) {
    return <ProfileState error={loadError ?? 'Player could not be found.'} onBack={goBack} title="Player profile unavailable" />;
  }

  const availabilityNews = (availability !== null || availabilityChance(player.chance_of_playing_next_round) !== null)
    ? player.availability_news?.trim() || null
    : null;

  const replacementOptions = replacementPlayers.map((candidate) => ({ id: candidate.id, displayName: candidate.display_name, player: candidate }));
  const Root = presentation === 'drawer' ? 'section' : 'main';
  return (
    <Root
      aria-label={`Player profile for ${player.display_name}`}
      className={`player-profile${presentation === 'drawer' ? ' player-profile--drawer' : ''}`}
      data-actions-visible={showActions || actionBar !== undefined}
      data-presentation={presentation}
    >
      {presentation === 'drawer' ? <span aria-hidden="true" className="player-profile__sheet-handle" /> : null}
      <header className="player-profile__mobile-header">
        {presentation === 'drawer' ? null : <button aria-label="Back to squad" className="player-profile__icon-button" onClick={goBack} type="button"><ArrowLeft aria-hidden="true" size={20} /></button>}
        <PlayerCard
          ariaLabel={`Player card for ${player.display_name}`}
          className="player-profile__header-player-card"
          formPosition="hidden"
          layout="token"
          player={toPlayerCardPlayer(player, nextFixtures, captaincy, currentHistory ? toPlayerCardFormHistory(formHistoryFromRows(currentHistory.history)) : undefined)}
          size="md"
        />
        <div className="player-profile__identity">
          <h1>{player.display_name}</h1>
          <p>{[player.position, player.epl_team.name, player.points === null || player.points === undefined ? null : `${player.points} pts`].filter(Boolean).join(' · ')}{nextFixtures[0] ? <> · <OpponentFdrBadge difficulty={nextFixtures[0].difficulty} label={formatOpponentLabel(nextFixtures[0].opponent_short_name ?? null, nextFixtures[0].is_home)} title={fixtureDifficultyTitle(nextFixtures[0].difficulty)} /></> : null}</p>
        </div>
        <div className="player-profile__header-actions">
          {showActions ? (
            <Menu>
              <MenuTrigger aria-label="Open player actions" className="player-profile__icon-button"><Ellipsis aria-hidden="true" size={21} /></MenuTrigger>
              <MenuContent className="player-profile__overflow-menu">
                {onCompare ? <MenuItem onSelect={onCompare} value="compare">Compare player</MenuItem> : null}
                {onTrade ? <MenuItem onSelect={onTrade} value="trade">Plan trade</MenuItem> : null}
                <MenuItem onSelect={goBack} value="back">Return to squad</MenuItem>
              </MenuContent>
            </Menu>
          ) : null}
          {presentation === 'drawer' ? <button aria-label="Close player profile" className="player-profile__icon-button" onClick={goBack} type="button"><X aria-hidden="true" size={20} /></button> : null}
        </div>
      </header>

      <div className="player-profile__content">
      {availabilityNews ? (
        <PlayerAvailabilityNews chance={player.chance_of_playing_next_round} news={availabilityNews} severity={getAvailabilityIssue(player)?.severity} />
      ) : null}
      {selectionError ? <p className="player-profile__inline-error" role="alert">{selectionError}</p> : null}

      <ChartCard compact title="Form & minutes">
        {currentHistoryLoading ? <ChartEmpty message="Loading form and minutes…" /> : currentHistoryError ? <ChartEmpty message={`Form and minutes history unavailable: ${currentHistoryError}`} /> : formFixtures.length > 0 ? <CombinedFormMinutesChart fixtureCount={profileColumnCount(formFixtures.length)} fixtures={formFixtures} fdrDisplayMode={fdrDisplayMode} onFixtureClick={(fixture) => setChartDetail({ kind: 'form', fixture: fixture as ProfileFixture })} /> : <ChartEmpty message="No completed FPL fixture history is available." />}
      </ChartCard>

      {defensiveHistoryGroups.length > 0 ? defensiveHistoryGroups.map((group) => {
        const groupOpponent = group.opponent_name ?? group.opponent_short_name ?? 'Opponent';
        const upcomingFixture = nextFixtures.find((fixture) => String(fixture.opponent_team_id) === String(group.opponent_team_id));
        const latestFixture = group.fixtures.at(-1);
        const groupOpponentShortName = group.opponent_short_name ?? groupOpponent;
        const opponentDifficulty = upcomingFixture?.difficulty ?? latestFixture?.difficulty ?? null;
        const opponentIsHome = upcomingFixture?.is_home ?? latestFixture?.is_home ?? false;
        return <ChartCard
          ariaLabel={`Points against ${groupOpponent}`}
          className="player-profile__chart-card--full"
          heading={<OpponentChartHeading difficulty={opponentDifficulty} headingId={`opponent-${group.opponent_team_id}`} label={formatOpponentLabel(groupOpponentShortName, opponentIsHome)} title={fixtureDifficultyTitle(opponentDifficulty)} />}
          key={group.opponent_team_id}
        >
          {currentHistoryLoading ? <ChartEmpty message="Loading opponent history…" /> : group.fixtures.length > 0 ? <DefensiveChart fixtureCount={profileColumnCount(group.fixtures.length)} fixtures={group.fixtures} fdrDisplayMode={fdrDisplayMode} onFixtureClick={(fixture) => setChartDetail({ kind: 'opponent', fixture })} /> : <ChartEmpty message={`No cached defensive history is available for ${groupOpponent}.`} />}
        </ChartCard>;
      }) : null}


      {notice ? <p className="player-profile__notice" role="status">{notice}</p> : null}
      {presentation === 'drawer' ? <div aria-hidden="true" className="player-profile__scroll-end-spacer" /> : null}
      </div>

      {actionBar !== undefined || showActions ? (
        <div aria-label={actionBarLabel} className="player-profile__action-bar" role="group">
          {actionBar ?? (
            <>
              <ActionButton
                disabled={isLocked || selectedLineupPlayer === null || pendingAction !== null}
                icon={Repeat2}
                label="Sub"
                onClick={onStartSubstitution ?? openBenchActions}
              />
              <ActionButton
                active={captaincy === 'captain'}
                disabled={isLocked || squadStatus !== 'starter' || captaincy === 'captain' || pendingAction !== null}
                visual={<PlayerRoleBadge role="captain" />}
                label="Captain"
                onClick={() => changeCaptaincy('captain')}
              />
              <ActionButton
                active={captaincy === 'vice_captain'}
                disabled={isLocked || squadStatus !== 'starter' || captaincy === 'vice_captain' || pendingAction !== null}
                visual={<PlayerRoleBadge role="vice" />}
                accessibleLabel="Vice-captain"
                label="Vice"
                onClick={() => changeCaptaincy('vice_captain')}
              />
              <ActionButton
                danger
                disabled={isLocked || player.status !== 'owned' || pendingAction !== null}
                icon={CircleX}
                label={pendingAction === 'remove' ? 'Loading…' : 'Remove'}
                onClick={() => void openRemoveActions()}
              />
            </>
          )}
        </div>
      ) : null}

      {actionSheet === 'bench' ? (
        <ActionDialog onClose={() => setActionSheet(null)} title="Choose substitution">
          <div className="player-profile__action-options">
            {substitutionOptions.length === 0 ? <ChartEmpty message="No legal replacements are available for this formation." /> : substitutionOptions.map((option) => (
              <button
                aria-pressed={selectedSubstitution?.target.id === option.target.id}
                className="player-profile__action-option"
                key={option.target.id}
                onClick={() => setSelectedSubstitution(option)}
                type="button"
              >
                <span className="player-profile__action-option-player">
                  <PlayerCard formPosition="hidden" layout="list" player={toTeamSelectionCardPlayer(option.target)} showOpponent={false} size="xs" />
                  <small>{option.target.position} · {option.target.slot === 'bench' ? 'Bench' : 'Reserves'}</small>
                </span>
                <span aria-hidden="true">{selectedSubstitution?.target.id === option.target.id ? 'Selected' : 'Select'}</span>
              </button>
            ))}
          </div>
          <div className="player-profile__dialog-actions">
            <Button onClick={() => setActionSheet(null)} type="button" variant="ghost">Cancel</Button>
            <Button disabled={!selectedSubstitution || pendingAction !== null} onClick={() => void confirmSubstitution()} type="button">Apply swap</Button>
          </div>
        </ActionDialog>
      ) : null}

      {actionSheet === 'remove' ? (
        <ActionDialog onClose={() => setActionSheet(null)} title="Remove player">
          {replacementPlayers.length === 0 && pendingAction !== 'remove' ? <ChartEmpty message="No active replacement rights are available." /> : (
            <PlayerPicker
              disabled={pendingAction !== null}
              label="Replacement"
              matches={matchesPlayer}
              onPick={(replacement) => setReplacementId(replacement.id)}
              placeholder="Choose a replacement"
              players={replacementOptions}
              renderPlayer={(replacement) => <PlayerCard formPosition="hidden" layout="list" player={toPlayerCardPlayer(replacement.player)} row size="xs" />}
            />
          )}
          {selectedReplacement ? <div className="player-profile__replacement"><PlayerCard formPosition="hidden" layout="list" player={toPlayerCardPlayer(selectedReplacement)} row size="xs" /></div> : null}
          {removalBlockedReason ? <p className="player-profile__inline-error" role="status">{removalBlockedReason}</p> : null}
          <div className="player-profile__dialog-actions">
            <Button onClick={() => setActionSheet(null)} type="button" variant="ghost">Cancel</Button>
            <Button className="player-profile__danger-button" disabled={Boolean(removalBlockedReason) || !selectedReplacement || pendingAction !== null} onClick={() => void confirmRemoval()} type="button" variant="primary">Confirm removal</Button>
          </div>
        </ActionDialog>
      ) : null}

      {chartDetail ? (
        <PlayerChartDetailDialog
          kind={chartDetail.kind}
          onClose={() => setChartDetail(null)}
          sections={chartDetail.kind === 'form' ? formDetailSections(chartDetail.fixture) : opponentDetailSections(chartDetail.fixture)}
          subtitle={chartDetail.kind === 'form' ? `${player.display_name} · ${formatOpponentLabel(chartDetail.fixture.opponentShortName, chartDetail.fixture.isHome)}` : `Points against ${formatOpponentLabel(chartDetail.fixture.opponent_short_name ?? null, chartDetail.fixture.is_home)}`}
          summary={chartDetail.kind === 'form' ? formDetailSummary(chartDetail.fixture) : opponentDetailSummary(chartDetail.fixture)}
          title={chartDetail.kind === 'form' ? `GW${chartDetail.fixture.gameweek} · ${formatOpponentLabel(chartDetail.fixture.opponentShortName, chartDetail.fixture.isHome)}` : `${formatOpponentLabel(chartDetail.fixture.opponent_short_name ?? null, chartDetail.fixture.is_home)} · GW${chartDetail.fixture.gameweek ?? '—'}`}
        />
      ) : null}
    </Root>
  );
}

export function SubstitutionReviewDrawer({
  benchSlot,
  captaincyChanges = [],
  onCancel,
  onConfirm,
  pending = false,
  sourceDestination,
  sourceLabel,
  sourcePlayer,
  squadClient = defaultSquadClient,
  targetDestination,
  targetLabel,
  targetPlayer,
}: {
  /** Where the benched player goes, when there is a choice. */
  benchSlot?: { onChange: (order: number) => void; orders: number[]; playerName: string; value: number };
  captaincyChanges?: Array<{ from: string; role: string; to: string }>;
  onCancel: () => void;
  onConfirm: () => void;
  pending?: boolean;
  sourceDestination?: string;
  sourceLabel?: string;
  sourcePlayer: SquadApiPlayer;
  squadClient?: PlayerProfileSquadClient;
  targetDestination?: string;
  targetLabel?: string;
  targetPlayer: SquadApiPlayer;
}) {
  const themePreset = useOptionalThemePreset();
  const fdrDisplayMode = themePreset?.fdrDisplayMode ?? 'font';
  const [histories, setHistories] = useState<{ source: SquadApiHistoryResponse | null; target: SquadApiHistoryResponse | null }>({ source: null, target: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chartDetail, setChartDetail] = useState<ChartDetailSelection | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);
    void Promise.allSettled([
      squadClient.getPlayerHistory(sourcePlayer.id),
      squadClient.getPlayerHistory(targetPlayer.id),
    ]).then(([sourceResult, targetResult]) => {
      if (!mounted) return;
      const sourceHistory = sourceResult.status === 'fulfilled' ? sourceResult.value : null;
      const targetHistory = targetResult.status === 'fulfilled' ? targetResult.value : null;
      setHistories({ source: sourceHistory, target: targetHistory });
      if (!sourceHistory || !targetHistory) {
        setError('One or both player histories are unavailable.');
      }
      setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, [sourcePlayer.id, squadClient, targetPlayer.id]);

  const sourceFixtures = (histories.source?.history ?? []).map((row) => mapHistoryFixture(row, sourcePlayer.position)).slice(-5);
  const targetFixtures = (histories.target?.history ?? []).map((row) => mapHistoryFixture(row, targetPlayer.position)).slice(-5);
  const reviewGroups = [
    createReviewPlayerGroup('source', sourcePlayer, histories.source, sourceFixtures),
    createReviewPlayerGroup('target', targetPlayer, histories.target, targetFixtures),
  ] satisfies ReviewPlayerGroup[];
  const opponentFixtures = reviewGroups.flatMap((group) => chartFixtureSlots(group.opponent.fixtures, REVIEW_FIXTURE_COUNT));

  return (
    <section aria-labelledby="substitution-review-title" className="player-profile player-profile--drawer player-profile--substitution-review" data-presentation="drawer">
      <span aria-hidden="true" className="player-profile__sheet-handle" />
      <header className="player-profile__mobile-header">
        <h1 id="substitution-review-title">Review substitution</h1>
        <button aria-label="Cancel substitution" className="player-profile__icon-button" onClick={onCancel} type="button"><X aria-hidden="true" size={20} /></button>
      </header>

      <div className="player-profile__content">
        {sourceLabel && targetLabel ? (
          <ul aria-label="Lineup change" className="player-profile__swap-summary">
            <li><strong>{sourcePlayer.display_name}</strong><span>{sourceLabel} <ArrowRight aria-label="to" size={12} /> <b>{sourceDestination ?? targetLabel}</b></span></li>
            <li><strong>{targetPlayer.display_name}</strong><span>{targetLabel} <ArrowRight aria-label="to" size={12} /> <b>{targetDestination ?? sourceLabel}</b></span></li>
          </ul>
        ) : null}
        {captaincyChanges.length > 0 ? (
          <ul aria-label="Captaincy change" className="player-profile__swap-summary">
            {captaincyChanges.map((change) => <li key={change.role}><strong>{change.role}</strong><span>{change.from} <ArrowRight aria-label="to" size={12} /> <b>{change.to}</b></span></li>)}
          </ul>
        ) : null}
        {benchSlot ? (
          <div className="player-profile__bench-slot">
            <span aria-hidden="true">Bench slot</span>
            <SegmentedControl aria-label={`Bench slot for ${benchSlot.playerName}`} onValueChange={(next) => { if (next) benchSlot.onChange(Number(next)); }} value={String(benchSlot.value)}>
              {benchSlot.orders.map((order) => <SegmentedControlItem disabled={pending} key={order} value={String(order)}>{order}</SegmentedControlItem>)}
            </SegmentedControl>
          </div>
        ) : null}
        <section aria-label="Substitution players" className="player-profile__card player-profile__comparison-card">
          <ReviewFormMinutesChart
            fdrDisplayMode={fdrDisplayMode}
            groups={reviewGroups}
            loading={loading}
            onFixtureClick={(fixture, index) => setChartDetail({ kind: 'form', fixture, playerName: reviewGroups[index < REVIEW_FIXTURE_COUNT ? 0 : 1]?.player.display_name })}
          />
          <ChartCard className="player-profile__substitution-shared-chart" title="Points against">
            {opponentFixtures.every((fixture) => fixture === null) ? null : <ReviewChartGroupHeaders
              groups={reviewGroups.map((group) => ({
                ariaLabel: `Opponent group for ${group.opponent.name}`,
                content: <OpponentFdrBadge difficulty={group.opponent.difficulty} label={group.opponent.label} title={fixtureDifficultyTitle(group.opponent.difficulty)} />,
                id: group.id,
                slotCount: REVIEW_FIXTURE_COUNT,
              }))}
              label="Upcoming opponents"
            />}
            {loading ? <ChartEmpty message="Loading opponent history…" /> : opponentFixtures.every((fixture) => fixture === null) ? <ChartEmpty message="No opponent history" /> : <DefensiveChart fixtureCount={REVIEW_CHART_SLOT_COUNT} fixtures={opponentFixtures} fdrDisplayMode={fdrDisplayMode} groupBreakAfter={REVIEW_FIXTURE_COUNT} onFixtureClick={(fixture, index) => setChartDetail({ kind: 'opponent', fixture, playerName: reviewGroups[index < REVIEW_FIXTURE_COUNT ? 0 : 1]?.player.display_name })} />}
          </ChartCard>
          {!loading && error ? <p className="player-profile__inline-error" role="status">{error} Form and minutes may be incomplete.</p> : null}
        </section>
        <div aria-hidden="true" className="player-profile__scroll-end-spacer" />
      </div>

      <div aria-label="Substitution review actions" className="player-profile__review-actions" role="group">
        <span>Save lineup to confirm</span>
        <Button disabled={pending} onClick={onCancel} type="button" variant="ghost">Cancel</Button>
        <Button disabled={pending} onClick={onConfirm} type="button">
          <Repeat2 aria-hidden="true" size={16} />
          {pending ? 'Applying…' : 'Apply swap'}
        </Button>
      </div>

      {chartDetail ? (
        <PlayerChartDetailDialog
          kind={chartDetail.kind}
          onClose={() => setChartDetail(null)}
          sections={chartDetail.kind === 'form' ? formDetailSections(chartDetail.fixture) : opponentDetailSections(chartDetail.fixture)}
          subtitle={chartDetail.kind === 'form' ? `${chartDetail.playerName ?? 'Player'} · ${formatOpponentLabel(chartDetail.fixture.opponentShortName, chartDetail.fixture.isHome)}` : `${chartDetail.playerName ? `${chartDetail.playerName} · ` : ''}Points against ${formatOpponentLabel(chartDetail.fixture.opponent_short_name ?? null, chartDetail.fixture.is_home)}`}
          summary={chartDetail.kind === 'form' ? formDetailSummary(chartDetail.fixture) : opponentDetailSummary(chartDetail.fixture)}
          title={chartDetail.kind === 'form' ? `GW${chartDetail.fixture.gameweek} · ${formatOpponentLabel(chartDetail.fixture.opponentShortName, chartDetail.fixture.isHome)}` : `${formatOpponentLabel(chartDetail.fixture.opponent_short_name ?? null, chartDetail.fixture.is_home)} · GW${chartDetail.fixture.gameweek ?? '—'}`}
        />
      ) : null}
    </section>
  );
}

/** The form/minutes comparison used in substitution review, without substitution actions or opponent chart. */
export function PlayerFormMinutesComparison({
  firstPlayer,
  secondPlayer,
  squadClient = defaultSquadClient,
}: {
  firstPlayer: SquadApiPlayer;
  secondPlayer: SquadApiPlayer;
  squadClient?: PlayerProfileSquadClient;
}) {
  const themePreset = useOptionalThemePreset();
  const fdrDisplayMode = themePreset?.fdrDisplayMode ?? 'font';
  const [histories, setHistories] = useState<{ first: SquadApiHistoryResponse | null; second: SquadApiHistoryResponse | null }>({ first: null, second: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chartDetail, setChartDetail] = useState<Extract<ChartDetailSelection, { kind: 'form' }> | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);
    void Promise.allSettled([
      squadClient.getPlayerHistory(firstPlayer.id),
      squadClient.getPlayerHistory(secondPlayer.id),
    ]).then(([firstResult, secondResult]) => {
      if (!mounted) return;
      const firstHistory = firstResult.status === 'fulfilled' ? firstResult.value : null;
      const secondHistory = secondResult.status === 'fulfilled' ? secondResult.value : null;
      setHistories({ first: firstHistory, second: secondHistory });
      if (!firstHistory || !secondHistory) setError('One or both player histories are unavailable.');
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [firstPlayer.id, secondPlayer.id, squadClient]);

  const groups = [firstPlayer, secondPlayer].map((player, index) => {
    const history = index === 0 ? histories.first : histories.second;
    const fixtures = (history?.history ?? []).map((row) => mapHistoryFixture(row, player.position)).slice(-REVIEW_FIXTURE_COUNT);
    return { fixtures, id: index === 0 ? 'first' : 'second', player };
  });
  return <div className="player-profile__comparison-chart">
    <ReviewFormMinutesChart
      fdrDisplayMode={fdrDisplayMode}
      groups={groups}
      loading={loading}
      onFixtureClick={(fixture, index) => setChartDetail({ kind: 'form', fixture, playerName: groups[index < REVIEW_FIXTURE_COUNT ? 0 : 1]?.player.display_name })}
      playersLabel="Trade comparison players"
    />
    {!loading && error ? <p className="player-profile__inline-error" role="status">{error}</p> : null}
      {chartDetail ? <PlayerChartDetailDialog
      kind="form"
      onClose={() => setChartDetail(null)}
      sections={formDetailSections(chartDetail.fixture)}
      subtitle={`${chartDetail.playerName ?? 'Player'} · ${formatOpponentLabel(chartDetail.fixture.opponentShortName, chartDetail.fixture.isHome)}`}
      summary={formDetailSummary(chartDetail.fixture)}
      title={`GW${chartDetail.fixture.gameweek} · ${formatOpponentLabel(chartDetail.fixture.opponentShortName, chartDetail.fixture.isHome)}`}
    /> : null}
  </div>;
}

/** Form and minutes chart for every selected trade asset. */
export function PlayerFormMinutesGroupComparison({ players, squadClient = defaultSquadClient }: {
  players: SquadApiPlayer[];
  squadClient?: PlayerProfileSquadClient;
}) {
  const themePreset = useOptionalThemePreset();
  const fdrDisplayMode = themePreset?.fdrDisplayMode ?? 'font';
  const [histories, setHistories] = useState<Record<string, SquadApiHistoryResponse | null>>({});
  const [loading, setLoading] = useState(false);
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [chartDetail, setChartDetail] = useState<{ fixture: ProfileFixture; playerName: string } | null>(null);
  const playerKey = players.map((player) => player.id).join('|');

  useEffect(() => {
    let mounted = true;
    if (players.length === 0) {
      setHistories({});
      setFailedIds([]);
      setLoading(false);
      return () => { mounted = false; };
    }
    setLoading(true);
    setFailedIds([]);
    void Promise.all(players.map(async (player) => {
      try { return [player.id, await squadClient.getPlayerHistory(player.id)] as const; }
      catch { return [player.id, null] as const; }
    })).then((results) => {
      if (!mounted) return;
      setHistories(Object.fromEntries(results));
      setFailedIds(results.filter(([, history]) => history === null).map(([id]) => id));
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [playerKey, squadClient]);

  const groups = players.map((player) => ({
    fixtures: (histories[player.id]?.history ?? []).map((row) => mapHistoryFixture(row, player.position)).slice(-REVIEW_FIXTURE_COUNT),
    id: player.id,
    player,
  }));
  const groupColumns = groups.map(() => 'repeat(5, minmax(0, 1fr))').join(' var(--player-chart-group-gap) ');
  return <div className="player-profile__comparison-chart" data-testid="trade-player-comparison" style={{ '--trade-group-columns': groupColumns } as CSSProperties}>
    <ReviewFormMinutesChart
      fdrDisplayMode={fdrDisplayMode}
      groups={groups}
      loading={loading}
      onFixtureClick={(fixture, index) => {
        const playerIndex = Math.min(groups.length - 1, Math.floor(index / REVIEW_FIXTURE_COUNT));
        setChartDetail({ fixture, playerName: groups[playerIndex]?.player.display_name ?? 'Player' });
      }}
      playersLabel="Trade players"
      showGroupHeaders={players.length > 1}
    />
    {failedIds.length > 0 && !loading ? <p className="player-profile__inline-error" role="status">Some player histories are unavailable.</p> : null}
    {chartDetail ? <PlayerChartDetailDialog
      kind="form"
      onClose={() => setChartDetail(null)}
      sections={formDetailSections(chartDetail.fixture)}
      subtitle={`${chartDetail.playerName} · ${formatOpponentLabel(chartDetail.fixture.opponentShortName, chartDetail.fixture.isHome)}`}
      summary={formDetailSummary(chartDetail.fixture)}
      title={`GW${chartDetail.fixture.gameweek} · ${formatOpponentLabel(chartDetail.fixture.opponentShortName, chartDetail.fixture.isHome)}`}
    /> : null}
  </div>;
}

function ReviewFormMinutesChart({ fdrDisplayMode, groups, loading, onFixtureClick, playersLabel = 'Substitution players', showGroupHeaders = true }: {
  fdrDisplayMode: 'font' | 'fill';
  groups: Array<{ fixtures: ProfileFixture[]; id: string; nextFixtures?: ProfileNextFixture[]; player: SquadApiPlayer }>;
  loading: boolean;
  onFixtureClick: (fixture: ProfileFixture, index: number) => void;
  playersLabel?: string;
  showGroupHeaders?: boolean;
}) {
  const fixtures = groups.flatMap((group) => chartFixtureSlots(group.fixtures, REVIEW_FIXTURE_COUNT));
  return <ChartCard compact className="player-profile__substitution-shared-chart" title="Form & minutes">
    {showGroupHeaders ? <ReviewChartGroupHeaders
      groups={groups.map((group) => ({
        ariaLabel: `Fixtures for ${group.player.display_name}`,
        content: (
          <>
            <strong className="player-profile__chart-group-name">{group.player.display_name}</strong>
            <PlayerCard ariaLabel={`Player card for ${group.player.display_name}`} className="player-profile__player-card" formPosition="hidden" layout="token" player={toPlayerCardPlayer(group.player, group.nextFixtures)} size="xs" />
          </>
        ),
        id: group.id,
        slotCount: REVIEW_FIXTURE_COUNT,
      }))}
      label={playersLabel}
    /> : null}
    {loading ? <ChartEmpty message="Loading the latest five fixtures…" /> : <CombinedFormMinutesChart fixtureCount={REVIEW_FIXTURE_COUNT * groups.length} fixtures={fixtures} fdrDisplayMode={fdrDisplayMode} groupBreakAfter={groups.slice(1).map((_, index) => (index + 1) * REVIEW_FIXTURE_COUNT)} onFixtureClick={(fixture, index) => onFixtureClick(fixture as ProfileFixture, index)} windowLabel="latest five per player" />}
  </ChartCard>;
}

/** At least five columns, so bars stay comparable without a run of blank ones. */
function profileColumnCount(available: number): number {
  return Math.min(PROFILE_CHART_COLUMN_COUNT, Math.max(REVIEW_FIXTURE_COUNT, available));
}

const REVIEW_FIXTURE_COUNT = 5;
const REVIEW_CHART_SLOT_COUNT = REVIEW_FIXTURE_COUNT * 2;

interface ReviewPlayerGroup {
  id: 'source' | 'target';
  fixtures: ProfileFixture[];
  nextFixtures: ProfileNextFixture[];
  opponent: ReviewOpponentGroup;
  player: SquadApiPlayer;
}

interface ReviewOpponentGroup {
  difficulty: number | null;
  fixtures: SquadApiOpponentDefensiveHistory[];
  label: string;
  name: string;
}

interface ReviewChartGroupHeader {
  ariaLabel: string;
  content: ReactNode;
  id: string;
  slotCount: number;
}

function createReviewPlayerGroup(id: ReviewPlayerGroup['id'], player: SquadApiPlayer, history: SquadApiHistoryResponse | null, fixtures: ProfileFixture[]): ReviewPlayerGroup {
  const nextFixtures = selectNextGameweekFixtures(
    player.next_fixtures?.length ? player.next_fixtures : player.next_fixture ? [player.next_fixture] : [],
  );
  const nextOpponent = nextFixtures[0] ?? null;
  const defensiveGroups = history?.opponent_defensive_histories ?? [];
  const matchingDefensiveGroup = nextOpponent
    ? defensiveGroups.find((group) => String(group.opponent_team_id) === String(nextOpponent.opponent_team_id))
    : defensiveGroups[0];
  const defensiveFixtures = matchingDefensiveGroup?.fixtures ?? (nextOpponent ? history?.opponent_defensive_history ?? [] : []);
  const latestFixture = defensiveFixtures.at(-1);
  const opponentName = nextOpponent?.opponent_name ?? matchingDefensiveGroup?.opponent_name ?? latestFixture?.opponent_name ?? 'Opponent';
  const opponentShortName = nextOpponent?.opponent_short_name ?? matchingDefensiveGroup?.opponent_short_name ?? latestFixture?.opponent_short_name ?? opponentName;
  const isHome = nextOpponent?.is_home ?? latestFixture?.is_home ?? false;
  const difficulty = nextOpponent?.difficulty ?? latestFixture?.difficulty ?? null;
  return {
    fixtures,
    id,
    nextFixtures,
    opponent: {
      difficulty,
      fixtures: defensiveFixtures.slice(-REVIEW_FIXTURE_COUNT),
      label: formatOpponentLabel(opponentShortName, isHome),
      name: opponentName,
    },
    player,
  };
}

function matchesPlayer({ player }: { player: SquadApiPlayer }, query: string): boolean {
  const text = `${player.display_name} ${player.epl_team.name} ${player.epl_team.short_name ?? ''} ${player.position}`.toLowerCase();
  return text.includes(query.trim().toLowerCase());
}

function ReviewChartGroupHeaders({ groups, label }: { groups: ReviewChartGroupHeader[]; label: string }) {
  const slotCount = groups.reduce((total, group) => total + group.slotCount, 0);
  let gridColumnStart = 1;
  return <div aria-label={label} className="player-profile__chart-group-headers" role="group" style={{ '--chart-group-column-count': slotCount } as CSSProperties}>
    <span aria-hidden="true" className="player-profile__chart-group-axis" />
    <div className="player-profile__chart-group-columns">
      {groups.map((group, index) => {
        if (index > 0) gridColumnStart += 1;
        const style = { gridColumn: `${gridColumnStart} / span ${group.slotCount}` };
        gridColumnStart += group.slotCount;
        return <div aria-label={group.ariaLabel} className="player-profile__chart-group-header" key={group.id} style={style}>{group.content}</div>;
      })}
    </div>
  </div>;
}

function chartGroupColumnStyle(index: number, groupBreakAfter?: number): CSSProperties | undefined {
  if (groupBreakAfter === undefined) return undefined;
  return { gridColumn: String(index >= groupBreakAfter ? index + 2 : index + 1) };
}

function toTeamSelectionCardPlayer(player: TeamSelectionPlayer): PlayerCardPlayer {
  return {
    displayName: player.name,
    form: null,
    position: player.position,
    team: player.team,
  };
}

function toPlayerCardPlayer(player: SquadApiPlayer, selectedFixtures?: ProfileNextFixture[], captaincy: Captaincy = null, formHistory = toPlayerCardFormHistory(player.form_history)): PlayerCardPlayer {
  const rawFixtures: Array<SquadApiNextFixture | SquadApiUpcomingFixture> = player.next_fixtures?.length
    ? player.next_fixtures
    : player.next_fixture
      ? [player.next_fixture]
      : [];
  const nextFixtures = selectedFixtures ?? selectNextGameweekFixtures(rawFixtures);
  return {
    displayName: player.display_name,
    fixtures: nextFixtures.map((fixture) => ({
      difficulty: fixture.difficulty,
      label: formatOpponentLabel(fixture.opponent_short_name ?? fixture.opponent_name ?? null, fixture.is_home),
      title: fixtureDifficultyTitle(fixture.difficulty),
    })),
    form: player.form,
    formHistory,
    position: player.position,
    team: player.epl_team.short_name ?? player.epl_team.name,
    captain: captaincy === 'captain',
    viceCaptain: captaincy === 'vice_captain',
    availabilityChance: player.chance_of_playing_next_round,
  };
}

function ChartCard({ ariaLabel, children, className = '', compact = false, heading, idPrefix, title }: { ariaLabel?: string; children: ReactNode; className?: string; compact?: boolean; heading?: ReactNode; idPrefix?: string; title?: string }) {
  const headingId = idPrefix ?? title?.replace(/\s+/g, '-').toLowerCase() ?? 'player-profile-chart';
  return <section aria-label={ariaLabel} aria-labelledby={heading ? headingId : undefined} className={`player-profile__card player-profile__chart-card${compact ? ' player-profile__chart-card--compact' : ''} ${className}`.trim()}><div className="player-profile__card-heading">{heading ?? <h2 id={headingId}>{title}</h2>}</div>{children}</section>;
}

function DefensiveChart({ fixtureCount = PROFILE_CHART_COLUMN_COUNT, fixtures, fdrDisplayMode, groupBreakAfter, onFixtureClick }: { fixtureCount?: number; fixtures: ReadonlyArray<SquadApiOpponentDefensiveHistory | null>; fdrDisplayMode: 'font' | 'fill'; groupBreakAfter?: number; onFixtureClick?: (fixture: SquadApiOpponentDefensiveHistory, index: number) => void }) {
  const populatedFixtures = fixtures.filter((fixture): fixture is SquadApiOpponentDefensiveHistory => fixture !== null);
  const rawMaxValue = Math.max(80, ...populatedFixtures.map((fixture) => Math.max(fixture.total_points_conceded ?? 0, (fixture.attacking_asset_points ?? 0) + (fixture.defensive_asset_points ?? 0))));
  const maxValue = Math.ceil(rawMaxValue / 10) * 10;
  const slots = chartFixtureSlots(fixtures, fixtureCount);
  return <><div aria-label={`Attacking and defensive fantasy points conceded by the opponent, vertical scale 0 to ${maxValue} points`} className="player-profile__chart player-profile__chart--defensive" data-chart-kind="opponent-defence" data-fixture-count={slots.length} data-y-axis-max={maxValue} data-y-axis-min="0" data-y-axis-tick-step="10" role="group" style={{ '--chart-column-count': slots.length } as CSSProperties}><div className="player-profile__chart-layout"><PlayerChartYAxis max={maxValue} step={20} /><div className="player-profile__chart-plot"><PlayerChartGrid max={maxValue} step={10} /><PlayerChartZeroLine /><div className="player-profile__chart-columns">{slots.map((fixture, index) => <DefensiveColumn fixture={fixture} fdrDisplayMode={fdrDisplayMode} index={index} maxValue={maxValue} onClick={onFixtureClick} style={chartGroupColumnStyle(index, groupBreakAfter)} key={`${fixture?.fixture_id ?? 'empty'}-${index}`} />)}</div></div></div></div><div className="player-profile__legend"><span><i className="player-profile__legend-swatch player-profile__legend-swatch--attack" />Attacking assets</span><span><i className="player-profile__legend-swatch player-profile__legend-swatch--defence" />Defensive assets</span></div></>;
}

function DefensiveColumn({ fixture, fdrDisplayMode, index = 0, maxValue, onClick, style }: { fixture: SquadApiOpponentDefensiveHistory | null; fdrDisplayMode: 'font' | 'fill'; index?: number; maxValue: number; onClick?: (fixture: SquadApiOpponentDefensiveHistory, index: number) => void; style?: CSSProperties }) {
  const attack = fixture?.attacking_asset_points ?? 0;
  const defence = fixture?.defensive_asset_points ?? 0;
  const hasPoints = fixture !== null && fixture.total_points_conceded !== null && fixture.total_points_conceded !== undefined;
  const attackHeight = groupedAssetBarHeight(attack, maxValue, hasPoints);
  const defenceHeight = groupedAssetBarHeight(defence, maxValue, hasPoints);
  const opponent = formatOpponentLabel(fixture?.opponent_short_name ?? null, fixture?.is_home ?? false);
  return <div className="player-profile__chart-column" style={style}><span className={`player-profile__chart-value${hasPoints ? '' : ' is-empty'}`}>{formatNullableNumber(fixture?.total_points_conceded)}</span>{fixture ? <button aria-label={`View ${opponent} points-against details; ${formatNullableNumber(fixture.total_points_conceded)} total, ${attack} attacking and ${defence} defensive points`} className="player-profile__bar-track player-profile__bar-track--grouped player-profile__grouped-bar-button" data-attacking-points={attack} data-defensive-points={defence} onClick={() => onClick?.(fixture, index)} type="button"><span aria-hidden="true" className="player-profile__stacked-bar"><span className="player-profile__grouped-bar player-profile__grouped-bar--attack" data-points={attack} style={{ '--bar-height': `${attackHeight}%` } as CSSProperties}>{attack}</span><span className="player-profile__grouped-bar player-profile__grouped-bar--defence" data-points={defence} style={{ '--bar-height': `${defenceHeight}%` } as CSSProperties}>{defence}</span></span></button> : <div aria-hidden="true" className="player-profile__bar-track player-profile__bar-track--grouped player-profile__grouped-bar-empty" /> }<span className="player-profile__opponent-label" style={fdrStyleFor(fixture?.difficulty ?? null, fdrDisplayMode)}>{fixture ? opponent : ''}</span></div>;
}

function groupedAssetBarHeight(points: number, maxValue: number, hasPoints: boolean): number {
  if (!hasPoints) return 0;
  if (points <= 0) return 0;
  return Math.min(100, (points / maxValue) * 100);
}

function opponentStatSummary(fixture: SquadApiOpponentDefensiveHistory): PlayerStatSummary {
  return {
    goals: fixture.stat_icons?.goals ?? 0,
    assists: fixture.stat_icons?.assists ?? 0,
    cleanSheets: fixture.stat_icons?.clean_sheets ?? 0,
    saves: fixture.stat_icons?.saves ?? 0,
    yellowCards: fixture.stat_icons?.yellow_cards ?? 0,
    redCards: fixture.stat_icons?.red_cards ?? 0,
    ownGoals: fixture.stat_icons?.own_goals ?? 0,
    defensiveContributions: fixture.stat_icons?.defensive_contributions ?? 0,
    bonusPoints: fixture.stat_icons?.bonus_points ?? 0,
  };
}

const detailCategoryLabels: Record<string, string> = {
  assists: 'Assists',
  bonus_points: 'Bonus points',
  clean_sheets: 'Clean sheets',
  defensive_contributions: 'Defensive contributions',
  goals: 'Goals',
  own_goals: 'Own goals',
  red_cards: 'Red cards',
  saves: 'Saves',
  yellow_cards: 'Yellow cards',
};

const oppositionDetailCategoryOrder = [
  'goals',
  'assists',
  'clean_sheets',
  'defensive_contributions',
  'bonus_points',
  'yellow_cards',
  'red_cards',
  'own_goals',
  // Saves remain available after the explicitly requested order because they
  // are still a valid FPL scoring return for goalkeeper opposition assets.
  'saves',
] as const;

export function formDetailSummary(fixture: ProfileFixture): PlayerChartDetailSummaryItem[] {
  return [
    { label: 'Fantasy points', value: formatNullableNumber(fixture.fantasyPoints) },
    { label: 'Minutes', value: formatNullableNumber(fixture.minutesPlayed) },
    { label: 'FDR', value: formatNullableNumber(fixture.fdr) },
  ];
}

export function formDetailSections(fixture: ProfileFixture): PlayerChartDetailSection[] {
  const position = fixture.position?.toUpperCase() ?? '';
  const minutes = fixture.minutesPlayed ?? 0;
  const goalPoints = position === 'GKP' || position === 'DEF' ? 6 : position === 'MID' ? 5 : 4;
  const cleanSheetPoints = position === 'GKP' || position === 'DEF' ? 4 : position === 'MID' ? 1 : 0;
  const rows = [
    { label: 'Minutes', value: minutes, points: minutes >= 60 ? 2 : minutes > 0 ? 1 : 0 },
    { label: 'Goals', value: fixture.stats.goals, points: fixture.stats.goals * goalPoints },
    { label: 'Assists', value: fixture.stats.assists, points: fixture.stats.assists * 3 },
    { label: 'Clean sheets', value: fixture.stats.cleanSheets, points: fixture.stats.cleanSheets * cleanSheetPoints },
    { label: 'Saves', value: fixture.stats.saves, points: Math.floor(fixture.stats.saves / 3) },
    { label: 'Yellow card', value: fixture.stats.yellowCards, points: fixture.stats.yellowCards * -1 },
    { label: 'Red card', value: fixture.stats.redCards, points: fixture.stats.redCards * -3 },
    { label: 'Own goal', value: fixture.stats.ownGoals ?? 0, points: (fixture.stats.ownGoals ?? 0) * -2 },
    { label: 'Bonus points', value: fixture.stats.bonusPoints, points: fixture.stats.bonusPoints },
    {
      label: 'Defensive contributions',
      value: earnedDefensiveContributionPoints(fixture.stats.defensiveContributions, fixture.position)
        ? fixture.stats.defensiveContributions
        : 0,
      points: earnedDefensiveContributionPoints(fixture.stats.defensiveContributions, fixture.position) ? 2 : 0,
    },
  ]
    .filter((row) => row.value > 0)
    .map((row) => ({ label: row.label, value: String(row.value), points: formatSignedPoints(row.points) }));
  return [{ title: 'Scoring returns', rows }];
}

function formatSignedPoints(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function opponentDetailSummary(fixture: SquadApiOpponentDefensiveHistory): PlayerChartDetailSummaryItem[] {
  return [
    { label: 'Total points', value: formatNullableNumber(fixture.total_points_conceded) },
    { label: 'Attacking', value: formatNullableNumber(fixture.attacking_asset_points) },
    { label: 'Defensive', value: formatNullableNumber(fixture.defensive_asset_points) },
    { label: 'FDR', value: formatNullableNumber(fixture.difficulty) },
  ];
}

function opponentDetailSections(fixture: SquadApiOpponentDefensiveHistory): PlayerChartDetailSection[] {
  const details = fixture.stat_details ?? [];
  if (details.length > 0) {
    return oppositionDetailCategoryOrder
      .map((category) => ({
        title: detailCategoryLabels[category],
        rows: details
          .filter((detail) => detail.category === category)
          .sort((left, right) => right.points - left.points)
          .map((detail) => ({
            label: detail.player_name,
            points: formatSignedPoints(detail.points),
            value: detail.value !== null && detail.value !== undefined && detail.value > 0 ? `(${detail.value})` : undefined,
          })),
      }))
      .filter((section) => section.rows.length > 0);
  }

  const summary = opponentStatSummary(fixture);
  const fallbackStats: Array<[string, number]> = [
    ['goals', summary.goals],
    ['assists', summary.assists],
    ['clean_sheets', summary.cleanSheets],
    ['defensive_contributions', summary.defensiveContributions],
    ['bonus_points', summary.bonusPoints],
    ['yellow_cards', summary.yellowCards],
    ['red_cards', summary.redCards],
    ['own_goals', summary.ownGoals ?? 0],
    ['saves', summary.saves],
  ];
  const fallbackRows = fallbackStats
    .filter(([, value]) => value > 0)
    .map(([key, value]) => ({ label: detailCategoryLabels[key] ?? key, value: String(value) }));
  return [{ title: 'Recorded returns', rows: fallbackRows }];
}

export { earnedDefensiveContributionPoints } from './components/player/PlayerStatIcons';

function PlayerAvailabilityNews({ chance, news, severity }: { chance: number | null | undefined; news: string; severity?: AvailabilityIssue['severity'] }) {
  return (
    <section aria-labelledby="player-availability-news-title" className={`player-profile__card player-profile__availability-news${severity === 'warning' ? ' is-warning' : ''}`}>
      <div className="player-profile__card-heading">
        <h2 id="player-availability-news-title">FPL news</h2>
        {typeof chance === 'number' ? <span className="player-profile__muted-label">Chance {chance}%</span> : null}
      </div>
      <p>{news}</p>
    </section>
  );
}

function OpponentChartHeading({ difficulty, headingId, label, title }: { difficulty: number | null; headingId: string; label: string; title?: string }) {
  return (
    <h2 className="player-profile__opponent-chart-heading" id={headingId}>
      <span className="player-profile__muted-label">Points against</span>
      <OpponentFdrBadge difficulty={difficulty} label={label} title={title} />
    </h2>
  );
}

function ActionButton({ accessibleLabel, active, danger = false, disabled, icon: Icon, label, onClick, visual }: { accessibleLabel?: string; active?: boolean; danger?: boolean; disabled: boolean; icon?: LucideIcon; label: string; onClick: () => void; visual?: ReactNode }) {
  const className = `player-profile__action${active ? ' is-active' : ''}${danger ? ' is-danger' : ''}`;
  const content = <>{visual ?? (Icon ? <Icon aria-hidden="true" size={17} /> : null)}<span>{label}</span></>;
  return active === undefined
    ? <button aria-label={accessibleLabel} className={className} disabled={disabled} onClick={onClick} type="button">{content}</button>
    : <Toggle aria-label={accessibleLabel} className={className} disabled={disabled} onPressedChange={onClick} pressed={active}>{content}</Toggle>;
}

function PlayerRoleBadge({ role }: { role: 'captain' | 'vice' }) {
  return <i aria-hidden="true" className={`squad-page__captain player-profile__action-role-badge${role === 'vice' ? ' vice' : ''}`} />;
}

function ActionDialog({ children, onClose, title }: { children: ReactNode; onClose: () => void; title: string }) {
  return (
    <Modal className="player-profile__dialog" onClose={onClose} placement="center">
      <header><ModalTitle>{title}</ModalTitle><ModalClose aria-label="Close action dialog" className="player-profile__icon-button"><X aria-hidden="true" size={18} /></ModalClose></header>
      <div>{children}</div>
    </Modal>
  );
}

function ChartCardState({ error, onBack, title }: { error?: string; onBack?: () => void; title: string }) {
  return <main className="player-profile__state"><h1>{title}</h1>{error ? <p role="alert">{error}</p> : null}{onBack ? <Button onClick={onBack} type="button" variant="secondary"><ArrowLeft aria-hidden="true" size={16} />Back to squad</Button> : null}</main>;
}

function ProfileState({ error, onBack, title }: { error?: string; onBack?: () => void; title: string }) {
  return <ChartCardState error={error} onBack={onBack} title={title} />;
}

function ChartEmpty({ message }: { message: string }) {
  return <p className="player-profile__chart-empty" role="status">{message}</p>;
}

function selectNextGameweekFixtures(
  fixtures: Array<SquadApiUpcomingFixture | SquadApiNextFixture>,
): ProfileNextFixture[] {
  const normalized = fixtures.map((fixture) => {
    if ('opponent' in fixture) {
      return {
        fixture_id: fixture.fixture_id,
        gameweek: fixture.gameweek?.number ?? null,
        opponent_team_id: fixture.opponent.id,
        opponent_name: fixture.opponent.name,
        opponent_short_name: fixture.opponent.short_name ?? fixture.opponent.name,
        difficulty: fixture.difficulty ?? null,
        is_home: fixture.is_home,
        opponent_difficulty: null,
      } satisfies ProfileNextFixture;
    }
    return {
      fixture_id: fixture.fixture_id,
      gameweek: fixture.gameweek ?? null,
      opponent_team_id: fixture.opponent_team_id,
      opponent_name: fixture.opponent_name,
      opponent_short_name: fixture.opponent_short_name,
      difficulty: fixture.difficulty ?? null,
      is_home: fixture.is_home,
      opponent_difficulty: fixture.opponent_difficulty ?? null,
    } satisfies ProfileNextFixture;
  });
  const gameweeks = normalized
    .map((fixture) => fixture.gameweek)
    .filter((gameweek): gameweek is number => gameweek !== null);
  if (gameweeks.length === 0) return normalized.slice(0, 1);
  const nextGameweek = Math.min(...gameweeks);
  return normalized.filter((fixture) => fixture.gameweek === nextGameweek);
}

export function mapHistoryFixture(row: SquadApiHistoryResponse['history'][number], position: string | null = null): ProfileFixture {
  return {
    fixtureId: String(row.fixture_id),
    gameweek: row.gameweek,
    position,
    opponentShortName: row.opponent_short_name ?? null,
    isHome: row.was_home,
    fdr: row.difficulty ?? null,
    fantasyPoints: row.minutes > 0 ? row.total_points : null,
    minutesPlayed: row.minutes,
    stats: {
      goals: row.goals_scored,
      assists: row.assists,
      cleanSheets: row.clean_sheets,
      saves: row.saves,
      yellowCards: row.yellow_cards,
      redCards: row.red_cards,
      ownGoals: row.own_goals ?? 0,
      defensiveContributions: row.defensive_contributions ?? 0,
      bonusPoints: row.bonus,
    },
  };
}

function availabilityInfo(player: SquadApiPlayer): { issue: AvailabilityIssue; status: string } | null {
  const issue = getAvailabilityIssue({
    availability_status: player.availability_status,
    chance_of_playing_next_round: player.chance_of_playing_next_round,
  });
  if (!issue) return null;
  const rawStatus = (player.availability_status ?? '').toLowerCase();
  const status = rawStatus === 'd' || (issue.severity === 'warning' && player.chance_of_playing_next_round !== null)
    ? 'Doubtful'
    : rawStatus === 'i'
      ? 'Injured'
      : rawStatus === 's'
        ? 'Suspended'
        : issue.label.split(' · ')[0];
  return { issue, status };
}
