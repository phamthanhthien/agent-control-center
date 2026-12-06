import 'server-only';
import { cookies } from 'next/headers';
import { LOCALE_COOKIE, parseLocale, type Locale } from '@/lib/i18n/locale';

/** The language the dashboard is in, from the `acc-lang` cookie. English when the cookie is not set yet. */
export async function readLocale(): Promise<Locale> {
  return parseLocale((await cookies()).get(LOCALE_COOKIE)?.value);
}
