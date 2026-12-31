import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, test, vi } from 'vitest';

import { App } from './App';
import type { SessionState, UserPreferences } from './contracts';
import type { PreferenceClient } from './preferences-api';
import type { TeamSelectionClient, TeamSelectionFixtureSummary, TeamSelectionSnapshot } from './team-selection-api';

const testGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean };
testGlobal.IS_REACT_ACT_ENVIRONMENT = true;

const authenticatedSession: SessionState = {
  isAuthenticated: true,
  user: {
    id: 'test-manager',
    email: 'manager@example.com',
    displayName: 'CDL Manager',
    roles: ['manager'],
  },
  expiresAt: null,
};

const teamSelectionSnapshot: TeamSelectionSnapshot = {
  managerTeam: { id: 'team-castle', name: 'Castle FC' },
  gameweek: { id: 'gw-1', name: 'Gameweek 1', number: 1, deadlineAt: '2026-08-14T17:30:00Z' },
  players: [
    { id: 'player-1', name: 'Alex Keeper', position: 'GKP', team: 'ARS', slot: 'starter', slotOrder: 1, captain: false, viceCaptain: false },
    { id: 'player-2', name: 'Ben Defender', position: 'DEF', team: 'MCI', slot: 'starter', slotOrder: 2, captain: false, viceCaptain: false },
    { id: 'player-3', name: 'Casey Midfielder', position: 'MID', team: 'ARS', slot: 'starter', slotOrder: 3, captain: true, viceCaptain: false },
    { id: 'player-4', name: 'Riley Forward', position: 'FWD', team: 'MCI', slot: 'bench', slotOrder: 1, captain: false, viceCaptain: true },
    { id: 'player-5', name: 'Morgan Reserve', position: 'MID', team: 'ARS', slot: 'reserve', slotOrder: 1, captain: false, viceCaptain: false },
  ],
  chips: [],
  fixtureLock: { locked: false, fixtureId: null, fixtureType: null, lockScope: null, lockedAt: null, reason: null },
};

const fixtureSummary: TeamSelectionFixtureSummary = {
  cdlFixtures: [],
  eplFixtures: [],
  cdlTable: [],
  eplTable: [],
};

class MemoryTeamSelectionClient implements TeamSelectionClient {
  async getTeamSelection(): Promise<TeamSelectionSnapshot> {
    return teamSelectionSnapshot;
  }

  async getFixtureSummary(): Promise<TeamSelectionFixtureSummary> {
    return fixtureSummary;
  }

  async saveLineup(): Promise<TeamSelectionSnapshot> {
    return teamSelectionSnapshot;
  }

  async updateChip(): Promise<TeamSelectionSnapshot> {
    return teamSelectionSnapshot;
  }
}

class MemoryPreferenceClient implements PreferenceClient {
  preferences: UserPreferences = {
    themePreset: 'teal-light',
    attackDirection: 'up',
    fdrScale: 'RdYlGn',
    fdrScaleReversed: true,
  };

  async getPreferences(): Promise<UserPreferences> {
    return this.preferences;
  }

  async updatePreferences(preferences: UserPreferences): Promise<UserPreferences> {
    this.preferences = preferences;
    return preferences;
  }
}

function renderApp(initialPath: string, session?: SessionState) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <App
        initialPath={initialPath}
        preferenceClient={new MemoryPreferenceClient()}
        session={session}
        teamSelectionClient={new MemoryTeamSelectionClient()}
      />,
    );
  });
  return { container, root };
}

describe('unified Squad shell integration', () => {
  // Load the lazy route first so that work is not counted against a test's timeout.
  beforeAll(async () => { await import('./SquadWorkspacePage'); }, 20_000);

  test('routes the legacy team-selection path into Squad with gameweek controls', async () => {
    const { container } = renderApp('/team-selection', authenticatedSession);

    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(container.textContent).toContain('Next deadline');
    }, { timeout: 5000 });

    expect(container.querySelector('[aria-current="page"]')?.textContent).toContain('Squad');
    expect(container.querySelector('nav[aria-label="Global mobile navigation"]')?.textContent).not.toContain('Matchweek');
    expect(container.textContent).toContain('Next deadline');
    expect(container.textContent).not.toContain('Lineup, chips, bench, and reserves');
    await act(async () => {
      (container.querySelector('button[aria-label="View as list"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(container.querySelector('[aria-label="Starting XI players"]')).not.toBeNull();
    expect(container.querySelector('.team-selection-panel')).toBeNull();
    expect(container.querySelector('[aria-label="Account menu for CDL Manager"]')).not.toBeNull();
  });

  test('blocks unauthenticated legacy team-selection route before rendering feature UI', () => {
    const session: SessionState = {
      isAuthenticated: false,
      user: null,
      expiresAt: null,
    };

    const { container } = renderApp('/team-selection', session);

    expect(container.textContent).toContain('Sign in to access');
    expect(container.textContent).not.toContain('Lineup, chips, bench, and reserves');
  });
});
