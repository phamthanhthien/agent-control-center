import * as React from 'react';

/**
 * Base UI triggers (Dialog, AlertDialog, Sheet, Popover, ...) default to `nativeButton: true` and log an error when the
 * element in `render` is not a real <button>. Infer the value from the element:
 * - an explicit `nativeButton` prop on the element wins;
 * - a host element is native only when it is a <button>;
 * - a component is native only when listed in `nativeComponents` (for example the shared Button without `render`),
 *   otherwise it is assumed to render a non-button (Switch, Link, custom wrappers).
 * Returns `undefined` when `render` is not an element, so the primitive keeps its default.
 */
export function inferNativeButton(render: unknown, nativeComponents: readonly unknown[] = []): boolean | undefined {
  if (!React.isValidElement(render)) return undefined;
  const props = render.props as { nativeButton?: boolean; render?: unknown };
  if (typeof props.nativeButton === 'boolean') return props.nativeButton;
  if (typeof render.type === 'string') return render.type === 'button';
  if (nativeComponents.includes(render.type)) return props.render ? inferNativeButton(props.render, nativeComponents) : true;
  return false;
}
