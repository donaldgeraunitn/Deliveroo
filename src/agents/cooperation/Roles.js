import { createDeliveryOptions, createPickupOptions } from "../bdi/options/OptionGenerator.js";
import { CooperationRole, CooperationPlan } from "../../utils/contracts/DecisionContracts.js";
import { gridDistance, tileKey } from "../../utils/Utils.js";

function createApproachOption(tile) {
	return {
		type: "MOVE_TO_TILE",
		target: tile,
		sourceId: "cooperation_role",
		reward: 100,
		expiresAt: Infinity,
	};
}

function isSameTile(a, b) {
	return a?.x === b?.x && a?.y === b?.y;
}

function hasParcelAt(beliefs, tile) {
	return beliefs.parcels.getAvailableParcels().some(parcel => isSameTile(parcel.lastPosition, tile));
}

function carriedByMe(beliefs) {
	const me = beliefs.agents.getCurrentMe();
	return me ? beliefs.parcels.getCarriedByAgent(me.id) : [];
}

function teammatePosition(beliefs, teammateId) {
	return beliefs.agents.getCurrentTeammates().find(teammate => teammate.id === teammateId)?.lastPosition ?? null;
}

class SourcePicker {
	state = "COLLECTING";

	reset() {
		this.state = "COLLECTING";
	}

	tick(beliefs, directive) {
		if (!beliefs.agents.getCurrentMe()) return;

		const myPosition = beliefs.agents.getCurrentPosition();
		const meetingTile = directive.meetTile;
		const approachTile = directive.approachTile;
		if (!myPosition || !approachTile) return;

		const carriedParcels = carriedByMe(beliefs);

		switch (this.state) {
			case "COLLECTING": {
				const spawnTiles = new Set(beliefs.map.getSpawnTiles().map(tile => tileKey(tile)));
				const parcelsInSpawn = beliefs.parcels.getAvailableParcels().filter(parcel =>
					parcel.lastPosition !== null && spawnTiles.has(tileKey(parcel.lastPosition))
				);

				if (carriedParcels.length > 0 && parcelsInSpawn.length === 0) {
					this.state = "APPROACHING";
				}
				break;
			}
			case "APPROACHING": {
				if (carriedParcels.length === 0) {
					this.state = "COLLECTING";
					break;
				}

				const partnerPosition = teammatePosition(beliefs, directive.partnerId);
				const readyToDrop = isSameTile(myPosition, approachTile)
					&& partnerPosition !== null
					&& gridDistance(partnerPosition, meetingTile) === 1;

				if (readyToDrop) {
					this.state = "DROPPING";
				}
				break;
			}
			case "DROPPING":
				if (carriedParcels.length === 0) {
					this.state = "WITHDRAWING";
				}
				break;
			case "WITHDRAWING":
				if (isSameTile(myPosition, approachTile)) {
					this.state = "COLLECTING";
				}
				break;
		}
	}

	buildOptions(beliefs, directive) {
		const options = new Map();
		if (!beliefs.agents.getCurrentPosition()) return options;

		const meetingTile = directive.meetTile;
		const approachTile = directive.approachTile;
		if (!approachTile) return options;

		switch (this.state) {
			case "COLLECTING": {
				const spawnTiles = new Set(beliefs.map.getSpawnTiles().map(tile => tileKey(tile)));
				const pickupOptions = createPickupOptions(beliefs).filter(option => spawnTiles.has(tileKey(option.target)));

				if (pickupOptions.length > 0) {
					options.set("COLLECT_PARCEL", pickupOptions);
				} else {
					const expiresAt = Date.now() + 5_000;
					const patrolOptions = beliefs.map.getSpawnTiles().map(tile => ({
						type: "MOVE_TO_TILE",
						target: { x: tile.x, y: tile.y },
						sourceId: "source_picker-sweep",
						expiresAt,
						reward: 1,
					}));
					if (patrolOptions.length > 0) options.set("MOVE_TO_TILE", patrolOptions);
				}
				break;
			}
			case "APPROACHING":
			case "WITHDRAWING":
				options.set("MOVE_TO_TILE", [createApproachOption(approachTile)]);
				break;
			case "DROPPING":
				options.set("DROP_AT_DELIVERY", [{ type: "DROP_AT_DELIVERY", target: meetingTile }]);
				break;
		}

		return options;
	}
}

