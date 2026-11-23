/**
 * In-memory session store for temporary rewarded-ad unlocks
 * (e.g., unlocking bulk allotment check for the current session, or +1 temporary application slot).
 */

type SessionUnlockListener = () => void;

class SessionUnlockStore {
  private _isBulkAllotmentUnlocked = false;
  private _bonusApplicationSlots = 0;
  private listeners: Set<SessionUnlockListener> = new Set();

  public getBulkAllotmentUnlocked(): boolean {
    return this._isBulkAllotmentUnlocked;
  }

  public isBulkAllotmentUnlocked(): boolean {
    return this._isBulkAllotmentUnlocked;
  }

  public unlockBulkAllotment(): void {
    this._isBulkAllotmentUnlocked = true;
    this.notify();
  }

  public getBonusApplicationSlots(): number {
    return this._bonusApplicationSlots;
  }

  public addBonusApplicationSlot(): void {
    this._bonusApplicationSlots += 1;
    this.notify();
  }

  public resetSessionUnlocks(): void {
    this._isBulkAllotmentUnlocked = false;
    this._bonusApplicationSlots = 0;
    this.notify();
  }

  public resetAll(): void {
    this.resetSessionUnlocks();
  }

  public subscribe(listener: SessionUnlockListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
  }
}

export const sessionUnlockStore = new SessionUnlockStore();
