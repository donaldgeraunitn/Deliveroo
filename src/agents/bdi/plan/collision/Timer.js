export class Timer {
  #trackedTile = null;
  #expiresAt = 0;

  reset() {
    this.#trackedTile = null;
    this.#expiresAt = 0;
  }

  isTracking(tile) {
    return (
      this.#trackedTile?.x === tile.x &&
      this.#trackedTile?.y === tile.y
    );
  }

  start(tile, minimumDuration, maximumDuration, now = Date.now()) {
    this.#trackedTile = tile;
    this.#expiresAt = now + this.#randomDuration(minimumDuration, maximumDuration);
  }

  hasExpired(now = Date.now()) {
    return this.#expiresAt > 0 && now >= this.#expiresAt;
  }

  #randomDuration(minimumDuration, maximumDuration) {
    if (maximumDuration <= minimumDuration) return minimumDuration;
    return Math.floor(Math.random() * (maximumDuration - minimumDuration + 1)) + minimumDuration;
  }
}
