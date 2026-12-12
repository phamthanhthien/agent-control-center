import { Outlet, createFileRoute } from '@tanstack/react-router';
import { LibraryNav } from '@/features/library/components/LibraryNav';

/** Layout of every Library page: the sub-navigation on the left, the page on the right. */
export const Route = createFileRoute('/library')({
  component: () => (
    <div data-page="library" className="mx-auto flex max-w-[1440px] gap-6">
      <LibraryNav />
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  ),
});
