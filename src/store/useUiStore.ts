/**
 * BREAKER — Client-Only Tactical UI Store (T10)
 * Owner: Agent 3 (HQ Cockpit / Claude Design Seam)
 *
 * Manages ephemeral UI interaction state for `/hq` and `/field` (scrubber
 * timeline, 60x playback loop, zone filter, selected node, intervention hover
 * counterfactual preview, active drawer, and active field crew ID).
 * Zero persistence, zero business logic.
 */

import { create } from 'zustand';
import type { ZoneId } from '../../contracts/index.ts';

export const MAX_SCRUBBER_MINUTE = 240;
export const PLAYBACK_TICK_MS = 100;
/** 60× real-time: 1 simulated minute per 16.67 ms = 6 simulated minutes per 100 ms tick. */
export const PLAYBACK_MINUTES_PER_TICK = 6;

export type PlaybackSpeed = 15 | 60 | 180;
export const PLAYBACK_SPEEDS: readonly PlaybackSpeed[] = [15, 60, 180];

export type ActiveDrawer =
  | 'NONE'
  | 'CONFLICT'
  | 'AIRGAP_IN'
  | 'TOPOLOGY_IMPORT';

export type CrewActorId = 101 | 102 | 103 | 104;

export interface UiState {
  readonly scrubberMinute: number;
  readonly isPlaying60x: boolean;
  readonly playbackSpeed: PlaybackSpeed;
  readonly selectedZone: ZoneId | 'ALL';
  readonly selectedNodeId: string | null;
  readonly isHoveringIntervention: boolean;
  readonly isPlanOpen: boolean;
  readonly isChaosOpen: boolean;
  readonly activeDrawer: ActiveDrawer;
  readonly activeCrewId: CrewActorId;

  readonly setScrubberMinute: (minute: number) => void;
  readonly setPlaying60x: (playing: boolean) => void;
  readonly togglePlaying60x: () => void;
  readonly setPlaybackSpeed: (speed: PlaybackSpeed) => void;
  readonly setSelectedZone: (zone: ZoneId | 'ALL') => void;
  readonly setSelectedNodeId: (nodeId: string | null) => void;
  readonly setIsHoveringIntervention: (hovering: boolean) => void;
  readonly setIsPlanOpen: (open: boolean) => void;
  readonly setIsChaosOpen: (open: boolean) => void;
  readonly toggleChaosOpen: () => void;
  readonly setActiveDrawer: (drawer: ActiveDrawer) => void;
  readonly setActiveCrewId: (crewId: CrewActorId) => void;
  readonly resetUi: () => void;
}

function clampScrubber(minute: number): number {
  if (!Number.isFinite(minute)) return 0;
  return Math.min(MAX_SCRUBBER_MINUTE, Math.max(0, Math.round(minute)));
}

let playbackTimer: ReturnType<typeof setInterval> | null = null;

function clearPlaybackTimer(): void {
  if (playbackTimer !== null) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
}

export const useUiStore = create<UiState>((set, get) => ({
  scrubberMinute: 0,
  isPlaying60x: false,
  playbackSpeed: 60,
  selectedZone: 'ALL',
  selectedNodeId: null,
  isHoveringIntervention: false,
  isPlanOpen: false,
  isChaosOpen: false,
  activeDrawer: 'NONE',
  activeCrewId: 102,

  setScrubberMinute(minute) {
    set({ scrubberMinute: clampScrubber(minute) });
  },

  setPlaybackSpeed(speed) {
    set({ playbackSpeed: speed });
  },

  setPlaying60x(playing) {
    clearPlaybackTimer();
    if (!playing) {
      set({ isPlaying60x: false });
      return;
    }

    // If user hits Play while already at the end of the 4h horizon, restart from T=0.
    let progress = get().scrubberMinute >= MAX_SCRUBBER_MINUTE ? 0 : get().scrubberMinute;
    if (progress === 0 && get().scrubberMinute >= MAX_SCRUBBER_MINUTE) {
      set({ scrubberMinute: 0, isPlaying60x: true });
    } else {
      set({ isPlaying60x: true });
    }

    playbackTimer = setInterval(() => {
      const step = (get().playbackSpeed / 60) * PLAYBACK_MINUTES_PER_TICK;
      progress += step;
      if (progress >= MAX_SCRUBBER_MINUTE) {
        clearPlaybackTimer();
        set({ scrubberMinute: MAX_SCRUBBER_MINUTE, isPlaying60x: false });
      } else {
        set({ scrubberMinute: clampScrubber(progress) });
      }
    }, PLAYBACK_TICK_MS);
  },

  togglePlaying60x() {
    get().setPlaying60x(!get().isPlaying60x);
  },

  setSelectedZone(zone) {
    set({ selectedZone: zone });
  },

  setSelectedNodeId(nodeId) {
    if (nodeId !== null) {
      set({
        selectedNodeId: nodeId,
        isPlanOpen: false,
        isHoveringIntervention: false,
        activeDrawer: 'NONE',
      });
    } else {
      set({ selectedNodeId: null });
    }
  },

  setIsHoveringIntervention(hovering) {
    set({ isHoveringIntervention: hovering });
  },

  setIsPlanOpen(open) {
    set(open ? { isPlanOpen: true, activeDrawer: 'NONE' } : { isPlanOpen: false, isHoveringIntervention: false });
  },

  setIsChaosOpen(open) {
    set({ isChaosOpen: open });
  },

  toggleChaosOpen() {
    set((s) => ({ isChaosOpen: !s.isChaosOpen }));
  },

  setActiveDrawer(drawer) {
    set({ activeDrawer: drawer });
  },

  setActiveCrewId(crewId) {
    set({ activeCrewId: crewId });
  },

  resetUi() {
    clearPlaybackTimer();
    set({
      scrubberMinute: 0,
      isPlaying60x: false,
      playbackSpeed: 60,
      selectedZone: 'ALL',
      selectedNodeId: null,
      isHoveringIntervention: false,
      isPlanOpen: false,
      activeDrawer: 'NONE',
    });
  },
}));
