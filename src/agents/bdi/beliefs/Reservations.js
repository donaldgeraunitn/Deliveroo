import { config } from "../../../config.js";
import { tileKey } from "../../../utils/Utils.js";

function readTile(value) {
	if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
	return { x: value.x, y: value.y };
}

function sameReservation(a, b) {
	return JSON.stringify(a) === JSON.stringify(b);
}

function normalizeReservation(value) {
	if (!value || typeof value !== "object") return null;

	const target = readTile(value.target);
	const route = Array.isArray(value.route)
		? value.route.map(readTile).filter(Boolean).slice(0, config.cooperation.reservedRouteLength)
		: [];

	return {
		active: value.active === true && target !== null && typeof value.optionType === "string",
		optionType: typeof value.optionType === "string" ? value.optionType : null,
		target,
		parcelId: typeof value.parcelId === "string" ? value.parcelId : null,
		carriedParcelCount: Number.isInteger(value.carriedParcelCount)
			? Math.max(0, value.carriedParcelCount)
			: 0,
		sharedObjective: value.sharedObjective === true,
		route,
	};
}

export class Reservations {
	#agentId;
	#local = normalizeReservation({});
	#teammates = new Map();

	constructor(agentId) {
		this.#agentId = agentId;
	}

	setLocalIntention(option, carriedParcelCount = 0, sharedObjective = false) {
		const next = normalizeReservation({
			active: Boolean(option?.target),
			optionType: option?.type,
			target: option?.target,
			parcelId: option?.parcelId,
			carriedParcelCount,
			sharedObjective,
			route: this.#isSameObjective(option, this.#local) ? this.#local.route : [],
		});

		if (sameReservation(this.#local, next)) return false;
		this.#local = next;
		return true;
	}

	setLocalRoute(route) {
		const next = normalizeReservation({ ...this.#local, route });
		if (sameReservation(this.#local, next)) return false;
		this.#local = next;
		return true;
	}

	getLocalPayload() {
		return {
			...this.#local,
			target: this.#local.target ? { ...this.#local.target } : null,
			route: this.#local.route.map(tile => ({ ...tile })),
		};
	}

	rememberTeammate(senderId, payload, receivedAt = Date.now()) {
		const reservation = normalizeReservation(payload);
		if (!senderId || !reservation) return;
		this.#teammates.set(senderId, { reservation, receivedAt });
		this.#forgetExpired(receivedAt);
	}

	getActiveTeammateReservations(now = Date.now()) {
		this.#forgetExpired(now);
		return [...this.#teammates.entries()]
			.filter(([, entry]) => entry.reservation.active)
			.map(([agentId, entry]) => ({ agentId, ...entry.reservation }));
	}

	getOptionPolicy(option, utilityContext, beliefs, now = Date.now()) {
		if (!option?.target || option.sourceId) return { excluded: false, multiplier: 1 };

		const activeReservations = this.getActiveTeammateReservations(now);
		const duplicate = activeReservations.find(reservation => this.#isDuplicateObjective(option, reservation));
		if (duplicate && !duplicate.sharedObjective) {
			if (option.type === "COLLECT_PARCEL" || option.type === "SURVEY_SPAWN") {
				return { excluded: true, multiplier: 0, reason: "reserved by teammate" };
			}
			return {
				excluded: false,
				multiplier: config.cooperation.sharedTargetUtilityMultiplier,
				reason: "shared target congestion",
			};
		}

		if (option.type !== "COLLECT_PARCEL" && option.type !== "SURVEY_SPAWN") {
			return { excluded: false, multiplier: 1 };
		}

		return this.#getSpatialResponsibilityPolicy(option, utilityContext, beliefs, now);
	}

	getTileConflictCost(tile, now = Date.now()) {
		let cost = 0;
		for (const reservation of this.getActiveTeammateReservations(now)) {
			const routeIndex = reservation.route.findIndex(step => tileKey(step) === tileKey(tile));
			if (routeIndex < 0) continue;

			const yieldsToTeammate = String(this.#agentId) > String(reservation.agentId);
			const baseCost = yieldsToTeammate
				? config.cooperation.routeConflictCost
				: config.cooperation.routeConflictPriorityCost;
			const urgency = (config.cooperation.reservedRouteLength - routeIndex)
				/ config.cooperation.reservedRouteLength;
			cost = Math.max(cost, baseCost * urgency);
		}
		return cost;
	}

	#getSpatialResponsibilityPolicy(option, utilityContext, beliefs, now) {
		const target = tileKey(option.target);
		const selfDistance = utilityContext.selfDistances.get(target);
		if (selfDistance === undefined) return { excluded: false, multiplier: 1 };

		const teammateDistances = utilityContext.teammateDistanceEntries
			.map(entry => ({
				agentId: entry.agentId,
				distance: entry.distances.get(target) ?? Infinity,
			}))
			.filter(entry => Number.isFinite(entry.distance));
		if (teammateDistances.length === 0) return { excluded: false, multiplier: 1 };

		const nearestTeammate = teammateDistances.reduce((best, entry) =>
			entry.distance < best.distance ? entry : best
		);
		const distanceMargin = config.cooperation.partitionDistanceMarginSteps;
		const teammateStatus = this.#teammates.get(nearestTeammate.agentId)?.reservation;
		const teammateLoad = teammateStatus?.carriedParcelCount ?? 0;
		const teammateHasOtherWork = teammateStatus?.active === true
			&& teammateStatus.optionType !== "COLLECT_PARCEL"
			&& teammateStatus.optionType !== "SURVEY_SPAWN";
		const teammateIsBusier = teammateHasOtherWork
			|| teammateLoad - utilityContext.carriedCount >= config.cooperation.workloadImbalanceParcels;

		if (nearestTeammate.distance + distanceMargin < selfDistance && !teammateIsBusier) {
			let multiplier = config.cooperation.outsideRegionUtilityMultiplier;
			if (option.type === "COLLECT_PARCEL" && this.#isHighValueParcel(option, beliefs)) {
				multiplier = Math.max(multiplier, config.cooperation.highValueRegionMultiplierFloor);
			}
			return { excluded: false, multiplier, reason: "teammate is closer to target region" };
		}

		const tied = Math.abs(selfDistance - nearestTeammate.distance) <= distanceMargin;
		if (tied && String(this.#agentId) > String(nearestTeammate.agentId) && !teammateIsBusier) {
			return {
				excluded: false,
				multiplier: config.cooperation.outsideRegionUtilityMultiplier,
				reason: "teammate owns distance tie",
			};
		}

		return {
			excluded: false,
			multiplier: config.cooperation.ownedRegionUtilityMultiplier,
			reason: teammateIsBusier ? "balancing teammate workload" : "self is closer to target region",
		};
	}

	#isHighValueParcel(option, beliefs) {
		const parcel = beliefs.parcels.getAvailableParcels().find(entry =>
			entry.id === option.parcelId || (entry.lastPosition
				&& tileKey(entry.lastPosition) === tileKey(option.target))
		);
		const averageReward = beliefs.parcels.getSettings()?.reward_avg;
		return Number.isFinite(parcel?.reward)
			&& Number.isFinite(averageReward)
			&& parcel.reward >= averageReward * config.cooperation.highValueParcelFactor;
	}

	#isSameObjective(option, reservation) {
		if (!option?.target || !reservation?.target) return false;
		return option.type === reservation.optionType
			&& tileKey(option.target) === tileKey(reservation.target)
			&& (option.parcelId ?? null) === reservation.parcelId;
	}

	#isDuplicateObjective(option, reservation) {
		if (option.parcelId && reservation.parcelId) return option.parcelId === reservation.parcelId;
		return option.type === reservation.optionType
			&& reservation.target
			&& tileKey(option.target) === tileKey(reservation.target);
	}

	#forgetExpired(now) {
		const duration = config.cooperation.reservationDurationMilliseconds;
		for (const [agentId, entry] of this.#teammates) {
			if (now - entry.receivedAt > duration) this.#teammates.delete(agentId);
		}
	}
}
