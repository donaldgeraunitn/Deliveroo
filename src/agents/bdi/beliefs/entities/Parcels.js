import { config } from "../../../../config.js";

export class Parcels {
	#ledger = new Map();
	#carriedIds = new Set();
	#ignoredUntil = new Map();
	#episodicMemory;
	#parcelSettings = null;

	constructor(episodicMemory) {
		this.#episodicMemory = episodicMemory;
	}

	setSettings(settings) {
		this.#parcelSettings = settings;
	}

	getSettings() {
		return this.#parcelSettings;
	}

	update(sensedParcels, sensedPositions, now = Date.now()) {
		this.#episodicMemory.rememberParcelObservations(sensedParcels, now);
		const sensedIds = new Set();

		for (const observation of sensedParcels) {
			if (this.#isTemporarilyIgnored(observation.id, now)) continue;
			sensedIds.add(observation.id);
			const previous = this.#ledger.get(observation.id)?.parcel;
			const carriedBy = observation.carriedBy !== undefined
				? observation.carriedBy || null
				: this.#carriedIds.has(observation.id) ? previous?.carriedBy ?? null : null;

			this.#ledger.set(observation.id, {
				parcel: {
					id: observation.id,
					lastPosition: { x: observation.x, y: observation.y },
					carriedBy,
					reward: observation.reward,
				},
				observedAt: now,
				rewardAdjustedAt: now,
			});
		}

		this.#invalidateDisprovedPositions(sensedIds, sensedPositions, now);
		this.#applyUnobservedRewardDecay(sensedIds, now);
	}

	getConfidence(id, now = Date.now()) {
		const remembered = this.#episodicMemory.getParcelConfidenceForBdi(id);
		if (remembered !== undefined) return remembered;
		const entry = this.#ledger.get(id);
		if (!entry?.parcel.lastPosition) return entry ? 0 : undefined;
		return Math.exp(-(now - entry.observedAt) /
			config.beliefs.episodicMemory.bdiParcelConfidenceHalfLifeMilliseconds);
	}

	getCurrentParcels() {
		return [...this.#ledger.values()].map(entry => entry.parcel);
	}

	getAvailableParcels() {
		return this.getCurrentParcels().filter(parcel => parcel.carriedBy === null);
	}

	getParcelAt(position) {
		return this.getAvailableParcels().find(parcel =>
			parcel.lastPosition?.x === position.x && parcel.lastPosition?.y === position.y);
	}

	getCarriedByAgent(agentId) {
		return this.getCurrentParcels().filter(parcel => parcel.carriedBy === agentId);
	}

	markPickup(parcel, now = Date.now()) {
		if (!parcel.id || !parcel.lastPosition) return;
		if (parcel.carriedBy) this.#carriedIds.add(parcel.id);
		this.#storeKnownParcel(parcel, now);
		this.#episodicMemory.rememberParcelObservations([parcel], now);
	}

	cleanDeliveredParcels(deliveredParcels, now = Date.now()) {
		const ignoreUntil = now + config.parcels.recentlyDroppedIgnoreDurationMilliseconds;
		for (const parcel of deliveredParcels) {
			this.#ledger.delete(parcel.id);
			this.#carriedIds.delete(parcel.id);
			this.#ignoredUntil.set(parcel.id, ignoreUntil);
		}
		this.#episodicMemory.forgetParcels(deliveredParcels.map(parcel => parcel.id));
	}

	markPutdown(parcels, position, now = Date.now()) {
		const observations = parcels.map(parcel => {
			this.#carriedIds.delete(parcel.id);
			this.#ignoredUntil.delete(parcel.id);
			const dropped = { ...parcel, carriedBy: null, lastPosition: { ...position } };
			this.#storeKnownParcel(dropped, now);
			return dropped;
		});
		this.#episodicMemory.rememberParcelObservations(observations, now);
	}

	#storeKnownParcel(parcel, observedAt) {
		this.#ledger.set(parcel.id, { parcel, observedAt, rewardAdjustedAt: observedAt });
	}

	#isTemporarilyIgnored(id, now) {
		const until = this.#ignoredUntil.get(id);
		if (until === undefined) return false;
		if (until > now) return true;
		this.#ignoredUntil.delete(id);
		return false;
	}

	#invalidateDisprovedPositions(sensedIds, sensedPositions, now) {
		const visibleTiles = new Set(sensedPositions.map(position => `${position.x},${position.y}`));
		for (const [id, entry] of this.#ledger) {
			const position = entry.parcel.lastPosition;
			if (sensedIds.has(id) || !position || !visibleTiles.has(`${position.x},${position.y}`)) continue;
			this.#ledger.set(id, {
				...entry,
				parcel: { ...entry.parcel, lastPosition: null },
				observedAt: now,
			});
		}
	}

	#applyUnobservedRewardDecay(sensedIds, now) {
		const interval = this.#parcelSettings?.reward_decay_interval ?? 0;
		if (interval <= 0) return;

		for (const [id, entry] of this.#ledger) {
			if (sensedIds.has(id)) continue;
			const elapsedTicks = Math.floor((now - entry.rewardAdjustedAt) / interval);
			if (elapsedTicks < 1) continue;
			const reward = entry.parcel.reward - elapsedTicks;
			if (reward <= 0) {
				this.#ledger.delete(id);
				this.#carriedIds.delete(id);
				continue;
			}
			this.#ledger.set(id, {
				...entry,
				parcel: { ...entry.parcel, reward },
				rewardAdjustedAt: entry.rewardAdjustedAt + elapsedTicks * interval,
			});
		}
	}
}
