import { config } from "../../config.js";
import { COOPERATION_PLAN_ROLES, UtilityTarget, CooperationRole, CooperationPlan } from "./DecisionContracts.js";
import { CooperationEvent } from "./CooperationEvents.js";
import { TILE_TYPE } from "./WorldState.js";
import { createHoldOptions } from "../../agents/bdi/options/OptionGenerator.js";

const VALIDITY_RANGE = { min: 5, max: 120 };
const MEETING_RADIUS_RANGE = { min: 0, max: 10 };
const DELIVERY_LOAD_MODES = new Set(["exact", "minimum"]);

function isObject(value) {
	return typeof value === "object" && value !== null;
}

function coerceNumber(value) {
	return typeof value === "string" && value.trim() !== "" ? Number(value) : value;
}

function readNumber(object, key, { integer = false, min = -Infinity, max = Infinity, required = true } = {}) {
	const value = coerceNumber(object[key]);
	if (value === undefined && !required) return { value: undefined };
	if (typeof value !== "number" || Number.isNaN(value)) return { error: `${key} must be a number` };
	if (integer && !Number.isInteger(value)) return { error: `${key} must be an integer` };
	if (value < min || value > max) return { error: `${key} must be in [${min}, ${max}]` };
	return { value };
}

function readString(object, key, { required = true } = {}) {
	const value = object[key];
	if (value === undefined && !required) return { value: undefined };
	if (typeof value !== "string" || value.trim() === "") return { error: `${key} must be a non-empty string` };
	return { value };
}

function readValiditySeconds(object) {
	return readNumber(object, "validForSeconds", { integer: true, min: VALIDITY_RANGE.min, max: VALIDITY_RANGE.max });
}

function readTileFields(object, xKey, yKey) {
	const x = readNumber(object, xKey, { integer: true });
	if ("error" in x) return x;

	const y = readNumber(object, yKey, { integer: true });
	if ("error" in y) return y;

	return { x: x.value, y: y.value };
}

export function readNavigationDirective(rawPayload) {
	if (!isObject(rawPayload)) return { error: "args must be an object" };

	const target = readTileFields(rawPayload, "targetX", "targetY");
	if ("error" in target) return target;

	const priority = readNumber(rawPayload, "priority", { min: config.missions.minimumAcceptedReward });
	if ("error" in priority) return priority;

	const validForSeconds = readValiditySeconds(rawPayload);
	if ("error" in validForSeconds) return validForSeconds;

	return {
		targetX: target.x,
		targetY: target.y,
		priority: priority.value,
		validForSeconds: validForSeconds.value,
	};
}

function readForbiddenTileDirective(rawPayload) {
	if (!isObject(rawPayload)) return { error: "args must be an object" };

	const tile = readTileFields(rawPayload, "tileX", "tileY");
	if ("error" in tile) return tile;

	const durationSeconds = readNumber(rawPayload, "durationSeconds", { integer: true, min: 1, max: 600, required: false });
	if ("error" in durationSeconds) return durationSeconds;

	return {
		tileX: tile.x,
		tileY: tile.y,
		durationSeconds: durationSeconds.value,
	};
}

function readDeliveryTotalDirective(rawPayload) {
	if (!isObject(rawPayload)) return { error: "args must be an object" };
	const parcelTotal = readNumber(rawPayload, "parcelTotal", { integer: true, min: 1, max: 100 });
	if ("error" in parcelTotal) return parcelTotal;
	return { parcelTotal: parcelTotal.value };
}

function readDeliveryLoadDirective(rawPayload) {
	if (!isObject(rawPayload)) return { error: "args must be an object" };
	const count = readNumber(rawPayload, "count", { integer: true, min: 1, max: 20 });
	if ("error" in count) return count;

	const mode = rawPayload.mode ?? config.missions.deliveryLoadMode;
	if (!DELIVERY_LOAD_MODES.has(mode)) {
		return { error: `mode must be one of: ${[...DELIVERY_LOAD_MODES].join(", ")}` };
	}

	return { count: count.value, mode };
}

