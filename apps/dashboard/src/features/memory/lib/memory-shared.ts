/* Constants the Memory pages share between server and client code. Keep this file free of Node imports. */

export type MemoryTab = 'all' | 'review' | 'archive' | 'graph' | 'recalls';
export const MEMORY_TABS: MemoryTab[] = ['all', 'review', 'archive', 'graph', 'recalls'];
