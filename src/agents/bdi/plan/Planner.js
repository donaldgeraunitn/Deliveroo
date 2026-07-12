import { AStarPlanner } from "./AStarPlanner.js";
import { PddlPlanner } from "./PddlPlanner.js";
import { config } from "../../../config.js";
import { tileKey } from "../../../utils/Utils.js";

const PLANNING_MODE = {
  Pathfinder: "pathfinder",
  Pddl: "pddl",
};

export class Planner {
  #astarPlanner;
  #pddlPlanner;
  #currentPlan = null;
  #intentionManager;
  #beliefs;

  constructor(intentionManager, beliefs) {
    this.#intentionManager = intentionManager;
    this.#beliefs = beliefs;
    this.#astarPlanner = new AStarPlanner(beliefs);
    this.#pddlPlanner = new PddlPlanner(beliefs);
  }

  async plan() {
    const from = this.#beliefs.agents.getCurrentMe()?.lastPosition;
    if (!from) return null;

    if (this.#canReuse(from)) return this.#currentPlan;

		this.#currentPlan = await this.#findPlannableIntention(from);
		this.#synchronizeRoute();
		return this.#currentPlan;
  }

  nextStep(currentPosition) {
    if (!this.#currentPlan) return null;
    const step = this.#activePlanner(this.#currentPlan).nextStep(this.#currentPlan, currentPosition);
    if (step === null && this.#currentPlan.cursor >= this.#currentPlan.steps.length) {
      this.#completePlan();
    }
    return step;
  }

	advance() {
		if (!this.#currentPlan) return;
		if (this.#activePlanner(this.#currentPlan).advance(this.#currentPlan)) this.#completePlan();
		else this.#synchronizeRoute();
  }

  invalidate() {
    if (!this.#currentPlan) return true;
		if (this.#activePlanner(this.#currentPlan).invalidate(this.#currentPlan)) {
			this.#currentPlan = null;
			this.#beliefs.reservations.setLocalRoute([]);
    }
    return true;
  }

  async #findPlannableIntention(from) {
    for (let head = this.#intentionManager.getIntention(); head; head = this.#intentionManager.getIntention()) {
      const option = head.option;

      if (option.type === "WAIT_ON_TILE" &&
        from.x === option.target.x && from.y === option.target.y) {
        return null;
      }

      const plan = await this.#buildPlan(from, option);
      if (plan) {
        return plan;
      }

      this.#intentionManager.dropIntention();
    }

    return null;
  }

  async #buildPlan(from, option) {
    if (this.#planningMode() === PLANNING_MODE.Pddl) {
      return this.#pddlPlanner.plan(from, option);
    }

    return this.#astarPlanner.plan(from, option);
  }

  #canReuse(from) {
    if (!this.#currentPlan) return false;
    const head = this.#intentionManager.getIntention()?.option;
    if (!head) return false;

    if (this.#currentPlan.source !== this.#planningMode()) return false;

    const target = this.#currentPlan.target;
    if (target.type !== head.type) return false;
    if (tileKey(target.target) !== tileKey(head.target)) return false;
    if (!this.#activePlanner(this.#currentPlan).validate(this.#currentPlan, from)) return false;

    return true;
  }

  #activePlanner(plan) {
    return plan.source === PLANNING_MODE.Pddl ? this.#pddlPlanner : this.#astarPlanner;
  }

  #planningMode() {
    return config.planning.mode === PLANNING_MODE.Pddl
      ? PLANNING_MODE.Pddl
      : PLANNING_MODE.Pathfinder;
  }

	#completePlan() {
		this.#intentionManager.dropIntention();
		this.#currentPlan = null;
		this.#beliefs.reservations.setLocalRoute([]);
	}

	#synchronizeRoute() {
		const route = this.#currentPlan?.steps
			.slice(this.#currentPlan.cursor)
			.filter(step => (step.kind === "move" || step.kind === "push") && step.to)
			.map(step => step.to)
			.slice(0, config.cooperation.reservedRouteLength) ?? [];
		this.#beliefs.reservations.setLocalRoute(route);
	}
}
