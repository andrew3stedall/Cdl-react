import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';

import { Button } from './components/ui/button';
import { Card } from './components/ui/card';
import { PageHero } from './components/ui/page-hero';
import { Select } from './components/ui/select';
import type { RuleCategory, RuleSection, ThemePreset } from './contracts';
import { filterRules } from './rules';
import './rules-page.css';

interface RulesPageProps {
  sections: RuleSection[];
  categories: RuleCategory[];
  query?: string;
  category?: RuleCategory | 'all';
  onNavigate?: (href: string) => void;
  preset: ThemePreset;
  embedded?: boolean;
}

export function RulesPage({ sections, categories, query = '', category = 'all', onNavigate, preset, embedded = false }: RulesPageProps) {
  const Root = embedded ? 'section' : 'main';
  const [search, setSearch] = useState(query);
  const [selectedCategory, setSelectedCategory] = useState<RuleCategory | 'all'>(category);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set(ruleIdsForHash(sections, window.location.hash)));
  const filteredSections = filterRules(sections, search, selectedCategory);

  useEffect(() => {
    const openLinkedRule = () => {
      const linked = ruleIdsForHash(sections, window.location.hash);
      if (linked.length === 0) return;
      setOpenIds((current) => new Set([...current, ...linked]));
      document.getElementById(linked[0])?.scrollIntoView?.();
    };
    openLinkedRule();
    window.addEventListener('hashchange', openLinkedRule);
    return () => window.removeEventListener('hashchange', openLinkedRule);
  }, [sections]);

  const toggle = (id: string) => setOpenIds((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <Root aria-labelledby="rules-title" className="feature-screen rules-page" data-density={preset.tokens.density} data-preset={preset.name}>
      {embedded ? <h2 id="rules-title">Rules</h2> : <PageHero actions={null} actionsLabel="Rules actions" onNavigate={onNavigate} title="Rules" titleId="rules-title" />}
      <Card className="rules-page__filters">
        <label htmlFor="rules-search">Search rules
          <input id="rules-search" name="q" onChange={(event) => setSearch(event.target.value)} placeholder="Search rules" type="search" value={search} />
        </label>
        <Select label="Category" onChange={(event) => setSelectedCategory(event.target.value as RuleCategory | 'all')} options={[{ label: 'All categories', value: 'all' }, ...categories.map((item) => ({ label: item, value: item }))]} value={selectedCategory} />
        <Button onClick={() => { setSearch(''); setSelectedCategory('all'); }} type="button" variant="secondary">Clear filters</Button>
      </Card>
      <p aria-live="polite" className="rules-page__count">{filteredSections.length} rules{sections[0] ? ` · Version ${sections[0].version.version}` : ''}</p>
      {filteredSections.length === 0 ? <Card>No rules match these filters.</Card> : null}
      <section aria-label="Rule sections" className="rules-page__sections">
        {filteredSections.map((section) => (
          <details className="rules-page__section ui-card" id={section.id} key={section.id} open={openIds.has(section.id)}>
            <summary onClick={(event) => { event.preventDefault(); toggle(section.id); }}>
              <span><span className="rules-page__category">{section.category}</span><h2>{section.title}</h2></span>
              <ChevronDown aria-hidden="true" size={18} />
            </summary>
            {section.anchors.filter((anchor) => anchor !== section.id).map((anchor) => <span id={anchor} key={anchor} />)}
            <p>{section.summary}</p>
            {section.body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </details>
        ))}
      </section>
    </Root>
  );
}

function ruleIdsForHash(sections: RuleSection[], hash: string): string[] {
  const anchor = decodeURIComponent(hash.replace(/^#/, ''));
  return anchor ? sections.filter((section) => section.id === anchor || section.anchors.includes(anchor)).map((section) => section.id) : [];
}
