import { AppLink } from '@/components/common/AppLink';
import { useId, useMemo, useState } from 'react';
import { SearchIcon } from 'lucide-react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { pick } from '@/hooks/useT';
import { useLocale } from '@/hooks/usePrefs';
import { DOCS_DICT } from '@/features/docs/lib/docs-dict';
import type { DocHit } from '@/features/docs/lib/docs';

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

/** Searches the headings of every page. The list is passed from the server, nothing is fetched. */
export function DocSearch({ hits }: { hits: DocHit[] }) {
  const locale = useLocale();
  const listId = useId();
  const [query, setQuery] = useState('');
  const results = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    return hits.filter((hit) => words.every((word) => fold(`${hit.page} ${hit.heading}`).includes(word))).slice(0, 12);
  }, [hits, query]);
  return (
    <div className="relative mb-5 max-w-xl">
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={pick(DOCS_DICT.search_ph, locale)}
          aria-label={pick(DOCS_DICT.search_label, locale)}
          aria-controls={listId}
        />
      </InputGroup>
      {query.trim() ? (
        <ul id={listId} className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
          {results.length === 0 ? (
            <li className="px-3 py-2 text-[13px] text-muted-foreground">{pick(DOCS_DICT.no_hits, locale)}</li>
          ) : (
            results.map((hit) => (
              <li key={`${hit.slug}#${hit.id ?? ''}`}>
                <AppLink
                  href={`/docs/${hit.slug}${hit.id ? `#${hit.id}` : ''}`}
                  onClick={() => setQuery('')}
                  className="flex flex-col rounded-md px-3 py-1.5 text-[13px] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                >
                  <span className="font-medium">{hit.heading}</span>
                  {hit.id ? <span className="text-xs text-muted-foreground">{hit.page}</span> : null}
                </AppLink>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
