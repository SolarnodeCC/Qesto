/**
 * Decide whether a service-worker controllerchange should reload the tab.
 *
 * A new worker claiming an already-controlled page replaces a stale HTML/CSP
 * document (#1067), so one reload is required. The first claim on an
 * uncontrolled page has no stale controller — reloading then races first paint
 * and Playwright `page.evaluate` calls with "Execution context was destroyed".
 */
export function shouldReloadAfterControllerChange(
  hadController: boolean,
  alreadyRefreshing: boolean,
): boolean {
  return hadController && !alreadyRefreshing
}