function readMissionPauseDirective(rawPayload) {
	if (!isObject(rawPayload)) return { error: "args must be an object" };
	return {
		reason: typeof rawPayload.reason === "string" ? rawPayload.reason.trim() : "",
	};
}

function readUtilityRuleDirective(rawPayload) {
	if (!isObject(rawPayload)) return { error: "args must be an object" };

	const id = readString(rawPayload, "id");
	if ("error" in id) return id;

	const target = rawPayload.utilityTarget;
	if (!Object.values(UtilityTarget).includes(target)) {
		return { error: `utilityTarget must be one of: ${Object.values(UtilityTarget).join(", ")}` };
	}

	const multiplier = readNumber(rawPayload, "multiplier", { min: 0, required: false });
	if ("error" in multiplier) return multiplier;

	const additive = readNumber(rawPayload, "additive", { min: -1000, max: 1000, required: false });
	if ("error" in additive) return additive;
	if (multiplier.value === undefined && additive.value === undefined) {
		return { error: "at least one of multiplier or additive is required" };
	}

	const baseRule = {
		id: id.value,
		target,
		multiplier: multiplier.value,
		additive: additive.value,
	};

	if (target === UtilityTarget.CarriedLoad) {
		const equals = readNumber(rawPayload, "equals", { integer: true, min: 1, required: false });
		const min = readNumber(rawPayload, "min", { integer: true, min: 1, required: false });
		const max = readNumber(rawPayload, "max", { integer: true, min: 1, required: false });
		for (const result of [equals, min, max]) if ("error" in result) return result;
		if (equals.value === undefined && min.value === undefined && max.value === undefined) {
			return { error: "carried_load requires at least one of: equals, min, max" };
		}
		return { ...baseRule, equals: equals.value, min: min.value, max: max.value };
	}

	if (target === UtilityTarget.DeliveryLocation) {
		const tile = readTileFields(rawPayload, "tileX", "tileY");
		if ("error" in tile) return tile;
		return { ...baseRule, tileX: tile.x, tileY: tile.y };
	}

	const minimumParcelWorth = readNumber(rawPayload, "minimumParcelWorth", { min: 0, required: false });
	const maximumParcelWorth = readNumber(rawPayload, "maximumParcelWorth", { min: 0, required: false });
	for (const result of [minimumParcelWorth, maximumParcelWorth]) if ("error" in result) return result;
	if (minimumParcelWorth.value === undefined && maximumParcelWorth.value === undefined) {
		return { error: "parcel_worth requires at least one of: minimumParcelWorth, maximumParcelWorth" };
	}

	return { ...baseRule, minimumParcelWorth: minimumParcelWorth.value, maximumParcelWorth: maximumParcelWorth.value };
}

export function readRendezvousDirective(rawPayload) {
	if (!isObject(rawPayload)) return { error: "args must be an object" };

	const center = readTileFields(rawPayload, "centerX", "centerY");
	if ("error" in center) return center;

	const radius = readNumber(rawPayload, "radius", {
		integer: true,
		min: MEETING_RADIUS_RANGE.min,
		max: MEETING_RADIUS_RANGE.max,
	});
	if ("error" in radius) return radius;

	const priority = readNumber(rawPayload, "priority", { min: config.missions.minimumAcceptedReward });
	if ("error" in priority) return priority;

	return { centerX: center.x, centerY: center.y, radius: radius.value, priority: priority.value };
}

function readRendezvousConfirmation(rawPayload) {
	const directive = readRendezvousDirective(rawPayload);
	if ("error" in directive) return directive;

	const agreementId = readString(rawPayload, "agreementId");
	if ("error" in agreementId) return agreementId;

	return { ...directive, agreementId: agreementId.value };
}

