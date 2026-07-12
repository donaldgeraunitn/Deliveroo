import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { generateProblem } from "./pddl/ProblemGenerator.js";
import { buildPlanSteps } from "./pddl/PlanParser.js";
import { createPlanSolver } from "./pddl/PlannerSolver.js";
import { Timer } from "./collision/Timer.js";
import { config } from "../../../config.js";

const DELIVEROO_DOMAIN_PATH = join(dirname(fileURLToPath(import.meta.url)), "pddl", "domain-deliveroo.pddl");

function isMovementStep(step) {
  return step.kind === "move" || step.kind === "push";
}

export class PddlPlanner {
  #domain;
  #solve;
  #timer = new Timer();
  #invalidationCount = 0;
  #beliefs;

  constructor(beliefs) {
    this.#beliefs = beliefs;
    this.#domain = readFileSync(DELIVEROO_DOMAIN_PATH, "utf8");
    this.#solve = createPlanSolver();
  }

  async plan(from, intention) {
    const problem = generateProblem(intention, this.#beliefs, from);
    if (!problem) return null;

    const solverPlan = await this.#solve(this.#domain, problem);
    const steps = buildPlanSteps(solverPlan);
    if (steps.length === 0) return null;

    return { source: "pddl", steps, cursor: 0, target: intention };
  }

  nextStep(plan) {
    const step = plan.steps[plan.cursor] ?? null;
    if (!step || !isMovementStep(step)) return step;

    const occupied = this.#beliefs.agents.isNextBlockedByAgents(
      step.to,
      (from, to) => this.#beliefs.map.isWalkable(from, to),
    );
    if (!occupied) return step;

    if (!this.#timer.isTracking(step.to)) {
      this.#timer.start(step.to, config.planning.pddl.waitMinimumMilliseconds, config.planning.pddl.waitMaximumMilliseconds);
    }
    return this.#timer.hasExpired() ? step : "wait";
  }

  advance(plan) {
    this.#resetCollision();
    plan.cursor++;
    return plan.cursor >= plan.steps.length;
  }

  invalidate(plan) {
    const step = plan.steps[plan.cursor];
    if (!step || !isMovementStep(step)) return true;

    this.#invalidationCount++;
    if (this.#invalidationCount <= config.planning.pddl.retryLimit) return false;

    this.#beliefs.map.markBlocked(step.to, config.planning.pddl.blockedTileDurationMilliseconds);
    this.#resetCollision();
    return true;
  }

  validate() {
    return true;
  }

  reset() {
    this.#resetCollision();
  }

  #resetCollision() {
    this.#timer.reset();
    this.#invalidationCount = 0;
  }
}
