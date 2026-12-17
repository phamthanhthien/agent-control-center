import { useEffect } from 'react';
import { useAppRouter as useRouter } from '@/hooks/useAppRouter';

/** Old links such as /library#skills carry the target in the hash, which the server never sees. */
export function HashRedirect({ map }: { map: Record<string, string> }) {
  const router = useRouter();
  useEffect(() => {
    const target = map[window.location.hash];
    if (target) router.replace(target);
  }, [map, router]);
  return null;
}
