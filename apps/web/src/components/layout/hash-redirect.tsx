'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Old links such as /library#skills carry the target in the hash, which the server never sees. */
export function HashRedirect({ map }: { map: Record<string, string> }) {
  const router = useRouter();
  useEffect(() => {
    const target = map[window.location.hash];
    if (target) router.replace(target);
  }, [map, router]);
  return null;
}
