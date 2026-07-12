import { State } from "../State.js";

export class Crates {
	#crates = new State();

	update(sensedCrates, sensedPositions) {
		sensedCrates.forEach(crate => {
			this.#crates.record(crate.id, { id: crate.id, lastPosition: { x: crate.x, y: crate.y } });
		});
		this.#crates.clearMissingAt(sensedCrates, sensedPositions);
	}

	getCurrentCrates() {
		return this.#crates.values();
	}

	isCrateAt(position) {
		return this.#crates.values().some(
			crate => crate.lastPosition?.x === position.x && crate.lastPosition?.y === position.y
		);
	}
}