function readHandoverConfirmation(rawPayload) {
	if (!isObject(rawPayload)) return { error: "args must be an object" };

	const agreementId = readString(rawPayload, "agreementId");
	if ("error" in agreementId) return agreementId;

	const meetingTile = readTileFields(rawPayload, "meetingX", "meetingY");
	if ("error" in meetingTile) return meetingTile;

	const priority = readNumber(rawPayload, "priority", { min: config.missions.minimumAcceptedReward });
	if ("error" in priority) return priority;

	const validForSeconds = readValiditySeconds(rawPayload);
	if ("error" in validForSeconds) return validForSeconds;

	const approachX = readNumber(rawPayload, "approachX", { integer: true, required: false });
	const approachY = readNumber(rawPayload, "approachY", { integer: true, required: false });
	for (const result of [approachX, approachY]) if ("error" in result) return result;
	const hasApproach = approachX.value !== undefined && approachY.value !== undefined;

	return {
		agreementId: agreementId.value,
		meetingX: meetingTile.x,
		meetingY: meetingTile.y,
		priority: priority.value,
		validForSeconds: validForSeconds.value,
		approachX: hasApproach ? approachX.value : undefined,
		approachY: hasApproach ? approachY.value : undefined,
	};
}

const PLANS = new Set(Object.values(CooperationPlan));
const ROLES = new Set(Object.values(CooperationRole));

export function readPlanAssignmentDirective(rawPayload) {
	if (!isObject(rawPayload)) return { error: "args must be an object" };

	if (!PLANS.has(rawPayload.plan)) return { error: `plan must be one of: ${[...PLANS].join(", ")}` };
	if (!ROLES.has(rawPayload.role)) return { error: `role must be one of: ${[...ROLES].join(", ")}` };

	const allowedRoles = COOPERATION_PLAN_ROLES[rawPayload.plan];
	if (!allowedRoles.includes(rawPayload.role)) {
		return { error: `role ${rawPayload.role} is not valid for plan ${rawPayload.plan}; allowed: ${allowedRoles.join(", ")}` };
	}

	const tile = readTileFields(rawPayload, "meetingX", "meetingY");
	if ("error" in tile) return tile;

	const radius = readNumber(rawPayload, "radius", {
		integer: true,
		min: MEETING_RADIUS_RANGE.min,
		max: MEETING_RADIUS_RANGE.max,
	});
	if ("error" in radius) return radius;

	const validForSeconds = readValiditySeconds(rawPayload);
	if ("error" in validForSeconds) return validForSeconds;

	const bonus = readNumber(rawPayload, "bonus", { min: 0, required: false });
	if ("error" in bonus) return bonus;

	const partnerId = readString(rawPayload, "partnerId", { required: false });
	if ("error" in partnerId) return partnerId;
	if (rawPayload.plan === CooperationPlan.SourceChain && partnerId.value === undefined) {
		return { error: "partnerId is required for source_chain plan" };
	}

	const approachX = readNumber(rawPayload, "approachX", { integer: true, required: false });
	const approachY = readNumber(rawPayload, "approachY", { integer: true, required: false });
	for (const result of [approachX, approachY]) if ("error" in result) return result;
	const hasApproach = approachX.value !== undefined && approachY.value !== undefined;

	return {
		plan: rawPayload.plan,
		role: rawPayload.role,
		meetingX: tile.x,
		meetingY: tile.y,
		radius: radius.value,
		validForSeconds: validForSeconds.value,
		bonus: bonus.value,
		partnerId: partnerId.value,
		approachX: hasApproach ? approachX.value : undefined,
		approachY: hasApproach ? approachY.value : undefined,
	};
}

function createRuleEffect(command) {
	return { multiplier: command.multiplier, additive: command.additive };
}

