import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { Subnav, type SubnavProps } from './subnav';
import { SUBNAV_COOKIE } from './subnav-cookie';

/** Reads the sub-navigation's cookie on the server, so its first render is already collapsed or expanded. */
export async function SubnavLoader(props: Omit<SubnavProps, 'defaultOpen'>) {
  await connection();
  const defaultOpen = (await cookies()).get(SUBNAV_COOKIE)?.value !== 'false';
  return <Subnav {...props} defaultOpen={defaultOpen} />;
}
