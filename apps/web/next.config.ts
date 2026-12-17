import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  cacheComponents: true,
  transpilePackages: ['@acc/ui'],
  serverExternalPackages: ['@acc/acp', '@acc/cli', '@acc/core', '@acc/db', 'sqlite-vec', 'sqlite-vec-darwin-arm64'],
  partialPrefetching: true,
  // The dashboard is opened on 127.0.0.1 (its actions only accept that host). Without this Next 16 blocks the HMR
  // websocket from 127.0.0.1 and the dev overlay reports the failed connections as issues.
  allowedDevOrigins: ['127.0.0.1'],
  // The default bottom-left indicator sat on top of the sidebar footer.
  devIndicators: { position: 'bottom-right' },
  // Every URL of the v3 sidebar keeps working: old links, bookmarks and palette entries land on their new home.
  async redirects() {
    const to = (source: string, destination: string) => ({ source, destination, permanent: false as const });
    return [
      to('/activity', '/'),
      // /workflow?ws=<repo> becomes the Spec Kit tab of that repo; without ws it becomes the Sessions page.
      {
        source: '/workflow',
        has: [{ type: 'query' as const, key: 'ws', value: '(?<ws>.+)' }],
        destination: '/workspaces/:ws?tab=speckit',
        permanent: false as const,
      },
      to('/workflow', '/sessions'),
      to('/machines', '/settings/machines'),
      to('/onboarding', '/settings/onboarding'),
      to('/targets', '/settings/ai-tools'),
      to('/prompts', '/library/prompts'),
      to('/agents', '/library/agents'),
      to('/versions', '/library/versions'),
      to('/mcp', '/library/mcp'),
      to('/speckit', '/library/speckit/preset'),
      to('/library', '/library/rules'),
      to('/settings', '/settings/health'),
      // Settings pages that became tabs of the area they tune.
      to('/settings/memory', '/memory/settings'),
      to('/settings/budget', '/insights/budget'),
      to('/settings/speckit', '/library/speckit/defaults'),
    ];
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
