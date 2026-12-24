/**
 * Navigation Transition Component
 * Passthrough container preserving component tree and layouts across route changes
 */

interface NavigationTransitionProps {
  children: React.ReactNode;
  duration?: number;
}

export function NavigationTransition({ children }: NavigationTransitionProps) {
  return <>{children}</>;
}


