import { config } from "../../../config.js";
import { isBetweenTiles, tileKey } from "../../../utils/Utils.js";

function clip(text, maxLength) {
	const value = typeof text === "string" ? text : JSON.stringify(text);
	if (!value) return "";
	return value.length <= maxLength ? value : `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

function formatAge(timestamp, now) {
	const ageSeconds = Math.max(0, Math.round((now - timestamp) / 1000));
	return `${ageSeconds}s ago`;
}

function formatTile(tile) {
	return `(${tile.x},${tile.y})`;
}

function readPosition(value) {
	if (!value || typeof value !== "object") return null;
	const source = value.lastPosition ?? value;
	return Number.isFinite(source?.x) && Number.isFinite(source?.y)
		? { x: source.x, y: source.y }
		: null;
}

function readTile(value) {
	if (!value || typeof value !== "object") return null;
	const x = value.x ?? value.targetX ?? value.tileX ?? value.centerX ?? value.meetingX;
	const y = value.y ?? value.targetY ?? value.tileY ?? value.centerY ?? value.meetingY;
	return Number.isInteger(x) && Number.isInteger(y) ? { x, y } : null;
}

function isRecent(timestamp, duration, now) {
	return Number.isFinite(timestamp) && now - timestamp <= duration;
}

export class EpisodicMemory {
	#recentParcels = new Map();
	#opponentHistory = new Map();
	#failedTargets = [];
	#teammateExploredZones = [];

	rememberParcelObservations(parcels, observedAt = Date.now()) {
		if (!Array.isArray(parcels) || parcels.length === 0) {
			this.#forgetOldParcelHistory(observedAt);
			return;
		}

		for (const parcel of parcels) {
			const lastPosition = readPosition(parcel);
			if (!parcel?.id || !lastPosition) continue;
			this.#recentParcels.set(parcel.id, {
				id: parcel.id,
				lastPosition,
				reward: parcel.reward,
				carriedBy: parcel.carriedBy || null,
				observedAt,
			});
		}

		this.#forgetOldParcelHistory(observedAt);
		this.#trimRecentParcels();
	}

	forgetParcels(parcelIds) {
		for (const parcelId of parcelIds ?? []) this.#recentParcels.delete(parcelId);
	}

	getParcelConfidenceForBdi(parcelId, now = Date.now()) {
		const parcel = this.#recentParcels.get(parcelId);
		if (!parcel) return undefined;
		if (!isRecent(parcel.observedAt, config.beliefs.episodicMemory.parcelHistoryRetentionMilliseconds, now)) {
			this.#recentParcels.delete(parcelId);
			return undefined;
		}

		const age = Math.max(0, now - parcel.observedAt);
		return Math.exp(-age / config.beliefs.episodicMemory.bdiParcelConfidenceHalfLifeMilliseconds);
	}

	rememberOpponent(opponent, observedAt = Date.now()) {
		const lastPosition = readPosition(opponent);
		if (!opponent?.id || !lastPosition || isBetweenTiles(lastPosition)) return;

		const entries = this.#opponentHistory.get(opponent.id) ?? [];
		entries.push({
			opponent: { ...opponent, lastPosition },
			observedAt,
		});

		const limit = config.beliefs.episodicMemory.opponentHistoryLimit;
		if (entries.length > limit) entries.splice(0, entries.length - limit);
		this.#opponentHistory.set(opponent.id, entries);
		this.#forgetOldOpponentHistory(observedAt);
	}

	getOpponentHistoryForBdi(opponentId, now = Date.now()) {
		this.#forgetOldOpponentHistory(now);
		const window = config.beliefs.episodicMemory.bdiOpponentPredictionWindowMilliseconds;
		const limit = config.beliefs.episodicMemory.bdiOpponentPredictionSampleLimit;
		return (this.#opponentHistory.get(opponentId) ?? [])
			.filter(entry => isRecent(entry.observedAt, window, now))
			.slice(-limit)
			.map(entry => ({ value: entry.opponent, lastSeen: entry.observedAt }));
	}

	rememberFailedTarget({ optionType, target, reason = "", source = "unknown", recordedAt = Date.now() } = {}) {
		const tile = readTile(target);
		if (!tile) return;

		this.#failedTargets.push({
			optionType,
			target: tile,
			reason: clip(reason, 140),
			source,
			recordedAt,
		});

		while (this.#failedTargets.length > config.beliefs.episodicMemory.failedTargetsLimit) {
			this.#failedTargets.shift();
		}
	}

	rememberTeammateExploredZones(senderId, zones, receivedAt = Date.now()) {
		if (!Array.isArray(zones) || zones.length === 0) return;

		for (const zone of zones) {
			const tile = readTile(zone);
			if (!tile) continue;
			const observedAge = Number.isFinite(zone.observedAgeMilliseconds)
				? Math.max(0, zone.observedAgeMilliseconds)
				: 0;
			this.#teammateExploredZones.push({
				senderId,
				target: tile,
				observedAt: receivedAt - observedAge,
				receivedAt,
			});
		}

		this.#forgetOldTeammateZones(receivedAt);
	}

	getTeammateExplorationMultiplier(target, now = Date.now()) {
		this.#forgetOldTeammateZones(now);
		const matchingZones = this.#teammateExploredZones.filter(entry =>
			tileKey(entry.target) === tileKey(target)
		);
		if (matchingZones.length === 0) return 1;

		const newestReport = matchingZones.reduce((latest, entry) =>
			entry.receivedAt > latest.receivedAt ? entry : latest
		);
		const duration = config.beliefs.episodicMemory.teammateExploredZoneMemoryDurationMilliseconds;
		const elapsedFraction = Math.min(1, Math.max(0, now - newestReport.receivedAt) / duration);
		const recentMultiplier = config.cooperation.teammateExploredZoneUtilityMultiplier;
		return recentMultiplier + (1 - recentMultiplier) * elapsedFraction;
	}

	getFailedTargetPolicy(option, now = Date.now()) {
		const failure = this.#findRecentFailure(option, now);
		if (!failure) return { multiplier: 1, excluded: false };

		if (config.beliefs.episodicMemory.hardExcludeFailedTargets) {
			return { multiplier: 0, excluded: true, failure };
		}

		return {
			multiplier: config.beliefs.episodicMemory.failedTargetPenaltyMultiplier,
			excluded: false,
			failure,
		};
	}

	format(beliefs, now = Date.now()) {
		const sections = [
			this.#formatRecentParcels(now),
			this.#formatRecentOpponents(now),
			this.#formatExploredSpawnTiles(beliefs, now),
			this.#formatFailedTargets(now),
			this.#formatTeammateExploredZones(now),
		].filter(Boolean);

		return clip(sections.join("\n"), config.beliefs.episodicMemory.promptMaxCharacters);
	}

	#findRecentFailure(option, now) {
		if (!option?.target) return null;
		const duration = config.beliefs.episodicMemory.targetAvoidanceDurationMilliseconds;
		const targetKey = tileKey(option.target);

		this.#failedTargets = this.#failedTargets.filter(entry => isRecent(entry.recordedAt, duration, now));

		for (let index = this.#failedTargets.length - 1; index >= 0; index--) {
			const entry = this.#failedTargets[index];
			if (tileKey(entry.target) !== targetKey) continue;
			if (entry.optionType && entry.optionType !== option.type) continue;
			return entry;
		}

		return null;
	}

	#forgetOldParcelHistory(now) {
		const duration = config.beliefs.episodicMemory.parcelHistoryRetentionMilliseconds;
		for (const [parcelId, entry] of this.#recentParcels) {
			if (!isRecent(entry.observedAt, duration, now)) this.#recentParcels.delete(parcelId);
		}
	}

	#trimRecentParcels() {
		const limit = config.beliefs.episodicMemory.parcelHistoryLimit;
		const entries = [...this.#recentParcels.entries()]
			.sort((a, b) => b[1].observedAt - a[1].observedAt);
		for (const [parcelId] of entries.slice(limit)) {
			this.#recentParcels.delete(parcelId);
		}
	}

	#forgetOldOpponentHistory(now) {
		const duration = config.beliefs.episodicMemory.opponentHistoryRetentionMilliseconds;
		for (const [opponentId, entries] of this.#opponentHistory) {
			const recentEntries = entries.filter(entry => isRecent(entry.observedAt, duration, now));
			if (recentEntries.length > 0) this.#opponentHistory.set(opponentId, recentEntries);
			else this.#opponentHistory.delete(opponentId);
		}
	}

	#forgetOldTeammateZones(now) {
		const duration = config.beliefs.episodicMemory.teammateExploredZoneMemoryDurationMilliseconds;
		this.#teammateExploredZones = this.#teammateExploredZones.filter(entry =>
			isRecent(entry.receivedAt, duration, now)
		);
	}

	#formatRecentParcels(now) {
		this.#forgetOldParcelHistory(now);
		const window = config.beliefs.episodicMemory.llmParcelContextWindowMilliseconds;
		const parcels = [...this.#recentParcels.values()]
			.filter(parcel => isRecent(parcel.observedAt, window, now))
			.sort((a, b) => b.observedAt - a.observedAt);
		if (parcels.length === 0) return "";

		const text = parcels
			.slice(0, config.beliefs.episodicMemory.recentParcelsPromptLimit)
			.map(parcel => {
				const carrier = parcel.carriedBy ? ` carriedBy=${parcel.carriedBy}` : "";
				return `${parcel.id}@${formatTile(parcel.lastPosition)} reward=${parcel.reward}${carrier} ${formatAge(parcel.observedAt, now)}`;
			})
			.join("; ");
		return `Recently seen parcels: ${text}`;
	}

	#formatRecentOpponents(now) {
		this.#forgetOldOpponentHistory(now);
		const window = config.beliefs.episodicMemory.llmOpponentContextWindowMilliseconds;
		const summaries = [];

		for (const [opponentId, history] of this.#opponentHistory) {
			const recent = history.filter(entry => isRecent(entry.observedAt, window, now));
			if (recent.length === 0) continue;
			const first = recent[0];
			const latest = recent[recent.length - 1];
			const moved = tileKey(first.opponent.lastPosition) !== tileKey(latest.opponent.lastPosition);
			summaries.push({
				observedAt: latest.observedAt,
				text: moved
					? `${opponentId} ${formatTile(first.opponent.lastPosition)}->${formatTile(latest.opponent.lastPosition)} ${formatAge(latest.observedAt, now)}`
					: `${opponentId}@${formatTile(latest.opponent.lastPosition)} ${formatAge(latest.observedAt, now)}`,
			});
		}

		if (summaries.length === 0) return "";
		const text = summaries
			.sort((a, b) => b.observedAt - a.observedAt)
			.slice(0, config.beliefs.episodicMemory.recentOpponentsPromptLimit)
			.map(summary => summary.text)
			.join("; ");
		return `Recently observed opponents: ${text}`;
	}

	#formatExploredSpawnTiles(beliefs, now) {
		const tiles = beliefs.map.getRecentlyExploredSpawnTiles(
			config.beliefs.episodicMemory.exploredSpawnMemoryDurationMilliseconds,
			now,
		);
		if (tiles.length === 0) return "";

		const text = tiles
			.slice(0, 10)
			.map(tile => `${formatTile(tile)} ${formatAge(tile.observedAt, now)}`)
			.join("; ");
		return `Recently explored spawn tiles: ${text}`;
	}

	#formatFailedTargets(now) {
		const duration = config.beliefs.episodicMemory.targetAvoidanceDurationMilliseconds;
		this.#failedTargets = this.#failedTargets.filter(entry => isRecent(entry.recordedAt, duration, now));
		if (this.#failedTargets.length === 0) return "";

		const text = this.#failedTargets
			.slice(-6)
			.map(entry => {
				const type = entry.optionType ? `${entry.optionType} ` : "";
				return `${type}${formatTile(entry.target)} via ${entry.source}: ${entry.reason} ${formatAge(entry.recordedAt, now)}`;
			})
			.join("; ");
		return `Recent failed targets: ${text}`;
	}

	#formatTeammateExploredZones(now) {
		this.#forgetOldTeammateZones(now);
		if (this.#teammateExploredZones.length === 0) return "";

		const text = this.#teammateExploredZones
			.slice(-10)
			.map(entry => `${entry.senderId}:${formatTile(entry.target)} observed ${formatAge(entry.observedAt, now)}`)
			.join("; ");
		return `Teammate-reported explored zones: ${text}`;
	}
}
