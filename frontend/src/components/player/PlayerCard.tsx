import { type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';

import { officialFplShirtUrl } from '../../fpl-shirt-assets';
import { playerFormColour, type PlayerFormColour } from '../../player-form-colours';
import './player-card.css';
import './player-card-presentation.css';
import './player-card-point-placeholder.css';

export type PlayerCardFixtureTone = 'primary' | 'secondary' | 'tertiary' | 'quaternary';

export interface PlayerCardFixture {
  label: string;
  difficulty?: number | null;
  title?: string;
  tone?: PlayerCardFixtureTone;
}

export interface PlayerCardFormFixture {
  fixtureId?: string | number;
  points: number | null;
  minutes: number | null;
  formColour?: PlayerFormColour;
  accessibleLabel?: string;
}

export interface PlayerCardFormGameweek {
  gameweek: number;
  fixtures: readonly PlayerCardFormFixture[];
}

export interface PlayerCardPlayer {
  displayName: string;
  team: string;
  position?: string | null;
  form?: number | null;
  formHistory?: readonly PlayerCardFormGameweek[];
  fixtures?: readonly PlayerCardFixture[];
  captain?: boolean;
  viceCaptain?: boolean;
  availabilityChance?: number | null;
}

export type PlayerCardLayout = 'pitch' | 'list' | 'token';
export type PlayerCardSize = 'xs' | 'sm' | 'md' | 'lg';
export type PlayerCardFormPosition = 'below' | 'beside' | 'hidden';

export interface PlayerCardProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  player: PlayerCardPlayer;
  layout?: PlayerCardLayout;
  nameSuffix?: ReactNode;
  size?: PlayerCardSize;
  formPosition?: PlayerCardFormPosition;
  cropShirt?: boolean;
  row?: boolean;
  points?: number | null;
  pointsMultiplier?: number | null;
  pointsPlaceholder?: string | null;
  pointsPlaceholderLabel?: string;
  showOpponent?: boolean;
  showPositionMarker?: boolean;
  ariaLabel?: string;
}

export function PlayerCard({
  ariaLabel,
  className = '',
  cropShirt,
  formPosition = 'hidden',
  layout = 'list',
  nameSuffix,
  player,
  points = null,
  pointsMultiplier = null,
  pointsPlaceholder = null,
  pointsPlaceholderLabel,
  showOpponent = true,
  showPositionMarker = false,
  row = false,
  size = 'sm',
  ...rest
}: PlayerCardProps) {
  const formClass = `form-band-${formBand(player.form)}`;
  const hasPoints = points !== null && points !== undefined;
  const hasPointsPlaceholder = pointsPlaceholder !== null && pointsPlaceholder !== undefined;
  const hasPointsDisplay = hasPoints || hasPointsPlaceholder;
  const shouldCropShirt = cropShirt ?? (layout === 'pitch' ? hasPointsDisplay : true);
  const classes = [
    'player-card',
    `player-card--${layout}`,
    `player-card--size-${size}`,
    `player-card--form-${formPosition}`,
    shouldCropShirt ? 'player-card--shirt-cropped' : 'player-card--shirt-full',
    hasPointsDisplay ? 'player-card--has-points' : '',
    row ? 'player-card--row' : '',
    formClass,
    className,
  ].filter(Boolean).join(' ');

  return (
    <span aria-label={ariaLabel} className={classes} {...rest}>
      <PlayerToken
        nameSuffix={nameSuffix}
        points={points}
        pointsMultiplier={pointsMultiplier}
        pointsPlaceholder={pointsPlaceholder}
        pointsPlaceholderLabel={pointsPlaceholderLabel}
        player={player}
        row={row}
        showOpponent={showOpponent}
        showPositionMarker={showPositionMarker}
      />
      {formPosition !== 'hidden' && !hasPointsPlaceholder ? <FormDots className="player-card__form" history={player.formHistory} /> : null}
    </span>
  );
}

export function OpponentFdrBadge({
  className = '',
  difficulty,
  label,
  title,
}: {
  className?: string;
  difficulty?: number | null;
  label: string;
  title?: string;
}) {
  const rating = typeof difficulty === 'number' && Number.isFinite(difficulty)
    ? Math.min(5, Math.max(1, Math.round(difficulty)))
    : null;
  return (
    <span
      className={`player-card__opponent${rating === null ? '' : ` player-card__opponent--fdr-${rating}`}${className ? ` ${className}` : ''}`}
      title={title}
    >
      {label}
    </span>
  );
}

