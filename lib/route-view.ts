import { useSyncExternalStore } from "react";
import { sectionForSubPath, type SectionId } from "./sections";

type RouteState = { section: SectionId | null };

let state: RouteState = { section: null };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function setOpenBotSection(section: SectionId | null): void {
  if (state.section === section) return;
  state = { section };
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useOpenBotRoute(): RouteState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function sectionFromLocation(pathname: string): SectionId | null {
  const match = pathname.match(/\/plugins\/[^/]+\/openbot(?:\/(.*))?$/);
  if (!match) return null;
  const subPath = (match[1] ?? "").split("/").map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  }).join("/");
  return sectionForSubPath(subPath);
}

export function useOpenBotSectionFromLocation(): SectionId | null {
  return useSyncExternalStore(
    subscribe,
    () => state.section ?? (typeof window === "undefined" ? null : sectionFromLocation(window.location.pathname)),
    () => null,
  );
}
