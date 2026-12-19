declare namespace Electron {
  interface Dock {
    /**
     * Puts the app bundle's icon back in the Dock. Electron's native `setIcon` restores it for
     * `null` (`NSApplication.applicationIconImage = nil`), but its typings leave `null` out.
     */
    setIcon(image: null): void;
  }
}