function PlayerToken({
  nameSuffix,
  points,
  pointsMultiplier,
  pointsPlaceholder,
  pointsPlaceholderLabel,
  player,
  row,
  showOpponent,
  showPositionMarker,
}: {
  nameSuffix?: ReactNode;
  points: number | null;
  pointsMultiplier: number | null;
  pointsPlaceholder: string | null;
  pointsPlaceholderLabel?: string;
  player: PlayerCardPlayer;
  row: boolean;
  showOpponent: boolean;
  showPositionMarker: boolean;
}) {
  const fixtures = player.fixtures ?? [];
  const chance = player.availabilityChance;
  const hasAvailabilityWarning = typeof chance === 'number' && Number.isFinite(chance) && chance < 100;
  const positionClass = player.position ? ` position-${normalizePosition(player.position).toLowerCase()}` : '';
  const hasPoints = points !== null && points !== undefined;
  const pointsDisplay = hasPoints
    ? `${points}${pointsMultiplier && pointsMultiplier > 1 ? ` ×${pointsMultiplier}` : ''}`
    : pointsPlaceholder;
  const pointsLabel = hasPoints
    ? `${points}${pointsMultiplier && pointsMultiplier > 1 ? ` points multiplied by ${pointsMultiplier}` : ' fantasy points'}`
    : pointsPlaceholderLabel ?? 'Fantasy points pending';
  const displayName = row ? player.displayName : shortPlayerName(player.displayName);

  return (
    <span className={`player-card__token${showOpponent ? ' player-card__token--with-opponent' : ''}${positionClass}`}>
      {showPositionMarker && player.position ? <PositionMarker position={player.position} /> : null}
      <span aria-hidden="true" className="player-card__shirt-crop">
        <TeamShirt large team={player.team} />
      </span>
      {pointsDisplay !== null && pointsDisplay !== undefined ? <strong aria-label={pointsLabel} className={hasPoints ? 'player-card__points' : 'player-card__points-placeholder'}>{pointsDisplay}</strong> : null}
      <strong className="player-card__name">
        {nameSuffix ? <><span className="player-card__name-text">{displayName}</span>{nameSuffix}</> : displayName}
      </strong>
      {row ? <small className="player-card__meta">{[player.position ? normalizePosition(player.position) : null, player.team].filter(Boolean).join(' · ')}</small> : null}
      {showOpponent ? (
        <small
          className={`player-card__opponents ${fixtures.length > 1 ? 'player-card__opponents--multiple' : 'player-card__opponents--single'}`}
          data-fixture-count={fixtures.length}
          title={fixtures.length === 1 ? fixtures[0]?.title : 'Next gameweek fixtures'}
        >
          {fixtures.length > 0
            ? fixtures.map((fixture) => <span className={fixtureClassName(fixture)} key={`${fixture.label}-${fixture.difficulty ?? 'unknown'}`} title={fixture.title}>{fixture.label}</span>)
            : <span className="player-card__opponent player-card__opponent--placeholder">Next —</span>}
        </small>
      ) : null}
      {player.captain ? <span aria-label="Captain" className="player-card__role">C</span> : null}
      {player.viceCaptain ? <span aria-label="Vice-captain" className="player-card__role player-card__role--vice">VC</span> : null}
      {hasAvailabilityWarning ? <span aria-label={`${chance}% chance of playing`} className={`player-card__availability squad-page__availability-flag${chance <= 25 ? ' player-card__availability--critical' : ''}`}><span aria-hidden="true" className="squad-page__availability-chance">{chance}</span></span> : null}
    </span>
  );
}

export function TeamShirt({ className = '', large = false, team }: { className?: string; large?: boolean; team: string }) {
  const fallback = `/team-shirts/${team.trim().toLowerCase()}.svg`;
  return (
    <img
      alt=""
      aria-hidden="true"
      className={`player-card__shirt ${large ? 'large' : ''} ${className}`.trim()}
      onError={(event) => {
        event.currentTarget.onerror = null;
        event.currentTarget.src = '/team-shirts/unknown.svg';
      }}
      src={officialFplShirtUrl(team, large) ?? fallback}
    />
  );
}