class DeliveryRunner {
	state = "WAITING";

	reset() {
		this.state = "WAITING";
	}

	tick(beliefs, directive) {
		if (!beliefs.agents.getCurrentMe()) return;

		const myPosition = beliefs.agents.getCurrentPosition();
		const meetingTile = directive.meetTile;
		const approachTile = directive.approachTile;
		if (!myPosition || !approachTile) return;

		const carriedParcels = carriedByMe(beliefs);
		const parcelReady = () => hasParcelAt(beliefs, meetingTile);

		switch (this.state) {
			case "WAITING":
				if (parcelReady()) {
					this.state = "COLLECTING";
				}
				break;
			case "COLLECTING":
				if (carriedParcels.length > 0 && !parcelReady()) {
					this.state = "DELIVERING";
				} else if (carriedParcels.length === 0 && !parcelReady()) {
					this.state = "WAITING";
				}
				break;
			case "DELIVERING":
				if (carriedParcels.length === 0) {
					this.state = "RETURNING";
				}
				break;
			case "RETURNING":
				if (isSameTile(myPosition, approachTile)) {
					this.state = "WAITING";
				}
				break;
		}
	}

	buildOptions(beliefs, directive) {
		const options = new Map();
		if (!beliefs.agents.getCurrentPosition()) return options;

		const meetingTile = directive.meetTile;
		const approachTile = directive.approachTile;
		if (!approachTile) return options;

		switch (this.state) {
			case "WAITING":
			case "RETURNING":
				options.set("MOVE_TO_TILE", [createApproachOption(approachTile)]);
				break;
			case "COLLECTING":
				options.set("COLLECT_PARCEL", [{ type: "COLLECT_PARCEL", target: meetingTile }]);
				break;
			case "DELIVERING": {
				const deliveryOptions = createDeliveryOptions(beliefs);
				if (deliveryOptions.length > 0) options.set("DROP_AT_DELIVERY", deliveryOptions);
				break;
			}
		}

		return options;
	}
}

class HandoverSender {
	state = "APPROACHING";
	complete = false;

	reset() {
		this.state = "APPROACHING";
		this.complete = false;
	}

	isComplete() {
		return this.complete;
	}

	tick(beliefs, directive) {
		if (this.complete) return;
		if (!beliefs.agents.getCurrentMe()) return;

		const myPosition = beliefs.agents.getCurrentPosition();
		const meetingTile = directive.meetTile;
		const approachTile = directive.approachTile;
		if (!myPosition) return;
		if (!approachTile) {
			this.complete = true;
			return;
		}

		const carriedParcels = carriedByMe(beliefs);

		switch (this.state) {
			case "APPROACHING": {
				if (carriedParcels.length === 0) {
					this.complete = true;
					break;
				}

				const partnerPosition = teammatePosition(beliefs, directive.partnerId);
				const readyToDrop = isSameTile(myPosition, approachTile)
					&& partnerPosition !== null
					&& gridDistance(partnerPosition, meetingTile) === 1;

				if (readyToDrop) {
					this.state = "DROPPING";
				}
				break;
			}
			case "DROPPING":
				if (carriedParcels.length === 0) {
					this.state = "WITHDRAWING";
				}
				break;
			case "WITHDRAWING":
				if (isSameTile(myPosition, approachTile)) {
					this.complete = true;
				}
				break;
		}
	}

	buildOptions(beliefs, directive) {
		const options = new Map();
		if (!beliefs.agents.getCurrentPosition()) return options;

		const meetingTile = directive.meetTile;
		const approachTile = directive.approachTile;
		if (!approachTile) return options;

		switch (this.state) {
			case "APPROACHING":
			case "WITHDRAWING":
				options.set("MOVE_TO_TILE", [createApproachOption(approachTile)]);
				break;
			case "DROPPING":
				options.set("DROP_AT_DELIVERY", [{ type: "DROP_AT_DELIVERY", target: meetingTile }]);
				break;
		}

		return options;
	}
}

