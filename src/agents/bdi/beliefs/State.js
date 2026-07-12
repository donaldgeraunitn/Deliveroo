import { isBetweenTiles } from "../../../utils/Utils.js";

export class State {
	#entries = new Map();
	#acceptIntermediatePositions;

	constructor({ acceptIntermediatePositions = false } = {}) {
		this.#acceptIntermediatePositions = acceptIntermediatePositions;
	}

	record(id, snapshot, observedAt = Date.now()) {
		if (!this.#accepts(snapshot.lastPosition)) return false;
		this.#entries.set(id, { snapshot, observedAt });
		return true;
	}

	observedAt(id) {
		return this.#entries.get(id)?.observedAt;
	}

	values() {
		return [...this.#entries.values()].map(entry => entry.snapshot);
	}

	clearMissingAt(observedItems, observedTiles, observedAt = Date.now()) {
		const present = new Set(observedItems.map(item => item.id));
		const visible = new Set(observedTiles.map(tile => `${tile.x},${tile.y}`));

		for (const [id, entry] of this.#entries) {
			const position = entry.snapshot.lastPosition;
			if (present.has(id) || !position || !visible.has(`${position.x},${position.y}`)) continue;
			this.record(id, { ...entry.snapshot, lastPosition: null }, observedAt);
		}
	}

	#accepts(position) {
		return !position || this.#acceptIntermediatePositions || !isBetweenTiles(position);
	}
}
