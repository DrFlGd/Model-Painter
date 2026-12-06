/** Use a watertight model already in the project before building another. */
export function watertightAction(available: boolean, actions: { showWatertight(): void; makeWatertight(): Promise<void> }) {
  return available
    ? { label: 'Show watertight model', run: () => actions.showWatertight() }
    : { label: 'Make watertight', run: () => actions.makeWatertight() };
}
