import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { applySubstitution, fixtureOpponentClassName, SquadPage } from './SquadPage';
import { availabilityChance } from './player-availability';
import { HttpSquadClient, type SquadApiTrade, type SquadClient } from './squad-api';
import { getDefaultThemePreset } from './theme-presets';
import type {
  TeamSelectionClient,
  TeamSelectionFixtureSummary,
  TeamSelectionSnapshot,
} from './team-selection-api';

const testGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean };
testGlobal.IS_REACT_ACT_ENVIRONMENT = true;

function selectionPlayer(
  id: string,
  name: string,
  position: string,
  slot: 'starter' | 'bench' | 'reserve',
  slotOrder: number,
  captain = false,
  viceCaptain = false,
) {
  return { id, name, position, team: 'ARS', slot, slotOrder, captain, viceCaptain };
}

const fullSelectionSnapshot: TeamSelectionSnapshot = {
  managerTeam: { id: 'team-full', name: 'Full Squad FC', shortName: 'FUL' },
  gameweek: { id: 'gw-full', name: 'Gameweek 1', number: 1, deadlineAt: '2026-08-14T17:30:00Z' },
  players: [
    selectionPlayer('full-gkp-1', 'Starting Keeper', 'GKP', 'starter', 1),
    selectionPlayer('full-def-1', 'Starting Defender 1', 'DEF', 'starter', 2),
    selectionPlayer('full-def-2', 'Starting Defender 2', 'DEF', 'starter', 3),
    selectionPlayer('full-def-3', 'Starting Defender 3', 'DEF', 'starter', 4),
    selectionPlayer('full-mid-1', 'Starting Midfielder 1', 'MID', 'starter', 5, true),
    selectionPlayer('full-mid-2', 'Starting Midfielder 2', 'MID', 'starter', 6, false, true),
    selectionPlayer('full-mid-3', 'Starting Midfielder 3', 'MID', 'starter', 7),
    selectionPlayer('full-mid-4', 'Starting Midfielder 4', 'MID', 'starter', 8),
    selectionPlayer('full-mid-5', 'Starting Midfielder 5', 'MID', 'starter', 9),
    selectionPlayer('full-fwd-1', 'Starting Forward 1', 'FWD', 'starter', 10),
    selectionPlayer('full-fwd-2', 'Starting Forward 2', 'FWD', 'starter', 11),
    selectionPlayer('full-gkp-2', 'Bench Keeper', 'GKP', 'bench', 0),
    selectionPlayer('full-def-4', 'Bench Defender', 'DEF', 'bench', 1),
    selectionPlayer('full-mid-6', 'Bench Midfielder', 'MID', 'bench', 2),
    selectionPlayer('full-fwd-3', 'Bench Forward', 'FWD', 'bench', 3),
    selectionPlayer('full-def-5', 'Bench Defender 2', 'DEF', 'bench', 4),
    selectionPlayer('full-gkp-3', 'Reserve Keeper', 'GKP', 'reserve', 1),
    selectionPlayer('full-mid-7', 'Reserve Midfielder', 'MID', 'reserve', 2),
    selectionPlayer('full-fwd-4', 'Reserve Forward', 'FWD', 'reserve', 3),
    selectionPlayer('full-def-6', 'Reserve Defender', 'DEF', 'reserve', 4),
  ],
  chips: [],
  fixtureLock: { locked: false, fixtureId: null, fixtureType: null, lockScope: null, lockedAt: null, reason: null },
};

class FullTeamSelectionClient implements TeamSelectionClient {
  async getTeamSelection(): Promise<TeamSelectionSnapshot> {
    return fullSelectionSnapshot;
  }

  async getFixtureSummary(): Promise<TeamSelectionFixtureSummary> {
    return { cdlFixtures: [], eplFixtures: [], cdlTable: [], eplTable: [] };
  }

  async saveLineup(players: TeamSelectionSnapshot['players']): Promise<TeamSelectionSnapshot> {
    return { ...fullSelectionSnapshot, players };
  }

  async updateChip(): Promise<TeamSelectionSnapshot> {
    return fullSelectionSnapshot;
  }
}

class PendingTeamSelectionClient extends FullTeamSelectionClient {
  async getTeamSelection(): Promise<TeamSelectionSnapshot> {
    return new Promise<TeamSelectionSnapshot>(() => undefined);
  }
}

class StagedChipResponseClient extends FullTeamSelectionClient {
  savedPlayers: TeamSelectionSnapshot['players'] | null = null;

  async saveLineup(players: TeamSelectionSnapshot['players']): Promise<TeamSelectionSnapshot> {
    this.savedPlayers = players;
    return { ...fullSelectionSnapshot, players };
  }
}

class DeferredTradeSquadClient extends HttpSquadClient {
  createTradeCalls = 0;
  lastTradePayload: { teamId: string; offeredPlayerIds: string[]; requestedPlayerIds: string[] } | null = null;
  private resolveTrade: ((trade: SquadApiTrade) => void) | null = null;

  override createTrade(teamId: string, offeredPlayerIds: string[], requestedPlayerIds: string[]): Promise<SquadApiTrade> {
    this.createTradeCalls += 1;
    this.lastTradePayload = { teamId, offeredPlayerIds, requestedPlayerIds };
    return new Promise<SquadApiTrade>((resolve) => {
      this.resolveTrade = resolve;
    });
  }

  completeTrade() {
    this.resolveTrade?.({ id: 'trade-1', status: 'proposed' });
    this.resolveTrade = null;
  }
}

class SquadChangesClient extends HttpSquadClient {
  applied: string[][][] = [];

