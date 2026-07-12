import { Map } from "../../beliefs/entities/Map.js";

const AGENT_ID = "me";

const PDDL_DIRECTIONS = [
  { predicate: "right", dx: 1, dy: 0 },
  { predicate: "left", dx: -1, dy: 0 },
  { predicate: "up", dx: 0, dy: 1 },
  { predicate: "down", dx: 0, dy: -1 },
];

function formatTileId(x, y) {
  return `t_${x}_${y}`;
}

function formatEntityId(prefix, id) {
  return `${prefix}_${String(id).replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

function normalizeTile(position) {
  return { x: Math.round(position.x), y: Math.round(position.y) };
}

function resolveStartTile(beliefs, from) {
  if (from) return normalizeTile(from);

  const me = beliefs.agents.getCurrentMe();
  return me?.lastPosition ? normalizeTile(me.lastPosition) : null;
}

function collectMapTiles(map) {
  const tiles = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      tiles.push({ x, y });
    }
  }
  return tiles;
}

function collectReachableTileFacts(map, facts) {
  for (const { x, y } of collectMapTiles(map)) {
    const from = { x, y };

    for (const { predicate, dx, dy } of PDDL_DIRECTIONS) {
      const to = { x: x + dx, y: y + dy };
      if (!Map.isStaticWalkable(map.tiles, map.width, map.height, from, to)) continue;

      facts.push(`(adjacent ${formatTileId(x, y)} ${formatTileId(to.x, to.y)})`);
      facts.push(`(${predicate} ${formatTileId(x, y)} ${formatTileId(to.x, to.y)})`);
    }
  }
}

function collectWorldFacts(beliefs, facts) {
  const map = beliefs.map.getMap();
  const mapTiles = collectMapTiles(map);

  for (const tile of mapTiles) {
    facts.push(`(tile ${formatTileId(tile.x, tile.y)})`);
  }

  for (const tile of beliefs.map.getDeliveryTiles()) {
    facts.push(`(delivery ${formatTileId(tile.x, tile.y)})`);
  }

  for (const tile of beliefs.map.getCrateSpaceTiles()) {
    facts.push(`(crate-space ${formatTileId(tile.x, tile.y)})`);
  }

  collectReachableTileFacts(map, facts);
}

function collectCrateFacts(beliefs, facts, objects) {
  const crateTileIds = new Set();

  for (const crate of beliefs.crates.getCurrentCrates()) {
    if (!crate.lastPosition) continue;

    const crateId = formatEntityId("crate", crate.id);
    const crateTile = formatTileId(crate.lastPosition.x, crate.lastPosition.y);
    crateTileIds.add(crateTile);
    objects.add(crateId);
    facts.push(`(crate ${crateId})`);
    facts.push(`(crate-at ${crateId} ${crateTile})`);
    facts.push(`(blocked ${crateTile})`);
  }

  return crateTileIds;
}

function collectFreeTileFacts(beliefs, map, blockedTileIds, facts) {
  for (const tile of collectMapTiles(map)) {
    const tileId = formatTileId(tile.x, tile.y);
    if (blockedTileIds.has(tileId)) continue;

    if (beliefs.map.isBlocked(tile)) {
      facts.push(`(blocked ${tileId})`);
      continue;
    }

    facts.push(`(free ${tileId})`);
  }
}

function collectKnownParcelFacts(beliefs, facts, objects) {
  for (const parcel of beliefs.parcels.getAvailableParcels()) {
    if (!parcel.lastPosition) continue;

    const parcelId = formatEntityId("parcel", parcel.id);
    objects.add(parcelId);
    facts.push(`(parcel ${parcelId})`);
    facts.push(`(at ${parcelId} ${formatTileId(parcel.lastPosition.x, parcel.lastPosition.y)})`);
  }
}

function collectCarriedParcelFacts(beliefs, facts, objects) {
  const me = beliefs.agents.getCurrentMe();
  if (!me) return [];

  const carriedParcels = beliefs.parcels.getCarriedByAgent(me.id);
  for (const parcel of carriedParcels) {
    const parcelId = formatEntityId("parcel", parcel.id);
    objects.add(parcelId);
    facts.push(`(parcel ${parcelId})`);
    facts.push(`(carrying ${parcelId})`);
  }

  return carriedParcels.map(parcel => formatEntityId("parcel", parcel.id));
}

function findTargetParcel(option, beliefs) {
  if (option.parcelId !== undefined) {
    const byId = beliefs.parcels.getAvailableParcels().find(parcel => parcel.id === option.parcelId);
    if (byId) return byId;
  }

  return beliefs.parcels.getParcelAt(option.target) ?? null;
}

function buildGoal(option, beliefs, carriedParcelIds) {
  const target = normalizeTile(option.target);
  const targetTile = formatTileId(target.x, target.y);

  if (option.type === "COLLECT_PARCEL") {
    const parcel = findTargetParcel(option, beliefs);
    return parcel ? `(carrying ${formatEntityId("parcel", parcel.id)})` : null;
  }

  if (option.type === "DROP_AT_DELIVERY") {
    if (carriedParcelIds.length === 0) return null;
    return [`(at ${AGENT_ID} ${targetTile})`, ...carriedParcelIds.map(parcelId => `(delivered ${parcelId})`)].join(" ");
  }

  return `(at ${AGENT_ID} ${targetTile})`;
}

export function generateProblem(option, beliefs, from) {
  const map = beliefs.map.getMap();
  if (!map) return "";

  const startTile = resolveStartTile(beliefs, from);
  if (!startTile) return "";

  const facts = [
    `(me ${AGENT_ID})`,
    `(at ${AGENT_ID} ${formatTileId(startTile.x, startTile.y)})`,
  ];
  const objects = new Set([AGENT_ID]);

  collectWorldFacts(beliefs, facts);
  const blockedTileIds = collectCrateFacts(beliefs, facts, objects);
  collectFreeTileFacts(beliefs, map, blockedTileIds, facts);
  collectKnownParcelFacts(beliefs, facts, objects);
  const carriedParcelIds = collectCarriedParcelFacts(beliefs, facts, objects);

  const goal = buildGoal(option, beliefs, carriedParcelIds);
  if (!goal) return "";

  return `(define (problem deliveroo-task)
    (:domain deliveroo)
    (:objects ${[...objects].join(" ")} ${collectMapTiles(map).map(tile => formatTileId(tile.x, tile.y)).join(" ")})
    (:init ${facts.join(" ")})
    (:goal (and ${goal}))
)`;
}
