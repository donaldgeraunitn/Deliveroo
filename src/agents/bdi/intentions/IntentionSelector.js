import { CooperationPlan } from "../../../utils/contracts/DecisionContracts.js";
import { gridDistance } from "../../../utils/Utils.js";
import { rankOptions } from "./OptionsRanker.js";
import { compileOptions } from "../options/OptionGenerator.js";
import { Roles } from "../../cooperation/Roles.js";

export class IntentionSelector {
	#queue = [];
	#externalOptions = [];
	#cooperationPlan = null;
	#roles;
	#onReservationChanged;
	#lastBeliefs = null;

	constructor(agentId, onReservationChanged = () => {}) {
		this.#roles = new Roles();
		this.#onReservationChanged = onReservationChanged;
	}

	addExternalOption(entry) {
		this.#externalOptions = this.#externalOptions.filter(
			e => !(e.option.type === entry.option.type &&
				e.option.target.x === entry.option.target.x &&
				e.option.target.y === entry.option.target.y)
		);
		this.#externalOptions.push(entry);
	}

	setCooperationPlan(plan) {
		this.#cooperationPlan = plan;
	}

	clearCooperationPlan() {
		this.#cooperationPlan = null;
		this.#roles.reset();
	}

	#filterExpiredExternalOptions() {
		const now = Date.now();
		this.#externalOptions = this.#externalOptions.filter(e => e.expiresAt === undefined || e.expiresAt > now);
	}

	#removeExpiredPlan() {
		if (this.#cooperationPlan?.expiresAt !== undefined && this.#cooperationPlan.expiresAt <= Date.now()) {
			this.#cooperationPlan = null;
			this.#roles.reset();
		}
	}

	#removeSatisfiedExternalOptions(beliefs) {
		const pos = beliefs.agents.getCurrentPosition();
		if (!pos) return;
		const before = this.#externalOptions.length;
		this.#externalOptions = this.#externalOptions.filter(e => {
			if (e.option.type === "MOVE_TO_TILE") {
				return !(e.option.target.x === pos.x && e.option.target.y === pos.y);
			}
			if (e.option.type === "WAIT_ON_TILE") {
				const d = e.option;
				if (!d.releaseZone) return true;
				const z = d.releaseZone;
				const inZone = (p) => gridDistance(p, z.center) <= z.maxDistance;
				const teammates = beliefs.agents.getCurrentTeammates().filter(teammate => teammate.lastPosition !== null);
				const allInside = inZone(pos) && teammates.every(teammate => inZone(teammate.lastPosition));
				return !allInside;
			}
			if (e.option.type === "DROP_AT_DELIVERY") {
				const me = beliefs.agents.getCurrentMe();
				const stillCarrying = me ? beliefs.parcels.getCarriedByAgent(me.id).length > 0 : true;
				return stillCarrying;
			}
			return true;
		});
	}

	update(beliefs, optionRules) {
		this.#lastBeliefs = beliefs;
		this.#removeExpiredPlan();
		this.#filterExpiredExternalOptions();
		this.#removeSatisfiedExternalOptions(beliefs);

		const previousIntention = this.#queue[0];
		const previousGoal = previousIntention?.option.type === "WAIT_ON_TILE" ? previousIntention.option.target : undefined;

		const activePlan = this.#cooperationPlan;

		if (activePlan?.plan === CooperationPlan.SourceChain || activePlan?.plan === CooperationPlan.ParcelHandover) {
			this.#roles.sync(activePlan);
			this.#roles.tick(beliefs, activePlan);

			if (this.#roles.isComplete(activePlan)) {
				this.clearCooperationPlan();
			} else {
				const options = this.#roles.buildOptions(beliefs, activePlan);

				this.#queue = rankOptions(
					options,
					beliefs,
					optionRules,
					null,
					previousGoal,
					{ applySpatialResponsibility: false },
				);
				this.#synchronizeReservation(beliefs, true);
				return;
			}
		}

		const options = compileOptions(beliefs, this.#externalOptions);

		if (options.size === 0) {
			this.#queue = [];
			this.#synchronizeReservation(beliefs, false);
			return;
		}

		this.#queue = rankOptions(options, beliefs, optionRules, null, previousGoal);
		this.#synchronizeReservation(beliefs, false);
	}

	dropIntention() {
		this.#queue.shift();
		if (this.#lastBeliefs) this.#synchronizeReservation(this.#lastBeliefs, this.#cooperationPlan !== null);
	}

	getIntention() {
		return this.#queue.length > 0 ? this.#queue[0] : null;
	}

	#synchronizeReservation(beliefs, roleObjective) {
		const option = beliefs.mission.isWaitingForRelease()
			? null
			: this.getIntention()?.option ?? null;
		const me = beliefs.agents.getCurrentMe();
		const carriedParcelCount = me ? beliefs.parcels.getCarriedByAgent(me.id).length : 0;
		const sharedObjective = roleObjective
			|| option?.rendezvousId !== undefined
			|| option?.sourceId === "cooperation"
			|| option?.sourceId === "cooperation_role";

		if (beliefs.reservations.setLocalIntention(option, carriedParcelCount, sharedObjective)) {
			this.#onReservationChanged(beliefs.reservations.getLocalPayload());
		}
	}
}
