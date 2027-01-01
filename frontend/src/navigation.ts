export interface NavigationItem {
  label: string;
  href: string;
  featureKey: string;
  description?: string;
  supportsScouting?: boolean;
}

export interface NavigationSection {
  key: string;
  label: string;
  primaryHref: string;
  matchPrefixes: string[];
  items: NavigationItem[];
}

const accountNavigationItem: NavigationItem = {
  label: 'Profile',
  href: '/profile',
  featureKey: 'account',
  description: 'Profile details, appearance, pitch orientation and session controls',
};

const squadRouteAliases = ['/squad', '/squad-management', '/team-selection'];
// `/team` remains a compatibility alias for links created during the initial
// landing-page rollout. The product destination is still the Desk.
const deskRouteAliases = ['/', '/dashboard', '/team'];

export type PageRouteKey =
  | 'desk'
  | 'squad'
  | 'market'
  | 'league'
  | 'profile'
  | 'result-colours'
  | 'rules'
  | 'modernisation'
  | 'analytics'
  | 'fdr'
  | 'player-profile';

export const primaryNavigationItems: NavigationItem[] = [
  {
    label: 'Desk',
    href: '/dashboard',
    featureKey: 'dashboard',
    description: 'Your fixture, league position and priorities',
  },
  {
    label: 'Squad',
    href: '/squad',
    featureKey: 'squad-management',
    description: 'Squad management, lineup, captaincy, bench, reserves and chips',
  },
  {
    label: 'Market',
    href: '/scouting',
    featureKey: 'scouting',
    description: 'Player discovery, draws, interests and trades',
    supportsScouting: true,
  },
  {
    label: 'League',
    href: '/league',
    featureKey: 'league',
    description: 'Fixtures, standings and competitions',
  },
];

export const contextualNavigationSections: NavigationSection[] = [];

export const utilityNavigationItems: NavigationItem[] = [
  {
    label: 'Rules',
    href: '/rules',
    featureKey: 'rules',
    description: 'League rules and validation references',
  },
];

export function isSquadRoute(path: string): boolean {
  return squadRouteAliases.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

export function isDeskRoute(path: string): boolean {
  return deskRouteAliases.some((prefix) => path === prefix || (prefix !== '/' && path.startsWith(`${prefix}/`)));
}

export function isProfileRoute(path: string): boolean {
  return path === '/profile' || path.startsWith('/profile/') || path === '/account' || path.startsWith('/account/');
}

export function isSupportedRoute(path: string): boolean {
  if (isDeskRoute(path) || isSquadRoute(path)) return true;
  if (path === '/scouting' || path === '/scouting/scouting' || path === '/scouting/interests' || path === '/scouting/trades' || path === '/scouting/draws' || path === '/scouting/loans') return true;
  if (path === '/league' || path === '/league/fixtures' || path === '/league/table' || path === '/league/teams' || path === '/league/manage' || path === '/league/knockout' || path === '/league/head-to-head' || path === '/league/rules' || path === '/league/draft') return true;
  if ([
    '/profile', '/account',
    '/profile/appearance', '/account/appearance',
    '/profile/theme-colours', '/account/theme-colours',
    '/profile/fdr', '/account/fdr',
    '/profile/orientation', '/account/orientation',
    '/profile/player-positions', '/account/player-positions',
    '/profile/player-metrics', '/account/player-metrics',
    '/profile/result-colours', '/account/result-colours',
    '/profile/ai-connections', '/account/ai-connections',
  ].includes(path)) return true;
  if (path === '/rules' || path === '/fdr' || path === '/analytics' || path === '/dashboard/analytics') return true;
  if (/^\/players\/[^/]+$/.test(path) || /^\/join\/[^/]+$/.test(path)) return true;
  return /^\/modernisation\/checkpoint-[1-5]$/.test(path);
}

/**
 * Returns the stable page identity used by the shell and the in-memory route
 * cache. Nested paths within a page intentionally share one identity so that
 * changing a view does not throw away the page's loaded data and local state.
 */
export function getPageRouteKey(path: string): PageRouteKey {
  if (path === '/account/result-colours' || path === '/profile/result-colours') {
    return 'result-colours';
  }
  if (path.startsWith('/account') || path.startsWith('/profile')) return 'profile';
  if (path.startsWith('/rules')) return 'rules';
  if (path.startsWith('/league')) return 'league';
  if (path.startsWith('/modernisation/')) return 'modernisation';
  if (path.startsWith('/dashboard/analytics') || path.startsWith('/analytics')) return 'analytics';
  if (path.startsWith('/fdr')) return 'fdr';
  if (path.startsWith('/scouting')) return 'market';
  if (/^\/players\/[^/]+$/.test(path)) return 'player-profile';
  if (isSquadRoute(path)) return 'squad';
  return 'desk';
}

export function isRouteActive(currentPath: string, itemHref: string): boolean {
  if ((itemHref === '/' || itemHref === '/dashboard') && isDeskRoute(currentPath)) {
    return true;
  }

  if ((itemHref === '/profile' || itemHref === '/account') && isProfileRoute(currentPath)) {
    return true;
  }

  if (itemHref === '/squad') {
    return isSquadRoute(currentPath);
  }

  if (itemHref === '/') {
    return currentPath === itemHref;
  }

  return currentPath === itemHref || currentPath.startsWith(`${itemHref}/`);
}

export function getContextNavigation(path: string): NavigationSection | undefined {
  return contextualNavigationSections.find((section) => (
    section.matchPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
  ));
}

export function getActiveContextItem(
  currentPath: string,
  section: NavigationSection,
): NavigationItem | undefined {
  return [...section.items]
    .sort((left, right) => right.href.length - left.href.length)
    .find((item) => isRouteActive(currentPath, item.href));
}

export function isPrimaryNavigationItemActive(
  currentPath: string,
  item: NavigationItem,
): boolean {
  const context = getContextNavigation(currentPath);
  if (context) {
    return context.primaryHref === item.href;
  }
  if (item.href === '/scouting' && (currentPath === '/fdr' || currentPath.startsWith('/fdr/'))) {
    return true;
  }
  if (item.href === '/league' && isRouteActive(currentPath, '/rules')) return true;
  if (item.href === '/dashboard' && isRouteActive(currentPath, '/analytics')) return true;
  return isRouteActive(currentPath, item.href);
}

export function getNavigationItemByPath(path: string): NavigationItem | undefined {
  if (path === '/') {
    return primaryNavigationItems[0];
  }

  if (isProfileRoute(path)) {
    return accountNavigationItem;
  }

  if (isDeskRoute(path)) {
    return primaryNavigationItems.find((item) => item.href === '/dashboard');
  }

  if (path === '/fdr' || path.startsWith('/fdr/')) {
    return primaryNavigationItems.find((item) => item.href === '/scouting');
  }

  const contextualItems = contextualNavigationSections.flatMap((section) => section.items);
  return [...contextualItems, ...primaryNavigationItems, ...utilityNavigationItems]
    .sort((left, right) => right.href.length - left.href.length)
    .find((item) => isRouteActive(path, item.href));
}
