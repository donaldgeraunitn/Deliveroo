import { getMoveDirection } from "../utils/MovementSteps.js";

function readTileId(id) {
  const [, x, y] = id.toLowerCase().split("_");
  return { x: Number(x), y: Number(y) };
}

function normalizeActionName(action) {
  return action.toLowerCase().replace(/-/g, "_");
}

function buildMoveStep(args) {
  const from = readTileId(args[1]);
  const to = readTileId(args[2]);
  return { kind: "move", to, direction: getMoveDirection(from, to) };
}

function buildPushStep(args) {
  const from = readTileId(args[1]);
  const crateFrom = readTileId(args[2]);
  const crateTo = readTileId(args[3]);

  return {
    kind: "push",
    to: crateFrom,
    direction: getMoveDirection(from, crateFrom),
    crate: { from: crateFrom, to: crateTo },
  };
}

export function buildPlanSteps(solverPlan) {
  const steps = [];
  let hasPutdownStep = false;

  for (const { action, args } of solverPlan) {
    const actionName = normalizeActionName(action);

    if (actionName.startsWith("move_")) {
      steps.push(buildMoveStep(args));
      continue;
    }

    if (actionName.startsWith("push_")) {
      steps.push(buildPushStep(args));
      continue;
    }

    if (actionName === "pick_up") {
      steps.push({ kind: "pickup" });
      continue;
    }

    if (actionName === "put_down") {
      if (!hasPutdownStep) steps.push({ kind: "putdown" });
      hasPutdownStep = true;
      continue;
    }

    console.warn(`Unknown PDDL action: ${action}`);
  }

  return steps;
}
