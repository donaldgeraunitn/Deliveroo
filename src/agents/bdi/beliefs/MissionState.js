export class MissionState {
	#deliveryGoal = null;
	#deliveryLoad = null;
	#waitingForRelease = null;

	setDeliveryGoal(totalParcels) {
		this.#deliveryGoal = {
			totalParcels,
			deliveredParcels: 0,
		};
	}

	recordDelivered(count) {
		if (!this.#deliveryGoal || count <= 0) return;
		this.#deliveryGoal.deliveredParcels = Math.min(
			this.#deliveryGoal.totalParcels,
			this.#deliveryGoal.deliveredParcels + count,
		);
	}

	setDeliveryLoad(count, mode = "exact") {
		this.#deliveryLoad = {
			count,
			mode,
		};
	}

	canDeliverWithLoad(carriedCount) {
		if (!this.#deliveryLoad) return true;
		if (this.#deliveryLoad.mode === "minimum") return carriedCount >= this.#deliveryLoad.count;
		return carriedCount === this.#deliveryLoad.count;
	}

	holdUntilReleased(reason = "") {
		this.#waitingForRelease = {
			reason,
		};
	}

	releaseHold() {
		this.#waitingForRelease = null;
	}

	isWaitingForRelease() {
		return this.#waitingForRelease !== null;
	}

	format() {
		const parts = [];
		if (this.#deliveryGoal) {
			parts.push(`Delivery goal: ${this.#deliveryGoal.deliveredParcels}/${this.#deliveryGoal.totalParcels} parcels delivered`);
		}
		if (this.#deliveryLoad) {
			const mode = this.#deliveryLoad.mode === "minimum" ? "at least" : "exactly";
			parts.push(`Delivery load rule: deliver with ${mode} ${this.#deliveryLoad.count} parcel(s) carried`);
		}
		if (this.#waitingForRelease) {
			const reason = this.#waitingForRelease.reason ? ` (${this.#waitingForRelease.reason})` : "";
			parts.push(`Mission hold: waiting for explicit release${reason}`);
		}
		return parts.join("\n");
	}
}
