export function createPickupOptions(beliefs) {
	return beliefs.parcels.getAvailableParcels()
		.filter(parcel => parcel.lastPosition !== null)
		.map(parcel => ({
			type: "COLLECT_PARCEL",
			target: { x: parcel.lastPosition.x, y: parcel.lastPosition.y },
			parcelId: parcel.id,
		}));
}

export function createDeliveryOptions(beliefs) {
	const deliveryTiles = beliefs.map.getDeliveryTiles();
	return deliveryTiles.map(tile => ({
		type: "DROP_AT_DELIVERY",
		target: { x: tile.x, y: tile.y },
	}));
}

export function createHoldOptions(tiles, reward, settings = {}) {
	const sourceId = settings.sourceId ?? "cooperation";
	return tiles.map(tile => ({
		option: {
			type: "WAIT_ON_TILE",
			target: tile,
			sourceId,
			reward,
			releaseZone: settings.releaseZone,
			rendezvousId: settings.rendezvousId,
		},
		expiresAt: settings.expiresAt,
		sourceId,
	}));
}

function createExploreOptions(beliefs) {
	return beliefs.map.getSpawnTiles().map(tile => ({
		type: "SURVEY_SPAWN",
		target: { x: tile.x, y: tile.y },
	}));
}

export function compileOptions(beliefs, injectedOptions = []) {
	const options = new Map();

	const reach = createPickupOptions(beliefs);
	if (reach.length > 0) options.set("COLLECT_PARCEL", reach);

	const me = beliefs.agents.getCurrentMe();
	const carriedCount = me ? beliefs.parcels.getCarriedByAgent(me.id).length : 0;
	if (me && carriedCount > 0 && beliefs.mission.canDeliverWithLoad(carriedCount)) {
		const deliver = createDeliveryOptions(beliefs);
		if (deliver.length > 0) options.set("DROP_AT_DELIVERY", deliver);
	}

	const explore = createExploreOptions(beliefs);
	if (explore.length > 0) options.set("SURVEY_SPAWN", explore);

	for (const entry of injectedOptions) {
		const type = entry.option.type;
		const list = options.get(type) ?? [];
		list.push(entry.option);
		options.set(type, list);
	}

	return options;
}