  override async getChanges() {
    return {
      available_to_add: [{
        id: 'fpl-900', display_name: 'Drawn Player', position: 'GKP', epl_team: { id: 'liv', name: 'Liverpool', short_name: 'LIV' }, status: 'available', points: 0, value: 0,
      }],
    } as Awaited<ReturnType<HttpSquadClient['getChanges']>>;
  }

  override async applyChanges(additions: string[], removals: string[]): Promise<never> {
    this.applied.push([additions, removals]);
    throw new Error('offline');
  }
}

let reducedChance = false;

beforeEach(() => {
  // jsdom has no layout, so it does not implement scrolling.
  Element.prototype.scrollIntoView = vi.fn();
  window.localStorage.clear();
  reducedChance = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === '/api/squad/workspace') {
        return new Response(JSON.stringify({
          summary: {
            manager_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
            gameweek: { id: 'gw-1', name: 'Gameweek 1', number: 1, deadline_at: '2026-08-14T17:30:00Z' },
            players: [
              {
                id: 'fpl-411',
                display_name: 'Haaland',
                position: 'FWD',
                epl_team: { id: 'mci', name: 'Manchester City', short_name: 'MCI' },
                draft_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
                status: 'owned',
                points: 52,
                form: 7.4,
                value: 14.0,
                selected_by_percent: 62.1,
                availability_status: reducedChance ? 'doubtful' : 'a',
                availability_news: reducedChance ? 'Late fitness test' : null,
                chance_of_playing_next_round: reducedChance ? 75 : null,
                next_fixture: {
                  fixture_id: 'fixture-haaland',
                  opponent: { id: 'che', name: 'Chelsea', short_name: 'CHE' },
                  difficulty: 3,
                  is_home: true,
                },
              },
              {
                id: 'fpl-235',
                display_name: 'Pickford',
                position: 'GKP',
                epl_team: { id: 'eve', name: 'Everton', short_name: 'EVE' },
                draft_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
                status: 'owned',
                points: 31,
                form: 4.8,
                value: 5.0,
                selected_by_percent: 18.0,
                availability_status: 'available',
                chance_of_playing_next_round: 100,
                next_fixture: {
                  fixture_id: 'fixture-pickford',
                  opponent: { id: 'ars', name: 'Arsenal', short_name: 'ARS' },
                  difficulty: 4,
                  is_home: false,
                },
              },
            ],
          },
          notifications: { notifications: [], proposed_trade_count: 0 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (path === '/api/squad/summary') {
        return new Response(JSON.stringify({
          manager_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
          gameweek: { id: 'gw-1', name: 'Gameweek 1', number: 1, deadline_at: '2026-08-14T17:30:00Z' },
          players: [
            {
              id: 'fpl-411',
              display_name: 'Haaland',
              position: 'FWD',
              epl_team: { id: 'mci', name: 'Manchester City', short_name: 'MCI' },
              draft_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
              status: 'owned',
              points: 52,
              form: 7.4,
              value: 14.0,
              selected_by_percent: 62.1,
              availability_status: reducedChance ? 'doubtful' : 'a',
              availability_news: reducedChance ? 'Late fitness test' : null,
              chance_of_playing_next_round: reducedChance ? 75 : null,
              next_fixture: {
                fixture_id: 'fixture-haaland',
                opponent: { id: 'che', name: 'Chelsea', short_name: 'CHE' },
                difficulty: 3,
                is_home: true,
              },
            },
            {
              id: 'fpl-235',
              display_name: 'Pickford',
              position: 'GKP',
              epl_team: { id: 'eve', name: 'Everton', short_name: 'EVE' },
              draft_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
              status: 'owned',
              points: 31,
              form: 4.8,
              value: 5.0,
              selected_by_percent: 18.0,
              availability_status: 'available',
              chance_of_playing_next_round: 100,
              next_fixture: {
                fixture_id: 'fixture-pickford',
                opponent: { id: 'ars', name: 'Arsenal', short_name: 'ARS' },
                difficulty: 4,
                is_home: false,
              },
            },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (path === '/api/team-selection') {
        return new Response(JSON.stringify({
          manager_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
          gameweek: { id: 'gw-1', name: 'Gameweek 1', number: 1, deadline_at: '2026-08-14T17:30:00Z' },
          lineup: [
            {
              id: 'fpl-411',
              display_name: 'Haaland',
              position: 'FWD',
              epl_team: { id: 'mci', name: 'Manchester City', short_name: 'MCI' },
              slot: 'starter',
              slot_order: 1,
              is_captain: true,
              is_vice_captain: false,
            },
            {
              id: 'fpl-235',
              display_name: 'Pickford',
              position: 'GKP',
              epl_team: { id: 'eve', name: 'Everton', short_name: 'EVE' },
              slot: 'starter',
              slot_order: 1,
              is_captain: false,
              is_vice_captain: false,
            },
            {
              id: 'fpl-300',
              display_name: 'Ben Defender',
              position: 'DEF',
              epl_team: { id: 'ars', name: 'Arsenal', short_name: 'ARS' },
              slot: 'starter',
              slot_order: 2,
              is_captain: false,
              is_vice_captain: false,
            },
            {
              id: 'fpl-301',
              display_name: 'Riley Forward',
              position: 'FWD',
              epl_team: { id: 'mci', name: 'Manchester City', short_name: 'MCI' },
              slot: 'bench',
              slot_order: 1,
              is_captain: false,
              is_vice_captain: true,
            },
            {
              id: 'fpl-302',
              display_name: 'Morgan Reserve',
              position: 'MID',
              epl_team: { id: 'ars', name: 'Arsenal', short_name: 'ARS' },
              slot: 'reserve',
              slot_order: 1,
              is_captain: false,
              is_vice_captain: false,
            },
          ],
          chips: [],
          fixture_lock: { locked: false, fixture_id: null, fixture_type: null, lock_scope: null, locked_at: null, reason: null },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (path === '/api/team-selection/lineup' && init?.method === 'PUT') {
        const request = JSON.parse(String(init.body ?? '{}')) as { players?: Array<{ player_id: string; slot: string; slot_order: number; is_captain: boolean; is_vice_captain: boolean }> };
        const playerDetails: Record<string, { display_name: string; position: string; epl_team: { id: string; name: string; short_name: string } }> = {
          'fpl-411': { display_name: 'Haaland', position: 'FWD', epl_team: { id: 'mci', name: 'Manchester City', short_name: 'MCI' } },
          'fpl-235': { display_name: 'Pickford', position: 'GKP', epl_team: { id: 'eve', name: 'Everton', short_name: 'EVE' } },
          'fpl-300': { display_name: 'Ben Defender', position: 'DEF', epl_team: { id: 'ars', name: 'Arsenal', short_name: 'ARS' } },
          'fpl-301': { display_name: 'Riley Forward', position: 'FWD', epl_team: { id: 'mci', name: 'Manchester City', short_name: 'MCI' } },
          'fpl-302': { display_name: 'Morgan Reserve', position: 'MID', epl_team: { id: 'ars', name: 'Arsenal', short_name: 'ARS' } },
        };
        return new Response(JSON.stringify({
          manager_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
          gameweek: { id: 'gw-1', name: 'Gameweek 1', number: 1, deadline_at: '2026-08-14T17:30:00Z' },
          lineup: (request.players ?? []).map((selection) => ({
            id: selection.player_id,
            ...playerDetails[selection.player_id],
            slot: selection.slot,
            slot_order: selection.slot_order,
            is_captain: selection.is_captain,
            is_vice_captain: selection.is_vice_captain,
          })),
          chips: [],
          fixture_lock: { locked: false, fixture_id: null, fixture_type: null, lock_scope: null, locked_at: null, reason: null },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (path === '/api/scouting/players') {
        return new Response(JSON.stringify({
          players: [
            {
              id: 'fpl-411',
              display_name: 'Haaland',
              position: 'FWD',
              epl_team: { id: 'mci', name: 'Manchester City', short_name: 'MCI' },
              draft_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
              status: 'owned',
              points: 52,
              form: 7.4,
              value: 14.0,
              selected_by_percent: 62.1,
            },
            {
              id: 'fpl-235',
              display_name: 'Pickford',
              position: 'GKP',
              epl_team: { id: 'eve', name: 'Everton', short_name: 'EVE' },
              draft_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' },
              status: 'owned',
              points: 31,
              form: 4.8,
              value: 5.0,
            },
            {
              id: 'fpl-154',
              display_name: 'Palmer',
              position: 'MID',
              epl_team: { id: 'che', name: 'Chelsea', short_name: 'CHE' },
              draft_team: { id: 'team-2', name: 'Castle FC', short_name: 'CAS' },
              status: 'owned',
              points: 48,
              form: 8.1,
              value: 10.5,
              selected_by_percent: 49.0,
            },
            {
              id: 'fpl-999',
              display_name: 'Free Agent',
              position: 'FWD',
              epl_team: { id: 'ars', name: 'Arsenal', short_name: 'ARS' },
              draft_team: null,
              status: 'available',
              points: 22,
              form: 3.1,
              value: 5.5,
            },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (path === '/api/trades') {
        return new Response(JSON.stringify({ trades: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (path.startsWith('/api/fpl/players/')) {
        return new Response(JSON.stringify({
          player_id: 'fpl-411',
          fetched_at: '2026-08-09T10:00:00Z',
          response_sha256: 'history-sha',
          history: [{
            gameweek: 1,
            fixture_id: 100,
            opponent_team_id: 11,
            total_points: 9,
            minutes: 90,
            goals_scored: 1,
            assists: 0,
            clean_sheets: 0,
            saves: 0,
            bonus: 2,
            bps: 30,
            expected_goals: 0.8,
            expected_assists: 0.1,
            value: 14.0,
            was_home: true,
            kickoff_time: '2026-08-15T14:00:00Z',
          }],
          fixtures: [{
            fixture_id: 101,
            gameweek: 2,
            opponent_team_id: 11,
            difficulty: 3,
            is_home: false,
            kickoff_time: '2026-08-22T14:00:00Z',
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  document.body.replaceChildren();
});

async function renderPage(
  teamSelectionClient?: TeamSelectionClient,
  attackDirection: 'up' | 'down' = 'up',
  onNavigate?: (href: string) => void,
  squadClient?: SquadClient,
) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<SquadPage attackDirection={attackDirection} onNavigate={onNavigate} preset={getDefaultThemePreset()} squadClient={squadClient} teamSelectionClient={teamSelectionClient} />);
    await Promise.resolve();
    await Promise.resolve();
  });
  return { container, root };
}

function buttonByText(container: HTMLElement, text: string) {
  const button = Array.from(container.querySelectorAll('button')).find((candidate) => candidate.textContent?.includes(text)) as HTMLButtonElement | undefined;
  expect(button).toBeDefined();
  return button as HTMLButtonElement;
}

async function click(selector: string) {
  await act(async () => {
    document.body.querySelector<HTMLElement>(selector)?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('SquadPage', () => {
  test('reserves the selected squad view while data is loading', async () => {
    const { root } = await renderPage(new PendingTeamSelectionClient());

    expect(document.body.querySelector('[aria-label="Loading squad pitch"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__pitch--loading')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__list--loading')).toBeNull();
    expect(document.body.querySelector('.squad-page__changes-panel')).not.toBeNull();

    act(() => root.unmount());
  });

  test('loads the consolidated workspace and team-selection reads first', async () => {
    await renderPage();

    const paths = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(paths).toContain('/api/squad/workspace');
    expect(paths).toContain('/api/team-selection');
    expect(paths).not.toContain('/api/scouting/players');
    expect(paths.indexOf('/api/squad/changes')).toBeGreaterThan(paths.indexOf('/api/team-selection'));
    expect(paths).not.toContain('/api/trades');
    expect(paths).not.toContain('/api/squad/notifications');
  });

  test('uses the shared shell navigation without rendering a duplicate mobile bar', async () => {
    await renderPage();
    expect(document.body.querySelector('.squad-page__mobile-nav')).toBeNull();
  });

  test('maps FDR values to a restrained centred opponent colour scale', () => {
    expect(fixtureOpponentClassName(1)).toContain('squad-page__opponent--fdr-1');
    expect(fixtureOpponentClassName(2)).toContain('squad-page__opponent--fdr-2');
    expect(fixtureOpponentClassName(3)).toContain('squad-page__opponent--fdr-3');
    expect(fixtureOpponentClassName(4)).toContain('squad-page__opponent--fdr-4');
    expect(fixtureOpponentClassName(5)).toContain('squad-page__opponent--fdr-5');
    expect(fixtureOpponentClassName(null)).toBe('squad-page__opponent');
    expect(fixtureOpponentClassName(0)).toContain('squad-page__opponent--fdr-1');
    expect(fixtureOpponentClassName(6)).toContain('squad-page__opponent--fdr-5');
  });

  test('renders the FPL chance value inside reduced-availability flags', async () => {
    reducedChance = true;
    await renderPage();

    const flag = document.body.querySelector('.squad-page__availability-flag');
    expect(flag?.textContent).toBe('75');
    expect(flag?.getAttribute('aria-label')).toContain('75% chance');
    expect(availabilityChance(0)).toBe(0);
    expect(availabilityChance(25)).toBe(25);
    expect(availabilityChance(50)).toBe(50);
    expect(availabilityChance(75)).toBe(75);
    expect(availabilityChance(100)).toBeNull();
  });

  test('opens as a season squad workspace and remembers pitch/list choice', async () => {
    const { container } = await renderPage();

    expect(document.body.querySelectorAll('.squad-page__availability-flag')).toHaveLength(0);
    expect(container.textContent).toContain('Next deadline');
    expect(document.body.querySelector('[aria-label="Matchweek controls"]')).not.toBeNull();
    expect(document.body.querySelector('[aria-label="Next gameweek deadline"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__deadline')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__chips')).not.toBeNull();
    expect(document.body.querySelector('[aria-label="Next gameweek deadline"]')?.compareDocumentPosition(
      document.body.querySelector('[aria-label="Chip controls"]') as Node,
    )).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(container.textContent).not.toContain('ready for review');
    expect(Array.from(document.body.querySelectorAll('button')).find((button) => button.textContent?.includes('Save lineup'))).toBeUndefined();
    expect(document.body.querySelector('.squad-page__matchweek-status')).toBeNull();
    expect(container.textContent).not.toContain('Total Points');
    expect(document.body.querySelector('[aria-label="Squad pitch"]')).not.toBeNull();
    expect(document.body.querySelectorAll('[aria-label="Squad pitch"] .squad-page__position-marker')).toHaveLength(0);
    expect(document.body.querySelector('.squad-page__pitch[data-attack-direction="up"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__pitch-field[data-visible-pitch-slice="bottom"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__pitch-icon')).not.toBeNull();
    expect(Array.from(document.body.querySelectorAll('.squad-page__chip-toggle')).map((chip) => chip.getAttribute('aria-label'))).toEqual([
      'Triple Captain, available',
      'Dual Captain, available',
      'Auto Captain, available',
      'Bench Boost, available',
      'Best XI, available',
    ]);
    expect([...document.body.querySelectorAll('.squad-page__chip-label')].map((label) => label.textContent)).toEqual(['Triple Captain', 'Dual Captain', 'Auto Captain', 'Bench Boost', 'Best XI']);
    expect(document.body.querySelector('svg.chip-icon--triple-captain')).not.toBeNull();
    expect(document.body.querySelector('svg.chip-icon--dual-captain')).not.toBeNull();
    const pitchRows = Array.from(document.body.querySelectorAll('.squad-page__pitch-row'));
    expect(pitchRows[0]?.className).toContain('position-fwd');
    expect(pitchRows.at(-1)?.className).toContain('position-gkp');
    expect(document.body.querySelector('img[src="https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_43-110.webp"]')).not.toBeNull();
    const pitchHaaland = document.body.querySelector('button[aria-label="View Haaland details"]');
    expect(pitchHaaland?.className).toContain('form-band-steady');
    expect(pitchHaaland?.querySelector('.player-card__shirt.large')).not.toBeNull();
    expect(pitchHaaland?.querySelector('.player-card__shirt-crop > .player-card__shirt.large')).not.toBeNull();
    expect(pitchHaaland?.querySelector('.player-card__name')?.textContent).toBe('Haaland');
    expect(pitchHaaland?.textContent).toContain('CHE');
    expect(pitchHaaland?.querySelector('.player-card__opponent--fdr-3')).not.toBeNull();
    expect(pitchHaaland?.querySelector('.player-card__opponents')?.getAttribute('title')).toBe('Balanced fixture');
    expect(pitchHaaland?.textContent).not.toContain('FDR');
    const pitchPickford = document.body.querySelector('button[aria-label="View Pickford details"]');
    expect(pitchPickford?.querySelector('.player-card__opponent--fdr-4')).not.toBeNull();
    expect(pitchHaaland?.querySelector('.player-card__form-dots')).not.toBeNull();
    expect(pitchHaaland?.textContent).not.toContain('7.4');
    expect(container.textContent).not.toContain('PostgreSQL');

    await act(async () => {
      (document.body.querySelector('button[aria-label="View as list"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });

    expect(document.body.querySelector('[aria-label="Starting XI players table"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__list-controls')).toBeNull();
    expect(document.body.querySelector('.squad-page__position-tabs')).toBeNull();
    expect(document.body.querySelector('input[aria-label="Search squad players"]')).toBeNull();
    expect(document.body.querySelector('button[aria-label="Advanced squad filters"]')).toBeNull();
    expect(document.body.querySelector('.squad-page__list-table thead button')).toBeNull();
    expect(window.localStorage.getItem('cdl:squad-view')).toBe('list');
    const startingTable = document.body.querySelector('[aria-label="Starting XI players table"]');
    expect(startingTable?.querySelector('.player-card__form-dots')).not.toBeNull();
    expect(startingTable?.querySelector('.player-card--list')).not.toBeNull();
    expect(startingTable?.textContent).toContain('CHE');
    expect(startingTable?.textContent).toContain('ars');
    expect(startingTable?.textContent).not.toContain('vs');
    expect(Array.from(startingTable?.querySelectorAll('th') ?? []).some((header) => header.textContent?.includes('Form'))).toBe(false);
    expect(startingTable?.querySelectorAll('button[aria-label^="Player actions for "]').length).toBe(0);
    expect(startingTable?.querySelector('.squad-page__player-row button:enabled[aria-label="View Haaland details"]')).not.toBeNull();
    expect(startingTable?.querySelectorAll('tbody tr.is-position-start')).toHaveLength(2);
    expect(document.body.querySelector('[aria-label="Bench players table"] tbody tr.is-position-start')).toBeNull();
    expect(document.body.querySelector('[aria-label="Reserves players table"] tbody tr.is-position-start')).toBeNull();

    expect(document.body.querySelector('.squad-page__list')?.textContent).toContain('Pickford');
  });

  test('reverses the pitch rows when the manager attacks downwards', async () => {
    await renderPage(undefined, 'down');

    const pitchRows = Array.from(document.body.querySelectorAll('.squad-page__pitch-row'));
    expect(document.body.querySelector('[aria-label="Squad pitch"][data-attack-direction="down"]')).not.toBeNull();
    expect(pitchRows[0]?.className).toContain('position-gkp');
    expect(pitchRows.at(-1)?.className).toContain('position-fwd');
    expect(document.body.querySelector('.squad-page__pitch-field[data-visible-pitch-slice="top"]')).not.toBeNull();
  });

  test('closes the profile, highlights legal swaps, and opens a five-fixture review drawer', async () => {
    const { container } = await renderPage();

    await act(async () => {
      (document.body.querySelector('button[aria-label="View Haaland details"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      buttonByText(document.body, 'Sub').click();
      await Promise.resolve();
    });

    expect(document.body.querySelector('.squad-page__drawer--profile')).toBeNull();
    expect(document.body.querySelector('[aria-label="Substitution mode"]')).not.toBeNull();
    expect(document.body.querySelector('button[aria-label="Substitute with Riley Forward"]')).not.toBeNull();
    expect(document.body.querySelector('button[aria-label="Substitute with Morgan Reserve"]')).not.toBeNull();

    await act(async () => {
      (document.body.querySelector('button[aria-label="Substitute with Riley Forward"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });

    expect(document.body.querySelector('.squad-page__drawer--substitution')).not.toBeNull();
    expect(document.body.querySelectorAll('.player-profile__comparison-player')).toHaveLength(0);
    expect(document.body.querySelectorAll('.player-profile__chart-group-header .player-card')).toHaveLength(2);
    expect(document.body.querySelectorAll('[data-chart-kind="combined-form-minutes"]')).toHaveLength(1);
    expect(document.body.querySelectorAll('[data-chart-kind="opponent-defence"]')).toHaveLength(0);
    expect(document.body.querySelector('.squad-page__drawer--substitution')?.textContent).toContain('No opponent history');
    expect(document.body.querySelector('[aria-label="Lineup change"]')?.textContent).toMatch(/HaalandStarting XI.*Bench.*Riley Forward/);
    expect(document.body.querySelectorAll('[data-chart-kind="combined-form-minutes"] .player-profile__combined-chart-column')).toHaveLength(10);
    expect(document.body.querySelector('[aria-label="Substitution review actions"]')?.textContent).toContain('Save lineup to confirm');
    expect(Array.from(document.body.querySelectorAll('[data-chart-kind="combined-form-minutes"], [data-chart-kind="opponent-defence"]')).every((chart) => chart.getAttribute('data-fixture-count') === '10')).toBe(true);
    expect(document.body.querySelector('[data-chart-kind="combined-form-minutes"]')?.getAttribute('aria-label')).toContain('latest five per player');
    expect(document.body.querySelector('.player-profile__comparison-heading')).toBeNull();
    expect(container.textContent).not.toContain('↔');

    const slots = document.body.querySelector('[role="radiogroup"][aria-label="Bench slot for Haaland"]');
    const lastSlot = Array.from(slots?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []).at(-1);
    await act(async () => { lastSlot?.click(); });
    expect(lastSlot?.getAttribute('aria-checked')).toBe('true');
    expect(document.body.querySelector('[aria-label="Lineup change"]')?.textContent).toContain(`Bench · ${lastSlot?.textContent}`);

    buttonByText(document.body, 'Apply swap').click();
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.body.querySelector('.squad-page__drawer--substitution')).toBeNull();
    expect(document.body.querySelector('[aria-label="Substitution mode"]')).toBeNull();
    expect(buttonByText(document.body, 'Save lineup')).toBeTruthy();
    expect(document.body.querySelector('[aria-label="Squad pitch"]')?.textContent).toContain('Riley Forward');
  });

  test('returns to candidate selection when review is cancelled and supports cancelling the substitution entirely', async () => {
    await renderPage();

    await act(async () => {
      (document.body.querySelector('button[aria-label="View Haaland details"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      buttonByText(document.body, 'Sub').click();
      await Promise.resolve();
    });
    await act(async () => {
      (document.body.querySelector('button[aria-label="Substitute with Riley Forward"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });

    expect(document.body.querySelector('.squad-page__drawer')).not.toBeNull();
    await act(async () => {
      buttonByText(document.body.querySelector('.squad-page__drawer') as HTMLElement, 'Cancel').click();
      await Promise.resolve();
    });

    expect(document.body.querySelector('.squad-page__drawer--substitution')).toBeNull();
    expect(document.body.querySelector('.squad-page__drawer')).toBeNull();
    expect(document.body.querySelector('[aria-label="Substitution mode"]')).not.toBeNull();
    expect(document.body.querySelector('button[aria-label="Substitute with Riley Forward"]')).not.toBeNull();

    await act(async () => {
      (document.body.querySelector('button[aria-label="Cancel substitution"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });

    expect(document.body.querySelector('[aria-label="Substitution mode"]')).toBeNull();
    expect(document.body.querySelector('.squad-page__drawer')).toBeNull();
  });

  test('starts a substitution by selecting the list row and stages the selected swap', async () => {
    await renderPage();

    await act(async () => {
      (document.body.querySelector('button[aria-label="View as list"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });

    expect(document.body.querySelectorAll('.squad-page__list select')).toHaveLength(0);

    await act(async () => {
      (document.body.querySelector('.squad-page__player-row button:enabled[aria-label="View Haaland details"]') as HTMLElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      buttonByText(document.body, 'Sub').click();
      await Promise.resolve();
    });

    expect(document.body.querySelector('.squad-page__drawer--profile')).toBeNull();
    expect(document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Riley Forward"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Morgan Reserve"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Ben Defender"]')).toBeNull();

    await act(async () => {
      (document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Riley Forward"]') as HTMLElement).click();
      await Promise.resolve();
    });

    await act(async () => {
      buttonByText(document.body, 'Apply swap').click();
      await Promise.resolve();
    });

    expect(buttonByText(document.body, 'Save lineup')).toBeTruthy();
    expect(document.body.querySelector('[aria-label="Starting XI players table"]')?.textContent).toContain('Riley Forward');
    expect(document.body.querySelector('[aria-label="Bench players table"]')?.textContent).toContain('Haaland');
  });

  test('allows a bench or reserve player to start substitution mode while preserving formation rules', async () => {
    await renderPage(new FullTeamSelectionClient());

    await act(async () => {
      (document.body.querySelector('button[aria-label="View as list"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      (document.body.querySelector('.squad-page__player-row button:enabled[aria-label="View Bench Defender details"]') as HTMLElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      buttonByText(document.body, 'Sub').click();
      await Promise.resolve();
    });

    expect(document.body.querySelector('.squad-page__drawer--profile')).toBeNull();
    expect(document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Starting Defender 1"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Reserve Forward"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Bench Keeper"]')).toBeNull();
    expect(document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Reserve Keeper"]')).toBeNull();
    expect(document.body.querySelector('button[aria-label="Cancel substitution"]')).not.toBeNull();

    await act(async () => {
      (document.body.querySelector('button[aria-label="Cancel substitution"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(document.body.querySelector('[aria-label="Substitution mode"]')).toBeNull();

    await act(async () => {
      (document.body.querySelector('.squad-page__player-row button:enabled[aria-label="View Reserve Midfielder details"]') as HTMLElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      buttonByText(document.body, 'Sub').click();
      await Promise.resolve();
    });
    expect(document.body.querySelector('[aria-label="Substitution mode"]')?.textContent).toContain('Reserve Midfielder');
    expect(document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Starting Midfielder 1"]')).not.toBeNull();
    expect(document.body.querySelector('.squad-page__player-row button:enabled[aria-label="Substitute with Bench Keeper"]')).toBeNull();
  });

  test('compares manually selected players in selection order', async () => {
    await renderPage();
    const haaland = document.body.querySelector('button[aria-label="View Haaland details"]') as HTMLButtonElement;

    await act(async () => {
      haaland.click();
      await Promise.resolve();
    });
    expect(document.body.querySelector('.squad-page__drawer--profile')?.textContent).toContain('Sub');

    await act(async () => {
      (document.body.querySelector('button[aria-label="Open player actions"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((item) => item.textContent === 'Compare player')?.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const search = document.body.querySelector('input[aria-label="Search comparison players"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(search, 'Palmer');
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find((option) => option.textContent?.includes('Palmer'))?.click();
      await Promise.resolve();
    });

    const cards = Array.from(document.body.querySelectorAll('.squad-page__compare-card'));
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('Haaland');
    expect(cards[1].textContent).toContain('Palmer');
  });

  test('opens the full player profile directly from the squad selection', async () => {
    await renderPage();

    await act(async () => {
      (document.body.querySelector('button[aria-label="View Haaland details"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.body.querySelector('.squad-page__drawer--profile')).not.toBeNull();
    expect(document.body.querySelector('[data-presentation="drawer"]')).not.toBeNull();
    expect(document.body.querySelector('[aria-label="Squad-management actions"]')).not.toBeNull();
    expect([...document.body.querySelectorAll('.player-profile__action > span')].map((node) => node.textContent)).toEqual([
      'Sub',
      'Captain',
      'Vice',
      'Remove',
    ]);
    expect(document.body.querySelector('.player-profile__action-role-badge:not(.vice)')).not.toBeNull();
    expect(document.body.querySelector('.player-profile__action-role-badge.vice')).not.toBeNull();
    expect(document.body.querySelector('.player-profile__action svg')).not.toBeNull();
    expect(document.body.textContent).toContain('Form');
    expect(document.body.textContent).toContain('Form & minutes');
    expect(document.body.querySelector('.player-profile__next-fixture')).toBeNull();
    expect(document.body.textContent).toContain('9');
  });

  test('stages captaincy changes until Save lineup is clicked', async () => {
    const { root } = await renderPage();

    await act(async () => {
      (document.body.querySelector('button[aria-label="View Pickford details"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const captainButton = [...document.body.querySelectorAll<HTMLButtonElement>('.player-profile__action')]
      .find((button) => button.textContent?.trim() === 'Captain');
    expect(captainButton).toBeTruthy();
    expect(captainButton?.disabled).toBe(false);

    await act(async () => {
      captainButton?.click();
      await Promise.resolve();
    });

    const putCallsBeforeSave = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PUT');
    expect(putCallsBeforeSave).toHaveLength(0);
    expect(buttonByText(document.body, 'Save lineup')).toBeTruthy();

    const saveButton = [...document.body.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Save lineup');
    expect(saveButton?.disabled).toBe(false);

    await act(async () => {
      saveButton?.click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.resolve();
    });

    const putCallsAfterSave = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PUT');
    expect(putCallsAfterSave).toHaveLength(1);
    const body = JSON.parse(String(putCallsAfterSave[0]?.[1]?.body ?? '{}')) as { players?: Array<{ player_id: string; is_captain: boolean; is_vice_captain: boolean }> };
    expect(body.players?.find((candidate) => candidate.player_id === 'fpl-235')).toMatchObject({ is_captain: true, is_vice_captain: false });
    expect(body.players?.find((candidate) => candidate.player_id === 'fpl-411')).toMatchObject({ is_captain: false, is_vice_captain: false });
    act(() => { root.unmount(); });
  });

  test('keeps staged captaincy when a chip response contains the persisted lineup', async () => {
    const client = new StagedChipResponseClient();
    const { root } = await renderPage(client);

    await act(async () => {
      (document.body.querySelector('button[aria-label="View Starting Defender 1 details"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    const captainButton = [...document.body.querySelectorAll<HTMLButtonElement>('.player-profile__action')]
      .find((button) => button.textContent?.trim() === 'Captain');
    await act(async () => {
      captainButton?.click();
      await Promise.resolve();
    });
    await act(async () => {
      (document.body.querySelector('.squad-page__chip-toggle[data-chip-id="triple-captain"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      buttonByText(document.body, 'Save lineup').click();
      await Promise.resolve();
    });

    expect(client.savedPlayers?.find((player) => player.name === 'Starting Defender 1')?.captain).toBe(true);
    act(() => { root.unmount(); });
  });

  test('keeps the profile action bar available for squad management', async () => {
    await renderPage();
    const haaland = document.body.querySelector('button[aria-label="View Haaland details"]') as HTMLButtonElement;

    await act(async () => {
      haaland.click();
      await Promise.resolve();
    });
    await act(async () => {
      buttonByText(document.body, 'Remove').click();
      await Promise.resolve();
    });

    expect(document.body.querySelector('.player-profile__dialog')).not.toBeNull();
    expect(document.body.querySelector('.player-profile__dialog')?.textContent).toContain('Remove player');
  });

  test('guards a pending trade proposal against duplicate submission', async () => {
    const squadClient = new DeferredTradeSquadClient();
    const { container, root } = await renderPage(undefined, 'up', undefined, squadClient);

    await act(async () => {
      (document.body.querySelector('button[aria-label="View Haaland details"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      (document.body.querySelector('button[aria-label="Open player actions"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((item) => item.textContent === 'Plan trade')?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const offerSearch = document.body.querySelector('input[aria-label="Search your players to offer"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(offerSearch, 'Pickford');
      await Promise.resolve();
    });
    const pickford = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find((option) => option.textContent?.includes('Pickford'));
    await act(async () => {
      pickford?.click();
      await Promise.resolve();
    });

    const teamSelect = document.body.querySelector('.squad-page__drawer select') as HTMLSelectElement;
    const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    await act(async () => {
      selectSetter?.call(teamSelect, 'team-2');
      teamSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    const search = document.body.querySelector('input[aria-label="Search their players"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(search, 'Palmer');
      await Promise.resolve();
    });
    const palmer = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find((option) => option.textContent?.includes('Palmer'));
    await act(async () => {
      palmer?.click();
      await Promise.resolve();
    });

    const send = buttonByText(document.body, 'Send trade proposal');
    await act(async () => {
      send.click();
      send.click();
      await Promise.resolve();
    });

    expect(squadClient.createTradeCalls).toBe(1);
    expect(squadClient.lastTradePayload).toEqual({ teamId: 'team-2', offeredPlayerIds: ['fpl-411', 'fpl-235'], requestedPlayerIds: ['fpl-154'] });
    expect(buttonByText(document.body, 'Sending…').disabled).toBe(true);

    await act(async () => {
      squadClient.completeTrade();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Trade proposal (Haaland + Pickford for Palmer) sent to Castle FC.');
    act(() => root.unmount());
  });

  test('discards staged lineup changes back to the last saved lineup', async () => {
    const client = new StagedChipResponseClient();
    await renderPage(client);
    await click('button[aria-label="View Starting Defender 1 details"]');
    await act(async () => { buttonByText(document.body.querySelector('[aria-label="Squad-management actions"]') as HTMLElement, 'Captain').click(); });
    expect(document.body.querySelector('[aria-label="Lineup changes"]')?.textContent).toContain('Unsaved lineup');

    await act(async () => { buttonByText(document.body, 'Discard').click(); });

    expect(document.body.querySelector('[aria-label="Lineup changes"]')).toBeNull();
    expect(client.savedPlayers).toBeNull();
    expect(document.body.querySelector('button[aria-label="View Starting Defender 1 details"]')?.getAttribute('aria-description')).not.toContain('Captain');
  });

  test('gives the armband to the vice-captain when the captain is benched', () => {
    const next = applySubstitution(fullSelectionSnapshot.players, 'full-mid-1', 'full-mid-6', 2);
    expect(next.find((player) => player.captain)?.id).toBe('full-mid-2');
    expect(next.filter((player) => player.viceCaptain)).toHaveLength(1);
    expect(next.find((player) => player.viceCaptain)?.id).not.toBe('full-mid-2');
  });

  test('shows the captaincy change when the review benches the captain', async () => {
    await renderPage(new FullTeamSelectionClient());
    await click('button[aria-label="View Starting Midfielder 1 details"]');
    await act(async () => { buttonByText(document.body, 'Sub').click(); });
    await click('button[aria-label="Substitute with Bench Midfielder"]');
    expect(document.body.querySelector('[aria-label="Captaincy change"]')?.textContent).toContain('CaptainStarting Midfielder 1  Starting Midfielder 2');
  });

  test('keeps an unsaved lineup from being dropped by squad changes', async () => {
    const squadClient = new SquadChangesClient();
    await renderPage(new StagedChipResponseClient(), 'up', undefined, squadClient);
    await click('button[aria-label="View Starting Defender 1 details"]');
    await act(async () => { buttonByText(document.body.querySelector('[aria-label="Squad-management actions"]') as HTMLElement, 'Captain').click(); });
    await click('.squad-page__changes-toggle');
    await act(async () => { buttonByText(document.body, 'Add to Squad').click(); });
    await act(async () => { setInputValue(document.body.querySelector('input[aria-label="Player to remove"]') as HTMLInputElement, 'Pickford'); });
    await click('[role="option"]');
    expect(document.body.querySelector('.squad-page__change-required')?.textContent).toBe('Save or discard your lineup first');
    expect(buttonByText(document.body, 'Review changes').disabled).toBe(true);
  });

  test('pairs each added player with a removal before changes can be reviewed', async () => {
    const squadClient = new SquadChangesClient();
    await renderPage(undefined, 'up', undefined, squadClient);
    await click('.squad-page__changes-toggle');
    await act(async () => { buttonByText(document.body, 'Add to Squad').click(); });

    expect(buttonByText(document.body, 'Review changes').disabled).toBe(true);
    expect(document.body.querySelector('.squad-page__changes-footer')?.textContent).toContain('1 in · 0 out');
    expect(document.body.querySelector('.squad-page__change-required')?.textContent).toBe('Remove 1 more player');

    await act(async () => { setInputValue(document.body.querySelector('input[aria-label="Player to remove"]') as HTMLInputElement, 'Pickford'); });
    await click('[role="option"]');
    await act(async () => { buttonByText(document.body, 'Review changes').click(); });
    await act(async () => { buttonByText(document.body, 'Confirm changes').click(); });

    expect(squadClient.applied).toEqual([[['fpl-900'], ['fpl-235']]]);
    expect(document.body.querySelector('.squad-page__confirmation [role="alert"]')?.textContent).toContain('Unable to save squad changes.');
  });

  test('offers the Market when the squad has no players', async () => {
    const squadClient = new SquadChangesClient();
    squadClient.getWorkspace = async () => ({
      summary: { manager_team: { id: 'team-1', name: 'Exeter Gently', short_name: 'EXE' }, gameweek: null, players: [] },
      notifications: { proposed_trade_count: 0 },
    }) as unknown as Awaited<ReturnType<HttpSquadClient['getWorkspace']>>;
    const selectionClient = new FullTeamSelectionClient();
    selectionClient.getTeamSelection = async () => ({ ...fullSelectionSnapshot, players: [] });
    const onNavigate = vi.fn();
    await renderPage(selectionClient, 'up', onNavigate, squadClient);

    expect(document.body.textContent).toContain('No players in squad');
    await click('.squad-page__empty-state a');
    expect(onNavigate).toHaveBeenCalledWith('/scouting');
  });

  test('moves focus into swap mode and back to the player when the swap is cancelled', async () => {
    await renderPage(new FullTeamSelectionClient());
    await click('button[aria-label="View Starting Defender 1 details"]');
    await act(async () => { buttonByText(document.body.querySelector('.squad-page__drawer') as HTMLElement, 'Sub').click(); });
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Substitute with /));

    await click('button[aria-label="Cancel substitution"]');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('View Starting Defender 1 details');
  });
});
