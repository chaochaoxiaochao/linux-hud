// One pinned service may survive a temporary peek at the other service.
// Shared by the GNOME host and browser preview; no timers or platform APIs.
var MenuState = class {
  constructor() {
    this.openId = null;
    this.pinnedId = null;
  }
  enter(id) {
    this.openId = id;
  }
  pin(id, closeOnUnpin = true) {
    if (this.pinnedId === id) {
      this.pinnedId = null;
      if (closeOnUnpin) this.openId = null;
    } else {
      this.pinnedId = id;
      this.openId = id;
    }
  }
  leave(id) {
    if (this.openId === id && this.pinnedId !== id) this.openId = this.pinnedId;
  }
  closed(id) {
    // Closing the previous popup during a switch must not cancel its pin.
    if (this.openId === id) this.dismiss();
  }
  dismiss() {
    this.openId = null;
    this.pinnedId = null;
  }
};
