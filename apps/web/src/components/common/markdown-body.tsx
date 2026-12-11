'use client';

import { code } from '@streamdown/code';
import { defaultRehypePlugins, Streamdown, type StreamdownProps } from 'streamdown';

type Pluggable = NonNullable<StreamdownProps['rehypePlugins']>[number];

/** Link schemes that stay clickable. Everything else (`javascript:`, `data:`, `vbscript:`, `file:`...) is shown as plain text. */
export const SAFE_LINK_PROTOCOLS = ['http', 'https', 'mailto'];

/**
 * Rehype chain of an agent reply: sanitize, then harden the links. `rehype-raw` is left out on purpose: without it
 * Streamdown renders HTML in the text as text, so a reply can never inject markup. Remote images are blocked too (no
 * tracking pixels from model output); the reader sees a short notice instead.
 */
const [sanitize, harden] = [defaultRehypePlugins.sanitize, defaultRehypePlugins.harden] as [Pluggable, [Pluggable, object]];
export const REPLY_REHYPE_PLUGINS: Pluggable[] = [
  sanitize,
  [
    harden[0] as never,
    {
      allowedLinkPrefixes: ['*'],
      allowedProtocols: SAFE_LINK_PROTOCOLS,
      allowedImagePrefixes: [],
      allowDataImages: false,
      defaultOrigin: undefined,
    },
  ] as Pluggable,
];

const PLUGINS = { code };

/** Streamdown itself is memoised per block, so while a reply streams only the block still being written re-renders. */
export function MarkdownBody({ text, streaming = false, className }: { text: string; streaming?: boolean; className?: string }) {
  return (
    <Streamdown
      mode={streaming ? 'streaming' : 'static'}
      isAnimating={streaming}
      parseIncompleteMarkdown={streaming}
      rehypePlugins={REPLY_REHYPE_PLUGINS}
      plugins={PLUGINS}
      linkSafety={{ enabled: false }}
      controls={{ table: { fullscreen: false, download: false }, code: { download: false }, mermaid: false }}
      lineNumbers={false}
      codeBlockMaxHeight={360}
      tableMaxHeight={0}
      className={className}
    >
      {text}
    </Streamdown>
  );
}
