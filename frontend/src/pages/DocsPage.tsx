import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { MarkdownRenderer } from '@/components/common/MarkdownRenderer';
import { useNlddEvent } from '@/components/nldd/events';
import { NlddListItemLink } from '@/components/nldd/NlddLink';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { usePhoneTitle } from '@/hooks/usePhoneTitle';

interface DocTab {
  id: string;
  label: string;
}

export function DocsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [tabs, setTabs] = useState<DocTab[]>([]);
  const [content, setContent] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [tabsLoading, setTabsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const tabBarRef = useRef<HTMLElement>(null);

  const tabParam = searchParams.get('tab');

  // Load the manifest once
  useEffect(() => {
    fetch('/docs/index.json')
      .then((res) => {
        if (!res.ok) throw new Error(`docs index: ${res.status}`);
        return res.json();
      })
      .then((data: DocTab[]) => {
        setTabs(data);
        setTabsLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setError('De handleiding is niet te laden. Probeer het later opnieuw.');
        setTabsLoading(false);
      });
  }, []);

  // Determine active tab from URL or default to first
  const activeTab = tabs.find((t) => t.id === tabParam)?.id ?? tabs[0]?.id;

  // Load content when active tab changes
  useEffect(() => {
    if (!activeTab) return;
    setLoading(true);
    setError(null);
    fetch(`/docs/${activeTab}.md`)
      .then((res) => {
        if (!res.ok) throw new Error(`docs: ${res.status}`);
        return res.text();
      })
      .then((text) => {
        setContent(text);
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setError('De handleiding is niet te laden. Probeer het later opnieuw.');
        setLoading(false);
      });
  }, [activeTab]);

  // On a phone the chapters are a list, and a chapter is a screen of its own.
  const isPhone = useIsPhone();
  const showIndex = isPhone && !tabParam && tabs.length > 1;
  const activeLabel = tabs.find((t) => t.id === activeTab)?.label;
  usePhoneTitle(showIndex || tabs.length < 2 ? undefined : activeLabel, 'Handleiding', '/docs');

  const handleTabChange = (tabId: string) => {
    setSearchParams({ tab: tabId });
  };

  // The bar reports the activated nldd-tab-bar-item element, not a value; the
  // tab id travels alongside on a data attribute so it can be read back here.
  useNlddEvent(tabBarRef, 'tab-change', (e) => {
    const detail = (e as CustomEvent<{ item?: HTMLElement }>).detail;
    const tabId = detail?.item?.dataset.tabId;
    if (tabId) handleTabChange(tabId);
  });

  if (tabsLoading) {
    return (
      <nldd-container max-width="800px">
        <LoadingSpinner padding="32" />
      </nldd-container>
    );
  }

  if (showIndex) {
    return (
      <nldd-list type="navigation" appearance="box-base" accessible-label="Hoofdstukken">
        {tabs.map((tab) => (
          <NlddListItemLink key={tab.id} to={`/docs?tab=${tab.id}`}>
            <nldd-text-cell text={tab.label} />
            <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
          </NlddListItemLink>
        ))}
      </nldd-list>
    );
  }

  return (
    <nldd-container max-width="800px" gap="24">
      {!isPhone && tabs.length > 1 && (
        <nldd-tab-bar ref={tabBarRef} variant="text" accessible-label="Onderdelen van de handleiding">
          {tabs.map((tab) => (
            <nldd-tab-bar-item
              key={tab.id}
              text={tab.label}
              current={tab.id === activeTab ? true : undefined}
              data-tab-id={tab.id}
            />
          ))}
        </nldd-tab-bar>
      )}

      {loading && (
        <LoadingSpinner padding="32" />
      )}
      {error && <nldd-banner variant="critical" size="sm" text={error} />}
      {!loading && !error && <MarkdownRenderer content={content} />}
    </nldd-container>
  );
}
