# Feature: Application Shell, Navigation, and Visual Presets

## Purpose

Replace repeated legacy static headers, off-canvas panels, reload links, and global CSS-driven layout with a modern React application shell using shadcn/ui and configurable visual presets.

## Status

Implemented. The global shell, teal token system, authenticated profile route, and per-user appearance persistence are in place.

## Legacy Inventory

- Legacy pages repeat `headerMain` navigation with links for Squad Management, Team Selection, League, Rules, Dashboard, FDR, Scouting, Sign Out, and Reload.
- Pages rely on jQuery, Skel panels, `util.js`, `refreshPage.js`, and `assets/css/main.css`.
- Mobile panel behaviour is created imperatively in page-specific JavaScript.

## Current Behaviour

Audit batch 2 enforces the compact-copy rule on the Manager's Desk: priority cards retain state, values, affected players and actions without repeating explanatory or motivational prose.

The application provides responsive shared navigation, manual reload, route-aware active state, an authenticated profile/preferences route, and account actions for profile access and sign out.

## Business Rules

- Authenticated users must access the same core navigation across the application.
- Active feature state must be visible.
- Scouting must be available from supported feature areas.
- Sign out must remain globally accessible.
- Users must be able to reach their profile and appearance preferences from the account controls.

## Risks

- Legacy layout behaviour may be encoded in global CSS and Skel panel configuration.
- Existing mobile interactions need regression testing.
- Visual identity must be preserved while enabling modern presets.

## Target Architecture

- React `AppShell` with route-aware navigation.
- shadcn/ui-inspired sidebar, card, button, select, navigation menu, and popover primitives.
- Theme preset provider for user-selectable look and feel.
- Python API endpoint for persisted user preferences if visual presets are saved server-side.
- Shared semantic tokens keep Teal as the primary colour in light and dark modes.

## API Requirements

- `GET /api/me/preferences`
- `PUT /api/me/preferences`
- Optional `GET /api/navigation` if menu items become role-driven.

## React Requirements

- Responsive app shell.
- Route-aware active state.
- Persistent bottom navigation on mobile.
- Independent theme-mode selector for light, dark, and system-adaptive appearance.
- Independent theme-colour selector with predefined four-accent templates and custom colours.
- Shared reload or data refresh command where needed.

## UI Requirements

- shadcn/ui is mandatory for shell primitives unless an exception is documented.
- Theme mode must include light, dark, and adaptive options; adaptive follows the device colour-scheme preference.
- Theme colours must be selectable independently of theme mode, with reusable four-accent templates plus a custom palette editor aligned to the FDR selector pattern. Light and dark variants are stored independently. Templates retain their exact authored pairs; legacy single palettes derive a nearby companion, and custom edits can target either mode without mutating the other.
- Theme fill tokens preserve the exact selected accent values. Accessible text roles (`--theme-{accent}-text`) may derive a contrasting text colour against the current neutral canvas and card surfaces; foreground-on-fill tokens remain separate for filled controls.
- Dark Teal is the default appearance for users without a saved preference.
- Presets must define colour tokens, density, radius, typography scale, and chart palette hooks.
- Shared typography roles keep primary player names and essential values at or above `0.7rem`, metadata at or above `0.7rem`, and compact chart labels at or above `0.625rem`; all use rem sizing for browser text scaling.
- Global mobile navigation stays below the shared modal stack; drawers and full-height palette sheets reserve safe-area and dynamic viewport space.
- The shared page shell owns page gutters and PageHero geometry. Primary routes use PageHero instead of page-specific hero styles.
- Profile sheets, Scouting player drawers, and League fixture drawers use a shared keyboard lifecycle: focus enters, Tab stays in the modal, Escape closes, background siblings become inert, and close restores the opener. Scouting player drawers render the canonical PlayerProfilePage used by Squad and inject only workflow-specific actions. Other custom dialogs remain on their existing per-surface behavior until migrated.
- Surfaces must avoid gradients, shadows, glows, and information-heavy colour highlighting.

## Data Access Requirements

- User preference repository if preferences are persisted.
- No client-side hard-coded user preference storage without documented fallback.

## Acceptance Criteria

- Users can navigate all modernised modules from a shared shell.
- Users can select light, dark, or system-adaptive theme mode and see it applied consistently.
- Users can choose a theme-colour template or custom four-accent palette without changing theme mode.
- Users can edit the custom light and dark palettes independently; templates and saved preferences retain both exact variants.
- Accent fill values remain unchanged when accessible text values are derived.
- Users can open Profile & preferences, inspect their authenticated account, change appearance, and sign out.
- Shell works on mobile and desktop.
- Active route state is clear.

## Test Requirements

- Unit tests for route and menu configuration.
- React integration tests for navigation and preset selection.
- Accessibility tests for keyboard navigation and mobile account actions.
- Integration coverage for profile routing and preference persistence.

## Documentation Requirements

- Wiki page for shell layout, preset syntax, and example configuration.

## Changelog Requirements

- Add implementation changelog entry when the shell is built.

## Retrospective follow-up

Authenticated JSON API reads now share a per-manager TanStack Query cache. The cache persists in IndexedDB so previously loaded page data can render immediately after a reload; successful writes and route/data freshness events invalidate the cached responses. Authentication, passkey challenges, live draft traffic, and WebMCP requests bypass this cache.

Known supported routes now have explicit recognition, League view tabs are addressable, Market and League expose contextual FDR/Analytics links, and notification counts are labelled as alerts until durable read state exists. Shared route and visibility freshness remains in progress.

The obsolete Squad and League hero selectors and their mobile overrides have been removed after confirming no component references remain. Shared layout checks measure PageHero and notification geometry across primary routes and supported mobile widths.

## UX council follow-up (December 2026)

- View switches show a text label under or beside each icon; page sub-views use the shared `.cdl-tabs` strip.
- Phone headers show the page title only; the brand mark and name appear from 521px up. View controls share the title line, except Market, whose five tabs take a full row below it (`PageHero` `actionsRow`).
- `/rules` highlights League and `/analytics` highlights Desk in the primary navigation.
- Pages own their `<main>` landmark and the skip link targets `#main-content`.
- Position, result and link text use contrast-checked text tokens derived from the configured palettes; palettes stay user-configurable.
- Failed page reads use the shared `StatusCard` with Retry.
- `Sign out` appears at the end of Profile at 900px and below, where the shell header is hidden.
- The focus ring and FDR text use contrast-checked tokens (`--ring`, `--cdl-fdr-text-1` to `-5`).
- `TableHead` sets `aria-sort` from the `SortableTableHead` it contains.
- Reference apps are recorded in `docs/research/ux-references.md`; annotated before/after images are in `docs/research/ux-council/`.
