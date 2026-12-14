/** Query keys of Settings > Machines and Onboarding. */
export const setupKeys = {
  all: ['setup'] as const,
  machines: () => [...setupKeys.all, 'machines'] as const,
  onboarding: () => [...setupKeys.all, 'onboarding'] as const,
};
