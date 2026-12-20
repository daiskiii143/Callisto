import React, { createContext, useContext, useMemo, useState } from 'react';

interface ChromeContextValue {
  tabBarHidden: boolean;
  setTabBarHidden: (hidden: boolean) => void;
}

const ChromeContext = createContext<ChromeContextValue>({
  tabBarHidden: false,
  setTabBarHidden: () => {},
});

export function ChromeProvider({ children }: { children: React.ReactNode }) {
  const [tabBarHidden, setTabBarHidden] = useState(false);

  const value = useMemo<ChromeContextValue>(
    () => ({ tabBarHidden, setTabBarHidden }),
    [tabBarHidden],
  );

  return (
    <ChromeContext.Provider value={value}>{children}</ChromeContext.Provider>
  );
}

export function useChrome(): ChromeContextValue {
  return useContext(ChromeContext);
}
