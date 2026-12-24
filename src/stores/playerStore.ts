import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export interface PlayerSettingsState {
  volume: number;
  isMuted: boolean;
  playbackRate: number;
  autoPlayNext: boolean;
  autoSkipIntro: boolean;
  autoSkipOutro: boolean;
  preferredQuality: string;
  preferredServer: string;
  theaterMode: boolean;
}

export interface PlayerSettingsActions {
  setVolume: (volume: number) => void;
  setIsMuted: (isMuted: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setAutoPlayNext: (autoPlay: boolean) => void;
  setAutoSkipIntro: (skip: boolean) => void;
  setAutoSkipOutro: (skip: boolean) => void;
  setPreferredQuality: (quality: string) => void;
  setPreferredServer: (server: string) => void;
  setTheaterMode: (theater: boolean) => void;
  toggleTheaterMode: () => void;
}

export type PlayerStore = PlayerSettingsState & PlayerSettingsActions;

export const usePlayerStore = create<PlayerStore>()(
  persist(
    (set) => ({
      volume: 80,
      isMuted: false,
      playbackRate: 1,
      autoPlayNext: true,
      autoSkipIntro: true,
      autoSkipOutro: false,
      preferredQuality: 'auto',
      preferredServer: 'auto',
      theaterMode: false,

      setVolume: (volume) => set({ volume }),
      setIsMuted: (isMuted) => set({ isMuted }),
      setPlaybackRate: (playbackRate) => set({ playbackRate }),
      setAutoPlayNext: (autoPlayNext) => set({ autoPlayNext }),
      setAutoSkipIntro: (autoSkipIntro) => set({ autoSkipIntro }),
      setAutoSkipOutro: (autoSkipOutro) => set({ autoSkipOutro }),
      setPreferredQuality: (preferredQuality) => set({ preferredQuality }),
      setPreferredServer: (preferredServer) => set({ preferredServer }),
      setTheaterMode: (theaterMode) => set({ theaterMode }),
      toggleTheaterMode: () => set((s) => ({ theaterMode: !s.theaterMode })),
    }),
    {
      name: 'animehub:player-settings',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
