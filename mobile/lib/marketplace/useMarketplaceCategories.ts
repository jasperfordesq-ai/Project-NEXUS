// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getMarketplaceCategories, type MarketplaceCategory } from '@/lib/api/marketplace';

export interface MarketplaceCategoriesState {
  categories: MarketplaceCategory[];
  failed: boolean;
  reload: () => void;
}

/** The categories, asked for again in a new language because the server names them. */
export function useMarketplaceCategories(): MarketplaceCategoriesState {
  const { i18n } = useTranslation('marketplace');
  const language = i18n?.language;
  const [categories, setCategories] = useState<MarketplaceCategory[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    setFailed(false);
    getMarketplaceCategories()
      .then(({ data }) => { if (isCurrent) setCategories(data ?? []); })
      .catch(() => { if (isCurrent) setFailed(true); });
    return () => { isCurrent = false; };
  }, [attempt, language]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { categories, failed, reload };
}
