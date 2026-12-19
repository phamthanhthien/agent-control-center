// Session data loads after the browser's initial fragment navigation.
export function scrollToFragment(element: HTMLElement | null) {
  if (element && window.location.hash === '#' + element.id) element.scrollIntoView({ block: 'center' });
}
