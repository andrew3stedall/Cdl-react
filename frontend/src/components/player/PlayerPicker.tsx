import { useState, type ReactNode } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '@ui-sdk/react/combobox';

import './player-picker.css';

const RESULT_LIMIT = 30;

interface PlayerPickerProps<T extends { id: string; displayName: string }> {
  disabled?: boolean;
  label: string;
  matches: (player: T, query: string) => boolean;
  onPick: (player: T) => void;
  placeholder: string;
  players: T[];
  renderPlayer: (player: T) => ReactNode;
}

/** Searchable player list. Picking a player reports it and clears the field, ready for the next one. */
export function PlayerPicker<T extends { id: string; displayName: string }>({ disabled, label, matches, onPick, placeholder, players, renderPlayer }: PlayerPickerProps<T>) {
  const [query, setQuery] = useState('');
  const [field, setField] = useState<HTMLDivElement | null>(null);
  const results = players.filter((player) => matches(player, query)).slice(0, RESULT_LIMIT);

  return (
    <Combobox<string>
      autoHighlight
      disabled={disabled}
      filter={false}
      onQueryChange={(next, details) => { if (details.reason === 'input-change') setQuery(next); else setQuery(''); }}
      onValueChange={(id) => {
        const player = players.find((candidate) => candidate.id === id);
        if (player) onPick(player);
      }}
      presentation="popover"
      query={query}
      value={null}
    >
      <div className="player-picker" ref={setField}>
        <Search aria-hidden="true" size={16} />
        <ComboboxInput aria-label={label} placeholder={placeholder} />
        <ComboboxTrigger aria-label={`Show players: ${label}`}><ChevronDown aria-hidden="true" size={18} /></ComboboxTrigger>
      </div>
      <ComboboxContent anchor={field} className="player-picker__popup">
        <ComboboxEmpty className="player-picker__empty">No matching players</ComboboxEmpty>
        <ComboboxList>
          {results.map((player) => (
            <ComboboxItem className="player-picker__option" key={player.id} label={player.displayName} value={player.id}>
              {renderPlayer(player)}
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
