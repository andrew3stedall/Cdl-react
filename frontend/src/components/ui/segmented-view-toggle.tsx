import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control';

import type { PageHeroViewOption } from './page-hero';

interface SegmentedViewToggleProps<T extends string> {
  ariaLabel: string;
  onChange: (value: T) => void;
  options: Array<PageHeroViewOption & { value: T }>;
  value: T;
}

/** One-of-many view switch in the page header, with radio-group keyboard and ARIA from UI SDK. */
export function SegmentedViewToggle<T extends string>({ ariaLabel, onChange, options, value }: SegmentedViewToggleProps<T>) {
  return (
    <SegmentedControl
      aria-label={ariaLabel}
      className="cdl-page-hero__view-toggle"
      onValueChange={(next) => { if (next) onChange(next as T); }}
      value={value}
    >
      {options.map((option) => (
        <SegmentedControlItem aria-label={option.ariaLabel ?? option.label} disabled={option.disabled} key={option.value} value={option.value}>
          {option.icon}
          <span>{option.label}</span>
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}
