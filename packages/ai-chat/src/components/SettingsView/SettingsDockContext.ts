import React, { useContext } from 'react';

export interface SettingsDockContextValue {
  canDock: boolean;
  docked: boolean;
  setDocked: (next: boolean) => void;
  toggleDocked: () => void;
}

export const SettingsDockContext = React.createContext<SettingsDockContextValue>({
  canDock: false,
  docked: false,
  setDocked: () => undefined,
  toggleDocked: () => undefined,
});

export function useSettingsDock(): SettingsDockContextValue {
  return useContext(SettingsDockContext);
}