class HandoverReceiver {
	state = "WAITING";
	complete = false;

	reset() {
		this.state = "WAITING";
		this.complete = false;
	}

	isComplete() {
		return this.complete;
	}

	tick(beliefs, directive) {
		if (this.complete) return;
		if (!beliefs.agents.getCurrentMe()) return;

		const meetingTile = directive.meetTile;
		const approachTile = directive.approachTile;
		if (!beliefs.agents.getCurrentPosition()) return;
		if (!approachTile) {
			this.complete = true;
			return;
		}

		const carriedParcels = carriedByMe(beliefs);
		const parcelReady = () => hasParcelAt(beliefs, meetingTile);

		switch (this.state) {
			case "WAITING":
				if (parcelReady()) {
					this.state = "COLLECTING";
				}
				break;
			case "COLLECTING":
				if (carriedParcels.length > 0 && !parcelReady()) {
					this.state = "DELIVERING";
				} else if (carriedParcels.length === 0 && !parcelReady()) {
					this.state = "WAITING";
				}
				break;
			case "DELIVERING":
				if (carriedParcels.length === 0) {
					this.complete = true;
				}
				break;
		}
	}

	buildOptions(beliefs, directive) {
		const options = new Map();
		if (!beliefs.agents.getCurrentPosition()) return options;

		const meetingTile = directive.meetTile;
		const approachTile = directive.approachTile;
		if (!approachTile) return options;

		switch (this.state) {
			case "WAITING":
				options.set("MOVE_TO_TILE", [createApproachOption(approachTile)]);
				break;
			case "COLLECTING":
				options.set("COLLECT_PARCEL", [{ type: "COLLECT_PARCEL", target: meetingTile }]);
				break;
			case "DELIVERING": {
				const deliveryOptions = createDeliveryOptions(beliefs);
				if (deliveryOptions.length > 0) options.set("DROP_AT_DELIVERY", deliveryOptions);
				break;
			}
		}

		return options;
	}
}

export class Roles {
	#lastRole = null;
	#lastPartnerId = undefined;
	#workers;

	constructor() {
		this.#workers = new Map([
			[CooperationRole.SourcePicker, new SourcePicker()],
			[CooperationRole.DeliveryRunner, new DeliveryRunner()],
			[CooperationRole.HandoverSender, new HandoverSender()],
			[CooperationRole.HandoverReceiver, new HandoverReceiver()],
		]);
	}

	reset() {
		for (const worker of this.#workers.values()) worker.reset();
		this.#lastRole = null;
		this.#lastPartnerId = undefined;
	}

	sync(directive) {
		const changed = directive.role !== this.#lastRole || directive.partnerId !== this.#lastPartnerId;
		if (!changed) return;

		this.reset();
		this.#lastRole = directive.role;
		this.#lastPartnerId = directive.partnerId;
	}

	tick(beliefs, directive) {
		this.#selectWorker(directive)?.tick(beliefs, directive);
	}

	buildOptions(beliefs, directive) {
		return this.#selectWorker(directive)?.buildOptions(beliefs, directive) ?? new Map();
	}

	isComplete(directive) {
		if (directive.plan === CooperationPlan.SourceChain) return false;
		return this.#selectWorker(directive)?.isComplete?.() ?? false;
	}

	#selectWorker(directive) {
		if (directive.plan === CooperationPlan.SourceChain) {
			return directive.role === CooperationRole.SourcePicker
				? this.#workers.get(CooperationRole.SourcePicker)
				: this.#workers.get(CooperationRole.DeliveryRunner);
		}

		if (directive.plan === CooperationPlan.ParcelHandover) {
			return directive.role === CooperationRole.HandoverSender
				? this.#workers.get(CooperationRole.HandoverSender)
				: this.#workers.get(CooperationRole.HandoverReceiver);
		}

		return null;
	}
}
