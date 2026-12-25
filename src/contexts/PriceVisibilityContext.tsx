import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { SHOW_PRICES_PUBLICLY } from '../types';

interface PriceVisibilityContextValue {
  /** Global setting stored in app_settings/global.showPricesPublicly (default: false) */
  showPricesPublicly: boolean;
  /** True when prices should be shown to the current viewer (either public flag is ON or staff/admin) */
  canViewAllPrices: boolean;
}

const PriceVisibilityContext = createContext<PriceVisibilityContextValue>({
  showPricesPublicly: SHOW_PRICES_PUBLICLY,
  canViewAllPrices: false,
});

export const PriceVisibilityProvider: React.FC<{
  initialShowPricesPublicly?: boolean;
  isStaffOrAdmin: boolean;
  isAuthenticated: boolean;
  children: React.ReactNode;
}> = ({
  initialShowPricesPublicly = SHOW_PRICES_PUBLICLY,
  isStaffOrAdmin,
  isAuthenticated,
  children,
}) => {
  const [showPricesPublicly, setShowPricesPublicly] = useState<boolean>(
    Boolean(initialShowPricesPublicly)
  );

  useEffect(() => {
    setShowPricesPublicly(Boolean(initialShowPricesPublicly));
  }, [initialShowPricesPublicly]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const unsub = onSnapshot(
      doc(db, 'app_settings', 'global'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { showPricesPublicly?: boolean };
          setShowPricesPublicly(Boolean(data.showPricesPublicly));
        } else {
          setShowPricesPublicly(SHOW_PRICES_PUBLICLY);
        }
      },
      () => {
        // Keep current state when offline or temporarily unreachable
      }
    );
    return () => unsub();
  }, [isAuthenticated]);

  const value = useMemo<PriceVisibilityContextValue>(
    () => ({
      showPricesPublicly,
      canViewAllPrices: showPricesPublicly || isStaffOrAdmin,
    }),
    [showPricesPublicly, isStaffOrAdmin]
  );

  return (
    <PriceVisibilityContext.Provider value={value}>
      {children}
    </PriceVisibilityContext.Provider>
  );
};

export function usePriceVisibility(): PriceVisibilityContextValue {
  return useContext(PriceVisibilityContext);
}
