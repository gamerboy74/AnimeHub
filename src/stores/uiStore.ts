import { create } from 'zustand';

export interface ToastMessage {
  id: string;
  message: string;
  type?: 'success' | 'error' | 'info';
  duration?: number;
}

export interface ConfirmationConfig {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isDestructive?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void;
}

export interface UIState {
  // Mobile Nav
  isMobileMenuOpen: boolean;

  // Global Toasts
  toasts: ToastMessage[];

  // Global Modals
  confirmationDialog: ConfirmationConfig | null;
  scraperHub: {
    isOpen: boolean;
    selectedAnime: any | null;
  };
  editEpisodeModal: {
    isOpen: boolean;
    episode: any | null;
  };
}

export interface UIActions {
  setMobileMenuOpen: (isOpen: boolean) => void;
  toggleMobileMenu: () => void;

  showToast: (message: string, type?: 'success' | 'error' | 'info', duration?: number) => void;
  removeToast: (id: string) => void;

  openConfirmation: (config: ConfirmationConfig) => void;
  closeConfirmation: () => void;

  openScraperHub: (anime?: any) => void;
  closeScraperHub: () => void;

  openEditEpisodeModal: (episode: any) => void;
  closeEditEpisodeModal: () => void;
}

export type UIStore = UIState & UIActions;

export const useUIStore = create<UIStore>()((set) => ({
  isMobileMenuOpen: false,
  toasts: [],
  confirmationDialog: null,
  scraperHub: {
    isOpen: false,
    selectedAnime: null,
  },
  editEpisodeModal: {
    isOpen: false,
    episode: null,
  },

  setMobileMenuOpen: (isOpen) => set({ isMobileMenuOpen: isOpen }),
  toggleMobileMenu: () => set((s) => ({ isMobileMenuOpen: !s.isMobileMenuOpen })),

  showToast: (message, type = 'info', duration = 3000) => {
    const id = Math.random().toString(36).substring(2, 9);
    set((s) => ({ toasts: [...s.toasts, { id, message, type, duration }] }));

    if (duration > 0) {
      setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, duration);
    }
  },

  removeToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  openConfirmation: (config) => set({ confirmationDialog: config }),
  closeConfirmation: () => set({ confirmationDialog: null }),

  openScraperHub: (anime = null) =>
    set({
      scraperHub: {
        isOpen: true,
        selectedAnime: anime,
      },
    }),

  closeScraperHub: () =>
    set({
      scraperHub: {
        isOpen: false,
        selectedAnime: null,
      },
    }),

  openEditEpisodeModal: (episode) =>
    set({
      editEpisodeModal: {
        isOpen: true,
        episode,
      },
    }),

  closeEditEpisodeModal: () =>
    set({
      editEpisodeModal: {
        isOpen: false,
        episode: null,
      },
    }),
}));