export function FormDots({ className = '', history }: { className?: string; history?: readonly PlayerCardFormGameweek[]; value?: number | null }) {
  const slots = formSlots(history);
  const accessibleHistory = slots.map((slot) => {
    if (slot.gameweek === null) return 'No recorded fixture';
    const fixtures = slot.fixtures.map((fixture) => {
      const points = fixture.points === null ? 'points unavailable' : `${fixture.points} ${fixture.points === 1 ? 'point' : 'points'}`;
      const minutes = fixture.minutes === null ? 'minutes unavailable' : fixture.minutes === 0 ? 'did not play' : `${fixture.minutes} minutes`;
      return fixture.accessibleLabel ?? `${points}, ${minutes}`;
    });
    return `Gameweek ${slot.gameweek}: ${fixtures.length ? fixtures.join('; ') : 'no fixture'}`;
  });
  return (
    <span aria-label={`Recent form. ${accessibleHistory.join('. ')}`} className={`player-card__form-dots ${className}`.trim()} data-form-slot-count={slots.length} role="img">
      {slots.map((slot, index) => {
        const fixtures = slot.fixtures.length > 1 ? slot.fixtures.slice(0, 2) : slot.fixtures;
        const colours = fixtures.length > 0 ? fixtures.map((fixture) => fixture.formColour ?? playerFormColour(fixture.points, fixture.minutes)) : ['empty' as const];
        const split = colours.length > 1;
        const style = split
          ? {
              '--form-first-colour': formColourCss(colours[0]),
              '--form-second-colour': formColourCss(colours[1]),
            } as CSSProperties
          : undefined;
        return (
          <i
            className={`player-card__form-dot ${split ? 'player-card__form-dot--split' : `player-card__form-dot--${colours[0] === 'empty' ? 'empty' : `colour-${colours[0]}`}`}`}
            data-fixture-count={slot.fixtures.length}
            data-gameweek={slot.gameweek ?? ''}
            key={`${slot.gameweek ?? 'empty'}-${index}`}
            style={style}
          />
        );
      })}
    </span>
  );
}

export const PlayerFormDots = FormDots;

export function PositionMarker({ position }: { position: string }) {
  return <span aria-hidden="true" className={`player-card__position-marker position-${normalizePosition(position).toLowerCase()}`} title={`${positionLabel(position)} player`} />;
}

export function formBand(value: number | null | undefined): 'negative' | 'low' | 'steady' | 'high' | 'unknown' {
  if (value === null || value === undefined || Number.isNaN(value)) return 'unknown';
  if (value < 0) return 'negative';
  if (value < 4) return 'low';
  if (value < 10) return 'steady';
  return 'high';
}

export function shortPlayerName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 2) return name;
  return `${parts[0][0]}. ${parts.at(-1)}`;
}

function fixtureClassName(fixture: PlayerCardFixture): string {
  const rating = typeof fixture.difficulty === 'number' && Number.isFinite(fixture.difficulty)
    ? Math.min(5, Math.max(1, Math.round(fixture.difficulty)))
    : null;
  return [
    'player-card__opponent',
    rating === null ? '' : `player-card__opponent--fdr-${rating}`,
    fixture.tone ? `player-card__opponent--theme-${fixture.tone}` : '',
  ].filter(Boolean).join(' ');
}

function formSlots(history: readonly PlayerCardFormGameweek[] | undefined): Array<PlayerCardFormGameweek | { gameweek: null; fixtures: [] }> {
  const recent = [...(history ?? [])]
    .sort((left, right) => left.gameweek - right.gameweek)
    .slice(-5);
  return [
    ...recent,
    ...Array.from({ length: Math.max(0, 5 - recent.length) }, () => ({ gameweek: null, fixtures: [] as [] })),
  ];
}

function formColourCss(colour: ReturnType<typeof playerFormColour>): string {
  return colour === 'empty' ? 'var(--player-form-empty)' : `var(--player-form-colour-${colour})`;
}

function normalizePosition(position: string): string {
  const normalized = position.trim().toUpperCase();
  if (normalized === 'GK' || normalized === 'GOALKEEPER') return 'GKP';
  if (normalized === 'DEFENDER') return 'DEF';
  if (normalized === 'MIDFIELDER') return 'MID';
  if (normalized === 'FORWARD' || normalized === 'STRIKER') return 'FWD';
  return normalized;
}

function positionLabel(position: string): string {
  return ({ GKP: 'Goalkeeper', DEF: 'Defender', MID: 'Midfielder', FWD: 'Forward' } as Record<string, string>)[normalizePosition(position)] ?? position;
}
