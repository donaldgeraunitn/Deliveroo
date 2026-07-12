import { config } from "../../config.js";
import { CooperationPlan } from "../../utils/contracts/DecisionContracts.js";
import { CooperationEvent } from "../../utils/contracts/CooperationEvents.js";
import { summarizeMapForCooperation } from "../../utils/Utils.js";

export class CooperationLoop {
	#beliefs;
	#cooperationChannel;
	#client;
	#messages;
	#assignments;
	#feedback;
	#getMissionNote;
	#reviewRunning = false;
	#lastReviewAt = 0;

	constructor({ beliefs, cooperationChannel, client, messages, assignments, feedback, getMissionNote = () => "" }) {
		this.#beliefs = beliefs;
		this.#cooperationChannel = cooperationChannel;
		this.#client = client;
		this.#messages = messages;
		this.#assignments = assignments;
		this.#feedback = feedback;
		this.#getMissionNote = getMissionNote;
	}

	async runReview(options = {}) {
		const now = Date.now();
		if (this.#reviewRunning) {
			return;
		}
		if (!options.force && now - this.#lastReviewAt < config.cooperation.reviewCooldownMilliseconds) {
			return;
		}
		if (this.#beliefs.agents.getTeammateIds().size === 0) {
			return;
		}
		if (!this.#beliefs.map.getMap() || !this.#beliefs.agents.getCurrentPosition()) {
			return;
		}

		this.#reviewRunning = true;
		this.#lastReviewAt = now;

		try {
			await this.#cooperationChannel.announce(CooperationEvent.ContextRequest, {});
			const requestedAt = Date.now();
			await new Promise(resolve => setTimeout(resolve, config.cooperation.contextCollectionWindowMilliseconds));

			const freshReports = this.#messages.reportsAfter(requestedAt);

			this.#feedback.observeScore(freshReports, this.#beliefs);
			const performance = this.#feedback.describe();
			const geometry = summarizeMapForCooperation(this.#beliefs);

			if (await this.#trySingleFileSourceChain(geometry, freshReports)) return;

			const { plan, bonus } = await this.#client.chooseCooperationPlan(
				freshReports,
				geometry,
				this.#beliefs,
				this.#getMissionNote(),
				performance,
			);
			await this.#assignments.assign(plan, { geometry, reports: freshReports, bonus });
			this.#feedback.rememberPlan(plan);
		} catch (error) {
			console.error("Cooperation review failed:", error);
		} finally {
			this.#reviewRunning = false;
		}
	}

	start() {
		setTimeout(() => { void this.runReview({ force: true }); }, config.cooperation.initialReviewDelayMilliseconds);
		setInterval(() => { void this.runReview(); }, config.cooperation.reviewIntervalMilliseconds);
	}

	async #trySingleFileSourceChain(geometry, freshReports) {
		if (this.#getMissionNote().trim() !== "") return false;

		const shouldForceSourceChain = geometry.singleFile &&
			(geometry.spawnDeliverySeparation ?? 0) >= config.cooperation.singleFileMinimumSeparation;
		if (!shouldForceSourceChain) return false;

		await this.#assignments.assign(CooperationPlan.SourceChain, { geometry, reports: freshReports });
		this.#feedback.rememberPlan(CooperationPlan.SourceChain);
		return true;
	}
}