function applyUtilityRule(command, beliefs, optionRules) {
	const effect = createRuleEffect(command);

	if (command.target === UtilityTarget.CarriedLoad) {
		optionRules.upsert({
			id: command.id,
			target: UtilityTarget.CarriedLoad,
			registeredAt: 0,
			predicate: { equals: command.equals, min: command.min, max: command.max },
			effect,
		});
		return { ok: true };
	}

	if (command.target === UtilityTarget.DeliveryLocation) {
		if (!beliefs.map.getMap()) return { error: "Map not yet loaded" };
		if (!beliefs.map.checkMapBounds(command.tileX, command.tileY)) return { error: "Coordinates out of map bounds" };
		optionRules.upsert({
			id: command.id,
			target: UtilityTarget.DeliveryLocation,
			registeredAt: 0,
			tile: { x: command.tileX, y: command.tileY },
			effect,
		});
		return { ok: true };
	}

	optionRules.upsert({
		id: command.id,
		target: UtilityTarget.ParcelWorth,
		registeredAt: 0,
		predicate: {
			minimumParcelWorth: command.minimumParcelWorth,
			maximumParcelWorth: command.maximumParcelWorth,
		},
		effect,
	});
	return { ok: true };
}

export function applyCooperationDirective(event, rawPayload, deps) {
	const { beliefs, optionRules, addExternalOption, setCooperationPlan, sourceId } = deps;

	switch (event) {
		case CooperationEvent.CooperationAssignment: {
			const command = readPlanAssignmentDirective(rawPayload);
			if ("error" in command) return command;
			if (!beliefs.map.getMap()) return { error: "Map not yet loaded" };
			if (!beliefs.map.checkMapBounds(command.meetingX, command.meetingY)) return { error: "Coordinates out of map bounds" };

			const approachTile = command.approachX !== undefined && command.approachY !== undefined
				? { x: command.approachX, y: command.approachY }
				: undefined;
			setCooperationPlan({
				plan: command.plan,
				role: command.role,
				meetTile: { x: command.meetingX, y: command.meetingY },
				approachTile,
				maxDistance: command.radius,
				bonus: command.bonus,
				partnerId: command.partnerId,
				expiresAt: Date.now() + command.validForSeconds * 1_000,
			});
			return { ok: true };
		}

		case CooperationEvent.NavigationInstruction:
		case CooperationEvent.NavigationConfirmation: {
			const command = readNavigationDirective(rawPayload);
			if ("error" in command) return command;
			const validationError = beliefs.map.validateTargetTile(command.targetX, command.targetY);
			if (validationError) return { error: validationError };
			const expiresAt = Date.now() + command.validForSeconds * 1_000;
			addExternalOption({
				option: { type: "MOVE_TO_TILE", target: { x: command.targetX, y: command.targetY }, sourceId, expiresAt, reward: command.priority },
				expiresAt,
				sourceId,
			});
			return { ok: true };
		}

		case CooperationEvent.CollectionInstruction: {
			const command = readNavigationDirective(rawPayload);
			if ("error" in command) return command;
			const validationError = beliefs.map.validateTargetTile(command.targetX, command.targetY);
			if (validationError) return { error: validationError };
			const expiresAt = Date.now() + command.validForSeconds * 1_000;
			addExternalOption({
				option: { type: "COLLECT_PARCEL", target: { x: command.targetX, y: command.targetY }, sourceId, expiresAt, reward: command.priority },
				expiresAt,
				sourceId,
			});
			return { ok: true };
		}

		case CooperationEvent.DeliveryInstruction: {
			const command = readNavigationDirective(rawPayload);
			if ("error" in command) return command;
			const validationError = beliefs.map.validateTargetTile(command.targetX, command.targetY);
			if (validationError) return { error: validationError };
			addExternalOption({
				option: { type: "DROP_AT_DELIVERY", target: { x: command.targetX, y: command.targetY }, bonus: command.priority },
				expiresAt: Date.now() + command.validForSeconds * 1_000,
				sourceId,
			});
			return { ok: true };
		}

		case CooperationEvent.ForbiddenTileInstruction: {
			const command = readForbiddenTileDirective(rawPayload);
			if ("error" in command) return command;
			if (!beliefs.map.getMap()) return { error: "Map not yet loaded" };
			if (!beliefs.map.checkMapBounds(command.tileX, command.tileY)) return { error: "Coordinates out of map bounds" };
			const tile = beliefs.map.getTileAt({ x: command.tileX, y: command.tileY });
			if (!tile || tile.type === TILE_TYPE.WALL) return { error: "Cannot avoid an invalid tile" };
			const duration = (command.durationSeconds ?? Math.round(config.missions.avoidTileDurationMilliseconds / 1_000)) * 1_000;
			beliefs.map.avoidTile({ x: command.tileX, y: command.tileY }, duration);
			return { ok: true, tile: { x: command.tileX, y: command.tileY }, duration };
		}

		case CooperationEvent.UtilityRuleReplacement: {
			const command = readUtilityRuleDirective(rawPayload);
			return "error" in command ? command : applyUtilityRule(command, beliefs, optionRules);
		}

		case CooperationEvent.DeliveryTotalMission: {
			const command = readDeliveryTotalDirective(rawPayload);
			if ("error" in command) return command;
			beliefs.mission.setDeliveryGoal(command.parcelTotal);
			return { ok: true, parcelTotal: command.parcelTotal };
		}

		case CooperationEvent.DeliveryLoadMission: {
			const command = readDeliveryLoadDirective(rawPayload);
			if ("error" in command) return command;
			beliefs.mission.setDeliveryLoad(command.count, command.mode);
			return { ok: true, count: command.count, mode: command.mode };
		}

		case CooperationEvent.PauseMission: {
			const command = readMissionPauseDirective(rawPayload);
			if ("error" in command) return command;
			beliefs.mission.holdUntilReleased(command.reason);
			return { ok: true };
		}

		case CooperationEvent.ContinueMission: {
			beliefs.mission.releaseHold();
			return { ok: true };
		}

		case CooperationEvent.RendezvousConfirmation: {
			const command = readRendezvousConfirmation(rawPayload);
			if ("error" in command) return command;
			if (!beliefs.map.checkMapBounds(command.centerX, command.centerY)) return { error: "Coordinates out of map bounds" };
			const from = beliefs.agents.getCurrentPosition();
			if (!from) return { error: "Agent position not yet known" };
			const rendezvousTiles = beliefs.map.allRendezvousTiles(from, command.centerX, command.centerY, command.radius);
			const holds = createHoldOptions(rendezvousTiles, command.priority, {
				releaseZone: { center: { x: command.centerX, y: command.centerY }, maxDistance: command.radius },
				rendezvousId: command.agreementId,
				sourceId,
			});
			if (holds.length === 0) return { error: "No reachable tile within rendezvous zone" };
			for (const hold of holds) addExternalOption(hold);
			return { ok: true };
		}

		case CooperationEvent.RendezvousCancellation:
		case CooperationEvent.NavigationCancellation:
		case CooperationEvent.HandoverCancellation:
			return { ok: true };

		case CooperationEvent.HandoverConfirmation: {
			const command = readHandoverConfirmation(rawPayload);
			if ("error" in command) return command;
			if (!beliefs.map.checkMapBounds(command.meetingX, command.meetingY)) return { error: "Coordinates out of map bounds" };
			const approachTile = command.approachX !== undefined && command.approachY !== undefined
				? { x: command.approachX, y: command.approachY }
				: undefined;
			setCooperationPlan({
				plan: CooperationPlan.ParcelHandover,
				role: CooperationRole.HandoverReceiver,
				meetTile: { x: command.meetingX, y: command.meetingY },
				approachTile,
				maxDistance: config.cooperation.handoverZoneRadius,
				partnerId: sourceId,
				expiresAt: Date.now() + command.validForSeconds * 1_000,
			});
			deps.closeHandoverWindow?.();
			return { ok: true };
		}

		case CooperationEvent.HandoverAvailability: {
			const args = rawPayload;
			if (args.available === true) {
				const bonus = typeof args.bonus === "number" ? args.bonus : undefined;
				const validForSeconds = typeof args.validForSeconds === "number" ? args.validForSeconds : 120;
				deps.openHandoverWindow?.(bonus, validForSeconds * 1_000);
			} else {
				deps.closeHandoverWindow?.();
			}
			return { ok: true };
		}

		default:
			return { error: `applyCooperationDirective: unknown event "${event}"` };
	}
}
