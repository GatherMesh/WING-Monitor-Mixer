// Only completed edits enter the history. Overlapping touches share the same
// starting mix, so a cancelled cloud gesture can discard just that edit.
export class MixHistory {
  #entries = [];
  #pending;

  get last() {
    return this.#pending ?? this.#entries.at(-1);
  }

  get count() {
    return this.#entries.length;
  }

  begin(mixer, busId, extend = false) {
    if (this.#pending) return;
    // The second tap of a double-tap completes the first tap's edit.
    this.#pending =
      extend && this.last?.busId === busId
        ? this.#entries.pop()
        : { busId, state: mixer.read(busId) };
  }

  finish(mixer, busId) {
    const entry = this.#pending;
    this.#pending = undefined;
    if (!entry || entry.busId !== busId) return;
    if (JSON.stringify(entry.state) === JSON.stringify(mixer.read(busId)))
      return;
    this.#entries.push(entry);
    if (this.count > 50) this.#entries.shift();
  }

  cancel() {
    this.#pending = undefined;
  }

  clear() {
    this.cancel();
    this.#entries.length = 0;
  }

  undo(mixer, busId) {
    if (this.#pending || this.last?.busId !== busId) return false;
    mixer.restore(busId, this.#entries.pop().state);
    return true;
  }
}
